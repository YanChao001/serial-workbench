/// <reference lib="dom" />
import { pasteLines } from "./automation-hex";
import { defaults } from "./json-fixtures";
import { expect, test, type Page } from "@playwright/test";
import {
  fixtureDevice,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import type { WorkspaceDocument } from "@serial-workbench/contracts";

async function openTool(page: Page, name: string) {
  const menu = page.getByRole("button", {
    name: /Workspace menu|工作区菜单/,
    exact: true,
  });
  // 等前一个模态工具完成关闭与 aria 隔离清理，再判断当前宽度的实际入口。
  await expect(menu).toBeVisible();
  const direct = page.getByRole("button", { name, exact: true });
  if (await direct.isVisible()) await direct.click();
  else {
    await menu.focus();
    await menu.press("ArrowDown");
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
}

for (const language of ["zh", "en"] as const) {
  test(`workspace menu uses available height and keeps both ends reachable (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    const width = zh ? 1024 : 460;
    await page.setViewportSize({ width, height: 960 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP");
    const trigger = page.getByRole("button", {
      name: t["workbench.tools.more"],
      exact: true,
    });
    const menu = page.getByRole("menu");
    const items = menu.getByRole("menuitem");
    await trigger.press("ArrowDown");
    await expect(menu).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("workspace-tall-" + language + ".png"),
      animations: "disabled",
    });
    const size = await menu.evaluate((el) => ({
      content: el.scrollHeight,
      shown: el.clientHeight,
      space: innerHeight - el.getBoundingClientRect().top,
    }));
    expect(size.shown, size.content + " in " + size.space).toBe(size.content);
    await expect(items.last()).toBeInViewport({ ratio: 1 });
    await expect(items.filter({ hasNot: page.locator("svg") })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.setViewportSize({ width, height: 340 });
    await trigger.press("ArrowDown");
    await expect(menu).toBeInViewport({ ratio: 1 });
    const focused = menu.locator(":focus");
    await page.keyboard.press("End");
    await expect
      .poll(() => menu.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await expect(focused).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("workspace-short-" + language + ".png"),
      animations: "disabled",
    });
    await page.keyboard.press("Home");
    await expect(items.first()).toBeFocused();
    await expect(items.first()).toBeInViewport({ ratio: 1 });
    await menu.hover();
    await page.mouse.wheel(0, 1500);
    await expect(items.last()).toBeInViewport({ ratio: 1 });
    expect(await menu.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    );
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const language of ["en", "zh"] as const) {
  test(`restored views reconnect in place and keep independent drafts (${language})`, async ({
    page,
  }, info) => {
    const dictionary = language === "zh" ? zhCN : en;
    const workspace: WorkspaceDocument = {
      ...defaults.workspace,
      name: "Reconnection bench",
      bindings: [
        {
          bindingId: "retired-binding",
          hostId: "retired-host",
          deviceId: "device",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          configuration: session().configuration,
          reconnect: { enabled: false, maxDelayMs: "30000", maxAttempts: "10" },
        },
        {
          bindingId: "current-binding",
          hostId: "workbench-gui-host",
          deviceId: "device",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          configuration: session().configuration,
          reconnect: { enabled: false, maxDelayMs: "30000", maxAttempts: "10" },
        },
      ],
      views: ["Rebound view", "Shared view"].map((name, index) => ({
        id: index === 0 ? "saved-view" : "shared-view",
        name,
        bindingId: index === 0 ? "retired-binding" : "current-binding",
        color: "#7C3AED",
        icon: "terminal",
        pinned: false,
        receiveMode: "text",
        sendMode: "text",
      })),
    };
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      workspace,
      drafts: { "saved-view": "retained-draft" },
    });
    await page.goto("./#/");
    const choose = page.getByRole("combobox", {
      name: dictionary["workbench.tools.chooseDevice"],
      exact: true,
    });
    const send = page.getByRole("button", {
      name: dictionary["workbench.send"],
      exact: true,
    });
    const draft = page.getByRole("textbox", {
      name: dictionary["workbench.draft"],
      exact: true,
    });
    await expect(page.getByRole("tab")).toHaveCount(2);
    await expect(send).toBeDisabled();
    await choose.click();
    await page
      .getByRole("option", { name: "Virtual serial", exact: true })
      .click();
    await page
      .getByRole("button", {
        name: `${dictionary["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("tab", { name: "Rebound view", exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(page.getByRole("tab")).toHaveCount(2);
    await expect(draft).toHaveValue("retained-draft");
    await expect(send).toBeEnabled();
    await send.click();
    await page.getByRole("tab", { name: "Shared view", exact: true }).click();
    await expect(draft).toHaveValue("");
    await draft.fill("shared-draft");
    await expect(send).toBeEnabled();
    await send.click();
    await page.getByRole("tab", { name: "Rebound view", exact: true }).click();
    await expect(draft).toHaveValue("retained-draft");
    await page
      .getByRole("button", {
        name: dictionary["workbench.tools.saveCurrentLayout"],
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.workspaceWrites.length),
      )
      .toBe(1);
    const result = await page.evaluate(() => ({
      saved: window.workbenchFixture.workspaceWrites[0]!,
      connected: window.workbenchFixture.connectCalls,
      sent: window.workbenchFixture.sentBytes,
      raw: window.workbenchFixture.rawSubscriptions,
    }));
    expect(result.connected).toHaveLength(1);
    expect(result.sent).toEqual([btoa("retained-draft"), btoa("shared-draft")]);
    expect(result.raw).toHaveLength(1);
    expect(result.saved.views.map((view) => view.id)).toEqual([
      "saved-view",
      "shared-view",
    ]);
    for (const view of result.saved.views)
      expect(
        result.saved.bindings.find(
          (binding) => binding.bindingId === view.bindingId,
        ),
      ).toMatchObject({
        hostId: "workbench-gui-host",
        deviceId: "device",
      });
    await expect(send).toBeEnabled();
    await openTool(page, dictionary["workbench.tools.workspace"]);
    const editor = page.getByRole("dialog", {
      name: dictionary["workbench.tools.workspace"],
      exact: true,
    });
    await expect(
      editor.getByRole("button", {
        name: dictionary["workbench.tools.save"],
        exact: true,
      }),
    ).toBeDisabled();
    await editor.press("Escape");
    await expect(editor).toBeHidden();
    await page.screenshot({
      path: info.outputPath(`workspace-reconnected-${language}.png`),
    });
  });
}

test("connected tabs can be edited and saved as a workspace directly without a separate layout save", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
  await openTool(page, "Workspace");
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  await expect(
    editor.getByRole("combobox", { name: "Views", exact: true }),
  ).toHaveText("Virtual serial");
  await editor
    .getByRole("textbox", { name: "View name", exact: true })
    .fill("Controller");
  await editor.getByLabel("Baud rate", { exact: true }).fill("57600");
  await editor.getByRole("button", { name: "Save copy", exact: true }).click();
  const copy = page.getByRole("dialog", {
    name: "Save copy",
    exact: true,
  });
  await copy
    .getByRole("textbox", { name: "Workspace name" })
    .fill("Daily bench");
  await copy.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Daily bench");
  await expect(
    editor.getByRole("combobox", { name: "Views", exact: true }),
  ).toHaveText("Controller");
  const saved = await page.evaluate(() =>
    window.workbenchFixture.workspaceWrites.at(-1),
  );
  expect(saved?.views).toHaveLength(1);
  expect(saved?.bindings[0]?.deviceId).toBe("device");
  expect(saved?.views[0]?.name).toBe("Controller");
  expect(saved?.bindings[0]?.configuration.baudRate).toBe("57600");
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await page
    .getByRole("textbox", { name: "Send draft", exact: true })
    .fill("probe");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  await openTool(page, "Workspace");
  await editor.getByRole("button", { name: "View actions" }).click();
  await page.getByRole("menuitem", { name: "Copy view", exact: true }).click();
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    editor.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await page.getByRole("tab", { name: "Controller (2)", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Send draft", exact: true })
    .fill("probe");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toHaveLength(1);
});

test("a new workspace can configure and distinguish serial views without connecting hardware", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await openTool(page, "工作区");
  const editor = page.getByRole("dialog", { name: "工作区", exact: true });
  await editor.getByRole("button", { name: "工作区操作" }).click();
  await page.getByRole("button", { name: "新建工作区", exact: true }).click();
  const create = page.getByRole("dialog", { name: "新建工作区", exact: true });
  await create
    .getByRole("textbox", { name: "工作区名称", exact: true })
    .fill("设备方案");
  await create.getByRole("button", { name: "创建", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "工作区名称", exact: true }),
  ).toHaveValue("设备方案");
  const addView = editor.getByRole("button", { name: "添加视图", exact: true });
  await addView.click();
  const ports = page.getByRole("dialog", { name: "选择串口", exact: true });
  await ports
    .getByRole("button", { name: "Virtual serial", exact: true })
    .click();
  await expect(
    editor.getByRole("textbox", { name: "视图名称", exact: true }),
  ).toHaveValue("Virtual serial");
  await editor.getByRole("button", { name: "视图操作" }).click();
  await page.getByRole("menuitem", { name: "复制视图", exact: true }).click();
  await expect(
    editor.getByRole("textbox", { name: "视图名称", exact: true }),
  ).toHaveValue("Virtual serial (2)");
  await editor.getByRole("combobox", { name: "视图", exact: true }).click();
  await expect(
    page.getByRole("option", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("option", { name: "Virtual serial (2)", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("option", { name: "Virtual serial (2)", exact: true })
    .click();
  const encodingBox = await editor
    .getByRole("combobox", { name: "接收编码", exact: true })
    .boundingBox();
  const inputBox = await editor
    .getByRole("textbox", { name: "视图名称", exact: true })
    .boundingBox();
  expect(
    Math.abs(
      encodingBox!.x + encodingBox!.width - inputBox!.x - inputBox!.width,
    ),
  ).toBeLessThan(2);
  await editor.getByRole("button", { name: "视图操作" }).click();
  const confirmRemoval = page
    .getByRole("dialog", { name: zhCN["workbench.tools.removeViewTitle"] })
    .getByRole("button", {
      name: zhCN["workbench.tools.removeView"],
      exact: true,
    });
  await page.getByRole("menuitem", { name: "移除视图", exact: true }).click();
  await confirmRemoval.click();
  await expect(
    editor.getByRole("textbox", { name: "视图名称", exact: true }),
  ).toHaveValue("Virtual serial");
  await editor.getByRole("button", { name: "保存", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.workspaceWrites.at(-1)?.views.length,
      ),
    )
    .toBe(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  await editor.screenshot({
    path: info.outputPath("configured-offline-workspace.png"),
  });
  await editor.getByRole("button", { name: "视图操作" }).press("Enter");
  await page
    .getByRole("menuitem", { name: "移除视图", exact: true })
    .press("Enter");
  await confirmRemoval.press("Enter");
  await expect(addView).toBeFocused();
  await expect(addView).toHaveText("添加视图");
  await expect(ports).toBeHidden();
  await editor.screenshot({ path: info.outputPath("last-view-removed.png") });
  await addView.press("Enter");
  await expect(ports).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(addView).toBeFocused();
  await editor
    .getByRole("button", { name: zhCN["workbench.tools.discard"], exact: true })
    .click();
  await page
    .getByRole("dialog", { name: zhCN["workbench.tools.revertTitle"] })
    .getByRole("button", { name: zhCN["workbench.tools.confirmRevert"] })
    .click();
  await expect(editor.getByRole("textbox", { name: "视图名称" })).toHaveValue(
    "Virtual serial",
  );
});

for (const action of ["Save copy", "New workspace"]) {
  test(`${action} keeps the active workspace and its name while choosing an IME candidate`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      workspace: { ...defaults.workspace, name: "Original bench" },
    });
    await page.goto("./#/");
    await openTool(page, "Workspace");
    const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
    const original = editor.getByRole("textbox", {
      name: "Workspace name",
      exact: true,
    });
    if (action === "New workspace")
      await editor.getByRole("button", { name: "Workspace actions" }).click();
    const trigger = page.getByRole("button", { name: action, exact: true });
    await trigger.click();
    const panel = page.getByRole("dialog", { name: action, exact: true });
    const field = panel.getByRole("textbox", { name: "Workspace name" });
    await field.fill("Cancelled");
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(panel).toBeHidden();
    const origin =
      action === "New workspace"
        ? editor.getByRole("button", { name: "Workspace actions" })
        : trigger;
    await expect(origin).toBeFocused();
    await expect(original).toHaveValue("Original bench");
    expect(
      await page.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    if (action === "New workspace") await origin.press("Enter");
    await trigger.press("Enter");
    await expect(field).toBeFocused();
    await field.fill("测试台");
    await field.dispatchEvent("compositionstart", { data: "" });
    // 浏览器可能在 compositionend 前交付未标记的选词键。
    for (const key of action === "New workspace"
      ? ["Escape", "Enter"]
      : ["Enter", "Escape"]) {
      await page.keyboard.press(key);
      await expect(field).toBeFocused();
      await expect(field).toHaveValue("测试台");
      await expect(original).toHaveValue("Original bench");
      expect(
        await page.evaluate(() => window.workbenchFixture.workspaceWrites),
      ).toEqual([]);
    }
    await field.dispatchEvent("compositionend", { data: "台" });
    await field.press("Enter");
    await expect(original).toHaveValue("测试台");
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.workspaceWrites.map((item) => item.name),
      ),
    ).toEqual(["测试台"]);
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
  });
}

test("workspace names preserve distinguishing suffixes across creation and copies", async ({
  page,
}, info) => {
  const prefix = "Analyzer-".padEnd(128, "a");
  const first = prefix + "-A";
  const copyName = prefix + "-B";
  const created = prefix + "-C";
  await page.setViewportSize({ width: 425, height: 650 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    workspace: { ...defaults.workspace, name: first },
  });
  await page.goto("./#/");
  await openTool(page, "Workspace");
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const actual = editor.getByRole("textbox", {
    name: "Workspace name",
    exact: true,
  });
  await expect(actual).toHaveValue(first);
  await pasteLines(actual, "Bench\n1");
  await expect(actual).toHaveValue("Bench 1");
  await actual.fill(first);
  for (const [action, submit, name] of [
    ["Save copy", "Save copy", copyName],
    ["New workspace", "Create", created],
  ] as const) {
    if (action === "New workspace")
      await editor.getByRole("button", { name: "Workspace actions" }).click();
    await page.getByRole("button", { name: action, exact: true }).click();
    const form = page.getByRole("dialog", { name: action, exact: true });
    const field = form.getByRole("textbox", { name: "Workspace name" });
    await pasteLines(field, "Bench\n2");
    await expect(field).toHaveValue("Bench 2");
    await field.selectText();
    await page.keyboard.insertText(name);
    await expect(field).toHaveValue(name);
    await form.getByRole("button", { name: submit, exact: true }).click();
    await expect(actual).toHaveValue(name);
  }
  const select = editor.getByRole("combobox", { name: "Choose workspace" });
  await expect(select).toHaveAttribute("title", created);
  const ending = select.getByText(/-C$/);
  await expect(ending).toBeVisible();
  expect(
    await ending.evaluate((el) => {
      const box = el.getBoundingClientRect();
      const picker = el.closest("button")!.getBoundingClientRect();
      return box.right <= picker.right && box.left >= picker.left;
    }),
  ).toBe(true);
  await select.click();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  for (const name of [first, copyName, created]) {
    const option = list.getByRole("option", { name, exact: true });
    await expect(option).toBeVisible();
    expect(
      await option.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  }
  await page.screenshot({ path: info.outputPath("workspace-suffixes.png") });
  await list.getByRole("option", { name: first, exact: true }).click();
  await expect(actual).toHaveValue(first);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.workspaceWrites.map((d) => d.name),
    ),
  ).toEqual([copyName, created]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
});

test("workspace management creates independent copies and keeps its saved directory after refresh", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    workspace: { ...defaults.workspace, name: "Original bench" },
  });
  await page.goto("./#/");
  await openTool(page, "Workspace");
  const dialog = page.getByRole("dialog", { name: "Workspace", exact: true });
  await dialog
    .getByRole("textbox", { name: "Workspace name", exact: true })
    .fill("Unsaved original edit");
  await dialog.getByRole("button", { name: "Save copy", exact: true }).click();
  const copy = page.getByRole("dialog", {
    name: "Save copy",
    exact: true,
  });
  await copy
    .getByRole("textbox", { name: "Workspace name" })
    .fill("Copied bench");
  await copy.screenshot({ path: info.outputPath("workspace-save-as.png") });
  await copy.getByRole("button", { name: "Save copy", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Copied bench");
  await dialog
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Original bench", exact: true })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Original bench");
  await dialog.getByRole("button", { name: "Workspace actions" }).click();
  await page
    .getByRole("button", { name: "New workspace", exact: true })
    .click();
  const create = page.getByRole("dialog", {
    name: "New workspace",
    exact: true,
  });
  await create
    .getByRole("textbox", { name: "Workspace name" })
    .fill("Blank bench");
  await create.getByRole("button", { name: "Create", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Blank bench");
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.workspaceWrites.map((item) => item.name),
      ),
    )
    .toEqual(["Copied bench", "Blank bench"]);
  await page.reload();
  await openTool(page, "Workspace");
  await dialog
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  for (const name of ["Original bench", "Copied bench", "Blank bench"])
    await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
  await page.getByRole("option", { name: "Copied bench", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Copied bench");
  await dialog.screenshot({
    path: info.outputPath("workspace-directory-restored.png"),
  });
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
});

test("workspace selection restores its display modes and uses its connection preset at the Native boundary", async ({
  page,
}) => {
  const preset = (
    name: string,
    baudRate: string,
    sidebarRight = false,
  ): WorkspaceDocument => ({
    name,
    layout: { sidebarWidth: 224, panelHeight: 192, sidebarRight },
    captures: [],
    favoriteBindingIds: [],
    bindings: [
      {
        bindingId: "binding",
        hostId: "workbench-gui-host",
        deviceId: "device",
        fingerprint: { transport: "virtual", evidence: "unreliable" },
        configuration: { ...session().configuration, baudRate },
        reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
      },
    ],
    views: [
      {
        id: "view",
        bindingId: "binding",
        name: "Controller",
        color: "#2266AA",
        icon: "terminal",
        pinned: false,
        receiveMode: "text",
        sendMode: "text",
      },
    ],
  });
  await seedWorkbenchFixture(page, {
    workspace: preset("Bench A", "9600"),
    connectionDefaults: [
      {
        hostId: "workbench-gui-host",
        deviceId: "device",
        configuration: { ...session().configuration, baudRate: "115200" },
      },
    ],
    captureTails: {
      results: {},
      workspaces: { other: preset("Bench B", "57600", true) },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("region", { name: "Receive", exact: true })
    .getByRole("radio", { name: "HEX", exact: true })
    .click();
  await page
    .getByRole("region", { name: "Send", exact: true })
    .getByRole("radio", { name: "HEX", exact: true })
    .click();
  await openTool(page, "Workspace");
  const dialog = page.getByRole("dialog", { name: "Workspace", exact: true });
  await dialog
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  await expect(page.locator("#app-sidebar")).toHaveAttribute(
    "data-dock",
    "left",
  );
  await page.getByRole("option", { name: "Bench B", exact: true }).click();
  await page
    .getByRole("dialog", { name: en["lifecycle.title"], exact: true })
    .getByRole("button", { name: "Discard and continue", exact: true })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Workspace name", exact: true }),
  ).toHaveValue("Bench B");
  await expect(page.locator("#app-sidebar")).toHaveAttribute(
    "data-dock",
    "right",
  );
  await expect(
    dialog.getByText("Virtual serial", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByLabel("Baud rate", { exact: true })).toHaveValue(
    "57600",
  );
  await dialog.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Receive", exact: true })
      .getByRole("radio", { name: "Text", exact: true }),
  ).toBeChecked();
  await expect(
    page
      .getByRole("region", { name: "Send", exact: true })
      .getByRole("radio", { name: "Text", exact: true }),
  ).toBeChecked();
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectRequests))
    .toMatchObject([
      { deviceId: "device", params: { configuration: { baudRate: "57600" } } },
    ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
  ).toEqual([]);
});

for (const { appMotion, systemMotion, ...sample } of [
  {
    language: "en",
    theme: "light",
    width: 1400,
    height: 925,
    appMotion: "full",
    systemMotion: "reduce",
  },
  {
    language: "zh",
    theme: "dark",
    width: 880,
    height: 600,
    appMotion: "full",
    systemMotion: "no-preference",
  },
  {
    language: "zh",
    theme: "dark",
    width: 640,
    height: 720,
    appMotion: "reduced",
    systemMotion: "no-preference",
  },
  {
    language: "en",
    theme: "light",
    width: 420,
    height: 560,
    appMotion: "reduced",
    systemMotion: "reduce",
  },
] as const) {
  test(`workspace view controls save visual choices and fit ${sample.width}px in ${sample.language}`, async ({
    page,
  }, info) => {
    const dictionary = sample.language === "zh" ? zhCN : en;
    const t = (key: keyof typeof en) => dictionary[key];
    const workspace: WorkspaceDocument = {
      name: "Bench",
      layout: { sidebarWidth: 224, panelHeight: 192 },
      captures: [],
      favoriteBindingIds: [],
      bindings: [
        {
          bindingId: "binding",
          hostId: "workbench-gui-host",
          deviceId: "device",
          fingerprint: { transport: "virtual", evidence: "unreliable" },
          configuration: session().configuration,
          reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
        },
      ],
      views: [
        {
          id: "view",
          name: "Controller",
          color: "#2266AA",
          icon: "★",
          pinned: false,
          receiveMode: "text",
          sendMode: "text",
          bindingId: "binding",
        },
      ],
    };
    const testExit = appMotion === "full" && systemMotion === "no-preference";
    await page.setViewportSize(sample);
    await seedWorkbenchFixture(page, {
      language: sample.language,
      theme: sample.theme,
      motion: appMotion,
      workspace,
    });
    await page.goto("./#/");
    await openTool(page, t("workbench.tools.workspace"));
    const dialog = page.getByRole("dialog", {
      name: t("workbench.tools.workspace"),
      exact: true,
    });
    await expect(
      dialog.getByRole("textbox", {
        name: t("workbench.tools.viewName"),
        exact: true,
      }),
    ).toHaveValue("Controller");
    await expect(
      dialog.getByRole("combobox", {
        name: t("workbench.receiveEncoding"),
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("combobox", {
        name: t("workbench.sendEncoding"),
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      dialog
        .getByRole("combobox", {
          name: t("workbench.tools.chooseWorkspace"),
          exact: true,
        })
        .locator("svg"),
    ).toHaveCount(2);
    await expect(
      dialog.getByRole("combobox", {
        name: t("workbench.tools.binding"),
        exact: true,
      }),
    ).toHaveCount(0);
    const picker = dialog.getByRole("combobox", {
      name: t("workbench.tools.chooseWorkspace"),
      exact: true,
    });
    const layout = page
      .locator(".workbench-dialog")
      .filter({ has: page.locator(".workbench-workspace-tool") });
    const frame = async () => ({
      dialog: await layout.boundingBox(),
      footer: await layout
        .locator(".workbench-workspace-actions")
        .boundingBox(),
    });
    const baseFrame = await frame();
    const pickerBounds = (await picker.boundingBox())!;
    await picker.press("ArrowDown");
    const directory = page.getByRole("listbox");
    await expect(directory).toBeVisible();
    expect(await frame()).toEqual(baseFrame);
    const directoryBounds = (await directory.boundingBox())!;
    expect(directoryBounds.width).toBeCloseTo(pickerBounds.width, 0);
    expect(Math.abs(directoryBounds.x - pickerBounds.x)).toBeLessThanOrEqual(1);
    if (sample.width === 880)
      await page.screenshot({
        path: info.outputPath("workspace-directory.png"),
      });
    await page.keyboard.press("Escape");
    await expect(picker).toBeFocused();

    const geometry = await dialog.evaluate((element) => {
      const view = element
        .querySelector(".workbench-workspace-view-fields")!
        .getBoundingClientRect();
      const configuration = element
        .querySelector(".workbench-workspace-configuration")!
        .getBoundingClientRect();
      const scroll = element
        .querySelector(".workbench-workspace-content")!
        .getBoundingClientRect();
      const frame = element.getBoundingClientRect();
      const chart = element
        .querySelector(".workbench-workspace-fields > details")!
        .getBoundingClientRect();
      return {
        view: view.toJSON(),
        configuration: configuration.toJSON(),
        dialogWidth: frame.width,
        footerGap:
          element
            .querySelector(".workbench-workspace-actions")!
            .getBoundingClientRect().top - scroll.bottom,
        chartGap: chart.top - Math.max(view.bottom, configuration.bottom),
        chartVisible: Math.min(scroll.bottom, chart.bottom) - chart.top,
        viewSelectionWidth: element
          .querySelector(
            ".workbench-workspace-view-selector [role='combobox']",
          )!
          .getBoundingClientRect().width,
        scrollbarInset: frame.right - scroll.right,
        insets: [
          ".workbench-workspace-picker",
          ".workbench-workspace-columns",
          ".workbench-workspace-actions",
        ].map((selector) => {
          const region = element
            .querySelector(selector)!
            .getBoundingClientRect();
          return {
            left: region.left - frame.left,
            right: frame.right - region.right,
          };
        }),
        groupBorders: [
          ...element.querySelectorAll(
            ".workbench-workspace-columns > fieldset",
          ),
        ].map((group) => getComputedStyle(group).borderTopWidth),
        controlGaps: [
          ...new Set(
            [
              ...element.querySelectorAll(
                '.workbench-workspace-editor [role="combobox"]',
              ),
            ].map(
              (control) =>
                control.closest(
                  ".workbench-workspace-format-controls, .workbench-workspace-view-selector",
                ) ?? control,
            ),
          ),
        ].map((control) => {
          const row = control.closest(
            "label, .workbench-form-row, .workbench-workspace-row",
          )!;
          return (
            row.getBoundingClientRect().right -
            control.getBoundingClientRect().right
          );
        }),
        formatGroups: [
          ...element.querySelectorAll(".workbench-workspace-format-controls"),
        ].map((group) => {
          const controls = [...group.querySelectorAll('[role="combobox"]')];
          const mode = controls[0]!.getBoundingClientRect();
          const encoding = controls[1]!.getBoundingClientRect();
          return {
            leftInset: mode.left - group.getBoundingClientRect().left,
            gap: encoding.left - mode.right,
            rightInset: group.getBoundingClientRect().right - encoding.right,
          };
        }),
        actions: [
          ...element.querySelectorAll(".workbench-workspace-actions button"),
        ].map((button) => button.getBoundingClientRect().height),
        headers: [
          ...element.querySelectorAll(".workbench-workspace-columns fieldset"),
        ].map((group) => {
          const legend = group.querySelector("legend")!.getBoundingClientRect();
          const row = group
            .querySelector(".workbench-workspace-row, .workbench-form-row")!
            .getBoundingClientRect();
          return {
            inset: legend.left - row.left,
            firstRowTop: row.top,
            width: legend.width,
            groupWidth: group.getBoundingClientRect().width,
            gap: row.top - legend.bottom,
          };
        }),
      };
    });
    expect(geometry.dialogWidth).toBeLessThanOrEqual(720);
    expect(geometry.viewSelectionWidth).toBeGreaterThanOrEqual(96);
    if (sample.width >= 880) {
      expect(geometry.footerGap).toBeGreaterThanOrEqual(0);
      expect(geometry.footerGap).toBeLessThanOrEqual(16);
      expect(geometry.chartGap).toBeGreaterThanOrEqual(0);
      expect(geometry.chartGap).toBeLessThanOrEqual(16);
      expect(geometry.chartVisible).toBeGreaterThanOrEqual(24);
      expect(geometry.configuration.left).toBeGreaterThan(geometry.view.right);
      expect(geometry.configuration.width).toBeCloseTo(geometry.view.width, 0);
      expect(geometry.headers[0]!.firstRowTop).toBeCloseTo(
        geometry.headers[1]!.firstRowTop,
      );
    } else {
      expect(geometry.configuration.top).toBeGreaterThan(geometry.view.bottom);
    }
    expect(geometry.scrollbarInset).toBeLessThanOrEqual(8);
    const [toolbar, fields, footer] = geometry.insets;
    expect(fields!.left).toBeCloseTo(fields!.right);
    expect(fields).toEqual(toolbar);
    expect(fields).toEqual(footer);
    expect(geometry.groupBorders).toEqual(["1px", "1px"]);
    for (const gap of geometry.controlGaps)
      expect(Math.abs(gap)).toBeLessThanOrEqual(1);
    expect(geometry.formatGroups).toHaveLength(2);
    for (const group of geometry.formatGroups) {
      expect(Math.abs(group.leftInset)).toBeLessThanOrEqual(1);
      expect(group.gap).toBeGreaterThanOrEqual(0);
      expect(Math.abs(group.rightInset)).toBeLessThanOrEqual(1);
    }
    expect(geometry.actions).toHaveLength(4);
    expect(
      Math.max(...geometry.actions) - Math.min(...geometry.actions),
    ).toBeLessThan(1);
    for (const header of geometry.headers) {
      expect(header.inset).toBeCloseTo(0);
      expect(header.width).toBeLessThan(header.groupWidth / 2);
      expect(header.gap).toBeGreaterThan(0);
    }
    await expect(
      dialog.getByRole("textbox", {
        name: t("workbench.tools.readWait"),
        exact: true,
      }),
    ).toHaveAccessibleDescription("ms");
    await dialog.screenshot({ path: info.outputPath("workspace-edit.png") });
    if (sample.width <= 640) {
      const scrollport = dialog.locator(".workbench-workspace-content");
      const columns = dialog.locator(".workbench-workspace-columns");
      const footer = dialog.locator(".workbench-workspace-actions");
      const columnsBefore = await columns.boundingBox();
      const footerBefore = await footer.boundingBox();
      await scrollport.evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      await expect
        .poll(() => scrollport.evaluate((node) => node.scrollTop))
        .toBeGreaterThan(0);
      const columnsAfter = await columns.boundingBox();
      expect(columnsAfter?.x).toBe(columnsBefore?.x);
      expect(columnsAfter?.width).toBe(columnsBefore?.width);
      expect(await footer.boundingBox()).toEqual(footerBefore);
      await dialog.screenshot({
        path: info.outputPath("workspace-scrolled.png"),
      });
    }

    await dialog
      .getByRole("button", {
        name: t("workbench.tools.chooseColor"),
        exact: true,
      })
      .click();
    const hue = page.getByRole("slider", {
      name: t("settings.customAccentHue"),
      exact: true,
    });
    await hue.press("ArrowRight");
    expect(await frame()).toEqual(baseFrame);
    const selectedColor = await dialog
      .getByRole("textbox", { name: t("workbench.tools.color"), exact: true })
      .inputValue();
    expect(selectedColor).not.toBe("#2266AA");
    await page.screenshot({
      path: info.outputPath("workspace-color.png"),
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeVisible();

    const icon = dialog.getByRole("button", {
      name: t("workbench.tools.icon"),
      exact: true,
    });
    await expect(icon).toContainText("★");
    // Only the rapid reopen case needs a real exit animation to pause.
    await page.emulateMedia({ reducedMotion: systemMotion });
    await icon.click();
    const iconPicker = page.locator(".workbench-workspace-icon-picker");
    await expect(iconPicker).toBeInViewport();
    if (testExit) {
      // Measure the settled box, not the initial 95% zoom frame.
      await iconPicker.evaluate(async (node) => {
        await Promise.allSettled(
          node.getAnimations().map((animation) => animation.finished),
        );
      });
    } else {
      await expect(iconPicker).toHaveCSS("animation-name", "none");
    }
    expect(await frame()).toEqual(baseFrame);
    const iconBounds = (await iconPicker.boundingBox())!;
    const rootFontSize = await page
      .locator("html")
      .evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).fontSize),
      );
    expect(iconBounds.width).toBeCloseTo(16 * rootFontSize, 0);
    expect(iconBounds.x).toBeGreaterThanOrEqual(7.5);
    expect(iconBounds.x + iconBounds.width).toBeLessThanOrEqual(
      sample.width - 7.5,
    );
    const custom = page.getByRole("textbox", {
      name: t("workbench.tools.customIcon"),
      exact: true,
    });
    await expect(custom).toHaveValue("★");
    await custom.fill("☆");
    await custom.dispatchEvent("keydown", { key: "Escape", isComposing: true });
    await expect(icon).toHaveAttribute("aria-expanded", "true");
    await custom.dispatchEvent("keydown", { key: "Escape", repeat: true });
    await expect(custom).toBeFocused();
    await expect(custom).toHaveValue("☆");
    // Keep the exiting picker mounted while replaying a quick reopen.
    const pausedExit = testExit
      ? await page.addStyleTag({
          content: `.workbench-workspace-icon-picker[data-state="closed"] {
            animation-play-state: paused !important;
          }`,
        })
      : null;
    const previousPicker = pausedExit ? await iconPicker.elementHandle() : null;
    await page.keyboard.press("Escape");
    await expect(icon).toContainText("☆");
    await expect(icon).toHaveAttribute("aria-expanded", "false");
    if (pausedExit) {
      await expect(iconPicker).toHaveAttribute("data-state", "closed");
    } else {
      await expect(iconPicker).toHaveCount(0);
    }
    await expect(icon).toBeFocused();
    await icon.click();
    if (pausedExit) {
      expect(
        await iconPicker.evaluate(
          (node, previous) => node === previous,
          previousPicker,
        ),
      ).toBe(true);
      await pausedExit.evaluate((style) => {
        style.parentNode?.removeChild(style);
      });
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    const options = iconPicker.getByRole("group", {
      name: t("workbench.tools.icon"),
      exact: true,
    });
    await expect(options.getByRole("button")).toHaveCount(18);
    await expect(options).toHaveText("");
    await expect(
      options.getByRole("button", { name: t("workbench.tools.iconCpu") }),
    ).toBeVisible();
    const usb = options.getByRole("button", {
      name: t("workbench.tools.iconUsb"),
      exact: true,
    });
    const iconSvg = await usb.locator("svg").innerHTML();
    await page.screenshot({
      path: info.outputPath("workspace-icons.png"),
      animations: "disabled",
    });
    if (sample.width === 1400) {
      await usb.hover();
      await expect(page.locator('[data-slot="tooltip-content"]')).toHaveText(
        t("workbench.tools.iconUsb"),
      );
    }
    await usb.press("Enter");
    await expect(iconPicker).toBeHidden();
    await expect(icon).toBeFocused();
    if (sample.width === 880) {
      await icon.click();
      await usb.click();
      await expect(iconPicker).toBeHidden();
      await expect(icon).toBeFocused();

      await icon.click();
      const outside = dialog.getByRole("textbox", {
        name: t("workbench.tools.viewName"),
        exact: true,
      });
      await outside.click();
      await expect(iconPicker).toBeHidden();
      await expect(outside).toBeFocused();

      await icon.click();
      await page.keyboard.press("Escape");
      await expect(iconPicker).toBeHidden();
      await expect(icon).toBeFocused();
    }
    await dialog
      .getByRole("button", { name: t("workbench.tools.save"), exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () => window.workbenchFixture.workspaceWrites.at(-1)?.views[0],
        ),
      )
      .toMatchObject({ icon: "icon:usb", pinned: false, color: selectedColor });
    await dialog.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      page
        .getByRole("tab", { name: /Controller/ })
        .locator("svg")
        .first(),
    ).toHaveJSProperty("innerHTML", iconSvg);
    expect(
      await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
    ).toEqual([]);
  });
}

for (const sample of [
  {
    language: "en" as const,
    theme: "light" as const,
    width: 1120,
    height: 744,
  },
  { language: "zh" as const, theme: "dark" as const, width: 880, height: 600 },
]) {
  test(`device and workspace tools keep fixed frames and readable controls (${sample.language}/${sample.theme})`, async ({
    page,
  }, info) => {
    const dictionary = sample.language === "zh" ? zhCN : en;
    const t = (key: keyof typeof en) => dictionary[key];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, {
      language: sample.language,
      theme: sample.theme,
      sidebarCollapsed: false,
    });
    await page.goto("./#/");
    await expect(
      page.getByRole("button", {
        name: /Open Virtual serial|打开 Virtual serial/,
      }),
    ).toBeEnabled();
    await openTool(page, t("workbench.tools.devices"));
    let dialog = page.getByRole("dialog", {
      name: t("workbench.tools.devices"),
      exact: true,
    });
    await dialog.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations()
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
    const deviceFrame = await dialog.boundingBox();
    for (const [index, key] of (
      [
        "workbench.tools.onlineDevices",
        "workbench.tools.recentConnections",
        "workbench.tools.favorites",
      ] as const
    ).entries()) {
      const tab = dialog.getByRole("tab", { name: t(key), exact: true });
      await tab.click();
      await expect(tab).toHaveAttribute("aria-selected", "true");
      if (index === 1)
        await expect(
          dialog.getByRole("tabpanel").locator("time"),
        ).toHaveAttribute("datetime", "2026-11-10T06:15:00Z");
      expect(await dialog.boundingBox()).toEqual(deviceFrame);
      expect(
        await dialog.evaluate(
          (element) => element.scrollWidth <= element.clientWidth + 1,
        ),
      ).toBe(true);
      await expect(
        dialog.getByRole("button", {
          name: t("workbench.tools.refreshRecent"),
          exact: true,
        }),
      ).toHaveCount(0);
      await expect(dialog).not.toContainText("unreliable");
      await dialog.screenshot({
        path: info.outputPath(`devices-${index}.png`),
      });
    }
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.hostQueries.includes("recent.list"),
      ),
    ).toBe(true);
    await dialog.press("Escape");
    await expect(dialog).toHaveCount(0);
    await openTool(page, t("workbench.tools.workspace"));
    dialog = page.getByRole("dialog", {
      name: t("workbench.tools.workspace"),
      exact: true,
    });
    await expect(
      dialog.getByRole("combobox", {
        name: t("workbench.tools.chooseWorkspace"),
        exact: true,
      }),
    ).toBeEnabled();
    await expect(
      dialog.getByRole("combobox", {
        name: t("workbench.tools.chooseWorkspace"),
        exact: true,
      }),
    ).toHaveText(t("workbench.tools.defaultWorkspace"));
    await dialog.evaluate(async (element) => {
      await Promise.all(
        element
          .getAnimations()
          .map((animation) => animation.finished.catch(() => {})),
      );
    });
    const workspaceFrame = await dialog.boundingBox();
    const workspaceName = dialog.getByRole("textbox", {
      name: t("workbench.tools.workspaceName"),
      exact: true,
    });
    await expect(workspaceName).toHaveValue("");
    await expect(workspaceName).toHaveAttribute(
      "placeholder",
      t("workbench.tools.defaultWorkspace"),
    );
    await expect(
      dialog.getByRole("button", {
        name:
          sample.language === "zh"
            ? "按标识打开工作区"
            : "Open workspace by identifier",
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(dialog.getByRole("spinbutton")).toHaveCount(0);
    const workspaceAction = await dialog
      .getByRole("button", { name: t("workbench.tools.save"), exact: true })
      .boundingBox();
    expect(workspaceAction).not.toBeNull();
    for (const control of [
      workspaceName,
      dialog.getByRole("combobox", {
        name: t("workbench.tools.chooseWorkspace"),
        exact: true,
      }),
    ]) {
      const box = await control.boundingBox();
      expect(box).not.toBeNull();
      expect(Math.abs(box!.height - workspaceAction!.height)).toBeLessThan(1);
    }
    await dialog.screenshot({ path: info.outputPath("workspace-general.png") });
    const startup = dialog.getByRole("button", {
      name: t("workbench.startup.title"),
      exact: true,
    });
    await expect(startup).toHaveCount(0);
    expect(await dialog.boundingBox()).toEqual(workspaceFrame);
    const files = dialog.getByRole("button", {
      name: t("workbench.tools.workspaceFileActions"),
      exact: true,
    });
    await files.press("Enter");
    const fileActions = page.getByRole("dialog", {
      name: t("workbench.tools.workspaceFileActions"),
      exact: true,
    });
    await fileActions
      .getByRole("button", { name: t("workbench.tools.import"), exact: true })
      .click();
    await expect(
      dialog.getByRole("button", {
        name: t("workbench.tools.chooseConfigurationFile"),
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", {
        name: t("workbench.tools.previewImport"),
        exact: true,
      }),
    ).toBeDisabled();
    await expect(
      dialog.getByRole("textbox", {
        name: t("workbench.tools.workspaceName"),
        exact: true,
      }),
    ).toHaveCount(0);
    expect(await dialog.boundingBox()).toEqual(workspaceFrame);
    await expect(
      dialog.getByRole("radio", { name: t("workbench.tools.pasteJson") }),
    ).toBeVisible();
    const importPicker = await dialog
      .locator(".workbench-workspace-import .workbench-file-selection")
      .evaluate((element) => {
        const input = element.querySelector("input");
        const button = element.querySelector("button");
        if (!input || !button)
          throw new Error("Configuration picker incomplete");
        const a = input.getBoundingClientRect();
        const b = button.getBoundingClientRect();
        return {
          compositeHeight: element.getBoundingClientRect().height,
          fieldHeight: a.height,
          buttonHeight: b.height,
          endInset: element.getBoundingClientRect().right - b.right,
          centerDifference: Math.abs(a.y + a.height / 2 - b.y - b.height / 2),
        };
      });
    expect(
      Math.abs(importPicker.fieldHeight - importPicker.buttonHeight),
    ).toBeLessThan(1);
    expect(
      Math.abs(importPicker.compositeHeight - workspaceAction!.height),
    ).toBeLessThan(1);
    expect(importPicker.endInset).toBeCloseTo(1, 1);
    expect(importPicker.centerDifference).toBeLessThan(1);
    await dialog.screenshot({ path: info.outputPath("workspace-import.png") });
    await dialog
      .getByRole("button", {
        name: t("workbench.tools.cancelImport"),
        exact: true,
      })
      .click();
    expect(await dialog.boundingBox()).toEqual(workspaceFrame);
    await workspaceName.fill("Workspace");
    await dialog
      .getByRole("button", { name: t("workbench.tools.save"), exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(
          () => window.workbenchFixture.workspaceWrites.at(-1)?.name,
        ),
      )
      .toBe("Workspace");
    await expect(workspaceName).toHaveValue("Workspace");
    await expect(
      dialog.getByRole("combobox", {
        name: t("workbench.tools.chooseWorkspace"),
        exact: true,
      }),
    ).toHaveText("Workspace");
    await dialog.press("Escape");
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
    ).toEqual([]);
  });
}

test("opening and changing views preserves the receive and send rectangles", async ({
  page,
}, testInfo) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true });
  await page.goto("./#/");
  const rectangles = () =>
    page.evaluate(() =>
      [
        ".workbench-stream-log",
        ".workbench-draft",
        ".workbench-send-button",
      ].map((selector) => {
        const element = document.querySelector(selector);
        if (!element) throw new Error(`Missing ${selector}`);
        const box = element.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      }),
    );
  await expect(
    page.getByRole("button", { name: "Open Virtual serial", exact: true }),
  ).toBeEnabled();
  const before = await rectangles();
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  expect(await rectangles()).toEqual(before);
  await page.getByRole("button", { name: "New view", exact: true }).click();
  expect(await rectangles()).toEqual(before);
  await page.getByRole("button", { name: "Close view", exact: true }).click();
  await page.getByRole("button", { name: "Close view", exact: true }).click();
  expect(await rectangles()).toEqual(before);
  await expect(page.getByRole("tab")).toHaveCount(0);
  const open = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await expect(open).toBeEnabled();
  await expect(open).not.toHaveAttribute("aria-pressed", "true");
  await expect(
    page.getByRole("combobox", { name: "Choose device", exact: true }),
  ).toBeFocused();
  await page.screenshot({
    path: testInfo.outputPath("stable-view-layout.png"),
  });
});

for (const sample of [
  { theme: "light" as const, width: 1120, height: 744 },
  { theme: "dark" as const, width: 880, height: 600 },
]) {
  test(`tool forms use aligned rows and fixed pages (${sample.theme})`, async ({
    page,
  }, testInfo) => {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, {
      theme: sample.theme,
      sidebarCollapsed: false,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "Close session", exact: true }),
    ).toBeEnabled();
    for (const name of ["File transfer", "Capture and replay tools"]) {
      await openTool(page, name);
      const dialog = page.getByRole("dialog", { name, exact: true });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((element) =>
        Promise.all(
          element
            .getAnimations({ subtree: true })
            .map((animation) => animation.finished.catch(() => {})),
        ),
      );
      const box = await dialog.boundingBox();
      expect(box).not.toBeNull();
      const footer = dialog.locator(".workbench-tool-footer");
      const footerBox = await footer.boundingBox();
      expect(footerBox).not.toBeNull();
      let columns: { labelX: number; controlX: number } | undefined;
      for (const tab of name === "File transfer"
        ? ["General", "Advanced"]
        : ["Recording", "Playback and repair", "Advanced"]) {
        await dialog.getByRole("tab", { name: tab, exact: true }).click();
        expect(await dialog.boundingBox()).toEqual(box);
        expect(await footer.boundingBox()).toEqual(footerBox);
        const layout = await dialog.evaluate((element) => {
          const body = element.querySelector(
            ".workbench-tool-page[data-state='active']",
          );
          if (!body) throw new Error("Active tool page missing");
          const numericGrid = Array.from(
            body.querySelectorAll(
              "fieldset > div > label > input[inputmode=numeric]",
            ),
            (input) => {
              const box = input.getBoundingClientRect();
              const label = input
                .closest("label")!
                .querySelector("span")!
                .getBoundingClientRect();
              return {
                left: box.left,
                top: box.top,
                height: box.height,
                width: box.width,
                labelInset: box.left - label.left,
                gap: box.top - label.bottom,
                bottomOverflow:
                  box.bottom - body.getBoundingClientRect().bottom,
              };
            },
          );
          const rows = Array.from(
            body.querySelectorAll(
              ".workbench-form-fields > :is(label, .workbench-form-row)",
            ),
            (label) => {
              const input =
                label.querySelector(".workbench-file-selection") ??
                label.querySelector(
                  "input:not([type='checkbox']),select,[role='combobox'],output",
                );
              const caption = label.querySelector("span");
              if (!input || !caption) return null;
              const a = caption.getBoundingClientRect(),
                b = input.getBoundingClientRect();
              return {
                labelX: a.x,
                controlX: b.x,
                controlHeight: b.height,
                bottomOverflow: b.bottom - body.getBoundingClientRect().bottom,
                centerDifference: Math.abs(
                  a.y + a.height / 2 - b.y - b.height / 2,
                ),
              };
            },
          ).filter((value) => value !== null);
          const pickers = Array.from(
            body.querySelectorAll(".workbench-file-selection"),
            (picker) => {
              const file = picker.querySelector("input[readonly], output");
              const button = picker.querySelector("button");
              if (!file || !button) throw new Error("File picker incomplete");
              const a = file.getBoundingClientRect();
              const b = button.getBoundingClientRect();
              return {
                compositeHeight: picker.getBoundingClientRect().height,
                fieldRight: a.right,
                fieldHeight: a.height,
                buttonX: b.x,
                buttonHeight: b.height,
                endInset: picker.getBoundingClientRect().right - b.right,
                centerDifference: Math.abs(
                  a.y + a.height / 2 - b.y - b.height / 2,
                ),
              };
            },
          );
          const primary = element.querySelector(
            ".workbench-tool-footer > button:last-child",
          );
          if (!primary) throw new Error("Primary tool action missing");
          return {
            rows,
            numericGrid,
            pickers,
            actionHeight: primary.getBoundingClientRect().height,
            width: element.clientWidth,
            scrollWidth: element.scrollWidth,
            height: element.clientHeight,
            scrollHeight: element.scrollHeight,
          };
        });
        if (name === "File transfer" && tab === "Advanced") {
          expect(layout.numericGrid).toHaveLength(6);
          const first = layout.numericGrid[0]!;
          for (const [i, box] of layout.numericGrid.entries()) {
            expect(Math.abs(box.height - layout.actionHeight)).toBeLessThan(1);
            expect(Math.abs(box.width - first.width)).toBeLessThan(1);
            expect(Math.abs(box.labelInset)).toBeLessThan(1);
            expect(box.gap).toBeGreaterThan(0);
            expect(box.bottomOverflow).toBeLessThanOrEqual(1);
            expect(box.left).toBeCloseTo(layout.numericGrid[i % 3]!.left, 0);
            expect(box.top).toBeCloseTo(
              layout.numericGrid[i < 3 ? 0 : 3]!.top,
              0,
            );
          }
          expect(layout.numericGrid[3]!.top).toBeGreaterThan(
            first.top + first.height,
          );
        } else {
          expect(layout.rows.length).toBeGreaterThan(0);
          columns ??= layout.rows[0]!;
          for (const row of layout.rows) {
            expect(Math.abs(row.labelX - columns.labelX)).toBeLessThan(1);
            expect(Math.abs(row.controlX - columns.controlX)).toBeLessThan(1);
            expect(
              Math.abs(row.controlHeight - layout.actionHeight),
            ).toBeLessThan(1);
            expect(row.centerDifference).toBeLessThan(1);
            expect(row.bottomOverflow).toBeLessThanOrEqual(1);
          }
        }
        if (layout.pickers.length) {
          const first = layout.pickers[0]!;
          for (const picker of layout.pickers) {
            expect(Math.abs(picker.buttonX - first.buttonX)).toBeLessThan(1);
            expect(Math.abs(picker.fieldRight - first.fieldRight)).toBeLessThan(
              1,
            );
            expect(
              Math.abs(picker.fieldHeight - picker.buttonHeight),
            ).toBeLessThan(1);
            expect(
              Math.abs(picker.compositeHeight - layout.actionHeight),
            ).toBeLessThan(1);
            expect(picker.endInset).toBeCloseTo(1, 1);
            expect(picker.centerDifference).toBeLessThan(1);
          }
        }
        expect(layout.scrollWidth).toBeLessThanOrEqual(layout.width + 1);
        expect(layout.scrollHeight).toBeLessThanOrEqual(layout.height + 1);
        await dialog.screenshot({
          path: testInfo.outputPath(`${name}-${tab}.png`),
        });
      }
      await page.keyboard.press("Escape");
      await expect(dialog).not.toBeVisible();
    }
    expect(errors).toEqual([]);
    const unexpected = await page.evaluate(
      () => window.workbenchFixture.unexpectedCommands,
    );
    expect(unexpected).toEqual([]);
  });
}

test("send history defers filtering during composition and guards resend against IME confirmation", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    sendHistory: true,
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial · device", exact: true })
    .click();
  const selected = page.getByRole("tab", { selected: true });
  await expect(selected).toBeVisible();
  await expect(selected).toHaveAccessibleName("Virtual serial · device");
  await openTool(page, "Send history");
  const dialog = page.getByRole("dialog", {
    name: "Send history",
    exact: true,
  });
  const search = dialog.getByRole("searchbox");
  const row = dialog.getByRole("checkbox", { name: /ui-send/ });
  await expect(row).toHaveAccessibleName(/Virtual serial · device/);
  await row.check();
  await dialog.getByRole("button", { name: en["sendHistory.preview"] }).click();
  const resend = dialog.getByRole("button", { name: en["sendHistory.resend"] });
  await expect(resend).toBeEnabled();
  await dialog.screenshot({
    path: info.outputPath("history-device-target.png"),
  });
  await expect(
    dialog.getByText("Resend to Virtual serial · device · session [1]", {
      exact: true,
    }),
  ).toBeInViewport({ ratio: 1 });
  await expect(resend).toHaveAccessibleDescription(
    "Resend to Virtual serial · device · session [1]",
  );
  const prevented = await resend.evaluate(
    (button) =>
      !button.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Enter",
          keyCode: 229,
          bubbles: true,
          cancelable: true,
        }),
      ),
  );
  expect(prevented).toBe(true);
  await search.focus();
  await search.dispatchEvent("compositionstart");
  await search.fill("pending");
  await dialog.screenshot({ path: info.outputPath("history-preedit.png") });
  await expect(row).toBeChecked();
  await search.dispatchEvent("compositionend");
  await expect(row).toHaveCount(0);
  const outside = dialog.getByText("Selected outside this list: 1");
  await expect(outside).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("history-filtered.png") });
  await search.press("Escape");
  await expect(outside).toHaveCount(0);
  await expect(row).toBeChecked();
  await expect(resend).toBeEnabled();
  await publishSessionChange(page, 2, { deviceId: "peer" });
  await expect(resend).toHaveCount(0);
  await expect(row).not.toBeChecked();
  await publishSessionChange(page, 3);
  await expect(row).toHaveAccessibleName(/Virtual serial · device/);
  await expect(row).not.toBeChecked();
  await expect(resend).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function openHistoryBatch(page: Page, watchSessionChanges = false) {
  await seedWorkbenchFixture(page, { sendHistory: true, watchSessionChanges });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await openTool(page, "Send history");
  const dialog = page.getByRole("dialog", {
    name: "Send history",
    exact: true,
  });
  await dialog.getByRole("checkbox", { name: /ui-send/ }).check();
  const preview = dialog.getByRole("button", {
    name: en["sendHistory.preview"],
  });
  const resend = dialog.getByRole("button", { name: en["sendHistory.resend"] });
  const stop = dialog.getByRole("button", { name: en["sendHistory.stop"] });
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  return { dialog, preview, resend, stop, writes };
}

