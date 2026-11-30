import assert from "node:assert/strict";
import test from "node:test";
import {
  listMicroPythonDirectory,
  readMicroPythonFile,
} from "../packages/plugin-sdk/examples/reference-device-files/micropython.ts";

const greeting = "\r\nraw REPL; CTRL-B to exit\r\n>";
const restored = "\r\nMicroPython v1.29.0\r\n>>> ";
const signal = () => new AbortController().signal;

function peer(...replies) {
  const writes = [];
  return {
    writes,
    async read() {
      const next = replies.shift();
      return next === undefined ? undefined : Buffer.from(next);
    },
    async write(bytes) {
      writes.push(Buffer.from(bytes));
    },
  };
}

function sentProgram(writes) {
  assert.deepEqual(writes[0], Buffer.of(1));
  assert.deepEqual(writes.at(-1), Buffer.of(2));
  const command = Buffer.concat(writes.slice(1, -1));
  assert.equal(command.at(-1), 4);
  assert.equal(command.indexOf(4), command.length - 1);
  const match = /^exec\(("(?:[^"\\]|\\.)*"), \{\}\)$/su.exec(
    command.subarray(0, -1).toString("ascii"),
  );
  assert.ok(match);
  return JSON.parse(match[1]);
}

test("lists a bounded page from fragmented raw framing with Unicode names", async () => {
  const name = "测试";
  const device = peer(
    greeting.slice(0, -1),
    ">",
    "O",
    `KD|${Buffer.from(name).toString("hex")}|-1\r\nF|612e62696e|7\r\nE|1\r\n\x04`,
    "\x04>",
    restored,
  );
  assert.deepEqual(
    await listMicroPythonDirectory(device, signal(), "/flash", 4, 2),
    {
      outcome: "completed",
      console: "restored",
      path: "/flash",
      entries: [
        { name, kind: "directory" },
        { name: "a.bin", kind: "file", size: "7" },
      ],
      nextOrdinal: 6,
    },
  );
  const program = sentProgram(device.writes);
  assert.match(program, /os\.ilistdir\(p\)/u);
  assert.match(program, /if i >= 6:/u);
  assert.ok(device.writes.slice(1, -1).every(({ length }) => length <= 256));
});

test("reads exact binary bytes and uses a coded filename instead of Python source interpolation", async () => {
  const path = "/flash/报'告.bin";
  const device = peer(greeting, "OK0004ff0a|1\r\n\x04\x04>", restored);
  assert.deepEqual(await readMicroPythonFile(device, signal(), path, 19, 4), {
    outcome: "completed",
    console: "restored",
    path,
    offset: 19,
    bytesBase64: Buffer.of(0, 4, 255, 10).toString("base64"),
    hasMore: true,
  });
  const program = sentProgram(device.writes);
  assert.ok(program.includes(Buffer.from(path).toString("hex")));
  assert.ok(!program.includes(path));
  assert.match(program, /f\.seek\(19\)/u);
  assert.match(program, /f\.read\(5\)/u);
});

test("an unexpected command acknowledgement stops without resending or attempting an unsafe exit", async () => {
  const device = peer(greeting, "NO");
  assert.deepEqual(
    await readMicroPythonFile(device, signal(), "/flash/a", 0, 4),
    {
      outcome: "failed",
      errorCode: "MICROPYTHON_REPL_INVALID",
      commandStatus: "unconfirmed",
      console: "unconfirmed",
    },
  );
  const bytes = Buffer.concat(device.writes);
  assert.equal(bytes.filter((byte) => byte === 4).length, 1);
  assert.equal(bytes.includes(2), false);
  assert.equal(bytes.includes(3), false);
});

test("a device exception reports a restored console while a false raw prompt never sends a program", async () => {
  const device = peer(greeting, "OK\x04OSError: 2\r\n\x04>", restored);
  assert.deepEqual(
    await readMicroPythonFile(device, signal(), "/missing", 0, 4),
    {
      outcome: "failed",
      errorCode: "MICROPYTHON_FILE_ERROR",
      commandStatus: "accepted",
      console: "restored",
    },
  );
  assert.deepEqual(device.writes.at(-1), Buffer.of(2));
  const unready = peer(">>> ");
  const result = await listMicroPythonDirectory(unready, signal(), "/", 0, 1);
  assert.equal(result.outcome, "failed");
  assert.equal(result.commandStatus, "not_sent");
  assert.deepEqual(unready.writes, [Buffer.of(1)]);
});

test("rejects unchecked paths and range overflow before writing to the link", () => {
  const device = peer();
  for (const path of ["flash/a", "/flash//a", "/flash/../a", "/flash/a\u0004b"])
    assert.throws(
      () => readMicroPythonFile(device, signal(), path, 0, 4),
      /path/u,
    );
  assert.throws(
    () => readMicroPythonFile(device, signal(), "/safe", 0x7fffffff, 1),
    /bounded/u,
  );
  assert.deepEqual(device.writes, []);
});

test("keeps command acceptance separate if the friendly prompt cannot be verified", async () => {
  const device = peer(greeting, "OK|0\r\n\x04\x04>");
  assert.deepEqual(
    await readMicroPythonFile(device, signal(), "/empty", 0, 4),
    {
      outcome: "failed",
      errorCode: "MICROPYTHON_REPL_TIMEOUT",
      commandStatus: "accepted",
      console: "unconfirmed",
    },
  );
  assert.deepEqual(device.writes.at(-1), Buffer.of(2));
});

test("cancellation before the new raw prompt prevents the command and cleanup writes", async () => {
  const cancellation = new AbortController();
  const device = peer();
  device.read = async () => {
    cancellation.abort();
    return Buffer.from(greeting);
  };
  await assert.rejects(
    listMicroPythonDirectory(device, cancellation.signal, "/", 0, 1),
    { name: "AbortError" },
  );
  assert.deepEqual(device.writes, [Buffer.of(1)]);
});
