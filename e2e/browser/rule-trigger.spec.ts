import {
  releaseAfterEdit,
  releaseAfterGateChange,
} from "./schedule-activation";
import { createRequire } from "node:module";
import { composeDefinition, withComposition } from "./keyboard";
import { mockNotifications } from "./notifications.fixture";
import {
  sqliteAppendAction,
  sqliteRuleAction,
} from "../../packages/plugin-sdk/examples/reference-rule-sqlite/actions";
import { expect, test, type Page } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import { builtinAutomation, defaults } from "./json-fixtures";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import {
  fixtureDevice,
  holdSessionClose,
  publishSessionChange,
  seedWorkbenchFixture,
  waitForAutomationCancellation,
} from "./workbench.fixture";

const ruleId = "swb.builtin.automation.rule";
const action = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === ruleId,
);
if (!validateActionSpec(action)) throw new Error("Missing signed rule action");

async function openConnectedRuleMenu(page: Page, device = "Virtual serial") {
  await page.goto("./#/");
  await selectVirtualSession(page, device);
  return openRuleMenu(page);
}

async function selectVirtualSession(page: Page, device: string) {
  await page
    .getByRole("button", { name: "Open " + device, exact: true })
    .click();
  // 建立会话会重建工具栏，等目标标签选中后再打开菜单。
  await expect(
    page.getByRole("tab", { name: device, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
}

async function openRule(page: Page) {
  const dialog = await openConnectedRuleMenu(page);
  await dialog
    .getByRole("button", { name: "Load example", exact: true })
    .click();
  return dialog;
}

async function openRuleMenu(page: Page) {
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Rule triggers", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Rule triggers", exact: true });
}

function armedShortcut(page: Page) {
  return page.getByRole("button", {
    name: en["ruleTrigger.armedShortcut"],
    exact: true,
  });
}

function latestShortcut(page: Page) {
  return page.getByRole("button", {
    name: en["ruleTrigger.latestShortcut"],
    exact: true,
  });
}

async function emitRuleSource(page: Page, eventSeq: "43" | "44") {
  const sample = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (sample?.kind !== "source") throw new Error("Missing Raw RX fixture");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const event = {
    ...sample.event,
    kind: "rx",
    eventSeq,
    payload: {
      bytesBase64: Buffer.from("x\nALARM\nyy").toString("base64"),
      byteStart: "0",
      byteEnd: "10",
    },
  };
  expect(
    await page.evaluate(
      (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
      event,
    ),
  ).toBe(1);
  await expect(
    page.locator(".workbench").getByRole("log", { includeHidden: true }),
  ).toContainText(/ALARM|41 4C 41 52 4D/);
}

function invocations(page: Page, actionId = ruleId) {
  return page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter(
        (item) => item.actionId === id,
      ),
    actionId,
  );
}

const sqliteManifest = createRequire(import.meta.url)(
  "../../packages/plugin-sdk/examples/reference-rule-sqlite/manifest.json",
) as typeof import("../../packages/plugin-sdk/examples/reference-rule-sqlite/manifest.json");
function sqliteSpec(id: string) {
  const item = sqliteManifest.contributes.actions.find(
    (entry) => entry.actionId === id,
  );
  if (!validateActionSpec(item)) throw new Error("Missing SQLite action " + id);
  return item;
}
const watch = sqliteSpec(sqliteRuleAction);
const append = sqliteSpec(sqliteAppendAction);

test("SQLite rule preflights the append and arms its own watcher on the selected session", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action: watch, state: "ready" },
    extraActions: [action, append],
  });
  const dialog = await openRule(page);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  await editor.fill("");
  await dialog
    .getByRole("button", { name: en["ruleTrigger.sqliteExample"] })
    .click();
  const definition = await editor.inputValue();
  const params = { label: "ALARM", value: 72 };
  expect(JSON.parse(definition)).toMatchObject({
    condition: { kind: "regex", pattern: "^ALARM$" },
    effect: { kind: "action", actionId: sqliteAppendAction, params },
  });
  expect(await invocations(page, sqliteRuleAction)).toHaveLength(0);
  await dialog
    .getByRole("button", { name: en["ruleTrigger.arm"], exact: true })
    .click();
  await expect(dialog.getByRole("status")).toContainText(
    "Effect receipt fixture-append",
  );
  const calls = await invocations(page, sqliteRuleAction);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    target: { kind: "session", sessionEpoch: "1" },
    executionMode: "independent",
    params: { definition, startEventSeq: "1" },
  });
  const checks = await page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      (item) => item.actionId === "action.check",
    ),
  );
  expect(checks).toContainEqual(
    expect.objectContaining({
      target: calls[0]!.target,
      params: { actionId: sqliteAppendAction, params },
    }),
  );
  expect(await invocations(page)).toHaveLength(0);
  expect(await invocations(page, sqliteAppendAction)).toHaveLength(0);
});

for (const missing of [watch, append])
  test(
    "SQLite rules stay unavailable without " + missing.actionId,
    async ({ page }) => {
      await seedWorkbenchFixture(page, {
        automation: { action, state: "ready" },
        extraActions: [missing === watch ? append : watch],
      });
      const dialog = await openRule(page);
      await expect(
        dialog.getByRole("button", { name: en["ruleTrigger.sqliteExample"] }),
      ).toHaveCount(0);
      const editor = dialog.getByRole("textbox", {
        name: en["ruleTrigger.definition"],
      });
      await editor.fill(
        JSON.stringify({
          version: 1,
          condition: { kind: "regex", pattern: "^ALARM$" },
          effect: {
            kind: "action",
            actionId: sqliteAppendAction,
            params: { label: "ALARM", value: 72 },
          },
        }),
      );
      await expect(
        dialog.getByRole("button", {
          name: en["ruleTrigger.arm"],
          exact: true,
        }),
      ).toBeDisabled();
      expect(await invocations(page)).toHaveLength(0);
    },
  );

test("arms the exact session only on explicit action and shows a verified match notification", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openRule(page);
  await page.setViewportSize({ width: 440, height: 640 });
  expect(await invocations(page)).toHaveLength(0);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const example = await editor.inputValue();
  await editor.fill("{");
  await expect(editor).toHaveAccessibleDescription(en["ruleTrigger.invalid"]);
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  await expect(arm).toBeDisabled();
  const condition = { kind: "regex", pattern: "^ALARM$" };
  const effect = { kind: "notify", message: "ALARM" };
  for (const invalid of [
    { condition: { ...condition, pattern: "[" } },
    { condition: { kind: "field" } },
    { startAtBoundary: "true" },
    { effect: { ...effect, message: "  " } },
    { effect: { ...effect, actionId: "session.tx" } },
    {
      effect: {
        kind: "action",
        actionId: "session.configure",
        params: {},
        target: "other",
      },
    },
  ]) {
    await editor.fill(
      JSON.stringify({ version: 1, condition, effect, ...invalid }),
    );
    await expect(editor).toHaveAccessibleDescription(en["ruleTrigger.invalid"]);
    await expect(arm).toBeDisabled();
  }
  expect(await invocations(page)).toHaveLength(0);
  await editor.fill(example);
  await arm.click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText(
    "Rule matched and returned a notification.",
  );
  await expect(status).toContainText("Bench alert received");
  await expect(status).toContainText("[2, 8)");
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual([]);
  await expect(
    dialog.getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] }),
  ).toBeDisabled();
  await status.screenshot({ path: info.outputPath("rule-status-narrow.png") });
  await emitRuleSource(page, "43");
  await dialog
    .getByRole("button", { name: en["ruleTrigger.revealSource"] })
    .press("Enter");
  await expect(
    dialog.getByText(en["ruleTrigger.sourceUnavailable"]),
  ).toBeVisible();
  await expect(status).toContainText("Bench alert received");
  await expect(status).toContainText("[2, 8)");
  await expect(page.getByLabel("Selected source bytes")).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  const calls = await invocations(page);
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    executionMode: "independent",
    params: { startEventSeq: "1" },
  });
});

