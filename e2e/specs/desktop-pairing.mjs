import assert from "node:assert/strict";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { pairingCode, pairingMode } from "../browser-takeover-locators.ts";
import { openDeepLink } from "../helpers.mjs";
import { documentFocused, nativeValue } from "../settings.mjs";
import { byText, click, dialogButton } from "./reference-plugin.mjs";

export const configureBrowser = () =>
  $("button[aria-label='Configure browser access']");

async function generateOperatingCode() {
  await click($(pairingMode));
  await click(byText("*[@role='option']", "View and operate"));
  await click(dialogButton("Generate pairing code"));
}

export async function openPairing() {
  await click(configureBrowser());
  await generateOperatingCode();
  try {
    const field = $(pairingCode);
    await field.waitForDisplayed();
    const code = await field.getValue();
    const url = await byText("a", "Open in browser").getAttribute("href");
    assert.ok(
      /^http:\/\/127\.0\.0\.1:\d+\/?$/.test(url),
      "Expected a loopback browser entry",
    );
    assert.ok(
      /^[A-Za-z0-9_-]{43}$/.test(code),
      "Expected a one-time pairing code",
    );
    return { url, code };
  } finally {
    await browser.keys(Key.Escape);
    await $(pairingCode).waitForExist({ reverse: true });
  }
}

// 在两个真实窗口间轮换授权，只检查输入框是否存在，不读出配对码。
export async function checkPairingRevision(main, secondary) {
  const status = (text) =>
    byText("*[@role='status']", text, "//*[@role='dialog']");
  const changed = () =>
    byText(
      "*[@role='alert']",
      "Browser access changed. Review the current access level before trying again.",
    );
  async function activate(handle, label) {
    await browser.switchToWindow(handle);
    await nativeValue("plugin:window|set_focus", { label });
    await browser.waitUntil(documentFocused);
  }
  async function verifyRefresh(current) {
    await changed().waitForDisplayed();
    await status(current).waitForDisplayed();
    await $(pairingCode).waitForExist({ reverse: true });
    assert.equal(await byText("a", "Open in browser").isExisting(), false);
    assert.equal(await $(pairingMode).getText(), "View only");
  }

  await activate(main, "main");
  await openDeepLink("/settings?focus=browserAccess");
  await click(configureBrowser());
  await status("Browser access is off.").waitForDisplayed();
  await generateOperatingCode();
  await $(pairingCode).waitForDisplayed();

  await activate(secondary, "secondary");
  await click(configureBrowser());
  await status("Current access: View and operate").waitForDisplayed();
  await click($(pairingMode));
  await click(byText("*[@role='option']", "View only"));
  await click(dialogButton("Pair again"));
  await $(pairingCode).waitForDisplayed();
  await status("Current access: View only").waitForDisplayed();

  await activate(main, "main");
  await verifyRefresh("Current access: View only");
  await click(dialogButton("Turn off browser access"));
  await status("Browser access is off.").waitForDisplayed();
  await browser.keys(Key.Escape);
  await $("[role=dialog]").waitForExist({ reverse: true });
  await openDeepLink("/");

  await activate(secondary, "secondary");
  await verifyRefresh("Browser access is off.");
  await browser.keys(Key.Escape);
  await $("[role=dialog]").waitForExist({ reverse: true });
}
