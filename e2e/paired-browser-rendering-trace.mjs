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

// 输入为按起点排序的区间。裁到同一测量窗口，嵌套和重叠部分只计一次。
export function overlapMs(spans, start, end) {
  let cursor = start;
  let elapsed = 0;
  for (const { startMs, durationMs } of spans) {
    if (startMs >= end) break;
    const until = Math.min(end, startMs + durationMs);
    elapsed += Math.max(0, until - Math.max(cursor, startMs));
    cursor = Math.max(cursor, until);
  }
  return elapsed;
}

// 只在同一长帧内定位送达后的最后一段已记录脚本，不能把未记录区间归为浏览器空闲。
export function preRenderWindow(sample, { frameProbe, pageStartMs }) {
  if (!frameProbe?.longFrames) return;
  const { deliveredMs, nextFrameMs } = sample;
  const offset = frameProbe.pageStartMs - pageStartMs;
  for (const frame of frameProbe.longFrames) {
    if (frame.renderStartMs === undefined) continue;
    const start = frame.startMs + offset;
    const render = frame.renderStartMs + offset;
    if (
      start > deliveredMs ||
      start + frame.durationMs < nextFrameMs ||
      render < deliveredMs ||
      render > nextFrameMs
    )
      continue;
    let last;
    for (const script of frame.scripts) {
      const from = script.startMs + offset;
      const end = from + script.durationMs;
      if (from >= render || end <= deliveredMs || script.durationMs <= 0)
        continue;
      last = Math.max(last ?? deliveredMs, Math.min(end, render));
    }
    if (last !== undefined) return { last, render };
  }
}

// 两组区间已按起点排序，保留交集后仍由 overlapMs 合并嵌套与重复片段。
function intersectSpans(left = [], right = []) {
  const result = [];
  let i = 0;
  let j = 0;
  while (i < left.length && j < right.length) {
    const a = left[i];
    const b = right[j];
    const startMs = Math.max(a.startMs, b.startMs);
    const endA = a.startMs + a.durationMs;
    const endB = b.startMs + b.durationMs;
    const durationMs = Math.min(endA, endB) - startMs;
    if (durationMs > 0) result.push({ startMs, durationMs });
    if (endA <= endB) i++;
    else j++;
  }
  return result;
}

const appendMarks = new Map(
  ["direct", "sync", "initial", "frame", "background", "user-visible"].map(
    (path) => ["swb-rx-" + path, path],
  ),
);

// 只关联最近一次追加和本次输入窗口内的追加。下一次追加发生后，不再把排版归到前一段。
function appendWindow(appends, groups, eventMs, nextFrameMs) {
  const first = Math.max(
    0,
    appends.findLastIndex((item) => item.atMs <= eventMs),
  );
  const result = [];
  for (let i = first; i < appends.length; i++) {
    const item = appends[i];
    if (item.atMs > nextFrameMs) break;
    const until = Math.min(nextFrameMs, appends[i + 1]?.atMs ?? Infinity);
    const entry = { ...item };
    for (const name of ["layout", "shapeText"]) {
      const next = groups.get(name)?.find((span) => span.startMs >= item.atMs);
      if (next && next.startMs < until)
        entry[name + "DelayMs"] = next.startMs - item.atMs;
    }
    result.push(entry);
  }
  return result;
}

const editEvents = ["keydown", "keypress", "beforeinput", "input", "keyup"];
const receiveTasks = new Map([
  ["ThreadControllerImpl::RunTask", "task"],
  ["RunTask", "task"],
  ["EventDispatch", "dispatch"],
  ["FunctionCall", "callback"],
  ["Blink.ForcedStyleAndLayout.UpdateTime", "forcedLayout"],
  ["UpdateLayoutTree", "style"],
  ["Layout", "layout"],
  ["InlineNode::ShapeTextIncludingFirstLine", "shapeText"],
  ["LayoutView::HitTest", "hitTest"],
  ["PrePaint", "prePaint"],
  ["Paint", "paint"],
]);

export async function startReceiveTrace(page, cdp) {
  const finish = await startRenderingTrace(cdp, [
    "blink.user_timing",
    "toplevel",
    "devtools.timeline",
    "blink",
  ]);
  const markMs = await page.evaluate(
    () => performance.mark("swb-receive-start").startTime,
  );
  return async (report) =>
    summarizeReceiveTrace(await finish(), markMs, report);
}

