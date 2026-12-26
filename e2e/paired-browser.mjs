import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout } from "node:timers/promises";
import { promisify } from "node:util";
import { chromium, expect } from "@playwright/test";
import {
  readHostStartupHandoff,
  spawnHostWithHandoff,
} from "./host-startup-handoff.mjs";
import { startMcpFixture } from "./mcp-fixture.mjs";
import { checkPairedSettings } from "./paired-settings-access.mjs";
import { checkPairedColors } from "./paired-colors.mjs";
import { checkManualRecording } from "./paired-manual-recording.mjs";
import { checkMultiportBroadcast } from "./paired-multiport-broadcast.mjs";
import { checkRuleCommand } from "./paired-rule-evidence.mjs";
import { sessionScopes } from "./session-scopes.mjs";

const settingsOnly = process.argv.at(-1) === "--settings-access";
const fut08Only = process.argv.at(-1) === "--fut-08";
const withRecording = process.argv.at(-1) === "--manual-recording";
const [hostPath, cliPath, assetsPath, outputPath, mcpPath] = process.argv.slice(
  2,
  settingsOnly || fut08Only || withRecording ? -1 : undefined,
);
assert.ok(
  hostPath && cliPath && assetsPath && outputPath,
  "Usage: node e2e/paired-browser.mjs <Host> <CLI> <workbench assets> <evidence> [MCP] [--fut-08 | --manual-recording | --settings-access]",
);
const hostExecutable = resolve(hostPath);
const output = resolve(outputPath);
await mkdir(output, { recursive: true });
const temporary = await realpath(tmpdir());
const root = await mkdtemp(join(temporary, "swb-browser-"));
const profile = join(root, "profile");
const cli = async (...args) => {
  const { stdout } = await promisify(execFile)(
    resolve(cliPath),
    ["--profile", profile, ...args, "--json"],
    {
      env: { ...process.env, SWB_DEV_EXPECTED_HOST_EXECUTABLE: hostExecutable },
      windowsHide: true,
      timeout: 15_000,
    },
  );
  const value = JSON.parse(stdout);
  assert.notEqual(value.ok, false, value.error?.code);
  return value;
};
async function requireSucceeded(operation) {
  if (operation.state === "succeeded") return;
  await expect
    .poll(async () => {
      const current = (await cli("operation", "get", operation.operationId))
        .result.operation;
      return current.state;
    })
    .toBe("succeeded");
}

let startup;
let startupStderr = "";
let browser;
let page;
let result;
let pairingCode;
let stage = "host-start";
const assistants = [];
const publicStartupErrors = new Set([
  "INVALID_ARGUMENT",
  "STORAGE_UNAVAILABLE",
  "PERMISSION_DENIED",
  "UNAUTHENTICATED",
  "LIMIT_EXCEEDED",
  "HOST_BUSY",
  "HOST_START_FAILED",
  "NODE_RUNTIME_UNAVAILABLE",
]);

async function startAssistant(clientId) {
  const assistant = await startMcpFixture({
    binary: resolve(mcpPath),
    profile,
    clientId,
    host: hostExecutable,
  });
  assistants.push(assistant);
  return assistant.call;
}

const frames = [];
const rawBatches = [];
const observedSockets = new Set();
let collectingRawEvidence = false;

async function checkVirtualQueue(page) {
  const controls = /^(Control lines and receipts|控制线与回执)$/;
  const requests = () =>
    frames.filter(
      ({ direction, method, action }) =>
        direction === "framesent" &&
        method === "action.query" &&
        action === "tx.queueStatus",
    );
  await page.getByRole("button", { name: controls }).click();
  const dialog = page.getByRole("dialog", { name: controls });
  const queue = dialog.getByRole("region", {
    name: /^(OS transmit queue|操作系统发送队列)$/,
  });
  const wait = queue.getByRole("button", { name: /^(Wait for zero|等待归零)/ });
  await expect(wait).toBeEnabled();
  assert.equal(requests().length, 0);
  await wait.click();
  // Virtual Echo completes writes synchronously, so its first sample is zero.
  await expect(queue.getByText("0 B", { exact: true })).toBeVisible();
  await expect(wait).toBeEnabled();
  const [request] = requests();
  assert.ok(request);
  assert.ok(
    frames.some(
      (frame) =>
        frame.direction === "framereceived" &&
        frame.channel === request.channel &&
        frame.requestId === request.requestId &&
        frame.result === "queue",
    ),
  );
  await dialog.press("Escape");
  await expect(dialog).toBeHidden();
  assert.equal(requests().length, 1);
  assert.ok(!frames.some(({ action }) => action === "tx.drain"));
}

