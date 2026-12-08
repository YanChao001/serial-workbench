import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { withHostCapacity } from "../packages/plugin-sdk/examples/reference-device-files/main.ts";
import {
  createMicroPythonFile,
  deleteMicroPythonFile,
  listMicroPythonDirectory,
  readMicroPythonFile,
} from "../packages/plugin-sdk/examples/reference-device-files/micropython.ts";

const greeting = "\r\nraw REPL; CTRL-B to exit\r\n>";
const restored = "\r\nMicroPython v1.29.0\r\n>>> ";
const signal = () => new AbortController().signal;

test("waits for Host capacity without changing the child write or read cursor", async () => {
  const busy = Object.assign(new Error("Capacity unavailable"), {
    code: "HOST_BUSY",
  });
  const intent = { actionId: "session.tx", params: { bytesBase64: "BA==" } };
  const operation = { operationId: "first" };
  const selector = { operationId: operation.operationId };
  const cursor = { startEventSeq: "51" };
  let admitted;
  let sameIntentRetries = 0;
  let polls = 0;
  let pageReads = 0;
  const task = withHostCapacity({
    signal: signal(),
    actions: {
      async invokeChild(next) {
        if (!admitted) {
          admitted = next;
          throw busy;
        }
        assert.equal(next, admitted);
        sameIntentRetries++;
        return operation;
      },
    },
    operations: {
      async get(next) {
        assert.equal(next, selector);
        if (++polls === 1) throw busy;
        return operation;
      },
    },
    streams: {
      async read(next) {
        assert.equal(next, cursor);
        if (++pageReads === 1) throw busy;
        return { nextEventSeq: "52" };
      },
    },
  });
  assert.equal(await task.actions.invokeChild(intent), operation);
  assert.equal(admitted, intent);
  assert.equal(sameIntentRetries, 1);
  assert.equal(await task.operations.get(selector), operation);
  assert.deepEqual(await task.streams.read(cursor), { nextEventSeq: "52" });
  assert.equal(polls, 2);
  assert.equal(pageReads, 2);
});

test("does not retry a different error or issue a new request after cancellation", async () => {
  const controller = new AbortController();
  const denied = Object.assign(new Error("Revoked"), {
    code: "PERMISSION_DENIED",
  });
  let calls = 0;
  const task = withHostCapacity({
    signal: controller.signal,
    actions: {
      async invokeChild() {
        calls++;
        throw denied;
      },
    },
    operations: {
      async get() {
        calls++;
        controller.abort();
        throw Object.assign(new Error("Capacity unavailable"), {
          code: "HOST_BUSY",
        });
      },
    },
    streams: {},
  });
  await assert.rejects(
    task.actions.invokeChild({}),
    (error) => error === denied,
  );
  await assert.rejects(task.operations.get({}), { name: "AbortError" });
  assert.equal(calls, 2);
});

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
  const name = "\uFEFF测试";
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

test("creates a binary file using a single bounded fixed program", async () => {
  const path = "/flash/a'new.bin";
  const bytes = Buffer.of(0, 4, 255, 10);
  const device = peer(greeting, "O", "KC|4\r\n\x04", "\x04>", restored);
  assert.deepEqual(
    await createMicroPythonFile(
      device,
      signal(),
      path,
      bytes.toString("base64"),
    ),
    {
      outcome: "completed",
      console: "restored",
      path,
      status: "created",
      bytes: 4,
    },
  );
  const program = sentProgram(device.writes);
  assert.ok(program.includes(Buffer.from(path).toString("hex")));
  assert.ok(!program.includes(path));
  assert.match(program, /unhexlify\('0004ff0a'\)/u);
  assert.match(program, /f\.read\(len\(data\) \+ 1\)/u);
  assert.doesNotMatch(program, /rename|remove|'wb'/u);
});

test("keeps creation conflicts, unsupported mounts and uncertain device writes distinct", async () => {
  const path = "/flash/new";
  for (const [reply, status] of [
    ["E", "conflict"],
    ["S", "unsupported"],
    ["U", "unverified"],
  ]) {
    const device = peer(greeting, `OK${reply}\r\n\x04\x04>`, restored);
    assert.deepEqual(await createMicroPythonFile(device, signal(), path, ""), {
      outcome: "completed",
      console: "restored",
      path,
      status,
    });
    sentProgram(device.writes);
  }
});

