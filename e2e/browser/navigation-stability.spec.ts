import { seedBrowserSettings } from "./browser-settings.fixture";
/// <reference lib="dom" />
import { expect, test } from "@playwright/test";

test("the workbench displays startup status before its application script loads", async ({
  page,
}) => {
  let releaseScript: (() => void) | undefined;
  const scriptAllowed = new Promise<void>((resolve) => {
    releaseScript = resolve;
  });
  await page.route("**/assets/index-*.js", async (route) => {
    await scriptAllowed;
    await route.continue();
  });
  const status = page.getByRole("status").filter({ hasText: "Starting…" });
  try {
    await page.goto("./", { waitUntil: "commit" });
    await expect(status).toBeVisible();
    await expect(page.getByTestId("serial-workbench-shell")).toHaveCount(0);
  } finally {
    releaseScript?.();
  }
  await expect(page.getByTestId("serial-workbench-shell")).toBeVisible();
  await expect(status).toHaveCount(0);
});

test("reselecting settings preserves its controls and keyboard navigation keeps focus", async ({
  page,
}) => {
  await seedBrowserSettings(page);
  await page.goto("./#/settings");
  const theme = page.locator("#settings-theme");
  const original = (await theme.elementHandle())!;
  const sidebar = page.locator("#app-sidebar-navigation");
  const settings = page
    .locator(".app-sidebar-tools")
    .getByRole("link", { name: "Settings", exact: true });
  for (let repeat = 0; repeat < 3; repeat++) {
    await settings.click();
    expect(
      await theme.evaluate((element, node) => element === node, original),
    ).toBe(true);
    await settings.press("Enter");
    expect(
      await theme.evaluate((element, node) => element === node, original),
    ).toBe(true);
  }
  await sidebar.locator('a[href="#/"]').focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#\/$/);
  await expect(sidebar.locator('a[href="#/"]')).toBeFocused();
  await expect(sidebar.locator('a[href="#/"]')).toHaveAttribute(
    "aria-current",
    "page",
  );
  expect(await original.evaluate((element) => element.isConnected)).toBe(true);
  await expect(theme).toBeHidden();
  await sidebar.locator('a[href="#/"]').click();
  await expect(page.getByTestId("serial-workbench-shell")).toBeAttached();
  await expect(page.locator("main")).toBeVisible();
  await original.dispose();
});
