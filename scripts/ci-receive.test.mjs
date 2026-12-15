import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import {
  binaryBytes,
  chunkBytes,
  receiveBytes,
  receiveBacklog,
} from "../e2e/browser/receive-view.ts";
import { checkReceive, inputTiming } from "./ci-receive.mjs";

const sample = {
  action: "input",
  chunks: 2,
  eventMs: 10,
  deliveredMs: 50,
  nextFrameMs: 110,
};
const timing = {
  pageStartMs: 150,
  frameProbe: { pageStartMs: 100, longFrames: null },
};

test("input dispatch and frame shaping share only observed shaping time", () => {
  const queue = {
    dispatch: 30,
    layout: 20,
    dispatchLayout: 10,
    shapeText: 25,
    frameTask: 35,
    dispatchShape: 15,
    frameTaskShape: 20,
    dispatchFrameShape: 10,
  };
  const measure = (change = {}, dispatchTimingVersion = 1) =>
    inputTiming(
      {
        ...sample,
        mainThreadMs: { dispatchTimingVersion, queue: { ...queue, ...change } },
      },
      timing,
    );
  measure();
  for (const change of [
    { dispatchLayout: 9 },
    { dispatchShape: 14 },
    { frameTaskShape: 19 },
    { dispatchFrameShape: 9 },
    { dispatchFrameShape: 16 },
    { dispatchFrameShape: undefined },
    { dispatch: null },
    { frameTask: Infinity },
  ])
    assert.throws(() => measure(change));
  assert.throws(() => measure({}, 2));
  inputTiming(
    { ...sample, mainThreadMs: { queue: { dispatch: 30, layout: 20 } } },
    timing,
  );
});

test("input follow reads intersect layout and shaping within each phase", () => {
  const measure = (mainThreadMs) =>
    inputTiming({ ...sample, mainThreadMs }, timing);
  const queue = { followRead: 20, layout: 35, followLayout: 15 };
  const afterDelivery = { followRead: 45, shapeText: 30, followShape: 15 };
  measure({ queue, afterDelivery });
  assert.throws(() => measure({ queue: { ...queue, followLayout: 14 } }));
  assert.throws(() =>
    measure({ afterDelivery: { ...afterDelivery, followShape: 31 } }),
  );
  assert.throws(() => measure({ queue: { followLayout: 1 } }));
});

test("splits queued work at the first append from the event up to delivery", () => {
  const queue = { task: 40, appendWait: 24 };
  const measure = (change = {}) =>
    inputTiming(
      {
        ...sample,
        action: "keydown",
        mainThreadMs: {
          appends: [{ atMs: 9 }, { atMs: 20 }, { atMs: 30 }, { atMs: 50 }],
          queue,
          queueBeforeAppend: { task: 10, appendWait: 4 },
          queueFromAppend: { task: 30, appendWait: 20 },
          ...change,
        },
      },
      timing,
    );
  measure();
  measure({
    appends: [{ atMs: 10 }],
    queueBeforeAppend: {},
    queueFromAppend: queue,
  });
  measure({ queueBeforeAppend: undefined, queueFromAppend: undefined });
  assert.throws(() => measure({ queueBeforeAppend: undefined }));
  assert.throws(() => measure({ queueFromAppend: undefined }));
  assert.throws(() => measure({ appends: [{ atMs: 19 }] }));
  assert.throws(() => measure({ appends: [{ atMs: 21 }] }));
  assert.throws(() =>
    measure({
      appends: [{ atMs: 9 }, { atMs: 50 }],
      queueBeforeAppend: queue,
      queueFromAppend: {},
    }),
  );
  assert.throws(() =>
    measure({ queueFromAppend: { task: 30, appendWait: 19 } }),
  );
});

test("clips work at the first append after delivery, including frame boundaries", () => {
  const measure = (atMs, change = {}) =>
    inputTiming(
      {
        ...sample,
        mainThreadMs: {
          appends: [{ atMs: 20 }, { atMs }, { atMs: 105 }],
          afterDelivery: { task: 60 },
          beforeAppend: { task: 30 },
          fromAppend: { task: 30 },
          ...change,
        },
      },
      timing,
    );
  measure(80);
  measure(50, { beforeAppend: {}, fromAppend: { task: 60 } });
  measure(110, {
    appends: [{ atMs: 110 }],
    beforeAppend: { task: 60 },
    fromAppend: {},
  });
  assert.throws(() => measure(79));
  assert.throws(() => measure(81));
  assert.throws(() => measure(80, { fromAppend: undefined }));
  assert.throws(() => measure(80, { beforeAppend: { task: 29 } }));
  assert.throws(() => measure(80, { appends: [{ atMs: 20 }] }));
});

