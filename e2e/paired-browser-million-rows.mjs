import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";
import { processMemory } from "./paired-browser-process-memory.mjs";
import { startRenderingTrace } from "./paired-browser-rendering-trace.mjs";

const [output] = process.argv.slice(2);
assert.ok(output, "Benchmark evidence directory is required");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const messages = input[Symbol.asyncIterator]();
const reply = (stage, fields = {}) =>
  process.stdout.write(JSON.stringify({ stage, ...fields }) + "\n");
const lineText = (line) => `SWB${String(line).padStart(7, "0")}`;

async function receive(kind) {
  const next = await messages.next();
  assert.ok(!next.done, `Host exited before ${kind}`);
  const message = JSON.parse(next.value);
  if (kind) assert.equal(message.kind, kind);
  return message;
}

async function startFrameProbe(page, captureScriptSources = false) {
  await page.evaluate((captureScriptSources) => {
    const started = performance.now();
    const callbacks = [];
    const longFrames = [];
    let handle;
    function frame(time) {
      callbacks.push(time - started);
      handle = requestAnimationFrame(frame);
    }
    function collect(entries) {
      for (const entry of entries) {
        if (entry.startTime < started) continue;
        longFrames.push({
          startMs: entry.startTime - started,
          durationMs: entry.duration,
          blockingMs: entry.blockingDuration,
          scripts: entry.scripts.map((script) => ({
            invoker: script.invoker,
            durationMs: script.duration,
            forcedStyleAndLayoutMs: script.forcedStyleAndLayoutDuration,
            ...(captureScriptSources
              ? {
                  source: script.sourceURL?.split(/[?#]/, 1)[0],
                  sourceFunction: script.sourceFunctionName,
                  sourcePosition: script.sourceCharPosition,
                }
              : {}),
          })),
        });
      }
    }
    const observer = PerformanceObserver.supportedEntryTypes.includes(
      "long-animation-frame",
    )
      ? new PerformanceObserver((list) => collect(list.getEntries()))
      : undefined;
    observer?.observe({ type: "long-animation-frame" });
    handle = requestAnimationFrame(frame);
    window.finishMillionRowFrameProbe = () => {
      cancelAnimationFrame(handle);
      if (observer) {
        collect(observer.takeRecords());
        observer.disconnect();
      }
      delete window.finishMillionRowFrameProbe;
      return {
        startedAtUnixMs: performance.timeOrigin + started,
        elapsedMs: performance.now() - started,
        callbacks,
        longFrames: observer ? longFrames : null,
      };
    };
  }, captureScriptSources);
}

async function readFrameProbe(page) {
  const timing = await page.evaluate(() => window.finishMillionRowFrameProbe());
  const intervals = timing.callbacks
    .slice(1)
    .map((time, index) => time - timing.callbacks[index])
    .sort((a, b) => a - b);
  assert.ok(intervals.length > 0, "Expected renderer callback intervals");
  return {
    ...timing,
    intervals: {
      count: intervals.length,
      medianMs: intervals[Math.ceil(intervals.length / 2) - 1],
      p95Ms: intervals[Math.ceil(intervals.length * 0.95) - 1],
      maxMs: intervals.at(-1),
      over25Ms: intervals.filter((ms) => ms > 25).length,
      atLeast50Ms: intervals.filter((ms) => ms >= 50).length,
    },
  };
}

async function installReplayMessageProbe(page) {
  await page.addInitScript(() => {
    const messages = [];
    window.millionRowReplayMessages = messages;
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        this.addEventListener("message", (event) => {
          if (
            typeof event.data !== "string" ||
            !event.data.includes('"action_check"') ||
            !event.data.includes('"replay.read"')
          )
            return;
          const receivedAtUnixMs = Date.now();
          const { requestId, body } = JSON.parse(event.data);
          const check = body.reply?.result;
          if (
            check?.kind !== "action_check" ||
            check.value.actionId !== "replay.read"
          )
            return;
          messages.push({
            requestId,
            receivedAtUnixMs,
            eventAtUnixMs: performance.timeOrigin + event.timeStamp,
          });
          if (messages.length > 80) messages.shift();
        });
      }
    };
  });
}

