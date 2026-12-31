import { createHash } from "node:crypto";
import { pasteLines } from "./automation-hex";
import { auditAccessibility } from "./accessibility";
import { confirmWhilePressed, withComposition } from "./keyboard";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import type { Operation } from "@serial-workbench/contracts";
import { operation, session } from "../../src/features/workbench/test-fixtures";
import { builtinAutomation } from "./json-fixtures";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";

const actionId = "swb.builtin.automation.script";
const scriptContribution: unknown = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === actionId,
);
if (!validateActionSpec(scriptContribution))
  throw new Error("Missing signed script action");
const spec = scriptContribution;

async function openScript(
  page: Page,
  state: "ready" | "held",
  narrow = false,
  delayRuleReply?: "cancelCheck",
  systemName = "Virtual Echo",
) {
  await page.setViewportSize(
    narrow ? { width: 420, height: 530 } : { width: 1240, height: 760 },
  );
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    watchOperations: true,
    language: narrow ? "zh" : "en",
    theme: narrow ? "dark" : "light",
    device: {
      deviceId: "virtual:echo",
      hostId: "workbench-gui-host",
      systemName,
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
    automation: {
      action: spec,
      state,
      firstScriptCompletes: narrow,
      delayRuleReply,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: (narrow ? "打开 " : "Open ") + systemName,
      exact: true,
    })
    .click();
  return openTool(page, narrow);
}

async function openTool(page: Page, narrow: boolean) {
  const title = narrow ? "运行脚本" : "Run script";
  await page
    .getByRole("button", { name: narrow ? "工作区菜单" : "Workspace menu" })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title, exact: true });
}

async function insertSnippet(page: Page, dialog: Locator, name: string) {
  const shortcut = dialog.getByRole("button", { name, exact: true });
  if (await shortcut.isVisible()) {
    await shortcut.click();
    return;
  }
  await dialog
    .getByRole("button", { name: "Insert snippet", exact: true })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name, exact: true }).click();
}

const submitted = (page: Page) =>
  page.evaluate(
    (action) => ({
      native: window.workbenchFixture.confirmedScripts,
      generic: window.workbenchFixture.invocations.filter(
        (call) => call.actionId === action,
      ),
    }),
    actionId,
  );