test("validates the keydown split against the queue inside the delivery task", () => {
  const work = {
    deliveryTaskEndMs: 70,
    afterDelivery: { task: 20 },
    afterDeliveryInTask: { task: 20 },
    afterDeliveryLater: {},
    keydownStartMs: 45,
    queueInDeliveryTask: { task: 25, forcedLayout: 16 },
    queueBeforeKeydown: { task: 20, forcedLayout: 15 },
    queueInKeydown: { task: 5, forcedLayout: 1 },
  };
  const measure = (change = {}, action = "keydown") =>
    inputTiming(
      { ...sample, action, mainThreadMs: { ...work, ...change } },
      timing,
    );
  assert.equal(measure().mainThreadMs.keydownStartMs, 45);
  assert.throws(() => measure({ keydownStartMs: 51 }));
  assert.throws(() => measure({ keydownStartMs: 24 }));
  assert.throws(() =>
    measure({ queueBeforeKeydown: { task: 20, forcedLayout: 16 } }),
  );
  assert.throws(() => measure({ queueInKeydown: undefined }));
  assert.throws(() => measure({}, "input"));
});

test("checks the delivery task split and clips the resume focus to the observed window", () => {
  const mainThreadMs = {
    deliveryTaskEndMs: 80,
    afterDelivery: { task: 50, callback: 20 },
    afterDeliveryInTask: { task: 30, callback: 12 },
    afterDeliveryLater: { task: 20, callback: 8 },
  };
  const measure = (change = {}, startMs = 106, endMs = 125) =>
    inputTiming(
      { ...sample, mainThreadMs: { ...mainThreadMs, ...change } },
      { ...timing, resumeFocus: { startMs, endMs } },
    );
  assert.equal(measure().resumeFocusOverlapMs, 4);
  assert.equal(measure({}, 111, 112).resumeFocusOverlapMs, 0);
  assert.equal(inputTiming(sample, timing).resumeFocusOverlapMs, undefined);
  assert.throws(() => measure({ deliveryTaskEndMs: 49 }));
  assert.throws(() =>
    measure({ afterDeliveryLater: { task: 21, callback: 8 } }),
  );
  assert.throws(() =>
    measure({ afterDeliveryInTask: { task: 30, callback: NaN } }),
  );
  assert.throws(() => measure({}, 110, 109));
});

test("receive timing aligns both clocks, reports overlap without adding whole script durations", () => {
  const frames = [
    { startMs: 0, durationMs: 60, scripts: [] },
    {
      startMs: 55,
      durationMs: 130,
      renderStartMs: 58,
      styleAndLayoutStartMs: 165,
      scripts: [
        {
          startMs: 59,
          durationMs: 15,
          invoker: "oninput",
          forcedStyleAndLayoutMs: 4,
        },
        { startMs: 160, durationMs: 10, invoker: "after" },
      ],
    },
    { startMs: 160, durationMs: 60, scripts: [] },
  ];
  const result = inputTiming(sample, {
    ...timing,
    frameProbe: { pageStartMs: 100, longFrames: frames },
  });
  assert.equal(result.queueMs, 40);
  assert.equal(result.afterDeliveryMs, 60);
  assert.equal(result.totalMs, 100);
  assert.deepEqual(result.longFrameScriptOverlapMs, {
    queue: 14,
    afterDelivery: 0,
  });
  assert.deepEqual(result.frames, [
    {
      startFromEventMs: -5,
      renderStartFromEventMs: -2,
      styleAndLayoutStartFromEventMs: 105,
      durationMs: 130,
      scripts: [
        {
          startFromEventMs: -1,
          durationMs: 15,
          invoker: "oninput",
          forcedStyleAndLayoutMs: 4,
        },
      ],
    },
  ]);
  assert.equal(inputTiming(sample, timing).frames, null);
  assert.equal(inputTiming(sample, timing).longFrameScriptOverlapMs, null);
  assert.throws(() => inputTiming({ ...sample, nextFrameMs: 40 }, timing));
});

test("receive timing distinguishes absent rendering marks from a zero timestamp", () => {
  const { frames } = inputTiming(sample, {
    pageStartMs: 100,
    frameProbe: {
      pageStartMs: 120,
      longFrames: [
        { startMs: 0, durationMs: 70, renderStartMs: 0, scripts: [] },
        { startMs: 70, durationMs: 50, scripts: [] },
      ],
    },
  });
  assert.equal(frames[0].renderStartFromEventMs, 10);
  assert.equal(frames[0].styleAndLayoutStartFromEventMs, null);
  assert.equal(frames[1].renderStartFromEventMs, null);
  assert.equal(frames[1].styleAndLayoutStartFromEventMs, null);
});

