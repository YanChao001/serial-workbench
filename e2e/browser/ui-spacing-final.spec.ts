/// <reference lib="dom" />
import { defaults } from "./json-fixtures";
import { expect, test, type Locator } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import type { WorkspaceDocument } from "@serial-workbench/contracts";
import {
  validateNodePackageManifest,
  validateSerialConfiguration,
} from "../../packages/contracts/src/generated/validators.mjs";
import automationManifest from "../../packages/plugin-sdk/examples/reference-automation/builtin-manifest.json" with { type: "json" };
import bundledAutomation from "../../crates/host/resources/node-packages/automation.json" with { type: "json" };
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

const generatedConfiguration: unknown = defaults.serialConfiguration;
if (!validateSerialConfiguration(generatedConfiguration))
  throw new Error("Invalid generated serial configuration");
const serialConfiguration = generatedConfiguration;

async function focusedControl(control: Locator, appearance: Locator = control) {
  await control.evaluate(async (element) => {
    const dialog = element.closest('[role="dialog"]');
    if (dialog)
      await Promise.all(
        dialog
          .getAnimations()
          .map((animation) => animation.finished.catch(() => {})),
      );
  });
  const before = await appearance.boundingBox();
  const contentBefore = await control.boundingBox();
  await control.focus();
  const visible = await control.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => {})),
    );
    return element.matches(":focus-visible");
  });
  const result = await appearance.evaluate(async (element) => {
    await Promise.all(
      element
        .getAnimations()
        .map((animation) => animation.finished.catch(() => {})),
    );
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      width: box.width,
      height: box.height,
      borderWidth: style.borderLeftWidth,
      borderColor: style.borderLeftColor,
      borderStyle: style.borderLeftStyle,
      outlineWidth: style.outlineWidth,
      outlineStyle: style.outlineStyle,
      shadow: style.boxShadow,
      focusWithin: element.matches(":focus-within"),
    };
  });
  expect(result.width).toBe(before?.width);
  expect(result.height).toBe(before?.height);
  const contentAfter = await control.boundingBox();
  expect(contentAfter?.width).toBe(contentBefore?.width);
  expect(contentAfter?.height).toBe(contentBefore?.height);
  expect(visible).toBe(true);
  return result;
}

function expectNoHalo(shadow: string) {
  expect(shadow === "none" || shadow.endsWith(" 0px 0px 0px 0px")).toBe(true);
}

