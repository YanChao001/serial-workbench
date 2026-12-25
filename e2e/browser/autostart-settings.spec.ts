/// <reference lib="dom" />
import { test, expect, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

const writes = (page: Page) =>
  page.evaluate(() => window.workbenchFixture.autostartWrites);
const reads = (page: Page) =>
  page.evaluate(() => window.workbenchFixture.autostartReads);

test("autostart keeps keyboard focus and trusts the system response without reloading other desktop settings", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", currentPage: "settings" });
  await page.goto("./#/settings");
  const launch = page.locator("#settings-autostart").getByRole("switch");
  const tray = page.locator("#settings-background").getByRole("switch");
  await expect(launch).toBeEnabled();
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.writeAutostart = async (value) => {
      await new Promise<void>((resolve) => {
        f.releaseAutostart = resolve;
      });
      return value;
    };
  });
  await launch.focus();
  await page.keyboard.down("Enter");
  await expect.poll(() => writes(page)).toEqual([true]);
  await expect(launch).toBeDisabled();
  await expect(launch).toBeFocused({ timeout: 1800 });
  await expect(launch).toHaveAttribute("aria-busy", "true");
  await expect(tray).toBeEnabled();
  await page.keyboard.down("Enter");
  await page.evaluate(() => window.workbenchFixture.releaseAutostart?.());
  await expect(launch).toBeChecked();
  await expect(launch).toBeEnabled();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(launch).toBeFocused();
  expect(await reads(page)).toBe(1);
  expect(await writes(page)).toEqual([true]);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites),
  ).toEqual([]);
});

for (const language of ["en", "zh"] as const) {
  test(`autostart failure leaves tray settings usable and retries only the read in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: language === "zh" ? 420 : 920,
      height: 590,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "light" : "dark",
      motion: "reduced",
    });
    await page.goto("./#/");
    await page.evaluate(() => {
      window.workbenchFixture.readAutostart = async () => {
        throw { code: "AUTOSTART_ERROR" };
      };
      location.hash = "#/settings?section=autostart";
    });
    const row = page.locator("#settings-autostart");
    await expect.poll(() => reads(page)).toBe(1);
    await row.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.screenshot({
      path: info.outputPath("login-error-" + language + ".png"),
    });
    const tray = page.locator("#settings-background").getByRole("switch");
    await expect(tray).toBeEnabled({ timeout: 1800 });
    await expect(row.getByRole("alert")).toBeVisible();
    const retry = row.getByRole("button", {
      name: language === "zh" ? "重试" : "Retry",
    });
    await page.evaluate(() => {
      window.workbenchFixture.readAutostart = async () => true;
    });
    await retry.press("Enter");
    const launch = row.getByRole("switch");
    await expect(launch).toBeChecked();
    await expect(launch).toBeFocused();
    await expect(row.getByRole("alert")).toHaveCount(0);
    expect(await reads(page)).toBe(2);
    expect(await writes(page)).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.settingsWrites),
    ).toEqual([]);
  });
}
test("autostart unlocks after a pending write settles on a hidden settings page", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    language: "en",
    motion: "reduced",
  });
  await page.goto("./#/settings");
  const launch = page.locator("#settings-autostart").getByRole("switch");
  await expect(launch).toBeEnabled();
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.writeAutostart = async (value) => {
      await new Promise<void>((resolve) => {
        f.releaseAutostart = resolve;
      });
      f.readAutostart = async () => value;
      return value;
    };
  });
  await launch.press("Enter");
  await expect.poll(() => writes(page)).toEqual([true]);
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(
    page.getByRole("button", { name: "Open Virtual serial", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseAutostart?.());
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(launch).toBeChecked();
  await expect(launch).toBeEnabled({ timeout: 1800 });
  expect(await writes(page)).toEqual([true]);
});

test("autostart transfers focus to read recovery after both change and verification fail", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { currentPage: "settings", language: "en" });
  await page.goto("./#/settings");
  const row = page.locator("#settings-autostart");
  const launch = row.getByRole("switch");
  await expect(launch).toBeEnabled();
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.writeAutostart = async () => {
      throw { code: "AUTOSTART_ERROR" };
    };
    f.readAutostart = async () => {
      throw { code: "AUTOSTART_ERROR" };
    };
  });
  await launch.press("Enter");
  const retry = row.getByRole("button", { name: "Retry" });
  await expect(retry).toBeVisible();
  await expect(retry).toBeFocused({ timeout: 1800 });
  await page.evaluate(() => {
    window.workbenchFixture.readAutostart = async () => false;
  });
  await retry.press("Enter");
  await expect(launch).toBeFocused();
  await expect(launch).not.toBeChecked();
  expect(await writes(page)).toEqual([true]);
});

test("autostart unsupported build explains the disabled switch without probing the OS", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    autostartSupported: false,
    currentPage: "settings",
    language: "en",
    motion: "reduced",
  });
  await page.goto("./#/settings");
  const row = page.locator("#settings-autostart");
  await expect(
    page.locator("#settings-background").getByRole("switch"),
  ).toBeEnabled();
  await row.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: info.outputPath("login-unsupported.png") });
  const launch = row.getByRole("switch");
  await expect(launch).toBeDisabled();
  await expect(launch).toHaveAccessibleDescription(/unavailable/i, {
    timeout: 1800,
  });
  expect(await reads(page)).toBe(0);
  expect(await writes(page)).toEqual([]);
});
