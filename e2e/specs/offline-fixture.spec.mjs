import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import {
  nativeFilePickerPlatform,
  selectNativeFile,
} from "./native-file-picker.mjs";
import { byText, click } from "./reference-plugin.mjs";
import { openTool } from "./workbench.mjs";

const execute = promisify(execFile);
const directory = process.env.STARTER_E2E_OFFLINE_FIXTURE_DIR;
const tool = "//*[@data-offline-fixture]";
const result = tool + "//*[@data-fixture-receipt]";
const button = (name) => byText("button", name, tool);
const nextDialog = async () => {};
const cancelled = () =>
  byText("*[@role='status']", "File selection cancelled.", tool);
const notice = (text) => byText("span", text, result);
const failedFrame = "definition.protocol.expectedFrames[0].bytesBase64";

async function focused(button) {
  await button.waitForEnabled();
  await browser.waitUntil(() => button.isFocused(), {
    timeoutMsg:
      "The fixture action did not regain focus after native selection",
  });
}

describe(nativeFilePickerPlatform + " native offline recording fixture", () => {
  it("creates, cancels, runs, and exports a signed fixture via system pickers", async () => {
    const recording = process.env.SWB_E2E_OFFLINE_RECORDING;
    assert.equal(basename(recording), "示例录制");
    const createName = "示例 夹具.json";
    const original = join(directory, createName);
    const copyName = "共享 副本.json";
    const copy = join(directory, copyName);
    const failurePath = join(directory, "断言失败.json");
    const profile = join(directory, "离线 CLI 未创建的配置");
    const sourceDefault = "offline-fixture.json";
    const copyDefault = "offline-fixture-copy.json";

    await ready();
    await language("en");
    await navigate("/");
    await openTool("Offline fixture");
    await $(tool).waitForDisplayed();

    const create = button("Create from recording…");
    const draft = $(tool + "//textarea");
    const definition = {
      preambleBase64: [],
      turns: [{ requestBase64: "AQID", responsesBase64: ["T0sK"] }],
      protocol: {
        framing: { delimiterBase64: "Cg==" },
        expectedFrames: [{ bytesBase64: "T0sK" }],
        expectedIncompleteBytes: 0,
      },
    };
    const assertions = JSON.stringify(definition);
    await draft.setValue(assertions);

    const pickers = {};
    pickers.cancelSource = await selectNativeFile(create, "Cancel", "");
    await cancelled().waitForDisplayed();
    await focused(create);
    assert.equal(await draft.getValue(), assertions);

    pickers.cancelCreateFolder = await selectNativeFile(
      create,
      "Folder",
      recording,
    );
    pickers.cancelCreateDestination = await selectNativeFile(
      null,
      "Cancel",
      "",
      undefined,
      nextDialog,
    );
    await cancelled().waitForDisplayed();
    await focused(create);
    assert.equal(await draft.getValue(), assertions);
    assert.equal(existsSync(original), false);

    pickers.createFolder = await selectNativeFile(create, "Folder", recording);
    pickers.createDestination = await selectNativeFile(
      null,
      "Save",
      original,
      sourceDefault,
      nextDialog,
    );
    await notice("Fixture created").waitForDisplayed();
    await byText("span", createName, result).waitForDisplayed();
    await focused(create);
    const fixtureBytes = readFileSync(original);
    const fixture = JSON.parse(fixtureBytes);
    assert.equal(fixture.engineVersion, 2);
    assert.equal(fixture.parserPins.framing.id, "swb.reference.framing");
    assert.match(fixture.sourceSha256, /^[a-f0-9]{64}$/);

    await click(byText("*[@role='radio']", "Fixture files", tool));
    const run = button("Open and run…");
    const exportCopy = button("Export a copy…");
    pickers.cancelRun = await selectNativeFile(run, "Cancel", "");
    await cancelled().waitForDisplayed();
    await focused(run);

    pickers.run = await selectNativeFile(run, "Open", original);
    await notice("Assertions passed").waitForDisplayed();
    await byText("span", "Frames 1", result).waitForDisplayed();
    await focused(run);

    fixture.definition.protocol.expectedFrames[0].bytesBase64 = "TksK";
    const failureBytes = Buffer.from(JSON.stringify(fixture));
    writeFileSync(failurePath, failureBytes, { flag: "wx" });
    pickers.runFailure = await selectNativeFile(run, "Open", failurePath);
    const checkFailure = async () => {
      await notice("Assertion failed").waitForDisplayed();
      await byText("span", basename(failurePath), result).waitForDisplayed();
      await byText("code", failedFrame, result).waitForDisplayed();
      await byText("p", "Recording entry 3", result).waitForDisplayed();
    };
    await checkFailure();
    await focused(run);

    pickers.cancelExportSource = await selectNativeFile(
      exportCopy,
      "OpenForSave",
      original,
    );
    pickers.cancelExportDestination = await selectNativeFile(
      null,
      "Cancel",
      "",
      undefined,
      nextDialog,
    );
    await cancelled().waitForDisplayed();
    await focused(exportCopy);
    await checkFailure();
    assert.equal(existsSync(copy), false);
    assert.deepEqual(readFileSync(original), fixtureBytes);
    assert.deepEqual(readFileSync(failurePath), failureBytes);
    await browser.saveScreenshot(join(directory, "cancel-export.png"));

    pickers.exportSource = await selectNativeFile(
      exportCopy,
      "OpenForSave",
      original,
    );
    pickers.exportDestination = await selectNativeFile(
      null,
      "Save",
      copy,
      copyDefault,
      nextDialog,
    );
    await notice("Copy exported").waitForDisplayed();
    await byText("span", copyName, result).waitForDisplayed();
    await focused(exportCopy);
    assert.deepEqual(readFileSync(copy), fixtureBytes);

    pickers.cancelAfterSuccess = await selectNativeFile(
      exportCopy,
      "Cancel",
      "",
    );
    await cancelled().waitForDisplayed();
    await focused(exportCopy);
    assert.equal(await $(result).isExisting(), false);
    assert.deepEqual(readFileSync(copy), fixtureBytes);

    const sentinel = join(directory, "已有 文件.json");
    writeFileSync(sentinel, "keep existing bytes", { flag: "wx" });
    pickers.conflictSource = await selectNativeFile(
      exportCopy,
      "OpenForSave",
      original,
    );
    pickers.conflictDestination = await selectNativeFile(
      null,
      "Replace",
      sentinel,
      copyDefault,
      nextDialog,
    );
    await byText(
      "p[@role='alert']",
      "Choose a new filename for the fixture.",
      tool,
    ).waitForDisplayed();
    await focused(exportCopy);
    assert.equal(readFileSync(sentinel, "utf8"), "keep existing bytes");

    const runCli = (path) =>
      execute(
        process.env.STARTER_E2E_CLI,
        ["fixture", "run", "--fixture", path],
        {
          env: { ...process.env, SWB_PROFILE: profile },
          timeout: 25000,
          windowsHide: true,
        },
      );
    const first = await runCli(original);
    const second = await runCli(copy);
    assert.equal(second.stdout, first.stdout);
    const report = JSON.parse(second.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.completedTurns, 1);
    assert.equal(report.comparedResponseRecords, 1);
    assert.equal(report.comparedFrames, 1);
    assert.equal(report.virtualTimeNs, "1010");
    assert.deepEqual(report.parserPins, fixture.parserPins);
    assert.equal(report.sourceSha256, fixture.sourceSha256);
    assert.equal(existsSync(profile), false);
    const owners = new Set(Object.values(pickers).map(({ owner }) => owner));
    assert.equal(owners.size, 1);

    const evidence = {
      candidate: process.env.GITHUB_SHA,
      platform: nativeFilePickerPlatform,
      architecture: process.arch,
      recording: basename(recording),
      original: { name: createName, sha256: fileSha256(original) },
      copy: { name: copyName, sha256: fileSha256(copy) },
      pickers,
      focusRestored: true,
      existingFilePreserved: true,
      failure: {
        path: failedFrame,
        recordOrdinal: "3",
        retainedAfterCancel: true,
      },
      previousExportClearedOnCancel: true,
      cli: { identicalOutput: true, profileCreated: false, report },
    };
    writeFileSync(
      join(directory, "native-offline-fixture.json"),
      JSON.stringify(evidence, null, 2),
      { flag: "wx" },
    );
  });
});
