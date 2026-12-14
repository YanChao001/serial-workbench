import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import {
  summarizeChartCompositorTrace,
  summarizeReceiveTrace,
} from "./paired-browser-rendering-trace.mjs";

test("receive trace clips nested work to both phases on the marked thread only", () => {
  const mark = { name: "swb-receive-start", ts: 100000, pid: 1, tid: 2 };
  const task = {
    ...mark,
    ph: "X",
    name: "ThreadControllerImpl::RunTask",
    ts: 110000,
    dur: 30000,
    args: { url: "omit" },
  };
  const report = {
    pageStartMs: 21,
    controls: [{ eventMs: 5, deliveredMs: 10, nextFrameMs: 20 }],
    tailControls: [{ eventMs: 25, deliveredMs: 26, nextFrameMs: 31 }],
  };
  const trace = (...events) =>
    gzipSync(JSON.stringify({ traceEvents: events }));
  const read = (...events) =>
    summarizeReceiveTrace(trace(...events), 11, report);
  assert.throws(() => read(task), /start/);
  assert.throws(() => read(mark, { ...task, tid: 3 }), /No main-thread/);
  read(
    mark,
    task,
    { ...task, name: "Layout", ts: 122000, dur: 5000 },
    { ...task, name: "Layout", ts: 118000, dur: 6000 },
    { ...task, name: "Paint", pid: 3 },
    { ...task, name: "Paint", tid: 4 },
    { ...task, name: "Paint", ph: "B" },
    { ...task, name: "arbitrary-page-mark" },
  );
  assert.deepEqual(report.controls[0].mainThreadMs, {
    queue: { task: 5, layout: 2 },
    afterDelivery: { task: 10, layout: 7 },
  });
  assert.deepEqual(report.tailControls[0].mainThreadMs, {
    queue: { task: 1 },
    afterDelivery: { task: 4 },
  });
});

test("receive trace restricts pre-render activity to the gap after the last observed script", () => {
  const mark = { name: "swb-receive-start", ts: 100000, pid: 1, tid: 2 };
  const task = { ...mark, ph: "X", name: "RunTask", ts: 100000, dur: 90000 };
  const report = {
    pageStartMs: 20,
    controls: [{ eventMs: 4, deliveredMs: 10, nextFrameMs: 70 }],
    tailControls: [],
    frameProbe: {
      pageStartMs: 15,
      longFrames: [
        {
          startMs: 5,
          durationMs: 81,
          renderStartMs: 65,
          scripts: [{ startMs: 10, durationMs: 15 }],
        },
      ],
    },
  };
  summarizeReceiveTrace(
    gzipSync(
      JSON.stringify({
        traceEvents: [
          mark,
          task,
          { ...task, name: "Layout", ts: 110000, dur: 20000 },
          { ...task, name: "Layout", ts: 125000, dur: 30000 },
          { ...task, name: "Paint", ts: 160000 },
          { ...task, name: "Paint", tid: 4 },
        ],
      }),
    ),
    20,
    report,
  );
  assert.deepEqual(report.controls[0].mainThreadMs.beforeRender, {
    task: 40,
    layout: 35,
  });
});

test("joins compositor feedback only to exact renderer surface IDs", () => {
  function event(name, ts, pid, args) {
    return { name, ts, pid, tid: 1, args };
  }
  function pipeline(ts, pid, step, fields) {
    return event("Graphics.Pipeline", ts, pid, {
      chrome_graphics_pipeline: { step, ...fields },
    });
  }
  const traceEvents = [
    event("swb-live-chart-sampling-start", 1, 1),
    event("swb-live-chart-plot-16", 1000, 1),
    pipeline(2000, 1, "STEP_SUBMIT_COMPOSITOR_FRAME", {
      surface_frame_trace_id: "#9007199254740992",
    }),
    pipeline(3000, 2, "STEP_SURFACE_AGGREGATION", {
      aggregated_surface_frame_trace_ids: ["#9007199254740993"],
      display_trace_id: "#9007199254740996",
    }),
    pipeline(4000, 3, "STEP_SURFACE_AGGREGATION", {
      aggregated_surface_frame_trace_ids: ["#9007199254740992"],
      display_trace_id: "#9007199254740997",
    }),
    pipeline(5000, 2, "STEP_SWAP_BUFFERS_ACK", {
      display_trace_id: "#9007199254740996",
    }),
    pipeline(6001, 3, "STEP_SWAP_BUFFERS_ACK", {
      display_trace_id: "#9007199254740997",
    }),
    event("Display::FrameDisplayed", 6500, 2),
    event("Display::FrameDisplayed", 7000, 3),
    event("swb-live-chart-sampling-end", 10001, 1),
  ];
  const json = JSON.stringify({ traceEvents }).replace(/"#(\d+)"/g, "$1");
  assert.deepEqual(summarizeChartCompositorTrace(gzipSync(json)), {
    elapsedMs: 10,
    chartPathMarks: 1,
    rendererSubmittedFrames: 1,
    matchedSurfaceFrames: 1,
    matchingDisplaySwaps: 1,
    matchingSwapAcks: 1,
    swapAckTimesMs: [6],
    displayedEventsOnMatchingThreads: 1,
  });
});
