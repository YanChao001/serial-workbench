import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { language, navigate, ready } from "../helpers.mjs";
import { activateWindow, documentFocused, nativeValue } from "../settings.mjs";
import { latestViewLocale } from "../terminal-locale.mjs";
import { chartWindow } from "./chart-window.mjs";
import { closePluginDetails, sendHex } from "./reference-plugin.mjs";
import { openVirtual } from "./workbench.mjs";

const directory = process.env.STARTER_E2E_TERMINAL_DIR;
const title = "Voltage Chart";
const { source, waitForMatch, openChart, acceptedSamples } = chartWindow(
  join(directory, "native.log"),
  title,
);

async function snapshot(name, count) {
  const { stdout } = await promisify(execFile)(
    "/usr/bin/python3",
    ["e2e/plugin-windows.py", name, String(count)],
    { timeout: 15000 },
  );
  assert.ok(await documentFocused());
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
    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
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
    await activateWindow(main, "main");
    const first = await openChart();
    await activateWindow(main, "main");
    await sendHex(Buffer.from("1.25\n").toString("hex"));
    const live = await acceptedSamples(first, 1);
    assert.deepEqual(live.values, [1.25]);
    const initial = await snapshot(title, 1);
    await activateWindow(secondary, "secondary");

    const gate = join(directory, "hold-terminal-shell");
    writeFileSync(gate, "", { flag: "wx" });
    let second, offset, loading;
    try {
      second = await openChart(first);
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
    const peer = await acceptedSamples(second, 1);
    assert.deepEqual(peer.values, [1.25]);
    assert.notEqual(peer.operation, live.operation);
    await expectSelectorFocus();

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
    await sendHex(Buffer.from("-2\n").toString("hex"));
    const readers = [];
    for (const [view, { operation }] of [
      [first, live],
      [second, peer],
    ]) {
      const samples = await acceptedSamples(view, 2);
      assert.deepEqual(samples, { operation, values: [1.25, -2] });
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
        },
        null,
        2,
      ),
    );
  });
});
