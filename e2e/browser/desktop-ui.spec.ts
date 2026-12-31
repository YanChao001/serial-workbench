import {
  seedMediaFixture,
  chooseFixtureMedia,
  colorMedia,
} from "./media.fixture";
import {
  seedBrowserSettings,
  clientStateKey,
} from "./browser-settings.fixture";
/// <reference lib="dom" />
import { Buffer } from "node:buffer";
import { writeFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { SETTINGS_SEARCH_ENTRIES } from "../../src/commands/settings-search";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { renderedPixel } from "./rendered-pixel";
import { withComposition } from "./keyboard";

for (const desktop of [false, true]) {
  test(`settings search keeps the disclosure and language change in view (${desktop ? "desktop" : "browser"})`, async ({
    page,
  }, info) => {
    const initial = desktop ? zhCN : en;
    const next = desktop ? en : zhCN;
    await page.setViewportSize({ width: desktop ? 400 : 340, height: 260 });
    if (desktop)
      await seedWorkbenchFixture(page, {
        language: "zh",
        sharedSettings: { fontSize: "lg" },
      });
    else await seed(page, { language: "en", fontSize: "lg", theme: "light" });
    await page.goto("./#/settings?focus=search");
    const search = page.getByRole("searchbox");
    const about = page.locator("#settings-about");
    const summary = page.locator("#settings-environment");
    const environment = desktop ? "app.native" : "app.preview";
    await expect(search).toBeFocused();
    await expect(about).toHaveJSProperty("open", false);
    await search.fill(initial["settings.environment"]);
    await page.keyboard.down("Enter");
    await expect(summary).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(about).toHaveJSProperty("open", true);
    await expect(summary).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("environment.png") });
    await expect(
      about.getByText(initial[environment], { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Control+,");
    await expect(search).toBeFocused();
    await search.fill(initial["common.language"]);
    await search.press("Enter");
    const row = page.locator("#settings-language");
    await expect(row).toBeFocused();
    await page.keyboard.press("Tab");
    const language = row.getByRole("combobox");
    await expect(language).toBeFocused();
    await language.press("Enter");
    const label = desktop ? "English" : "简体中文";
    await page.keyboard.press(desktop ? "End" : "Home");
    await expect(
      page.getByRole("option", { name: label, exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(language).toHaveText(label);
    await expect(language).toHaveAccessibleName(next["common.language"]);
    await expect(language).toBeFocused();
    await page.screenshot({ path: info.outputPath("translated.png") });
    await expect(language).toBeInViewport({ ratio: 1 });
    await expect(about).toHaveJSProperty("open", true);
    await page.keyboard.press("Control+,");
    await expect(search).toBeFocused();
    await search.fill(next["settings.environment"]);
    await search.press("Enter");
    await expect(summary).toBeFocused();
    await page.screenshot({ path: info.outputPath("revisited.png") });
    await expect(
      about.getByText(next[environment], { exact: true }),
    ).toBeInViewport({ ratio: 1 });
    if (desktop) {
      await expect
        .poll(() =>
          page.evaluate(() =>
            window.workbenchFixture.settingsWrites.map((item) => item.language),
          ),
        )
        .toEqual(["en"]);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    } else {
      await page.reload();
      await expect(search).toHaveAccessibleName(next["settings.search"]);
      await expect(language).toHaveText(label);
    }
  });
}

for (const desktop of [false, true]) {
  for (const language of ["zh", "en"] as const) {
    test(`registered settings search destinations receive focus (${desktop ? "desktop" : "browser"}, ${language})`, async ({
      page,
    }) => {
      const text = language === "zh" ? zhCN : en;
      const compact = desktop ? language === "zh" : language === "en";
      if (compact)
        await page.setViewportSize({ width: desktop ? 400 : 340, height: 260 });
      if (desktop) await seedWorkbenchFixture(page, { language });
      else await seed(page, { language, fontSize: compact ? "lg" : "md" });
      await page.goto("./#/settings?focus=search");
      const name = text["settings.search"];
      const input = page.getByRole("searchbox", { name });
      const results = page.getByRole("dialog", { name });
      await expect(input).toBeFocused();
      for (const entry of SETTINGS_SEARCH_ENTRIES) {
        const label = text[entry.labelKey];
        await test.step(entry.id, async () => {
          await input.click();
          await input.fill(label);
          await expect(results).toBeVisible();
          const match = results.getByText(label, { exact: true });
          if (entry.desktopOnly && !desktop) {
            await expect(match).toHaveCount(0);
            await input.press("Escape");
          } else {
            await expect(
              results
                .getByRole("button")
                .first()
                .getByText(label, { exact: true }),
            ).toBeVisible();
            await input.press("Enter");
            const target = page.locator("#" + entry.anchor);
            await expect(target).toBeFocused();
            await expect(target).toBeInViewport();
            expect(
              await target.evaluate(
                (node) =>
                  node.getBoundingClientRect().top -
                  node.closest("main")!.getBoundingClientRect().top,
              ),
            ).toBeGreaterThanOrEqual(0);
          }
          await expect(results).toHaveCount(0);
          await expect(input).toHaveValue("");
        });
      }
      if (desktop)
        expect(
          await page.evaluate(() => window.workbenchFixture.sentBytes),
        ).toEqual([]);
    });
  }
}

for (const language of ["zh", "en"] as const) {
  test(`settings search keeps keyboard focus in view after resizing and reopening (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sharedSettings: { fontSize: "lg" },
    });
    const wide = { width: 1050, height: 700 };
    const short = { width: 360, height: 320 };
    await page.setViewportSize(wide);
    await page.goto("./#/settings?focus=search");
    const name = t["settings.search"];
    const input = page.getByRole("searchbox", { name });
    const popup = page.getByRole("dialog", { name });
    const results = popup.getByRole("button");
    for (const pass of ["first", "reopened"]) {
      await expect(input).toBeFocused();
      await input.fill("a");
      await expect(results.first()).toBeInViewport({ ratio: 1 });
      await input.press("ArrowUp");
      await expect(results.last()).toBeFocused();
      await expect(results.last()).toBeInViewport({ ratio: 1 });
      if (pass === "first")
        await page.screenshot({
          path: info.outputPath("settings-wide.png"),
          animations: "disabled",
        });
      await page.setViewportSize(short);
      await expect(results.last()).toBeInViewport({ ratio: 1 });
      await expect(popup).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: info.outputPath(`settings-resize-${pass}.png`),
        animations: "disabled",
      });
      await expect(results.last()).toBeFocused();
      await expect(input).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(popup).toHaveCount(0);
      await expect(input).toBeFocused();
      await expect(input).toHaveValue("");
      await page.setViewportSize(wide);
    }
  });

  test(`settings search moves between results and back to the query (${language})`, async ({
    page,
  }, info) => {
    const text = language === "zh" ? zhCN : en;
    await seed(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.setViewportSize({
      width: language === "zh" ? 360 : 760,
      height: 520,
    });
    await page.goto("./#/settings?focus=search");
    const name = text["settings.search"];
    const input = page.getByRole("searchbox", { name });
    const dialog = page.getByRole("dialog", { name });
    const buttons = dialog.getByRole("button");
    await expect(input).toBeFocused();
    await input.fill("font");
    await expect(buttons.nth(1)).toHaveText(text["settings.fontSize"]);
    await expect(buttons.last()).toContainText(
      text["settings.terminalTypography"],
    );
    await input.press("ArrowDown");
    await expect(buttons.first()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.screenshot({
      path: info.outputPath("search-results-" + language + ".png"),
      animations: "disabled",
    });
    await expect(buttons.nth(1)).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(buttons.first()).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("font");
    await input.press("ArrowUp");
    await expect(buttons.last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(input).toBeFocused();
    await input.fill("no-such-setting");
    await expect(dialog.getByRole("status")).toHaveText(
      text["settings.searchEmpty"],
    );
    await input.press("ArrowDown");
    await input.press("Enter");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("no-such-setting");
    await input.fill("a");
    await input.press("ArrowUp");
    await expect(buttons.last()).toBeFocused();
    await expect(buttons.last()).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("search-end-" + language + ".png"),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await input.fill("font");
    await input.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const target = page.locator("#settings-fontSize");
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport();
    await expect(dialog).toHaveCount(0);
    await expect(input).toHaveValue("");
  });
}

for (const language of ["zh", "en"] as const) {
  test(`settings search keeps the current page until a new filter is committed (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await seed(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.setViewportSize({ width: 360, height: 520 });
    await page.goto("./#/settings?focus=search");
    const name = t["settings.search"];
    const input = page.getByRole("searchbox", { name });
    const popup = page.getByRole("dialog", { name });
    const list = popup.getByRole("list");
    const rows = popup.getByRole("button");
    const scroll = () => list.evaluate((el) => el.scrollTop);
    async function goToEnd() {
      await input.fill("a");
      await input.press("ArrowUp");
      await expect(rows.last()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(input).toBeFocused();
      expect(await scroll()).toBeGreaterThan(0);
    }
    await goToEnd();
    await input.fill("e");
    await expect(rows.first()).toContainText(t["shell.diagnostics"]);
    await page.screenshot({
      path: info.outputPath(`settings-first-${language}.png`),
      animations: "disabled",
    });
    expect(await scroll()).toBe(0);
    await expect(rows.first()).toBeInViewport({ ratio: 0.98 });
    await input.press("Enter");
    await expect(page.locator("#settings-recovery")).toBeFocused();
    await goToEnd();
    const atEnd = await scroll();
    const previous = await rows.allTextContents();
    await input.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("zhong");
      await expect(input).toHaveValue("azhong");
      expect(await rows.allTextContents()).toEqual(previous);
      await compose("");
      await expect(input).toHaveValue("a");
      expect(await scroll()).toBe(atEnd);
      await input.fill("A ");
      expect(await scroll()).toBe(atEnd);
      await compose("zhong");
      await commit("中文");
      await expect(input).toHaveValue("A 中文");
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(t["common.language"]);
      await input.fill("no-match-786125");
      await expect(popup.getByRole("status")).toHaveText(
        t["settings.searchEmpty"],
      );
      await expect(input).toBeFocused();
    });
    await page.keyboard.down("Escape");
    await expect(input).toHaveValue("");
    await page.keyboard.insertText("font");
    await expect(rows.first()).toBeVisible();
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await expect(input).toHaveValue("font");
    await input.press("Escape");
    await expect(input).toHaveValue("");
    await expect(popup).toHaveCount(0);
  });
}

test("settings search keeps a held Enter from choosing a new match", async ({
  page,
}) => {
  await seed(page);
  await page.goto("./#/settings?focus=search");
  const input = page.getByRole("searchbox", { name: "Search settings" });
  await expect(input).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.insertText("font");
  const first = page
    .getByRole("dialog", { name: "Search settings" })
    .getByRole("button")
    .first();
  await expect(first).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("font");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(page.locator("#settings-font")).toBeFocused();
});

test("settings search opens over the page without moving settings or stealing input focus", async ({
  page,
}) => {
  await seed(page);
  await page.goto("./#/settings");
  const target = page.locator("#settings-theme");
  const layout = () =>
    target.evaluate((element) => ({
      top:
        element.getBoundingClientRect().top +
        (element.closest("main")?.scrollTop ?? 0),
      height: element.getBoundingClientRect().height,
    }));
  const before = await layout();
  const search = page.getByRole("searchbox", {
    name: "Search settings",
    exact: true,
  });
  await search.fill("font");
  const suggestions = page.getByRole("dialog", {
    name: "Search settings",
    exact: true,
  });
  await expect(suggestions).toBeVisible();
  const field = (await search.boundingBox())!;
  const popup = (await suggestions.boundingBox())!;
  expect(Math.abs(popup.x - field.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(popup.width - field.width)).toBeLessThanOrEqual(1);
  await expect(suggestions.getByRole("button").first()).toBeInViewport();
  await expect(search).toBeFocused();
  expect(await layout()).toEqual(before);
  // 部分输入法在 compositionend 前发出的按键没有 isComposing 或 229 标记。
  await search.dispatchEvent("compositionstart", { data: "" });
  for (const key of ["ArrowDown", "Enter", "Escape"]) {
    await page.keyboard.press(key);
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("font");
    await expect(suggestions).toBeVisible();
  }
  await search.dispatchEvent("compositionend", { data: "" });
  await search.dispatchEvent("keydown", { key: "Escape", repeat: true });
  await expect(suggestions).toBeVisible();
  await expect(search).toHaveValue("font");
  await search.press("Escape");
  await expect(
    page.getByRole("dialog", { name: "Search settings", exact: true }),
  ).toHaveCount(0);
  expect(await layout()).toEqual(before);
});

for (const profile of [
  {
    language: "en",
    file: "File",
    edit: "Edit",
    settings: "Settings",
    quit: "Quit",
    search: "Search settings",
  },
  {
    language: "zh",
    file: "文件",
    edit: "编辑",
    settings: "设置",
    quit: "退出",
    search: "搜索设置",
  },
] as const) {
  test(`File settings commands clear the search, return to the top and keep keyboard focus: ${profile.language}`, async ({
    page,
  }) => {
    await seed(page, { language: profile.language });
    await page.goto("./#/");
    await expect(page.getByTestId("serial-workbench-shell")).toBeAttached();
    const chrome = page.locator(".app-title-bar");
    const file = chrome.getByRole("button", {
      name: profile.file,
      exact: true,
    });
    await expect(
      chrome.getByRole("button", { name: profile.edit, exact: true }),
    ).toHaveCount(0);
    const menu = page.getByRole("menu");
    const search = page.getByRole("searchbox", {
      name: profile.search,
      exact: true,
    });
    const main = page.locator("main");
    const selectSettings = async () => {
      await file.click();
      const items = menu.getByRole("menuitem");
      await expect(items).toHaveCount(2);
      await expect(items.nth(0).locator("span")).toHaveText(profile.settings);
      await expect(items.nth(1).locator("span")).toHaveText(profile.quit);
      await expect(menu).not.toContainText(/…|\.\.\./);
      await items.nth(0).click();
    };
    const expectSearchReady = async () => {
      await expect(page).toHaveURL(/#\/settings\?focus=search$/);
      await expect(menu).toHaveCount(0);
      // 等菜单卸载后的绘制，确保关闭菜单的晚到还焦点没有覆盖搜索位置。
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      await expect(search).toHaveValue("");
      await expect(search).toBeFocused();
      await expect
        .poll(() => main.evaluate((element) => element.scrollTop))
        .toBe(0);
      await expect(
        page.getByRole("dialog", { name: profile.search, exact: true }),
      ).toHaveCount(0);
    };
    const prepareScrolledSearch = async () => {
      await search.fill("theme");
      await expect(
        page.getByRole("dialog", { name: profile.search, exact: true }),
      ).toBeVisible();
      await main.evaluate((element) => {
        element.scrollTop = 300;
      });
      expect(await main.evaluate((element) => element.scrollTop)).toBe(300);
      await expect(search).toHaveValue("theme");
    };

    // 未选命令时仍回到文件菜单，选中设置后应由搜索框接管。
    await file.press("ArrowDown");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(file).toBeFocused();
    await selectSettings();
    await expectSearchReady();
    await page.keyboard.type("font");
    await expect(search).toHaveValue("font");
    // URL 已是 focus=search，再次执行相同命令仍需产生完整反馈。
    for (let repeat = 0; repeat < 2; repeat++) {
      await prepareScrolledSearch();
      await selectSettings();
      await expectSearchReady();
    }
    await prepareScrolledSearch();
    await main.focus();
    expect(await main.evaluate((element) => element.scrollTop)).toBe(300);
    await page.keyboard.press("Control+,");
    await expectSearchReady();
    await page.keyboard.type("radius");
    await expect(search).toHaveValue("radius");
  });
}

const routes = ["/", "/diagnostics", "/recovery", "/settings"];
async function seed(page: Page, settings: Record<string, unknown> = {}) {
  await seedBrowserSettings(page, settings);
}

async function expectRouteReady(page: Page, route: string) {
  if (route === "/")
    await expect(page.getByTestId("serial-workbench-shell")).toBeAttached();
  else if (route === "/recovery") {
    await expect(page).toHaveURL(/#\/settings\?section=recovery$/);
    await expect(page.locator("#settings-recovery")).toBeFocused();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  } else if (route === "/settings")
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  else
    await expect(page.getByRole("heading", { level: 2 }).first()).toBeVisible();
}

async function renderedControlPixel(page: Page, locator: Locator) {
  await locator.scrollIntoViewIfNeeded();
  const bounds = (await locator.boundingBox())!;
  const rendered = await page.screenshot({
    animations: "disabled",
    scale: "css",
  });
  return renderedPixel(
    page,
    rendered,
    bounds.x + bounds.width - 24,
    bounds.y + bounds.height / 2,
  );
}

async function renderedTextContrast(
  page: Page,
  locator: Locator,
  placeholder = false,
) {
  await locator.scrollIntoViewIfNeeded();
  await locator.evaluate(async (element) => {
    const animations = new Set<Animation>();
    for (let node: Element | null = element; node; node = node.parentElement)
      for (const animation of node.getAnimations())
        if (animation.effect?.getComputedTiming().iterations !== Infinity)
          animations.add(animation);
    await Promise.all(
      [...animations].map((animation) =>
        animation.finished.catch(() => undefined),
      ),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  });
  const text = await locator.evaluateHandle((element, usePlaceholder) => {
    if (usePlaceholder) return element as HTMLElement;
    if (element instanceof HTMLInputElement && element.value.trim())
      return element;
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let child = walker.nextNode(); child; child = walker.nextNode())
      if (child.textContent?.trim()) return child.parentElement!;
    throw new Error("The contrast target has no rendered text");
  }, placeholder);
  const paint = await text.evaluate((element, usePlaceholder) => {
    const style = getComputedStyle(
      element,
      usePlaceholder ? "::placeholder" : null,
    );
    const bounds = element.getBoundingClientRect();
    let x = bounds.right - 24;
    let y = bounds.top + bounds.height / 2;
    if (!usePlaceholder && element instanceof HTMLInputElement) {
      const left =
        parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
      const right =
        parseFloat(style.borderRightWidth) + parseFloat(style.paddingRight);
      const context = document.createElement("canvas").getContext("2d")!;
      context.font = style.font;
      x =
        bounds.left +
        left +
        Math.min(
          context.measureText(element.value).width / 2,
          (bounds.width - left - right) / 2,
        );
    } else if (!usePlaceholder) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let child = walker.nextNode(); child; child = walker.nextNode()) {
        if (!child.textContent?.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(child);
        const line = range.getClientRects()[0]!;
        x = line.left + line.width / 2;
        y = line.top + line.height / 2;
        break;
      }
    }
    const result = {
      x,
      y,
      color: style.color,
      opacity: Number(style.opacity),
      hadStyle: element.hasAttribute("style"),
      previousFill: element.style.getPropertyValue("-webkit-text-fill-color"),
      fillPriority: element.style.getPropertyPriority(
        "-webkit-text-fill-color",
      ),
      previousShadow: element.style.getPropertyValue("text-shadow"),
      shadowPriority: element.style.getPropertyPriority("text-shadow"),
      previousTransition: element.style.getPropertyValue("transition"),
      transitionPriority: element.style.getPropertyPriority("transition"),
    };
    if (!usePlaceholder) {
      // 只隐藏字形填充；保留 color/currentColor 和背景，避免触发颜色过渡。
      element.style.setProperty("transition", "none", "important");
      element.style.setProperty(
        "-webkit-text-fill-color",
        "transparent",
        "important",
      );
      element.style.setProperty("text-shadow", "none", "important");
    }
    return result;
  }, placeholder);
  let encoded: string;
  try {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
    encoded = (await page.screenshot()).toString("base64");
  } finally {
    await text.evaluate(
      (element, { previous, usePlaceholder }) => {
        if (usePlaceholder) return;
        for (const [name, value, priority] of [
          [
            "-webkit-text-fill-color",
            previous.previousFill,
            previous.fillPriority,
          ],
          ["text-shadow", previous.previousShadow, previous.shadowPriority],
        ]) {
          if (value) element.style.setProperty(name!, value, priority);
          else element.style.removeProperty(name!);
        }
        // 先提交还原后的字形样式，再恢复 transition，避免下一次采样读到中间帧。
        getComputedStyle(element).getPropertyValue("-webkit-text-fill-color");
        if (previous.previousTransition)
          element.style.setProperty(
            "transition",
            previous.previousTransition,
            previous.transitionPriority,
          );
        else element.style.removeProperty("transition");
        if (!previous.hadStyle && element.style.length === 0)
          element.removeAttribute("style");
      },
      { previous: paint, usePlaceholder: placeholder },
    );
    await text.dispose();
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );
  }
  return page.evaluate(
    async ({ encoded, paint }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, paint.x, paint.y, 1, 1, 0, 0, 1, 1);
      const background = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      context.globalAlpha = paint.opacity;
      context.fillStyle = paint.color;
      context.fillRect(0, 0, 1, 1);
      const foreground = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
      const luminance = (rgb: number[]) =>
        rgb.reduce((total, value, index) => {
          const channel = value / 255;
          const linear =
            channel <= 0.04045
              ? channel / 12.92
              : ((channel + 0.055) / 1.055) ** 2.4;
          return total + linear * [0.2126, 0.7152, 0.0722][index]!;
        }, 0);
      const values = [luminance(background), luminance(foreground)];
      return {
        background,
        foreground,
        sample: { x: paint.x, y: paint.y },
        contrast: (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
      };
    },
    { encoded, paint },
  );
}

async function measureFrostedText(locator: Locator, placeholder = false) {
  return locator.evaluate(async (node, usePlaceholder) => {
    const image = document.querySelector<HTMLImageElement>(
      "[data-custom-background]",
    )!;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    const probe = document.createElement("canvas");
    probe.width = probe.height = 1;
    const probeContext = probe.getContext("2d")!;
    const alpha = (color: string) => {
      probeContext.clearRect(0, 0, 1, 1);
      probeContext.fillStyle = color;
      probeContext.fillRect(0, 0, 1, 1);
      return probeContext.getImageData(0, 0, 1, 1).data[3]! / 255;
    };
    const ancestors = (element: Element, stop: Element) => {
      const layers: Element[] = [];
      for (
        let layer: Element | null = element;
        layer;
        layer = layer.parentElement
      ) {
        layers.unshift(layer);
        if (layer === stop) return layers;
      }
      throw new Error("The measured text has no expected reading surface");
    };
    // 纯黑 / 白图片使背景模糊不依赖取样位置。
    // 将实际图片、阅读表面和控件背景合成为像素，再计算文字对比度。
    context.fillStyle = getComputedStyle(image.parentElement!).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    context.globalAlpha = Number(getComputedStyle(image).opacity);
    context.drawImage(image, 0, 0, 1, 1);
    let wallpaperExposure = context.globalAlpha;
    context.globalAlpha = 1;
    const popup = node.closest(
      '[data-slot="select-content"], [data-slot="popover-content"]',
    );
    let layers: Element[];
    if (popup) {
      const bounds = node.getBoundingClientRect();
      const bodyPointerEvents =
        document.body.style.getPropertyValue("pointer-events");
      const bodyPriority =
        document.body.style.getPropertyPriority("pointer-events");
      const popupPointerEvents = (popup as HTMLElement).style.getPropertyValue(
        "pointer-events",
      );
      const popupPriority = (popup as HTMLElement).style.getPropertyPriority(
        "pointer-events",
      );
      let underneath: Element | undefined;
      try {
        // Radix 模态选择器会锁定页面命中；只在同步取样期间恢复命中，不改变绘制。
        document.body.style.setProperty("pointer-events", "auto");
        (popup as HTMLElement).style.setProperty("pointer-events", "none");
        underneath = document
          .elementsFromPoint(
            bounds.left + bounds.width / 2,
            bounds.top + bounds.height / 2,
          )
          .find(
            (element) => !popup.contains(element) && element.closest("main"),
          );
      } finally {
        if (bodyPointerEvents)
          document.body.style.setProperty(
            "pointer-events",
            bodyPointerEvents,
            bodyPriority,
          );
        else document.body.style.removeProperty("pointer-events");
        if (popupPointerEvents)
          (popup as HTMLElement).style.setProperty(
            "pointer-events",
            popupPointerEvents,
            popupPriority,
          );
        else (popup as HTMLElement).style.removeProperty("pointer-events");
      }
      if (!underneath) throw new Error("No page surface behind the popup");
      layers = [
        ...ancestors(underneath, underneath.closest("main")!),
        ...ancestors(node, popup),
      ];
    } else {
      layers = ancestors(node, node.closest("main")!);
    }
    const readingSurfaceColor = getComputedStyle(
      document.querySelector("[data-window-reading-surface]")!,
    ).backgroundColor;
    for (const layer of layers) {
      const color = layer.matches("main")
        ? readingSurfaceColor
        : getComputedStyle(layer).backgroundColor;
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      wallpaperExposure *= 1 - alpha(color);
    }
    // 弹层可能覆盖实体图片或皮肤缩略图；材质透色与整条壁纸路径分开测量。
    const materialTransmission = popup
      ? ancestors(node, popup).reduce(
          (transmission, layer) =>
            transmission * (1 - alpha(getComputedStyle(layer).backgroundColor)),
          1,
        )
      : null;
    const background = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    const text = getComputedStyle(
      node,
      usePlaceholder ? "::placeholder" : null,
    );
    context.globalAlpha = Number(text.opacity);
    context.fillStyle = text.color;
    context.fillRect(0, 0, 1, 1);
    const foreground = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    const luminance = (color: number[]) =>
      color.reduce((total, value, index) => {
        const channel = value / 255;
        const linear =
          channel <= 0.04045
            ? channel / 12.92
            : ((channel + 0.055) / 1.055) ** 2.4;
        return total + linear * [0.2126, 0.7152, 0.0722][index]!;
      }, 0);
    const values = [luminance(background), luminance(foreground)];
    return {
      contrast: (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
      wallpaperExposure,
      materialTransmission,
      background,
      foreground,
    };
  }, placeholder);
}

for (const theme of ["light", "dark"]) {
  test(`modal dialog panels transmit wallpaper independently of their overlay: ${theme}`, async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    await seedMediaFixture(page, {
      theme: theme as "light" | "dark",
      backgroundIntensity: 50,
    });
    const samples = new Map<
      string,
      { visible: number[][]; backdrop: number[][] }[]
    >();
    const diagnostics: unknown[] = [];
    const states: {
      intensity: number;
      label: string;
      alpha: number;
      blur: number;
      innerAlpha: number;
      innerBlur: number;
    }[] = [];
    const styleOf = (target: Locator) =>
      target.evaluate((node) => {
        const style = getComputedStyle(node);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        context.fillStyle = style.backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return {
          alpha: context.getImageData(0, 0, 1, 1).data[3]! / 255,
          blur: Number(style.backdropFilter.match(/[\d.]+/)?.[0] ?? 0),
        };
      });
    const capture = async (
      dialog: Locator,
      intensity: number,
      kind: "reset" | "command",
      wallpaper: string,
    ) => {
      await expect(dialog).toHaveCSS("opacity", "1");
      await dialog.evaluate(async (node) => {
        await Promise.all(
          node
            .getAnimations({ subtree: true })
            .filter(
              (animation) =>
                animation.effect?.getComputedTiming().iterations !== Infinity,
            )
            .map((animation) => animation.finished.catch(() => undefined)),
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      const panel = (await dialog.boundingBox())!;
      const inner =
        kind === "reset"
          ? dialog.locator('[data-slot="dialog-footer"]')
          : dialog.locator("[cmdk-list]");
      const inset = (await inner.boundingBox())!;
      const bodyBottom = kind === "reset" ? inset.y : panel.y + 46;
      const areas = [
        {
          label: "body",
          x: panel.x + 6,
          top: panel.y + 12,
          height: bodyBottom - panel.y - 24,
        },
        {
          label: kind === "reset" ? "footer" : "list",
          x: inset.x + 6,
          top: inset.y + 8,
          height: inset.height - 16,
        },
      ];
      const points = areas.flatMap((area) =>
        [0.2, 0.4, 0.6, 0.8].map((fraction) => ({
          x: area.x,
          y: area.top + area.height * fraction,
        })),
      );
      const pixels = async () => {
        const encoded = (await page.screenshot()).toString("base64");
        return page.evaluate(
          async ({ encoded, points }) => {
            const image = new Image();
            image.src = `data:image/png;base64,${encoded}`;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 5;
            const context = canvas.getContext("2d")!;
            return points.map(({ x, y }) => {
              context.clearRect(0, 0, 5, 5);
              context.drawImage(image, x - 2, y - 2, 5, 5, 0, 0, 5, 5);
              const data = context.getImageData(0, 0, 5, 5).data;
              return [0, 1, 2].map((channel) => {
                let sum = 0;
                for (let index = channel; index < data.length; index += 4)
                  sum += data[index]!;
                return sum / 25;
              });
            });
          },
          { encoded, points },
        );
      };
      const visible = await pixels();
      const content = (await dialog.elementHandle())!;
      const reference = await content.evaluateHandle((node) => {
        const element = node as HTMLElement;
        const children = Array.from(element.children) as HTMLElement[];
        const previous = [element, ...children].map((target) => ({
          target,
          style: target.getAttribute("style"),
        }));
        // 参考保留同一背景模糊，仅移除面板漆面和内层；后景文字的模糊不计入不透明度。
        for (const { target } of previous)
          target.style.setProperty("transition", "none", "important");
        element.style.setProperty("background", "transparent", "important");
        for (const child of children)
          child.style.setProperty("visibility", "hidden", "important");
        return previous;
      });
      let backdrop: number[][];
      try {
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
        backdrop = await pixels();
      } finally {
        await reference.evaluate((previous) => {
          // 先在 transition 关闭时提交还原后的漆面，避免 duration utility 启动反向淡入。
          for (const { target, style } of previous) {
            if (style === null) target.removeAttribute("style");
            else target.setAttribute("style", style);
            target.style.setProperty("transition", "none", "important");
          }
          for (const { target } of previous)
            getComputedStyle(target).getPropertyValue("background-color");
          for (const { target, style } of previous) {
            if (style === null) target.removeAttribute("style");
            else target.setAttribute("style", style);
          }
        });
        await reference.dispose();
        await content.dispose();
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() =>
                requestAnimationFrame(() => resolve()),
              ),
            ),
        );
      }
      for (const [index, area] of areas.entries()) {
        const key = `${intensity}% ${kind} ${area.label}`;
        samples.set(key, [
          ...(samples.get(key) ?? []),
          {
            visible: visible.slice(index * 4, index * 4 + 4),
            backdrop: backdrop.slice(index * 4, index * 4 + 4),
          },
        ]);
      }
      const material = await styleOf(dialog);
      const innerMaterial = await styleOf(inner);
      states.push({
        intensity,
        label: `${kind} ${wallpaper}`,
        ...material,
        innerAlpha: innerMaterial.alpha,
        innerBlur: innerMaterial.blur,
      });
      diagnostics.push({
        wallpaper,
        intensity,
        kind,
        panel: material,
        inner: innerMaterial,
        visible,
        backdrop,
      });
      await page.screenshot({
        path: testInfo.outputPath(
          `${kind}-${theme}-${wallpaper}-${intensity}.png`,
        ),
      });
      const title =
        kind === "reset"
          ? dialog.getByRole("heading", {
              name: "Restore default preferences?",
              exact: true,
            })
          : dialog.getByRole("combobox", {
              name: "Quick actions",
              exact: true,
            });
      if (kind === "command") await title.fill("settings");
      try {
        const contrast = await renderedTextContrast(page, title);
        expect(
          contrast.contrast,
          `${kind} ${theme} ${wallpaper} ${intensity}% heading/input ${JSON.stringify(contrast)}`,
        ).toBeGreaterThanOrEqual(4.5);
      } finally {
        if (kind === "command") await title.fill("");
      }
      if (kind === "reset") {
        const description = await renderedTextContrast(
          page,
          dialog.locator('[data-slot="dialog-description"]'),
        );
        expect(
          description.contrast,
          `reset description ${theme} ${wallpaper} ${intensity}% ${JSON.stringify(description)}`,
        ).toBeGreaterThanOrEqual(4.5);
        const cancel = await renderedTextContrast(
          page,
          dialog.getByRole("button", { name: "Cancel", exact: true }),
        );
        expect(
          cancel.contrast,
          `reset footer ${theme} ${wallpaper} ${intensity}% ${JSON.stringify(cancel)}`,
        ).toBeGreaterThanOrEqual(4.5);
        const action = dialog.getByRole("button", {
          name: "Reset preferences",
          exact: true,
        });
        try {
          await page.mouse.move(0, 0);
          const normal = await renderedTextContrast(page, action);
          diagnostics.push({
            wallpaper,
            intensity,
            kind: "reset-action",
            state: "normal",
            ...normal,
          });
          expect(
            normal.contrast,
            `reset action normal ${theme} ${wallpaper} ${intensity}% ${JSON.stringify(normal)}`,
          ).toBeGreaterThanOrEqual(4.5);
          await action.hover();
          const hovered = await renderedTextContrast(page, action);
          diagnostics.push({
            wallpaper,
            intensity,
            kind: "reset-action",
            state: "hover",
            ...hovered,
          });
          expect(
            hovered.contrast,
            `reset action hover ${theme} ${wallpaper} ${intensity}% ${JSON.stringify(hovered)}`,
          ).toBeGreaterThanOrEqual(4.5);
        } finally {
          await page.mouse.move(0, 0);
        }
      } else {
        const selected = dialog
          .locator('[cmdk-item][data-selected="true"]')
          .first();
        await expect(selected).toBeVisible();
        const item = await renderedTextContrast(page, selected);
        expect(
          item.contrast,
          `command selected item ${theme} ${wallpaper} ${intensity}% ${JSON.stringify(item)}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    };
    for (const wallpaper of ["black", "white"]) {
      await page.goto("./#/settings");
      const image = await page.evaluate((color) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const context = canvas.getContext("2d")!;
        context.fillStyle = color;
        context.fillRect(0, 0, 16, 16);
        return canvas.toDataURL("image/png").split(",")[1]!;
      }, wallpaper);
      await chooseFixtureMedia(page, {
        name: `dialog-${wallpaper}.png`,
        mimeType: "image/png",
        buffer: Buffer.from(image, "base64"),
      });
      await expect(page.locator("html")).toHaveAttribute(
        "data-background",
        "custom",
      );
      await expect
        .poll(() =>
          page.locator("[data-custom-background]").evaluate(async (node) => {
            const image = node as HTMLImageElement;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0, 1, 1);
            return context.getImageData(0, 0, 1, 1).data[0];
          }),
        )
        .toBe(wallpaper === "black" ? 0 : 255);
      for (const intensity of [0, 50, 100]) {
        const slider = page.getByRole("slider", {
          name: "Wallpaper visibility",
          exact: true,
        });
        await slider.press("Home");
        for (let step = 0; step < intensity / 10; step++)
          await slider.press("ArrowRight");
        await expect(slider).toHaveAttribute(
          "aria-valuenow",
          String(intensity),
        );
        await page
          .getByRole("button", { name: "Reset preferences", exact: true })
          .click();
        const reset = page.getByRole("dialog", {
          name: "Restore default preferences?",
          exact: true,
        });
        await capture(reset, intensity, "reset", wallpaper);
        await reset
          .getByRole("button", { name: "Cancel", exact: true })
          .click();
        await expect(reset).toHaveCount(0);
        await page.keyboard.press("Control+k");
        const command = page.getByRole("dialog", {
          name: "Quick actions",
          exact: true,
        });
        await capture(command, intensity, "command", wallpaper);
        await page.keyboard.press("Escape");
        await expect(command).toHaveCount(0);
      }
    }
    const transmissions = [...samples].map(([label, [black, white]]) => {
      const differences = black!.visible.map((pixel, index) => {
        const visible =
          pixel.reduce(
            (total, value, channel) =>
              total + Math.abs(value - white!.visible[index]![channel]!),
            0,
          ) / 3;
        const backdrop =
          black!.backdrop[index]!.reduce(
            (total, value, channel) =>
              total + Math.abs(value - white!.backdrop[index]![channel]!),
            0,
          ) / 3;
        return { visible, backdrop };
      });
      const valid = differences.filter((sample) => sample.backdrop > 8);
      const visible =
        valid.reduce((total, sample) => total + sample.visible, 0) /
        valid.length;
      const backdrop =
        valid.reduce((total, sample) => total + sample.backdrop, 0) /
        valid.length;
      return {
        label,
        intensity: Number(label.split("%")[0]),
        differences,
        valid: valid.length,
        visible,
        backdrop,
        ratio: valid.length ? visible / backdrop : null,
      };
    });
    const reportPath = testInfo.outputPath("dialog-material-pixels.json");
    await writeFile(
      reportPath,
      JSON.stringify({ diagnostics, transmissions, states }, null, 2),
    );
    await testInfo.attach("dialog-material-pixels", {
      path: reportPath,
      contentType: "application/json",
    });
    for (const sample of transmissions) {
      if (sample.intensity === 0) {
        for (const point of sample.differences)
          expect(
            point.visible,
            `${sample.label} remains solid`,
          ).toBeLessThanOrEqual(1);
        continue;
      }
      expect(
        sample.valid,
        `valid wallpaper variation: ${JSON.stringify(sample)}`,
      ).toBeGreaterThan(0);
      expect(
        sample.ratio,
        `dialog transmits actual backdrop: ${JSON.stringify(sample)}`,
      ).toBeGreaterThan(sample.intensity === 50 ? 0.6 : 0.25);
    }
    for (const state of states) {
      if (state.intensity === 0) {
        expect(state.alpha, `${state.label} opaque fallback`).toBe(1);
        expect(state.blur, `${state.label} unblurred fallback`).toBe(0);
      } else {
        expect(state.alpha, `${state.label} reading mask`).toBeGreaterThan(0);
        expect(state.alpha, `${state.label} translucent face`).toBeLessThan(1);
        expect(state.blur, `${state.label} local frost`).toBeGreaterThan(0);
      }
      // Footer 和列表共享弹窗自身材质，不能再次盖上独立底色与模糊层。
      expect(state.innerAlpha, `${state.label} inner layer`).toBe(0);
      expect(state.innerBlur, `${state.label} inner filter`).toBe(0);
    }

    const slider = page.getByRole("slider", {
      name: "Wallpaper visibility",
      exact: true,
    });
    await slider.press("Home");
    for (let step = 0; step < 5; step++) await slider.press("ArrowRight");
    const search = page.getByRole("searchbox", {
      name: "Search settings",
      exact: true,
    });
    await search.fill("font");
    const popover = page.getByRole("dialog", {
      name: "Search settings",
      exact: true,
    });
    await expect(popover).toHaveCSS("opacity", "1");
    const popupBefore = await styleOf(popover);
    await search.press("Escape");
    await expect(popover).toHaveCount(0);
    const previousDialog = await page.evaluate(() => {
      const root = document.documentElement;
      const previous = {
        value: root.style.getPropertyValue("--ui-dialog-opacity-at-half"),
        priority: root.style.getPropertyPriority("--ui-dialog-opacity-at-half"),
      };
      root.style.setProperty("--ui-dialog-opacity-at-half", "80%");
      return previous;
    });
    try {
      await search.fill("font");
      await expect(popover).toHaveCSS("opacity", "1");
      await expect
        .poll(async () => (await styleOf(popover)).alpha)
        .toBeCloseTo(popupBefore.alpha, 2);
      await search.press("Escape");
      await expect(popover).toHaveCount(0);
      await page
        .getByRole("button", { name: "Reset preferences", exact: true })
        .click();
      const reset = page.getByRole("dialog", {
        name: "Restore default preferences?",
        exact: true,
      });
      await expect(reset).toHaveCSS("opacity", "1");
      expect(
        (await styleOf(reset)).alpha,
        "dialog policy changes without overriding the popover slot",
      ).toBeGreaterThan(popupBefore.alpha + 0.3);
      await reset.getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(reset).toHaveCount(0);
    } finally {
      await page.evaluate((previous) => {
        const root = document.documentElement;
        if (previous.value)
          root.style.setProperty(
            "--ui-dialog-opacity-at-half",
            previous.value,
            previous.priority,
          );
        else root.style.removeProperty("--ui-dialog-opacity-at-half");
      }, previousDialog);
    }
  });

  test(`page panels and fields share their skin transparency on every route: ${theme}`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await seed(page, { theme, background: "aurora" });
    for (const route of routes) {
      await page.goto("./#" + route);
      await expectRouteReady(page, route);
      for (const exposure of [0, 0.5, 1]) {
        const failures = () =>
          page.evaluate((value) => {
            document.documentElement.style.setProperty(
              "--skin-exposure",
              String(value),
            );
            document.documentElement.dataset.backgroundIntensity = String(
              value * 100,
            );
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const context = canvas.getContext("2d")!;
            const alpha = (node: Element) => {
              context.clearRect(0, 0, 1, 1);
              context.fillStyle = getComputedStyle(node).backgroundColor;
              context.fillRect(0, 0, 1, 1);
              return context.getImageData(0, 0, 1, 1).data[3]!;
            };
            const failures: string[] = [];
            const reading = alpha(
              document.querySelector("[data-window-reading-surface]")!,
            );
            if (value === 0 ? reading !== 255 : reading <= 0 || reading >= 255)
              failures.push(`page reading surface: ${reading}`);
            for (const field of document.querySelectorAll(
              'main :is([data-slot="input"], [data-slot="textarea"], [data-slot="select-trigger"]):not(:disabled)',
            )) {
              // 透明内层沿外框的实际语义材质核验。
              const transparent =
                field.getAttribute("data-surface") === "transparent";
              const surface = transparent
                ? field.parentElement?.closest(
                    '[data-surface="control"], [data-surface="reading"]',
                  )
                : field;
              if (!surface) {
                failures.push(`field ${field.id}: missing surface owner`);
                continue;
              }
              if (transparent) {
                const innerBlur = Number(
                  getComputedStyle(field).backdropFilter.match(/[\d.]+/)?.[0] ??
                    0,
                );
                if (alpha(field) !== 0 || innerBlur !== 0)
                  failures.push(`field ${field.id}: repeats its outer surface`);
              }
              const opacity = alpha(surface);
              const blur = Number(
                getComputedStyle(surface).backdropFilter.match(/[\d.]+/)?.[0] ??
                  0,
              );
              if (
                value === 0
                  ? opacity !== 255
                  : opacity <= 0 || opacity >= 255 || blur <= 0
              )
                failures.push(
                  `field ${field.id || field.getAttribute("data-slot")}: alpha=${opacity}, blur=${blur}`,
                );
            }
            const draft = document.querySelector(".workbench-draft-frame");
            const receive = document.querySelector(".workbench-receive-frame");
            if (draft && receive?.getClientRects().length) {
              const draftStyle = getComputedStyle(draft);
              const receiveStyle = getComputedStyle(receive);
              const frost = receive.querySelector(
                ".window-reading-frost-scene",
              );
              const receiveBlur = frost
                ? getComputedStyle(frost).filter
                : receiveStyle.backdropFilter;
              if (
                draftStyle.backgroundColor !== receiveStyle.backgroundColor ||
                draftStyle.backdropFilter !== receiveBlur ||
                (frost && receiveStyle.backdropFilter !== "none")
              )
                failures.push("send and receive surfaces differ");
              if (frost) {
                const { x, y, width, height } = frost.getBoundingClientRect();
                if (
                  x !== 0 ||
                  y !== 0 ||
                  width !== innerWidth ||
                  height !== innerHeight
                )
                  failures.push(
                    "receive wallpaper is misaligned with the window",
                  );
              }
            }
            return failures;
          }, exposure);
        await expect
          .poll(failures, { message: `${theme} ${route} exposure=${exposure}` })
          .toEqual([]);
      }
      if (route === "/") {
        const receive = page.locator(".workbench-receive-frame");
        const frost = receive.locator(".window-reading-frost");
        await expect(frost).toBeVisible();
        await page.locator("[data-window-background]").evaluate((layer) => {
          layer.removeAttribute("data-viewport-frost");
        });
        await expect(frost).toBeHidden();
        await expect(receive).toHaveCSS("backdrop-filter", "blur(20px)");
        await page.locator("[data-window-background]").evaluate((layer) => {
          layer.setAttribute("data-viewport-frost", "");
        });
      }
    }
  });

  test(`fields and popups use readable frost and restore solid fallback: ${theme}`, async ({
    page,
  }, testInfo) => {
    await seed(page, { theme, background: "aurora" });
    await page.goto("./#/settings");
    const search = page.getByRole("searchbox", {
      name: "Search settings",
      exact: true,
    });
    const slider = page.getByRole("slider", {
      name: "Wallpaper visibility",
      exact: true,
    });
    const font = page.getByRole("combobox", { name: "Font", exact: true });
    const measure = async (selector: string) =>
      page.locator(selector).evaluate((node) => {
        const style = getComputedStyle(node);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        context.fillStyle = style.backgroundColor;
        context.fillRect(0, 0, 1, 1);
        return {
          alpha: context.getImageData(0, 0, 1, 1).data[3]! / 255,
          blur: Number(style.backdropFilter.match(/[\d.]+/)?.[0] ?? 0),
        };
      });
    let previousExposure = -1;
    let previousBlur = 0;
    for (const value of [0, 10, 30, 50, 70, 100]) {
      await slider.press("Home");
      for (let step = 0; step < value / 10; step++)
        await slider.press("ArrowRight");
      await expect(slider).toHaveAttribute("aria-valuenow", String(value));
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          ),
      );
      const field = await measure('input[type="search"]');
      if (value === 0) {
        expect(field).toEqual({ alpha: 1, blur: 0 });
        await expect(search).toHaveCSS("backdrop-filter", "none");
      } else {
        expect(field.alpha).toBeGreaterThan(0);
        expect(field.alpha).toBeLessThan(1);
        expect(field.blur).toBeGreaterThan(previousBlur);
      }
      previousBlur = field.blur;
      // 图片与主体阅读底色位于控件下方，中间档仍应明显透出壁纸。
      const exposure = await search.evaluate((node) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        let transmission = Number(
          getComputedStyle(document.documentElement).getPropertyValue(
            "--skin-exposure",
          ),
        );
        const readingSurfaceColor = getComputedStyle(
          document.querySelector("[data-window-reading-surface]")!,
        ).backgroundColor;
        for (
          let layer: Element | null = node;
          layer;
          layer = layer.parentElement
        ) {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = layer.matches("main")
            ? readingSurfaceColor
            : getComputedStyle(layer).backgroundColor;
          context.fillRect(0, 0, 1, 1);
          transmission *= 1 - context.getImageData(0, 0, 1, 1).data[3]! / 255;
          if (layer.matches("main")) break;
        }
        return transmission;
      });
      expect(exposure).toBeGreaterThan(previousExposure);
      if (value === 50) expect(exposure).toBeGreaterThan(0.15);
      previousExposure = exposure;
      await font.click();
      const menu = page.locator('[data-slot="select-content"]');
      await expect(menu).toHaveCSS("opacity", "1");
      await menu.evaluate(async (node) => {
        await Promise.all(
          node
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => undefined)),
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      const popup = await measure('[data-slot="select-content"]');
      if (value === 0) {
        expect(popup).toEqual({ alpha: 1, blur: 0 });
        await expect(menu).toHaveCSS("backdrop-filter", "none");
      } else {
        expect(popup.alpha).toBeGreaterThan(0);
        expect(popup.alpha).toBeLessThan(1);
        expect(popup.blur).toBeGreaterThanOrEqual(field.blur);
      }
      if (value === 50)
        await page.screenshot({
          path: testInfo.outputPath(`frost-50-${theme}.png`),
        });
      await page.keyboard.press("Escape");
    }
    await search.fill("font");
    await expect(
      page.getByRole("dialog", { name: "Search settings", exact: true }),
    ).toBeVisible();
    expect((await measure('[data-slot="popover-content"]')).alpha).toBeLessThan(
      1,
    );
    await search.press("Escape");
    await page
      .locator('label:has(input[name="background-skin"][value="plain"])')
      .click();
    await expect
      .poll(() => measure('input[type="search"]'))
      .toEqual({ alpha: 1, blur: 0 });
    await page
      .locator('label:has(input[name="background-skin"][value="aurora"])')
      .click();
    await page.emulateMedia({ forcedColors: "active" });
    await expect(page.locator("[data-window-background]")).toBeHidden();
    await expect
      .poll(() => measure('input[type="search"]'))
      .toEqual({ alpha: 1, blur: 0 });
  });

  test(`50% frost exposes wallpaper and keeps placeholder and popup text readable: ${theme}`, async ({
    page,
  }, testInfo) => {
    await seedMediaFixture(page, {
      theme: theme as "light" | "dark",
      backgroundIntensity: 50,
    });
    await page.goto("./#/settings");
    const search = page.getByRole("searchbox", {
      name: "Search settings",
      exact: true,
    });
    const renderedInputs: number[][] = [];
    const renderedSelects: number[][] = [];
    for (const background of ["black", "white"]) {
      const source = await page.evaluate((color) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 16;
        const context = canvas.getContext("2d")!;
        context.fillStyle = color;
        context.fillRect(0, 0, 16, 16);
        return canvas.toDataURL("image/png").split(",")[1]!;
      }, background);
      await chooseFixtureMedia(page, {
        name: `frost-${background}.png`,
        mimeType: "image/png",
        buffer: Buffer.from(source, "base64"),
      });
      await expect(page.locator("html")).toHaveAttribute(
        "data-background",
        "custom",
      );
      await expect(page.locator("html")).toHaveAttribute(
        "data-background-intensity",
        "50",
      );
      await expect
        .poll(() =>
          page.locator("[data-custom-background]").evaluate(async (element) => {
            const image = element as HTMLImageElement;
            await image.decode();
            const canvas = document.createElement("canvas");
            canvas.width = canvas.height = 1;
            const context = canvas.getContext("2d")!;
            context.drawImage(image, 0, 0, 1, 1);
            return context.getImageData(0, 0, 1, 1).data[0]!;
          }),
        )
        .toBe(background === "black" ? 0 : 255);
      const placeholder = await measureFrostedText(search, true);
      expect(
        placeholder.contrast,
        `${background} input placeholder`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(placeholder.wallpaperExposure).toBeGreaterThan(0.15);
      // 对照最终渲染像素，防止原生表单或合成层额外绘制不透明底色。
      renderedInputs.push(await renderedControlPixel(page, search));
      renderedSelects.push(
        await renderedControlPixel(
          page,
          page.getByRole("combobox", { name: "Font", exact: true }),
        ),
      );

      await page.getByRole("combobox", { name: "Font", exact: true }).click();
      const select = page.locator('[data-slot="select-content"]');
      await expect(select).toHaveCSS("opacity", "1");
      await select.evaluate(async (node) => {
        await Promise.all(
          node
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => undefined)),
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      const option = await measureFrostedText(
        select
          .locator('[data-slot="select-item"]:not([data-highlighted])')
          .first(),
      );
      expect(
        option.contrast,
        `${background} select option`,
      ).toBeGreaterThanOrEqual(4.5);
      expect(option.wallpaperExposure).toBeGreaterThan(0.05);
      await page.screenshot({
        path: testInfo.outputPath(`frost-50-${theme}-${background}.png`),
      });
      await page.keyboard.press("Escape");

      await search.fill("language");
      await page.mouse.move(0, 0);
      const popup = page.getByRole("dialog", {
        name: "Search settings",
        exact: true,
      });
      await expect(popup).toHaveCSS("opacity", "1");
      await popup.evaluate(async (node) => {
        await Promise.all(
          node
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => undefined)),
        );
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      const languageResult = popup.getByRole("button", { name: /^Language / });
      for (const [label, locator] of [
        [
          "search result",
          languageResult.getByText("Language", { exact: true }),
        ],
        ["search status", popup.getByRole("status")],
        [
          "search description",
          languageResult.getByText(en["settings.languageDescription"]),
        ],
      ] as const) {
        const result = await measureFrostedText(locator);
        expect(
          result.contrast,
          `${background} ${label}`,
        ).toBeGreaterThanOrEqual(4.5);
        expect(
          result.materialTransmission,
          `${background} ${label}`,
        ).toBeGreaterThan(0.5);
        expect(result.materialTransmission).toBeLessThan(1);
      }
      await search.press("Escape");
    }

    await testInfo.attach("rendered-input-pixels", {
      body: JSON.stringify(renderedInputs),
      contentType: "application/json",
    });
    for (let channel = 0; channel < 3; channel++)
      expect(
        (renderedInputs[1]![channel]! - renderedInputs[0]![channel]!) / 255,
      ).toBeGreaterThan(0.15);

    for (let channel = 0; channel < 3; channel++)
      expect(
        (renderedSelects[1]![channel]! - renderedSelects[0]![channel]!) / 255,
      ).toBeGreaterThan(0.06);

    const colorfulSource = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      const context = canvas.getContext("2d")!;
      const gradient = context.createLinearGradient(0, 0, 640, 360);
      gradient.addColorStop(0, "#d89843");
      gradient.addColorStop(0.45, "#318f91");
      gradient.addColorStop(1, "#355f9c");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 640, 360);
      context.fillStyle = "#ffffff24";
      for (let x = 24; x < 640; x += 80) context.fillRect(x, 0, 16, 360);
      return canvas.toDataURL("image/png").split(",")[1]!;
    });
    await chooseFixtureMedia(page, {
      name: "frost-colors.png",
      mimeType: "image/png",
      buffer: Buffer.from(colorfulSource, "base64"),
    });
    await expect(
      page.getByRole("button", {
        name: "Use wallpaper: frost-colors.png",
        exact: true,
      }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("html")).toHaveAttribute(
      "data-background-intensity",
      "50",
    );
    await page.locator("main").evaluate((node) => node.scrollTo(0, 0));
    await page.getByRole("button", { name: "View", exact: true }).click();
    const menu = page.getByRole("menu");
    await expect(menu).toHaveCSS("opacity", "1");
    await menu.evaluate(async (node) => {
      await Promise.all(
        node
          .getAnimations({ subtree: true })
          .map((animation) => animation.finished.catch(() => undefined)),
      );
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
    await page.screenshot({
      path: testInfo.outputPath(`frost-50-color-${theme}.png`),
    });
    await page.keyboard.press("Escape");
  });

  test(
    "all routes pass the automated WCAG scan with a tinted theme: " + theme,
    async ({ page }) => {
      test.setTimeout(120_000);
      await seed(page, { theme, accent: "violet", background: "plain" });
      for (const route of routes) {
        await page.goto("./#" + route);
        await expectRouteReady(page, route);
        const result = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze();
        expect(result.violations, theme + " " + route).toEqual([]);
      }
    },
  );
}

test("the browser fills the viewport with the desktop and keeps narrow navigation in its title bar", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await seed(page);
  await page.goto("./#/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page.locator(".browser-demo-bar, .browser-preview-badge"),
  ).toHaveCount(0);
  const chrome = await page.locator(".app-chrome").boundingBox();
  expect(chrome?.y).toBe(0);
  expect(chrome?.height).toBe(32);
  await expect(page.locator(".app-shell")).toHaveCSS("height", "820px");
  await page.setViewportSize({ width: 390, height: 844 });
  const navigation = page.locator(".app-title-bar .app-compact-navigation");
  await expect(navigation).toBeVisible();
  await navigation.click();
  await page
    .getByRole("option", { name: "Send & Receive", exact: true })
    .click();
  await expect(page).toHaveURL(/#\/$/);
  expect((await page.locator(".app-chrome").boundingBox())?.height).toBe(32);
});

for (const theme of ["light", "dark"] as const) {
  test(`window controls match the title bar icon color: ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1120, height: 744 });
    await seedWorkbenchFixture(page, {
      theme,
      sharedSettings: { background: { kind: "preset", value: "plain" } },
    });
    await page.goto("./#/settings");
    await expectRouteReady(page, "/settings");
    await expect(page.locator("html")).toHaveCSS("color-scheme", theme);

    const chrome = page.locator(".app-title-bar");
    const actionIcon = chrome
      .getByRole("button", { name: en["commands.open"], exact: true })
      .locator("svg");
    const titleStroke = await actionIcon.evaluate(
      (icon) => getComputedStyle(icon).stroke,
    );
    for (const key of [
      "title.minimize",
      "title.maximize",
      "title.close",
    ] as const) {
      const icon = chrome
        .getByRole("button", { name: en[key], exact: true })
        .locator("svg");
      await expect(icon).toBeVisible();
      await expect(icon).toHaveCSS("stroke", titleStroke);
    }
    await chrome.screenshot({ path: info.outputPath("title-bar.png") });
  });
}

for (const profile of [
  { width: 320, language: "en", theme: "light", native: false, messages: en },
  { width: 400, language: "zh", theme: "dark", native: true, messages: zhCN },
] as const) {
  test(`compact title bar keeps menus and hit targets available at ${profile.width}px`, async ({
    page,
  }, info) => {
    const { width, language, theme, native, messages } = profile;
    await page.setViewportSize({ width, height: 440 });
    if (native) {
      await seedWorkbenchFixture(page, {
        language,
        theme,
        sidebarCollapsed: true,
      });
    } else {
      await seed(page, { language, theme });
    }
    await page.goto("./#/settings");
    await expectRouteReady(page, "/settings");
    const chrome = page.locator(".app-title-bar");
    const compact = chrome.getByRole("button", {
      name: messages["title.applicationMenu"],
      exact: true,
    });
    await expect(compact).toBeVisible();
    await expect(chrome).toHaveCSS("height", "32px");
    const file = chrome.getByRole("button", {
      name: messages["title.file"],
      exact: true,
    });
    await expect(file).toHaveCount(0);
    expect(
      await chrome.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const controls = Array.from(element.querySelectorAll("button"))
          .filter((button) => button.checkVisibility())
          .map((button) => ({ button, rect: button.getBoundingClientRect() }))
          .sort((a, b) => a.rect.left - b.rect.left);
        return controls.every(({ button, rect }, index) => {
          const hit = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          );
          return (
            rect.width >= 24 &&
            (!button.matches(".app-title-icon-button, [data-window-control]") ||
              rect.width === 24) &&
            rect.height === 24 &&
            rect.left >= (controls[index - 1]?.rect.right ?? bounds.left) &&
            rect.right <= bounds.right &&
            button.contains(hit)
          );
        });
      }),
    ).toBe(true);
    await expect(chrome.locator("[data-window-control]")).toHaveCount(
      native ? 3 : 0,
    );
    await page.screenshot({ path: info.outputPath("compact-title-bar.png") });

    await compact.press("ArrowDown");
    const menu = page.getByRole("menu");
    for (const key of ["title.file", "title.view", "title.help"] as const) {
      await expect(
        menu.getByRole("group", { name: messages[key] }),
      ).toBeAttached();
    }
    const settings = menu.getByRole("menuitem", {
      name: new RegExp("^" + messages["title.settings"]),
    });
    await expect(settings).toBeFocused();
    expect(
      await menu.evaluate(
        (element) => element.scrollHeight > element.clientHeight,
      ),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath("compact-app-menu.png") });
    await settings.press("End");
    const about = menu.getByRole("menuitem", {
      name: messages["title.about"],
      exact: true,
    });
    await expect(about).toBeFocused();
    await expect(about).toBeInViewport();
    await about.press("Escape");
    await expect(menu).toBeHidden();
    await expect(compact).toBeFocused();

    if (!native) {
      const navigation = chrome.getByRole("combobox", {
        name: messages["browserPreview.navigation"],
      });
      expect(
        await navigation
          .locator('[data-slot="select-value"]')
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await navigation.press("Enter");
      await page
        .getByRole("option", { name: messages["nav.plugins"], exact: true })
        .click();
      await expect(page).toHaveURL(/#\/plugins$/);
    }
    await compact.press("ArrowDown");
    await expect(menu).toBeVisible();
    await page.setViewportSize({ width: 960, height: 680 });
    await expect(menu).toBeHidden();
    await expect(compact).toHaveCount(0);
    await expect(file).toBeVisible();
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`shell keeps a named settings footer and a visible title with search: ${theme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await seed(page, { theme, sidebarCollapsed: false });
    await page.goto("./#/settings");
    const sidebar = page.locator("#app-sidebar");
    const navigation = page.locator("#app-sidebar-navigation");
    const footer = page.locator(".app-sidebar-tools");
    const settings = footer.getByRole("link", {
      name: "Settings",
      exact: true,
    });
    await expect(settings).toHaveAttribute("aria-current", "page");
    await expect(settings).toHaveText("Settings");
    await expect(settings.locator("svg")).toHaveCount(1);
    await expect(navigation.getByRole("link")).toHaveCount(5);
    await expect(
      navigation.getByRole("link", { name: "Send & Receive", exact: true }),
    ).toHaveAttribute("href", "#/");
    await expect(
      navigation.getByRole("link", { name: "Plugins", exact: true }),
    ).toHaveAttribute("href", "#/plugins");
    await expect(navigation.locator('a[href="#/settings"]')).toHaveCount(0);
    await expect(footer.getByRole("button")).toHaveCount(0);
    await expect(
      page.locator(".app-title-bar").getByRole("combobox", {
        name: "Language",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(page.locator(".app-route-context")).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true, level: 1 }),
    ).toBeVisible();
    expect(
      (
        await page
          .getByRole("heading", { name: "Settings", exact: true, level: 1 })
          .boundingBox()
      )?.height,
    ).toBeGreaterThan(18);
    const mainBounds = (await page.locator("main").boundingBox())!;
    const searchBounds = (await page
      .getByRole("searchbox", { name: "Search settings", exact: true })
      .boundingBox())!;
    expect(searchBounds.y - mainBounds.y).toBeGreaterThanOrEqual(0);
    expect(searchBounds.y - mainBounds.y).toBeLessThanOrEqual(32);
    const footerBounds = (await footer.boundingBox())!;
    const settingsBounds = (await settings.boundingBox())!;
    const sidebarBounds = (await sidebar.boundingBox())!;
    expect(
      sidebarBounds.y +
        sidebarBounds.height -
        settingsBounds.y -
        settingsBounds.height,
    ).toBeLessThanOrEqual(12);
    await page.locator("main").evaluate((element) => {
      element.scrollTop = element.scrollHeight;
    });
    expect(await footer.boundingBox()).toEqual(footerBounds);

    await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    await expect(sidebar).toHaveCSS("width", "33px");
    // The top row can finish its layout one frame after the sidebar width.
    await expect
      .poll(() =>
        sidebar.evaluate(
          (element) => element.scrollWidth <= element.clientWidth,
        ),
      )
      .toBe(true);
    const compactGeometry = await sidebar.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const controls = element.querySelectorAll<HTMLElement>("a, button");
      return {
        left: bounds.left,
        right: bounds.right,
        scrollWidth: element.scrollWidth,
        width: element.clientWidth,
        controls: [...controls].map((control) => {
          const icon = control.querySelector("svg")!.getBoundingClientRect();
          const box = control.getBoundingClientRect();
          return {
            left: box.left,
            right: box.right,
            width: box.width,
            height: box.height,
            center: icon.left + icon.width / 2,
          };
        }),
      };
    });
    expect(compactGeometry.scrollWidth).toBeLessThanOrEqual(
      compactGeometry.width,
    );
    for (const control of compactGeometry.controls) {
      expect([control.width, control.height]).toEqual([24, 24]);
      expect(control.left - compactGeometry.left).toBe(4);
      expect(control.left).toBeGreaterThanOrEqual(compactGeometry.left);
      expect(control.right).toBeLessThanOrEqual(compactGeometry.right);
      expect(
        Math.abs(
          control.center - (compactGeometry.left + compactGeometry.right) / 2,
        ),
      ).toBeLessThanOrEqual(1);
    }
    await settings.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(settings).toBeFocused();
    const tooltip = page.locator('[data-slot="tooltip-content"]');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText("Settings");
    await expect(tooltip).toHaveAttribute("data-side", "right");
    await settings.press("Enter");
    await expect(page).toHaveURL(/#\/settings$/);
    await expect(settings).toBeFocused();

    await page
      .locator("#settings-language")
      .getByRole("combobox", { name: "Language", exact: true })
      .click();
    await page.getByRole("option", { name: "简体中文", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    const translatedSettings = footer.getByRole("link", {
      name: "设置",
      exact: true,
    });
    await expect(translatedSettings).toHaveAttribute("aria-current", "page");
    await expect(translatedSettings).toHaveText("设置");
    await expect(translatedSettings.locator(".app-sidebar-label")).toHaveCSS(
      "opacity",
      "0",
    );
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    await translatedSettings.focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(translatedSettings).toBeFocused();
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toHaveText("设置");

    await navigation.locator('a[href="#/"]').click();
    await expect(page).toHaveURL(/#\/$/);
    await expect(translatedSettings).not.toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.locator(".app-route-context, main .studio-intro"),
    ).toHaveCount(0);
    await expect(
      page.getByRole("heading", {
        name: "收发调试",
        exact: true,
        level: 1,
      }),
    ).toHaveClass("sr-only");
  });
}

async function sidebarEdges(page: Page) {
  return page.evaluate(() => {
    const sidebar = document
      .querySelector("#app-sidebar")!
      .getBoundingClientRect();
    return {
      width: sidebar.width,
      sidebarRight: sidebar.right,
      mainLeft: document.querySelector("main")!.getBoundingClientRect().left,
      readingLeft: document
        .querySelector("[data-window-reading-surface]")!
        .getBoundingClientRect().left,
    };
  });
}

function expectSidebarEdgesAligned(
  frame: Awaited<ReturnType<typeof sidebarEdges>>,
) {
  expect(
    Math.abs(frame.readingLeft - frame.mainLeft),
    JSON.stringify(frame),
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(frame.sidebarRight - frame.mainLeft),
    JSON.stringify(frame),
  ).toBeLessThanOrEqual(1);
}

// 默认无头浏览器隐藏滚动条，会漏掉展开瞬间预留滚动条宽度造成的裁剪。
const sidebarMotionTest = test.extend({
  launchOptions: { ignoreDefaultArgs: ["--hide-scrollbars"] },
});
for (const theme of ["light", "dark"] as const) {
  sidebarMotionTest(
    `sidebar motion keeps the reading surface aligned during collapse, expansion and drag: ${theme}`,
    async ({ page }, testInfo) => {
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await page.setViewportSize({ width: 1280, height: 820 });
      await seed(page, {
        theme,
        motion: "full",
        sidebarWidth: 224,
        sidebarWidthCustom: true,
        sidebarCollapsed: false,
        fontSize: "lg",
      });
      await page.goto("./#/settings");
      await expect(page.locator("#settings-language")).toBeVisible();
      await page
        .locator("[data-bundled-wallpaper]")
        .evaluate((node) => (node as HTMLImageElement).decode());
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
      });
      for (const [action, target] of [
        ["collapse", 33],
        ["expand", 224],
      ] as const) {
        const frames = await page.evaluate(async () => {
          const sidebar = document.querySelector<HTMLElement>("#app-sidebar")!;
          const main = document.querySelector<HTMLElement>("main")!;
          const reading = document.querySelector<HTMLElement>(
            "[data-window-reading-surface]",
          )!;
          const measure = () => {
            const bounds = sidebar.getBoundingClientRect();
            return {
              width: bounds.width,
              sidebarRight: bounds.right,
              mainLeft: main.getBoundingClientRect().left,
              readingLeft: reading.getBoundingClientRect().left,
              icons: [...sidebar.querySelectorAll(".app-sidebar-link")].map(
                (link) => {
                  const icon = link
                    .querySelector("svg")!
                    .getBoundingClientRect();
                  const clip = link.getBoundingClientRect();
                  return {
                    name: link.textContent,
                    width: icon.width,
                    visibleWidth: Math.max(
                      0,
                      Math.min(icon.right, clip.right) -
                        Math.max(icon.left, clip.left),
                    ),
                  };
                },
              ),
            };
          };
          const frames = [measure()];
          const observer = new MutationObserver(() => frames.push(measure()));
          observer.observe(sidebar, {
            attributes: true,
            attributeFilter: ["data-collapsed"],
          });
          sidebar
            .querySelector<HTMLButtonElement>("button[aria-expanded]")!
            .click();
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
          frames.push(measure());
          const animations = [sidebar, main, reading].flatMap((node) =>
            node.getAnimations(),
          );
          let finished = false;
          const sampled = new Promise<void>((resolve) => {
            const sample = () => {
              frames.push(measure());
              if (finished) resolve();
              else requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
          });
          await Promise.all(animations.map((animation) => animation.finished));
          finished = true;
          await sampled;
          observer.disconnect();
          return frames;
        });
        await testInfo.attach(`${action}-geometry-${theme}`, {
          body: JSON.stringify(frames, null, 2),
          contentType: "application/json",
        });
        const intermediate = frames.filter(
          (frame) =>
            Math.abs(frame.width - frames[0]!.width) > 1 &&
            Math.abs(frame.width - target) > 1,
        );
        expect(
          intermediate.length,
          `${action} must include an animated intermediate frame`,
        ).toBeGreaterThan(0);
        for (const frame of frames) {
          expectSidebarEdgesAligned(frame);
          for (const [index, icon] of frame.icons.entries()) {
            expect(
              icon.width,
              `${action} must keep the ${icon.name} icon at its original width`,
            ).toBeCloseTo(frames[0]!.icons[index]!.width, 1);
            expect(
              icon.visibleWidth,
              `${action} must not clip the ${icon.name} icon`,
            ).toBeGreaterThanOrEqual(icon.width - 0.5);
          }
        }
        expect(frames.at(-1)!.width).toBe(target);
      }

      // 减少动效与拖动都应在下一帧直接跟随目标，不遗留遮罩过渡。
      await page.emulateMedia({ reducedMotion: "reduce" });
      for (const target of [33, 224]) {
        await page
          .locator("#app-sidebar button[aria-expanded]")
          .evaluate((button) => (button as HTMLButtonElement).click());
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => resolve()),
            ),
        );
        const frame = await sidebarEdges(page);
        expect(frame.width).toBe(target);
        expectSidebarEdgesAligned(frame);
      }
      await page.emulateMedia({ reducedMotion: "no-preference" });
      const handle = page.locator(
        '[role="separator"][aria-controls="app-sidebar"]',
      );
      const bounds = (await handle.boundingBox())!;
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + 100;
      await page.mouse.move(x, y);
      await page.mouse.down();
      try {
        for (const delta of [24, 48, 72]) {
          await page.mouse.move(x + delta, y);
          await expect(page.locator("#app-sidebar")).toHaveAttribute(
            "data-resizing",
            "true",
          );
          const frame = await sidebarEdges(page);
          expect(frame.width).toBe(224 + delta);
          expectSidebarEdgesAligned(frame);
        }
      } finally {
        await page.mouse.up();
      }
      await expect(page.locator("#app-sidebar")).toHaveAttribute(
        "data-resizing",
        "false",
      );
      expectSidebarEdgesAligned(await sidebarEdges(page));
    },
  );
}
test("settings transparency uses regular label typography and recovery remains a reachable group", async ({
  page,
}) => {
  await seed(page);
  await page.goto("./#/settings");
  const intensity = page.locator("#skin-intensity-heading");
  const font = page
    .locator("#settings-font")
    .getByText("Font", { exact: true });
  expect(
    await intensity.evaluate((node) => getComputedStyle(node).fontSize),
  ).toBe(await font.evaluate((node) => getComputedStyle(node).fontSize));
  const slider = page.getByRole("slider", {
    name: "Wallpaper visibility",
    exact: true,
  });
  await expect(slider).toHaveAttribute(
    "aria-labelledby",
    "skin-intensity-heading",
  );
  const recovery = page.getByRole("group", {
    name: "Diagnostics and recovery",
    exact: true,
  });
  await expect(recovery).toHaveAttribute("id", "settings-recovery");
  await expect(recovery).toHaveAttribute("data-surface", "panel");
  await expect(recovery.locator("legend")).toHaveText(
    "Diagnostics and recovery",
  );
  await expect(recovery.getByRole("heading")).toHaveCount(0);
  await page.goto("./#/settings?section=recovery");
  await expect(recovery).toBeFocused();
  await expect(recovery).toBeInViewport();
  await expect(recovery).toContainText(
    "Use this feature in the Serial Workbench desktop app.",
  );
});

test("native scrolling stays responsive without scripted edge motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1120, height: 640 });
  await seed(page, { motion: "full" });
  await page.goto("./#/settings");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true, level: 1 }),
  ).toBeVisible();
  const chrome = await page.locator(".app-chrome").boundingBox();
  const background = await page
    .locator("[data-window-background]")
    .boundingBox();
  for (const selector of ["main", ".app-sidebar-navigation"]) {
    const viewport = page.locator(selector);
    await expect(viewport).toHaveCSS("overscroll-behavior-y", "contain");
    const box = (await viewport.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 30);
    if (selector === "main") {
      await viewport.evaluate((element) => {
        element.scrollTop = 0;
      });
      await page.mouse.wheel(0, 120);
      await expect
        .poll(() => viewport.evaluate((element) => element.scrollTop))
        .toBeGreaterThan(0);
    }
    for (const direction of [-1, 1]) {
      await viewport.evaluate((element, sign) => {
        element.scrollTop = sign < 0 ? 0 : element.scrollHeight;
      }, direction);
      const range = await viewport.evaluate((element) => element.scrollHeight);
      // A flick and its decreasing tail must never replay application animations.
      for (const delta of [120, 100, 80, 50, 30, 20, 12, 6, 3, 1]) {
        await page.mouse.wheel(0, delta * direction);
        await page.waitForTimeout(35);
        const animated = await viewport.evaluate((element) => {
          let node = element.querySelector(".app-page-content, [role='group']");
          while (node && node !== element) {
            if (
              node.getAnimations().length ||
              getComputedStyle(node).translate !== "none"
            )
              return true;
            node = node.parentElement;
          }
          return false;
        });
        expect(animated).toBe(false);
      }
      expect(await viewport.evaluate((element) => element.scrollHeight)).toBe(
        range,
      );
      expect(await page.locator(".app-chrome").boundingBox()).toEqual(chrome);
      expect(
        await page.locator("[data-window-background]").boundingBox(),
      ).toEqual(background);
      expect(
        await page.evaluate(() => document.scrollingElement?.scrollTop),
      ).toBe(0);
    }
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const selector of ["main", ".app-sidebar-navigation"]) {
    await expect(page.locator(selector)).toHaveCSS(
      "overscroll-behavior-y",
      "none",
    );
  }
});

for (const theme of ["light", "dark"]) {
  test(
    "surface colors follow the skin and selected accent: " + theme,
    async ({ page }) => {
      await seed(page, { theme, background: "plain", accent: "neutral" });
      await page.goto("./#/settings");
      const html = page.locator("html");
      await expect(html).toHaveAttribute("data-background", "plain");
      const color = (selector = "body") =>
        page.locator(selector).evaluate((element) => {
          const context = document.createElement("canvas").getContext("2d")!;
          context.fillStyle = getComputedStyle(element).backgroundColor;
          context.fillRect(0, 0, 1, 1);
          return Array.from(context.getImageData(0, 0, 1, 1).data).slice(0, 3);
        });
      const neutral = await color();
      expect(Math.max(...neutral) - Math.min(...neutral)).toBeLessThanOrEqual(
        1,
      );
      const skinColors: number[][] = [];
      for (const skin of ["dune", "starlight", "botanical"]) {
        await page
          .locator(`label:has(input[name="background-skin"][value="${skin}"])`)
          .click();
        await expect(html).toHaveAttribute("data-background", skin);
        skinColors.push(await color());
      }
      expect(
        skinColors.every((value) => value.join(",") === neutral.join(",")),
      ).toBe(true);
      await page
        .locator('label:has(input[name="background-skin"][value="plain"])')
        .click();
      await expect.poll(color).toEqual(neutral);
      await page
        .locator("#settings-accent")
        .getByRole("button", { name: "Blue", exact: true })
        .click();
      await expect(html).toHaveAttribute("data-accent", "blue");
      const blue = await color();
      const blueSelection = await color(
        '.app-sidebar-link[aria-current="page"]',
      );
      await page
        .locator("#settings-accent")
        .getByRole("button", { name: "Rose", exact: true })
        .click();
      await expect(html).toHaveAttribute("data-accent", "rose");
      const rose = await color();
      const roseSelection = await color(
        '.app-sidebar-link[aria-current="page"]',
      );
      expect(blue).not.toEqual(neutral);
      expect(rose).not.toEqual(blue);
      expect(blue[2]).toBeGreaterThan(blue[0]!);
      expect(rose[0]).toBeGreaterThan(rose[1]!);
      expect(blueSelection[2]).toBeGreaterThan(blueSelection[0]!);
      expect(roseSelection[0]).toBeGreaterThan(roseSelection[1]!);
    },
  );
}

async function layout(page: Page) {
  return page.evaluate(() => {
    const rect = (selector: string) => {
      const element = document.querySelector(selector)!;
      const box = element.getBoundingClientRect();
      return { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    const main = document.querySelector("main")!;
    const navigation = document.querySelector(".app-sidebar-navigation")!;
    return {
      content: rect(".app-page-content"),
      background: rect("[data-window-background]"),
      main: rect("main"),
      chrome: rect(".app-chrome"),
      mainScrollTop: main.scrollTop,
      navigationScrollTop: navigation.scrollTop,
      rootScrollTop: document.scrollingElement?.scrollTop,
    };
  });
}

for (const [language, t, command] of [
  ["en", en, "Open other window"],
  ["zh", zhCN, "打开另一窗口"],
] as const) {
  test(`quick actions open the other window once without sending the draft: ${language}`, async ({
    page,
  }, testInfo) => {
    await seedWorkbenchFixture(page, { language });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("unsent window draft");
    const trigger = page
      .locator(".app-title-bar")
      .getByRole("button", { name: t["commands.open"], exact: true });
    await trigger.focus();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: t["commands.title"] });
    const search = palette.getByRole("combobox");
    await expect(search).toBeFocused();
    await search.fill(command);
    await expect(
      palette.getByRole("option", { name: command, exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await palette.screenshot({
      path: testInfo.outputPath(`switch-window-${language}.png`),
    });
    const requests = () =>
      page.evaluate(() => window.workbenchFixture.otherWindowRequests);
    expect(await requests()).toEqual([]);
    await search.press("Enter");
    await expect(palette).toBeHidden();
    await expect.poll(requests).toEqual([{}]);
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("unsent window draft");

    // 只唤起另一窗口和主动找回主窗是两个独立操作。
    const recoveries = () =>
      page.evaluate(() => window.workbenchFixture.recoverMainRequests);
    expect(await recoveries()).toEqual([]);
    await page.keyboard.press("Control+k");
    await expect(search).toBeFocused();
    await search.fill(language === "zh" ? "找回" : "recover window");
    const move = palette.getByRole("option", {
      name: t["commands.recoverMainWindow"],
      exact: true,
    });
    await expect(move).toHaveAttribute("aria-selected", "true");
    await palette.screenshot({
      path: testInfo.outputPath(`recover-window-${language}.png`),
    });
    await search.press("Enter");
    await expect(palette).toBeHidden();
    await expect.poll(recoveries).toEqual([{}]);
    expect(await requests()).toEqual([{}]);
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("unsent window draft");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`optional window shortcuts respect draft composition, overlays and removal: ${language}`, async ({
    page,
  }, testInfo) => {
    await seedWorkbenchFixture(page, { language, sidebarCollapsed: true });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: language === "en" ? "Open Virtual serial" : "打开 Virtual serial",
        exact: true,
      })
      .click();
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    const text = "UNSENT 窗口草稿";
    await draft.fill(text);
    await page.setViewportSize({ width: 410, height: 620 });
    const help = page.getByRole("dialog", { name: t["commands.shortcuts"] });
    const search = help.getByRole("searchbox");
    const save = help.getByRole("button", {
      name: t["common.save"],
      exact: true,
    });
    const remove = help.getByRole("button", {
      name: t["commands.shortcutRemove"],
      exact: true,
    });
    function action(label: string, key: string) {
      const name = t["commands.shortcutChange"].replace("{name}", label);
      return {
        change: help.getByRole("button", { name, exact: true }),
        capture: help.getByRole("textbox", { name, exact: true }),
        chord: "Control+Shift+" + key,
        display: "Ctrl+Shift+" + key,
        key,
      };
    }
    const open = action(t["commands.openWindow"], "F7");
    const recover = action(t["commands.recoverMainWindow"], "F8");
    const saved = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.clientStateWrites.at(-1)?.preferences
            .shortcutOverrides,
      );
    const modifiers = { primary: true, shift: true, alt: false };
    const recovery = {
      "recover-main-window": { ...modifiers, key: recover.key },
    };
    const effects = () =>
      page.evaluate(() => {
        const fixture = window.workbenchFixture;
        return {
          opened: fixture.otherWindowRequests.length,
          recovered: fixture.recoverMainRequests.length,
          sent: fixture.sentBytes,
        };
      });
    async function editWindows() {
      await draft.press("F1");
      await expect(search).toBeFocused();
      await search.fill(language === "en" ? "window" : "窗口");
    }
    async function closeHelp() {
      await page.keyboard.press("Escape");
      await expect(help).toBeHidden();
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue(text);
    }
    await editWindows();
    for (const { change } of [open, recover])
      await expect(change).toHaveAccessibleDescription(
        t["commands.shortcutUnassigned"],
      );
    await open.change.click();
    await expect(remove).toHaveCount(0);
    for (const [shortcut, owner] of [
      ["Control+Enter", t["commands.shortcutSend"]],
      ["Control+c", t["commands.shortcutEditing"]],
    ] as const) {
      await open.capture.press(shortcut);
      await expect(help.getByRole("status")).toContainText(owner);
      await expect(save).toBeDisabled();
    }
    await open.capture.press(open.chord);
    await save.click();
    await expect(open.change).toHaveAccessibleDescription(open.display);
    await recover.change.click();
    await recover.capture.press(open.chord);
    await expect(help.getByRole("status")).toContainText(
      t["commands.openWindow"],
    );
    await expect(save).toBeDisabled();
    await recover.capture.press(recover.chord);
    await save.click();
    await expect(recover.change).toHaveAccessibleDescription(recover.display);
    await expect.poll(saved).toEqual({
      "open-window": { ...modifiers, key: open.key },
      ...recovery,
    });
    await help.screenshot({
      path: testInfo.outputPath(`window-shortcuts-${language}.png`),
    });

    await search.focus();
    for (const { chord } of [open, recover]) await page.keyboard.press(chord);
    await expect(search).toBeFocused();
    await closeHelp();
    await draft.dispatchEvent("compositionstart");
    for (const { chord } of [open, recover]) await page.keyboard.press(chord);
    await draft.dispatchEvent("compositionend");
    expect(await effects()).toEqual({ opened: 0, recovered: 0, sent: [] });

    // 首次按键执行完成后仍按住，避免异步操作占用掩盖系统连发。
    for (const { key } of [open, recover]) {
      await page.keyboard.down("Control");
      await page.keyboard.down("Shift");
      await page.keyboard.down(key);
      const expected = {
        opened: 1,
        recovered: key === open.key ? 0 : 1,
        sent: [],
      };
      await expect.poll(effects).toEqual(expected);
      await page.keyboard.down(key);
      await page.keyboard.up(key);
      await page.keyboard.up("Shift");
      await page.keyboard.up("Control");
      await expect(draft).toBeFocused();
      expect(await effects()).toEqual(expected);
    }

    await editWindows();
    await open.change.click();
    await remove.click();
    await expect.poll(saved).toEqual(recovery);
    await expect(open.change).toHaveAccessibleDescription(
      t["commands.shortcutUnassigned"],
    );
    await expect(recover.change).toHaveAccessibleDescription(recover.display);
    await closeHelp();
    await page.keyboard.press(open.chord);
    await page.keyboard.press(recover.chord);
    await expect.poll(effects).toEqual({ opened: 1, recovered: 2, sent: [] });
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue(text);
  });
}

test("returning to cached settings waits for the current display before applying a window preset", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/settings?section=desktop");
  const group = page.getByRole("group", { name: "Window size" });
  const large = group.getByRole("button", { name: /^Comfortable 1280/ });
  await expect(large).toBeEnabled();
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(
    page.getByRole("button", { name: "Open Virtual serial", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    const ready = new Promise<void>((resolve) =>
      window.addEventListener("display-ready", () => resolve(), { once: true }),
    );
    window.workbenchFixture.readWindowGeometry = async (geometry) => {
      await ready;
      return {
        ...geometry,
        width: 1000,
        height: 700,
        maxWidth: 1000,
        maxHeight: 700,
      };
    };
    location.hash = "#/settings?section=desktop";
  });
  await expect(group).toBeVisible();
  await expect(group).toHaveAttribute("aria-busy", "true");
  await expect(large).toBeDisabled();
  await large.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.dispatchEvent(new Event("display-ready")));
  await expect(group).toHaveAttribute("aria-busy", "false");
  await expect(large).toBeDisabled();
  await expect(
    group.getByRole("button", { name: /^Compact 960/ }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("window presets keep keyboard focus and reject writes while rechecking the display", async ({
  page,
}, testInfo) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/settings");
  const presets = page.getByRole("group", { name: "Window size" });
  const large = presets.getByRole("button", { name: /^Comfortable 1280/ });
  await expect(large).toBeEnabled();
  await large.focus();
  const before = await large.boundingBox();
  const now = Date.now();
  await page.clock.install({ time: now });
  await page.clock.pauseAt(now + 1000);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(presets).toHaveAttribute("aria-busy", "true");
  await expect(large).toBeDisabled();
  await expect(large).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  expect(await large.boundingBox()).toEqual(before);
  await presets.screenshot({
    path: testInfo.outputPath("window-rechecking.png"),
  });
  await page.clock.runFor(250);
  await expect(large).toBeEnabled();
  await expect(large).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
});

async function checkPresetColumns(page: Page) {
  const presets = page.locator("#settings-window [data-window-preset]");
  await expect(presets).toHaveCount(4);
  await expect(page.locator('[data-window-preset="standard"]')).toBeEnabled();
  const presetColumns = () =>
    presets.evaluateAll((buttons) => {
      const first = buttons[0]?.getBoundingClientRect();
      if (!first) return 0;
      return buttons.filter(
        (button) => Math.abs(button.getBoundingClientRect().y - first.y) < 0.5,
      ).length;
    });
  // 紧凑侧栏下，检查设置容器在四列断点两侧的布局。
  for (const [width, columns] of [
    [880, 2],
    [920, 2],
    [1120, 4],
    [1280, 4],
  ] as const) {
    await page.setViewportSize({ width, height: 820 });
    await expect.poll(presetColumns).toBe(columns);
  }
  await page.setViewportSize({ width: 1120, height: 820 });
  const fontSize = page.locator("#settings-fontSize");
  await fontSize.getByText("Large", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "lg");
  await expect.poll(presetColumns).toBe(4);
  await fontSize.getByText("Medium", { exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "md");
  // 窗口宽度不变时，拉宽侧栏同样应减少列数，避免预设被挤压。
  const separator = page.locator(
    '[role="separator"][aria-controls="app-sidebar"]',
  );
  await separator.press("End");
  await expect.poll(presetColumns).toBe(2);
  await separator.press("Enter");
  await expect.poll(presetColumns).toBe(4);
}

for (const desktop of [false, true]) {
  test(`menus and language selection preserve content geometry and scroll position (${desktop ? "desktop" : "browser"})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    if (desktop)
      await seedWorkbenchFixture(page, {
        currentPage: "settings",
        motion: "reduced",
        sidebarCollapsed: false,
      });
    else await seed(page, { background: "aurora", sidebarCollapsed: false });
    await page.goto("./#/settings");
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true, level: 1 }),
    ).toBeVisible();
    const section = page.locator("#settings-window");
    if (desktop) await checkPresetColumns(page);
    else {
      await expect(
        section.getByText(en["desktop.browserOnly"], { exact: true }),
      ).toBeVisible();
      await expect(section.locator("[data-window-preset]")).toHaveCount(0);
      await page.setViewportSize({ width: 1120, height: 820 });
    }
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(
        desktop ? "presets-desktop.png" : "presets-browser.png",
      ),
      animations: "disabled",
    });
    await page.locator("main").evaluate((element) => {
      element.scrollTop = 180;
    });
    const language = page
      .locator("#settings-language")
      .getByRole("combobox", { name: "Language", exact: true });
    await language.scrollIntoViewIfNeeded();
    const initial = await layout(page);
    for (const name of ["File", "View", "Help"]) {
      await page
        .locator(".app-title-bar")
        .getByRole("button", { name, exact: true })
        .click();
      await expect(page.getByRole("menu")).toBeVisible();
      expect(await layout(page)).toEqual(initial);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toBeHidden();
      expect(await layout(page)).toEqual(initial);
    }
    await language.click();
    await expect(page.getByRole("listbox")).toBeVisible();
    expect(await layout(page)).toEqual(initial);
    await page.getByRole("option", { name: "简体中文", exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
    const translated = await layout(page);
    expect(translated.main).toEqual(initial.main);
    expect(translated.content.x).toBe(initial.content.x);
    expect(translated.content.width).toBe(initial.content.width);
    expect(translated.background).toEqual(initial.background);
    expect(translated.mainScrollTop).toBe(initial.mainScrollTop);
    await expect(
      page.locator("#settings-language").getByRole("combobox", {
        name: "语言",
        exact: true,
      }),
    ).toBeFocused();
    await expect(page.getByText("设置已保存", { exact: true })).toHaveCount(0);
    if (!desktop)
      await expect(
        section.getByText(zhCN["desktop.browserOnly"], { exact: true }),
      ).toBeVisible();
    else
      expect(
        await page.evaluate(() => window.workbenchFixture.windowSizeRequests),
      ).toEqual([]);
  });
}

test("both scrollbars use thin arrowless tracks and fade after the pointer leaves", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await seed(page, { motion: "full" });
  await page.goto("./#/settings");
  const navigation = page.locator(".app-sidebar-navigation");
  const main = page.locator("main");
  await expect(
    page.getByRole("heading", { name: "Settings", exact: true, level: 1 }),
  ).toBeVisible();
  for (const region of [navigation, main]) {
    const style = await region.evaluate((element) => ({
      width: getComputedStyle(element, "::-webkit-scrollbar").width,
      arrows: getComputedStyle(element, "::-webkit-scrollbar-button").display,
    }));
    expect(style).toEqual({ width: "8px", arrows: "none" });
  }
  const scrollbarOpacity = () =>
    navigation.evaluate((element) => {
      const property = "--app-scrollbar-opacity";
      return {
        region: Number(getComputedStyle(element).getPropertyValue(property)),
        thumb: Number(
          getComputedStyle(
            element,
            "::-webkit-scrollbar-thumb",
          ).getPropertyValue(property),
        ),
        contents: Number(
          getComputedStyle(element.firstElementChild!).getPropertyValue(
            property,
          ),
        ),
      };
    });
  await navigation.hover();
  await expect
    .poll(scrollbarOpacity)
    .toEqual({ region: 0.2, thumb: 0.2, contents: 0.18 });
  await page.mouse.move(10, 10);
  await expect
    .poll(scrollbarOpacity)
    .toEqual({ region: 0, thumb: 0, contents: 0.18 });
});

test("native gallery selection, rename and deletion keep window metadata separate from the selected Host reference", async ({
  page,
}) => {
  await seedMediaFixture(page, { theme: "dark" });
  await page.goto("./#/settings");
  const first = await chooseFixtureMedia(
    page,
    await colorMedia(page, "sky.png", "#94bddc"),
  );
  await expect(
    page.getByRole("button", { name: "Use wallpaper: sky.png", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const second = await chooseFixtureMedia(
    page,
    await colorMedia(page, "rose.png", "#d8a4b2"),
  );
  await expect(
    page.getByRole("button", { name: "Use wallpaper: rose.png", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Use wallpaper: sky.png", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.settingsWrites.at(-1)?.background,
      ),
    )
    .toEqual({ kind: "media", reference: first, fit: "cover" });
  await page
    .getByRole("button", { name: "Rename wallpaper: sky.png", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Wallpaper name", exact: true })
    .fill("Morning sky");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    page.getByRole("button", {
      name: "Use wallpaper: Morning sky",
      exact: true,
    }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Remove wallpaper: rose.png", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Remove wallpaper", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Use wallpaper: rose.png", exact: true }),
  ).toHaveCount(0);
  const retained = await page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("workbench-native-fixture")!),
  );
  expect(retained.client.state.gallery).toEqual([
    { name: "Morning sky", reference: first },
  ]);
  expect(retained.settings.document.value.background.reference).toEqual(first);
  expect(retained.settings.document.value.background.reference).not.toEqual(
    second,
  );
  await page.reload();
  await expect(
    page.getByRole("button", {
      name: "Use wallpaper: Morning sky",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
});

test("full screen menu and F11 share real fullscreen state and restore the sidebar", async ({
  page,
}) => {
  await seed(page, { sidebarCollapsed: true, sidebarWidth: 280 });
  await page.goto("./#/settings");
  await page.getByRole("button", { name: "View", exact: true }).click();
  const fullscreen = page.getByRole("menuitem", {
    name: /Immersive fullscreen/,
  });
  await expect(fullscreen).toContainText("F11");
  await fullscreen.click();
  await expect(page.locator(".app-shell")).toHaveClass(/app-shell-immersive/);
  expect(
    await page.evaluate(
      () => document.fullscreenElement === document.documentElement,
    ),
  ).toBe(true);
  await expect(page.locator(".app-chrome")).toBeHidden();
  await expect(page.locator("#app-sidebar")).toBeHidden();
  const full = await page.locator("main").boundingBox();
  expect(full?.x).toBe(0);
  expect(full?.y).toBe(0);
  await page.mouse.move(640, 1);
  await expect(page.locator(".app-chrome")).toBeVisible();
  await page
    .getByRole("button", { name: "Exit fullscreen", exact: true })
    .click();
  await expect(page.locator(".app-shell")).not.toHaveClass(
    /app-shell-immersive/,
  );
  await expect(page.locator("#app-sidebar")).toHaveAttribute(
    "data-collapsed",
    "true",
  );
  await page.keyboard.press("F11");
  await expect(page.locator(".app-shell")).toHaveClass(/app-shell-immersive/);
  await page.keyboard.press("Escape");
  await expect(page.locator(".app-shell")).not.toHaveClass(
    /app-shell-immersive/,
  );
  const settings = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key)!).state.preferences,
    clientStateKey,
  );
  expect(settings.sidebarCollapsed).toBe(true);
  expect(settings.sidebarWidth).toBe(280);
  await expect(page.locator(".app-chrome")).toBeVisible();
});

test("immersive edges animate over the content and keep portalled menus usable", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await seed(page, {
    motion: "full",
    sidebarWidth: 280,
    sidebarCollapsed: false,
    background: "aurora",
  });
  await page.goto("./#/settings");
  await page.mouse.move(640, 400);
  await page.keyboard.press("F11");
  const chrome = page.locator("#app-chrome");
  const sidebar = page.locator("#app-sidebar");
  const main = page.locator("main");
  await expect(chrome).toBeHidden();
  await expect(sidebar).toBeHidden();
  await main.evaluate((node) => node.scrollTo(0, 80));
  const layout = () =>
    main.evaluate((node) => ({
      x: node.getBoundingClientRect().x,
      y: node.getBoundingClientRect().y,
      width: node.clientWidth,
      height: node.clientHeight,
      scroll: node.scrollTop,
      reading: document
        .querySelector("[data-window-reading-surface]")!
        .getBoundingClientRect()
        .toJSON(),
    }));
  const before = await layout();
  expect(before.x).toBe(0);
  expect(before.y).toBe(0);

  await page.mouse.move(1, 250);
  await expect(sidebar).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  expect(
    await sidebar.evaluate((node) => getComputedStyle(node).transitionProperty),
  ).toContain("transform");
  expect(await layout()).toEqual(before);
  await page.screenshot({ path: testInfo.outputPath("immersive-left.png") });
  // iframe 有独立事件树；直接移入后也要能收起应用导航。
  await main.evaluate((node) => {
    const frame = document.createElement("iframe");
    frame.dataset.immersiveProbe = "";
    frame.title = "Embedded pointer boundary";
    frame.srcdoc = "<p>Embedded content</p>";
    frame.style.cssText =
      "position:fixed;top:300px;right:60px;width:300px;height:150px;border:0";
    node.append(frame);
  });
  await page.mouse.move(1000, 350);
  await expect(sidebar).toBeHidden();
  await page
    .locator("[data-immersive-probe]")
    .evaluate((node) => node.remove());

  await page.mouse.move(640, 1);
  await expect(chrome).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  await expect(
    page.getByRole("button", { name: "Exit fullscreen", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "View", exact: true }).click();
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitemcheckbox", { name: /Show menu bar/ }).hover();
  await expect(chrome).toHaveCSS("opacity", "1");
  await page.screenshot({ path: testInfo.outputPath("immersive-top.png") });
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(page.locator(".app-shell")).toHaveClass(/app-shell-immersive/);
  const help = chrome.getByRole("button", {
    name: "Help",
    exact: true,
  });
  await help.focus();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitem", { name: /About/ }).hover();
  await expect(chrome).toHaveCSS("opacity", "1");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(help).toBeFocused();
  await expect(page.locator(".app-shell")).toHaveClass(/app-shell-immersive/);
  await main.focus();
  await page.mouse.move(640, 400);
  await expect(chrome).toBeHidden();
  expect(await layout()).toEqual(before);

  await page
    .getByRole("button", { name: "Show menu and window controls" })
    .focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "File", exact: true }),
  ).toBeFocused();
  await page.mouse.move(640, 400);
  await expect(chrome).toBeVisible();
  await page.keyboard.press("F11");
  await expect(page.locator(".immersive-edge")).toHaveCount(0);
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");
  await expect(sidebar).toHaveCSS("width", "280px");
});

test("immersive title bar stays open on the topmost pixel across WebView boundary events", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await seed(page, { motion: "full" });
  await page.goto("./#/settings");
  await page.mouse.move(640, 400);
  await page.keyboard.press("F11");
  const chrome = page.locator("#app-chrome");
  const edge = page.getByRole("button", {
    name: "Show menu and window controls",
  });
  await expect(chrome).toBeHidden();
  const reveal = async () => {
    await page.mouse.move(640, 400);
    await page.mouse.move(640, 0);
    await expect(chrome).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
    await expect(chrome).toHaveCSS("opacity", "1");
  };
  const staysOpen = async (target = edge) => {
    // 持续取样覆盖收起延迟和退出动画，避免只检查刚被唤出的瞬间。
    const stable = await target.evaluate(async (trigger) => {
      const panel = document.getElementById(
        trigger.getAttribute("aria-controls")!,
      )!;
      const until = performance.now() + 650;
      return new Promise<boolean>((resolve) => {
        const sample = () => {
          const style = getComputedStyle(panel);
          if (
            trigger.getAttribute("aria-expanded") !== "true" ||
            style.visibility !== "visible" ||
            style.opacity !== "1"
          ) {
            resolve(false);
          } else if (performance.now() >= until) resolve(true);
          else requestAnimationFrame(sample);
        };
        sample();
      });
    });
    expect(
      stable,
      "the revealed panel remains fully open while the pointer rests at the window edge",
    ).toBe(true);
  };
  await reveal();
  await staysOpen();
  // 模拟 WebView 在客户区与系统顶边之间交接指针；不改变实际鼠标位置。
  for (const clientY of [0, -1]) {
    await page.evaluate((clientY) => {
      const leave = () =>
        new PointerEvent("pointerleave", {
          pointerType: "mouse",
          clientX: 640,
          clientY,
        });
      document.documentElement.dispatchEvent(leave());
      document.getElementById("app-chrome")!.dispatchEvent(leave());
      document
        .querySelector('.immersive-edge[data-edge="top"]')!
        .dispatchEvent(leave());
    }, clientY);
    await staysOpen();
  }
  await page.locator("main").evaluate((node) => {
    const frame = document.createElement("iframe");
    frame.dataset.immersiveProbe = "";
    frame.title = "Embedded pointer boundary";
    frame.srcdoc = "<p>Embedded content</p>";
    frame.style.cssText =
      "position:fixed;top:300px;right:60px;width:300px;height:150px;border:0";
    node.append(frame);
  });
  await page
    .frameLocator("[data-immersive-probe]")
    .getByText("Embedded content")
    .waitFor();
  await page.mouse.move(1000, 350);
  await expect(chrome).toBeHidden();
  await page
    .locator("[data-immersive-probe]")
    .evaluate((node) => node.remove());

  await reveal();
  await page.evaluate(() =>
    document.documentElement.dispatchEvent(
      new PointerEvent("pointerleave", {
        pointerType: "mouse",
        clientX: 640,
        clientY: -20,
      }),
    ),
  );
  await expect(chrome).toBeHidden();
  await reveal();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(chrome).toBeHidden();

  await page.mouse.move(0, 250);
  const sidebar = page.locator("#app-sidebar");
  await expect(sidebar).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 0)");
  await page.evaluate(() =>
    document.documentElement.dispatchEvent(
      new PointerEvent("pointerleave", {
        pointerType: "mouse",
        clientX: 0,
        clientY: 250,
      }),
    ),
  );
  await staysOpen(
    page.getByRole("button", { name: "Show navigation", exact: true }),
  );
  await page.mouse.move(640, 400);
  await expect(sidebar).toBeHidden();
});

