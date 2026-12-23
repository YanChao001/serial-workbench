import assert from "node:assert/strict";
import { statSync } from "node:fs";
import { $, browser } from "@wdio/globals";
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
const slider = () => $(chart + "//*[@role='slider']");
const values = [41, 53, 71, 82, 95, 106];
const reading = (frame) => `Frame ${frame} · sample ${values[frame - 1]} V`;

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
  await click(byText("summary", "Live field chart", dialog));
  await click(byText("button", "Start sampling", chart));
}

async function waitForSamples(count) {
  await byText(
    "*[@role='status']",
    `${count} retained / ${count} sampled`,
    chart,
  ).waitForDisplayed();
}

async function sampleInBackground(deviceId, peer, drive, primary, onReturn) {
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
    const focus = await drive("F4", "Choose device");
    assert.notEqual(focus.window, primary);
    assert.ok(await selector.isFocused());

    // 留在次窗口读同一会话的 Raw 流，避免切回主窗取样打断观察。
    const offset = statSync(process.env.SWB_E2E_ORCA_LOG).size;
    const extra = Buffer.from(values.slice(5));
    await peer.write(extra);
    const received = await browser.waitUntil(async () => {
      const rx = rawRxBytes(await read());
      return rx.equals(extra) && rx;
    });
    const quiet = await drive("observe", focus.name, String(offset));
    assert.equal(quiet.window, focus.window);
    assert.equal(quiet.utterances, 0);
    assert.ok(await selector.isFocused());
    // 保持两窗同时存在，避免销毁次窗口干扰读屏器切换活动上下文。
    const returned = await drive("alt+Tab", "Frame cursor", primary);
    assert.equal(returned.window, primary);
    assert.equal(returned.role, "slider");
    await browser.switchToWindow(main);
    try {
      await onReturn();
    } catch (error) {
      console.error("Orca after Alt+Tab", returned.focusTrace);
      throw error;
    }
    return { focus, returned, rx: [...received], utterances: quiet.utterances };
  } finally {
    if ((await browser.getWindowHandle()) !== main)
      await activateWindow(main, "main");
    await nativeValue("plugin:window|close", { label: "secondary" });
    await browser.waitUntil(
      async () => (await browser.getWindowHandles()).length === 1,
    );
  }
}

export function chartSpeech(deviceId, drive) {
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

    const moves = [];
    async function checkFrame(frame) {
      const cursor = slider();
      assert.ok(await cursor.isFocused());
      assert.equal(
        await cursor.getAttribute("aria-valuenow"),
        String(frame - 1),
      );
      assert.equal(await cursor.getAttribute("aria-valuetext"), reading(frame));
    }
    async function move(key, frame) {
      await browser.execute(
        (node) => {
          const changes = [];
          const observer = new MutationObserver((records) => {
            for (const record of records) {
              changes.push([
                record.attributeName,
                record.oldValue,
                node.getAttribute(record.attributeName),
              ]);
            }
          });
          observer.observe(node, {
            attributeOldValue: true,
            attributeFilter: ["aria-valuenow", "aria-valuetext"],
          });
          window.finishCursorObservation = () => {
            observer.disconnect();
            delete window.finishCursorObservation;
            return changes;
          };
        },
        await slider(),
      );
      let control, changes;
      try {
        control = await drive(key, "Frame cursor", reading(frame));
      } finally {
        changes = await browser.execute(() => window.finishCursorObservation());
        if (!control) console.error("Missing cursor speech", key, changes);
      }
      control.changes = changes;
      if (control.readings !== 1)
        console.error("Orca cursor", JSON.stringify(control));
      assert.equal(control.role, "slider");
      await checkFrame(frame);
      moves.push(control);
    }
    await move("Tab", 3);
    const offset = statSync(process.env.SWB_E2E_ORCA_LOG).size;
    for (const count of [4, 5]) {
      await peer.write(Buffer.from([values[count - 1]]));
      await waitForSamples(count);
      await checkFrame(3);
    }
    const quiet = await drive("observe", "Frame cursor", String(offset));
    assert.equal(quiet.role, "slider");
    assert.equal(quiet.utterances, 0);
    // 同一个焦点连续往返，收集每次按键对应的属性、系统通知和实际读数。
    for (let round = 0; round < 3; round++) {
      await move("Home", 1);
      await move("Right", 2);
      await move("End", 5);
      await move("Left", 4);
    }
    const primary = quiet.window;
    const background = await sampleInBackground(
      deviceId,
      peer,
      drive,
      primary,
      async () => {
        await waitForSamples(values.length);
        await checkFrame(4);
        await move("End", values.length);
      },
    );
    assert.ok(moves.every(({ window }) => window === primary));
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
    return {
      moves,
      background,
      whileReceiving: quiet.utterances,
      rx: [...rawRxBytes(page)],
      writes,
    };
  });
}
