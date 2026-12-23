import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import {
  checkGlobalSendRaw,
  rawRxBytes,
  virtualEchoRawProbe,
} from "../global-send.mjs";
import { fcitxPanel } from "./fcitx-panel.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { focusMainWindow, hostQuery } from "../settings.mjs";
import {
  captureGlobalSendKey,
  checkBlockedGlobalSend,
  checkWorkbenchForegroundSend,
  closeShortcutHelp,
  disableGlobalSend,
  editGlobalSend,
  globalShortcutKey,
  openVirtual,
  readGlobalSendNativeTrace,
  waitForSendTarget,
} from "./workbench.mjs";

const execute = promisify(execFile);
async function run(command, ...args) {
  const { stdout } = await execute(command, args, { timeout: 10000 });
  return stdout.trim();
}

const draft = () => $("textarea.workbench-draft");
const state = () =>
  browser.execute(() => {
    const input = document.querySelector("textarea.workbench-draft");
    return {
      ...input.imeProbe,
      text: input.value,
      preview: document.querySelector(".workbench-draft-bytes").textContent,
      focused: document.hasFocus() && document.activeElement === input,
    };
  });

async function pressWindow(...sequence) {
  const outer = process.env.SWB_E2E_COMPOSITOR_WINDOW;
  if (outer) {
    assert.equal(await run("xdotool", "getwindowfocus", "-f"), outer);
    assert.ok(await browser.execute(() => document.hasFocus()));
  } else {
    assert.equal(
      await run("xdotool", "getactivewindow", "getwindowpid"),
      process.env.STARTER_E2E_APP_PID,
    );
  }
  await run("xdotool", "key", "--clearmodifiers", "--delay", "80", ...sequence);
}

async function keys(...sequence) {
  assert.ok(await draft().isFocused());
  await pressWindow(...sequence);
}

async function waitDraft(description, predicate) {
  let observed;
  await browser
    .waitUntil(async () => {
      observed = await state();
      return observed.focused && predicate(observed);
    })
    .catch((error) => {
      throw new Error(description + " " + JSON.stringify(observed), {
        cause: error,
      });
    });
  return observed;
}

// 同时核对 IBus 的真实候选和 WebKit 的组字事件，避免只凭上屏文本判定成功。
async function withPanel(work) {
  const child = spawn("/usr/bin/python3", ["-B", "e2e/pinyin-panel.py"], {
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 90000,
  });
  const lines = createInterface({ input: child.stdout });
  let first,
    ready = false;
  lines.on("line", (line) => {
    const value = JSON.parse(line);
    if (value === "ready") ready = true;
    else first = value;
  });
  async function waitFor(predicate) {
    await browser
      .waitUntil(() => child.exitCode !== null || predicate())
      .catch((error) => {
        throw new Error("IBus first candidate: " + JSON.stringify(first), {
          cause: error,
        });
      });
    assert.equal(child.exitCode, null);
  }
  try {
    await waitFor(() => ready);
    return await work({
      engine: await activateIBus(),
      before: () => assert.ok(!first),
      visible: (expected) => waitFor(() => first === expected),
      open: () => Boolean(first),
      closed: () => waitFor(() => !first),
    });
  } finally {
    lines.close();
    if (child.exitCode === null) child.kill();
  }
}

async function settled(expected) {
  return waitDraft(
    "Expected committed draft " + expected,
    (s) =>
      !s.active &&
      s.ends === s.starts &&
      s.text === expected &&
      s.preview === Buffer.byteLength(expected) + " B",
  );
}

async function silent(read) {
  const { events } = await read();
  const writes = events.filter(
    (e) => e.kind === "tx_intent" || e.kind === "tx" || e.kind === "rx",
  );
  assert.deepEqual(writes, []);
  return writes.length;
}

export async function checkVirtualPinyin() {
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
  const { read } = await virtualEchoRawProbe();
  await $("textarea.workbench-draft").setValue("UNSENT");
  if (process.env.STARTER_E2E_PHASE !== "fcitx") return checkPinyin(read);
  await editGlobalSend();
  assert.equal(await (await globalShortcutKey()).getText(), "Off");
  await captureGlobalSendKey("F9");
  await $("#shortcut-capture").waitForExist({ reverse: true });
  assert.match(await (await globalShortcutKey()).getText(), /F9$/);
  await closeShortcutHelp();
  try {
    await checkPinyin(read);
  } finally {
    await disableGlobalSend();
  }
}

