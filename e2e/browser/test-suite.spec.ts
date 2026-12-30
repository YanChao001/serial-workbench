import { pasteLines } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { composeDefinition, repeatEnterAfterTab } from "./keyboard";
import {
  releaseAfterEdit,
  releaseAfterGateChange,
} from "./schedule-activation";
import {
  publishSessionChange,
  seedWorkbenchFixture,
  waitForAutomationCancellation,
} from "./workbench.fixture";
import { builtinAutomation } from "./json-fixtures";
import {
  builtinCommandSequenceAction,
  commandSequenceMaxBytes,
} from "../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";

const action = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === builtinCommandSequenceAction,
);
if (!validateActionSpec(action))
  throw new Error("Missing built-in command-sequence action");

async function openSuite(page: Page, chinese = false) {
  const title = chinese ? "测试套件" : "Test suites";
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: chinese ? "打开 Virtual serial" : "Open Virtual serial",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", {
      name: chinese ? "工作区菜单" : "Workspace menu",
      exact: true,
    })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title, exact: true });
}

async function suiteCalls(page: Page) {
  return page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === id,
      ),
    builtinCommandSequenceAction,
  );
}

test("Chinese offline simulation uses the expanded CSV row without opening a port", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "zh" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "工作区菜单", exact: true })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: "测试套件", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "测试套件", exact: true });
  await dialog.getByRole("button", { name: "载入数据驱动示例" }).click();
  await dialog.getByRole("button", { name: "离线应答错误注入" }).click();
  const panel = dialog.getByRole("group", { name: "离线应答错误注入" });
  await expect(panel).toContainText("+0 ms · 52");
  await panel.getByRole("combobox", { name: "应答样本" }).click();
  await page.getByRole("option", { name: /第 2 轮/ }).click();
  await expect(panel).toContainText("+0 ms · 55");
  await panel.getByRole("button", { name: "导出异常样本" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  const [file] = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(JSON.parse(file!.content)).toMatchObject({
    round: 2,
    source: { kind: "csv", row: 3 },
    expectedHex: "54",
    frames: [{ atMs: 0, hex: "55" }],
  });
  await panel.getByRole("combobox", { name: "应答样本" }).click();
  await page.getByRole("option", { name: /第 1 轮/ }).click();
  await expect(panel).toContainText("+0 ms · 52");
  const chooser = page.waitForEvent("filechooser");
  await panel.getByRole("button", { name: "载入异常样本" }).click();
  await (
    await chooser
  ).setFiles({
    name: "response-fault.json",
    mimeType: "application/json",
    buffer: Buffer.from(file!.content),
  });
  await expect(panel).toContainText("+0 ms · 55");
  await expect(dialog.getByRole("button", { name: "运行套件" })).toBeDisabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectRequests),
  ).toEqual([]);
  expect(await suiteCalls(page)).toEqual([]);
});