test("receive timing clips unsorted overlapping scripts at delivery and the next frame", () => {
  const measure = (scripts) =>
    inputTiming(sample, {
      ...timing,
      frameProbe: {
        pageStartMs: 100,
        longFrames: [{ startMs: 50, durationMs: 150, scripts }],
      },
    }).longFrameScriptOverlapMs;
  // 观察器时钟上的输入区间为 [60, 100) 和 [100, 160)。
  assert.deepEqual(
    measure([
      { startMs: 150, durationMs: 40 },
      { startMs: 90, durationMs: 30 },
      { startMs: 55, durationMs: 20 },
      { startMs: 95, durationMs: 10 },
      { startMs: 115, durationMs: 10 },
    ]),
    { queue: 25, afterDelivery: 35 },
  );
  assert.deepEqual(measure([]), { queue: 0, afterDelivery: 0 });
});

test("delivery phases require one observed frame and a script before rendering", () => {
  // 观察器时钟上送达、渲染、回调分别在 100、150、160 ms。
  const frame = {
    startMs: 60,
    durationMs: 110,
    renderStartMs: 150,
    scripts: [
      { startMs: 110, durationMs: 15 },
      { startMs: 152, durationMs: 7 },
      { startMs: 90, durationMs: 20 },
      { startMs: 111, durationMs: 1 },
    ],
  };
  const phases = (changes) =>
    inputTiming(sample, {
      ...timing,
      frameProbe: { pageStartMs: 100, longFrames: [{ ...frame, ...changes }] },
    }).deliveryPhasesMs;
  assert.deepEqual(phases({}), {
    throughLastScript: 25,
    beforeRender: 25,
    fromRenderStart: 10,
  });
  assert.deepEqual(phases({ scripts: [{ startMs: 90, durationMs: 70 }] }), {
    throughLastScript: 50,
    beforeRender: 0,
    fromRenderStart: 10,
  });
  assert.equal(inputTiming(sample, timing).deliveryPhasesMs, null);
  for (const changes of [
    { durationMs: 99 },
    { startMs: 101 },
    { renderStartMs: 99 },
    { renderStartMs: 161 },
    { renderStartMs: undefined },
    { scripts: [] },
    {
      scripts: [
        { startMs: 80, durationMs: 20 },
        { startMs: 150, durationMs: 12 },
      ],
    },
  ])
    assert.equal(phases(changes), null);
});

test("printable control preserves bytes per batch, line breaks, tabs and the header", () => {
  const original = binaryBytes();
  const printable = receiveBytes(true);
  assert.deepEqual(receiveBytes(false), original);
  assert.equal(printable.length, original.length);
  assert.notDeepEqual(printable, original);
  assert.equal(printable.toString("ascii", 0, 8), "SWBtrace");
  for (const [i, byte] of original.entries()) {
    const visible = (byte >= 32 && byte <= 126) || [9, 10, 13].includes(byte);
    assert.equal(printable[i], visible ? byte : 46);
  }
});

test("capture cannot substitute one payload or prefix for the other", () => {
  for (const stopping of [false, true]) {
    const { host, browser } = fixture(stopping, true);
    assert.equal(
      checkReceive(host, browser, stopping, "printable").payloadKind,
      "printable",
    );
    assert.throws(() => checkReceive(host, browser, stopping));
    assert.throws(() =>
      checkReceive(host, { ...browser, payloadKind: "binary" }, stopping),
    );
    host.recording.rawSha256 = fixture(stopping).host.recording.rawSha256;
    assert.throws(() => checkReceive(host, browser, stopping, "printable"));
  }
});

