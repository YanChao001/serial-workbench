/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { mockNotifications } from "./notifications.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

for (const language of ["en", "zh"] as const) {
  const zh = language === "zh";
  const t = zh ? zhCN : en;
  test(`notification retries show only the latest result (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: zh ? 390 : 880, height: 635 });
    await seedWorkbenchFixture(page, {
      language,
      currentPage: "settings",
      motion: "reduced",
      theme: zh ? "light" : "dark",
    });
    const probe = await mockNotifications(page, true, 2);
    await page.goto("./#/settings?focus=notifications");
    const row = page.locator("#settings-notifications");
    const button = row.getByRole("button", {
      name: t["desktop.testNotification"],
    });
    const toasts = page.locator("[data-sonner-toast]");
    const error = page.locator('[data-sonner-toast][data-type="error"]');
    await expect(row).toBeFocused();
    await button.press("Enter");
    await expect(error).toContainText(t["desktop.notificationFailed"]);
    await button.press("Space");
    await expect(button).toBeEnabled();
    await page.screenshot({
      path: info.outputPath("failure-" + language + ".png"),
    });
    await expect(toasts).toHaveCount(1);
    await expect(error).toContainText(t["desktop.notificationFailed"]);
    await expect(error).not.toContainText("private test detail");
    expect(await probe()).toEqual({ requests: 0, sent: [] });
    await button.press("Enter");
    await expect(
      toasts.filter({ hasText: t["desktop.notificationRequested"] }),
    ).toBeVisible();
    await page.screenshot({
      path: info.outputPath("retry-" + language + ".png"),
    });
    await expect(toasts).toHaveCount(1);
    await expect(error).toHaveCount(0);
    await expect(button).toBeFocused();
    expect(await probe()).toEqual({
      requests: 0,
      sent: [
        {
          title: t["shell.title"],
          body: t["desktop.testNotificationBody"],
          sound: "Default",
        },
      ],
    });
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.settingsWrites,
        window.workbenchFixture.sentBytes,
      ]),
    ).toEqual([[], []]);
  });

  test(`desktop notification self-check fits beside window actions at large font size in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 620 });
    await seedWorkbenchFixture(page, {
      language,
      currentPage: "settings",
      theme: language === "en" ? "dark" : "light",
      motion: "reduced",
      sharedSettings: { fontSize: "lg" },
    });
    const probe = await mockNotifications(page, "delayed");
    await page.goto("./#/settings?focus=notifications");
    const row = page.locator("#settings-notifications");
    const send = row.getByRole("button", {
      name: t["desktop.testNotification"],
      exact: true,
    });
    await expect(row).toBeFocused();
    await expect(page).toHaveURL(/#\/settings\?focus=notifications$/);
    const checkFit = async () => {
      const overflow = await page
        .locator("#settings-notifications, #settings-windows")
        .evaluateAll((rows) =>
          rows.flatMap((row) => {
            const bounds = row.getBoundingClientRect();
            return Array.from(
              row.querySelectorAll(".settings-row-control button"),
              (button) => {
                const b = button.getBoundingClientRect();
                return Math.max(
                  0,
                  b.right - bounds.right,
                  bounds.left - b.left,
                  button.scrollWidth - button.clientWidth,
                );
              },
            );
          }),
        );
      expect(overflow).toHaveLength(3);
      expect(Math.max(...overflow)).toBeLessThanOrEqual(1);
    };
    await page.screenshot({
      path: info.outputPath("self-check-" + language + ".png"),
    });
    await checkFit();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(send).toBeFocused();
    await page.keyboard.down("Enter");
    await expect.poll(probe).toEqual({ requests: 1, sent: [] });
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const pending = row.getByRole("button", {
      name: t["desktop.notificationPending"],
    });
    await expect(pending).toBeFocused();
    await expect(pending).toBeDisabled();
    await page.screenshot({
      path: info.outputPath("waiting-" + language + ".png"),
    });
    await checkFit();
    await page.evaluate(() =>
      window.dispatchEvent(new Event("grant-test-notification")),
    );
    await expect(send).toBeFocused();
    await expect.poll(probe).toEqual({
      requests: 1,
      sent: [
        {
          title: t["shell.title"],
          body: t["desktop.testNotificationBody"],
          sound: "Default",
        },
      ],
    });
    expect(await calls(page)).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.recoverMainRequests),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