for (const sample of [
  { language: "zh", theme: "dark", width: 1399, height: 924, intensity: 0 },
  { language: "zh", theme: "dark", width: 880, height: 600, intensity: 90 },
  { language: "en", theme: "light", width: 1120, height: 744, intensity: 90 },
  { language: "en", theme: "light", width: 880, height: 600, intensity: 0 },
] as const) {
  test(`compact spacing and distinct device selection (${sample.language}/${sample.theme}/${sample.intensity}/${sample.width})`, async ({
    page,
  }, info) => {
    const dictionary = sample.language === "zh" ? zhCN : en;
    const t = (key: keyof typeof en) => dictionary[key];
    const failures: string[] = [];
    page.on("pageerror", (error) => failures.push(error.message));
    await page.setViewportSize({ width: sample.width, height: sample.height });
    const workspace: WorkspaceDocument = {
      ...defaults.workspace,
      bindings: [
        {
          bindingId: "spacing-device",
          hostId: "workbench-gui-host",
          deviceId: "device",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          configuration: serialConfiguration,
          reconnect: { enabled: false, maxAttempts: "3", maxDelayMs: "1000" },
        },
      ],
      views: [t("workbench.draft"), "virtual:echo"].map((name, index) => ({
        id: `spacing-view-${index}`,
        name,
        color: "#84CC16",
        icon: "terminal",
        pinned: false,
        bindingId: "spacing-device",
        receiveMode: "text",
        sendMode: "text",
      })),
    };
    await seedWorkbenchFixture(page, {
      language: sample.language,
      theme: sample.theme,
      sidebarCollapsed: true,
      backgroundIntensity: sample.intensity,
      sharedSettings: { accent: "lime" },
      workspace,
    });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t("workbench.draft"),
      exact: true,
    });
    await expect(draft).toBeEditable();
    await draft.fill(
      "这是发送草稿，保持边缘与控件对齐。A longer local draft for spacing.",
    );
    const draftFrame = page.locator(".workbench-draft-frame");
    const draftFocus = await focusedControl(draft, draftFrame);
    expect(draftFocus.borderWidth).toBe("1px");
    expect(draftFocus.outlineStyle).toBe("none");
    expect(draftFocus.focusWithin).toBe(true);
    expectNoHalo(draftFocus.shadow);
    const deviceSelector = page.locator(".workbench-device-select");
    const selectorFocus = await focusedControl(deviceSelector);
    expect(selectorFocus.borderWidth).toBe("1px");
    expect(selectorFocus.outlineStyle).toBe("none");
    expectNoHalo(selectorFocus.shadow);
    await draft.focus();
    const geometry = await page.locator(".workbench").evaluate((root) => {
      function rect(selector: string) {
        const element =
          root.querySelector(selector) ?? document.querySelector(selector);
        if (!element) throw new Error(`Missing layout region ${selector}`);
        const { x, y, width, height, right, bottom } =
          element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          x,
          y,
          width,
          height,
          right,
          bottom,
          borderTop: parseFloat(style.borderTopWidth),
          borderBottom: parseFloat(style.borderBottomWidth),
        };
      }
      return {
        panel: rect(".workbench-device-select"),
        connection: rect(".workbench-connection"),
        receiveToolbar: rect(".workbench-receive-toolbar"),
        composeToolbar: rect(".workbench-compose-toolbar"),
        titlebar: rect(".app-title-bar"),
        titleAction: rect(".app-title-icon-button"),
        receiveEncoding: rect(
          ".workbench-receive-toolbar .workbench-encoding-select",
        ),
        sendEncoding: rect(
          ".workbench-compose-toolbar .workbench-encoding-select",
        ),
        editor: rect(".workbench-editor"),
        receive: rect(".workbench-receive-frame"),
        send: rect(".workbench-send"),
        input: rect(".workbench-draft-frame"),
        text: rect(".workbench-draft"),
        byteLabel: rect(".workbench-draft-bytes"),
        button: rect(".workbench-send-button"),
        tablist: rect(".workbench-tablist"),
        firstTab: rect('.workbench-tablist [role="tab"]'),
        mainWidth: root.clientWidth,
        scrollWidth: root.scrollWidth,
      };
    });
    expect(geometry.panel.width).toBeLessThanOrEqual(128);
    for (const encoding of [geometry.receiveEncoding, geometry.sendEncoding])
      expect(encoding.width).toBeLessThanOrEqual(112);
    for (const bar of [
      geometry.connection,
      geometry.receiveToolbar,
      geometry.composeToolbar,
    ])
      expect(bar.height).toBe(geometry.titlebar.height);
    for (const [bar, control] of [
      [geometry.titlebar, geometry.titleAction],
      [geometry.connection, geometry.panel],
      [geometry.receiveToolbar, geometry.receiveEncoding],
      [geometry.composeToolbar, geometry.sendEncoding],
    ] as const) {
      expect(control.height).toBe(geometry.panel.height);
      const available = bar.height - bar.borderTop - bar.borderBottom;
      expect(
        Math.abs(
          control.y - bar.y - bar.borderTop - (available - control.height) / 2,
        ),
      ).toBeLessThanOrEqual(0.5);
    }
    expect(geometry.button.width).toBeGreaterThanOrEqual(47);
    expect(Math.abs(geometry.button.y - geometry.input.y)).toBeLessThan(1);
    expect(
      Math.abs(geometry.button.height - geometry.input.height),
    ).toBeLessThan(1);
    const leftInset = geometry.receive.x - geometry.editor.x;
    const rightInset = geometry.editor.right - geometry.receive.right;
    const bottomInset = geometry.editor.bottom - geometry.receive.bottom;
    expect(leftInset).toBe(4);
    expect(Math.abs(leftInset - rightInset)).toBeLessThan(1);
    const verticalInset = geometry.panel.y - geometry.connection.y;
    const verticalGaps = [
      geometry.connection.bottom -
        geometry.connection.borderBottom -
        geometry.panel.bottom,
      geometry.receiveEncoding.y - geometry.receiveToolbar.y,
      geometry.receive.y - geometry.receiveEncoding.bottom,
      bottomInset,
      geometry.sendEncoding.y - geometry.composeToolbar.y,
      geometry.input.y - geometry.sendEncoding.bottom,
      geometry.send.bottom - geometry.input.bottom,
    ];
    expect(verticalInset).toBeGreaterThan(0);
    for (const gap of verticalGaps)
      expect(Math.abs(gap - verticalInset)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(geometry.input.x - geometry.receive.x)).toBeLessThan(1);
    expect(
      Math.abs(geometry.button.right - geometry.receive.right),
    ).toBeLessThan(1);
    expect(geometry.firstTab.x - geometry.tablist.x).toBeGreaterThanOrEqual(1);
    expect(geometry.firstTab.y - geometry.tablist.y).toBeGreaterThanOrEqual(1);
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.mainWidth + 1);
    expect(geometry.text.bottom).toBeLessThanOrEqual(geometry.byteLabel.y);
    expect(geometry.byteLabel.x).toBeGreaterThan(
      geometry.input.x + geometry.input.width / 2,
    );
    expect(geometry.byteLabel.right).toBeLessThanOrEqual(
      geometry.input.right - 12,
    );
    expect(geometry.byteLabel.bottom).toBeLessThanOrEqual(
      geometry.input.bottom,
    );
    const byteLabel = page.locator(".workbench-draft-bytes");
    const labelSemantics = await byteLabel.evaluate((label) => {
      const frame = label.closest(".workbench-draft-frame")!;
      const box = frame.getBoundingClientRect();
      return {
        tag: label.tagName,
        role: label.getAttribute("role"),
        tabindex: label.getAttribute("tabindex"),
        pointerEvents: getComputedStyle(label).pointerEvents,
        interactiveAncestor: Boolean(
          label.closest('button, a, [role="button"]'),
        ),
        gripAccessible:
          document.elementFromPoint(box.right - 3, box.bottom - 3) === frame,
      };
    });
    expect(labelSemantics).toEqual({
      tag: "SPAN",
      role: "note",
      tabindex: null,
      pointerEvents: "none",
      interactiveAncestor: false,
      gripAccessible: true,
    });
    const originalDraft = await draft.inputValue();
    await draft.fill(
      Array.from(
        { length: 8 },
        (_, index) => `${index + 1}. ${originalDraft}`,
      ).join("\n"),
    );
    const scrolled = await draft.evaluate((element) => {
      if (!(element instanceof HTMLTextAreaElement))
        throw new Error("Send draft is not an editable text area");
      element.scrollTop = element.scrollHeight;
      return {
        top: element.scrollTop,
        height: element.clientHeight,
        scrollHeight: element.scrollHeight,
        bottom: element.getBoundingClientRect().bottom,
      };
    });
    expect(scrolled.top).toBeGreaterThan(0);
    expect(scrolled.scrollHeight).toBeGreaterThan(scrolled.height);
    expect(scrolled.bottom).toBeLessThanOrEqual(
      (await byteLabel.boundingBox())!.y,
    );
    const stableFrame = await draftFrame.boundingBox();
    expect(stableFrame?.width).toBe(geometry.input.width);
    expect(stableFrame?.height).toBe(geometry.input.height);
    await draft.fill(originalDraft);
    const sidebarColors = await page
      .locator("#app-sidebar")
      .evaluate((sidebar) => {
        const root = document.documentElement;
        const original = root.dataset.accent;
        const before = getComputedStyle(sidebar).backgroundColor;
        root.dataset.accent = "rose";
        const after = getComputedStyle(sidebar).backgroundColor;
        root.dataset.accent = original;
        return { before, after };
      });
    expect(sidebarColors.after).toBe(sidebarColors.before);
    const toolbarBorders = await page
      .locator(
        ".workbench-connection, .workbench-receive-toolbar, .workbench-compose-toolbar",
      )
      .evaluateAll((bars) =>
        bars.map((bar) => ({
          toolbar: bar.className,
          colors: Array.from(
            bar.querySelectorAll(
              '.workbench-icon-button:is([data-variant="ghost"], [data-variant="outline"], [data-variant="secondary"]), [data-slot="select-trigger"]',
            ),
          )
            .filter((control) => control.getClientRects().length > 0)
            .map((control) => getComputedStyle(control).borderTopColor),
        })),
      );
    await page.screenshot({ path: info.outputPath("workbench-spacing.png") });
    const tool = page.getByRole("button", {
      name: t("workbench.tools.devices"),
      exact: true,
    });
    if (await tool.isVisible()) await tool.click();
    else {
      const menu = page.getByRole("button", {
        name: t("workbench.tools.more"),
        exact: true,
      });
      await menu.focus();
      await menu.press("ArrowDown");
      await page
        .getByRole("menuitem", {
          name: t("workbench.tools.devices"),
          exact: true,
        })
        .click();
    }
    const dialog = page.getByRole("dialog", {
      name: t("workbench.tools.devices"),
      exact: true,
    });
    const device = dialog.getByRole("button", {
      name: "Virtual serial",
      exact: true,
    });
    await expect(device).toHaveAttribute("aria-pressed", "true");
    const selection = await device.evaluate((element) => {
      const style = getComputedStyle(element);
      const marker = getComputedStyle(element, "::before");
      return {
        marker: marker.content,
        markerWidth: parseFloat(marker.width),
        markerTop: parseFloat(marker.top),
        markerBottom: parseFloat(marker.bottom),
        height: element.getBoundingClientRect().height,
        selectedBackground: style.backgroundColor,
        parentBackground: getComputedStyle(element.parentElement!)
          .backgroundColor,
        border: style.borderInlineStartColor,
        background: style.backgroundColor,
      };
    });
    expect(selection.marker).not.toBe("none");
    expect(selection.markerWidth).toBeGreaterThanOrEqual(2);
    expect(
      selection.height - selection.markerTop - selection.markerBottom,
    ).toBeGreaterThanOrEqual(8);
    expect(selection.selectedBackground).not.toBe(selection.parentBackground);
    expect(selection.border).not.toBe(selection.background);
    await device.press("Tab");
    const deviceFocus = await focusedControl(device);
    expect(deviceFocus.outlineWidth).toBe("1px");
    expect(deviceFocus.outlineStyle).toBe("solid");
    expectNoHalo(deviceFocus.shadow);
    await dialog.screenshot({ path: info.outputPath("device-selection.png") });
    if (sample.width === 1399) {
      await page.keyboard.press("Escape");
      const parameters = page
        .locator(".workbench-connection")
        .getByRole("button", {
          name: new RegExp(`^${t("workbench.tools.parameters")}`),
        });
      await parameters.click();
      const parameterDialog = page.getByRole("dialog", {
        name: t("workbench.tools.parameters"),
        exact: true,
      });
      const baud = parameterDialog.getByRole("combobox", {
        name: t("workbench.tools.baudRate"),
        exact: true,
      });
      const value = await baud.inputValue();
      const normalFocus = await focusedControl(baud);
      expect(normalFocus.borderWidth).toBe("1px");
      expectNoHalo(normalFocus.shadow);
      await baud.fill("0");
      await expect(baud).toHaveAttribute("aria-invalid", "true");
      const invalidFocus = await focusedControl(baud);
      expect(invalidFocus.borderWidth).toBe("1px");
      expect(invalidFocus.borderColor).not.toBe(normalFocus.borderColor);
      expectNoHalo(invalidFocus.shadow);
      await parameterDialog.screenshot({
        path: info.outputPath("input-focus-invalid.png"),
      });
      await page.emulateMedia({ forcedColors: "active" });
      const forcedFocus = await focusedControl(baud);
      expect(forcedFocus.borderWidth).toBe("1px");
      expect(forcedFocus.borderStyle).toBe("dashed");
      expectNoHalo(forcedFocus.shadow);
      await parameterDialog.screenshot({
        path: info.outputPath("input-focus-forced-colors.png"),
      });
      await baud.fill(value);
      await page.emulateMedia({ forcedColors: "none" });
    }
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.goto("./#/settings");
    const settingsSelect = page.locator(
      '#settings-language [data-slot="select-trigger"]',
    );
    await expect(settingsSelect).toBeVisible();
    const settingsBorder = await settingsSelect.evaluate(
      (control) => getComputedStyle(control).borderTopColor,
    );
    expect(toolbarBorders).toHaveLength(3);
    for (const { toolbar, colors } of toolbarBorders)
      expect([...new Set(colors)], toolbar).toEqual([settingsBorder]);
    await page.screenshot({
      path: info.outputPath("settings-control-border.png"),
    });
    expect(failures).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
    ).toEqual([]);
  });
}

