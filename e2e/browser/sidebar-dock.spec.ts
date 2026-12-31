import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function expectDock(page: Page, side: "left" | "right") {
  const sidebar = page.locator("#app-sidebar");
  await expect(sidebar).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      sidebar.evaluate((element) => {
        const bar = element.getBoundingClientRect();
        const main = document.querySelector("main")!.getBoundingClientRect();
        if (bar.width === 0 || main.width === 0) return;
        if (Math.abs(main.right - bar.left) <= 1) return "right";
        if (Math.abs(main.left - bar.right) <= 1) return "left";
      }),
    )
    .toBe(side);
}

test("expanded sidebar shows both default English names and preserves keyboard access when narrowed", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await seedWorkbenchFixture(page, { language: "en", theme: "dark" });
  await page.goto("./#/");
  const sidebar = page.locator("#app-sidebar");
  await expectDock(page, "left");
  const heading = sidebar.getByRole("button", {
    name: "Workspace Dock sidebar on the right",
    exact: true,
  });
  const workbench = sidebar.getByRole("link", {
    name: "Send & Receive",
    exact: true,
  });
  await expect(heading).toBeVisible();
  await expect(workbench).toBeVisible();
  await expect(sidebar).toHaveCSS("width", "144px");
  await sidebar.screenshot({ path: info.outputPath("sidebar-default.png") });
  await expect(heading).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(heading).toHaveCSS("cursor", "grab");
  const toggle = sidebar.getByRole("button", { name: "Collapse sidebar" });
  await toggle.press("Shift+Tab");
  await expect(heading).toBeFocused();
  await expect(heading).toHaveCSS("outline-style", "solid");
  await sidebar.screenshot({
    path: info.outputPath("sidebar-handle-focus.png"),
  });
  await heading.press("Escape");
  const widths = () =>
    sidebar
      .locator(
        ".app-sidebar-top-heading [data-dock-label], .app-sidebar-link .app-sidebar-label",
      )
      .evaluateAll((elements) =>
        elements.map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          const text = range.getBoundingClientRect().width;
          const available =
            rect.width -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight) -
            parseFloat(style.borderLeftWidth) -
            parseFloat(style.borderRightWidth);
          return {
            name: el.textContent,
            available,
            text,
            scroll: el.scrollWidth,
            client: el.clientWidth,
          };
        }),
      );
  expect(
    (await widths()).filter(
      (item) => item.text > item.available || item.scroll > item.client,
    ),
  ).toEqual([]);
  const separator = sidebar.getByRole("separator");
  await separator.press("Home");
  await expect(sidebar).toHaveCSS("width", "120px");
  for (let i = 0; i < (await sidebar.getByRole("link").count()); i++)
    await page.keyboard.press("Shift+Tab");
  await expect(workbench).toBeFocused();
  await expect(page.getByRole("tooltip")).toHaveText("Send & Receive");
  await sidebar.screenshot({ path: info.outputPath("sidebar-narrow.png") });
  await separator.press("Enter");
  await expect(sidebar).toHaveCSS("width", "144px");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await heading.press("Space");
  await expectDock(page, "right");
  expect(
    (await widths()).filter(
      (item) => item.text > item.available || item.scroll > item.client,
    ),
  ).toEqual([]);
  await sidebar.screenshot({ path: info.outputPath("sidebar-right.png") });
});

test("subpixel clipping opens a full label by hover and keyboard, while a complete label stays quiet", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "light",
    workspace: {
      ...defaults.workspace,
      name: "Scope",
      layout: { sidebarWidth: 142, panelHeight: 192 },
    },
  });
  await page.goto("./#/");
  const bar = page.locator("#app-sidebar");
  const link = bar.getByRole("link", { name: "Send & Receive", exact: true });
  const tooltip = page.getByRole("tooltip");
  await expect(bar).toHaveCSS("width", "142px");
  // 按实际字体固定小数裁切场景，避免跨平台字体差异使测试失去覆盖。
  await link.locator(".app-sidebar-label").evaluate((label) => {
    const text = label.firstElementChild!.getBoundingClientRect().width;
    label.style.flex = "none";
    label.style.width = text - 0.0625 + "px";
  });
  await link.hover();
  await expect(tooltip).toHaveText("Send & Receive");
  await page.mouse.move(450, 300);
  await expect(tooltip).toHaveCount(0);
  const toggle = bar.getByRole("button", { name: "Collapse sidebar" });
  await toggle.press("Tab");
  await expect(link).toBeFocused();
  await expect(tooltip).toHaveText("Send & Receive");
  await page.screenshot({ path: info.outputPath("sidebar-tooltip.png") });
  await link.press("Escape");
  await expect(tooltip).toHaveCount(0);
  await expect(link).toBeFocused();
  await link.locator(".app-sidebar-label").evaluate((label) => {
    label.style.removeProperty("flex");
    label.style.removeProperty("width");
  });
  await bar.getByRole("separator").press("Shift+ArrowRight");
  await expect(bar).toHaveCSS("width", "174px");
  await toggle.press("Tab");
  await expect(link).toBeFocused();
  await expect(tooltip).toHaveCount(0);
});

