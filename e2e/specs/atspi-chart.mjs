import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { $, browser } from "@wdio/globals";
import { fieldDraftPrompt } from "../chart-draft-locators.ts";
import { withFileTransferPeer } from "../file-transfer-peer.mjs";
import { deviceRawProbe, rawRxBytes } from "../global-send.mjs";
import { codecLocators } from "../script-codec-scenario.ts";
import { dialog } from "./marketplace-controls.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import { connectTcp, openTool } from "./workbench.mjs";

const chart =
  dialog + "//details[./summary[normalize-space()='Live field chart']]";
const slider = () => $(chart + "//input[@type='range']");
const values = [41, 53, 71, 82, 95];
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

// 在同一个 WebKitGTK 窗口内隔离浏览器属性事件。此处不读取工作台会话数据。
async function compareSliderEvents() {
  const log = process.env.SWB_E2E_ORCA_LOG;
  const steps = [
    "value",
    "default",
    "text",
    "value text",
    "text value default",
    "value text default",
    "text value",
    "text value default",
  ];
  for (const native of [true, false]) {
    await browser.execute((native) => {
      const probe = document.createElement(native ? "input" : "div");
      probe.id = "swb-slider-probe";
      probe.setAttribute("aria-label", "Probe slider");
      if (native) {
        probe.type = "range";
        probe.min = "0";
        probe.max = "10";
        probe.value = "0";
        probe.defaultValue = "0";
      } else {
        probe.tabIndex = 0;
        probe.setAttribute("role", "slider");
        probe.setAttribute("aria-valuemin", "0");
        probe.setAttribute("aria-valuemax", "10");
        probe.setAttribute("aria-valuenow", "0");
        probe.textContent = "Probe";
      }
      probe.setAttribute("aria-valuetext", "Probe 0");
      probe.style.cssText =
        "position:fixed;inset:8px auto auto 8px;z-index:9999;width:150px;";
      document.body.append(probe);
      probe.focus();
    }, native);
    try {
      await new Promise((resolve) => setTimeout(resolve, 900));
      for (const [i, step] of steps.entries()) {
        if (!native && step === "default") continue;
        const offset = statSync(log).size;
        const focus = await browser.execute(
          (step, v) => {
            const probe = document.getElementById("swb-slider-probe");
            for (const prop of step.split(" ")) {
              if (prop === "value") {
                if (probe instanceof HTMLInputElement) probe.value = v;
                else probe.setAttribute("aria-valuenow", v);
              } else if (prop === "default") {
                if (probe instanceof HTMLInputElement) probe.defaultValue = v;
              } else probe.setAttribute("aria-valuetext", "Probe " + v);
            }
            return document.activeElement === probe;
          },
          step,
          String(i + 1),
        );
        await new Promise((resolve) => setTimeout(resolve, 650));
        const events = readFileSync(log)
          .subarray(offset)
          .toString()
          .split("\n")
          .filter((line) => /SPEECH OUTPUT:|accessible-value/.test(line))
          .map((line) => line.slice(0, 160));
        console.log(
          "SWB_SLIDER",
          JSON.stringify({ native, step, focus, events }),
        );
      }
    } finally {
      await browser.execute(() =>
        document.getElementById("swb-slider-probe").remove(),
      );
    }
  }
}

export function chartSpeech(deviceId, drive) {
  return withFileTransferPeer(async (peer) => {
    await compareSliderEvents();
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
      assert.equal(await cursor.getValue(), String(frame - 1));
      assert.equal(await cursor.getAttribute("aria-valuetext"), reading(frame));
    }
    async function move(key, frame) {
      const control = await drive(key, "Frame cursor", reading(frame));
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
    // 同一个焦点连续往返，捕获偶发的重复读数。任一次失败即停止。
    for (let round = 0; round < 3; round++) {
      await move("Home", 1);
      await move("Right", 2);
      await move("End", 5);
      await move("Left", 4);
    }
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
      whileReceiving: quiet.utterances,
      rx: [...rawRxBytes(page)],
      writes,
    };
  });
}
