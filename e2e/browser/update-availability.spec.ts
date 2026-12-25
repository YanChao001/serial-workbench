import { expect, test } from "@playwright/test";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { appConfig } from "./json-fixtures";
import { repeatEnterAfterTab } from "./keyboard";

for (const desktop of [true, false]) {
  for (const language of ["en", "zh"] as const) {
    test(`version history remains reachable without in-app updates (${desktop ? "unconfigured" : "preview"}, ${language})`, async ({
      page,
    }, info) => {
      const t = language === "en" ? en : zhCN;
      const theme = language === "en" ? "dark" : "light";
      await page.setViewportSize({ width: desktop ? 390 : 320, height: 590 });
      if (desktop)
        await seedWorkbenchFixture(page, {
          language,
          theme,
          currentPage: "settings",
          motion: "reduced",
          sharedSettings: { fontSize: "lg" },
        });
      else await seedBrowserSettings(page, { language, theme, fontSize: "lg" });
      await page.goto("./#/settings?focus=updates");
      const section = page.locator("#settings-updates");
      const actions = section.locator("#settings-updates-check");
      await expect(actions).toBeFocused();
      await page.screenshot({
        path: info.outputPath(
          (desktop ? "desktop-" : "preview-") + language + ".png",
        ),
      });
      await expect(section.getByTestId("check-updates")).toHaveCount(0);
      const link = actions.getByRole("link", { name: t["updates.releases"] });
      await expect(link).toBeVisible();
      await expect(link).toHaveAttribute(
        "href",
        appConfig.repositoryUrl + "/releases",
      );
      await expect(link).toHaveAttribute("rel", "noopener noreferrer");
      await expect(section.getByRole("switch")).toHaveCount(0);
      await expect(section.getByRole("status")).toHaveText(
        t[desktop ? "updates.notConfigured" : "updates.browserOnly"],
      );
      expect(
        await section.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      if (!desktop) return;
      await repeatEnterAfterTab(page, actions, link);
      const opened = () =>
        page.evaluate(() => window.workbenchFixture.openedExternalLinks);
      expect(await opened()).toEqual([]);
      await link.press("Enter");
      await expect
        .poll(opened)
        .toEqual([appConfig.repositoryUrl + "/releases"]);
      await page.setViewportSize({ width: 1100, height: 700 });
      await page.locator('button[data-title-menu="help"]').press("ArrowDown");
      const menu = page.getByRole("menu");
      await expect(
        menu.getByRole("menuitem", { name: t["commands.checkUpdates"] }),
      ).toHaveCount(0);
      await menu
        .getByRole("menuitem", { name: t["updates.title"], exact: true })
        .press("Enter");
      await expect(actions).toBeFocused();
      await page.keyboard.press("Control+k");
      const palette = page.getByRole("dialog", { name: t["commands.title"] });
      await palette.getByRole("combobox").fill(t["updates.check"]);
      await expect(palette.getByRole("option")).toHaveText([
        t["updates.title"],
      ]);
      await palette.getByRole("combobox").fill(t["updates.releases"]);
      await expect(palette.getByRole("option")).toHaveText([
        t["updates.title"],
      ]);
      await page.keyboard.press("Enter");
      await expect(actions).toBeFocused();
      expect(await opened()).toHaveLength(1);
      expect(
        await page.evaluate(() => [
          window.workbenchFixture.settingsWrites,
          window.workbenchFixture.sentBytes,
          window.workbenchFixture.unexpectedCommands,
        ]),
      ).toEqual([[], [], []]);
    });
  }
}

test("unconfigured desktop can turn off saved checks without losing focus", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    currentPage: "settings",
    motion: "reduced",
    sharedSettings: { autoCheckUpdates: true },
  });
  await page.goto("./#/settings?focus=autoUpdates");
  const row = page.locator("#settings-updates-auto");
  await expect(row).toBeFocused();
  const toggle = row.getByRole("switch");
  await expect(toggle).toBeChecked();
  await toggle.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(toggle).toHaveCount(0);
    await expect(row).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map(
          (value) => value.autoCheckUpdates,
        ),
      ),
    )
    .toEqual([false]);
  await expect(row).toContainText(en["updates.unavailable"]);
  await page.keyboard.press("Tab");
  await expect(page.locator("#settings-updates summary")).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
});