test("history stop press survives a writable revision change on the same target", async ({
  page,
}, info) => {
  const { dialog, preview, resend, stop, writes } = await openHistoryBatch(
    page,
    true,
  );
  await preview.click();
  // 预览和重发都读取历史字节，只挂起重发阶段的读取。
  await expect(resend).toBeEnabled();
  await page.evaluate(() => {
    window.workbenchFixture.holdHistoryRead = true;
  });
  await resend.click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseHistoryRead),
    )
    .toBe(true);
  await stop.hover();
  await page.mouse.down();
  try {
    await publishSessionChange(page, 2);
    await expect(stop).toBeEnabled();
    await stop.hover();
  } finally {
    await page.mouse.up();
  }
  await page.screenshot({ path: info.outputPath("history-stop-released.png") });
  expect(await writes()).toEqual([]);
  await page.evaluate(() => window.workbenchFixture.releaseHistoryRead?.());
  await expect(dialog.getByRole("status")).toContainText(
    "Batch stopped after 0 confirmed writes",
  );
  await expect(preview).toBeFocused();
  expect(await writes()).toEqual([]);
});

test("send history ignores held Enter when resend becomes stop but accepts a fresh press", async ({
  page,
}) => {
  const { dialog, preview, resend, stop, writes } =
    await openHistoryBatch(page);
  const search = dialog.getByRole("searchbox");
  for (const action of ["finish", "move", "stop"]) {
    const cancel = action === "stop";
    // 勾选后需要 Host 核对历史字节读取权限，press 不会自动等待按钮启用。
    await expect(preview).toBeEnabled();
    await preview.press("Enter");
    await expect(resend).toBeEnabled();
    await page.evaluate(() => {
      window.workbenchFixture.holdHistoryRead = true;
    });
    await resend.focus();
    await page.keyboard.down("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => !!window.workbenchFixture.releaseHistoryRead),
      )
      .toBe(true);
    await expect(stop).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    if (action === "move") await search.focus();
    if (cancel) await page.keyboard.press("Enter");
    await page.evaluate(() => window.workbenchFixture.releaseHistoryRead?.());
    await expect(dialog.getByRole("status")).toContainText(
      cancel
        ? "Batch stopped after 0 confirmed writes"
        : "All 1 writes confirmed.",
    );
    expect(await writes()).toEqual(
      Array(action === "finish" ? 1 : 2).fill("U1RBVFVTPw=="),
    );
    await expect(action === "move" ? search : preview).toBeFocused();
  }
  await expect(resend).toHaveCount(0);
});

