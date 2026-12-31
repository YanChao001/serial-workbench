import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";
import { stopMonitor } from "./browser/stop-monitor.ts";

const [outputPath, scenario = "terminal", mode = "locale", ...extra] =
  process.argv.slice(2);
assert.ok(
  outputPath &&
    extra.length === 0 &&
    ["terminal", "chart"].includes(scenario) &&
    ["locale", "legacy"].includes(mode),
  "Usage: paired-browser-terminal.mjs <evidence directory> [terminal|chart] [locale|legacy]",
);
const chart = scenario === "chart";
const packageName = chart ? "Serial Workbench Chart" : "Serial Monitor";
const sampleAction = "swb.reference.chart.sample";
const launchAction = chart ? sampleAction : "swb.reference.terminal.open";
const output = resolve(outputPath);
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const commands = input[Symbol.asyncIterator]();
const next = async () => {
  const line = await commands.next();
  assert.ok(!line.done, "Host fixture closed its private input");
  return line.value;
};
const fixture = JSON.parse(await next());
assert.match(fixture.url, /^http:\/\/127\.0\.0\.1:\d+$/);
const expectCommand = async (expected) => {
  assert.equal(await next(), expected, "Host fixture stage did not finish");
};
const wait = { timeout: 30_000 };
const subscriptions = new Map();
const batches = new Map();
const rawOwners = new Map();
const closedSockets = new Set();
const workbenchReads = [];
const samplingCalls = [];
const derivedReads = [];
const derivedRequests = [];
let socketNumber = 0;
const terminal = {
  mode,
  archiveSha256: fixture.archiveSha256,
  target: fixture.target,
  instanceEpoch: fixture.instanceEpoch,
  stages: [],
  subscriptions: [],
  sendRequests: 0,
  sharedSettingsWrites: 0,
  cleanups: [],
  phase: "launch-chromium",
  diagnostics: {
    browser: [],
    frameStatuses: [],
    launchRequests: 0,
    launchAdmitted: 0,
    assetRequests: 0,
    assetReplies: 0,
    rawBatches: 0,
    derivedPages: 0,
    rpcErrors: {},
  },
};
const receivedArchives = new Set();
const framePath = "/browser-plugin-frame";
let browser;
let page;

function sanitized(message) {
  return message
    .replaceAll(fixture.pairingCode, "[redacted]")
    .replace(/(?<![\w-])[A-Za-z0-9_-]{43}(?![\w-])/g, "[redacted]");
}

function rememberBrowserError(kind, message) {
  const messages = terminal.diagnostics.browser;
  if (messages.length === 16) messages.shift();
  messages.push({ kind, message: sanitized(message).slice(0, 400) });
}

function sameSource(source) {
  return (
    source.hostId === fixture.target.hostId &&
    source.instanceEpoch === fixture.instanceEpoch &&
    source.sessionId === fixture.target.sessionId &&
    source.sessionEpoch === fixture.target.sessionEpoch
  );
}

function capabilityKey(token) {
  // Correlate connections without keeping or publishing the wire credentials.
  return createHash("sha256").update(token).digest("hex");
}