async function startReplayVisibilityProbe(receiveLog) {
  await receiveLog.evaluate((log) => {
    const content = log.querySelector(":scope > div");
    if (!content) throw new Error("Replay receive rows are missing");
    const samples = [];
    let previousRows;
    const sample = () => {
      const rows = content.querySelectorAll(
        ":scope > [data-stream-row-index]",
      ).length;
      if (rows === previousRows) return;
      if (previousRows !== undefined && Boolean(rows) !== Boolean(previousRows))
        performance.mark(
          rows ? "swb-replay-rows-shown" : "swb-replay-rows-hidden",
        );
      previousRows = rows;
      samples.push({
        atUnixMs: performance.timeOrigin + performance.now(),
        rows,
      });
      if (samples.length > 256) samples.shift();
    };
    const observer = new MutationObserver(sample);
    observer.observe(content, { childList: true });
    sample();
    window.finishMillionRowReplayVisibility = () => {
      observer.disconnect();
      delete window.finishMillionRowReplayVisibility;
      return samples;
    };
  });
}

async function reportReplayRenderer(page) {
  try {
    const evidence = await page.evaluate(() => {
      const frames = window.finishMillionRowFrameProbe?.();
      return {
        messages: window.millionRowReplayMessages,
        visibility: window.finishMillionRowReplayVisibility?.(),
        frames: frames && {
          startedAtUnixMs: frames.startedAtUnixMs,
          elapsedMs: frames.elapsedMs,
          callbacks: frames.callbacks,
          longFrames: frames.longFrames?.slice(-40),
        },
      };
    });
    console.error("Replay renderer:", JSON.stringify(evidence));
  } catch (error) {
    console.error("Could not record renderer timing:", error);
  }
}