test("offline faults stay offline when the same port reconnects", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: { action, state: "ready" },
  });
  const dialog = await openSuite(page);
  await dialog
    .getByRole("button", { name: "Load example", exact: true })
    .click();
  const run = dialog.getByRole("button", { name: "Run suite", exact: true });
  const toggle = dialog.getByRole("button", {
    name: "Offline response faults",
  });
  const panel = dialog.getByRole("group", { name: "Offline response faults" });
  await toggle.click();
  await panel.getByRole("spinbutton", { name: /Bit \(/ }).fill("7");
  await expect(panel).toContainText("+0 ms · D3");
  await expect(run).toBeDisabled();
  await publishSessionChange(page, 2, {
    deviceId: "virtual:echo",
    sessionEpoch: "2",
  });
  await expect(dialog).toContainText("session generation 2", { timeout: 3000 });
  await dialog.screenshot({ path: info.outputPath("suite-reconnect.png") });
  await expect(run).toBeDisabled({ timeout: 1000 });
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(panel).toContainText("+0 ms · D3");
  const editor = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const original = await editor.inputValue();
  await editor.fill("{");
  await expect(panel).toBeHidden();
  await expect(run).toBeDisabled();
  await expect(dialog.getByText(/Offline simulation is on/)).toBeVisible();
  await editor.fill(original);
  await expect(panel).toContainText("+0 ms · 52");
  await expect(run).toBeDisabled();
  await toggle.click();
  await expect(run).toBeEnabled();
  expect(await suiteCalls(page)).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("offline response faults preview the selected case without dispatching the suite", async ({
  page,
}) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openSuite(page);
  const suite = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const step = {
    kind: "send",
    hex: "01",
    expect: { hex: "A5 01 02 00 A6", timeoutMs: 50 },
  };
  const definition = JSON.stringify({
    version: 1,
    name: "Bench",
    cases: [
      { name: "Skipped", skip: true, sequence: { version: 1, steps: [step] } },
      { name: "Sensor", sequence: { version: 1, steps: [step] } },
    ],
  });
  await suite.fill(definition);
  const run = dialog.getByRole("button", { name: "Run suite", exact: true });
  const toggle = dialog.getByRole("button", {
    name: "Offline response faults",
  });
  await expect(run).toBeEnabled();
  await toggle.click();
  await expect(run).toBeDisabled();
  const preview = dialog.getByRole("group", {
    name: "Offline response faults",
  });
  await expect(
    preview.getByRole("combobox", { name: "Response sample" }),
  ).toContainText("Sensor");
  await expect(preview).toContainText("+0 ms · A4 01 02 00 A6");
  const bit = preview.getByRole("spinbutton", { name: /Bit \(/ });
  await pasteLines(bit, "0\n1");
  await expect(bit).toHaveAccessibleDescription(/whole numbers/);
  await expect(
    preview.getByRole("button", { name: "Export fault sample" }),
  ).toHaveCount(0);
  await bit.fill("8");
  await expect(preview.getByRole("alert")).toBeVisible();
  await expect(
    preview.getByRole("button", { name: "Export fault sample" }),
  ).toHaveCount(0);
  await bit.fill("7");
  await expect(preview).toContainText("+0 ms · 25 01 02 00 A6");
  async function choose(name: string) {
    await preview.getByRole("combobox", { name: "Fault type" }).click();
    await page.getByRole("option", { name, exact: true }).click();
  }
  await choose("Invert checksum byte");
  await expect(preview).toContainText("+0 ms · A5 01 02 00 59");
  await choose("Drop reply");
  await expect(preview.getByRole("status")).toHaveText(
    "Timed out without a reply",
  );
  await expect(preview.getByRole("listitem")).toHaveCount(0);
  await choose("Duplicate reply");
  await expect(preview.getByRole("listitem")).toHaveCount(2);
  await choose("Delay reply");
  await expect(preview.getByRole("status")).toHaveText(
    "Reply arrives after the timeout",
  );
  await preview.getByRole("spinbutton").fill("50");
  await expect(preview.getByRole("status")).toHaveText(
    "One reply within the timeout",
  );
  await preview.getByRole("button", { name: "Export fault sample" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  const [file] = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(file?.name).toBe("response-fault.json");
  expect(JSON.parse(file!.content)).toMatchObject({
    kind: "offline-response-fault",
    case: "Sensor",
    round: 2,
    step: 1,
    expectedHex: "A5 01 02 00 A6",
    fault: { kind: "delay", milliseconds: 50 },
    frames: [{ atMs: 50, hex: "A5 01 02 00 A6" }],
    outcome: "matched",
  });
  async function restore(content: string) {
    await preview.locator("input[type=file]").setInputFiles({
      name: "response-fault.json",
      mimeType: "application/json",
      buffer: Buffer.from(content),
    });
  }
  await choose("Duplicate reply");
  await restore(file!.content.replace('"Bench"', '"Other"'));
  await expect(preview.getByRole("alert")).toContainText("original suite");
  await expect(preview.getByRole("listitem")).toHaveCount(2);
  await restore(file!.content.replace('"matched"', '"late"'));
  await expect(preview.getByRole("alert")).toContainText("Cannot verify");
  await expect(preview.getByRole("listitem")).toHaveCount(2);
  await restore(file!.content);
  await expect(preview).toContainText("+50 ms · A5 01 02 00 A6");
  await expect(preview.getByRole("alert")).toHaveCount(0);
  await expect(suite).toHaveValue(definition);
  await expect(run).toBeDisabled();
  await toggle.click();
  await expect(run).toBeEnabled();
  expect(await suiteCalls(page)).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the workbench runs ordered cases and exports reports and trends from two actual runs", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: {
      action,
      state: "ready",
      sequenceSuiteOutcomes: ["passed", "passed", "passed", "failed"],
    },
  });
  const dialog = await openSuite(page);
  const input = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const cases = ["Read <one>", "Read two", "Disabled"].map((name, index) => ({
    name,
    skip: index === 2,
    sequence: {
      version: 1,
      steps: [
        {
          kind: "send",
          hex: String(53 + index),
          expect: { hex: String(53 + index) },
        },
      ],
    },
  }));
  await input.fill(
    JSON.stringify({ version: 1, name: "Bench <suite>", cases }),
  );
  const run = dialog.getByRole("button", { name: "Run suite" });
  expect(await suiteCalls(page)).toHaveLength(0);

  await run.click();
  const results = dialog.getByRole("table", { name: "Case results" });
  await expect(
    results.getByRole("row", { name: /Read two Passed suite-case-2/ }),
  ).toBeVisible();
  await expect(run).toBeEnabled();
  await run.click();
  await expect(
    results.getByRole("row", {
      name: /Read two Failed The expected reply timed out\. suite-case-4/,
    }),
  ).toBeVisible();
  await expect(
    results.getByRole("row", {
      name: /Disabled Skipped Excluded by suite settings/,
    }),
  ).toBeVisible();

  await expect(
    results.getByText("The expected reply timed out."),
  ).toHaveAttribute("title", "response_timeout");
  await expect(
    results.getByRole("columnheader", { name: "Elapsed" }),
  ).toBeVisible();
  await expect(results.getByRole("row", { name: /Read two/ })).toContainText(
    /\d+ ms/,
  );
  await expect(results.getByRole("row", { name: /Read two/ })).toBeInViewport({
    ratio: 1,
  });
  await expect(dialog.getByRole("status")).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("suite-results-wide.png") });
  const history = dialog.getByRole("list", { name: "Run history" });
  await expect(history.getByRole("listitem")).toHaveCount(2);
  await expect(history).toContainText("2 of 3 cases passed");
  await expect(history.getByRole("listitem").first()).toContainText(
    "1 of 3 cases passed",
  );
  await expect(history.locator("time").first()).toHaveText(
    /\d{2}:\d{2}:\d{2}\.\d{3}$/,
  );
  await expect(history.locator("time").first()).toHaveAttribute(
    "datetime",
    /Z$/,
  );
  const calls = await suiteCalls(page);
  expect(calls).toHaveLength(4);
  expect(calls.map(({ params }) => params.startEventSeq)).toEqual([
    "1",
    "5",
    "9",
    "13",
  ]);
  expect(
    calls.map(
      ({ params }) => JSON.parse(String(params.definition)).steps[0].hex,
    ),
  ).toEqual(["53", "54", "53", "54"]);

  const offline = dialog.getByRole("button", {
    name: "Offline response faults",
  });
  await offline.click();
  await dialog.screenshot({
    path: info.outputPath("suite-offline-after-run.png"),
  });
  await expect(results).toBeHidden({ timeout: 1000 });
  await expect(history).toBeHidden();
  await expect(
    dialog.getByRole("button", { name: "Export JUnit XML" }),
  ).toBeHidden();
  await offline.click();
  await expect(history.getByRole("listitem")).toHaveCount(2);
  expect(await suiteCalls(page)).toHaveLength(4);

  const junit = dialog.getByRole("button", { name: "Export JUnit XML" });
  await input.press("Control+End");
  await repeatEnterAfterTab(page, input, junit);
  await expect(junit).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.savedTextExports.length),
  ).toBe(0);
  await page.keyboard.press("Enter");
  await dialog.getByRole("button", { name: "Export HTML" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(2);
  const files = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(files.map(({ name }) => name)).toEqual([
    "test-suite-report.xml",
    "test-suite-report.html",
  ]);
  expect(files[0]?.content).toContain('failures="1"');
  expect(files[0]?.content).toContain("<system-out>suite-case-4</system-out>");
  expect(files[1]?.content).toContain("Bench &lt;suite&gt;");
  expect(files[1]?.content).toContain('table id="history"');
  await dialog.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(3);
  await expect(dialog.getByRole("button", { name: "Save JSON" })).toBeEnabled();
  await expect(run).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Test suites", exact: true })
    .click();
  await expect(history.getByRole("listitem")).toHaveCount(2);
});