function fixture(stopping, printable = false) {
  const source = receiveBytes(printable);
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const rawSha256 = hash(source);
  const rxBytes = stopping ? source.length / 2 : source.length;
  const n = String(rxBytes / chunkBytes);
  const budgets = (used, peak) => ({
    source: { usedBytes: "4", peakBytes: "5", limitBytes: "32" },
    reader: { usedBytes: "0", peakBytes: "0", limitBytes: "32" },
    captureQueue: {
      usedBytes: String(used),
      peakBytes: String(peak),
      limitBytes: "16",
    },
  });
  const host = {
    opens: 1,
    writes: 0,
    chunkBytes,
    rxBytes: source.length,
    rawSha256,
    recording: {
      rxBytes,
      rawSha256: hash(source.subarray(0, rxBytes)),
      watermarks: { written: n, flushed: n, synced: n, verified: n },
      before: budgets(0, 0),
      captureOnly: budgets(5, 5),
      withBrowser: budgets(7, 8),
      afterStop: budgets(0, 12),
      afterBrowserExit: budgets(0, 12),
      bytesSentByStop: rxBytes,
      chunksSentAfterStop: (source.length - rxBytes) / chunkBytes,
      rxProgressAfterStop: { rxBytes: rxBytes + chunkBytes },
    },
  };
  const browser = {
    ...timing,
    ...(printable && { payloadKind: "printable" }),
    deliveries: [
      { elapsedMs: 4 },
      { elapsedMs: 14, throughBytes: source.length },
    ],
    fullPayloadMs: 34,
    fullPayloadNextFrameMs: 50,
    lastBatchToTextMs: 20,
    lastBatchToNextFrameMs: 36,
    writeEpochs: [],
    discontinuity: false,
    cpuThrottle: 4,
    rawSha256,
    bytes: source.length,
    referenceMs: 100,
    controls: Array(6).fill(sample),
    tailControls: ["keydown", "pointerdown"].map((action) => ({
      ...sample,
      action,
    })),
    inputAtOrAboveReference: 0,
    inputFromEventAtOrAboveReference: 6,
  };
  return { host, browser };
}

test("frame backlog counts decoded UTF-16 units across split UTF-8 and frozen input", () => {
  const bytes = Buffer.from("a🧪温b");
  const samples = {
    framesMs: [1, 2, 3, 4, 5, 6, 7],
    fullPayloadMs: 6,
    fullPayloadNextFrameMs: 7,
    controls: [
      { action: "Freeze", deliveredMs: 2 },
      { action: "Resume", deliveredMs: 4 },
    ],
    deliveries: [2, 5, 6, 9].map((throughBytes, i) => ({
      elapsedMs: i + 1,
      throughBytes,
    })),
    frameProgress: [
      { deliveries: 1, codeUnits: 0 },
      { deliveries: 2, codeUnits: 1 },
      { deliveries: 3, codeUnits: 1 },
      { deliveries: 4, codeUnits: 1 },
      { deliveries: 4, codeUnits: 3 },
      { deliveries: 4, codeUnits: 5 },
    ],
  };
  assert.deepEqual(receiveBacklog(bytes, samples), {
    live: 1,
    frozen: 2,
    resumed: 4,
  });
  for (const [index, change] of [
    [0, { codeUnits: 2 }],
    [1, { deliveries: 4 }],
    [3, { deliveries: 1 }],
    [4, { codeUnits: 0 }],
    [5, { codeUnits: 4 }],
  ]) {
    const bad = structuredClone(samples);
    Object.assign(bad.frameProgress[index], change);
    assert.throws(() => receiveBacklog(bytes, bad));
  }
});

test("receive receipts recompute frame backlog and distinguish unsampled phases", () => {
  const { host, browser } = fixture(false);
  browser.controls.push(
    { ...sample, action: "Freeze", deliveredMs: 11 },
    { ...sample, action: "Resume", deliveredMs: 22 },
  );
  browser.deliveries[0].throughBytes = 1;
  browser.framesMs = [8, 34, 50];
  browser.frameProgress = [
    { deliveries: 1, codeUnits: 0 },
    {
      deliveries: 2,
      codeUnits: new TextDecoder().decode(binaryBytes(), { stream: true })
        .length,
    },
  ];
  browser.peakBacklogCodeUnits = { live: 1, frozen: null, resumed: 0 };
  assert.deepEqual(
    checkReceive(host, browser, false).peakBacklogCodeUnits,
    browser.peakBacklogCodeUnits,
  );
  browser.peakBacklogCodeUnits.live = 0;
  assert.throws(() => checkReceive(host, browser, false));
  delete browser.peakBacklogCodeUnits;
  assert.throws(() => checkReceive(host, browser, false));
});

test("last batch timings require complete delivery and ordered frame observations", () => {
  const { host, browser } = fixture(false);
  assert.deepEqual(checkReceive(host, browser, false).lastBatchMs, {
    text: 20,
    nextFrame: 36,
  });
  for (const change of [
    { receiveIdleMs: 100 },
    { deliveries: [] },
    { deliveries: [{ elapsedMs: 14, throughBytes: browser.bytes - 1 }] },
    { fullPayloadMs: 12, lastBatchToTextMs: -2 },
    { fullPayloadNextFrameMs: 30, lastBatchToNextFrameMs: 16 },
    { fullPayloadNextFrameMs: Infinity, lastBatchToNextFrameMs: Infinity },
    { lastBatchToTextMs: 21 },
    { lastBatchToNextFrameMs: 37 },
  ])
    assert.throws(() => checkReceive(host, { ...browser, ...change }, false));
});