const fixture = await receive("pair");
assert.match(fixture.url, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(Number.isSafeInteger(fixture.records) && fixture.records >= 512);
assert.ok(["live", "prepared"].includes(fixture.archiveMode));
assert.equal(fixture.lineBytes, 11);
const browser = await chromium.launch({ headless: true });
const traceReplay = process.env.SWB_MILLION_ROWS_TRACE_REPLAY === "1";
let stage = "pairing";
let page;
let replayRendererActive = false;
let finishReplayTrace;
async function saveReplayTrace() {
  const finish = finishReplayTrace;
  if (!finish) return;
  finishReplayTrace = undefined;
  try {
    await page.evaluate(() => performance.mark("swb-replay-scroll-end"));
  } finally {
    await writeFile(
      join(output, "replay-render-trace.json.gz"),
      await finish(),
      {
        flag: "wx",
      },
    );
  }
}
let sampler;
let sampleError;
let samplePending;
let searchTiming;
const rss = [];
try {
  const cdp = await browser.newBrowserCDPSession();
  const started = performance.now();
  const sample = () => {
    if (samplePending) return;
    const sampleStarted = performance.now();
    samplePending = processMemory(cdp, started)
      .then((value) =>
        rss.push({
          ...value,
          startedMs: sampleStarted - started,
          durationMs: performance.now() - sampleStarted,
        }),
      )
      .catch((error) => {
        sampleError ??= error;
      })
      .finally(() => {
        samplePending = undefined;
      });
  };
  sample();
  sampler = setInterval(sample, 2000);
  page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1240, height: 760 },
    reducedMotion: "no-preference",
  });
  if (traceReplay) await installReplayMessageProbe(page);
  const replayWire = [];
  const replayRequests = new Map();
  const noteReplayWire = (event) => {
    replayWire.push({ ms: Math.round(performance.now() - started), ...event });
    if (replayWire.length > 80) replayWire.shift();
  };
  let measuringReplayScroll = false;
  let replayWireReported = false;
  const replayTraffic =
    process.env.SWB_MILLION_ROWS_TRACE_REPLAY_TRAFFIC === "1"
      ? new Map()
      : undefined;
  let trafficStarted;
  const reportReplayWire = () => {
    replayWireReported = true;
    console.error("Replay wire:", JSON.stringify(replayWire));
    if (trafficStarted !== undefined) {
      console.error(
        "Replay traffic:",
        JSON.stringify({
          durationMs: performance.now() - trafficStarted,
          groups: Object.fromEntries(replayTraffic),
        }),
      );
    }
  };
  page.once("close", () => {
    if (
      !replayWireReported &&
      (traceReplay || measuringReplayScroll || trafficStarted !== undefined)
    ) {
      reportReplayWire();
    }
  });
  page.on("websocket", (socket) => {
    let socketChannel;
    socket.on("close", () => noteReplayWire({ closed: socketChannel }));
    socket.on("framesent", ({ payload }) => {
      if (typeof payload === "string" && payload.includes('"replay.read"')) {
        const { channel, requestId, body } = JSON.parse(payload);
        const query = body.request?.params;
        if (
          query?.actionId === "replay.read" ||
          (query?.actionId === "action.check" &&
            query.params.actionId === "replay.read")
        ) {
          const request = query.actionId === "action.check" ? "check" : "read";
          socketChannel = channel;
          const began = performance.now();
          const sentAtUnixMs =
            traceReplay && request === "check" ? Date.now() : undefined;
          replayRequests.set(requestId, { request, began, sentAtUnixMs });
          noteReplayWire({
            request,
            channel,
            ...(traceReplay ? { requestId, sentAtUnixMs } : {}),
            archive: query.params.archive?.kind,
            record: query.params.archive?.record,
          });
        }
      }
      if (
        !searchTiming ||
        typeof payload !== "string" ||
        !payload.includes('"actionId":"replay.search"')
      )
        return;
      const { channel, requestId, body } = JSON.parse(payload);
      const command = body.request?.params?.params?.command;
      if (channel === "raw" && ["start", "next"].includes(command?.kind)) {
        searchTiming.pending.set(requestId, performance.now());
      }
    });
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload !== "string") return;
      const observeReplay =
        payload.includes('"control"') || payload.includes('"replay_read"');
      const observeSearch =
        searchTiming && payload.includes('"kind":"replay_search"');
      if (!observeReplay && !observeSearch && trafficStarted === undefined)
        return;
      const { body, requestId, channel } = JSON.parse(payload);
      if (trafficStarted !== undefined) {
        const detail = body.delta?.eventType ?? body.reply?.result?.kind;
        const latestActivity =
          detail === "activity.changed"
            ? body.delta?.payload?.items?.at(-1)?.actionId
            : undefined;
        const key = [channel, body.type, detail, latestActivity]
          .filter(Boolean)
          .join("/");
        const group = replayTraffic.get(key) ?? { frames: 0, bytes: 0 };
        group.frames++;
        group.bytes += Buffer.byteLength(payload);
        replayTraffic.set(key, group);
      }
      if (observeReplay) {
        socketChannel ??= channel;
        const request = replayRequests.get(requestId);
        if (request) {
          replayRequests.delete(requestId);
          const elapsed = Math.round(performance.now() - request.began);
          noteReplayWire({
            reply: request.request,
            ...(traceReplay ? { requestId } : {}),
            ...(request.sentAtUnixMs !== undefined
              ? {
                  sentAtUnixMs: request.sentAtUnixMs,
                  receivedAtUnixMs: Date.now(),
                }
              : {}),
            elapsed,
            allowed: body.reply?.result?.value?.allowed,
            error: body.reply?.error?.code,
          });
        } else if (
          body.type === "subscriptionEnded" ||
          body.type === "catalogChanged"
        ) {
          noteReplayWire({
            event: body.type,
            channel,
            error: body.error?.code,
          });
        }
      }
      if (!observeSearch) return;
      const sent = searchTiming.pending.get(requestId);
      const replyPage = body.reply?.result?.value;
      if (sent === undefined || replyPage?.kind !== "page") return;
      searchTiming.pending.delete(requestId);
      searchTiming.pages.push({
        page: Number(replyPage.page),
        scannedRecords: Number(replyPage.result.scannedRecords),
        sentMs: sent - searchTiming.started,
        receivedMs: performance.now() - searchTiming.started,
      });
    });
  });
  page.setDefaultTimeout(20_000);
  assert.ok((await page.goto(fixture.url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/);
  await pairing.fill(fixture.pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairing).toHaveCount(0, { timeout: 25_000 });

  async function locateOperation(operationId) {
    const activity = page.getByRole("button", {
      name: "Activity",
      exact: true,
    });
    await activity.click();
    const dialog = page.getByRole("dialog", { name: "Activity", exact: true });
    await dialog
      .getByRole("button", { name: `Locate ${operationId}`, exact: true })
      .click({ timeout: 20_000 });
    await expect(dialog).toBeHidden();
  }

  stage = "open live receive from an actual Host operation";
  await locateOperation(fixture.liveOperationId);
  const log = page.getByRole("log", { name: "Receive", exact: true });
  await expect(log).toBeVisible();
  reply("live-ready");

  stage = "observe new RX while recording";
  const live = [];
  let command = await receive();
  while (command.kind === "live-sample") {
    const text = lineText(command.line);
    await expect(log.getByText(text, { exact: true })).toBeInViewport({
      timeout: 20_000,
    });
    const mounted = await log.locator("[data-stream-row-index]").count();
    live.push({ line: command.line, mounted });
    reply("live-visible", { line: command.line });
    command = await receive();
  }
  let liveRetention;
  if (fixture.archiveMode === "live") {
    assert.equal(command.kind, "live-retention");
    stage = "check the live retained range";
    await log.press("Home");
    const oldestPayload = log
      .locator(".workbench-payload")
      .filter({ hasText: /^SWB\d{7}/ })
      .first();
    await expect(oldestPayload).toBeInViewport();
    const oldest = (await oldestPayload.textContent()).match(/^SWB(\d{7})/);
    assert.ok(oldest);
    const firstRetained = Number(oldest[1]);
    await log.press("End");
    await expect(
      log.getByText(lineText(fixture.records), { exact: true }),
    ).toBeInViewport();
    liveRetention = {
      firstRetained,
      lastRetained: fixture.records,
      trimmedLines: firstRetained - 1,
    };
    reply("retention", liveRetention);
    command = await receive("archive");
  }
  assert.equal(command.kind, "archive");
  stage = "open the sealed archive";
  await locateOperation(command.operationId);
  const captureTool = page.getByRole("dialog", {
    name: "Capture",
    exact: true,
  });
  if (await captureTool.isVisible()) {
    await page.keyboard.press("Escape");
    await expect(captureTool).toBeHidden();
  }
  const panel = page.getByRole("region", { name: "Replay", exact: true });
  const toggle = panel.getByRole("button", {
    name: "Browse archive",
    exact: true,
  });
  const receiveLog = panel.getByRole("log", { name: "Receive", exact: true });
  const seek = panel.getByRole("textbox", {
    name: "Seek to record",
    exact: true,
  });
  const status = panel.getByRole("status");
  const scroll = [];
  const seeks = [];
  const traceScrollPosition =
    process.env.SWB_MILLION_ROWS_TRACE_SCROLL_POSITION === "1";
  async function visible(line, key) {
    try {
      await expect(
        receiveLog.getByText(lineText(line), { exact: true }),
      ).toBeInViewport();
    } catch (error) {
      await reportScrollPosition("failed", key, line);
      throw error;
    }
  }
  async function reportScrollPosition(phase, key, line) {
    try {
      const position = await receiveLog.evaluate(
        (log) => {
          const rows = log.querySelectorAll("[data-stream-row-index]");
          const viewportTop = log.getBoundingClientRect().top + log.clientTop;
          const viewportBottom = viewportTop + log.clientHeight;
          const first = rows[0];
          const last = rows[rows.length - 1];
          return {
            scrollTop: log.scrollTop,
            scrollHeight: log.scrollHeight,
            clientHeight: log.clientHeight,
            fixedPage: log.hasAttribute("data-fixed-page"),
            focused: log.ownerDocument.activeElement === log,
            mountedRows: rows.length,
            firstIndex: first?.getAttribute("data-stream-row-index"),
            lastIndex: last?.getAttribute("data-stream-row-index"),
            firstInset:
              first && first.getBoundingClientRect().top - viewportTop,
            lastInset:
              last && last.getBoundingClientRect().bottom - viewportBottom,
          };
        },
        undefined,
        { timeout: 2_000 },
      );
      console.error(
        "Replay scroll position:",
        JSON.stringify({ phase, key, line, ...position }),
      );
    } catch (error) {
      console.error(`Could not read replay scroll position (${phase}):`, error);
    }
  }
  async function scrollTo(key, line) {
    if (traceScrollPosition) await reportScrollPosition("before", key, line);
    const before = performance.now();
    await receiveLog.press(key);
    const pressed = performance.now();
    if (traceScrollPosition) await reportScrollPosition("pressed", key, line);
    await visible(line, key);
    if (traceScrollPosition) await reportScrollPosition("settled", key, line);
    const sample = {
      key,
      line,
      startedMs: before - started,
      keyPressMs: pressed - before,
      latencyMs: performance.now() - before,
    };
    scroll.push(sample);
    return sample;
  }
  async function readRange({ first, last } = {}) {
    const pattern = new RegExp(
      `^(${first ?? "\\d+"})–(${last ?? "\\d+"}) / ${fixture.records}$`,
    );
    let rangeText;
    await expect
      .poll(async () => {
        rangeText = await status.textContent();
        return rangeText;
      })
      .toMatch(pattern);
    const match = rangeText.match(pattern);
    assert.ok(match);
    const range = { first: Number(match[1]), last: Number(match[2]) };
    assert.ok(
      range.first > 0 &&
        range.last >= range.first &&
        range.last - range.first < 100,
    );
    return range;
  }
  await expect(toggle).toBeEnabled({ timeout: 20_000 });
  await toggle.click();
  const initial = await readRange({ first: 1 });
  await visible(1);
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full");
  assert.equal(
    await page.evaluate(
      () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    ),
    false,
  );
  const scrollCpuRate =
    process.env.SWB_MILLION_ROWS_SCROLL_THROTTLE === "1" ? 4 : 1;
  const scrollDiagnostics =
    scrollCpuRate > 1 ? await page.context().newCDPSession(page) : undefined;
  measuringReplayScroll = true;
  await scrollDiagnostics?.send("Emulation.setCPUThrottlingRate", {
    rate: scrollCpuRate,
  });
  await startFrameProbe(page);
  await new Promise((resolve) => setTimeout(resolve, 600));
  const idleFrames = await readFrameProbe(page);
  if (traceReplay) {
    await startReplayVisibilityProbe(receiveLog);
    await startFrameProbe(page, true);
    replayRendererActive = true;
  }
  if (process.env.SWB_MILLION_ROWS_RENDER_TRACE === "1") {
    finishReplayTrace = await startRenderingTrace(cdp, [
      "devtools.timeline",
      "blink.user_timing",
      "disabled-by-default-devtools.timeline",
      "disabled-by-default-devtools.timeline.stack",
      "disabled-by-default-v8.cpu_profiler",
    ]);
    await page.evaluate(() => performance.mark("swb-replay-scroll-start"));
  }

  stage = "scroll and locate while Host records";
  if (replayTraffic) trafficStarted = performance.now();
  reply("scroll-start");
  assert.equal((await receive("continue")).stage, "scroll");
  const tailStart = fixture.records - 63;
  for (const first of [1, Math.floor(fixture.records / 2), tailStart]) {
    let range = initial;
    if (first !== 1) {
      await seek.fill(String(first));
      const seekStart = performance.now();
      await seek.press("Enter");
      range = await readRange(
        first === tailStart ? { first, last: fixture.records } : { first },
      );
      await visible(first);
      seeks.push({ ...range, latencyMs: performance.now() - seekStart });
    }
    const { last } = range;
    for (const [key, line] of [
      ["End", last],
      ["Home", first],
      ["End", last],
      ["Home", first],
    ]) {
      await scrollTo(key, line);
    }
    assert.ok(
      (await receiveLog.locator("[data-stream-row-index]").count()) <= 100,
    );
  }
  await visible(tailStart);
  await expect(
    panel.getByRole("button", { name: "Next archive page" }),
  ).toBeDisabled();
  await panel.getByRole("button", { name: "Previous archive page" }).click();
  const previous = await readRange({ last: tailStart - 1 });
  await visible(previous.first);
  stage = "keep the view scrolling through a verified durable write";
  const firstVisible = await scrollTo("End", previous.last);
  if (replayRendererActive) {
    replayRendererActive = false;
    await reportReplayRenderer(page);
  }
  await startFrameProbe(page);
  reply("scroll-probe-ready", { firstVisible });
  let verified = false;
  const proof = receive("scroll-proof-complete").then(() => {
    verified = true;
  });
  let probeSamples = 1;
  while (!verified) {
    await scrollTo("Home", previous.first);
    await scrollTo("End", previous.last);
    probeSamples += 2;
  }
  await proof;
  const combinedScrollFrames = await readFrameProbe(page);
  const lastVisible = await scrollTo("Home", previous.first);
  if (finishReplayTrace) await saveReplayTrace();
  if (traceReplay || replayTraffic) reportReplayWire();
  trafficStarted = undefined;
  measuringReplayScroll = false;
  await scrollDiagnostics?.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await scrollDiagnostics?.detach();
  reply("scroll-done", {
    scroll,
    seeks,
    firstPage: initial,
    previous,
    lastVisible,
    probeSamples: probeSamples + 1,
  });

  stage = "find original byte ranges while Host records";
  reply("search-start");
  assert.equal((await receive("continue")).stage, "search");
  const searches = [];
  for (const line of [17, 97, 313, 487, fixture.records - 9]) {
    await panel.getByRole("button", { name: "Search recording" }).click();
    const dialog = page.getByRole("dialog", { name: "Search recording" });
    const query = lineText(line);
    await dialog.getByRole("textbox", { name: "Search content" }).fill(query);
    const before = performance.now();
    searchTiming = { started: before, pending: new Map(), pages: [] };
    await dialog.getByRole("button", { name: "Start search" }).click();
    const jump = dialog.getByRole("button", { name: "Go to record" });
    await expect(jump).toBeVisible({ timeout: 28 * 60_000 });
    const searchMs = performance.now() - before;
    const pages = searchTiming.pages;
    assert.equal(searchTiming.pending.size, 0, "Pending replay search pages");
    assert.ok(pages.length, "No Raw replay search page was observed");
    assert.ok(pages.every(({ page }, index) => page === index + 1));
    assert.ok(pages.at(-1).scannedRecords >= line);
    searchTiming = undefined;
    const start = (line - 1) * fixture.lineBytes;
    const end = start + query.length;
    await expect(
      dialog.getByText(`Record ${line} · bytes [${start}, ${end})`, {
        exact: true,
      }),
    ).toBeVisible();
    await jump.click();
    await expect(dialog).toBeHidden();
    await expect(status).toContainText(`Located record ${line}`);
    await visible(line);
    searches.push({ line, start, end, latencyMs: searchMs, pages });
  }
  reply("search-done", { searches });
  await receive("finish");

  let replayRange;
  if (process.env.SWB_REPLAY_RANGE_PILOT === "1") {
    stage = "plot a fixed-frame range from the real Host archive";
    const count = Math.min(512, fixture.records);
    await seek.fill("1");
    await seek.press("Enter");
    await readRange({ first: 1 });
    await panel
      .getByRole("button", { name: "Replay field chart", exact: true })
      .click();
    const chart = page.getByRole("dialog", { name: "Replay field chart" });
    await chart
      .getByRole("textbox", { name: "First frame byte offset" })
      .fill("0");
    await chart
      .getByRole("textbox", { name: "Frame length (bytes)" })
      .fill(String(fixture.lineBytes));
    await chart
      .getByRole("button", { name: "Scan frames", exact: true })
      .click();
    await chart.getByRole("textbox", { name: "Field definition" }).fill(
      JSON.stringify({
        version: "1",
        byteLength: fixture.lineBytes,
        fields: [
          {
            id: "sample",
            kind: "integer",
            byteOffset: 6,
            width: 4,
            order: "big",
          },
        ],
      }),
    );
    await chart.getByText("Field chart", { exact: true }).click();
    await chart
      .getByRole("button", { name: "Plot fields", exact: true })
      .click();
    await chart.getByText("Recording range", { exact: true }).click();
    const plot = chart
      .locator("details")
      .filter({
        has: page.getByRole("button", {
          name: "Plot recording range",
          exact: true,
        }),
      })
      .last();
    await plot
      .getByRole("textbox", { name: /Frame count/ })
      .fill(String(count));
    const plotStart = performance.now();
    await plot
      .getByRole("button", { name: "Plot recording range", exact: true })
      .click();
    await expect(plot.getByRole("status")).toHaveText(
      `${count} valid points / ${count} positions`,
    );
    const decodeMs = performance.now() - plotStart;
    await plot.getByRole("slider", { name: "Frame cursor" }).press("End");
    const start = (count - 1) * fixture.lineBytes;
    const end = count * fixture.lineBytes;
    const value = Buffer.from(lineText(count), "ascii")
      .readUInt32BE(6)
      .toLocaleString("en-US");
    await expect(
      plot.getByText(`Frame ${count} · sample · ${value}`, { exact: true }),
    ).toBeVisible();
    await expect(
      plot.getByText(`Record ${count} · Bytes [${start}, ${end})`, {
        exact: true,
      }),
    ).toBeVisible();
    await plot.screenshot({ path: join(output, "replay-range-chart.png") });
    replayRange = { count, decodeMs, lastRecord: count, start, end };
  }

  clearInterval(sampler);
  await samplePending;
  if (sampleError) throw sampleError;
  assert.ok(rss.length > 1, "Expected multiple Chromium RSS samples");
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify(
      {
        viewport: { width: 1240, height: 760 },
        browser: browser.version(),
        archiveMode: fixture.archiveMode,
        live,
        liveRetention,
        scroll,
        rendering: {
          motion: "full",
          scrollCpuRate,
          idleFrames,
          combinedScrollFrames,
        },
        seeks,
        searches,
        replayRange,
        rss,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
  reply("closed");
} catch (error) {
  console.error(`Million-row browser failed during ${stage}`);
  await saveReplayTrace().catch((error) => {
    console.error("Could not save replay rendering trace:", error);
  });
  if (replayRendererActive) await reportReplayRenderer(page);
  if (page && stage !== "pairing") {
    const titles = await page
      .getByRole("dialog")
      .getByRole("heading")
      .allTextContents();
    console.error("Active tool dialogs:", titles);
  }
  throw error;
} finally {
  clearInterval(sampler);
  input.close();
  await browser.close();
}