test("explains unavailable or incompatible actions and checks current effect permission before arming", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openRule(page);
  await page.setViewportSize({ width: 420, height: 540 });
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const base = { version: 1, condition: { kind: "regex", pattern: "^ALARM$" } };
  const fillAction = (actionId: string, params: object = {}) =>
    editor.fill(
      JSON.stringify({
        ...base,
        effect: { kind: "action", actionId, params },
      }),
    );
  await fillAction("workspace.save");
  await expect(editor).toHaveAccessibleDescription(
    "Action workspace.save cannot run in a serial session. Choose a session action.",
  );
  await expect(arm).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: /^(Save|Download) JSON$/ }),
  ).toBeEnabled();
  const unavailable = "example.missing." + "very-long-action-".repeat(5) + "id";
  await fillAction(unavailable);
  await expect(editor).toHaveAccessibleDescription(
    new RegExp(
      "Action " + unavailable.replaceAll(".", "\\.") + " is unavailable",
    ),
  );
  await expect(arm).toBeDisabled();
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await fillAction("session.tx");
  await expect(editor).toHaveAccessibleDescription(
    /use the serial write effect/,
  );
  await expect(arm).toBeDisabled();
  await page.evaluate(() => {
    window.workbenchFixture.configureAllowed = false;
  });
  const params = { requested: { baudRate: "19200" } };
  await fillAction("session.configure", params);
  await expect(
    dialog.getByText("session.configure", { exact: true }),
  ).toBeVisible();
  await expect(arm).toBeEnabled();
  await arm.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Permission to run session.configure in this session was denied.",
  );
  await expect(editor).toBeEnabled();
  await expect(editor).toHaveValue(
    JSON.stringify({
      ...base,
      effect: { kind: "action", actionId: "session.configure", params },
    }),
  );
  expect(await invocations(page)).toHaveLength(0);
  const preflight = await page.evaluate(() =>
    window.workbenchFixture.queryInputs.filter(
      ({ actionId, params }) =>
        actionId === "action.check" && params.actionId === "session.configure",
    ),
  );
  expect(preflight.at(-1)).toMatchObject({
    target: { kind: "session", sessionEpoch: "1" },
    params: { actionId: "session.configure", params },
  });
  await fillAction("workspace.save");
  await expect(
    dialog.getByText(/Permission to run session.configure/),
  ).toHaveCount(0);
});

test("keeps an accepted cancellation pending until the Host supplies a terminal receipt", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  const dialog = await openRule(page);
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Rule armed and waiting for a match.",
  );
  const stop = dialog.getByRole("button", { name: "Stop rule", exact: true });
  await stop.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for Host to stop",
  );
  await waitForAutomationCancellation(page, "fixture-rule");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  await expect(stop).toBeHidden();
});

test("a file protocol lease blocks both effects of a device-modifying rule", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openRule(page);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const notification = await editor.inputValue();
  await editor.clear();
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = "active";
  });
  await dialog
    .getByRole("button", { name: en["ruleTrigger.responseExample"] })
    .click();
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  await arm.click();
  await expect(
    dialog.getByText(/file protocol took exclusive control/),
  ).toBeVisible();
  expect(await invocations(page)).toHaveLength(0);
  await editor.fill(notification);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = "revoking";
  });
  await arm.click();
  await expect(
    dialog.getByText(/file protocol took exclusive control/),
  ).toBeVisible();
  expect(await invocations(page)).toHaveLength(0);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = undefined;
  });
  await arm.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Rule matched and returned a notification.",
  );
  expect(await invocations(page)).toHaveLength(1);
});

test("refuses a stale Raw cursor without submitting a rule", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openRule(page);
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorScope = "raw:old:1";
  });
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect(
    dialog.getByRole("button", { name: "Arm rule", exact: true }),
  ).toBeEnabled();
  expect(await invocations(page)).toHaveLength(0);
});

test("armed rule keeps the submitted version across a workspace switch and a discarded draft", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    workspace: { ...defaults.workspace, name: "Bench A" },
    captureTails: {
      results: {},
      workspaces: { other: { ...defaults.workspace, name: "Bench B" } },
    },
    automation: { action, state: "held" },
  });
  const dialog = await openConnectedRuleMenu(page);
  await dialog
    .getByRole("button", { name: en["ruleTrigger.responseExample"] })
    .click();
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const first = await editor.inputValue();
  const next = first.replace(
    '"responseDelayMs": 250',
    '"responseDelayMs": 750',
  );
  expect(next).not.toBe(first);
  const arm = dialog.getByRole("button", {
    name: en["ruleTrigger.arm"],
    exact: true,
  });
  await arm.click();
  const submitted = dialog.getByRole("region", {
    name: en["ruleTrigger.submitted"],
  });
  await expect(submitted).toContainText("250 ms");
  await expect(submitted).toContainText("50 4F 4E 47");
  await expect(editor).toBeHidden();
  await dialog
    .getByRole("button", { name: en["ruleTrigger.editDraft"] })
    .press("Enter");
  await expect(editor).toBeFocused();
  await editor.fill(next);
  await expect(submitted).toContainText("250 ms");
  await expect(
    dialog.getByRole("region", { name: en["ruleTrigger.preview"] }),
  ).toContainText("750 ms");
  await expect(arm).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("armed-and-next.png") });
  await page.keyboard.press("Escape");
  const prompt = page.getByRole("dialog", { name: en["lifecycle.title"] });
  await prompt.getByRole("button", { name: en["common.cancel"] }).click();
  await expect(editor).toHaveValue(next);
  await expect(submitted).toContainText("250 ms");
  await page.keyboard.press("Escape");
  await prompt.getByRole("button", { name: en["lifecycle.discard"] }).click();
  await expect(dialog).toBeHidden();
  const workspace = page.getByRole("dialog", {
    name: "Workspace",
    exact: true,
  });
  async function switchTo(name: string) {
    await page.getByRole("button", { name: "Workspace", exact: true }).click();
    await workspace
      .getByRole("combobox", { name: "Choose workspace", exact: true })
      .click();
    await page.getByRole("option", { name, exact: true }).click();
    if (await prompt.isVisible()) {
      await expect(prompt).toContainText("Workspace editor");
      await expect(prompt).not.toContainText(en["ruleTrigger.definition"]);
      await prompt
        .getByRole("button", { name: en["lifecycle.discard"] })
        .click();
    }
    await expect(
      workspace.getByRole("textbox", { name: "Workspace name", exact: true }),
    ).toHaveValue(name);
    await workspace.press("Escape");
    await expect(workspace).toBeHidden();
  }
  await switchTo("Bench B");
  await openRuleMenu(page);
  await expect(editor).toHaveValue("");
  await expect(submitted).toBeHidden();
  await expect(arm).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: en["ruleTrigger.stop"] }),
  ).toBeHidden();
  await expect(dialog).not.toContainText("750 ms");
  await dialog.screenshot({ path: info.outputPath("armed-switched.png") });
  await page.keyboard.press("Escape");
  await switchTo("Bench A");
  await selectVirtualSession(page, "Virtual serial");
  await openRuleMenu(page);
  await expect(submitted).toContainText("250 ms");
  await expect(editor).toBeHidden();
  await dialog.screenshot({ path: info.outputPath("armed-returned.png") });
  await dialog.getByRole("button", { name: en["ruleTrigger.stop"] }).click();
  await waitForAutomationCancellation(page, "fixture-rule");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(editor).toHaveValue("");
  expect(
    (await invocations(page)).map((request) => request.params.definition),
  ).toEqual([first]);
  expect(
    (await invocations(page, "operation.cancel")).map(
      (request) => request.target.id,
    ),
  ).toEqual(["fixture-rule"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("switching active rules persists across panel closes and stops only the selected task", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await seedWorkbenchFixture(page, {
    sendHistory: true,
    automation: { action, state: "held" },
  });
  const dialog = await openRule(page);
  await dialog.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  const status = dialog.getByRole("status");
  const task = dialog.getByRole("combobox", { name: "Rule task", exact: true });
  const original = "Task fixture-rule";
  const peer = "Task fixture-rule-peer";
  async function selectTask(name: string) {
    await task.click();
    await page.getByRole("option", { name, exact: true }).click();
    await expect(status.getByText(name, { exact: true })).toBeVisible();
  }
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect(status.getByText(original, { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.emitRulePeer()),
  ).toBeGreaterThan(0);
  await openRuleMenu(page);
  await expect(status.getByText(original, { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("region", { name: en["ruleTrigger.submitted"] }),
  ).toContainText("^ALARM$");
  await selectTask(peer);
  await expect(dialog.getByText(en["ruleTrigger.notRecorded"])).toBeVisible();
  await expect(dialog).not.toContainText("^ALARM$");
  await expect(task).toHaveText(peer);
  await expect(
    dialog.getByRole("textbox", { name: en["ruleTrigger.definition"] }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Stop rule", exact: true }),
  ).toHaveAccessibleDescription(peer);
  expect(
    await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("rule-selection.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openRuleMenu(page);
  await expect(status.getByText(peer, { exact: true })).toBeVisible();
  const stop = dialog.getByRole("button", { name: "Stop rule", exact: true });
  await stop.hover();
  await page.mouse.down();
  try {
    await expect(stop).toBeFocused();
    for (let step = 0; step < 12; step++) {
      await page.keyboard.press("Shift+Tab");
      if (await task.evaluate((node) => node === document.activeElement)) break;
    }
    await expect(task).toBeFocused();
    await page.keyboard.press("Enter");
    const option = page.getByRole("option", { name: original, exact: true });
    await expect(option).toBeVisible();
    await page.keyboard.press("End");
    await expect(option).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(task).toHaveText(original);
    await expect(stop).toHaveAccessibleDescription(original);
    await stop.hover();
  } finally {
    await page.mouse.up();
  }
  await expect(status).toContainText(en["ruleTrigger.stopInterrupted"]);
  await page.screenshot({
    path: info.outputPath("rule-stop-switched.png"),
    animations: "disabled",
  });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((call) => call.actionId === "operation.cancel")
        .map((call) => call.target.id),
    ),
  ).toEqual([]);
  await expect(task).toBeFocused();
  await stop.click();
  await expect(status).not.toContainText(en["ruleTrigger.stopInterrupted"]);
  await waitForAutomationCancellation(page, "fixture-rule");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((call) => call.actionId === "operation.cancel")
        .map((call) => call.target.id),
    ),
  ).toEqual(["fixture-rule"]);
  expect(await invocations(page)).toHaveLength(1);
});

test("a background match stays readable while another rule is selected", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 640 });
  await seedWorkbenchFixture(page, {
    sendHistory: true,
    watchSessionChanges: true,
    sharedSettings: { runInBackground: true },
    automation: { action, state: "held" },
  });
  const dialog = await openRule(page);
  const status = dialog.getByRole("status");
  const task = dialog.getByRole("combobox", { name: "Rule task", exact: true });
  const peer = "Task fixture-rule-peer";
  const match = "Matched · fixture-rule";
  const originalDefinition = await dialog
    .getByRole("textbox", { name: en["ruleTrigger.definition"] })
    .inputValue();
  await dialog
    .getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] })
    .click();
  await dialog.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect(status).toContainText(en["ruleTrigger.backgroundAlert.armed"]);
  expect(
    await page.evaluate(() => window.workbenchFixture.emitRulePeer()),
  ).toBeGreaterThan(0);
  await task.click();
  await page.getByRole("option", { name: peer, exact: true }).click();
  await expect(status.getByText(peer, { exact: true })).toBeVisible();
  await expect(dialog.getByText(en["ruleTrigger.notRecorded"])).toBeVisible();
  await dialog
    .getByRole("button", { name: en["ruleTrigger.viewDraft"] })
    .click();
  const local = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  await expect(local).toHaveAccessibleDescription(en["ruleTrigger.localDraft"]);
  await expect(local).toHaveJSProperty("readOnly", true);
  await expect(local).toHaveValue(originalDefinition);
  await emitRuleSource(page, "44");
  await page.evaluate(() => {
    window.workbenchFixture.backgroundRuleAlertResult = "submitted";
    window.workbenchFixture.finishRuleNotification();
  });
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
    )
    .toEqual(["Bench alert received"]);
  await expect(task).toHaveText(peer);
  await task.press("Enter");
  await page.getByRole("option", { name: match, exact: true }).press("Enter");
  const stop = dialog.getByRole("button", { name: "Stop rule", exact: true });
  await expect(stop).toHaveCount(0);
  await expect(status).toContainText("Bench alert received");
  await expect(status).toContainText("[2, 8)");
  await expect(status).toContainText(
    en["ruleTrigger.backgroundAlert.submitted"],
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(armedShortcut(page)).toHaveCount(0);
  await openRuleMenu(page);
  await expect(task).toHaveText(match);
  await expect(status).toContainText("[2, 8)");
  await expect(stop).toHaveCount(0);
  await status.scrollIntoViewIfNeeded();
  expect(
    await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Bench alert received" }),
  ).toBeHidden();
  await page.screenshot({ path: info.outputPath("rule-match.png") });
  await task.click();
  await page.getByRole("option", { name: peer, exact: true }).click();
  await expect(stop).toBeEnabled();
  await expect(status).not.toContainText("Bench alert received");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openRuleMenu(page);
  await expect(task).toHaveText(peer);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const latest = latestShortcut(page);
  await expect(latest).toBeInViewport({ ratio: 1 });
  await latest.press("Enter");
  await expect(task).toHaveText(match);
  await expect(stop).toHaveCount(0);
  await expect(status).toContainText("Bench alert received");
  await expect(status).toContainText("[2, 8)");
  await expect(status).toBeFocused();
  await expect(status).toBeInViewport();
  const reveal = dialog.getByRole("button", {
    name: en["ruleTrigger.revealSource"],
  });
  await expect(reveal).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("latest-match.png") });
  await page.keyboard.press("Escape");
  await expect(latest).toBeFocused();
  await latest.press("Enter");
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const draft = '{"version": 1}';
  await editor.fill(draft);
  await reveal.press("Enter");
  const unsaved = page.getByRole("dialog", { name: en["lifecycle.title"] });
  await unsaved.getByRole("button", { name: en["common.cancel"] }).click();
  await expect(editor).toHaveValue(draft);
  await expect(status).toContainText("Bench alert received");
  await reveal.press("Enter");
  await unsaved.getByRole("button", { name: en["lifecycle.discard"] }).click();
  await expect(dialog).toBeHidden();
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const selection = receive.getByLabel("Selected source bytes");
  await expect(selection).toContainText("[2, 8)");
  await expect(selection).toContainText("41 4C 41 52 4D 0A");
  await page.screenshot({ path: info.outputPath("matched-rx.png") });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(await invocations(page)).toHaveLength(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual(["Bench alert received"]);
  expect(await invocations(page, "operation.cancel")).toHaveLength(0);
  await publishSessionChange(page, 2, { sessionEpoch: "2" });
  await expect(latest).toHaveCount(0);
});