test("immersive navigation supports narrow screens and reduced motion without changing preferences", async ({
  page,
}) => {
  await page.setViewportSize({ width: 620, height: 760 });
  await seed(page, {
    motion: "reduced",
    sidebarCollapsed: true,
    sidebarWidth: 280,
  });
  await page.goto("./#/settings");
  await page.mouse.move(400, 400);
  await page.keyboard.press("F11");
  const sidebar = page.locator("#app-sidebar");
  await page
    .getByRole("button", { name: "Show navigation", exact: true })
    .focus();
  await page.keyboard.press("Enter");
  await expect(sidebar).toBeVisible();
  await expect(
    sidebar.getByRole("button", { name: "Expand sidebar" }),
  ).toBeFocused();
  expect(
    await sidebar.evaluate((node) =>
      getComputedStyle(node)
        .transitionDuration.split(",")
        .every((value) => parseFloat(value) <= 0.001),
    ),
  ).toBe(true);
  await page.locator("main").focus();
  await expect(sidebar).toBeHidden();
  await page
    .getByRole("button", { name: "Show menu and window controls" })
    .focus();
  await page.keyboard.press("Enter");
  const chrome = page.locator("#app-chrome");
  await expect(chrome).toBeVisible();
  expect(
    await chrome.evaluate((node) =>
      getComputedStyle(node)
        .transitionDuration.split(",")
        .every((value) => parseFloat(value) <= 0.001),
    ),
  ).toBe(true);
  await page
    .getByRole("button", { name: "Exit fullscreen", exact: true })
    .click();
  await expect(page.locator(".app-shell")).not.toHaveClass(
    /app-shell-immersive/,
  );
  await expect(sidebar).toBeHidden();
  await page.keyboard.press("F11");
  await expect(chrome).toBeHidden();
  await expect(sidebar).toBeHidden();
  await page.keyboard.press("Escape");
  const settings = await page.evaluate(
    (key) => JSON.parse(sessionStorage.getItem(key)!).state.preferences,
    clientStateKey,
  );
  expect(settings.sidebarCollapsed).toBe(true);
  expect(settings.sidebarWidth).toBe(280);
});

