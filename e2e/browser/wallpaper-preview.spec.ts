/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import {
  chooseFixtureMedia,
  colorMedia,
  seedMediaFixture,
} from "./media.fixture";

test("wallpaper decode failure releases the ticket and retry restores the active image without writing settings", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 640 });
  await seedMediaFixture(page, { theme: "dark" });
  await page.goto("./#/settings");
  const image = await colorMedia(page, "sky.png", "#7297c1");
  const reference = await chooseFixtureMedia(page, {
    ...image,
    buffer: image.buffer.subarray(0, 6),
  });
  const gallery = page.getByRole("region", { name: "My wallpapers" });
  await expect(gallery.getByText("sky.png", { exact: true })).toBeVisible();
  const retry = gallery.getByRole("button", { name: "Retry preview: sky.png" });
  await expect(retry).toBeVisible();
  await gallery.screenshot({ path: info.outputPath("preview-broken.png") });
  await expect(page.locator("[data-custom-background]")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.releasedMedia))
    .toEqual(["media-ticket-1"]);
  await page.route(`**/__fixture-media/${reference.id}`, (route) =>
    route.fulfill({ body: image.buffer, contentType: image.mimeType }),
  );
  await retry.press("Enter");
  const active = gallery.getByRole("button", {
    name: "Use wallpaper: sky.png",
  });
  await expect(active).toBeFocused();
  await expect(active).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      page
        .locator("[data-custom-background]")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(320);
  await gallery.screenshot({ path: info.outputPath("preview-restored.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.length),
  ).toBe(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.resolvedMedia),
  ).toEqual([reference, reference]);
});

test("an inaccessible wallpaper in the gallery can be retried without applying it", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 620 });
  await seedMediaFixture(page, { theme: "light", language: "zh" });
  await page.goto("./#/settings");
  const reference = await chooseFixtureMedia(
    page,
    await colorMedia(page, "云图.png", "#448899"),
  );
  await expect(
    page.getByRole("button", { name: "使用壁纸：云图.png" }),
  ).toHaveAttribute("aria-pressed", "true");
  const resource = await page.evaluate((id) => {
    const resources = window.workbenchFixture.mediaResources;
    const saved = resources[id]!;
    delete resources[id];
    return saved;
  }, reference.id);
  await page.locator('.skin-gallery label:has(input[value="plain"])').click();
  const retry = page.getByRole("button", { name: "重试预览：云图.png" });
  await expect(retry).toBeVisible();
  await retry.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("preview-missing.png") });
  await page.evaluate((saved) => {
    window.workbenchFixture.mediaResources[saved.reference.id] = saved;
  }, resource);
  await retry.click();
  const choice = page.getByRole("button", { name: "使用壁纸：云图.png" });
  await expect(choice.locator("img")).toBeVisible();
  await expect(choice).toHaveAttribute("aria-pressed", "false");
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.length),
  ).toBe(2);
  await expect(page.locator("[data-custom-background]")).toHaveCount(0);
});

test("a wallpaper removed from the gallery can still recover as the current background", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await seedMediaFixture(page, { theme: "light" });
  await page.goto("./#/settings");
  const image = await colorMedia(page, "removed.png", "#96b3c3");
  const reference = await chooseFixtureMedia(page, image);
  const gallery = page.getByRole("region", { name: "My wallpapers" });
  const background = page.locator("[data-custom-background]");
  await expect(background).toBeVisible();
  await gallery
    .getByRole("button", { name: "Remove wallpaper: removed.png" })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove wallpaper", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(gallery.getByRole("listitem")).toHaveCount(0);
  const url = `**/__fixture-media/${reference.id}`;
  await page.route(url, (route) => route.abort());
  await page.reload();
  const retry = gallery.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await gallery.screenshot({ path: info.outputPath("preview-removed.png") });
  await page.route(url, (route) =>
    route.fulfill({ body: image.buffer, contentType: image.mimeType }),
  );
  await retry.click();
  await expect(gallery.getByRole("heading")).toBeFocused();
  await expect
    .poll(() =>
      background.evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(320);
  await expect(gallery.getByRole("listitem")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites),
  ).toEqual([]);
});