test("a delayed stop reply cannot block stopping a newer rule", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: {
      action,
      state: "held",
      delayFirstCancellationReply: true,
      delayAutomationCheck: 2,
    },
  });
  const dialog = await openRule(page);
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const stop = dialog.getByRole("button", { name: "Stop rule", exact: true });
  const status = dialog.getByRole("status");
  await arm.click();
  await stop.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld),
    )
    .toBe(true);
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toContainText("Host confirmed that the task stopped.");
  await arm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  try {
    await expect(status).toContainText(en["ruleTrigger.preparing"]);
    await dialog.screenshot({
      path: test.info().outputPath("second-check.png"),
    });
    await expect(status).toBeFocused();
    await expect(stop).toBeEnabled();
    await expect(status).not.toContainText("fixture-rule");
    await expect(status).not.toContainText(en["repeatSend.cancelled"]);
    expect(await invocations(page)).toHaveLength(1);
  } finally {
    await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  }
  await expect(status).toContainText("fixture-rule-2");
  await stop.click();
  await waitForAutomationCancellation(page, "fixture-rule-2");
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationCancelReply(),
  );
  await expect(status).toContainText("Waiting for Host to stop");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toContainText("Host confirmed that the task stopped.");
  expect(await invocations(page)).toHaveLength(2);
});

test("field rule checks the actual field, comparison and threshold before offering to arm", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openRule(page);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const field = {
    kind: "field",
    definition: {
      version: "1",
      byteLength: 8,
      fields: [
        {
          kind: "integer",
          id: "counter",
          byteOffset: 0,
          width: 8,
          order: "big",
        },
      ],
    },
    fieldId: "counter",
    operator: "gt",
    expected: "9007199254740993",
  };
  const fill = (condition: unknown) =>
    editor.fill(
      JSON.stringify({
        version: 1,
        startAtBoundary: true,
        condition,
        effect: { kind: "notify", message: "Counter high" },
      }),
    );
  for (const condition of [
    { kind: "field" },
    { ...field, fieldId: "other" },
    { ...field, expected: "1e42" },
    { ...field, operator: "empty" },
    { ...field, compare: "wrong" },
  ]) {
    await fill(condition);
    await expect(arm).toBeDisabled();
    await expect(editor).toHaveAccessibleDescription(en["ruleTrigger.invalid"]);
  }
  await fill(field);
  await expect(arm).toBeEnabled();
  const preview = dialog.locator("dl").filter({ hasText: "counter" });
  await expect(preview).toContainText("9007199254740993");
  await expect(preview).toContainText("Counter high");
  await page.screenshot({ path: info.outputPath("rule-field.png") });
  expect(await invocations(page)).toHaveLength(0);
});

test("rule preserves the full paste when only the prefix is valid", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  const dialog = await openRule(page);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const valid = (await editor.inputValue()).padEnd(32_768);
  await editor.fill("");
  await editor.focus();
  await page.keyboard.insertText(valid + "02");
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  await page.screenshot({ path: info.outputPath("rule-limit.png") });
  expect((await editor.inputValue()).length).toBe(valid.length + 2);
  await expect(editor).toHaveValue(valid + "02");
  await expect(editor).toHaveAccessibleDescription(/32,?768/);
  await expect(arm).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Save JSON", exact: true }),
  ).toBeDisabled();
  await editor.fill(valid);
  await expect(arm).toBeEnabled();
  expect(await invocations(page)).toHaveLength(0);
});