test("send history restores pins after page reload and resends only on confirmation", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sendHistory: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
  await openTool(page, "Send history");
  const dialog = page.getByRole("dialog", {
    name: "Send history",
    exact: true,
  });
  const search = dialog.getByRole("searchbox");
  await expect(search).toHaveAccessibleName(en["sendHistory.search"]);
  await expect(search).toBeFocused();
  await search.fill("unmatched");
  await expect(dialog.getByText("No matching retained sends.")).toBeVisible();
  await search.press("Escape");
  await expect(dialog).toBeVisible();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await search.fill("Virtual serial");
  await search.press("ArrowDown");
  await expect(
    dialog.getByRole("checkbox", { name: /Virtual serial.*ui-send/ }),
  ).toBeFocused();
  await expect(
    dialog.getByRole("checkbox", { name: /Virtual serial.*ui-send/ }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Pin", exact: true }).press("Enter");
  const pinnedButton = dialog.getByRole("button", {
    name: "Unpin",
    exact: true,
  });
  await expect(pinnedButton).toBeEnabled();
  await expect(pinnedButton).toBeFocused();
  await expect(pinnedButton).toHaveAccessibleDescription(/ui-send/);
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites
          .at(-1)
          ?.sendHistoryPins?.map((pin) => pin.operationId),
      ),
    )
    .toEqual(["ui-send"]);
  await page.reload();
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await openTool(page, "Send history");
  await dialog
    .getByText("Pins outside visible history (1)", { exact: true })
    .click();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.hostQueries.includes("operation.get"),
    ),
  ).toBe(false);
  await dialog
    .getByRole("button", { name: "Read pinned record" })
    .press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Unpin", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  const pinnedRow = dialog.getByRole("checkbox", { name: /ui-send/ });
  await expect(pinnedRow).toBeVisible();
  await expect(pinnedRow).toBeFocused();
  await page.evaluate(() => {
    window.workbenchFixture.sendHistoryReadable = false;
  });
  await expect(pinnedRow).toBeHidden();
  await page.evaluate(() => {
    window.workbenchFixture.sendHistoryReadable = true;
  });
  await pinnedRow.check();
  await dialog.getByRole("button", { name: "Preview selected bytes" }).click();
  await expect(
    dialog.getByText(/Resend to Virtual serial · session/),
  ).toBeVisible();
  await expect(dialog.getByText("53 54 41 54 55 53 3F")).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await dialog.getByRole("button", { name: "Resend in preview order" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "All 1 writes confirmed.",
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    "U1RBVFVTPw==",
  ]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: en["workbench.tools.more"], exact: true }),
  ).toBeFocused();
});
