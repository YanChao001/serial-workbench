import { expect, test } from "@playwright/test";
import { mountBrowserFixture } from "./paired-browser";
import { readFile } from "node:fs/promises";
import { getLocale } from "../../src/i18n/registry";

for (const { language, event, message } of [
  { language: "en", event: "drop-reader", message: "plugins.viewInterrupted" },
  { language: "zh", event: "reload-page", message: "plugins.viewPageChanged" },
  { language: "en", event: "load-timeout", message: "plugins.viewTimeout" },
  { language: "zh", event: "drop-main", message: "plugins.viewDisconnected" },
  { language: "zh", event: "restart-plugin", message: "plugins.viewExpired" },
] as const) {
  test(`paired view restores focus after ${event} (${language})`, async ({
    page,
  }, info) => {
    const labels = getLocale(language).messages;
    await mountBrowserFixture(page, "paired-view");
    const frame = await readFile(
      "crates/host/src/ipc/browser/plugin_frame.js",
      "utf8",
    );
    const timeout = event === "load-timeout";
    if (timeout) await page.clock.install();
    await page.route("**/browser-plugin-frame", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: timeout
          ? "<body></body>"
          : "<body><script>" + frame + "</script></body>",
      }),
    );
    await page.setViewportSize({
      width: language === "zh" ? 360 : 940,
      height: 600,
    });
    await page.goto("./#" + language);
    const opener = page.getByRole("button", { name: "Open", exact: true });
    await opener.click();
    const terminal = page.frameLocator("iframe").locator("pre");
    const dialog = page.getByRole("dialog");
    const languageBox = dialog.getByRole("combobox");
    if (timeout) {
      await expect(dialog.getByRole("status")).toHaveText(
        labels["plugins.viewLoading"],
      );
      await languageBox.focus();
    } else {
      await expect(terminal).toHaveText("RX · session");
      await terminal.focus();
    }
    const original = await dialog.boundingBox();
    if (timeout) await page.clock.runFor(10500);
    else if (event === "reload-page")
      await terminal.evaluate(() => location.reload());
    else
      await page.evaluate(
        (reason) => window.dispatchEvent(new Event(reason)),
        event,
      );
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(original);
    await expect(dialog).not.toContainText("private detail");
    await page.screenshot({
      path: info.outputPath("paired-" + event + "-" + language + ".png"),
    });
    await expect(alert).toHaveText(labels[message]);
    await expect(dialog.locator("iframe")).toHaveCount(0);
    await expect(page.locator("body")).toHaveAttribute("data-attachments", "1");
    const close = dialog.getByRole("button", { name: labels["common.close"] });
    await expect(timeout ? languageBox : close).toBeFocused();
    const retry = dialog.getByRole("button", {
      name: labels["plugins.reloadView"],
    });
    if (event === "drop-reader") {
      await expect(retry).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(retry).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(terminal).toHaveText("RX · session");
      await expect(alert).toHaveCount(0);
      await expect(page.locator("body")).toHaveAttribute(
        "data-attachments",
        "2",
      );
      await terminal.focus();
    } else {
      await expect(retry).toHaveCount(0);
      if (event === "drop-main")
        await page
          .locator("main button")
          .evaluate((button) => button.setAttribute("disabled", ""));
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      event === "drop-main" ? page.locator("main") : opener,
    ).toBeFocused();
  });
}
