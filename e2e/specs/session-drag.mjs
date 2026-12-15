import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { browser, $ } from "@wdio/globals";
import { invoke, ready } from "../helpers.mjs";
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
  await xdo("windowmove", id, String(point.x), String(point.y));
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

async function dragTab(xdo, id, side) {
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
  const id = await ownedWindow(xdo, pid);
  const original = await position();
  const [width, height] = (await xdo("getdisplaygeometry"))
    .split(/\s+/)
    .map(Number);
  const windowSize = () =>
    browser.execute(() => ({
      width: Math.round(outerWidth * devicePixelRatio),
      height: Math.round(outerHeight * devicePixelRatio),
    }));
  const size = await windowSize();
  assert.ok(
    size.width > 0 && width - size.width >= 64,
    JSON.stringify({ size, width }),
  );
  const steps = [];
  let remembered;
  try {
    await moveWindow(xdo, id, {
      x: Math.floor((width - size.width) / 2),
      y: original.y,
    });
    for (const side of ["left", "right"]) {
      await focusMainWindow();
      const drag = await dragTab(xdo, id, side);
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
        await browser.waitUntil(() =>
          browser.execute(() => document.hasFocus()),
        );
        const secondId = await ownedWindow(xdo, pid);
        assert.notEqual(secondId, id);
        const current = (await virtualEchoRawProbe()).session;
        assert.equal(current.sessionId, session.sessionId);
        assert.equal(current.sessionEpoch, session.sessionEpoch);
        if (remembered) {
          await expectPosition(remembered);
        } else {
          const initial = await position();
          const bounds = await windowSize();
          const x = initial.x > 48 ? 24 : width - bounds.width - 24;
          const y = initial.y > 48 ? 24 : height - bounds.height - 24;
          assert.ok(x >= 0 && y >= 0 && Math.abs(y - initial.y) > 10);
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
    await moveWindow(xdo, id, original);
  }
  mkdirSync("artifacts/e2e/fresh", { recursive: true });
  writeFileSync(
    "artifacts/e2e/fresh/x11-session-drag.json",
    JSON.stringify(
      { candidate: process.env.GITHUB_SHA, width, height, steps },
      null,
      2,
    ),
  );
}
