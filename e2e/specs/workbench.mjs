import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { release as osRelease } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { browser, $ } from "@wdio/globals";
import { Key } from "webdriverio";
import {
  clickRenderedButton,
  invoke,
  observeLifecycle,
  lifecycleEvents,
  waitForLifecycleDialogToClose,
  openDeepLink,
  placeNearWorkAreaCorner,
  ready,
  reloadDocument,
  resizeWorkbench,
  windowPlacement,
} from "../helpers.mjs";
import { observeShortcutEscape } from "../shortcut-escape.mjs";
import { withGlobalSendPeer } from "../global-send-peer.mjs";
import { fileDropChecks } from "./file-drop.mjs";
import { checkPairingRevision } from "./desktop-pairing.mjs";
import { driveWindowsView, windowsZoomProbe } from "../windows-view.mjs";
import { checkWorkbenchZoom, checkWindowsFocus } from "./workbench-zoom.mjs";
import { checkSessionDrag } from "./session-drag.mjs";
import {
  checkGlobalSendRaw,
  createSendTargetProbe,
  globalSendRawReader,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import { observeLargeTx } from "../large-tx-observation.ts";
import { sessionScopes } from "../session-scopes.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";
import {
  hostQuery,
  documentFocused,
  focusMainWindow,
  nativeValue,
  patchSettings,
  readSettings,
} from "../settings.mjs";

const execute = promisify(execFile);
const xdo = async (...args) =>
  (await execute("xdotool", args, { timeout: 5000 })).stdout.trim();

export const tcpConnectionName = "TCP connection";

async function sendAnsiKeys(action) {
  const pid = Number(process.env.STARTER_E2E_APP_PID);
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  assert.equal(process.env.STARTER_E2E_PHASE, "fresh");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  if (process.platform === "linux") {
    assert.equal(process.env.SWB_E2E_X11_GLOBAL_SEND, "1");

    const window = await xdo("getactivewindow");
    assert.equal(Number(await xdo("getwindowpid", window)), pid);
    const keys = action === "AnsiUp" ? ["Up"] : ["F2", "ctrl+a", "alt+x"];
    for (const key of keys) {
      assert.equal(await xdo("getactivewindow"), window);
      await xdo("key", key);
    }
    return true;
  }
  const helper = process.env.SWB_E2E_GLOBAL_SEND_HELPER;
  assert.ok(helper, "Expected the isolated desktop keyboard helper");
  const { stdout } = await execute(helper, [String(pid), action], {
    windowsHide: true,
    timeout: 15000,
  });
  const receipt = JSON.parse(stdout);
  assert.equal(receipt.owner, pid);
  assert.equal(receipt.action, action);
  if (process.platform === "darwin") {
    if (receipt.canPost === false || receipt.secureInput === true) {
      console.warn("ANSI native keyboard unavailable", receipt);
      return false;
    }
    assert.equal(receipt.returnedFocus, true);
  }
  return true;
}

export async function connectTcp(port) {
  const dialog = "//*[@role='dialog']";
  await click($(".workbench-device-select"));
  await click(byText("*[@role='option']", tcpConnectionName));
  await click($("button[aria-label='Open " + tcpConnectionName + "']"));
  await byText(
    "*[@data-slot='dialog-title']",
    tcpConnectionName,
    dialog,
  ).waitForDisplayed();
  const portField = $(
    dialog + "//input[@id=//label[normalize-space()='Port']/@for]",
  );
  await portField.waitForDisplayed();
  await portField.setValue(String(port));
  await click(byText("button", "Connect", dialog));
  await $(dialog).waitForDisplayed({ reverse: true });
  await $("button[aria-label='Close session']").waitForEnabled();
}

export async function openWorkspaceMenuItem(name) {
  return openMenuItem("button[aria-label='Workspace menu']", name);
}

export async function openMenuItem(selector, name, triggerText = "") {
  // 路由切换和弹窗回焦可能发生在首轮聚焦之后。每轮使用当前可见按钮。
  await browser.waitUntil(
    async () => {
      const state = await browser.execute(
        (selector, triggerText) => {
          const trigger = [...document.querySelectorAll(selector)].find(
            (button) =>
              button instanceof HTMLButtonElement &&
              (!triggerText || button.textContent?.trim() === triggerText) &&
              !button.disabled &&
              button.getAttribute("aria-disabled") !== "true" &&
              button.getClientRects().length > 0 &&
              getComputedStyle(button).visibility === "visible",
          );
          if (!trigger) return null;
          if (trigger.getAttribute("aria-expanded") === "true") return "open";
          trigger.focus({ preventScroll: true });
          return document.activeElement === trigger ? "focused" : null;
        },
        selector,
        triggerText,
      );
      if (state === "open") return true;
      if (state === "focused") await browser.keys(Key.ArrowDown);
      return false;
    },
    { timeoutMsg: `The menu did not open from ${selector}` },
  );
  const item = await $(
    "//*[@role='menuitem'][normalize-space()='" + name + "']",
  );
  await item.waitForDisplayed();
  return item;
}

export async function openTool(name) {
  const direct = await $(
    ".workbench-connection button[aria-label=" + JSON.stringify(name) + "]",
  );
  if (await direct.isDisplayed()) {
    await direct.waitForEnabled();
    await direct.click();
  } else {
    const item = await openWorkspaceMenuItem(name);
    await item.click();
  }
  await $("[role=dialog]").waitForDisplayed();
}
const field = (name) =>
  $(
    "//input[@id=//label[normalize-space()='" +
      name +
      "']/@for] | " +
      "//label[normalize-space()='" +
      name +
      "']//input",
  );
export const sendDraft = () =>
  $("//textarea[@id=//label[normalize-space()='Send draft']/@for]");
async function clickEnabled(selector) {
  const button = await $(selector);
  await button.waitForEnabled();
  await button.click();
  return button;
}

export async function restartOwnedHost() {
  const directory = process.env.STARTER_E2E_DATA_ROOT;
  const id = randomUUID();
  const request = join(directory, "host-restart-request.json");
  writeFileSync(request + ".tmp", JSON.stringify({ id, action: "restart" }));
  renameSync(request + ".tmp", request);
  let response;
  await browser.waitUntil(() => {
    try {
      response = JSON.parse(
        readFileSync(join(directory, "host-restart-response.json"), "utf8"),
      );
    } catch (error) {
      if (error.code === "ENOENT" || error instanceof SyntaxError) return false;
      throw error;
    }
    return response.id === id;
  });
  assert.equal(response.ok, true, response.error);
  return response;
}
export async function saveDrafts() {
  const button = await clickEnabled("button[aria-label='Save drafts']");
  await button.waitForEnabled({ reverse: true });
}
async function selectDraftTab(name, expectedDraft) {
  const tab = await $("//*[@role='tab'][normalize-space()='" + name + "']");
  await tab.click();
  await browser.waitUntil(async () => {
    const currentTab = await $(
      "//*[@role='tab'][normalize-space()='" + name + "']",
    );
    return (
      (await currentTab.getAttribute("aria-selected")) === "true" &&
      (await (await sendDraft()).getValue()) === expectedDraft
    );
  });
  return sendDraft();
}
const workspace = async () => {
  const result = await hostQuery("workspace.read", "workspace", "default");
  assert.equal(result.kind, "workspace");
  return result.value;
};
async function selectVirtual() {
  const choose = await $(".workbench-device-select");
  await choose.waitForEnabled();
  await choose.click();
  const listId = await choose.getAttribute("aria-controls");
  assert.ok(listId, "The device picker must identify its listbox");
  const list = await $('[role="listbox"][id=' + JSON.stringify(listId) + "]");
  await list.waitForDisplayed();

  const selection = () =>
    browser.execute((listbox) => {
      const options = Array.from(
        listbox.querySelectorAll('[role="option"]:not([data-disabled])'),
      );
      return {
        focused: options.indexOf(document.activeElement),
        target: options.findIndex(
          (item) => item.textContent.trim() === "virtual:echo",
        ),
      };
    }, list);
  // Discovery may insert options while the list is open. Never confirm a cached index.
  await browser.waitUntil(
    async () => {
      const { focused, target } = await selection();
      if (focused < 0 || target < 0) return false;
      if (focused === target) return true;
      await browser.keys(focused < target ? Key.ArrowDown : Key.ArrowUp);
      return false;
    },
    {
      interval: 100,
      timeoutMsg: "The virtual:echo option did not receive keyboard focus",
    },
  );
  await browser.keys(Key.Enter);
  const value = choose.$("[data-slot='select-value']");
  await browser.waitUntil(
    async () =>
      (await choose.getAttribute("aria-expanded")) === "false" &&
      (await value.getText()).trim() === "virtual:echo",
    { timeoutMsg: "The workbench did not select virtual:echo" },
  );
}
export async function openVirtual() {
  await selectVirtual();
  await connectSelectedEcho();
}

export async function openIsolatedEcho() {
  assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
  // 启动兜底可先显示窗口。等工作台拿到目录并选中 Echo，再核对授权下的设备。
  await selectVirtual();
  const devices = await hostQuery("device.list", "host");
  assert.equal(devices.kind, "devices");
  assert.ok(
    !devices.value.devices.some((d) => d.fingerprint.transport === "serial"),
  );
  await connectSelectedEcho();
  return devices.value.devices;
}

async function connectSelectedEcho() {
  await clickRenderedButton("button[aria-label='Open virtual:echo']");
  await $("button[aria-label='Close session']").waitForEnabled();
}

export async function singleSessionReader() {
  const { attachment, generation } = await nativeValue("host_attachment");
  async function query(actionId, target, params = {}) {
    const reply = await nativeValue("host_request", {
      generation,
      request: {
        method: "action.query",
        params: {
          protocolVersion: attachment.protocolVersion,
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          actorId: attachment.actorId,
          requestId: randomUUID(),
          actionId,
          target,
          params,
          revealTarget: { pageId: "workbench" },
        },
      },
    });
    assert.equal(reply.ok, true, `${actionId}: ${reply.error?.code}`);
    return reply.result;
  }
  const scopes = await hostQuery("state.scopes", "host");
  assert.equal(scopes.kind, "scopes");
  const sessions = sessionScopes(scopes.value.scopes);
  assert.equal(sessions.length, 1, "Expected one session on the isolated Host");
  const target = sessions[0].target;
  return () => query("session.get", target);
}

async function closeVirtualWithoutReaderFault() {
  const readSession = await singleSessionReader();
  const beforeSession = await readSession();
  assert.equal(beforeSession.kind, "session");
  assert.equal(beforeSession.value.deviceId, "virtual:echo");
  assert.equal(beforeSession.value.state, "open");
  const baseline = await nativeValue("get_diagnostics_report");
  assert.equal(typeof baseline.recentLogs, "string");
  const rawFailures = (logs) =>
    [...logs.matchAll(/"scope"\s*:\s*"Host raw reader"/g)].length;
  const beforeRawFailures = rawFailures(baseline.recentLogs);
  const probe = `__SWB_E2E_CLOSE_${randomUUID()}`;
  await browser.execute((key) => {
    const selector = ".app-notification, .workbench-stream-error[role=alert]";
    const baseline = new Map(
      [...document.querySelectorAll(selector)].map((node) => [
        node,
        node.textContent,
      ]),
    );
    const notices = new Set();
    const capture = () => {
      for (const node of document.querySelectorAll(selector)) {
        const text = node.textContent.trim();
        if (text && baseline.get(node) !== node.textContent)
          notices.add(text.slice(0, 300));
      }
    };
    const observer = new MutationObserver(capture);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    globalThis[key] = { observer, notices, capture };
  }, probe);
  const evidence = {
    beforeRawFailures,
    sessionId: beforeSession.value.sessionId,
    sessionEpoch: beforeSession.value.sessionEpoch,
    closedConfirmed: false,
    samples: 0,
    observedMs: 0,
    passed: false,
  };
  try {
    await clickEnabled("button[aria-label='Close session']");
    await $("button[aria-label='Open virtual:echo']").waitForEnabled();
    await browser.waitUntil(async () => {
      const result = await readSession();
      assert.equal(result.kind, "session");
      assert.equal(result.value.sessionId, beforeSession.value.sessionId);
      assert.equal(result.value.sessionEpoch, beforeSession.value.sessionEpoch);
      return result.value.state === "closed";
    });
    evidence.closedConfirmed = true;
    // Closed projection retires the product reader synchronously. Observe real
    // diagnostics for two seconds as well; this is not a lifecycle completion API.
    const started = Date.now();
    do {
      const report = await nativeValue("get_diagnostics_report");
      assert.equal(typeof report.recentLogs, "string");
      assert.ok(
        report.recentLogs.startsWith(baseline.recentLogs),
        "Diagnostic log rotated; the close-error comparison is inconclusive",
      );
      evidence.afterRawFailures = rawFailures(report.recentLogs);
      assert.equal(evidence.afterRawFailures, beforeRawFailures);
      const notices = await browser.execute((key) => {
        globalThis[key].capture();
        return [...globalThis[key].notices];
      }, probe);
      assert.deepEqual(notices, [], "Normal close raised a workbench notice");
      evidence.samples++;
      evidence.observedMs = Date.now() - started;
    } while (evidence.observedMs < 2000);
    evidence.passed = true;
  } finally {
    await browser.execute((key) => {
      globalThis[key]?.observer.disconnect();
      delete globalThis[key];
    }, probe);
    const directory = join("artifacts", "e2e", process.env.STARTER_E2E_PHASE);
    mkdirSync(directory, { recursive: true });
    writeFileSync(
      join(directory, "normal-close-reader-observation.json"),
      JSON.stringify(evidence, null, 2),
    );
  }
}

export function streamPayloadState(payload) {
  return browser.execute((text) => {
    const hex = [...new TextEncoder().encode(text)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
    const rows = [...document.querySelectorAll(".workbench-stream-row")].filter(
      (row) => {
        const content = row.querySelector(".workbench-stream-content");
        if (!content) return false;
        const payloads = [...content.querySelectorAll(".workbench-payload")];
        return payloads.some((value) =>
          content.dataset.mode === "hex"
            ? value.textContent.replace(/\s/g, "").toLowerCase().includes(hex)
            : value.textContent.includes(text),
        );
      },
    );
    const tx = rows.filter((row) => row.dataset.direction === "tx");
    return {
      rows: rows.length,
      txRows: tx.length,
      rxRows: rows.filter((row) => row.dataset.direction === "rx").length,
      acceptedTxRows: tx.filter(
        (row) => row.getAttribute("data-outcome") === "accepted",
      ).length,
    };
  }, payload);
}

const shortcutDialog = () => $("[role=dialog][data-state=open]");
export const globalShortcutKey = () =>
  $(
    "//li[.//button[@aria-label='Change shortcut for Global send shortcut']]//kbd",
  );

export async function editGlobalSend() {
  await browser.execute(() =>
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "F1" })),
  );
  const dialog = await shortcutDialog();
  await dialog.waitForDisplayed();
  await (await dialog.$("input[type=search]")).setValue("global send");
  await clickEnabled(
    "button[aria-label='Change shortcut for Global send shortcut']",
  );
  await $("#shortcut-capture").waitForDisplayed();
}

