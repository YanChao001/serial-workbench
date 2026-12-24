/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

test("fullscreen offers one exit in quick actions and both shortcuts still work", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 540 });
  await seedBrowserSettings(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", {
    name: en["workbench.draft"],
    exact: true,
  });
  await draft.fill("KEEP");
  const shell = page.locator(".app-shell");
  await draft.press("F11");
  await expect(shell).toHaveClass(/app-shell-immersive/);
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: en["commands.title"] });
  const input = dialog.getByRole("combobox");
  await input.fill(en["title.exitFullscreen"]);
  const choices = dialog.getByRole("option");
  await expect(choices.first()).toContainText(en["title.exitFullscreen"]);
  await page.screenshot({ path: info.outputPath("fullscreen-actions.png") });
  await expect(choices).toHaveCount(1);
  await expect(choices).toContainText("F11");
  await input.press("Enter");
  await expect(shell).not.toHaveClass(/app-shell-immersive/);
  await expect(draft).toBeFocused();
  await draft.press("F11");
  await expect(shell).toHaveClass(/app-shell-immersive/);
  await draft.press("F1");
  const help = page.getByRole("dialog", { name: en["commands.shortcuts"] });
  const search = help.getByRole("searchbox");
  await search.fill(en["title.exitFullscreen"]);
  await expect(help.getByText("F11", { exact: true })).toBeVisible();
  await expect(help.getByText("Escape", { exact: true })).toBeVisible();
  await search.press("Escape");
  await expect(help).toBeHidden();
  await expect(shell).toHaveClass(/app-shell-immersive/);
  await expect(draft).toBeFocused();
  await draft.press("Escape");
  await expect(shell).not.toHaveClass(/app-shell-immersive/);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP");
});

for (const maximized of [true, false]) {
  test(`native maximize and restore agree across title and palette without resize (initial ${maximized})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1000, height: 590 });
    await seedWorkbenchFixture(page, {
      language: "zh",
      theme: "dark",
      maximized,
    });
    await page.goto("./#/");
    const draft = page.locator("textarea.workbench-draft");
    await draft.fill("KEEP");
    const bar = page.locator(".app-title-bar");
    const maximize = bar.getByRole("button", {
      name: zhCN["title.maximize"],
      exact: true,
    });
    const restore = bar.getByRole("button", {
      name: zhCN["title.restore"],
      exact: true,
    });
    if (!maximized) await maximize.click();
    await expect(restore).toBeVisible();
    await draft.press("Control+k");
    const dialog = page.getByRole("dialog", { name: zhCN["commands.title"] });
    const input = dialog.getByRole("combobox");
    await input.fill(zhCN["title.restore"]);
    await page.screenshot({ path: info.outputPath("maximize-actions.png") });
    await expect(dialog.getByRole("option")).toHaveText([
      zhCN["title.restore"],
    ]);
    await input.press("Enter");
    await expect(maximize).toBeVisible();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => window.workbenchFixture.maximizeCalls),
    ).toBe(maximized ? 1 : 2);
  });
}
