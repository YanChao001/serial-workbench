import { setTimeout as delay } from "node:timers/promises";
import type { XmodemChannel } from "../reference-file-protocol/xmodem.ts";

export const maxDirectoryEntries = 64;
export const maxReadBytes = 4096;
const maxCreateBytes = 4096;
const maxPathBytes = 512;
const maxPosition = 0x7fffffff;
const maxNameBytes = 255;
const timeoutMs = 5000;
const rawPrompt = Buffer.from("raw REPL; CTRL-B to exit\r\n>");
const friendlyPrompt = Buffer.from(">>> ");
const endOfOutput = Buffer.of(4);
// 目录项开头的 U+FEFF 属于设备文件名，保留原路径。
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

type FailureCode =
  | "MICROPYTHON_REPL_TIMEOUT"
  | "MICROPYTHON_REPL_INVALID"
  | "MICROPYTHON_REPL_LIMIT"
  | "MICROPYTHON_FILE_ERROR";

class ReplyError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode) {
    super(code);
    this.code = code;
  }
}

class ReplyReader {
  private pending: Buffer = Buffer.alloc(0);
  private readonly channel: XmodemChannel;
  private readonly signal: AbortSignal;

  constructor(channel: XmodemChannel, signal: AbortSignal) {
    this.channel = channel;
    this.signal = signal;
  }

  private async fill(deadline: number) {
    this.signal.throwIfAborted();
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new ReplyError("MICROPYTHON_REPL_TIMEOUT");
    const bytes = await this.channel.read(remaining, this.signal);
    this.signal.throwIfAborted();
    if (!bytes?.length) throw new ReplyError("MICROPYTHON_REPL_TIMEOUT");
    this.pending = Buffer.concat([this.pending, bytes]);
  }

  async expect(expected: Buffer) {
    const deadline = performance.now() + timeoutMs;
    while (this.pending.length < expected.length) await this.fill(deadline);
    if (!this.pending.subarray(0, expected.length).equals(expected))
      throw new ReplyError("MICROPYTHON_REPL_INVALID");
    this.pending = this.pending.subarray(expected.length);
  }

  async until(marker: Buffer, limit: number) {
    const deadline = performance.now() + timeoutMs;
    for (;;) {
      const index = this.pending.indexOf(marker);
      if (index >= 0 && index <= limit) {
        const value = this.pending.subarray(0, index);
        this.pending = this.pending.subarray(index + marker.length);
        return value;
      }
      if (this.pending.length > limit + marker.length - 1)
        throw new ReplyError("MICROPYTHON_REPL_LIMIT");
      await this.fill(deadline);
    }
  }
}

type CommandStatus = "not_sent" | "unconfirmed" | "accepted";

export type DeviceFilesFailure = {
  outcome: "failed";
  errorCode: FailureCode;
  commandStatus: CommandStatus;
  console: "restored" | "unconfirmed";
};

type DeviceFile<T> = { outcome: "completed"; console: "restored" } & T;

export type DeviceDirectoryEntry = {
  name: string;
  kind: "directory" | "file" | "other";
  size?: string;
};

type DirectoryPage = {
  path: string;
  entries: DeviceDirectoryEntry[];
  nextOrdinal?: number;
};

type FileRange = {
  path: string;
  offset: number;
  bytesBase64: string;
  hasMore: boolean;
};

type FileCreation = { path: string } & (
  | { status: "created"; bytes: number }
  | { status: "conflict" | "unsupported" | "unverified" }
);

type FileDeletion = {
  path: string;
  status:
    | "deleted"
    | "missing"
    | "not_file"
    | "invalid_path"
    | "unsupported"
    | "unverified";
};

const writableMount = [
  "import binascii",
  "try:",
  " import errno, vfs",
  "except ImportError:",
  " vfs = None",
  "def resolve(path):",
  " try:",
  "  mounts = vfs.mount()",
  " except (AttributeError, TypeError):",
  "  return None, None, 'S'",
  " backends = (getattr(vfs, 'VfsFat', None), getattr(vfs, 'VfsLfs1', None), getattr(vfs, 'VfsLfs2', None))",
  " for fs, mount in mounts:",
  "  if mount != '/' and path != mount and not path.startswith(mount + '/'): continue",
  "  relative = path if mount == '/' else path[len(mount):]",
  "  if not relative: return None, None, 'M'",
  "  if type(fs) not in backends: return None, None, 'S'",
  "  return fs, relative, None",
  " return None, None, 'S'",
];

