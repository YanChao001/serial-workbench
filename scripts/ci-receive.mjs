import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  overlapMs,
  preRenderWindow,
} from "../e2e/paired-browser-rendering-trace.mjs";
import {
  chunkBytes,
  receiveBacklog,
  receiveBytes,
} from "../e2e/browser/receive-view.ts";

function checkTaskSplit(all, left, right, leftMs, rightMs) {
  assert(all && left && right);
  assert(leftMs >= -1e-6 && rightMs >= -1e-6);
  for (const key of Object.keys({ ...all, ...left, ...right })) {
    const first = left[key] ?? 0;
    const second = right[key] ?? 0;
    assert(first >= 0 && first <= leftMs + 1e-6);
    assert(second >= 0 && second <= rightMs + 1e-6);
    assert(Math.abs(first + second - all[key]) < 1e-6);
  }
}

export function inputTiming(sample, browser) {
  const { action, eventMs, deliveredMs, nextFrameMs } = sample;
  const { frameProbe, pageStartMs } = browser;
  const offset = frameProbe.pageStartMs - pageStartMs;
  assert([eventMs, deliveredMs, nextFrameMs, offset].every(Number.isFinite));
  assert(eventMs <= deliveredMs && deliveredMs <= nextFrameMs);
  // 两个观察器分别记时。只报告相交区间，不能把整帧或整个脚本都算作输入耗时。
  const overlap = ({ startMs, durationMs }) =>
    startMs + offset < nextFrameMs && startMs + offset + durationMs > eventMs;
  // 渲染和样式布局时间戳是阶段起点，可能早于按键或晚于下次回调。
  const relativeStart = (timestamp) => timestamp + offset - eventMs;
  const frames =
    frameProbe.longFrames === null
      ? null
      : frameProbe.longFrames.filter(overlap).map((frame) => ({
          startFromEventMs: relativeStart(frame.startMs),
          renderStartFromEventMs:
            frame.renderStartMs === undefined
              ? null
              : relativeStart(frame.renderStartMs),
          styleAndLayoutStartFromEventMs:
            frame.styleAndLayoutStartMs === undefined
              ? null
              : relativeStart(frame.styleAndLayoutStartMs),
          durationMs: frame.durationMs,
          scripts: frame.scripts.filter(overlap).map((script) => ({
            invoker: script.invoker,
            startFromEventMs: relativeStart(script.startMs),
            durationMs: script.durationMs,
            forcedStyleAndLayoutMs: script.forcedStyleAndLayoutMs,
          })),
        }));
  const scripts = frames
    ?.flatMap((frame) => frame.scripts)
    .map(({ startFromEventMs: startMs, durationMs }) => ({
      startMs,
      durationMs,
    }))
    .sort((a, b) => a.startMs - b.startMs);
  const queueMs = deliveredMs - eventMs;
  const totalMs = nextFrameMs - eventMs;
  const gap = preRenderWindow(sample, browser);
  const work = sample.mainThreadMs;
  if (work?.deliveryTaskEndMs !== undefined) {
    const end = work.deliveryTaskEndMs;
    assert(Number.isFinite(end) && end >= deliveredMs);
    const split = Math.min(end, nextFrameMs);
    checkTaskSplit(
      work.afterDelivery,
      work.afterDeliveryInTask,
      work.afterDeliveryLater,
      split - deliveredMs,
      nextFrameMs - split,
    );
  }
  function checkAppendSplit(all, before, from, start, end, includeEnd) {
    if (before === undefined && from === undefined) return;
    const first = work.appends?.find(({ atMs }) => atMs >= start);
    assert(first && Number.isFinite(first.atMs));
    assert(includeEnd ? first.atMs <= end : first.atMs < end);
    checkTaskSplit(all, before, from, first.atMs - start, end - first.atMs);
  }
  if (work) {
    if (work.dispatchTimingVersion !== undefined)
      assert.equal(work.dispatchTimingVersion, 1);
    // 输入区间只记录非零耗时。复用末批读取的交集校验，兼容旧收据。
    for (const [phase, elapsed] of [
      [work.queue, queueMs],
      [work.afterDelivery, nextFrameMs - deliveredMs],
    ]) {
      if (!phase) continue;
      if (work.dispatchTimingVersion === 1) checkDispatch(phase, elapsed);
      checkFollow({
        elapsed,
        layout: phase.layout ?? 0,
        shapeText: phase.shapeText ?? 0,
        followRead: phase.followRead ?? 0,
        followLayout: phase.followLayout ?? 0,
        followShape: phase.followShape ?? 0,
      });
    }
    // 送达时刻的追加只属于后一段，旧收据可以没有排队期拆分。
    checkAppendSplit(
      work.queue,
      work.queueBeforeAppend,
      work.queueFromAppend,
      eventMs,
      deliveredMs,
      false,
    );
    checkAppendSplit(
      work.afterDelivery,
      work.beforeAppend,
      work.fromAppend,
      deliveredMs,
      nextFrameMs,
      true,
    );
  }
  if (work?.keydownStartMs !== undefined) {
    assert(action === "keydown" && work.deliveryTaskEndMs !== undefined);
    const inTask = work.queueInDeliveryTask?.task ?? 0;
    const handling = deliveredMs - work.keydownStartMs;
    assert(Number.isFinite(work.keydownStartMs) && inTask <= queueMs + 1e-6);
    checkTaskSplit(
      work.queueInDeliveryTask,
      work.queueBeforeKeydown,
      work.queueInKeydown,
      inTask - handling,
      handling,
    );
  }
  let resumeFocusOverlapMs;
  if (browser.resumeFocus) {
    const { startMs, endMs } = browser.resumeFocus;
    assert(
      Number.isFinite(startMs) && Number.isFinite(endMs) && startMs <= endMs,
    );
    resumeFocusOverlapMs = Math.max(
      0,
      Math.min(endMs, nextFrameMs) - Math.max(startMs, deliveredMs),
    );
  }
  return {
    action,
    chunks: sample.chunks,
    ...(sample.mainThreadMs && { mainThreadMs: sample.mainThreadMs }),
    queueMs,
    afterDeliveryMs: nextFrameMs - deliveredMs,
    ...(resumeFocusOverlapMs !== undefined && { resumeFocusOverlapMs }),
    deliveryPhasesMs: gap
      ? {
          throughLastScript: gap.last - deliveredMs,
          beforeRender: gap.render - gap.last,
          fromRenderStart: nextFrameMs - gap.render,
        }
      : null,
    totalMs,
    longFrameScriptOverlapMs: scripts
      ? {
          queue: overlapMs(scripts, 0, queueMs),
          afterDelivery: overlapMs(scripts, queueMs, totalMs),
        }
      : null,
    frames,
  };
}