test("rule drops a delayed check before asking to discard the draft", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayRuleReply: "preflight" },
  });
  const dialog = await openRule(page);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const draft = await editor.inputValue();
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  await arm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("preflight");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Unfinished work" }),
  ).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBeNull();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(arm).toBeEnabled();
  await expect(editor).toHaveValue(draft);
  expect(await invocations(page)).toHaveLength(0);
  await arm.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Rule matched and returned a notification.",
  );
  expect(await invocations(page)).toHaveLength(1);
});

test("rule composition keeps candidate bytes out of the armed response", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  const dialog = await openConnectedRuleMenu(page);
  await dialog
    .getByRole("button", { name: en["ruleTrigger.responseExample"] })
    .click();
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const save = dialog.getByRole("button", { name: "Save JSON", exact: true });
  await composeDefinition(
    page,
    editor,
    save,
    "UE9ORw==",
    "QUJDRA==",
    "VGVzdA==",
  );
  const definition = await composeDefinition(
    page,
    editor,
    arm,
    "VGVzdA==",
    "QUJDRA==",
    "T0s=",
  );
  expect(await invocations(page)).toEqual([]);
  const exports = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports);
  expect(await exports()).toEqual([]);
  await expect(dialog.getByText(en["repeatSend.changed"])).toHaveCount(0);
  await dialog.screenshot({ path: info.outputPath("confirmed-rule.png") });
  await save.click();
  await expect
    .poll(exports)
    .toEqual([{ name: "serial-rule.json", content: definition }]);
  await arm.click();
  await expect(dialog.getByRole("status")).toContainText(
    en["ruleTrigger.armed"],
  );
  const calls = await invocations(page);
  expect(calls).toHaveLength(1);
  expect(JSON.parse(String(calls[0]?.params.definition))).toMatchObject({
    effect: { bytesBase64: "T0s=" },
  });
  await dialog
    .getByRole("button", { name: en["ruleTrigger.editDraft"] })
    .click();
  await editor.press("Control+Home");
  const stop = dialog.getByRole("button", { name: en["ruleTrigger.stop"] });
  await withComposition(page, async (compose) => {
    await compose("quxiao");
    await expect(save).toBeDisabled();
    await expect(stop).toBeEnabled();
    await compose("");
  });
  await expect(editor).toHaveValue(definition);
  await stop.click();
  await waitForAutomationCancellation(page, "fixture-rule");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(stop).toBeHidden();
  expect(await invocations(page)).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const input of ["pointer", "Space", "edit"] as const) {
  test(`an auto-reply press expires after a gate or draft change (${input})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 430, height: 580 });
    await seedWorkbenchFixture(page, {
      theme: "dark",
      watchSessionChanges: true,
      automation: { action, state: "held" },
    });
    const dialog = await openConnectedRuleMenu(page);
    await dialog
      .getByRole("button", { name: en["ruleTrigger.responseExample"] })
      .click();
    const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
    const draft = dialog.getByRole("textbox", {
      name: en["ruleTrigger.definition"],
    });
    const initial = await draft.inputValue();
    const definition =
      input === "edit"
        ? initial.replace('"responseDelayMs": 250', '"responseDelayMs": 251')
        : initial;
    if (input === "edit") await releaseAfterEdit(page, arm, draft, definition);
    else await releaseAfterGateChange(page, arm, input);
    await dialog.screenshot({
      path: info.outputPath("auto-reply-released.png"),
    });
    await expect(dialog.getByRole("status")).toHaveText(
      en["repeatSend.changed"],
    );
    expect(await invocations(page)).toEqual([]);
    await expect(draft).toHaveValue(definition);
    await expect(
      input === "edit" ? draft : dialog.locator('[id$="-destination"]'),
    ).toBeFocused();
    await expect(arm).toBeEnabled();
    await arm.press("Enter");
    await expect(dialog.getByRole("status")).toContainText(
      en["ruleTrigger.armed"],
    );
    expect(await invocations(page)).toHaveLength(1);
    expect(
      JSON.parse(String((await invocations(page))[0]?.params.definition)),
    ).toMatchObject({
      effect: { responseDelayMs: input === "edit" ? 251 : 250 },
    });
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("rule blocks pending configuration and still stops an admitted auto-reply in read-only", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 430, height: 580 });
  await seedWorkbenchFixture(page, {
    theme: "dark",
    watchSessionChanges: true,
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
    automation: { action, state: "held" },
  });
  const dialog = await openConnectedRuleMenu(page, "Virtual serial · device");
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  await editor.fill("");
  await dialog
    .getByRole("button", { name: en["ruleTrigger.responseExample"] })
    .click();
  const draft = await editor.inputValue();
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  await arm.focus();
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });

  const destination = dialog.getByText(
    "Destination Virtual serial · device · session generation 1",
    { exact: true },
  );
  await expect(destination).toBeInViewport({ ratio: 1, timeout: 2000 });
  await expect(arm).toBeDisabled();
  await expect(
    dialog.getByText("Connection parameters need confirmation"),
  ).toBeVisible();
  await expect(arm).toHaveAccessibleDescription(
    /Virtual serial · device.*Connection parameters need confirmation/,
  );
  await expect(dialog.getByText(en["repeatSend.changed"])).toHaveCount(0);
  await expect(dialog.locator('[id$="-destination"]')).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("rule-restricted.png") });
  await editor.focus();
  await publishSessionChange(page, 3);
  await expect(editor).toBeFocused();
  await expect(dialog.getByText(en["repeatSend.changed"])).toHaveCount(0);
  await expect(arm).toHaveAccessibleDescription(
    "Destination Virtual serial · device · session generation 1",
  );
  await arm.click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText(en["ruleTrigger.armed"]);
  await page.evaluate(() => window.workbenchFixture.emitRuleOperation(true));
  await expect(status).toContainText(en["ruleTrigger.matched"]);
  await publishSessionChange(page, 4, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  const stop = dialog.getByRole("button", { name: "Stop rule", exact: true });
  await expect(destination).toBeInViewport({ ratio: 1 });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(status).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("rule-running.png") });
  await page.setViewportSize({ width: 375, height: 420 });
  await dialog
    .getByRole("button", { name: en["ruleTrigger.viewDraft"] })
    .click();
  await editor.focus();
  await editor.press("Control+End");
  await expect(destination).toBeInViewport({ ratio: 1 });
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("rule-short.png") });
  expect((await invocations(page))[0]?.target).toMatchObject({
    sessionId: "session",
    sessionEpoch: "1",
  });
  await stop.press("Enter");
  await waitForAutomationCancellation(page, "fixture-rule");
  await expect(status).toContainText("Waiting for Host to stop");
  await expect(status).toBeFocused();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toContainText("Host confirmed that the task stopped.");
  await expect(arm).toBeDisabled();
  await expect(editor).toHaveValue(draft);
  expect(await invocations(page)).toHaveLength(1);
});

test("stopping while the rule permission check is held prevents dispatch", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayRuleReply: "preflight" },
  });
  const dialog = await openRule(page);
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  await arm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("preflight");
  await dialog.getByRole("button", { name: "Stop rule", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Rule preparation stopped before dispatch.",
  );
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBeNull();
  expect(await invocations(page)).toHaveLength(0);
  await arm.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Rule matched and returned a notification.",
  );
  expect(await invocations(page)).toHaveLength(1);
});

test("a stop during admission waits for and cancels only the returned operation", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: { action, state: "held", delayRuleReply: "admission" },
  });
  const dialog = await openRule(page);
  const status = dialog.getByRole("status");
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("admission");
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Stop rule", exact: true }).click();
  await expect(status).toContainText(
    "Stop requested. Waiting for the Host operation receipt",
  );
  const cancellationRequests = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((call) => call.actionId === "operation.cancel")
        .map((call) => call.target.id),
    );
  expect(await cancellationRequests()).toEqual([]);
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  await expect.poll(cancellationRequests).toEqual(["fixture-rule"]);
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toContainText("Host confirmed that the task stopped.");
});

test("returning to settings does not revive a pending notification self-check", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  const probe = await mockNotifications(page, "delayed");
  await page.goto("./#/settings?focus=notifications");
  const row = page.locator("#settings-notifications");
  const send = row.getByRole("button", {
    name: en["desktop.testNotification"],
    exact: true,
  });
  const success = page.getByText(en["desktop.notificationRequested"], {
    exact: true,
  });
  await expect(row).toBeFocused();
  await send.press("Enter");
  await expect.poll(probe).toEqual({ requests: 1, sent: [] });
  const pending = row.getByRole("button", {
    name: en["desktop.notificationPending"],
    exact: true,
  });
  await expect(pending).toBeFocused();
  await expect(pending).toBeDisabled();
  await expect(page.getByTestId("open-secondary-window")).toBeEnabled();
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expect(
    page.getByRole("button", { name: "Open Virtual serial", exact: true }),
  ).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#/settings?focus=notifications";
  });
  await expect(row).toBeFocused();
  await expect(send).toBeEnabled();
  await page.evaluate(() => {
    window.dispatchEvent(new Event("grant-test-notification"));
    return new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  });
  expect(await probe()).toEqual({ requests: 1, sent: [] });
  await expect(success).toHaveCount(0);

  await send.press("Enter");
  await expect(success).toBeVisible();
  expect(await probe()).toEqual({
    requests: 1,
    sent: [
      {
        title: en["shell.title"],
        body: en["desktop.testNotificationBody"],
        sound: "Default",
      },
    ],
  });
});

for (const { language, granted, runInBackground, width } of [
  { language: "zh", granted: true, runInBackground: false, width: 390 },
  { language: "en", granted: false, runInBackground: true, width: 1240 },
] as const) {
  test(`desktop notification self-check respects permission and background mode (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({ width, height: 780 });
    await seedWorkbenchFixture(page, {
      language,
      sharedSettings: { runInBackground },
    });
    const probe = await mockNotifications(page, granted);
    await page.goto("./#/settings?focus=notifications");
    const row = page.locator("#settings-notifications");
    const background = page.getByRole("switch", {
      name: t["desktop.background"],
      exact: true,
    });
    const send = row.getByRole("button", {
      name: t["desktop.testNotification"],
      exact: true,
    });
    await expect(row).toBeFocused();
    await expect(background).toBeChecked({ checked: runInBackground });
    await page.keyboard.press("Tab");
    await expect(page.getByRole("tooltip")).toContainText(
      t["desktop.notificationsDescription"],
    );
    await page.keyboard.press("Tab");
    await expect(send).toBeFocused();
    await expect(send).toBeInViewport({ ratio: 1 });
    expect(await probe()).toEqual({ requests: 0, sent: [] });
    if (language === "zh") {
      await page.screenshot({
        path: info.outputPath("notifications-zh-390.png"),
      });
    }
    await page.keyboard.press("Enter");
    await expect(
      page.getByText(
        granted
          ? t["desktop.notificationRequested"]
          : t["desktop.notificationDenied"],
        { exact: true },
      ),
    ).toBeVisible();
    expect(await probe()).toEqual({
      requests: granted ? 0 : 1,
      sent: granted
        ? [
            {
              title: t["shell.title"],
              body: t["desktop.testNotificationBody"],
              sound: "Default",
            },
          ]
        : [],
    });
    await expect(background).toBeChecked({ checked: runInBackground });
    await expect(send).toBeFocused();
  });
}

