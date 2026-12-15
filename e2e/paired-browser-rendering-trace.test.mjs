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
    dispatchTimingVersion: 1,
    queue: { task: 5, layout: 2 },
    queueInDeliveryTask: { task: 5, layout: 2 },
    afterDelivery: { task: 10, layout: 7 },
    deliveryTaskEndMs: 30,
    afterDeliveryInTask: { task: 10, layout: 7 },
    afterDeliveryLater: {},
  });
  assert.deepEqual(report.tailControls[0].mainThreadMs, {
    dispatchTimingVersion: 1,
    queue: { task: 1 },
    queueInDeliveryTask: { task: 1 },
    afterDelivery: { task: 4 },
    deliveryTaskEndMs: 30,
    afterDeliveryInTask: { task: 4 },
    afterDeliveryLater: {},
  });
});

test("separates pre-dispatch layout from keydown handling only within the delivery task", () => {
  const mark = { name: "swb-receive-start", ts: 0, pid: 1, tid: 2 };
  const span = (name, start, end, type) => ({
    ...mark,
    name,
    ts: start * 1000,
    dur: (end - start) * 1000,
    ph: "X",
    args: { data: { type, key: "private" } },
  });
  const traceEvents = [
    mark,
    span("RunTask", 0, 4),
    span("RunTask", 6, 25),
    span("EventDispatch", 2, 5, "keydown"),
    span("EventDispatch", 7, 18, "keypress"),
    { ...span("EventDispatch", 8, 19, "keydown"), tid: 3 },
    span("EventDispatch", 14, 19, "keydown"),
    span("Blink.ForcedStyleAndLayout.UpdateTime", 3, 16),
    span("FunctionCall", 13, 18),
    span("LayoutView::HitTest", 10, 12),
  ];
  const key = {
    action: "keydown",
    eventMs: 1,
    deliveredMs: 17,
    nextFrameMs: 22,
  };
  const report = {
    pageStartMs: 0,
    controls: [],
    tailControls: [
      key,
      { ...key, action: "pointerdown" },
      { ...key, deliveredMs: 19 },
    ],
  };
  summarizeReceiveTrace(gzipSync(JSON.stringify({ traceEvents })), 0, report);
  const [hit, other, missing] = report.tailControls.map((s) => s.mainThreadMs);
  assert.equal(hit.keydownStartMs, 14);
  assert.equal(hit.queueBeforeKeydown.task, 8);
  assert.equal(hit.queueBeforeKeydown.forcedLayout, 8);
  assert.equal(hit.queueBeforeKeydown.callback, 1);
  assert.equal(hit.queueBeforeKeydown.hitTest, 2);
  assert.equal(hit.queueInKeydown.forcedLayout, 2);
  assert.equal(hit.queueInKeydown.callback, 3);
  assert.equal(other.keydownStartMs, undefined);
  assert.equal(missing.queueBeforeKeydown, undefined);
  assert(!JSON.stringify(report).includes("private"));
});