test("compact shell aligns the expanded sidebar, title menus and settings", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 744 });
  await seedWorkbenchFixture(page, { theme: "dark", sidebarCollapsed: false });
  await page.goto("./#/");
  const sidebar = page.locator(".app-sidebar");
  await expect(sidebar).toHaveCSS("width", "144px");
  const workbenchLabel = sidebar
    .getByRole("link", { name: en["nav.overview"], exact: true })
    .locator(".app-sidebar-label");
  await expect
    .poll(() =>
      workbenchLabel.evaluate((label) => label.scrollWidth - label.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await expect(
    sidebar.getByRole("link", { name: en["nav.plugins"], exact: true }),
  ).toHaveCSS("font-size", "13px");
  const file = page.locator(".app-title-menu-trigger").first();
  await expect(file).toHaveCSS("height", "24px");
  await file.focus();
  await file.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem").first()).toHaveCSS(
    "min-height",
    "24px",
  );
  await page.screenshot({
    path: info.outputPath("compact-title-menu.png"),
    animations: "disabled",
  });
  await page.keyboard.press("Escape");
  await expect(file).toBeFocused();

  await sidebar
    .getByRole("link", { name: en["nav.settings"], exact: true })
    .click();
  const settings = page.locator(".settings-studio");
  await expect(settings).toBeVisible();
  await expect(
    settings.getByRole("heading", { name: en["settings.title"], exact: true }),
  ).toHaveCSS("font-size", "20px");
  const content = page.locator(".app-page-content");
  await expect(content).toHaveCSS("padding-inline-start", "12px");
  const widthSetting = settings.getByRole("slider", {
    name: en["settings.sidebarWidth"],
    exact: true,
  });
  await expect(widthSetting).toHaveAttribute("aria-valuemin", "120");
  await page.screenshot({
    path: info.outputPath("compact-settings-wide.png"),
    animations: "disabled",
  });

  await widthSetting.focus();
  await widthSetting.press("Home");
  await expect(widthSetting).toHaveAttribute("aria-valuenow", "120");
  await expect(sidebar).toHaveCSS("width", "120px");

  await page.setViewportSize({ width: 410, height: 460 });
  await sidebar
    .getByRole("button", { name: en["layout.collapseSidebar"], exact: true })
    .click();
  await expect(sidebar).toHaveCSS("width", "33px");
  await expect(content).toHaveCSS("padding-inline-start", "8px");
  await expect
    .poll(() =>
      content.evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await page.screenshot({
    path: info.outputPath("compact-settings-narrow.png"),
    animations: "disabled",
  });
});

