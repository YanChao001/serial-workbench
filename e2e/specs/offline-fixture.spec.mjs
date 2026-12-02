import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { fileSha256 } from "../../scripts/artifact-lib.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { byText, click, selectWindowsFile } from "./reference-plugin.mjs";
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
const platform = { win32: "windows", linux: "linux", darwin: "macos" }[
  process.platform
];
const selectFile = {
  windows: selectWindowsFile,
  linux: createGtkFilePicker(),
  macos: selectMacFile,
}[platform];
const failedFrame = "definition.protocol.expectedFrames[0].bytesBase64";

function createGtkFilePicker() {
  let owner;
  const pid = Number(process.env.STARTER_E2E_APP_PID);
  const xdo = async (...args) =>
    (await execute("xdotool", args, { timeout: 3000 })).stdout.trim();
  return async (element, action, path, suggested, activate = click) => {
    assert.ok(Number.isSafeInteger(pid) && pid > 0);
    if (owner === undefined) {
      owner = await xdo("getactivewindow");
      assert.equal(Number(await xdo("getwindowpid", owner)), pid);
    }
    const args = ["e2e/gtk-file-picker.py", String(pid), owner, action, path];
    if (suggested) args.push(suggested);
    const [{ stdout }] = await Promise.all([
      execute("/usr/bin/python3", args, { timeout: 40000 }),
      activate(element),
    ]);
    const evidence = JSON.parse(stdout);
    assert.equal(evidence.applicationPid, pid);
    assert.equal(String(evidence.owner), owner);
    assert.equal(evidence.action, action);
    assert.equal(evidence.path, path);
    assert.ok(
      evidence.returnedFocus ||
        (["Folder", "OpenForSave"].includes(action) && evidence.openedNext),
    );
    if (action === "Replace") assert.equal(evidence.replaceConfirmed, true);
    return evidence;
  };
}

async function selectMacFile(
  element,
  action,
  path,
  suggested,
  activate = click,
) {
  const pid = Number(process.env.STARTER_E2E_APP_PID);
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  const args = [String(pid), action, path];
  if (suggested) args.push(suggested);
  const [{ stdout }] = await Promise.all([
    execute(process.env.SWB_E2E_MACOS_PICKER_BIN, args, { timeout: 45000 }),
    activate(element),
  ]);
  const evidence = JSON.parse(stdout);
  assert.equal(evidence.applicationPid, pid);
  assert.equal(evidence.owner, pid);
  assert.equal(evidence.action, action);
  assert.equal(evidence.path, path);
  assert.ok(
    evidence.returnedFocus ||
      (["Folder", "OpenForSave"].includes(action) && evidence.openedNext),
  );
  if (action === "Replace") assert.equal(evidence.replaceConfirmed, true);
  return evidence;
}

async function focused(button) {
  await button.waitForEnabled();
  await browser.waitUntil(() => button.isFocused(), {
    timeoutMsg:
      "The fixture action did not regain focus after native selection",
  });
}

describe(platform + " native offline recording fixture", () => {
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
    pickers.cancelSource = await selectFile(create, "Cancel", "");
    await cancelled().waitForDisplayed();
    await focused(create);
    assert.equal(await draft.getValue(), assertions);

    pickers.cancelCreateFolder = await selectFile(create, "Folder", recording);
    pickers.cancelCreateDestination = await selectFile(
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

    pickers.createFolder = await selectFile(create, "Folder", recording);
    pickers.createDestination = await selectFile(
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
    pickers.cancelRun = await selectFile(run, "Cancel", "");
    await cancelled().waitForDisplayed();
    await focused(run);

    pickers.run = await selectFile(run, "Open", original);
    await notice("Assertions passed").waitForDisplayed();
    await byText("span", "Frames 1", result).waitForDisplayed();
    await focused(run);

    fixture.definition.protocol.expectedFrames[0].bytesBase64 = "TksK";
    writeFileSync(failurePath, JSON.stringify(fixture), { flag: "wx" });
    pickers.runFailure = await selectFile(run, "Open", failurePath);
    await notice("Assertion failed").waitForDisplayed();
    await byText("code", failedFrame, result).waitForDisplayed();
    await byText("p", "Recording entry 3", result).waitForDisplayed();
    await focused(run);

    pickers.cancelExportSource = await selectFile(
      exportCopy,
      "OpenForSave",
      original,
    );
    pickers.cancelExportDestination = await selectFile(
      null,
      "Cancel",
      "",
      undefined,
      nextDialog,
    );
    await cancelled().waitForDisplayed();
    await focused(exportCopy);
    assert.equal(existsSync(copy), false);

    pickers.exportSource = await selectFile(
      exportCopy,
      "OpenForSave",
      original,
    );
    pickers.exportDestination = await selectFile(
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

    const sentinel = join(directory, "已有 文件.json");
    writeFileSync(sentinel, "keep existing bytes", { flag: "wx" });
    pickers.conflictSource = await selectFile(
      exportCopy,
      "OpenForSave",
      original,
    );
    pickers.conflictDestination = await selectFile(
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
      platform,
      architecture: process.arch,
      recording: basename(recording),
      original: { name: createName, sha256: fileSha256(original) },
      copy: { name: copyName, sha256: fileSha256(copy) },
      pickers,
      focusRestored: true,
      existingFilePreserved: true,
      failure: { path: failedFrame, recordOrdinal: "3" },
      cli: { identicalOutput: true, profileCreated: false, report },
    };
    writeFileSync(
      join(directory, "native-offline-fixture.json"),
      JSON.stringify(evidence, null, 2),
      { flag: "wx" },
    );
  });
});