for (const debug of [false, true]) {
  test(`short script review keeps the target and exit in view (${debug ? "debug" : "run"})`, async ({
    page,
  }, info) => {
    const device =
      "Virtual Echo / Bench A / Channel 17 / Adapter-" +
      "0123456789".repeat(4) +
      "-B";
    const dialog = await openScript(page, "ready", debug, undefined, device);
    const editor = dialog.getByRole("textbox", {
      name: debug ? "源码" : "Source code",
    });
    const source = "// review only\n".repeat(35) + "export default () => 123;";
    await editor.fill(source);
    await page.setViewportSize({ width: 380, height: 350 });
    const review = dialog.getByRole("button", {
      name: debug ? "确认并调试…" : "Review and run…",
    });
    await review.click();
    const confirmation = page.getByRole("dialog", {
      name: debug ? "确认调试脚本" : "Confirm script execution",
    });
    const exit = confirmation.getByRole("button", {
      name: debug ? "返回编辑" : "Back to editing",
    });
    const start = confirmation.getByRole("button", {
      name: debug ? "开始调试" : "Run script",
      exact: true,
    });
    const target = confirmation.getByText(device);
    await expect(exit).toBeFocused();
    await expect(target).toBeVisible();
    await confirmation.screenshot({ path: info.outputPath("initial.png") });
    await confirmation.locator("summary").press("Enter");
    const preview = confirmation.locator("pre");
    await expect(preview).toHaveText(source);
    await preview.press("End");
    await expect
      .poll(() => preview.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(0);
    await confirmation.screenshot({ path: info.outputPath("expanded.png") });
    await expect(target).toBeInViewport({ ratio: 1 });
    await expect(confirmation.getByText(/workbench-gui-host/)).toBeInViewport({
      ratio: 1,
    });
    await expect(start).toBeInViewport({ ratio: 1 });
    await expect(exit).toBeInViewport({ ratio: 1 });
    await auditAccessibility(page, info, "script-review");
    await page.keyboard.press("Tab");
    await expect(exit).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(start).toBeFocused();
    const before = await exit.boundingBox();
    const after = await start.boundingBox();
    expect(before?.y).toBe(after?.y);
    expect(before!.x).toBeLessThan(after!.x);
    expect(
      await confirmation.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    if (debug) {
      await page.keyboard.press("Shift+Tab");
      await expect(exit).toBeFocused();
      await page.keyboard.press("Enter");
    } else await page.keyboard.press("Escape");
    await expect(confirmation).toBeHidden();
    await expect(editor).toBeFocused();
    await expect(editor.locator(".cm-line").last()).toHaveText(
      "export default () => 123;",
    );
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(`script source preedit stays outside ${debug ? "debug" : "run"} review`, async ({
    page,
  }, info) => {
    const dialog = await openScript(page, "ready", debug);
    const editor = dialog.getByRole("textbox", {
      name: debug ? "源码" : "Source code",
    });
    const source = "export default () => 1; // ";
    await editor.fill(source);
    await editor.press("Control+End");
    const review = dialog.getByRole("button", {
      name: debug ? "确认并调试…" : "Review and run…",
    });
    const confirmation = page.getByRole("dialog", {
      name: debug ? "确认调试脚本" : "Confirm script execution",
    });
    const area = dialog.locator(".cm-scroller");
    await expect
      .poll(async () => (await area.boundingBox())?.height)
      .toBeGreaterThan(debug ? 200 : 400);
    await withComposition(page, async (compose, commit) => {
      await compose("zhong");
      await expect(editor).toContainText("zhong");
      await expect(
        dialog.getByRole("button", {
          name: debug ? "插入片段" : "Log",
          exact: true,
        }),
      ).toBeDisabled();
      await expect(
        dialog.getByText(source.length + " B", { exact: true }),
      ).toBeVisible();
      await compose("");
      await expect(review).toBeEnabled();
      await expect(editor).toHaveText(source);
      await compose("zhong");
      await review.hover();
      await page.screenshot({ path: info.outputPath("source-preedit.png") });
      await confirmWhilePressed(page, review, async () => {
        await expect(editor).toBeFocused();
        await commit("中");
      });
    });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText(source + "中");
    await expect(confirmation).toBeHidden();
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
    await review.click();
    await confirmation.locator("summary").press("Enter");
    await expect(confirmation.locator("pre")).toHaveText(source + "中");
    await confirmation
      .getByRole("button", {
        name: debug ? "开始调试" : "Run script",
        exact: true,
      })
      .click();
    await expect
      .poll(() => submitted(page))
      .toEqual({
        generic: [],
        native: [expect.objectContaining({ source: source + "中" })],
      });
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("script reconnect during preedit keeps only committed source and breakpoints", async ({
  page,
}) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  const source = "export default () => 42; // note";
  await editor.fill(source);
  await dialog
    .getByRole("button", { name: "Toggle breakpoint at cursor" })
    .click();
  await editor.press("Control+End");
  const review = dialog.getByRole("button", { name: "Review and run…" });
  await withComposition(page, async (compose) => {
    await compose("zhong");
    await expect(editor).toContainText("zhong");
    await publishSessionChange(page, 2, {
      deviceId: "virtual:echo",
      sessionEpoch: "2",
    });
    await expect(editor).toHaveText(source);
  });
  await expect(
    dialog.getByRole("button", { name: "Remove breakpoint on line 1" }),
  ).toBeVisible();
  await review.click();
  const confirm = page.getByRole("dialog", {
    name: "Confirm script execution",
  });
  await expect(confirm).toContainText("Epoch 2");
  await confirm.locator("summary").press("Enter");
  await expect(confirm.locator("pre")).toHaveText(source);
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
});

test("protocol ownership and revision changes require fresh script confirmation", async ({
  page,
}) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  const source = "export default async () => 1;";
  await editor.fill(source);
  const review = dialog.getByRole("button", { name: "Review and run…" });
  await review.click();
  const confirmation = page.getByRole("dialog", {
    name: "Confirm script execution",
  });
  await expect(confirmation).toBeVisible();
  const snapshot = { ...session(), deviceId: "virtual:echo" };
  const publish = (value: ReturnType<typeof session>) =>
    page.evaluate(
      (snapshot) =>
        window.workbenchFixture.publishSession(
          JSON.parse(snapshot) as ReturnType<typeof session>,
        ),
      JSON.stringify(value),
    );
  expect(
    await publish({
      ...snapshot,
      revision: "2",
      lease: {
        kind: "file_protocol",
        state: "active",
        leaseId: "transfer",
        actorId: "sender",
        sessionId: snapshot.sessionId,
        sessionEpoch: snapshot.sessionEpoch,
        ownerOperationId: "operation",
        executionMode: "independent",
        expiresAtMonoNs: "5000",
      },
    }),
  ).toBe(1);
  await expect(confirmation).toBeHidden();
  await expect(review).toBeDisabled();
  expect(await publish({ ...snapshot, revision: "3" })).toBe(1);
  await expect(review).toBeEnabled();
  await expect(confirmation).toBeHidden();
  await expect(editor).toHaveText(source);
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  await review.click();
  await expect(confirmation).toBeVisible();

  // A revision change alone retires consent even when the session stays writable.
  expect(await publish({ ...snapshot, revision: "4" })).toBe(1);
  await expect(confirmation).toBeHidden();
  await expect(review).toBeEnabled();
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  const edited = source.replace("1", "2");
  await editor.fill(edited);
  await review.click();
  const digest = createHash("sha256")
    .update("serial-workbench-script-v1\0js\0" + edited)
    .digest("hex");
  await expect(confirmation.getByText(digest)).toBeHidden();
  await confirmation.locator("summary").press("Enter");
  await expect(confirmation.getByText(digest)).toBeVisible();
  await expect(confirmation.locator("pre")).toHaveText(edited);
  await confirmation
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  await expect(dialog.getByRole("status")).toHaveText("Completed");
  expect(await submitted(page)).toEqual({
    generic: [],
    native: [
      expect.objectContaining({
        source: edited,
        sourceSha256: digest,
        sessionRevision: "4",
        target: expect.objectContaining({
          sessionId: snapshot.sessionId,
          sessionEpoch: snapshot.sessionEpoch,
          hostId: "workbench-gui-host",
        }),
      }),
    ],
  });
});

test("same-port reconnect keeps the script draft but discards the old consent", async ({
  page,
}, info) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  const source = "export default async (): Promise<number> => 12;";
  await dialog.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "TypeScript", exact: true }).click();
  await editor.fill(source);
  await dialog
    .getByRole("button", { name: "Toggle breakpoint at cursor" })
    .click();
  const point = dialog.getByRole("button", {
    name: "Remove breakpoint on line 1",
  });
  await expect(point).toBeVisible();
  const review = dialog.getByRole("button", { name: "Review and run…" });
  await review.click();
  const confirm = page.getByRole("dialog", {
    name: "Confirm script execution",
  });
  await expect(confirm).toBeVisible();
  await publishSessionChange(page, 2, {
    deviceId: "virtual:echo",
    sessionEpoch: "2",
  });
  await expect(confirm).toBeHidden();
  await expect(review).toBeEnabled();
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  await expect(editor).toHaveText(source, { timeout: 2500 });
  await expect(point).toBeVisible();
  await page.keyboard.press("Escape");
  const unsaved = page.getByRole("dialog", { name: "Unfinished work" });
  await expect(unsaved).toContainText("Run script");
  await unsaved.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(editor).toHaveText(source);
  await expect(
    dialog.getByRole("combobox", { name: "Language" }),
  ).toContainText("TypeScript");
  await review.click();
  await expect(confirm).toContainText(
    "Host workbench-gui-host · Session session · Epoch 2",
  );
  await expect(confirm).toContainText("Virtual Echo");
  await confirm.screenshot({ path: info.outputPath("script-reconnected.png") });
  await confirm
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  await expect(dialog.getByRole("status")).toHaveText("Completed");
  expect(await submitted(page)).toEqual({
    generic: [],
    native: [
      expect.objectContaining({
        source,
        language: "ts",
        sessionRevision: "2",
        target: expect.objectContaining({
          sessionId: "session",
          sessionEpoch: "2",
        }),
      }),
    ],
  });
});

test("script failures keep earlier log messages separate from the error code and message", async ({
  page,
}) => {
  await page.exposeFunction("confirmedFrameCodec", () => ({
    kind: "failed",
    logs: ["before read"],
    code: "SCRIPT_SERIAL_FAILED",
    message: "Session epoch changed",
  }));
  const dialog = await openScript(page, "ready");
  await dialog
    .getByRole("textbox", { name: "Source code" })
    .fill(
      "export default ({ serial, log }) => { log('before read'); return serial.read('19'); };",
    );
  await dialog.getByRole("button", { name: "Review and run…" }).click();
  await page
    .getByRole("dialog", { name: "Confirm script execution" })
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  const output = dialog.getByRole("region", { name: "Script output" });
  await expect(dialog.getByRole("status")).toHaveText("Failed");
  await expect(output.getByRole("listitem")).toHaveText("before read");
  await expect(output.getByLabel("Script error")).toHaveText(
    "SCRIPT_SERIAL_FAILED\nSession epoch changed",
  );
  await expect(output.getByLabel("Return value")).toHaveCount(0);
});

test("reading script output again never runs the script a second time", async ({
  page,
}) => {
  const dialog = await openScript(page, "ready");
  await page.evaluate(() => {
    window.workbenchFixture.automationReadFailures = 1;
  });
  await dialog
    .getByRole("textbox", { name: "Source code" })
    .fill(
      'export default async ({log})=>{log("echo");return {bytes:"00 FF"};}',
    );
  await dialog.getByRole("button", { name: "Review and run…" }).click();
  await page
    .getByRole("dialog", { name: "Confirm script execution" })
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  const output = dialog.getByRole("region", { name: "Script output" });
  await expect(output.getByRole("alert")).toContainText("could not be read");
  await expect(dialog.getByRole("status")).toHaveText("Completed");
  await output.getByRole("button", { name: "Read output again" }).click();
  await expect(output.getByRole("list", { name: "Log" })).toHaveText("echo");
  await expect(output.getByLabel("Return value")).toContainText(
    '"bytes": "00 FF"',
  );
  await expect(output.getByRole("alert")).toHaveCount(0);
  await expect(
    output.getByRole("heading", { name: "Script output" }),
  ).toBeFocused({ timeout: 1500 });
  const calls = await submitted(page);
  expect(calls.native).toHaveLength(1);
  expect(calls.generic).toHaveLength(0);
});

test("late long script output preserves the inactive editor selection and scroll", async ({
  page,
}, info) => {
  const logs = Array.from({ length: 128 }, (_, i) => "Frame " + (i + 1));
  await page.exposeFunction("confirmedFrameCodec", () => ({
    kind: "completed",
    logs,
    value: { count: 128, complete: true },
  }));
  const dialog = await openScript(page, "ready");
  await page.setViewportSize({ width: 480, height: 560 });
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.automationReadFailures = 1;
    fixture.holdAutomationRead = true;
  });
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  const review = dialog.getByRole("button", { name: "Review and run…" });
  const source = [
    ...logs.map((line) => "// " + line),
    "export default () => 128;",
  ].join("\n");
  await editor.fill(source);
  await review.click();
  const confirm = page.getByRole("dialog", {
    name: "Confirm script execution",
  });
  await confirm.screenshot({ path: info.outputPath("script-review.png") });
  await expect(confirm.locator("pre")).toHaveCount(0);
  await confirm.locator("summary").press("Enter");
  await expect(confirm.locator("pre")).toHaveText(source);
  await expect(
    confirm.getByRole("button", { name: "Run script", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await confirm.screenshot({ path: info.outputPath("script-source.png") });
  await confirm.locator("summary").press("Enter");
  await confirm
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  const output = dialog.getByRole("region", { name: "Script output" });
  await output.getByRole("button", { name: "Read output again" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseAutomationRead),
    )
    .toBe(true);
  await editor.focus();
  await editor.press("Control+End");
  await editor.press("Shift+Home");
  const scroller = dialog.locator(".cm-scroller");
  const scroll = () => scroller.evaluate((node) => node.scrollTop);
  await expect.poll(scroll).toBeGreaterThan(0);
  await review.focus();
  const before = await scroll();
  const panel = dialog.locator(".workbench-tool-page");
  const pageTop = () => panel.evaluate((node) => node.scrollTop);
  const top = await pageTop();
  await page.evaluate(() => window.workbenchFixture.releaseAutomationRead?.());
  const log = output.getByRole("list", { name: "Log" });
  await expect(log.getByRole("listitem")).toHaveCount(128);
  await expect(review).toBeFocused();
  expect(await scroll()).toBe(before);
  expect(await pageTop()).toBe(top);
  await dialog.screenshot({ path: info.outputPath("script-after-read.png") });
  await dialog.getByRole("button", { name: "Script output" }).press("Enter");
  await expect(
    output.getByRole("heading", { name: "Script output" }),
  ).toBeFocused();
  await expect(
    output.getByLabel("Return value").locator('[data-token="number"]'),
  ).toHaveText("128");
  await expect(
    output.getByLabel("Return value").locator('[data-token="boolean"]'),
  ).toHaveText("true");
  await log.focus();
  await log.press("End");
  await expect(log.getByRole("listitem").last()).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("script-long-result.png") });
  await output.getByRole("button", { name: "Back to editing" }).press("Enter");
  await expect(editor).toBeFocused();
  await expect(scroller).toBeInViewport({ ratio: 0.98 });
  expect(await scroll()).toBe(before);
  await page.keyboard.insertText("export default () => 42;");
  await expect(editor.locator(".cm-line").last()).toHaveText(
    "export default () => 42;",
  );
  expect((await submitted(page)).native).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("explicit native intent binds exact source and renders the verified result", async ({
  page,
}, info) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  const review = dialog.getByRole("button", { name: "Review and run…" });
  await expect(review).toBeEnabled();
  await review.click();
  await expect(editor).toBeFocused();
  const source =
    'export default async ({ log }) => { log("回环"); return "00 FF"; };\n';
  await dialog.getByRole("combobox", { name: "Language" }).click();
  await page.getByRole("option", { name: "TypeScript", exact: true }).click();
  await editor.fill(source);
  await expect(
    dialog.getByText(Buffer.byteLength(source) + " B"),
  ).toBeVisible();
  await review.focus();
  await page.keyboard.down("Enter");
  const confirmation = page.getByRole("dialog", {
    name: "Confirm script execution",
  });
  const digest = createHash("sha256")
    .update("serial-workbench-script-v1\0ts\0" + source)
    .digest("hex");
  await expect(confirmation.getByText(digest)).toBeHidden();
  const back = confirmation.getByRole("button", { name: "Back to editing" });
  await expect(back).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(confirmation).toHaveAttribute("data-state", "open");
  await expect(back).toBeFocused({ timeout: 1500 });
  await confirmation.locator("summary").press("Space");
  await expect(confirmation.getByText(digest)).toBeVisible();
  await expect(confirmation.locator("pre")).toHaveText(source);
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  await back.press("Enter");
  await expect(confirmation).toBeHidden();
  await expect(editor).toBeFocused();
  expect(await submitted(page)).toEqual({ native: [], generic: [] });

  await review.click();
  await confirmation
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  await expect(dialog.getByRole("status")).toHaveText("Completed");
  await expect(dialog.locator("pre")).toContainText('"bytes": "00 FF"');
  expect(await submitted(page)).toEqual({
    generic: [],
    native: [
      expect.objectContaining({
        language: "ts",
        source,
        sourceSha256: digest,
        sessionRevision: "1",
        configurationRevision: "1",
        target: expect.objectContaining({
          kind: "session",
          hostId: "workbench-gui-host",
        }),
      }),
    ],
  });
  const output = dialog.getByRole("region", { name: "Script output" });
  await expect(output).not.toContainText("workbench-gui-host");
  await expect(output).not.toContainText("fixture-script-1");
  await expect(output.locator("time")).toHaveText(
    /Submitted · \d{2}:\d{2}:\d{2}\.\d{3}/,
  );
  const result = dialog.getByLabel("Return value");
  await expect(result).toBeInViewport({ ratio: 0.95, timeout: 2000 });
  await expect(
    dialog.getByRole("button", { name: "Virtual Echo example" }),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("trusted-script-wide.png") });
  await page.setViewportSize({ width: 375, height: 420 });
  await result.scrollIntoViewIfNeeded();
  const resultBox = await result.boundingBox();
  const reviewBox = await review.boundingBox();
  expect(resultBox!.y + resultBox!.height).toBeLessThanOrEqual(reviewBox!.y);
  await expect(review).toBeInViewport({ ratio: 1 });
  const debug = dialog.getByRole("button", { name: "Review and debug…" });
  expect((await debug.boundingBox())!.y).toBeCloseTo(reviewBox!.y, 0);
  await dialog.screenshot({
    path: info.outputPath("script-output-narrow.png"),
  });
  const name = "Host operation details";
  const trigger = output.getByRole("button", { name });
  await trigger.press("Enter");
  const details = page.getByRole("dialog", { name });
  await expect(details).toContainText(
    "Host workbench-gui-host · Session session · Epoch 1",
  );
  await expect(details.getByText("fixture-script-1")).toHaveCSS(
    "user-select",
    "text",
  );
  await page.screenshot({ path: info.outputPath("script-task-details.png") });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(result).toBeVisible();
  expect((await submitted(page)).native).toHaveLength(1);
});

for (const narrow of [false, true]) {
  for (const events of [false, true]) {
    test(`script template keeps preedit in the editor (${events ? "events" : "codec"}, ${narrow ? "zh" : "en"})`, async ({
      page,
    }, info) => {
      const dialog = await openScript(page, "ready", narrow);
      const editor = dialog.getByRole("textbox", {
        name: narrow ? "源码" : "Source code",
      });
      const toggle = dialog.getByRole("button", {
        name: narrow ? "会话事件" : "Session events",
        exact: true,
      });
      if (events) await toggle.click();
      const action = dialog.getByRole("button", {
        name: events
          ? narrow
            ? "插入事件处理"
            : "Insert event handlers"
          : narrow
            ? "插入片段"
            : "Frame codec",
        exact: true,
      });
      await editor.focus();
      const area = dialog.locator(".cm-scroller");
      const initial = await area.boundingBox();
      await withComposition(page, async (compose) => {
        await compose("zhong");
        await expect(editor).toContainText("zhong");
        await expect(toggle).toBeDisabled();
        expect(await area.boundingBox()).toEqual(initial);
        await action.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath("candidate.png") });
        await confirmWhilePressed(page, action, async () => {
          await expect(editor).toBeFocused();
          await compose("");
        });
      });
      await expect(editor).toBeFocused();
      await expect(editor).toHaveText("");
      await expect(toggle).toHaveAttribute("aria-expanded", String(events));
      await expect(page.getByRole("menu")).toHaveCount(0);
      await action.press("Enter");
      if (!events && narrow) {
        await page.getByRole("menuitem", { name: "帧编解码" }).press("Enter");
      }
      await expect(editor).toBeFocused();
      await editor.press("Control+Home");
      await expect(editor).toContainText(
        events ? "serial.followSession(" : "export function encode(",
      );
      await editor.press("Control+z");
      await expect(editor).toHaveText("");
      await expect(editor).toBeFocused();
      expect(await submitted(page)).toEqual({ native: [], generic: [] });
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    });
  }

  test(`script snippet replaces only the selected text after preedit (${narrow ? "zh" : "en"})`, async ({
    page,
  }) => {
    const dialog = await openScript(page, "ready", narrow);
    const editor = dialog.getByRole("textbox", {
      name: narrow ? "源码" : "Source code",
    });
    const action = dialog.getByRole("button", {
      name: narrow ? "插入片段" : "Log",
      exact: true,
    });
    await editor.fill("// A");
    await editor.press("Control+End");
    await withComposition(page, async (compose, commit) => {
      await compose("zhong");
      await expect(editor).toHaveText("// Azhong");
      await confirmWhilePressed(page, action, () => commit("中"));
    });
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText("// A中");
    await editor.press("Shift+ArrowLeft");
    await action.click();
    if (narrow)
      await page.getByRole("menuitem", { name: "日志", exact: true }).click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveText('// Alog("echo");');
    await editor.press("Control+z");
    await expect(editor).toHaveText("// A中");
    await page.keyboard.insertText("文");
    await expect(editor).toHaveText("// A文");
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
  });

  test(`session hooks show the entire longest sequence before inserting (${narrow ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const dialog = await openScript(page, "ready", narrow);
    await page.setViewportSize({ width: 375, height: 480 });
    const editor = dialog.getByRole("textbox", {
      name: narrow ? "源码" : "Source code",
    });
    await editor.fill("// keep");
    await editor.press("Control+End");
    const toggle = dialog.getByRole("button", {
      name: narrow ? "会话事件" : "Session events",
      exact: true,
    });
    await toggle.click();
    const start = dialog.getByRole("textbox", {
      name: narrow ? "起始事件序号" : "Start event sequence",
    });
    const insert = dialog.getByRole("button", {
      name: narrow ? "插入事件处理" : "Insert event handlers",
    });
    await expect(insert).toBeDisabled();
    await expect(editor).toHaveText("// keep");
    await editor.press("Control+z");
    await expect(editor).toHaveText("");
    const sequence = "18446744073709551615";
    await start.fill(sequence);
    await start.press("End");
    await expect(start).toHaveValue(sequence);
    await expect(insert).toBeEnabled();
    await page.screenshot({
      path: info.outputPath("long-sequence.png"),
      animations: "disabled",
    });
    await expect(start).toBeInViewport({ ratio: 1 });
    expect(
      await start.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await expect(start).toHaveJSProperty("scrollLeft", 0);
    await expect(insert).toBeInViewport({ ratio: 1 });
    await insert.click();
    await expect(editor).toBeFocused();
    await editor.press("Control+Home");
    await expect(editor).toContainText(`serial.followSession("${sequence}"`);
    await editor.press("Control+z");
    await expect(editor).toHaveText("");
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
  });

  test(`session hooks insert a selected, bounded handler in ${narrow ? "Chinese" : "English"}`, async ({
    page,
  }, info) => {
    const dialog = await openScript(page, "ready", narrow);
    const toggle = dialog.getByRole("button", {
      name: narrow ? "会话事件" : "Session events",
      exact: true,
    });
    await toggle.click();
    const start = dialog.getByRole("textbox", {
      name: narrow ? "起始事件序号" : "Start event sequence",
    });
    const insert = dialog.getByRole("button", {
      name: narrow ? "插入事件处理" : "Insert event handlers",
    });
    const error = dialog.getByRole("checkbox", {
      name: narrow ? "错误" : "Error",
      exact: true,
    });
    await expect(error).toBeChecked();
    await expect(error).toBeDisabled();
    await pasteLines(start, "3\n7");
    await expect(start).toHaveValue("3 7");
    await expect(start).toHaveAccessibleDescription(/18446744073709551615/);
    await expect(insert).toBeDisabled();
    await start.fill("18446744073709551616");
    await expect(insert).toBeDisabled();
    await start.fill("3");
    await start.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("8");
      await expect(start).toHaveValue("38");
      await expect(toggle).toBeDisabled();
      await insert.hover();
      await confirmWhilePressed(page, insert, async () => {
        await expect(start).toBeFocused();
        await commit("7");
      });
    });
    await expect(start).toHaveValue("37");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await dialog
      .getByRole("checkbox", { name: narrow ? "发送" : "Send", exact: true })
      .uncheck();
    await expect(insert).toBeEnabled();
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: info.outputPath("session-hooks.png") });
    await insert.click();
    const editor = dialog.getByRole("textbox", {
      name: narrow ? "源码" : "Source code",
    });
    await expect(editor).toBeFocused();
    await editor.press("Control+Home");
    await expect(editor).toContainText('serial.followSession("37"');
    await expect(editor).toContainText("onReceive(");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();
    await expect(start).toHaveValue("37");
    await expect(insert).toBeDisabled();
    await editor.press("Control+z");
    await expect(editor).toHaveText("");
    await expect(insert).toBeEnabled();
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
  });

  test(`frame codec inserts once and undoes in the ${narrow ? "narrow Chinese" : "wide English"} editor`, async ({
    page,
  }) => {
    const dialog = await openScript(page, "ready", narrow);
    const editor = dialog.getByRole("textbox", {
      name: narrow ? "源码" : "Source code",
    });
    const snippets = dialog.getByRole("button", {
      name: narrow ? "插入片段" : "Insert snippet",
      exact: true,
    });
    const codec = narrow
      ? page.getByRole("menuitem", { name: "帧编解码", exact: true })
      : dialog.getByRole("button", { name: "Frame codec", exact: true });
    if (narrow) await snippets.press("ArrowDown");
    else await expect(snippets).toBeHidden();
    await codec.click();
    await expect(editor).toBeFocused();
    await editor.press("Control+Home");
    await expect(editor).toContainText("export function encode(");
    await expect(editor).toContainText("export function decode(");
    if (narrow) await snippets.press("ArrowDown");
    await expect(codec).toBeDisabled();
    if (narrow) {
      await page.keyboard.press("Escape");
      await expect(codec).toBeHidden();
    }
    await editor.press("Control+z");
    await expect(editor).toHaveText("");
    if (narrow) await snippets.press("ArrowDown");
    await expect(codec).toBeEnabled();
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
  });
}

test("script editing highlights syntax, inserts SDK completions and snippets, and locates diagnostics", async ({
  page,
}, info) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  await editor.fill("export default async ({ serial }) => {\n  serial.s\n};");
  await expect(editor.locator(".script-code-keyword").first()).toHaveText(
    "export",
  );
  await editor.press("Control+End");
  await editor.press("ArrowUp");
  await editor.press("End");
  await editor.press("Control+Space");
  const completion = dialog.getByRole("option", { name: /^send\b/ });
  await expect(completion).toBeVisible();
  await editor.press("Escape");
  await expect(completion).toBeHidden();
  await expect(editor).toBeFocused();
  await editor.press("Control+Space");
  await expect(completion).toBeVisible();
  await completion.click();
  await expect(editor).toContainText("serial.send");
  await editor.press("Control+z");
  await expect(editor).not.toContainText("serial.send");

  await editor.fill("export default async () => {\n  const broken = ;\n};");
  const error = dialog.getByRole("button", { name: /Line 2.*Check syntax/ });
  await expect(error).toBeVisible();
  await error.click();
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-activeLine")).toContainText("const broken");
  await editor.fill("");
  await insertSnippet(page, dialog, "Virtual Echo example");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("0x00, 0xff");
  await expect(
    editor.locator(".script-code-call", { hasText: "log" }),
  ).toBeVisible();
  const codeLines = editor.locator(".cm-line");
  const original = await codeLines.allTextContents();
  await editor.press("Control+End");
  await editor.press("ArrowUp");
  await editor.press("ArrowUp");
  await editor.press("Home");
  await editor.press("Shift+End");
  await insertSnippet(page, dialog, "Delay");
  await expect(codeLines.nth(3)).toHaveText("await delay(100);");
  await editor.press("Control+z");
  expect(await codeLines.allTextContents()).toEqual(original);
  const language = dialog.getByRole("combobox", { name: "Language" });
  await language.click();
  await page.getByRole("option", { name: "TypeScript", exact: true }).click();
  await language.click();
  await page.getByRole("option", { name: "JavaScript", exact: true }).click();
  await expect.poll(() => codeLines.allTextContents()).toEqual(original);
  expect(await submitted(page)).toEqual({ native: [], generic: [] });

  await dialog.screenshot({ path: info.outputPath("script-editor-wide.png") });
  await page.setViewportSize({ width: 420, height: 530 });
  await editor.press("Control+Home");
  await editor.press("ArrowDown");
  await editor.press("End");
  await editor.press("Enter");
  await insertSnippet(page, dialog, "Log");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText('log("echo");');
  await editor.press("Tab");
  await expect(
    dialog.getByRole("button", { name: "Review and run…" }),
  ).toBeFocused();
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  await dialog.screenshot({
    path: info.outputPath("script-editor-narrow.png"),
  });
});

const debugSource = [
  "export default async function run() {",
  "  const count = 14;",
  "  const next = compute(count);",
  "  function compute(value) { return value + 2; }",
  "  return next;",
  "}",
].join("\n");

for (const control of ["language", "breakpoint location", "line number"]) {
  test(`script preedit keeps the caret when pressing ${control}`, async ({
    page,
  }, info) => {
    const narrow = control === "language";
    const dialog = await openScript(page, "ready", narrow);
    const editor = dialog.getByRole("textbox", {
      name: narrow ? "源码" : "Source code",
    });
    await editor.fill("export default () => 1;\n// ");
    await editor.press("Control+Home");
    await dialog
      .getByRole("button", {
        name: narrow ? "切换光标所在行的断点" : "Toggle breakpoint at cursor",
      })
      .click();
    const jump = dialog.getByRole("button", {
      name: narrow ? "定位到第 1 行断点" : "Go to breakpoint on line 1",
    });
    const language = dialog.getByRole("combobox", {
      name: narrow ? "语言" : "Language",
    });
    await expect(jump).toBeVisible();
    await editor.press("Control+End");
    const action = narrow
      ? language
      : control === "line number"
        ? dialog
            .locator(".cm-lineNumbers .cm-gutterElement")
            .filter({ hasText: /^1$/ })
        : jump;
    await withComposition(page, async (compose, commit) => {
      await compose("zhong");
      await expect(editor.locator(".cm-line").last()).toHaveText("// zhong");
      await action.scrollIntoViewIfNeeded();
      await dialog.screenshot({ path: info.outputPath("script-caret.png") });
      const box = (await action.boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await expect(page.getByRole("listbox")).toHaveCount(0);
      await expect(editor).toBeFocused();
      await expect(editor.locator(".cm-activeLine")).toHaveText("// zhong");
      await page.mouse.down();
      try {
        await commit("中");
        await expect(action).toBeEnabled();
      } finally {
        await page.mouse.up();
      }
    });
    await expect(editor).toBeFocused();
    await page.keyboard.insertText("文");
    await expect(editor.locator(".cm-line")).toHaveText([
      "export default () => 1;",
      "// 中文",
    ]);
    await jump.press("Enter");
    await expect(editor.locator(".cm-activeLine")).toHaveText(
      "export default () => 1;",
    );
    await language.press("ArrowDown");
    await page.getByRole("option", { name: "TypeScript", exact: true }).click();
    await expect(language).toHaveText("TypeScript");
    await expect(jump).toBeEnabled();
    expect(await submitted(page)).toEqual({ native: [], generic: [] });
  });
}

test("holding Enter on breakpoint controls cannot edit the script", async ({
  page,
}) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  await editor.fill(debugSource);
  await editor.press("Control+Home");
  const lines = editor.locator(".cm-line");
  for (const name of [
    "Toggle breakpoint at cursor",
    "Go to breakpoint on line 1",
    "Remove breakpoint on line 1",
  ]) {
    await dialog.getByRole("button", { name }).focus();
    await page.keyboard.down("Enter");
    await expect(editor).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await lines.allTextContents()).toEqual(debugSource.split("\n"));
  }
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(lines).toHaveCount(debugSource.split("\n").length + 2);
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
});

async function checkVariableComposition(
  page: Page,
  dialog: Locator,
  filter: Locator,
  language: "zh" | "en",
  path: string,
) {
  const zh = language === "zh";
  const variables = dialog.getByRole("region", {
    name: zh ? "变量" : "Variables",
    exact: true,
  });
  const exact = (name: string) =>
    variables.getByRole("checkbox", {
      name: zh ? `按完整名称监视“${name}”` : `Watch exact name “${name}”`,
      exact: true,
    });
  const count = variables.getByRole("checkbox", {
    name: zh ? "监视 count" : "Watch count",
    exact: true,
  });
  const commands = () =>
    page.evaluate(() => window.workbenchFixture.debugCommands);
  const initial = await commands();
  await filter.fill("COUNT");
  await expect(variables).toContainText("1 / 1");
  await expect(exact("COUNT")).not.toBeChecked();
  const checked = await count.isChecked();
  await filter.press("End");
  await filter.scrollIntoViewIfNeeded();
  await withComposition(page, async (compose, commit) => {
    await compose("zhong");
    await expect(filter).toHaveValue("COUNTzhong");
    await dialog.screenshot({ path, animations: "disabled" });
    await expect(exact("COUNT")).toBeVisible();
    await expect(exact("COUNTzhong")).toHaveCount(0);
    await expect(variables).toContainText("1 / 1");
    await compose("");
    await expect(filter).toHaveValue("COUNT");
    await expect(filter).toBeFocused();
    await expect(count).toBeChecked({ checked });
    await compose("zhong");
    await commit("中");
    await expect(exact("COUNT中")).not.toBeChecked();
    await expect(variables).toContainText("0 / 1");
    await expect(count).toHaveCount(0);
  });
  expect(await commands()).toEqual(initial);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
}

for (const [name, action, gesture] of [
  ["Continue", "continue", "pointer"],
  ["Step over", "stepOver", "pointer"],
  ["Step over", "stepOver", "space"],
  ["Step into", "stepInto", "cross-pause"],
  ["run · 3:3", "inspectFrame", "pointer"],
] as const) {
  test(`pending debugger presses expire before ${action} becomes available (${gesture})`, async ({
    page,
  }, info) => {
    const dialog = await openScript(page, "ready");
    const editor = dialog.getByRole("textbox", { name: "Source code" });
    await editor.fill(debugSource);
    await editor.press("Control+Home");
    await editor.press("ArrowDown");
    await editor.press("ArrowDown");
    await dialog
      .getByRole("button", { name: "Toggle breakpoint at cursor" })
      .click();
    await dialog.getByRole("button", { name: "Review and debug…" }).click();
    await page
      .getByRole("dialog", { name: "Confirm script debugging" })
      .getByRole("button", { name: "Start debugging" })
      .click();
    await expect(dialog.getByRole("status")).toHaveText("Paused on line 3");
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      fixture.debugAck = new Promise<void>((resolve) => {
        fixture.releaseDebugAck = resolve;
      });
    });
    const target = dialog.getByRole("button", { name, exact: true });
    if (gesture !== "cross-pause") {
      await dialog
        .getByRole("button", { name: "Step into", exact: true })
        .click();
      await expect(editor.locator(".script-paused-line")).toContainText(
        "function compute",
      );
      await expect(target).toBeDisabled();
    }
    await target.focus();
    if (gesture === "space") await page.keyboard.down("Space");
    else {
      await target.hover();
      await page.mouse.down();
    }
    try {
      if (gesture === "cross-pause") {
        // 鼠标仍按在第 3 行的单步按钮上。独立的回车使执行停在第 4 行。
        await page.keyboard.press("Enter");
        await expect(editor.locator(".script-paused-line")).toContainText(
          "function compute",
        );
      }
      await page.evaluate(() => window.workbenchFixture.releaseDebugAck?.());
      await expect(target).toBeEnabled();
      await expect(dialog.getByRole("status")).toHaveText("Paused on line 4");
    } finally {
      if (gesture === "space") await page.keyboard.up("Space");
      else await page.mouse.up();
    }
    const commands = () =>
      page.evaluate(() => window.workbenchFixture.debugCommands);
    const first = { action: "stepInto", revision: "2" };
    expect(await commands()).toEqual([first]);
    await expect(target).toBeFocused();
    await expect(dialog.getByRole("status")).toHaveText("Paused on line 4");
    await dialog.screenshot({
      path: info.outputPath("pause-" + action + ".png"),
    });
    expect(await commands()).toEqual([first]);
    await target.press("Enter");
    await expect.poll(commands).toEqual([
      first,
      {
        action,
        revision: "3",
        ...(action === "inspectFrame" ? { frame: 1 } : {}),
      },
    ]);
    expect((await submitted(page)).native).toHaveLength(1);
  });
}

test("wide debugger confirms the exact breakpoints, steps, inspects a caller and continues", async ({
  page,
}, info) => {
  const dialog = await openScript(page, "ready");
  const editor = dialog.getByRole("textbox", { name: "Source code" });
  await editor.fill(debugSource);
  await editor.press("Control+Home");
  await editor.press("ArrowDown");
  await editor.press("ArrowDown");
  await dialog
    .getByRole("button", { name: "Toggle breakpoint at cursor" })
    .click();
  await expect(
    dialog.getByRole("button", { name: "Remove breakpoint on line 3" }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Remove breakpoint on line 3" })
    .press("Space");
  await expect(editor).toBeFocused();
  await expect(dialog.locator(".script-breakpoint")).toHaveCount(0);
  await dialog
    .getByRole("button", { name: "Toggle breakpoint at cursor" })
    .click();
  await expect(dialog.locator(".script-breakpoint")).toHaveText("3");
  await dialog.getByRole("button", { name: "Review and debug…" }).click();
  const confirm = page.getByRole("dialog", {
    name: "Confirm script debugging",
  });
  await expect(confirm.getByText("Breakpoints · 3")).toBeVisible();
  await expect(confirm).toContainText(
    "Host workbench-gui-host · Session session · Epoch 1",
    { timeout: 2000 },
  );
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  await expect(
    confirm.getByRole("button", { name: "Back to editing" }),
  ).toBeFocused();
  await confirm.getByRole("button", { name: "Start debugging" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Paused on line 3");
  await expect(editor).toHaveAttribute("aria-readonly", "true");
  await expect(editor.locator(".script-paused-line")).toContainText(
    "compute(count)",
  );
  expect((await submitted(page)).native).toEqual([
    expect.objectContaining({
      source: debugSource,
      sourceSha256: createHash("sha256")
        .update("serial-workbench-script-v1\0js\0" + debugSource)
        .digest("hex"),
      debugBreakpoints: [3],
    }),
  ]);

  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.debugAck = new Promise<void>((resolve) => {
      fixture.releaseDebugAck = resolve;
    });
  });
  const preset = dialog.getByRole("searchbox", {
    name: "Filter variables by name",
  });
  await checkVariableComposition(
    page,
    dialog,
    preset,
    "en",
    info.outputPath("variables-en.png"),
  );
  await preset.fill(" value ");
  await dialog
    .getByRole("checkbox", { name: "Watch exact name “value”" })
    .press("Space");
  const pendingWatch = dialog.getByRole("region", { name: "Watched names" });
  await expect(pendingWatch).toContainText("Not in this snapshot");
  expect(
    await page.evaluate(() => window.workbenchFixture.debugCommands),
  ).toHaveLength(0);
  const step = dialog.getByRole("button", { name: "Step into", exact: true });
  await step.focus();
  await page.keyboard.down("Enter");
  await expect(editor.locator(".script-paused-line")).toContainText(
    "function compute",
  );
  await expect(step).toBeDisabled({ timeout: 2000 });
  await expect(dialog.getByRole("status")).toHaveText(
    "Waiting for the debugger…",
  );
  await page.keyboard.down("Enter");
  expect(
    await page.evaluate(() => window.workbenchFixture.debugCommands),
  ).toHaveLength(1);
  await page.evaluate(() => window.workbenchFixture.releaseDebugAck?.());
  await expect(step).toBeEnabled();
  await expect(step).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(dialog.getByRole("status")).toHaveText("Paused on line 4");
  await expect(
    dialog.getByRole("button", { name: "Remove breakpoint on line 3" }),
  ).toBeDisabled();
  await dialog
    .getByRole("button", { name: "Go to breakpoint on line 3" })
    .click();
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-activeLine")).toContainText(
    "compute(count)",
  );
  await expect(editor.locator(".script-paused-line")).toContainText(
    "function compute",
  );
  await expect(dialog.getByRole("status")).toHaveText("Paused on line 4");
  const variables = dialog.getByRole("region", {
    name: "Variables",
    exact: true,
  });
  const filter = dialog.getByRole("searchbox", {
    name: "Filter variables by name",
  });
  await expect(variables).toContainText("16");
  await expect(pendingWatch).toContainText("number · 14");
  await variables.getByRole("checkbox", { name: "Watch value" }).uncheck();
  await expect(pendingWatch).toBeHidden();
  await expect(variables).toContainText("2 / 2");
  const stackHeading = dialog.getByRole("heading", { name: "Call stack" });
  const variablesHeading = variables.getByRole("heading", {
    name: "Variables",
  });
  await expect(stackHeading).toBeVisible();
  await expect(variablesHeading).toBeVisible();
  expect((await variablesHeading.boundingBox())!.y).toBeCloseTo(
    (await stackHeading.boundingBox())!.y,
    0,
  );
  await expect(variables.getByText("value", { exact: true })).toBeVisible();
  await filter.fill("16");
  await expect(variables).toContainText("No matching variables");
  await expect(variables).not.toContainText("next");
  await expect(variables).toContainText("0 / 2");
  await filter.fill(" Ex ");
  await expect(variables).toContainText("1 / 2");
  await expect(variables.getByText("value", { exact: true })).toBeHidden();
  await expect(variables).not.toContainText("No matching variables");
  await expect(variables).toContainText("next");
  await expect(variables).toContainText("number");
  await expect(variables).toContainText("16");
  expect(
    await page.evaluate(() => window.workbenchFixture.debugCommands),
  ).toEqual([{ action: "stepInto", revision: "2" }]);
  const watch = variables.getByRole("checkbox", { name: "Watch next" });
  await watch.press("Space");
  const watched = dialog.getByRole("region", { name: "Watched names" });
  await expect(watched).toContainText("number · 16");
  expect(
    await page.evaluate(() => window.workbenchFixture.debugCommands),
  ).toHaveLength(1);
  const caller = dialog.getByRole("button", { name: "run · 3:3", exact: true });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextDebugRead = true;
  });
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.debugReadHeld))
    .toBe(true);
  await caller.click();
  await filter.focus();
  await expect(filter).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.releaseDebugRead());
  await expect(caller).toHaveAttribute("aria-pressed", "true");
  await expect(caller).not.toHaveAttribute("aria-current", "location");
  await expect(
    dialog.getByRole("button", { name: "compute · 4:3" }),
  ).toHaveAttribute("aria-current", "location");
  await expect(dialog.getByRole("status")).toHaveText(
    "Paused on line 4. Viewing caller variables at line 3.",
  );
  await expect(filter).toHaveValue("");
  await expect(filter).toBeFocused();
  await expect(watched).toContainText("Not in this snapshot");
  await expect(watched).not.toContainText("16");
  await expect(variables).toContainText("count");
  await expect(variables).toContainText("14");
  await expect(variables).not.toContainText("next");
  await dialog.getByRole("button", { name: "Go to line 3, column 3" }).click();
  await expect(editor).toBeFocused();
  await expect(editor.locator(".script-paused-line")).toContainText(
    "function compute",
  );
  await dialog.screenshot({ path: info.outputPath("script-debug-wide.png") });
  const exact = "sensor_".padEnd(96, "x");
  const shortened = exact.slice(0, 64) + "…" + exact.slice(-30) + "Z";
  await page.evaluate(
    ({ exact, shortened }) => {
      window.workbenchFixture.debugStepVariables = [
        { name: exact, type: "number", preview: "17" },
        { name: shortened, type: "number", preview: "27" },
      ];
    },
    { exact, shortened },
  );
  await dialog.getByRole("button", { name: "Step out", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("Paused on line 5");
  await expect(watched).toContainText("number · 18");
  await filter.fill("sensor_");
  const complete = variables.getByRole("checkbox", {
    name: "Watch " + exact,
    exact: true,
  });
  await complete.check();
  await expect(watched).toContainText("number · 17");
  await expect(watched).not.toContainText("number · 27");
  await expect(variables.getByText("number · 27")).toBeVisible();
  await expect(
    variables.getByText("Shortened name. Exact watch unavailable."),
  ).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("debug-names.png") });
  await expect(variables.getByText(shortened, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await filter.fill(shortened);
  await expect(variables.getByRole("checkbox")).toHaveCount(0);
  await page.setViewportSize({ width: 420, height: 530 });
  await variables.scrollIntoViewIfNeeded();
  await expect(variables.getByText(shortened, { exact: true })).toBeInViewport({
    ratio: 1,
  });
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("debug-names-narrow.png") });
  await page.setViewportSize({ width: 1240, height: 760 });
  await filter.fill("SENSOR_…");
  await expect(variables.getByRole("checkbox")).toHaveCount(0);
  await filter.fill(exact);
  await expect(complete).toBeChecked();
  await complete.uncheck();
  await filter.clear();
  await expect(watch).toBeChecked();
  const watchValue = variables.getByRole("checkbox", { name: "Watch value" });
  await watchValue.check();
  await dialog.screenshot({
    path: info.outputPath("script-watched-values.png"),
  });
  await watched
    .getByRole("checkbox", { name: "Stop watching next" })
    .press("Space");
  const remaining = watched.getByRole("checkbox", {
    name: "Stop watching value",
  });
  await expect(remaining).toBeFocused({ timeout: 1500 });
  await remaining.press("Space");
  await expect(watched).toBeHidden();
  await expect(filter).toBeFocused({ timeout: 1500 });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextDebugRead = true;
  });
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.debugReadHeld))
    .toBe(true);
  const resume = dialog.getByRole("button", { name: "Continue", exact: true });
  await resume.focus();
  await page.keyboard.down("Enter");
  await expect(dialog.getByRole("status")).toHaveText(
    "Waiting for the debugger…",
  );
  await expect(resume).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.releaseDebugRead());
  await expect(dialog.getByRole("status")).toHaveText("Running");
  const stop = dialog.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(variables).toBeHidden();
  await expect(dialog.getByRole("status")).toHaveText("Running", {
    timeout: 1500,
  });
  expect(await scriptCancellations(page)).toEqual([]);
  await expect(stop).toBeEnabled({ timeout: 1500 });
  await dialog.screenshot({ path: info.outputPath("debug-resumed.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.debugCommands),
  ).toEqual([
    { action: "stepInto", revision: "2" },
    { action: "inspectFrame", revision: "3", frame: 1 },
    { action: "stepOut", revision: "4" },
    { action: "continue", revision: "5" },
  ]);
  await stop.press("Enter");
  await expect
    .poll(() => scriptCancellations(page))
    .toEqual(["fixture-script-1"]);
  await expect(stop).toBeDisabled();
});

test("narrow debugger reopens the owned pause and drops revoked and post-stop values", async ({
  page,
}, info) => {
  const dialog = await openScript(page, "ready", true);
  const editor = dialog.getByRole("textbox", { name: "源码" });
  await editor.fill(debugSource);
  const gutterLine = dialog
    .locator(".cm-lineNumbers .cm-gutterElement")
    .getByText("3", { exact: true });
  await gutterLine.click();
  const clear = dialog.getByRole("button", { name: "清除全部断点" });
  await expect(clear).toHaveCount(0);
  await dialog
    .locator(".cm-lineNumbers .cm-gutterElement")
    .getByText("4", { exact: true })
    .click();
  await dialog
    .getByRole("button", { name: "定位到第 4 行断点" })
    .press("Enter");
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-activeLine")).toContainText(
    "function compute",
  );
  await dialog
    .getByRole("button", { name: "定位到第 3 行断点" })
    .press("Space");
  await expect(editor.locator(".cm-activeLine")).toContainText(
    "compute(count)",
  );
  await expect(dialog.locator(".script-breakpoint")).toHaveCount(2);
  await dialog.screenshot({
    path: info.outputPath("script-breakpoints-narrow.png"),
  });
  await clear.press("Enter");
  await expect(editor).toBeFocused();
  await expect(dialog.locator(".script-breakpoint")).toHaveCount(0);
  await expect(dialog.getByRole("group", { name: "断点" })).toHaveCount(0);
  expect(await submitted(page)).toEqual({ native: [], generic: [] });
  await gutterLine.click();
  await expect(
    dialog.getByRole("button", { name: "移除第 3 行断点" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "确认并调试…" }).click();
  await page
    .getByRole("dialog", { name: "确认调试脚本" })
    .getByRole("button", { name: "开始调试" })
    .click();
  await expect(dialog.getByRole("status")).toHaveText("暂停于第 3 行");
  const variables = dialog.getByRole("region", { name: "变量", exact: true });
  await expect(variables).toContainText("14");
  await dialog.getByRole("button", { name: "单步进入", exact: true }).click();
  await expect(dialog.getByRole("status")).toHaveText("暂停于第 4 行");
  await dialog.getByRole("button", { name: "run · 3:3", exact: true }).click();
  const callerStatus = "暂停于第 4 行，正在查看第 3 行调用者的变量。";
  await expect(dialog.getByRole("status")).toHaveText(callerStatus);
  await expect(
    dialog.getByRole("button", { name: "run · 3:3", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openTool(page, true);
  await expect(dialog.getByRole("status")).toHaveText(callerStatus);
  await expect(variables).toContainText("14");
  await expect(dialog.getByRole("button", { name: /定位至第/ })).toBeHidden();
  const filter = variables.getByRole("searchbox", { name: "按名称筛选变量" });
  const countWatch = variables.getByRole("checkbox", { name: "监视 count" });
  await countWatch.check();
  const watched = dialog.getByRole("region", {
    name: "监视变量名",
    exact: true,
  });
  await expect(watched).toContainText("number · 14");
  await checkVariableComposition(
    page,
    dialog,
    filter,
    "zh",
    info.outputPath("variables-zh.png"),
  );
  await filter.fill("COUNT");
  await expect(variables).toContainText("1 / 1");
  await variables
    .getByRole("checkbox", { name: "按完整名称监视“COUNT”" })
    .check();
  await expect(watched).toContainText("当前快照中未返回");
  await expect(watched).toContainText("number · 14");
  await filter.fill("x".repeat(97));
  await expect(variables).toContainText("96");
  await expect(variables.getByRole("checkbox")).toHaveCount(0);
  await expect(filter).toBeFocused();
  await filter.press("End");
  await page.evaluate(() => {
    window.workbenchFixture.debugDenied = true;
  });
  await expect(variables).toBeHidden();
  await expect(dialog.getByRole("status")).toHaveText(
    "此脚本调试会话已不可用。",
  );
  await expect(dialog.getByRole("group", { name: "调试控制" })).toBeHidden();
  const status = dialog.getByRole("status");
  await expect(status).toBeFocused({ timeout: 1500 });
  await dialog.screenshot({ path: info.outputPath("debug-lost.png") });
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await expect(status).toHaveText("此脚本调试会话已不可用。", {
    timeout: 1500,
  });
  expect(await scriptCancellations(page)).toEqual([]);
  const stop = dialog.getByRole("button", { name: "停止", exact: true });
  await page.keyboard.press("Tab");
  await expect(stop).toBeFocused();
  await page.evaluate(() => {
    window.workbenchFixture.debugDenied = false;
  });
  await expect(variables).toContainText("14");
  await expect(filter).toHaveValue("");
  await expect(countWatch).not.toBeChecked();
  await expect(watched).toBeHidden();
  await expect(stop).toBeFocused();

  await page.evaluate(() => {
    window.workbenchFixture.holdNextDebugRead = true;
  });
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.debugReadHeld))
    .toBe(true);
  await page.evaluate(() => {
    window.workbenchFixture.debugDenied = true;
  });
  await dialog.getByRole("button", { name: "继续", exact: true }).click();
  await expect(variables).toBeHidden();
  await expect(status).toBeFocused({ timeout: 1500 });
  await page.keyboard.press("Enter");
  expect(await scriptCancellations(page)).toEqual([]);
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.debugDenied = false;
    fixture.holdNextDebugRead = true;
    fixture.releaseDebugRead();
  });
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.holdNextDebugRead))
    .toBe(false);
  await expect(variables).toBeHidden();
  await page.evaluate(() => window.workbenchFixture.releaseDebugRead());
  await expect(variables).toContainText("14");
  await expect(dialog.getByRole("alert")).toBeHidden();

  await variables.scrollIntoViewIfNeeded();
  await expect(variables).toBeInViewport();
  await expect(stop).toBeInViewport();
  await expect(dialog.getByRole("status")).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("script-debug-narrow.png") });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextDebugRead = true;
  });
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.debugReadHeld))
    .toBe(true);
  await stop.click();
  await expect(dialog.getByRole("status")).toHaveText("已请求停止");
  await page.evaluate(() => {
    window.workbenchFixture.finishAutomationCancellation();
    window.workbenchFixture.releaseDebugRead();
  });
  await expect(dialog.getByRole("status")).toHaveText("已停止");
  await expect(variables).toBeHidden();
  expect((await submitted(page)).native).toHaveLength(1);
});

async function scriptCancellations(page: Page) {
  return page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter((call) => call.actionId === "operation.cancel")
      .map((call) => call.target.id),
  );
}

async function startTestScript(
  page: Page,
  state: "held" | "ready",
  narrow = false,
) {
  const dialog = await openScript(page, state, narrow);
  await dialog
    .getByRole("textbox", { name: narrow ? "源码" : "Source code" })
    .fill("export default async ({ delay }) => { await delay(30000); };");
  await dialog
    .getByRole("button", {
      name: narrow ? "确认并运行…" : "Review and run…",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog", {
      name: narrow ? "确认运行脚本" : "Confirm script execution",
      exact: true,
    })
    .getByRole("button", {
      name: narrow ? "运行脚本" : "Run script",
      exact: true,
    })
    .click();
  await expect(dialog.getByRole("status")).toHaveText(
    state === "held" ? "Running" : narrow ? "已完成" : "Completed",
  );
  return dialog;
}

function scriptReceipt(id: string, actorId: string): Operation {
  const hostId = "workbench-gui-host";
  return {
    ...operation(id),
    executionHostId: hostId,
    requestId: crypto.randomUUID(),
    actionId,
    executionMode: "independent",
    actorId,
    target: {
      kind: "session",
      id: "session",
      sessionId: "session",
      hostId,
      sessionEpoch: "1",
    },
    revealTarget: { pageId: "workbench", panelId: "trustedScript" },
  };
}

async function publishScriptActivity(page: Page, receipts: Operation[]) {
  expect(
    await page.evaluate(
      (ops) => window.workbenchFixture.emitPeerOperations(JSON.parse(ops)),
      JSON.stringify(receipts),
    ),
  ).toBeGreaterThan(0);
}

test("script history does not offer a different client's output while a local task runs", async ({
  page,
}, info) => {
  const script = await startTestScript(page, "held");
  await page.keyboard.press("Escape");
  await expect(script).toBeHidden();
  const id = "peer-script-42";
  await publishScriptActivity(page, [scriptReceipt(id, "peer-client")]);
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const activity = page.getByRole("dialog", { name: "Activity", exact: true });
  const locate = activity.getByRole("button", {
    name: "Locate " + id,
    exact: true,
  });
  await expect(locate).toBeVisible();
  await activity.screenshot({ path: info.outputPath("peer-activity.png") });
  await expect(locate).toBeDisabled();
  await expect(locate).toHaveAccessibleDescription(
    "View script output in the client that ran it.",
  );
  await page.keyboard.press("Escape");
  await openTool(page, false);
  await expect(script.getByRole("status")).toHaveText("Running");
  expect(await scriptCancellations(page)).toEqual([]);
  expect((await submitted(page)).native).toHaveLength(1);
});

test("script history returns focus safely when an active receipt is revoked during a stop press", async ({
  page,
}) => {
  const editor = await startTestScript(page, "held");
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.publishScript()),
  ).toBeGreaterThan(0);
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("button", { name: "Locate fixture-script-1", exact: true })
    .press("Enter");
  const details = page.getByRole("dialog", {
    name: "Script task details",
    exact: true,
  });
  const stop = details.getByRole("button", { name: "Stop", exact: true });
  await stop.focus();
  await page.keyboard.down("Space");
  try {
    await page.evaluate(() => {
      const f = window.workbenchFixture;
      f.denyAutomationObservation = true;
      f.publishScript();
    });
    await expect(stop).toHaveCount(0);
    await expect(
      details.getByRole("heading", { name: "Script output" }),
    ).toBeFocused({ timeout: 1600 });
    await page.evaluate(() => {
      const f = window.workbenchFixture;
      f.denyAutomationObservation = false;
      f.publishScript();
    });
    await expect(stop).toBeEnabled();
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(details.getByRole("status")).toHaveText("Running");
  expect(await scriptCancellations(page)).toEqual([]);
});
test("script history keeps its task identity when details disappear and return", async ({
  page,
}, info) => {
  const editor = await startTestScript(page, "ready", true);
  await page.keyboard.press("Escape");
  await expect(editor).toBeHidden();
  const script = page.getByRole("dialog", {
    name: "脚本任务详情",
    exact: true,
  });
  expect(
    await page.evaluate(() => window.workbenchFixture.publishScript()),
  ).toBeGreaterThan(0);
  await page.getByRole("button", { name: "活动", exact: true }).click();
  const locate = page.getByRole("button", {
    name: "定位 fixture-script-1",
    exact: true,
  });
  await locate.click();
  const output = script.getByRole("region", { name: "脚本输出" });
  await expect(output).toContainText("00 FF");
  await output.getByLabel("返回值").focus();
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.denyAutomationObservation = true;
    f.publishScript();
  });
  await expect(output.getByLabel("返回值")).toHaveCount(0);
  await expect(output.getByRole("heading", { name: "脚本输出" })).toBeFocused({
    timeout: 1600,
  });
  await script.screenshot({ path: info.outputPath("detail-unavailable.png") });
  await expect(script.getByRole("status")).toContainText(
    "暂时无法查看此脚本的详情",
    { timeout: 1500 },
  );
  await expect(script).toContainText("fixture-script-1");
  await expect(script.getByRole("textbox")).toHaveCount(0);
  await expect(
    script.getByRole("button", { name: /停止|确认并运行/ }),
  ).toHaveCount(0);
  await script
    .getByRole("button", { name: "返回活动", exact: true })
    .press("Enter");
  await expect(locate).toBeDisabled();
  await expect(locate).toHaveAccessibleDescription("脚本详情暂不可用。");
  const activity = page.getByRole("dialog", { name: "活动", exact: true });
  await activity.screenshot({ path: info.outputPath("no-details-narrow.png") });
  expect(
    await activity.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.denyAutomationObservation = false;
    f.publishScript();
  });
  await expect(locate).toBeEnabled();
  await locate.press("Enter");
  await expect(output).toContainText("00 FF");
  await expect(output).not.toContainText("fixture-script-1");
  await script.screenshot({ path: info.outputPath("detail-restored.png") });
  const task = page.getByRole("dialog", { name: "主机任务详情" });
  await output.getByRole("button", { name: "主机任务详情" }).press("Enter");
  await expect(task).toContainText("fixture-script-1");
  await expect(task).toContainText(
    "主机 workbench-gui-host · 会话 session · 代次 1",
  );
  // 用同一会话的另一条活动任务和 127 条终态记录挤出原详情。
  const receipts = Array.from({ length: 128 }, (_, index) =>
    scriptReceipt("replacement-" + index, "workbench-gui-actor"),
  );
  receipts[0]!.state = "running";
  await publishScriptActivity(page, receipts);
  await expect(script.getByRole("status")).toContainText(
    "暂时无法查看此脚本的详情",
  );
  await expect(output).toContainText("fixture-script-1");
  await expect(output).not.toContainText("00 FF");
  await expect(task).toHaveCount(0);
  await expect(output.getByRole("heading", { name: "脚本输出" })).toBeFocused();
  await expect(
    script.getByRole("button", { name: "停止", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(script).toBeHidden();
  await openTool(page, true);
  await expect(
    editor.getByText("replacement-0", { exact: true }),
  ).toBeVisible();
  await expect(
    editor.getByRole("button", { name: "停止", exact: true }),
  ).toBeEnabled();
  expect((await submitted(page)).native).toHaveLength(1);
  expect(await scriptCancellations(page)).toEqual([]);
});

test("a replacement script closes the old task details and returns to the output heading", async ({
  page,
}) => {
  const dialog = await startTestScript(page, "held");
  const editor = dialog.locator(".cm-scroller");
  await expect
    .poll(async () => (await editor.boundingBox())?.height)
    .toBeGreaterThan(350);
  const name = "Host operation details";
  const trigger = dialog.getByRole("button", { name });
  const details = page.getByRole("dialog", { name });
  await trigger.press("Enter");
  await expect(details).toContainText("fixture-script-1");
  await page.evaluate(() => window.workbenchFixture.publishScript("script-B"));
  await expect(details).toHaveCount(0);
  await expect(
    dialog.getByRole("heading", { name: "Script output" }),
  ).toBeFocused();
  await trigger.press("Enter");
  await expect(details).toContainText("script-B");
  await expect(details).not.toContainText("fixture-script-1");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  expect(await scriptCancellations(page)).toEqual([]);
});

for (const gesture of ["pointer", "Space"] as const) {
  test(`script stop cannot transfer to another task while held (${gesture})`, async ({
    page,
  }, info) => {
    const dialog = await startTestScript(page, "held");
    const stop = dialog.getByRole("button", { name: "Stop", exact: true });
    const status = dialog.getByRole("status");
    await stop.focus();
    await stop.hover();
    if (gesture === "pointer") await page.mouse.down();
    else await page.keyboard.down("Space");
    try {
      expect(
        await page.evaluate(() =>
          window.workbenchFixture.publishScript("script-B"),
        ),
      ).toBeGreaterThan(0);
      await expect(dialog.getByText("script-B", { exact: true })).toBeVisible();
    } finally {
      if (gesture === "pointer") await page.mouse.up();
      else await page.keyboard.up("Space");
    }
    await dialog.screenshot({
      path: info.outputPath("replaced-" + gesture + ".png"),
    });
    expect(await scriptCancellations(page)).toEqual([]);
    await expect(status).toBeFocused();
    await expect(status).toHaveText("Running");
    await expect(stop).toHaveAccessibleDescription("Task · script-B");
    await stop.press("Enter");
    await expect.poll(() => scriptCancellations(page)).toEqual(["script-B"]);
    expect((await submitted(page)).native).toHaveLength(1);
  });
}

test("a script stop survives closing and reopening during cancellation authorization", async ({
  page,
}) => {
  const dialog = await openScript(page, "held", false, "cancelCheck");
  await dialog
    .getByRole("textbox", { name: "Source code" })
    .fill("export default async ({ delay }) => { await delay(30000); };");
  await dialog.getByRole("button", { name: "Review and run…" }).click();
  await page
    .getByRole("dialog", { name: "Confirm script execution" })
    .getByRole("button", { name: "Run script", exact: true })
    .click();
  const status = dialog.getByRole("status");
  const stop = dialog.getByRole("button", { name: "Stop", exact: true });
  const cancellations = () => scriptCancellations(page);
  await expect(status).toHaveText("Running");
  await stop.click();
  await expect(status).toHaveText("Requesting stop… · Running");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("cancelCheck");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openTool(page, false);
  await expect(status).toHaveText("Requesting stop… · Running");
  await dialog.screenshot({ path: test.info().outputPath("stop-pending.png") });
  await expect(stop).toBeDisabled();
  expect(await cancellations()).toEqual([]);
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  await expect.poll(cancellations).toEqual(["fixture-script-1"]);
  await expect(status).toHaveText("Stop requested");
  await expect(stop).toBeDisabled();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toHaveText("Stopped");
  expect(await cancellations()).toEqual(["fixture-script-1"]);
  expect((await submitted(page)).native).toHaveLength(1);
});

test("narrow Chinese tool reopens the active script and distinguishes requested stop from terminal", async ({
  page,
}, info) => {
  const dialog = await openScript(page, "held", true);
  const editor = dialog.getByRole("textbox", { name: "源码" });
  await editor.fill("export default ({ serial }) => serial.s");
  await editor.press("Control+End");
  await editor.press("Control+Space");
  const suggestions = dialog.getByRole("listbox", { name: "补全" });
  await expect(suggestions).toBeVisible();
  await editor.press("Escape");
  await expect(suggestions).toBeHidden();
  await editor.dispatchEvent("compositionstart");
  await editor.dispatchEvent("keydown", {
    key: "Escape",
    code: "Escape",
    isComposing: true,
  });
  await editor.dispatchEvent("compositionend");
  await expect(editor).toBeFocused();
  await editor.fill("export default async () => { return 0; };");
  await dialog.getByRole("button", { name: "确认并运行…" }).click();
  const confirmation = page.getByRole("dialog", { name: "确认运行脚本" });
  await expect(
    confirmation.getByRole("button", { name: "返回编辑" }),
  ).toBeFocused();
  await expect(confirmation).toContainText(
    "主机 workbench-gui-host · 会话 session · 代次 1",
    { timeout: 2000 },
  );
  await confirmation.screenshot({
    path: info.outputPath("script-confirmation-narrow.png"),
  });
  await confirmation.getByRole("button", { name: "运行脚本" }).click();
  await expect(dialog.getByRole("status")).toHaveText("已完成");
  await dialog.getByRole("button", { name: "确认并运行…" }).click();
  await confirmation.getByRole("button", { name: "运行脚本" }).click();
  await expect(dialog.getByRole("status")).toHaveText("执行中");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openTool(page, true);
  await expect(dialog.getByRole("status")).toHaveText("执行中");
  await expect(
    dialog.getByRole("button", { name: "确认并运行…" }),
  ).toBeDisabled();
  const stop = dialog.getByRole("button", { name: "停止", exact: true });
  await expect(stop).toBeInViewport();
  await dialog.screenshot({
    path: info.outputPath("trusted-script-narrow.png"),
  });
  await stop.click();
  await expect(dialog.getByRole("status")).toHaveText("已请求停止");
  await expect(dialog.getByRole("status")).toBeFocused();
  await expect(stop).toBeDisabled();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toHaveText("已停止");
  expect((await submitted(page)).native).toHaveLength(2);
});
