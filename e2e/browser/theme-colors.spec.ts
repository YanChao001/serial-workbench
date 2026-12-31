import { readFile } from "node:fs/promises";
import { appConfig } from "./json-fixtures";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
/// <reference lib="dom" />
import { expect, test, type Locator, type Page } from "@playwright/test";
import { PRESET_ACCENTS } from "../../src/lib/accent-colors";

const SETTINGS_KEY = `${appConfig.browserStorageNamespace}:preview-settings-v0`;

async function seed(page: Page, theme: "light" | "dark" = "light") {
  await seedBrowserSettings(page, {
    theme,
    background: "plain",
    accent: "neutral",
  });
}

function savedAccent(page: Page) {
  return page.evaluate((key) => {
    const document = JSON.parse(localStorage.getItem(key) ?? "{}");
    const settings = document.value;
    return {
      formatVersion: document.formatVersion,
      accent: settings.accent,
      customAccent: settings.customAccent,
    };
  }, SETTINGS_KEY);
}

function customTrigger(page: Page) {
  return page
    .locator("#settings-accent")
    .getByRole("button", { name: "Custom", exact: true });
}

async function openCustom(page: Page) {
  await customTrigger(page).click();
  const picker = page.getByRole("dialog", {
    name: "Custom accent",
    exact: true,
  });
  await expect(picker).toBeVisible();
  const controls = picker.getByRole("group", {
    name: "Pick a color",
    exact: true,
  });
  await expect(controls.getByRole("slider")).toHaveCount(3);
  for (const name of ["Hue", "Saturation", "Lightness"])
    await expect(
      controls.getByRole("slider", { name, exact: true }),
    ).toBeVisible();
  await expect(picker.locator('input[type="color"]')).toHaveCount(0);
  // 入场动画结束后留两帧给浮层定位，避免把尚未校准的位置当作溢出。
  await picker.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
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
  const bounds = await picker.boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds).not.toBeNull();
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height);
  return picker;
}

async function applyCustom(page: Page, color: string) {
  const picker = await openCustom(page);
  await picker
    .getByRole("textbox", { name: "HEX color", exact: true })
    .fill(color);
  await picker
    .getByRole("button", { name: "Apply color", exact: true })
    .click();
  await expect(picker).toHaveCount(0);
  await expect(page.locator("html")).toHaveAttribute("data-accent", "custom");
  await expect(customTrigger(page)).toHaveAttribute("aria-pressed", "true");
}

async function expectNoPageOverflow(page: Page) {
  const widths = await page.evaluate(() =>
    [
      document.documentElement,
      document.body,
      document.querySelector("main")!,
    ].map((element) => ({
      name: element.tagName,
      visible: element.clientWidth,
      content: element.scrollWidth,
    })),
  );
  for (const width of widths)
    expect(
      width.content,
      `${width.name} has horizontal overflow`,
    ).toBeLessThanOrEqual(width.visible + 1);
}

function primaryPixel(page: Page) {
  return colorPixel(page.locator("html"), "--primary");
}

function colorPixel(target: Locator, property = "background-color") {
  return target.evaluate((element, property) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.fillStyle = getComputedStyle(element)
      .getPropertyValue(property)
      .trim();
    context.fillRect(0, 0, 1, 1);
    return [...context.getImageData(0, 0, 1, 1).data].join(",");
  }, property);
}

for (const language of ["en", "zh"] as const) {
  test(
    "plugin theme needs a new press and keeps its full label in " + language,
    async ({ page }, info) => {
      const zh = language === "zh";
      const reference = {
        packageId: "lab.bench",
        themeId: "lab.bench.night",
        archiveSha256: "d".repeat(64),
      };
      const theme = {
        ...reference,
        displayName: zh
          ? "港口设备联合调试实验室夜间长时间观测配色方案"
          : "Harbor diagnostic engineering laboratory – Night configuration",
        accent: "#3456AB",
      };
      await page.setViewportSize({ width: 355, height: 620 });
      await seedWorkbenchFixture(page, {
        currentPage: "settings",
        language,
        theme: zh ? "light" : "dark",
        sidebarCollapsed: true,
        nodeThemes: [theme],
        sharedSettings: { fontSize: "lg" },
      });
      await page.goto("./#/settings");
      const picker = page.getByRole("combobox", {
        name: zh ? "插件主题" : "Plugin theme",
      });
      const option = page.getByRole("option", { name: theme.displayName });
      const writes = () =>
        page.evaluate(() =>
          window.workbenchFixture.settingsWrites.map((s) => s.nodeTheme),
        );
      const checkLabel = async (state: string) => {
        await picker.scrollIntoViewIfNeeded();
        await page.screenshot({
          path: info.outputPath("plugin-" + state + "-" + language + ".png"),
        });
        await expectNoPageOverflow(page);
        expect(
          await picker.evaluate((trigger) =>
            [trigger, ...trigger.querySelectorAll("span")].every(
              (node) =>
                node.scrollWidth <= node.clientWidth + 1 &&
                node.scrollHeight <= node.clientHeight + 1,
            ),
          ),
        ).toBe(true);
      };
      await picker.focus();
      await page.keyboard.down("Enter");
      await expect(page.getByRole("option").first()).toBeFocused();
      await page.keyboard.press("End");
      await expect(option).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(option).toBeFocused({ timeout: 1500 });
      expect(await writes()).toEqual([]);
      await page.keyboard.down("Enter");
      await expect(picker).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(picker).toHaveAttribute("aria-expanded", "false");
      await expect(picker).toHaveText(theme.displayName);
      await expect.poll(writes).toEqual([reference]);
      await checkLabel("long");
      await page.evaluate(() => window.workbenchFixture.setNodeThemes([]));
      await expect(picker).toHaveText(
        zh
          ? "插件主题不可用，正在使用基础主题色。"
          : "Theme unavailable. Using base accent.",
      );
      await expect(picker).toBeFocused();
      await checkLabel("withdraw");
      await page.evaluate(
        (theme) => window.workbenchFixture.setNodeThemes([theme]),
        theme,
      );
      await expect(picker).toHaveText(theme.displayName);
      expect(await writes()).toEqual([reference]);
    },
  );
}

