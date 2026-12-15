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

// 已排队的续段可跨提交复用。同步接管或没有执行标记时，不推断等待时长。
function appendWaits(markers) {
  const waits = [];
  let scheduled;
  for (const { name, atMs } of markers) {
    if (name === "swb-rx-schedule") scheduled = atMs;
    if (!appendMarks.has(name)) continue;
    if (
      scheduled !== undefined &&
      ["swb-rx-frame", "swb-rx-background", "swb-rx-user-visible"].includes(
        name,
      )
    )
      waits.push({
        path: appendMarks.get(name),
        startMs: scheduled,
        durationMs: atMs - scheduled,
      });
    scheduled = undefined;
  }
  return waits;
}

// 单行接收基准中，页面送达、React 收到目标、正文写完和帧回调读回是四个不同的时刻。
function receiveLag(report, events, groups) {
  const last = report.deliveries.at(-1).elapsedMs;
  const full = report.fullPayloadMs;
  // 页面计时有精度舍入，CDP 标记用微秒。只允许边界的亚毫秒偏差。
  const tolerance = 0.25;
  const commitIndex = events.findLastIndex(
    (e) => e.name === "swb-rx-commit" && e.atMs <= full + tolerance,
  );
  const commit = events[commitIndex];
  assert.ok(
    commit && commit.atMs >= last - tolerance,
    "Missing final receive commit",
  );
  const done = events.findLast(
    (e, i) =>
      i > commitIndex && e.name === "swb-rx-done" && e.atMs <= full + tolerance,
  );
  assert.ok(done, "Missing final receive completion");
  const end = Math.min(full, Math.max(last, done.atMs));
  const start = Math.min(end, Math.max(last, commit.atMs));
  const pending = groups.get("appendWait") ?? [];
  // 主帧可嵌套脚本。先记脚本交集，再从帧内工作扣掉共有部分。
  // 其余时长保持未分类，不根据时间相邻推断是哪次 DOM 写入触发布局。
  const scripts = ["callback", "script", "microtasks"]
    .flatMap((key) => groups.get(key) ?? [])
    .sort((a, b) => a.startMs - b.startMs);
  function classify(key) {
    const script = intersectSpans(groups.get(key), scripts);
    const frame = intersectSpans(groups.get(key), groups.get("frameTask"));
    const shared = intersectSpans(frame, scripts);
    return (from, until) => ({
      script: overlapMs(script, from, until),
      frame: Math.max(
        0,
        overlapMs(frame, from, until) - overlapMs(shared, from, until),
      ),
    });
  }
  const layoutWork = classify("layout");
  const shapeWork = classify("shapeText");
  const reads = groups.get("followRead");
  const followLayout = groups.get("followLayout");
  const followShape = groups.get("followShape");
  function work(from, until) {
    const layout = layoutWork(from, until);
    const shape = shapeWork(from, until);
    return {
      elapsed: until - from,
      scriptLayout: layout.script,
      frameLayout: layout.frame,
      scriptShape: shape.script,
      frameShape: shape.frame,
      task: overlapMs(groups.get("task") ?? [], from, until),
      layout: overlapMs(groups.get("layout") ?? [], from, until),
      shapeText: overlapMs(groups.get("shapeText") ?? [], from, until),
      followRead: overlapMs(reads, from, until),
      followLayout: overlapMs(followLayout, from, until),
      followShape: overlapMs(followShape, from, until),
    };
  }
  // 旧续段可能跨过最终提交。按相邻阶段裁切，交界处不重复计时。
  function phase(begin, finish) {
    const waits = [];
    for (const { path, startMs, durationMs } of pending) {
      const from = Math.max(begin, startMs);
      const until = Math.min(finish, startMs + durationMs);
      if (from < until) waits.push({ path, ...work(from, until) });
    }
    return {
      ...work(begin, finish),
      queued: overlapMs(pending, begin, finish),
      waits,
    };
  }
  return {
    commit: phase(last, start),
    append: phase(start, end),
    observation: phase(end, full),
  };
}

