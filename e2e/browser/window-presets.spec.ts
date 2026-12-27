/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import {
  clientStateKey,
  previewSettingsKey,
  seedBrowserSettings,
} from "./browser-settings.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

async function openSettings(page: Page, language: "zh" | "en" = "en") {
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    language,
    motion: "reduced",
    theme: language === "en" ? "dark" : "light",
  });
  await page.goto("./#/settings");
  await expect(page.locator('[data-window-preset="standard"]')).toBeEnabled();
}
const sizes = (page: Page) =>
  page.evaluate(() => window.workbenchFixture.windowSizeRequests);

test("window presets ignore a held key moved from another control", async ({
  page,
}) => {
  await openSettings(page);
  await page.evaluate(() => {
    window.workbenchFixture.writeWindowGeometry = async (g) => g;
  });
  const target = page.locator('[data-window-preset="comfortable"]');
  await page.locator('[data-window-position="remember"]').focus();
  await page.keyboard.down("Enter");
  await target.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await sizes(page)).toEqual([]);
  await target.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  expect(await sizes(page)).toEqual([]);
  await target.press("Enter");
  await expect.poll(() => sizes(page)).toEqual([[1280, 800]]);
  await expect(target).toHaveAttribute("aria-pressed", "true");
  await expect(target).toBeFocused();
  // 最大化时重新选择同一预设也可以还原窗口，保留明确的新按键。
  await target.press("Enter");
  await expect
    .poll(() => sizes(page))
    .toEqual([
      [1280, 800],
      [1280, 800],
    ]);
});

test("window presets keep focus during writes and use the OS result", async ({
  page,
}) => {
  await openSettings(page);
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.writeWindowGeometry = async (g) => {
      await new Promise<void>((resolve) => {
        f.releaseWindowGeometry = resolve;
      });
      return { ...g, width: 1272, height: 792 };
    };
  });
  const target = page.locator('[data-window-preset="comfortable"]');
  await target.press("Enter");
  await expect.poll(() => sizes(page)).toEqual([[1280, 800]]);
  await expect(target).toBeDisabled();
  await expect(target).toBeFocused({ timeout: 1800 });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await page.evaluate(() => window.workbenchFixture.releaseWindowGeometry?.());
  await expect(page.getByText("Current size 1272 × 792")).toBeVisible();
  await expect(target).toBeFocused();
  await expect(
    page.locator("[data-window-preset][aria-pressed=true]"),
  ).toHaveCount(0);
  expect(await sizes(page)).toEqual([[1280, 800]]);
});

