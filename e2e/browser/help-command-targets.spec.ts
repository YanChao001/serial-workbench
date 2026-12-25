/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { appConfig as APP_CONFIG } from "./json-fixtures";

for (const native of [true, false]) {
  test(`help links from menu and palette keep draft and open the configured target (${native ? "desktop" : "browser"})`, async ({
    page,
  }) => {
    const t = native ? zhCN : en;
    await page.setViewportSize({ width: native ? 950 : 410, height: 612 });
    if (native)
      await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
    else {
      await seedBrowserSettings(page, { language: "en" });
      await page.addInitScript(() => {
        const urls: string[] = [];
        Reflect.set(window, "helpLinks", urls);
        window.open = (url, target, features) => {
          if (target === "_blank" && features === "noopener,noreferrer")
            urls.push(String(url));
          return null;
        };
      });
    }
    const urls = () =>
      page.evaluate(
        (desktop) =>
          desktop
            ? window.workbenchFixture.openedExternalLinks
            : (Reflect.get(window, "helpLinks") as string[]),
        native,
      );
    await page.goto("./#/");
    const draft = page.locator("textarea.workbench-draft");
    await expect(draft).toBeEditable();
    await draft.fill("working draft");
    const bar = page.locator(".app-title-bar");
    const trigger = bar.getByRole("button", {
      name: t[native ? "title.help" : "title.applicationMenu"],
      exact: true,
    });
    await trigger.press("ArrowDown");
    const menu = page.getByRole("menu");
    await menu
      .getByRole("menuitem", { name: t["title.docs"], exact: true })
      .press("Enter");
    await expect.poll(urls).toEqual([APP_CONFIG.docsUrl]);
    await expect(trigger).toBeFocused();
    await draft.focus();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: t["commands.title"] });
    const search = palette.getByRole("combobox");
    await search.fill(t["title.repo"]);
    await search.press("Enter");
    await expect
      .poll(urls)
      .toEqual([APP_CONFIG.docsUrl, APP_CONFIG.repositoryUrl]);
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("working draft");
    if (native)
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
  });
  test(`window settings from quick actions focus the destination (${native ? "desktop" : "browser"})`, async ({
    page,
  }) => {
    if (native) await seedWorkbenchFixture(page, { language: "en" });
    else await seedBrowserSettings(page, { language: "en" });
    await page.goto("./#/");
    const draft = page.locator("textarea.workbench-draft");
    await expect(draft).toBeEditable();
    await draft.fill("keep");
    const palette = page.getByRole("dialog", { name: en["commands.title"] });
    for (const [label, anchor] of [
      [en["desktop.settingsTitle"], "settings-desktop"],
      [en["desktop.windows"], "settings-windows"],
      [en["settings.importColors"], "settings-color-scheme"],
      [en["desktop.windows"], "settings-windows"],
      [en["settings.exportColors"], "settings-color-scheme"],
      [en["desktop.settingsTitle"], "settings-desktop"],
    ] as const) {
      await page.keyboard.press("Control+k");
      const input = palette.getByRole("combobox");
      await input.fill(label);
      await expect(palette.getByRole("option")).toHaveCount(1);
      await input.press("Enter");
      await expect(palette).toBeHidden();
      const target = page.locator("#" + anchor);
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
    }
  });
}

test("browser help opens update settings without offering native actions", async ({
  page,
}) => {
  await seedBrowserSettings(page, { language: "en" });
  await page.goto("./#/");
  await expect(page.locator("textarea.workbench-draft")).toBeEditable();
  const help = page.locator('button[data-title-menu="help"]');
  await help.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(
    menu.getByRole("menuitem", { name: en["commands.checkUpdates"] }),
  ).toHaveCount(0);
  await expect(
    menu.getByRole("menuitem", { name: en["commands.copyDiagnostics"] }),
  ).toHaveCount(0);
  await menu
    .getByRole("menuitem", { name: en["updates.title"], exact: true })
    .press("Enter");
  const target = page.locator("#settings-updates-check");
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport();
  await expect(page.getByTestId("check-updates")).toHaveCount(0);
  await expect(
    target.getByRole("link", { name: en["updates.releases"] }),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: en["commands.title"] });
  const input = palette.getByRole("combobox");
  await input.fill(en["updates.check"]);
  await expect(palette.getByRole("option")).toHaveText([en["updates.title"]]);
  await input.press("Enter");
  await expect(palette).toBeHidden();
  await expect(target).toBeFocused();
});

test("failed help opens offer the exact public URL and copy only on demand", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 380, height: 560 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "light",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const draft = page.locator("textarea.workbench-draft");
  await expect(draft).toBeEditable();
  await draft.fill("preserve");
  await page.evaluate(() => {
    const native = Reflect.get(window, "__TAURI_INTERNALS__") as {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
    };
    const invoke = native.invoke.bind(native);
    native.invoke = async (command, args) => {
      if (command === "plugin:opener|open_url")
        throw new Error("internal opener detail");
      return invoke(command, args);
    };
  });
  await page.keyboard.press("Control+k");
  const input = page
    .getByRole("dialog", { name: en["commands.title"] })
    .getByRole("combobox");
  await input.fill(en["title.docs"]);
  await input.press("Enter");
  await expect(draft).toBeFocused();
  const toast = page
    .locator(".cn-toast")
    .filter({ hasText: en["common.openFailed"] });
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText(APP_CONFIG.docsUrl);
  await expect(page.getByText(/internal opener detail/)).toHaveCount(0);
  const copies = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo);
  expect(await copies()).toEqual([]);
  await toast.screenshot({ path: info.outputPath("help-link-failed.png") });
  const copy = toast.getByRole("button");
  await copy.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(copies).toEqual([APP_CONFIG.docsUrl]);
  await expect(
    page.getByText(en["common.copied"], { exact: true }),
  ).toBeVisible();
  await expect(draft).toHaveValue("preserve");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
