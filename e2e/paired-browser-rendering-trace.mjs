import assert from "node:assert/strict";
import { once } from "node:events";
import { gunzipSync } from "node:zlib";

export async function startRenderingTrace(cdp, includedCategories) {
  await cdp.send("Tracing.start", {
    traceConfig: { includedCategories },
    transferMode: "ReturnAsStream",
    streamCompression: "gzip",
  });
  return async () => {
    const completed = once(cdp, "Tracing.tracingComplete");
    await cdp.send("Tracing.end");
    const [{ stream, dataLossOccurred }] = await completed;
    assert.ok(
      stream && !dataLossOccurred,
      "Expected a complete rendering trace",
    );
    const chunks = [];
    try {
      let eof;
      do {
        const result = await cdp.send("IO.read", { handle: stream });
        chunks.push(
          Buffer.from(result.data, result.base64Encoded ? "base64" : "utf8"),
        );
        eof = result.eof;
      } while (!eof);
    } finally {
      await cdp.send("IO.close", { handle: stream });
    }
    return Buffer.concat(chunks);
  };
}

export function summarizeChartCompositorTrace(compressedTrace) {
  // Chrome 写入 64 位整数帧 ID。先保留原数字文本，再做严格的相等匹配。
  const source = gunzipSync(compressedTrace)
    .toString("utf8")
    .replace(
      /("(?:surface_frame_trace_id|display_trace_id)"\s*:\s*)(-?\d+)/g,
      '$1"$2"',
    )
    .replace(
      /("aggregated_surface_frame_trace_ids"\s*:\s*\[)([\d,\s-]+)(\])/g,
      (_, start, ids, end) =>
        start + ids.replace(/-?\d+/g, (id) => `"${id}"`) + end,
    );
  const { traceEvents } = JSON.parse(source);
  const start = traceEvents.find(
    (event) => event.name === "swb-live-chart-sampling-start",
  );
  assert.ok(start, "Expected a sampling start mark in the compositor trace");
  const end = traceEvents.find(
    (event) =>
      event.name === "swb-live-chart-sampling-end" &&
      event.pid === start.pid &&
      event.tid === start.tid,
  );
  assert.ok(end && end.ts > start.ts, "Expected the compositor sampling end");
  const threadKey = ({ pid, tid }) => `${pid}:${tid}`;
  const submitted = new Set();
  const aggregations = [];
  const acks = [];
  const displayed = [];
  let chartPathMarks = 0;
  for (const event of traceEvents) {
    if (!(event.ts >= start.ts && event.ts <= end.ts)) continue;
    if (event.name === "Display::FrameDisplayed") displayed.push(event);
    if (
      event.pid === start.pid &&
      event.name.startsWith("swb-live-chart-plot-")
    )
      chartPathMarks++;
    const pipeline = event.args?.chrome_graphics_pipeline;
    if (
      pipeline?.step === "STEP_SUBMIT_COMPOSITOR_FRAME" &&
      event.pid === start.pid &&
      typeof pipeline.surface_frame_trace_id === "string"
    )
      submitted.add(pipeline.surface_frame_trace_id);
    if (pipeline?.step === "STEP_SURFACE_AGGREGATION")
      aggregations.push({ event, pipeline });
    if (pipeline?.step === "STEP_SWAP_BUFFERS_ACK")
      acks.push({ event, pipeline });
  }
  const displays = new Set();
  const threads = new Set();
  const aggregatedSurfaces = new Set();
  for (const { event, pipeline } of aggregations) {
    const ids = (pipeline.aggregated_surface_frame_trace_ids ?? []).filter(
      (id) => submitted.has(id),
    );
    if (!ids.length || typeof pipeline.display_trace_id !== "string") continue;
    ids.forEach((id) => aggregatedSurfaces.add(id));
    displays.add(pipeline.display_trace_id);
    threads.add(threadKey(event));
  }
  const acknowledged = new Map();
  for (const { event, pipeline } of acks) {
    if (!displays.has(pipeline.display_trace_id)) continue;
    acknowledged.set(pipeline.display_trace_id, event.ts);
  }
  const elapsedMs = (end.ts - start.ts) / 1000;
  return {
    elapsedMs,
    chartPathMarks,
    rendererSubmittedFrames: submitted.size,
    matchedSurfaceFrames: aggregatedSurfaces.size,
    matchingDisplaySwaps: displays.size,
    matchingSwapAcks: acknowledged.size,
    swapAckTimesMs: [...acknowledged.values()]
      .sort((left, right) => left - right)
      .map((time) => (time - start.ts) / 1000),
    displayedEventsOnMatchingThreads: displayed.filter((event) =>
      threads.has(threadKey(event)),
    ).length,
  };
}
