import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { $, browser } from "@wdio/globals";
import { withFileTransferPeer } from "../file-transfer-peer.mjs";
import { language, navigate, ready } from "../helpers.mjs";
import { documentFocused, nativeValue } from "../settings.mjs";
import { driveWindowsView, windowsZoomProbe } from "../windows-view.mjs";
import { checkRuleResult, prepareRuleSource } from "./notification-return.mjs";
import { click } from "./reference-plugin.mjs";
import { openVirtual, setRunInBackground } from "./workbench.mjs";

const directory = join("artifacts", "e2e", "windows-notification");
const visible = () =>
  nativeValue("plugin:window|is_visible", { label: "main" });

describe("Windows background rule notification", () => {
  it("checks an on-screen toast or retrieves the matched rule from the tray if unavailable", async () => {
    assert.equal(process.env.STARTER_E2E_VIRTUAL_ONLY, "1");
    assert.equal(process.env.RUNNER_ENVIRONMENT, "github-hosted");
    await ready();
    await language("en");
    await navigate("/");
    await openVirtual();
    await $("textarea.workbench-draft").setValue("UNSENT");
    const main = await browser.getWindowHandle();
    const { handle } = await windowsZoomProbe(
      join(directory, "native.log"),
    ).currentWindowsZoom("main");
    const drive = async (action, ...args) =>
      JSON.parse((await driveWindowsView(action, handle, ...args)).stdout);
    const { runInBackground } = await nativeValue("get_desktop_status");
    const receipt = {
      candidate: process.env.GITHUB_SHA,
      setting: process.env.SWB_E2E_TOAST_SETTING,
    };
    try {
      assert.equal((await setRunInBackground(true)).trayAvailable, true);
      await withFileTransferPeer(async (peer) => {
        const id = randomUUID().slice(-12);
        const context = await prepareRuleSource(peer, "SWB-" + id);
        await context.trigger();
        receipt.toast = await drive("ToastActivate", id);
        const { status } = receipt.toast;
        assert.ok(
          ["activated", "not-observed", "not-actionable"].includes(status),
        );
        const manual = status !== "activated";
        if (manual) {
          // 无法确认系统横幅时只验手动回看，绝不注入应用内点击事件。
          assert.equal(await visible(), false);
          await drive("TrayClick");
        }
        await browser.waitUntil(visible);
        const focus = await drive("TrayForeground");
        assert.equal(String(focus.handle), handle);
        assert.equal(focus.pid, Number(process.env.STARTER_E2E_APP_PID));
        await browser.waitUntil(documentFocused);
        assert.deepEqual(await browser.getWindowHandles(), [main]);
        if (manual) {
          const source = $(
            "[role=tab][id=" + JSON.stringify(context.source) + "]",
          );
          await source.$('[data-rule-status="matched"]').waitForExist();
          await click(source);
          await click(
            $("button[aria-label='View latest matched notification rule']"),
          );
        }
        receipt.result = await checkRuleResult(context, manual);
        receipt.path = manual ? "manual" : "toast";
      });
    } finally {
      console.log("windows_notification", JSON.stringify(receipt));
      writeFileSync(
        join(directory, "notification.json"),
        JSON.stringify(receipt, null, 2),
      );
      if (!(await visible()))
        await nativeValue("plugin:window|show", { label: "main" });
      await setRunInBackground(runInBackground);
    }
  });
});