test("turning off background mode from settings keeps the local result and skips the tray request", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sharedSettings: { runInBackground: true },
    automation: { action, state: "held" },
  });
  const dialog = await openRule(page);
  await dialog
    .getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] })
    .click();
  await dialog.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    en["ruleTrigger.backgroundAlert.armed"],
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => {
    location.hash = "#/settings?section=desktop";
  });
  const background = page.getByRole("switch", {
    name: en["desktop.background"],
    exact: true,
  });
  await expect(background).toBeChecked();
  await background.click();
  await expect(background).not.toBeChecked();
  await page.evaluate(() => window.workbenchFixture.finishRuleNotification());
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Bench alert received" }),
  ).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#/";
  });
  const reopened = await openRuleMenu(page);
  await expect(reopened.getByRole("status")).toContainText("[2, 8)");
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual([]);
  await expect(reopened.getByRole("status")).toContainText(
    en["ruleTrigger.backgroundAlert.backgroundDisabled"],
  );
});

test("an armed rule notifies after closing the panel and restores its verified result", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  const dialog = await openRule(page);
  await dialog.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Rule armed and waiting for a match.",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(armedShortcut(page)).toHaveCount(0);
  const latest = latestShortcut(page);
  await expect(latest).toHaveCount(0);
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(
    page.getByRole("button", { name: "Workspace menu", exact: true }),
  ).toBeHidden();
  await page.evaluate(() => window.workbenchFixture.finishRuleNotification());
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Bench alert received" }),
  ).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#/";
  });
  const reopened = await openRuleMenu(page);
  await expect(reopened.getByRole("status")).toContainText("[2, 8)");
  await page.keyboard.press("Escape");
  await expect(reopened).toBeHidden();
  await latest.press("Enter");
  await expect(dialog.getByRole("status")).toContainText(
    "Rule matched and returned a notification.",
  );
  await expect(dialog.getByRole("status")).toContainText("[2, 8)");
  expect(await invocations(page)).toHaveLength(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual([]);
});

test("tray permission applies to one accepted rule in an open panel", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sharedSettings: { runInBackground: true },
    automation: { action, state: "held" },
  });
  const dialog = await openRule(page);
  const toggle = dialog.getByRole("switch", {
    name: en["ruleTrigger.backgroundAlert"],
  });
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const status = dialog.getByRole("status");
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const original = await editor.inputValue();
  await toggle.click();
  await editor.clear();
  await editor.fill(original);
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  for (const task of ["fixture-rule", "fixture-rule-2"]) {
    await arm.click();
    await expect(status).toContainText("Task " + task);
    await page.evaluate(() => window.workbenchFixture.finishRuleNotification());
    await expect(status).toContainText(
      "Rule matched and returned a notification.",
    );
    await expect(arm).toBeEnabled();
    await expect(toggle).not.toBeChecked();
    expect(
      await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
    ).toEqual(["Bench alert received"]);
  }
});

