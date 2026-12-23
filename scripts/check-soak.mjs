import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { targetPlatform } from "./components-build.mjs";
import {
  evidencePath,
  latencyPercentiles,
  measurement,
  validateEvidence,
} from "./test-host-scenarios.mjs";

const duration = 72 * 60 * 60;
const queues = ["sourceQueueBytes", "readerQueueBytes", "captureQueueBytes"];
const budgets = [
  "processTreeRssBytes",
  ...queues,
  "rssGrowthBytes",
  "handleGrowth",
  "controlP95Ms",
];
const json = (root, path) =>
  JSON.parse(readFileSync(evidencePath(root, path), "utf8"));
const requiredText = (value) =>
  typeof value === "string" && value.trim().length > 0;
function count(value, field) {
  assert.ok(Number.isSafeInteger(value) && value >= 0, "Invalid " + field);
  return value;
}

// 相减前的时间戳可能比间隔大得多，只补偿浮点表示带来的舍入误差。
function withinGap(start, end, limit) {
  const rounding = Number.EPSILON * Math.max(start, end);
  const gap = end - start;
  return gap >= -rounding && gap <= limit + rounding;
}

function checkPlan(plan) {
  assert.match(plan.candidate, /^[a-f0-9]{40}$/, "Expected candidate commit");
  assert.ok(Array.isArray(plan.runs), "Missing platform runs");
  const targets = new Set();
  for (const run of plan.runs) {
    assert.match(run.target, /^[a-z0-9_-]+$/);
    assert.ok(!targets.has(run.target), "Duplicate target " + run.target);
    targets.add(run.target);
    assert.match(run.artifactSha256, /^[a-f0-9]{64}$/);
    for (const field of ["machine", "workload", "reconnect", "handleSource"])
      assert.ok(requiredText(run[field]), "Missing " + field);
    assert.ok(
      Array.isArray(run.roles) &&
        run.roles.length &&
        run.roles.every(requiredText),
      "Missing process roles",
    );
    assert.ok(
      measurement(run.maxGapSeconds, "sample gap") > 0 &&
        run.maxGapSeconds < duration,
      "Invalid sample gap",
    );
    for (const field of budgets) measurement(run.limits?.[field], field);
  }
  const platforms = new Set([...targets].map(targetPlatform));
  for (const platform of ["windows", "macos", "linux"])
    assert.ok(platforms.has(platform), "Missing platform " + platform);
}

function checkProcesses(sample, roles) {
  const pids = new Set(),
    missing = new Set(roles);
  let rss = 0,
    handles = 0;
  for (const process of sample.ownedProcesses) {
    assert.ok(
      count(process.pid, "pid") > 0 && !pids.has(process.pid),
      "Duplicate or invalid PID",
    );
    pids.add(process.pid);
    assert.ok(requiredText(process.role), "Missing process role");
    missing.delete(process.role);
    rss += count(process.rssBytes, "rssBytes");
    handles += count(process.handles, "handles");
  }
  assert.equal(
    missing.size,
    0,
    "Missing process roles: " + [...missing].join(", "),
  );
  assert.ok(rss > 0 && handles > 0, "Missing process tree measurements");
  assert.equal(
    sample.processTreeRssBytes,
    rss,
    "Inconsistent process tree RSS",
  );
  assert.equal(
    sample.processTreeHandles,
    handles,
    "Inconsistent process tree handles",
  );
}

async function checkRun(root, run, planSha256, candidate) {
  const result = json(root, run.target + "/result.json");
  assert.equal(result.mode, "release");
  assert.equal(result.planSha256, planSha256, "Changed plan");
  assert.equal(result.candidate, candidate, "Changed candidate");
  for (const field of [
    "target",
    "artifactSha256",
    "machine",
    "workload",
    "reconnect",
    "handleSource",
  ])
    assert.equal(result[field], run[field], "Changed " + field);
  for (const stamp of [result.startedAt, result.endedAt])
    assert.match(
      stamp,
      /(?:Z|[+-]\d\d:\d\d)$/,
      "Expected timestamp with timezone",
    );
  const wallSeconds =
    (Date.parse(result.endedAt) - Date.parse(result.startedAt)) / 1000;
  assert.ok(wallSeconds >= duration, "Wall time shorter than 72h");
  const expectedSamples = count(result.sampleCount, "sample count");
  const report = await readSamples(root, run, expectedSamples);
  assert.equal(report.samplesSha256, result.samplesSha256, "Changed samples");
  assert.ok(
    report.seconds + Number.EPSILON * report.lastSeconds >= duration &&
      withinGap(report.lastSeconds, wallSeconds, run.maxGapSeconds),
    "Expected 72h of continuous monotonic samples matching wall time",
  );
  assert.ok(report.rx > 0 && report.tx > 0, "Missing RX or TX activity");
  assert.ok(!report.exceeded.length, report.exceeded.join("; "));
  return report;
}

