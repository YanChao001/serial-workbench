import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { click, selectWindowsFile } from "./reference-plugin.mjs";

const execute = promisify(execFile);

export const nativeFilePickerPlatform = {
  win32: "windows",
  linux: "linux",
  darwin: "macos",
}[process.platform];
export const selectNativeFile = {
  windows: selectWindowsFile,
  linux: createGtkFilePicker(),
  macos: selectMacFile,
}[nativeFilePickerPlatform];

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
