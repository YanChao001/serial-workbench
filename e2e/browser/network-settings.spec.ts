import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import {
  seedBrowserSettings,
  previewSettingsKey,
} from "./browser-settings.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { repeatEnterAfterTab } from "./keyboard";

for (const language of ["en", "zh"] as const) {
  const t = language === "zh" ? zhCN : en;
  test(`network mode requires a fresh press to change the updater connection in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 360, height: 590 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "dark" : "light",
      currentPage: "settings",
      motion: "reduced",
      sharedSettings: { fontSize: "lg", networkMode: "system" },
    });
    await page.goto("./#/settings?focus=networkMode");
    const row = page.locator("#settings-networkMode");
    await expect(row).toBeFocused();
    const mode = row.getByRole("combobox", { name: t["settings.networkMode"] });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map(
          (value) => value.networkMode,
        ),
      );
    await expect(mode).toHaveText(t["settings.networkModeSystem"]);
    await mode.focus();
    await page.keyboard.down("Enter");
    const direct = page.getByRole("option", {
      name: t["settings.networkModeDirect"],
    });
    await expect(direct).toBeVisible();
    await page.keyboard.press("End");
    await expect(direct).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();
    await expect(direct).toBeFocused();
    expect(await writes()).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(mode).toBeFocused();
    await expect(mode).toHaveText(t["settings.networkModeSystem"]);
    await repeatEnterAfterTab(page, row, mode);
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await mode.press("Enter");
    await expect(direct).toBeVisible();
    await page.keyboard.press("End");
    await expect(direct).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(mode).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(page.getByRole("listbox")).toHaveCount(0);
    await expect.poll(writes).toEqual(["direct"]);
    await expect(mode).toHaveText(t["settings.networkModeDirect"]);
    await page.screenshot({
      path: info.outputPath("desktop-" + language + ".png"),
    });
    expect(
      await row.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await mode.click();
    await page
      .getByRole("option", { name: t["settings.networkModeSystem"] })
      .click();
    await expect.poll(writes).toEqual(["direct", "system"]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
  test(`network mode in preview explains browser control without claiming a proxy in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 500 });
    await seedBrowserSettings(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      fontSize: "lg",
      networkMode: language === "en" ? "direct" : "system",
    });
    await page.goto("./#/settings?focus=networkMode");
    const row = page.locator("#settings-networkMode");
    await expect(row).toBeFocused();
    const saved = () =>
      page.evaluate((key) => localStorage.getItem(key), previewSettingsKey);
    const before = await saved();
    await page.screenshot({
      path: info.outputPath("preview-" + language + ".png"),
    });
    await expect(row.getByRole("combobox")).toHaveCount(0);
    await expect(row).not.toContainText(t["settings.networkModeSystem"]);
    await expect(row).not.toContainText(t["settings.networkModeDirect"]);
    await expect(row).toContainText(t["settings.networkModeManaged"]);
    await page.keyboard.press("Tab");
    await expect(row.getByRole("button")).toBeFocused();
    await expect(page.getByRole("tooltip")).toContainText(
      t["settings.networkModeBrowserHint"],
    );
    await page.keyboard.press("Escape");
    expect(await saved()).toEqual(before);
    expect(
      await row.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  });
}