test("muting an armed tray alert from the keyboard keeps the rule and its local match", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 550 });
  await seedWorkbenchFixture(page, {
    sharedSettings: { runInBackground: true },
    automation: { action, state: "held" },
  });
  const dialog = await openRule(page);
  const status = dialog.getByRole("status");
  const mute = dialog.getByRole("button", {
    name: en["ruleTrigger.muteAlert"],
    exact: true,
  });
  await dialog
    .getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] })
    .press("Space");
  await dialog
    .getByRole("button", { name: "Save JSON", exact: true })
    .press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await expect(mute).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Arm rule", exact: true })
    .press("Enter");
  await expect(status).toContainText(en["ruleTrigger.backgroundAlert.armed"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const shortcut = armedShortcut(page);
  await expect(shortcut).toBeInViewport({ ratio: 1 });
  await expect(latestShortcut(page)).toHaveCount(0);
  await expect(shortcut).toBeEnabled();
  await shortcut.press("Enter");
  await expect(
    status.getByText("Task fixture-rule", { exact: true }),
  ).toBeVisible();
  await expect(status).toContainText(en["ruleTrigger.backgroundAlert.armed"]);
  await expect(mute).toBeEnabled();
  await mute.press("Enter");
  await expect(status).toBeFocused();
  await expect(status).toContainText(en["ruleTrigger.backgroundAlert.muted"]);
  await expect(mute).toHaveCount(0);
  await expect(status).toBeInViewport();
  await page.screenshot({ path: info.outputPath("tray-alert-muted.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(shortcut).toHaveCount(0);
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toHaveAccessibleDescription("Connected");
  await openRuleMenu(page);
  await expect(status).toContainText(en["ruleTrigger.backgroundAlert.muted"]);
  await expect(mute).toHaveCount(0);
  await page.evaluate(() => window.workbenchFixture.finishRuleNotification());
  await expect(status).toContainText(
    "Rule matched and returned a notification.",
  );
  await expect(status).toContainText("[2, 8)");
  expect(await invocations(page)).toHaveLength(1);
  expect(await invocations(page, "operation.cancel")).toHaveLength(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual([]);
});

for (const scenario of [
  "recheck",
  "quick-match",
  "quick-recheck",
  "quick-change",
  "activate",
  "closing",
  "editing",
  "preprocessing",
  "expired",
  "late-edit",
  "late-edit-blur",
  "late-tab-switch",
  "late-tab-click",
  "restore-failed",
  "late-epoch",
]) {
  const interrupted = scenario === "recheck" || scenario === "quick-recheck";
  const quick = scenario.startsWith("quick-");
  test(`background rule on another session keeps focus until requested (${scenario})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1240, height: 710 });
    await seedWorkbenchFixture(page, {
      sharedSettings: { runInBackground: true },
      automation: { action, state: "held" },
      watchSessionChanges: true,
      secondDevice: {
        deviceId: "peer-device",
        hostId: "workbench-gui-host",
        systemName: "Peer serial",
        fingerprint: { transport: "virtual", evidence: "unreliable" },
        capabilities: session().capabilities,
      },
    });
    const dialog = await openRule(page);
    await dialog
      .getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] })
      .click();
    await dialog
      .getByRole("button", { name: "Save JSON", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.savedTextExports.length),
      )
      .toBe(1);
    await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
    await expect(dialog.getByRole("status")).toContainText(
      en["ruleTrigger.backgroundAlert.armed"],
    );
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const original = page.getByRole("tab", {
      name: "Virtual serial",
      exact: true,
    });
    const peer = page.getByRole("tab", { name: "Peer serial", exact: true });
    await page
      .getByRole("combobox", { name: "Choose device", exact: true })
      .click();
    await page.getByRole("option", { name: "Peer serial" }).click();
    await page
      .getByRole("button", { name: "Open Peer serial", exact: true })
      .click();
    await expect(peer).toHaveAttribute("aria-selected", "true");
    const draft = page.getByRole("textbox", { name: "Send draft" });
    await draft.fill("DO NOT SEND");
    await expect(original).toHaveAccessibleDescription(/Tray alert pending/);
    const palette = page.getByRole("dialog", { name: "Quick actions" });
    const search = palette.getByRole("combobox");
    const ruleAction = (label: string) =>
      palette.getByRole("option", {
        name: "Virtual serial · " + label,
        exact: true,
      });
    if (quick) {
      await page.keyboard.press("Control+k");
      await search.fill("Virtual serial");
      await expect(ruleAction(en["ruleTrigger.armedShortcut"])).toBeVisible();
      await expect(ruleAction(en["ruleTrigger.latestShortcut"])).toHaveCount(0);
      await expect(ruleAction(en["ruleTrigger.armedShortcut"])).toHaveAttribute(
        "aria-selected",
        "true",
      );
      if (scenario !== "quick-change") {
        await page.keyboard.press("Escape");
        await expect(draft).toBeFocused();
      }
    }
    await page.evaluate((fail) => {
      const fixture = window.workbenchFixture;
      fixture.automationReadFailures = fail ? 1 : 0;
      fixture.backgroundRuleAlertResult = "submitted";
      fixture.finishRuleNotification();
    }, interrupted);
    if (scenario === "quick-change") {
      await expect(ruleAction(en["ruleTrigger.armedShortcut"])).toHaveCount(0);
      const replacement = ruleAction(en["ruleTrigger.latestShortcut"]);
      await expect(replacement).toBeVisible();
      await expect(search).toHaveAccessibleDescription(
        en["commands.selectionChanged"],
      );
      await page.screenshot({ path: info.outputPath("quick-rule-change.png") });
      await search.press("Enter");
      await expect(palette).toBeVisible();
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("Virtual serial");
      await search.press("ArrowDown");
      await expect(replacement).toHaveAttribute("aria-selected", "true");
      await expect(palette.getByRole("status")).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(draft).toBeFocused();
      await expect(peer).toHaveAttribute("aria-selected", "true");
      await expect(dialog).toBeHidden();
    }
    const label = interrupted
      ? "Tray alert needs recheck"
      : "Notification rule matched";
    await expect(original).toHaveAccessibleDescription(new RegExp(label));
    await expect(original).toHaveAttribute("title", new RegExp(label));
    await expect(peer).not.toHaveAccessibleDescription(
      /Tray alert|Notification rule/,
    );
    await expect(original.locator("[data-rule-status]")).toHaveAttribute(
      "data-rule-status",
      interrupted ? "interrupted" : "matched",
    );
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("DO NOT SEND");
    await expect(armedShortcut(page)).toHaveCount(0);
    await expect(latestShortcut(page)).toHaveCount(0);
    const alerts = () =>
      page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts);
    await expect
      .poll(alerts)
      .toEqual(interrupted ? [] : ["Bench alert received"]);
    await page.screenshot({ path: info.outputPath("rule-tabs.png") });
    const activate = () =>
      page.evaluate(() => window.workbenchFixture.activateRuleAlert());
    const expectedDraft =
      scenario === "late-edit-blur" ? "EDIT DURING RESTORE" : "DO NOT SEND";
    const focusCount = () =>
      page.evaluate(() => window.workbenchFixture.ruleWindowFocus);
    if (scenario === "closing") {
      await original.click();
      await expect(original).toHaveAttribute("aria-selected", "true");
      const finishClose = await holdSessionClose(page);
      await peer.click();
      await expect(peer).toHaveAttribute("aria-selected", "true");
      await peer.focus();
      const connections = () =>
        page.evaluate(() => window.workbenchFixture.connectCalls);
      const opens = await connections();
      await activate();
      await expect.poll(focusCount).toBe(1);
      await expect(
        page.getByText(en["ruleTrigger.returnBlocked"]).first(),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(peer).toBeFocused();
      await expect(draft).toHaveValue(expectedDraft);
      await finishClose();
      await expect(peer).toHaveAttribute("aria-selected", "true");
      await expect(draft).toHaveValue(expectedDraft);
      expect(await connections()).toEqual(opens);
      expect(await invocations(page, "session.close")).toHaveLength(1);
      expect(await invocations(page)).toHaveLength(1);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
      return;
    }
    if (
      scenario === "late-edit" ||
      scenario === "late-edit-blur" ||
      scenario === "late-tab-switch" ||
      scenario === "late-tab-click" ||
      scenario === "restore-failed" ||
      scenario === "late-epoch"
    ) {
      await peer.focus();
      await page.evaluate((fail) => {
        const fixture = window.workbenchFixture;
        fixture.restoreRuleFocus = async () => {
          if (fail)
            throw {
              code: "CONFLICT",
              message: "A lifecycle operation is already running",
              retryable: false,
            };
          await new Promise<void>((resolve) => {
            fixture.releaseRuleFocus = resolve;
          });
        };
      }, scenario === "restore-failed");
      await activate();
      await expect.poll(focusCount).toBe(1);
      if (scenario !== "restore-failed") {
        if (scenario === "late-epoch") {
          await publishSessionChange(page, 2, { sessionEpoch: "2" });
          await expect(original).toHaveAccessibleDescription("Connected");
        } else if (scenario === "late-edit-blur") {
          await draft.fill(expectedDraft);
          await peer.focus();
        } else if (scenario === "late-tab-click") {
          await original.click();
          await expect(original).toHaveAttribute("aria-selected", "true");
          await peer.click();
          await expect(peer).toHaveAttribute("aria-selected", "true");
        } else if (scenario === "late-tab-switch") {
          await peer.press("ArrowLeft");
          await expect(original).toHaveAttribute("aria-selected", "true");
          await original.press("ArrowRight");
          await expect(peer).toHaveAttribute("aria-selected", "true");
        } else {
          await draft.focus();
        }
        await page.evaluate(() => window.workbenchFixture.releaseRuleFocus!());
      }
      await expect(
        page
          .getByText(
            scenario === "restore-failed"
              ? en["ruleTrigger.returnFailed"]
              : scenario === "late-epoch"
                ? en["ruleTrigger.returnExpired"]
                : en["ruleTrigger.returnBlocked"],
          )
          .first(),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(peer).toHaveAttribute("aria-selected", "true");
      await expect(draft).toHaveValue(expectedDraft);
      if (scenario === "late-edit") await expect(draft).toBeFocused();
      if (scenario === "restore-failed") await expect(peer).toBeFocused();
      await activate();
      expect(await focusCount()).toBe(1);
      if (scenario === "late-epoch") {
        await expect(original.locator("[data-rule-status]")).toHaveCount(0);
        expect(await invocations(page)).toHaveLength(1);
        expect(await invocations(page, "operation.cancel")).toHaveLength(0);
        expect(
          await page.evaluate(() => window.workbenchFixture.sentBytes),
        ).toEqual([]);
        return;
      }
    }
    if (scenario === "editing" || scenario === "preprocessing") {
      const panel = page.getByRole("dialog", { name: "Send preprocessing" });
      const restore = panel.getByRole("button", {
        name: en["workbench.preprocessRestoreDefinition"],
      });
      const definition = panel.getByRole("textbox", {
        name: "Step definition",
      });
      let steps: string | undefined;
      if (scenario === "preprocessing") {
        await page.getByRole("button", { name: "Send preprocessing" }).click();
        await panel
          .getByRole("switch", { name: "Enable preprocessing" })
          .click();
        await panel
          .getByRole("button", { name: en["workbench.preprocessExample"] })
          .click();
        await expect(restore).toBeFocused();
        steps = await definition.inputValue();
        expect(steps).not.toBe("");
      }
      await activate();
      await expect.poll(focusCount).toBe(1);
      await expect(
        page.getByText(en["ruleTrigger.returnBlocked"]).first(),
      ).toBeVisible();
      await expect(dialog).toBeHidden();
      await expect(peer).toHaveAttribute("aria-selected", "true");
      if (steps !== undefined) {
        await expect(restore).toBeFocused();
        await expect(definition).toHaveValue(steps);
        await page.keyboard.press("Escape");
        await expect(panel).toBeHidden();
      } else await expect(draft).toBeFocused();
    }
    if (quick) {
      const action = interrupted
        ? en["ruleTrigger.interruptedShortcut"]
        : en["ruleTrigger.latestShortcut"];
      await page.keyboard.press("Control+k");
      await search.fill("Virtual serial · " + action);
      await expect(ruleAction(action)).toHaveAttribute("aria-selected", "true");
      await page.screenshot({ path: info.outputPath("quick-rule.png") });
      await page.keyboard.press("Enter");
      await expect(palette).toBeHidden();
      await expect(dialog.getByRole("status")).toContainText(
        "Task fixture-rule",
      );
      await expect(dialog.getByRole("status")).toContainText("[2, 8)");
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(original).toHaveAttribute("aria-selected", "true");
      await expect(original).toBeFocused();
      expect(await focusCount()).toBe(0);
    } else if (scenario === "activate") {
      await peer.focus();
      await activate();
      await expect.poll(focusCount).toBe(1);
      await expect(dialog.getByRole("status")).toContainText(
        "Task fixture-rule",
      );
      await expect(dialog.getByRole("status")).toContainText("[2, 8)");
      await page.screenshot({ path: info.outputPath("rule-return.png") });
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(original).toHaveAttribute("aria-selected", "true");
      await expect(original).toBeFocused();
      await activate();
      await expect(dialog).toBeHidden();
      expect(await focusCount()).toBe(1);
    } else {
      await peer.press("ArrowLeft");
    }
    await expect(original).toHaveAttribute("aria-selected", "true");
    if (quick) {
      await expect(
        page.getByRole("button", {
          name: en["ruleTrigger.interruptedShortcut"],
        }),
      ).toHaveCount(0);
    }
    const shortcut =
      scenario === "recheck"
        ? page.getByRole("button", {
            name: en["ruleTrigger.interruptedShortcut"],
          })
        : latestShortcut(page);
    await shortcut.press("Enter");
    await expect(dialog.getByRole("status")).toContainText("[2, 8)");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect.poll(alerts).toEqual(["Bench alert received"]);
    await expect(original).toHaveAccessibleDescription(
      /Notification rule matched/,
    );
    if (scenario === "quick-match") {
      await latestShortcut(page).press("Enter");
      await expect(dialog.getByRole("status")).toContainText("[2, 8)");
    } else if (quick) {
      await page.keyboard.press("Control+k");
      await search.fill(en["ruleTrigger.latestShortcut"]);
      await expect(ruleAction(en["ruleTrigger.latestShortcut"])).toBeVisible();
    }
    await publishSessionChange(page, 2, { sessionEpoch: "2" });
    if (scenario === "quick-match") {
      await expect(
        dialog.getByText(en["ruleTrigger.returnExpired"]),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    } else if (quick) {
      await expect(ruleAction(en["ruleTrigger.latestShortcut"])).toHaveCount(0);
      await page.keyboard.press("Escape");
      await expect(palette).toBeHidden();
      await expect(dialog).toBeHidden();
    }
    await expect(original).toHaveAccessibleDescription("Connected");
    await expect(original.locator("[data-rule-status]")).toHaveCount(0);
    if (scenario === "expired") {
      await activate();
      await expect(dialog).toBeHidden();
      expect(await focusCount()).toBe(0);
    }
    await peer.click();
    await expect(draft).toHaveValue(expectedDraft);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    expect(await invocations(page)).toHaveLength(1);
    expect(await invocations(page, "operation.cancel")).toHaveLength(0);
  });
}

test("rechecks a missed tray alert result after a busy file read without arming again", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 550 });
  await seedWorkbenchFixture(page, {
    sharedSettings: { runInBackground: true },
    automation: { action, state: "held" },
  });
  const dialog = await openRule(page);
  await dialog
    .getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] })
    .click();
  await dialog.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText(en["ruleTrigger.backgroundAlert.armed"]);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(armedShortcut(page)).toBeVisible();
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.automationReadFailures = 1;
    fixture.backgroundRuleAlertResult = "submitted";
    fixture.finishRuleNotification();
  });
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationReadFailures),
    )
    .toBe(0);
  await expect(armedShortcut(page)).toHaveCount(0);
  await expect(latestShortcut(page)).toHaveCount(0);
  const alerts = () =>
    page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts);
  expect(await alerts()).toEqual([]);
  const retry = page.getByRole("button", {
    name: en["ruleTrigger.interruptedShortcut"],
    exact: true,
  });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: info.outputPath("interrupted-tray-alert.png"),
  });
  await page.evaluate(() => {
    window.workbenchFixture.automationReadFailures = 1;
  });
  await retry.press("Enter");
  await expect(status).toContainText("Task fixture-rule");
  await expect(status).toContainText(en["ruleTrigger.interruptedAlert"]);
  await expect(status).not.toContainText(
    en["ruleTrigger.backgroundAlert.armed"],
  );
  expect(await alerts()).toEqual([]);
  await dialog
    .getByRole("button", { name: en["commandSequence.retryObservation"] })
    .press("Enter");
  await expect(status).toContainText("[2, 8)");
  await expect(status).toContainText(
    en["ruleTrigger.backgroundAlert.submitted"],
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(retry).toHaveCount(0);
  await latestShortcut(page).press("Enter");
  await expect(status).toContainText("Bench alert received");
  expect(await alerts()).toEqual(["Bench alert received"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(await invocations(page)).toHaveLength(1);
  expect(await invocations(page, "operation.cancel")).toHaveLength(0);
});

for (const viewport of [
  { width: 420, height: 550, submitted: true },
  { width: 1240, height: 760, submitted: false },
]) {
  test(`tray alert requests the native action once after the rule panel is closed at ${viewport.width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await seedWorkbenchFixture(page, {
      sharedSettings: { runInBackground: true },
      automation: { action, state: "held" },
    });
    const probe = await mockNotifications(page, "delayed");
    const dialog = await openRule(page);
    const alertSwitch = dialog.getByRole("switch", {
      name: en["ruleTrigger.backgroundAlert"],
    });
    await expect(alertSwitch).toBeEnabled();
    await expect(alertSwitch).not.toBeChecked();
    await alertSwitch.press("Space");
    await expect(alertSwitch).toBeFocused();
    await expect(alertSwitch).toBeChecked();
    await dialog
      .getByRole("button", { name: "Save JSON", exact: true })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.savedTextExports.length),
      )
      .toBe(1);
    await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
    const status = dialog.getByRole("status");
    await expect(status).toContainText(en["ruleTrigger.backgroundAlert.armed"]);
    await expect(alertSwitch).toBeHidden();
    await expect(
      dialog.getByRole("button", { name: en["ruleTrigger.muteAlert"] }),
    ).toBeEnabled();
    await status.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: info.outputPath(`tray-alert-${viewport.width}.png`),
    });
    const alerts = () =>
      page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts);
    expect(await alerts()).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    const shortcut = armedShortcut(page);
    await expect(shortcut).toBeInViewport({ ratio: 1 });
    await expect(shortcut).toBeEnabled();
    await page.screenshot({
      path: info.outputPath(`armed-shortcut-${viewport.width}.png`),
    });
    expect(await alerts()).toEqual([]);
    await page.evaluate((submitted) => {
      window.workbenchFixture.backgroundRuleAlertResult = submitted
        ? "submitted"
        : "permissionRequired";
      window.workbenchFixture.holdBackgroundRuleAlert = submitted;
      window.workbenchFixture.finishRuleNotification();
    }, viewport.submitted);
    await expect.poll(alerts).toEqual(["Bench alert received"]);
    await expect(shortcut).toHaveCount(0);
    const reopened = await openRuleMenu(page);
    const reopenedStatus = reopened.getByRole("status");
    await expect(reopenedStatus).toContainText(
      "Rule matched and returned a notification.",
    );
    await expect(reopenedStatus).toContainText("[2, 8)");
    if (viewport.submitted) {
      await expect(reopenedStatus).toContainText(
        en["ruleTrigger.backgroundAlert.requesting"],
      );
      await expect(
        reopened.getByRole("button", { name: en["ruleTrigger.muteAlert"] }),
      ).toHaveCount(0);
      await reopened
        .getByRole("button", { name: "Load example", exact: true })
        .click();
      await expect(
        reopened.getByRole("button", { name: "Arm rule", exact: true }),
      ).toBeEnabled();
      await page.evaluate(() =>
        window.workbenchFixture.releaseBackgroundRuleAlert(),
      );
    }
    await expect(reopenedStatus).toContainText(
      en[
        `ruleTrigger.backgroundAlert.${viewport.submitted ? "submitted" : "permissionRequired"}`
      ],
    );
    const testNotification = reopened.getByRole("button", {
      name: en["desktop.testNotification"],
      exact: true,
    });
    expect(await probe()).toEqual({ requests: 0, sent: [] });
    if (viewport.submitted) {
      await expect(testNotification).toHaveCount(0);
    } else {
      await testNotification.press("Enter");
      await expect.poll(probe).toEqual({ requests: 1, sent: [] });
      await expect(
        reopened.getByRole("button", {
          name: en["desktop.notificationPending"],
        }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(reopened).toBeHidden();
      await page.evaluate(() =>
        window.dispatchEvent(new Event("grant-test-notification")),
      );
      await openRuleMenu(page);
      await expect(testNotification).toBeEnabled();
      expect(await probe()).toEqual({ requests: 1, sent: [] });
      await testNotification.press("Space");
      await expect.poll(probe).toEqual({
        requests: 1,
        sent: [
          {
            title: en["shell.title"],
            body: en["desktop.testNotificationBody"],
            sound: "Default",
          },
        ],
      });
      await expect(testNotification).toBeFocused();
      await expect(reopenedStatus).toContainText("[2, 8)");
      await reopened.screenshot({
        path: info.outputPath("notification-retry.png"),
      });
    }
    expect(await invocations(page)).toHaveLength(1);
    expect(await invocations(page, "operation.cancel")).toHaveLength(0);
    expect(await alerts()).toEqual(["Bench alert received"]);
  });
}

test("a late admission receipt preserves the verified result already seen in the operation stream", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sendHistory: true,
    sharedSettings: { runInBackground: true },
    automation: { action, state: "held", delayRuleReply: "admission" },
  });
  const dialog = await openRule(page);
  await dialog
    .getByRole("switch", { name: en["ruleTrigger.backgroundAlert"] })
    .click();
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const status = dialog.getByRole("status");
  await arm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("admission");
  expect(
    await page.evaluate(() => window.workbenchFixture.emitRuleOperation()),
  ).toBe(1);
  await expect(status).toContainText("Task fixture-rule");
  await page.evaluate(() => window.workbenchFixture.finishRuleNotification());
  await expect(status).toContainText(
    "Rule matched and returned a notification.",
  );
  await expect(status).toContainText(en["ruleTrigger.submitting"]);
  await dialog.screenshot({ path: test.info().outputPath("early-result.png") });
  const alerts = () =>
    page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts);
  expect(await alerts()).toEqual([]);
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  await expect(arm).toBeEnabled();
  await expect(status).not.toContainText(en["ruleTrigger.submitting"]);
  await expect(status).toContainText("[2, 8)");
  await expect(status).toContainText(
    en["ruleTrigger.backgroundAlert.windowVisible"],
  );
  expect(await alerts()).toEqual(["Bench alert received"]);
});

