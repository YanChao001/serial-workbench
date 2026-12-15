import assert from "node:assert/strict";
import test from "node:test";
import { simulateResponseFault } from "../packages/plugin-sdk/examples/reference-automation/response-fault.ts";
import { readExpectedResponse } from "../packages/plugin-sdk/examples/reference-automation/session-response.ts";

test("flips one bit or inverts the selected checksum byte without touching the source view", () => {
  const source = Buffer.from([0xff, 0x80, 0x01, 0x81, 0]);
  const expected = source.subarray(1, 4);
  const flip = simulateResponseFault(expected, 50, {
    kind: "flip",
    byte: 0,
    bit: 7,
  });
  assert.deepEqual(flip, {
    outcome: "mismatch",
    frames: [{ atMs: 0, bytes: Uint8Array.of(0, 1, 0x81) }],
  });
  const checksum = simulateResponseFault(expected, 50, {
    kind: "checksum",
    byte: 2,
  });
  assert.deepEqual(checksum.frames[0].bytes, Uint8Array.of(0x80, 1, 0x7e));
  assert.deepEqual([...source], [0xff, 0x80, 1, 0x81, 0]);
});

test("loss emits no frame and duplicates have independent storage", () => {
  const input = new Uint8Array(256).fill(1);
  assert.deepEqual(simulateResponseFault(input, 5000, { kind: "drop" }), {
    outcome: "timeout",
    frames: [],
  });
  const output = simulateResponseFault(input, 5000, { kind: "duplicate" });
  assert.equal(output.outcome, "duplicate");
  assert.deepEqual(
    output.frames.map(({ atMs }) => atMs),
    [0, 0],
  );
  output.frames[0].bytes[255] = 2;
  assert.equal(input[255], 1);
  assert.deepEqual(output.frames[1].bytes, input);
});

test("rejects out-of-range indices, durations and frame lengths", () => {
  const input = Uint8Array.of(1);
  for (const fault of [
    { kind: "flip", byte: -1, bit: 0 },
    { kind: "flip", byte: 0, bit: 8 },
    { kind: "flip", byte: 0, bit: 0.5 },
    { kind: "checksum", byte: 1 },
    { kind: "delay", milliseconds: -1 },
    { kind: "delay", milliseconds: 120001 },
    { kind: "delay", milliseconds: NaN },
  ])
    assert.throws(() => simulateResponseFault(input, 50, fault), RangeError);
  for (const timeout of [49, 5001])
    assert.throws(
      () => simulateResponseFault(input, timeout, { kind: "drop" }),
      RangeError,
    );
  for (const length of [0, 257])
    assert.throws(
      () => simulateResponseFault(new Uint8Array(length), 50, { kind: "drop" }),
      RangeError,
    );
});

test("the automation reader agrees on corruption and the inclusive response deadline", async () => {
  const expected = Buffer.from([0x53]);
  const session = { hostId: "host", sessionId: "echo", sessionEpoch: "1" };
  for (const [fault, outcome, observed] of [
    [{ kind: "flip", byte: 0, bit: 0 }, "mismatch", "unexpected_response"],
    [{ kind: "delay", milliseconds: 0 }, "matched", "matched"],
    [{ kind: "delay", milliseconds: 50 }, "matched", "matched"],
    [{ kind: "delay", milliseconds: 51 }, "late", "response_timeout"],
    [{ kind: "delay", milliseconds: 120000 }, "late", "response_timeout"],
  ]) {
    const simulated = simulateResponseFault(expected, 50, fault);
    assert.equal(simulated.outcome, outcome);
    const [{ bytes, atMs }] = simulated.frames;
    const payload = { operationId: "write" };
    const events = [
      { ...session, eventSeq: "1", kind: "tx_intent", payload },
      {
        ...session,
        eventSeq: "2",
        kind: "tx",
        payload,
        time: { clockId: "fixture", sourceMonoNs: "0" },
      },
      {
        ...session,
        eventSeq: "3",
        kind: "rx",
        payload: {
          byteStart: "0",
          byteEnd: "1",
          bytesBase64: Buffer.from(bytes).toString("base64"),
        },
        time: { clockId: "fixture", sourceMonoNs: String(atMs * 1_000_000) },
      },
    ];
    const task = {
      signal: new AbortController().signal,
      streams: {
        read: async () => ({ events, nextEventSeq: "4", hasMore: false }),
      },
    };
    const { result } = await readExpectedResponse(
      task,
      session,
      "write",
      expected,
      "1",
      50,
      1,
    );
    assert.equal(result.outcome, observed);
    assert.equal(Boolean(result.lateResponse), atMs === 51);
  }
});
