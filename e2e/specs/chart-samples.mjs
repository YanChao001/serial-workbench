import assert from "node:assert/strict";
import { $, browser } from "@wdio/globals";
import { values, reading } from "../chart-focus.mjs";
import { fieldDraftPrompt } from "../chart-draft-locators.ts";
import { withFileTransferPeer } from "../file-transfer-peer.mjs";
import { deviceRawProbe, rawRxBytes } from "../global-send.mjs";
import { ready } from "../helpers.mjs";
import { activateWindow, nativeValue } from "../settings.mjs";
import { codecLocators } from "../script-codec-scenario.ts";
import { dialog } from "./marketplace-controls.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import { connectTcp, openTool } from "./workbench.mjs";

const chart =
  dialog + "//details[./summary[normalize-space()='Live field chart']]";
export const slider = () => $(chart + "//*[@role='slider']");

// 在长对话框里先完成滚动，再让 WebDriver 单击。避免展开时点击落到相邻协议。
async function clickChartControl(control) {
  await control.waitForDisplayed();
  await control.waitForEnabled();
  await browser.execute((node) => {
    node.scrollIntoView({ block: "center", behavior: "instant" });
  }, control);
  await browser.waitUntil(() =>
    browser.execute((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return node.contains(
        document.elementFromPoint(x + width / 2, y + height / 2),
      );
    }, control),
  );
  await control.click();
}

async function startChart() {
  await openTool("Protocol framing");
  const length = $(codecLocators.length);
  await length.waitForDisplayed();
  await length.setValue("1");
  await click(dialogButton("Scan frames"));
  await byText("code", "29", dialog).waitForDisplayed();
  const definition = $(
    dialog + "//label[./span[normalize-space()='Field definition']]/textarea",
  );
  await definition.waitForDisplayed();
  await definition.setValue(
    JSON.stringify({
      version: "1",
      byteLength: 1,
      fields: [
        {
          id: "sample",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
          unit: "V",
        },
      ],
    }),
  );
  await clickChartControl(byText("summary", "Live field chart", dialog));
  await clickChartControl(byText("button", "Start sampling", chart));
  await byText("button", "Stop sampling", chart).waitForDisplayed();
}

export async function waitForSamples(count) {
  await byText(
    "*[@role='status']",
    `${count} retained / ${count} sampled`,
    chart,
  ).waitForDisplayed();
}

export async function checkFrame(frame) {
  const cursor = slider();
  assert.ok(await cursor.isFocused());
  assert.equal(await cursor.getAttribute("aria-valuenow"), String(frame - 1));
  assert.equal(await cursor.getAttribute("aria-valuetext"), reading(frame));
}

export async function inSecondary(deviceId, peer, run) {
  const main = await browser.getWindowHandle();
  await nativeValue("open_other_window");
  await browser.waitUntil(
    async () => (await browser.getWindowHandles()).length === 2,
  );
  const other = (await browser.getWindowHandles()).find((id) => id !== main);
  assert.ok(other);
  try {
    await browser.switchToWindow(other);
    await ready("secondary");
    await activateWindow(other, "secondary");
    const selector = $(".workbench-device-select");
    await selector.waitForDisplayed();
    const { read } = await deviceRawProbe(deviceId);

    // 留在次窗口读同一会话的 Raw 流，避免切回主窗取样打断观察。
    async function receiveLast() {
      const extra = Buffer.from(values.slice(5));
      await peer.write(extra);
      const received = await browser.waitUntil(async () => {
        const rx = rawRxBytes(await read());
        return rx.equals(extra) && rx;
      });
      return [...received];
    }
    return await run({ main, selector, receiveLast });
  } finally {
    if ((await browser.getWindowHandle()) !== main)
      await activateWindow(main, "main");
    await nativeValue("plugin:window|close", { label: "secondary" });
    await browser.waitUntil(
      async () => (await browser.getWindowHandles()).length === 1,
    );
  }
}

export function withChartSamples(deviceId, run) {
  return withFileTransferPeer(async (peer) => {
    await connectTcp(peer.port);
    await peer.connected();
    const { read } = await deviceRawProbe(deviceId);
    // 只让对端送入一个锚点。扫描后分批追加，避免把分帧页的末帧当作首个样本。
    await peer.write(Buffer.from(values.slice(0, 1)));
    await browser.waitUntil(async () =>
      rawRxBytes(await read()).equals(Buffer.from([values[0]])),
    );
    await startChart();
    await waitForSamples(1);
    await peer.write(Buffer.from(values.slice(1, 3)));
    await waitForSamples(3);

    const result = await run(peer);
    await click(byText("button", "Stop sampling", chart));
    const page = await read();
    assert.deepEqual(rawRxBytes(page), Buffer.from(values));
    const writes = page.events.filter(
      (e) => e.kind === "tx" || e.kind === "tx_intent",
    ).length;
    assert.equal(writes, 0);
    assert.equal(peer.received(), 0);
    await click($(dialog).$("button[data-slot='dialog-close']"));
    await click(byText("button", "Discard and continue", fieldDraftPrompt));
    await $(dialog).waitForExist({ reverse: true });
    await click($("button[aria-label='Close session']"));
    return { ...result, rx: [...rawRxBytes(page)], writes };
  });
}

export async function focusPause() {
  const pause = byText("button", "Pause chart follow", chart);
  await pause.waitForEnabled();
  await browser.execute(() => {
    const button = [
      ...document.querySelectorAll('[role="dialog"] button'),
    ].find(
      (node) =>
        node.textContent.trim() === "Pause chart follow" &&
        node.getClientRects().length,
    );
    if (!button) throw new Error("Expected a visible chart follow control");
    button.focus();
  });
  assert.ok(await pause.isFocused());
}
