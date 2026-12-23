import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { withNativePeer } from "../native-peer.mjs";
import {
  documentFocused,
  focusMainWindow,
  hostQuery,
  nativeValue,
} from "../settings.mjs";
import { macDraft, macFocusPath, verifyMacFocus } from "../workbench-focus.mjs";
import {
  observeDraftComposition,
  waitDraft,
  settled,
} from "./draft-composition.mjs";
import { checkNativeChartFocus } from "./native-chart-focus.mjs";
import { openVirtual, sendDraft, setRunInBackground } from "./workbench.mjs";

const directory = join("artifacts", "e2e", "macos-restore");
const hosted =
  process.env.GITHUB_ACTIONS === "true" &&
  process.env.RUNNER_ENVIRONMENT === "github-hosted";
const target = { label: "main" };
const visible = () => nativeValue("plugin:window|is_visible", target);

const nativeLog = () => readFileSync(join(directory, "native.log"), "utf8");

async function reopen(hasVisibleWindows) {
  const offset = nativeLog().length;
  await promisify(execFile)(
    hosted ? process.env.SWB_E2E_MACOS_REOPEN_BIN : "/usr/bin/swift",
    [
      ...(hosted ? [] : ["e2e/macos-reopen.swift"]),
      process.env.STARTER_E2E_APP_PID,
      process.env.STARTER_E2E_BINARY,
    ],
    { timeout: 30000 },
  );
  await browser.waitUntil(
    () =>
      nativeLog()
        .slice(offset)
        .includes("macOS Reopen visible=" + hasVisibleWindows),
    {
      timeoutMsg: "Missing AppKit Reopen with visible=" + hasVisibleWindows,
    },
  );
}

async function checkIconRestore(restored, draft, read) {
  const secondaryTarget = { label: "secondary" };
  const secondaryVisible = () =>
    nativeValue("plugin:window|is_visible", secondaryTarget);
  await nativeValue("open_other_window");
  await browser.waitUntil(
    async () => (await browser.getWindowHandles()).length === 2,
  );
  const secondary = (await browser.getWindowHandles()).find(
    (id) => id !== restored.main,
  );
  assert.ok(secondary);
  await browser.switchToWindow(secondary);
  try {
    await ready("secondary");
    await nativeValue("plugin:window|close", target);
    await browser.waitUntil(async () => !(await visible()));
    await browser.waitUntil(documentFocused);
    await reopen(true);
    assert.ok(await documentFocused());
    assert.ok(await secondaryVisible());
    assert.equal(await visible(), false);

    await nativeValue("plugin:window|close", secondaryTarget);
    await browser.waitUntil(async () => !(await secondaryVisible()));
    assert.equal(await visible(), false);
    const offset = nativeLog().length;
    const { stdout } = await promisify(execFile)(
      process.env.SWB_E2E_MACOS_FOCUS_BIN,
      ["MenuBar"],
      { timeout: 15000 },
    );
    assert.equal(Number(stdout), restored.pid);
    await browser.waitUntil(() =>
      nativeLog().slice(offset).includes("macOS main-tray left up"),
    );
    await browser.waitUntil(visible);
    assert.equal(await secondaryVisible(), false);
  } finally {
    await browser.switchToWindow(restored.main);
  }
  const verifyRestored = async () => {
    await browser.waitUntil(documentFocused);
    assert.equal(await browser.getWindowHandle(), restored.main);
    assert.equal(await secondaryVisible(), false);
    assert.deepEqual(
      (await browser.getWindowHandles()).sort(),
      [restored.main, secondary].sort(),
    );
    const { session } = await virtualEchoRawProbe();
    assert.equal(session.sessionId, restored.sessionId);
    assert.equal(session.sessionEpoch, restored.sessionEpoch);
    assert.equal(await sendDraft().getValue(), draft);
    const writes = (await read()).events.filter(
      ({ kind }) => kind === "tx" || kind === "tx_intent",
    );
    assert.deepEqual(writes, []);
    return {
      ...restored,
      secondary,
      secondaryHidden: true,
      draftPreserved: true,
      writes: writes.length,
    };
  };
  writeFileSync(
    join(directory, "menu.json"),
    JSON.stringify(
      { ...(await verifyRestored()), secondaryKeptFocus: true },
      null,
      2,
    ),
    { flag: "wx" },
  );

  await nativeValue("plugin:window|close", target);
  await browser.waitUntil(async () => !(await visible()));
  assert.equal(await secondaryVisible(), false);
  // Require a fresh Reopen from a single click, independently of the Apple events above.
  const offset = nativeLog().length;
  const { stdout } = await promisify(execFile)(
    process.env.SWB_E2E_MACOS_FOCUS_BIN,
    ["Dock"],
    { timeout: 15000 },
  );
  const dockPid = Number(stdout);
  assert.ok(
    Number.isSafeInteger(dockPid) && dockPid > 0 && dockPid !== restored.pid,
  );
  await browser.waitUntil(
    () => nativeLog().slice(offset).includes("macOS Reopen visible=false"),
    { timeoutMsg: "No AppKit Reopen after clicking Dock" },
  );
  await browser.waitUntil(visible);
  writeFileSync(
    join(directory, "dock.json"),
    JSON.stringify({ ...(await verifyRestored()), dockPid }, null, 2),
    { flag: "wx" },
  );
}