test("splits callbacks and later tasks at the outer delivery task even for equal starts", () => {
  const mark = { name: "swb-receive-start", ts: 0, pid: 1, tid: 2 };
  const span = (name, ts, dur) => ({
    ...mark,
    name,
    ts: ts * 1000,
    dur: dur * 1000,
    ph: "X",
  });
  const report = {
    pageStartMs: 0,
    controls: [
      { eventMs: 0, deliveredMs: 3, nextFrameMs: 17 },
      { eventMs: 9, deliveredMs: 10, nextFrameMs: 17 },
    ],
    tailControls: [],
  };
  const traceEvents = [
    mark,
    span("RunTask", 1, 4),
    span("ThreadControllerImpl::RunTask", 1, 8),
    span("FunctionCall", 2, 4),
    span("RunMicrotasks", 6, 2),
    span("RunTask", 12, 9),
    span("TimerFire", 13, 7),
    span("FunctionCall", 14, 6),
  ];
  summarizeReceiveTrace(gzipSync(JSON.stringify({ traceEvents })), 0, report);
  const [first, missing] = report.controls.map((s) => s.mainThreadMs);
  assert.equal(first.deliveryTaskEndMs, 9);
  assert.deepEqual(first.afterDeliveryInTask, {
    task: 6,
    callback: 3,
    microtasks: 2,
  });
  assert.deepEqual(first.afterDeliveryLater, {
    task: 5,
    timer: 4,
    callback: 3,
  });
  assert.equal(missing.deliveryTaskEndMs, undefined);
  assert.equal(missing.afterDeliveryLater, undefined);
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

test("receive input separates frame work from the task delivering the event", () => {
  const mark = { name: "swb-receive-start", ts: 0, pid: 1, tid: 2 };
  const span = (name, start, end) => ({
    ...mark,
    name,
    ph: "X",
    ts: start * 1000,
    dur: (end - start) * 1000,
  });
  const traceEvents = [
    mark,
    span("RunTask", 11, 15),
    span("Layout", 7, 15),
    { ...span("Layout", 0, 20), tid: 99 },
    {
      ...span("EventDispatch", 10, 14),
      args: { data: { type: "keydown", key: "private" } },
    },
    { ...span("EventDispatch", 13, 16), args: { data: { type: "input" } } },
    { ...span("EventDispatch", 8, 11), args: { data: { type: "private" } } },
    span("ThreadControllerImpl::RunTask", 10, 20),
    {
      ...span("RunTask", 2, 9),
      args: { src_func: "ScheduledActionSendBeginMainFrame" },
    },
    span("Blink.ForcedStyleAndLayout.UpdateTime", 4, 14),
    span("Blink.ForcedStyleAndLayout.UpdateTime", 5, 6),
    ...[
      [6, 12],
      [3, 8],
      [14, 16],
    ].map(([start, end]) =>
      span("InlineNode::ShapeTextIncludingFirstLine", start, end),
    ),
  ];
  const report = {
    pageStartMs: 0,
    textChangesMs: [1, 2, 13, 14, 18, 19],
    controls: [{ eventMs: 1, deliveredMs: 9, nextFrameMs: 11 }],
    tailControls: [{ eventMs: 1, deliveredMs: 13, nextFrameMs: 18 }],
  };
  summarizeReceiveTrace(gzipSync(JSON.stringify({ traceEvents })), 0, report);
  assert.equal(report.controls[0].mainThreadMs.queueInDeliveryTask, undefined);
  const { queue, queueInDeliveryTask, afterDelivery } =
    report.tailControls[0].mainThreadMs;
  assert.equal(report.tailControls[0].mainThreadMs.beforeAppend, undefined);
  assert.deepEqual(report.tailControls[0].mainThreadMs.textChanges, {
    lastBeforeEventMs: 0,
    inQueue: 2,
    afterDelivery: 2,
  });
  assert.equal(queue.keydownForcedShape, 2);
  assert.equal(queue.dispatchLayout, 5);
  assert.equal(queue.dispatchShape, 4);
  assert.equal(queue.frameTaskShape, 6);
  assert.equal(queue.dispatchFrameShape, 1);
  assert.equal(afterDelivery.dispatchLayout, 2);
  assert.equal(afterDelivery.dispatchShape, 2);
  assert.equal(afterDelivery.frameTaskShape, undefined);
  assert.equal(afterDelivery.dispatchFrameShape, undefined);
  assert.equal(afterDelivery.inputForcedShape, undefined);
  assert.ok(!JSON.stringify(report).includes("private"));
  assert.equal(queue.forcedShape, 8);
  assert.equal(queue.frameForcedShape, 5);
  assert.equal(queueInDeliveryTask.forcedShape, 2);
  assert.equal(queueInDeliveryTask.frameForcedShape, undefined);
  assert.equal(afterDelivery.forcedShape, undefined);
});

test("receive appends keep only the latest prior mark and stop at the next append or frame", () => {
  const mark = { name: "swb-receive-start", pid: 2, tid: 3, ph: "I", ts: 9000 };
  const append = (path, at) => ({
    ...mark,
    name: "swb-rx-" + path,
    ts: 10000 + at * 1000,
    args: { detail: "private" },
  });
  const span = (name, at, duration = 1) => ({
    ...mark,
    name,
    ph: "X",
    ts: 10000 + at * 1000,
    dur: duration * 1000,
  });
  const shape = "InlineNode::ShapeTextIncludingFirstLine";
  const traceEvents = [
    mark,
    span("RunTask", 0, 30),
    append("initial", -0.5),
    append("sync", 1),
    append("frame", 4),
    append("user-visible", 3),
    append("direct", 9),
    append("background", 12),
    { ...append("initial", 4.5), tid: 4 },
    { ...append("initial", 4.5), pid: 1 },
    { ...append("initial", 4.5), ph: "B" },
    append("private", 5),
    span("Layout", 3.5, 2),
    span("Layout", 6),
    span(shape, 9),
    span(shape, 12),
  ];
  const report = {
    pageStartMs: 2,
    controls: [{ eventMs: 0, deliveredMs: 0.5, nextFrameMs: 1.5 }],
    tailControls: [{ eventMs: 3, deliveredMs: 5, nextFrameMs: 11 }],
  };
  summarizeReceiveTrace(gzipSync(JSON.stringify({ traceEvents })), 1, report);
  const first = report.controls[0].mainThreadMs;
  const tail = report.tailControls[0].mainThreadMs;
  assert.equal(first.queueBeforeAppend, undefined);
  assert.deepEqual(tail.queueBeforeAppend, {});
  assert.deepEqual(tail.queueFromAppend, { task: 2, layout: 1.5 });
  assert.deepEqual(first.beforeAppend, { task: 0.5 });
  assert.deepEqual(first.fromAppend, { task: 0.5 });
  assert.deepEqual(tail.beforeAppend, { task: 4, layout: 1.5 });
  assert.deepEqual(tail.fromAppend, { task: 2, shapeText: 1 });
  assert.deepEqual(first.appends, [{ path: "sync", atMs: 1 }]);
  assert.deepEqual(report.tailControls[0].mainThreadMs.appends, [
    { path: "user-visible", atMs: 3, layoutDelayMs: 0.5 },
    { path: "frame", atMs: 4, layoutDelayMs: 2 },
    { path: "direct", atMs: 9, shapeTextDelayMs: 0 },
  ]);
  assert.ok(!JSON.stringify(report).includes("private"));
});

test("queued appends split at the first write and clip scheduled waits to each input phase", () => {
  const mark = { name: "swb-receive-start", ts: 9000, pid: 1, tid: 2, ph: "I" };
  const stamp = (path, ms) => ({
    ...mark,
    name: "swb-rx-" + path,
    ts: 10000 + ms * 1000,
  });
  const traceEvents = [
    mark,
    { ...mark, name: "RunTask", ph: "X", ts: 10000, dur: 30000 },
    stamp("commit", 0),
    stamp("schedule", 1),
    stamp("frame", 5),
    stamp("schedule", 6),
    stamp("commit", 7),
    stamp("user-visible", 10),
    stamp("schedule", 11),
    stamp("sync", 12),
    stamp("done", 13),
  ];
  const report = {
    pageStartMs: 1,
    deliveries: [{ elapsedMs: 7 }],
    fullPayloadMs: 15,
    controls: [{ eventMs: 3, deliveredMs: 8, nextFrameMs: 14 }],
    tailControls: [{ eventMs: 6, deliveredMs: 10, nextFrameMs: 13 }],
  };
  summarizeReceiveTrace(gzipSync(JSON.stringify({ traceEvents })), 0, report);
  const first = report.controls[0].mainThreadMs;
  assert.deepEqual(first.queueBeforeAppend, { task: 2, appendWait: 2 });
  assert.deepEqual(first.queueFromAppend, { task: 3, appendWait: 2 });
  assert.deepEqual(first.beforeAppend, { task: 2, appendWait: 2 });
  assert.deepEqual(first.fromAppend, { task: 4 });
  const tail = report.tailControls[0].mainThreadMs;
  assert.deepEqual(tail.queue, { task: 4, appendWait: 4 });
  assert.equal(tail.queueFromAppend, undefined);
  assert.deepEqual(tail.beforeAppend, {});
  assert.equal(report.receiveLagMs.append.queued, 3);
});

test("receive shaping attributes only overlapping frame, callback, editor and completed sync spans", () => {
  const mark = { name: "swb-receive-start", ts: 0, pid: 1, tid: 2, ph: "I" };
  const stamp = (name, ms, duration) => ({
    ...mark,
    name,
    ts: ms * 1000,
    ...(duration && { ph: "X", dur: duration * 1000 }),
  });
  const traceEvents = [
    mark,
    {
      ...stamp("RunTask", 0, 14),
      args: { src_func: "ScheduledActionSendBeginMainFrame" },
    },
    stamp("RunTask", 14, 10),
    stamp("FunctionCall", 8, 8),
    stamp("FunctionCall", 9, 2),
    stamp("Editor::HandleKeyboardEvent", 14, 5),
    { ...stamp("FunctionCall", 3, 4), tid: 8 },
    stamp("Blink.ForcedStyleAndLayout.UpdateTime", 1, 20),
    stamp("InlineNode::ShapeTextIncludingFirstLine", 2, 20),
    stamp("swb-rx-sync", 2),
    stamp("swb-rx-done", 6),
    stamp("swb-rx-sync", 7),
    stamp("swb-rx-commit", 10),
    stamp("swb-rx-sync", 11),
    stamp("swb-rx-done", 13),
  ].reverse();
  const report = {
    pageStartMs: 0,
    deliveries: [{ elapsedMs: 4 }, { elapsedMs: 10 }],
    fullPayloadMs: 18,
    controls: [{ eventMs: 6, deliveredMs: 12, nextFrameMs: 18 }],
    tailControls: [],
  };
  summarizeReceiveTrace(gzipSync(JSON.stringify({ traceEvents })), 0, report);
  assert.deepEqual(report.receiveShapeMs, {
    forcedShape: 14,
    frameForcedShape: 10,
    callbackForcedShape: 8,
    frameCallbackForcedShape: 6,
    editorForcedShape: 4,
    syncForcedShape: 4,
  });
  const { queue, afterDelivery } = report.controls[0].mainThreadMs;
  assert.equal(queue.syncForcedShape, 1);
  assert.equal(afterDelivery.syncForcedShape, 1);
  assert.equal(queue.editorForcedShape, undefined);
  assert.equal(afterDelivery.editorForcedShape, 4);
  assert.equal(queue.frameCallbackForcedShape, 4);
  assert.equal(afterDelivery.frameCallbackForcedShape, 2);
  assert.equal(afterDelivery.callbackForcedShape, 4);
});

test("write frames distinguish timer takeover and retain partial progress on timeout", () => {
  const mark = { name: "swb-receive-start", ts: 1000, pid: 1, tid: 2, ph: "I" };
  const stamp = (name, ms, duration) => ({
    ...mark,
    name,
    ts: 1000 + ms * 1000,
    ...(duration && { ph: "X", dur: duration * 1000 }),
  });
  function read(partial, ...events) {
    const report = {
      pageStartMs: 0,
      deliveries: [{ elapsedMs: 5 }],
      framesMs: [3, 10, 1010, 1030],
      ...(!partial && { fullPayloadMs: 1010 }),
      controls: [{ eventMs: 4, deliveredMs: 6, nextFrameMs: 8 }],
      tailControls: [],
    };
    summarizeReceiveTrace(
      gzipSync(
        JSON.stringify({
          traceEvents: [
            mark,
            stamp("RunTask", 0, 1050),
            stamp("swb-rx-schedule", 1),
            stamp("swb-rx-cancel", 2),
            stamp("swb-rx-initial", 3),
            stamp("swb-rx-write-0-4-4", 4),
            stamp("swb-rx-commit", 5),
            stamp("swb-rx-schedule", 6),
            stamp("swb-rx-frame", 7),
            stamp("swb-rx-write-4-10-30", 8),
            stamp("swb-rx-schedule", 9),
            stamp("Layout", 1006, 10),
            stamp("Layout", 1007, 2),
            stamp("InlineNode::ShapeTextIncludingFirstLine", 1009, 3),
            ...events,
          ],
        }),
      ),
      0,
      report,
      { partial },
    );
    return JSON.parse(JSON.stringify(report));
  }
  const result = read(
    false,
    stamp("swb-rx-timer", 1009),
    stamp("swb-rx-user-visible", 1009),
    stamp("swb-rx-write-10-30-30", 1010.05),
    stamp("swb-rx-done", 1010.1),
  );
  assert.deepEqual(result.receiveWriteFrames, [
    {
      frameIndex: 1,
      layoutMs: 4,
      shapeMs: 1,
      writes: [
        {
          path: "initial",
          afterWrite: { untilMs: 7, layoutMs: 0, shapeMs: 0 },
          startMs: 3,
          atMs: 4,
          offset: 0,
          end: 4,
          target: 4,
          timer: false,
        },
        {
          path: "frame",
          afterWrite: { untilMs: 1009, layoutMs: 3, shapeMs: 0 },
          startMs: 7,
          atMs: 8,
          offset: 4,
          end: 10,
          target: 30,
          timer: false,
          scheduledMs: 6,
        },
      ],
    },
    {
      frameIndex: 2,
      layoutMs: 6,
      shapeMs: 2,
      writes: [
        {
          path: "user-visible",
          afterWrite: {
            untilMs: 1030,
            layoutMs: 1016 - 1010.05,
            shapeMs: 1012 - 1010.05,
          },
          startMs: 1009,
          atMs: 1010.05,
          offset: 10,
          end: 30,
          target: 30,
          timer: true,
          scheduledMs: 9,
        },
      ],
    },
  ]);
  const pending = read(true);
  assert.equal(pending.pendingReceiveScheduleMs, 9);
  assert.equal(pending.receiveWriteFrames.length, 1);
  assert.equal(pending.receiveWriteFrames[0].writes[0].afterWrite, undefined);
  assert.equal(pending.receiveLagMs, undefined);
  const late = read(
    true,
    stamp("swb-rx-background", 1014),
    stamp("swb-rx-write-10-20-30", 1015),
  );
  assert.equal(late.pendingReceiveScheduleMs, undefined);
  assert.equal(late.unobservedWrites[0].end, 20);
  assert.throws(
    () => read(true, stamp("swb-rx-write-private", 9)),
    /Invalid receive write/,
  );
});

test("receive lag separates the final text commit, queued slices and observation", () => {
  const mark = { name: "swb-receive-start", ts: 9000, pid: 1, tid: 2, ph: "I" };
  const stamp = (name, ms, duration) => ({
    ...mark,
    name,
    ts: 10000 + ms * 1000,
    args: { detail: "private" },
    ...(duration && { ph: "X", dur: duration * 1000 }),
  });
  const receiveReport = (...events) => {
    const report = {
      pageStartMs: 1,
      deliveries: [{ elapsedMs: 10 }],
      fullPayloadMs: 50,
      controls: [{ eventMs: 4, deliveredMs: 6, nextFrameMs: 8 }],
      tailControls: [],
    };
    summarizeReceiveTrace(
      gzipSync(
        JSON.stringify({
          traceEvents: [mark, stamp("RunTask", 0, 60), ...events],
        }),
      ),
      0,
      report,
    );
    return report;
  };
  const read = (...events) => receiveReport(...events).receiveLagMs;
  assert.equal(read(stamp("swb-rx-sync", 23)), undefined);
  const unclassified = {
    scriptLayout: 0,
    frameLayout: 0,
    scriptShape: 0,
    frameShape: 0,
  };
  const commit = stamp("swb-rx-commit", 15);
  const done = stamp("swb-rx-done", 40);
  // 输入早于最后一批，分别裁切排队和送达后的跟随读取。
  const report = receiveReport(
    stamp("swb-rx-commit", 15),
    stamp("swb-rx-done", 40),
    stamp("swb-follow-read-end", 7),
    stamp("swb-follow-read", 3),
    stamp("Layout", 5, 4),
    stamp("InlineNode::ShapeTextIncludingFirstLine", 6, 2),
    stamp("swb-follow-read", 7.5),
  );
  const work = report.controls[0].mainThreadMs;
  assert.equal(work.queue.followRead, 2);
  assert.equal(work.queue.followLayout, 1);
  assert.equal(work.queue.followShape, undefined);
  assert.equal(work.afterDelivery.followRead, 1);
  assert.equal(work.afterDelivery.followLayout, 1);
  assert.equal(work.afterDelivery.followShape, 1);
  assert.equal(report.receiveLagMs.commit.followRead, 0);
  assert.deepEqual(
    read(
      done,
      commit,
      stamp("swb-rx-commit", 5),
      stamp("swb-rx-done", 6),
      stamp("swb-rx-schedule", 12),
      stamp("swb-rx-frame", 22),
      stamp("swb-rx-schedule", 23),
      stamp("swb-rx-user-visible", 38),
      stamp("Layout", 12, 6),
      stamp("Layout", 15, 2),
      stamp("swb-follow-read-end", 20),
      stamp("swb-follow-read", 13),
      stamp("InlineNode::ShapeTextIncludingFirstLine", 16, 1),
      stamp("swb-follow-read", 26),
      { ...stamp("swb-follow-read-end", 30), tid: 3 },
      stamp("Layout", 39, 20),
      stamp("InlineNode::ShapeTextIncludingFirstLine", 41, 5),
      { ...stamp("swb-rx-done", 48), tid: 3 },
      stamp("swb-rx-private", 36),
      stamp("swb-rx-done", 55),
    ),
    {
      commit: {
        elapsed: 5,
        task: 5,
        layout: 3,
        shapeText: 0,
        ...unclassified,
        followRead: 2,
        followLayout: 2,
        followShape: 0,
        queued: 3,
        waits: [
          {
            path: "frame",
            elapsed: 3,
            task: 3,
            layout: 3,
            shapeText: 0,
            ...unclassified,
            followRead: 2,
            followLayout: 2,
            followShape: 0,
          },
        ],
      },
      append: {
        elapsed: 25,
        task: 25,
        layout: 4,
        shapeText: 1,
        ...unclassified,
        followRead: 5,
        followLayout: 3,
        followShape: 1,
        queued: 22,
        waits: [
          {
            path: "frame",
            elapsed: 7,
            task: 7,
            layout: 3,
            shapeText: 1,
            ...unclassified,
            followRead: 5,
            followLayout: 3,
            followShape: 1,
          },
          {
            path: "user-visible",
            elapsed: 15,
            task: 15,
            layout: 0,
            shapeText: 0,
            ...unclassified,
            followRead: 0,
            followLayout: 0,
            followShape: 0,
          },
        ],
      },
      observation: {
        elapsed: 10,
        task: 10,
        layout: 10,
        shapeText: 5,
        ...unclassified,
        followRead: 0,
        followLayout: 0,
        followShape: 0,
        queued: 0,
        waits: [],
      },
    },
  );
  assert.deepEqual(
    read(stamp("swb-rx-schedule", 12), commit, stamp("swb-rx-sync", 16), done)
      .append,
    {
      elapsed: 25,
      task: 25,
      layout: 0,
      shapeText: 0,
      ...unclassified,
      followRead: 0,
      followLayout: 0,
      followShape: 0,
      queued: 0,
      waits: [],
    },
  );
  // 12–18 ms 跨越提交边界，嵌套回调和微任务只算一次；18–20 ms 无法归类。
  const attributed = read(
    commit,
    done,
    stamp("swb-rx-schedule", 12),
    stamp("swb-rx-frame", 22),
    stamp("Layout", 10, 10),
    stamp("InlineNode::ShapeTextIncludingFirstLine", 12, 8),
    {
      ...stamp("RunTask", 12, 6),
      args: { src_func: "ScheduledActionSendBeginMainFrame" },
    },
    stamp("FunctionCall", 13, 3),
    stamp("RunMicrotasks", 14, 1),
    stamp("EvaluateScript", 10, 1),
    { ...stamp("FunctionCall", 10, 10), tid: 3 },
  );
  const parts = ({ scriptLayout, frameLayout, scriptShape, frameShape }) => [
    scriptLayout,
    frameLayout,
    scriptShape,
    frameShape,
  ];
  assert.deepEqual(parts(attributed.commit), [3, 1, 2, 1]);
  assert.deepEqual(parts(attributed.commit.waits[0]), [2, 1, 2, 1]);
  assert.deepEqual(parts(attributed.append), [1, 2, 1, 2]);
  assert.deepEqual(parts(attributed.append.waits[0]), [1, 2, 1, 2]);
  assert.throws(() => read(commit), /completion/);
  assert.throws(() => read(done), /commit/);
  assert.throws(
    () => read(commit, done, stamp("swb-rx-commit", 40)),
    /completion/,
  );
  assert.equal(
    read(stamp("swb-rx-commit", 9.95), stamp("swb-rx-done", 50.05)).append
      .elapsed,
    40,
  );
  assert.throws(() => read(stamp("swb-rx-commit", 7), done), /commit/);
});