function checkIntersection(elapsed, left, right, overlap) {
  assert(Number.isFinite(overlap) && overlap >= 0);
  assert(overlap <= Math.min(left, right) + 1e-6);
  assert(left + right - overlap <= elapsed + 1e-6);
}

// 旧收据只有各自总时长，无法从总时长还原派发和主帧的交集。
function checkDispatch(
  {
    dispatch = 0,
    frameTask = 0,
    layout = 0,
    shapeText = 0,
    dispatchLayout = 0,
    dispatchShape = 0,
    frameTaskShape = 0,
    dispatchFrameShape = 0,
  },
  elapsed,
) {
  for (const value of [dispatch, frameTask, layout, shapeText])
    assert(Number.isFinite(value) && value >= 0 && value <= elapsed + 1e-6);
  checkIntersection(elapsed, dispatch, layout, dispatchLayout);
  checkIntersection(elapsed, dispatch, shapeText, dispatchShape);
  checkIntersection(elapsed, frameTask, shapeText, frameTaskShape);
  checkIntersection(
    shapeText,
    dispatchShape,
    frameTaskShape,
    dispatchFrameShape,
  );
}

function checkReceiveShape(timing, elapsed) {
  const {
    forcedShape,
    frameForcedShape,
    callbackForcedShape,
    frameCallbackForcedShape,
    editorForcedShape,
    syncForcedShape,
  } = timing;
  assert(Number.isFinite(forcedShape) && forcedShape >= 0);
  assert(forcedShape <= elapsed + 1e-6);
  for (const ms of [
    frameForcedShape,
    callbackForcedShape,
    editorForcedShape,
    syncForcedShape,
  ])
    assert(Number.isFinite(ms) && ms >= 0 && ms <= forcedShape + 1e-6);
  // 帧任务和回调可能重叠，编辑与同步追加也可能落在任一窗口内。
  checkIntersection(
    forcedShape,
    frameForcedShape,
    callbackForcedShape,
    frameCallbackForcedShape,
  );
}

