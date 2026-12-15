import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { browser, $ } from "@wdio/globals";
import { invoke, ready, windowPlacement } from "../helpers.mjs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);
const platform = { linux: "x11", win32: "windows", darwin: "macos" }[
  process.platform
];
import { virtualEchoRawProbe } from "../global-send.mjs";

const position = () =>
  browser.execute(() =>
    window.__TAURI__.window.getCurrentWindow().outerPosition(),
  );

async function ownedWindow(xdo, pid) {
  const id = await xdo("getactivewindow");
  assert.equal(Number(await xdo("getwindowpid", id)), pid);
  return id;
}

async function moveWindow(xdo, id, point) {
  if (platform === "x11")
    await xdo("windowmove", id, String(point.x), String(point.y));
  else
    await browser.execute(async ({ x, y }) => {
      await window.__TAURI__.window
        .getCurrentWindow()
        .setPosition(new window.__TAURI__.dpi.PhysicalPosition(x, y));
    }, point);
  await expectPosition(point);
}

async function expectPosition(expected) {
  await browser.waitUntil(
    async () => {
      const actual = await position();
      return (
        Math.abs(actual.x - expected.x) <= 2 &&
        Math.abs(actual.y - expected.y) <= 2
      );
    },
    { timeoutMsg: "Window did not reach " + JSON.stringify(expected) },
  );
}

async function resize(width, height) {
  assert.equal((await invoke("set_window_size", { width, height })).ok, true);
  await browser.waitUntil(
    async () => {
      const { value } = await invoke("get_window_geometry");
      return (
        Math.abs(value.width - width) <= 1 &&
        Math.abs(value.height - height) <= 1
      );
    },
    { timeoutMsg: "Could not size the workbench for dragging" },
  );
}

// 预留窗口两侧的落点，在小屏工作区也能看到真实的越界手势。
async function prepareWindow(area) {
  const { outerSize, scaleFactor } = await windowPlacement();
  if (area.size.width - outerSize.width >= 64) return;
  const { value } = await invoke("get_window_geometry");
  const width = Math.max(
    value.minWidth,
    value.width -
      Math.ceil((96 + outerSize.width - area.size.width) / scaleFactor),
  );
  await resize(width, value.height);
}

async function dragTab(xdo, id, side, pid) {
  const tab = await browser.execute(() => {
    const tab = document.querySelector(
      ".workbench-tablist [role='tab'][aria-selected='true']",
    );
    if (!tab || !tab.textContent.includes("Original view"))
      throw new Error("Missing source tab");
    tab.scrollIntoView({ block: "nearest", inline: "nearest" });
    const rect = tab.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    if (!tab.contains(document.elementFromPoint(x, y)))
      throw new Error("Source tab obscured");
    return {
      x: Math.round(x * devicePixelRatio),
      y: Math.round(y * devicePixelRatio),
      width: Math.round(innerWidth * devicePixelRatio),
    };
  });
  const origin = await position();
  const end = side === "left" ? origin.x - 16 : origin.x + tab.width + 16;
  if (platform !== "x11") {
    // Win32 使用客户区物理像素，macOS Overlay 窗口使用屏幕点。
    const { scaleFactor } = await windowPlacement();
    const coordinates =
      platform === "macos"
        ? [
            (origin.x + tab.x) / scaleFactor,
            (origin.y + tab.y) / scaleFactor,
            end / scaleFactor,
          ]
        : [tab.x, tab.y, end - origin.x];
    const { stdout } = await execute(
      process.env.SWB_E2E_FILE_DRAG,
      ["--session-drag", String(pid), ...coordinates.map(String)],
      { timeout: 10000, windowsHide: true },
    );
    assert.equal(stdout.trim(), "session-drag-complete");
    return { side, origin, tab, end, scaleFactor, coordinates };
  }
  assert.equal(await xdo("getactivewindow"), id);
  try {
    await xdo(
      "mousemove",
      "--window",
      id,
      String(tab.x),
      String(tab.y),
      "mousedown",
      "1",
      "sleep",
      "0.15",
      "mousemove",
      "--window",
      id,
      String(tab.x + (side === "left" ? -14 : 14)),
      String(tab.y),
      "sleep",
      "0.15",
      "mousemove",
      String(end),
      String(origin.y + tab.y),
      "sleep",
      "0.2",
    );
  } finally {
    await xdo("mouseup", "1");
  }
  return { side, origin, tab, end };
}

