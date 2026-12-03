import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { $, browser } from "@wdio/globals";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import { globalSendRawReader } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click } from "./reference-plugin.mjs";
import { openVirtual, openWorkspaceMenuItem, sendDraft } from "./workbench.mjs";

const passive = "//section[@aria-label='Replay']";
const peer =
  "//section[@aria-labelledby=//h2[normalize-space()='Recorded peer']/@id]";

const archiveDigests = (recording) =>
  Object.fromEntries(
    readdirSync(recording)
      .sort()
      .map((name) => [name, fileSha256(join(recording, name))]),
  );

async function chooseRecording(menuItem, action, path = "") {
  const button = await openWorkspaceMenuItem(menuItem);
  const evidence = await selectNativeFile(button, action, path);
  assert.ok(evidence.returnedFocus && !evidence.openedNext);
  return evidence;
}

describe(`${nativeFilePickerPlatform} native recorded peer`, () => {
  it("reads and simulates the same native recording without sending to the live session", async () => {
    const recording = process.env.SWB_E2E_OFFLINE_RECORDING;
    const artifacts = process.env.STARTER_E2E_RECORDED_PEER_DIR;
    assert.equal(basename(recording), "示例录制");
    const before = archiveDigests(recording);
    assert.ok(Object.keys(before).length >= 2);

    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    const readLiveRaw = await globalSendRawReader();

    const pickers = {};
    pickers.passive = await chooseRecording("Open replay", "Folder", recording);
    await $(passive).waitForDisplayed();
    const browse = $(`${passive}//button[@aria-label='Browse archive']`);
    await browser.waitUntil(
      async () =>
        (await browse.isDisplayed()) &&
        (await browse.getAttribute("aria-disabled")) !== "true",
      { timeoutMsg: "The passive replay did not make its archive available" },
    );
    await click(browse);
    const range = byText("*[@role='status']", "1–3 / 3", passive);
    await range.waitForDisplayed();
    const passiveBytes = byText("*", "OK", passive + "//*[@role='log']");
    await passiveBytes.waitForDisplayed();
    const draft = sendDraft();
    await draft.waitForEnabled();
    await draft.setValue("Passive replay draft");
    assert.equal(await draft.getValue(), "Passive replay draft");
    const passiveSend = $(".workbench-send-button");
    await passiveSend.waitForDisplayed();
    await browser.waitUntil(
      async () => {
        const description = await passiveSend.getAttribute("aria-describedby");
        const reason = await browser.execute(
          (id) => document.getElementById(id)?.textContent.trim(),
          description,
        );
        return reason === "Read only" && !(await passiveSend.isEnabled());
      },
      {
        timeoutMsg:
          "The passive replay must keep the ordinary send action disabled as read only",
      },
    );

    pickers.cancelPeer = await chooseRecording(
      "Simulate recorded peer",
      "Cancel",
    );
    await range.waitForDisplayed();
    assert.equal(await $(peer).isExisting(), false);
    pickers.peer = await chooseRecording(
      "Simulate recorded peer",
      "Folder",
      recording,
    );
    await $(peer).waitForDisplayed();
    const title = byText("*[@role='tab']", "Recorded peer · 示例录制");
    await title.waitForDisplayed();
    assert.equal(await title.getAttribute("aria-selected"), "true");
    assert.equal(await $(".workbench-send").isExisting(), false);

    const input = $(
      `${peer}//textarea[@id=//label[normalize-space()='Input HEX']/@for]`,
    );
    const send = byText("button", "Send to simulated peer", peer);
    const status = (text) => byText("*[@role='status']", text, peer);
    const submit = async (bytes) => {
      await input.waitForEnabled();
      await input.setValue(bytes);
      await click(send);
    };
    const noResponse = byText(
      "p",
      "No recorded response for this submission.",
      peer,
    );
    await status(
      "0 requests matched · 3 bytes left in the current request",
    ).waitForDisplayed();
    await submit("01");
    const afterPrefix = status(
      "0 requests matched · 2 bytes left in the current request",
    );
    await afterPrefix.waitForDisplayed();
    await noResponse.waitForDisplayed();
    await submit("FF");
    const mismatch = byText(
      "*[@role='alert']",
      "Input differs at byte 2 of the recorded request. The matching position is unchanged.",
      peer,
    );
    await mismatch.waitForDisplayed();
    assert.equal(await input.getValue(), "FF");
    assert.equal(await afterPrefix.isDisplayed(), true);
    assert.equal(await noResponse.isDisplayed(), true);

    await submit("02 03");
    await status("All recorded requests matched.").waitForDisplayed();
    const response = byText("code", "4F 4B 0A", peer);
    await response.waitForDisplayed();
    const originalRecord = byText("span", "RX · record 3", peer);
    await originalRecord.waitForDisplayed();
    await send.waitForEnabled({ reverse: true });
    assert.equal(await mismatch.isExisting(), false);

    await click($("button[aria-label='Close session']"));
    await status("The simulated peer is closed.").waitForDisplayed();
    assert.equal(await response.isExisting(), false);
    const live = await readLiveRaw();
    assert.deepEqual(
      live.events,
      [],
      "The replay modes must not touch the live Raw session",
    );
    assert.deepEqual(
      archiveDigests(recording),
      before,
      "The original recording changed",
    );

    const receipt = {
      candidate: process.env.GITHUB_SHA,
      platform: nativeFilePickerPlatform,
      architecture: process.arch,
      recording: { name: basename(recording), files: before, preserved: true },
      pickers,
      passive: { archiveRange: "1–3 / 3", receivedText: "OK", readOnly: true },
      peer: {
        requestHex: "01 02 03",
        prefixHex: "01",
        mismatchHex: "FF",
        mismatchOffset: 1,
        responseHex: "4F 4B 0A",
        responseRecord: "3",
        closed: true,
      },
      virtualEcho: { newRawEvents: live.events.length },
    };
    writeFileSync(
      join(artifacts, "native-recorded-peer.json"),
      JSON.stringify(receipt, null, 2),
      { flag: "wx" },
    );
  });
});