test("plugin theme retry and fallback keep focus without interrupting another control", async ({
  page,
}) => {
  const reference = {
    packageId: "lab.bench",
    themeId: "lab.bench.night",
    archiveSha256: "d".repeat(64),
  };
  const theme = { ...reference, displayName: "Harbor", accent: "#3456AB" };
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    nodeThemes: [theme],
    sharedSettings: { nodeTheme: reference },
  });
  await page.goto("./#/settings");
  const picker = page.getByRole("combobox", { name: "Plugin theme" });
  const retry = page.getByRole("button", { name: "Retry theme list" });
  const base = page.getByRole("button", { name: "Use base accent" });
  const font = page.locator("#settings-font").getByRole("combobox");
  const fail = () =>
    page.evaluate(
      (theme) => window.workbenchFixture.setNodeThemes([theme], true),
      theme,
    );
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.settingsWrites.map((s) => s.nodeTheme ?? null),
    );
  await picker.focus();
  await fail();
  await expect(retry).toBeFocused({ timeout: 2000 });
  await page.keyboard.down("Enter");
  await expect(picker).toBeFocused({ timeout: 2000 });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(picker).toHaveAttribute("aria-expanded", "false");
  await font.focus();
  await fail();
  await expect(base).toBeVisible();
  await expect(font).toBeFocused();
  await retry.focus();
  await page.keyboard.down("Space");
  await page.keyboard.press("Shift+Tab");
  await expect(base).toBeFocused();
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect(base).toBeFocused();
  expect(await writes()).toEqual([]);
  await base.press("Enter");
  await expect(retry).toBeFocused({ timeout: 2000 });
  await expect.poll(writes).toEqual([null]);
  await retry.press("Enter");
  await expect(picker).toHaveText("Use base accent");
  await expect(picker).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.setNodeThemes([]));
  await expect(page.locator("#settings-accent")).toBeFocused();
  expect(await writes()).toEqual([null]);
});