function checkPhase({ elapsed, task, layout, shapeText }) {
  assert(Number.isFinite(elapsed) && elapsed >= 0);
  for (const ms of [task, layout, shapeText])
    assert(Number.isFinite(ms) && ms >= 0 && ms <= elapsed + 1e-6);
}

function checkFollow({
  elapsed,
  layout,
  shapeText,
  followRead,
  followLayout,
  followShape,
}) {
  assert(Number.isFinite(followRead) && followRead >= 0);
  checkIntersection(elapsed, followRead, layout, followLayout);
  checkIntersection(elapsed, followRead, shapeText, followShape);
}

const attributionKeys = [
  "scriptLayout",
  "frameLayout",
  "scriptShape",
  "frameShape",
];

function hasAttribution(work) {
  return attributionKeys.some((key) => Object.hasOwn(work, key));
}

function checkAttribution(work) {
  for (const key of attributionKeys)
    assert(Number.isFinite(work[key]) && work[key] >= 0);
  const {
    elapsed,
    layout,
    shapeText,
    scriptLayout,
    frameLayout,
    scriptShape,
    frameShape,
  } = work;
  const otherLayout = layout - scriptLayout - frameLayout;
  const otherShape = shapeText - scriptShape - frameShape;
  assert(otherLayout >= -1e-6 && otherShape >= -1e-6);
  // 同一类中的布局和整形可以重叠，脚本、帧和未归类区间互斥。
  assert(
    Math.max(scriptLayout, scriptShape) +
      Math.max(frameLayout, frameShape) +
      Math.max(otherLayout, otherShape) <=
      elapsed + 1e-6,
  );
}

function checkAppendWaits({ waits, queued, elapsed, ...work }, attributed) {
  checkFollow({ elapsed, ...work });
  assert(Number.isFinite(queued) && queued >= 0 && queued <= elapsed + 1e-6);
  assert(Array.isArray(waits));
  const totals = {
    task: 0,
    layout: 0,
    shapeText: 0,
    followRead: 0,
    followLayout: 0,
    followShape: 0,
  };
  if (attributed) {
    checkAttribution({ elapsed, ...work });
    for (const key of attributionKeys) totals[key] = 0;
  }
  let sum = 0;
  for (const wait of waits) {
    assert(["frame", "background", "user-visible"].includes(wait.path));
    checkPhase(wait);
    if (attributed) checkAttribution(wait);
    else assert(!hasAttribution(wait));
    assert(wait.elapsed > 0);
    sum += wait.elapsed;
    for (const key of Object.keys(totals)) totals[key] += wait[key];
    checkFollow(wait);
  }
  assert(Math.abs(sum - queued) < 1e-6);
  const remaining = { elapsed: Math.max(0, elapsed - queued) };
  for (const [key, total] of Object.entries(totals)) {
    checkIntersection(elapsed, queued, work[key], total);
    remaining[key] = Math.max(0, work[key] - total);
  }
  // 各项累计未超限时，扣除等待后仍可能出现互斥区间挤占同一段时间。
  if (attributed) checkAttribution(remaining);
  checkFollow(remaining);
}

// 用已有帧区间限制写后交集。未记录帧的时间只计入上界，不能假定没有布局。
function checkAfterWrites(entries, framesMs) {
  const writes = entries.flatMap((entry) => entry.writes);
  if (!writes.some((write) => write.afterWrite !== undefined)) return;
  let first = 0;
  for (const [i, { atMs, afterWrite }] of writes.entries()) {
    while (
      first < entries.length &&
      framesMs[entries[first].frameIndex + 1] <= atMs
    )
      first++;
    const end = writes[i + 1]?.startMs ?? framesMs.at(-1);
    assert.equal(afterWrite?.untilMs, end);
    for (const key of ["layoutMs", "shapeMs"]) {
      let lower = 0;
      let upper = Math.max(0, end - atMs);
      for (let j = first; j < entries.length; j++) {
        const frame = entries[j];
        const start = framesMs[frame.frameIndex];
        const stop = framesMs[frame.frameIndex + 1];
        if (start >= end) break;
        const shared = Math.min(stop, end) - Math.max(start, atMs);
        if (shared <= 0) continue;
        const work = frame[key];
        lower += Math.max(0, work - (stop - start - shared));
        upper -= Math.max(0, shared - work);
      }
      const ms = afterWrite[key];
      assert(
        Number.isFinite(ms) &&
          ms >= 0 &&
          ms >= lower - 1e-6 &&
          ms <= upper + 1e-6,
        "Invalid post-write " + key,
      );
    }
  }
}

