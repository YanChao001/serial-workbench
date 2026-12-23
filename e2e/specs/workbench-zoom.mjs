import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { virtualEchoRawProbe } from "../global-send.mjs";
import { language, navigate } from "../helpers.mjs";
import { focusPath, verifyWindowsFocus } from "../windows-focus.mjs";
import { focusMainWindow } from "../settings.mjs";
import { driveWindowsView, windowsZoomProbe } from "../windows-view.mjs";
import { checkNativeChartFocus } from "./native-chart-focus.mjs";
import { click } from "./reference-plugin.mjs";

function viewport() {
  return browser.execute(() => ({
    width: innerWidth,
    height: innerHeight,
    scale: devicePixelRatio,
  }));
}

async function visibleControl(selector, focused = true) {
  let state;
  await browser.waitUntil(
    async () => {
      state = await browser.execute((selector) => {
        const element = document.querySelector(selector);
        if (!element) return null;
        const { left, right, top, bottom, width, height } =
          element.getBoundingClientRect();
        const center = document.elementFromPoint(
          left + width / 2,
          top + height / 2,
        );
        return {
          focused: document.activeElement === element,
          visible:
            width > 0 &&
            height > 0 &&
            left >= -1 &&
            top >= -1 &&
            right <= innerWidth + 1 &&
            bottom <= innerHeight + 1 &&
            element.contains(center),
          left,
          top,
          width,
          height,
        };
      }, selector);
      return state?.visible && (!focused || state.focused);
    },
    {
      timeoutMsg:
        "Expected visible " + (focused ? "keyboard focus on " : "") + selector,
    },
  );
  return state;
}

async function checkLive(locale) {
  const freeze = locale === "en" ? "Freeze" : "冻结显示";
  return visibleControl(
    `.workbench-receive-toolbar button[aria-label='${freeze}'][aria-pressed='false']`,
    false,
  );
}

async function resumeLive() {
  // 搜索会冻结显示。Esc 只收起搜索栏，后续用例仍需观察实时回执。
  const toolbar = ".workbench-receive-toolbar button";
  const button = toolbar + "[aria-label='Resume'][aria-pressed='true']";
  await visibleControl(button, false);
  await click($(button));
  return checkLive("en");
}

export async function checkWindowsFocus() {
  const file = (name) => resolve("artifacts", "e2e", "fresh", name);
  const { currentWindowsZoom } = windowsZoomProbe(file("native.log"));
  const { handle } = await currentWindowsZoom("main");
  const { session, read } = await virtualEchoRawProbe();
  const original = "ORIGINAL UNSENT";
  const draft = () => $("textarea.workbench-draft").getValue();
  assert.equal(await draft(), original);
  const receipt = {
    candidate: process.env.GITHUB_SHA,
    sessionId: session.sessionId,
    sessionEpoch: session.sessionEpoch,
    controls: {},
  };
  const persist = () =>
    writeFileSync(file("windows-focus.json"), JSON.stringify(receipt, null, 2));
  try {
    for (const locale of ["en", "zh-CN"]) {
      if (locale === "zh-CN") {
        await language(locale);
        await navigate("/");
        await $("textarea.workbench-draft").waitForDisplayed();
      }
      await focusMainWindow();
      const controls = (receipt.controls[locale] = []);
      for (const { action, selector, [locale]: name } of focusPath) {
        await driveWindowsView(action, handle);
        await visibleControl(selector);
        const { stdout } = await driveWindowsView("ReadFocus", handle, name);
        controls.push({ action, ...JSON.parse(stdout) });
        persist();
        assert.ok(await $(selector).isFocused(), action);
        if (action === "ZoomSearch") {
          await browser.keys(Key.Escape);
          await $(selector).waitForExist({ reverse: true });
          await visibleControl(`button[aria-label='${name}']`);
          // 未输入查询时，退出查找不应冻结实时显示。
          await checkLive(locale);
        }
      }
      assert.equal(await draft(), original);
    }
  } finally {
    await language("en");
    await navigate("/");
    await $("textarea.workbench-draft").waitForDisplayed();
  }
  let secondary;
  receipt.chart = await checkNativeChartFocus(
    async (label, name) => {
      const { stdout } = await driveWindowsView(
        "ReadFocus",
        label === "main" ? handle : secondary,
        name,
      );
      return JSON.parse(stdout);
    },
    async (key) => {
      if (key === "F4") {
        // 缩放监听仅安装在主窗口。次窗口就绪并激活后，由系统核对它属于同一进程。
        const { stdout } = await driveWindowsView(
          "SecondaryForeground",
          handle,
        );
        secondary = String(JSON.parse(stdout).handle);
        return driveWindowsView("ZoomDevice", secondary);
      }
      return driveWindowsView("Zoom" + key, handle);
    },
  );
  const current = await virtualEchoRawProbe();
  assert.equal(current.session.sessionId, session.sessionId);
  assert.equal(current.session.sessionEpoch, session.sessionEpoch);
  receipt.draftPreserved = (await draft()) === original;
  receipt.writes = (await read()).events.filter(
    ({ kind }) => kind === "tx" || kind === "tx_intent",
  ).length;
  persist();
  verifyWindowsFocus(receipt, process.env.GITHUB_SHA, {
    pid: Number(process.env.STARTER_E2E_APP_PID),
    handle: Number(handle),
  });
}