for (const language of ["zh", "en"] as const) {
  test(`plugin theme withdrawal during navigation keeps the remaining target explicit (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const first = {
      packageId: "lab.meter",
      themeId: "lab.meter.night",
      archiveSha256: "a".repeat(64),
      accent: "#3456AB",
      displayName: zh ? "设备观测" : "Instrument",
    };
    const second = {
      ...first,
      packageId: "lab.scope",
      themeId: "lab.scope.night",
      archiveSha256: "b".repeat(64),
      accent: "#1A6A73",
    };
    await page.setViewportSize({ width: 390, height: 530 });
    await seedWorkbenchFixture(page, {
      currentPage: "settings",
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
      nodeThemes: [first, second],
      sharedSettings: { fontSize: "lg" },
    });
    await page.goto("./#/settings");
    const picker = page.getByRole("combobox", {
      name: zh ? "插件主题" : "Plugin theme",
    });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map((s) => s.nodeTheme),
      );
    const width = () =>
      picker.evaluate((node) => node.getBoundingClientRect().width);
    const initial = await width();
    await picker.press("Enter");
    await page.keyboard.press("ArrowDown");
    const target = page.getByRole("option", { name: /lab\.meter/ });
    await expect(target).toBeFocused();
    await expect(target).toBeInViewport({ ratio: 1 });
    const listWidth = await page
      .getByRole("listbox")
      .evaluate((node) => node.getBoundingClientRect().width);
    expect(Math.abs(initial - listWidth)).toBeLessThanOrEqual(1);
    const lines = await target.getByText(/lab\.meter/).evaluate((label) => {
      const text = document.createRange();
      text.selectNodeContents(label);
      return text.getClientRects().length;
    });
    expect(lines).toBe(1);
    await page.screenshot({
      path: info.outputPath("themes-open.png"),
      animations: "disabled",
    });
    await page.evaluate(
      (theme) => window.workbenchFixture.setNodeThemes([theme]),
      second,
    );
    await expect(target).toHaveCount(0);
    await expect(picker).toBeFocused();
    await expect(picker).toHaveAttribute("aria-expanded", "false");
    await expect(picker).toHaveText(zh ? "使用基础主题色" : "Use base accent");
    expect(await writes()).toEqual([]);
    await picker.press("Enter");
    await page.keyboard.press("ArrowDown");
    const remaining = page.getByRole("option", {
      name: second.displayName,
      exact: true,
    });
    await expect(remaining).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(picker).toBeFocused();
    await expect(picker).toHaveText(second.displayName);
    expect(await width()).toBe(initial);
    const { packageId, themeId, archiveSha256 } = second;
    await expect.poll(writes).toEqual([{ packageId, themeId, archiveSha256 }]);
  });
}

test("same-name plugin themes keep the exact selection across reordering and withdrawal", async ({
  page,
}, info) => {
  const teal = {
    packageId: "lab.bench",
    themeId: "lab.bench.teal",
    archiveSha256: "a".repeat(64),
    displayName: "Harbor",
    accent: "#1A6A73",
  };
  const night = { ...teal, themeId: "lab.bench.night", accent: "#3456AB" };
  const other = {
    ...night,
    packageId: "lab.other",
    themeId: "lab.other.night",
    archiveSha256: "b".repeat(64),
    accent: "#A73962",
  };
  const reserved = {
    ...teal,
    displayName: "Use base accent",
    packageId: "lab.rose",
    themeId: "lab.rose.custom",
    archiveSha256: "c".repeat(64),
  };
  await page.setViewportSize({ width: 390, height: 720 });
  await seedWorkbenchFixture(page, {
    nodeThemes: [teal, night, other, reserved],
    sharedSettings: { accent: "rose" },
  });
  await page.goto("./#/settings");
  const picker = page.getByRole("combobox", { name: "Plugin theme" });
  await expect(picker).toHaveText("Use base accent");
  const base = await primaryPixel(page);
  await picker.press("Enter");
  const option = (name: string) =>
    page.getByRole("option", { name, exact: true });
  const selected = "Harbor · night (lab.bench)";
  await expect(option("Use base accent")).toBeVisible();
  await expect(option("Use base accent · custom (lab.rose)")).toBeVisible();
  await expect(option("Harbor · teal (lab.bench)")).toBeVisible();
  await expect(option("Harbor · night (lab.other)")).toBeVisible();
  await expect(option("Use base accent")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(option("Harbor · teal (lab.bench)")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(option(selected)).toBeFocused();
  await expectNoPageOverflow(page);
  await page.screenshot({ path: info.outputPath("theme-names.png") });
  await page.keyboard.press("Enter");
  await expect(picker).toBeFocused();
  await expect(picker).toHaveText(selected);
  await expectNoPageOverflow(page);
  const { packageId, themeId, archiveSha256 } = night;
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.settingsWrites.at(-1)?.nodeTheme,
      ),
    )
    .toEqual({ packageId, themeId, archiveSha256 });
  const applied = await primaryPixel(page);
  expect(applied).not.toBe(base);
  const writes = () =>
    page.evaluate(() => window.workbenchFixture.settingsWrites.length);
  const saved = await writes();
  const publish = (themes: (typeof teal)[]) =>
    page.evaluate(
      (items) => window.workbenchFixture.setNodeThemes(items),
      themes,
    );
  await publish([other, night, teal]);
  await picker.click();
  await expect(page.getByRole("option").nth(1)).toHaveText(
    "Harbor · night (lab.other)",
  );
  await page.keyboard.press("Escape");
  await expect(picker).toHaveText(selected);
  await expect.poll(() => primaryPixel(page)).toBe(applied);
  await publish([other, teal]);
  await expect(picker).toHaveText("Theme unavailable. Using base accent.");
  await expect.poll(() => primaryPixel(page)).toBe(base);
  await publish([night]);
  await expect(picker).toHaveText("Harbor");
  await expect.poll(() => primaryPixel(page)).toBe(applied);
  expect(await writes()).toBe(saved);
});

test("a plugin theme follows the saved archive and restores the base accent when unavailable", async ({
  page,
}, info) => {
  const reference = {
    packageId: "swb.reference.theme",
    themeId: "swb.reference.theme.accent",
    archiveSha256: "a".repeat(64),
  };
  const theme = { ...reference, displayName: "Harbor", accent: "#1A6A73" };
  const owner = { hostId: "paired-owner", address: "192.168.1.8:8022" };
  await seedWorkbenchFixture(page, {
    theme: "dark",
    nodeThemes: [theme],
    lanOwner: owner,
    sharedSettings: { accent: "rose", customAccent: "#8A3957" },
  });
  await page.goto("./#/settings");
  const picker = page.getByRole("combobox", { name: "Plugin theme" });
  const root = page.locator("html");
  await expect(picker).toHaveText("Use base accent");
  await expect(root).toHaveAttribute("data-accent", "rose");
  const base = await primaryPixel(page);

  await picker.click();
  await page.getByRole("option", { name: "Harbor", exact: true }).click();
  await expect(root).toHaveAttribute("data-accent", "custom");
  await expect(root).toHaveClass(/\bdark\b/);
  const applied = await primaryPixel(page);
  expect(applied).not.toEqual(base);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const saved = window.workbenchFixture.settingsWrites.at(-1);
        return {
          nodeTheme: saved?.nodeTheme,
          accent: saved?.accent,
          customAccent: saved?.customAccent,
        };
      }),
    )
    .toEqual({
      nodeTheme: reference,
      accent: "rose",
      customAccent: "#8A3957",
    });

  const writes = () =>
    page.evaluate(() => window.workbenchFixture.settingsWrites.length);
  const beforeRecovery = await writes();
  const retry = page.getByRole("button", { name: "Retry theme list" });
  await page.evaluate((theme) => {
    window.workbenchFixture.setNodeThemes([theme], true);
  }, theme);
  await expect(retry).toBeVisible();
  await expect(
    page.getByText("Could not load themes. Using base accent."),
  ).toBeVisible();
  await expect(root).toHaveAttribute("data-accent", "rose");
  await expect.poll(() => primaryPixel(page)).toEqual(base);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 410, height: 640 });
  const row = page.locator(".settings-row").filter({ has: retry });
  await expect(
    row.getByRole("button", { name: "Use base accent" }),
  ).toBeVisible();
  await row.screenshot({ path: info.outputPath("theme-retry.png") });
  await retry.click();
  await page.setViewportSize(size);
  await expect(picker).toHaveText("Harbor");
  await expect(retry).toHaveCount(0);
  await expect.poll(() => primaryPixel(page)).toEqual(applied);

  await page.evaluate(() => window.workbenchFixture.setNodeThemes([]));
  await expect(picker).toHaveText("Theme unavailable. Using base accent.");
  await expect(retry).toHaveCount(0);
  await expect.poll(() => primaryPixel(page)).toEqual(base);
  await page.evaluate((theme) => {
    window.workbenchFixture.setNodeThemes([theme]);
  }, theme);
  await expect(picker).toHaveText("Harbor");
  await expect.poll(() => primaryPixel(page)).toEqual(applied);
  expect(await writes()).toBe(beforeRecovery);

  await page.reload();
  await expect(picker).toHaveText("Harbor");
  await expect.poll(() => primaryPixel(page)).toEqual(applied);
  await page.getByRole("button", { name: "Export colors" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.savedTextExports.at(-1)?.content,
      ),
    )
    .toBe(
      JSON.stringify(
        {
          format: "serial-workbench.colors",
          version: 1,
          theme: "dark",
          accent: theme.accent,
        },
        null,
        2,
      ),
    );

  await page.goto("./#/");
  await page.getByRole("button", { name: "Workspace menu" }).click();
  await page.getByRole("menuitem", { name: "LAN connection" }).click();
  const lan = page.getByRole("dialog", { name: "LAN connection" });
  await lan
    .getByLabel("Connection information")
    .fill(JSON.stringify({ ...owner, fingerprint: "b".repeat(64) }));
  await lan.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Open Shared UART" }),
  ).toBeEnabled();
  await expect.poll(() => primaryPixel(page)).toEqual(applied);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.queryInputs
        .filter((query) => query.actionId === "node.themes.list")
        .map((query) => query.target.hostId),
    ),
  ).toEqual(["workbench-gui-host"]);
  await page.goto("./#/settings");

  const beforeMismatch = await writes();
  await page.evaluate((theme) => {
    window.workbenchFixture.setNodeThemes([
      { ...theme, archiveSha256: "b".repeat(64), accent: "#437A24" },
    ]);
  }, theme);
  await expect(picker).toHaveText("Theme unavailable. Using base accent.");
  await expect.poll(() => primaryPixel(page)).toEqual(base);

  await page.evaluate((theme) => {
    window.workbenchFixture.setNodeThemes([theme]);
  }, theme);
  await expect.poll(() => primaryPixel(page)).toEqual(applied);
  expect(await writes()).toBe(beforeMismatch);
  await picker.click();
  await page.getByRole("option", { name: "Use base accent" }).click();
  await expect.poll(() => primaryPixel(page)).toEqual(base);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const saved = window.workbenchFixture.settingsWrites.at(-1);
        return saved && !Object.hasOwn(saved, "nodeTheme");
      }),
    )
    .toBe(true);

  await picker.click();
  await page.getByRole("option", { name: "Harbor", exact: true }).click();
  await expect.poll(() => primaryPixel(page)).toEqual(applied);
  expect(
    await page.evaluate(() => window.workbenchFixture.failHost()),
  ).toBeGreaterThan(0);
  await expect.poll(() => primaryPixel(page)).toEqual(base);
});

async function primaryButtonContrast(button: Locator) {
  await button.scrollIntoViewIfNeeded();
  return button.evaluate(async (element) => {
    // 读取浏览器实际解析的控件颜色，等待 normal/hover 过渡结束后再取样。
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => undefined)),
    );
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    const style = getComputedStyle(element);
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const context = canvas.getContext("2d")!;
    context.fillStyle = style.backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const background = [...context.getImageData(0, 0, 1, 1).data];
    context.fillStyle = style.color;
    context.globalAlpha = Number(style.opacity);
    context.fillRect(0, 0, 1, 1);
    const foreground = [...context.getImageData(0, 0, 1, 1).data];
    const luminance = (channels: number[]) =>
      channels.slice(0, 3).reduce((total, channel, index) => {
        const value = channel / 255;
        const linear =
          value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        return total + linear * [0.2126, 0.7152, 0.0722][index]!;
      }, 0);
    const values = [luminance(background), luminance(foreground)];
    return {
      background,
      foreground,
      backgroundImage: style.backgroundImage,
      ratio: (Math.max(...values) + 0.05) / (Math.min(...values) + 0.05),
    };
  });
}

async function openPluginColorSettings(page: Page, theme: "dark" | "light") {
  const reference = {
    packageId: "swb.reference.theme",
    themeId: "swb.reference.theme.accent",
    archiveSha256: "a".repeat(64),
  };
  await seedWorkbenchFixture(page, {
    theme,
    nodeThemes: [{ ...reference, displayName: "Harbor", accent: "#1A6A73" }],
    sharedSettings: {
      nodeTheme: reference,
      accent: "rose",
      customAccent: "#8A3957",
    },
  });
  await page.goto("./#/settings");
  const picker = page.getByRole("combobox", { name: "Plugin theme" });
  await expect(picker).toHaveText("Harbor");
  return {
    picker,
    load: page.getByRole("button", { name: "Import colors", exact: true }),
    apply: page.getByRole("button", { name: "Apply colors", exact: true }),
  };
}

for (const action of ["repeat", "apply", "cancel", "escape"] as const) {
  test(`color preview protects keyboard activation: ${action}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 360, height: 560 });
    const { picker, load, apply } = await openPluginColorSettings(page, "dark");
    const writes = () =>
      page.evaluate(() => window.workbenchFixture.settingsWrites.length);
    const before = await writes();
    let choices = 0;
    page.on("filechooser", () => {
      choices++;
    });
    const chooser = page.waitForEvent("filechooser");
    await load.focus();
    await page.keyboard.down("Enter");
    const filename = "laboratory-" + "profile-".repeat(8) + "blue.json";
    await (
      await chooser
    ).setFiles({
      name: filename,
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          format: "serial-workbench.colors",
          version: 1,
          theme: "light",
          accent: "indigo",
        }),
      ),
    });
    await expect(apply).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(apply).toBeFocused();
    await expect(apply).toHaveAccessibleDescription(
      /blue\.json.*Light.*Indigo.*Applying these colors/,
    );
    await expect(page.getByText(filename)).toBeVisible();
    expect(
      await page.locator("#settings-color-scheme").evaluate((row) => {
        const group = row.parentElement!;
        return group.scrollWidth - group.clientWidth;
      }),
    ).toBeLessThanOrEqual(1);
    if (action === "repeat") {
      await page.screenshot({ path: info.outputPath("plugin-preview.png") });
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(apply).toBeVisible();
      await expect(picker).toHaveText("Harbor");
      expect(await writes()).toBe(before);
      return;
    }
    await page.keyboard.up("Enter");
    if (action === "escape") {
      await apply.dispatchEvent("keydown", {
        key: "Escape",
        isComposing: true,
      });
      await expect(apply).toBeVisible();
      await page.keyboard.press("Escape");
    } else {
      if (action === "cancel") {
        await page.keyboard.press("Tab");
        await expect(
          page.getByRole("button", { name: "Cancel", exact: true }),
        ).toBeFocused();
      }
      await page.keyboard.down("Enter");
      await expect(load).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    }
    await expect(apply).toBeHidden();
    await expect(load).toBeFocused();
    await expect(picker).toHaveText(
      action === "apply" ? "Use base accent" : "Harbor",
    );
    await expect.poll(writes).toBe(before + Number(action === "apply"));
    expect(choices).toBe(1);
  });
}

