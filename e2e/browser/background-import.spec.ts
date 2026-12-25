/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedBrowserSettings } from "./browser-settings.fixture";
import {
  chooseFixtureMedia,
  colorMedia,
  seedMediaFixture,
} from "./media.fixture";

test("browser preview preserves wallpaper controls and reports that native media is unavailable", async ({
  page,
}) => {
  await seedBrowserSettings(page);
  await page.goto("./#/settings");
  await expect(
    page.getByRole("button", { name: "Add wallpapers", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByText(
      "Media backgrounds are not connected yet. Your selection is preserved.",
      { exact: true },
    ),
  ).toBeVisible();
  // The only file picker in browser preview belongs to portable colors.
  await expect(page.locator('input[type="file"]')).toHaveCount(1);
  const choosing = page.waitForEvent("filechooser");
  await page
    .getByRole("button", { name: "Import colors", exact: true })
    .click();
  const chooser = await choosing;
  expect(await chooser.element().getAttribute("accept")).toBe(
    ".json,application/json",
  );
  await chooser.setFiles([]);
  await expect(page.locator("img[data-bundled-wallpaper]")).toBeVisible();
});

test("a native media selection stores references and renders the resolved image across a reload", async ({
  page,
}, testInfo) => {
  await seedMediaFixture(page);
  await page.goto("./#/settings");
  const reference = await chooseFixtureMedia(
    page,
    await colorMedia(page, "sky.png", "#94bddc"),
  );
  const image = page.locator("[data-custom-background]");
  await expect(image).toBeVisible();
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.naturalWidth))
    .toBe(320);
  await expect(
    page.getByRole("button", { name: "Use wallpaper: sky.png", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.settingsWrites.at(-1)?.background,
      ),
    )
    .toEqual({ kind: "media", reference, fit: "cover" });
  await page
    .getByRole("radio", { name: "Show full image", exact: true })
    .click();
  await expect(image).toHaveCSS("object-fit", "contain");
  await page.reload();
  await expect(image).toHaveCSS("object-fit", "contain");
  await expect(
    page.getByRole("button", { name: "Use wallpaper: sky.png", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const snapshot = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("workbench-native-fixture")!),
  );
  expect(snapshot.client.state.gallery).toEqual([
    { name: "sky.png", reference },
  ]);
  expect(snapshot.settings.document.value.background).toEqual({
    kind: "media",
    reference,
    fit: "contain",
  });
  expect(JSON.stringify(snapshot.settings)).not.toMatch(
    /data:image|blob:|__fixture-media/,
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
  await page.screenshot({ path: testInfo.outputPath("native-image.png") });
});

test("a late gallery save keeps the newer background and waits for explicit activation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 640 });
  await seedMediaFixture(page, { theme: "dark" });
  await page.goto("./#/settings");
  const add = page.getByRole("button", { name: "Add wallpapers", exact: true });
  await expect(add).toBeEnabled();
  await page.evaluate(() => {
    window.workbenchFixture.holdNextClientSave = true;
  });
  const reference = await chooseFixtureMedia(
    page,
    await colorMedia(page, "delayed.png", "#426b84"),
  );
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseClientSave),
    )
    .toBe(true);
  const gallery = page.getByRole("region", { name: "My wallpapers" });
  await expect(add).toBeFocused();
  await expect(add).toBeDisabled();
  await expect(gallery.getByRole("status")).toContainText("Adding wallpaper");
  await gallery.screenshot({ path: info.outputPath("import-wait.png") });
  await page
    .locator('label:has(input[name="background-skin"][value="plain"])')
    .click();
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map((value) => value.background),
    );
  const plain = { kind: "preset", value: "plain" };
  await expect.poll(writes).toEqual([plain]);
  await page.evaluate(() => window.workbenchFixture.releaseClientSave?.());
  const choice = page.getByRole("button", {
    name: "Use wallpaper: delayed.png",
  });
  await expect(choice).toBeEnabled();
  await gallery.screenshot({ path: info.outputPath("import-late.png") });
  expect(await writes()).toEqual([plain]);
  await expect(choice).toHaveAttribute("aria-pressed", "false");
  await expect(gallery.getByRole("status")).toContainText("background");
  await choice.click();
  await expect
    .poll(writes)
    .toEqual([plain, { kind: "media", reference, fit: "cover" }]);
  await expect(gallery.getByRole("status")).toHaveCount(0);
});

