/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

for (const entry of ["palette", "menu", "compact"] as const) {
  test(`read both license lists and return to ${entry}`, async ({
    page,
  }, info) => {
    const t = entry === "menu" ? zhCN : en;
    const language = entry === "menu" ? "zh" : "en";
    const native = entry === "menu";
    await page.setViewportSize({
      width: native ? 1024 : entry === "palette" ? 390 : 320,
      height: native ? 700 : 480,
    });
    if (native) await seedWorkbenchFixture(page, { language, theme: "dark" });
    else await seedBrowserSettings(page, { language });
    await page.goto("./#/");
    const draft = page.locator("textarea.workbench-draft");
    await expect(draft).toBeEditable();
    await draft.fill("preserve selection");
    await draft.evaluate((el: HTMLTextAreaElement) =>
      el.setSelectionRange(2, 7),
    );
    const trigger =
      entry === "palette"
        ? draft
        : page.locator(
            `button[data-title-menu="${entry === "menu" ? "help" : "compact"}"]`,
          );
    if (entry === "palette") {
      await page.keyboard.press("Control+k");
      const input = page.getByRole("combobox", { name: t["commands.title"] });
      await input.fill(t["title.about"]);
      await input.press("Enter");
    } else {
      await trigger.press("ArrowDown");
      await page
        .getByRole("menuitem", { name: t["title.about"], exact: true })
        .press("Enter");
    }
    const about = page.getByRole("dialog", { name: t["title.about"] });
    await expect(about).toBeVisible();
    const notices = about.getByRole("button", {
      name: t["licenses.notices"],
      exact: true,
    });
    const frontend = about.getByRole("button", {
      name: t["licenses.open"],
      exact: true,
    });
    await page.screenshot({
      path: info.outputPath("about-initial-" + entry + ".png"),
    });
    await notices.press("Enter");
    const files = about.getByRole("region", { name: t["licenses.notices"] });
    await expect(files.locator("summary")).toHaveCount(8);
    const first = files.locator("summary").first();
    await first.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(files.locator("pre").first()).toBeVisible();
    await frontend.press("Enter");
    const search = about.getByRole("searchbox");
    await expect(search).toBeFocused();
    await search.fill("@xterm/xterm");
    await expect
      .poll(() => search.evaluate((el) => el.getBoundingClientRect().height))
      .toBeGreaterThanOrEqual(26);
    const licenses = about.getByRole("region", { name: t["licenses.open"] });
    await expect(licenses.locator("summary")).toHaveCount(1);
    await licenses.locator("summary").press("Enter");
    await expect(licenses.locator("pre")).toBeVisible();
    await page.screenshot({
      path: info.outputPath("about-both-" + entry + ".png"),
    });
    await expect(notices).toHaveAttribute("aria-expanded", "false");
    await expect(frontend).toHaveAttribute("aria-expanded", "true");
    await expect(about.getByRole("region")).toHaveCount(1);
    const footer = about.locator('[data-slot="dialog-footer"] button');
    await expect(footer).toBeInViewport({ ratio: 1 });
    await expect(notices).toBeInViewport({ ratio: 1 });
    expect(
      await about.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await notices.press("Enter");
    await expect(files.locator("details[open]")).toHaveCount(1);
    await expect(notices).toBeFocused();
    await frontend.press("Enter");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("@xterm/xterm");
    await expect(licenses.locator("details[open]")).toHaveCount(1);
    for (const flags of [{ isComposing: true }, { repeat: true }]) {
      await search.dispatchEvent("keydown", { key: "Escape", ...flags });
      await expect(search).toHaveValue("@xterm/xterm");
    }
    await page.keyboard.down("Escape");
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(licenses.locator("summary")).toHaveCount(12);
    await frontend.press("Enter");
    await expect(about.getByRole("region")).toHaveCount(0);
    await expect(frontend).toBeFocused();
    for (const flags of [{ isComposing: true }, { repeat: true }]) {
      await frontend.dispatchEvent("keydown", { key: "Escape", ...flags });
      await expect(about).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(about).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("preserve selection");
    if (entry === "palette")
      expect(
        await draft.evaluate((el: HTMLTextAreaElement) => [
          el.selectionStart,
          el.selectionEnd,
        ]),
      ).toEqual([2, 7]);
    if (native)
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
  });
}

test("slow inventory stays local while switching source and changing menu width", async ({
  page,
}) => {
  await seedBrowserSettings(page, { language: "en" });
  await page.setViewportSize({ width: 900, height: 670 });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reads = 0;
  await page.route("**/third-party/frontend-licenses.json", async (route) => {
    reads++;
    await gate;
    await route.continue();
  });
  await page.goto("./#/");
  await expect(page.locator("textarea.workbench-draft")).toBeEditable();
  const menu = page.locator('button[data-title-menu="help"]');
  await menu.click();
  await page
    .getByRole("menuitem", { name: en["title.about"], exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: en["title.about"] });
  const list = dialog.getByRole("button", {
    name: en["licenses.open"],
    exact: true,
  });
  const notices = dialog.getByRole("button", {
    name: en["licenses.notices"],
    exact: true,
  });
  await expect(list).toBeVisible();
  expect(reads).toBe(0);
  await list.click();
  await expect.poll(() => reads).toBe(1);
  await dialog.getByRole("searchbox").fill("@xterm/xterm");
  await notices.click();
  const first = dialog.getByRole("region").locator("summary").first();
  await first.focus();
  release();
  await expect(
    dialog.locator("summary").filter({ hasText: "@xterm/xterm" }),
  ).toHaveCount(1);
  await expect(first).toBeFocused();
  await list.click();
  await expect(dialog.getByRole("searchbox")).toHaveValue("@xterm/xterm");
  await expect(dialog.getByRole("region").locator("summary")).toHaveCount(1);
  expect(reads).toBe(1);
  await page.setViewportSize({ width: 400, height: 500 });
  await dialog.locator('[data-slot="dialog-footer"] button').click();
  await expect(page.locator('button[data-title-menu="compact"]')).toBeFocused();
});