test("applying an imported preset detaches the plugin only after confirmation", async ({
  page,
}) => {
  const { picker, load, apply } = await openPluginColorSettings(page, "light");
  const chooser = page.waitForEvent("filechooser");
  await load.click();
  await (
    await chooser
  ).setFiles({
    name: "preset.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        format: "serial-workbench.colors",
        version: 1,
        theme: "dark",
        accent: "indigo",
      }),
    ),
  });
  await expect(page.getByText(/Applying these colors/)).toBeVisible();
  await expect(picker).toHaveText("Harbor");
  await apply.click();
  await expect(picker).toHaveText("Use base accent");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "indigo");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.settingsWrites.at(-1)),
    )
    .toMatchObject({
      accent: "indigo",
      theme: "dark",
      customAccent: "#8A3957",
    });
  await page.reload();
  await expect(picker).toHaveText("Use base accent");
  await expect(page.locator("html")).toHaveAttribute("data-accent", "indigo");
});

for (const [theme, accent] of [
  ["dark", "indigo"],
  ["light", "neutral"],
  ["system", "teal"],
  ["light", "#FFFFFF"],
  ["dark", "#000000"],
] as const) {
  test(
    "import color swatch matches the applied " +
      theme +
      " scheme " +
      accent +
      " and distinguishes filenames",
    async ({ page }, info) => {
      await page.setViewportSize({ width: 360, height: 600 });
      await page.emulateMedia({ colorScheme: "dark" });
      const { picker, load, apply } = await openPluginColorSettings(
        page,
        theme === "light" ? "dark" : "light",
      );
      const before = await primaryPixel(page);
      const suffix = "-" + "calibration".repeat(6) + "-night.json";
      for (const prefix of ["bench-A", "bench-B"]) {
        const name = prefix + suffix;
        const chooser = page.waitForEvent("filechooser");
        await load.click();
        await (
          await chooser
        ).setFiles({
          name,
          mimeType: "application/json",
          buffer: Buffer.from(
            JSON.stringify({
              format: "serial-workbench.colors",
              version: 1,
              theme,
              accent,
            }),
          ),
        });
        const file = page.getByText(name, { exact: true });
        await expect(file).toBeVisible();
        await expect(apply).toHaveAccessibleDescription(new RegExp(prefix));
        expect
          .soft(
            await file.evaluate((node) => {
              const parent = node.parentElement!;
              return Math.max(
                node.scrollWidth - node.clientWidth,
                parent.scrollWidth - parent.clientWidth,
              );
            }),
          )
          .toBeLessThanOrEqual(1);
        await expect(picker).toHaveText("Harbor");
        expect(await primaryPixel(page)).toBe(before);
        await expectNoPageOverflow(page);
      }
      await apply.focus();
      const sample = page
        .getByRole("status")
        .filter({ hasText: "bench-B" })
        .locator("[aria-hidden=true]");
      const color = await colorPixel(sample);
      if (theme === "system") {
        await page.emulateMedia({ colorScheme: "light" });
        await expect.poll(() => colorPixel(sample)).not.toBe(color);
        expect(await primaryPixel(page)).toBe(before);
        await page.emulateMedia({ colorScheme: "dark" });
        await expect.poll(() => colorPixel(sample)).toBe(color);
      }
      if (accent.startsWith("#"))
        await expect(apply).toHaveAccessibleDescription(
          new RegExp("File color " + accent),
        );
      await page.screenshot({
        path: info.outputPath("import-" + theme + ".png"),
      });
      await apply.press("Enter");
      await expect(load).toBeFocused();
      await expect(picker).toHaveText("Use base accent");
      await expect(page.locator("html")).toHaveAttribute(
        "data-accent",
        accent.startsWith("#") ? "custom" : accent,
      );
      await expect
        .poll(() => primaryPixel(page), { timeout: 2000 })
        .toBe(color);
      if (accent.startsWith("#"))
        expect(
          await colorPixel(customTrigger(page).locator("[data-accent-sample]")),
        ).toBe(color);
      expect(
        await page.evaluate(
          () => window.workbenchFixture.settingsWrites.length,
        ),
      ).toBe(1);
    },
  );
}

