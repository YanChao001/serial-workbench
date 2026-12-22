import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { cpus, release, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { gunzipSync } from "node:zlib";
import { chromium, expect } from "@playwright/test";
import { processMemory } from "./paired-browser-process-memory.mjs";
import {
  startRenderingTrace,
  summarizeChartCompositorTrace,
} from "./paired-browser-rendering-trace.mjs";
import { summarizeChartLatency } from "./paired-browser-chart-latency.mjs";
import { startChartScreencast } from "./paired-browser-chart-screencast.mjs";

const [output] = process.argv.slice(2);
assert.ok(output, "Benchmark evidence directory is required");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const messages = input[Symbol.asyncIterator]();
const reply = (stage, fields = {}) =>
  process.stdout.write(JSON.stringify({ stage, ...fields }) + "\n");
const format = new Intl.NumberFormat("en-US");
const viewport = { width: 1240, height: 760 };
const fields = ["voltage", "current", "temperature", "position"];
const freezeTerminal = process.env.SWB_LIVE_CHART_FREEZE_TERMINAL === "1";
const verifySourceLink = process.env.SWB_LIVE_CHART_VERIFY_SOURCE === "1";
const measurePhases = process.env.SWB_LIVE_CHART_PHASES === "1";
const measureInput = process.env.SWB_LIVE_CHART_INPUT === "1";
const measureNetLog = process.env.SWB_LIVE_CHART_NETLOG === "1";
const measureNetwork =
  measureNetLog || process.env.SWB_LIVE_CHART_NETWORK === "1";

function summarizeRenderingTrace(compressedTrace) {
  const { traceEvents } = JSON.parse(gunzipSync(compressedTrace));
  const start = traceEvents.find(
    (event) => event.name === "swb-live-chart-sampling-start",
  );
  assert.ok(start, "Expected a sampling start mark in the rendering trace");
  const sameThread = (event) =>
    event.pid === start.pid && event.tid === start.tid;
  const end = traceEvents.find(
    (event) =>
      event.name === "swb-live-chart-sampling-end" && sameThread(event),
  );
  assert.ok(end && end.ts > start.ts, "Expected a matching sampling end mark");
  const rendering = traceEvents.filter(
    (event) =>
      event.ph === "X" &&
      event.ts >= start.ts &&
      event.ts + event.dur <= end.ts &&
      sameThread(event),
  );
  const shaping = rendering.filter(
    (event) => event.name === "InlineNode::ShapeTextIncludingFirstLine",
  );
  const layouts = rendering.filter((event) => event.name === "Layout");
  assert.ok(
    layouts.length && shaping.length,
    "Expected layout and shaping samples",
  );
  const durationMs = (events) =>
    events.reduce((total, event) => total + event.dur, 0) / 1_000;
  return {
    layoutCount: layouts.length,
    layoutMs: durationMs(layouts),
    textShapingCount: shaping.length,
    textShapingMs: durationMs(shaping),
    longLayouts: layouts
      .filter((layout) => layout.dur >= 1_000_000 / 60)
      .sort((a, b) => a.ts - b.ts)
      .map((layout) => ({
        startMs: (layout.ts - start.ts) / 1_000,
        durationMs: layout.dur / 1_000,
        textShapingMs: durationMs(
          shaping.filter(
            (event) =>
              event.ts >= layout.ts &&
              event.ts + event.dur <= layout.ts + layout.dur,
          ),
        ),
      })),
  };
}

async function receive(kind) {
  const next = await messages.next();
  assert.ok(!next.done, "Host exited before " + kind);
  const frame = JSON.parse(next.value);
  assert.equal(frame.kind, kind);
  return frame;
}

function instrumentPhases({ includeWorker, includeSubscription }) {
  const wireSend = WebSocket.prototype.send;
  const workerPost = Worker.prototype.postMessage;
  const raw = [];
  const batches = [];
  const pages = [];
  const previews = [];
  const pagePreviews = [];
  const workers = new WeakSet();
  let subscriptionId;
  let stopBatchTrace;
  WebSocket.prototype.send = function (message) {
    if (
      typeof message === "string" &&
      message.includes('"actionId":"stream.subscribe"') &&
      message.includes('"overflowPolicy":"stop"')
    ) {
      const { requestId } = JSON.parse(message);
      let subscription;
      const receive = (event) => {
        if (typeof event.data !== "string") return;
        if (!subscription && event.data.includes(requestId)) {
          const result = JSON.parse(event.data).body?.reply?.result;
          subscription =
            result?.subscriptionId ?? result?.value?.subscriptionId;
          subscriptionId = subscription;
        }
        if (
          subscription &&
          event.data.includes('"type":"rawBatch"') &&
          event.data.includes(
            '"subscriptionId":' + JSON.stringify(subscription),
          )
        ) {
          const time = performance.now();
          const { cursor, previousCursor } = JSON.parse(event.data).body.batch;
          batches.push({
            start: time,
            end: time,
            length: event.data.length,
            after: previousCursor.position,
            through: cursor.position,
            messageEventMs: event.timeStamp,
          });
        }
      };
      this.addEventListener("message", receive, true);
      stopBatchTrace = () => this.removeEventListener("message", receive, true);
    }
    if (
      includeWorker &&
      typeof message === "string" &&
      message.includes('"actionId":"stream.read"')
    ) {
      const { requestId } = JSON.parse(message);
      const start = performance.now();
      const receive = (event) => {
        if (typeof event.data !== "string" || !event.data.includes(requestId))
          return;
        this.removeEventListener("message", receive, true);
        raw.push({ start, end: performance.now(), length: event.data.length });
      };
      this.addEventListener("message", receive, true);
    }
    return wireSend.call(this, message);
  };
  function traceWorkerMessage(message, options) {
    if (message?.kind === "start" && message.input?.fields) {
      workers.add(this);
      return workerPost.call(this, { ...message, measureWork: true }, options);
    }
    if (
      workers.has(this) &&
      (message.kind === "page" || message.kind === "preview")
    ) {
      const start = performance.now();
      this.addEventListener(
        "message",
        (event) => {
          const sample = {
            start,
            end: performance.now(),
            messageEventMs: event.timeStamp,
            total: event.data.total ?? event.data.value?.total,
            events: message.events?.length,
            work: event.data.work,
          };
          if (message.kind === "page") {
            sample.firstEventSeq = message.events.at(0)?.eventSeq;
            sample.lastEventSeq = message.events.at(-1)?.eventSeq;
            pages.push(sample);
            if (event.data.preview) pagePreviews.push(sample);
          } else {
            previews.push(sample);
          }
        },
        { once: true, capture: true },
      );
    }
    return workerPost.call(this, message, options);
  }
  if (includeWorker) Worker.prototype.postMessage = traceWorkerMessage;
  window.readLiveChartPhases = (begin) => {
    WebSocket.prototype.send = wireSend;
    if (includeWorker) Worker.prototype.postMessage = workerPost;
    stopBatchTrace?.();
    const phases = Object.fromEntries(
      Object.entries({ raw, batches, pages, previews, pagePreviews }).map(
        ([key, series]) => [
          key,
          series
            .filter(({ start }) => start >= begin)
            .map(({ start, end, messageEventMs, ...data }) => ({
              start: start - begin,
              end: end - begin,
              ...data,
              messageEventMs:
                messageEventMs === undefined
                  ? undefined
                  : messageEventMs - begin,
            })),
        ],
      ),
    );
    if (includeSubscription) phases.subscriptionId = subscriptionId;
    return phases;
  };
}

async function traceRawNetwork(session) {
  const subscriptions = new Map();
  const sockets = new Map();
  session.on(
    "Network.webSocketFrameReceived",
    ({ requestId, timestamp, response }) => {
      const { opcode, payloadData } = response;
      let messageIndex;
      if (measureNetLog && (opcode === 1 || opcode === 2)) {
        let messages = sockets.get(requestId);
        if (!messages) {
          messages = [];
          sockets.set(requestId, messages);
        }
        messageIndex = messages.length;
        messages.push({
          opcode,
          length: Buffer.byteLength(
            payloadData,
            opcode === 1 ? "utf8" : "base64",
          ),
        });
      }
      if (opcode !== 1 || !payloadData.includes('"type":"rawBatch"')) {
        return;
      }
      const { body } = JSON.parse(payloadData);
      if (body?.type !== "rawBatch") return;
      const { subscriptionId, cursor, previousCursor } = body.batch;
      let frames = subscriptions.get(subscriptionId);
      if (!frames) {
        frames = new Map();
        subscriptions.set(subscriptionId, frames);
      }
      const range = `${previousCursor.position}:${cursor.position}`;
      const previous = frames.get(range);
      if (previous) previous.duplicate = true;
      else frames.set(range, { timestamp, requestId, messageIndex });
    },
  );
  await session.send("Network.enable");
  return { subscriptions, sockets };
}

function matchRawNetwork(batches, frames) {
  const matched = [];
  let firstTimestamp;
  let previous;
  for (const { after, through, start, messageEventMs } of batches) {
    const timestamp = frames?.get(`${after}:${through}`)?.timestamp;
    if (timestamp === undefined) {
      previous = undefined;
      continue;
    }
    firstTimestamp ??= timestamp;
    const frame = {
      after,
      through,
      cdpMs: (timestamp - firstTimestamp) * 1000,
      messageMs: start,
      messageEventMs,
    };
    // CDP reports a complete message in Blink. Compare spacings within each
    // clock for adjoining cursors, even if an earlier batch did not match.
    if (previous?.through === after) {
      frame.cdpIntervalMs = frame.cdpMs - previous.cdpMs;
      frame.messageIntervalMs = frame.messageMs - previous.messageMs;
      frame.messageEventIntervalMs = messageEventMs - previous.messageEventMs;
    }
    matched.push(frame);
    previous = frame;
  }
  return { browserBatches: batches.length, matched };
}

function netLogMessages({ constants, events }) {
  const type = constants?.logEventTypes?.WEBSOCKET_RECV_FRAME_HEADER;
  assert.ok(
    Number.isInteger(type) && Array.isArray(events),
    "Missing Chromium NetLog frame events",
  );
  const sources = new Map();
  for (const event of events) {
    if (event.type !== type) continue;
    const { source, params } = event;
    const {
      opcode,
      final,
      payload_length,
      masked,
      reserved1,
      reserved2,
      reserved3,
    } = params;
    if (opcode === 8 || opcode === 9 || opcode === 10) continue;
    let socket = sources.get(source.id);
    if (!socket) {
      socket = { messages: [], pending: undefined, invalid: false };
      sources.set(source.id, socket);
    }
    const headerMs = Number(event.time);
    if (
      socket.invalid ||
      masked ||
      reserved1 ||
      reserved2 ||
      reserved3 ||
      !Number.isSafeInteger(headerMs) ||
      !Number.isSafeInteger(payload_length) ||
      payload_length < 0 ||
      typeof final !== "boolean" ||
      (socket.pending ? opcode !== 0 : opcode !== 1 && opcode !== 2)
    ) {
      socket.invalid = true;
      continue;
    }
    const message = socket.pending ?? { opcode, length: 0 };
    message.length += payload_length;
    socket.pending = final ? undefined : message;
    if (final) socket.messages.push({ ...message, headerMs });
  }
  return Array.from(sources.values()).filter((socket) => !socket.invalid);
}

function addNetLogTiming(netLog, sockets, chartFrames, timing) {
  const frames = timing.matched.map(({ after, through }) =>
    chartFrames?.get(`${after}:${through}`),
  );
  const requestId = frames[0]?.requestId;
  const cdpMessages = sockets.get(requestId);
  assert.ok(
    cdpMessages &&
      frames.length === timing.browserBatches &&
      frames.every(
        (frame, index) =>
          frame?.requestId === requestId &&
          !frame.duplicate &&
          Number.isInteger(frame.messageIndex) &&
          (index === 0 || frame.messageIndex > frames[index - 1].messageIndex),
      ),
    "Expected complete chart Raw batches from one ordered CDP socket",
  );
  // CDP starts after pairing. Locate the entire observed message sequence,
  // including other messages on that socket, at exactly one NetLog offset.
  const matches = [];
  for (const { messages } of netLogMessages(netLog)) {
    for (
      let start = 0;
      start <= messages.length - cdpMessages.length;
      start++
    ) {
      if (
        cdpMessages.every(
          ({ opcode, length }, index) =>
            messages[start + index].opcode === opcode &&
            messages[start + index].length === length,
        )
      )
        matches.push({ messages, start });
    }
  }
  assert.equal(
    matches.length,
    1,
    "Expected a unique NetLog socket and message sequence",
  );
  const { messages, start } = matches[0];
  const timestamps = frames.map(
    ({ messageIndex }) => messages[start + messageIndex].headerMs,
  );
  assert.ok(
    timestamps.every((ms, index) => index === 0 || ms >= timestamps[index - 1]),
    "NetLog frame times moved backwards",
  );
  for (const [index, sample] of timing.matched.entries()) {
    // The network process stamps the last fragment's header, before Blink
    // dispatches the complete message. The two clocks have different origins.
    sample.netLogFrameHeaderMs = timestamps[index] - timestamps[0];
    if (sample.cdpIntervalMs !== undefined) {
      sample.netLogFrameHeaderIntervalMs =
        timestamps[index] - timestamps[index - 1];
    }
  }
  timing.netLogMatchedMessages = cdpMessages.length;
}

const fixture = await receive("pair");
assert.match(fixture.url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(fixture.width, 8);
const netLogDirectory = measureNetLog
  ? await mkdtemp(join(tmpdir(), "swb-live-chart-netlog-"))
  : undefined;
const netLogPath = netLogDirectory && join(netLogDirectory, "network.json");
let browser;
const rss = [];
let sampler;
let pending;
let sampleError;
let stage = "pair the production workbench";
try {
  browser = await chromium.launch({
    headless: true,
    ...(netLogPath && { args: [`--log-net-log=${netLogPath}`] }),
  });
  const cdp = await browser.newBrowserCDPSession();
  const started = performance.now();
  const sample = () => {
    if (pending) return;
    pending = processMemory(cdp, started)
      .then((value) => rss.push(value))
      .catch((error) => {
        sampleError ??= error;
      })
      .finally(() => {
        pending = undefined;
      });
  };
  sample();
  sampler = setInterval(sample, 2000);

  const page = await browser.newPage({ locale: "en-US", viewport });
  page.setDefaultTimeout(15_000);
  assert.ok((await page.goto(fixture.url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/);
  await pairing.fill(fixture.pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairing).toHaveCount(0, { timeout: 25_000 });

  stage = "attach to the opened TCP session";
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const activity = page.getByRole("dialog", { name: "Activity" });
  await activity
    .getByRole("button", { name: "Locate " + fixture.operationId, exact: true })
    .click({ timeout: 20_000 });
  await expect(activity).toBeHidden();
  const log = page.getByRole("log", { name: "Receive", exact: true });
  const terminalCacheBytes = 1024 * 1024;
  const receiveRows = log.locator('.workbench-stream-row[data-direction="rx"]');
  const seed = log.getByText("SWBtrace", { exact: true });
  const displayPaused = page.getByText("Display paused", { exact: true });
  const displayedRx = page.getByRole("group", {
    name: "Displayed RX bytes",
    exact: true,
  });
  await expect(log).toBeVisible();
  if (freezeTerminal) {
    const options = page.getByRole("button", {
      name: "Display options",
      exact: true,
    });
    await options.click();
    await expect(
      page.getByRole("combobox", { name: "Cache limit" }),
    ).toHaveText("1 MiB");
    await options.click();
  }
  async function probeClock() {
    for (let index = 0; index < fixture.clockProbes; index++) {
      const request = await receive("clock-probe");
      assert.equal(request.index, index);
      const sample = await page.evaluate(() => ({
        pageMs: performance.now(),
        timeOrigin: performance.timeOrigin,
      }));
      reply("clock-probe", { index, ...sample });
    }
  }
  reply("live-ready");
  await probeClock();
  await expect(seed).toBeVisible();
  if (freezeTerminal) {
    await page.getByRole("button", { name: "Freeze", exact: true }).click();
    await expect(displayPaused).toBeVisible();
    await expect(displayedRx).toHaveText(fixture.width + " B");
  }

  stage = "verify the source anchor through the signed framing action";
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .click();
  await page.getByRole("menuitem", { name: "Protocol framing" }).click();
  const tool = page.getByRole("dialog", { name: "Protocol framing" });
  await tool
    .getByRole("textbox", { name: "Frame length (bytes)", exact: true })
    .fill(String(fixture.width));
  await tool.getByRole("button", { name: "Scan frames", exact: true }).click();
  await expect(
    tool.getByRole("region", { name: "Frame results" }),
  ).toContainText("53 57 42 74 72 61 63 65");
  await tool.getByRole("textbox", { name: "Field definition" }).fill(
    JSON.stringify({
      version: "1",
      byteLength: fixture.width,
      fields: fields.map((id, channel) => ({
        id,
        kind: "integer",
        byteOffset: channel * 2,
        width: 2,
        order: "big",
      })),
    }),
  );
  await tool.getByText("Live field chart", { exact: true }).click();
  const chart = tool
    .locator("details")
    .filter({
      has: page.getByText("Live field chart", { exact: true }),
    })
    .last();
  for (const name of fields) {
    await chart.getByRole("checkbox", { name, exact: true }).check();
  }
  let diagnostics;
  let rawNetwork;
  let chartRawFrames;
  if (measureNetwork) {
    diagnostics = await page.context().newCDPSession(page);
    rawNetwork = await traceRawNetwork(diagnostics);
  }
  if (measurePhases || measureNetwork) {
    await page.evaluate(instrumentPhases, {
      includeWorker: measurePhases,
      includeSubscription: measureNetwork,
    });
  }
  await chart
    .getByRole("button", { name: "Start sampling", exact: true })
    .click();
  const status = chart.getByRole("status");
  const expectCount = (points) =>
    expect(status).toHaveText(
      format.format(Math.min(fixture.capacity, points)) +
        " retained / " +
        format.format(points) +
        " sampled",
      { timeout: 38_000 },
    );
  await expectCount(1);
  for (const field of fields) {
    await expect(
      chart.getByRole("img", { name: "Live trace for " + field }),
    ).toBeVisible();
  }

  async function currentOrigin(points) {
    const start = (points - 1) * fixture.width;
    const end = points * fixture.width;
    const match = new RegExp(
      "^Events \\[(\\d+), (\\d+)\\) · Bytes \\[" + start + ", " + end + "\\)$",
    );
    const locate = chart.getByText(match);
    await expect(locate).toBeVisible();
    const [text, first, after] = (await locate.textContent()).match(match);
    return { first, after, start: String(start), end: String(end), text };
  }

  stage = "measure the four plotted channels while the recorder is active";
  const hideInlineReceiveText =
    process.env.SWB_LIVE_CHART_HIDE_INLINE_RX === "1";
  if (hideInlineReceiveText) {
    await page.addStyleTag({
      content:
        '.workbench-stream-log[role="log"] .workbench-stream-row[data-direction="rx"] .workbench-payload { display: none }',
    });
  }
  const profileCpu = process.env.SWB_LIVE_CHART_PROFILE === "1";
  const measureLayout = process.env.SWB_LIVE_CHART_LAYOUT === "1";
  if (!diagnostics && (profileCpu || measureLayout)) {
    diagnostics = await page.context().newCDPSession(page);
  }
  let initialMetrics;
  if (measureLayout) {
    await diagnostics.send("Performance.enable");
    initialMetrics = (await diagnostics.send("Performance.getMetrics")).metrics;
  }
  if (profileCpu) {
    await diagnostics.send("Profiler.enable");
    await diagnostics.send("Profiler.start");
  }
  const traceRendering = process.env.SWB_LIVE_CHART_RENDER_TRACE === "1";
  const traceCompositor = process.env.SWB_LIVE_CHART_COMPOSITOR === "1";
  const measureSurface = process.env.SWB_LIVE_CHART_SURFACE === "1";
  const traceCategories = [
    "blink.user_timing",
    ...(traceRendering ? ["devtools.timeline", "blink"] : []),
    ...(traceCompositor
      ? [
          "benchmark",
          "viz",
          "cc",
          "graphics.pipeline",
          "disabled-by-default-display.framedisplayed",
        ]
      : []),
  ];
  const finishRenderingTrace =
    traceRendering || traceCompositor
      ? await startRenderingTrace(cdp, traceCategories)
      : undefined;
  const surfaceField = fields.at(-1);
  const observeChartTiming = ({
    trace,
    markPlot,
    includePhases,
    includeRaw,
    latency,
  }) =>
    chart.evaluate(
      (element, { trace, markPlot, includePhases, includeRaw, latency }) => {
        if (trace) performance.mark("swb-live-chart-sampling-start");
        const started = performance.now();
        const callbacks = [];
        const countUpdates = [];
        const pathUpdates = [];
        const framesWithNewPathData = [];
        const readPhases =
          includePhases || includeRaw ? window.readLiveChartPhases : undefined;
        const pathCommits = includePhases ? [] : undefined;
        const longFrames =
          pathCommits &&
          PerformanceObserver.supportedEntryTypes.includes(
            "long-animation-frame",
          )
            ? []
            : undefined;
        const status = element.querySelector("[role=status]");
        function sampledTotal() {
          const sampled = status.textContent.match(
            / \/ ([\d,]+) sampled$/,
          )?.[1];
          return sampled ? Number(sampled.replaceAll(",", "")) : undefined;
        }
        function selectedOrigin(total) {
          const cursor = element.querySelector(
            '[id$="-cursor"] [role="slider"]',
          );
          if (
            cursor?.getAttribute("aria-valuenow") !== String(total - 1) ||
            cursor.getAttribute("aria-valuemax") !== String(total - 1)
          )
            return;
          const text = element.querySelector(
            "[data-chart-origin]",
          )?.textContent;
          const match = text?.match(
            /^Events \[(\d+), (\d+)\) · Bytes \[(\d+), (\d+)\)$/,
          );
          if (!match) return;
          const [, first, after, start, end] = match;
          return { first, after, start, end };
        }
        let lastFrameTotal = sampledTotal() ?? 0;
        let lastMarkedTotal = lastFrameTotal;
        let pendingPathUpdate;
        const terminal = longFrames
          ? element.ownerDocument.querySelector(
              ".workbench-stream-log[role=log]",
            )
          : undefined;
        let handle;
        function mark(time) {
          const frameMs = time - started;
          callbacks.push(frameMs);
          // Several commits between animation callbacks occupy only one slot.
          // Use the next animation callback as the observable timing boundary.
          if (pendingPathUpdate) {
            framesWithNewPathData.push({
              frameMs,
              callbackMs: performance.now() - started,
              ...pendingPathUpdate,
            });
            lastFrameTotal = pendingPathUpdate.total;
            pendingPathUpdate = undefined;
          }
          handle = requestAnimationFrame(mark);
        }
        const counts = new MutationObserver(() => {
          countUpdates.push(performance.now() - started);
        });
        counts.observe(status, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        const paths = new MutationObserver((records) => {
          const time = performance.now() - started;
          pathUpdates.push(time);
          const plotChanged = records.some(({ target }) =>
            target.matches('svg[role="img"] > path'),
          );
          if (!plotChanged) return;
          const total = sampledTotal();
          if (total === undefined) return;
          if (markPlot && total > lastMarkedTotal) {
            performance.mark(`swb-live-chart-plot-${total}`);
            lastMarkedTotal = total;
          }
          pathCommits?.push({ time, total });
          if (total > lastFrameTotal) {
            pendingPathUpdate = { pathCommitMs: time, total };
            if (latency) pendingPathUpdate.origin = selectedOrigin(total);
          }
        });
        paths.observe(element, {
          subtree: true,
          attributes: true,
          attributeFilter: ["d"],
        });
        function collectLongFrames(entries) {
          for (const frame of entries) {
            if (frame.startTime < started) continue;
            longFrames.push({
              start: frame.startTime - started,
              duration: frame.duration,
              blocking: frame.blockingDuration,
              render: frame.renderStart
                ? frame.renderStart - started
                : undefined,
              styleAndLayout: frame.styleAndLayoutStart
                ? frame.styleAndLayoutStart - started
                : undefined,
              terminal: terminal
                ? {
                    inlineCharacters: terminal.querySelector(
                      ".workbench-stream-row:last-child .workbench-payload",
                    )?.textContent.length,
                    hasLongRecord: Boolean(
                      terminal.querySelector(
                        ".workbench-stream-row:last-child .workbench-long-record",
                      ),
                    ),
                  }
                : undefined,
              scripts: frame.scripts.map((script) => ({
                invoker: script.invoker,
                duration: script.duration,
                start: script.startTime - started,
                forcedStyleAndLayout: script.forcedStyleAndLayoutDuration,
                source: script.sourceURL,
                position: script.sourceCharPosition,
              })),
            });
          }
        }
        let frameObserver;
        if (longFrames) {
          frameObserver = new PerformanceObserver((list) =>
            collectLongFrames(list.getEntries()),
          );
          frameObserver.observe({ type: "long-animation-frame" });
        }
        handle = requestAnimationFrame(mark);
        Object.defineProperty(window, "readLiveFieldChartTiming", {
          configurable: true,
          value: async () => {
            for (let frames = 0; pendingPathUpdate && frames < 2; frames++) {
              await new Promise(requestAnimationFrame);
            }
            if (trace) performance.mark("swb-live-chart-sampling-end");
            cancelAnimationFrame(handle);
            counts.disconnect();
            paths.disconnect();
            if (frameObserver) {
              collectLongFrames(frameObserver.takeRecords());
              frameObserver.disconnect();
            }
            return {
              started,
              elapsedMs: performance.now() - started,
              phases: readPhases?.(started),
              callbacks,
              countUpdates,
              pathUpdates,
              framesWithNewPathData,
              pathCommits,
              longFrames,
            };
          },
        });
      },
      { trace, markPlot, includePhases, includeRaw, latency },
    );
  await observeChartTiming({
    trace: Boolean(finishRenderingTrace),
    markPlot: traceCompositor,
    includePhases: measurePhases,
    includeRaw: measureNetwork,
    latency: fixture.clockProbes > 0,
  });
  if (measureInput) {
    await page.evaluate(() => {
      const received = [];
      function observe(event) {
        if (event.isTrusted && event.key === "Tab" && !event.repeat)
          received.push(performance.now() - event.timeStamp);
      }
      window.addEventListener("keydown", observe, true);
      window.readChartInput = () => {
        window.removeEventListener("keydown", observe, true);
        return received;
      };
    });
  }
  reply("sampling");
  async function captureSurface() {
    const sampled = () =>
      status.evaluate((element) =>
        Number(
          element.textContent
            .match(/ \/ ([\d,]+) sampled$/)?.[1]
            ?.replaceAll(",", "") ?? 0,
        ),
      );
    // 只从稳态取证，避开图表区域初次展开和百万位数变化时的布局。
    await expect
      .poll(sampled, { timeout: 38_000 })
      .toBeGreaterThanOrEqual(fixture.points / 8);
    const plot = chart.getByRole("img", {
      name: "Live trace for " + surfaceField,
    });
    await plot.scrollIntoViewIfNeeded();
    const startTotal = await sampled();
    const stop = await startChartScreencast(page, plot, viewport);
    let summarize;
    try {
      await expect
        .poll(sampled, { timeout: 38_000 })
        .toBeGreaterThanOrEqual(fixture.points * 0.9);
    } finally {
      summarize = await stop();
    }
    const endTotal = await sampled();
    assert.ok(
      endTotal > startTotal,
      "Expected new chart samples during screencast",
    );
    return { summarize, startTotal, endTotal };
  }
  const keyboardRoundTrips = [];
  async function probeKeyboard() {
    for (let index = 0; index < 8; index++) {
      await new Promise((resolve) =>
        setTimeout(resolve, index === 0 ? 25 : 450),
      );
      const started = performance.now();
      await page.keyboard.press(index % 2 === 0 ? "Tab" : "Shift+Tab");
      keyboardRoundTrips.push(performance.now() - started);
    }
  }
  const [, , surfaceCapture] = await Promise.all([
    expectCount(fixture.points),
    measureInput ? probeKeyboard() : undefined,
    measureSurface ? captureSurface() : undefined,
  ]);
  const keyboard = measureInput
    ? {
        roundTripMs: keyboardRoundTrips,
        dispatchMs: await page.evaluate(() => window.readChartInput()),
      }
    : undefined;
  if (keyboard)
    assert.equal(keyboard.dispatchMs.length, keyboard.roundTripMs.length);
  const initialOrigin = await currentOrigin(fixture.points);
  const timing = await page.evaluate(() => window.readLiveFieldChartTiming());
  assert.ok(timing.callbacks.length > 1 && timing.pathUpdates.length > 1);
  assert.ok(timing.countUpdates.length > 1);
  if (measureNetwork) {
    const { subscriptionId, ...phases } = timing.phases;
    timing.phases = measurePhases ? phases : undefined;
    chartRawFrames = rawNetwork.subscriptions.get(subscriptionId);
    timing.rawNetwork = matchRawNetwork(phases.batches, chartRawFrames);
    assert.ok(
      timing.rawNetwork.matched.some(
        ({ cdpIntervalMs }) => cdpIntervalMs !== undefined,
      ),
      "Expected adjacent chart Raw batches in the CDP and browser traces",
    );
  }
  if (measurePhases) {
    assert.ok(
      timing.phases?.batches.length > 1,
      "Expected chart Raw batches in the trace",
    );
    assert.ok(timing.pathCommits?.length > 1, "Expected sampled path commits");
    assert.ok(
      [...timing.phases.previews, ...timing.phases.pagePreviews].some(
        (sample) => sample.work?.previewMs > 0,
      ),
      "Expected work timings from the chart Worker",
    );
  }
  if (measureLayout) {
    const { metrics } = await diagnostics.send("Performance.getMetrics");
    const before = new Map(
      initialMetrics.map(({ name, value }) => [name, value]),
    );
    const after = new Map(metrics.map(({ name, value }) => [name, value]));
    timing.layout = Object.fromEntries(
      [
        "LayoutCount",
        "LayoutDuration",
        "RecalcStyleCount",
        "RecalcStyleDuration",
        "TaskDuration",
      ].map((name) => {
        assert.ok(
          before.has(name) && after.has(name),
          "Missing metric " + name,
        );
        return [name, after.get(name) - before.get(name)];
      }),
    );
  }
  if (profileCpu) {
    const { profile } = await diagnostics.send("Profiler.stop");
    await writeFile(
      join(output, "renderer.cpuprofile"),
      JSON.stringify(profile),
      {
        flag: "wx",
      },
    );
  }
  await diagnostics?.detach();
  if (finishRenderingTrace) {
    const compressedTrace = await finishRenderingTrace();
    const name = traceRendering
      ? "render-trace.json.gz"
      : "compositor-trace.json.gz";
    await writeFile(join(output, name), compressedTrace, { flag: "wx" });
    if (traceRendering)
      timing.renderingTrace = summarizeRenderingTrace(compressedTrace);
    if (traceCompositor)
      timing.compositor = summarizeChartCompositorTrace(compressedTrace);
  }
  await chart.getByRole("button", { name: "Pause chart follow" }).click();
  const { text: initialText, ...initialSource } = initialOrigin;
  await observeChartTiming({ trace: false, includePhases: false });
  reply("paused", { origin: initialSource });

  stage = "append more samples with the visible window held";
  const total = fixture.points + fixture.tail;
  await expectCount(total);
  await expect(chart.getByText(initialText, { exact: true })).toBeVisible();
  const pausedTailTiming = await page.evaluate(() =>
    window.readLiveFieldChartTiming(),
  );
  await chart.getByRole("button", { name: "Resume chart follow" }).click();
  const { text: finalText, ...finalSource } = await currentOrigin(total);
  const index = (total - 1) % 65536;
  const values = [
    index,
    65535 - index,
    (index * 7) % 65536,
    (index * 31) % 65536,
  ];
  for (const [column, field] of fields.entries()) {
    const caption = chart.locator("figcaption").filter({ hasText: field });
    await expect(
      caption.getByText(format.format(values[column]), { exact: true }),
    ).toBeVisible();
  }
  reply("resumed", { origin: finalSource });
  await probeClock();
  await chart.screenshot({ path: join(output, "live-chart.png") });

  stage = "release sampling and write the benchmark receipt";
  const { calibration } = await receive("finish");
  if (fixture.clockProbes > 0) {
    stage = "match the plotted sources to Host read timestamps";
    timing.sourceLatency = summarizeChartLatency({
      ...calibration,
      timing,
      width: fixture.width,
      points: fixture.points,
    });
  }
  let revealedSource;
  if (verifySourceLink) {
    stage = "locate the selected live chart frame in receive history";
    const bytes = Buffer.alloc(fixture.width);
    values.forEach((value, column) => bytes.writeUInt16BE(value, column * 2));
    const hex = [...bytes]
      .map((byte) => byte.toString(16).toUpperCase().padStart(2, "0"))
      .join(" ");
    await chart
      .getByRole("button", { name: "Show bytes in receive view" })
      .click();
    await page
      .getByRole("button", { name: "Discard and continue", exact: true })
      .click();
    await expect(page.locator('[role="dialog"]')).toHaveCount(0);
    const selected = page.getByLabel("Selected source bytes", { exact: true });
    await expect(selected).toContainText(
      `[${finalSource.start}, ${finalSource.end})`,
    );
    await expect(selected.locator("code")).toHaveText(hex);
    await page.screenshot({ path: join(output, "live-chart-source.png") });
    revealedSource = { ...finalSource, hex };
  } else {
    await chart.getByRole("button", { name: "Stop sampling" }).click();
  }
  await expect(chart.getByText(finalText, { exact: true })).toHaveCount(0);
  await expect(chart.getByRole("img")).toHaveCount(0);
  let terminalFreeze;
  if (freezeTerminal && !verifySourceLink) {
    stage = "verify the frozen terminal and resume at the retained RX boundary";
    await tool.getByRole("button", { name: "Close view", exact: true }).click();
    const discard = page.getByRole("button", {
      name: "Discard and continue",
      exact: true,
    });
    await expect(log.or(discard).first()).toBeVisible();
    if (await discard.isVisible()) await discard.click();
    await expect(displayPaused).toBeVisible();
    await expect(receiveRows).toHaveCount(1);
    await expect(receiveRows.first()).toHaveAttribute("data-offset", "0");
    await expect(seed).toBeInViewport();
    const frozenRx = fixture.width + " B";
    await expect(displayedRx).toHaveText(frozenRx);
    const pending = page.getByText(/^Pending updates: [1-9]/);
    await expect(pending).toBeVisible();
    const pendingUpdates = await pending.textContent();
    const firstRetainedByte = Math.max(
      0,
      total * fixture.width - terminalCacheBytes,
    );
    const cacheTrimmed = page.getByText("Cache trimmed", { exact: true });
    if (firstRetainedByte > 0) await expect(cacheTrimmed).toBeVisible();
    await page.getByRole("button", { name: "Resume", exact: true }).click();
    await expect(displayPaused).toHaveCount(0);
    await expect(pending).toHaveCount(0);
    await log.press("Control+Home");
    const boundary = receiveRows.and(
      log.locator('[data-offset="' + firstRetainedByte + '"]'),
    );
    await expect(boundary).toBeInViewport();
    if (firstRetainedByte > 0) {
      await expect(seed).toHaveCount(0);
      await expect(cacheTrimmed).toBeVisible();
    }
    await expect(
      page.getByText("Inspect reader or capture queue limits", { exact: true }),
    ).toHaveCount(0);
    terminalFreeze = { frozenRx, pendingUpdates, firstRetainedByte };
  }
  sample();
  clearInterval(sampler);
  await pending;
  if (sampleError) throw sampleError;
  assert.ok(rss.length > 1);
  const browserVersion = browser.version();
  const surface = surfaceCapture
    ? {
        field: surfaceField,
        startTotal: surfaceCapture.startTotal,
        endTotal: surfaceCapture.endTotal,
        ...(await surfaceCapture.summarize(browser)),
      }
    : undefined;
  if (netLogPath) {
    stage = "match temporary Chromium NetLog frame timings";
    await browser.close();
    browser = undefined;
    let netLog;
    try {
      netLog = JSON.parse(await readFile(netLogPath, "utf8"));
    } catch {
      throw new Error("Could not read the finalized temporary Chromium NetLog");
    }
    addNetLogTiming(
      netLog,
      rawNetwork.sockets,
      chartRawFrames,
      timing.rawNetwork,
    );
  }
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify(
      {
        browser: browserVersion,
        platform: process.platform,
        arch: process.arch,
        kernel: release(),
        cpu: cpus()[0]?.model,
        viewport,
        terminalDisplay: freezeTerminal ? "frozen" : "live",
        terminalFreeze,
        inlineReceiveText: hideInlineReceiveText ? "hidden" : "visible",
        fields,
        retained: Math.min(fixture.capacity, total),
        total,
        values,
        initialSource,
        finalSource,
        revealedSource,
        timing,
        surface,
        keyboard,
        pausedTailTiming,
        rss,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  reply("closed");
} catch (error) {
  console.error("Live chart benchmark failed during " + stage);
  throw error;
} finally {
  clearInterval(sampler);
  input.close();
  try {
    await browser?.close();
  } finally {
    if (netLogPath) {
      await rm(netLogPath, { force: true });
      await rmdir(netLogDirectory);
    }
  }
}
