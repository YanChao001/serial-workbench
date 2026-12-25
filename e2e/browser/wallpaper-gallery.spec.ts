/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import {
  chooseFixtureMedia,
  colorMedia,
  seedMediaFixture,
} from "./media.fixture";

test("gallery removal requires a separate confirmation and keeps the active background", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 520 });
  await seedMediaFixture(page, { theme: "dark" });
  await page.goto("./#/settings");
  const name = "a".repeat(110) + ".png";
  const reference = await chooseFixtureMedia(
    page,
    await colorMedia(page, name, "#467da2"),
  );
  const entry = page.getByRole("button", { name: "Use wallpaper: " + name });
  await expect(entry).toHaveAttribute("aria-pressed", "true");
  const card = entry.locator("..");
  await card.screenshot({ path: info.outputPath("gallery-card.png") });
  expect(
    await card.evaluate((node) =>
      Array.from(node.querySelectorAll("button")).every(
        (button) =>
          button.getBoundingClientRect().right <=
          node.getBoundingClientRect().right,
      ),
    ),
  ).toBe(true);
  const remove = page.getByRole("button", {
    name: "Remove wallpaper: " + name,
  });
  const dialog = page.getByRole("dialog", {
    name: "Remove wallpaper from library?",
  });
  const cancel = dialog.getByRole("button", { name: "Cancel" });
  const confirm = dialog.getByRole("button", {
    name: "Remove wallpaper",
    exact: true,
  });
  await remove.focus();
  await page.keyboard.down("Enter");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(name);
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("gallery-remove.png") });
  await cancel.click();
  await expect(remove).toBeFocused();
  await expect(entry).toBeVisible();
  await remove.click();
  await confirm.click();
  await expect(dialog).toHaveCount(0);
  await expect(entry).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Add wallpapers" }),
  ).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map((value) => value.background),
    ),
  ).toEqual([{ kind: "media", reference, fit: "cover" }]);
  await page.reload();
  await expect(page.locator("[data-custom-background]")).toBeVisible();
  await expect(entry).toHaveCount(0);
});

test("gallery actions fit the Chinese narrow window and Escape keeps the entry", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 540 });
  await seedMediaFixture(page, { theme: "light", language: "zh" });
  await page.goto("./#/settings");
  await chooseFixtureMedia(page, await colorMedia(page, "云图.png", "#84bfd2"));
  const entry = page.getByRole("button", { name: "使用壁纸：云图.png" });
  await expect(entry).toHaveAttribute("aria-pressed", "true");
  const card = entry.locator("..");
  await card.screenshot({ path: info.outputPath("gallery-zh.png") });
  const remove = page.getByRole("button", { name: "移除壁纸：云图.png" });
  await remove.click();
  const dialog = page.getByRole("dialog", { name: "从图库移除壁纸？" });
  await expect(dialog).toContainText("当前背景和原始文件将保留");
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await expect(entry).toHaveAttribute("aria-pressed", "true");
});

test("gallery rename protects keyboard drafts and explains invalid names", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 520 });
  await seedMediaFixture(page, { theme: "light" });
  await page.goto("./#/settings");
  await chooseFixtureMedia(page, await colorMedia(page, "sky.png", "#467da2"));
  const trigger = page.getByRole("button", {
    name: "Rename wallpaper: sky.png",
  });
  await trigger.focus();
  await page.keyboard.down("Enter");
  const dialog = page.getByRole("dialog", { name: "Rename wallpaper" });
  const input = dialog.getByRole("textbox");
  await expect(input).toBeFocused();
  await input.fill("Morning sky");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(dialog).toBeVisible();
  await input.fill("x".repeat(121));
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAccessibleDescription(/120/);
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await page.screenshot({ path: info.outputPath("gallery-invalid.png") });
  await input.fill("Morning sky");
  await input.press("Enter");
  await expect(
    page.getByRole("button", { name: "Rename wallpaper: Morning sky" }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.length),
  ).toBe(1);
});