function checkWriteFrames(browser, source) {
  const { framesMs, receiveWriteFrames, expectedCodeUnits, fullPayloadMs } =
    browser;
  assert(Array.isArray(framesMs) && framesMs.length >= 2);
  assert(
    framesMs.every(
      (ms, i) => Number.isFinite(ms) && ms >= (i ? framesMs[i - 1] : 0),
    ),
  );
  assert.equal(framesMs.at(-2), fullPayloadMs);
  assert.equal(framesMs.at(-1), browser.fullPayloadNextFrameMs);
  assert.equal(
    expectedCodeUnits,
    new TextDecoder().decode(source, { stream: true }).length,
  );
  assert(Array.isArray(receiveWriteFrames) && receiveWriteFrames.length > 0);
  let previousFrame = -1;
  let previousWrite = 0;
  for (const { frameIndex, layoutMs, shapeMs, writes } of receiveWriteFrames) {
    assert(Number.isSafeInteger(frameIndex) && frameIndex > previousFrame);
    assert(frameIndex + 1 < framesMs.length);
    previousFrame = frameIndex;
    const elapsed = framesMs[frameIndex + 1] - framesMs[frameIndex];
    // 同帧布局与整形可以重叠，分别受该帧时长约束。
    for (const ms of [layoutMs, shapeMs])
      assert(Number.isFinite(ms) && ms >= 0 && ms <= elapsed + 1e-6);
    assert(Array.isArray(writes) && writes.length > 0);
    for (const write of writes) {
      const { startMs, atMs, path, offset, end, target, timer, scheduledMs } =
        write;
      assert(Number.isFinite(startMs) && startMs >= previousWrite);
      assert(Number.isFinite(atMs) && atMs >= startMs);
      previousWrite = atMs;
      // CDP 与页面计时精度不同，末笔写入可能略晚于读到全文的帧时间。
      assert(atMs <= fullPayloadMs + 0.25);
      const observed = Math.min(atMs, fullPayloadMs);
      assert(observed <= framesMs[frameIndex]);
      assert(frameIndex === 0 || observed > framesMs[frameIndex - 1]);
      assert([offset, end, target].every(Number.isSafeInteger));
      assert(0 <= offset && offset < end && end <= target);
      assert.equal(typeof timer, "boolean");
      const continuation = path === "background" || path === "user-visible";
      assert(!timer || continuation);
      if (continuation || path === "frame") {
        assert(
          Number.isFinite(scheduledMs) &&
            scheduledMs >= 0 &&
            scheduledMs <= startMs,
        );
      } else {
        assert(["direct", "sync", "initial"].includes(path));
        assert.equal(scheduledMs, undefined);
      }
    }
  }
  checkAfterWrites(receiveWriteFrames, framesMs);
  // 中途允许清空、替换或接续，只有末笔必须覆盖全部预期正文。
  const last = receiveWriteFrames.at(-1).writes.at(-1);
  assert.equal(last.end, expectedCodeUnits);
  assert.equal(last.target, expectedCodeUnits);
}

function checkBudgets(recording) {
  const { before, captureOnly, withBrowser, afterStop, afterBrowserExit } =
    recording;
  for (const name of ["source", "reader", "captureQueue"]) {
    let peak = 0n;
    for (const [stage, sample] of Object.entries({
      before,
      captureOnly,
      withBrowser,
      afterStop,
      afterBrowserExit,
    })) {
      const label = `${stage}.${name}`;
      const budget = sample?.[name];
      assert(budget, label);
      const { usedBytes, peakBytes, limitBytes } = budget;
      for (const value of [usedBytes, peakBytes, limitBytes]) {
        assert.match(value, /^(0|[1-9]\d{0,19})$/, label);
      }
      assert.equal(limitBytes, before[name].limitBytes, label);
      const limit = BigInt(limitBytes);
      assert(limit > 0n && limit < 1n << 64n, label);
      assert(
        BigInt(usedBytes) <= BigInt(peakBytes) && BigInt(peakBytes) <= limit,
        label,
      );
      assert(BigInt(peakBytes) >= peak, label);
      peak = BigInt(peakBytes);
    }
  }
  for (const sample of [captureOnly, withBrowser])
    assert(
      BigInt(sample.captureQueue.usedBytes) >
        BigInt(before.captureQueue.usedBytes),
      "inactive capture queue",
    );
  for (const sample of [afterStop, afterBrowserExit])
    assert.equal(
      sample.captureQueue.usedBytes,
      before.captureQueue.usedBytes,
      "capture queue not released",
    );
  assert.equal(
    afterBrowserExit.reader.usedBytes,
    before.reader.usedBytes,
    "reader not released",
  );
}

