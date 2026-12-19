import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import {
  checkGlobalSendRaw,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { archiveDigests } from "../recording-evidence.mjs";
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
const settlement = () => byText("p[@role='status']", receiptText, tool);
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
    const { read: readRaw, session } = await virtualEchoRawProbe();
    const { baudRate, dataBits, parity, stopBits } = session.configuration;
    const parityCode = {
      none: "N",
      even: "E",
      odd: "O",
      mark: "M",
      space: "S",
    }[parity];
    const stopBitCount = { one: "1", onePointFive: "1.5", two: "2" }[stopBits];
    assert.ok(
      parityCode && stopBitCount,
      "Expected a serial line configuration",
    );
    const targetLabel = `${session.deviceId} · ${baudRate} / ${dataBits}${parityCode}${stopBitCount}`;

    await openTool(title);
    const choose = $(`${tool}//button[@aria-label='Choose recording']`);
    const source = $(
      `${tool}//input[@readonly][@id=//label[normalize-space()='Recording']/@for]`,
    );
    const preview = byText("button", "Generate preview", tool);
    const confirm = byText("button", "Confirm and transmit", tool);
    await confirm.waitForEnabled({ reverse: true });

    await choose.waitForDisplayed();
    await choose.waitForEnabled();
    const cancelled = await selectNativeFile(await choose, "Cancel", "");
    await choose.waitForEnabled();
    await source.waitForDisplayed();
    assert.equal(await source.getValue(), "");
    const picked = await selectNativeFile(await choose, "Folder", recording);
    await browser.waitUntil(
      async () => (await source.getValue()) === basename(recording),
      {
        timeoutMsg: "The selected recording was not shown in the file field",
      },
    );
    assert.equal(cancelled.owner, picked.owner);
    assert.ok(cancelled.returnedFocus && picked.returnedFocus);

    const target = $(
      `${tool}//button[@role='combobox'][@id=//label[normalize-space()='Writable session']/@for]`,
    );
    await click(target);
    const liveTarget = byText("*[@role='option']", targetLabel);
    await click(liveTarget);
    await browser.waitUntil(
      async () => (await target.getText()) === targetLabel,
      {
        timeoutMsg:
          "The selected session did not show its current Host configuration",
      },
    );

    async function checkPreview(rate) {
      await click(preview);
      await byText(
        "p",
        `Target · ${session.deviceId} · Session ${session.sessionId} · Epoch ${session.sessionEpoch}`,
        finalBytes,
      ).waitForDisplayed();
      await byText(
        "p",
        `TX · 3 bytes at ${rate} B/s`,
        finalBytes,
      ).waitForDisplayed();
      await byText("code", "01 02 03", finalBytes).waitForDisplayed();
      await confirm.waitForEnabled();
    }
    await checkPreview(1024);
    await byText(
      "li",
      "Record 1 · source bytes [0, 3)",
      finalBytes,
    ).waitForDisplayed();
    const afterFirstPreview = await readRaw();
    assert.deepEqual(afterFirstPreview.events, []);

    const rate = $(
      `${tool}//label[span[normalize-space()='Speed (bytes/s)']]/input`,
    );
    await rate.setValue("2048");
    await $(finalBytes).waitForDisplayed({ reverse: true });
    await confirm.waitForEnabled({ reverse: true });
    const afterEdit = await readRaw();
    assert.deepEqual(afterEdit.events, []);

    await checkPreview(2048);
    const beforeConfirmation = await readRaw();
    assert.deepEqual(beforeConfirmation.events, []);

    await click(confirm);
    await settlement().waitForDisplayed();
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
    // Reopening the tool mounts a new dialog and status element.
    await settlement().waitForDisplayed();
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
        target: targetLabel,
        configuration: { baudRate, dataBits, parity, stopBits },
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