// 只统计相邻样本间计数不变的区间，不能据此推断丢包。
function trackIdle() {
  let start;
  let longest = null;
  return (previous, elapsed, unchanged) => {
    if (!unchanged) start = undefined;
    else {
      start ??= previous;
      const seconds = elapsed - start;
      if (!longest || seconds > longest.seconds)
        longest = { start, end: elapsed, seconds };
    }
    return longest;
  };
}

function checkSmokeSample(sample, smoke, previous, index) {
  assert.equal(sample.mode, "smoke");
  const pids = Object.fromEntries(
    sample.ownedProcesses.map(({ role, pid }) => [role, pid]),
  );
  if (smoke.hostPid === undefined) {
    // Archived single-process rehearsals predate the session restart.
    assert.deepEqual(
      pids,
      { "Host + Rust client": smoke.pid },
      "Changed smoke PID",
    );
  } else {
    assert.deepEqual(
      pids,
      { Host: smoke.hostPid, "Rust client": smoke.pid },
      "Changed smoke PID",
    );
    assert.ok(
      requiredText(sample.sessionId) && requiredText(sample.sessionEpoch),
      "Missing smoke session",
    );
    if (previous) {
      const changed =
        sample.sessionId !== previous.sessionId ||
        sample.sessionEpoch !== previous.sessionEpoch;
      assert.equal(
        changed,
        index === smoke.sampleCount / 2,
        "Unexpected smoke session transition",
      );
    }
  }
  const bytes = (index + 1) * smoke.blockBytes;
  assert.equal(sample.bytesSent, bytes, "Incomplete smoke TX");
  assert.equal(sample.bytesObserved, bytes, "Incomplete smoke RX");
}

async function readSamples(root, run, expectedSamples, smoke) {
  const input = createReadStream(
    evidencePath(root, run.target + "/samples.jsonl"),
  );
  const hash = createHash("sha256");
  input.on("data", (chunk) => hash.update(chunk));
  const lines = createInterface({ input, crlfDelay: Infinity });
  const peak = {};
  const latencies = [];
  const trackRx = trackIdle(),
    trackTx = trackIdle();
  let rxIdle = null,
    txIdle = null;
  let first, last;
  try {
    for await (const line of lines) {
      if (expectedSamples !== undefined)
        assert.ok(latencies.length < expectedSamples, "Invalid sample count");
      const sample = JSON.parse(line);
      assert.equal(sample.target, run.target, "Mismatched sample target");
      const elapsed = measurement(sample.elapsedSeconds, "elapsedSeconds");
      assert.ok(
        (!last || elapsed > last.elapsedSeconds) &&
          withinGap(last?.elapsedSeconds ?? 0, elapsed, run.maxGapSeconds),
        "Missing or out-of-order sample",
      );
      for (const field of ["bytesObserved", "bytesSent"])
        assert.ok(
          count(sample[field], field) >= (last?.[field] ?? 0),
          "Counter reset: " + field,
        );
      if (last) {
        rxIdle = trackRx(
          last.elapsedSeconds,
          elapsed,
          sample.bytesObserved === last.bytesObserved,
        );
        txIdle = trackTx(
          last.elapsedSeconds,
          elapsed,
          sample.bytesSent === last.bytesSent,
        );
      }
      checkProcesses(sample, run.roles);
      if (smoke) {
        assert.equal(
          sample.ownedProcesses.length,
          run.roles.length,
          "Unexpected smoke process",
        );
        checkSmokeSample(sample, smoke, last, latencies.length);
      } else {
        assert.notEqual(
          sample.mode,
          "smoke",
          "Smoke samples are rehearsal only",
        );
      }
      for (const key of queues) count(sample[key], key);
      for (const key of [
        "processTreeRssBytes",
        "processTreeHandles",
        "cpuPercent",
        ...queues,
      ])
        peak[key] = Math.max(peak[key] ?? 0, measurement(sample[key], key));
      latencies.push(measurement(sample.controlLatencyMs, "controlLatencyMs"));
      first ??= sample;
      last = sample;
    }
  } catch (error) {
    throw new Error("Sample " + (latencies.length + 1) + ": " + error.message, {
      cause: error,
    });
  } finally {
    input.destroy();
  }
  assert.ok(
    first &&
      (expectedSamples === undefined || latencies.length === expectedSamples),
    "Invalid sample count",
  );
  const seconds = last.elapsedSeconds - first.elapsedSeconds;
  const rx = last.bytesObserved - first.bytesObserved;
  const tx = last.bytesSent - first.bytesSent;
  const growth = {
    rssGrowthBytes: last.processTreeRssBytes - first.processTreeRssBytes,
    handleGrowth: last.processTreeHandles - first.processTreeHandles,
    controlP95Ms: latencyPercentiles(latencies).p95,
  };
  const observed = { ...peak, ...growth };
  const exceeded = budgets
    .filter((field) => !smoke && observed[field] > run.limits[field])
    .map(
      (field) =>
        field +
        " exceeds budget: " +
        observed[field] +
        " > " +
        run.limits[field],
    );
  return {
    target: run.target,
    samplesSha256: hash.digest("hex"),
    firstSeconds: first.elapsedSeconds,
    lastSeconds: last.elapsedSeconds,
    longestIdle: { rx: rxIdle, tx: txIdle },
    exceeded,
    seconds,
    samples: latencies.length,
    rx,
    tx,
    peak,
    ...growth,
  };
}