test.describe("compact sidebar at 125% scaling", () => {
  test.use({ deviceScaleFactor: 1.25 });

  test("restores an old workspace with the compact default on open", async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1120, height: 740 });
    await seedWorkbenchFixture(page, {
      language: "zh",
      theme: "dark",
      sidebarCollapsed: false,
      workspace: {
        ...defaults.workspace,
        layout: { ...defaults.workspace.layout, sidebarWidth: 224 },
      },
    });
    await page.goto("./#/");
    const sidebar = page.locator(".app-sidebar");
    await expect(sidebar).toHaveCSS("width", "144px");
    await expect(page.locator(".app-main")).toHaveCSS(
      "inset-inline-start",
      "144px",
    );
    await expect(
      sidebar.getByRole("link", { name: zhCN["nav.overview"], exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath("sidebar-144-at-125.png"),
      animations: "disabled",
    });
  });
});

test("title and workbench menus fit their contents and keep actions reachable", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1120, height: 744 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    motion: "reduced",
  });
  await page.goto("./#/");
  const title = page.locator(".app-title-bar");
  const popup = page.getByRole("menu");
  const width = async () => {
    await expect(popup).toBeVisible();
    return popup.evaluate((menu) => {
      const rect = menu.getBoundingClientRect();
      if (menu.scrollWidth > menu.clientWidth + 1 || rect.left < 7) {
        throw new Error("Menu content exceeds its available width");
      }
      if (rect.right > window.innerWidth - 7) {
        throw new Error("Menu reaches beyond the viewport");
      }
      return Math.round(rect.width);
    });
  };
  const titleWidths = new Set<number>();
  for (const name of [en["title.file"], en["title.view"], en["title.help"]]) {
    const trigger = title.getByRole("button", { name, exact: true });
    await trigger.press("ArrowDown");
    titleWidths.add(await width());
    await expect(popup).toHaveCSS("padding", "4px");
    const rows = popup.locator("[role^=menuitem]");
    await expect
      .poll(() =>
        rows.evaluateAll((items) =>
          items.map((item) => Math.round(item.getBoundingClientRect().height)),
        ),
      )
      .toEqual(Array.from({ length: await rows.count() }, () => 24));
    await page.screenshot({
      path: info.outputPath("menu-" + name + "-wide.png"),
    });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
  expect(titleWidths.size).toBeGreaterThan(1);
  const more = page.locator(
    ".workbench-connection [data-slot=dropdown-menu-trigger]",
  );
  await more.press("ArrowDown");
  expect(await width()).toBeLessThan(280);
  await expect(popup).toHaveCSS("padding", "4px");
  await page.keyboard.press("Escape");
  await expect(more).toBeFocused();

  await page.setViewportSize({ width: 410, height: 320 });
  const compact = title.getByRole("button", {
    name: en["title.applicationMenu"],
    exact: true,
  });
  await compact.press("ArrowDown");
  expect(await width()).toBeLessThan(320);
  expect(
    await popup.evaluate((menu) => menu.scrollHeight > menu.clientHeight),
  ).toBe(true);
  expect(
    await popup.evaluate((menu) => menu.getBoundingClientRect().bottom),
  ).toBeLessThanOrEqual(320);
  await page.keyboard.press("End");
  const about = popup.getByRole("menuitem", {
    name: en["title.about"],
    exact: true,
  });
  await expect(about).toBeFocused();
  await expect(about).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("menu-compact.png") });
  await about.press("Escape");
  await expect(compact).toBeFocused();

  await page.setViewportSize({ width: 410, height: 258 });
  // Select 会在 resize 时关闭，等浏览器处理完尺寸变化再打开列表。
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) =>
            requestAnimationFrame(() => resolve(window.innerHeight)),
          ),
      ),
    )
    .toBe(258);
  const encoding = page.getByRole("combobox", {
    name: en["workbench.receiveEncoding"],
    exact: true,
  });
  const encodingWidth = (await encoding.boundingBox())!.width;
  await encoding.press("ArrowDown");
  const list = page.getByRole("listbox");
  // 编码候选说明比紧凑工具栏的触发框长，需要在视口内扩宽。
  await expect(
    list.getByText(en["workbench.encodingEvidencePending"]),
  ).toBeVisible();
  const listBounds = (await list.boundingBox())!;
  expect(listBounds.width).toBeGreaterThan(encodingWidth);
  expect(listBounds.x).toBeGreaterThanOrEqual(7.5);
  expect(listBounds.x + listBounds.width).toBeLessThanOrEqual(402.5);
  const viewport = list.locator("[data-slot=select-viewport]");
  await expect
    .poll(() => viewport.evaluate((box) => box.scrollHeight > box.clientHeight))
    .toBe(true);
  const selectedEncoding = list.getByRole("option", {
    name: "UTF-8",
    exact: true,
  });
  await expect(selectedEncoding).toBeFocused();
  await selectedEncoding.press("End");
  const finalEncoding = list.getByRole("option", {
    name: "UTF-16 BE",
    exact: true,
  });
  await expect(finalEncoding).toBeFocused();
  await expect(finalEncoding).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("options-compact.png") });
  await finalEncoding.press("Home");
  const firstEncoding = list.getByRole("option").first();
  await expect(firstEncoding).toBeFocused();
  await expect(firstEncoding).toBeInViewport({ ratio: 1 });
  await firstEncoding.press("Escape");
  await expect(encoding).toBeFocused();
});