function containsControl(value: string) {
  return [...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

function pathArgument(path: string) {
  const bytes = Buffer.from(path, "utf8");
  if (
    !path.startsWith("/") ||
    bytes.length > maxPathBytes ||
    utf8.decode(bytes) !== path ||
    containsControl(path) ||
    path.includes("\\") ||
    (path !== "/" &&
      path
        .slice(1)
        .split("/")
        .some(
          (segment) => segment === "" || segment === "." || segment === "..",
        ))
  ) {
    throw new Error("Invalid absolute MicroPython path");
  }
  return `binascii.unhexlify('${bytes.toString("hex")}').decode()`;
}

function checkRange(position: number, count: number, max: number) {
  if (
    !Number.isInteger(position) ||
    position < 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > max ||
    position > maxPosition - count
  ) {
    throw new Error("Invalid bounded MicroPython file request");
  }
}

async function runProgram<T>(
  channel: XmodemChannel,
  signal: AbortSignal,
  program: string,
  outputLimit: number,
  decode: (output: Buffer) => T,
): Promise<DeviceFile<T> | DeviceFilesFailure> {
  const reader = new ReplyReader(channel, signal);
  let commandStatus: CommandStatus = "not_sent";
  let console: DeviceFilesFailure["console"] = "unconfirmed";
  try {
    await channel.write(Buffer.of(1), signal);
    const prefix = await reader.until(rawPrompt, 2);
    if (prefix.length > 0 && !prefix.equals(Buffer.from("\r\n")))
      throw new ReplyError("MICROPYTHON_REPL_INVALID");
    const wire = Buffer.from(
      `exec(${JSON.stringify(program)}, {})\x04`,
      "ascii",
    );
    commandStatus = "unconfirmed";
    for (let offset = 0; offset < wire.length; offset += 256) {
      if (offset > 0) await delay(10, undefined, { signal });
      await channel.write(wire.subarray(offset, offset + 256), signal);
    }
    await reader.expect(Buffer.from("OK"));
    commandStatus = "accepted";
    const output = await reader.until(endOfOutput, outputLimit);
    const stderr = await reader.until(endOfOutput, 4096);
    await reader.expect(Buffer.of(62));
    await channel.write(Buffer.of(2), signal);
    await reader.until(friendlyPrompt, 1024);
    console = "restored";
    if (stderr.length > 0) throw new ReplyError("MICROPYTHON_FILE_ERROR");
    return { outcome: "completed", console, ...decode(output) };
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof ReplyError)) throw error;
    return { outcome: "failed", errorCode: error.code, commandStatus, console };
  }
}

function malformed(): never {
  throw new ReplyError("MICROPYTHON_REPL_INVALID");
}

function lines(output: Buffer) {
  const text = output.toString("latin1");
  if (/[^\x20-\x7e\r\n]|\r(?!\n)/u.test(text) || !text.endsWith("\n"))
    malformed();
  return text.slice(0, -1).replaceAll("\r", "").split("\n");
}

function hex(value: string, maximum: number) {
  if (value.length > maximum * 2 || !/^(?:[0-9a-f]{2})*$/u.test(value))
    malformed();
  return Buffer.from(value, "hex");
}

function entry(line: string): DeviceDirectoryEntry {
  const [type, encoded, size, ...extra] = line.split("|");
  if (encoded === undefined || size === undefined || extra.length > 0)
    malformed();
  let name: string;
  try {
    name = utf8.decode(hex(encoded, maxNameBytes));
  } catch {
    return malformed();
  }
  if (
    !name ||
    name === "." ||
    name === ".." ||
    containsControl(name) ||
    name.includes("/") ||
    name.includes("\\")
  )
    malformed();
  if (type === "D" && size === "-1") return { name, kind: "directory" };
  if (type === "O" && size === "-1") return { name, kind: "other" };
  if (type !== "F") return malformed();
  if (size === "-1") return { name, kind: "file" };
  if (!/^(0|[1-9][0-9]{0,18})$/u.test(size)) return malformed();
  return { name, kind: "file", size };
}

export function listMicroPythonDirectory(
  channel: XmodemChannel,
  signal: AbortSignal,
  path: string,
  ordinal: number,
  limit: number,
) {
  checkRange(ordinal, limit, maxDirectoryEntries);
  const program = [
    "import os, binascii",
    `p = ${pathArgument(path)}`,
    "more = 0",
    "for i, item in enumerate(os.ilistdir(p)):",
    ` if i < ${ordinal}: continue`,
    ` if i >= ${ordinal + limit}:`,
    "  more = 1",
    "  break",
    " m = item[1] & 61440",
    " k = 'D' if m == 16384 else ('F' if m == 32768 else 'O')",
    " s = item[3] if k == 'F' and len(item) > 3 else -1",
    " print(k + '|' + binascii.hexlify(item[0].encode()).decode() + '|' + str(s))",
    "print('E|' + str(more))",
  ].join("\n");
  return runProgram<DirectoryPage>(
    channel,
    signal,
    program,
    limit * (2 * maxNameBytes + 32) + 8,
    (output) => {
      const records = lines(output);
      const end = records.pop();
      if (
        records.length > limit ||
        (end !== "E|0" && end !== "E|1") ||
        (end === "E|1" && records.length !== limit)
      )
        malformed();
      return {
        path,
        entries: records.map(entry),
        ...(end === "E|1" ? { nextOrdinal: ordinal + records.length } : {}),
      };
    },
  );
}

