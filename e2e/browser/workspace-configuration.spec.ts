/// <reference lib="dom" />
import { pasteLines } from "./automation-hex";
import { expect, test } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import type {
  CommandLibraryReadResult,
  DashboardPage,
  Operation,
  WorkspaceConfiguration,
} from "@serial-workbench/contracts";
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { builtinAutomation } from "./json-fixtures";
import {
  meterWorkspace,
  meterDefinition as definition,
} from "./meter-workspace.fixture";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { watchRuleCondition } from "../../packages/plugin-sdk/examples/reference-automation/rule-observation";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { openVerifiedFrame } from "./verified-frame.fixture";
import { xyCaptureFixture } from "./xy-capture.fixture";

declare global {
  interface Window {
    configurationFixture: {
      status?: string;
      apply: unknown[];
      exports: unknown[];
    };
  }
}

const configuration: WorkspaceConfiguration = {
  format: "serial-workbench-configuration",
  version: 1,
  workspace: meterWorkspace,
  groups: [{ id: "register", name: "Registers" }],
  commands: [
    {
      summary: {
        id: "read",
        groupId: "register",
        name: "Read holding registers",
        note: "",
      },
      mode: "hex",
      encoding: "utf-8",
      body: "01 03 00 00",
    },
  ],
  scripts: [
    {
      packageId: "org.example.modbus",
      version: "1.2.0",
      archiveSha256: "1".repeat(64),
      actionId: "org.example.modbus.read",
    },
  ],
  credentialRefs: [
    { slot: "gateway", hostId: "other-host", referenceId: "opaque-reference" },
  ],
};

const pages = [
  { name: "Supply", widgets: [{ kind: "value", field: "voltage", slot: 6 }] },
  { name: "Page 2", widgets: [{ kind: "trend", field: "current", slot: 0 }] },
] satisfies DashboardPage[];

test("workspace chart fields create a one-shot notification only after review", async ({
  page,
}, info) => {
  const ruleId = "swb.builtin.automation.rule";
  const action = builtinAutomation.contributes.actions.find(
    (entry) => entry.actionId === ruleId,
  );
  if (!validateActionSpec(action)) throw new Error("Missing rule action");
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: configuration.workspace,
    automation: { action, state: "ready" },
  });
  await page.setViewportSize({ width: 440, height: 780 });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Rule triggers", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Rule triggers",
    exact: true,
  });
  const draft = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((i) => i.actionId === id),
      ruleId,
    );
  await expect(
    dialog.getByText("Continuous field monitor", { exact: true }),
  ).toHaveCount(0);
  await dialog.getByText(en["ruleTrigger.chart"], { exact: true }).click();
  const channel = dialog.getByRole("combobox", {
    name: en["ruleTrigger.chartField"],
  });
  await expect(channel).toHaveText("current");
  const threshold = dialog.getByRole("textbox", {
    name: en["ruleTrigger.chartThreshold"],
  });
  const create = dialog.getByRole("button", {
    name: en["ruleTrigger.createNotification"],
  });
  const edge = "-" + "1".repeat(141) + "." + "2".repeat(18);
  await threshold.fill(edge + "3");
  await dialog.screenshot({
    path: info.outputPath("rule-threshold-invalid.png"),
  });
  await expect(create).toBeDisabled({ timeout: 1200 });
  await expect(threshold).toHaveValue(edge + "3");
  await expect(threshold).toHaveAccessibleDescription(/141.*18/);
  await pasteLines(threshold, "1\n0");
  await expect(threshold).toHaveValue("1 0");
  await expect(create).toBeDisabled();
  await threshold.fill(edge);
  await expect(threshold).not.toHaveAttribute("aria-invalid", "true");
  await threshold.fill("NaN");
  await expect(create).toBeDisabled();
  await threshold.fill("10");
  await channel.click();
  await page.getByRole("option", { name: "voltage" }).click();
  await expect(threshold).toHaveValue("");
  await expect(create).toBeDisabled();
  await dialog
    .getByRole("combobox", { name: en["ruleTrigger.chartDirection"] })
    .click();
  await page.getByRole("option", { name: en["ruleTrigger.atMost"] }).click();
  await threshold.fill("23.999999999999999999");
  await dialog.screenshot({ path: info.outputPath("field-notification.png") });
  await create.press("Enter");
  await expect(draft).toBeFocused();
  const serialized = await draft.inputValue();
  const condition = {
    kind: "field",
    definition: JSON.parse(definition) as unknown,
    fieldId: "voltage",
    operator: "lte",
    expected: "23.999999999999999999",
    compare: "decoded",
  };
  expect(JSON.parse(serialized)).toEqual({
    version: 1,
    startAtBoundary: true,
    observationMs: 30000,
    condition,
    effect: { kind: "notify", message: "voltage ≤ 23.999999999999999999" },
  });
  expect(await calls()).toHaveLength(0);
  await dialog
    .getByRole("button", { name: en["ruleTrigger.arm"], exact: true })
    .click();
  await expect.poll(calls).toHaveLength(1);
  expect((await calls())[0]).toMatchObject({
    executionMode: "independent",
    params: { definition: serialized, startEventSeq: "1" },
  });
  const source = { hostId: "host", sessionId: "meter", sessionEpoch: "1" };
  const watch = watchRuleCondition(condition, source, "1", true);
  const rx = (seq: string, pos: number, data: number[]) => ({
    ...source,
    kind: "rx" as const,
    instanceEpoch: "1",
    configurationRevision: "1",
    eventSeq: seq,
    time: {
      clockId: "bench",
      sourceMonoNs: seq,
      receivedWallTime: "2026-12-19T00:00:00Z",
      precision: {
        source: "host_read" as const,
        resolutionNs: "1",
        syncMethod: "none",
      },
    },
    payload: {
      bytesBase64: Buffer.from(data).toString("base64"),
      byteStart: String(pos),
      byteEnd: String(pos + data.length),
    },
  });
  expect(watch.observe(rx("1", 0, [24, 0, 23]))).toBeUndefined();
  expect(watch.observe(rx("2", 3, [255]))).toMatchObject({
    kind: "match",
    source: { byteStart: "2", byteEnd: "4" },
  });
});