function observeWire(socket) {
  const observed = { id: ++socketNumber, control: undefined, closed: false };
  const assets = new Set();
  const details = new Set();
  const launches = new Set();
  const derived = new Map();
  const subscribing = new Set();
  const credits = new Map();
  const closing = new Map();
  const ended = new Set();
  const closeAcks = new Set();
  observed.creditPositions = new Map();
  observed.ended = ended;
  observed.closeAcks = closeAcks;
  socket.on("close", () => {
    observed.closed = true;
    closedSockets.add(observed.id);
  });
  socket.on("framesent", ({ payload }) => {
    if (typeof payload !== "string") return;
    const { requestId, channel, body } = JSON.parse(payload);
    if (channel === "raw" && body.type === "rawAttach") {
      const key = capabilityKey(body.token);
      observed.control = rawOwners.get(key);
      rawOwners.delete(key);
    }
    const request = body.request;
    if (!request) return;
    if (request.params?.actionId === "session.tx") terminal.sendRequests++;
    if (
      request.method === "action.invoke" &&
      request.params.actionId === "settings.save"
    )
      terminal.sharedSettingsWrites++;
    if (
      channel === "control" &&
      request.method === "action.invoke" &&
      request.params.actionId === launchAction
    ) {
      terminal.diagnostics.launchRequests++;
      launches.add(requestId);
      if (chart) {
        samplingCalls.push({
          target: request.params.target,
          executionMode: request.params.executionMode,
        });
      }
    } else if (
      chart &&
      channel === "raw" &&
      request.method === "action.query" &&
      request.params.actionId === "stream.derivedRead"
    ) {
      const read = {
        socket: observed,
        target: request.params.target,
        params: request.params.params,
      };
      derived.set(requestId, read);
      derivedRequests.push(read);
    } else if (request.params?.actionId === "node.views.assetRead") {
      assets.add(requestId);
      terminal.diagnostics.assetRequests++;
    } else if (
      channel === "control" &&
      request.params?.actionId === "node.packages.detailsRead"
    ) {
      details.add(requestId);
    } else if (channel === "raw" && request.method === "stream.subscribe") {
      subscribing.add(requestId);
    } else if (
      channel === "raw" &&
      request.params?.actionId === "stream.credit"
    ) {
      credits.set(requestId, request.params.params);
    } else if (channel === "raw" && request.method === "subscription.close") {
      closing.set(requestId, request.params.params.subscriptionId);
    }
  });
  socket.on("framereceived", ({ payload }) => {
    if (typeof payload !== "string") return;
    const { requestId, channel, body } = JSON.parse(payload);
    const code = body.reply?.error?.code ?? body.error?.code;
    if (typeof code === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(code)) {
      const errors = terminal.diagnostics.rpcErrors;
      errors[code] = (errors[code] ?? 0) + 1;
    }
    if (channel === "control" && body.type === "authenticated") {
      rawOwners.set(capabilityKey(body.rawAttachToken), observed.id);
    }
    if (details.delete(requestId) && body.reply?.ok) {
      workbenchReads.push(observed);
    }
    if (assets.delete(requestId) && body.reply?.ok) {
      const result = body.reply.result;
      if (result.kind === "node_view_asset") {
        terminal.diagnostics.assetReplies++;
        receivedArchives.add(result.value.archiveSha256);
      }
    }
    if (launches.delete(requestId) && body.reply?.ok) {
      const operationId = body.reply.result.operation?.operationId;
      if (operationId) terminal.diagnostics.launchAdmitted++;
      if (chart && operationId && !terminal.operationId) {
        terminal.operationId = operationId;
        announce("CHART_STARTED " + operationId);
      }
    }
    if (channel !== "raw") return;
    const read = derived.get(requestId);
    if (read && body.reply) {
      derived.delete(requestId);
      const result = body.reply.result;
      if (body.reply.ok && result.kind === "stream_derived_read") {
        terminal.diagnostics.derivedPages++;
        if (result.value.samples.length > 0) {
          derivedReads.push({ ...read, socket: observed, page: result.value });
        }
      }
    }
    if (subscribing.delete(requestId) && body.reply?.ok) {
      const result = body.reply.result;
      const subscriptionId =
        result.subscriptionId ??
        (result.kind === "subscription" || result.kind === "stream_subscribe"
          ? result.value.subscriptionId
          : undefined);
      if (subscriptionId) subscriptions.set(subscriptionId, observed);
    }
    const credit = credits.get(requestId);
    if (credit && body.reply) {
      credits.delete(requestId);
      const reply = body.reply.result;
      if (body.reply.ok && reply.kind === "stream_credit") {
        const position = reply.value.ackCursor.position;
        assert.equal(position, credit.ackCursor.position);
        observed.creditPositions.set(credit.subscriptionId, position);
      }
    }
    const closingId = closing.get(requestId);
    if (closingId && body.reply) {
      closing.delete(requestId);
      if (body.reply.ok) closeAcks.add(closingId);
    }
    if (body.type === "subscriptionEnded") ended.add(body.subscriptionId);
    if (body.type !== "rawBatch") return;
    terminal.diagnostics.rawBatches++;
    const { subscriptionId, items } = body.batch;
    for (const item of items) {
      if (item.kind !== "source" || item.event.kind !== "rx") continue;
      const { event } = item;
      if (!sameSource(event)) continue;
      const existing = batches.get(subscriptionId);
      if (existing && existing.socket !== observed) continue;
      const previous = existing?.bytes ?? Buffer.alloc(0);
      const rx = Buffer.concat([
        previous,
        Buffer.from(event.payload.bytesBase64, "base64"),
      ]);
      // Only the fixture's short markers are needed to match a reader.
      batches.set(subscriptionId, {
        socket: observed,
        bytes: rx.subarray(Math.max(0, rx.length - 4096)),
        position: body.batch.cursor.position,
      });
    }
  });
}