test("first batch timings start at page delivery and require ordered observations", () => {
  const { host, browser } = fixture(false);
  browser.firstTextMs = 17;
  browser.firstTextFrameMs = 29;
  browser.controls.push({ ...sample, action: "Freeze" });
  assert.deepEqual(checkReceive(host, browser, false).firstBatchMs, {
    text: 13,
    nextFrame: 25,
    freezeFrame: 106,
  });
  for (const firstTextMs of [3, 30])
    assert.throws(() => checkReceive(host, { ...browser, firstTextMs }, false));
});

test("receive shaping clips the frame and callback union to the full delivery window", () => {
  const { host, browser } = fixture(false);
  const read = (receiveShapeMs) =>
    checkReceive(host, { ...browser, receiveShapeMs }, false).receiveShapeMs;
  const timing = {
    forcedShape: 30,
    frameForcedShape: 21,
    callbackForcedShape: 16,
    frameCallbackForcedShape: 7,
    editorForcedShape: 28,
    syncForcedShape: 24,
  };
  assert.equal(checkReceive(host, browser, false).receiveShapeMs, undefined);
  assert.deepEqual(read(timing), timing);
  const rounded = { ...timing, frameCallbackForcedShape: 7 - 1e-7 };
  assert.deepEqual(read(rounded), rounded);
  for (const key of Object.keys(timing)) {
    const missing = { ...timing };
    delete missing[key];
    assert.throws(() => read(missing));
    for (const value of [-1, Infinity, NaN, "3"])
      assert.throws(() => read({ ...timing, [key]: value }));
  }
  for (const change of [
    { forcedShape: 31 },
    { editorForcedShape: 31 },
    { syncForcedShape: 31 },
    { frameCallbackForcedShape: 6 },
    { frameCallbackForcedShape: 17 },
    { frameForcedShape: 6 },
  ])
    assert.throws(() => read({ ...timing, ...change }));
});

test("last batch trace separates overlapping work from the three elapsed intervals", () => {
  const { host, browser } = fixture(false);
  const phase = (elapsed) => ({
    elapsed,
    task: elapsed,
    layout: elapsed,
    shapeText: elapsed,
  });
  const timing = {
    commit: phase(8),
    append: { ...phase(10), queued: 9 },
    observation: phase(2),
  };
  const read = (receiveLagMs) =>
    checkReceive(host, { ...browser, receiveLagMs }, false).lastBatchMs.phases;
  assert.deepEqual(read(timing), timing);
  assert.throws(() => read({ ...timing, commit: phase(9) }));
  for (const change of [
    { queued: -1 },
    { queued: 11 },
    { task: Infinity },
    { shapeText: 11 },
    { layout: NaN },
  ])
    assert.throws(() =>
      read({ ...timing, append: { ...timing.append, ...change } }),
    );
});

test("append waits partition queued time and bound follow read intersections", () => {
  const { host, browser } = fixture(false);
  const waits = ["frame", "background", "user-visible"].map((path) => ({
    path,
    elapsed: 3,
    task: 2,
    layout: 2,
    shapeText: 2,
    followRead: 2,
    followLayout: 1.5,
    followShape: 1,
  }));
  const phase = {
    elapsed: 10,
    task: 7,
    layout: 7,
    shapeText: 7,
    followRead: 6,
    followLayout: 4.5,
    followShape: 3,
    queued: 0,
    waits: [],
  };
  const read = (changes) => {
    const receiveLagMs = {
      commit: phase,
      append: { ...phase, queued: 9, waits, ...changes },
      observation: {
        elapsed: 0,
        task: 0,
        layout: 0,
        shapeText: 0,
        followRead: 0,
        followLayout: 0,
        followShape: 0,
        queued: 0,
        waits: [],
      },
    };
    return checkReceive(host, { ...browser, receiveLagMs }, false).lastBatchMs
      .phases.append.waits;
  };
  assert.deepEqual(read({}), waits);
  assert.deepEqual(read({ waits: [], queued: 0 }), []);
  assert.throws(() => read({ waits: undefined }));
  assert.throws(() => read({ followLayout: 4 }));
  assert.throws(() => read({ waits: null }));
  assert.throws(() => read({ waits: [] }));
  assert.throws(() => read({ queued: 8 }));
  for (const key of ["task", "layout", "shapeText"]) {
    assert.throws(() => read({ [key]: 5 }));
    assert.throws(() => read({ [key]: 8 }));
  }
  for (const change of [
    { path: "sync" },
    { elapsed: 0 },
    { task: NaN },
    { layout: -1 },
    { shapeText: 4 },
    { followRead: "2" },
    { followLayout: 0 },
    { followLayout: 2.5 },
    { followShape: undefined },
    { followShape: 0.5 },
    { followShape: 3 },
  ])
    assert.throws(() =>
      read({ waits: [{ ...waits[0], ...change }, ...waits.slice(1)] }),
    );
});