async function checkSelectionDownloads(page, first, second) {
  const browserTextMode = /^(Text|文本)$/;
  const title = /^(Byte selection|字节选区)$/;
  const terminal = page.getByRole("region", { name: /^(Receive|接收)$/ });
  const panel = page.getByRole("dialog", { name: title });
  const firstBytes = Buffer.from(first.payload.bytesBase64, "base64");
  const selected = Buffer.concat([
    firstBytes.subarray(firstBytes.length - 2),
    Buffer.from(second.payload.bytesBase64, "base64").subarray(0, 2),
  ]);
  assert.equal(first.payload.byteEnd, second.payload.byteStart);
  assert.equal(selected.toString("utf8"), '<&>"');
  const start = BigInt(first.payload.byteEnd) - 2n;
  const end = start + BigInt(selected.length);
  const initialViewport = page.viewportSize();
  const filters = terminal.getByRole("button", {
    name: /^(Record filters|记录筛选)$/,
  });
  async function chooseDirection(option) {
    await filters.click();
    await page.getByRole("combobox", { name: /^(Direction|方向)$/ }).click();
    await page.getByRole("option", { name: option, exact: true }).click();
    await page.keyboard.press("Escape");
  }
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  await terminal
    .getByRole("button", { name: /^(Search bytes|查找字节)$/ })
    .click();
  await chooseDirection("RX");
  await page.setViewportSize({ width: 420, height: 600 });
  const hex = (event) =>
    terminal.locator(
      `[data-direction="rx"] [data-hex-source][data-hex-byte-start="${event.payload.byteStart}"]`,
    );
  await expect(hex(first)).toBeVisible();
  await expect(hex(second)).toBeVisible();
  const selectBytes = () =>
    terminal.evaluate(
      (root, { firstStart, secondStart, from }) => {
        const row = (offset) =>
          root.querySelector(
            `[data-direction="rx"] [data-hex-source][data-hex-byte-start="${offset}"]`,
          )?.firstChild;
        const head = row(firstStart);
        const tail = row(secondStart);
        if (!head || !tail)
          throw new Error("Missing original RX selection nodes");
        document.getSelection()?.setBaseAndExtent(head, from, tail, 5);
      },
      {
        firstStart: first.payload.byteStart,
        secondStart: second.payload.byteStart,
        from: (firstBytes.length - 2) * 3,
      },
    );
  await selectBytes();
  await terminal.getByRole("button", { name: title }).click();
  await expect(panel).toContainText("RX · 4 B");

  async function choose(label, option) {
    await panel.getByRole("combobox", { name: label }).click();
    await page.getByRole("option", { name: option }).click();
  }

  async function save({ format, theme, extension, suffix, themeMarkup }) {
    await choose(/^(Selection format|选区格式)$/, format);
    await choose(/^(Export theme|导出主题)$/, theme);
    await expect(panel.locator("pre")).toContainText("3C 26 3E 22");
    const action = panel.getByRole("button", {
      name: /^(Save selection|保存选区)$/,
    });
    await expect(action).toBeInViewport();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      action.click(),
    ]);
    const expectedName = `serial-selection-rx-${start}${suffix}.${extension}`;
    assert.equal(download.suggestedFilename(), expectedName);
    const path = join(output, expectedName);
    await download.saveAs(path);
    const content = await readFile(path, "utf8");
    assert.ok(content.includes(`[${start}, ${end})`));
    assert.ok(content.includes("|&lt;&amp;&gt;&quot;|"));
    assert.ok(content.includes("3C 26 3E 22"));
    assert.ok(content.includes(themeMarkup));
    await expect(panel.getByRole("status")).toContainText(
      /Download requested|已请求下载/,
    );
    return expectedName;
  }

  const html = await save({
    format: "HTML",
    theme: /^(Dark|深色)$/,
    extension: "html",
    suffix: "",
    themeMarkup: "color-scheme:dark",
  });
  const svg = await save({
    format: "SVG",
    theme: /^(Light|浅色)$/,
    extension: "svg",
    suffix: "-p1",
    themeMarkup: 'fill="#ffffff"',
  });
  await panel.screenshot({
    path: join(output, "receive-selection-download.png"),
  });
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);

  const txCount = () =>
    frames.filter(({ action }) => action === "session.tx").length;
  const beforePreview = txCount();
  const browserContext = page.context();
  await browserContext.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  const log = terminal.getByRole("log");
  const context = page.getByRole("menu", {
    name: /^(Receive actions|接收区操作)$/,
  });
  await selectBytes();
  await log.press("Shift+F10");
  await context
    .getByRole("menuitem", { name: /^(Copy as|复制为)$/ })
    .press("ArrowRight");
  await page.getByRole("menuitem", { name: "HEX", exact: true }).click();
  const expectedHex = "3C 26 3E 22";
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(expectedHex);
  await browserContext.clearPermissions();
  await selectBytes();
  await log.press("Shift+F10");
  const previewTitle = /^(Preview send selection|预览发送选区)$/;
  await context.getByRole("menuitem", { name: previewTitle }).click();
  const preview = page.getByRole("dialog", { name: previewTitle });
  await expect(preview.locator("pre")).toHaveText(expectedHex);
  await expect(
    preview.locator('[data-slot="dialog-description"]'),
  ).toContainText(new RegExp("(?:Event|事件) " + first.eventSeq + "$"));
  await page.screenshot({
    path: join(output, "receive-context-preview.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(preview).toHaveCount(0);
  await expect(log).toBeFocused();
  assert.equal(
    txCount(),
    beforePreview,
    "Preview sent bytes without confirmation",
  );

  if (initialViewport) await page.setViewportSize(initialViewport);
  await chooseDirection(/^(Both directions|收发双向)$/);
  await terminal
    .getByRole("button", { name: /^(Close search|关闭查找)$/ })
    .click();
  await terminal.getByRole("radio", { name: browserTextMode }).click();
  return {
    firstRxEvent: first.eventSeq,
    lastRxEvent: second.eventSeq,
    start: String(start),
    end: String(end),
    html,
    svg,
    context: { event: first.eventSeq, hex: expectedHex, unconfirmedTx: 0 },
  };
}

function recordWire(socket, direction, observed) {
  socket.on(direction, ({ payload }) => {
    if (typeof payload !== "string") return;
    const { channel, requestId, body } = JSON.parse(payload);
    if (
      direction === "framesent" &&
      channel === "control" &&
      (body.type === "authenticate" || body.type === "browserPair")
    ) {
      observed.authentication = body.type;
    }
    if (direction === "framesent" && body.request?.method === "host.attach")
      observed.attachRequest = requestId;
    if (
      direction === "framesent" &&
      channel === "control" &&
      body.request?.method === "action.query" &&
      body.request.params.actionId === "settings.read"
    ) {
      observed.readsSharedSettings = true;
    }
    if (direction === "framereceived" && body.type === "rawAttached")
      observed.rawAttached = true;
    const attachment = body.reply?.result;
    if (
      direction === "framereceived" &&
      channel === "control" &&
      requestId === observed.attachRequest &&
      attachment?.requestContext &&
      attachment?.clientId
    ) {
      observed.attachment = {
        hostId: attachment.hostId,
        instanceEpoch: attachment.instanceEpoch,
        actorId: attachment.actorId,
        clientId: attachment.clientId,
      };
    }
    if (
      collectingRawEvidence &&
      direction === "framereceived" &&
      channel === "raw" &&
      body.type === "rawBatch"
    ) {
      // Compare only the isolated Virtual Echo events in memory.
      rawBatches.push(body.batch);
    }
    // Only record message metadata. Exclude credentials, request context and serial payloads.
    frames.push({
      direction,
      channel,
      requestId,
      type: body.type,
      method: body.request?.method,
      action: body.request?.params?.actionId,
      ...(body.request?.method === "browser.fileHandoff" && {
        handoff: body.request.params.kind,
        handoffMatchesCall: requestId === body.request.params.call?.requestId,
      }),
      result: body.reply?.result?.kind,
      operation: body.reply?.result?.operation?.state,
      scope: body.delta?.cursor?.scopeId,
      error: body.error?.code ?? body.reply?.error?.code,
    });
  });
}
async function run() {
  startup = await spawnHostWithHandoff(
    hostExecutable,
    ["--profile", profile, "--browser-pair-stdio", resolve(assetsPath)],
    root,
  );
  const { host, stdout, completed } = startup;
  const hostLog = createWriteStream(join(output, "host.log"), { flags: "wx" });
  host.stderr.pipe(hostLog);
  host.stderr.on("data", (chunk) => {
    if (stage === "host-start")
      startupStderr = (startupStderr + chunk.toString("utf8")).slice(-512);
  });
  const entry = await Promise.race([
    readHostStartupHandoff(stdout, "browser handoff"),
    completed.then(([code, signal]) => {
      throw new Error(`Host exited before pairing (${code ?? signal})`);
    }),
    setTimeout(15_000, undefined, { ref: false }).then(() => {
      throw new Error("Host browser handoff timed out");
    }),
  ]);
  assert.ok(entry.url.startsWith("http://127.0.0.1:"));
  pairingCode = entry.pairingCode;
  const context = await cli("context", "--out", join(root, "cli-context.json"));
  const hostTarget = {
    hostId: context.hostId,
    kind: "host",
    id: context.hostId,
  };
  if (settingsOnly) {
    stage = "settings-access";
    browser = await chromium.launch({ headless: true });
    page = await browser.newPage({
      locale: "en-US",
      viewport: { width: 1050, height: 740 },
    });
    result = await checkPairedSettings({
      page,
      entry,
      root,
      output,
      cli,
      hostTarget,
      requireSucceeded,
    });
    return;
  }
  const grants = join(root, "browser-grants.json");
  await writeFile(
    grants,
    JSON.stringify({
      clientId: entry.clientId,
      permissions: [
        "device.modify",
        "content.read",
        "settings.modify",
        "workspace.modify",
      ],
      targets: [hostTarget],
    }),
  );
  const authorized = await cli("authorize", "--params-json", grants);
  assert.equal(authorized.result.operation.actionId, "auth.authorize");
  await requireSucceeded(authorized.result.operation);

  stage = "pairing";
  browser = await chromium.launch({ headless: true });
  // 单页快捷入口会在关闭首个页面时连同弹出的次窗一起关闭。
  const pairedContext = await browser.newContext({
    locale: "en-US",
    viewport: { width: 1240, height: 800 },
  });
  page = await pairedContext.newPage();
  // Fault injection keeps Chromium's real sockets, Origin and frames intact.
  await page.addInitScript(() => {
    const sockets = new Set();
    const NativeWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class extends NativeWebSocket {
      constructor(...args) {
        super(...args);
        const url = new URL(this.url);
        if (url.host !== location.host || url.pathname !== "/api/ws") return;
        sockets.add(this);
        this.addEventListener("close", () => sockets.delete(this), {
          once: true,
        });
      }
    };
    globalThis.dropPairedHostSocketsForTest = () => {
      const active = [...sockets].filter(
        (socket) => socket.readyState === NativeWebSocket.OPEN,
      );
      for (const socket of active) socket.close(4001);
      return active.length;
    };
  });
  page.on("websocket", (socket) => {
    const url = new URL(socket.url());
    if (url.host !== new URL(entry.url).host || url.pathname !== "/api/ws")
      return;
    const observed = {};
    observedSockets.add(observed);
    socket.on("close", () => observedSockets.delete(observed));
    recordWire(socket, "framesent", observed);
    recordWire(socket, "framereceived", observed);
  });
  await page.goto(entry.url);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  const code = page.getByLabel("Pairing code", { exact: true });
  const connect = page.getByRole("button", { name: /^(连接|Connect)$/ });
  await code.fill("A".repeat(43));
  await connect.click();
  await expect(page.getByRole("alert")).toContainText(/无效|invalid/);
  await code.fill(entry.pairingCode);
  await connect.click();
  await expect(page.locator("#browser-pairing-code")).toHaveCount(0);
  const unpaired = await browser.newPage({ locale: "zh-CN" });
  try {
    await unpaired.goto(entry.url);
    await expect(unpaired.locator("html")).toHaveAttribute("lang", "zh-CN");
    await unpaired
      .getByLabel("配对码", { exact: true })
      .fill(entry.pairingCode);
    await unpaired.getByRole("button", { name: /^(连接|Connect)$/ }).click();
    await expect(unpaired.getByRole("alert")).toContainText(/无效|invalid/);
  } finally {
    await unpaired.close();
  }
  stage = "browser-state-and-raw-parity";
  const device = page.locator(".workbench-device-select");
  await device.click();
  await page.getByRole("option", { name: "virtual:echo", exact: true }).click();
  const openMonitor = page.getByRole("button", {
    name: /^(打开|Open) virtual:echo$/,
  });
  await openMonitor.click();
  const closed = page.getByRole("button", { name: /关闭会话|Close session/ });
  await expect(closed).toBeEnabled();

  const paramsPath = join(root, "empty.json");
  const hostTargetPath = join(root, "host.json");
  const workspacePath = join(root, "workspace.json");
  await writeFile(paramsPath, "{}");
  await writeFile(hostTargetPath, JSON.stringify(hostTarget));
  await writeFile(
    workspacePath,
    JSON.stringify({
      hostId: context.hostId,
      kind: "workspace",
      id: "default",
    }),
  );
  const query = (action, target, params = paramsPath) =>
    cli("query", action, "--target-json", target, "--params-json", params);
  async function liveSession() {
    const scopes = await query("state.scopes", hostTargetPath);
    const sessions = sessionScopes(scopes.result.value.scopes);
    assert.equal(
      sessions.length,
      1,
      "CLI and browser must share one live session",
    );
    return sessions[0].target;
  }

  collectingRawEvidence = true;
  async function echo(text) {
    const start = rawBatches.length;
    await page.getByRole("textbox", { name: /发送草稿|Send draft/ }).fill(text);
    await page.getByRole("button", { name: /^(发送|Send)$/ }).click();
    const rx = page.locator('.workbench-stream-row[data-direction="rx"]');
    await expect(rx.filter({ hasText: text })).toHaveCount(1);
    const bytes = Buffer.from(text).toString("base64");
    const matching = () =>
      rawBatches
        .slice(start)
        .flatMap(({ items, cursor, previousCursor }) =>
          items
            .filter(
              ({ kind, event }) =>
                kind === "source" &&
                (event.kind === "tx" || event.kind === "rx") &&
                event.payload.bytesBase64 === bytes,
            )
            .map(({ event }) => ({ event, cursor, previousCursor })),
        );
    await expect.poll(() => matching().length).toBe(2);
    const events = matching();
    assert.equal(events.filter(({ event }) => event.kind === "tx").length, 1);
    assert.equal(events.filter(({ event }) => event.kind === "rx").length, 1);
    return events;
  }
  const beforeReload = await echo("paired browser before reload");
  const original = await liveSession();
  await page
    .getByRole("button", { name: /保存当前布局|Save current layout/ })
    .click();
  await expect
    .poll(async () => {
      const workspace = await query("workspace.read", workspacePath);
      return workspace.result.value.document.value.bindings.some(
        ({ deviceId }) => deviceId === "virtual:echo",
      );
    })
    .toBe(true);
  // Navigation retires the prior document even if no WebSocket close event is reported.
  observedSockets.clear();
  await page.reload();
  await expect(code).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "virtual:echo" })).toBeVisible();
  // The saved layout restores the view. The user explicitly attaches it to the live port.
  await openMonitor.click();
  await expect(closed).toBeEnabled();
  const afterReload = await echo("paired browser after reload");
  collectingRawEvidence = false;
  rawBatches.length = 0;
  await page.screenshot({ path: join(output, "workbench.png") });
  assert.equal(
    frames.filter(({ action }) => action === "session.tx").length,
    2,
  );

  assert.deepEqual(
    await liveSession(),
    original,
    "reload changed the Host session or its epoch",
  );
  const rawTargetPath = join(root, "raw-target.json");
  const rawGrantPath = join(root, "raw-grant.json");
  await writeFile(rawTargetPath, JSON.stringify(original), { flag: "wx" });
  await writeFile(
    rawGrantPath,
    JSON.stringify({
      clientId: context.clientId,
      permissions: ["content.read"],
      targets: [original],
    }),
    { flag: "wx" },
  );
  await cli("authorize", "--params-json", rawGrantPath);
  const readParams = async (
    name,
    startEventSeq,
    maxEvents,
    target = original,
  ) => {
    const path = join(root, name + ".json");
    await writeFile(
      path,
      JSON.stringify({
        sessionId: target.id,
        sessionEpoch: target.sessionEpoch,
        startEventSeq,
        maxEvents,
        maxBytes: "262144",
      }),
      { flag: "wx" },
    );
    return path;
  };
  const browserEvents = [...beforeReload, ...afterReload];
  for (const { event, cursor, previousCursor } of browserEvents) {
    assert.equal(event.hostId, original.hostId);
    assert.equal(event.instanceEpoch, context.instanceEpoch);
    assert.equal(event.sessionId, original.id);
    assert.equal(event.sessionEpoch, original.sessionEpoch);
    assert.equal(cursor.hostId, event.hostId);
    assert.equal(cursor.instanceEpoch, event.instanceEpoch);
    assert.deepEqual({ ...previousCursor, position: cursor.position }, cursor);
    assert.ok(BigInt(previousCursor.position) < BigInt(event.eventSeq));
    assert.ok(BigInt(event.eventSeq) <= BigInt(cursor.position));
  }
  const firstParams = await readParams(
    "raw-first",
    browserEvents[0].event.eventSeq,
    "1",
  );
  let firstPage;
  await expect
    .poll(async () => {
      try {
        firstPage = (await query("stream.read", rawTargetPath, firstParams))
          .result.value;
        return true;
      } catch (error) {
        if (
          error.code === 3 &&
          JSON.parse(error.stdout).error?.code === "PERMISSION_DENIED"
        )
          return false;
        throw error;
      }
    })
    .toBe(true);
  assert.equal(firstPage.events.length, 1);
  assert.equal(firstPage.hasMore, true);
  const continuation = await readParams(
    "raw-continuation",
    firstPage.nextEventSeq,
    "100",
  );
  const nextPage = (await query("stream.read", rawTargetPath, continuation))
    .result.value;
  const localEvents = [...firstPage.events, ...nextPage.events];
  for (const { event } of browserEvents) {
    const local = localEvents.find(
      ({ eventSeq }) => eventSeq === event.eventSeq,
    );
    assert.deepEqual(local, event, "WebSocket and IPC Raw events differ");
  }

  async function readRaw(label, start = "1") {
    const params = await readParams(label, start, "100");
    const { result } = await query("stream.read", rawTargetPath, params);
    assert.equal(result.value.hasMore, false);
    return result.value;
  }
  async function recordAndReplay(source) {
    stage = "manual-recording";
    const manualRecording = await checkManualRecording({
      page,
      readRaw,
      source,
      output,
      handoffs: () => frames.filter(({ handoff }) => handoff !== undefined),
    });
    await writeFile(
      join(output, "manual-recording-receipt.json"),
      JSON.stringify(manualRecording, null, 2) + "\n",
      { flag: "wx" },
    );
    return manualRecording;
  }
  async function checkAdditionalWorkflows() {
    collectingRawEvidence = true;
    const downloadSamples = [
      await echo("EXPORT<&"),
      await echo('>"EXPORT'),
    ].map((events) => events.find(({ event }) => event.kind === "rx").event);
    collectingRawEvidence = false;
    rawBatches.length = 0;
    const exportRead = await readParams(
      "raw-export",
      downloadSamples[0].eventSeq,
      "100",
    );
    const exportEvents = (await query("stream.read", rawTargetPath, exportRead))
      .result.value.events;
    const [firstExport, secondExport] = downloadSamples.map((event) => {
      const actual = exportEvents.find(
        ({ eventSeq }) => eventSeq === event.eventSeq,
      );
      assert.deepEqual(actual, event);
      return actual;
    });
    if (withRecording)
      return { manualRecording: await recordAndReplay(firstExport) };
    const selectionDownloads = await checkSelectionDownloads(
      page,
      firstExport,
      secondExport,
    );
    stage = "virtual-queue-sample";
    await checkVirtualQueue(page);
    stage = "rule-recording-and-broadcast";
    const ruleCommand = await checkRuleCommand({
      page,
      session: original,
      ruleInvocationCount: () =>
        frames.filter(
          ({ direction, method, action }) =>
            direction === "framesent" &&
            method === "action.invoke" &&
            action === "swb.builtin.automation.rule",
        ).length,
      screenshotPath: join(output, "rule-incompatible-effect.png"),
      async readWorkspace() {
        return (await query("workspace.read", workspacePath)).result.value
          .document;
      },
      readRaw,
      async getOperation(id) {
        const { result } = await cli("operation", "get", id);
        return result.operation;
      },
      async readResult(label, fileRef) {
        const fileTarget = join(root, label + "-target.json");
        const params = join(root, label + "-params.json");
        await writeFile(
          fileTarget,
          JSON.stringify({
            hostId: fileRef.hostId,
            kind: fileRef.kind,
            id: fileRef.id,
          }),
        );
        await writeFile(
          params,
          JSON.stringify({ fileRef, offset: "0", maxBytes: "65536" }),
        );
        const { result } = await query("file.read", fileTarget, params);
        assert.equal(result.value.atEnd, true);
        return JSON.parse(
          Buffer.from(result.value.bytesBase64, "base64").toString("utf8"),
        );
      },
    });
    const manualRecording = await recordAndReplay(firstExport);
    stage = "multiport-broadcast";
    await expect
      .poll(async () => {
        const { result } = await query("device.refresh", hostTargetPath);
        return result.value.devices.some(
          ({ systemName, driver }) =>
            systemName === "swb.builtin.tcp.transport" &&
            driver === "swb.builtin.tcp",
        );
      })
      .toBe(true);
    const multiportBroadcast = await checkMultiportBroadcast({
      page,
      output,
      original,
      readEcho: readRaw,
      async listSessions() {
        const { result } = await query("state.scopes", hostTargetPath);
        return sessionScopes(result.value.scopes).map(({ target }) => target);
      },
      async prepareTcpRaw(target) {
        const path = join(root, "broadcast-tcp-target.json");
        const grant = join(root, "broadcast-tcp-grant.json");
        await writeFile(path, JSON.stringify(target), { flag: "wx" });
        await writeFile(
          grant,
          JSON.stringify({
            clientId: context.clientId,
            permissions: ["content.read", "device.modify"],
            targets: [target],
          }),
          { flag: "wx" },
        );
        await cli("authorize", "--params-json", grant);
        return async (label, start = "1") => {
          const params = await readParams(label, start, "100", target);
          const { result } = await query("stream.read", path, params);
          assert.equal(result.value.hasMore, false);
          return result.value;
        };
      },
      async holdTcpLease() {
        async function leaseCall(action, params) {
          const path = join(root, action + "-broadcast.json");
          await writeFile(path, JSON.stringify(params), { flag: "wx" });
          const { result } = await cli(
            "invoke",
            action,
            "--target-json",
            join(root, "broadcast-tcp-target.json"),
            "--params-json",
            path,
            "--request-id",
            randomUUID(),
            "--request-context-json",
            join(root, "cli-context.json"),
            "--execution-mode",
            "independent",
          );
          return result.operation;
        }
        const acquired = await leaseCall("lease.acquire", {
          kind: "transaction",
          ttlMs: "30000",
        });
        let leaseId;
        await expect
          .poll(async () => {
            const { result } = await cli(
              "operation",
              "get",
              acquired.operationId,
            );
            const lease = result.operation.result;
            if (lease?.kind !== "lease" || lease.value.state !== "active")
              return undefined;
            leaseId = lease.value.leaseId;
            return result.operation.state;
          })
          .toBe("running");
        assert.ok(leaseId);
        return {
          operationId: acquired.operationId,
          async release() {
            const released = await leaseCall("lease.release", { leaseId });
            await expect
              .poll(async () => {
                const { result } = await cli(
                  "operation",
                  "get",
                  released.operationId,
                );
                return result.operation.state;
              })
              .toBe("succeeded");
          },
        };
      },
      async operation(id) {
        return (await cli("operation", "get", id)).result.operation;
      },
      submittedTx() {
        return frames.filter(
          ({ direction, action }) =>
            direction === "framesent" && action === "session.tx",
        ).length;
      },
    });
    return {
      selectionDownloads,
      ruleCommand,
      manualRecording,
      multiportBroadcast,
    };
  }
  const additional = fut08Only ? {} : await checkAdditionalWorkflows();
  const priorWorkspace = (await query("workspace.read", workspacePath)).result
    .value.document;
  stage = "live-shared-state";
  await page
    .getByRole("button", { name: /保存当前布局|Save current layout/ })
    .click();
  await expect
    .poll(async () => {
      const { result } = await query("workspace.read", workspacePath);
      return (
        BigInt(result.value.document.revision) > BigInt(priorWorkspace.revision)
      );
    })
    .toBe(true);
  const settingsPath = join(root, "settings.json");
  const sharedTarget = {
    hostId: context.hostId,
    kind: "settings",
    id: "shared",
  };
  await writeFile(settingsPath, JSON.stringify(sharedTarget));
  const sharedSettings = async () =>
    (await query("settings.read", settingsPath)).result.value.document;
  await page.getByRole("link", { name: /^(设置|Settings)$/ }).click();
  await page.getByRole("combobox", { name: /^(语言|Language)$/ }).click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect
    .poll(async () => (await sharedSettings()).value.language)
    .toBe("en");
  stage = "paired-colors";
  const colorScheme = await checkPairedColors(page, sharedSettings);
  stage = "live-shared-state";
  const settingsGrant = join(root, "cli-settings-grant.json");
  await writeFile(
    settingsGrant,
    JSON.stringify({
      clientId: context.clientId,
      permissions: ["settings.modify"],
      targets: [sharedTarget],
    }),
    { flag: "wx" },
  );
  const settingsAuthorized = await cli(
    "authorize",
    "--params-json",
    settingsGrant,
  );
  await requireSucceeded(settingsAuthorized.result.operation);
  async function setLanguageFromCli(language) {
    const before = await sharedSettings();
    assert.notEqual(before.value.language, language);
    const path = join(root, `cli-language-${language}.json`);
    await writeFile(
      path,
      JSON.stringify({ value: { ...before.value, language } }),
      { flag: "wx" },
    );
    const { result } = await cli(
      "invoke",
      "settings.save",
      "--target-json",
      settingsPath,
      "--params-json",
      path,
      "--expected-revision",
      before.revision,
      "--request-id",
      randomUUID(),
      "--request-context-json",
      join(root, "cli-context.json"),
      "--execution-mode",
      "independent",
    );
    await requireSucceeded(result.operation);
    const saved = await sharedSettings();
    assert.equal(BigInt(saved.revision), BigInt(before.revision) + 1n);
    assert.equal(saved.value.language, language);
    return saved.revision;
  }

  const documentBeforeRecovery = await page.evaluateHandle(() => document);
  const html = page.locator("html");
  await expect(html).toHaveAttribute("lang", "en");
  const connectedRevision = await setLanguageFromCli("zh");
  await expect(html).toHaveAttribute("lang", "zh-CN");
  await page
    .getByRole("link", { name: /^(Serial Workbench|串口工作台)$/ })
    .click();
  stage = "transport-disconnect";
  const settingsSocket = () =>
    [...observedSockets].find(
      ({ attachment, readsSharedSettings }) =>
        readsSharedSettings && attachment?.clientId === entry.clientId,
    );
  const beforeDisconnect = settingsSocket();
  assert.ok(beforeDisconnect);
  assert.equal(beforeDisconnect.attachment.hostId, original.hostId);
  assert.equal(
    beforeDisconnect.attachment.instanceEpoch,
    context.instanceEpoch,
  );
  assert.ok(beforeDisconnect.attachment.actorId);
  const beforeSockets = [...observedSockets];
  assert.ok(beforeSockets.some(({ rawAttached }) => rawAttached));
  const closedSockets = await page.evaluate(() =>
    globalThis.dropPairedHostSocketsForTest(),
  );
  assert.ok(closedSockets >= 2, "Expected real Control and Raw sockets");
  const retryHost = page.getByRole("button", {
    name: /^(Retry local service connection|重试连接本机服务)$/,
  });
  await expect(retryHost).toBeEnabled();
  await expect
    .poll(() => beforeSockets.every((socket) => !observedSockets.has(socket)))
    .toBe(true);
  assert.deepEqual(await liveSession(), original);
  const missedRevision = await setLanguageFromCli("en");
  await expect(html).toHaveAttribute("lang", "zh-CN");
  stage = "transport-reconnect";
  await retryHost.click();
  await expect.poll(() => Boolean(settingsSocket())).toBe(true);
  const afterRecovery = settingsSocket();
  assert.ok(afterRecovery);
  assert.equal(afterRecovery.authentication, "authenticate");
  assert.deepEqual(afterRecovery.attachment, beforeDisconnect.attachment);
  await expect(html).toHaveAttribute("lang", "en");
  await expect(code).toHaveCount(0);
  assert.equal(
    await page.evaluate(
      (previous) => document === previous,
      documentBeforeRecovery,
    ),
    true,
  );
  await documentBeforeRecovery.dispose();
  await expect(page.getByRole("tab", { name: "virtual:echo" })).toBeVisible();
  if (!(await closed.isVisible())) await openMonitor.click();
  await expect(closed).toBeEnabled();
  assert.deepEqual(await liveSession(), original);

  collectingRawEvidence = true;
  const recoveryEcho = await echo("paired browser after transport recovery");
  collectingRawEvidence = false;
  rawBatches.length = 0;
  const recovered = await readRaw(
    "raw-after-reconnect",
    recoveryEcho[0].event.eventSeq,
  );
  for (const { event } of recoveryEcho) {
    const matching = recovered.events.filter(
      ({ eventSeq }) => eventSeq === event.eventSeq,
    );
    assert.deepEqual(matching, [event]);
  }
  const observedAfterRecoveryRevision = (await sharedSettings()).revision;
  assert.equal(observedAfterRecoveryRevision, missedRevision);
  let followedNamedMcp = false;
  if (mcpPath) {
    stage = "mcp-follow";
    const first = await startAssistant("bench-primary");
    const other = await startAssistant("bench-secondary");
    const firstRead = { requestId: randomUUID() };
    const sessionQuery = "swb_session_x2E_get";
    await first(sessionQuery, original, {}, firstRead);
    await other(sessionQuery, original);
    const workbench = page.getByRole("link", {
      name: "Serial Workbench",
      exact: true,
    });
    const settings = page.getByRole("link", { name: "Settings", exact: true });
    const activity = page.getByRole("button", {
      name: "Activity",
      exact: true,
    });
    const settingsRoute = /#\/settings/;
    const workbenchRoute = /#\/$/;
    await workbench.click();
    const draft = page.getByRole("textbox", { name: "Send draft" });
    await draft.fill("manual draft stays in this window");
    await activity.click();
    await page.getByRole("combobox", { name: "AI client to follow" }).click();
    await page.getByRole("option", { name: "bench-primary" }).click();
    await expect(page.getByRole("listbox")).toBeHidden();
    await page.screenshot({ path: join(output, "mcp-activity.png") });
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close view" })
      .click();

    const popupEvent = page.waitForEvent("popup");
    await page.evaluate(() => {
      window.open(location.href, "second-workbench");
    });
    const otherWindow = await popupEvent;
    // 恢复布局后显式查看原会话，窗口关闭与断开设备分别验证。
    await expect(
      otherWindow.getByRole("tab", { name: "virtual:echo" }),
    ).toBeVisible();
    await otherWindow
      .getByRole("button", { name: "Open virtual:echo", exact: true })
      .click();
    const otherSession = otherWindow.getByRole("button", {
      name: /Close session/,
    });
    await expect(otherSession).toBeEnabled();
    assert.deepEqual(await liveSession(), original);
    await otherWindow
      .getByRole("link", { name: "Settings", exact: true })
      .click();
    await settings.click();
    await expect(page).toHaveURL(settingsRoute);
    await expect(otherWindow).toHaveURL(settingsRoute);
    const activityDeltas = () =>
      frames.filter(({ scope }) => scope === "host.activity").length;
    const previousActivity = activityDeltas();
    await first(sessionQuery, original, {}, firstRead);
    await other(sessionQuery, original);
    await expect
      .poll(activityDeltas)
      .toBeGreaterThanOrEqual(previousActivity + 2);
    await expect(page).toHaveURL(settingsRoute);
    await first(sessionQuery, original);
    await expect(page).toHaveURL(workbenchRoute);
    await expect(otherWindow).toHaveURL(settingsRoute);
    await expect(draft).toHaveValue("manual draft stays in this window");

    const deviceListCall = { requestId: randomUUID() };
    const deviceListTool = "swb_device_x2E_list";
    const devicesPanel = page.getByRole("dialog", {
      name: "Devices",
      exact: true,
    });
    const workspacePanel = page.getByRole("dialog", {
      name: "Workspace",
      exact: true,
    });
    await draft.focus();
    const beforeDeviceList = activityDeltas();
    await first(deviceListTool, hostTarget, {}, deviceListCall);
    await first("swb_workspace_x2E_list", hostTarget);
    await expect
      .poll(activityDeltas)
      .toBeGreaterThanOrEqual(beforeDeviceList + 2);
    await expect(draft).toBeFocused();
    await expect(devicesPanel).toBeHidden();
    await expect(workspacePanel).toBeHidden();
    await draft.press("Tab");
    await expect(devicesPanel).toBeVisible();
    await expect(otherWindow).toHaveURL(settingsRoute);
    await page.screenshot({
      path: join(output, "mcp-device-library-reveal.png"),
    });
    await devicesPanel.getByRole("button", { name: "Close view" }).click();
    await expect(workspacePanel).toBeVisible();
    await workspacePanel.getByRole("button", { name: "Close view" }).click();
    const beforeDeviceListPoll = activityDeltas();
    await first(deviceListTool, hostTarget, {}, deviceListCall);
    await expect.poll(activityDeltas).toBeGreaterThan(beforeDeviceListPoll);
    await expect(devicesPanel).toBeHidden();
    await expect(draft).toHaveValue("manual draft stays in this window");

    await activity.click();
    await page.getByRole("button", { name: "Pause following" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Close view" })
      .click();
    await settings.click();
    await writeFile(
      grants,
      JSON.stringify({
        clientId: "bench-primary",
        permissions: ["device.modify"],
        targets: [original],
      }),
    );
    await cli("authorize", "--params-json", grants);
    const sent = "MCP sent while navigation was paused";
    const serial = {
      bytesBase64: Buffer.from(sent).toString("base64"),
      writeWaitMs: "1000",
    };
    await expect
      .poll(async () => {
        try {
          const access = await first("swb_action_x2E_check", original, {
            actionId: "session.tx",
            params: serial,
          });
          return access.allowed;
        } catch (error) {
          // A read racing the grant commit can be rejected by its old stamp.
          if (error.code === "PERMISSION_DENIED") return false;
          throw error;
        }
      })
      .toBe(true);
    const accepted = await first("swb_session_x2E_tx", original, serial);
    assert.equal(accepted.actionId, "session.tx");
    await expect(page).toHaveURL(settingsRoute);
    await workbench.click();
    await expect(
      page
        .locator('.workbench-stream-row[data-direction="rx"]')
        .filter({ hasText: sent }),
    ).toBeVisible();
    await expect(draft).toHaveValue("manual draft stays in this window");

    const activityParams = join(root, "activity-params.json");
    await writeFile(
      activityParams,
      JSON.stringify({ scopeId: "host.activity" }),
    );
    const pendingTakeover = async () => {
      const snapshot = await query(
        "state.snapshot",
        hostTargetPath,
        activityParams,
      );
      return snapshot.result.value.state.pendingTakeover;
    };
    await activity.click();
    await page
      .getByRole("button", { name: "Request control of virtual:echo" })
      .click();
    await expect(
      page.getByText(
        "Waiting for desktop confirmation and serial writes to settle…",
      ),
    ).toBeVisible();
    await expect.poll(pendingTakeover).toMatchObject({
      clientId: "bench-primary",
      deviceId: "virtual:echo",
      target: original,
    });
    await page.screenshot({
      path: join(output, "browser-takeover-requested.png"),
    });
    await page.close();
    assert.equal(
      otherWindow.isClosed(),
      false,
      "Closing a client must keep its sibling alive",
    );
    page = otherWindow;
    await expect.poll(pendingTakeover).toBeUndefined();
    stage = "remaining-window-session";
    await expect(page).toHaveURL(settingsRoute);
    await page
      .getByRole("link", { name: "Serial Workbench", exact: true })
      .click();
    await expect(otherSession).toBeEnabled();
    await expect(page.getByRole("textbox", { name: "Send draft" })).toHaveValue(
      "",
    );
    await expect(
      page
        .locator('.workbench-stream-row[data-direction="rx"]')
        .filter({ hasText: sent }),
    ).toBeVisible();
    assert.deepEqual(await liveSession(), original);
    const stillAllowed = await first("swb_action_x2E_check", original, {
      actionId: "session.tx",
      params: serial,
    });
    assert.equal(stillAllowed.allowed, true);
    followedNamedMcp = true;
  }
  result = {
    rejectedInvalidTicket: true,
    consumedTicketRejectedInAnotherBrowser: true,
    browserAttachedToCliHost: true,
    temporaryDirectoryHadAlias: temporary !== resolve(tmpdir()),
    cliObservedWorkspaceSavedByBrowser: true,
    cliObservedSettingsSavedByBrowser: true,
    virtualEchoRxBeforeAndAfterReload: true,
    sessionEpochPreserved: true,
    colorScheme,
    liveSharedSettings: {
      observedBeforeDisconnect: true,
      observedAfterReconnect: true,
      connectedRevision,
      missedRevision,
      observedAfterRecoveryRevision,
    },
    transportRecovery: {
      closedSockets,
      sameHost: true,
      sameActor: true,
      sameSession: true,
      restoredRawEcho: true,
      retainedDocument: true,
    },
    ...additional,
    rawParity: {
      hostId: original.hostId,
      instanceEpoch: context.instanceEpoch,
      sessionId: original.id,
      sessionEpoch: original.sessionEpoch,
      events: browserEvents.map(({ event, cursor }) => ({
        kind: event.kind,
        eventSeq: event.eventSeq,
        cursor: cursor.position,
        bytes: Buffer.from(event.payload.bytesBase64, "base64").length,
      })),
      nextEventSeq: firstPage.nextEventSeq,
    },
    ...(mcpPath && followedNamedMcp
      ? {
          mcpFollow: {
            selected: "bench-primary",
            secondClient: "bench-secondary",
            target: original,
            boundWindowOnly: true,
            repeatedQueryDidNotNavigate: true,
            otherClientDidNotNavigate: true,
            manualDraftPreserved: true,
            selectedWindowOpenedDeclaredToolAfterEditing: true,
            pendingActivitiesRevealedInStartOrder: true,
            repeatedQueryDidNotReopenTool: true,
            pausedMcpStillEchoed: true,
            browserRequestedControlOfSelectedPort: true,
            requesterDisconnectClearedPendingWithoutRevokingMcp: true,
            remainingWindowReadSameSession: true,
          },
        }
      : {}),
  };
}

try {
  await run();
} catch (error) {
  const stack = error instanceof Error ? error.stack : undefined;
  const locations = (stack ?? "")
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .flatMap((line) => {
      const location =
        /\be2e\/(paired-(?:browser|settings-access|rule-evidence|manual-recording|multiport-broadcast)\.mjs):(\d+):(\d+)/.exec(
          line.replaceAll("\\", "/"),
        );
      return location
        ? [`e2e/${location[1]}:${location[2]}:${location[3]}`]
        : [];
    })
    .slice(0, 6);
  let hostStartupFailure;
  if (stage === "host-start") {
    const exit = startup
      ? await Promise.race([
          startup.completed.catch(() => null),
          setTimeout(250, null, { ref: false }),
        ])
      : null;
    const hostErrorCode = startupStderr
      .split("\n")
      .map((line) => line.split(":", 1)[0])
      .find((code) => publicStartupErrors.has(code));
    hostStartupFailure = {
      hostExit: exit?.[0] ?? startup?.host.exitCode ?? null,
      hostSignal: exit?.[1] ?? startup?.host.signalCode ?? null,
      ...(hostErrorCode && { hostErrorCode }),
    };
  }
  await writeFile(
    join(output, "failure-receipt.json"),
    JSON.stringify(
      {
        stage,
        locations,
        ...hostStartupFailure,
      },
      null,
      2,
    ) + "\n",
  );
  if (page && !page.isClosed()) {
    const url = new URL(page.url());
    const pairingInputs = await page
      .locator("#browser-pairing-code")
      .count()
      .catch(() => 1);
    if (
      !url.search &&
      ["", "#/", "#/settings"].includes(url.hash) &&
      !pairingInputs
    )
      await page
        .screenshot({ path: join(output, "failure.png") })
        .catch(() => {});
  }
  await writeFile(
    join(output, "wire-metadata.json"),
    JSON.stringify(frames, null, 2),
  );
  if (pairingCode && error instanceof Error) {
    error.message = error.message.replaceAll(pairingCode, "[pairing code]");
    if (error.stack)
      error.stack = error.stack.replaceAll(pairingCode, "[pairing code]");
  }
  throw error;
} finally {
  await browser?.close();
  for (const assistant of assistants) await assistant.stop();
  let stopped = false;
  let code;
  if (startup) {
    const { host, stdout, completed } = startup;
    stopped = host.exitCode !== null;
    if (!stopped && host.pid && host.signalCode === null) {
      try {
        const receipt = await cli("host", "stop");
        stopped = receipt.stopped === true;
      } catch (error) {
        process.stderr.write(
          `Could not stop the fixture Host through IPC: ${error.message}\n`,
        );
      } finally {
        if (!stopped) host.kill();
      }
    }
    [code] = await completed.catch(() => []);
    stdout.destroy();
  }
  assert.equal(dirname(root), temporary);
  await rm(root, { recursive: true });
  if (result) {
    assert.equal(stopped && code === 0, true, "Host did not exit cleanly");
    await writeFile(
      join(output, "receipt.json"),
      JSON.stringify({ ...result, hostExit: code }, null, 2) + "\n",
    );
    process.stdout.write(
      settingsOnly
        ? "Paired browser verified shared and local settings across permission changes.\n"
        : mcpPath
          ? "Paired browser followed the selected MCP client, paused navigation, and retired the takeover request on disconnect.\n"
          : "Paired browser used the live Host, echoed serial data and recovered after reload.\n",
    );
  }
}