test("workspace chart edits keep incomplete text, confirm discard and bind only on apply", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 720 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    workspace: {
      ...meterWorkspace,
      views: meterWorkspace.views.map((view) => ({
        ...view,
        name: "Meter-" + "A".repeat(48),
      })),
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "工作区", exact: true }).click();
  const workspace = page.getByRole("dialog", { name: "工作区", exact: true });
  const edit = workspace.getByRole("button", { name: "编辑字段定义" });
  await workspace
    .getByText("实时图表绑定 · current, voltage", { exact: true })
    .click();
  const viewLabel = workspace.getByText(/当前视图 · Meter-/);
  await expect(viewLabel).toBeVisible();
  expect(
    await viewLabel.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(edit).toBeVisible();
  await viewLabel.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const dock = workspace.getByRole("checkbox", { name: "侧栏停靠在右侧" });
  const caption = workspace.getByText("侧栏停靠在右侧", { exact: true });
  const top = await dock.boundingBox();
  const text = await caption.boundingBox();
  if (!top || !text) throw new Error("Missing sidebar control");
  expect(
    Math.abs(top.y + top.height / 2 - (text.y + text.height / 2)),
  ).toBeLessThan(2);
  await page.screenshot({ path: info.outputPath("chart-view-label-zh.png") });
  await edit.click();
  const dialog = page.getByRole("dialog", { name: "编辑字段定义" });
  const field = dialog.getByRole("textbox");
  await expect(field).toBeFocused();
  await field.fill("{");
  await field.pressSequentially('"version"');
  await expect(field).toHaveValue('{"version"');
  const apply = dialog.getByRole("button", { name: "应用定义" });
  await expect(apply).toBeDisabled();
  await field.fill(definition.padEnd(16384, " ") + "!");
  await expect(field).toHaveValue(definition.padEnd(16384, " ") + "!");
  await expect(field).toHaveAccessibleDescription(/16384/);
  await expect(apply).toBeDisabled();
  await field.fill(definition.slice(0, -1));
  await field.press("End");
  await page.keyboard.insertText("}");
  await expect(field).toHaveValue(definition);
  // 模拟局部粘贴，不使用操作系统剪贴板。保留浏览器原生选区替换。
  const allowPaste = await field.evaluate((node) => {
    if (!(node instanceof HTMLTextAreaElement))
      throw new Error("Missing definition editor");
    const start = node.value.indexOf("current");
    node.setSelectionRange(start, start + "current".length);
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", "temperature");
    return node.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
  });
  expect(allowPaste).toBe(true);
  await page.keyboard.insertText("temperature");
  await expect(field).toHaveValue(definition.replace("current", "temperature"));
  await expect(apply).toBeEnabled();
  await page.screenshot({ path: info.outputPath("chart-definition-zh.png") });
  await auditAccessibility(page, info, "chart-definition-zh");
  await field.press("Escape");
  const discard = page.getByRole("dialog", { name: "放弃本次编辑？" });
  await expect(discard.getByRole("button", { name: "取消" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue(definition.replace("current", "temperature"));
  await dialog.getByRole("button", { name: "取消" }).click();
  await discard.getByRole("button", { name: "放弃修改" }).click();
  await expect(edit).toBeFocused();
  await edit.click();
  await expect(field).toHaveValue(definition);
  await field.fill(definition.replace("current", "temperature"));
  await apply.click();
  await expect(edit).toBeFocused();
  await expect(
    workspace.getByRole("checkbox", { name: "voltage", exact: true }),
  ).toBeChecked();
  await expect(
    workspace.getByRole("checkbox", { name: "temperature", exact: true }),
  ).not.toBeChecked();
  await workspace.getByRole("button", { name: "添加仪表页" }).click();
  const add = page.getByRole("dialog", { name: "添加仪表页" });
  await add.getByRole("textbox").press("Enter");
  await workspace.getByRole("button", { name: "添加控件" }).click();
  await workspace
    .getByText("仪表页", { exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await expect(
    workspace.getByRole("button", { name: "添加控件" }),
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: info.outputPath("dashboard-zh.png"),
    animations: "disabled",
  });
  await auditAccessibility(page, info, "dashboard-zh");
  expect(
    await workspace.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(
    await page.evaluate(() => [
      window.workbenchFixture.workspaceWrites,
      window.workbenchFixture.sentBytes,
      window.workbenchFixture.connectCalls,
    ]),
  ).toEqual([[], [], []]);
});

test("dashboard keyboard edits keep focus and never repeat page or widget changes", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: configuration.workspace,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  await editor
    .getByText("Live chart binding · current, voltage", { exact: true })
    .click();
  const button = (name: string) =>
    editor.getByRole("button", { name, exact: true });
  async function holdEnter(name: string) {
    await button(name).focus();
    await page.keyboard.down("Enter");
    try {
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
  }

  await holdEnter("Add dashboard page");
  const name = page.getByRole("textbox", { name: "Page name" });
  await expect(name).toBeFocused();
  await expect(name).toHaveValue("Page 1");
  await expect(button("2 · Page 2")).toHaveCount(0);
  await name.fill("x".repeat(33));
  await expect(name).toHaveValue("x".repeat(33));
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await name.press("Enter");
  await expect(name).toBeFocused();
  await name.fill("");
  await page.keyboard.type("Supply");
  await expect(name).toHaveValue("Supply");
  await page.keyboard.press("Enter");
  await expect(button("1 · Supply")).toBeFocused();
  await button("Rename page").press("Enter");
  await expect(name).toHaveValue("Supply");
  await name.fill("Supply A");
  await name.press("Enter");
  await expect(button("1 · Supply A")).toBeFocused();

  await button("Add widget").press("Enter");
  await expect(button("Cell 1 current Value")).toBeFocused();
  await page.keyboard.press("Enter");
  const widgetType = editor.getByRole("combobox", { name: "Widget type" });
  await widgetType.press("Enter");
  await page.getByRole("option", { name: "Trend", exact: true }).press("Enter");
  await expect(widgetType).toHaveText("Trend");
  await expect(widgetType).toBeFocused();
  await holdEnter("Apply changes");
  await expect(button("Cell 1 current Trend")).toBeFocused();
  await expect(button("Cell 2")).toBeVisible();
  await page.keyboard.press("Enter");
  await button("Delete widget").press("Enter");
  await expect(button("Cell 1")).toBeFocused();
  await button("Delete page").press("Enter");
  const confirm = page.getByRole("dialog", {
    name: "Delete page",
    exact: true,
  });
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused();
  await confirm.getByRole("button", { name: "Delete page" }).press("Enter");
  await expect(button("Add dashboard page")).toBeFocused();
  await expect(name).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const { workspaceWrites, sentBytes } = window.workbenchFixture;
      return { workspaceWrites, sentBytes };
    }),
  ).toEqual({ workspaceWrites: [], sentBytes: [] });
});

test("dashboard drag stops on Tab and cannot move a widget across pages", async ({
  page,
}, info) => {
  const view = configuration.workspace.views[0]!;
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: {
      ...configuration.workspace,
      views: [{ ...view, chart: { ...view.chart!, pages } }],
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const button = (name: string) =>
    editor.getByRole("button", { name, exact: true });
  await editor
    .getByText("Live chart binding · current, voltage", { exact: true })
    .click();
  await editor
    .getByText("Dashboard pages", { exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  const cell = button("Cell 7 voltage Value");
  const drop = button("Cell 2");
  async function start() {
    await cell.hover();
    await page.mouse.down();
    await drop.hover({ force: true });
    await expect(drop).toHaveAttribute("data-drop", "true");
  }
  await start();
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ ...viewport, width: viewport.width - 32 });
  await expect
    .soft(drop)
    .toHaveAttribute("data-drop", "false", { timeout: 1500 });
  await drop.hover({ force: true });
  await page.mouse.up();
  await expect(cell).toBeVisible({ timeout: 1500 });
  await expect(button("Save")).toBeDisabled();
  await start();
  await page.keyboard.press("Tab");
  await expect(button("Cell 8")).toBeFocused();
  await expect(drop).toHaveAttribute("data-drop", "false");
  await expect(button("Cell 1")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("dashboard-tab.png") });
  await page.mouse.up();
  await expect(cell).toBeVisible();
  await expect(button("Save")).toBeDisabled();
  await expect(button("Cell 8")).toBeFocused();
  await start();
  await page.screenshot({ path: info.outputPath("dashboard-drop.png") });
  await button("2 · Page 2").press("Enter");
  await page.mouse.up();
  await expect(button("Cell 1 current Trend")).toBeVisible();
  await expect(editor.locator('[data-drop="true"]')).toHaveCount(0);
  await button("1 · Supply").click();
  await expect(cell).toBeVisible();
  await cell.dragTo(drop);
  await expect(button("Cell 2 voltage Value")).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("dashboard pages retain bindings after dragging, keyboard movement and reloading", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: configuration.workspace,
  });
  await page.goto("./#/");
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const button = (name: string) =>
    editor.getByRole("button", { name, exact: true });
  async function openEditor() {
    await page.getByRole("button", { name: "Workspace", exact: true }).click();
    await editor
      .getByText("Live chart binding · current, voltage", { exact: true })
      .click();
  }
  async function select(name: string, value: string) {
    await editor.getByRole("combobox", { name, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  }
  await openEditor();
  await button("Add dashboard page").click();
  const newName = page.getByRole("textbox", { name: "Page name" });
  await newName.fill("Supply");
  await newName.press("Enter");
  await select("Channel", "voltage");
  await button("Add widget").click();
  const cell = button("Cell 1 voltage Value");
  await cell.hover();
  await page.mouse.down();
  const target = await button("Cell 6").boundingBox();
  if (!target) throw Error("Missing destination cell");
  await page.mouse.move(
    target.x + target.width / 2,
    target.y + target.height / 2,
    { steps: 4 },
  );
  await expect(button("Cell 6")).toHaveAttribute("data-drop", "true");
  await page.keyboard.press("ArrowRight");
  await expect(cell).toBeFocused({ timeout: 1500 });
  await expect(button("Cell 6")).toHaveAttribute("data-drop", "true");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(cell).toBeVisible();
  await expect(button("Cell 6")).toHaveAttribute("data-drop", "false");
  await cell.dragTo(button("Cell 6"));
  await button("Cell 6 voltage Value").press("ArrowRight");
  await expect(button("Cell 7 voltage Value")).toBeFocused();
  await expect(
    editor.getByRole("checkbox", { name: "voltage", exact: true }),
  ).toBeDisabled();
  await button("Add dashboard page").click();
  await newName.press("Enter");
  await select("Widget type", "Trend");
  await button("Add widget").click();
  await expect(button("Cell 1 current Trend")).toBeVisible();
  await expect(button("Remove chart binding")).toBeDisabled();
  await button("Delete page").click();
  const review = page.getByRole("dialog", { name: "Delete page", exact: true });
  await expect(review).toHaveAccessibleDescription(/2 · Page 2.*\(1\)/);
  await expect(review.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button("Delete page")).toBeFocused();
  await expect(button("Cell 1 current Trend")).toBeVisible();
  await editor
    .getByText("Dashboard pages", { exact: true })
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: test.info().outputPath("dashboard-en.png") });
  await auditAccessibility(page, test.info(), "dashboard-en");
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await button("Save").click();
  await expect(
    editor.getByText("Workspace saved", { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.workbenchFixture.workspaceWrites.at(-1)?.views[0]?.chart?.pages,
    ),
  ).toEqual(pages);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.reload();
  await openEditor();
  await button("1 · Supply").click();
  await expect(button("Cell 7 voltage Value")).toBeVisible();
  await button("Cell 7 voltage Value").scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath("dashboard-editor.png"),
  });
  await button("2 · Page 2").click();
  await expect(button("Cell 1 current Trend")).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("dashboard pages follow a single explicitly started chart reader by field ID", async ({
  page,
}) => {
  const view = configuration.workspace.views[0]!;
  const { dialog, rx } = await openVerifiedFrame(page, [24, 5], {
    workspace: {
      ...configuration.workspace,
      views: [{ ...view, chart: { ...view.chart!, pages } }],
    },
    fixedOnly: true,
  });
  const dashboard = dialog.getByRole("region", {
    name: "Dashboard",
    exact: true,
  });
  await expect(dashboard).toHaveCount(0);
  await dialog.getByRole("button", { name: "Load workspace chart" }).click();
  await dialog.getByText("Live field chart", { exact: true }).click();
  const value = dashboard.locator('[data-dashboard-slot="6"] output');
  await expect(value).toHaveText("—");
  const readers = () =>
    page.evaluate(() => window.workbenchFixture.rawSubscriptions);
  const initial = await readers();
  expect(initial).toHaveLength(1);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "3";
  });
  await dialog
    .getByRole("button", { name: "Start sampling", exact: true })
    .click();
  await expect.poll(readers).toHaveLength(2);
  const active = await readers();
  const events: unknown[] = [rx(3, 0, [24, 5]), rx(4, 2, [26, 9])];
  expect(
    await page.evaluate(
      ({ items, id }) => window.workbenchFixture.emitRaw(items, undefined, id),
      { items: events, id: active[1]! },
    ),
  ).toBe(1);
  await expect(value).toHaveText("26");
  await dashboard.getByRole("button", { name: "Page 2" }).click();
  await expect(
    dashboard.locator('[data-dashboard-slot="0"] output'),
  ).toHaveText("9");
  await expect(
    dashboard.getByRole("img", { name: "Trend for current" }),
  ).toBeVisible();
  expect(
    await dashboard
      .locator('[data-dashboard-slot="0"]')
      .locator("..")
      .evaluate((grid) => grid.scrollWidth <= grid.clientWidth),
  ).toBe(true);
  await dashboard.screenshot({
    path: test.info().outputPath("dashboard-runtime.png"),
  });
  await dashboard.getByRole("button", { name: "Supply" }).click();
  await expect(value).toHaveText("26");
  expect(await readers()).toEqual(active);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("narrow dashboard keeps units and exponents visible while follow is paused", async ({
  page,
}, info) => {
  const view = meterWorkspace.views[0]!;
  const fields = ["voltage", "current"].map((id, index) => ({
    id,
    kind: "integer",
    byteOffset: index * 4,
    width: 4,
    order: "big",
    unit: index ? "microamperes/channel" : "microvolts/channel",
  }));
  const chart = {
    ...view.chart!,
    definition: JSON.stringify({ version: "1", byteLength: 8, fields }),
    pages: [
      {
        name: "Supply",
        widgets: [
          { slot: 0, kind: "value", field: "voltage" },
          { slot: 11, kind: "trend", field: "current" },
        ],
      },
    ] satisfies DashboardPage[],
  };
  const bytes = [255, 255, 255, 255, 128, 0, 0, 0];
  const { dialog, rx } = await openVerifiedFrame(page, bytes, {
    workspace: { ...meterWorkspace, views: [{ ...view, chart }] },
    fixedOnly: true,
    theme: "dark",
  });
  await dialog.getByRole("button", { name: "Load workspace chart" }).click();
  await dialog.getByText("Live field chart", { exact: true }).click();
  const dashboard = dialog.getByRole("region", {
    name: "Dashboard",
    exact: true,
  });
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "3";
  });
  await dialog
    .getByRole("button", { name: "Start sampling", exact: true })
    .click();
  const readers = () =>
    page.evaluate(() => window.workbenchFixture.rawSubscriptions);
  await expect.poll(readers).toHaveLength(2);
  const active = await readers();
  const emit = async (sequence: number, payload: number[]) => {
    expect(
      await page.evaluate(
        ({ item, id }) =>
          window.workbenchFixture.emitRaw([item], undefined, id),
        {
          item: rx(sequence, (sequence - 3) * 8, payload),
          id: active[1]!,
        },
      ),
    ).toBe(1);
  };
  await emit(3, bytes);
  const outputs = dashboard.locator("output");
  await expect(outputs).toHaveText(["4.294967295E9", "2.147483648E9"]);
  await dialog.getByRole("button", { name: "Pause chart follow" }).click();
  await emit(4, [0, 0, 0, 12, 0, 0, 0, 34]);
  await expect(dialog.getByText("2 retained / 2 sampled")).toBeVisible();
  await expect(outputs).toHaveText(["4.294967295E9", "2.147483648E9"]);
  const resume = dialog.getByRole("button", { name: "Resume chart follow" });
  const trend = dashboard.getByRole("img", { name: "Trend for current" });
  const plot = dialog.getByRole("img", { name: "Live trace for current" });
  const cursor = dialog.getByRole("slider", {
    name: en["workbench.fieldChart.cursor"],
  });
  await expect(cursor).toHaveAccessibleDescription(
    en["workbench.fieldChart.pausedSampling"],
  );
  for (const graph of [trend, plot])
    await expect(graph.locator("line")).toHaveAttribute("x1", "16");
  for (const { id, unit } of fields)
    await expect(dashboard.getByText(id + " (" + unit + ")")).toBeVisible();
  await resume.scrollIntoViewIfNeeded();
  await dashboard.screenshot({ path: info.outputPath("narrow-readings.png") });
  await page.screenshot({ path: info.outputPath("narrow-pause.png") });
  const clipped = await dashboard
    .locator("[data-dashboard-slot] > :is(span,output)")
    .evaluateAll((nodes) =>
      nodes
        .filter(
          (node) =>
            node.scrollWidth > node.clientWidth + 1 ||
            node.scrollHeight > node.clientHeight + 1,
        )
        .map((node) => node.textContent),
    );
  expect(clipped).toEqual([]);
  await expect(
    dialog.getByText(en["workbench.fieldChart.pausedSampling"]),
  ).toBeInViewport();
  await expect(resume).toHaveAccessibleDescription(
    en["workbench.fieldChart.pausedSampling"],
  );
  const cards = dashboard.locator("[data-dashboard-slot]");
  const columns = () =>
    cards.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).gridColumnStart),
    );
  expect(await columns()).toEqual(["auto", "auto"]);
  const rowDistance = () =>
    cards.evaluateAll(
      ([first, last]) =>
        last!.getBoundingClientRect().top - first!.getBoundingClientRect().top,
    );
  expect(await rowDistance()).toBe(0);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(columns).toEqual(["1", "4"]);
  // 第 12 格在第三行，第二行即便没有控件也要保留。
  expect(await rowDistance()).toBeGreaterThanOrEqual(
    2 * (await cards.first().boundingBox())!.height,
  );
  await dashboard.screenshot({ path: info.outputPath("wide-readings.png") });
  await resume.click();
  await expect(outputs).toHaveText(["12", "34"]);
  for (const graph of [trend, plot])
    await expect(graph.locator("line")).toHaveAttribute("x1", "624");
  await expect(
    dialog.getByText(en["workbench.fieldChart.pausedSampling"]),
  ).toHaveCount(0);
  expect(await readers()).toEqual(active);
  expect(
    await page.evaluate(() => {
      const { workspaceWrites, sentBytes } = window.workbenchFixture;
      return { workspaceWrites, sentBytes };
    }),
  ).toEqual({ workspaceWrites: [], sentBytes: [] });
});

