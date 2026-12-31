/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { auditAccessibility } from "./accessibility";
import { withComposition } from "./keyboard";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

const chord = { key: "F7", primary: true, alt: false, shift: true };
async function openShortcuts(
  page: Page,
  language: "en" | "zh" = "en",
  assigned = false,
) {
  const t = language === "en" ? en : zhCN;
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "en" ? "light" : "dark",
    shortcutOverrides: assigned ? { "open-window": chord } : {},
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", {
    name: t["workbench.draft"],
    exact: true,
  });
  await draft.fill("KEEP");
  await draft.press("F1");
  const help = page.getByRole("dialog", { name: t["commands.shortcuts"] });
  const search = help.getByRole("searchbox");
  await expect(search).toBeFocused();
  const button = (name: string) =>
    help.getByRole("button", { name, exact: true });
  const change = button(
    t["commands.shortcutChange"].replace("{name}", t["commands.openWindow"]),
  );
  const capture = help.getByRole("textbox");
  const save = button(t["common.save"]);
  const cancel = button(t["common.cancel"]);
  const remove = button(t["commands.shortcutRemove"]);
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(help).toBeHidden();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => {
        const f = window.workbenchFixture;
        return [f.otherWindowRequests, f.sentBytes];
      }),
    ).toEqual([[], []]);
  };
  return { t, help, search, change, capture, save, cancel, remove, close };
}