export async function checkPinyin(read) {
  const env = process.env;
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.STARTER_E2E_VIRTUAL_ONLY, "1");
  assert.equal(env.SWB_E2E_ATSPI, "1");
  const phase = env.STARTER_E2E_PHASE;
  const nativeInput = phase === "sway-fcitx";
  const fcitx = nativeInput || phase === "fcitx" || phase === "wayland-fcitx";
  assert.equal(
    env.GTK_IM_MODULE,
    nativeInput ? "wayland" : fcitx ? "fcitx" : "ibus",
  );
  const wayland =
    nativeInput || phase === "wayland-pinyin" || phase === "wayland-fcitx";
  assert.equal(env.GDK_BACKEND, wayland ? "wayland" : "x11");
  if (wayland) {
    assert.match(env.SWB_E2E_COMPOSITOR_WINDOW, /^[1-9]\d*$/);
    const pid = env.STARTER_E2E_APP_PID;
    assert.match(pid, /^[1-9]\d*$/);
    const native = readFileSync("/proc/" + pid + "/environ", "utf8").split(
      "\0",
    );
    assert.ok(native.includes("GDK_BACKEND=wayland"));
    assert.ok(native.includes("GTK_IM_MODULE=" + env.GTK_IM_MODULE));
    if (nativeInput) assert.match(env.WAYLAND_DISPLAY, /^wayland-\d+$/);
    else assert.equal(env.WAYLAND_DISPLAY, "swb-pinyin");
    assert.ok(native.includes("WAYLAND_DISPLAY=" + env.WAYLAND_DISPLAY));
    assert.ok(!native.some((entry) => entry.startsWith("DISPLAY=")));
  }
  assert.ok(env.DBUS_SESSION_BUS_ADDRESS && env.DISPLAY);
  // 双语读屏已结束。释放读屏器的单字母导航按键，保留同一窗口与 Echo 会话。
  if (env.STARTER_E2E_PHASE === "atspi-focus") {
    const pid = Number(readFileSync(env.SWB_E2E_ORCA_LOG + ".pid", "utf8"));
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    const proc = "/proc/" + pid;
    const args = readFileSync(proc + "/cmdline", "utf8").split("\0");
    assert.ok(
      args.includes("/usr/bin/orca") && args.includes("--debug-file=/dev/tty"),
      JSON.stringify(args),
    );
    process.kill(pid, "SIGTERM");
    await browser.waitUntil(() => !existsSync(proc), {
      timeoutMsg: "The test screen reader did not release the keyboard",
    });
  }
  const prefix = "UNSENT";
  await focusMainWindow();
  assert.equal(await draft().getValue(), prefix);
  const shortcuts = (await draft().getAttribute("aria-keyshortcuts")).split(
    /\s+/,
  );
  assert.ok(shortcuts.includes("Control+Enter"));
  assert.ok(!shortcuts.includes("Enter"));
  // 通过真实焦点切换让 GTK、读屏器和工作台同时切换到输入状态。
  await pressWindow("F6");
  await browser.waitUntil(() => draft().isFocused());
  await keys("End");
  // 只观察真实输入事件，按键均从隔离桌面进入 GTK。
  await browser.execute(() => {
    const input = document.querySelector("textarea.workbench-draft");
    const probe = {
      starts: 0,
      updates: 0,
      ends: 0,
      active: false,
      keys: 0,
      inputs: 0,
    };
    input.addEventListener("keydown", (event) => {
      if (event.isTrusted) probe.keys++;
    });
    input.addEventListener("input", (event) => {
      if (event.isTrusted) probe.inputs++;
    });
    input.imeProbe = probe;
    for (const type of [
      "compositionstart",
      "compositionupdate",
      "compositionend",
    ]) {
      input.addEventListener(type, (event) => {
        if (!event.isTrusted) return;
        if (type === "compositionstart") {
          probe.starts++;
          probe.active = true;
        }
        if (type === "compositionupdate") probe.updates++;
        if (type === "compositionend") {
          probe.ends++;
          probe.active = false;
        }
      });
    }
  });
  await keys("x");
  await settled(prefix + "x");
  await keys("BackSpace");
  await settled(prefix);
  if (fcitx)
    return checkComposition(await fcitxPanel(run, state), read, prefix);
  return withPanel((panel) => checkComposition(panel, read, prefix));
}

