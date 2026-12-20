import assert from "node:assert/strict";
import test from "node:test";
import { summarizeChartLatency } from "../e2e/paired-browser-chart-latency.mjs";

function fixture() {
  const probe = (pageMs, rttMs) => ({
    startNs: (1000 + pageMs) * 1e6,
    endNs: (1000 + pageMs + rttMs) * 1e6,
    pageMs,
    timeOrigin: 123456,
  });
  const event = (seq, start, end, ms) => ({
    eventSeq: String(seq),
    byteStart: String(start),
    byteEnd: String(end),
    sourceMonoNs: String(ms * 1e6),
    clockId: "clock-1",
  });
  const plot = (total, first, after, pathCommitMs, callbackMs) => ({
    total,
    origin: {
      first: String(first),
      after: String(after),
      start: String((total - 1) * 8),
      end: String(total * 8),
    },
    pathCommitMs,
    callbackMs,
  });
  return {
    before: [probe(80, 12), probe(100, 2)],
    after: [probe(200, 2), probe(210, 9)],
    width: 8,
    points: 5,
    timeline: [
      event(2, 0, 8, 1090),
      event(3, 8, 11, 1110),
      event(4, 11, 19, 1115),
      event(5, 19, 32, 1123),
      event(6, 32, 40, 1136),
      event(7, 40, 56, 1150),
    ],
    timing: {
      started: 110,
      framesWithNewPathData: [
        { total: 1 },
        plot(2, 3, 5, 12, 15),
        plot(4, 5, 6, 22, 29),
        plot(5, 6, 7, 30, 34),
      ],
    },
  };
}

test("matches completed frames to the last contributing RX and excludes seed, coalesced samples and paused tail", () => {
  const result = summarizeChartLatency(fixture());
  assert.equal(result.matchedFrames, 3);
  assert.equal(result.sampledPoints, 4);
  assert.equal(result.calibration.beforeRttMs, 2);
  assert.equal(result.calibration.afterRttMs, 2);
  assert.equal(result.first.total, 2);
  assert.equal(result.first.sourceMonoNs, "1115000000");
  assert.deepEqual(result.first.pathCommitMs, {
    lower: 4,
    estimate: 7.5,
    upper: 11,
  });
  assert.equal(result.pathCommitMs.p50.estimate, 7.5);
  assert.equal(result.pathCommitMs.p95.estimate, 9.5);
  assert.equal(result.callbackMs.p50.estimate, 10.5);
  assert.equal(result.callbackMs.max.estimate, 16.5);
});

test("retains measurement uncertainty across zero and both calibration intervals", () => {
  const input = fixture();
  input.after[0].pageMs++;
  input.timing.framesWithNewPathData[1].pathCommitMs = 5;
  const result = summarizeChartLatency(input);
  assert.equal(result.calibration.offsetShiftMs, -1);
  assert.deepEqual(result.first.pathCommitMs, {
    lower: -4,
    estimate: 0,
    upper: 4,
  });
});

test("rejects clock changes, including a navigation outside the shortest probe", () => {
  const input = fixture();
  input.timeline[1].clockId = "clock-2";
  assert.throws(() => summarizeChartLatency(input), /Raw clock changed/);
  const navigation = fixture();
  navigation.after[1].timeOrigin++;
  assert.throws(() => summarizeChartLatency(navigation), /time origin/);
  const shifted = fixture();
  shifted.after[0].pageMs += 20;
  assert.throws(() => summarizeChartLatency(shifted), /offsets disagree/);
});

test("rejects mismatched event or byte ranges, impossible latency and missing last frame", () => {
  for (const key of ["first", "after", "start", "end"]) {
    const input = fixture();
    input.timing.framesWithNewPathData[1].origin[key] = "99";
    assert.throws(() => summarizeChartLatency(input), /Plot origin/);
  }
  const early = fixture();
  early.timing.started -= 20;
  assert.throws(() => summarizeChartLatency(early), /precedes Raw/);
  const incomplete = fixture();
  incomplete.timing.framesWithNewPathData.pop();
  assert.throws(() => summarizeChartLatency(incomplete), /Missing last/);
});