test("closing the panel during cancellation authorization preserves the explicit stop", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "held", delayRuleReply: "cancelCheck" },
  });
  const dialog = await openRule(page);
  await dialog.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await dialog.getByRole("button", { name: "Arm rule", exact: true }).click();
  await dialog.getByRole("button", { name: "Stop rule", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("cancelCheck");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  await waitForAutomationCancellation(page, "fixture-rule");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  const reopened = await openRuleMenu(page);
  await expect(reopened.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
});

test("long auto-reply bytes scroll by keyboard before the action buttons on a short screen", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 410 });
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  const dialog = await openRule(page);
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  const request = Array(256).fill("41").join(" ");
  const response = Buffer.alloc(256, 0x5a);
  await editor.fill(
    JSON.stringify({
      version: 1,
      startAtBoundary: true,
      condition: { kind: "hex", hex: request },
      effect: {
        kind: "send",
        bytesBase64: response.toString("base64"),
        responseDelayMs: 10000,
      },
    }),
  );
  const preview = dialog
    .locator("dl")
    .filter({ hasText: en["ruleTrigger.responseDelay"] });
  await expect(preview).toContainText(request);
  await expect(preview).toContainText(Array(256).fill("5A").join(" "));
  await expect(preview).toContainText("10000 ms");
  await editor.press("Tab");
  await expect(preview).toBeFocused();
  expect(
    await preview.evaluate(
      (el) =>
        el.scrollHeight > el.clientHeight &&
        el.scrollWidth <= el.clientWidth + 1,
    ),
  ).toBe(true);
  await page.keyboard.press("End");
  await expect
    .poll(() =>
      preview.evaluate(
        (el) => el.scrollHeight - el.scrollTop - el.clientHeight,
      ),
    )
    .toBeLessThan(2);
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Save JSON" })).toBeFocused();
  await page.keyboard.press("Tab");
  const arm = dialog.getByRole("button", {
    name: en["ruleTrigger.arm"],
    exact: true,
  });
  await expect(arm).toBeFocused();
  await expect(arm).toBeInViewport({ ratio: 0.95 });
  await page.screenshot({ path: info.outputPath("rule-long-keyboard.png") });
  expect(await invocations(page)).toHaveLength(0);
});