function singleCaseSuite(name: string) {
  const step = { kind: "send", hex: "53", expect: { hex: "53" } };
  return JSON.stringify({
    version: 1,
    name: "设备巡检",
    cases: [{ name, sequence: { version: 1, steps: [step] } }],
  });
}

test("suite composition keeps candidate bytes out of the executed case", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", sequenceSuiteOutcomes: ["passed"] },
  });
  const dialog = await openSuite(page);
  const editor = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  await editor.fill(singleCaseSuite("Loopback"));
  const run = dialog.getByRole("button", { name: "Run suite", exact: true });
  const save = dialog.getByRole("button", { name: "Save JSON", exact: true });
  await composeDefinition(page, editor, save, "53", "fa", "54");
  const definition = await composeDefinition(
    page,
    editor,
    run,
    "54",
    "fb",
    "55",
  );
  expect(await suiteCalls(page)).toEqual([]);
  const exports = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports);
  expect(await exports()).toEqual([]);
  await expect(
    dialog.locator('[id$="-destination"]').getByRole("status"),
  ).toHaveCount(0);
  await dialog.screenshot({ path: info.outputPath("confirmed-suite.png") });
  await save.click();
  await expect
    .poll(exports)
    .toEqual([{ name: "test-suite.json", content: definition }]);
  await run.click();
  await expect.poll(() => suiteCalls(page)).toHaveLength(1);
  const [call] = await suiteCalls(page);
  expect(JSON.parse(String(call?.params.definition))).toMatchObject({
    steps: [{ hex: "55", expect: { hex: "53" } }],
  });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("JSON colors follow the native suite draft through edits, wrapping and scroll", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 560 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    automation: { action, state: "ready" },
  });
  const dialog = await openSuite(page, true);
  const editor = dialog.getByRole("textbox", { name: "套件定义（JSON）" });
  const layer = dialog.locator(".workbench-json-ink");
  const name = '温度 "A" <b>01</b> 🌡';
  const text = JSON.stringify(
    {
      version: 1,
      name,
      cases: [
        {
          name: "读取电压",
          skip: false,
          sequence: {
            version: 1,
            steps: [{ kind: "send", hex: "53", expect: { hex: "53" } }],
          },
        },
      ],
    },
    null,
    2,
  );
  await editor.fill(text);
  await editor.press("Control+Home");
  await expect(layer).toHaveAttribute("aria-hidden", "true");
  expect(await layer.textContent()).toBe(text);
  await expect(layer.locator("b")).toHaveCount(0);
  const colors = await layer.evaluate((el) =>
    ["property", "string", "number", "boolean"].map((kind) => {
      const node = el.querySelector('[data-token="' + kind + '"]');
      if (!node) throw Error(kind);
      return getComputedStyle(node).color;
    }),
  );
  expect(new Set(colors).size).toBe(4);
  await dialog.screenshot({ path: info.outputPath("json-suite-zh.png") });
  await editor.press("Control+End");
  await page.keyboard.type("x");
  await expect(editor).toHaveValue(text + "x");
  await editor.press("Control+z");
  await expect(editor).toHaveValue(text);
  await editor.press("Control+a");
  await expect(editor).toBeFocused();
  await editor.dispatchEvent("compositionstart", { data: "中" });
  await expect(layer).toHaveCount(0);
  await expect(editor).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
  await editor.dispatchEvent("compositionend", { data: "中" });
  await expect(layer).toBeVisible();
  expect(
    await editor.evaluate((node: HTMLTextAreaElement) => [
      node.selectionStart,
      node.selectionEnd,
    ]),
  ).toEqual([0, text.length]);
  const longText =
    Array.from({ length: 18 }, (_, n) =>
      JSON.stringify({
        index: n,
        enabled: true,
        tag: null,
        description: name.repeat(4),
      }),
    ).join("\n") + "\n";
  await editor.fill(longText);
  for (const width of [420, 1024]) {
    await page.setViewportSize({ width, height: 560 });
    await editor.press("Control+End");
    await expect
      .poll(() =>
        editor.evaluate((node: HTMLTextAreaElement) => {
          const mirror = node.previousElementSibling;
          if (!mirror) return null;
          return [
            node.clientWidth - mirror.clientWidth,
            node.scrollHeight - mirror.scrollHeight,
            node.scrollTop - mirror.scrollTop,
            node.scrollTop > 0,
          ];
        }),
      )
      .toEqual([0, 0, 0, true]);
  }
  await editor.fill('{"unfinished":"中文');
  expect(await layer.textContent()).toBe('{"unfinished":"中文');
  await editor.fill("[]".repeat(4096));
  await expect(layer).toHaveCount(0);
  await expect(editor).toHaveValue("[]".repeat(4096));
  await editor.fill(text);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(layer).toBeHidden();
  await expect(editor).not.toHaveCSS("color", "rgba(0, 0, 0, 0)");
  expect(await suiteCalls(page)).toHaveLength(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("Chinese narrow results keep a long case name, timeout and operation together", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 560 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    automation: {
      action,
      state: "ready",
      sequenceSuiteOutcomes: ["failed"],
      delayAutomationCheck: 1,
    },
  });
  const dialog = await openSuite(page, true);
  const name = "传感器_" + "UART".repeat(9);
  await dialog
    .getByRole("textbox", { name: "套件定义（JSON）" })
    .fill(singleCaseSuite(name));
  await dialog.getByRole("button", { name: "运行套件" }).click();
  const progress = dialog.getByRole("table", { name: "套件进度" });
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await expect(
    progress.getByRole("row", { name: /传感器_.*执行中/ }),
  ).toHaveAttribute("aria-current", "step");
  await expect(progress.getByText(name)).toBeInViewport();
  await expect(dialog.getByRole("button", { name: "停止套件" })).toBeInViewport(
    { ratio: 1 },
  );
  expect(
    await progress.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(await suiteCalls(page)).toHaveLength(0);
  await dialog.screenshot({ path: info.outputPath("suite-progress-zh.png") });
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  const result = dialog.getByRole("table", { name: "用例结果" });
  await expect(result.getByText(name)).toBeVisible();
  await expect(result.getByText("等待期望应答超时。")).toBeInViewport();
  await expect(result.getByText("suite-case-1")).toBeInViewport();
  expect(
    await result.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(await suiteCalls(page)).toHaveLength(1);
  await dialog.screenshot({ path: info.outputPath("suite-results-zh.png") });
});

