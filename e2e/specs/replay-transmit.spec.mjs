import assert from "node:assert/strict";
import { readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import {
  checkGlobalSendRaw,
  globalSendRawReader,
  rawRxBytes,
} from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { hostQuery } from "../settings.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click } from "./reference-plugin.mjs";
import { openTool, openVirtual } from "./workbench.mjs";

const title = "Transmit recorded TX";
const dialog = (name) =>
  `//*[@role='dialog'][@aria-labelledby=//*[@data-slot='dialog-title'][normalize-space()=${JSON.stringify(name)}]/@id]`;
const tool = dialog(title);
const finalBytes = `${tool}//section[@aria-label='Final bytes']`;
const receiptText = "Completed · Accepted 3 of 3 bytes · 0 unknown";
const archiveDigests = (recording) =>
  Object.fromEntries(
    readdirSync(recording)
      .sort()
      .map((name) => [name, fileSha256(join(recording, name))]),
  );

async function closeDialog(scope) {
  await browser.keys(Key.Escape);
  await $(scope).waitForDisplayed({ reverse: true });
}

describe(`${nativeFilePickerPlatform} native TX replay`, () => {
  it("sends only the latest confirmed bytes to the chosen live session", async () => {
    const recording = process.env.SWB_E2E_OFFLINE_RECORDING;
    assert.equal(basename(recording), "示例录制");
    const archive = archiveDigests(recording);
    assert.ok(Object.keys(archive).length >= 2);

    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    const readRaw = await globalSendRawReader();

    await openTool(title);
    const choose = byText("button", "Choose recording", tool);
    const preview = byText("button", "Generate preview", tool);
    const confirm = byText("button", "Confirm and transmit", tool);
    await confirm.waitForEnabled({ reverse: true });

    const cancelled = await selectNativeFile(choose, "Cancel", "");
    await choose.waitForEnabled();
    assert.equal(
      await byText("span", basename(recording), tool).isExisting(),
      false,
    );
    const picked = await selectNativeFile(choose, "Folder", recording);
    await byText("span", basename(recording), tool).waitForDisplayed();
    assert.equal(cancelled.owner, picked.owner);
    assert.ok(cancelled.returnedFocus && picked.returnedFocus);

    const target = $(
      `${tool}//button[@role='combobox'][@aria-labelledby=//span[normalize-space()='Writable session']/@id]`,
    );
    await click(target);
    const liveTarget = $(
      "//*[@role='option'][contains(normalize-space(), 'virtual:echo') and contains(normalize-space(), '115200')]",
    );
    await click(liveTarget);
    const selectedTarget = await target.getText();
    assert.match(selectedTarget, /virtual:echo.*115200/);

    await click(preview);
    await byText(
      "p",
      "TX · 3 bytes at 1024 B/s",
      finalBytes,
    ).waitForDisplayed();
    await byText("code", "01 02 03", finalBytes).waitForDisplayed();
    await byText(
      "li",
      "Record 1 · source bytes [0, 3)",
      finalBytes,
    ).waitForDisplayed();
    await confirm.waitForEnabled();
    const afterFirstPreview = await readRaw();
    assert.deepEqual(afterFirstPreview.events, []);

    const rate = $(
      `${tool}//input[@id=//label[normalize-space()='Speed (bytes/s)']/@for]`,
    );
    await rate.setValue("2048");
    await $(finalBytes).waitForDisplayed({ reverse: true });
    await confirm.waitForEnabled({ reverse: true });
    const afterEdit = await readRaw();
    assert.deepEqual(afterEdit.events, []);

    await click(preview);
    await byText(
      "p",
      "TX · 3 bytes at 2048 B/s",
      finalBytes,
    ).waitForDisplayed();
    await byText("code", "01 02 03", finalBytes).waitForDisplayed();
    await confirm.waitForEnabled();
    const beforeConfirmation = await readRaw();
    assert.deepEqual(beforeConfirmation.events, []);

    await click(confirm);
    const settlement = byText("p[@role='status']", receiptText, tool);
    await settlement.waitForDisplayed();
    const expected = Buffer.from([1, 2, 3]);
    let delivered;
    await browser.waitUntil(
      async () => {
        delivered = await readRaw();
        return rawRxBytes(delivered).length >= expected.length;
      },
      { timeoutMsg: "Virtual Echo did not receive the confirmed bytes" },
    );
    checkGlobalSendRaw(delivered, expected);
    const { operationId } = delivered.events.find(
      ({ kind }) => kind === "tx",
    ).payload;

    await closeDialog(tool);
    await openTool("Tasks");
    const tasks = dialog("Tasks");
    await byText("*", title, tasks).waitForDisplayed();
    await closeDialog(tasks);
    await openTool(title);
    await settlement.waitForDisplayed();
    const saved = await hostQuery("operation.get", "host", undefined, {
      operationId,
    });
    assert.equal(saved.kind, "operation");
    const settled = saved.value.operation;
    assert.equal(settled.operationId, operationId);
    assert.equal(settled.actionId, "replay.transmit");
    assert.equal(settled.state, "succeeded");
    assert.equal(settled.result.kind, "file_transfer");
    const { requested, accepted, unknown } = settled.result.value;
    assert.deepEqual(
      { requested, accepted, unknown },
      { requested: "3", accepted: "3", unknown: "0" },
    );
    checkGlobalSendRaw(await readRaw(), expected);
    assert.deepEqual(archiveDigests(recording), archive);

    const artifacts = process.env.STARTER_E2E_REPLAY_TRANSMIT_DIR;
    const receipt = {
      candidate: process.env.GITHUB_SHA,
      platform: nativeFilePickerPlatform,
      architecture: process.arch,
      recording: { name: basename(recording), files: archive, preserved: true },
      pickers: { cancelled, picked },
      preview: {
        target: selectedTarget,
        direction: "tx",
        bytesHex: "01 02 03",
        record: "1",
        byteRange: ["0", "3"],
        speeds: ["1024", "2048"],
        invalidatedOnEdit: true,
        rawEventsBeforeConfirmation: beforeConfirmation.events.length,
      },
      transmission: {
        operationId,
        requested,
        accepted,
        unknown,
        txEvents: 1,
        echoHex: rawRxBytes(delivered).toString("hex"),
        recoveredThroughTasks: true,
      },
    };
    writeFileSync(
      join(artifacts, "native-replay-transmit.json"),
      JSON.stringify(receipt, null, 2),
      { flag: "wx" },
    );
  });
});
