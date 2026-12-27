/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

async function layout(page: Page, width = 173, language: "en" | "zh" = "en") {
  await seedBrowserSettings(page, {
    language,
    theme: language === "en" ? "dark" : "light",
    fontSize: "lg",
    sidebarWidth: width,
    sidebarCollapsed: false,
    menuBar: true,
  });
  await page.goto("./#/settings");
  const section = page.locator("#settings-layout");
  await section.evaluate((el) => el.scrollIntoView({ block: "start" }));
  return {
    section,
    sidebar: page.locator(".app-sidebar"),
    slider: section.getByRole("slider"),
    menu: section.getByRole("switch").first(),
    collapse: section.getByRole("switch").last(),
  };
}

async function checkSwitchRows(page: Page, environment: "desktop" | "browser") {
  const ids = ["menuBar", "sidebarCollapsed"];
  if (environment === "desktop") ids.push("autostart", "background");
  for (const id of ids) {
    const row = page.locator("#settings-" + id);
    await expect(row.getByRole("switch")).toBeAttached();
    const aligned = await row.evaluate((el) => {
      const [label, control] = Array.from(el.children, (child) =>
        child.getBoundingClientRect(),
      );
      if (!label || !control) return false;
      return (
        label.right < control.left &&
        Math.abs(
          label.top + label.height / 2 - control.top - control.height / 2,
        ) < 1 &&
        // 开关的透明点击区延伸至行外，只比对可见控件与实际页面边界。
        control.right <= el.getBoundingClientRect().right + 1 &&
        control.right <= window.innerWidth &&
        el.children[0]!.scrollWidth <= el.children[0]!.clientWidth + 1
      );
    });
    expect(aligned, id).toBe(true);
  }
}

for (const target of ["menu", "collapse"] as const) {
  test(`layout settings require a fresh press on ${target}`, async ({
    page,
  }) => {
    const controls = await layout(page);
    const control = controls[target];
    const initial = await control.isChecked();
    await control.focus();
    await page.keyboard.down("Enter");
    await expect(control).toBeChecked({ checked: !initial });
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(control).toBeChecked({ checked: !initial, timeout: 2000 });
    await expect(control).toBeFocused();
    await control.press("Space");
    await expect(control).toBeChecked({ checked: initial });
  });
}

test("sidebar width drag previews a single change and cancels without writing", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1050, height: 710 });
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    language: "zh",
    motion: "reduced",
    theme: "dark",
    sharedSettings: { fontSize: "lg" },
  });
  await page.goto("./#/settings");
  const section = page.locator("#settings-layout");
  const sidebar = page.locator(".app-sidebar");
  const slider = section.getByRole("slider");
  const rail = section.locator('[data-slot="slider"]');
  const widths = () =>
    page.evaluate(() =>
      window.workbenchFixture.clientStateWrites.map(
        (write) => write.preferences.sidebarWidth,
      ),
    );
  await expect(sidebar).toHaveCSS("width", "144px");
  await section.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const drag = async () => {
    const box = await rail.boundingBox();
    if (!box) throw new Error("Missing sidebar width slider");
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * 0.24, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.83, y, { steps: 10 });
  };
  await drag();
  await expect(slider).toBeFocused();
  const preview = Number(await slider.getAttribute("aria-valuenow"));
  expect(preview).toBeGreaterThan(300);
  await expect(slider).toHaveAttribute("aria-valuetext", preview + " px");
  await expect(sidebar).toHaveCSS("width", "144px");
  await section.screenshot({ path: info.outputPath("width-drag.png") });
  await page.keyboard.press("ArrowLeft");
  await expect(slider).toHaveAttribute("aria-valuenow", String(preview));
  await page.keyboard.press("Escape");
  await page.mouse.move(510, 400);
  await page.mouse.up();
  await expect(slider).toBeFocused();
  await expect(slider).toHaveAttribute("aria-valuetext", "144 px");
  await section.screenshot({ path: info.outputPath("width-escape.png") });
  await drag();
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  await expect(slider).toHaveAttribute("aria-valuetext", "144 px");
  expect(await widths()).toEqual([]);
  await drag();
  await page.mouse.up();
  await expect.poll(widths).toEqual([preview]);
  await expect(sidebar).toHaveCSS("width", preview + "px");
  await slider.press("ArrowRight");
  await expect.poll(widths).toEqual([preview, preview + 1]);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites),
  ).toEqual([]);
  await page.reload();
  await expect(slider).toHaveAttribute("aria-valuenow", String(preview + 1));
  await expect(sidebar).toHaveCSS("width", preview + 1 + "px");
});