function readerFor(marker, existing, workbench) {
  const found = [...batches].find(([id, { bytes, socket }]) => {
    return (
      !existing.has(id) &&
      subscriptions.get(id) === socket &&
      socket.control !== undefined &&
      socket.control !== workbench.id &&
      bytes.includes(marker)
    );
  });
  return found ? { id: found[0], socket: found[1].socket } : undefined;
}

function cleanupKind({ id, socket }) {
  if (socket.closeAcks.has(id)) return "subscription-close-ack";
  if (socket.ended.has(id)) return "subscription-ended";
  if (socket.closed) return "raw-socket-closed";
}

async function verifyCleanup(reader) {
  await expect.poll(() => Boolean(cleanupKind(reader)), wait).toBe(true);
  terminal.cleanups.push({
    subscriptionId: reader.id,
    rawSocket: reader.socket.id,
    controlSocket: reader.socket.control,
    kind: cleanupKind(reader),
  });
}

function chartReader(firstPage, expected, workbench) {
  const reads = derivedReads.slice(firstPage);
  const socket = reads[0]?.socket;
  assert.ok(socket && socket.control !== undefined);
  assert.notEqual(socket.control, workbench.id);
  assert.deepEqual(samplingCalls, [
    { target: fixture.target, executionMode: "independent" },
  ]);
  const samples = [];
  for (const read of reads) {
    assert.equal(read.socket, socket, "Chart read moved to another Raw socket");
    assert.deepEqual(read.target, fixture.target);
    assert.equal(read.params.operationId, terminal.operationId);
    assert.equal(read.params.after, String(samples.length));
    assert.equal(read.page.operationId, terminal.operationId);
    assert.equal(read.page.instanceEpoch, fixture.instanceEpoch);
    for (const sample of read.page.samples) {
      assert.equal(sample.position, String(samples.length + 1));
      assert.equal(sample.provenance.parserId, sampleAction);
      assert.equal(sample.provenance.unit, "V");
      assert.deepEqual(sample.provenance.quality, ["complete", "transformed"]);
      const [source] = sample.provenance.sources;
      assert.equal(sample.provenance.sources.length, 1);
      assert.equal(source.hostId, fixture.target.hostId);
      assert.equal(source.sessionId, fixture.target.sessionId);
      assert.equal(source.sessionEpoch, fixture.target.sessionEpoch);
      assert.equal(source.direction, "rx");
      samples.push(sample);
    }
    assert.equal(read.page.nextPosition, String(samples.length));
  }
  assert.deepEqual(
    samples.map((sample) => sample.value),
    expected,
  );
  return { socket, samples };
}

async function verifyViewCleanup(reader) {
  if (!chart) {
    await verifyCleanup(reader);
    return;
  }
  const { socket } = reader;
  await expect.poll(() => socket.closed, wait).toBe(true);
  terminal.cleanups.push({
    operationId: terminal.operationId,
    rawSocket: socket.id,
    controlSocket: socket.control,
    kind: "raw-socket-closed",
  });
}

function announce(stage) {
  terminal.stages.push(stage);
  process.stdout.write(stage + "\n");
}

