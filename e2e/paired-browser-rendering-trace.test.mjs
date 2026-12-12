import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { summarizeChartCompositorTrace } from "./paired-browser-rendering-trace.mjs";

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