test("CSV replacement keeps the original draft, target and error visible in a narrow window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 440 });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openSuite(page);
  await dialog
    .getByRole("button", { name: "Load data-driven example" })
    .click();
  const editor = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const name = "device_" + "0123456789".repeat(8);
  const original = (await editor.inputValue()).replace("Echo payload", name);
  await editor.fill(original);
  const summary = dialog.getByText("CSV inputs", { exact: true });
  const replace = dialog.getByRole("button", {
    name: "Replace CSV for " + name,
    exact: true,
  });
  await summary.focus();
  await page.keyboard.down("Enter");
  await expect(replace).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(replace).toBeVisible({ timeout: 1000 });
  await replace.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("suite-csv-narrow.png") });
  await expect(replace).toBeInViewport({ ratio: 0.99, timeout: 1000 });
  expect(
    await replace.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  const chooser = page.waitForEvent("filechooser");
  await replace.click();
  await (
    await chooser
  ).setFiles({
    name: "invalid.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Byte\n12\n999\n"),
  });
  const error = dialog.getByRole("alert");
  await expect(error).toContainText("$.cases[0].data.csv[3].payload");
  await dialog.screenshot({ path: info.outputPath("suite-csv-error.png") });
  await expect(error).toContainText("CSV was not replaced", { timeout: 1000 });
  await expect(error).toBeFocused();
  await expect(error).toBeInViewport({ ratio: 1, timeout: 1000 });
  await page.keyboard.press("Shift+Tab");
  await expect(replace).toBeFocused();
  await expect(replace).toHaveAccessibleDescription(/CSV was not replaced/);
  await expect(editor).toHaveValue(original);
  await editor.fill(original + " ");
  await expect(error).toBeHidden({ timeout: 1000 });
  const openFile = dialog.getByRole("button", {
    name: "Open JSON",
    exact: true,
  });
  async function pickJson(content: string) {
    const json = page.waitForEvent("filechooser");
    await openFile.click();
    await (
      await json
    ).setFiles({
      name: "suite.json",
      mimeType: "application/json",
      buffer: Buffer.from(content),
    });
  }
  await pickJson("{}");
  await expect(error).toContainText("Suite was not loaded");
  await expect(error).toBeFocused();
  await expect(editor).toHaveValue(original + " ");
  await expect(openFile).toHaveAccessibleDescription(/Suite was not loaded/);
  await editor.fill(original);
  await expect(error).toBeHidden();
  const replacement = original.replace(name, "replacement case");
  const confirm = page.getByRole("dialog", { name: "Unfinished work" });
  await pickJson(replacement);
  await confirm.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toHaveValue(original);
  await expect(openFile).toBeEnabled();
  await pickJson(replacement);
  await confirm.getByRole("button", { name: "Discard and continue" }).click();
  await expect(editor).toHaveValue(replacement);
  const newCase = dialog.getByRole("button", {
    name: "Replace CSV for replacement case",
    exact: true,
  });
  if (!(await newCase.isVisible())) await summary.click();
  await expect(newCase).toBeEnabled();
  await expect(newCase).toBeVisible();
  await expect(replace).toHaveCount(0);
  expect(await suiteCalls(page)).toHaveLength(0);
});