for (const sample of [
  { language: "zh", theme: "light", width: 1120, height: 744 },
  { language: "en", theme: "dark", width: 720, height: 540 },
] as const) {
  test(`segmented controls share appearance and keyboard selection (${sample.language}/${sample.theme})`, async ({
    page,
  }, info) => {
    const messages = sample.language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: sample.width, height: sample.height });
    if (!validateNodePackageManifest(automationManifest))
      throw new Error("Invalid automation manifest");
    const { source, keyId, publicKeySha256 } = bundledAutomation.sourceApproval;
    const verifiedSource = { source, keyId, publicKeySha256 };
    const archiveSha256 = bundledAutomation.archiveSha256;
    await seedWorkbenchFixture(page, {
      language: sample.language,
      theme: sample.theme,
      sidebarCollapsed: sample.language === "zh",
      motion: "reduced",
      backgroundIntensity: 0,
      sharedSettings: { accent: "lime" },
      plugin: {
        archive: {
          reference: {
            kind: "file",
            id: "automation",
            hostId: "workbench-gui-host",
          },
          name: "automation.zip",
          length: "4096",
          mime: "application/zip",
        },
        installation: {
          manifest: automationManifest,
          archiveSha256,
          verifiedSource,
          enabled: true,
          executionTrust: {
            archiveSha256,
            permissions: automationManifest.permissions,
            verifiedSource,
          },
        },
        initiallyInstalled: true,
      },
    });
    async function appearance(group: Locator) {
      await expect(group).toBeVisible();
      await expect(group).toHaveClass(/\bui-segmented-control\b/);
      const selected = group.locator(
        '.ui-segmented-item:is([data-state="active"], [data-state="on"])',
      );
      await expect(selected).toHaveCount(1);
      return group.evaluate((element) => {
        const frame = getComputedStyle(element);
        const edge = getComputedStyle(element, "::before");
        const next = getComputedStyle(
          element.querySelector(".ui-segmented-item + .ui-segmented-item")!,
        );
        const item = getComputedStyle(
          element.querySelector(
            '.ui-segmented-item:is([data-state="active"], [data-state="on"])',
          )!,
        );
        return {
          height: frame.height,
          borderRadius: frame.borderRadius,
          border: edge.borderTopColor,
          borderWidth: edge.borderTopWidth,
          divider: next.borderInlineStartColor,
          dividerWidth: next.borderInlineStartWidth,
          surface: frame.backgroundColor,
          active: item.backgroundColor,
          itemRadius: item.borderRadius,
          clip: item.backgroundClip,
          font: item.fontSize,
        };
      });
    }
    await page.goto("./#/");
    const receive = page.locator(
      ".workbench-receive-toolbar [data-slot=toggle-group]",
    );
    const send = page.locator(
      ".workbench-compose-toolbar [data-slot=toggle-group]",
    );
    const baseline = await appearance(receive);
    expect(baseline).toMatchObject({
      height: "24px",
      borderWidth: "1px",
      dividerWidth: "1px",
      itemRadius: "0px",
      clip: "border-box",
    });
    expect(baseline.divider).toBe(baseline.border);
    expect(baseline.active).not.toBe(baseline.surface);
    expect(await appearance(send)).toEqual(baseline);
    const hex = receive.getByRole("radio", { name: "HEX", exact: true });
    await receive.getByRole("radio").first().press("ArrowRight");
    await expect(hex).toBeFocused();
    await expect(hex).toHaveCSS("outline-style", "solid");
    await receive.screenshot({ path: info.outputPath("segmented-focus.png") });
    await expect(hex).toHaveCSS("outline-offset", "-3px");
    await hex.press("Space");
    await expect(hex).toBeChecked();
    await expect(receive).toHaveCSS("height", "24px");
    await hex.blur();
    await page.screenshot({ path: info.outputPath("workbench-segmented.png") });

    await page.goto("./#/plugins");
    await expect(
      page.getByRole("heading", {
        level: 1,
        name: messages["nav.plugins"],
        exact: true,
      }),
    ).toHaveClass(/\bsr-only\b/);
    const tabs = page.getByRole("tablist", { name: messages["nav.plugins"] });
    expect(await appearance(tabs)).toEqual(baseline);
    await expect(
      page.getByRole("tabpanel").locator("li > button").first(),
    ).toBeVisible();
    await page.screenshot({ path: info.outputPath("plugins-segmented.png") });
    await tabs
      .getByRole("tab", { name: messages["plugins.installed"] })
      .press("ArrowRight");
    const market = tabs.getByRole("tab", {
      name: messages["plugins.market.title"],
    });
    await expect(market).toBeFocused();
    await expect(market).toHaveAttribute("aria-selected", "true");
    await expect(market).toHaveCSS("outline-offset", "-3px");

    await page.goto("./#/settings");
    const fontSize = page.locator(
      "#settings-fontSize [data-slot=toggle-group]",
    );
    expect(await appearance(fontSize)).toEqual(baseline);
    await page.screenshot({ path: info.outputPath("settings-segmented.png") });
    await page.emulateMedia({ forcedColors: "active" });
    await expect
      .poll(() =>
        fontSize.evaluate((group) => {
          const frame = getComputedStyle(group, "::before");
          return [
            frame.borderTopWidth,
            frame.borderTopStyle,
            frame.borderTopColor,
          ];
        }),
      )
      .toEqual([
        "1px",
        "solid",
        await page.evaluate(() => getComputedStyle(document.body).color),
      ]);
    const selectedFont = fontSize.locator('[data-state="on"]');
    await expect(selectedFont).toHaveCSS("forced-color-adjust", "none");
    await page.keyboard.press("Tab");
    await selectedFont.focus();
    await expect(selectedFont).toHaveCSS("outline-offset", "-3px");
    await expect(selectedFont).toHaveCSS(
      "outline-color",
      await selectedFont.evaluate((node) => getComputedStyle(node).color),
    );
    await fontSize.screenshot({
      path: info.outputPath("segmented-contrast.png"),
    });
  });
}
