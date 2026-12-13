import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { checkSoak } from "./check-soak.mjs";

const sha256 = (data) => createHash("sha256").update(data).digest("hex");

// Small synthetic records test bookkeeping only. No product process or load is started.
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "swb-soak-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = {
    candidate: "a".repeat(40),
    runs: [
      "x86_64-pc-windows-msvc",
      "aarch64-apple-darwin",
      "x86_64-unknown-linux-gnu",
    ].map((target) => ({
      target,
      artifactSha256: sha256(target),
      machine: "test " + target,
      workload: "echo",
      reconnect: "none",
      handleSource: "fixture",
      roles: ["Host", "Node owner"],
      maxGapSeconds: 3600,
      limits: {
        processTreeRssBytes: 200,
        rssGrowthBytes: 0,
        handleGrowth: 0,
        controlP95Ms: 1,
        sourceQueueBytes: 5,
        readerQueueBytes: 5,
        captureQueueBytes: 5,
      },
    })),
  };
  const samples = Array.from({ length: 73 }, (_, i) => ({
    elapsedSeconds: i * 3600,
    bytesObserved: i * 100,
    bytesSent: i * 80,
    cpuPercent: 12,
    controlLatencyMs: 1,
    sourceQueueBytes: 2,
    readerQueueBytes: 3,
    captureQueueBytes: 4,
    processTreeRssBytes: 200,
    processTreeHandles: 7,
    ownedProcesses: [
      { pid: 1, role: "Host", rssBytes: 150, handles: 5 },
      { pid: 2, role: "Node owner", rssBytes: 50, handles: 2 },
    ],
  }));
  function write(patch = {}) {
    const json = JSON.stringify(plan);
    writeFileSync(join(root, "plan.json"), json);
    for (const run of plan.runs) {
      const raw =
        samples
          .map((sample) => JSON.stringify({ target: run.target, ...sample }))
          .join("\r\n") + "\r\n";
      const directory = join(root, run.target);
      mkdirSync(directory, { recursive: true });
      const result = {
        ...run,
        mode: "release",
        candidate: plan.candidate,
        planSha256: sha256(json),
        samplesSha256: sha256(raw),
        sampleCount: samples.length,
        startedAt: "2026-01-01T00:00:00Z",
        endedAt: "2026-01-04T00:00:00Z",
        ...patch,
      };
      writeFileSync(join(directory, "result.json"), JSON.stringify(result));
      writeFileSync(join(directory, "samples.jsonl"), raw);
    }
  }
  return { root, plan, samples, write };
}

test("plan and raw three-platform verification stay distinct from acceptance", async (t) => {
  const { root, plan, write } = fixture(t);
  write();
  const checked = await checkSoak("--plan", root);
  assert.equal(checked.mode, "plan");
  const report = await checkSoak("--release", root);
  assert.equal(report.mode, "manual-review");
  assert.equal(report.planSha256, checked.planSha256);
  assert.deepEqual(
    report.runs.map((run) => run.seconds),
    [259200, 259200, 259200],
  );
  assert.equal(report.runs[0].peak.captureQueueBytes, 4);
  plan.runs.pop();
  write();
  await assert.rejects(checkSoak("--plan", root), /Missing platform linux/);
});

test("the 72h sample span must fit inside the declared run window", async (t) => {
  const { root, samples, write } = fixture(t);
  for (const sample of samples) sample.elapsedSeconds += 3600;
  // Samples cover hours 1–73, but the run ended at hour 72.
  write();
  await assert.rejects(checkSoak("--release", root), /72h/);
  write({ endedAt: "2026-01-04T01:00:00Z" });
  const report = await checkSoak("--release", root);
  assert.equal(report.runs[0].seconds, 259200);
  write({ endedAt: "2026-01-04T02:00:00.001Z" });
  await assert.rejects(checkSoak("--release", root), /72h/);
  samples[0].elapsedSeconds += 0.001;
  write({ endedAt: "2026-01-04T01:00:00Z" });
  await assert.rejects(checkSoak("--release", root), /out-of-order/);
});