test("color schemes preview before applying and export only portable settings", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await seed(page);
  await page.goto("./#/settings");
  const load = page.getByRole("button", { name: "Import colors" });
  const apply = page.getByRole("button", { name: "Apply colors" });
  const root = page.locator("html");
  const colors = {
    format: "serial-workbench.colors",
    version: 1,
    theme: "dark",
    accent: "#3ad",
  };
  async function choose(value: unknown) {
    const chooser = page.waitForEvent("filechooser");
    await load.click();
    await (
      await chooser
    ).setFiles({
      name: "colors.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(value)),
    });
  }
  for (const invalid of [
    { ...colors, version: 2 },
    { ...colors, language: "zh-CN" },
    { ...colors, accent: "red" },
    "x".repeat(4096),
  ]) {
    await choose(invalid);
    await expect(
      page.getByText(/Choose a valid Workbench color scheme/),
    ).toBeVisible();
    await expect(apply).toBeHidden();
  }
  await choose(colors);
  await expect(apply).toBeVisible();
  await expect(page.getByText(/Button text contrast/)).toBeVisible();
  await expect(page.getByText("Light 4.81∶1 #257A9F")).toBeVisible();
  await expect(root).toHaveAttribute("data-accent", "neutral");
  await expect(root).not.toHaveClass(/\bdark\b/);
  await apply.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("scheme-preview.png") });
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(load).toBeFocused();
  await expect(root).toHaveAttribute("data-accent", "neutral");
  await choose(colors);
  await apply.press("Enter");
  await expect(root).toHaveClass(/\bdark\b/);
  await expect
    .poll(() => savedAccent(page))
    .toMatchObject({ accent: "custom", customAccent: "#33AADD" });
  await page.reload();
  await expect(root).toHaveClass(/\bdark\b/);
  async function exported() {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export colors" }).click();
    const result = await download;
    expect(result.suggestedFilename()).toBe("workbench-colors.json");
    return JSON.parse(await readFile(await result.path(), "utf8")) as unknown;
  }
  expect(await exported()).toEqual({ ...colors, accent: "#33AADD" });
  const system = { ...colors, theme: "system", accent: "rose" };
  await choose(system);
  await apply.click();
  await expect(root).toHaveAttribute("data-accent", "rose");
  await expect
    .poll(() => savedAccent(page))
    .toMatchObject({ accent: "rose", customAccent: "#33AADD" });
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root).not.toHaveClass(/\bdark\b/);
  await page.reload();
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveClass(/\bdark\b/);
  expect(await exported()).toEqual(system);
  const light = { ...colors, theme: "light", accent: "blue" };
  await choose(light);
  await apply.click();
  await expect(root).not.toHaveClass(/\bdark\b/);
  await expect(root).toHaveAttribute("data-accent", "blue");
  expect(await exported()).toEqual(light);
});

