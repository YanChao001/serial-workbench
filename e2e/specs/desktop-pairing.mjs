import assert from "node:assert/strict";
import { $, browser } from "@wdio/globals";
import { Key } from "webdriverio";
import { pairingCode, pairingMode } from "../browser-takeover-locators.ts";
import { byText, click, dialogButton } from "./reference-plugin.mjs";

export const configureBrowser = () =>
  $("button[aria-label='Configure browser access']");

export async function openPairing() {
  await click(configureBrowser());
  await click($(pairingMode));
  await click(byText("*[@role='option']", "View and operate"));
  await click(dialogButton("Generate pairing code"));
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