test.describe("immersive touch navigation", () => {
  test.use({ hasTouch: true });
  test("touch edges finish their tap before moving focus into the revealed panel", async ({
    page,
  }) => {
    await seed(page);
    await page.goto("./#/settings");
    // Park the hybrid profile's mouse clear of either touch edge.
    await page.locator("main").hover();
    await page.keyboard.press("F11");
    expect(await page.evaluate(() => matchMedia("(hover: none)").matches)).toBe(
      true,
    );
    const navigation = page.getByRole("button", {
      name: "Show navigation",
      exact: true,
    });
    await navigation.tap();
    await expect(page.locator("#app-sidebar")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Expand sidebar" }),
    ).toBeFocused();
    await expect(page.locator("#app-chrome")).toBeHidden();
    const chrome = page.getByRole("button", {
      name: "Show menu and window controls",
    });
    await chrome.tap();
    await expect(
      page.getByRole("button", { name: "File", exact: true }),
    ).toBeFocused();
    await page
      .getByRole("button", { name: "Exit fullscreen", exact: true })
      .tap();
    await expect(page.locator(".immersive-edge")).toHaveCount(0);
  });
});

test("cancelling the native media picker keeps the current resolved image and Host selection", async ({
  page,
}) => {
  await seedMediaFixture(page);
  await page.goto("./#/settings");
  await chooseFixtureMedia(
    page,
    await colorMedia(page, "landscape.png", "#9abbd1"),
  );
  const image = page.locator("[data-custom-background]");
  await expect(image).toBeVisible();
  const source = await image.getAttribute("src");
  const before = await page.evaluate(
    () => window.workbenchFixture.settingsWrites.length,
  );
  await page
    .getByRole("button", { name: "Add wallpapers", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Add wallpapers", exact: true }),
  ).toBeEnabled();
  await expect(image).toHaveAttribute("src", source!);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.length),
  ).toBe(before);
  await expect(
    page.getByRole("button", {
      name: "Use wallpaper: landscape.png",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
});

for (const theme of ["light", "dark"]) {
  test(`skin intensity has eleven stops, full wallpaper with protected reading surfaces, and persists: ${theme}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({
      width: theme === "light" ? 880 : 1280,
      height: 900,
    });
    await seedMediaFixture(page, { theme: theme as "light" | "dark" });
    await page.goto("./#/settings");
    const slider = page.getByRole("slider", {
      name: "Wallpaper visibility",
      exact: true,
    });
    await expect(slider).toHaveAttribute("aria-valuenow", "50");
    const source = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 800;
      canvas.height = 500;
      const context = canvas.getContext("2d")!;
      const gradient = context.createLinearGradient(0, 0, 800, 500);
      gradient.addColorStop(0, "#205b86");
      gradient.addColorStop(0.5, "#a55476");
      gradient.addColorStop(1, "#ecb65c");
      context.fillStyle = gradient;
      context.fillRect(0, 0, 800, 500);
      return canvas.toDataURL("image/png").split(",")[1]!;
    });
    await chooseFixtureMedia(page, {
      name: "intensity.png",
      mimeType: "image/png",
      buffer: Buffer.from(source, "base64"),
    });
    await expect(page.locator("html")).toHaveAttribute(
      "data-background",
      "custom",
    );
    const layers = () =>
      page.evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        const nodes = [
          document.querySelector(".app-title-bar")!,
          document.querySelector(".app-sidebar")!,
          document.querySelector(".app-main")!,
          document
            .querySelector("#settings-backgroundIntensity")!
            .closest('[data-surface="panel"]')!,
        ];
        const readingSurfaceColor = getComputedStyle(
          document.querySelector("[data-window-reading-surface]")!,
        ).backgroundColor;
        const surfaces = nodes.map((node) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = node.matches("main")
            ? readingSurfaceColor
            : getComputedStyle(node).backgroundColor;
          context.fillRect(0, 0, 1, 1);
          return context.getImageData(0, 0, 1, 1).data[3]! / 255;
        });
        return {
          image: Number(
            getComputedStyle(
              document.querySelector("[data-custom-background]")!,
            ).opacity,
          ),
          surfaces,
        };
      });
    await slider.press("Home");
    await expect.poll(layers).toEqual({ image: 0, surfaces: [1, 1, 1, 1] });
    let previous = await layers();
    expect(previous).toEqual({ image: 0, surfaces: [1, 1, 1, 1] });
    await page.screenshot({
      path: testInfo.outputPath(`intensity-${theme}-0.png`),
    });
    for (let value = 10; value <= 100; value += 10) {
      await slider.press("ArrowRight");
      await expect(slider).toHaveAttribute("aria-valuenow", String(value));
      await expect(slider).toHaveAttribute(
        "aria-valuetext",
        `${value}% · Stop ${value / 10 + 1} of 11`,
      );
      await expect.poll(async () => (await layers()).image).toBe(value / 100);
      const actual = await layers();
      expect(actual.image).toBeGreaterThan(previous.image);
      // 滑条控制壁纸显现，文字所在的表面继续保留阅读保护。
      for (const alpha of actual.surfaces) {
        expect(alpha).toBeGreaterThan(0);
        expect(alpha).toBeLessThan(1);
      }
      expect(actual.image * (1 - actual.surfaces[2]!)).toBeGreaterThan(
        previous.image * (1 - previous.surfaces[2]!),
      );
      if (value === 50) {
        expect(actual.surfaces[3]).toBeLessThan(0.5);
        await page.screenshot({
          path: testInfo.outputPath(`intensity-${theme}-50.png`),
        });
      }
      previous = actual;
    }
    const fullyShown = await layers();
    expect(fullyShown.image).toBe(1);
    for (const alpha of fullyShown.surfaces) {
      expect(alpha).toBeGreaterThan(0);
      expect(alpha).toBeLessThan(1);
    }
    await page.screenshot({
      path: testInfo.outputPath(`intensity-${theme}-100.png`),
    });
    const range = page.locator(
      '#settings-backgroundIntensity [data-slot="slider"]',
    );
    await range.evaluate(async (node) => {
      // 原始指针拖动不做可操作性检查，先移到视口中部以避开右下角导入通知。
      node.scrollIntoView({
        block: "center",
        inline: "nearest",
        behavior: "instant",
      });
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
    const track = await range.boundingBox();
    expect(track).not.toBeNull();
    await page.mouse.move(
      track!.x + track!.width / 2,
      track!.y + track!.height / 2,
    );
    await page.mouse.down();
    await page.mouse.move(
      track!.x + track!.width * 0.8,
      track!.y + track!.height / 2,
    );
    await page.mouse.up();
    await expect(slider).toHaveAttribute("aria-valuenow", "80");
    const dimensions = await page.locator("main").evaluate((node) => ({
      width: node.clientWidth,
      content: node.scrollWidth,
    }));
    expect(dimensions.content).toBeLessThanOrEqual(dimensions.width + 1);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            JSON.parse(sessionStorage.getItem("workbench-native-fixture")!)
              .settings.document.value.backgroundIntensity,
        ),
      )
      .toBe(80);
    await page.reload();
    await expect(slider).toHaveAttribute("aria-valuenow", "80");
    await page
      .locator('label:has(input[name="background-skin"][value="plain"])')
      .click();
    await expect(slider).toHaveAttribute("data-disabled");
  });

  test(
    "eight linework skins share their previews and follow the theme: " + theme,
    async ({ page }, testInfo) => {
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.emulateMedia({
        colorScheme: theme === "dark" ? "light" : "dark",
      });
      await seed(page, { theme, backgroundIntensity: 50 });
      await page.goto("./#/settings");
      const sources: string[] = [];
      for (const kind of [
        "aurora",
        "dune",
        "inkwash",
        "starlight",
        "sakura",
        "moonlit",
        "botanical",
        "cloudscape",
      ]) {
        await page
          .locator(
            'label:has(input[name="background-skin"][value="' + kind + '"])',
          )
          .click();
        const actual = page.locator("[data-window-background] .skin-scene");
        const preview = page.locator(
          '.skin-gallery [data-pattern="' + kind + '"] .skin-scene',
        );
        const source = await preview.evaluate(
          (element) => getComputedStyle(element).maskImage,
        );
        sources.push(source);
        await expect(actual).toHaveCSS("mask-image", source);
        await expect(actual).toHaveCSS("filter", "none");
        const contrast = await actual.evaluate(async (element) => {
          const style = getComputedStyle(element);
          const image = new Image();
          image.src = style.maskImage.slice(5, -2);
          await image.decode();
          const mask = document.createElement("canvas");
          mask.width = 160;
          mask.height = 100;
          const inkContext = mask.getContext("2d")!;
          inkContext.drawImage(image, 0, 0, 160, 100);
          inkContext.globalCompositeOperation = "source-in";
          inkContext.fillStyle = style.backgroundColor;
          inkContext.fillRect(0, 0, 160, 100);
          const canvas = document.createElement("canvas");
          canvas.width = 160;
          canvas.height = 100;
          const context = canvas.getContext("2d")!;
          context.fillStyle = getComputedStyle(
            element.parentElement!,
          ).backgroundColor;
          context.fillRect(0, 0, 160, 100);
          context.globalAlpha = Number(style.opacity);
          context.drawImage(mask, 0, 0);
          context.globalAlpha = 1;
          context.fillStyle = getComputedStyle(
            document.querySelector("[data-window-reading-surface]")!,
          ).backgroundColor;
          context.fillRect(0, 0, 160, 100);
          const backdrop = context.getImageData(0, 0, 160, 100).data;
          context.globalAlpha = 1;
          context.fillStyle = getComputedStyle(
            document.documentElement,
          ).getPropertyValue("--muted-foreground");
          context.fillRect(0, 0, 1, 1);
          const foreground = context.getImageData(0, 0, 1, 1).data;
          const luminance = (r: number, g: number, b: number) =>
            [r, g, b].reduce((sum, value, i) => {
              const c = value / 255;
              return (
                sum +
                (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4) *
                  [0.2126, 0.7152, 0.0722][i]!
              );
            }, 0);
          const text = luminance(
            foreground[0]!,
            foreground[1]!,
            foreground[2]!,
          );
          let minimum = Infinity;
          for (let i = 0; i < backdrop.length; i += 4) {
            const background = luminance(
              backdrop[i]!,
              backdrop[i + 1]!,
              backdrop[i + 2]!,
            );
            minimum = Math.min(
              minimum,
              (Math.max(text, background) + 0.05) /
                (Math.min(text, background) + 0.05),
            );
          }
          return minimum;
        });
        expect(
          contrast,
          kind + " keeps secondary text readable",
        ).toBeGreaterThanOrEqual(4.5);
      }
      expect(new Set(sources).size).toBe(8);
      const ink = page.locator("[data-window-background] .skin-scene");
      const original = await ink.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      await page
        .locator("#settings-accent")
        .getByRole("button", { name: "Blue", exact: true })
        .click();
      await expect(ink).not.toHaveCSS("background-color", original);
      const blue = await ink.evaluate(
        (element) => getComputedStyle(element).backgroundColor,
      );
      await page
        .locator("#settings-accent")
        .getByRole("button", { name: "Rose", exact: true })
        .click();
      await expect(ink).not.toHaveCSS("background-color", blue);
      await expect(page.locator(".app-title-bar")).toHaveCSS(
        "backdrop-filter",
        "none",
      );
      const transparency = await page.locator("html").evaluate(() => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        return [
          ".app-title-bar",
          ".app-sidebar",
          "[data-window-reading-surface]",
        ].map((selector) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = getComputedStyle(
            document.querySelector(selector)!,
          ).backgroundColor;
          context.fillRect(0, 0, 1, 1);
          return context.getImageData(0, 0, 1, 1).data[3]! / 255;
        });
      });
      // 导航与页面沿相同材质公式透色，不重新引入额外不透明度下限。
      for (const opacity of transparency.slice(0, 2)) {
        expect(opacity).toBeCloseTo(transparency[2]!, 2);
        expect(opacity).toBeGreaterThan(0);
        expect(opacity).toBeLessThan(1);
      }
      await page
        .locator(".skin-gallery")
        .screenshot({ path: testInfo.outputPath("skins-" + theme + ".png") });
      await page.screenshot({
        path: testInfo.outputPath("window-" + theme + ".png"),
      });
    },
  );
}

for (const profile of [
  {
    name: "zh-light",
    language: "zh",
    theme: "light",
    width: 1280,
    height: 820,
    sidebarWidth: 224,
    fontSize: "md",
  },
  {
    name: "en-dark",
    language: "en",
    theme: "dark",
    width: 1280,
    height: 820,
    sidebarWidth: 224,
    fontSize: "md",
  },
  {
    name: "zh-compact-wide-sidebar",
    language: "zh",
    theme: "light",
    width: 880,
    height: 600,
    sidebarWidth: 360,
    fontSize: "lg",
  },
  {
    name: "en-mobile-large-font",
    language: "en",
    theme: "dark",
    width: 390,
    height: 844,
    sidebarWidth: 224,
    fontSize: "lg",
  },
]) {
  test(
    "all routes remain readable without horizontal overflow: " + profile.name,
    async ({ page }, testInfo) => {
      test.setTimeout(90_000);
      await page.setViewportSize({
        width: profile.width,
        height: profile.height,
      });
      await seed(page, { ...profile, background: "aurora" });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      for (const route of routes) {
        await page.goto("./#" + route);
        await expectRouteReady(page, route);
        const dimensions = await page.locator("main").evaluate((element) => ({
          viewport: element.clientWidth,
          content: element.scrollWidth,
          height: element.clientHeight,
          documentScroll: document.scrollingElement?.scrollTop,
        }));
        expect(
          dimensions.content,
          profile.name + " " + route,
        ).toBeLessThanOrEqual(dimensions.viewport + 1);
        expect(dimensions.height).toBeGreaterThan(250);
        expect(dimensions.documentScroll).toBe(0);
        if (["/", "/settings"].includes(route)) {
          await page.screenshot({
            path: testInfo.outputPath(
              (route === "/" ? "home" : route.slice(1)) + ".png",
            ),
          });
        }
      }
      expect(errors).toEqual([]);
    },
  );
}
