import assert from "node:assert/strict";
import test from "node:test";
import { readHostStartupHandoff } from "./host-startup-handoff.mjs";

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
