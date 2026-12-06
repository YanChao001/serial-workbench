import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, browser } from "@wdio/globals";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import { navigate, ready } from "../helpers.mjs";
import { hostQuery, nativeValue } from "../settings.mjs";
import { selectNativeFile } from "./native-file-picker.mjs";
import { byText, click, installPlugin } from "./reference-plugin.mjs";
import { openWorkspaceMenuItem } from "./workbench.mjs";

const replay = "//section[@aria-label='Replay']";
const dialog =
  "//*[@role='dialog' and .//*[@data-slot='dialog-title' and normalize-space()='Replay field chart']]";
const replayButton = (label) => $(`${replay}//button[@aria-label="${label}"]`);

function readMeasurement(file) {
  const bytes = readFileSync(file);
  const dataOffset = (address) =>
    address + 24 + 8 * Number(bytes.readBigUInt64LE(address + 16));
  const link = (address, index) =>
    Number(bytes.readBigUInt64LE(address + 24 + 8 * index));
  const block = (address, id) =>
    assert.equal(bytes.toString("ascii", address, address + 4), id);
  assert.equal(bytes.toString("ascii", 0, 16), "MDF     4.10    ");
  block(64, "##HD");
  const dataGroup = link(64, 0);
  block(dataGroup, "##DG");
  const channelGroup = link(dataGroup, 1);
  block(channelGroup, "##CG");
  const group = dataOffset(channelGroup);
  assert.equal(bytes.readBigUInt64LE(group + 8), 3n);
  const recordSize = bytes.readUInt32LE(group + 24);
  const invalidation = bytes.readUInt32LE(group + 28);
  assert.equal(recordSize, 88);
  assert.equal(invalidation, 2);
  const data = link(dataGroup, 2);
  block(data, "##DT");
  const first = dataOffset(data);
  assert.equal(bytes.length - first, 3 * (recordSize + invalidation));
  const rows = [0, 1, 2].map((index) => {
    const row = first + index * (recordSize + invalidation);
    assert.equal(bytes.readUInt16LE(row + recordSize), 0);
    const exact = (column) =>
      bytes.readBigUInt64LE(row + 8 * column).toString();
    return {
      elapsedNs: exact(1),
      voltage: bytes.readDoubleLE(row + 16),
      frame: exact(3),
      eventStart: exact(4),
      eventEnd: exact(5),
      byteStart: exact(6),
      byteEnd: exact(7),
      firstRecord: exact(9),
      lastRecord: exact(10),
    };
  });
  return {
    startTimeNs: bytes.readBigUInt64LE(dataOffset(64)).toString(),
    rows,
  };
}