export function checkReceive(
  host,
  browser,
  stopping,
  kind = "binary",
  { requireAttribution = false } = {},
) {
  // 历史收据和四目标基线没有追加标记，当前单目标诊断必须带完整跟踪。
  if (requireAttribution) {
    assert(
      browser.receiveShapeMs &&
        browser.receiveLagMs?.commit &&
        hasAttribution(browser.receiveLagMs.commit) &&
        browser.receiveWriteFrames !== undefined,
      "Missing receive layout attribution: build with VITE_SWB_TRACE_APPEND=1 and set SWB_TEST_RECEIVE_TASKS=1",
    );
  }
  assert(kind === "binary" || kind === "printable");
  assert.equal(browser.payloadKind ?? "binary", kind);
  const source = receiveBytes(kind === "printable");
  const chunks = source.length / chunkBytes;
  const digest = (length) =>
    createHash("sha256").update(source.subarray(0, length)).digest("hex");
  const { recording } = host;
  assert.equal(host.opens, 1);
  assert.equal(host.writes, 0);
  assert.deepEqual(browser.writeEpochs, []);
  assert.equal(browser.discontinuity, false);
  assert.equal(browser.cpuThrottle, 4);
  if (browser.receiveIdleMs !== undefined)
    assert.equal(browser.receiveIdleMs, 1000);
  assert.equal(host.chunkBytes, chunkBytes);
  assert.equal(host.rxBytes, source.length);
  assert.equal(browser.bytes, source.length);
  assert.equal(host.rawSha256, digest(source.length));
  assert.equal(browser.rawSha256, host.rawSha256);
  const recorded = recording.rxBytes / chunkBytes;
  assert(Number.isInteger(recorded));
  if (stopping) {
    assert(recorded >= chunks / 2 && recorded < chunks);
    const after = recording.rxProgressAfterStop.rxBytes;
    assert(recording.bytesSentByStop < after && after < source.length);
    assert.equal(
      recording.bytesSentByStop + recording.chunksSentAfterStop * chunkBytes,
      source.length,
    );
  } else {
    assert.equal(recorded, chunks);
  }
  assert.equal(recording.rawSha256, digest(recording.rxBytes));
  for (const stage of ["written", "flushed", "synced", "verified"])
    assert.equal(recording.watermarks[stage], String(recorded), stage);
  checkBudgets(recording);

  // 采样顺序保留同一时刻送达的不同操作。只标注重叠，不从输入耗时中扣除。
  const controls = [...browser.controls, ...browser.tailControls];
  function measure(sample, index) {
    const laterControls = controls
      .slice(index + 1)
      .filter(
        ({ deliveredMs }) =>
          deliveredMs >= sample.deliveredMs && deliveredMs < sample.nextFrameMs,
      )
      .map(({ action, deliveredMs }) => ({
        action,
        deliveredFromEventMs: deliveredMs - sample.eventMs,
      }));
    return { ...inputTiming(sample, browser), laterControls };
  }
  const inputs = browser.controls.flatMap((s, i) =>
    s.action === "input" ? [measure(s, i)] : [],
  );
  assert.equal(inputs.length, 6);
  const tail = browser.tailControls.map((s, i) =>
    measure(s, browser.controls.length + i),
  );
  assert.deepEqual(
    tail.map((s) => s.action),
    ["keydown", "pointerdown"],
  );
  const slow = inputs.filter((s) => s.totalMs >= browser.referenceMs).length;
  assert.equal(slow, browser.inputFromEventAtOrAboveReference);
  assert.equal(
    inputs.filter((s) => s.afterDeliveryMs >= browser.referenceMs).length,
    browser.inputAtOrAboveReference,
  );
  const first = browser.deliveries?.[0]?.elapsedMs;
  const last = browser.deliveries?.at(-1);
  const { fullPayloadMs, fullPayloadNextFrameMs, receiveShapeMs } = browser;
  assert.equal(last?.throughBytes, source.length);
  assert(
    [first, last.elapsedMs, fullPayloadMs, fullPayloadNextFrameMs].every(
      Number.isFinite,
    ),
  );
  assert(
    first <= last.elapsedMs &&
      last.elapsedMs <= fullPayloadMs &&
      fullPayloadMs <= fullPayloadNextFrameMs,
  );
  if (receiveShapeMs !== undefined)
    checkReceiveShape(receiveShapeMs, fullPayloadMs - first);
  if (browser.receiveWriteFrames !== undefined)
    checkWriteFrames(browser, source);
  if (
    browser.frameProgress !== undefined ||
    browser.peakBacklogCodeUnits !== undefined
  )
    assert.deepEqual(
      browser.peakBacklogCodeUnits,
      receiveBacklog(source, browser),
    );
  const lastBatchMs = {
    text: fullPayloadMs - last.elapsedMs,
    nextFrame: fullPayloadNextFrameMs - last.elapsedMs,
  };
  assert.equal(lastBatchMs.text, browser.lastBatchToTextMs);
  assert.equal(lastBatchMs.nextFrame, browser.lastBatchToNextFrameMs);
  if (browser.receiveLagMs !== undefined) {
    const { commit, append, observation } = browser.receiveLagMs;
    const phases = [commit, append, observation];
    for (const phase of phases) checkPhase(phase);
    const attributed = phases.some(hasAttribution);
    if (
      attributed ||
      phases.some(
        (phase) => phase.waits !== undefined || phase.followRead !== undefined,
      )
    ) {
      for (const phase of phases) checkAppendWaits(phase, attributed);
    } else {
      // 旧收据只有正文追加阶段的等待总量。
      assert(
        Number.isFinite(append.queued) &&
          append.queued >= 0 &&
          append.queued <= append.elapsed + 1e-6,
      );
    }
    assert(
      Math.abs(
        commit.elapsed +
          append.elapsed +
          observation.elapsed -
          lastBatchMs.text,
      ) < 1e-6,
    );
    lastBatchMs.phases = { commit, append, observation };
  }
  const freeze = browser.controls.find(
    (control) => control.action === "Freeze",
  );
  let firstBatchMs;
  if (browser.firstTextMs !== undefined) {
    assert(
      first <= browser.firstTextMs &&
        browser.firstTextMs <= browser.firstTextFrameMs,
    );
    assert(Number.isFinite(freeze?.nextFrameMs) && freeze.nextFrameMs >= first);
    firstBatchMs = {
      text: browser.firstTextMs - first,
      nextFrame: browser.firstTextFrameMs - first,
      freezeFrame: freeze.nextFrameMs - first,
    };
  }
  return {
    payloadKind: kind,
    ...(browser.peakBacklogCodeUnits && {
      peakBacklogCodeUnits: browser.peakBacklogCodeUnits,
    }),
    firstBatchMs,
    lastBatchMs,
    ...(receiveShapeMs !== undefined && { receiveShapeMs }),
    ...(browser.receiveWriteFrames !== undefined && {
      receiveWriteFrames: browser.receiveWriteFrames,
    }),
    recorded,
    chunksSentAfterStop: recording.chunksSentAfterStop,
    referenceMs: browser.referenceMs,
    slow,
    inputs,
    tail,
  };
}

if (import.meta.main) {
  const root = process.argv[2];
  assert(root, "Expected slow-receive directory");
  function check(directory, stopping) {
    const read = (name) =>
      JSON.parse(readFileSync(join(directory, name + "-receipt.json"), "utf8"));
    return checkReceive(
      read("host"),
      read("browser"),
      stopping,
      process.argv[3],
      { requireAttribution: process.env.SWB_TEST_RECEIVE_TASKS === "1" },
    );
  }
  console.log(
    JSON.stringify(
      {
        complete: check(root, false),
        stopped: check(join(root, "stop-during-receive"), true),
      },
      null,
      2,
    ),
  );
}