function writeTiming(printable = false) {
  const expectedCodeUnits = new TextDecoder().decode(receiveBytes(printable), {
    stream: true,
  }).length;
  const initial = {
    startMs: 5,
    atMs: 5,
    path: "initial",
    offset: 0,
    end: 5,
    target: 5,
    timer: false,
  };
  const frame = {
    ...initial,
    startMs: 19,
    atMs: 20,
    path: "frame",
    scheduledMs: 12,
    end: 7,
    target: 12,
  };
  const last = {
    ...frame,
    startMs: 34,
    atMs: 34.1,
    path: "user-visible",
    scheduledMs: 32,
    timer: true,
    offset: 11,
    end: expectedCodeUnits,
    target: expectedCodeUnits,
  };
  return {
    expectedCodeUnits,
    framesMs: [6, 10, 20, 34, 50],
    receiveWriteFrames: [
      {
        frameIndex: 0,
        layoutMs: 4,
        shapeMs: 3,
        writes: [
          initial,
          { ...initial, path: "sync", offset: 5, end: 8, target: 8 },
        ],
      },
      // 中途替换目标，不能要求写入位置连续。
      {
        frameIndex: 2,
        layoutMs: 0,
        shapeMs: 0,
        writes: [{ ...initial, path: "direct", startMs: 10, atMs: 11 }, frame],
      },
      {
        frameIndex: 3,
        layoutMs: 16,
        shapeMs: 16,
        writes: [
          {
            ...frame,
            path: "background",
            scheduledMs: 20,
            startMs: 30,
            atMs: 31,
            offset: 7,
            end: 11,
          },
          last,
        ],
      },
    ],
  };
}

test("write timing groups ordered writes at their first observed frame and bounds overlapping work", () => {
  for (const printable of [false, true]) {
    const { host, browser } = fixture(false, printable);
    const timing = writeTiming(printable);
    const kind = printable ? "printable" : "binary";
    assert.deepEqual(
      checkReceive(host, { ...browser, ...timing }, false, kind)
        .receiveWriteFrames,
      timing.receiveWriteFrames,
    );
    assert.equal(
      checkReceive(host, browser, false, kind).receiveWriteFrames,
      undefined,
    );
  }
});

test("post-write intervals exclude the next write and respect overlapping frame bounds", () => {
  const { host, browser } = fixture(false);
  const timing = writeTiming();
  const writes = timing.receiveWriteFrames.flatMap((entry) => entry.writes);
  const read = () => checkReceive(host, { ...browser, ...timing }, false);
  // [5,10) 包含已知帧 [6,10) 和一毫秒未采样窗口。[20,30) 落在无布局帧。
  const spans = [
    [5, 0, 0],
    [10, 4, 3],
    [19, 2, 1],
    [30, 0, 0],
    [34, 0, 0],
    [50, 15.9, 15.9],
  ];
  for (const [i, [untilMs, layoutMs, shapeMs]] of spans.entries())
    writes[i].afterWrite = { untilMs, layoutMs, shapeMs };
  read();
  for (const [i, change] of [
    [0, { layoutMs: 1 }],
    [1, { layoutMs: 3 }],
    [1, { shapeMs: 4.1 }],
    [2, { untilMs: 20 }],
    [3, { shapeMs: 1 }],
    [5, { layoutMs: 15 }],
    [5, { shapeMs: NaN }],
  ]) {
    const saved = writes[i].afterWrite;
    writes[i].afterWrite = { ...saved, ...change };
    assert.throws(read);
    writes[i].afterWrite = saved;
  }
  delete writes[2].afterWrite;
  assert.throws(read);
});