export async function saveReplayMdf4(directory) {
  const fixture = JSON.parse(
    readFileSync(join(directory, "mdf4-inputs.json"), "utf8"),
  );
  await ready();
  await navigate("/plugins");
  const retry = byText("button", "Retry");
  const manage = byText("button", "Manage sources");
  await browser.waitUntil(
    async () => (await retry.isDisplayed()) || (await manage.isDisplayed()),
    {
      timeoutMsg:
        "The plugin page did not settle after the intentional Host restart",
    },
  );
  if (await retry.isDisplayed()) await click(retry);
  await manage.waitForDisplayed();
  const { restart } = JSON.parse(
    readFileSync(join(directory, "chart-window.json"), "utf8"),
  );
  const { attachment } = await nativeValue("host_attachment");
  assert.equal(attachment.hostId, restart.hostId);
  assert.equal(attachment.instanceEpoch, restart.instanceEpoch);
  await installPlugin(fixture, selectNativeFile, { opensView: false });
  await navigate("/");
  const opened = await selectNativeFile(
    await openWorkspaceMenuItem("Open replay"),
    "Folder",
    fixture.recording,
  );
  assert.equal(opened.returnedFocus, true);
  const options = replayButton("Playback options");
  const speed = $(
    "//button[@role='combobox'][@id=//label[normalize-space()='Replay speed']/@for]",
  );
  await click(options);
  await click(speed);
  await click(byText("*[@role='option']", "Fastest"));
  await browser.waitUntil(async () => (await speed.getText()) === "Fastest", {
    timeoutMsg: "The replay did not adopt the unrestricted playback speed",
  });
  await click(options);
  await click(replayButton("Read replay"));
  await byText("*[@role='status']", "End reached", replay).waitForDisplayed();
  await click(replayButton("Replay field chart"));
  const namedInput = (tag, label) =>
    $(
      `${dialog}//${tag}[@id=${dialog}//label[normalize-space()="${label}"]/@for] | ${dialog}//label[normalize-space()="${label}"]//${tag}`,
    );
  await namedInput("input", "First frame byte offset").setValue("0");
  await namedInput("input", "Frame length (bytes)").setValue("2");
  await click(byText("button", "Scan frames", dialog));
  await byText(
    "p[@role='status']",
    "3 complete frames",
    dialog,
  ).waitForDisplayed();
  await namedInput("textarea", "Field definition").setValue(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "voltage",
          kind: "integer",
          byteOffset: 0,
          width: 2,
          order: "big",
          scale: "0.5",
          unit: "V",
        },
      ],
    }),
  );
  await click(byText("summary", "Field chart", dialog));
  await click(byText("button", "Plot fields", dialog));

  const file = join(directory, "导出回放.mf4");
  const exportButton = byText("button", "Export MDF4", dialog);
  const cancelled = await selectNativeFile(exportButton, "Cancel", "");
  assert.equal(cancelled.returnedFocus, true);
  await exportButton.waitForEnabled();
  assert.equal(existsSync(file), false);
  const saved = await selectNativeFile(exportButton, "Save", file, "chart.mf4");
  assert.equal(saved.returnedFocus, true);
  await byText(
    "div[@aria-live='polite']",
    "Field chart MDF4 saved.",
    dialog,
  ).waitForDisplayed();
  const measurement = readMeasurement(file);
  assert.equal(measurement.startTimeNs, "1794096000000000001");
  assert.deepEqual(
    measurement.rows,
    [1.5, 5, 127.5].map((voltage, index) => ({
      voltage,
      elapsedNs: ["0", "33333333", "900000007"][index],
      frame: String(index + 1),
      eventStart: String(index + 1),
      eventEnd: String(index + 2),
      byteStart: String(2 * index),
      byteEnd: String(2 * index + 2),
      firstRecord: String(index + 1),
      lastRecord: String(index + 1),
    })),
  );
  let exports = [];
  await browser.waitUntil(
    async () => {
      const snapshot = await hostQuery("state.snapshot", "host", undefined, {
        scopeId: "host.operations",
      });
      assert.equal(snapshot.kind, "snapshot");
      exports = snapshot.value.state.items.filter(
        (item) => item.actionId === "swb.pro.mdf4.exportMdf4",
      );
      return exports.length >= 2;
    },
    { timeout: 5000, timeoutMsg: "Missing completed MDF4 export receipts" },
  );
  assert.equal(exports.length, 2);
  for (const { operationId } of exports) {
    const detail = await hostQuery("operation.get", "host", undefined, {
      operationId,
    });
    assert.equal(detail.kind, "operation");
    const operation = detail.value.operation;
    assert.equal(operation.state, "succeeded");
    assert.ok(
      operation.dependencies.some(
        ({ id, digest }) =>
          id === "swb.pro.mdf4" && digest === fixture.archiveSha256,
      ),
    );
  }
  assert.equal(exports[0].target.sessionId, exports[1].target.sessionId);
  assert.notEqual(exports[0].operationId, exports[1].operationId);
  writeFileSync(
    join(directory, "native-chart-mdf4.json"),
    JSON.stringify(
      {
        candidate: process.env.GITHUB_SHA,
        archiveSha256: fixture.archiveSha256,
        resultSha256: fileSha256(file),
        measurement,
        picker: { opened, cancelled, saved },
        operations: exports.map(({ operationId }) => operationId),
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
}