for (const language of ["en", "zh"] as const) {
  test(`fixed shortcuts remain usable and old collisions can be repaired (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    const overrides = {
      "open-window": { ...chord, key: "Enter", shift: false },
      "recover-main-window": { ...chord, key: "F10", primary: false },
      "command-palette": { ...chord, key: "F1", primary: false, shift: false },
    };
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      shortcutOverrides: overrides,
    });
    await page.setViewportSize({
      width: language === "en" ? 700 : 396,
      height: 580,
    });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP");
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.map(
          (item) => item.preferences.shortcutOverrides,
        ),
      );
    const before = await writes();
    await draft.press("F1");
    const help = page.getByRole("dialog", { name: t["commands.shortcuts"] });
    const search = help.getByRole("searchbox");
    await expect(search).toBeFocused();
    const change = (label: string) =>
      page.getByRole("button", {
        name: t["commands.shortcutChange"].replace("{name}", label),
        exact: true,
      });
    for (const [label, owner, key] of [
      [t["commands.openWindow"], t["commands.shortcutSend"], "Ctrl+Enter"],
      [
        t["commands.recoverMainWindow"],
        t["commands.shortcutMenu"],
        "Shift+F10",
      ],
      [t["commands.open"], t["commands.shortcuts"], "F1"],
    ] as const) {
      await search.fill(label);
      await expect(change(label)).toHaveAccessibleDescription(
        new RegExp(owner),
      );
      await expect(
        help
          .getByRole("listitem")
          .filter({ has: change(label) })
          .locator("kbd"),
      ).toHaveText(key);
    }
    await search.fill("");
    await page.screenshot({ path: info.outputPath("shortcut-recovery.png") });
    expect(await writes()).toEqual(before);
    await search.fill(t["commands.openWindow"]);
    await change(t["commands.openWindow"]).click();
    await help
      .getByRole("button", { name: t["commands.shortcutRemove"] })
      .click();
    await expect(change(t["commands.openWindow"])).toHaveAccessibleDescription(
      t["commands.shortcutUnassigned"],
    );
    await search.fill(t["commands.open"]);
    await change(t["commands.open"]).click();
    await help
      .getByRole("button", { name: t["commands.shortcutDefault"] })
      .click();
    await help
      .getByRole("button", { name: t["common.save"], exact: true })
      .click();
    await expect
      .poll(async () => (await writes()).at(-1))
      .toEqual({ "recover-main-window": overrides["recover-main-window"] });
    await page.keyboard.press("Escape");
    await expect(draft).toBeFocused();
    await draft.press("Control+k");
    await expect(
      page.getByRole("dialog", { name: t["commands.open"] }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.otherWindowRequests,
        window.workbenchFixture.sentBytes,
      ]),
    ).toEqual([[], []]);
  });
}

for (const action of ["save", "cancel", "remove"] as const) {
  test(`held Enter on ${action} does not reopen the shortcut editor`, async ({
    page,
  }) => {
    const view = await openShortcuts(page, "en", action === "remove");
    const { search, change, capture, t, close } = view;
    await search.fill(t["commands.openWindow"]);
    await change.click();
    await capture.press("Control+Shift+F7");
    await view[action].focus();
    await page.keyboard.down("Enter");
    await expect(change).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(capture).toHaveCount(0, { timeout: 1400 });
    await expect(change).toBeFocused();
    await expect(change).toHaveAccessibleDescription(
      action === "save" ? "Ctrl+Shift+F7" : t["commands.shortcutUnassigned"],
    );
    await close();
  });
}

for (const language of ["en", "zh"] as const)
  test(`short palette preserves the selected result and return focus across mode changes (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "light" : "dark",
      sharedSettings: { fontSize: "lg" },
    });
    const wide = { width: 1050, height: 700 };
    const short = { width: 350, height: 238 };
    await page.setViewportSize(wide);
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP");
    await draft.press("Control+k");
    const dialog = page.getByRole("dialog");
    const input = dialog.getByRole("combobox");
    const close = dialog.getByRole("button", {
      name: t["common.close"],
      exact: true,
    });
    const options = dialog.getByRole("option", { disabled: false });
    await expect(input).toBeFocused();
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await input.press("End");
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    await expect(options.last()).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(short);
    await expect(options.last()).toBeInViewport({ ratio: 1 });
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: info.outputPath("palette-resize.png") });
    await auditAccessibility(page, info, "quick-actions");
    const results = dialog.getByRole("listbox");
    await results.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(options.first()).toBeInViewport({ ratio: 1 });
    await expect(options.last()).not.toBeInViewport();
    await input.press("Home");
    await expect(options.first()).toBeInViewport({ ratio: 1 });
    await input.press("End");
    await expect(options.last()).toHaveAttribute("aria-selected", "true");
    await page.screenshot({ path: info.outputPath("palette-end.png") });
    for (const el of [input, close, options.last()])
      await expect(el).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(wide);
    await input.press("F1");
    const search = dialog.getByRole("searchbox");
    await expect(search).toBeFocused();
    const change = dialog.getByRole("listitem").getByRole("button").last();
    await search.press("ArrowUp");
    await expect(change).toBeFocused();
    await expect(change).toBeInViewport({ ratio: 1 });
    await page.setViewportSize(short);
    await expect(change).toBeInViewport({ ratio: 1 });
    await expect(change).toBeFocused();
    await page.screenshot({ path: info.outputPath("reference-end.png") });
    await auditAccessibility(page, info, "shortcut-reference");
    for (const el of [search, close])
      await expect(el).toBeInViewport({ ratio: 1 });
    await change.press("ArrowDown");
    await expect(search).toBeFocused();
    await search.press("Control+k");
    await expect(input).toBeFocused();
    await expect(options.first()).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.sentBytes,
        window.workbenchFixture.otherWindowRequests,
      ]),
    ).toEqual([[], []]);
  });