test("Chinese narrow dock preserves keyboard hints, the draft and icon position", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "light",
    drafts: { unconnected: "保留" },
  });
  await page.goto("./#/");
  const bar = page.locator("#app-sidebar");
  const link = bar.getByRole("link", { name: "收发调试", exact: true });
  const draft = page.getByRole("textbox", { name: "发送草稿", exact: true });
  const toggle = bar.getByRole("button", { name: "折叠侧栏" });
  const tooltip = page.getByRole("tooltip");
  await expect(draft).toHaveValue("保留");
  await expectDock(page, "left");
  await toggle.press("Shift+Tab");
  await expect(tooltip).toContainText("侧栏停靠在右侧");
  await page.keyboard.press("Tab");
  await expect(tooltip).toHaveText("折叠侧栏");
  // 不等提示完成打开就换焦，侧栏只应保留最后一个控件的提示。
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
  }
  await expect(toggle).toBeFocused();
  await expect(tooltip).toHaveText("折叠侧栏");
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  const icon = link.locator("svg");
  const x = async () => icon.evaluate((el) => el.getBoundingClientRect().x);
  const expanded = await x();
  await page.keyboard.press("Space");
  await expect(bar).toHaveAttribute("data-collapsed", "true");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(tooltip).toHaveText("收发调试");
  expect(await x()).toBe(expanded);
  await page.screenshot({ path: info.outputPath("sidebar-zh.png") });
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Space");
  await expect(bar).toHaveAttribute("data-collapsed", "false");
  await expectDock(page, "left");
  await expect(draft).toHaveValue("保留");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("sidebar drag Escape restores the width and ignores the subsequent release", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await expectDock(page, "left");
  const bar = page.locator("#app-sidebar");
  const handle = bar.getByRole("separator");
  await expect(bar).toHaveCSS("width", "144px");
  await handle.hover();
  await page.mouse.down();
  await page.mouse.move(245, 300, { steps: 4 });
  await expect(bar).toHaveAttribute("data-resizing", "true");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(bar).toHaveAttribute("data-resizing", "false");
  await expect(handle).toHaveAttribute("aria-valuenow", "144", {
    timeout: 1500,
  });
  await expect(bar).toHaveCSS("width", "144px");
  await expect(handle).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["zh", "en"] as const) {
  test(`sidebar shortcut only redirects focus from disappearing controls (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({
      width: language === "zh" ? 550 : 940,
      height: 640,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      drafts: { unconnected: "KEEP" },
    });
    await page.goto("./#/");
    const bar = page.locator("#app-sidebar");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await expect(draft).toHaveValue("KEEP");
    const toggle = bar.getByRole("button", {
      name: t["layout.expandSidebar"],
      exact: true,
    });
    const dock = (right: boolean) =>
      bar.getByRole("button", {
        name: t[right ? "workbench.dockLeft" : "workbench.dockRight"],
      });
    for (const side of ["left", "right"] as const) {
      if (side === "right") await dock(false).press("Enter");
      await expectDock(page, side);
      for (const [index, control] of [
        dock(side === "right"),
        bar.getByRole("separator"),
      ].entries()) {
        await control.press("Control+b");
        await expect(bar).toHaveAttribute("data-collapsed", "true");
        await bar.screenshot({
          path: info.outputPath(`collapse-${language}-${side}-${index}.png`),
        });
        await expect(toggle).toBeFocused({ timeout: 1500 });
        await page.keyboard.press("Enter");
        await expect(bar).toHaveAttribute("data-collapsed", "false");
        await expect(
          bar.getByRole("button", {
            name: t["layout.collapseSidebar"],
            exact: true,
          }),
        ).toBeFocused();
        await expectDock(page, side);
      }
    }
    const link = bar.getByRole("link").first();
    for (const collapsed of ["true", "false"]) {
      await link.press("Control+b");
      await expect(bar).toHaveAttribute("data-collapsed", collapsed);
      await expect(link).toBeFocused();
    }
    // 草稿内的组合键不应触发侧栏命令。
    await draft.press("Control+b");
    await expect(draft).toBeFocused();
    await expect(bar).toHaveAttribute("data-collapsed", "false");
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.sentBytes,
        window.workbenchFixture.workspaceWrites,
      ]),
    ).toEqual([[], []]);
  });
}

test("sidebar held Enter changes docking and collapse only once", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await expectDock(page, "left");
  const bar = page.locator("#app-sidebar");
  await bar.getByRole("button", { name: "Dock sidebar on the right" }).focus();
  await page.keyboard.down("Enter");
  await expectDock(page, "right");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(bar).toHaveAttribute("data-dock", "right", { timeout: 1500 });
  await bar.getByRole("button", { name: "Collapse sidebar" }).focus();
  await page.keyboard.down("Enter");
  await expect(bar).toHaveAttribute("data-collapsed", "true");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(bar).toHaveAttribute("data-collapsed", "true", {
    timeout: 1500,
  });
  await expect(
    bar.getByRole("button", { name: "Expand sidebar" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(bar).toHaveAttribute("data-collapsed", "false");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function saveDock(page: Page, right: boolean) {
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const toggle = editor.getByRole("checkbox", {
    name: "Dock sidebar on the right",
  });
  await expect(toggle).toBeChecked({ checked: !right });
  await toggle.press("Space");
  await expect(toggle).toBeChecked({ checked: right });
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    editor.getByText("Workspace saved", { exact: true }),
  ).toBeVisible();
  const layout = await page.evaluate(
    () => window.workbenchFixture.workspaceWrites.at(-1)?.layout,
  );
  expect(layout).toBeDefined();
  if (right) expect(layout).toHaveProperty("sidebarRight", true);
  else expect(layout).not.toHaveProperty("sidebarRight");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Send draft" })).toBeVisible();
  await expectDock(page, right ? "right" : "left");
}

test("plugin navigation keeps the workspace edge, grip, width and draft", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1400, height: 924 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    drafts: { unconnected: "KEEP" },
    workspace: {
      ...defaults.workspace,
      name: "Bench",
      layout: { sidebarWidth: 180, panelHeight: 192 },
    },
  });
  await page.goto("./#/");
  const bar = page.locator("#app-sidebar");
  const draft = page.getByRole("textbox", {
    name: zhCN["workbench.draft"],
    exact: true,
  });
  await expect(draft).toHaveValue("KEEP");
  async function drag(side: "left" | "right") {
    await bar
      .getByRole("button", {
        name: zhCN[
          side === "right" ? "workbench.dockRight" : "workbench.dockLeft"
        ],
      })
      .hover();
    await page.mouse.down();
    const x = side === "right" ? 1380 : 20;
    const preview = page.locator("[data-sidebar-drop]");
    await page.mouse.move(x, 190, { steps: 5 });
    await expect(preview).toBeVisible();
    await page.screenshot({
      path: info.outputPath("preview-" + side + ".png"),
    });
    const bounds = (await preview.boundingBox())!;
    const sidebar = (await bar.boundingBox())!;
    expect(bounds.y).toBeCloseTo(sidebar.y, 0);
    expect(bounds.height).toBeCloseTo(sidebar.height, 0);
    await page.mouse.move(x, sidebar.y / 2);
    await expect(preview).toHaveAttribute("data-sidebar-drop", "drag");
    await page.mouse.up();
    await expect(preview).toHaveCount(0);
    await expectDock(page, side === "right" ? "left" : "right");
    await bar.locator(".app-sidebar-dock").hover();
    await page.mouse.down();
    await page.mouse.move(side === "right" ? 1380 : 20, 190, { steps: 5 });
    await expect(page.locator("[data-sidebar-drop]")).toHaveAttribute(
      "data-sidebar-drop",
      "ready",
    );
    await page.mouse.up();
    await expectDock(page, side);
  }
  await drag("right");
  await bar
    .getByRole("link", { name: zhCN["nav.plugins"], exact: true })
    .click();
  const search = page.getByRole("searchbox", {
    name: zhCN["plugins.searchLabel"],
  });
  await expect(search).toBeVisible();
  await page.mouse.move(700, 420);
  await page.screenshot({
    path: info.outputPath("plugin-right-zh.png"),
    animations: "disabled",
  });
  await expectDock(page, "right");
  await expect(bar).toHaveCSS("width", "180px");
  await search.fill("UART");
  await drag("left");
  await expect(search).toHaveValue("UART");
  await bar.getByRole("separator").press("ArrowRight");
  await expect(bar).toHaveCSS("width", "188px");
  await page.mouse.move(700, 420);
  await page.screenshot({
    path: info.outputPath("plugin-left-zh.png"),
    animations: "disabled",
  });
  await bar
    .getByRole("link", { name: zhCN["nav.overview"], exact: true })
    .click();
  await expect(draft).toHaveValue("KEEP");
  await expectDock(page, "left");
  await expect(bar).toHaveCSS("width", "188px");
  expect(
    await page.evaluate(() => [
      window.workbenchFixture.sentBytes,
      window.workbenchFixture.workspaceWrites,
    ]),
  ).toEqual([[], []]);
});

test("settings shares the saved edge and keeps the client width independent", async ({
  page,
}) => {
  const wide = { width: 1180, height: 760 };
  await page.setViewportSize(wide);
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: {
      ...defaults.workspace,
      name: "Bench",
      layout: { sidebarWidth: 176, panelHeight: 192 },
    },
  });
  await page.goto("./#/");
  const sidebar = page.locator("#app-sidebar");
  await expect(sidebar).toHaveCSS("width", "176px");
  await expectDock(page, "left");
  await saveDock(page, true);

  const separator = sidebar.getByRole("separator");
  await expect(sidebar).toHaveCSS("width", "176px");
  await separator.press("ArrowLeft");
  await expect(sidebar).toHaveCSS("width", "184px");
  await separator.press("ArrowRight");
  await expect(sidebar).toHaveCSS("width", "176px");
  const box = await separator.boundingBox();
  const bar = await sidebar.boundingBox();
  if (!box || !bar) throw new Error("Sidebar resize handle is missing");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  expect(Math.abs(x - bar.x)).toBeLessThanOrEqual(2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y, { steps: 4 });
  await page.mouse.up();
  await expect(sidebar).toHaveCSS("width", "216px");

  await page.setViewportSize({ width: 420, height: 760 });
  await expect(sidebar).toHaveCSS("width", "144px");
  await expectDock(page, "right");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  await expectDock(page, "right");
  await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
  await page.setViewportSize(wide);
  await expect(sidebar).toHaveCSS("width", "216px");
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(page.locator("#settings-language")).toBeVisible();
  await expectDock(page, "right");
  await expect(sidebar).toHaveCSS("width", "144px");
  await sidebar
    .getByRole("button", { name: en["workbench.dockLeft"] })
    .press("Space");
  await expectDock(page, "left");
  await sidebar
    .getByRole("link", { name: en["nav.overview"], exact: true })
    .click();
  await expect(page.getByRole("textbox", { name: "Send draft" })).toBeVisible();
  await expectDock(page, "left");
  await expect(sidebar).toHaveCSS("width", "216px");
  await sidebar
    .getByRole("button", { name: en["workbench.dockRight"] })
    .press("Enter");
  await expectDock(page, "right");
  await saveDock(page, false);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("sidebar heading previews, cancels and saves docking without starting I/O", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1080, height: 740 });
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: { ...defaults.workspace, name: "Drag bench" },
  });
  await page.goto("./#/");
  await expectDock(page, "left");
  const handle = page
    .locator("#app-sidebar")
    .getByRole("button", { name: "Dock sidebar on the right" });
  await expect(handle).toHaveAccessibleName(
    "Workspace Dock sidebar on the right",
  );
  const edge = page.locator("[data-sidebar-drop]");
  async function drag() {
    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(1060, 230, { steps: 4 });
    await expect(edge).toHaveAttribute("data-sidebar-drop", "ready");
    await expect(edge).toBeInViewport({ ratio: 1 });
  }
  await drag();
  await expect(handle).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(edge).toHaveAttribute("data-sidebar-drop", "ready", {
    timeout: 1500,
  });
  await page.keyboard.press("Space");
  await expectDock(page, "left");
  await expect(edge).toHaveAttribute("data-sidebar-drop", "ready");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(edge).toHaveCount(0);
  await expectDock(page, "left");
  await expect(handle).toBeFocused();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(handle).toBeFocused();
  await expectDock(page, "left");
  await drag();
  try {
    await page.keyboard.press("Control+k");
    const search = page
      .getByRole("dialog", { name: "Quick actions" })
      .getByRole("combobox");
    await expect(search).toBeFocused();
    await expect(edge).toHaveCount(0);
  } finally {
    await page.mouse.up();
  }
  await page.keyboard.press("Escape");
  await expect(handle).toBeFocused();
  await expectDock(page, "left");
  await drag();
  await page.keyboard.down("Space");
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expectDock(page, "right");
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Save current layout", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.workspaceWrites.at(-1)?.layout.sidebarRight,
      ),
    )
    .toBe(true);
  await page.reload();
  await expectDock(page, "right");
  await page
    .locator("#app-sidebar")
    .getByRole("button", { name: "Dock sidebar on the left" })
    .press("Enter");
  await expectDock(page, "left");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const right of [false, true]) {
  const side = right ? "right" : "left";
  test(`resizing the window cancels docking from the ${side} sidebar`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1120, height: 680 });
    await seedWorkbenchFixture(page, {
      language: "en",
      theme: right ? "dark" : "light",
      motion: "reduced",
      workspace: {
        ...defaults.workspace,
        layout: { sidebarRight: right, sidebarWidth: 208, panelHeight: 192 },
      },
    });
    await page.goto("./#/");
    await expectDock(page, side);
    const sidebar = page.locator("#app-sidebar");
    const grip = sidebar.getByRole("button", {
      name: right ? "Dock sidebar on the left" : "Dock sidebar on the right",
    });
    const preview = page.locator("[data-sidebar-drop]");
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await draft.fill("AT+READ?");
    await grip.hover();
    await page.mouse.down();
    await page.mouse.move(right ? 24 : 1096, 180, { steps: 4 });
    await expect(preview).toHaveAttribute("data-sidebar-drop", "ready");
    await page.setViewportSize({ width: 1200, height: 620 });
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1200);
    await page.screenshot({ path: info.outputPath("resize-" + side + ".png") });
    await expect.soft(preview).toHaveCount(0, { timeout: 1500 });
    await page.mouse.move(right ? 16 : 1184, 180);
    await page.mouse.up();
    await expectDock(page, side);
    await expect(grip).toBeFocused();
    await expect(draft).toHaveValue("AT+READ?");
    await grip.hover();
    await page.mouse.down();
    await page.mouse.move(right ? 16 : 1184, 180, { steps: 4 });
    await expect(preview).toHaveAttribute("data-sidebar-drop", "ready");
    await page.mouse.up();
    await expectDock(page, right ? "left" : "right");
    expect(
      await page.evaluate(() => [
        window.workbenchFixture.workspaceWrites,
        window.workbenchFixture.sentBytes,
      ]),
    ).toEqual([[], []]);
  });

  test(`resizing the window cancels a ${side} splitter drag even at the same width limit`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1120, height: 680 });
    await seedWorkbenchFixture(page, {
      language: "en",
      theme: right ? "dark" : "light",
      motion: "reduced",
      workspace: {
        ...defaults.workspace,
        layout: { sidebarRight: right, sidebarWidth: 208, panelHeight: 192 },
      },
    });
    await page.goto("./#/");
    const sidebar = page.locator("#app-sidebar");
    const handle = sidebar.getByRole("separator");
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    const save = page.getByRole("button", {
      name: "Save current layout",
      exact: true,
    });
    await expectDock(page, side);
    await draft.fill("AT+READ?");
    await handle.press(right ? "ArrowLeft" : "ArrowRight");
    await expect(handle).toHaveAttribute("aria-valuenow", "216");
    for (const width of [880, 320]) {
      const bounds = await handle.boundingBox();
      if (!bounds) throw Error("Missing sidebar splitter");
      const x = bounds.x + bounds.width / 2;
      const y = bounds.y + bounds.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + (right ? -48 : 48), y);
      await expect(handle).toHaveAttribute("aria-valuenow", "264");
      await page.setViewportSize({ width, height: 680 });
      await expectDock(page, side);
      await page.screenshot({
        path: info.outputPath(`drag-${side}-${width}.png`),
      });
      await expect(sidebar).toHaveAttribute("data-resizing", "false", {
        timeout: 1800,
      });
      await expect(handle).toHaveAttribute(
        "aria-valuenow",
        width === 320 ? "120" : "216",
      );
      await expect(draft).toBeInViewport({ ratio: 1 });
      await expect(draft).toHaveValue("AT+READ?");
      await page.mouse.up();
      await page.setViewportSize({ width: 1120, height: 680 });
      await expectDock(page, side);
      await expect(sidebar).toHaveCSS("width", "216px");
      await expect(handle).toBeFocused();
    }
    await save.click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          window.workbenchFixture.workspaceWrites.map(({ layout }) => [
            layout.sidebarRight ?? false,
            layout.sidebarWidth,
          ]),
        ),
      )
      .toEqual([[right, 216]]);
    await expect(save).toBeEnabled();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await page.reload();
    await expectDock(page, side);
    await expect(sidebar).toHaveCSS("width", "216px");
  });
}

test("a later dock and width choice survives a delayed save and immersive navigation follows the saved edge", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1140, height: 760 });
  await seedWorkbenchFixture(page, {
    language: "en",
    motion: "reduced",
    workspace: {
      ...defaults.workspace,
      name: "Late layout",
      layout: { sidebarWidth: 176, panelHeight: 192 },
    },
  });
  await page.goto("./#/");
  await expectDock(page, "left");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.exposeBinding("holdLayoutReceipt", () => gate);
  await page.evaluate(() => {
    const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    if (!native || typeof native !== "object")
      throw Error("Missing native fixture");
    const invoke: unknown = Reflect.get(native, "invoke");
    if (typeof invoke !== "function") throw Error("Missing invoke");
    const hold: unknown = Reflect.get(window, "holdLayoutReceipt");
    if (typeof hold !== "function") throw Error("Missing receipt gate");
    let fullscreen = false;
    Reflect.set(
      native,
      "invoke",
      async (
        command: string,
        args?: { value?: boolean; intent?: { kind?: string } },
      ) => {
        if (command === "plugin:window|is_fullscreen") return fullscreen;
        if (command === "plugin:window|set_fullscreen") {
          fullscreen = args?.value === true;
          return;
        }
        const result: unknown = await Reflect.apply(invoke, native, [
          command,
          args,
        ]);
        if (
          command === "host_apply_document_intent" &&
          args?.intent?.kind === "workspaceSave"
        )
          await hold();
        return result;
      },
    );
  });
  const move = (side: string) =>
    page
      .locator("#app-sidebar")
      .getByRole("button", { name: "Dock sidebar on the " + side });
  const save = page.getByRole("button", {
    name: "Save current layout",
    exact: true,
  });
  const bar = page.locator("#app-sidebar");
  const splitter = bar.getByRole("separator");
  await move("right").click();
  await expectDock(page, "right");
  await splitter.press("ArrowLeft");
  await expect(bar).toHaveCSS("width", "184px");
  await save.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.workspaceWrites.length),
    )
    .toBe(1);
  await move("left").click();
  await expectDock(page, "left");
  await splitter.press("Shift+ArrowRight");
  await expect(bar).toHaveCSS("width", "216px");
  release();
  await expect(save).toBeEnabled();
  await expectDock(page, "left");
  await bar.screenshot({ path: info.outputPath("after-receipt.png") });
  await expect(bar).toHaveCSS("width", "216px", { timeout: 1500 });
  await expect(splitter).toHaveAttribute("aria-valuenow", "216");
  await expect(splitter).toBeFocused();
  await save.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.workspaceWrites.map((doc) => [
          doc.layout.sidebarRight ?? false,
          doc.layout.sidebarWidth,
          doc.layout.sidebarWidthCustom ?? false,
        ]),
      ),
    )
    .toEqual([
      [true, 184, true],
      [false, 216, false],
    ]);
  await expect(save).toBeEnabled();
  await move("right").press("Space");
  await expectDock(page, "right");
  await page.keyboard.press("F11");
  const edge = page.locator('.immersive-edge[data-edge="right"]');
  await expect(edge).toBeVisible();
  await page.mouse.move(1139, 300);
  await expect(edge).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#app-sidebar")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("F11");
  await expectDock(page, "right");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.reload();
  await expectDock(page, "left");
  await expect(bar).toHaveCSS("width", "216px");
});