test("bounds creation bytes and verifies the exact count even for an empty file", async () => {
  const path = "/new";
  for (const invalid of [
    "AA",
    "AB==",
    "AA==\n",
    Buffer.alloc(4097).toString("base64"),
  ]) {
    const device = peer();
    assert.throws(
      () => createMicroPythonFile(device, signal(), path, invalid),
      /content/u,
    );
    assert.deepEqual(device.writes, []);
  }
  const root = peer();
  assert.throws(() => createMicroPythonFile(root, signal(), "/", ""), /named/u);
  assert.deepEqual(root.writes, []);
  for (const length of [0, 4096]) {
    const device = peer(greeting, `OKC|${length}\r\n\x04\x04>`, restored);
    const bytes = Buffer.alloc(length, 255);
    assert.deepEqual(
      await createMicroPythonFile(
        device,
        signal(),
        path,
        bytes.toString("base64"),
      ),
      {
        outcome: "completed",
        console: "restored",
        path,
        status: "created",
        bytes: length,
      },
    );
    assert.ok(
      sentProgram(device.writes).includes(
        `unhexlify('${bytes.toString("hex")}')`,
      ),
    );
    assert.ok(
      device.writes.slice(1, -1).every(({ length: size }) => size <= 256),
    );
  }
  const badCount = peer(greeting, "OKC|1\r\n\x04\x04>", restored);
  assert.deepEqual(await createMicroPythonFile(badCount, signal(), path, ""), {
    outcome: "failed",
    errorCode: "MICROPYTHON_REPL_INVALID",
    commandStatus: "accepted",
    console: "restored",
  });
});

test("losing the create receipt after acceptance never submits again or attempts unsafe cleanup", async () => {
  const device = peer(greeting, "OKC|1\r\n");
  assert.deepEqual(
    await createMicroPythonFile(device, signal(), "/new", "AA=="),
    {
      outcome: "failed",
      errorCode: "MICROPYTHON_REPL_TIMEOUT",
      commandStatus: "accepted",
      console: "unconfirmed",
    },
  );
  const writes = Buffer.concat(device.writes);
  assert.equal(writes.filter((byte) => byte === 4).length, 1);
  assert.equal(writes.includes(2), false);
  assert.equal(writes.includes(3), false);
});

test("deletion keeps a verified removal, prior absence and refusal distinct", async () => {
  const path = "/flash/new.bin";
  for (const [reply, status] of [
    ["D", "deleted"],
    ["M", "missing"],
    ["N", "not_file"],
    ["P", "invalid_path"],
    ["S", "unsupported"],
    ["U", "unverified"],
  ]) {
    const device = peer(greeting, "O", `K${reply}\r\n\x04\x04>`, restored);
    assert.deepEqual(await deleteMicroPythonFile(device, signal(), path), {
      outcome: "completed",
      console: "restored",
      path,
      status,
    });
    const program = sentProgram(device.writes);
    assert.ok(program.includes(Buffer.from(path).toString("hex")));
    assert.ok(!program.includes(path));
    assert.equal(program.match(/fs\.remove\(/gu)?.length, 1);
    assert.doesNotMatch(program, /fs\.rmdir|fs\.rename/u);
  }
});

test("validates deletion target syntax and does not resume a truncated result", async () => {
  const idle = peer();
  assert.throws(() => deleteMicroPythonFile(idle, signal(), "/"), /named/u);
  assert.throws(
    () => deleteMicroPythonFile(idle, signal(), "/flash/../a"),
    /path/u,
  );
  assert.deepEqual(idle.writes, []);

  const device = peer(greeting, "OKD\r\n\x04");
  assert.deepEqual(
    await deleteMicroPythonFile(device, signal(), "/flash/new.bin"),
    {
      outcome: "failed",
      errorCode: "MICROPYTHON_REPL_TIMEOUT",
      commandStatus: "accepted",
      console: "unconfirmed",
    },
  );
  const writes = Buffer.concat(device.writes);
  assert.equal(writes.filter((byte) => byte === 4).length, 1);
  assert.equal(writes.includes(2), false);
  assert.equal(writes.includes(3), false);
});

const python = process.env.SWB_TEST_PYTHON;
test(
  "executes generated create and delete programs against independent filesystem faults",
  { skip: !python },
  async () => {
    const programs = [];
    for (const [path, bytesBase64] of [
      ["/flash/new.bin", "AAT/Cg=="],
      ["/flash/new.bin", ""],
      ["/flash", ""],
    ]) {
      const device = peer(greeting, "OKE\r\n\x04\x04>", restored);
      await createMicroPythonFile(device, signal(), path, bytesBase64);
      programs.push(sentProgram(device.writes));
    }
    for (const path of ["/flash/new.bin", "/flash", "/flash/new.bin."]) {
      const device = peer(greeting, "OKM\r\n\x04\x04>", restored);
      await deleteMicroPythonFile(device, signal(), path);
      programs.push(sentProgram(device.writes));
    }
    const fixture = fileURLToPath(
      new URL(
        "./test-fixtures/micropython-device-files-peer.py",
        import.meta.url,
      ),
    );
    const run = spawnSync(python, ["-X", "utf8", fixture], {
      input: JSON.stringify(programs),
      encoding: "utf8",
    });
    assert.ifError(run.error);
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /isolated generated-program checks passed/u);
  },
);