export async function captureGlobalSendKey(key) {
  await browser.execute(
    (name, mac) =>
      document.getElementById("shortcut-capture").dispatchEvent(
        new KeyboardEvent("keydown", {
          key: name,
          ctrlKey: !mac,
          metaKey: mac,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    key,
    process.platform === "darwin",
  );
  await clickEnabled("button=Save");
}

export async function closeShortcutHelp() {
  await browser.keys(Key.Escape);
  await (await shortcutDialog()).waitForExist({ reverse: true });
}

export async function disableGlobalSend() {
  await editGlobalSend();
  await clickEnabled("button=Disable");
  await $("#shortcut-capture").waitForExist({ reverse: true });
  assert.equal(await (await globalShortcutKey()).getText(), "Off");
  await closeShortcutHelp();
}

export async function checkWorkbenchForegroundSend(receipt, press, bytes) {
  await focusMainWindow();
  const read = await globalSendRawReader();
  receipt.workbenchFocus = await press();
  await browser.waitUntil(
    async () => {
      receipt.workbenchFocusedRaw = await read();
      return rawRxBytes(receipt.workbenchFocusedRaw).length >= bytes.length;
    },
    {
      timeoutMsg:
        "No matching Virtual Echo write and echo with the workbench in the foreground",
    },
  );
  await delay(300);
  receipt.workbenchFocusedRaw = await read();
  checkGlobalSendRaw(receipt.workbenchFocusedRaw, bytes);
  receipt.workbenchKeptFocus = await documentFocused();
  assert.equal(receipt.workbenchKeptFocus, true);
}

export function readGlobalSendNativeTrace(directory) {
  return readFileSync(join(directory, "native.log"), "utf8")
    .split("\n")
    .filter((line) => line.includes("E2E global send "));
}

// 发送或开关面板会更新授权。连续两次观察同一版本及预期状态后再按键。
export async function waitForSendTarget(
  directory,
  traceStart,
  receipt,
  field,
  enabled = true,
) {
  const probe = createSendTargetProbe(enabled);
  await browser.waitUntil(
    () => {
      const { line, ready } = probe(
        readGlobalSendNativeTrace(directory).slice(traceStart),
      );
      receipt[field] = line;
      return ready;
    },
    {
      timeoutMsg:
        "The native global send target did not stabilize before " + field,
    },
  );
}

export async function checkBlockedGlobalSend(
  directory,
  press,
  read,
  receipt,
  field,
) {
  const trace = () => readGlobalSendNativeTrace(directory);
  const start = trace().length;
  await press();
  await browser.waitUntil(
    () => {
      receipt[field] = trace()
        .slice(start)
        .find((line) =>
          line.includes("input: window=main pressed=true first=true "),
        );
      return !!receipt[field];
    },
    { timeoutMsg: "No native hotkey input during " + field },
  );
  assert.match(receipt[field], /revision=\d+ enabled=false\s*$/);
  const { events } = await read();
  assert.deepEqual(
    events.filter(({ kind }) => ["tx_intent", "tx", "rx"].includes(kind)),
    [],
  );
}

async function checkPreprocessedGlobalSend(
  directory,
  traceStart,
  receipt,
  press,
  payload,
) {
  const trace = () => readGlobalSendNativeTrace(directory);
  const read = await globalSendRawReader();
  const trigger = $("button[aria-label='Send preprocessing']");
  const expected = Buffer.from(JSON.stringify({ data: payload }));
  await waitForSendTarget(directory, traceStart, receipt, "before");
  const opened = trace().length;
  await click(trigger);
  const panel = $("[role='dialog'][aria-label='Send preprocessing']");
  const toggle = panel.$("[role='switch']");
  const definition = panel.$("textarea");
  await panel.waitForDisplayed();
  assert.equal(await toggle.getAttribute("aria-checked"), "false");
  const original = await definition.getValue();

  await waitForSendTarget(directory, opened, receipt, "disabled", false);
  await checkBlockedGlobalSend(directory, press, read, receipt, "panelInput");
  await click(toggle);
  await click(dialogButton("Load JSON example"));
  await click(dialogButton("Generate preview"));
  const preview = panel.$("[role='region'] pre");
  await preview.waitForDisplayed();
  const hex = (await preview.getProperty("textContent"))
    .replace(/\s/g, "")
    .toLowerCase();
  assert.equal(hex, expected.toString("hex"));
  receipt.previewHex = hex;
  await checkBlockedGlobalSend(directory, press, read, receipt, "previewInput");

  const closing = trace().length;
  await browser.keys(Key.Escape);
  await panel.waitForDisplayed({ reverse: true });
  await checkWorkbenchForegroundSend(
    receipt,
    async () => {
      await waitForSendTarget(directory, closing, receipt, "after");
      return press();
    },
    expected,
  );
  // 从打开面板前的同一游标复查，覆盖被禁止的两次按键可能产生的迟到写入。
  checkGlobalSendRaw(await read(), expected);

  await click(trigger);
  const restoredPanel = $("[role='dialog'][aria-label='Send preprocessing']");
  await click(restoredPanel.$("[role='switch']"));
  const restoredDefinition = restoredPanel.$("textarea");
  await restoredDefinition.setValue(original);
  assert.equal(await restoredDefinition.getValue(), original);
  const restoring = trace().length;
  await browser.keys(Key.Escape);
  await restoredPanel.waitForDisplayed({ reverse: true });
  await waitForSendTarget(directory, restoring, receipt, "restored");
}

export async function setRunInBackground(value) {
  await patchSettings({ runInBackground: value });
  await nativeValue("apply_host_settings_effects");
  const status = await nativeValue("get_desktop_status");
  assert.equal(status.runInBackground, value);
  return status;
}

export async function checkTrayHiddenGlobalSend(receipt, press) {
  const window = { label: "main" };
  const visible = () => nativeValue("plugin:window|is_visible", window);
  const { runInBackground } = await nativeValue("get_desktop_status");

  try {
    receipt.trayStatus = await setRunInBackground(true);
    assert.equal(receipt.trayStatus.trayAvailable, true);
    const read = await globalSendRawReader();
    assert.equal(await visible(), true);
    await nativeValue("plugin:window|close", window);
    await browser.waitUntil(async () => (await visible()) === false);
    receipt.hiddenFocus = await press();
    await delay(500);
    receipt.hiddenVisible = await visible();
    assert.equal(receipt.hiddenVisible, false);
    receipt.hiddenRaw = await read();
    assert.deepEqual(receipt.hiddenRaw.events, []);
    return read;
  } finally {
    if ((await visible()) === false) {
      await nativeValue("plugin:window|show", window);
      await browser.waitUntil(async () => (await visible()) === true);
    }
    await setRunInBackground(runInBackground);
  }
}

async function checkWindowsTrayRestore() {
  const directory = join("artifacts", "e2e", "fresh");
  const { currentWindowsZoom } = windowsZoomProbe(
    join(directory, "native.log"),
  );
  const { handle } = await currentWindowsZoom("main");
  const main = await browser.getWindowHandle();
  const target = { label: "main" };
  const visible = () => nativeValue("plugin:window|is_visible", target);
  const { runInBackground } = await nativeValue("get_desktop_status");
  const original = await nativeValue("get_window_geometry");
  const { session, read } = await virtualEchoRawProbe();
  const draft = await sendDraft().getValue();
  assert.equal(draft, "ORIGINAL UNSENT");
  const receipt = { candidate: process.env.GITHUB_SHA };
  const drive = async (action) =>
    JSON.parse((await driveWindowsView(action, handle)).stdout);

  async function restore(activate) {
    assert.equal(await visible(), true);
    await nativeValue("plugin:window|close", target);
    await browser.waitUntil(async () => !(await visible()));
    await activate();
    // 只观察应用自行恢复，不切换窗口或代为请求焦点。
    await browser.waitUntil(visible, {
      timeoutMsg: "Main window stayed hidden",
    });
    const foreground = await drive("TrayForeground");
    assert.equal(foreground.pid, Number(process.env.STARTER_E2E_APP_PID));
    assert.equal(String(foreground.handle), handle);
    await browser.waitUntil(documentFocused);
    assert.deepEqual(await browser.getWindowHandles(), [main]);
    assert.equal(
      await byText("*[@role='tab']", "Original view").getAttribute(
        "aria-selected",
      ),
      "true",
    );
    assert.equal(await sendDraft().getValue(), draft);
    const { session: current } = await virtualEchoRawProbe();
    assert.equal(current.sessionId, session.sessionId);
    assert.equal(current.sessionEpoch, session.sessionEpoch);
    const writes = (await read()).events.filter(
      ({ kind }) => kind === "tx" || kind === "tx_intent",
    );
    assert.deepEqual(writes, []);
    return { ...foreground, writes: writes.length };
  }

  try {
    assert.equal((await setRunInBackground(true)).trayAvailable, true);
    receipt.relaunch = await restore(() =>
      execute(process.env.STARTER_E2E_BINARY, [], {
        windowsHide: true,
        timeout: 7000,
        maxBuffer: 64 * 1024,
      }),
    );
    // 托管桌面的默认窗口可能占满工作区，先预留能区分原位唤回与居中的空间。
    await resizeWorkbench(original.minWidth, original.minHeight);
    await placeNearWorkAreaCorner();
    const corner = await windowPlacement();
    assert.equal(corner.workAreas.length, 1);
    assert.equal(corner.centered, false, JSON.stringify(corner));
    receipt.tray = await restore(async () => {
      const trace = () => readFileSync(join(directory, "native.log"), "utf8");
      const offset = trace().length;
      receipt.icon = await drive("TrayClick");
      assert.ok(receipt.icon.name);
      await browser.waitUntil(
        () => trace().slice(offset).includes("Windows main-tray left up"),
        {
          timeoutMsg:
            "Explorer did not deliver the tray click to the workbench",
        },
      );
    });
    const before = await windowPlacement();
    assert.deepEqual(before.position, corner.position);
    assert.deepEqual(before.outerSize, corner.outerSize);
    receipt.recovery = await restore(async () => {
      receipt.menu = await drive("TrayRecover");
      assert.equal(receipt.menu.action, "Move main window to primary display");
    });
    // 显示和前台激活可能早于布局修复，等实际外框居中后再读一次系统焦点。
    await browser.waitUntil(async () => (await windowPlacement()).centered, {
      timeoutMsg: "The tray recovery did not center the main window",
    });
    const after = await windowPlacement();
    assert.deepEqual(after.workAreas, before.workAreas);
    assert.deepEqual(after.outerSize, before.outerSize);
    const [work] = after.workAreas;
    const rect = ({ x, y }, { width, height }) => ({ x, y, width, height });
    receipt.placement = {
      before: rect(before.position, before.outerSize),
      after: rect(after.position, after.outerSize),
      work: rect(work.position, work.size),
    };
    assert.equal(String((await drive("TrayForeground")).handle), handle);
    assert.ok(await documentFocused());
  } finally {
    writeFileSync(
      join(directory, "tray-restore.json"),
      JSON.stringify(receipt, null, 2),
    );
    if (!(await visible())) await nativeValue("plugin:window|show", target);
    await setRunInBackground(runInBackground);
    await resizeWorkbench(original.width, original.height);
  }
}

export function workbenchChecks() {
  it("guides the first port refresh on the local OS without opening a session", async () => {
    await openDeepLink("/");
    const checkNoSessions = async () => {
      const scopes = await hostQuery("state.scopes", "host");
      assert.equal(scopes.kind, "scopes");
      assert.equal(sessionScopes(scopes.value.scopes).length, 0);
    };
    await $("button[aria-label='Workspace menu']").waitForDisplayed();
    await checkNoSessions();
    await openTool("Devices");
    await click(dialogButton("Online devices"));
    const guide =
      "//*[@role='dialog']//details[summary[normalize-space()='Missing serial port?']]";
    await click($(guide + "/summary"));
    const expected = {
      win32: [
        "Windows",
        "Device Manager",
        "Windows Update",
        "Optional updates",
      ],
      darwin: [
        "macOS",
        "System Information",
        "Login Items & Extensions",
        "Privacy & Security",
      ],
      linux: ["Linux", "ls -l /dev/ttyUSB0", "id -nG", "dialout", "uucp"],
    }[process.platform];
    assert.ok(expected, process.platform);
    const [system, ...instructions] = expected;
    const picker = $(guide + "//*[@role='combobox']");
    await picker.waitForDisplayed();
    await browser.waitUntil(
      async () => (await picker.getText()).trim() === system,
    );
    const steps = await $(guide + "//ol").getText();
    for (const text of instructions) assert.ok(steps.includes(text), text);
    await click(byText("button", "Refresh devices", guide));
    const status = $(guide + "//*[@role='status']");
    await browser.waitUntil(async () =>
      /^(No serial ports found\.|Serial ports available: [1-9]\d*\.)/.test(
        (await status.getText()).trim(),
      ),
    );
    if (process.env.STARTER_E2E_VIRTUAL_ONLY === "1")
      assert.match(
        (await status.getText()).trim(),
        /^No serial ports found\.(?: |$)/,
      );
    await checkNoSessions();
    await browser.keys(Key.Escape);
    await $("[role=dialog]").waitForExist({ reverse: true });
  });

  it("edits and clones saved views through the real workspace menu and preserves independent drafts", async () => {
    await openDeepLink("/");
    await openVirtual();
    const typography = await browser.execute(async () => {
      await document.fonts.ready;
      const draft = document.querySelector(".workbench-draft");
      if (!draft) throw new Error("Send surface is unavailable");
      const style = getComputedStyle(draft);
      const context = document.createElement("canvas").getContext("2d");
      if (!context) throw new Error("Canvas text measurement is unavailable");
      context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      return {
        family: style.fontFamily,
        size: style.fontSize,
        userAgent: navigator.userAgent,
        narrow: context.measureText("iiiiiiii").width,
        wide: context.measureText("WWWWWWWW").width,
      };
    });
    const typographyDirectory = join(
      "artifacts",
      "e2e",
      process.env.STARTER_E2E_PHASE,
    );
    mkdirSync(typographyDirectory, { recursive: true });
    writeFileSync(
      join(typographyDirectory, "terminal-font-metrics.json"),
      JSON.stringify(typography, null, 2),
    );
    assert.ok(typography.narrow > 0, JSON.stringify(typography));
    assert.ok(
      Math.abs(typography.narrow - typography.wide) < 0.05,
      JSON.stringify(typography),
    );
    const before = await workspace();
    const saveLayout = await $("button[aria-label='Save current layout']");
    await saveLayout.click();
    await browser.waitUntil(async () => {
      const saved = await workspace();
      return (
        BigInt(saved.document.revision) > BigInt(before.document.revision) &&
        saved.document.value.views.length === 1
      );
    });
    await saveLayout.waitForEnabled();
    await openTool("Workspace");
    await (await field("View name")).setValue("Original view");
    const copyView = await openMenuItem(
      "[role='dialog'] button[aria-label='View actions']",
      "Copy view",
    );
    await click(copyView);
    await copyView.waitForExist({ reverse: true });
    await (await field("View name")).setValue("Clone view");
    await click(dialogButton("Save"));
    let saved;
    await browser.waitUntil(async () => {
      saved = await workspace();
      return (
        saved.document.value.views.map((view) => view.name).join("|") ===
        "Original view|Clone view"
      );
    });
    assert.ok(
      BigInt(saved.document.revision) > BigInt(before.document.revision),
    );
    assert.equal(saved.document.value.bindings.length, 2);
    assert.ok(
      saved.document.value.bindings.every(
        (binding) => binding.deviceId === "virtual:echo",
      ),
    );
    // Host 回读可能先于编辑器的保存确认。等待界面确认后再关闭并重载。
    await byText(
      "*[@role='status']",
      "Workspace saved",
      "//*[@role='dialog']",
    ).waitForExist();
    const editor = await $("[role=dialog].workbench-dialog");
    await click(editor.$("button[data-slot='dialog-close']"));
    await editor.waitForExist({ reverse: true });
    await reloadDocument(browser);
    const original = await $(
      "//*[@role='tab'][normalize-space()='Original view']",
    );
    await original.waitForExist();
    await original.click();
    // 恢复模板只恢复视图；显式打开 Virtual 才关联仍在运行的 Host 会话。
    await openVirtual();
    await (await sendDraft()).setValue("ORIGINAL UNSENT");
    const cloneDraft = await selectDraftTab("Clone view", "");
    await cloneDraft.setValue("CLONE UNSENT");
    await selectDraftTab("Original view", "ORIGINAL UNSENT");
    await saveDrafts();
    const state = await nativeValue("client_state_read");
    assert.ok(Object.values(state.state.drafts).includes("ORIGINAL UNSENT"));
    assert.ok(Object.values(state.state.drafts).includes("CLONE UNSENT"));
  });

  it("opens the same Virtual Echo session in the existing settings window without a second connection or send", async () => {
    const main = await browser.getWindowHandle();
    assert.deepEqual(await browser.getWindowHandles(), [main]);
    const { session, read } = await virtualEchoRawProbe();
    async function assertOriginalSession() {
      const { session: current } = await virtualEchoRawProbe();
      assert.equal(current.sessionId, session.sessionId);
      assert.equal(current.sessionEpoch, session.sessionEpoch);
    }
    const sourceTab = () => byText("*[@role='tab']", "Original view");
    let secondary,
      closingFromSecondary = false;
    try {
      assert.equal((await invoke("open_other_window")).ok, true);
      await browser.waitUntil(
        async () => (await browser.getWindowHandles()).length === 2,
      );
      secondary = (await browser.getWindowHandles()).find(
        (handle) => handle !== main,
      );
      assert.ok(secondary);
      await browser.switchToWindow(secondary);
      await ready("secondary");
      await openDeepLink("/settings");
      await $("#settings-language").waitForDisplayed();
      if (process.env.STARTER_E2E_VIRTUAL_ONLY === "1") {
        await checkPairingRevision(main, secondary);
        console.log(
          "native_browser_access replacement=readOnly revoked=true stale_entries=0",
        );
      }
      await browser.switchToWindow(main);
      await focusMainWindow();
      const tab = await sourceTab();
      assert.equal(await tab.getAttribute("aria-selected"), "true");
      // 通过真实 WebView 的标签键盘入口触发菜单，保留原生窗口路由和确认。
      await browser.execute((button) => {
        button.focus();
        button.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "F10",
            shiftKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      }, tab);
      await click(byText("*[@role='menuitem']", "Open in another window"));
      await browser.switchToWindow(secondary);
      await ready("secondary");
      const activeTab = ".workbench-tablist [role='tab'][aria-selected='true']";
      try {
        await browser.waitUntil(
          () => browser.execute(() => location.hash === "#/"),
          {
            timeoutMsg:
              "Secondary window did not leave settings for the workbench",
          },
        );
        await $(
          activeTab + " [data-session-state='connected']",
        ).waitForDisplayed();
        await browser.waitUntil(
          () =>
            browser.execute(
              (selector) => document.activeElement?.matches(selector) === true,
              activeTab,
            ),
          {
            timeoutMsg:
              "The selected session tab did not receive keyboard focus",
          },
        );
      } catch (error) {
        const state = await browser.execute((selector) => {
          const tab = document.querySelector(selector);
          return {
            route: location.hash.split("?")[0],
            focused: document.hasFocus(),
            selected: !!tab,
            tabFocused: document.activeElement === tab,
            connection: tab
              ?.querySelector("[data-session-state]")
              ?.getAttribute("data-session-state"),
          };
        }, activeTab);
        throw new Error("Secondary window: " + JSON.stringify(state), {
          cause: error,
        });
      }
      await assertOriginalSession();
      if (process.env.STARTER_E2E_VIRTUAL_ONLY === "1") {
        // 模拟首次编辑上报迟到。原生端看到空登记，页面仍持有真实草稿。
        const draft = await sendDraft();
        closingFromSecondary = true;
        await observeLifecycle();
        const save = $("button[aria-label='Save drafts']");
        const edited = "SECONDARY CLOSE UNSENT";
        await draft.setValue(edited);
        await save.waitForEnabled();
        await nativeValue("set_window_work_state", { names: [] });
        await nativeValue("plugin:window|close", { label: "secondary" });
        const prompt = $(
          "[data-lifecycle-request][data-lifecycle-phase='prompt']",
        );
        await prompt.waitForDisplayed();
        const first = Number(
          await prompt.getAttribute("data-lifecycle-request"),
        );
        const expected = { id: first, action: "close", windows: ["secondary"] };
        assert.deepEqual((await lifecycleEvents()).requests.at(-1), expected);
        // 次窗已存在。关闭协商期间，两个方向都不得抢占待确认的窗口。
        for (const source of [secondary, main]) {
          await browser.switchToWindow(source);
          for (const command of [
            "open_other_window",
            "restore_rule_alert_window",
          ]) {
            const blocked = await invoke(command);
            assert.equal(blocked.ok, false, command);
            assert.equal(blocked.failure.code, "CONFLICT", command);
          }
        }
        await browser.switchToWindow(secondary);
        assert.equal(
          Number(await prompt.getAttribute("data-lifecycle-request")),
          first,
        );
        await browser.keys(Key.Escape);
        await waitForLifecycleDialogToClose();
        await browser.waitUntil(async () =>
          (await lifecycleEvents()).finished.includes(first),
        );
        await browser.switchToWindow(main);
        await nativeValue("open_other_window");
        await browser.switchToWindow(secondary);
        await nativeValue("restore_rule_alert_window");
        assert.equal(await sendDraft().getValue(), edited);
        assert.equal(await save.isEnabled(), true);
        await assertOriginalSession();
        assert.deepEqual(
          (await browser.getWindowHandles()).sort(),
          [main, secondary].sort(),
        );
        // 未建稿和显式空稿是不同状态。用下一次关闭的明确丢弃确认结束测试。
        await nativeValue("plugin:window|close", { label: "secondary" });
        const discard = dialogButton("Discard and continue");
        await discard.waitForEnabled();
        const next = (await lifecycleEvents()).requests.at(-1);
        assert.ok(next.id > first);
        assert.deepEqual(next, { ...expected, id: next.id });
        await click(discard);
        await browser.switchToWindow(main);
        await browser.waitUntil(
          async () => (await browser.getWindowHandles()).length === 1,
          {
            timeoutMsg:
              "The secondary draft was explicitly discarded but the window did not close",
          },
        );
        console.log(
          "native_window_close secondary=cancelled draft=preserved discard=closed reuse=blocked-both-then-restored",
        );
      } else {
        assert.deepEqual(
          (await browser.getWindowHandles()).sort(),
          [main, secondary].sort(),
        );
      }
    } finally {
      // 保留失败时的原始异常和次窗口现场，避免再次请求关闭掩盖首个故障。
      if (!closingFromSecondary) {
        await browser.switchToWindow(main);
        if (
          secondary &&
          (await browser.getWindowHandles()).includes(secondary)
        ) {
          await nativeValue("plugin:window|close", { label: "secondary" });
          await browser.waitUntil(
            async () => (await browser.getWindowHandles()).length === 1,
          );
        }
      }
    }
    await assertOriginalSession();
    assert.equal(await sourceTab().getAttribute("aria-selected"), "true");
    assert.equal(await sendDraft().getValue(), "ORIGINAL UNSENT");
    await $("button[aria-label='Send']").waitForEnabled();
    const { events } = await read();
    assert.deepEqual(
      events.filter(({ kind }) => kind === "tx" || kind === "tx_intent"),
      [],
    );
  });

  if (
    (process.platform === "linux" &&
      process.env.SWB_E2E_X11_GLOBAL_SEND === "1") ||
    (["win32", "darwin"].includes(process.platform) &&
      process.env.SWB_E2E_FILE_DRAG)
  ) {
    it("drags the live tab out on both sides and restores the secondary window position without TX", async () => {
      await checkSessionDrag(xdo, focusMainWindow, sendDraft);
    });
  }

  if (
    process.platform === "win32" &&
    process.env.STARTER_E2E_VIRTUAL_ONLY === "1" &&
    process.env.GITHUB_ACTIONS === "true" &&
    process.env.RUNNER_ENVIRONMENT === "github-hosted"
  ) {
    it(
      "restores the hidden Virtual Echo session by relaunch, tray click and recovery menu without sending",
      checkWindowsTrayRestore,
    );
    it(
      "keeps devices, receive search and the unsent draft accessible at 200% WebView2 zoom",
      checkWorkbenchZoom,
    );
    it(
      "matches system and WebView focus in both languages without sending",
      checkWindowsFocus,
    );
  }

  it("waits for actual configuration completion and renders one TX block with its receipt", async () => {
    await openTool("Connection parameters");
    await (await field("Baud rate")).setValue("250000");
    const apply = await $("button=Apply configuration");
    await apply.waitForEnabled();
    await apply.click();
    await apply.waitForEnabled({ reverse: true });
    await browser.waitUntil(
      async () =>
        (await $("[data-panel-id='session-controls']").getAttribute(
          "aria-busy",
        )) === "false",
    );
    // 应用后按钮会禁用，WebKit 可能不再保留它的键盘焦点。
    // 等待已提交值追上草稿，再从明确的可编辑位置按一次 Esc。
    const reset = await $("button=Reset configuration");
    await reset.waitForExist();
    await reset.waitForEnabled({ reverse: true });
    const baud = await field("Baud rate");
    assert.equal(await baud.getValue(), "250000");
    const waitField = await $("[role=dialog] input[id$='-readWaitMs']");
    await waitField.click();
    await browser.waitUntil(() => waitField.isFocused(), {
      timeoutMsg: "Read wait did not receive focus after configuration",
    });
    await browser.keys(Key.Escape);
    await $("[role=dialog]").waitForExist({ reverse: true });
    await openTool("Control lines and receipts");
    await $(
      "//*[@role='tab'][starts-with(normalize-space(), 'Receipt (')]",
    ).click();
    await browser.waitUntil(() =>
      browser.execute(() => {
        const tables = document.querySelectorAll(
          "[role=dialog] table[aria-label='Configuration receipt']",
        );
        return [...tables].some((table) => {
          const rows = [...table.querySelectorAll("tbody tr")];
          const complete = [
            ...table.closest("article").children[0].querySelectorAll("span"),
          ].some((state) => state.textContent.trim() === "Completed");
          return (
            complete &&
            rows.length > 0 &&
            rows.every((row) => {
              const cells = [...row.children].map((cell) =>
                cell.textContent.trim(),
              );
              return cells[2] === "Applied" && cells[1] === cells[3];
            }) &&
            rows.some(
              (row) =>
                row.children[0]?.textContent.trim() === "Baud rate" &&
                row.children[3]?.textContent.trim() === "250000",
            )
          );
        });
      }),
    );
    await browser.keys(Key.Escape);
    await $("[role=dialog]").waitForExist({ reverse: true });
    await $("button[aria-label='Connection parameters']").waitForExist();
    const draft = await sendDraft();
    await draft.setValue("M1B-NATIVE-TX");
    await clickEnabled("button[aria-label='Send']");
    await browser.waitUntil(async () => {
      const state = await streamPayloadState("M1B-NATIVE-TX");
      return state.txRows === 1 && state.acceptedTxRows === 1;
    });
    await draft.setValue("UNSENT AFTER RESTART");
    await saveDrafts();
  });

  it("routes focused ANSI keys to Virtual Echo and keeps F1 in the workbench", async function () {
    await browser.waitUntil(
      async () => (await streamPayloadState("M1B-NATIVE-TX")).rxRows > 0,
    );
    const toolbar = ".workbench-receive-toolbar";
    const original = await $(toolbar + " [role=radio][aria-checked=true]");
    const display = toolbar + " button[aria-label='Display options']";
    await clickEnabled(display);
    await click(dialogButton("ANSI terminal"));
    await browser.keys(Key.Escape);
    await $(".workbench-display-options").waitForExist({ reverse: true });
    await browser.waitUntil(() => $(display).isFocused(), {
      timeoutMsg: "Display options did not return focus to its trigger",
    });
    const keyboard = byText("label", "Send keyboard input").$("[role=switch]");
    await keyboard.waitForEnabled();
    assert.equal(await keyboard.getAttribute("aria-checked"), "false");
    const input = ".workbench-ansi-view .xterm-helper-textarea";
    const waitForInput = async (step) => {
      // Updating the stream may replace xterm's textarea. Observe the current node.
      const readFocus = () =>
        browser.execute((selector) => {
          const field = document.querySelector(selector);
          const active = document.activeElement;
          return {
            attached: !!field,
            readonly: field?.getAttribute("aria-readonly"),
            focused: !!field && active === field && document.hasFocus(),
            tag: active?.tagName,
            className: active?.className,
          };
        }, input);
      try {
        await browser.waitUntil(async () => {
          const state = await readFocus();
          return state.focused && state.readonly === "false";
        });
      } catch (cause) {
        const checked = await keyboard.getAttribute("aria-checked");
        throw new Error(
          `ANSI focus after ${step}: checked=${checked} ${JSON.stringify(await readFocus())}`,
          { cause },
        );
      }
    };
    await $(input).waitForExist();
    await keyboard.click();
    await waitForInput("enabling keyboard input");
    const { read } = await virtualEchoRawProbe();
    // The embedded WebDriver dispatches synthetic DOM keys. They must not reach TX.
    await browser.keys(Key.ArrowUp);
    await browser.keys(Key.F1);
    const search = await (await shortcutDialog()).$("input[type=search]");
    await search.waitForDisplayed();
    await browser.waitUntil(
      () =>
        browser.execute((field) => {
          const dialog = field.closest('[role="dialog"][data-state="open"]');
          return (
            document.hasFocus() &&
            document.activeElement === field &&
            !!dialog &&
            getComputedStyle(dialog).opacity === "1" &&
            !dialog
              .getAnimations()
              .some((animation) => animation.playState === "running")
          );
        }, search),
      {
        timeoutMsg:
          "F1 did not transfer keyboard focus from ANSI to shortcut search",
      },
    );
    await browser.waitUntil(
      () =>
        browser.execute(
          () => !document.querySelector('[data-slot="tooltip-content"]'),
        ),
      {
        timeoutMsg:
          "A background tooltip remained above shortcut search after F1",
      },
    );
    // Exercise one real Escape on the same isolated Mac that sends terminal keys.
    if (
      process.platform === "darwin" &&
      process.env.GITHUB_ACTIONS === "true"
    ) {
      let posted;
      let route;
      try {
        assert.equal(
          await browser.execute(observeShortcutEscape, search),
          true,
          "Shortcut search lost focus before Escape",
        );
        posted = await sendAnsiKeys("AnsiEscape");
        if (posted)
          await (await shortcutDialog()).waitForExist({ reverse: true });
      } finally {
        route = await browser.execute(
          () => window.finishShortcutEscape?.() ?? null,
        );
        console.info("ANSI shortcut Escape route", JSON.stringify(route));
      }
      if (posted) {
        assert.equal(
          route?.down?.trusted,
          true,
          "The WebView did not receive native Escape",
        );
        assert.equal(
          route.down.search,
          true,
          "Escape missed the shortcut search",
        );
        assert.equal(
          route.down.focused,
          true,
          "Escape arrived after search lost focus",
        );
      } else await closeShortcutHelp();
    } else {
      await closeShortcutHelp();
    }
    await waitForInput("closing shortcut help");
    const restore = async () => {
      await click(original);
      await $(input).waitForExist({ reverse: true });
      assert.equal(await sendDraft().getValue(), "UNSENT AFTER RESTART");
    };
    assert.deepEqual((await read()).events, []);
    if (
      process.env.GITHUB_ACTIONS !== "true" ||
      !(await sendAnsiKeys("AnsiUp"))
    ) {
      await restore();
      return this.skip();
    }
    await browser.waitUntil(async () => rawRxBytes(await read()).length >= 3, {
      timeoutMsg: "Virtual Echo did not receive native ArrowUp",
    });
    assert.deepEqual(rawRxBytes(await read()), Buffer.from("\x1b[A", "ascii"));
    const expected = Buffer.from("\x1b[A\x1bOQ\x01\x1bx", "ascii");
    const mac = process.platform === "darwin";
    const steps = mac
      ? [
          ["AnsiF2", 6],
          ["AnsiCtrlA", 7],
          ["AnsiOptionX", 9],
        ]
      : [["AnsiSequence", expected.length]];
    for (const [action, length] of steps) {
      await waitForInput("before " + action);
      if (mac) {
        await browser.execute(
          (selector, [code, keyCode]) => {
            // Observe only this fixed probe, even if xterm recreates its input.
            const root = document.documentElement;
            delete root.dataset.ansiProbe;
            const observe = (event) => {
              if (
                !event.isTrusted ||
                (event.code !== code &&
                  event.key !== code &&
                  event.keyCode !== keyCode)
              )
                return;
              window.removeEventListener("keydown", observe, true);
              const route = {
                codeMatched: event.code === code,
                terminal: event.target === document.querySelector(selector),
                focused: document.hasFocus(),
                alt: event.altKey,
                ctrl: event.ctrlKey,
                keyCode: event.keyCode,
                composing: event.isComposing,
              };
              setTimeout(() => {
                root.dataset.ansiProbe = JSON.stringify({
                  ...route,
                  prevented: event.defaultPrevented,
                });
              }, 0);
            };
            window.addEventListener("keydown", observe, true);
            setTimeout(
              () => window.removeEventListener("keydown", observe, true),
              15000,
            );
          },
          input,
          {
            AnsiF2: ["F2", 113],
            AnsiCtrlA: ["KeyA", 65],
            AnsiOptionX: ["KeyX", 88],
          }[action],
        );
      }
      assert.ok(await sendAnsiKeys(action));
      const prefix = expected.subarray(0, length);
      try {
        await browser.waitUntil(
          async () => rawRxBytes(await read()).length >= length,
        );
      } catch (cause) {
        const received = rawRxBytes(await read()).toString("hex");
        const route = await browser.execute(
          () => document.documentElement.dataset.ansiProbe ?? null,
        );
        throw new Error(
          "Virtual Echo ANSI RX after " +
            action +
            ": " +
            received +
            ", expected " +
            prefix.toString("hex") +
            ", route: " +
            route,
          { cause },
        );
      }
      assert.deepEqual(rawRxBytes(await read()), prefix);
    }
    const page = await read();
    const tx = page.events.filter(({ kind }) => kind === "tx");
    assert.deepEqual(
      Buffer.concat(
        tx.map(({ payload }) => {
          assert.equal(payload.outcome, "accepted");
          return Buffer.from(payload.bytesBase64, "base64");
        }),
      ),
      expected,
    );
    assert.deepEqual(rawRxBytes(page), expected);
    await restore();
  });

  fileDropChecks(openTool);

  if (
    process.platform === "linux" &&
    process.env.SWB_E2E_X11_GLOBAL_SEND === "1"
  ) {
    it("preserves an X11 hotkey on conflict, dispatches once, and releases it", async () => {
      const hotkey = "ctrl+shift+F9";
      const grabHelper = process.env.SWB_E2E_X11_GRAB_HELPER;
      assert.ok(
        grabHelper,
        "The isolated X11 suite must provide its grab helper",
      );
      const draft = await sendDraft();
      const original = await draft.getValue();
      const payload = "SWB-X11-GLOBAL-SEND-" + randomUUID().slice(0, 8);
      const bytes = Buffer.from(payload, "ascii");
      const directory = join("artifacts", "e2e", process.env.STARTER_E2E_PHASE);
      const receipt = {
        platform: "x11",
        osRelease: osRelease(),
        candidate: process.env.GITHUB_SHA,
      };

      let registered = false;
      let other;
      try {
        await draft.setValue(payload);
        await editGlobalSend();
        await captureGlobalSendKey("F9");
        await $("#shortcut-capture").waitForExist({ reverse: true });
        registered = true;
        receipt.binding = await (await globalShortcutKey()).getText();
        assert.match(receipt.binding, /F9$/);
        await closeShortcutHelp();

        await withGlobalSendPeer(
          grabHelper,
          join(directory, "x11-global-send-conflict.log"),
          async (peer, command) => {
            receipt.conflictingPeer = peer;
            await editGlobalSend();
            await captureGlobalSendKey("F10");
            const conflict = await $("#shortcut-conflict");
            await conflict.waitForDisplayed();
            assert.match(await conflict.getText(), /system, another app/i);
            receipt.conflictBinding = await (
              await globalShortcutKey()
            ).getText();
            assert.equal(receipt.conflictBinding, receipt.binding);
            await command("retained");
            receipt.retained = true;
            await clickEnabled("button=Cancel");
            await closeShortcutHelp();
          },
        );

        await checkWorkbenchForegroundSend(
          receipt,
          async () => {
            const foregroundWindow = await xdo("getactivewindow");
            await xdo("key", hotkey);
            assert.equal(await xdo("getactivewindow"), foregroundWindow);
            return { foregroundWindow };
          },
          bytes,
        );
        const read = await globalSendRawReader();
        const title = "Serial Workbench X11 test focus";
        other = spawn("xmessage", ["-title", title, "Native hotkey focus"], {
          stdio: "ignore",
        });
        const otherWindow = await xdo("search", "--sync", "--name", title);
        await xdo("windowactivate", "--sync", otherWindow);
        receipt.focusBefore = await xdo("getactivewindow");
        assert.equal(receipt.focusBefore, otherWindow);
        await xdo("keydown", hotkey);
        try {
          await browser.waitUntil(async () => {
            receipt.raw = await read();
            return rawRxBytes(receipt.raw).length >= bytes.length;
          });
          await delay(800);
        } finally {
          await xdo("keyup", hotkey);
        }
        receipt.raw = await read();
        checkGlobalSendRaw(receipt.raw, bytes);
        receipt.focusAfter = await xdo("getactivewindow");
        assert.equal(receipt.focusAfter, otherWindow);

        await disableGlobalSend();
        registered = false;
        const readDisabled = await globalSendRawReader();
        await xdo("windowactivate", "--sync", otherWindow);
        receipt.disabledFocus = await xdo("getactivewindow");
        assert.equal(receipt.disabledFocus, otherWindow);
        await xdo("key", hotkey);
        await delay(500);
        receipt.disabledRaw = await readDisabled();
        assert.deepEqual(receipt.disabledRaw.events, []);
        await withGlobalSendPeer(
          grabHelper,
          join(directory, "x11-global-send-release.log"),
          async (_peer, command) => {
            await command("reclaim");
            receipt.reclaimed = true;
          },
        );

        await editGlobalSend();
        await captureGlobalSendKey("F9");
        await $("#shortcut-capture").waitForExist({ reverse: true });
        registered = true;
        assert.equal(
          await (await globalShortcutKey()).getText(),
          receipt.binding,
        );
        await closeShortcutHelp();
        await editGlobalSend();
        await captureGlobalSendKey("F8");
        await $("#shortcut-capture").waitForExist({ reverse: true });
        receipt.changedBinding = await (await globalShortcutKey()).getText();
        assert.match(receipt.changedBinding, /F8$/);
        await closeShortcutHelp();
        await withGlobalSendPeer(
          grabHelper,
          join(directory, "x11-global-send-change.log"),
          async (_peer, command) => {
            await command("reclaim");
            receipt.reclaimedAfterChange = true;
          },
        );

        const readChanged = await globalSendRawReader();
        await xdo("windowactivate", "--sync", otherWindow);
        receipt.changedFocusBefore = await xdo("getactivewindow");
        assert.equal(receipt.changedFocusBefore, otherWindow);
        await xdo("key", hotkey);
        await delay(500);
        receipt.oldKeyRaw = await readChanged();
        assert.deepEqual(receipt.oldKeyRaw.events, []);
        await xdo("key", "ctrl+shift+F8");
        await browser.waitUntil(async () => {
          receipt.newKeyRaw = await readChanged();
          return (
            receipt.newKeyRaw.events.some(({ kind }) => kind === "tx") &&
            rawRxBytes(receipt.newKeyRaw).length >= bytes.length
          );
        });
        checkGlobalSendRaw(receipt.newKeyRaw, bytes);
        receipt.changedFocusAfter = await xdo("getactivewindow");
        assert.equal(receipt.changedFocusAfter, otherWindow);

        const readHidden = await checkTrayHiddenGlobalSend(
          receipt,
          async () => {
            await xdo("windowactivate", "--sync", otherWindow);
            const focus = await xdo("getactivewindow");
            assert.equal(focus, otherWindow);
            await xdo("key", "ctrl+shift+F8");
            assert.equal(await xdo("getactivewindow"), otherWindow);
            return focus;
          },
        );
        await xdo("windowactivate", "--sync", otherWindow);
        receipt.restoredFocus = await xdo("getactivewindow");
        assert.equal(receipt.restoredFocus, otherWindow);
        await xdo("key", "ctrl+shift+F8");
        await browser.waitUntil(async () => {
          receipt.restoredRaw = await readHidden();
          return rawRxBytes(receipt.restoredRaw).length >= bytes.length;
        });
        checkGlobalSendRaw(receipt.restoredRaw, bytes);
      } catch (error) {
        receipt.failure =
          error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, "native-global-send.json"),
          JSON.stringify(receipt, null, 2),
        );
        other?.kill();
        if (registered) await disableGlobalSend();
        await draft.setValue(original);
      }
    });
  }

  const globalSendHelper = process.env.SWB_E2E_GLOBAL_SEND_HELPER;
  if (globalSendHelper && ["win32", "darwin"].includes(process.platform)) {
    it("checks system shortcut conflict and release and records cross-app dispatch", async () => {
      const directory = join("artifacts", "e2e", process.env.STARTER_E2E_PHASE);
      const draft = await sendDraft();
      const original = await draft.getValue();
      const payload = "SWB-GLOBAL-SEND-" + randomUUID().slice(0, 8);
      const bytes = Buffer.from(payload, "ascii");
      const receipt = {
        platform: process.platform,
        osRelease: osRelease(),
        candidate: process.env.GITHUB_SHA,
        conflict: false,
        reclaimed: false,
      };
      try {
        await withGlobalSendPeer(
          globalSendHelper,
          join(directory, "global-send-peer.log"),
          async (peer, command) => {
            receipt.peer = peer;
            await draft.setValue(payload);
            await editGlobalSend();
            assert.equal(await (await globalShortcutKey()).getText(), "Off");
            await captureGlobalSendKey("F9");
            await $("#shortcut-capture").waitForExist({ reverse: true });
            const saved = await (await globalShortcutKey()).getText();
            assert.match(saved, /F9$/);
            receipt.binding = saved;
            await closeShortcutHelp();

            await editGlobalSend();
            await captureGlobalSendKey("F10");
            const conflict = await $("#shortcut-conflict");
            await conflict.waitForDisplayed();
            assert.match(await conflict.getText(), /system, another app/i);
            assert.equal(await (await globalShortcutKey()).getText(), saved);
            receipt.conflict = true;
            await command("retained");
            receipt.retained = true;
            await clickEnabled("button=Cancel");
            const traceStart = readGlobalSendNativeTrace(directory).length;
            await closeShortcutHelp();

            let dispatchFailure;
            try {
              if (peer.canPost) {
                try {
                  const pid = Number(process.env.STARTER_E2E_APP_PID);
                  assert.ok(Number.isSafeInteger(pid) && pid > 0);
                  const pressWorkbench = async () => {
                    const posted = await command("press-workbench");
                    assert.equal(posted.foreground, true);
                    assert.equal(posted.foregroundPID, pid);
                    return posted;
                  };
                  await checkWorkbenchForegroundSend(
                    receipt,
                    async () => {
                      await waitForSendTarget(
                        directory,
                        traceStart,
                        receipt,
                        "workbenchTarget",
                      );
                      return pressWorkbench();
                    },
                    bytes,
                  );
                  if (process.platform === "win32") {
                    receipt.preprocess = {};
                    await checkPreprocessedGlobalSend(
                      directory,
                      traceStart,
                      receipt.preprocess,
                      pressWorkbench,
                      payload,
                    );
                  }
                } catch (error) {
                  dispatchFailure = { error };
                  receipt.workbenchFailure =
                    error instanceof Error ? error.message : String(error);
                } finally {
                  receipt.workbenchNativeTrace =
                    readGlobalSendNativeTrace(directory).slice(traceStart);
                }
                const read = await globalSendRawReader();
                receipt.focus = await command("focus");
                await browser.waitUntil(
                  async () => {
                    receipt.focus = await command("foreground");
                    return receipt.focus.foreground;
                  },
                  {
                    timeoutMsg:
                      "The independent test application did not get foreground",
                  },
                );
                if (process.platform === "darwin") {
                  receipt.controlPosted = await command("press-control");
                  await browser.waitUntil(
                    async () => {
                      receipt.controlObserved = await command("foreground");
                      return (
                        receipt.controlObserved.controlPresses > 0 &&
                        receipt.controlObserved.controlReleases > 0
                      );
                    },
                    {
                      timeout: 2000,
                      timeoutMsg:
                        "The macOS F10 control produced no complete Carbon callback",
                    },
                  );
                  assert.equal(receipt.controlObserved.foreground, true);
                  assert.equal(receipt.controlObserved.controlPresses, 1);
                  assert.equal(receipt.controlObserved.controlReleases, 1);
                }
                await waitForSendTarget(
                  directory,
                  traceStart,
                  receipt,
                  "crossAppTarget",
                );
                assert.equal((await command("press")).foreground, true);
                receipt.inputPostedWithPeerForeground = true;
                await browser.waitUntil(
                  async () => {
                    const page = await read();
                    receipt.raw = page;
                    return (
                      page.events.some(({ kind }) => kind === "tx") &&
                      rawRxBytes(page).length >= bytes.length
                    );
                  },
                  {
                    timeoutMsg:
                      "No matching Virtual Echo TX and RX reached the Raw page",
                  },
                );
                await delay(300);
                const page = await read();
                receipt.raw = page;
                checkGlobalSendRaw(page, bytes);
                assert.equal((await command("foreground")).foreground, true);
                receipt.dispatch = "passed";

                await checkTrayHiddenGlobalSend(receipt, async () => {
                  assert.equal((await command("foreground")).foreground, true);
                  await command("retained");
                  const posted = await command("press");
                  assert.equal(posted.foreground, true);
                  return posted;
                });
              } else {
                receipt.dispatch = "system-input-authorization-unavailable";
                assert.equal(process.platform, "darwin");
                console.warn(
                  "Global shortcut dispatch still needs a macOS session authorized to post input.",
                );
              }
            } catch (error) {
              receipt.crossAppFailure =
                error instanceof Error ? error.message : String(error);
              dispatchFailure ??= { error };
            } finally {
              receipt.nativeTrace =
                readGlobalSendNativeTrace(directory).slice(traceStart);
            }
            try {
              await disableGlobalSend();
              await command("reclaim");
              receipt.reclaimed = true;
            } catch (error) {
              if (!dispatchFailure) throw error;
              receipt.releaseFailure =
                error instanceof Error ? error.message : String(error);
            }
            if (dispatchFailure) throw dispatchFailure.error;
          },
        );
      } catch (error) {
        receipt.failure =
          error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, "native-global-send.json"),
          JSON.stringify(receipt, null, 2),
        );
        if (!receipt.failure) await draft.setValue(original);
      }
    });
  }

  it("keeps connected controls usable through rapid theme changes and focus refreshes", async () => {
    const before = await readSettings();
    const savedDraftsBefore = (await nativeValue("client_state_read")).state
      .drafts;
    const retainedDraft = await (await sendDraft()).getValue();
    await (await sendDraft()).setValue("RESPONSIVE-NATIVE-LOOP");
    await browser.execute(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    await $("button[aria-label='Send']").waitForEnabled();
    await $("button[aria-label='Close session']").waitForEnabled();
    await browser.execute(() => {
      const samples = [];
      const started = performance.now();
      const observation = { samples, frame: 0, timedOut: false };
      window.__workbenchResponsiveness = observation;
      const sample = () => {
        const close = document.querySelector(
          "button[aria-label='Close session']",
        );
        const send = document.querySelector("button[aria-label='Send']");
        samples.push({
          elapsedMs: performance.now() - started,
          closeDisabled: !close || close.disabled,
          sendDisabled: !send || send.disabled,
        });
        if (performance.now() - started < 15000)
          observation.frame = requestAnimationFrame(sample);
        else observation.timedOut = true;
      };
      observation.frame = requestAnimationFrame(sample);
    });
    let failure;
    try {
      for (let index = 0; index < 8; index++) {
        await $("button[data-theme-control]").click();
        await browser.execute(() => window.dispatchEvent(new Event("focus")));
      }
      await browser.pause(1200);
      const selected = await browser.execute(() =>
        document.documentElement.classList.contains("dark") ? "dark" : "light",
      );
      await browser.waitUntil(
        async () => (await readSettings()).settings.theme === selected,
      );
      await $("button[aria-label='Send']").waitForEnabled();
      await $("button[aria-label='Close session']").waitForEnabled();
      const notices = await browser.execute(() =>
        [...document.querySelectorAll(".app-notification [role=alert]")]
          .map((element) => element.textContent?.trim())
          .filter(Boolean),
      );
      assert.deepEqual(
        notices,
        [],
        "Theme changes raised a connection or persistence error",
      );
      const observation = await browser.execute(() => {
        const current = window.__workbenchResponsiveness;
        cancelAnimationFrame(current.frame);
        return { samples: current.samples, timedOut: current.timedOut };
      });
      const { samples } = observation;
      assert.equal(
        observation.timedOut,
        false,
        "Theme/focus observation exceeded its bounded sampling period",
      );
      assert.ok(samples.length > 5, "Native frame observation did not run");
      assert.ok(
        samples.every(
          (sample) => !sample.closeDisabled && !sample.sendDisabled,
        ),
        "Unrelated theme/focus changes disabled connected controls",
      );
      await clickEnabled("button[aria-label='Send']");
      await browser.waitUntil(
        async () =>
          (await streamPayloadState("RESPONSIVE-NATIVE-LOOP"))
            .acceptedTxRows === 1,
      );
      await patchSettings({ theme: before.settings.theme });
      await (await sendDraft()).setValue(retainedDraft);
      // 恢复已保存的原草稿后应保持干净，不产生一次多余保存。
      await $("button[aria-label='Save drafts']").waitForEnabled({
        reverse: true,
      });
      assert.equal(await (await sendDraft()).getValue(), retainedDraft);
      assert.deepEqual(
        (await nativeValue("client_state_read")).state.drafts,
        savedDraftsBefore,
      );
    } catch (error) {
      failure = error;
    } finally {
      try {
        const samples = await browser.execute(() => {
          const observation = window.__workbenchResponsiveness;
          cancelAnimationFrame(observation.frame);
          delete window.__workbenchResponsiveness;
          return {
            samples: observation.samples,
            timedOut: observation.timedOut,
          };
        });
        const directory = join(
          "artifacts",
          "e2e",
          process.env.STARTER_E2E_PHASE,
        );
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, "workbench-responsiveness.json"),
          JSON.stringify(
            {
              ...samples,
              scope: "theme/focus changes before the explicit send",
              themeClicks: 8,
              passed: !failure,
            },
            null,
            2,
          ),
        );
      } catch (evidenceError) {
        if (!failure) failure = evidenceError;
        else
          console.warn(
            "Responsiveness failure evidence could not be completed",
          );
      }
    }
    if (failure) throw failure;
  });

  it("sends ten thousand bytes through the real virtual backend without disabling close", async () => {
    const retainedDraft = await (await sendDraft()).getValue();
    const payload = ("NATIVE-10000-" + "0123456789".repeat(1000)).slice(
      0,
      10000,
    );
    await (await sendDraft()).setValue(payload);
    await $("button[aria-label='Send']").waitForEnabled();
    await browser.execute(observeLargeTx);
    let failure;
    try {
      await clickEnabled("button[aria-label='Send']");
      await browser.waitUntil(async () => {
        const state = await streamPayloadState(payload);
        return (
          state.txRows === 1 && state.acceptedTxRows === 1 && state.rxRows === 1
        );
      });
      const samples = await browser.execute(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() =>
              resolve(window.__workbenchLargeTx.samples),
            ),
          ),
      );
      assert.ok(
        samples.some((sample) => sample.source === "frame"),
        "Close observation did not sample a frame",
      );
      assert.ok(
        samples.every((sample) => !sample.closeDisabled),
        "The large send disabled close",
      );
    } catch (error) {
      failure = error;
    } finally {
      let observation;
      try {
        observation = await browser.execute(() => {
          const observation = window.__workbenchLargeTx;
          observation.stop();
          return observation.samples;
        });
        await (await sendDraft()).setValue(retainedDraft);
      } catch (cleanupError) {
        if (!failure) failure = cleanupError;
        else console.warn("Large send cleanup could not be completed");
      }
      try {
        const directory = join(
          "artifacts",
          "e2e",
          process.env.STARTER_E2E_PHASE,
        );
        mkdirSync(directory, { recursive: true });
        writeFileSync(
          join(directory, "workbench-large-tx.json"),
          JSON.stringify(
            {
              bytes: 10000,
              samples: observation,
              passed: !failure,
              scope: "Actual Native GUI and virtual Host; no physical hardware",
            },
            null,
            2,
          ),
        );
      } catch (evidenceError) {
        if (!failure) failure = evidenceError;
        else console.warn("Large send failure evidence could not be completed");
      }
    }
    if (failure) throw failure;
  });

  it("reattaches and subscribes after the owned Host restarts without replaying the draft", async () => {
    const previous = await nativeValue("host_attachment");
    const response = await restartOwnedHost();
    assert.equal(response.hostId, previous.attachment.hostId);
    assert.ok(
      BigInt(response.instanceEpoch) >
        BigInt(previous.attachment.instanceEpoch),
    );
    const retry = await $(
      "button[aria-label='Retry local service connection']",
    );
    await retry.waitForEnabled();
    await retry.click();
    await retry.waitForExist({ reverse: true });
    assert.equal(
      (await nativeValue("host_attachment")).attachment.instanceEpoch,
      response.instanceEpoch,
    );
    const draft = await sendDraft();
    assert.equal(await draft.getValue(), "UNSENT AFTER RESTART");
    await openVirtual();
    assert.equal(await draft.getValue(), "UNSENT AFTER RESTART");
    assert.equal((await streamPayloadState("UNSENT AFTER RESTART")).rows, 0);
    const read = await globalSendRawReader();
    const payload = "M1B-NEW-HOST";
    const bytes = Buffer.from(payload, "utf8");
    await draft.setValue(payload);
    assert.equal(await draft.getValue(), payload);
    const send = await $("button[aria-label='Send']");
    await send.waitForEnabled();
    await browser.execute((button) => button.focus(), send);
    await browser.waitUntil(() => send.isFocused(), {
      timeoutMsg:
        "The send button did not receive keyboard focus after restart",
    });
    await browser.keys(Key.Enter);
    await browser.waitUntil(
      async () => rawRxBytes(await read()).length >= bytes.length,
      { timeoutMsg: "The restarted Host did not echo the new draft" },
    );
    checkGlobalSendRaw(await read(), bytes);
    await browser.waitUntil(
      async () => {
        const stream = await streamPayloadState(payload);
        return stream.acceptedTxRows > 0 && stream.rxRows > 0;
      },
      { timeoutMsg: "The workbench did not display the new Host's TX and RX" },
    );
    assert.equal((await streamPayloadState("UNSENT AFTER RESTART")).rows, 0);
    await saveDrafts();
    await closeVirtualWithoutReaderFault();
  });
}
