/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

const resize = (page: Page, width: number) =>
  page.setViewportSize({ width, height: 520 });

test("compact navigation keeps English commands and page names readable after changing text size", async ({
  page,
}, info) => {
  await seedBrowserSettings(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: false,
    shortcutOverrides: {
      "toggle-sidebar": { key: "F7", primary: true, alt: false, shift: true },
    },
  });
  await resize(page, 721);
  await page.goto("./#/settings");
  const bar = page.locator(".app-title-bar");
  const menuButton = bar.locator('button[data-title-menu="compact"]');
  await expect(
    bar.getByRole("button", { name: zhCN["title.view"], exact: true }),
  ).toBeVisible();
  await resize(page, 320);
  await expect(menuButton).toBeVisible();
  await page.locator("#settings-language").getByRole("combobox").click();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await page
    .locator("#settings-fontSize")
    .getByText(en["settings.fontSizeLg"], { exact: true })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-font-size", "lg");
  await menuButton.press("ArrowDown");
  const menu = page.getByRole("menu");
  const sidebar = menu.getByRole("menuitem", {
    name: "Collapse sidebar in wider windows",
    exact: true,
  });
  await expect(sidebar).toBeVisible();
  await sidebar.focus();
  await page.screenshot({ path: info.outputPath("large-compact-menu.png") });
  const hint = sidebar.locator("kbd");
  await expect(hint).toHaveText("Ctrl+Shift+F7");
  await expect(sidebar).toHaveAttribute(
    "aria-keyshortcuts",
    "Control+Shift+F7",
  );
  await expect(hint).toBeInViewport({ ratio: 1 });
  await expect(sidebar).toBeInViewport({ ratio: 1 });
  await sidebar.press("Escape");
  await expect(menuButton).toBeFocused();
  const picker = bar.getByRole("combobox", {
    name: en["browserPreview.navigation"],
  });
  const pickerBox = (await picker.boundingBox())!;
  await picker.press("Enter");
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const listBox = (await list.boundingBox())!;
  expect(Math.abs(pickerBox.width - listBox.width)).toBeLessThanOrEqual(1);
  expect(Math.abs(pickerBox.x - listBox.x)).toBeLessThanOrEqual(1);
  for (const label of [
    en["nav.modbusMaster"],
    en["nav.modbusSlave"],
    en["nav.overview"],
  ]) {
    await expect(
      list.getByRole("option", { name: label, exact: true }),
    ).toBeInViewport({ ratio: 1 });
  }
  await page.screenshot({ path: info.outputPath("large-page-picker.png") });
  await page
    .getByRole("option", { name: en["nav.overview"], exact: true })
    .click();
  await expect(picker).toContainText(en["nav.overview"]);
  await expect(page.getByTestId("serial-workbench-shell")).toBeVisible();
  await page.screenshot({ path: info.outputPath("large-overview.png") });
  const selected = picker.locator('[data-slot="select-value"]');
  expect(
    await selected.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  const dock = page.locator("#app-sidebar");
  await picker.focus();
  await page.keyboard.press("Control+b");
  await expect(dock).toHaveAttribute("data-collapsed", "false");
  await page.keyboard.press("Control+Shift+F7");
  await expect(dock).toHaveAttribute("data-collapsed", "true");
  await resize(page, 721);
  await expect(
    dock.getByRole("button", { name: en["layout.expandSidebar"] }),
  ).toBeVisible();
});

