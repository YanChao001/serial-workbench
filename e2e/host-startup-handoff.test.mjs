import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import {
  readHostStartupHandoff,
  spawnHostWithHandoff,
} from "./host-startup-handoff.mjs";

const description = "test handoff";

function prefix(length) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(length);
  return bytes;
}

function frame(json) {
  const payload = Buffer.from(json);
  return Buffer.concat([prefix(payload.length), payload]);
}

async function startSyntheticHost(t, bytes, keepOpen) {
  const temporary = resolve(tmpdir());
  const directory = await mkdtemp(join(temporary, "swb-handoff-test-"));
  assert.equal(dirname(directory), temporary);

  const script = `
    const assert = require("node:assert/strict");
    const { fstatSync, writeSync } = require("node:fs");
    if (process.platform !== "win32") {
      assert.ok(fstatSync(1).isFIFO(), "The inherited stdout must be a Unix FIFO");
    }
    const bytes = Buffer.from(process.argv[1], "base64");
    writeSync(1, bytes.subarray(0, 2));
    writeSync(1, bytes.subarray(2));
    if (process.argv[2] === "keep-open") setInterval(() => {}, 1000);
  `;
  const starting = (async () => {
    if (process.platform !== "win32")
      assert.equal((await stat(directory)).mode & 0o077, 0);
    return spawnHostWithHandoff(
      process.execPath,
      ["-e", script, bytes.toString("base64"), keepOpen ? "keep-open" : "exit"],
      directory,
    );
  })();
  t.after(async () => {
    try {
      const child = await starting.catch(() => undefined);
      if (child) {
        if (child.host.exitCode === null && child.host.signalCode === null)
          child.host.kill();
        await child.completed.catch(() => {});
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
  return starting;
}

test(
  "reads a child handoff through its inherited stdout while the child remains alive",
  { timeout: 10_000 },
  async (t) => {
    const entry = { clientId: "synthetic-host" };
    const { host, stdout, completed } = await startSyntheticHost(
      t,
      frame(JSON.stringify(entry)),
      true,
    );
    if (process.platform === "win32") assert.equal(stdout, host.stdout);
    assert.deepEqual(await readHostStartupHandoff(stdout, description), entry);
    assert.equal(host.exitCode, null);
    assert.equal(host.signalCode, null);
    assert.equal(host.kill(), true);
    await completed;
  },
);

test(
  "child exit before a complete frame releases the parent reader",
  { timeout: 10_000 },
  async (t) => {
    const { stdout, completed } = await startSyntheticHost(
      t,
      prefix(2).subarray(0, 3),
      false,
    );
    await assert.rejects(readHostStartupHandoff(stdout, description), {
      message: "Host exited before returning its test handoff",
    });
    assert.deepEqual(await completed, [0, null]);
  },
);

test("reads fragmented startup JSON without waiting for Host exit", async () => {
  const entry = { clientId: "测试" };
  const bytes = frame(JSON.stringify(entry));
  async function* stdout() {
    yield bytes.subarray(0, 2);
    yield bytes.subarray(2, 18);
    yield bytes.subarray(18);
    assert.fail("The handoff reader requested stdout after the complete frame");
  }
  assert.deepEqual(await readHostStartupHandoff(stdout(), description), entry);
});

test("accepts the payload limit and rejects invalid lengths and oversize chunks", async () => {
  const content = "x".repeat(2046);
  const accepted = frame(JSON.stringify(content));
  assert.equal(accepted.length, 2052);
  assert.equal(await readHostStartupHandoff([accepted], description), content);
  for (const length of [0, 2049]) {
    await assert.rejects(
      readHostStartupHandoff([prefix(length)], description),
      { message: "Invalid test handoff size" },
    );
  }
  await assert.rejects(
    readHostStartupHandoff([Buffer.alloc(2053)], description),
    { message: "test handoff exceeded its size limit" },
  );
});

test("rejects bytes after the payload in the completing chunk", async () => {
  const bytes = Buffer.concat([frame("{}"), Buffer.from("x")]);
  await assert.rejects(readHostStartupHandoff([bytes], description), {
    message: "Unexpected trailing test handoff data",
  });
});

test("rejects EOF before a complete header or payload", async () => {
  const bytes = frame("{}");
  for (const length of [0, 3, 5]) {
    await assert.rejects(
      readHostStartupHandoff([bytes.subarray(0, length)], description),
      { message: "Host exited before returning its test handoff" },
    );
  }
});

test("keeps invalid startup JSON contents out of errors", async () => {
  await assert.rejects(
    readHostStartupHandoff([frame('{"credential":"test-token",')], description),
    { message: "Invalid test handoff JSON" },
  );
});