try {
  browser = await chromium.launch({ headless: true });
  page = await browser.newPage({
    locale: "en-US",
    viewport: { width: 1200, height: 800 },
  });
  page.on("websocket", observeWire);
  page.on("console", (message) => {
    const kind = message.type();
    if (kind === "error" || kind === "warning")
      rememberBrowserError(kind, message.text());
  });
  page.on("pageerror", (error) =>
    rememberBrowserError("pageerror", error.message),
  );
  const policies = [];
  page.on("response", (response) => {
    if (new URL(response.url()).pathname === framePath) {
      policies.push(response.headers()["content-security-policy"]);
      terminal.diagnostics.frameStatuses.push(response.status());
    }
  });

  terminal.phase = "load-workbench";
  const workbench = await page.goto(fixture.url);
  assert.ok(workbench?.ok(), "The real Host did not serve the browser app");
  assert.match(
    workbench.headers()["content-security-policy"],
    /frame-src[^;]+\/browser-plugin-frame/,
  );
  terminal.phase = "pair";
  const pairingCode = page.getByLabel(/^(Pairing code|配对码)$/);
  await pairingCode.fill(fixture.pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairingCode).toHaveCount(0, wait);
  terminal.phase = "prepare-session-draft";
  const device = page.getByRole("combobox", {
    name: /^(Choose device|选择设备)$/,
  });
  await device.click();
  await page.getByRole("option", { name: "virtual:echo", exact: true }).click();
  const tab = page.getByRole("tab", { name: "virtual:echo", exact: true });
  const attach = page.getByRole("button", {
    name: /^(Open|打开) virtual:echo$/,
  });
  await attach.or(tab).first().waitFor();
  if (await attach.isVisible()) await attach.click();
  await expect(tab).toHaveAttribute("aria-selected", "true", wait);
  const draft = page.getByRole("textbox", { name: /^(Send draft|发送草稿)$/ });
  const unsent = `AT+${scenario}\n保留草稿`;
  await draft.fill(unsent);
  await expect(draft).toHaveValue(unsent, wait);

  terminal.phase = "open-plugin-catalog";
  await page.getByRole("link", { name: /^(Plugins|插件)$/ }).click();
  await expect(page).toHaveURL(/#\/plugins$/, wait);
  await expect(
    page.getByRole("button", { name: /^(Install plugin|安装插件)$/ }),
  ).toHaveCount(0, wait);
  const installedPackage = page.getByRole("button", {
    name: new RegExp(packageName),
  });
  await installedPackage.click();

  const open = page.getByRole("button", { name: /^(Open plugin|打开插件)$/ });
  const languageLabel = /^(Language|语言)$/;
  const namedDialogs = page.getByRole("dialog", {
    name: packageName,
    exact: true,
  });
  const dialog = namedDialogs.filter({
    has: page.getByRole("combobox", { name: languageLabel }),
  });
  const iframe = dialog.locator('iframe[title="' + packageName + '"]');
  const frame = dialog.frameLocator("iframe");
  const pageLanguage = page.locator("html");
  const language = dialog.getByRole("combobox", { name: languageLabel });
  const selectLanguage = async (locale) => {
    await expect(language).toBeDisabled(wait);
    announce("SET_LOCALE " + locale);
    await expect(pageLanguage).toHaveAttribute("lang", locale, wait);
  };
  const text = frame.getByLabel(/^(Serial data|串口数据)$/);
  const samplesToggle = frame.locator("summary#samples");
  const statisticsToggle = frame.locator("summary#statistics-label");
  const checkChart = async (values) => {
    await expect(
      frame.getByRole("img", {
        name: /^(Voltage by sample position|按序号显示电压)$/,
      }),
    ).toBeVisible(wait);
    if (
      !(await samplesToggle.evaluate((summary) => summary.parentElement.open))
    )
      await samplesToggle.click();
    const rows = frame.locator("#values tr");
    await expect(rows).toHaveCount(values.length, wait);
    for (const [index, value] of values.entries()) {
      const row = rows.nth(index);
      await expect(row).toBeVisible(wait);
      await expect(row.getByRole("cell")).toHaveText(
        [String(index + 1), String(value)],
        wait,
      );
    }
    if (mode !== "legacy") {
      if (
        !(await statisticsToggle.evaluate(
          (summary) => summary.parentElement.open,
        ))
      )
        await statisticsToggle.click();
      const statistics = frame.locator("#statistics");
      const mean = new Intl.NumberFormat("en", {
        maximumSignificantDigits: 8,
      }).format(values.reduce((sum, value) => sum + value, 0) / values.length);
      const missing = `0 / ${values.length} (0%)`;
      await expect(
        statistics
          .getByText(/^(Mean|均值)$/)
          .locator("..")
          .getByRole("definition"),
      ).toHaveText(`${mean} V`, wait);
      await expect(statistics.getByText(missing, { exact: true })).toBeVisible(
        wait,
      );
      (terminal.statistics ??= []).push({
        samples: values.length,
        mean,
        missing,
      });
    }
  };
  const checkDisplay = async (marker) => {
    await expect(text).toBeVisible(wait);
    await expect
      .poll(async () => {
        // TX also displays the payload, with a prefix. Match a complete RX line.
        return (await text.textContent()).split("\n").includes(marker.trim());
      }, wait)
      .toBe(true);
  };

  // Wait for the details dialog itself to settle before targeting its button.
  // A click that already reached the Host must never be repeated on timeout.
  const openFromDetails = async () => {
    await expect(namedDialogs).toHaveCount(1, wait);
    await expect(open).toBeEnabled(wait);
    await namedDialogs.evaluate(async (element) => {
      await document.fonts.ready;
      await Promise.allSettled(
        element.getAnimations().map((animation) => animation.finished),
      );
    });
    await open.click();
  };
  await expect(open).toBeEnabled(wait);
  const workbenchSocket = workbenchReads.at(-1);
  assert.ok(
    workbenchSocket && !workbenchSocket.closed,
    "Missing original workbench Control read",
  );
  terminal.phase = "open-first-view";
  const observeChartAck = async (reader, position) => {
    await expect
      .poll(
        () =>
          derivedRequests.some(
            ({ socket, params }) =>
              socket === reader.socket &&
              params.operationId === terminal.operationId &&
              params.after === position,
          ),
        wait,
      )
      .toBe(true);
    (terminal.acknowledgedPositions ??= []).push(position);
  };

  const earlier = new Set(subscriptions.keys());
  const openingLocale = await pageLanguage.getAttribute("lang");
  assert.ok(openingLocale === "en" || openingLocale === "zh-CN");
  const loadingLocale = openingLocale === "en" ? "zh-CN" : "en";
  const frameResponse = Promise.withResolvers();
  let heldFrame = false;
  await page.route(
    `**${framePath}`,
    async (route) => {
      heldFrame = true;
      await frameResponse.promise;
      await route.continue();
    },
    { times: 1 },
  );
  let originalUrl;
  try {
    await openFromDetails();
    await expect(dialog).toBeVisible(wait);
    assert.equal(terminal.diagnostics.launchRequests, 1);
    assert.equal(terminal.diagnostics.launchAdmitted, 1);
    await expect.poll(() => heldFrame, wait).toBe(true);
    originalUrl = await iframe.getAttribute("src");
    assert.ok(originalUrl?.includes(`.${openingLocale}.`));
    terminal.phase = "change-language-before-frame-load";
    await selectLanguage(loadingLocale);
    assert.equal(policies.length, 0);
  } finally {
    frameResponse.resolve();
  }
  if (chart) {
    await expectCommand("FIRST_SAMPLE_WRITTEN");
    await checkChart([1.25]);
  } else {
    await checkDisplay(fixture.first);
  }
  const initialViewLocale = mode === "legacy" ? openingLocale : loadingLocale;
  await expect(frame.locator("html")).toHaveAttribute(
    "lang",
    initialViewLocale,
    wait,
  );
  await expect(iframe).toHaveAttribute("src", originalUrl, wait);
  assert.equal(policies.length, 1);
  terminal.localeDuringLoad = {
    opening: openingLocale,
    workbench: loadingLocale,
    view: initialViewLocale,
  };
  await expect(iframe).toHaveAttribute("sandbox", "allow-scripts");
  const isolation = await frame.locator("html").evaluate(() => {
    let parentDocument = false;
    try {
      parentDocument = Boolean(window.parent.document);
    } catch {
      // An opaque origin must not see the parent document.
    }
    return {
      origin: window.origin,
      parentDocument,
      tauri: typeof window.__TAURI_INTERNALS__,
      node: typeof window.require,
      process: typeof window.process,
    };
  });
  assert.deepEqual(isolation, {
    origin: "null",
    parentDocument: false,
    tauri: "undefined",
    node: "undefined",
    process: "undefined",
  });
  terminal.isolation = isolation;
  assert.ok(policies.length > 0);
  for (const policy of policies) {
    assert.match(policy, /sandbox allow-scripts(?:;|$)/);
    assert.match(policy, /default-src 'none'(?:;|$)/);
    assert.match(policy, /connect-src 'none'(?:;|$)/);
  }
  assert.deepEqual([...receivedArchives], [fixture.archiveSha256]);

  const firstReader = chart
    ? chartReader(0, [1.25], workbenchSocket)
    : readerFor(fixture.first, earlier, workbenchSocket);
  assert.ok(firstReader, "No dedicated scoped Raw reader delivered the input");
  if (chart) {
    await observeChartAck(firstReader, "1");
  } else terminal.subscriptions.push(firstReader.id);
  terminal.phase = "change-open-view-language";
  const frameRequestCount = policies.length;
  for (const locale of [openingLocale, loadingLocale]) {
    await selectLanguage(locale);
    const viewLocale = mode === "legacy" ? openingLocale : locale;
    await expect(frame.locator("html")).toHaveAttribute(
      "lang",
      viewLocale,
      wait,
    );
    await expect(iframe).toHaveAttribute("src", originalUrl, wait);
    if (chart) {
      await expect(
        frame.getByRole("heading", {
          name: viewLocale === "zh-CN" ? "电压曲线" : "Voltage trace",
        }),
      ).toBeVisible(wait);
      await expect(
        frame.locator("#values tr").first().getByRole("cell"),
      ).toHaveText(["1", "1.25"], wait);
      if (mode !== "legacy")
        await expect(statisticsToggle).toHaveText(
          viewLocale === "zh-CN" ? "统计" : "Statistics",
          wait,
        );
    } else {
      await expect(
        frame.getByLabel(viewLocale === "zh-CN" ? "串口数据" : "Serial data"),
      ).toContainText(fixture.first.trim(), wait);
    }
    (terminal.localeChanges ??= []).push(viewLocale);
  }
  assert.equal(policies.length, frameRequestCount);
  assert.equal(firstReader.socket.closed, false);
  announce("LOCALE_CHANGED");
  await expectCommand("POST_LOCALE_DATA_WRITTEN");
  if (chart) {
    await checkChart([1.25, -2]);
    await observeChartAck(firstReader, "2");
    terminal.liveSamples = chartReader(0, [1.25, -2], workbenchSocket).samples;
  } else {
    await checkDisplay(fixture.afterLocale);
    const batch = batches.get(firstReader.id);
    assert.ok(
      batch?.socket === firstReader.socket &&
        batch.bytes.includes(fixture.afterLocale),
    );
    await expect
      .poll(() => {
        const confirmed = firstReader.socket.creditPositions.get(
          firstReader.id,
        );
        return (
          confirmed !== undefined && BigInt(confirmed) >= BigInt(batch.position)
        );
      }, wait)
      .toBe(true);
    terminal.postLocalePosition = batch.position;
  }
  const closeView = async (fromFrame) => {
    if (fromFrame) {
      await fromFrame.focus();
      await expect(fromFrame).toBeFocused(wait);
      await page.keyboard.press("Escape");
    } else {
      await dialog.getByRole("button", { name: /^(Close|关闭)$/ }).click();
    }
    await expect(dialog).toHaveCount(0, wait);
    await expect(open).toBeFocused(wait);
    if (fromFrame) terminal.escapeFocusReturned = true;
  };
  const checkStop = !chart && mode !== "legacy";
  let activeReader = firstReader;
  if (checkStop) {
    terminal.phase = "stop-reader-with-view-open";
    const checkRetained = await stopMonitor(frame, loadingLocale);
    const { socket } = firstReader;
    await expect
      .poll(() => socket.closed && closedSockets.has(socket.control), wait)
      .toBe(true);
    await verifyViewCleanup(firstReader);
    assert.equal(workbenchSocket.closed, false);
    announce("READER_STOPPED");
    await expectCommand("STOPPED_MARKER_WRITTEN");
    await checkRetained();
    await expect(iframe).toHaveAttribute("src", originalUrl, wait);
    assert.equal(policies.length, frameRequestCount);
    assert.equal(workbenchSocket.closed, false);
    await closeView(text);
    terminal.phase = "reopen-after-reader-stop";
    const beforeResume = new Set(subscriptions.keys());
    await openFromDetails();
    await checkDisplay(fixture.whileStopped);
    activeReader = readerFor(
      fixture.whileStopped,
      beforeResume,
      workbenchSocket,
    );
    assert.ok(activeReader, "Missing fresh reader after stop");
    assert.notEqual(activeReader.socket.control, socket.control);
    assert.notEqual(activeReader.socket.id, socket.id);
    terminal.subscriptions.push(activeReader.id);
    terminal.stoppedReader = {
      resumedBy: activeReader.id,
      rawSocket: socket.id,
      controlSocket: socket.control,
      workbenchSocket: workbenchSocket.id,
      retained: true,
    };
  }
  terminal.phase = "close-active-view";
  await closeView(chart ? samplesToggle : undefined);
  await verifyViewCleanup(activeReader);
  if (chart) {
    announce("VIEW_CLOSED");
    await expectCommand("CHART_COMPLETED");
  }
  terminal.phase = "read-workbench-after-close";
  async function reopenDetails(revoked) {
    await expect(namedDialogs).toHaveCount(1, wait);
    await namedDialogs.getByRole("button", { name: /^(Close|关闭)$/ }).click();
    await expect(namedDialogs).toHaveCount(0, wait);
    if (revoked)
      await expect(installedPackage).toContainText(
        /Needs your approval|等待授权/,
        wait,
      );
    if (!revoked) {
      terminal.phase = "verify-session-after-close";
      await page
        .getByRole("link", { name: /^(Send & Receive|收发调试)$/ })
        .click();
      await expect(tab).toHaveAttribute("aria-selected", "true", wait);
      await expect(draft).toHaveValue(unsent, wait);
      terminal.draftPreserved = true;
      await page.getByRole("link", { name: /^(Plugins|插件)$/ }).click();
    }
    const before = workbenchReads.length;
    await installedPackage.click();
    await expect(namedDialogs).toHaveCount(1, wait);
    await expect
      .poll(
        () =>
          !workbenchSocket.closed &&
          workbenchReads.slice(before).includes(workbenchSocket),
        wait,
      )
      .toBe(true);
    if (revoked) await expect(open).toHaveCount(0, wait);
    else await expect(open).toBeEnabled(wait);
    return {
      actionId: "node.packages.detailsRead",
      controlSocket: workbenchSocket.id,
    };
  }
  terminal.workbenchAfterClose = await reopenDetails(false);
  if (!chart) {
    announce("VIEW_CLOSED");
    await expectCommand("SECOND_MARKER_WRITTEN");
  }

  terminal.phase = "reopen-view";
  const beforeReopen = new Set(subscriptions.keys());
  const beforeChartReopen = derivedReads.length;
  await openFromDetails();
  if (chart) {
    await checkChart([1.25, -2, 3.5]);
  } else {
    await checkDisplay(fixture.first);
    if (checkStop) await checkDisplay(fixture.whileStopped);
    await checkDisplay(fixture.second);
  }
  const secondReader = chart
    ? chartReader(beforeChartReopen, [1.25, -2, 3.5], workbenchSocket)
    : readerFor(fixture.second, beforeReopen, workbenchSocket);
  assert.ok(secondReader, "Reopen did not use a fresh scoped Raw reader");
  assert.notEqual(secondReader.socket.id, activeReader.socket.id);
  assert.notEqual(secondReader.socket.control, activeReader.socket.control);
  if (chart) {
    await observeChartAck(secondReader, "3");
    terminal.retainedSamples = secondReader.samples;
  } else {
    if (checkStop) {
      const rx = batches.get(secondReader.id).bytes;
      terminal.stoppedReader.replayedRxBase64 = rx.toString("base64");
      terminal.stoppedReader.replayedBy = secondReader.id;
    }
    terminal.subscriptions.push(secondReader.id);
  }
  announce("VIEW_REOPENED");
  terminal.phase = "observe-execution-trust-revoke";
  await expectCommand("EXECUTION_TRUST_REVOKED");
  await expect(iframe).toHaveCount(0, wait);
  await verifyViewCleanup(secondReader);
  await expect(dialog).toHaveCount(0, wait);
  await expect(open).toHaveCount(0, wait);
  terminal.phase = "read-workbench-after-revoke";
  terminal.workbenchAfterRevoke = await reopenDetails(true);
  assert.equal(terminal.sendRequests, 0);
  assert.equal(terminal.sharedSettingsWrites, 0);
  announce("VIEW_RETIRED");
  terminal.phase = "done";
} catch (error) {
  const detail =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
  terminal.error = sanitized(detail);
  if (page && !page.isClosed()) {
    const content = await page
      .locator("main")
      .innerText({ timeout: 1_000 })
      .catch(() => "");
    terminal.diagnostics.dialogs = await page
      .getByRole("dialog")
      .count()
      .catch(() => null);
    terminal.diagnostics.route = new URL(page.url()).hash;
    terminal.diagnostics.content = sanitized(content).slice(0, 900);
  }
  process.stderr.write(
    "[paired-browser-" +
      scenario +
      "] " +
      terminal.phase +
      "\n" +
      terminal.error +
      "\n",
  );
  process.exitCode = 1;
} finally {
  input.close();
  process.stdin.pause();
  await browser?.close();
  await writeFile(
    join(output, "browser-" + scenario + "-receipt.json"),
    JSON.stringify(
      { ...terminal, archiveReceipts: [...receivedArchives] },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
}