test("CSV rounds preserve physical lines, typed inputs and results after a failure", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: {
      action,
      state: "ready",
      sequenceSuiteOutcomes: ["passed", "failed"],
    },
  });
  const dialog = await openSuite(page);
  await dialog
    .getByRole("button", { name: "Load data-driven example" })
    .click();
  await expect(dialog.getByText("2 test rounds ready")).toBeVisible();
  const input = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const example = await input.inputValue();
  await dialog.getByText("CSV inputs", { exact: true }).click();
  let unexpectedPick = false;
  const onPick = () => {
    unexpectedPick = true;
  };
  page.on("filechooser", onPick);
  try {
    await repeatEnterAfterTab(
      page,
      dialog,
      dialog.getByRole("button", { name: "Replace CSV for Echo payload" }),
    );
    await expect(input).toHaveValue(example);
    expect(unexpectedPick).toBe(false);
  } finally {
    page.off("filechooser", onPick);
  }

  async function pickCsv(csv: string) {
    const file = page.waitForEvent("filechooser");
    await dialog
      .getByRole("button", { name: "Replace CSV for Echo payload" })
      .click();
    await (
      await file
    ).setFiles({
      name: "rounds.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(csv),
    });
  }

  await pickCsv("Byte\r\n65\r\n999\r\n");
  await expect(dialog.getByRole("alert")).toContainText(
    "$.cases[0].data.csv[3].payload",
  );
  await expect(input).toHaveValue(example);
  await pickCsv('Byte,Note\r\n65,"row\r\none"\r\n66,two\r\n67,three\r\n');
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(dialog.getByText("3 test rounds ready")).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Replace CSV for Echo payload" }),
  ).toBeFocused();
  expect(await suiteCalls(page)).toHaveLength(0);

  await dialog.getByRole("button", { name: "Run suite" }).click();
  const results = dialog.getByRole("table", { name: "Case results" });
  await expect(
    results.getByRole("row", { name: /CSV line 2 Passed suite-case-1/ }),
  ).toBeVisible();
  await expect(
    results.getByRole("row", {
      name: /CSV line 4 Failed The expected reply timed out\. suite-case-2/,
    }),
  ).toBeVisible();
  await expect(
    results.getByRole("row", { name: /CSV line 5 Skipped/ }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Replace CSV for Echo payload" }),
  ).toBeVisible();
  expect(
    (await suiteCalls(page)).map(
      ({ params }) => JSON.parse(String(params.definition)).variables.payload,
    ),
  ).toEqual(["41", "42"]);

  await dialog.getByRole("button", { name: "Export JUnit XML" }).click();
  await dialog.getByRole("button", { name: "Export HTML" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(2);
  const files = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(files[0]?.content).toContain('name="Echo payload [CSV line 4]"');
  expect(files[1]?.content).toContain("<td>CSV line 5</td>");
  expect(files.map(({ content }) => content).join("\n")).not.toContain(
    "Byte,Note",
  );

  await pickCsv(
    'Byte,Note\r\n65,"different note\r\none"\r\n66,two\r\n67,three\r\n',
  );
  await expect(input).toHaveValue(/different note/);
  await expect(results).toHaveCount(0);
  expect(await suiteCalls(page)).toHaveLength(2);
});

test("suite keeps overlong text without enabling its truncated prefix", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openSuite(page);
  const editor = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const run = dialog.getByRole("button", { name: "Run suite" });
  await dialog.getByRole("button", { name: "Load example" }).click();
  const valid = (await editor.inputValue()).padEnd(commandSequenceMaxBytes);
  await editor.fill("");
  await editor.focus();
  await page.keyboard.insertText(valid + "02");
  await page.screenshot({ path: info.outputPath("suite-limit.png") });
  expect((await editor.inputValue()).length).toBe(valid.length + 2);
  await expect(editor).toHaveValue(valid + "02");
  await expect(
    dialog.getByRole("button", { name: "Save JSON" }),
  ).toBeDisabled();
  await expect(run).toBeDisabled();
  await expect(editor).toHaveAccessibleDescription(/32 KiB/);
  await editor.fill("串".repeat(Math.ceil(commandSequenceMaxBytes / 3)));
  await expect(editor).toHaveAccessibleDescription(/32 KiB/);
  await editor.fill(valid);
  await expect(run).toBeEnabled();
  expect(await suiteCalls(page)).toHaveLength(0);
});