test("fractional timestamps tolerate rounding but not a real gap or a short run", async (t) => {
  const { root, samples, write } = fixture(t);
  for (const sample of samples) sample.elapsedSeconds += 3000.1;
  const end = { endedAt: "2026-01-04T00:50:00.100Z" };
  write(end);
  await checkSoak("--release", root);
  samples[1].elapsedSeconds += 0.001;
  write(end);
  await assert.rejects(checkSoak("--release", root), /out-of-order/);
  samples[1].elapsedSeconds -= 0.001;
  samples.at(-1).elapsedSeconds -= 0.001;
  write(end);
  await assert.rejects(checkSoak("--release", root), /72h/);
});

test("latency uses nearest rank and stops at the first undeclared sample", async (t) => {
  const { root, plan, samples, write } = fixture(t);
  for (const run of plan.runs) run.limits.controlP95Ms = 70;
  for (const [i, sample] of samples.entries())
    sample.controlLatencyMs = samples.length - i;
  write();
  const report = await checkSoak("--release", root);
  assert.equal(report.runs[0].controlP95Ms, 70);
  delete samples[2].cpuPercent;
  write({ sampleCount: 2 });
  await assert.rejects(
    checkSoak("--release", root),
    /Sample 3: Invalid sample count/,
  );
});

test("rehearsals, stale plans, different releases and truncated samples cannot substitute for a fixed candidate", async (t) => {
  const { root, write } = fixture(t);
  for (const [patch, pattern] of [
    [{ mode: "rehearsal" }, /release/],
    [{ candidate: "b".repeat(40) }, /candidate/],
    [{ artifactSha256: "a".repeat(64) }, /artifactSha256/],
    [{ samplesSha256: "a".repeat(64) }, /Changed samples/],
    [{ planSha256: "b".repeat(64) }, /Changed plan/],
    [{ sampleCount: 74 }, /sample count/],
    [{ endedAt: "2026-01-01T00:10:00Z" }, /72h/],
  ]) {
    write(patch);
    await assert.rejects(checkSoak("--release", root), pattern);
  }
});

test("missing data, clock gaps, process totals, queue peaks and resource growth are checked against raw samples", async (t) => {
  const { root, plan, samples, write } = fixture(t);
  const initial = structuredClone(samples);
  for (const [alter, pattern] of [
    [(s) => s.pop(), /72h/],
    [(s) => (s[1].target = "aarch64-apple-darwin"), /sample target/],
    [(s) => s.splice(15, 1), /out-of-order/],
    [(s) => (s[10].elapsedSeconds = 9 * 3600), /out-of-order/],
    [(s) => (s[3].bytesSent = 0), /Counter reset/],
    [(s) => delete s[3].cpuPercent, /cpuPercent/],
    [(s) => delete s[3].ownedProcesses[1].handles, /handles/],
    [(s) => (s[3].ownedProcesses[1].pid = 1), /PID/],
    [(s) => s[3].ownedProcesses.pop(), /Missing process roles/],
    [(s) => (s[3].processTreeRssBytes = 190), /tree RSS/],
    [(s) => (s[3].captureQueueBytes = 6), /captureQueueBytes exceeds/],
    [
      (s) => {
        s.at(-1).ownedProcesses[0].handles++;
        s.at(-1).processTreeHandles++;
      },
      /handleGrowth exceeds/,
    ],
    [
      (s) => s.forEach((sample) => (sample.controlLatencyMs = 2)),
      /controlP95Ms exceeds/,
    ],
  ]) {
    samples.splice(0, samples.length, ...structuredClone(initial));
    alter(samples);
    write();
    await assert.rejects(checkSoak("--release", root), pattern);
  }
  delete plan.runs[0].limits.handleGrowth;
  write();
  await assert.rejects(checkSoak("--plan", root), /handleGrowth/);
});
