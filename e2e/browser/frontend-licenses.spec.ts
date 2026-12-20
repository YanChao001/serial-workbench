import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { auditAccessibility } from "./accessibility";
import { seedBrowserSettings } from "./browser-settings.fixture";

const xterm = createRequire(import.meta.url)("@xterm/xterm/package.json") as {
  version: string;
};

test.use({ serviceWorkers: "block" });

for (const [language, t, button, label] of [
  ["en", en, "Frontend licenses", "Search packages and licenses"],
  ["zh", zhCN, "前端依赖许可", "搜索依赖包和许可证"],
] as const) {
  test(`offline frontend licenses load on demand and open by keyboard (${language})`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    if (!baseURL) throw new Error("Missing browser preview base URL");
    const inventory = new URL("./third-party/frontend-licenses.json", baseURL);
    const external: string[] = [];
    let requests = 0;
    let offline = false;
    await context.routeWebSocket(/.*/, (socket) => {
      external.push(new URL(socket.url()).origin);
      return socket.close();
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== inventory.origin) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.href === inventory.href) {
        requests++;
        if (language === "en" && requests === 1)
          return route.fulfill({ status: 404 });
      }
      if (offline) return route.abort();
      return route.continue();
    });
    await page.setViewportSize({ width: 390, height: 640 });
    await seedBrowserSettings(page, { language });
    await page.goto("./#/");
    await expect(page.locator("textarea.workbench-draft")).toBeEditable();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: t["commands.title"] });
    const input = palette.getByRole("combobox");
    await expect(input).toBeFocused();
    await input.fill(t["title.about"]);
    await expect(
      palette.getByRole("option", { name: t["title.about"], exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await input.press("Enter");
    const about = page.getByRole("dialog", { name: t["title.about"] });
    const show = about.getByRole("button", { name: button, exact: true });
    await expect(show).toBeVisible();
    expect(requests).toBe(0);
    await show.press("Enter");
    const search = about.getByRole("searchbox", { name: label, exact: true });
    const save = about.getByRole("button", {
      name: t["licenses.export"],
      exact: true,
    });
    await expect(search).toBeFocused();
    if (language === "en") {
      const retry = about.getByRole("button", { name: "Retry", exact: true });
      await expect(retry).toBeEnabled();
      await expect(save).toHaveCount(0);
      expect(requests).toBe(1);
      await retry.press("Enter");
    }
    await expect(search).toBeEditable();
    const entries = about.locator("details");
    await expect(entries).toHaveCount(12);
    await about
      .getByRole("button", {
        name: language === "en" ? "Show more" : "显示更多",
      })
      .press("Enter");
    await expect.poll(() => entries.count()).toBeGreaterThan(12);
    await expect(entries.nth(12).locator("summary")).toBeFocused();
    await search.fill("no-matching-package-098765");
    await expect(entries).toHaveCount(0);
    await expect(about.getByRole("status")).toHaveText(t["licenses.empty"]);
    await search.fill("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    const summary = entries.locator("summary");
    await expect(summary).toContainText("@xterm/xterm");
    await expect(summary).toContainText(xterm.version);
    await expect(summary).toContainText("MIT");
    await search.fill("MIT");
    await expect.poll(() => entries.count()).toBeGreaterThan(1);
    await expect(summary.filter({ hasNotText: "MIT" })).toHaveCount(0);

    await search.fill("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    await summary.press("Enter");
    const original = readFileSync(
      new URL("../../node_modules/@xterm/xterm/LICENSE", import.meta.url),
      "utf8",
    ).trim();
    await expect(entries.getByText(original, { exact: true })).toBeVisible();
    await expect(summary).toBeFocused();

    offline = true;
    const bytes = readFileSync(
      new URL(
        "../../dist-web/third-party/frontend-licenses.json",
        import.meta.url,
      ),
    );
    const digest = createHash("sha256").update(bytes).digest("hex");
    const checksum = about.locator("code").filter({ hasText: digest });
    await expect(checksum).toBeVisible();
    await expect(checksum).toHaveText(digest);
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      save.press("Enter"),
    ]);
    expect(download.suggestedFilename()).toBe("frontend-licenses.json");
    const file = await download.path();
    if (!file) throw new Error("Missing downloaded license inventory");
    expect(readFileSync(file)).toEqual(bytes);
    await expect(
      about.getByText(t["licenses.download"], { exact: true }),
    ).toBeVisible();
    await expect(save).toBeFocused();
    await expect(search).toHaveValue("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    await expect(entries.getByText(original, { exact: true })).toBeVisible();
    expect(
      await about.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
    ).toBeLessThanOrEqual(1);
    await auditAccessibility(page, info, "offline-licenses");
    await page.screenshot({
      path: info.outputPath(`frontend-licenses-${language}-390.png`),
    });
    expect(requests).toBe(language === "en" ? 2 : 1);
    await save.press("Escape");
    await expect(about).toBeHidden();
    expect(external).toEqual([]);
  });
}
