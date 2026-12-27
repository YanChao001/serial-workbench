import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Key } from "webdriverio";
import { browser, $ } from "@wdio/globals";
import { ready } from "../helpers.mjs";
import {
  focusMainWindow,
  hostQuery,
  hostRawQuery,
  nativeValue,
} from "../settings.mjs";
import { readCrashObservations } from "../session-crash.mjs";
import { byText, click } from "./reference-plugin.mjs";

describe("Crash recovery on the real desktop", () => {
  it("shows verified history on first open of the interrupted profile without writing", async () => {
    const artifacts = process.env.STARTER_E2E_SESSION_CRASH_DIR;
    const profile = join(
      process.env.STARTER_E2E_DATA_ROOT,
      "crash-input",
      "profile",
    );
    assert.equal(process.env.SWB_PROFILE, profile);
    const seed = JSON.parse(
      readFileSync(join(artifacts, "crash-seed.json"), "utf8"),
    );
    assert.equal(seed.before.oldState, "running");
    assert.equal(seed.before.oldChildren, "0");
    assert.ok(
      seed.before.effects.some(({ action }) => action === "device.open"),
    );
    assert.ok(
      seed.before.effects.some(({ action }) => action === "session.tx"),
    );
    assert.deepEqual(seed.before.files, seed.capture.originalFiles);
    const { workspaceId, workspaceRevision, workspaceName, reference } =
      seed.capture;
    assert.equal(workspaceId, "default");
    await ready();
    const { attachment } = await nativeValue("host_attachment");
    assert.equal(attachment.hostId, seed.hostId);
    assert.equal(attachment.clientId, "desktop");
    assert.equal(attachment.actorId, seed.desktopActor);
    assert.equal(
      BigInt(attachment.instanceEpoch),
      BigInt(seed.oldInstanceEpoch) + 1n,
    );
    const workspace = await hostQuery(
      "workspace.read",
      "workspace",
      workspaceId,
    );
    assert.equal(workspace.kind, "workspace");
    assert.equal(workspace.value.document.revision, workspaceRevision);
    assert.equal(workspace.value.document.value.name, workspaceName);
    assert.deepEqual(workspace.value.document.value.captures, [reference]);

    const locale = await browser.execute(() => document.documentElement.lang);
    const zh = locale.startsWith("zh");
    const recording = zh ? "录制" : "Recording";
    const version = reference.revision ? ` v${reference.revision}` : "";
    const tabName = `${recording} 1 · ${zh ? "只读" : "Read only"}${version}`;
    const recordingTab = byText("*[@role='tab']", tabName);
    await recordingTab.waitForDisplayed();
    await focusMainWindow();
    if ((await recordingTab.getAttribute("aria-selected")) !== "true")
      await click(recordingTab);
    const incomplete = zh ? "录制未完成" : "Recording incomplete";
    const recordingName = JSON.stringify(recording);
    const panelSelector = "section[aria-label=" + recordingName + "]";
    const panelPath = "//section[@aria-label=" + recordingName + "]";
    // 录制视图延迟挂载，等只读状态出现后再定位控件。
    let rxHex;
    const hex = () =>
      byText(
        "button[@role='radio']",
        "HEX",
        panelPath + "//*[@data-panel-id='terminal']",
      );
    try {
      await browser.waitUntil(
        async () =>
          (await recordingTab.getAttribute("aria-selected")) === "true",
        { timeoutMsg: "The interrupted recording tab was not selected" },
      );
      // Narrow toolbars can ellipsize the summary. Verify the full visible state in its details.
      await byText("*[@role='status']", incomplete, panelPath).waitForExist({
        timeoutMsg:
          "The read-only recording did not report its incomplete state",
      });
      const triggerSelector =
        panelSelector +
        ' [data-slot="toolbar-status"] button[aria-description=' +
        JSON.stringify(incomplete) +
        "]";
      // The restored panes can resize after the recording toolbar first appears.
      await focusMainWindow();
      // 授权重新确认会替换同位置的按钮。等同一节点稳定跨过一轮有效期，只点击一次。
      await browser.execute(() => {
        delete window.recordingReady;
      });
      await browser.waitUntil(
        async () => {
          return browser.execute((selector) => {
            const button = document.querySelector(selector);
            if (!button || button.disabled || !document.hasFocus()) {
              delete window.recordingReady;
              return false;
            }
            const { x, y, width, height } = button.getBoundingClientRect();
            const hit = document.elementFromPoint(
              x + width / 2,
              y + height / 2,
            );
            if (!button.contains(hit)) {
              delete window.recordingReady;
              return false;
            }
            const bounds = [x, y, width, height].join(",");
            const previous = window.recordingReady;
            if (previous?.button !== button || previous.bounds !== bounds) {
              window.recordingReady = {
                button,
                bounds,
                since: performance.now(),
              };
              return false;
            }
            return performance.now() - previous.since >= 1000;
          }, triggerSelector);
        },
        { timeoutMsg: "Recording details button did not settle in view" },
      );
      // 仅记录真实点击和展开状态，失败时区分未命中、按钮替换与展开后关闭。
      await browser.execute((selector) => {
        const button = window.recordingReady?.button;
        delete window.recordingReady;
        if (
          !button ||
          button !== document.querySelector(selector) ||
          !document.hasFocus()
        )
          throw new Error(
            "Recording details lost focus or target before click",
          );
        const events = [];
        const record = (type, data) => {
          if (events.length < 16)
            events.push({ type, focused: document.hasFocus(), ...data });
        };
        const listeners = new AbortController();
        for (const type of [
          "pointerdown",
          "pointerup",
          "pointercancel",
          "click",
        ]) {
          document.addEventListener(
            type,
            (event) => {
              if (event.isTrusted)
                record(type, {
                  hit: button.contains(event.target),
                  button: event.button,
                });
            },
            { capture: true, signal: listeners.signal },
          );
        }
        const observer = new MutationObserver((changes) => {
          for (const change of changes)
            record("aria-expanded", {
              previous: change.oldValue,
              current: button.getAttribute("aria-expanded"),
            });
        });
        observer.observe(button, {
          attributeFilter: ["aria-expanded"],
          attributeOldValue: true,
        });
        window.stopRecordingClickTrace = () => {
          listeners.abort();
          observer.disconnect();
          delete window.stopRecordingClickTrace;
          return {
            events,
            sameTrigger: document.querySelector(selector) === button,
            connected: button.isConnected,
          };
        };
      }, triggerSelector);
      await click($(triggerSelector));
      await browser.waitUntil(
        async () =>
          (await $(triggerSelector).getAttribute("aria-expanded")) === "true",
        {
          timeoutMsg: "Recording details button did not expand after clicking",
        },
      );
      const detail = byText(
        "dd",
        incomplete,
        "//*[@role='dialog' and @aria-label=" + recordingName + "]",
      );
      await detail.waitForDisplayed({
        timeoutMsg:
          "Expanded recording details did not show the incomplete state",
      });
      await browser.execute(() => {
        window.stopRecordingClickTrace();
      });
      await browser.keys(Key.Escape);
      await detail.waitForExist({ reverse: true });
      await browser.waitUntil(
        async () => {
          const button = hex();
          return (await button.isDisplayed()) && (await button.isEnabled());
        },
        {
          timeoutMsg:
            "The recovered recording did not enable its receive HEX control",
        },
      );
      if ((await hex().getAttribute("aria-checked")) !== "true")
        await hex().click();
      await browser.waitUntil(
        async () => (await hex().getAttribute("aria-checked")) === "true",
        {
          timeoutMsg: "Receive HEX was not selected on the recovered recording",
        },
      );
      const expected = Buffer.from(seed.capture.rxBase64, "base64")
        .toString("hex")
        .toUpperCase();

      await browser.waitUntil(
        async () => {
          rxHex = await browser.execute(
            (label) =>
              Array.from(
                document.querySelectorAll(
                  `section[aria-label="${label}"] [data-direction="rx"] [data-hex-source]`,
                ),
                (cell) => cell.textContent,
              )
                .join("")
                .replace(/\s+/g, ""),
            recording,
          );
          return rxHex === expected;
        },
        {
          timeoutMsg:
            "The workbench did not display the verified original RX bytes",
        },
      );
    } catch (error) {
      const ui = await browser.execute((selector) => {
        const panel = document.querySelector(selector);
        return {
          language: document.documentElement.lang,
          selectedTabs: Array.from(
            document.querySelectorAll("[role=tab][aria-selected=true]"),
            (tab) => tab.textContent?.trim(),
          ),
          panelPresent: Boolean(panel),
          detailsExpanded:
            panel
              ?.querySelector(
                '[data-slot="toolbar-status"] button[aria-description]',
              )
              ?.getAttribute("aria-expanded") ?? null,
          detailsVisible: !!document.querySelector(
            '[role="dialog"].desktop-toolbar-details[data-state="open"]',
          ),
          documentFocused: document.hasFocus(),
          clickTrace: window.stopRecordingClickTrace?.(),
          focusedTag: document.activeElement?.tagName,
          panelHeight: panel?.getBoundingClientRect().height,
          modes: Array.from(
            panel?.querySelectorAll(
              ".workbench-receive-toolbar button[role=radio]",
            ) ?? [],
            (button) => ({
              label: button.textContent?.trim(),
              disabled: button.matches(":disabled"),
              checked: button.getAttribute("aria-checked"),
              visible: button.getClientRects().length > 0,
            }),
          ),
          statuses: Array.from(
            panel?.querySelectorAll("[role=status], [role=alert]") ?? [],
            (status) => ({
              text: status.textContent?.trim(),
              width: status.getBoundingClientRect().width,
              height: status.getBoundingClientRect().height,
            }),
          ),
        };
      }, panelSelector);
      const hostTail = await hostRawQuery(
        "capture.tail",
        "capture",
        reference.id,
        {
          captureRef: reference,
          maxRecords: "100",
          maxBytes: "262144",
        },
      ).then(
        (reply) => ({
          kind: reply.kind,
          state: reply.value?.state,
          containerComplete: reply.value?.containerComplete,
          recordCount: reply.value?.records?.length,
        }),
        (reason) => ({ error: String(reason) }),
      );
      writeFileSync(
        join(artifacts, "crash-recording-ui-failure.json"),
        JSON.stringify({ ui, hostTail }, null, 2) + "\n",
      );
      throw error;
    }

    const send = $(`button[aria-label="${zh ? "发送" : "Send"}"]`);
    await send.waitForDisplayed();
    assert.equal(await send.isEnabled(), false);
    const afterWindow = Date.parse(seed.oldDue) + 3000;
    assert.ok(Number.isFinite(afterWindow));
    await browser.waitUntil(() => Date.now() >= afterWindow, {
      timeout: 35000,
    });

    const after = readCrashObservations(profile, seed);
    assert.equal(after.oldState, "unknown");
    assert.equal(after.oldChildren, "0");
    assert.deepEqual(after.effects, seed.before.effects);
    assert.deepEqual(after.files, seed.capture.originalFiles);
    await browser.saveScreenshot(
      join(artifacts, "recovered-native-workbench.png"),
    );
    writeFileSync(
      join(artifacts, "native-session-crash.json"),
      JSON.stringify(
        {
          candidate: process.env.GITHUB_SHA ?? null,
          hostId: attachment.hostId,
          oldInstanceEpoch: seed.oldInstanceEpoch,
          newInstanceEpoch: attachment.instanceEpoch,
          workspaceId,
          workspaceRevision,
          captureId: reference.id,
          verifiedPrefix: seed.capture.verifiedPrefix,
          rxHex,
          checkedAt: new Date().toISOString(),
          oldState: after.oldState,
          oldChildren: after.oldChildren,
          newDeviceEffects: [],
          originalFiles: after.files,
        },
        null,
        2,
      ),
      { flag: "wx" },
    );
  });
});