const editEvents = ["keydown", "keypress", "beforeinput", "input", "keyup"];
const receiveTasks = new Map([
  ["ThreadControllerImpl::RunTask", "task"],
  ["RunTask", "task"],
  ["EventDispatch", "dispatch"],
  ["FunctionCall", "callback"],
  ["Editor::HandleKeyboardEvent", "editor"],
  ["RunMicrotasks", "microtasks"],
  ["TimerFire", "timer"],
  ["EvaluateScript", "script"],
  ["MajorGC", "gc"],
  ["MinorGC", "gc"],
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
  return async (report, options) =>
    summarizeReceiveTrace(await finish(), markMs, report, options);
}

function isAppendMarker(name) {
  return (
    appendMarks.has(name) ||
    name === "swb-rx-commit" ||
    name === "swb-rx-schedule" ||
    name === "swb-rx-done"
  );
}

// 以写完后的首次帧采样分组，下一帧区间只统计一次。交集不表示因果。
function recordWriteFrames(report, events, groups, partial) {
  const frames = report.framesMs;
  const entries = [];
  let frameIndex = 0;
  let scheduledMs;
  let timer = false;
  let path;
  let startMs;
  for (const { name, atMs } of events) {
    if (name === "swb-rx-schedule") scheduledMs = atMs;
    else if (name === "swb-rx-cancel") scheduledMs = undefined;
    else if (name === "swb-rx-timer") timer = true;
    else if (appendMarks.has(name)) {
      path = appendMarks.get(name);
      startMs = atMs;
    } else if (name.startsWith("swb-rx-write-")) {
      const match = /^swb-rx-write-(\d+)-(\d+)-(\d+)$/.exec(name);
      assert.ok(match && path, "Invalid receive write marker");
      const [, offset, end, target] = match.map(Number);
      const write = {
        startMs,
        atMs,
        path,
        offset,
        end,
        target,
        timer,
        scheduledMs,
      };
      timer = false;
      scheduledMs = undefined;
      path = undefined;
      const sampleMs =
        atMs <= report.fullPayloadMs + 0.25
          ? Math.min(atMs, report.fullPayloadMs)
          : atMs;
      while (frameIndex < frames.length && frames[frameIndex] < sampleMs)
        frameIndex++;
      if (frameIndex + 1 >= frames.length) {
        assert.ok(partial, "Missing frame after receive write");
        (report.unobservedWrites ??= []).push(write);
        continue;
      }
      if (entries.at(-1)?.frameIndex !== frameIndex) {
        const start = frames[frameIndex];
        const end = frames[frameIndex + 1];
        entries.push({
          frameIndex,
          layoutMs: overlapMs(groups.get("layout") ?? [], start, end),
          shapeMs: overlapMs(groups.get("shapeText") ?? [], start, end),
          writes: [],
        });
      }
      entries.at(-1).writes.push(write);
    }
  }
  if (entries.length) report.receiveWriteFrames = entries;
  // 帧回调之间可能又写入一段。以相邻写入标记分隔，单独统计两笔之间的排版。
  if (!partial && entries.length) {
    const writes = entries.flatMap((entry) => entry.writes);
    for (const [i, write] of writes.entries()) {
      const untilMs = writes[i + 1]?.startMs ?? frames.at(-1);
      write.afterWrite = {
        untilMs,
        layoutMs: overlapMs(groups.get("layout") ?? [], write.atMs, untilMs),
        shapeMs: overlapMs(groups.get("shapeText") ?? [], write.atMs, untilMs),
      };
    }
  }
  if (partial && scheduledMs !== undefined)
    report.pendingReceiveScheduleMs = scheduledMs;
}

export function summarizeReceiveTrace(
  compressedTrace,
  markMs,
  report,
  { partial = false } = {},
) {
  const { traceEvents } = JSON.parse(
    gunzipSync(compressedTrace).toString("utf8"),
  );
  const mark = traceEvents.find((e) => e.name === "swb-receive-start");
  assert.ok(mark, "Missing receive trace start");
  // 跟踪时间戳为微秒。只取页面标记所在的进程和线程，不保存参数、网址或原始跟踪。
  const origin = mark.ts + (report.pageStartMs - markMs) * 1000;
  const groups = new Map();
  const timeline = [];
  const followMarks = [];
  for (const { pid, tid, ph, ts, dur, name, args } of traceEvents) {
    if (pid !== mark.pid || tid !== mark.tid) continue;
    if (
      ts >= origin &&
      ph === "I" &&
      (isAppendMarker(name) ||
        name === "swb-rx-timer" ||
        name === "swb-rx-cancel" ||
        name.startsWith("swb-rx-write-"))
    )
      timeline.push({ name, atMs: (ts - origin) / 1000 });
    if (
      ph === "I" &&
      (name === "swb-follow-read" || name === "swb-follow-read-end")
    )
      followMarks.push({ name, atMs: (ts - origin) / 1000 });
    if (ph !== "X" || !(dur > 0)) continue;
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
    spans.sort((a, b) => a.startMs - b.startMs || b.durationMs - a.durationMs);
  const forcedShape = intersectSpans(
    groups.get("forcedLayout"),
    groups.get("shapeText"),
  );
  groups.set("forcedShape", forcedShape);
  // 派发可嵌在主帧中，保留共有的整形区间。只统计时间交集，不推断触发来源。
  const dispatch = groups.get("dispatch");
  const frameTaskShape = intersectSpans(
    groups.get("frameTask"),
    groups.get("shapeText"),
  );
  groups.set("dispatchLayout", intersectSpans(dispatch, groups.get("layout")));
  groups.set(
    "dispatchShape",
    intersectSpans(dispatch, groups.get("shapeText")),
  );
  groups.set("frameTaskShape", frameTaskShape);
  groups.set("dispatchFrameShape", intersectSpans(dispatch, frameTaskShape));
  // 只保留按键与编辑事件类型，不保存键值、正文或跟踪参数。
  const keydowns = groups.get("keydown");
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
  timeline.sort((a, b) => a.atMs - b.atMs);
  recordWriteFrames(report, timeline, groups, partial);
  if (partial) return;
  const markers = timeline.filter(({ name }) => isAppendMarker(name));
  // 单行基准中，只有紧邻完成标记的同步续写才能确定结束时间。
  const sync = [];
  for (const [index, mark] of markers.entries()) {
    const next = markers[index + 1];
    if (mark.name === "swb-rx-sync" && next?.name === "swb-rx-done")
      sync.push({ startMs: mark.atMs, durationMs: next.atMs - mark.atMs });
  }
  groups.set("syncForcedShape", intersectSpans(forcedShape, sync));
  groups.set(
    "callbackForcedShape",
    intersectSpans(forcedShape, groups.get("callback")),
  );
  groups.set(
    "frameCallbackForcedShape",
    intersectSpans(groups.get("frameForcedShape"), groups.get("callback")),
  );
  groups.set(
    "editorForcedShape",
    intersectSpans(forcedShape, groups.get("editor")),
  );
  groups.delete("editor");
  // 各类工作可以相互包含，不能将排版、整形、任务时长相加。
  function windowMs(from, until) {
    const result = {};
    for (const [key, spans] of groups) {
      const elapsed = overlapMs(spans, from, until);
      if (elapsed > 0) result[key] = elapsed;
    }
    return result;
  }
  const waits = appendWaits(markers);
  if (waits.length) groups.set("appendWait", waits);
  if (markers.some((e) => !appendMarks.has(e.name))) {
    // 跟随标记独立配对，不打断同步追加与完成标记的相邻关系。
    followMarks.sort((a, b) => a.atMs - b.atMs);
    const reads = [];
    for (const [i, mark] of followMarks.entries()) {
      const next = followMarks[i + 1];
      if (
        mark.name === "swb-follow-read" &&
        next?.name === "swb-follow-read-end"
      )
        reads.push({ startMs: mark.atMs, durationMs: next.atMs - mark.atMs });
    }
    // 末段输入可能早于最后一次交付。输入与末批统计共用同一组跟随读取区间。
    groups.set("followRead", reads);
    groups.set("followLayout", intersectSpans(reads, groups.get("layout")));
    groups.set("followShape", intersectSpans(reads, groups.get("shapeText")));
    report.receiveLagMs = receiveLag(report, markers, groups);
    const start = report.deliveries[0].elapsedMs;
    report.receiveShapeMs = Object.fromEntries(
      [
        "forcedShape",
        "frameForcedShape",
        "callbackForcedShape",
        "frameCallbackForcedShape",
        "editorForcedShape",
        "syncForcedShape",
      ].map((key) => [
        key,
        overlapMs(groups.get(key), start, report.fullPayloadMs),
      ]),
    );
  }
  const appends = markers
    .filter((e) => appendMarks.has(e.name))
    .map(({ name, atMs }) => ({ path: appendMarks.get(name), atMs }));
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
    // 仅拆分同一任务内、实际覆盖捕获监听器入口的按键分派。时钟不吻合时保留未知。
    const keydown =
      sample.action === "keydown" && deliveryTask
        ? keydowns?.find(
            ({ startMs, durationMs }) =>
              startMs >= Math.max(eventMs, deliveryTask.startMs) &&
              startMs <= deliveredMs &&
              deliveredMs < startMs + durationMs,
          )
        : undefined;
    const deliveryTaskEndMs =
      deliveryTask && deliveryTask.startMs + deliveryTask.durationMs;
    const split = Math.min(deliveryTaskEndMs ?? nextFrameMs, nextFrameMs);
    const changes = report.textChangesMs;
    const previous = changes?.findLast((ms) => ms <= eventMs);
    const writes = appendWindow(appends, groups, eventMs, nextFrameMs);
    // 送达时刻的追加归到送达后。DOM 变动通知晚于写入，不能代替起点。
    const queuedWrite = writes.find(
      ({ atMs }) => atMs >= eventMs && atMs < deliveredMs,
    );
    const firstWrite = writes.find(({ atMs }) => atMs >= deliveredMs);
    sample.mainThreadMs = {
      dispatchTimingVersion: 1,
      ...(appends.length && { appends: writes }),
      ...(queuedWrite && {
        queueBeforeAppend: windowMs(eventMs, queuedWrite.atMs),
        queueFromAppend: windowMs(queuedWrite.atMs, deliveredMs),
      }),
      ...(firstWrite && {
        beforeAppend: windowMs(deliveredMs, firstWrite.atMs),
        fromAppend: windowMs(firstWrite.atMs, nextFrameMs),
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
        deliveryTaskEndMs,
        ...(keydown && {
          keydownStartMs: keydown.startMs,
          queueBeforeKeydown: windowMs(
            Math.max(eventMs, deliveryTask.startMs),
            keydown.startMs,
          ),
          queueInKeydown: windowMs(keydown.startMs, deliveredMs),
        }),
        afterDeliveryInTask: windowMs(deliveredMs, split),
        afterDeliveryLater: windowMs(split, nextFrameMs),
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
