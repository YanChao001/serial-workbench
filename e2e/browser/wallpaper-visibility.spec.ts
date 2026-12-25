/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedMediaFixture } from "./media.fixture";

for (const language of ["zh", "en"] as const) {
  test(`wallpaper visibility describes the plain preset and keeps the chosen strength in ${language}`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize({ width: 390, height: 610 });
    await seedMediaFixture(page, { theme: zh ? "light" : "dark", language });
    await page.goto("./#/settings");
    const row = page.locator("#settings-backgroundIntensity");
    const slider = row.getByRole("slider");
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuenow", "100");
    await row.screenshot({ path: info.outputPath(`shown-${language}.png`) });
    await page.locator('.skin-gallery label:has(input[value="plain"])').click();
    await expect(slider).toHaveAttribute("data-disabled");
    await expect(slider).toBeDisabled();
    await row.screenshot({ path: info.outputPath(`plain-${language}.png`) });
    await expect(slider).toHaveAccessibleDescription(
      zh
        ? "纯色背景没有壁纸。选择其他背景后可调整。"
        : "Choose a background other than Plain to adjust visibility.",
    );
    await expect(slider).toHaveAccessibleName(
      zh ? "壁纸可见度" : "Wallpaper visibility",
    );
    await expect(
      row.getByText(zh ? "隐藏" : "Hidden", { exact: true }),
    ).toBeVisible();
    await expect(
      row.getByText(zh ? "完全显示" : "Fully visible", { exact: true }),
    ).toBeVisible();
    const writes = () =>
      page.evaluate(() => window.workbenchFixture.settingsWrites.length);
    await expect.poll(writes).toBe(2);
    const track = await row.locator('[data-slot="slider-track"]').boundingBox();
    if (!track) throw Error("missing track");
    await page.mouse.click(
      track.x + track.width / 2,
      track.y + track.height / 2,
    );
    await page
      .locator('.skin-gallery label:has(input[value="sakura"])')
      .click();
    await expect(slider).toHaveAttribute("aria-valuenow", "100");
    await expect(slider).not.toHaveAttribute("aria-describedby");
    await slider.press("Home");
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await expect.poll(writes).toBe(4);
    await page.reload();
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
  });
}