async function focusAction(action, name) {
  const { stdout } = await promisify(execFile)(
    process.env.SWB_E2E_MACOS_FOCUS_BIN,
    [action, name],
    { timeout: 15000 },
  );
  return JSON.parse(stdout);
}

// 在当前键盘布局中按 Option+N 和 A。只接受 WebKit 的真实组字与最终 UTF-8 预览。
async function checkComposition(pid, draft) {
  const name = macFocusPath.at(-1).en;
  async function press(action) {
    assert.deepEqual(await focusAction(action, name), {
      pid,
      action,
      role: "AXTextArea",
      name,
      hasFocus: true,
    });
  }
  await observeDraftComposition();
  await press("DraftEnd");
  await waitDraft(
    "Expected the original draft at the end",
    (s) => s.text === draft && s.caret === draft.length,
  );
  await press("Tilde");
  const pending = await waitDraft(
    "Missing macOS preedit",
    (s) => s.active && s.starts === 1 && s.ends === 0,
  );
  await press("ComposeA");
  const result = await waitDraft(
    "Expected one composed character",
    (s) =>
      !s.active &&
      s.starts === 1 &&
      s.ends === 1 &&
      s.inputs > 0 &&
      s.text.normalize("NFC") === draft + "ã" &&
      s.preview === Buffer.byteLength(s.text) + " B" &&
      s.caret === s.text.length,
  );
  await press("DeleteBackward");
  const restored = await settled(draft);
  assert.equal(restored.caret, draft.length);
  return {
    started: pending.starts,
    ended: result.ends,
    suffix: result.text.slice(draft.length),
    preview: result.preview,
    restored: restored.text === draft,
  };
}