test("a saved workspace chart can be loaded before connecting without starting I/O", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: configuration.workspace,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: en["workbench.tools.more"] }).click();
  const name = en["workbench.tools.framing"];
  await page.getByRole("menuitem", { name }).click();
  const dialog = page.getByRole("dialog", { name });
  const input = dialog.getByRole("textbox", {
    name: en["workbench.fields.definition"],
    exact: true,
  });
  await expect(input).toHaveValue("");
  await dialog.getByRole("button", { name: "Load workspace chart" }).click();
  await expect(input).toHaveValue(definition);
  await expect(
    dialog.getByText(/Chart binding · current, voltage/),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("a restored view keeps its chart and columns when the framing plugin is missing", async ({
  page,
}) => {
  const workspace = configuration.workspace;
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace,
    drafts: { "meter-view": "01 03" },
  });
  await page.goto("./#/");
  const tab = page.getByRole("tab", { name: "Meter", exact: true });
  const draft = page.getByRole("textbox", {
    name: en["workbench.draft"],
    exact: true,
  });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(draft).toHaveValue("01 03");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const name = en["workbench.tools.framing"];
  const dialog = page.getByRole("dialog", { name });
  const openChart = async () => {
    await page
      .getByRole("button", { name: en["workbench.tools.more"] })
      .click();
    await page.getByRole("menuitem", { name }).click();
    await dialog.getByRole("button", { name: "Load workspace chart" }).click();
    await expect(
      dialog.getByRole("textbox", {
        name: en["workbench.fields.definition"],
        exact: true,
      }),
    ).toHaveValue(definition);
  };
  await openChart();
  await expect(
    dialog.getByText(en["workbench.framing.unavailable"]),
  ).toBeVisible();
  await expect(
    dialog.getByRole("link", { name: en["workbench.framing.openPlugins"] }),
  ).toHaveAttribute("href", "#/plugins");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("01 03");
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  const save = page.getByRole("button", {
    name: en["workbench.tools.saveCurrentLayout"],
    exact: true,
  });
  await save.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.workspaceWrites))
    .toMatchObject([
      {
        views: [{ id: "meter-view", chart: workspace.views[0]!.chart }],
        layout: { fieldColumns: workspace.layout.fieldColumns },
      },
    ]);
  await expect(save).toBeEnabled();
  const actions = () =>
    page.evaluate(() => {
      const { connectCalls, sentBytes, pluginIntents } =
        window.workbenchFixture;
      return { connections: connectCalls.length, sentBytes, pluginIntents };
    });
  expect(await actions()).toEqual({
    connections: 1,
    sentBytes: [],
    pluginIntents: [],
  });
  await page.reload();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await openChart();
  await expect(
    dialog.getByText(en["workbench.framing.selectSession"]),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page
    .getByRole("button", { name: en["workbench.tools.workspace"], exact: true })
    .click();
  const editor = page.getByRole("dialog", {
    name: en["workbench.tools.workspace"],
    exact: true,
  });
  await editor.getByText("Field table columns", { exact: true }).click();
  const width = editor.getByRole("textbox", { name: "Field width (px)" });
  await pasteLines(width, "1\n68");
  await expect(width).toHaveValue("1 68");
  await expect(width).toHaveAttribute("aria-invalid", "true");
  await expect(
    editor.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  await width.fill("168");
  await expect(
    editor.getByRole("textbox", { name: "Field width (px)" }),
  ).toHaveValue("168");
  await expect(
    editor.getByRole("checkbox", { name: "Show details" }),
  ).not.toBeChecked();
  expect(await actions()).toEqual({
    connections: 0,
    sentBytes: [],
    pluginIntents: [],
  });
});
test("exports a selected command and previews a configuration package before applying it", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  const { action, plugin } = xyCaptureFixture();
  const { manifest, archiveSha256 } = plugin.installation;
  const otherPackageId = "swb.reference.statistics.other";
  const exported = {
    ...configuration,
    workspace: {
      ...configuration.workspace,
      name: "Existing bench",
      views: [
        {
          ...configuration.workspace.views[0]!,
          chart: {
            format: "json",
            definition,
            fields: ["voltage"],
            pages: [pages[0]!],
          },
        },
      ],
    },
    scripts: [
      {
        packageId: manifest.id,
        version: manifest.version,
        archiveSha256,
        actionId: action.actionId,
      },
    ],
  } satisfies WorkspaceConfiguration;
  const imported = { ...configuration, scripts: exported.scripts };
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: exported.workspace,
    plugin: {
      ...plugin,
      additionalInstalled: [
        {
          id: otherPackageId,
          displayName: manifest.displayName,
          version: manifest.version,
          archiveSha256: "a".repeat(64),
          enabled: true,
          sourceVerified: true,
          executionApproved: true,
        },
      ],
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const workspace = page.getByRole("dialog", {
    name: "Workspace",
    exact: true,
  });
  await expect(
    workspace.getByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("Existing bench");

  await page.evaluate(
    ({ configuration, receiptJson, packed, targetKinds }) => {
      const receipt = JSON.parse(receiptJson) as Operation;
      const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      const object = (value: unknown): value is Record<string, unknown> =>
        typeof value === "object" && value !== null;
      if (!object(native) || typeof native.invoke !== "function")
        throw new Error("Native fixture is missing");
      const invoke = native.invoke;
      window.configurationFixture = { apply: [], exports: [] };
      const groups: CommandLibraryReadResult = {
        revision: "7",
        records: { view: "groups", groups: configuration.groups },
      };
      const commands: CommandLibraryReadResult = {
        revision: "7",
        records: {
          view: "commands",
          commands: configuration.commands.map((item) => item.summary),
        },
      };
      let commandRevision = "7";
      const target = {
        hostId: "workbench-gui-host",
        kind: "workspace",
        id: "default",
      };
      const saved: Operation = {
        ...receipt,
        executionHostId: target.hostId,
        actionId: "workspace.configuration.import",
        target,
        owner: { kind: "host", id: target.hostId },
        result: {
          kind: "workspace_configuration_import",
          value: {
            workspace: {
              scope: { scopeId: "workspace.default", target },
              document: { revision: "2", value: configuration.workspace },
            },
            commandRevision: "9",
          },
        },
      };
      Reflect.set(
        native,
        "invoke",
        async (command: string, args: Record<string, unknown> = {}) => {
          if (command === "host_open_command_library") return groups;
          const intent = args.intent;
          if (
            command === "host_apply_document_intent" &&
            object(intent) &&
            intent.kind === "workspaceConfigurationImport"
          ) {
            window.configurationFixture.apply.push(intent);
            if (commandRevision === "7") {
              commandRevision = "8";
              throw { code: "REVISION_CONFLICT" };
            }
            if (
              !object(intent.params) ||
              intent.params.json !== JSON.stringify(configuration) ||
              window.configurationFixture.status !== "matched" ||
              saved.result?.kind !== "workspace_configuration_import"
            )
              throw new Error("Expected a matched configuration import");
            window.workbenchFixture.importWorkspace(
              saved.result.value.workspace,
              configuration.scripts.map((reference) => ({
                reference,
                status: "matched",
                targetKinds,
              })),
            );
            return saved;
          }
          const request = args.request;
          if (
            command === "host_request" &&
            object(request) &&
            object(request.params) &&
            request.method === "action.query"
          ) {
            const query = request.params;
            switch (query.actionId) {
              case "workspace.commands.read":
                return {
                  ok: true,
                  result: { kind: "command_library", value: commands },
                };
              case "workspace.configuration.export": {
                if (!object(query.params))
                  throw new Error("Missing export options");
                window.configurationFixture.exports.push(query.params);
                const existing: unknown = JSON.parse(packed);
                if (!object(existing))
                  throw new Error("Missing workspace package");
                const json =
                  query.params.scripts === undefined
                    ? packed
                    : JSON.stringify({
                        ...existing,
                        scripts: query.params.scripts,
                      });
                return {
                  ok: true,
                  result: { kind: "document_json", value: { json } },
                };
              }
              case "workspace.importPreview":
                if (
                  !object(query.params) ||
                  query.params.json !==
                    JSON.stringify({
                      formatVersion: "0.1",
                      value: configuration.workspace,
                    })
                )
                  throw new Error("Unexpected document preview");
                return {
                  ok: true,
                  result: {
                    kind: "workspace_import_preview",
                    value: configuration.workspace,
                  },
                };
              case "workspace.configuration.inspect": {
                if (
                  !object(query.params) ||
                  typeof query.params.json !== "string"
                )
                  throw new Error("Missing configuration");
                const inspected: unknown = JSON.parse(query.params.json);
                if (!object(inspected) || !Array.isArray(inspected.scripts))
                  throw new Error("Missing script references");
                const status =
                  query.params.json === packed
                    ? "matched"
                    : (window.configurationFixture.status ?? "missing");
                return {
                  ok: true,
                  result: {
                    kind: "workspace_configuration_inspection",
                    value: {
                      configuration: inspected,
                      workspaceRevision: "1",
                      commandRevision,
                      scriptStatuses: inspected.scripts.map(() => status),
                    },
                  },
                };
              }
            }
          }
          return Reflect.apply(invoke, native, [command, args]);
        },
      );
    },
    {
      configuration: imported,
      targetKinds: action.targetKinds,
      packed: JSON.stringify(exported),
      receiptJson: JSON.stringify(operation(crypto.randomUUID())),
    },
  );

  const readFrame = async () => ({
    frame: await workspace.boundingBox(),
    footer: await workspace
      .locator(".workbench-workspace-actions")
      .boundingBox(),
  });
  const narrow = await readFrame();
  const files = workspace.getByRole("button", {
    name: "Files",
  });
  await files.click();
  expect(await readFrame()).toEqual(narrow);
  const fileMenu = page.getByRole("dialog", { name: "Files", exact: true });
  await expect(
    fileMenu.getByRole("button", {
      name: "Export workspace file",
      exact: true,
    }),
  ).toBeVisible();
  await fileMenu
    .getByRole("button", { name: "Export configuration package", exact: true })
    .click();
  await expect(fileMenu).toHaveCount(0);
  await expect(
    workspace.getByRole("heading", { name: "Export configuration package" }),
  ).toBeFocused();
  expect(await readFrame()).toEqual(narrow);
  await page.getByRole("button", { name: "Choose quick commands" }).click();
  await page.getByRole("combobox", { name: "Command group" }).click();
  await page.getByRole("option", { name: "Registers" }).click();
  await page.getByRole("checkbox", { name: "Read holding registers" }).check();
  await expect(page.getByText("Command bodies to include (1)")).toBeVisible();
  const savedScripts = workspace.getByRole("button", {
    name: "Use saved scripts",
  });
  const omitScripts = workspace.getByRole("button", { name: "Omit scripts" });
  const previewPackage = workspace.getByRole("button", {
    name: "Preview configuration package",
  });
  const editOptions = workspace.getByRole("button", { name: "Edit options" });
  const dependencies = workspace.getByRole("list", {
    name: "Script dependencies",
  });
  await expect(savedScripts).toHaveAttribute("aria-pressed", "true");
  await omitScripts.click();
  await expect(omitScripts).toHaveAttribute("aria-pressed", "true");
  await previewPackage.click();
  await expect(editOptions).toBeVisible();
  await expect(dependencies).toHaveCount(0);
  await expect(workspace.getByText("gateway", { exact: true })).toBeVisible();
  await editOptions.click();
  await savedScripts.click();
  await previewPackage.click();
  await expect(dependencies).toContainText(action.actionId);
  await editOptions.click();
  const chooseScripts = workspace.getByRole("button", {
    name: "Choose signed scripts",
  });
  await chooseScripts.click();
  await workspace.getByRole("combobox", { name: "Signed package" }).click();
  const packageOption = (id: string) =>
    page.getByRole("option", {
      name: `${manifest.displayName} · ${id} · v${manifest.version}`,
      exact: true,
    });
  await expect(packageOption(otherPackageId)).toBeVisible();
  await packageOption(manifest.id).click();
  const scriptAction = workspace.getByRole("checkbox", {
    name: action.actionId,
  });
  await scriptAction.check();
  await expect(savedScripts).toHaveAttribute("aria-pressed", "false");
  await scriptAction.uncheck();
  await expect(omitScripts).toHaveAttribute("aria-pressed", "true");
  await scriptAction.check();
  await chooseScripts.click();
  await expect(scriptAction).toHaveCount(0);
  await workspace.getByRole("combobox", { name: "Signed package" }).click();
  await packageOption(manifest.id).click();
  await expect(scriptAction).toBeChecked();
  await expect(omitScripts).toHaveAttribute("aria-pressed", "false");
  expect(await readFrame()).toEqual(narrow);
  expect(
    await workspace.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("narrow-export-script-options.png"),
  });
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Preview configuration package" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Configuration package contents" }),
  ).toBeVisible();
  await expect(
    page.getByText("Read holding registers", { exact: true }).last(),
  ).toBeVisible();
  await expect(page.getByText("Export from Existing bench")).toBeInViewport();
  await expect(
    page.getByRole("combobox", { name: "Command group" }),
  ).toHaveCount(0);
  expect(await readFrame()).toEqual(narrow);
  const savedFile = page.getByRole("button", {
    name: "Save configuration package",
  });
  const contents = workspace.getByRole("region", {
    name: "Configuration package contents",
  });
  const checkChart = async (channels: string) => {
    const view = contents.getByRole("listitem").filter({ hasText: "Meter" });
    const summary = view.getByText(`Chart binding · ${channels} · JSON`, {
      exact: true,
    });
    const source = view.locator("pre");
    await expect(source).toHaveCount(0);
    await summary.click();
    await expect(
      source.locator('[data-token="property"]').first(),
    ).toBeVisible();
    await source.focus();
    await expect(source).toBeInViewport();
    if (channels === "voltage") {
      await view.getByText("Dashboard · 1", { exact: true }).click();
      await expect(
        view.getByText("Dashboard · 1 · Supply", { exact: true }),
      ).toBeVisible();
      await expect(
        view.getByText("Cell 7 · Value · voltage", { exact: true }),
      ).toBeVisible();
    }
    expect(await source.textContent()).toBe(definition);
    expect(
      await source.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await source.screenshot({
      path: info.outputPath(`configuration-${channels}.png`),
    });
    await summary.click();
    await expect(source).toHaveCount(0);
  };
  await checkChart("voltage");
  const digest = contents.getByText(archiveSha256, { exact: true });
  await expect(digest).toBeHidden();
  await contents
    .getByText(`${manifest.id} v${manifest.version} · Package archive SHA-256`)
    .click();
  await expect(digest).toBeVisible();
  await digest.scrollIntoViewIfNeeded();
  await expect(digest).toBeInViewport({ ratio: 1 });
  expect(
    await digest.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  expect(await readFrame()).toEqual(narrow);
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([]);
  await expect(savedFile).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("narrow-configuration-export.png"),
  });
  await savedFile.click();
  await expect(savedFile).toHaveCount(0);
  expect(
    await page.evaluate(() => window.configurationFixture.exports),
  ).toEqual([
    {
      workspaceRevision: "1",
      commandRevision: "7",
      commandIds: ["read"],
      scripts: [],
    },
    { workspaceRevision: "1", commandRevision: "7", commandIds: ["read"] },
    {
      workspaceRevision: "1",
      commandRevision: "7",
      commandIds: ["read"],
      scripts: exported.scripts,
    },
  ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports),
  ).toEqual([
    {
      name: "workspace.swb-config.json",
      content: JSON.stringify(exported),
    },
  ]);

  await page.setViewportSize({ width: 1240, height: 800 });
  await expect(files).toBeFocused();
  const wide = await readFrame();
  await files.click();
  await page.getByRole("button", { name: "Import configuration" }).click();
  await expect(
    workspace.getByRole("combobox", { name: "Choose workspace" }),
  ).toHaveCount(0);
  expect(await readFrame()).toEqual(wide);
  await page.screenshot({
    path: info.outputPath("workspace-import-empty.png"),
  });
  await workspace.getByRole("radio", { name: "Paste JSON" }).click();
  const content = workspace.getByRole("textbox", {
    name: "Configuration JSON",
  });
  await expect(content).toBeVisible();
  await content.fill(
    JSON.stringify({ formatVersion: "0.1", value: configuration.workspace }),
  );
  expect(await readFrame()).toEqual(wide);
  await page.screenshot({
    path: info.outputPath("workspace-import-inline.png"),
  });
  await workspace.getByRole("button", { name: "Preview changes" }).click();
  const scope = workspace.getByText(/Workspace JSON 0\.1/);
  await expect(scope).toContainText("SWB_PROFILE and SWB_LOG_LEVEL");
  await page.setViewportSize({ width: 420, height: 720 });
  await expect(scope).toBeVisible();
  expect(
    await scope.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await workspace.getByRole("button", { name: "Change input" }).click();
  await expect(scope).toHaveCount(0);
  await expect(content).toBeFocused();
  await page.setViewportSize({ width: 1240, height: 800 });
  await workspace.getByRole("radio", { name: "File", exact: true }).click();
  await expect(
    workspace.getByRole("button", { name: "Preview changes" }),
  ).toBeDisabled();
  const executions = () =>
    page.evaluate(() => {
      const { confirmedScripts, invocations, pluginIntents } =
        window.workbenchFixture;
      return { confirmedScripts, invocations, pluginIntents };
    });
  const idle = { confirmedScripts: [], invocations: [], pluginIntents: [] };
  await workspace.locator('input[type="file"]').setInputFiles({
    name: "workspace.swb-config.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(imported)),
  });
  await workspace.getByRole("button", { name: "Preview changes" }).click();
  await expect(workspace.getByText("Quick commands to add (1)")).toBeVisible();
  await page.keyboard.press("Escape");
  const pendingImport = page.getByRole("dialog", {
    name: en["lifecycle.title"],
  });
  await expect(
    pendingImport.getByText("Pending configuration import"),
  ).toBeVisible();
  await expect(
    pendingImport.getByRole("button", { name: "Save and continue" }),
  ).toHaveCount(0);
  await pendingImport
    .getByRole("button", { name: "Cancel", exact: true })
    .click();
  await expect(workspace.getByText("Quick commands to add (1)")).toBeVisible();
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual(
    [],
  );
  const layoutSummary = workspace
    .locator("summary")
    .filter({ hasText: /· Layout$/ });
  await layoutSummary.click();
  await expect(
    workspace.getByText(/Restored sidebar width 144 px/),
  ).toBeVisible();
  await expect(
    workspace.getByText(/Field table columns · Field 168 px · Details Hidden/),
  ).toBeVisible();
  await layoutSummary.click();
  await expect(
    workspace.getByRole("button", { name: "Change input" }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("radio", { name: "Paste JSON" }),
  ).toHaveCount(0);
  await expect(workspace.locator("textarea")).toHaveCount(0);
  await expect(
    workspace.getByText(/Workspace revision|Command library revision/),
  ).toHaveCount(0);
  expect(await readFrame()).toEqual(wide);
  await expect(
    workspace.getByText(/SWB_PROFILE and SWB_LOG_LEVEL/),
  ).toBeVisible();
  await expect(workspace.getByText(/Workspace JSON 0/)).toHaveCount(0);
  await expect(workspace.getByText("Install the signed package")).toBeVisible();
  await expect(
    workspace.getByText("Bind a credential on the current host"),
  ).toBeVisible();
  await checkChart("current, voltage");
  const dependency = imported.scripts[0]!;
  await contents
    .getByText(
      `${dependency.packageId} v${dependency.version} · Package archive SHA-256`,
    )
    .click();
  await expect(
    contents.getByText(dependency.archiveSha256, { exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual(
    [],
  );
  await page.screenshot({
    path: info.outputPath("wide-configuration-preview.png"),
  });
  const recheck = workspace.getByRole("button", {
    name: "Recheck dependencies",
  });
  for (const [status, message] of [
    ["changed", "Check the package version or action"],
    ["unavailable", "Check access and execution trust"],
    ["matched", "Installed and trusted"],
  ] as const) {
    await page.evaluate((value) => {
      window.configurationFixture.status = value;
    }, status);
    await recheck.click();
    await expect(workspace.getByText(message, { exact: true })).toBeVisible();
    await expect(workspace.getByText("Install the signed package")).toHaveCount(
      0,
    );
  }
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);

  await workspace.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    workspace.getByRole("button", { name: "Preview changes" }),
  ).toBeVisible();
  await expect(
    workspace.getByRole("textbox", { name: "Configuration file" }),
  ).toHaveValue("workspace.swb-config.json");
  expect(await executions()).toEqual(idle);
  await workspace.getByRole("button", { name: "Preview changes" }).click();
  await expect(workspace.getByText("Quick commands to add (1)")).toBeVisible();
  await workspace.getByRole("button", { name: "Import", exact: true }).click();
  await expect(
    workspace.getByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("Imported bench");
  expect(await executions()).toEqual(idle);
  const binding = workspace.getByText("Live chart binding · current, voltage", {
    exact: true,
  });
  await binding.click();
  const edit = workspace.getByRole("button", { name: "Edit field definition" });
  const dialog = page.getByRole("dialog", { name: "Edit field definition" });
  const chartInput = dialog.getByRole("textbox");
  const voltage = workspace.getByRole("checkbox", {
    name: "voltage",
    exact: true,
  });
  const current = workspace.getByRole("checkbox", {
    name: "current",
    exact: true,
  });
  await expect(voltage).toBeChecked();
  await current.click();
  await expect(voltage).toBeDisabled();
  await expect(
    workspace.getByText("Live chart binding · voltage", { exact: true }),
  ).toBeVisible();
  await edit.click();
  await expect(chartInput).toHaveValue(definition);
  await chartInput.fill("invalid");
  await expect(chartInput).toHaveValue("invalid");
  await expect(
    dialog.getByText(/The binding was left unchanged/),
  ).toBeVisible();
  await chartInput.fill(definition.replace("voltage", "temperature"));
  await dialog.getByRole("button", { name: "Apply definition" }).click();
  await expect(
    workspace.getByRole("checkbox", { name: "temperature", exact: true }),
  ).toBeChecked();
  await edit.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("chart-editor.png") });
  await workspace.getByRole("button", { name: "Remove chart binding" }).click();
  await page
    .getByRole("dialog", { name: "Remove chart binding" })
    .getByRole("button", { name: "Remove chart binding" })
    .click();
  await expect(
    workspace.getByRole("button", { name: "Add field definition" }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.configurationFixture.apply)).toEqual([
    {
      kind: "workspaceConfigurationImport",
      workspaceId: "default",
      expectedRevision: "1",
      params: { json: JSON.stringify(imported), commandRevision: "7" },
    },
    {
      kind: "workspaceConfigurationImport",
      workspaceId: "default",
      expectedRevision: "1",
      params: { json: JSON.stringify(imported), commandRevision: "8" },
    },
  ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(await executions()).toEqual(idle);
  await page.reload();
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  await expect(
    workspace.getByRole("textbox", { name: "Workspace name" }),
  ).toHaveValue("Imported bench");
  await workspace
    .getByRole("button", { name: "Connections & scripts", exact: true })
    .click();
  const startup = page.getByRole("dialog", {
    name: "Connections & scripts",
    exact: true,
  });
  await startup
    .getByRole("button", { name: `Select script ${dependency.actionId}` })
    .click();
  await startup.getByRole("combobox", { name: "Run target" }).click();
  await page.getByRole("option", { name: "Current Host", exact: true }).click();
  const series = (sourceId: string) => ({
    sourceId,
    clockId: "meter",
    samples: [{ monoNs: "1", value: "2" }],
  });
  const params = {
    x: series("voltage"),
    y: series("current"),
    method: "exact",
    maxGapNs: "1",
  };
  await startup
    .getByRole("textbox", { name: "Script parameters (JSON object)" })
    .fill(JSON.stringify(params));
  const run = startup.getByRole("button", { name: "Run script", exact: true });
  await expect(run).toBeEnabled();
  expect(await executions()).toEqual(idle);
  await run.click();
  await expect(startup.getByText(/Completed/)).toBeVisible();
  expect(await executions()).toEqual({
    ...idle,
    invocations: [
      expect.objectContaining({
        actionId: dependency.actionId,
        params,
        target: {
          kind: "host",
          hostId: "workbench-gui-host",
          id: "workbench-gui-host",
        },
        workspaceStartup: {
          workspaceId: "default",
          workspaceRevision: "2",
          reference: dependency,
        },
      }),
    ],
  });
});