export function summarizeReceiveTrace(compressedTrace, markMs, report) {
  const { traceEvents } = JSON.parse(
    gunzipSync(compressedTrace).toString("utf8"),
  );
  const mark = traceEvents.find((e) => e.name === "swb-receive-start");
  assert.ok(mark, "Missing receive trace start");
  // 跟踪时间戳为微秒。只取页面标记所在的进程和线程，不保存参数、网址或原始跟踪。
  const origin = mark.ts + (report.pageStartMs - markMs) * 1000;
  const groups = new Map();
  const appends = [];
  for (const { pid, tid, ph, ts, dur, name, args } of traceEvents) {
    if (
      pid === mark.pid &&
      tid === mark.tid &&
      ts >= origin &&
      ph === "I" &&
      appendMarks.has(name)
    )
      appends.push({ path: appendMarks.get(name), atMs: (ts - origin) / 1000 });
    if (pid !== mark.pid || tid !== mark.tid || ph !== "X" || !(dur > 0))
      continue;
    const key = receiveTasks.get(name);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    const span = { startMs: (ts - origin) / 1000, durationMs: dur / 1000 };
    groups.get(key).push(span);
    if (key === "dispatch" && editEvents.includes(args?.data?.type)) {
      const type = args.data.type;
      if (!groups.has(type)) groups.set(type, []);
      groups.get(type).push(span);
    }
    if (
      key === "task" &&
      args?.src_func === "ScheduledActionSendBeginMainFrame"
    ) {
      if (!groups.has("frameTask")) groups.set("frameTask", []);
      groups.get("frameTask").push(span);
    }
  }
  for (const spans of groups.values())
    spans.sort((a, b) => a.startMs - b.startMs);
  const forcedShape = intersectSpans(
    groups.get("forcedLayout"),
    groups.get("shapeText"),
  );
  groups.set("forcedShape", forcedShape);
  // 只保留按键与编辑事件类型，不保存键值、正文或跟踪参数。
  for (const type of editEvents) {
    const events = groups.get(type);
    if (!events) continue;
    groups.delete(type);
    groups.set(type + "ForcedShape", intersectSpans(forcedShape, events));
  }
  groups.set(
    "frameForcedShape",
    intersectSpans(forcedShape, groups.get("frameTask")),
  );
  // 各类工作可以相互包含，不能将排版、整形、任务时长相加。
  function windowMs(from, until) {
    const result = {};
    for (const [key, spans] of groups) {
      const elapsed = overlapMs(spans, from, until);
      if (elapsed > 0) result[key] = elapsed;
    }
    return result;
  }
  appends.sort((a, b) => a.atMs - b.atMs);
  const samples = [...report.controls, ...report.tailControls];
  for (const sample of samples) {
    const { eventMs, deliveredMs, nextFrameMs } = sample;
    const gap = preRenderWindow(sample, report);
    // 取覆盖送达时刻的最外层任务。没有记录时不推断任务边界。
    const deliveryTask = groups
      .get("task")
      ?.find(
        ({ startMs, durationMs }) =>
          startMs <= deliveredMs && deliveredMs < startMs + durationMs,
      );
    const changes = report.textChangesMs;
    const previous = changes?.findLast((ms) => ms <= eventMs);
    sample.mainThreadMs = {
      ...(appends.length && {
        appends: appendWindow(appends, groups, eventMs, nextFrameMs),
      }),
      ...(changes && {
        textChanges: {
          ...(previous !== undefined && {
            lastBeforeEventMs: eventMs - previous,
          }),
          inQueue: changes.filter((ms) => ms > eventMs && ms <= deliveredMs)
            .length,
          afterDelivery: changes.filter(
            (ms) => ms > deliveredMs && ms <= nextFrameMs,
          ).length,
        },
      }),
      queue: windowMs(eventMs, deliveredMs),
      ...(deliveryTask && {
        queueInDeliveryTask: windowMs(
          Math.max(eventMs, deliveryTask.startMs),
          deliveredMs,
        ),
      }),
      afterDelivery: windowMs(deliveredMs, nextFrameMs),
      ...(gap && { beforeRender: windowMs(gap.last, gap.render) }),
    };
  }
  assert.ok(
    samples.some((s) => s.mainThreadMs.afterDelivery.task > 0),
    "No main-thread tasks overlap input",
  );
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
