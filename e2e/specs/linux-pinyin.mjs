import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { checkGlobalSendRaw, rawRxBytes } from "../global-send.mjs";
import { focusMainWindow } from "../settings.mjs";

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
  assert.equal(
    await run("xdotool", "getactivewindow", "getwindowpid"),
    process.env.STARTER_E2E_APP_PID,
  );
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

async function start(spelling) {
  const before = await state();
  assert.equal(before.active, false);
  await keys(...spelling);
  return waitDraft(
    "Expected native preedit",
    (s) => s.active && s.starts > before.starts && s.updates > before.updates,
  );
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

export async function checkPinyin(read) {
  const env = process.env;
  assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(env.GITHUB_ACTIONS, "true");
  assert.equal(env.STARTER_E2E_VIRTUAL_ONLY, "1");
  assert.equal(env.SWB_E2E_ATSPI, "1");
  assert.equal(env.GTK_IM_MODULE, "ibus");
  assert.equal(env.GDK_BACKEND, "x11");
  assert.ok(env.DBUS_SESSION_BUS_ADDRESS && env.DISPLAY);
  // 双语读屏已结束。释放读屏器的单字母导航按键，保留同一窗口与 Echo 会话。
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
  // 只观察真实输入事件，按键均从受控 X11 桌面进入 GTK。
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
  // IBus 1.5.29 在引擎沿用默认 XKB 布局时也返回 1。回读实际引擎并验证组字。
  try {
    await run("ibus", "engine", "libpinyin");
  } catch (error) {
    if (error.code !== 1 || error.stderr) throw error;
  }
  const engine = await run("ibus", "engine");
  assert.equal(engine, "libpinyin");
  await settled(prefix);
  try {
    await start("nihao");
  } catch (error) {
    // 保留失败，并区分候选只在输入法侧显示和整段按键未进入输入框。
    if ((await state()).focused) {
      await keys("space");
      console.error("Draft after candidate selection", await state());
    }
    throw error;
  }
  await silent(read);
  await keys("space");
  const selected = await settled(prefix + "你好");
  const confirmed = selected.text.slice(prefix.length);
  await silent(read);

  await start("zhong");
  await keys("Escape");
  const cancelled = (await settled(selected.text)).text === selected.text;
  await silent(read);

  // 输入法可能提交拼写或保留候选。两种情况都不能把组字中的快捷键当成发送。
  await start("ni");
  await keys("ctrl+Return");
  if ((await state()).active) await keys("Escape");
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
  writeFileSync(
    join(env.STARTER_E2E_ATSPI_DIR, "pinyin.json"),
    JSON.stringify(
      {
        candidate: env.GITHUB_SHA,
        engine,
        confirmed,
        cancelled,
        focused,
        unintendedWrites,
        explicitSends,
      },
      null,
      2,
    ),
  );
}