test("layout settings preserve pixel widths and describe the collapsed state", async ({
  page,
}, info) => {
  const { section, sidebar, slider, collapse } = await layout(page);
  await expect(sidebar).toHaveCSS("width", "173px");
  await expect(slider).toHaveAttribute("aria-valuenow", "173", {
    timeout: 2000,
  });
  await slider.press("ArrowRight");
  await expect(sidebar).toHaveCSS("width", "174px");
  await collapse.click();
  await expect(slider).toHaveAccessibleDescription(/expand/i);
  await slider.press("End");
  await expect(section).toContainText("360 px");
  await expect(sidebar).not.toHaveCSS("width", "360px");
  await page.screenshot({ path: info.outputPath("layout-collapsed.png") });
  await collapse.click();
  await expect(sidebar).toHaveCSS("width", "360px");
  await slider.press("Home");
  await expect(sidebar).toHaveCSS("width", "120px");
  await page.reload();
  await expect(slider).toHaveAttribute("aria-valuenow", "120");
});

for (const language of ["en", "zh"] as const) {
  test(`layout settings remain usable after shrinking a wide sidebar in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 610 });
    await seedWorkbenchFixture(page, {
      currentPage: "settings",
      language,
      motion: "reduced",
      theme: language === "en" ? "dark" : "light",
      sharedSettings: { fontSize: "lg" },
    });
    await page.goto("./#/settings");
    const section = page.locator("#settings-layout");
    const sidebar = page.locator(".app-sidebar");
    const slider = section.getByRole("slider");
    await expect(sidebar).toBeVisible();
    await slider.press("End");
    await expect(slider).toHaveAttribute("aria-valuenow", "360");
    await section.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.screenshot({
      path: info.outputPath("layout-narrow-" + language + ".png"),
    });
    await checkSwitchRows(page, "desktop");
    await expect(slider).toBeInViewport({ ratio: 0.98, timeout: 2000 });
    const actual = await sidebar.evaluate(
      (el) => el.getBoundingClientRect().width,
    );
    expect(actual).toBeGreaterThanOrEqual(120);
    expect(actual).toBeLessThanOrEqual(150);
    await expect(slider).toHaveAttribute("aria-valuenow", "360");
    await expect(slider).toHaveAccessibleDescription(
      new RegExp(String(actual)),
    );
    await expect(section).toContainText("360 px");
    await expect(section).toContainText(actual + " px");
    await page.setViewportSize({ width: 1050, height: 710 });
    await expect(sidebar).toHaveCSS("width", "360px");
    await expect(slider).toHaveAccessibleDescription("");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.clientStateWrites.at(-1)?.preferences
              .sidebarWidth,
        ),
      )
      .toBe(360);
    expect(
      await page.evaluate(() => window.workbenchFixture.settingsWrites),
    ).toEqual([]);
    await page.reload();
    await expect(slider).toHaveAttribute("aria-valuenow", "360");
    await expect(sidebar).toHaveCSS("width", "360px");
  });

  test(`layout settings explain hidden navigation in a compact browser in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 610 });
    const { sidebar, slider, collapse } = await layout(page, 360, language);
    await expect(sidebar).toBeHidden();
    await checkSwitchRows(page, "browser");
    const desktop = page.locator("#settings-desktop");
    const t = language === "zh" ? zhCN : en;
    await expect(desktop).toHaveAccessibleDescription(t["desktop.browserOnly"]);
    await expect(desktop.getByRole("switch")).toHaveCount(0);
    const reason = language === "en" ? /wider/i : /加宽/;
    await expect(slider).toHaveAccessibleDescription(reason, { timeout: 2000 });
    await expect(collapse).toHaveAccessibleDescription(reason);
    await page.screenshot({
      path: info.outputPath("layout-browser-" + language + ".png"),
    });
    await page.setViewportSize({ width: 1000, height: 610 });
    await expect(sidebar).toHaveCSS("width", "360px");
    await expect(collapse).toHaveAccessibleDescription("");
  });

  test(`layout settings search focuses each sidebar control in ${language}`, async ({
    page,
  }) => {
    await layout(page, 156, language);
    const t = language === "en" ? en : zhCN;
    const input = page.getByRole("searchbox", { name: t["settings.search"] });
    for (const id of ["sidebarWidth", "sidebarCollapsed"] as const) {
      await input.fill(t[`settings.${id}`]);
      await expect(
        page
          .getByRole("dialog", { name: t["settings.search"] })
          .getByRole("button")
          .first(),
      ).toContainText(t[`settings.${id}`], { timeout: 2000 });
      await input.press("Enter");
      const row = page.locator("#settings-" + id);
      await expect(row).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(
        row.getByRole(id === "sidebarWidth" ? "slider" : "switch"),
      ).toBeFocused();
    }
  });
}