test("write timing rejects missing observations, misplaced writes and impossible scheduling", () => {
  const { host, browser } = fixture(false);
  const timing = writeTiming();
  const read = (change) =>
    checkReceive(host, { ...browser, ...timing, ...change }, false);
  const [first, middle, final] = timing.receiveWriteFrames;
  const [direct, frame] = middle.writes;
  const [background, last] = final.writes;
  for (const change of [
    { framesMs: undefined },
    { framesMs: [6, 5, 20, 34, 50] },
    { framesMs: [6, NaN, 20, 34, 50] },
    { framesMs: [6, 10, 20, 34] },
    { expectedCodeUnits: timing.expectedCodeUnits + 1 },
    { receiveWriteFrames: [] },
    { receiveWriteFrames: null },
    { receiveWriteFrames: [first, first, final] },
    { receiveWriteFrames: [middle, first, final] },
  ])
    assert.throws(() => read(change));
  for (const change of [
    { frameIndex: 1 },
    { frameIndex: 2.5 },
    { frameIndex: 4 },
    { layoutMs: 14.1 },
    { layoutMs: NaN },
    { shapeMs: -1 },
    { shapeMs: "1" },
    { writes: [] },
    { writes: [frame, direct] },
    { writes: [{ ...direct, atMs: 10 }, frame] },
    { writes: [{ ...direct, scheduledMs: 10 }, frame] },
    { writes: [{ ...direct, timer: true }, frame] },
  ])
    assert.throws(() =>
      read({ receiveWriteFrames: [first, { ...middle, ...change }, final] }),
    );
  for (const change of [
    { path: "other" },
    { timer: 1 },
    { timer: undefined },
    { scheduledMs: undefined },
    { scheduledMs: 21 },
    { startMs: 21 },
    { startMs: 11 },
    { startMs: NaN },
    { scheduledMs: -1 },
    { atMs: Infinity },
    { atMs: 20.01 },
    { timer: true },
    { offset: -1 },
    { offset: 7 },
    { end: 7.5 },
    { end: 13 },
    { target: Number.MAX_SAFE_INTEGER + 1 },
  ])
    assert.throws(() =>
      read({
        receiveWriteFrames: [
          first,
          { ...middle, writes: [direct, { ...frame, ...change }] },
          final,
        ],
      }),
    );
  for (const change of [
    { atMs: 34.26 },
    { target: last.target + 1 },
    { end: last.end - 1 },
    { scheduledMs: undefined },
    { scheduledMs: NaN },
  ])
    assert.throws(() =>
      read({
        receiveWriteFrames: [
          first,
          middle,
          { ...final, writes: [background, { ...last, ...change }] },
        ],
      }),
    );
});

test("layout attribution partitions every phase, wait and nonwaiting remainder", () => {
  const { host, browser } = fixture(false);
  const work = (unit) => ({
    elapsed: 4 * unit,
    task: 4 * unit,
    layout: 3 * unit,
    shapeText: 3 * unit,
    scriptLayout: unit,
    frameLayout: unit,
    scriptShape: unit,
    frameShape: unit,
    followRead: 0,
    followLayout: 0,
    followShape: 0,
  });
  const wait = { path: "frame", ...work(1) };
  const phase = { ...work(2), waits: [wait], queued: 4 };
  const timing = {
    commit: { ...work(2), waits: [], queued: 0 },
    append: phase,
    observation: { ...work(1), waits: [], queued: 0 },
  };
  const read = (receiveLagMs) =>
    checkReceive(host, { ...browser, receiveLagMs }, false).lastBatchMs.phases;
  assert.deepEqual(read(timing), timing);
  const strict = (changes) =>
    checkReceive(host, { ...browser, ...changes }, false, "binary", {
      requireAttribution: true,
    });
  const receiveShapeMs = {
    forcedShape: 0,
    frameForcedShape: 0,
    callbackForcedShape: 0,
    frameCallbackForcedShape: 0,
    editorForcedShape: 0,
    syncForcedShape: 0,
  };
  assert.throws(() => strict({}), /Missing receive layout attribution/);
  assert.throws(
    () => strict({ receiveShapeMs }),
    /Missing receive layout attribution/,
  );
  assert.throws(
    () => strict({ receiveLagMs: timing }),
    /Missing receive layout attribution/,
  );
  assert.throws(
    () => strict({ receiveLagMs: timing, receiveShapeMs }),
    /Missing receive layout attribution/,
  );
  assert.deepEqual(
    strict({ receiveLagMs: timing, receiveShapeMs, ...writeTiming() })
      .lastBatchMs.phases,
    timing,
  );
  const append = (changes) =>
    read({ ...timing, append: { ...phase, ...changes } });
  const keys = ["scriptLayout", "frameLayout", "scriptShape", "frameShape"];
  for (const name of Object.keys(timing)) {
    const missing = structuredClone(timing);
    for (const key of keys) delete missing[name][key];
    assert.throws(() => read(missing));
  }
  for (const key of keys) {
    for (const value of [-1, Infinity, NaN, "1", undefined]) {
      assert.throws(() =>
        read({ ...timing, commit: { ...timing.commit, [key]: value } }),
      );
      assert.throws(() => append({ waits: [{ ...wait, [key]: value }] }));
    }
    assert.throws(() => append({ [key]: 0.5 }));
  }
  for (const change of [
    { scriptLayout: 4.5 },
    { frameShape: 4.5 },
    { waits: [{ ...wait, scriptLayout: 2.5 }] },
    { waits: [{ ...wait, frameShape: 2.5 }] },
    // 总计与等待均可单独成立，但扣掉等待后，剩余布局仅 3 ms，归类合计 4 ms。
    { scriptLayout: 3, frameLayout: 3 },
    // 脚本布局与非脚本帧整形不能占用同一时间。
    { scriptLayout: 4, frameShape: 4 },
  ])
    assert.throws(() => append(change));
});

