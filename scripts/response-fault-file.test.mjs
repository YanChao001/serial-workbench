import assert from "node:assert/strict";
import test from "node:test";
import {
  createResponseFaultFile,
  parseResponseFaultFile,
  responseFaultFileMaxBytes,
} from "../packages/plugin-sdk/examples/reference-automation/response-fault-file.ts";

const original = {
  version: 1,
  kind: "offline-response-fault",
  suite: "串口自检",
  case: "Read",
  round: 2,
  step: 1,
  source: { kind: "csv", row: 25 },
  expectedHex: "00 A5",
  timeoutMs: 50,
  fault: { kind: "flip", byte: 1, bit: 7 },
  frames: [{ atMs: 0, hex: "00 25" }],
  outcome: "mismatch",
};

test("replays a v1 panel export independently of JSON property order", () => {
  const sample = Object.fromEntries(Object.entries(original).reverse());
  sample.fault = { bit: 7, byte: 1, kind: "flip" };
  sample.frames = [{ hex: "00 25", atMs: 0 }];
  assert.deepEqual(parseResponseFaultFile(JSON.stringify(sample)), original);
  assert.deepEqual(
    createResponseFaultFile({ ...sample, expectedHex: "00a5" }),
    original,
  );
});

test("round trips all faults with optional provenance and maximum payload", () => {
  for (const fault of [
    original.fault,
    { kind: "duplicate" },
    { kind: "checksum", byte: 255 },
    { kind: "drop" },
    { kind: "delay", milliseconds: 5000 },
    { kind: "delay", milliseconds: 120000 },
  ]) {
    for (const source of [undefined, { kind: "table", row: 16 }]) {
      const sample = createResponseFaultFile({
        suite: "串".repeat(96),
        case: "测".repeat(96),
        round: 16,
        step: 64,
        expectedHex: "ff".repeat(256),
        timeoutMs: 5000,
        fault,
        source,
      });
      assert.deepEqual(
        parseResponseFaultFile(JSON.stringify(sample, null, 2)),
        sample,
      );
    }
  }
});

test("rejects invalid metadata, invalid simulator inputs and fabricated output", () => {
  for (const change of [
    { version: 2 },
    { kind: "response" },
    { extra: true },
    { suite: " padded" },
    { case: "" },
    { case: "a".repeat(97) },
    { round: 0 },
    { round: 17 },
    { step: 1.5 },
    { step: 65 },
    { source: null },
    { source: { kind: "csv", row: 1 } },
    { source: { kind: "table", row: 3 } },
    { source: { kind: "file", row: 1 } },
    { expectedHex: "GG" },
    { expectedHex: "01 A5" },
    { timeoutMs: 49 },
    { fault: { kind: "other" } },
    { fault: { kind: "flip", byte: 2, bit: 7 } },
    { fault: { ...original.fault, bit: 8 } },
    { fault: { ...original.fault, extra: true } },
    { frames: [] },
    { frames: [{ atMs: 1, hex: "00 25" }] },
    { frames: [{ atMs: 0, hex: "00 A5" }] },
    { outcome: "matched" },
  ])
    assert.throws(
      () => parseResponseFaultFile(JSON.stringify({ ...original, ...change })),
      JSON.stringify(change),
    );
  for (const text of ["{", "null", "[]"])
    assert.throws(() => parseResponseFaultFile(text));
});

test("bounds UTF-8 bytes including whitespace before parsing", () => {
  const json = JSON.stringify(original);
  const full =
    json + " ".repeat(responseFaultFileMaxBytes - Buffer.byteLength(json));
  assert.deepEqual(parseResponseFaultFile(full), original);
  assert.throws(() => parseResponseFaultFile(full + " "), RangeError);
});