for (const language of ["zh", "en"] as const) {
  const zh = language === "zh";
  const t = zh ? zhCN : en;
  test(`window presets distinguish reading from applying after failure (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: zh ? 360 : 840, height: 670 });
    await seedWorkbenchFixture(page, {
      language,
      currentPage: "settings",
      motion: "reduced",
      theme: zh ? "light" : "dark",
      sharedSettings: { fontSize: "lg" },
    });
    await page.goto("./#/settings?focus=window");
    const section = page.locator("#settings-windowSize");
    await expect(section).toBeFocused();
    await page.evaluate(() => {
      window.workbenchFixture.writeWindowGeometry = async () => {
        throw { code: "WINDOW_ERROR" };
      };
    });
    const target = section.locator('[data-window-preset="compact"]');
    await expect(target).toBeEnabled();
    await target.press("Enter");
    const alert = section.getByRole("alert");
    const retry = section.getByRole("button", {
      name: t["settings.windowReadAgain"],
      exact: true,
    });
    await expect(retry).toBeFocused();
    await expect(alert).toHaveText(t["settings.windowResizeFailed"]);
    await expect(retry).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("size-failure-" + language + ".png"),
    });
    const toasts = page.locator('[data-sonner-toast][data-type="error"]');
    expect(await toasts.count()).toBe(0);
    await page.evaluate(() => {
      const f = window.workbenchFixture;
      f.readWindowGeometry = async (g) => {
        await new Promise<void>((resolve) => {
          f.releaseWindowGeometry = resolve;
        });
        return {
          ...g,
          width: 1000,
          height: 700,
          maxWidth: 1000,
          maxHeight: 700,
        };
      };
    });
    await retry.press("Enter");
    await expect(retry).toBeDisabled();
    await expect(retry).toBeFocused();
    await expect(section.getByRole("status")).toHaveText(
      t["settings.windowChecking"],
    );
    await expect(alert).toHaveCount(0);
    await page.keyboard.press("Space");
    await page.evaluate(() =>
      window.workbenchFixture.releaseWindowGeometry?.(),
    );
    await expect(
      section.getByText("1000 × 700", { exact: true }),
    ).toBeVisible();
    await expect(section).toBeFocused();
    await expect(alert).toHaveCount(0);
    await expect(
      section.locator('[data-window-preset="comfortable"]'),
    ).toBeDisabled();
    await expect(
      section.getByText(t["settings.windowSizeFitted"]),
    ).toBeVisible();
    await expect(
      section.locator('[data-window-preset="standard"]'),
    ).toHaveAttribute("aria-pressed", "true");
    await page.screenshot({
      path: info.outputPath("fitted-" + language + ".png"),
    });
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tooltip")).toHaveText(
      t["settings.windowPresetUnavailable"],
    );
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    expect(await sizes(page)).toEqual([[960, 640]]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("window presets keep a keyboard destination when a screen change removes a choice", async ({
  page,
}) => {
  await openSettings(page);
  const large = page.locator('[data-window-preset="comfortable"]');
  await large.focus();
  await page.evaluate(() => {
    window.workbenchFixture.readWindowGeometry = async (g) => ({
      ...g,
      width: 1000,
      height: 700,
      maxWidth: 1000,
      maxHeight: 700,
    });
    window.dispatchEvent(new Event("focus"));
  });
  await expect(page.getByText("Current size 1000 × 700")).toBeVisible();
  await expect(large).toBeDisabled();
  await expect(page.locator("#settings-windowSize")).toBeFocused({
    timeout: 1800,
  });
  await page.keyboard.press("Tab");
  await expect(page.locator('[data-window-preset="compact"]')).toBeFocused();
  expect(await sizes(page)).toEqual([]);
});

test("window presets leave a new target alone after a late failure", async ({
  page,
}) => {
  await openSettings(page);
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.writeWindowGeometry = async () => {
      await new Promise<void>((resolve) => {
        f.releaseWindowGeometry = resolve;
      });
      throw { code: "WINDOW_ERROR" };
    };
  });
  const button = page.locator('[data-window-preset="comfortable"]');
  await button.press("Enter");
  await expect.poll(() => sizes(page)).toEqual([[1280, 800]]);
  const search = page.getByRole("searchbox", { name: "Search settings" });
  await search.focus();
  await page.evaluate(() => window.workbenchFixture.releaseWindowGeometry?.());
  const reread = page
    .locator("#settings-windowSize")
    .getByRole("button", { name: en["settings.windowReadAgain"] });
  const notice = page.locator('[data-sonner-toast][data-type="error"]');
  await expect(reread).toBeVisible();
  await expect(notice).toHaveText(en["settings.windowResizeFailed"]);
  await expect(search).toBeFocused();
  await reread.press("Enter");
  await expect(notice).toHaveCount(0);
  await expect(page.locator("#settings-windowSize")).toBeFocused();
  expect(await sizes(page)).toEqual([[1280, 800]]);
});

test("window presets distinguish startup position from resizing", async ({
  page,
}) => {
  await openSettings(page);
  const from = page.locator('[data-window-position="remember"]');
  const center = page.locator('[data-window-position="center"]');
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.clientStateWrites.map(
        (s) => s.preferences.windowPosition,
      ),
    );
  await from.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(center).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(center).not.toBeChecked({ timeout: 1800 });
  expect(await writes()).toEqual([]);
  await center.press("Enter");
  await expect.poll(writes).toEqual(["center"]);
  await expect(center).toBeFocused();
  expect(await sizes(page)).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites),
  ).toEqual([]);
  await page.reload();
  await expect(center).toBeChecked();
});

for (const language of ["en", "zh"] as const) {
  test(`short settings search keeps the preset heading visible and returns to search (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({
      width: language === "en" ? 360 : 400,
      height: 260,
    });
    await openSettings(page, language);
    const input = page.getByRole("searchbox", { name: t["settings.search"] });
    const target = page.locator("#settings-windowSize");
    const first = target.locator('[data-window-preset="compact"]');
    await input.fill(t["settings.windowSize"]);
    await page.keyboard.down("Enter");
    try {
      await expect(target).toBeFocused();
      await page.screenshot({
        path: info.outputPath("short-preset.png"),
        animations: "disabled",
      });
      await expect(
        target.getByText(t["settings.windowSize"], { exact: true }),
      ).toBeInViewport({ ratio: 1 });
      await expect(
        target.getByText(t["settings.windowSizeHint"]),
      ).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Tab");
      await expect(first).toBeFocused();
      await expect(first).toBeInViewport({ ratio: 1 });
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await page.keyboard.press("Control+,");
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("");
    await expect(input).toBeInViewport({ ratio: 1 });
    expect(await sizes(page)).toEqual([]);
  });

  test(`window presets show timing and search targets in ${language}`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({ width: 880, height: 580 });
    await openSettings(page, language);
    const presets = page.getByRole("group", {
      name: t["settings.windowSize"],
      exact: true,
    });
    await presets.evaluate((el) =>
      el.parentElement?.scrollIntoView({ block: "start" }),
    );
    await page.screenshot({
      path: info.outputPath("preset-" + language + ".png"),
    });
    const input = page.getByRole("searchbox", { name: t["settings.search"] });
    await input.fill(t["settings.windowSize"]);
    await expect(
      page.getByRole("dialog", { name: t["settings.search"] }),
    ).toBeVisible();
    await input.press("Enter");
    await expect(page.locator("#settings-windowSize")).toBeFocused({
      timeout: 1800,
    });
    await expect(presets).toHaveAccessibleDescription(
      t["settings.windowSizeHint"],
    );
    await expect(
      page.locator("#settings-windowPosition").getByRole("radiogroup"),
    ).toHaveAccessibleDescription(t["settings.windowPositionHint"]);
    expect(await sizes(page)).toEqual([]);
  });
}
for (const language of ["en", "zh"] as const) {
  test(`browser window settings keep desktop actions read-only (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({
      width: language === "en" ? 320 : 390,
      height: 610,
    });
    await seedBrowserSettings(page, {
      language,
      fontSize: "lg",
      theme: language === "en" ? "dark" : "light",
      runInBackground: true,
      windowPosition: language === "en" ? "center" : "remember",
    });
    await page.goto("./#/settings?focus=windowPosition");
    const group = page.locator("#settings-window");
    const position = page.locator("#settings-windowPosition");
    await expect(position).toBeFocused();
    await page.screenshot({
      path: info.outputPath("browser-" + language + ".png"),
    });
    const saved = () =>
      page.evaluate(
        ([client, shared]) => [
          sessionStorage.getItem(client),
          localStorage.getItem(shared),
        ],
        [clientStateKey, previewSettingsKey] as const,
      );
    const before = await saved();
    await expect(
      group.locator("button,input,select,[role=radio],[role=switch]"),
    ).toHaveCount(0);
    await expect(group.getByRole("listitem")).toHaveCount(5);
    await expect(position).toHaveAccessibleDescription(
      t["desktop.browserOnly"],
    );
    await position.press("Enter");
    await position.click();
    const input = page.getByRole("searchbox", { name: t["settings.search"] });
    for (const [key, anchor] of [
      ["settings.windowPositionCenter", "windowPosition"],
      ["settings.windowSize", "windowSize"],
      ["desktop.windows", "windows"],
      ["desktop.autostart", "autostart"],
      ["desktop.background", "background"],
    ] as const) {
      await input.fill(t[key]);
      const result = page
        .getByRole("dialog", { name: t["settings.search"] })
        .getByRole("button")
        .first();
      await expect(result).toContainText(t["desktop.browserOnly"]);
      await input.press("Enter");
      const target = group.locator("#settings-" + anchor);
      await expect(target).toBeFocused();
      await expect(target).toBeInViewport();
      await expect(target).toHaveAccessibleDescription(
        t["desktop.browserOnly"],
      );
    }
    expect(
      await group.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    expect(await saved()).toEqual(before);
  });
}
