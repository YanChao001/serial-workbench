import assert from "node:assert/strict";

// 同机、测量期间不休眠。为页面读数保留 1 ms 余量。HostRead 向下量化到毫秒。
const pagePrecisionMs = 1;
const sourceResolutionMs = 1;

function calibrate(before, after) {
  const timeOrigin = before[0]?.timeOrigin;
  assert.ok(Number.isFinite(timeOrigin));
  function best(probes) {
    assert.ok(probes.length, "Missing clock probes");
    let shortest;
    for (const { startNs, endNs, pageMs, timeOrigin: origin } of probes) {
      assert.equal(origin, timeOrigin, "Page time origin changed");
      assert.ok(endNs >= startNs && Number.isFinite(pageMs));
      const rttMs = (endNs - startNs) / 1e6;
      if (!shortest || rttMs < shortest.rttMs)
        shortest = {
          rttMs,
          low: startNs / 1e6 - pageMs - pagePrecisionMs,
          high: endNs / 1e6 - pageMs + pagePrecisionMs,
        };
    }
    return shortest;
  }
  const a = best(before);
  const b = best(after);
  assert.ok(a.low <= b.high && b.low <= a.high, "Clock offsets disagree");
  return {
    timeOrigin,
    beforeRttMs: a.rttMs,
    afterRttMs: b.rttMs,
    offsetLowMs: Math.min(a.low, b.low),
    offsetHighMs: Math.max(a.high, b.high),
    offsetShiftMs: (b.low + b.high - a.low - a.high) / 2,
    pagePrecisionMs,
    sourceResolutionMs,
  };
}

// 同一次测试的所有区间宽度相同。按中点排序亦保留上下界的分位顺序。
function summarize(values) {
  values.sort((a, b) => a.estimate - b.estimate);
  const at = (p) => values[Math.ceil(values.length * p) - 1];
  return { p50: at(0.5), p95: at(0.95), max: values.at(-1) };
}

export function summarizeChartLatency({
  before,
  after,
  timeline,
  timing,
  width,
  points,
}) {
  const calibration = calibrate(before, after);
  const { offsetLowMs, offsetHighMs } = calibration;
  const clockId = timeline[0]?.clockId;
  assert.ok(clockId, "Missing Raw clock");
  let endByte = 0n;
  let lastTime = 0n;
  for (const event of timeline) {
    assert.equal(event.clockId, clockId, "Raw clock changed");
    assert.equal(BigInt(event.byteStart), endByte, "Discontinuous Raw bytes");
    endByte = BigInt(event.byteEnd);
    const time = BigInt(event.sourceMonoNs);
    assert.ok(time >= lastTime, "Raw time moved backwards");
    lastTime = time;
  }

  let cursor = 0;
  function covering(byte) {
    while (cursor < timeline.length && BigInt(timeline[cursor].byteEnd) <= byte)
      cursor++;
    assert.ok(cursor < timeline.length, "Missing Raw event");
    return timeline[cursor];
  }

  let first;
  let previous = 1;
  const commits = [];
  const callbacks = [];
  for (const frame of timing.framesWithNewPathData) {
    const { total, origin, pathCommitMs, callbackMs } = frame;
    if (total === 1) continue; // 起始帧在测量前已到达。
    assert.ok(total > previous && total <= points, "Unexpected plot sample");
    previous = total;
    const end = BigInt(total) * BigInt(width);
    const start = end - BigInt(width);
    const from = covering(start);
    const through = covering(end - 1n);
    assert.deepEqual(
      origin,
      {
        first: from.eventSeq,
        after: String(BigInt(through.eventSeq) + 1n),
        start: String(start),
        end: String(end),
      },
      "Plot origin differs from Raw frame",
    );

    // 跨事件帧从最后一个字节到达 Host 算起。下一次动画回调不能证明已上屏。
    const sourceMonoNs = through.sourceMonoNs;
    const elapsed = timing.started - Number(sourceMonoNs) / 1e6;
    const latency = (ms) => {
      const lower =
        elapsed + ms + offsetLowMs - sourceResolutionMs - pagePrecisionMs;
      const upper = elapsed + ms + offsetHighMs + pagePrecisionMs;
      assert.ok(upper >= 0, "Plot precedes Raw frame");
      return { lower, estimate: (lower + upper) / 2, upper };
    };
    assert.ok(callbackMs >= pathCommitMs, "Callback precedes plot commit");
    const commit = latency(pathCommitMs);
    const callback = latency(callbackMs);
    commits.push(commit);
    callbacks.push(callback);
    first ??= {
      total,
      origin,
      sourceMonoNs,
      pathCommitMs: commit,
      callbackMs: callback,
    };
  }
  assert.ok(first && previous === points, "Missing last plot frame");
  return {
    clockId,
    calibration,
    matchedFrames: commits.length,
    sampledPoints: points - 1,
    first,
    pathCommitMs: summarize(commits),
    callbackMs: summarize(callbacks),
  };
}