async function checkFocus(restored, draft, read) {
  // 切换语言时按稳定选择器找草稿，控件名称由系统焦点收据逐项核对。
  const draftField = () => $("textarea.workbench-draft");
  const receipt = { controls: {} };
  const persist = () =>
    writeFileSync(
      join(directory, "focus.json"),
      JSON.stringify(receipt, null, 2),
    );
  try {
    for (const locale of ["en", "zh-CN"]) {
      if (locale === "zh-CN") {
        await language(locale);
        await navigate("/");
        await draftField().waitForDisplayed();
      }
      await focusMainWindow();
      const controls = (receipt.controls[locale] = []);
      for (const { action, selector, [locale]: name } of macFocusPath) {
        controls.push(await focusAction(action, name));
        persist();
        const control = $(
          action === "Escape" ? `button[aria-label='${name}']` : selector,
        );
        assert.ok(await control.isFocused(), action);
      }
      assert.equal(await draftField().getValue(), draft);
      if (locale === "en") {
        receipt.composition = await checkComposition(restored.pid, draft);
        persist();
      }
    }
  } finally {
    await language("en");
    await navigate("/");
    await draftField().waitForDisplayed();
  }
  // 图表检查结束时需销毁次窗口，再单独验证托盘隐藏与恢复。
  await setRunInBackground(false);
  await withNativePeer(
    process.env.SWB_E2E_MACOS_FOCUS_BIN,
    ["ChartFocus"],
    join(directory, "chart-focus.log"),
    async ({ request }) => {
      receipt.chart = await checkNativeChartFocus(
        (label, name) => request(`${label} ${name}`),
        async (key) => {
          assert.deepEqual(await request(`press ${key}`), {
            pid: restored.pid,
            key,
          });
        },
      );
    },
    15000,
  );
  assert.equal((await setRunInBackground(true)).trayAvailable, true);
  const { session } = await virtualEchoRawProbe();
  assert.deepEqual(await browser.getWindowHandles(), [restored.main]);
  Object.assign(receipt, {
    candidate: process.env.GITHUB_SHA,
    arch: process.arch,
    pid: Number(process.env.STARTER_E2E_APP_PID),
    main: await browser.getWindowHandle(),
    sessionId: session.sessionId,
    sessionEpoch: session.sessionEpoch,
    draftPreserved: (await draftField().getValue()) === draft,
    writes: (await read()).events.filter(
      ({ kind }) => kind === "tx" || kind === "tx_intent",
    ).length,
  });
  persist();
  verifyMacFocus(receipt, restored);
}

describe("macOS Reopen", () => {
  it("restores the hidden main window with its original unsent draft", async () => {
    assert.equal(process.platform, "darwin");
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    await ready();
    await language("en");
    await navigate("/");
    const devices = await hostQuery("device.list", "host");
    assert.equal(devices.kind, "devices");
    assert.ok(
      !devices.value.devices.some((d) => d.fingerprint.transport === "serial"),
    );
    await openVirtual();
    const main = await browser.getWindowHandle();
    const { session, read } = await virtualEchoRawProbe();
    const draft = macDraft;
    await sendDraft().setValue(draft);
    const { runInBackground } = await nativeValue("get_desktop_status");
    try {
      assert.equal((await setRunInBackground(true)).trayAvailable, true);
      assert.equal(await visible(), true);
      await reopen(true);
      assert.deepEqual(await browser.getWindowHandles(), [main]);
      await nativeValue("plugin:window|close", target);
      await browser.waitUntil(async () => !(await visible()));
      await reopen(false);
      await browser.waitUntil(visible, {
        timeoutMsg: "Main window stayed hidden",
      });
      await browser.waitUntil(documentFocused);
      assert.deepEqual(await browser.getWindowHandles(), [main]);
      assert.equal(await sendDraft().getValue(), draft);
      const { session: current } = await virtualEchoRawProbe();
      assert.equal(current.sessionId, session.sessionId);
      assert.equal(current.sessionEpoch, session.sessionEpoch);
      const writes = (await read()).events.filter(
        ({ kind }) => kind === "tx" || kind === "tx_intent",
      );
      assert.deepEqual(writes, []);
      const restored = {
        candidate: process.env.GITHUB_SHA,
        arch: process.arch,
        pid: Number(process.env.STARTER_E2E_APP_PID),
        main,
        sessionId: current.sessionId,
        sessionEpoch: current.sessionEpoch,
        writes: writes.length,
      };
      writeFileSync(
        join(directory, "restore.json"),
        JSON.stringify(restored, null, 2),
        { flag: "wx" },
      );
      if (hosted) {
        await checkFocus(restored, draft, read);
        await checkIconRestore(restored, draft, read);
      }
    } finally {
      if (!(await visible())) await nativeValue("plugin:window|show", target);
      await setRunInBackground(runInBackground);
    }
  });
});
