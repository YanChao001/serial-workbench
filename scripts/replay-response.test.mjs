import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

test("replays exported faults and recovers with a clean session", async () => {
  for (const [fault, frames, outcome, observed] of [
    [
      { kind: "flip", byte: 0, bit: 0 },
      [{ ...frame, hex: "52 A5" }],
      "mismatch",
      "unexpected_response",
    ],
    [
      { kind: "checksum", byte: 1 },
      [{ ...frame, hex: "53 5A" }],
      "mismatch",
      "unexpected_response",
    ],
    [{ kind: "drop" }, [], "timeout", "response_timeout"],
    [
      { kind: "delay", milliseconds: 50 },
      [{ ...frame, atMs: 50 }],
      "matched",
      "matched",
    ],
    [
      { kind: "delay", milliseconds: 120000 },
      [{ ...frame, atMs: 120000 }],
      "late",
      "response_timeout",
    ],
  ]) {
    const input = parseResponseFaultFile(
      JSON.stringify({ ...sample, fault, frames, outcome }),
    );
    const report = await replayResponse(input);
    assert.equal(report.simulated, outcome);
    assert.equal(report.observed, observed);
    assert.equal(report.lateResponse, outcome === "late");
    assert.equal(report.remainingFrames, 0);
    assert.equal(report.recovery, "matched");
    assert.equal(report.ok, true);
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