test("auto-reply preview exposes the exact request, response, and delay before arming", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  const dialog = await openConnectedRuleMenu(page);
  const example = dialog.getByRole("button", {
    name: en["ruleTrigger.responseExample"],
    exact: true,
  });
  await example.press("Enter");
  const editor = dialog.getByRole("textbox", {
    name: en["ruleTrigger.definition"],
  });
  await expect(editor).toBeFocused();
  const original = await editor.inputValue();
  await expect(
    dialog.locator(".workbench-json-ink [data-token=boolean]"),
  ).toHaveText("true");
  const arm = dialog.getByRole("button", { name: "Arm rule", exact: true });
  const preview = dialog
    .locator("dl")
    .filter({ hasText: en["ruleTrigger.responseDelay"] });
  await expect(preview).toContainText("50 49 4E 47");
  await expect(preview).toContainText("50 4F 4E 47");
  await expect(preview).toContainText("250 ms");
  await expect(
    dialog.getByText(en["ruleTrigger.hexBoundary"], { exact: true }),
  ).toBeVisible();
  await expect(example).toHaveCount(0);
  await editor.fill("");
  await expect(example).toBeEnabled();
  await example.press("Enter");
  await expect(editor).toHaveValue(original);
  expect(await invocations(page)).toHaveLength(0);

  await page.setViewportSize({ width: 1240, height: 760 });
  const assertPreviewPosition = async (narrow: boolean) => {
    const input = await editor.boundingBox();
    const plan = await preview.boundingBox();
    if (!input || !plan)
      throw new Error("Expected rule editor and byte preview");
    if (narrow) expect(plan.y).toBeGreaterThan(input.y + input.height);
    else expect(plan.x).toBeGreaterThan(input.x + input.width);
  };
  await assertPreviewPosition(false);
  await preview.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("auto-response-wide.png") });
  await page.setViewportSize({ width: 420, height: 460 });
  await editor.fill(
    original.replace('"responseDelayMs": 250', '"responseDelayMs": -1'),
  );
  await expect(arm).toBeDisabled();
  await expect(preview).toHaveCount(0);
  await expect(editor).toHaveAccessibleDescription(en["ruleTrigger.invalid"]);
  expect(await invocations(page)).toHaveLength(0);

  await editor.fill(
    original.replace('"responseDelayMs": 250', '"responseDelayMs": 450'),
  );
  await expect(preview).toContainText("450 ms");
  await assertPreviewPosition(true);
  await preview.scrollIntoViewIfNeeded();
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await dialog.screenshot({
    path: info.outputPath("auto-response-narrow.png"),
  });
  const save = dialog.getByRole("button", { name: "Save JSON", exact: true });
  await save.focus();
  await page.keyboard.down("Enter");
  try {
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.savedTextExports.length),
      )
      .toBe(1);
    await expect(save).toBeEnabled();
    await expect(save).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(arm).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(arm).toBeEnabled();
  expect(await invocations(page)).toHaveLength(0);
  await arm.press("Enter");
  await expect(dialog.getByRole("status")).toBeFocused();
  await expect.poll(async () => (await invocations(page)).length).toBe(1);
  const [call] = await invocations(page);
  expect(call?.executionMode).toBe("independent");
  expect(JSON.parse(String(call?.params.definition))).toMatchObject({
    startAtBoundary: true,
    condition: { kind: "hex", hex: "50 49 4E 47" },
    effect: { kind: "send", bytesBase64: "UE9ORw==", responseDelayMs: 450 },
  });
  await expect(dialog.getByRole("status")).toContainText(
    en["ruleTrigger.armed"],
  );
  await page.evaluate(() => window.workbenchFixture.emitRuleOperation(true));
  await expect(dialog.getByRole("status")).toContainText(
    en["ruleTrigger.matched"],
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(latestShortcut(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("Chinese short window keeps the auto-reply preview readable without a selected port", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 460 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    automation: { action, state: "ready" },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: zhCN["ruleTrigger.title"], exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["ruleTrigger.title"],
    exact: true,
  });
  await dialog
    .getByRole("button", {
      name: zhCN["ruleTrigger.responseExample"],
      exact: true,
    })
    .click();
  const preview = dialog
    .locator("dl")
    .filter({ hasText: zhCN["ruleTrigger.responseDelay"] });
  await expect(preview).toContainText("250 毫秒");
  await expect(preview).toContainText("50 4F 4E 47");
  await expect(dialog.getByText(zhCN["ruleTrigger.hexBoundary"])).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: zhCN["ruleTrigger.arm"], exact: true }),
  ).toBeDisabled();
  await preview.scrollIntoViewIfNeeded();
  await dialog.screenshot({
    path: info.outputPath("auto-response-narrow-zh.png"),
  });
  expect(await invocations(page)).toHaveLength(0);
});
