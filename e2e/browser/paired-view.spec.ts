import { expect, test } from "@playwright/test";
import { build } from "esbuild";
import { readFile } from "node:fs/promises";
import { getLocale } from "../../src/i18n/registry";

for (const { language, event, message } of [
  { language: "en", event: "drop-reader", message: "plugins.viewInterrupted" },
  { language: "zh", event: "drop-main", message: "plugins.viewDisconnected" },
  { language: "zh", event: "restart-plugin", message: "plugins.viewExpired" },
] as const) {
  test(`paired view restores focus after ${event} (${language})`, async ({
    page,
  }, info) => {
    const labels = getLocale(language).messages;
    const bundle = await build({
      entryPoints: ["e2e/browser/paired-view.fixture.tsx"],
      bundle: true,
      platform: "browser",
      format: "esm",
      write: false,
      minify: true,
      tsconfig: "tsconfig.json",
      define: { "import.meta.env": "{}" },
    });
    const frame = await readFile(
      "crates/host/src/ipc/browser/plugin_frame.js",
      "utf8",
    );
    await page.route("**/assets/index-*.js", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: bundle.outputFiles[0]!.text,
      }),
    );
    await page.route("**/browser-plugin-frame", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: "<body><script>" + frame + "</script></body>",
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
    await expect(terminal).toHaveText("RX · session");
    await terminal.focus();
    const original = await page.getByRole("dialog").boundingBox();
    await page.evaluate(
      (reason) => window.dispatchEvent(new Event(reason)),
      event,
    );
    const dialog = page.getByRole("dialog");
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
    await expect(close).toBeFocused();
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