for (const gesture of ["repeat", "composition", "escape", "return"] as const) {
  test(`custom accent protects HEX input: ${gesture}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 530 });
    await seedWorkbenchFixture(page, {
      theme: "light",
      sharedSettings: {
        accent: "rose",
        customAccent: "#8A3957",
        background: { kind: "preset", value: "plain" },
      },
    });
    await page.goto("./#/settings");
    const trigger = customTrigger(page);
    const writes = () =>
      page.evaluate(() => window.workbenchFixture.settingsWrites.length);
    const before = await writes();
    const picker = page.getByRole("dialog", {
      name: "Custom accent",
      exact: true,
    });
    if (gesture === "repeat") {
      await trigger.focus();
      await page.keyboard.down("Enter");
    } else await openCustom(page);
    const hex = picker.getByRole("textbox", { name: "HEX color", exact: true });
    await expect(hex).toBeFocused();
    await hex.fill("#3ad");
    if (gesture === "repeat") {
      await page.screenshot({ path: info.outputPath("hex-draft.png") });
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    }
    if (gesture === "escape") {
      await hex.dispatchEvent("keydown", { key: "Escape", repeat: true });
      await expect(hex).toBeFocused();
    }
    if (gesture === "composition" || gesture === "escape") {
      await hex.dispatchEvent("compositionstart", { data: "" });
      await page.keyboard.press(gesture === "escape" ? "Escape" : "Enter");
      await expect(hex).toBeFocused();
      await hex.dispatchEvent("compositionend", { data: "" });
    }
    await expect(picker).toBeVisible();
    await expect(hex).toHaveValue("#3ad");
    expect(await writes()).toBe(before);
    await page.keyboard.down("Enter");
    await expect(picker).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(picker).toHaveCount(0);
    await expect.poll(writes).toBe(before + 1);
    expect(
      await page.evaluate(() => window.workbenchFixture.settingsWrites.at(-1)),
    ).toMatchObject({ accent: "custom", customAccent: "#33AADD" });
  });
}

test("custom accent cancellation and base edits leave the active plugin in place", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 600 });
  const { picker: theme } = await openPluginColorSettings(page, "light");
  const before = await primaryPixel(page);
  const writes = () =>
    page.evaluate(() => window.workbenchFixture.settingsWrites.length);
  const count = await writes();
  const trigger = customTrigger(page);
  await expect(
    page.getByRole("group", { name: "Accent", exact: true }),
  ).toHaveAccessibleDescription(/plugin theme is active/);
  const dialog = await openCustom(page);
  const hex = dialog.getByRole("textbox", { name: "HEX color" });
  await hex.fill("#33aadd");
  await expect(
    dialog.getByRole("button", { name: "Apply color", exact: true }),
  ).toHaveAccessibleDescription(/base accent/);
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await writes()).toBe(count);
  await openCustom(page);
  await expect(hex).toHaveValue("#8A3957");
  await hex.fill("#123456");
  const search = page.getByRole("searchbox", { name: "Search settings" });
  await search.click();
  await expect(dialog).toHaveCount(0);
  await expect(search).toBeFocused();
  expect(await writes()).toBe(count);
  await openCustom(page);
  await expect(hex).toHaveValue("#8A3957");
  await hex.fill("#3ad");
  await hex.press("Enter");
  await expect.poll(writes).toBe(count + 1);
  await expect(theme).toHaveText("Harbor");
  expect(await primaryPixel(page)).toEqual(before);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites.at(-1)),
  ).toMatchObject({
    accent: "custom",
    customAccent: "#33AADD",
    nodeTheme: { themeId: "swb.reference.theme.accent" },
  });
  await trigger.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("plugin-base.png") });
});

test("pending plugin change exports the accent actually on screen", async ({
  page,
}) => {
  const { picker } = await openPluginColorSettings(page, "dark");
  const original = await primaryPixel(page);
  await page.evaluate(() => {
    window.workbenchFixture.holdSettingsSave = true;
  });
  await picker.click();
  await page
    .getByRole("option", { name: "Use base accent", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.resumeSettingsSave),
    )
    .toBe(true);
  async function exportAccent(index: number) {
    await page
      .getByRole("button", { name: "Export colors", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.savedTextExports.length),
      )
      .toBe(index + 1);
    return page.evaluate(
      (i) =>
        JSON.parse(window.workbenchFixture.savedTextExports[i]!.content)
          .accent as string,
      index,
    );
  }
  try {
    expect(await primaryPixel(page)).toEqual(original);
    expect(await exportAccent(0)).toBe("#1A6A73");
    await expect(page.locator("#settings-accent")).toHaveAccessibleDescription(
      /plugin theme is active/,
    );
  } finally {
    await page.evaluate(() => window.workbenchFixture.resumeSettingsSave?.());
  }
  await expect.poll(() => primaryPixel(page)).not.toEqual(original);
  expect(await exportAccent(1)).toBe("rose");
  await expect(
    page.locator("#settings-accent"),
  ).not.toHaveAccessibleDescription(/plugin theme is active/);
});

test("custom accent keeps cancel and apply reachable after a HEX error in a short window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 400 });
  await seedBrowserSettings(page, {
    language: "zh",
    theme: "dark",
    background: "plain",
    accent: "rose",
  });
  await page.goto("./#/settings");
  const before = await savedAccent(page);
  const trigger = page.getByRole("button", { name: "自定义", exact: true });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "自定义主题色" });
  const hex = dialog.getByRole("textbox", { name: "HEX 色值" });
  await hex.fill("#12");
  await hex.press("Enter");
  await expect(hex).toBeFocused();
  await expect(hex).toHaveAccessibleDescription(/#RRGGBB/);
  await page.screenshot({ path: info.outputPath("hex-error-zh.png") });
  const cancel = dialog.getByRole("button", { name: "取消", exact: true });
  const apply = dialog.getByRole("button", { name: "应用颜色", exact: true });
  for (const control of [
    ...(await dialog.getByRole("slider").all()),
    cancel,
    apply,
  ]) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(control).toBeInViewport();
  }
  await page.screenshot({ path: info.outputPath("hex-actions-zh.png") });
  await page.keyboard.press("Shift+Tab");
  await expect(cancel).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trigger).toBeFocused();
  expect(await savedAccent(page)).toEqual(before);
});

test("custom accent normalizes, survives reload and preset switching, and cancels invalid drafts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await page.goto("./#/settings");
  await applyCustom(page, "#3ad");
  const expected = {
    formatVersion: "0.1",
    accent: "custom",
    customAccent: "#33AADD",
  };
  await expect.poll(() => savedAccent(page)).toEqual(expected);
  const applied = await primaryPixel(page);
  await page.reload();
  await expect(customTrigger(page)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => primaryPixel(page)).toBe(applied);

  await page
    .locator("#settings-accent")
    .getByRole("button", { name: "Blue", exact: true })
    .click();
  await expect
    .poll(() => savedAccent(page))
    .toEqual({ ...expected, accent: "blue" });
  const picker = await openCustom(page);
  const hex = picker.getByRole("textbox", { name: "HEX color", exact: true });
  await expect(hex).toHaveValue("#33AADD");
  const hue = picker.getByRole("slider", { name: "Hue", exact: true });
  await hue.press("Home");
  await hue.press("ArrowRight");
  await expect(hue).toHaveAttribute("aria-valuenow", "1");
  await expect(hex).not.toHaveValue("#33AADD");
  await expect(hex).toHaveValue(/^#[\dA-F]{6}$/);
  expect(await savedAccent(page)).toEqual({ ...expected, accent: "blue" });
  await hue.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(customTrigger(page)).toBeFocused();
  await expect
    .poll(() => savedAccent(page))
    .toEqual({ ...expected, accent: "blue" });

  const reopened = await openCustom(page);
  await expect(
    reopened.getByRole("textbox", { name: "HEX color", exact: true }),
  ).toHaveValue("#33AADD");
  await reopened
    .getByRole("button", { name: "Apply color", exact: true })
    .click();
  await expect.poll(() => savedAccent(page)).toEqual(expected);
  await expect.poll(() => primaryPixel(page)).toBe(applied);

  const invalid = await openCustom(page);
  const invalidHex = invalid.getByRole("textbox", {
    name: "HEX color",
    exact: true,
  });
  await invalidHex.fill("#12GGGG");
  await invalidHex.press("Enter");
  await expect(invalidHex).toHaveAttribute("aria-invalid", "true");
  await expect(invalid.getByRole("alert")).toBeVisible();
  await expect(invalid).toBeVisible();
  expect(await savedAccent(page)).toEqual(expected);
  expect(await primaryPixel(page)).toBe(applied);
  await invalidHex.press("Escape");
  await expect(invalid).toHaveCount(0);
  await expectNoPageOverflow(page);
  await page.reload();
  await expect(customTrigger(page)).toHaveAttribute("aria-pressed", "true");
  expect(await savedAccent(page)).toEqual(expected);
});

test("the in-app color picker follows theme surfaces and corner preferences on a narrow screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await page.goto("./#/settings");
  const themeSurfaces = new Set<string>();
  for (const theme of ["Light", "Dark"]) {
    await page
      .locator("#settings-theme")
      .getByRole("button", { name: theme, exact: true })
      .click();
    let previous: { popupRadius: number; previewRadius: number } | undefined;
    for (const radius of ["Sharp", "Round"]) {
      await page
        .locator("#settings-radius")
        .getByText(radius, { exact: true })
        .click();
      const picker = await openCustom(page);
      const appearance = await picker.evaluate((element) => {
        const style = getComputedStyle(element);
        const preview = getComputedStyle(
          element.querySelector("[data-color-picker-preview]")!,
        );
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d")!;
        const pixel = (color: string) => {
          context.clearRect(0, 0, 1, 1);
          context.fillStyle = color;
          context.fillRect(0, 0, 1, 1);
          return [...context.getImageData(0, 0, 1, 1).data].join(",");
        };
        return {
          background: pixel(style.backgroundColor),
          expectedBackground: pixel(
            style.getPropertyValue("--surface-popover"),
          ),
          foreground: pixel(style.color),
          expectedForeground: pixel(
            style.getPropertyValue("--popover-foreground"),
          ),
          popupRadius: parseFloat(style.borderTopLeftRadius),
          previewRadius: parseFloat(preview.borderTopLeftRadius),
        };
      });
      expect(appearance.background).toBe(appearance.expectedBackground);
      expect(appearance.foreground).toBe(appearance.expectedForeground);
      expect(appearance.popupRadius).toBeGreaterThan(0);
      expect(appearance.previewRadius).toBeGreaterThan(0);
      if (previous) {
        expect(appearance.popupRadius).toBeGreaterThan(previous.popupRadius);
        expect(appearance.previewRadius).toBeGreaterThan(
          previous.previewRadius,
        );
      }
      previous = appearance;
      themeSurfaces.add(appearance.background);
      await picker
        .getByRole("slider", { name: "Hue", exact: true })
        .press("Escape");
      await expect(picker).toHaveCount(0);
      await expectNoPageOverflow(page);
    }
  }
  expect(themeSurfaces.size).toBe(2);
});

async function checkPrimaryContrast(page: Page, color: string, theme: string) {
  const primary = page.getByRole("button", {
    name: "Reset preferences",
    exact: true,
  });
  await expect(primary).toBeVisible();
  await page.mouse.move(1, 1);
  const normal = await primaryButtonContrast(primary);
  await primary.hover();
  const hover = await primaryButtonContrast(primary);
  for (const [state, sample] of [
    ["normal", normal],
    ["hover", hover],
  ] as const) {
    expect(sample.backgroundImage).toBe("none");
    expect(sample.background[3], "primary background is opaque").toBe(255);
    expect(
      sample.ratio,
      `${color} ${theme} ${state}: ${JSON.stringify(sample)}`,
    ).toBeGreaterThanOrEqual(4.5);
  }
  return { normal, hover };
}

test("every preset remains selectable on a narrow page and has distinct light and dark colors", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page);
  await page.goto("./#/settings");
  const lightColors = new Map<string, string>();
  for (const theme of ["light", "dark"] as const) {
    await page
      .locator("#settings-theme")
      .getByRole("button", {
        name: theme === "light" ? "Light" : "Dark",
        exact: true,
      })
      .click();
    if (theme === "dark")
      await expect(page.locator("html")).toHaveClass(/dark/);
    else await expect(page.locator("html")).not.toHaveClass(/dark/);
    const colors = new Set<string>();
    for (const accent of PRESET_ACCENTS) {
      const name = accent[0]!.toUpperCase() + accent.slice(1);
      const choice = page
        .locator("#settings-accent")
        .getByRole("button", { name, exact: true });
      await choice.click();
      await expect(choice).toHaveAttribute("aria-pressed", "true");
      await expect(page.locator("html")).toHaveAttribute("data-accent", accent);
      await expect
        .poll(async () => (await savedAccent(page)).accent)
        .toBe(accent);
      const color = await primaryPixel(page);
      expect
        .soft(await colorPixel(choice), accent + " in " + theme)
        .toBe(color);
      colors.add(color);
      await checkPrimaryContrast(page, accent, theme);
      if (theme === "light") lightColors.set(accent, color);
      else
        expect(color, `${accent} adjusts to the dark theme`).not.toBe(
          lightColors.get(accent),
        );
      await expectNoPageOverflow(page);
    }
    expect(colors.size, `${theme} presets have their own rendered colors`).toBe(
      PRESET_ACCENTS.length,
    );
  }
});

for (const theme of ["light", "dark"] as const) {
  for (const color of ["#FFFFFF", "#000000", "#FFFF00", "#00FFFF"]) {
    test(`custom ${color} keeps primary buttons readable in ${theme} mode`, async ({
      page,
    }, testInfo) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await seed(page, theme);
      await page.goto("./#/settings");
      await applyCustom(page, color);
      await expect
        .poll(() => savedAccent(page))
        .toEqual({
          formatVersion: "0.1",
          accent: "custom",
          customAccent: color,
        });
      const tokens = await page.locator("html").evaluate((root) => {
        const style = getComputedStyle(root);
        return ["--custom-accent-light", "--custom-accent-dark"].map((token) =>
          style.getPropertyValue(token).trim(),
        );
      });
      for (const token of tokens) expect(token).toMatch(/^#[\dA-F]{6}$/i);
      expect(tokens[0]).not.toBe(tokens[1]);
      await expectNoPageOverflow(page);
      await page.goto("./#/settings");
      const { normal, hover } = await checkPrimaryContrast(page, color, theme);
      await expectNoPageOverflow(page);
      await testInfo.attach("custom-accent-contrast", {
        body: JSON.stringify({ color, theme, tokens, normal, hover }, null, 2),
        contentType: "application/json",
      });
    });
  }
}