export function readMicroPythonFile(
  channel: XmodemChannel,
  signal: AbortSignal,
  path: string,
  offset: number,
  length: number,
) {
  checkRange(offset, length, maxReadBytes);
  if (path === "/") throw new Error("Expected a named MicroPython file");
  const program = [
    "import binascii",
    `with open(${pathArgument(path)}, 'rb') as f:`,
    ` f.seek(${offset})`,
    ` data = f.read(${length + 1})`,
    `print(binascii.hexlify(data[:${length}]).decode() + '|' + ('1' if len(data) > ${length} else '0'))`,
  ].join("\n");
  return runProgram<FileRange>(
    channel,
    signal,
    program,
    2 * length + 4,
    (output) => {
      const [record, ...extra] = lines(output);
      if (record === undefined) malformed();
      const [encode, more, ...fields] = record.split("|");
      if (
        encode === undefined ||
        extra.length ||
        fields.length ||
        (more !== "0" && more !== "1")
      )
        malformed();
      const bytes = hex(encode, length);
      if (more === "1" && bytes.length !== length) malformed();
      return {
        path,
        offset,
        bytesBase64: bytes.toString("base64"),
        hasMore: more === "1",
      };
    },
  );
}

export function createMicroPythonFile(
  channel: XmodemChannel,
  signal: AbortSignal,
  path: string,
  bytesBase64: string,
) {
  if (path === "/") throw new Error("Expected a named MicroPython file");
  const destination = pathArgument(path);
  if (bytesBase64.length > Math.ceil(maxCreateBytes / 3) * 4)
    throw new Error("Invalid bounded MicroPython file content");
  const bytes = Buffer.from(bytesBase64, "base64");
  if (bytes.length > maxCreateBytes || bytes.toString("base64") !== bytesBase64)
    throw new Error("Invalid bounded MicroPython file content");

  const program = [
    ...writableMount,
    "def create(path, data):",
    " fs, relative, failure = resolve(path)",
    " if failure: return 'E' if failure == 'M' else failure",
    " try:",
    "  fs.stat(relative)",
    " except OSError as error:",
    "  if not error.args or error.args[0] != errno.ENOENT: return 'U'",
    " else:",
    "  return 'E'",
    " opened = False",
    " try:",
    "  with fs.open(relative, 'xb') as f:",
    "   opened = True",
    "   written = f.write(data)",
    "   f.flush()",
    "  if written != len(data): return 'U'",
    "  with fs.open(relative, 'rb') as f:",
    "   if f.read(len(data) + 1) != data: return 'U'",
    "  return 'C|' + str(written)",
    " except OSError as error:",
    "  if not opened and error.args and error.args[0] == errno.EEXIST: return 'E'",
    "  return 'U'",
    `print(create(${destination}, binascii.unhexlify('${bytes.toString("hex")}')))`,
  ].join("\n");
  return runProgram<FileCreation>(channel, signal, program, 8, (output) => {
    const [record, ...extra] = lines(output);
    if (extra.length) malformed();
    if (record === `C|${bytes.length}`)
      return { path, status: "created", bytes: bytes.length };
    if (record === "E") return { path, status: "conflict" };
    if (record === "S") return { path, status: "unsupported" };
    if (record === "U") return { path, status: "unverified" };
    return malformed();
  });
}

export function deleteMicroPythonFile(
  channel: XmodemChannel,
  signal: AbortSignal,
  path: string,
) {
  if (path === "/") throw new Error("Expected a named MicroPython file");
  const program = [
    ...writableMount,
    "def missing_leaf(fs, relative, error):",
    " if not error.args or error.args[0] != errno.ENOENT: return False",
    " parent = relative[:relative.rfind('/')] or '/'",
    " try:",
    "  return (fs.stat(parent)[0] & 61440) == 16384",
    " except OSError:",
    "  return False",
    "def remove_file(path):",
    " fs, relative, failure = resolve(path)",
    " if failure: return 'N' if failure == 'M' else failure",
    " if type(fs) is getattr(vfs, 'VfsFat', None):",
    "  for part in relative.split('/'):",
    "   if part.endswith(' ') or part.endswith('.'): return 'P'",
    " try:",
    "  mode = fs.stat(relative)[0]",
    " except OSError as error:",
    "  return 'M' if missing_leaf(fs, relative, error) else 'U'",
    " if (mode & 61440) != 32768: return 'N'",
    " try:",
    "  fs.remove(relative)",
    " except OSError:",
    "  return 'U'",
    " current, current_path, failure = resolve(path)",
    " if failure or current is not fs or current_path != relative: return 'U'",
    " try:",
    "  fs.stat(relative)",
    " except OSError as error:",
    "  if missing_leaf(fs, relative, error): return 'D'",
    " return 'U'",
    `print(remove_file(${pathArgument(path)}))`,
  ].join("\n");
  return runProgram<FileDeletion>(channel, signal, program, 3, (output) => {
    const [record, ...extra] = lines(output);
    if (extra.length) malformed();
    if (record === "D") return { path, status: "deleted" };
    if (record === "M") return { path, status: "missing" };
    if (record === "N") return { path, status: "not_file" };
    if (record === "P") return { path, status: "invalid_path" };
    if (record === "S") return { path, status: "unsupported" };
    if (record === "U") return { path, status: "unverified" };
    return malformed();
  });
}