export async function checkWorkbenchZoom() {
  assert.equal(process.env.STARTER_E2E_PHASE, "fresh");
  assert.ok(process.env.SWB_E2E_WINDOWS_PICKER_BIN);
  const file = (name) => resolve("artifacts", "e2e", "fresh", name);
  const { currentWindowsZoom, windowsZoomEvents } = windowsZoomProbe(
    file("native.log"),
  );
  await focusMainWindow();
  const { session, read } = await virtualEchoRawProbe();
  const initial = await currentWindowsZoom("main");
  assert.equal(initial.factor, 1);
  const before = await viewport();
  const draft = $("textarea.workbench-draft");
  const original = await draft.getValue();
  assert.equal(original, "ORIGINAL UNSENT");
  const drive = (action, ...args) =>
    driveWindowsView(action, initial.handle, ...args);
  const receipt = {
    candidate: process.env.GITHUB_SHA,
    initial,
    before,
    factors: [initial.factor],
  };
  async function change(action, accept) {
    await drive(action);
    let latest;
    await browser.waitUntil(
      () => {
        latest = windowsZoomEvents("main").at(-1);
        return latest?.handle === initial.handle && accept(latest.factor);
      },
      { timeoutMsg: action + " did not update the main WebView2 zoom" },
    );
    receipt.factors.push(latest.factor);
    return latest.factor;
  }
  async function layout(factor) {
    let current;
    await browser.waitUntil(
      async () => {
        current = await viewport();
        return (
          Math.abs(current.scale / before.scale - factor) < 0.01 &&
          Math.abs(current.width - before.width / factor) <= 2 &&
          Math.abs(current.height - before.height / factor) <= 2
        );
      },
      { timeoutMsg: "WebView viewport did not settle at " + factor },
    );
    return current;
  }
  try {
    let factor = initial.factor;
    for (let n = 0; n < 10 && factor < 2; n++) {
      factor = await change("ZoomIn", (value) => value > factor);
    }
    assert.equal(factor, 2);
    receipt.magnified = await layout(factor);
    await drive("ZoomDevice");
    receipt.device = await visibleControl(".workbench-device-select");
    await browser.keys(Key.Enter);
    await $("[role=listbox]").waitForDisplayed();
    await browser.keys(Key.Escape);
    await $("[role=listbox]").waitForExist({ reverse: true });
    await visibleControl(".workbench-device-select");
    await drive("ZoomReceive");
    receipt.receive = await visibleControl(
      '[data-panel-id="terminal"] [role="log"]:not([hidden])',
    );
    await drive("ZoomSearch");
    receipt.search = await visibleControl("input.workbench-search");
    const regex = $("button[aria-label='Regular expression']");
    await click(regex);
    const query = $("input.workbench-search");
    await query.setValue("[");
    const result = '.workbench-stream-search [role="status"]';
    await browser.waitUntil(
      async () =>
        (await $(result).isExisting()) &&
        (await $(result).getText()) === "Invalid expression",
    );
    receipt.error = await visibleControl(result, false);
    await drive("ZoomCapture", file("zoom-search.png"));
    await drive("ZoomDraft");
    receipt.draft = await visibleControl("textarea.workbench-draft");
    await drive("ZoomCapture", file("zoom-draft.png"));
    await drive("ZoomSearch");
    await visibleControl("input.workbench-search");
    await click(regex);
    await query.setValue("");
    await browser.keys(Key.Escape);
    await query.waitForExist({ reverse: true });
    receipt.returned = await visibleControl(
      "button[aria-label='Search bytes']",
    );
    receipt.live = await resumeLive();
    await drive("ZoomDraft");
    await visibleControl("textarea.workbench-draft");
    assert.equal(await draft.getValue(), original);
  } finally {
    await change("ZoomReset", (v) => v === initial.factor);
    receipt.restored = await layout(initial.factor);
    const current = await virtualEchoRawProbe();
    assert.equal(current.session.sessionId, session.sessionId);
    assert.equal(current.session.sessionEpoch, session.sessionEpoch);
    assert.equal(await draft.getValue(), original);
    receipt.writes = (await read()).events.filter(
      ({ kind }) => kind === "tx_intent" || kind === "tx",
    ).length;
    assert.equal(receipt.writes, 0);
    writeFileSync(
      file("zoom-workbench.json"),
      JSON.stringify(receipt, null, 2),
    );
  }
}