test("receive timing keeps later controls before the frame without adjusting latency", () => {
  const { host, browser } = fixture(false);
  const atFrame = { ...sample, deliveredMs: 110 };
  browser.controls = [
    sample,
    { ...sample, action: "Resume", deliveredMs: 60 },
    ...Array(5).fill(atFrame),
  ];
  browser.tailControls = [
    { ...atFrame, action: "keydown", nextFrameMs: 111 },
    { ...atFrame, action: "pointerdown", nextFrameMs: 111 },
  ];
  const { inputs, tail, slow } = checkReceive(host, browser, false);
  assert.deepEqual(inputs[0].laterControls, [
    { action: "Resume", deliveredFromEventMs: 50 },
  ]);
  assert.deepEqual(inputs[1].laterControls, []);
  assert.deepEqual(tail[0].laterControls, [
    { action: "pointerdown", deliveredFromEventMs: 100 },
  ]);
  assert.deepEqual(tail[1].laterControls, []);
  assert.equal(inputs[0].totalMs, 100);
  assert.equal(slow, 6);
});

test("complete and stopped capture validate distinct prefixes, progress and watermarks", () => {
  for (const stopping of [false, true]) {
    const { host, browser } = fixture(stopping);
    assert.equal(checkReceive(host, browser, stopping).slow, 6);
    assert.throws(() => checkReceive(host, browser, !stopping));
    assert.throws(() =>
      checkReceive(
        host,
        { ...browser, inputFromEventAtOrAboveReference: 0 },
        stopping,
      ),
    );
    assert.throws(() =>
      checkReceive({ ...host, writes: 1 }, browser, stopping),
    );
    assert.throws(() =>
      checkReceive(
        { ...host, recording: { ...host.recording, rawSha256: "bad" } },
        browser,
        stopping,
      ),
    );
    host.recording.watermarks.verified = "0";
    assert.throws(() => checkReceive(host, browser, stopping), /verified/);
  }
});
test("receive budgets reject inconsistent peaks, changing limits and late queue charges", () => {
  for (const [stage, name, field, value] of [
    ["withBrowser", "captureQueue", "peakBytes", "6"],
    ["afterStop", "captureQueue", "peakBytes", "7"],
    ["afterBrowserExit", "captureQueue", "usedBytes", "1"],
    ["afterStop", "reader", "limitBytes", "33"],
    ["captureOnly", "source", "peakBytes", "33"],
    ["captureOnly", "captureQueue", "usedBytes", "0"],
    ["withBrowser", "reader", "usedBytes", 0],
    ["before", "source", "usedBytes", "-1"],
  ]) {
    const { host, browser } = fixture(false);
    host.recording[stage][name][field] = value;
    assert.throws(
      () => checkReceive(host, browser, false),
      /captureQueue|capture queue|reader|source/,
    );
  }
});

test("a stopped capture must continue receiving and release its reader", () => {
  const { host, browser } = fixture(true);
  host.recording.afterBrowserExit.reader.usedBytes = "1";
  host.recording.afterBrowserExit.reader.peakBytes = "1";
  assert.throws(() => checkReceive(host, browser, true));
  host.recording.afterBrowserExit.reader.usedBytes = "0";
  host.recording.rxProgressAfterStop.rxBytes = host.recording.bytesSentByStop;
  assert.throws(() => checkReceive(host, browser, true));
});
