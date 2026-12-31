import assert from "node:assert/strict";
import { $, $$, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import {
  checkGlobalSendRaw,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import {
  codecDigest,
  codecLocators,
  codecSource,
  frameHex,
} from "../script-codec-scenario.ts";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import {
  openMenuItem,
  openTool,
  openVirtual,
  sendDraft,
} from "./workbench.mjs";

describe("native session frame decoding", () => {
  it("confirms the exact selected frame and returns the decoded reading without another send", async () => {
    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    const { session, read } = await virtualEchoRawProbe();
    const bytes = Buffer.from(frameHex.replaceAll(" ", ""), "hex");
    await click(
      byText("*[@role='radio']", "HEX", "//*[@data-panel-id='send']"),
    );
    await sendDraft().setValue(frameHex);
    await click($("button[aria-label='Send']"));
    await browser.waitUntil(async () => rawRxBytes(await read()).equals(bytes));
    const sample = await read();
    checkGlobalSendRaw(sample, bytes);
    const rx = sample.events.filter(({ kind }) => kind === "rx");
    const first = rx[0];
    const last = rx.at(-1);
    const range = `Bytes ${first.payload.byteStart} to ${last.payload.byteEnd} (exclusive), events ${first.eventSeq} to ${BigInt(last.eventSeq) + 1n} (exclusive)`;

    await openTool("Protocol framing");
    const length = $(codecLocators.length);
    await length.waitForDisplayed();
    await length.setValue(String(bytes.length));
    await click(dialogButton("Scan frames"));
    await byText("span", range, codecLocators.frame).waitForDisplayed();
    await click(byText("button", "Use in script", codecLocators.frame));
    await byText(
      "button",
      "Selected for script",
      codecLocators.frame,
    ).waitForDisplayed();
    await browser.keys(Key.Escape);
    await $("[role=dialog]").waitForExist({ reverse: true });

    await openTool("Run script");
    await byText("span", range, "//*[@role='dialog']").waitForDisplayed();
    const menu = dialogButton("Insert snippet");
    if (await menu.isDisplayed()) {
      const item = await openMenuItem(
        "[role=dialog] button[aria-haspopup=menu]",
        "Frame codec",
        "Insert snippet",
      );
      await click(item);
    } else {
      await click(dialogButton("Frame codec"));
    }
    // WebKit 不一定把 CodeMirror 绘制的选区暴露给 window.getSelection()。
    // 先核对可见选区，再逐字检查替换后的脚本，任何选错范围都不能运行。
    await $(".script-source-editor .cm-selectionBackground").waitForDisplayed();
    await click(dialogButton("Insert session frame"));
    await click($(codecLocators.review));
    await click($(codecLocators.sourceToggle));
    const reviewed = $(codecLocators.confirm + "//details//pre/code");
    await reviewed.waitForDisplayed();
    assert.equal(await reviewed.getProperty("textContent"), codecSource);
    const digest = $(codecLocators.digest);
    await digest.waitForDisplayed();
    assert.equal(await digest.getText(), codecDigest);
    await click(byText("button", "Run script", codecLocators.confirm));
    await byText(
      "*[@role='status']",
      "Completed",
      "//*[@role='dialog']",
    ).waitForDisplayed();
    const output = $(codecLocators.output + "//pre");
    await output.waitForDisplayed();
    const logs = await $$(codecLocators.output + "//ol/li");
    assert.equal(logs.length, 1);
    assert.equal(
      await logs[0].getProperty("textContent"),
      frameHex.toLowerCase(),
    );
    assert.deepEqual(JSON.parse(await output.getProperty("textContent")), {
      channel: 1,
      reading: 2,
    });
    await click($(codecLocators.hostTrigger));
    await $(codecLocators.host).waitForDisplayed();
    assert.ok(
      (await $(codecLocators.host).getText()).includes(
        `Session ${session.sessionId} · Epoch ${session.sessionEpoch}`,
      ),
    );
    checkGlobalSendRaw(await read(), bytes);
  });
});
