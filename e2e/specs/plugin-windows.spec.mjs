import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { withNativePeer } from "../native-peer.mjs";
import { withFileTransferPeer } from "../file-transfer-peer.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { activateWindow, documentFocused, nativeValue } from "../settings.mjs";
import { latestViewLocale } from "../terminal-locale.mjs";
import { chartWindow } from "./chart-window.mjs";
import { closePluginDetails, revealPlugin } from "./reference-plugin.mjs";
import { connectTcp } from "./workbench.mjs";

const directory = process.env.STARTER_E2E_TERMINAL_DIR;
const title = "Voltage Chart";
const { source, waitForMatch, openChart, acceptedSamples } = chartWindow(
  join(directory, "native.log"),
  title,
);

async function readTitles(name, count) {
  const env = process.env;
  const [helper, args] =
    process.platform === "win32"
      ? [
          env.SWB_E2E_WINDOWS_PICKER_BIN,
          [env.STARTER_E2E_APP_PID, "PluginWindows", name, String(count)],
        ]
      : ["/usr/bin/python3", ["e2e/plugin-windows.py", name, String(count)]];
  const { stdout } = await promisify(execFile)(helper, args, {
    timeout: 15000,
    windowsHide: true,
  });
  return JSON.parse(stdout);
}

function shell(view, locale, offset) {
  return waitForMatch(
    (log) => latestViewLocale(log.slice(offset), view) === locale,
    `Missing ${locale} shell and iframe titles for ${view}`,
  );
}

async function expectSelectorFocus() {
  assert.ok(await documentFocused());
  assert.ok(await $("#settings-language button[role=combobox]").isFocused());
}

async function closeView(id) {
  await nativeValue("host_close_node_view", { id });
  await waitForMatch(
    (log) => log.includes(`e2e_chart_window view=${id} event=closed`),
    "The plugin window did not close",
  );
}

describe("Bundled chart in two native workbenches", () => {
  it("keeps both readers, window identities and settings focus across locale changes", async () => {
    if (process.platform !== "darwin") return verifyWindows(readTitles);
    // 保持同一辅助进程，由 AX 对象身份区分两个同名窗口。
    await withNativePeer(
      process.env.SWB_E2E_MACOS_FOCUS_BIN,
      ["PluginWindows"],
      join(directory, "accessibility.log"),
      ({ request }) =>
        verifyWindows((name, count) => request(`${count} ${name}`)),
      15000,
    );
  });
});

async function verifyWindows(observe) {
  await ready();
  await language("en");
  await navigate("/");
  await withFileTransferPeer(async (peer) => {
    await connectTcp(peer.port);
    await peer.connected();
    const values = [];
    async function emit(value) {
      await peer.write(Buffer.from(value + "\n"));
      values.push(value);
    }
    // 图表在连续 5 秒未收数据时结束任务。对端独立供数，不能让操作耗时决定采样寿命。
    await emit(1.25);
    let pending = Promise.resolve();
    let failure;
    const timer = setInterval(() => {
      if (!failure)
        pending = pending
          .then(() => emit(values.length + 1))
          .catch((error) => {
            failure = error;
          });
    }, 1000);
    try {
      await checkReaders(observe, async () => {
        clearInterval(timer);
        await pending;
        if (failure) throw failure;
        await emit(-2);
        assert.ok(values.length < 128);
        return values;
      });
      assert.equal(peer.received(), 0);
    } finally {
      clearInterval(timer);
      await pending;
    }
  });
}

async function checkReaders(observe, finish) {
  async function snapshot(name, count) {
    const result = await observe(name, count);
    assert.ok(await documentFocused());
    assert.equal(result.title, name);
    assert.equal(result.accessible, count);
    assert.equal(result.windows.length, count);
    assert.equal(new Set(result.windows).size, count);
    assert.ok(result.owner && !result.windows.includes(result.owner));
    return result;
  }
  const main = await browser.getWindowHandle();
  await nativeValue("open_other_window");
  await browser.waitUntil(
    async () => (await browser.getWindowHandles()).length === 2,
  );
  const secondary = (await browser.getWindowHandles()).find(
    (handle) => handle !== main,
  );
  assert.ok(secondary);
  await browser.switchToWindow(secondary);
  await ready("secondary");
  // X11 映射窗口早于首次激活。等新窗口真正取得焦点，再把焦点交回主窗口。
  if (process.platform === "linux") {
    await browser.waitUntil(documentFocused, {
      timeoutMsg: "Secondary workbench did not receive initial X11 focus",
    });
  }
  await activateWindow(main, "main");
  const first = await openChart(undefined, 128);
  await activateWindow(main, "main");
  const initial = await snapshot(title, 1);
  await revealPlugin(first);
  const live = await acceptedSamples(first);
  assert.equal(live.values[0], 1.25);
  await activateWindow(secondary, "secondary");

  const gate = join(directory, "hold-terminal-shell");
  writeFileSync(gate, "", { flag: "wx" });
  let second, offset, loading;
  try {
    second = await openChart(first, 128);
    await waitForMatch(
      (log) => log.includes(`e2e_terminal_shell_waiting view=${second}`),
      "Missing delayed second shell",
    );
    await activateWindow(main, "main");
    offset = source().length;
    await language("zh");
    await shell(first, "zh-CN", offset);
    loading = await snapshot("电压图表", 2);
    assert.equal(loading.owner, initial.owner);
    assert.ok(loading.windows.includes(initial.windows[0]));
    assert.equal(latestViewLocale(source().slice(offset), second), undefined);
    await expectSelectorFocus();
  } finally {
    unlinkSync(gate);
  }
  await shell(second, "zh-CN", offset);
  await expectSelectorFocus();
  await revealPlugin(second);
  const peer = await acceptedSamples(second);
  assert.equal(peer.values[0], 1.25);
  assert.notEqual(peer.operation, live.operation);

  await activateWindow(secondary, "secondary");
  await closePluginDetails();
  await browser.waitUntil(() =>
    browser.execute(() => document.documentElement.lang === "zh-CN"),
  );
  offset = source().length;
  await language("en");
  for (const view of [first, second]) await shell(view, "en", offset);
  const restored = await snapshot(title, 2);
  assert.notEqual(restored.owner, initial.owner);
  assert.deepEqual(restored.windows, loading.windows);
  await expectSelectorFocus();
  await activateWindow(main, "main");
  await browser.waitUntil(() =>
    browser.execute(() => document.documentElement.lang === "en"),
  );
  const values = await finish();
  const readers = [];
  for (const [view, { operation }] of [
    [first, live],
    [second, peer],
  ]) {
    await revealPlugin(view);
    const samples = await acceptedSamples(view, values.length);
    assert.deepEqual(samples, { operation, values });
    readers.push({ view, ...samples });
  }
  await activateWindow(secondary, "secondary");
  await closeView(second);
  await activateWindow(main, "main");
  const remaining = await snapshot(title, 1);
  assert.deepEqual(remaining.windows, initial.windows);
  await closeView(first);
  writeFileSync(
    join(directory, "plugin-windows.json"),
    JSON.stringify(
      {
        candidate: process.env.GITHUB_SHA,
        initial,
        loading,
        restored,
        remaining,
        readers,
        values,
      },
      null,
      2,
    ),
  );
}