async function delayWindow(page: Page, action = "open_other_window") {
  const gate = await page.evaluateHandle((id) => {
    const native = Reflect.get(window, "__TAURI_INTERNALS__") as {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
    };
    const invoke = native.invoke.bind(native);
    let release!: (failed: boolean) => void;
    const waiting = new Promise<boolean>((resolve) => {
      release = resolve;
    });
    let pending = true;
    native.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === id && pending) {
        const failed = await waiting;
        pending = false;
        if (failed)
          throw {
            code: "WINDOW_ERROR",
            message: "Window unavailable",
            retryable: true,
          };
      }
      return result;
    };
    return { release };
  }, action);
  return (failed = false) =>
    gate.evaluate((g, error) => g.release(error), failed);
}

const calls = (page: Page) =>
  page.evaluate(() => window.workbenchFixture.otherWindowRequests.length);
for (const first of ["settings", "title"] as const) {
  test(`window requests share pending state starting in ${first}`, async ({
    page,
  }, info) => {
    const language = first === "settings" ? "en" : "zh";
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({
      width: language === "en" ? 1040 : 440,
      height: 620,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      sidebarCollapsed: true,
      shortcutOverrides: {
        "open-window": { key: "F7", shift: true, primary: true, alt: false },
      },
    });
    await page.goto("./#/settings?section=windows");
    const settings = page.getByTestId("open-secondary-window");
    const title = page
      .locator(".app-title-bar")
      .getByRole("button", { name: t["commands.openWindow"], exact: true });
    await expect(settings).toBeEnabled();
    await settings.scrollIntoViewIfNeeded();
    const release = await delayWindow(page);
    const trigger = first === "settings" ? settings : title;
    const other = first === "settings" ? title : settings;
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => calls(page)).toBe(1);
    await page.screenshot({ path: info.outputPath("window-wait.png") });
    await expect(trigger).toBeFocused();
    await expect(
      page.getByRole("switch", { name: t["desktop.autostart"] }),
    ).toBeEnabled();
    await other.press("Enter");
    await page.keyboard.press("Control+Shift+F7");
    expect(await calls(page)).toBe(1);
    await expect(trigger).toHaveAttribute("aria-busy", "true");
    await expect(other).toHaveAttribute("aria-disabled", "true");
    await expect(other).toBeFocused();
    await release();
    await expect(trigger).toHaveAttribute("aria-busy", "false");
    await expect(other).toBeFocused();
    await other.press("Enter");
    await expect.poll(() => calls(page)).toBe(2);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("one held Enter opens only once and leaves unrelated settings available", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/settings?section=windows");
  const open = page.getByTestId("open-secondary-window");
  await expect(open).toBeEnabled();
  await open.focus();
  await page.keyboard.down("Enter");
  await expect.poll(() => calls(page)).toBe(1);
  await expect(open).toBeEnabled();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await calls(page)).toBe(1);
  await expect(open).toBeFocused();
});

test("moving the main window reports one failure and allows retry from quick actions", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "light",
    sidebarCollapsed: true,
  });
  await page.goto("./#/settings?section=windows");
  const row = page.locator("#settings-windows");
  const label = en["commands.recoverMainWindow"];
  const recover = row.getByRole("button", { name: label, exact: true });
  await expect(recover).toBeEnabled();
  await recover.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("window-narrow.png") });
  const release = await delayWindow(page, "recover_main_window");
  const recoveries = () =>
    page.evaluate(() => window.workbenchFixture.recoverMainRequests.length);
  await recover.click();
  await expect.poll(recoveries).toBe(1);
  await expect(page.getByTestId("open-secondary-window")).toBeEnabled();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: en["commands.title"] });
  const search = dialog.getByRole("combobox");
  await search.fill(label);
  const option = dialog.getByRole("option").filter({ hasText: label });
  await expect(option).toHaveAttribute("aria-disabled", "true");
  await search.press("Enter");
  await expect(search).toBeFocused();
  expect(await recoveries()).toBe(1);
  await release(true);
  await expect(option).not.toHaveAttribute("aria-disabled", "true");
  await expect(
    page.getByText(en["errors.WINDOW_ERROR"], { exact: true }),
  ).toHaveCount(1);
  await expect(option).toHaveAttribute("aria-selected", "true");
  await page.screenshot({ path: info.outputPath("window-failure.png") });
  await search.press("Enter");
  await expect.poll(recoveries).toBe(2);
  await expect(dialog).toBeHidden();
  expect(await calls(page)).toBe(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await row
      .locator(".settings-row-control")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
});