for (const native of [true, false]) {
  test(`title menus restore the right group across 720 px (${native ? "desktop" : "browser"})`, async ({
    page,
  }, info) => {
    const words = native ? zhCN : en;
    await resize(page, 721);
    if (native)
      await seedWorkbenchFixture(page, {
        language: "zh",
        theme: "dark",
        sidebarCollapsed: true,
      });
    else await seedBrowserSettings(page);
    await page.goto("./#/");
    await expect(
      page.getByRole("textbox", {
        name: words["workbench.draft"],
        exact: true,
      }),
    ).toBeVisible();
    const bar = page.locator(".app-title-bar");
    const button = (name: string) =>
      bar.getByRole("button", { name, exact: true });
    const help = button(words["title.help"]);
    const view = button(words["title.view"]);
    const compact = button(words["title.applicationMenu"]);
    const menu = page.getByRole("menu");
    await help.press("ArrowDown");
    await expect(menu).toBeVisible();
    await page.screenshot({ path: info.outputPath("title-wide.png") });
    await resize(page, 720);
    await expect(menu).toBeHidden();
    await expect(compact).toBeFocused({ timeout: 2000 });
    await resize(page, 721);
    await expect(help).toBeFocused({ timeout: 2000 });
    await view.focus();
    await resize(page, 720);
    await expect(compact).toBeFocused();
    await compact.hover();
    await expect(page.getByRole("tooltip")).toHaveText(
      words["title.applicationMenu"],
    );
    await compact.press("ArrowDown");
    await expect(menu).toBeVisible();
    await expect(page.getByRole("tooltip")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("title-start.png") });
    await expect(
      menu.getByRole("group", { name: words["settings.theme"], exact: true }),
    ).toBeVisible();
    expect(
      await menu.evaluate((node) => node.scrollHeight - node.clientHeight),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press("End");
    await expect(
      menu.getByRole("menuitem", { name: words["title.about"], exact: true }),
    ).toBeFocused();
    await page.screenshot({ path: info.outputPath("title-compact.png") });
    await resize(page, 721);
    await expect(menu).toBeHidden();
    await expect(help).toBeFocused();
    await help.press("ArrowDown");
    await expect(menu).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(help).toBeFocused();
    await expect(page).toHaveURL(/#\/$/);
  });

  test(`holding Enter on a title trigger never runs the first command (${native ? "desktop" : "browser"})`, async ({
    page,
  }) => {
    await resize(page, native ? 721 : 720);
    if (native) await seedWorkbenchFixture(page, { language: "en" });
    else await seedBrowserSettings(page);
    await page.goto("./#/");
    const bar = page.locator(".app-title-bar");
    const trigger = bar.getByRole("button", {
      name: native ? "File" : "Application menu",
      exact: true,
    });
    await trigger.focus();
    await page.keyboard.down("Enter");
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(menu).toBeVisible({ timeout: 1800 });
    await expect(page).toHaveURL(/#\/$/);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  });
}

test("title button exposes the assigned window shortcut without activating it", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    shortcutOverrides: {
      "open-window": { key: "o", primary: true, alt: false, shift: true },
    },
  });
  await page.goto("./#/");
  const open = page
    .locator(".app-title-bar")
    .getByRole("button", { name: "Open other window", exact: true });
  await expect(open).toHaveAttribute("aria-keyshortcuts", "Control+Shift+O");
  await open.hover();
  await expect(page.getByRole("tooltip")).toContainText("Ctrl+Shift+O");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("title theme toggles once for one held key and resizing leaves draft focus alone", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("KEEP");
  await resize(page, 720);
  await expect(page.locator(".app-title-bar")).toHaveAttribute(
    "data-compact",
    "",
  );
  await expect(draft).toBeFocused();
  const theme = page.getByRole("button", { name: "Toggle theme", exact: true });
  await theme.focus();
  await page.keyboard.down("Enter");
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(page.locator("html")).toHaveClass(/dark/, { timeout: 1500 });
  await expect(draft).toHaveValue("KEEP");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["en", "zh"] as const) {
  test(`Quick actions distinguishes menu layout commands from settings (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await resize(page, zh ? 410 : 1050);
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "light" : "dark",
      sidebarCollapsed: false,
      motion: "reduced",
    });
    await page.goto("./#/");
    const bar = page.locator(".app-title-bar");
    const menus = bar.getByRole("navigation");
    const quick = bar.getByRole("button", { name: t["commands.open"] });
    const dialog = page.getByRole("dialog", { name: t["commands.title"] });
    const search = dialog.getByRole("combobox");
    const options = dialog.getByRole("option");
    const find = async (term: string) => {
      await quick.press("Enter");
      await expect(search).toBeFocused();
      await search.fill(term);
      await expect(options.first()).toBeVisible();
    };
    await expect(menus).toBeVisible();
    await find(zh ? "菜单栏" : "menu bar");
    await dialog.screenshot({
      path: info.outputPath("menu-" + language + ".png"),
    });
    await expect(options).toHaveText([
      t["commands.menuBarSettings"],
      t["title.hideMenu"],
    ]);
    const execute = async (label: string) => {
      await search.fill(label);
      await expect(options).toHaveCount(1);
      await expect(options).toHaveAttribute("aria-selected", "true");
      await search.press("Enter");
      await expect(dialog).toBeHidden();
    };
    await execute(t["title.hideMenu"]);
    await expect(menus).toHaveCount(0);
    await expect(quick).toBeFocused();
    await find(t["title.toggleMenu"]);
    await execute(t["title.toggleMenu"]);
    await expect(menus).toBeVisible();
    await expect(page).toHaveURL(/#\/$/);
    const barToggle = page
      .locator("#app-sidebar")
      .getByRole("button", { name: t["layout.collapseSidebar"], exact: true });
    await expect(barToggle).toBeVisible();
    await find(t["layout.toggleSidebar"]);
    await expect(options).toContainText([t["layout.collapseSidebar"]]);
    await execute(t["layout.collapseSidebar"]);
    await expect(barToggle).toBeHidden();
    await find(t["layout.expandSidebar"]);
    await execute(t["layout.expandSidebar"]);
    await expect(barToggle).toBeVisible();
    const clientLayout = () =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites.map(({ preferences }) => [
          preferences.menuBar,
          preferences.sidebarCollapsed,
        ]),
      );
    const expected = [
      [false, false],
      [true, false],
      [true, true],
      [true, false],
    ];
    await expect.poll(clientLayout).toEqual(expected);
    for (const [label, id] of [
      [t["commands.menuBarSettings"], "menuBar"],
      [t["commands.sidebarSettings"], "sidebarCollapsed"],
    ] as const) {
      await find(label);
      await execute(label);
      await expect(page.locator("#settings-" + id)).toBeFocused();
    }
    expect(await clientLayout()).toEqual(expected);
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.settingsWrites,
        window.workbenchFixture.sentBytes,
      ]),
    ).toEqual([[], []]);
  });
}

test("hiding the menu bar leaves a reachable keyboard path to Quick actions", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const bar = page.locator(".app-title-bar");
  await bar
    .getByRole("button", { name: "View", exact: true })
    .press("ArrowDown");
  const show = page.getByRole("menuitemcheckbox", { name: "Show menu bar" });
  await expect(show).toBeChecked();
  await show.focus();
  await page.keyboard.press("Space");
  await expect(bar.getByRole("navigation")).toHaveCount(0);
  await expect(bar.getByRole("button", { name: "Quick actions" })).toBeFocused({
    timeout: 1800,
  });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("held Space cannot select Settings in a newly opened File menu", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const file = page
    .locator(".app-title-bar")
    .getByRole("button", { name: "File", exact: true });
  await file.focus();
  await page.keyboard.down("Space");
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect(menu).toBeVisible({ timeout: 1800 });
  await expect(page).toHaveURL(/#\/$/);
  await page.keyboard.press("Escape");
  await expect(file).toBeFocused();
});

for (const language of ["en", "zh"] as const) {
  test(`compact browser makes the deferred sidebar change explicit (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await seedBrowserSettings(page, {
      language,
      theme: zh ? "light" : "dark",
      sidebarCollapsed: false,
      menuBar: true,
    });
    await resize(page, 390);
    await page.goto("./#/settings");
    const bar = page.locator(".app-title-bar");
    const sidebar = page.locator("#app-sidebar");
    const compact = bar.getByRole("button", {
      name: t["title.applicationMenu"],
    });
    await expect(compact).toBeVisible();
    await expect(sidebar).toBeHidden();
    const deferred = zh
      ? "加宽后折叠侧栏"
      : "Collapse sidebar in wider windows";
    await compact.press("ArrowDown");
    const menu = page.getByRole("menu");
    const item = menu.getByRole("menuitem", {
      name: new RegExp(t["layout.collapseSidebar"], "i"),
    });
    await item.focus();
    await menu.screenshot({
      path: info.outputPath("compact-layout-" + language + ".png"),
    });
    await expect(item).toContainText(deferred, { timeout: 1500 });
    await item.press("Enter");
    await expect(menu).toBeHidden();
    await expect(sidebar).toBeHidden();
    await resize(page, 721);
    await expect(
      sidebar.getByRole("button", { name: t["layout.expandSidebar"] }),
    ).toBeVisible();
    await resize(page, 720);
    await expect(sidebar).toBeHidden();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: t["commands.title"] });
    const input = palette.getByRole("combobox");
    await input.fill(t["layout.toggleSidebar"]);
    const action = palette.getByRole("option");
    await expect(action).toHaveCount(1);
    await expect(action).toContainText(
      zh ? "加宽后展开侧栏" : "Expand sidebar in wider windows",
    );
    await palette.screenshot({
      path: info.outputPath("compact-quick-" + language + ".png"),
    });
    await input.press("Enter");
    await expect(palette).toBeHidden();
    await expect(sidebar).toBeHidden();
    await resize(page, 721);
    await expect(
      sidebar.getByRole("button", { name: t["layout.collapseSidebar"] }),
    ).toBeVisible();
    await resize(page, 720);
    const collapse = page
      .locator("#settings-sidebarCollapsed")
      .getByRole("switch");
    await expect(collapse).toHaveAccessibleDescription(
      t["settings.sidebarCompact"],
    );
    await page.keyboard.press("F11");
    await expect(page.locator(".app-shell")).toHaveClass(/app-shell-immersive/);
    await expect(collapse).toHaveAccessibleDescription("", { timeout: 1500 });
    await page.keyboard.press("Control+k");
    await input.fill(t["layout.toggleSidebar"]);
    await expect(action).toContainText(t["layout.collapseSidebar"]);
    await expect(action).not.toContainText(deferred);
    await input.press("Escape");
    await expect(palette).toBeHidden();
    await page.keyboard.press("F11");
    await expect(collapse).toHaveAccessibleDescription(
      t["settings.sidebarCompact"],
    );
  });
}

test("browser page picker and sidebar exchange keyboard focus without navigating", async ({
  page,
}) => {
  await seedBrowserSettings(page, { sidebarCollapsed: false });
  await resize(page, 721);
  await page.goto("./#/settings");
  const sidebar = page.locator("#app-sidebar");
  const settings = sidebar.getByRole("link", { name: "Settings", exact: true });
  const picker = page.locator(".app-compact-navigation");
  await settings.focus();
  await resize(page, 720);
  await expect(picker).toBeFocused({ timeout: 1800 });
  await picker.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await resize(page, 721);
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(settings).toBeFocused();
  await expect(page).toHaveURL(/#\/settings$/);
});