for (const input of ["pointer", "Space", "edit"] as const) {
  test(`test suite start press expires after a gate or draft change (${input})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 560 });
    await seedWorkbenchFixture(page, {
      language: "zh",
      theme: "dark",
      watchSessionChanges: true,
      automation: { action, state: "ready", sequenceSuiteOutcomes: ["passed"] },
    });
    const dialog = await openSuite(page, true);
    const editor = dialog.getByRole("textbox", { name: "套件定义（JSON）" });
    const run = dialog.getByRole("button", { name: "运行套件", exact: true });
    const results = dialog.getByRole("table", { name: "用例结果" });
    const initial = singleCaseSuite("回环检查");
    const draft =
      input === "edit" ? initial.replaceAll('"53"', '"54"') : initial;
    await editor.fill(initial);
    if (input === "edit") await releaseAfterEdit(page, run, editor, draft);
    else await releaseAfterGateChange(page, run, input);

    await dialog.screenshot({
      path: info.outputPath(`test-suite-${input}-released.png`),
    });
    expect(await suiteCalls(page)).toHaveLength(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await expect(results).toHaveCount(0);
    await expect(editor).toHaveValue(draft);
    const destination = dialog.locator('[id$="-destination"]');
    await expect(input === "edit" ? editor : destination).toBeFocused();
    await expect(destination.getByRole("status")).toHaveText(
      "任务未提交。请核对目标、内容和权限后重新启动。",
    );

    await run.press("Enter");
    await expect(
      results.getByRole("row", { name: /回环检查 通过 suite-case-1/ }),
    ).toBeVisible();
    await expect(destination.getByRole("status")).toHaveCount(0);
    expect(await suiteCalls(page)).toHaveLength(1);

    if (input === "edit") {
      const [call] = await suiteCalls(page);
      expect(JSON.parse(String(call?.params.definition))).toMatchObject({
        steps: [{ hex: "54" }],
      });
      return;
    }
    await releaseAfterGateChange(page, run, input, 4);
    await expect(destination).toBeFocused();
    await expect(destination.getByRole("status")).toContainText("任务未提交");
    await expect(dialog.getByText("上次运行", { exact: true })).toBeVisible();
    await expect(results).toContainText("suite-case-1");
    await expect(dialog.getByRole("list", { name: "运行历史" })).toHaveCount(0);
    expect(await suiteCalls(page)).toHaveLength(1);
    await dialog.screenshot({
      path: info.outputPath(`test-suite-${input}-previous.png`),
    });
  });
}

test("suite preserves its draft and explains an interrupted press across reconfiguration", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: { action, state: "ready", sequenceSuiteOutcomes: ["passed"] },
  });
  const dialog = await openSuite(page);
  const editor = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  const run = dialog.getByRole("button", { name: "Run suite", exact: true });
  const draft = singleCaseSuite("Loopback");
  await editor.fill(draft);
  const original = await run.getAttribute("aria-describedby");
  await run.hover();
  await page.mouse.down();
  try {
    await publishSessionChange(page, 2, { configurationRevision: "2" });
    await expect
      .poll(() => run.getAttribute("aria-describedby"))
      .not.toBe(original);
    await expect(run).toBeEnabled();
    await run.hover();
  } finally {
    await page.mouse.up();
  }
  await dialog.screenshot({ path: info.outputPath("suite-reconfigured.png") });
  expect(await suiteCalls(page)).toHaveLength(0);
  await expect(editor).toHaveValue(draft);
  await expect(dialog.getByRole("table", { name: "Case results" })).toHaveCount(
    0,
  );
  await expect(dialog.locator('[id$="-destination"]')).toBeFocused();
  await expect(run).toHaveAccessibleDescription(/Nothing was submitted/);
});

for (const closing of [true, false]) {
  test(`suite abandons queued cases on ${closing ? "dismissal" : "transient read-only"}`, async ({
    page,
  }, info) => {
    await seedWorkbenchFixture(page, {
      watchSessionChanges: true,
      automation: {
        action,
        state: "ready",
        sequenceSuiteOutcomes: ["passed", "passed"],
        delayAutomationCheck: closing ? 1 : 2,
      },
    });
    const dialog = await openSuite(page);
    await dialog.getByRole("button", { name: "Load example" }).click();
    const editor = dialog.getByRole("textbox", {
      name: "Test suite definition (JSON)",
    });
    const draft = await editor.inputValue();
    const run = dialog.getByRole("button", { name: "Run suite" });
    if (closing) {
      await publishSessionChange(page, 2, { txGate: "configuration_pending" });
      await expect(
        dialog.getByText("Connection parameters need confirmation"),
      ).toBeVisible();
      await expect(run).toBeDisabled();
      await publishSessionChange(page, 3);
      await expect(run).toBeEnabled();
    }
    await run.click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.automationCheckHeld),
      )
      .toBe(true);
    if (closing) {
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("heading", { name: "Unfinished work" }),
      ).toBeVisible();
    } else {
      const progress = dialog.getByRole("table", { name: "Suite progress" });
      await expect(
        progress.getByRole("row", { name: /Echo 53 Passed suite-case-1/ }),
      ).toBeVisible();
      await expect(
        progress.getByRole("row", { name: /Echo 54 In progress/ }),
      ).toHaveAttribute("aria-current", "step");
      await publishSessionChange(page, 2, { readOnly: true });
      await expect(
        page.getByRole("button", { name: "Run suite" }),
      ).toBeDisabled();
      await page.screenshot({ path: info.outputPath("suite-change.png") });
      await publishSessionChange(page, 3);
    }
    await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.automationCheckHeld),
      )
      .toBe(false);
    if (closing)
      await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(run).toBeEnabled();
    await expect(editor).toHaveValue(draft);
    expect(await suiteCalls(page)).toHaveLength(closing ? 0 : 1);
    if (!closing) {
      await expect(
        dialog.getByRole("row", { name: /Echo 53 Passed suite-case-1/ }),
      ).toBeVisible();
      await expect(
        dialog.getByRole("row", { name: /Echo 54 Skipped/ }),
      ).toBeVisible();
      await page.screenshot({ path: info.outputPath("suite-interrupted.png") });
    }
  });
}

for (const late of [true, false]) {
  test(`suite stop refusal arriving ${late ? "during rerun" : "before settlement"} stays with the original case`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 560 });
    await seedWorkbenchFixture(page, {
      theme: "dark",
      automation: {
        action,
        state: "held",
        sequenceSuiteOutcomes: ["passed", "passed"],
        delayFirstCancellationReply: true,
      },
    });
    const dialog = await openSuite(page);
    await dialog
      .getByRole("button", { name: "Load example", exact: true })
      .click();
    const run = dialog.getByRole("button", { name: "Run suite" });
    const stop = dialog.getByRole("button", { name: "Stop suite" });
    const status = dialog.getByRole("status");
    const error = dialog.getByRole("alert");
    const results = dialog.getByRole("table", { name: "Case results" });
    const held = () =>
      page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld);
    async function refuse() {
      await page.evaluate(() =>
        window.workbenchFixture.releaseAutomationCancelReply(),
      );
      await expect.poll(held).toBe(false);
    }
    const targets = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId === "operation.cancel")
          .map((call) => call.target.id),
      );
    await run.click();
    await expect.poll(async () => (await suiteCalls(page)).length).toBe(1);
    await stop.click();
    await expect.poll(held).toBe(true);
    await expect(run).toBeDisabled();
    await expect(stop).toBeDisabled();
    if (!late) {
      await refuse();
      await expect(error).toContainText("Stop not confirmed");
      await expect(status).toContainText("No further cases will start");
      await expect(stop).toBeEnabled();
      await dialog.screenshot({ path: info.outputPath("suite-refusal.png") });
    }
    // 已匹配的真实应答先于停止生效，后续用例仍不得提交。
    await page.evaluate(() => window.workbenchFixture.finishMatchedSuiteCase());
    await expect(
      results.getByRole("row", { name: /Echo 53 Passed suite-case-1/ }),
    ).toBeVisible();
    await expect(
      results.getByRole("row", { name: /Echo 54 Skipped/ }),
    ).toBeVisible();
    await expect(run).toBeEnabled();
    await expect(error).toBeHidden();
    expect(await suiteCalls(page)).toHaveLength(1);
    await dialog.screenshot({ path: info.outputPath("suite-first.png") });
    await run.press("Enter");
    await expect.poll(async () => (await suiteCalls(page)).length).toBe(2);
    await expect(stop).toBeEnabled();
    await expect(run).toBeDisabled();
    await expect(results).toBeHidden();
    await expect(
      dialog.getByRole("list", { name: "Run history" }),
    ).toBeHidden();
    await expect(
      dialog.getByRole("row", { name: /Echo 53 In progress/ }),
    ).toHaveAttribute("aria-current", "step");
    await stop.press("Enter");
    await waitForAutomationCancellation(page, "suite-case-2");
    if (late) await refuse();
    await expect(status).toContainText("Waiting for the active case");
    await expect(stop).toBeDisabled();
    await expect(error).toBeHidden();
    await expect(dialog).not.toContainText("suite-case-1");
    await page.evaluate(() =>
      window.workbenchFixture.finishAutomationCancellation(),
    );
    await expect(
      results.getByRole("row", { name: /Echo 53 Cancelled suite-case-2/ }),
    ).toBeVisible();
    await expect(results).not.toContainText("suite-case-1");
    await expect(
      dialog.getByRole("list", { name: "Run history" }).getByRole("listitem"),
    ).toHaveCount(2);
    await expect(run).toBeDisabled();
    await expect(error).toBeHidden();
    expect(await targets()).toEqual(["suite-case-1", "suite-case-2"]);
    expect(await suiteCalls(page)).toHaveLength(2);
    await dialog.screenshot({ path: info.outputPath("suite-second.png") });
  });
}

test("stopping awaits the active Host operation before classifying cancellation and skip", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: { action, state: "held" },
  });
  const dialog = await openSuite(page);
  await dialog.getByRole("button", { name: "Load example" }).click();
  const run = dialog.getByRole("button", { name: "Run suite" });
  const stop = dialog.getByRole("button", { name: "Stop suite" });
  const status = dialog.getByRole("status");
  const destination = dialog.getByText(/session generation 1/);
  await run.focus();
  await page.keyboard.down("Enter");
  await expect.poll(async () => (await suiteCalls(page)).length).toBe(1);
  const progress = dialog.getByRole("table", { name: "Suite progress" });
  await expect(
    progress.getByRole("row", { name: /Echo 53 In progress/ }),
  ).toHaveAttribute("aria-current", "step");
  await expect(
    progress.getByRole("row", { name: /Echo 54 Queued/ }),
  ).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("textbox")).toBeHidden();
  await expect(dialog.getByRole("button", { name: "Open JSON" })).toBeHidden();
  await dialog.screenshot({
    path: info.outputPath("suite-running-narrow.png"),
  });
  await expect(status).toBeFocused({ timeout: 1000 });
  await expect(destination).toBeInViewport({ ratio: 1, timeout: 1000 });
  await expect(status).toBeInViewport({ ratio: 1, timeout: 1000 });
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused({ timeout: 1000 });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "operation.cancel",
      ),
    ),
  ).toHaveLength(0);
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("status")).toContainText(
    "No further cases will start",
  );
  await stop.press("Enter");
  await expect(status).toBeFocused({ timeout: 1000 });
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for the active case",
  );
  await waitForAutomationCancellation(page, "fixture-sequence");
  await expect(
    progress.getByRole("row", { name: /Echo 53 Waiting for result/ }),
  ).toBeInViewport({ ratio: 1 });
  await expect(
    progress.getByRole("row", { name: /Echo 54 Will not start/ }),
  ).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({
    path: info.outputPath("suite-stopping-narrow.png"),
  });
  await expect(status).toBeInViewport({ ratio: 1, timeout: 1000 });
  await expect(stop).toBeInViewport({ ratio: 1, timeout: 1000 });
  await expect(
    dialog.getByRole("cell", { name: "Cancelled", exact: false }),
  ).toHaveCount(0);
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  const results = dialog.getByRole("table", { name: "Case results" });
  await expect(
    results.getByRole("row", { name: /Echo 53 Cancelled fixture-sequence/ }),
  ).toBeVisible();
  await expect(
    results.getByRole("row", { name: /Echo 54 Skipped/ }),
  ).toBeVisible();
  await expect(status).toBeFocused({ timeout: 1000 });
  await expect(status).not.toBeEmpty();
  await expect(
    results.getByText("The previous case did not pass."),
  ).toBeInViewport();
  expect(
    await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await results.scrollIntoViewIfNeeded();
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(run).toBeInViewport({ ratio: 1 });
  await expect(destination).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({
    path: info.outputPath("suite-cancelled-narrow.png"),
  });
  expect(await suiteCalls(page)).toHaveLength(1);
});

for (const condition of [
  "configuration change",
  "file protocol lease",
] as const)
  test(`an authoritative ${condition} prevents any suite admission`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      automation: { action, state: "ready" },
    });
    const dialog = await openSuite(page);
    await dialog.getByRole("button", { name: "Load example" }).click();
    await page.evaluate((reason) => {
      if (reason === "configuration change")
        window.workbenchFixture.suiteConfigurationRevision = "92";
      else window.workbenchFixture.automationProtocolLease = "active";
    }, condition);
    await dialog.getByRole("button", { name: "Run suite" }).click();
    const results = dialog.getByRole("table", { name: "Case results" });
    await expect(
      results.getByRole("row", {
        name:
          condition === "file protocol lease"
            ? /Echo 53 Unverified A file protocol took exclusive control/
            : /Echo 53 Unverified Could not verify the session or permission/,
      }),
    ).toBeVisible();
    await expect(
      results.getByRole("row", { name: /Echo 54 Skipped/ }),
    ).toBeVisible();
    expect(await suiteCalls(page)).toHaveLength(0);
  });

test("a confirmed write without an assertion cannot supply a later case's reply", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", sequenceSuiteOutcomes: ["written"] },
  });
  const dialog = await openSuite(page);
  const input = dialog.getByRole("textbox", {
    name: "Test suite definition (JSON)",
  });
  await input.fill(
    JSON.stringify({
      version: 1,
      name: "Unresolved peer",
      cases: [
        {
          name: "Write only",
          sequence: { version: 1, steps: [{ kind: "send", hex: "51" }] },
        },
        {
          name: "Read next",
          sequence: {
            version: 1,
            steps: [{ kind: "send", hex: "52", expect: { hex: "51" } }],
          },
        },
      ],
    }),
  );
  const run = dialog.getByRole("button", { name: "Run suite" });
  const simulate = dialog.getByRole("button", {
    name: "Offline response faults",
  });
  for (const target of [simulate, run]) {
    await input.press("End");
    await repeatEnterAfterTab(page, input, target);
    await expect(simulate).toHaveAttribute("aria-pressed", "false");
    await expect(run).toBeEnabled();
    expect(await suiteCalls(page)).toHaveLength(0);
  }
  await page.keyboard.press("Enter");
  const results = dialog.getByRole("table", { name: "Case results" });
  await expect(
    results.getByRole("row", { name: /Write only Passed suite-case-1/ }),
  ).toBeVisible();
  await expect(
    results.getByRole("row", {
      name: /Read next Skipped The previous case may still have a reply/,
    }),
  ).toBeVisible();
  await expect(run).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText(
    "Verify the peer has stopped",
  );
  expect(await suiteCalls(page)).toHaveLength(1);

  const definition = await input.inputValue();
  await dialog.getByRole("button", { name: "Save JSON" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await expect(dialog.getByRole("button", { name: "Save JSON" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await expect(menu).toBeHidden();
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(menu).toBeVisible();
  await menu.press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Test suites", exact: true })
    .click();
  await input.fill(definition);
  await expect(run).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText(
    "Verify the peer has stopped",
  );
  expect(await suiteCalls(page)).toHaveLength(1);
});

test("permission preflight denial does not poison the session's next suite run", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "denied" } });
  const dialog = await openSuite(page);
  await dialog.getByRole("button", { name: "Load example" }).click();
  const run = dialog.getByRole("button", { name: "Run suite" });
  await run.click();
  const results = dialog.getByRole("table", { name: "Case results" });
  await expect(
    results.getByRole("row", {
      name: /Echo 53 Unverified Could not verify the session or permission/,
    }),
  ).toBeVisible();
  await expect(run).toBeEnabled();
  expect(await suiteCalls(page)).toHaveLength(0);
});
