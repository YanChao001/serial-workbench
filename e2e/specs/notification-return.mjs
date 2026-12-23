import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { isDeepStrictEqual, promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { withFileTransferPeer } from "../file-transfer-peer.mjs";
import {
  deviceRawProbe,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import {
  language,
  navigate,
  placeNearWorkAreaCorner,
  ready,
  windowPlacement,
} from "../helpers.mjs";
import {
  activateWindow,
  documentFocused,
  focusMainWindow,
  hostQuery,
  nativeValue,
} from "../settings.mjs";
import { click, dialogButton } from "./reference-plugin.mjs";
import { connectTcp, openTool, setRunInBackground } from "./workbench.mjs";

const execute = promisify(execFile);
const main = { label: "main" };
const visible = () => nativeValue("plugin:window|is_visible", main);
const activeTab = () => $(".workbench-tablist [role=tab][aria-selected=true]");
const tab = (id) => $("[role=tab][id=" + JSON.stringify(id) + "]");
const draft = () => $("textarea.workbench-draft");
const status = () => $("[role=dialog] [role=status][data-surface=reading]");
const dialog = () => $("[role=dialog]");

async function foreground() {
  const { stdout } = await execute(
    "xdotool",
    ["getactivewindow", "getwindowpid"],
    { timeout: 3000 },
  );
  return (
    stdout.trim() === process.env.STARTER_E2E_APP_PID &&
    (await documentFocused())
  );
}

async function withNotifications(check) {
  const child = spawn(
    "/usr/bin/python3",
    ["-B", "e2e/linux-notifications.py"],
    { stdio: ["pipe", "pipe", "inherit"], timeout: 90000 },
  );
  const done = once(child, "close");
  const lines = createInterface({ input: child.stdout });
  const messages = [];
  lines.on("line", (line) => messages.push(line));
  async function receive(description) {
    await browser.waitUntil(
      () => messages.length > 0 || child.exitCode !== null,
      { timeout: 16000, timeoutMsg: description },
    );
    assert.ok(messages.length, description);
    return JSON.parse(messages.shift());
  }
  try {
    assert.equal(
      await receive("Missing workbench tray registration"),
      "registered",
    );
    const showMain = async (recover = false) => {
      child.stdin.write(recover ? "recover\n" : "show\n");
      const label = await receive("Missing tray menu action");
      assert.equal(
        label,
        recover ? "Move main window to primary display" : "Show main window",
      );
      return label;
    };
    const results = await check(showMain, async () => {
      assert.deepEqual(await receive("Missing background notification"), {
        body: "ALARM",
        actions: ["default", ""],
        sound: "message-new-instant",
      });
      assert.equal(await visible(), false);
      child.stdin.write("activate\n");
    });
    child.stdin.end();
    const counts = await receive("Notification service summary");
    assert.deepEqual(counts, { notifications: 1, actions: 1 });
    assert.deepEqual(await done, [0, null]);
    return { ...results, ...counts };
  } finally {
    if (child.exitCode === null) child.kill();
    lines.close();
  }
}

async function armRule(message) {
  await openTool("Rule triggers");
  await click(dialogButton("Load example"));
  if (message !== "ALARM") {
    const definition = $("[role=dialog] textarea[spellcheck=false]");
    const rule = JSON.parse(await definition.getValue());
    assert.equal(rule.effect.kind, "notify");
    rule.effect.message = message;
    await definition.setValue(JSON.stringify(rule));
  }
  await click($("[role=dialog] [id$='-background-alert']"));
  assert.equal(
    await $("[role=dialog] [id$='-background-alert']").getAttribute(
      "aria-checked",
    ),
    "true",
  );
  await click(dialogButton("Arm rule"));
  let text;
  await browser
    .waitUntil(
      async () => {
        text = await status().getText();
        return (
          text.includes("Tray alert armed for this rule.") &&
          text.includes("Rule armed and waiting for a match.")
        );
      },
      { timeoutMsg: "Expected the Host to arm a notification rule" },
    )
    .catch((error) => {
      throw new Error("Rule status: " + text, { cause: error });
    });
  const task = text.match(/Task \S+/)?.[0];
  assert.ok(task);
  await browser.keys(Key.Escape);
  await click(dialogButton("Discard and continue"));
  await dialog().waitForExist({ reverse: true });
  return task;
}

async function hideMain() {
  await nativeValue("plugin:window|close", main);
  await browser.waitUntil(async () => !(await visible()));
}

export async function prepareRuleSource(peer, message = "ALARM") {
  const echo = await virtualEchoRawProbe();
  const original = await activeTab().getAttribute("id");
  const unsent = "UNSENT";
  assert.equal(await draft().getValue(), unsent);
  const devices = await hostQuery("device.list", "host");
  const tcp = devices.value.devices.find(
    (d) =>
      d.driver === "swb.builtin.tcp" &&
      d.systemName === "swb.builtin.tcp.transport",
  );
  assert.ok(tcp);
  await connectTcp(peer.port);
  await peer.connected();
  const alarm = await deviceRawProbe(tcp.deviceId);
  await browser.waitUntil(
    async () => (await activeTab().getAttribute("id")) !== original,
  );
  const source = await activeTab().getAttribute("id");
  assert.notEqual(source, original);
  const task = await armRule(message);
  const idle = Buffer.from("IDLE\n");
  const match = Buffer.from("ALARM\n");
  await peer.write(idle);
  await browser.waitUntil(async () =>
    rawRxBytes(await alarm.read()).equals(idle),
  );
  await click(tab(original));
  assert.equal(await draft().getValue(), unsent);
  await focusMainWindow();
  await browser.execute(() =>
    document
      .querySelector(".workbench-tablist [role=tab][aria-selected=true]")
      .focus(),
  );
  assert.ok(await activeTab().isFocused());
  return {
    peer,
    echo,
    alarm,
    source,
    original,
    task,
    unsent,
    idle,
    match,
    message,
    async trigger() {
      await hideMain();
      assert.equal(await visible(), false);
      await peer.write(match);
    },
  };
}

async function checkReturn(peer, showMain, activate) {
  const context = await prepareRuleSource(peer);
  const { original, unsent } = context;
  assert.ok(await foreground());
  await placeNearWorkAreaCorner();
  const corner = await windowPlacement();
  assert.equal(corner.centered, false);
  await hideMain();
  const menu = await showMain();
  await browser.waitUntil(visible, {
    timeoutMsg: "The tray menu did not restore the window",
  });
  await browser.waitUntil(foreground, {
    timeoutMsg: "The tray menu did not focus the original window",
  });
  const tray = {
    menu,
    focused: await foreground(),
    sameSession: (await activeTab().getAttribute("id")) === original,
    draftPreserved: (await draft().getValue()) === unsent,
  };
  assert.ok(tray.focused && tray.sameSession && tray.draftPreserved);
  assert.equal(await dialog().isExisting(), false);

  const ordinary = await windowPlacement();
  assert.deepEqual(ordinary.position, corner.position);
  await hideMain();
  const recoverMenu = await showMain(true);
  await browser.waitUntil(visible);
  await browser.waitUntil(foreground);
  await browser.waitUntil(async () => (await windowPlacement()).centered, {
    timeoutMsg: "The tray recovery did not center the main window",
  });
  const after = await windowPlacement();
  assert.equal(after.label, "main");
  assert.equal(after.workAreas.length, 1);
  const recovery = {
    menu: recoverMenu,
    centered: after.centered,
    sizePreserved:
      after.outerSize.width === corner.outerSize.width &&
      after.outerSize.height === corner.outerSize.height,
    sameSession: (await activeTab().getAttribute("id")) === original,
    draftPreserved: (await draft().getValue()) === unsent,
  };
  assert.ok(
    recovery.centered &&
      recovery.sizePreserved &&
      recovery.sameSession &&
      recovery.draftPreserved,
  );
  assert.equal(await dialog().isExisting(), false);
  writeFileSync(
    join(process.env.STARTER_E2E_ATSPI_DIR, "tray-placement.json"),
    JSON.stringify(
      { candidate: process.env.GITHUB_SHA, corner, ordinary, after },
      null,
      2,
    ),
  );

  // 通知恢复单独验证，后台提醒要求窗口处于隐藏状态。
  await context.trigger();
  await activate();
  await browser.waitUntil(visible, {
    timeoutMsg: "The notification did not restore the window",
  });
  const restored = await visible();
  await browser.waitUntil(foreground, {
    timeoutMsg: "The application did not receive focus",
  });
  return {
    tray,
    recovery,
    hidden: true,
    restored,
    focused: await foreground(),
    ...(await checkRuleResult(context)),
  };
}

export async function checkRuleResult(context, manual = false) {
  const {
    peer,
    echo,
    alarm,
    source,
    original,
    task,
    unsent,
    idle,
    match,
    message,
  } = context;
  await status().waitForDisplayed();
  await browser.waitUntil(async () =>
    (await status().getText()).includes("System notification requested."),
  );
  const result = await status().getText();
  assert.ok(result.includes(task), result);
  assert.ok(result.includes(message), result);
  const matched = result.includes("RX bytes [5, 11)");
  assert.ok(matched, result);
  await browser.keys(Key.Escape);
  await dialog().waitForExist({ reverse: true });
  assert.equal(await activeTab().getAttribute("id"), source);
  if (!manual) await browser.waitUntil(() => activeTab().isFocused());
  await click(tab(original));
  const draftPreserved = (await draft().getValue()) === unsent;
  assert.ok(draftPreserved);
  const raw = await alarm.read();
  const rx = rawRxBytes(raw);
  assert.deepEqual(rx, Buffer.concat([idle, match]));
  for (const page of [raw, await echo.read()])
    assert.ok(
      !page.events.some((e) => e.kind === "tx" || e.kind === "tx_intent"),
    );
  assert.equal(peer.received(), 0);
  const current = await virtualEchoRawProbe();
  assert.equal(current.session.sessionId, echo.session.sessionId);
  assert.equal(current.session.sessionEpoch, echo.session.sessionEpoch);
  return {
    matched,
    draftPreserved,
    rxBytes: rx.length,
    txBytes: peer.received(),
  };
}

async function checkCommandRecovery() {
  const id = "recover-main-window";
  const label = "Move main window to primary display";
  const handle = await browser.getWindowHandle();
  assert.deepEqual(await browser.getWindowHandles(), [handle]);
  const activeWindow = async () =>
    (
      await execute("xdotool", ["getactivewindow"], { timeout: 3000 })
    ).stdout.trim();
  const { session, read } = await virtualEchoRawProbe();
  const original = await activeTab().getAttribute("id");
  assert.equal(await draft().getValue(), "UNSENT");
  await placeNearWorkAreaCorner();
  const before = await windowPlacement();
  assert.equal(before.label, "main");
  assert.equal(before.centered, false);
  assert.ok(await foreground());
  const primary = await activeWindow();
  await nativeValue("open_other_window");
  await browser.waitUntil(
    async () => (await browser.getWindowHandles()).length === 2,
  );
  const other = (await browser.getWindowHandles()).find(
    (value) => value !== handle,
  );
  assert.ok(other);
  let secondaryBefore;
  let secondaryAfter;
  let hidden;
  try {
    await hideMain();
    hidden = !(await visible());
    assert.ok(hidden);
    await browser.switchToWindow(other);
    await ready("secondary");
    await activateWindow(other, "secondary");
    await placeNearWorkAreaCorner();
    secondaryBefore = await windowPlacement();
    assert.equal(secondaryBefore.label, "secondary");
    assert.equal(secondaryBefore.centered, false);
    assert.notEqual(await activeWindow(), primary);
    await execute("xdotool", ["key", "--clearmodifiers", "ctrl+k"], {
      timeout: 3000,
    });
    const search = $("[role=dialog] input[role=combobox]");
    await search.waitForDisplayed();
    await browser.waitUntil(() => search.isFocused());
    await search.setValue(label);
    const command = $(
      `[role=dialog] [role=option][data-value="${id}"][aria-selected=true]`,
    );
    await command.waitForDisplayed();
    assert.equal(await command.getText(), label);
    await browser.keys(Key.Enter);
    await dialog().waitForExist({ reverse: true });
    // 先观察原生焦点，再切换 WebDriver 上下文，避免测试本身唤起主窗。
    await browser.waitUntil(async () => (await activeWindow()) === primary, {
      timeoutMsg: "The command did not focus the original main window",
    });
    secondaryAfter = await windowPlacement();
    await browser.switchToWindow(handle);
    await browser.waitUntil(visible);
    await browser.waitUntil(foreground);
    await browser.waitUntil(async () => (await windowPlacement()).centered, {
      timeoutMsg: "The command did not center the main window",
    });
  } finally {
    if ((await browser.getWindowHandle()) !== handle)
      await browser.switchToWindow(handle);
    if (!(await visible())) await nativeValue("plugin:window|show", main);
    // 后台运行开启时，关闭次窗只会隐藏它。销毁次窗后再交给主窗拼音测试。
    await setRunInBackground(false);
    await nativeValue("plugin:window|close", { label: "secondary" });
    await browser.waitUntil(
      async () => (await browser.getWindowHandles()).length === 1,
    );
  }
  const after = await windowPlacement();
  assert.equal(after.label, "main");
  assert.equal(after.workAreas.length, 1);
  writeFileSync(
    join(process.env.STARTER_E2E_ATSPI_DIR, "command-placement.json"),
    JSON.stringify(
      {
        candidate: process.env.GITHUB_SHA,
        before,
        after,
        secondaryBefore,
        secondaryAfter,
      },
      null,
      2,
    ),
  );
  const { session: current } = await virtualEchoRawProbe();
  const result = {
    id,
    label,
    hidden,
    focused: await foreground(),
    sameSession:
      current.sessionId === session.sessionId &&
      current.sessionEpoch === session.sessionEpoch &&
      (await activeTab().getAttribute("id")) === original,
    draftPreserved: (await draft().getValue()) === "UNSENT",
    writes: (await read()).events.filter(
      ({ kind }) => kind === "tx_intent" || kind === "tx",
    ).length,
    centered: after.centered,
    sizePreserved:
      after.outerSize.width === before.outerSize.width &&
      after.outerSize.height === before.outerSize.height,
    secondaryUnchanged: isDeepStrictEqual(secondaryBefore, secondaryAfter),
  };
  assert.ok(
    result.centered && result.sizePreserved && result.secondaryUnchanged,
  );
  assert.ok(result.focused && result.sameSession && result.draftPreserved);
  assert.equal(result.writes, 0);
  return result;
}

export async function checkNotificationReturn() {
  assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
  await language("en");
  await navigate("/");
  const { runInBackground } = await nativeValue("get_desktop_status");
  try {
    assert.equal((await setRunInBackground(true)).trayAvailable, true);
    const result = await withNotifications((showMain, activate) =>
      withFileTransferPeer((peer) => checkReturn(peer, showMain, activate)),
    );
    result.commandRecovery = await checkCommandRecovery();
    writeFileSync(
      join(process.env.STARTER_E2E_ATSPI_DIR, "notification.json"),
      JSON.stringify({ candidate: process.env.GITHUB_SHA, ...result }, null, 2),
    );
  } finally {
    if (!(await visible())) await nativeValue("plugin:window|show", main);
    await setRunInBackground(runInBackground);
  }
}
