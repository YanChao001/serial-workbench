import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { $, browser } from "@wdio/globals";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import {
  documentFocused,
  focusMainWindow,
  hostQuery,
  nativeValue,
} from "../settings.mjs";
import { openVirtual, sendDraft, setRunInBackground } from "./workbench.mjs";

import { macFocusPath, verifyMacFocus } from "../workbench-focus.mjs";
const directory = join("artifacts", "e2e", "macos-restore");
const target = { label: "main" };
const visible = () => nativeValue("plugin:window|is_visible", target);

async function reopen(hasVisibleWindows) {
  const log = () => readFileSync(join(directory, "native.log"), "utf8");
  const offset = log().length;
  await promisify(execFile)(
    "/usr/bin/swift",
    [
      "e2e/macos-reopen.swift",
      process.env.STARTER_E2E_APP_PID,
      process.env.STARTER_E2E_BINARY,
    ],
    { timeout: 30000 },
  );
  await browser.waitUntil(
    () =>
      log()
        .slice(offset)
        .includes("macOS Reopen visible=" + hasVisibleWindows),
    {
      timeoutMsg: "Missing AppKit Reopen with visible=" + hasVisibleWindows,
    },
  );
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
        const { stdout } = await promisify(execFile)(
          process.env.SWB_E2E_MACOS_FOCUS_BIN,
          [action, name],
          { timeout: 15000 },
        );
        controls.push(JSON.parse(stdout));
        persist();
        const control = $(
          action === "Escape" ? `button[aria-label='${name}']` : selector,
        );
        assert.ok(await control.isFocused(), action);
      }
      assert.equal(await draftField().getValue(), draft);
    }
  } finally {
    await language("en");
    await navigate("/");
    await draftField().waitForDisplayed();
  }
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
    const draft = "UNSENT ON MAC";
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
      if (
        process.env.GITHUB_ACTIONS === "true" &&
        process.env.RUNNER_ENVIRONMENT === "github-hosted"
      ) {
        await checkFocus(restored, draft, read);
      }
    } finally {
      if (!(await visible())) await nativeValue("plugin:window|show", target);
      await setRunInBackground(runInBackground);
    }
  });
});
