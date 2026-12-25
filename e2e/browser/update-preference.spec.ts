import { expect, test } from "@playwright/test";
import { seedConfiguredUpdateBuild } from "./update-build.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import {
  previewSettingsKey,
  seedBrowserSettings,
} from "./browser-settings.fixture";
import { repeatEnterAfterTab } from "./keyboard";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

for (const language of ["en", "zh"] as const) {
  const t = language === "en" ? en : zhCN;
  test(`browser startup preference is desktop only in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 530 });
    await seedBrowserSettings(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      fontSize: "lg",
      autoCheckUpdates: language === "en",
    });
    await page.goto("./#/settings?focus=autoUpdates");
    const row = page.locator("#settings-updates-auto");
    await expect(row).toBeFocused();
    const saved = () =>
      page.evaluate((key) => localStorage.getItem(key), previewSettingsKey);
    const before = await saved();
    await expect(row).toContainText(t["updates.desktopOnly"]);
    await expect(row.getByRole("switch")).toHaveCount(0);
    await row.press("Enter");
    await row.getByText(t["updates.autoCheck"], { exact: true }).click();
    await page.screenshot({
      path: info.outputPath("preview-" + language + ".png"),
    });
    expect(
      await row.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(await saved()).toEqual(before);
  });
  test(`startup checks require a fresh press in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 380, height: 610 });
    await seedConfiguredUpdateBuild(page);
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "dark" : "light",
      currentPage: "settings",
      motion: "reduced",
      sharedSettings: { fontSize: "lg", autoCheckUpdates: false },
    });
    await page.goto("./#/settings?focus=autoUpdates");
    const row = page.locator("#settings-updates-auto");
    await expect(row).toBeFocused();
    const toggle = row.getByRole("switch", { name: t["updates.autoCheck"] });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map(
          (value) => value.autoCheckUpdates,
        ),
      );
    await expect(toggle).not.toBeChecked();
    await repeatEnterAfterTab(page, row, toggle);
    await expect(toggle).not.toBeChecked();
    expect(await writes()).toEqual([]);
    const details = page.locator("#settings-updates details");
    const summary = details.locator("summary");
    await summary.focus();
    await page.keyboard.down("Enter");
    await expect(details).toHaveAttribute("open", "");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(details).toHaveAttribute("open", "");
    await page.screenshot({
      path: info.outputPath("desktop-" + language + ".png"),
    });
    await summary.press("Enter");
    await expect(details).not.toHaveAttribute("open", "");
    await row.focus();
    await page.keyboard.press("Tab");
    await expect(row.getByRole("button")).toBeFocused();
    await expect(page.getByRole("tooltip")).toContainText(
      t["updates.autoCheckHint"],
    );
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(toggle).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(toggle).toBeChecked();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect.poll(writes).toEqual([true]);
    await toggle.press("Space");
    await expect.poll(writes).toEqual([true, false]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}
