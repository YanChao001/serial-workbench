import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { chromium, expect } from "@playwright/test";
import { verifyHistory } from "./paired-browser-history.mjs";
import { startReceiveTrace } from "./paired-browser-rendering-trace.mjs";
import { startFrameProbe } from "./paired-browser-frame-probe.mjs";

// 只跟踪当前会话订阅的确认和接收区间。与输入、动画帧共用页面时钟，原消息仍由应用消费。
function watchReceive({ sessionId, epoch }) {
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    if (typeof data === "string" && data.includes('"stream.subscribe"')) {
      const { requestId, body } = JSON.parse(data);
      const { actionId, target } = body.request.params;
      if (
        actionId === "stream.subscribe" &&
        target.sessionId === sessionId &&
        target.sessionEpoch === epoch
      ) {
        WebSocket.prototype.send = send;
        this.addEventListener(
          "message",
          ({ data }) => {
            if (typeof data !== "string") return;
            const frame = JSON.parse(data);
            if (frame.requestId === requestId && frame.body.reply) {
              const result = frame.body.reply.result;
              window.receiveSubscription =
                result?.subscriptionId ?? result?.value?.subscriptionId;
            }
            const batch = frame.body.batch;
            if (
              frame.body.type !== "rawBatch" ||
              !window.receiveSubscription ||
              batch.subscriptionId !== window.receiveSubscription
            )
              return;
            for (const item of batch.items) {
              if (item.kind !== "source" || item.event.kind !== "rx") continue;
              const { byteStart, byteEnd } = item.event.payload;
              window.dispatchEvent(
                new CustomEvent("swb-test-receive", {
                  detail: {
                    byteStart: Number(byteStart),
                    byteEnd: Number(byteEnd),
                  },
                }),
              );
            }
          },
          true,
        );
      }
    }
    return send.call(this, data);
  };
}