export async function checkSessionDrag(xdo, focusMainWindow, sendDraft) {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
  assert.equal(process.env.STARTER_E2E_PHASE, "fresh");
  const pid = Number(process.env.STARTER_E2E_APP_PID);
  assert.ok(Number.isSafeInteger(pid) && pid > 0);
  const main = await browser.getWindowHandle();
  assert.deepEqual(await browser.getWindowHandles(), [main]);
  const { session, read } = await virtualEchoRawProbe();
  await focusMainWindow();
  const id = platform === "x11" ? await ownedWindow(xdo, pid) : undefined;
  const { position: original, workAreas } = await windowPlacement();
  const area = workAreas[0];
  const { width, height } = area.size;
  const { value: saved } = await invoke("get_window_geometry");
  const steps = [];
  let remembered;
  try {
    await prepareWindow(area);
    const { outerSize: size } = await windowPlacement();
    assert.ok(
      size.width > 0 && width - size.width >= 64,
      JSON.stringify({ size, area }),
    );
    await moveWindow(xdo, id, {
      x: area.position.x + Math.floor((width - size.width) / 2),
      y: original.y,
    });
    for (const side of ["left", "right"]) {
      await focusMainWindow();
      const drag = await dragTab(xdo, id, side, pid);
      try {
        await browser.waitUntil(
          async () => (await browser.getWindowHandles()).length === 2,
          {
            timeoutMsg:
              "No secondary window after drag " + JSON.stringify(drag),
          },
        );
        const secondary = (await browser.getWindowHandles()).find(
          (handle) => handle !== main,
        );
        assert.ok(secondary);
        await browser.switchToWindow(secondary);
        await ready("secondary");
        await $(
          ".workbench-tablist [role='tab'][aria-selected='true'] [data-session-state='connected']",
        ).waitForDisplayed();
        try {
          await browser.waitUntil(() =>
            browser.execute(() => document.hasFocus()),
          );
        } catch (cause) {
          const state = await browser.execute(() => ({
            focused: document.hasFocus(),
            visibility: document.visibilityState,
            active: document.activeElement?.tagName,
            role: document.activeElement?.getAttribute("role"),
          }));
          throw new Error(
            "Secondary focus: " + JSON.stringify({ drag, state }),
            { cause },
          );
        }
        const secondId =
          platform === "x11" ? await ownedWindow(xdo, pid) : undefined;
        if (secondId) assert.notEqual(secondId, id);
        const current = (await virtualEchoRawProbe()).session;
        assert.equal(current.sessionId, session.sessionId);
        assert.equal(current.sessionEpoch, session.sessionEpoch);
        if (remembered) {
          await expectPosition(remembered);
        } else {
          await prepareWindow(area);
          const { position: initial, outerSize: bounds } =
            await windowPlacement();
          const left = area.position.x + 12;
          const right = area.position.x + width - bounds.width - 12;
          const x =
            Math.abs(initial.x - left) > Math.abs(initial.x - right)
              ? left
              : right;
          const y =
            area.position.y + Math.min(24, Math.max(0, height - bounds.height));
          assert.ok(
            Math.abs(x - initial.x) > 10,
            JSON.stringify({ initial, bounds, area }),
          );
          await moveWindow(xdo, secondId, { x, y });
          remembered = await position();
        }
        steps.push({ ...drag, secondaryPosition: await position() });
      } finally {
        await browser.switchToWindow(main);
        if ((await browser.getWindowHandles()).length === 2) {
          assert.equal(
            (await invoke("plugin:window|close", { label: "secondary" })).ok,
            true,
          );
          await browser.waitUntil(
            async () => (await browser.getWindowHandles()).length === 1,
          );
        }
      }
      assert.equal(await sendDraft().getValue(), "ORIGINAL UNSENT");
      const current = (await virtualEchoRawProbe()).session;
      assert.equal(current.sessionId, session.sessionId);
      assert.equal(current.sessionEpoch, session.sessionEpoch);
      const { events } = await read();
      assert.ok(
        !events.some(({ kind }) => kind === "tx" || kind === "tx_intent"),
      );
    }
  } finally {
    await focusMainWindow();
    const { value: current } = await invoke("get_window_geometry");
    if (current.width !== saved.width || current.height !== saved.height)
      await resize(saved.width, saved.height);
    await moveWindow(xdo, id, original);
  }
  mkdirSync("artifacts/e2e/fresh", { recursive: true });
  writeFileSync(
    `artifacts/e2e/fresh/${platform}-session-drag.json`,
    JSON.stringify(
      { candidate: process.env.GITHUB_SHA, width, height, steps },
      null,
      2,
    ),
  );
}
