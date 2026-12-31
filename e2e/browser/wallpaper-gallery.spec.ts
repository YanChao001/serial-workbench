/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import {
  chooseFixtureMedia,
  colorMedia,
  seedMediaFixture,
} from "./media.fixture";

test("gallery distinguishes duplicate names through cancel, rename and removal", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 400, height: 650 });
  await seedMediaFixture(page, { theme: "dark" });
  await page.goto("./#/settings");
  const name = "oscilloscope-calibration-night.png";
  const gallery = page.getByRole("region", { name: "My wallpapers" });
  const button = (name: string) =>
    gallery.getByRole("button", { name, exact: true });
  const add = button("Add wallpapers");
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map((s) => s.background),
    );
  await expect(add).toBeEnabled();
  await add.press("Enter");
  await expect(add).toBeEnabled();
  await expect(add).toBeFocused();
  expect(await writes()).toEqual([]);
  const imported = [];
  for (const [filename, color] of [
    [name, "#247271"],
    [name, "#773552"],
    [name + " (1)", "#574c86"],
  ] as const) {
    imported.push(
      await chooseFixtureMedia(page, await colorMedia(page, filename, color)),
    );
    await expect(add).toBeEnabled();
  }
  const first = name + " (2)",
    second = name + " (3)";
  const active = button("Use wallpaper: " + name + " (1)");
  await expect(active).toHaveAttribute("aria-pressed", "true");
  await expect(button("Use wallpaper: " + first)).toBeVisible();
  await expect(button("Use wallpaper: " + second)).toBeVisible();
  await gallery.screenshot({ path: info.outputPath("wallpaper-names.png") });
  const before = await writes();
  expect(before).toHaveLength(3);
  const rename = button("Rename wallpaper: " + second);
  await rename.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText(second);
  await expect(dialog.getByRole("textbox")).toHaveValue(name);
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(rename).toBeFocused();
  const remove = button("Remove wallpaper: " + first);
  await remove.click();
  await expect(dialog).toContainText(first);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("target-remove.png") });
  await page.keyboard.press("Escape");
  await expect(remove).toBeFocused();
  await remove.click();
  const confirm = dialog.getByRole("button", {
    name: "Remove wallpaper",
    exact: true,
  });
  await confirm.focus();
  await page.keyboard.down("Enter");
  const next = button("Use wallpaper: " + name);
  await expect(next).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(active).toHaveAttribute("aria-pressed", "true");
  expect(await writes()).toEqual(before);
  await page.reload();
  await expect(next).toBeVisible();
  await expect(active).toHaveAttribute("aria-pressed", "true");
  await expect(gallery.getByRole("listitem")).toHaveCount(2);
  await expect(next.locator("img")).toHaveAttribute(
    "src",
    new RegExp("/" + imported[1]!.id + "$"),
  );
});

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