test("failed wallpaper save retries the selected resource without reopening the chooser", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 580 });
  await seedMediaFixture(page, { language: "zh", theme: "light" });
  await page.goto("./#/settings");
  await page.evaluate(() => {
    window.workbenchFixture.clientStateMaxBytes = 1;
  });
  const reference = await chooseFixtureMedia(
    page,
    await colorMedia(page, "sky.png", "#7297c1"),
  );
  const gallery = page.getByRole("region", { name: "我的壁纸" });
  await expect(gallery.getByRole("alert")).toBeVisible();
  await gallery.screenshot({ path: info.outputPath("import-retry.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites),
  ).toEqual([]);
  await page.evaluate(() => {
    delete window.workbenchFixture.clientStateMaxBytes;
  });
  await gallery.getByRole("button", { name: "重试", exact: true }).click();
  await expect(gallery.getByRole("alert")).toHaveCount(0);
  await expect(
    gallery.getByRole("button", { name: "使用壁纸：sky.png" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => window.workbenchFixture.selectedMedia),
  ).toEqual([reference]);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map((value) => value.background),
      ),
    )
    .toEqual([{ kind: "media", reference, fit: "cover" }]);
});

test("choosing the active wallpaper again does not write settings", async ({
  page,
}) => {
  await seedMediaFixture(page);
  await page.goto("./#/settings");
  await chooseFixtureMedia(
    page,
    await colorMedia(page, "active.png", "#7297c1"),
  );
  const choice = page.getByRole("button", {
    name: "Use wallpaper: active.png",
  });
  await expect(choice).toHaveAttribute("aria-pressed", "true");
  await choice.click();
  await choice.press("Enter");
  await page.getByRole("radio", { name: "Show full image" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.settingsWrites.at(-1)?.background,
      ),
    )
    .toMatchObject({ fit: "contain" });
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.length),
  ).toBe(2);
});

test("a full wallpaper gallery blocks the chooser before registration and recovers after removal", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 760, height: 580 });
  await seedMediaFixture(page, { theme: "dark" });
  await page.goto("./#/settings");
  const gallery = page.getByRole("region", { name: "My wallpapers" });
  const file = await colorMedia(page, "card.png", "#426b84");
  for (let index = 1; index <= 24; index++) {
    await chooseFixtureMedia(page, { ...file, name: `card-${index}.png` });
    await expect(
      gallery.getByRole("button", {
        name: `Use wallpaper: card-${index}.png`,
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
  }
  await expect(gallery.getByText("24 / 24")).toBeVisible();
  await expect(gallery.getByRole("status")).toContainText("Library full");
  const add = gallery.getByRole("button", { name: "Add wallpapers" });
  await expect(add).toBeDisabled();
  await expect(add).toHaveAccessibleDescription(/Library full/);
  await add.press("Enter");
  await add.press("Space");
  await expect(add).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.selectedMedia.length),
  ).toBe(24);
  await expect(gallery.getByRole("listitem")).toHaveCount(24);
  await expect(
    gallery.getByRole("button", { name: "Use wallpaper: card-24.png" }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.length),
  ).toBe(24);
  await gallery
    .getByRole("heading")
    .evaluate((heading) => heading.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: info.outputPath("import-full.png") });
  await gallery
    .getByRole("button", { name: "Remove wallpaper: card-1.png", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove wallpaper", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(gallery.getByText("23 / 24")).toBeVisible();
  await expect(add).toBeEnabled();
  await expect(gallery.getByText(/Library full/)).toHaveCount(0);
  await chooseFixtureMedia(page, file);
  await expect(
    gallery.getByRole("button", { name: "Use wallpaper: card.png" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(gallery.getByRole("listitem")).toHaveCount(24);
});
