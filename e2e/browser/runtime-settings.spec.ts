import { expect, test } from "@playwright/test";
import { buildVersion } from "./json-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { quickActions } from "./quick-actions";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { seedBrowserSettings } from "./browser-settings.fixture";

for (const desktop of [false, true]) {
  for (const language of ["en", "zh"] as const) {
    test(`application information shows its runtime and survives a held key (${desktop ? "desktop" : "preview"}, ${language})`, async ({
      page,
    }, info) => {
      const t = language === "en" ? en : zhCN;
      const theme = language === "en" ? "dark" : "light";
      await page.setViewportSize({ width: desktop ? 380 : 320, height: 560 });
      if (desktop)
        await seedWorkbenchFixture(page, {
          language,
          theme,
          motion: "reduced",
          currentPage: "settings",
          sharedSettings: { fontSize: "lg" },
        });
      else await seedBrowserSettings(page, { language, theme, fontSize: "lg" });
      await page.goto("./#/settings");
      const panel = page.locator("#settings-about");
      const summary = panel.locator("summary");
      await summary.focus();
      await page.keyboard.down("Enter");
      await expect(panel).toHaveAttribute("open", "");
      await panel.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath(
          (desktop ? "desktop-" : "preview-") + language + ".png",
        ),
      });
      await expect(
        panel.getByText(t[desktop ? "app.native" : "app.preview"], {
          exact: true,
        }),
      ).toBeVisible();
      await expect(panel).toContainText(buildVersion);
      await expect(panel).toContainText(
        t[desktop ? "settings.appVersion" : "settings.uiVersion"],
      );
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(panel).toHaveAttribute("open", "");
      await expect(summary).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(panel).not.toHaveAttribute("open", "");
      if (language === "en")
        await quickActions(page)(t["settings.environment"]);
      else await page.goto("./#/settings?focus=environment");
      await expect(summary).toBeFocused();
      await expect(panel).toHaveAttribute("open", "");
      await expect(
        panel.getByText(t["settings.environment"], { exact: true }),
      ).toBeInViewport({ ratio: 1 });
      expect(
        await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      if (desktop)
        expect(
          await page.evaluate(() => [
            window.workbenchFixture.settingsWrites,
            window.workbenchFixture.sentBytes,
          ]),
        ).toEqual([[], []]);
    });
  }
}
