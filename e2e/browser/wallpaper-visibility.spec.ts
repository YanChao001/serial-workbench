/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedMediaFixture } from "./media.fixture";

test("wallpaper drag previews locally until release, including a hidden start", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 780, height: 600 });
  await seedMediaFixture(page, {
    language: "en",
    theme: "dark",
    motion: "reduced",
    backgroundIntensity: 0,
  });
  await page.goto("./#/settings");
  const row = page.locator("#settings-backgroundIntensity");
  const slider = row.getByRole("slider");
  const root = page.locator("html");
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map(
        (write) => write.backgroundIntensity,
      ),
    );
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  const drag = async () => {
    const rail = await row.locator('[data-slot="slider-track"]').boundingBox();
    if (!rail) throw Error("missing track");
    const y = rail.y + rail.height / 2;
    await page.mouse.move(rail.x + rail.width * 0.2, y);
    await page.mouse.down();
    await page.mouse.move(rail.x + rail.width * 0.9, y, { steps: 7 });
    await expect(slider).toHaveAttribute("aria-valuenow", "90");
    await expect(root).toHaveAttribute("data-background-intensity", "90");
    await expect(row).toContainText("90%");
  };
  await drag();
  await page.screenshot({ path: info.outputPath("wall-drag.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await page.screenshot({ path: info.outputPath("wall-escape.png") });
  expect(await writes()).toEqual([]);
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await expect(root).toHaveAttribute("data-background-intensity", "0");
  await drag();
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(row).toBeHidden();
  await page.mouse.up();
  await expect(root).toHaveAttribute("data-background-intensity", "0");
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(slider).toHaveAttribute("aria-valuenow", "0");
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await drag();
  expect(await writes()).toEqual([]);
  await page.mouse.up();
  await expect.poll(writes).toEqual([90]);
  await slider.press("ArrowLeft");
  await expect.poll(writes).toEqual([90, 80]);
  await page.reload();
  await expect(slider).toHaveAttribute("aria-valuenow", "80");
});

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