async function activateIBus() {
  // IBus 1.5.29 在引擎沿用默认 XKB 布局时也返回 1。回读实际引擎并验证组字。
  try {
    await run("ibus", "engine", "libpinyin");
  } catch (error) {
    if (error.code !== 1 || error.stderr) throw error;
  }
  const engine = await run("ibus", "engine");
  assert.equal(engine, "libpinyin");
  return engine;
}
async function checkComposition(panel, read, prefix) {
  const { engine, positions, cursors } = panel;
  async function start(spelling, expected) {
    await panel.before();
    const before = await state();
    await keys(...spelling);
    await panel.visible(expected);
    await waitDraft(
      "Expected active WebKit preedit",
      (s) => s.active && s.starts > before.starts && s.updates > before.updates,
    );
  }
  await settled(prefix);
  await start("nihao", "你好");
  await silent(read);
  await keys("space");
  await panel.closed();
  const selected = await settled(prefix + "你好");
  const confirmed = selected.text.slice(prefix.length);
  assert.ok(selected.ends > 0 && selected.inputs > 2, JSON.stringify(selected));
  console.log("Committed Pinyin", selected);
  await silent(read);

  if (positions || cursors) await keys("Home");
  await start("ni", "你");
  await keys("Escape");
  await panel.closed();
  const cancelled = (await settled(selected.text)).text === selected.text;
  await silent(read);

  // 输入法可能提交拼写或保留候选。两种情况都不能把组字中的快捷键当成发送。
  if (positions || cursors) await keys("End");
  await start("ni", "你");
  if (positions) {
    // 同一行首尾输入相同拼写，窗口也要跟随插入点移动。
    assert.ok(
      positions[2].panel.x > positions[1].panel.x + 20,
      JSON.stringify(positions),
    );
  }
  await keys("ctrl+Return");
  if (await panel.open()) await keys("Escape");
  await panel.closed();
  const resolved = await waitDraft(
    "Expected the IME to release Enter",
    (s) => !s.active && s.ends === s.starts,
  );
  assert.ok(
    [selected.text, selected.text + "ni", selected.text + "你"].includes(
      resolved.text,
    ),
    resolved.text,
  );
  await settled(resolved.text);
  const unintendedWrites = await silent(read);
  const bytes = Buffer.from(resolved.text);
  await keys("ctrl+Return");
  await browser.waitUntil(
    async () => rawRxBytes(await read()).length >= bytes.length,
    { timeoutMsg: "The explicit Ctrl+Enter did not echo the committed draft" },
  );
  await browser.waitUntil(
    async () =>
      (await $(".workbench-send-button").getAttribute("aria-busy")) !== "true",
  );
  const { focused } = await settled(resolved.text);
  const raw = await read();
  checkGlobalSendRaw(raw, bytes);
  const explicitSends = raw.events.filter(
    (event) => event.kind === "tx",
  ).length;
  let globalSend;
  if (process.env.STARTER_E2E_PHASE === "fcitx") {
    // 全局按键可能收起候选，不能复用 Ctrl+Enter 的同一次组字。
    const directory = process.env.STARTER_E2E_ATSPI_DIR;
    const traceLength = () => readGlobalSendNativeTrace(directory).length;
    const press = () => keys("ctrl+shift+F9");
    const hotkey = {};
    const { read: readHotkey } = await virtualEchoRawProbe();
    await waitForSendTarget(directory, 0, hotkey, "before");
    const preedit = traceLength();
    await browser.execute(() => {
      const input = document.querySelector("textarea.workbench-draft");
      input.imeProbe.commits = [];
      input.addEventListener("beforeinput", (event) => {
        if (event.isTrusted && event.inputType === "insertFromComposition")
          input.imeProbe.commits.push({
            text: event.data,
            cancelled: event.defaultPrevented,
          });
      });
    });
    await start("ni", "你");
    await waitForSendTarget(directory, preedit, hotkey, "disabled", false);
    assert.ok(await panel.open());
    assert.ok((await state()).active);
    const commit = traceLength();
    await checkBlockedGlobalSend(
      directory,
      press,
      readHotkey,
      hotkey,
      "pressed",
    );
    if (await panel.open()) await keys("Escape");
    await panel.closed();
    // GTK 可为被取消的重复提交再发一次结束事件。只接受一次有效上屏。
    const expectedText = resolved.text + "ni";
    const after = await waitDraft(
      "Expected a single commit after the global press",
      (s) =>
        !s.active &&
        s.text === expectedText &&
        s.preview === Buffer.byteLength(expectedText) + " B",
    );
    console.log("Global shortcut composition", after);
    assert.equal(after.starts, resolved.starts + 1);
    assert.deepEqual(
      after.commits.filter((c) => !c.cancelled),
      [{ text: "ni", cancelled: false }],
    );
    const cancelledCommits = after.commits.filter((c) => c.cancelled);
    assert.ok(
      cancelledCommits.length <= 1 &&
        cancelledCommits.every((c) => c.text === "ni"),
    );
    assert.ok(
      after.ends === after.starts ||
        (cancelledCommits.length === 1 && after.ends === after.starts + 1),
    );
    await waitForSendTarget(directory, commit, hotkey, "restored");
    const writes = await silent(readHotkey);
    const expected = Buffer.from(after.text);
    const echo = {};
    await checkWorkbenchForegroundSend(echo, press, expected);
    checkGlobalSendRaw(await readHotkey(), expected);
    const revision = (line) => Number(line.match(/revision=(\d+) /)[1]);
    globalSend = {
      before: revision(hotkey.before),
      disabled: revision(hotkey.disabled),
      pressed: revision(hotkey.pressed),
      restored: revision(hotkey.restored),
      unintendedWrites: writes,
      explicitSends: echo.workbenchFocusedRaw.events.filter(
        (event) => event.kind === "tx",
      ).length,
    };
  }
  if (cursors) panel.verify();
  writeFileSync(
    join(process.env.STARTER_E2E_ATSPI_DIR, "pinyin.json"),
    JSON.stringify(
      {
        candidate: process.env.GITHUB_SHA,
        backend: process.env.GDK_BACKEND,
        engine,
        positions,
        ...(cursors && { protocol: "text-input-v3", cursors }),
        confirmed,
        cancelled,
        focused,
        unintendedWrites,
        explicitSends,
        globalSend,
      },
      null,
      2,
    ),
  );
}