for (const language of ["en", "zh"] as const) {
  test(`shortcut reference shrinks filtered results without moving search (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: language === "en" ? 410 : 720,
      height: 620,
    });
    const { t, help, search, change, close } = await openShortcuts(
      page,
      language,
    );
    await expect(change).toBeAttached();
    await page.screenshot({ path: info.outputPath("shortcuts-full.png") });
    const top = () => search.evaluate((el) => el.getBoundingClientRect().top);
    const y = await top();
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 320, height: 330 });
    await search.press("ArrowUp");
    await page.keyboard.press("ArrowDown");
    await expect(search).toBeFocused();
    const list = help.getByRole("list");
    const scroll = () => list.evaluate((el) => el.parentElement!.scrollTop);
    expect(await scroll()).toBeGreaterThan(0);
    await search.fill("Ctrl");
    await page.screenshot({ path: info.outputPath("shortcuts-first.png") });
    expect(await scroll()).toBe(0);
    await expect(list.getByRole("listitem").first()).toBeInViewport({
      ratio: 0.98,
    });
    await page.setViewportSize(size);
    await search.fill(t["commands.openWindow"]);
    await expect(change).toBeVisible();
    await page.screenshot({ path: info.outputPath("shortcuts-one.png") });
    expect(await help.evaluate((el) => el.clientHeight)).toBeLessThan(260);
    await expect.poll(top).toBeCloseTo(y, 0);
    await search.fill("nomatch782zx");
    await expect(help.getByText(t["commands.shortcutEmpty"])).toBeVisible();
    await page.screenshot({ path: info.outputPath("shortcuts-empty.png") });
    await expect.poll(top).toBeCloseTo(y, 0);
    await close();
  });

  test(`conflict and cancel stay reachable in a short window (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 320, height: 330 });
    const { t, help, search, change, capture, save, cancel, close } =
      await openShortcuts(page, language);
    await search.fill(t["commands.openWindow"]);
    await search.press("Enter");
    await expect(capture).toBeFocused();
    await capture.press("Control+k");
    await expect(help.getByRole("status")).toContainText(t["commands.open"]);
    await page.screenshot({ path: info.outputPath("shortcuts-conflict.png") });
    await expect(save).toBeDisabled();
    await expect(change).toHaveAttribute("aria-expanded", "true");
    await expect(change).toBeInViewport({ ratio: 1 });
    await change.click();
    await expect(capture).toBeFocused();
    await expect(capture).toHaveValue("Ctrl+K");
    await expect(cancel).toBeInViewport({ ratio: 1, timeout: 1200 });
    await expect(capture).toBeInViewport({ ratio: 1 });
    expect(await help.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await cancel.click();
    await expect(change).toBeFocused();
    await expect(change).toBeInViewport({ ratio: 1 });
    await close();
  });
}

test("replacing the searched binding restores the search without acting on a stale result", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 440 });
  const { help, t, change, search, capture, save, close } = await openShortcuts(
    page,
    "en",
    true,
  );
  await search.fill("Ctrl+Shift+F7");
  await expect(change).toBeVisible();
  const announcement = help.locator('p[aria-live="polite"]');
  const result = await announcement.textContent();
  await search.press("End");
  await withComposition(page, async (compose) => {
    await compose("zhong");
    await expect(search).toHaveValue("Ctrl+Shift+F7zhong");
    await page.screenshot({ path: info.outputPath("shortcuts-candidate.png") });
    expect(await announcement.textContent()).toBe(result);
    await expect(change).toBeVisible();
    await compose("");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("Ctrl+Shift+F7");
    await expect(capture).toHaveCount(0);
  });
  await search.dispatchEvent("compositionstart", { data: "" });
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(search).toBeFocused();
  await expect(capture).toHaveCount(0);
  await search.dispatchEvent("compositionend", { data: "" });
  await search.press("Enter");
  await expect(capture).toBeFocused();
  await capture.press("Control+Alt+Shift+F8");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(search).toBeFocused();
  await expect(help.getByText(t["commands.shortcutEmpty"])).toBeVisible();
  await search.fill(t["commands.openWindow"]);
  await expect(change).toHaveAccessibleDescription("Ctrl+Alt+Shift+F8");
  await expect(change).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("shortcuts-long.png") });
  await page.setViewportSize({ width: 280, height: 440 });
  const cap = help.locator("kbd");
  await expect(cap).toHaveText("Ctrl+Alt+Shift+F8");
  // 数字必须和功能键前缀在同一行，即使整个键位需要换行。
  expect(
    await cap.evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const text = walker.currentNode;
        const start = text.textContent?.indexOf("F8") ?? -1;
        if (start < 0) continue;
        const range = document.createRange();
        range.setStart(text, start);
        range.setEnd(text, start + 2);
        return range.getClientRects().length === 1;
      }
      return false;
    }),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("shortcuts-wrap.png") });
  expect(
    await help.evaluate((node) =>
      Array.from(node.querySelectorAll("li,kbd")).every(
        (el) => el.scrollWidth <= el.clientWidth + 1,
      ),
    ),
  ).toBe(true);
  await close();
});