const [output] = process.argv.slice(2);
assert.ok(output, "Missing paired serial evidence directory");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
const lines = input[Symbol.asyncIterator]();
const line = await lines.next();
assert.ok(!line.done, "Missing local Host pairing");
const {
  url,
  pairingCode,
  sessionId,
  epoch,
  configurationCheck,
  receiveCheck,
  selectionCheck,
  historyCheck,
  accessClient,
} = JSON.parse(line.value);
if (!receiveCheck && !historyCheck) input.close();
assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({
    locale: accessClient ? "zh-CN" : "en-US",
    reducedMotion: "reduce",
  });
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === url
      ? route.continue()
      : route.abort(),
  );
  const writes = [];
  const configurations = [];
  const subscriptions = [];
  const liveSockets = new Set();
  page.on("websocket", (socket) => {
    liveSockets.add(socket);
    socket.on("close", () => liveSockets.delete(socket));
    socket.on("framesent", ({ payload }) => {
      if (typeof payload !== "string") return;
      const request = JSON.parse(payload).body?.request;
      const action = request?.params;
      if (action?.actionId === "stream.subscribe")
        subscriptions.push(action.target.sessionEpoch);
      if (request?.method !== "action.invoke") return;
      if (action.actionId === "session.tx")
        writes.push([action.target.sessionId, action.target.sessionEpoch]);
      if (action.actionId === "session.configure")
        configurations.push({
          sessionId: action.target.sessionId,
          epoch: action.target.sessionEpoch,
          expectedRevision: action.expectedRevision,
          requested: action.params.requested,
        });
    });
  });
  if (receiveCheck || selectionCheck) {
    await page.setViewportSize({ width: 1240, height: 760 });
    await page.addInitScript(watchReceive, { sessionId, epoch });
  }
  assert.ok((await page.goto(url))?.ok());
  const pairing = page.getByLabel(/^(Pairing code|配对码)$/);
  if (accessClient) {
    await expect(pairing).toHaveAccessibleName("配对码");
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  }
  await pairing.fill(pairingCode);
  await page.getByRole("button", { name: /^(Connect|连接)$/ }).click();
  await expect(pairing).toHaveCount(0);
  const connected = page.getByRole("button", {
    name: "Close session",
    exact: true,
  });
  async function attachSession(previous = 0) {
    await page
      .getByRole("combobox", { name: "Choose device", exact: true })
      .click();
    await page.getByRole("option", { name: "COM42", exact: true }).click();
    const open = page.getByRole("button", { name: "Open COM42", exact: true });
    await expect(open.or(connected)).toBeVisible();
    if (await open.isVisible()) await open.click();
    await expect(connected).toBeVisible();
    await expect.poll(() => subscriptions.slice(previous)).toContain(epoch);
  }
  await attachSession();
  const send = page.getByRole("region", { name: "Send", exact: true });
  const button = send.getByRole("button", { name: "Send", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft", exact: true });
  const checkReceipt = async (acceptedRange) => {
    await send.getByRole("button", { name: "Receipt", exact: true }).click();
    const receipt = page.getByRole("status", { name: "Receipt", exact: true });
    if (acceptedRange)
      await expect(receipt).toContainText(
        `Bytes accepted by backend: ${acceptedRange}`,
      );
    await expect(receipt).toContainText("Completed");
    await page.keyboard.press("Escape");
    await expect(receipt).toBeHidden();
  };
  const transmit = async (text) => {
    if (text) await draft.fill(text);
    await button.click();
    await checkReceipt();
  };
  const log = page.getByRole("log");
  async function sendSelection() {
    const { expectRawBytes } = await import("./browser/receive-view.ts");
    await page.waitForFunction(() => !!window.receiveSubscription);
    const original = "KEEP THIS DRAFT";
    await draft.fill(original);
    await expect(button).toBeEnabled();
    process.stdout.write("selection-ready\n");
    await expect(log).toContainText("AB");
    process.stdout.write("selection-first\n");
    await expectRawBytes(page, Buffer.from("ABCD\r\n"));

    const menu = page.getByRole("menu", { name: "Receive actions" });
    async function selectBC() {
      // 两次接收可能合并显示，也可能跨过静默间隔。按原始偏移定位 B 和 C。
      await log
        .locator('[data-direction="rx"] [data-hex-source]')
        .evaluateAll((rows) => {
          function at(offset) {
            for (const row of rows) {
              const index = offset - Number(row.dataset.hexByteStart);
              if (index >= 0 && index < Number(row.dataset.hexByteCount))
                return [row.firstChild, index * 3];
            }
            throw new Error("Missing selected RX byte");
          }
          const [head, from] = at(1);
          const [tail, to] = at(2);
          document.getSelection().setBaseAndExtent(head, from, tail, to + 2);
        });
      await log.press("Shift+F10");
    }
    const context = page.context();
    await context.grantPermissions(["clipboard-read", "clipboard-write"], {
      origin: new URL(url).origin,
    });
    await selectBC();
    await menu.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
    await page.getByRole("menuitem", { name: "HEX", exact: true }).click();
    await expect(
      page.getByText("Copied to clipboard", { exact: true }),
    ).toBeVisible();
    const hex = "42 43";
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toBe(hex);
    await context.clearPermissions();

    await selectBC();
    const title = "Preview send selection";
    await menu.getByRole("menuitem", { name: title }).click();
    const preview = page.getByRole("dialog", { name: title });
    await expect(preview.locator("pre")).toHaveText(hex);
    const description = await preview
      .locator('[data-slot="dialog-description"]')
      .innerText();
    const event = /^COM42 · 2 B · Event (\d+)$/.exec(description)?.[1];
    assert.ok(event, description);
    const unconfirmedTx = writes.length;
    assert.equal(unconfirmedTx, 0);
    const confirm = preview.getByRole("button", { name: "Confirm send" });
    await confirm.click();
    await expect(preview).toContainText("Bytes accepted by backend: [0, 2)");
    await expect(confirm).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(preview).toBeHidden();
    await expect(log).toBeFocused();
    await expect(draft).toHaveValue(original);
    assert.deepEqual(writes, [[sessionId, epoch]]);
    assert.deepEqual(subscriptions, [epoch]);
    return { selection: { event, hex, unconfirmedTx } };
  }
  async function confirmConfiguration(configuration) {
    await draft.fill("CHECK");
    await expect(button).toBeEnabled();
    process.stdout.write("draft-ready\n");
    await expect(log).toContainText("check-config");
    await expect(button).toBeDisabled();
    await page
      .getByRole("button", { name: "Connection parameters", exact: true })
      .click();
    const dialog = page.getByRole("dialog", {
      name: "Connection parameters",
      exact: true,
    });
    const apply = dialog.getByRole("button", { name: "Apply configuration" });
    const pending = "Connection parameters need confirmation";
    await expect(apply).toHaveAccessibleDescription(pending);
    await expect(apply).toBeEnabled();
    assert.deepEqual(configurations, []);
    assert.deepEqual(writes, []);
    await apply.click();
    await expect(dialog.getByText(pending, { exact: true })).toHaveCount(0);
    assert.equal(configurations.length, 1);
    const { expectedRevision, ...confirmed } = configurations[0];
    assert.match(expectedRevision, /^\d+$/);
    assert.deepEqual(confirmed, { sessionId, epoch, requested: configuration });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(button).toBeEnabled();
    await expect(draft).toHaveValue("CHECK");
    assert.deepEqual(writes, []);
    process.stdout.write(`configuration-confirmed ${expectedRevision}\n`);
    await expect(log).toContainText("write-ready");
    const independentModes = await checkIndependentModes();
    return {
      configuration: configurations[0],
      pendingDisabledSend: true,
      preservedDraft: true,
      independentModes,
    };
  }
  async function checkIndependentModes() {
    const { expectRawBytes } = await import("./browser/receive-view.ts");
    const received = Buffer.from("check-config\r\nwrite-ready\r\n");
    const rawSha256 = await expectRawBytes(page, received);
    const sendText = send.getByRole("radio", { name: "Text", exact: true });
    const preview = send.getByRole("note", { name: "Bytes to send" });
    await expect(draft).toHaveValue("CHECK");
    await expect(sendText).toBeChecked();
    const hex = send.getByRole("radio", { name: "HEX", exact: true });
    await hex.click();
    const valid = "43 48 45 43 4B";
    await expect(draft).toHaveValue(valid);
    const invalid = "43 48 4Z 43 4B";
    await draft.fill(invalid);
    await expect(button).toBeDisabled();
    const receive = page.getByRole("region", { name: "Receive", exact: true });
    const receiveHex = receive.getByRole("radio", { name: "HEX", exact: true });
    await expect(receiveHex).toBeChecked();
    const options = receive.getByRole("button", { name: "Display options" });
    await options.click();
    const width = page.getByRole("combobox", { name: "HEX bytes per line" });
    await width.click();
    await page.getByRole("option", { name: "8", exact: true }).click();
    await width.press("Escape");
    await expect(options).toBeFocused();
    const blocks = await log.locator("[data-hex-source]").allTextContents();
    const hexRows = blocks.flatMap((block) => block.split("\n"));
    const rowBytes = hexRows.map((row) => row.split(" ").length);
    assert.deepEqual(rowBytes, [8, 6, 8, 5]);
    assert.equal(
      hexRows.join(" ").replaceAll(" ", ""),
      received.toString("hex").toUpperCase(),
    );
    await expect(hex).toBeChecked();
    await expect(draft).toHaveValue(invalid);
    await expect(button).toBeDisabled();
    await receive.getByRole("radio", { name: "Text", exact: true }).click();
    await expect(log).toContainText("check-config");
    await expect(log).toContainText("write-ready");
    await expect(hex).toBeChecked();
    await expect(draft).toHaveValue(invalid);
    await expect(draft).toHaveAttribute("aria-invalid", "true");
    await expect(draft).toHaveAccessibleDescription(
      /Invalid HEX in the draft at character 8\./,
    );
    await draft.press("ControlOrMeta+Enter");
    await expect(draft).toHaveJSProperty("selectionStart", 7);
    await expect(draft).toHaveJSProperty("selectionEnd", 8);
    await expect(button).toBeDisabled();
    await page.keyboard.type("5");
    await expect(draft).toHaveValue(valid);
    await expect(preview).toHaveText("5 B");
    await expect(button).toBeEnabled();
    assert.deepEqual(writes, []);
    await transmit();
    assert.deepEqual(writes, [[sessionId, epoch]]);

    // 普通回车只编辑草稿。CRLF 追加在整份正文之后，接收区仍按原行宽显示 RX。
    const rx = log.locator('[data-direction="rx"] [data-hex-source]');
    await receiveHex.click();
    await sendText.click();
    await draft.fill("A");
    await draft.press("Enter");
    await page.keyboard.type("B");
    const lineDraft = "A\nB";
    await expect(draft).toHaveValue(lineDraft);
    await expect(preview).toHaveText("3 B");
    const ending = send.getByRole("combobox", { name: "Line ending" });
    await ending.click();
    await page.getByRole("option", { name: "CRLF", exact: true }).click();
    await expect(ending).toHaveText("CRLF");
    await expect(draft).toHaveValue(lineDraft);
    await expect(preview).toHaveText("5 B");
    await expect(sendText).toBeChecked();
    await expect(receiveHex).toBeChecked();
    await expect.poll(() => rx.allTextContents()).toEqual(blocks);
    await expect(button).toBeEnabled();
    assert.deepEqual(writes, [[sessionId, epoch]]);

    await draft.press("ControlOrMeta+Enter");
    // 两次发送都是 5 B，第二次必须等到新的接纳区间。
    await checkReceipt("[5, 10)");
    const lineHex = "41 0A 42 0D 0A";
    await expect(
      log.locator('[data-direction="tx"] [data-hex-source]'),
    ).toHaveText([valid, lineHex]);
    await expect.poll(() => rx.allTextContents()).toEqual(blocks);
    assert.deepEqual(writes, [
      [sessionId, epoch],
      [sessionId, epoch],
    ]);
    // textarea 显示为 LF，编辑末尾不能把已有 CRLF 变成 LF。
    await hex.click();
    await draft.fill("41 0D 0A 42");
    await sendText.click();
    await expect(draft).toHaveValue(lineDraft);
    await expect(preview).toHaveText("6 B");
    await draft.focus();
    await draft.evaluate((input) =>
      input.setSelectionRange(input.value.length, input.value.length),
    );
    await page.keyboard.type("C");
    await expect(draft).toHaveValue("A\nBC");
    await expect(preview).toHaveText("7 B");
    assert.equal(writes.length, 2);
    await draft.press("ControlOrMeta+Enter");
    await checkReceipt("[10, 17)");
    const editedHex = "41 0D 0A 42 43 0D 0A";
    await expect(
      log.locator('[data-direction="tx"] [data-hex-source]'),
    ).toHaveText([valid, lineHex, editedHex]);
    assert.deepEqual(writes[2], [sessionId, epoch]);
    await expect.poll(() => rx.allTextContents()).toEqual(blocks);

    // 行模式保留多行原稿，不能静默截断或按回车提交整份草稿。
    const line = send.getByRole("radio", { name: "Line", exact: true });
    await line.click();
    await expect(line).toBeChecked();
    await expect(draft).toHaveValue("A\nBC");
    await expect(button).toBeDisabled();
    await draft.press("Enter");
    await expect(draft).toHaveValue("A\nBC");
    await expect(button).toBeDisabled();
    assert.equal(writes.length, 3);
    await draft.clear();
    await expect(button).toBeDisabled();
    await draft.press("Enter");
    await expect(draft).toHaveValue("");
    assert.equal(writes.length, 3);
    await draft.fill("PING");
    await expect(ending).toHaveText("CRLF");
    await expect(preview).toHaveText("6 B");
    await expect(button).toBeEnabled();
    assert.equal(writes.length, 3);
    await draft.press("Enter");
    const accepted = "[17, 23)";
    await checkReceipt(accepted);
    const singleHex = "50 49 4E 47 0D 0A";
    await expect(
      log.locator('[data-direction="tx"] [data-hex-source]'),
    ).toHaveText([valid, lineHex, editedHex, singleHex]);
    await expect(receiveHex).toBeChecked();
    await expect.poll(() => rx.allTextContents()).toEqual(blocks);
    assert.equal(writes.length, 4);
    assert.deepEqual(writes[3], [sessionId, epoch]);
    return {
      rawSha256,
      rowBytes,
      draftHex: valid,
      editedHex,
      lineInput: { draft: lineDraft, ending: "CRLF", txHex: lineHex },
      singleLine: { draft: "PING", ending: "CRLF", txHex: singleHex, accepted },
    };
  }
  async function reconnect() {
    const nextEpoch = String(BigInt(epoch) + 1n);
    await transmit("FIRST");
    process.stdout.write("first-write\n");
    await expect(log).toContainText("before");
    process.stdout.write("before-visible\n");
    const stop = page.getByRole("button", { name: "Stop reconnecting" });
    await expect(stop).toHaveAccessibleDescription("Reopening the port");
    await expect(button).toBeDisabled();
    process.stdout.write("retry-visible\n");

    const history = page.getByRole("button", {
      name: "History before disconnect",
    });
    await expect(history).toBeVisible();
    await expect(connected).toBeVisible();
    await expect.poll(() => subscriptions).toContain(nextEpoch);
    process.stdout.write("history-available\n");
    await expect(log).toContainText("after");
    await expect(log).not.toContainText("before");
    await history.click();
    const previous = page.getByRole("dialog", {
      name: /History before disconnect.*Read only/,
    });
    await expect(previous.getByRole("log")).toContainText("before");
    await expect(previous.getByRole("log")).not.toContainText("after");
    await page.keyboard.press("Escape");
    await expect(previous).toBeHidden();
    assert.deepEqual(writes, [[sessionId, epoch]]);
    await transmit("SECOND");
    assert.deepEqual(writes, [
      [sessionId, epoch],
      [sessionId, nextEpoch],
    ]);
    return {
      retryDisabledSend: true,
      previousReadOnly: true,
      currentReceived: true,
    };
  }
  // 只在负载前后校准。供数期间不插入额外页面操作。
  async function sampleClock() {
    process.stdout.write("clock-ready\n");
    for (;;) {
      const request = await lines.next();
      assert.ok(!request.done, "Host ended during clock sampling");
      if (request.value === "clock-done") return;
      assert.equal(request.value, "clock");
      const now = await page.evaluate(() => performance.now());
      process.stdout.write(String(now) + "\n");
    }
  }
  async function receive() {
    const { checkSlowReceive } = await import("./browser/receive-view.ts");
    await page.waitForFunction(() => !!window.receiveSubscription);
    // 单行基准逐帧核对末行全文。CI 调度抖动可能超过默认的 100 ms 分行间隔。
    const terminal = page.getByRole("region", { name: "Receive", exact: true });
    await terminal.getByRole("button", { name: "Display options" }).click();
    const gap = page.getByRole("combobox", { name: "Receive idle gap" });
    await gap.click();
    await page.getByRole("option", { name: "1000 ms", exact: true }).click();
    await expect(gap).toHaveText("1000 ms");
    await gap.press("Escape");
    await expect(gap).toBeHidden();
    await page.evaluate(() => document.fonts.ready);
    await sampleClock();
    const diagnostics =
      process.env.SWB_TEST_RECEIVE_TASKS === "1"
        ? await page.context().newCDPSession(page)
        : undefined;
    let timing;
    let finishTrace;
    try {
      finishTrace = diagnostics
        ? await startReceiveTrace(page, diagnostics)
        : undefined;
      const traceFrames = process.env.SWB_TEST_RECEIVE_LONG_FRAMES === "1";
      if (traceFrames) await startFrameProbe(page, { sampleCallbacks: false });
      const report = await checkSlowReceive(page, browser, {
        ready: () => process.stdout.write("receive-ready\n"),
        tailInput: process.env.SWB_TEST_RECEIVE_TAIL_INPUT === "1",
        traceTextChanges: Boolean(diagnostics),
        printable: process.env.SWB_TEST_RECEIVE_PRINTABLE === "1",
        report: async (samples) => {
          samples.receiveIdleMs = 1000;
          timing = samples;
          if (traceFrames) {
            // 使用页面单调时钟对齐长帧，不额外轮询 DOM 或打印正文。
            samples.frameProbe = await page.evaluate(() =>
              window.finishWorkbenchFrameProbe(),
            );
          }
        },
      });
      assert.deepEqual(writes, []);
      assert.deepEqual(subscriptions, [epoch]);
      await sampleClock();
      const complete = finishTrace;
      finishTrace = undefined;
      await complete?.(report);
      return report;
    } catch (error) {
      // 失败时保留输入与投递时点，避免生成看似完整的成功收据。
      if (timing && finishTrace) {
        // 超时也保留已完成的分段，跟踪失败不得覆盖原始测试错误。
        await finishTrace(timing, { partial: true }).catch(() => {
          timing.writeTraceUnavailable = true;
        });
      }
      if (timing)
        await writeFile(
          join(output, "receive-timing.json"),
          JSON.stringify(timing),
        );
      throw error;
    } finally {
      await diagnostics?.detach();
    }
  }
  async function access() {
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await draft.fill("WEB");
    await expect(button).toBeEnabled();
    process.stdout.write("draft-ready\n");
    await expect(log).toContainText("monitor-only");
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription("Read only");
    await expect(draft).toHaveValue("WEB");
    assert.deepEqual(writes, []);
    await draft.selectText();
    const modifier = process.platform === "darwin" ? "Meta" : "Control";
    await page.keyboard.down(modifier);
    await page.keyboard.down("Enter");
    process.stdout.write("monitor-visible\n");
    await expect(button).toBeEnabled();
    await page.keyboard.down("Enter");
    await page.keyboard.up(modifier);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("WEB");
    assert.deepEqual(writes, []);
    await draft.press("ControlOrMeta+Enter");
    await checkReceipt();
    assert.deepEqual(writes, [[sessionId, epoch]]);
    process.stdout.write("browser-written\n");
    await expect(log).toContainText("control-ready");

    await page.getByRole("button", { name: "Activity", exact: true }).click();
    await page.getByRole("combobox", { name: "AI client to follow" }).click();
    await page.getByRole("option", { name: accessClient, exact: true }).click();
    await page
      .getByRole("button", { name: "Request control of COM42" })
      .click();
    process.stdout.write("takeover-requested\n");
    await expect(
      page.getByText("AI write access to this port was revoked."),
    ).toBeVisible();
    assert.equal(liveSockets.size, 2);
    process.stdout.write("takeover-visible\n");
    await expect.poll(() => liveSockets.size).toBe(0);
    process.stdout.write("browser-revoked\n");
    assert.deepEqual(writes, [[sessionId, epoch]]);
    assert.deepEqual(subscriptions, [epoch]);
    return {
      pairingLocale: "zh-CN",
      workspaceLocale: "en",
      heldShortcutIgnoredAfterUnlock: true,
      readOnlyRx: true,
      draftRetained: true,
      takeoverConfirmed: true,
      browserSocketsClosed: true,
    };
  }
  const result = accessClient
    ? await access()
    : receiveCheck
      ? await receive()
      : configurationCheck
        ? await confirmConfiguration(configurationCheck)
        : selectionCheck
          ? await sendSelection()
          : historyCheck
            ? await verifyHistory({
                page,
                transmit,
                reloadSession: async () => {
                  const previous = subscriptions.length;
                  await page.reload();
                  await attachSession(previous);
                },
                writes,
                sessionId,
                epoch,
                lines,
              })
            : await reconnect();
  await writeFile(
    join(output, "browser-receipt.json"),
    JSON.stringify(
      {
        subscriptions,
        writeEpochs: writes.map(([, value]) => value),
        ...result,
      },
      null,
      2,
    ) + "\n",
  );
} finally {
  if (receiveCheck || historyCheck) input.close();
  await browser.close();
}
