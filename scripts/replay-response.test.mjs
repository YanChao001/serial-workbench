import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  parseResponseFaultFile,
  responseFaultFileMaxBytes,
} from "../packages/plugin-sdk/examples/reference-automation/response-fault-file.ts";
import { replayResponse } from "./replay-response.mjs";

const frame = { hex: "53 A5", atMs: 0 };
const sample = {
  version: 1,
  kind: "offline-response-fault",
  suite: "Example",
  case: "Check",
  round: 1,
  step: 1,
  expectedHex: frame.hex,
  timeoutMs: 50,
  fault: { kind: "duplicate" },
  frames: [frame, frame],
  outcome: "duplicate",
};

async function checkReplay(input, outcome, observed) {
  const report = await replayResponse(input);
  assert.equal(report.simulated, outcome);
  assert.equal(report.observed, observed);
  assert.equal(report.lateResponse, outcome === "late");
  assert.equal(report.remainingFrames, outcome === "duplicate" ? 1 : 0);
  const end = input.frames.reduce(
    (sum, { hex }) => sum + hex.split(" ").length,
    0,
  );
  assert.equal(report.sameSessionRecovery, "matched");
  assert.equal(report.sameSessionSource.sessionEpoch, "1");
  assert.equal(report.sameSessionSource.byteStart, String(end));
  assert.equal(
    report.sameSessionSource.byteEnd,
    String(end + input.expectedHex.split(" ").length),
  );
  assert.equal(report.recovery, "matched");
  assert.equal(report.ok, true);
}

test("replays native faults and verifies recovery in both the original and a clean session", async () => {
  const samples = JSON.parse(
    readFileSync(
      new URL("./fixtures/response-faults.json", import.meta.url),
      "utf8",
    ),
  );
  const expected = [
    [{ kind: "flip", byte: 0, bit: 0 }, "mismatch", "unexpected_response"],
    [{ kind: "checksum", byte: 1 }, "mismatch", "unexpected_response"],
    [{ kind: "drop" }, "timeout", "response_timeout"],
    [{ kind: "delay", milliseconds: 800 }, "late", "response_timeout"],
    [{ kind: "duplicate" }, "duplicate", "matched"],
  ];
  assert.equal(samples.length, expected.length);
  for (const [i, [fault, outcome, observed]] of expected.entries()) {
    const input = parseResponseFaultFile(JSON.stringify(samples[i]));
    assert.deepEqual(input.fault, fault);
    assert.equal(input.expectedHex, "55 AA");
    assert.equal(input.timeoutMs, 400);
    assert.equal(input.round, i + 1);
    assert.equal(input.step, 1);
    await checkReplay(input, outcome, observed);
  }
});

test("matches a response at the deadline and rejects the maximum delay", async () => {
  for (const [milliseconds, outcome, observed] of [
    [50, "matched", "matched"],
    [120000, "late", "response_timeout"],
  ]) {
    const fault = { kind: "delay", milliseconds };
    const frames = [{ ...frame, atMs: milliseconds }];
    const input = parseResponseFaultFile(
      JSON.stringify({ ...sample, fault, frames, outcome }),
    );
    await checkReplay(input, outcome, observed);
  }
});

test("CLI reports unconsumed duplicate and rejects inconsistent or oversized files", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "swb-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "sample.json");
  const run = (text) => {
    writeFileSync(path, text);
    return spawnSync(
      process.execPath,
      [fileURLToPath(new URL("./replay-response.mjs", import.meta.url)), path],
      { encoding: "utf8" },
    );
  };
  const result = run(JSON.stringify(sample));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    mode: "offline",
    suite: sample.suite,
    case: sample.case,
    round: 1,
    step: 1,
    simulated: "duplicate",
    observed: "matched",
    remainingFrames: 1,
    lateResponse: false,
    sameSessionRecovery: "matched",
    sameSessionSource: {
      hostId: "offline",
      sessionId: "replay",
      sessionEpoch: "1",
      direction: "rx",
      eventStart: "7",
      eventEnd: "8",
      byteStart: "4",
      byteEnd: "6",
    },
    recovery: "matched",
    ok: true,
  });
  for (const text of [
    JSON.stringify({ ...sample, frames: [frame] }),
    JSON.stringify(sample).padEnd(responseFaultFileMaxBytes + 1),
  ]) {
    const rejected = run(text);
    assert.equal(rejected.status, 1);
    assert.equal(rejected.stdout, "");
    assert.ok(rejected.stderr);
  }
});