export async function checkSoak(mode, root, target) {
  if (mode === "--smoke") {
    const smoke = json(root, "smoke.json");
    assert.equal(smoke.mode, "smoke");
    assert.match(smoke.target, /^[a-z0-9_-]+$/);
    assert.equal(smoke.hostStopped, true, "Host did not stop");
    assert.equal(smoke.profileRemoved, true, "Profile was not removed");
    assert.equal(smoke.sampleCount, 6);
    assert.equal(smoke.blockBytes, 1024);
    const run = {
      target: smoke.target,
      roles:
        smoke.hostPid === undefined
          ? ["Host + Rust client"]
          : ["Host", "Rust client"],
      maxGapSeconds: 5,
    };
    if (smoke.hostPid !== undefined) {
      const records = readFileSync(
        evidencePath(root, run.target + "/owned-processes.jsonl"),
        "utf8",
      )
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const owner = { pid: smoke.hostPid, role: "Host", forced: false };
      assert.deepEqual(
        records,
        [
          {
            event: "spawned",
            process: { ...owner, exited: false, exit_code: null },
          },
          {
            event: "waited",
            process: { ...owner, exited: true, exit_code: 0 },
          },
        ],
        "Missing clean Host exit",
      );
    }
    const report = await readSamples(root, run, smoke.sampleCount, smoke);
    assert.ok(
      report.seconds >= smoke.sampleCount - 1,
      "Short smoke sample span",
    );
    return { mode: "smoke", run: report };
  }
  if (mode === "--t06") {
    const result = json(root, "result.json");
    const summary = json(root, "summary.json");
    for (const field of [
      "target",
      "platform",
      "version",
      "protocol",
      "startedAt",
      "endedAt",
    ])
      assert.equal(summary[field], result[field], "Changed T06 " + field);
    const { wrapperElapsedSeconds } = summary;
    const telemetry = validateEvidence(
      root,
      result,
      measurement(wrapperElapsedSeconds, "wrapper duration"),
      Boolean(result.telemetry?.nodeDerived),
    );
    for (const field of [
      "observedBytesPerSecond",
      "controlLatencyMs",
      "processTreeRssBytesPeak",
    ])
      assert.deepEqual(
        summary[field],
        telemetry[field],
        "Changed T06 " + field,
      );
    assert.ok(
      wrapperElapsedSeconds >= telemetry.durationSeconds,
      "Short T06 wrapper time",
    );
    return {
      mode: "rehearsal",
      target: result.target,
      seconds: telemetry.elapsedSeconds,
    };
  }
  const raw = readFileSync(evidencePath(root, "plan.json"));
  const plan = JSON.parse(raw.toString("utf8"));
  checkPlan(plan);
  const planSha256 = createHash("sha256").update(raw).digest("hex");
  const identity = { candidate: plan.candidate, planSha256 };
  if (mode === "--plan")
    return {
      mode: "plan",
      ...identity,
      targets: plan.runs.map((run) => run.target),
    };
  if (mode === "--progress") {
    const run = plan.runs.find((item) => item.target === target);
    assert.ok(run, "Expected a target registered in plan.json");
    const report = await readSamples(root, run);
    return {
      mode: "progress",
      ...identity,
      remainingSeconds: Math.max(0, duration - report.seconds),
      run: report,
    };
  }
  assert.equal(mode, "--release");
  const runs = [];
  for (const run of plan.runs) {
    try {
      runs.push(await checkRun(root, run, planSha256, plan.candidate));
    } catch (error) {
      throw new Error(run.target + ": " + error.message, { cause: error });
    }
  }
  return { mode: "manual-review", ...identity, runs };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [mode, root, ...extra] = process.argv.slice(2);
    assert.ok(
      root &&
        (mode === "--progress"
          ? extra.length === 1
          : ["--plan", "--smoke", "--t06", "--release"].includes(mode) &&
            !extra.length),
      "Usage: node scripts/check-soak.mjs --plan|--smoke|--t06|--release <directory> or --progress <directory> <target>",
    );
    const report = await checkSoak(mode, root, extra[0]);
    console.log(JSON.stringify(report, null, 2));
    if (report.mode === "progress" && report.run.exceeded.length)
      process.exitCode = 1;
  } catch (error) {
    console.error("PERF-08: " + error.message);
    process.exitCode = 1;
  }
}
