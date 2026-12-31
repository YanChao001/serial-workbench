import { pasteLines, rejectLongHex } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import {
  builtinCalendarTaskAction,
  calendarTaskAction,
} from "../../packages/plugin-sdk/examples/reference-automation/calendar-settings";
import { builtinAutomation, referenceAutomation } from "./json-fixtures";
import {
  confirmWhilePressed,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import {
  releaseAfterEdit,
  releaseAfterGateChange,
} from "./schedule-activation";
import {
  seedWorkbenchFixture,
  publishSessionChange,
  waitForAutomationCancellation,
} from "./workbench.fixture";

const action = builtinAutomation.contributes.actions.find(
  ({ actionId }) => actionId === builtinCalendarTaskAction,
);
const reference = referenceAutomation.contributes.actions.find(
  ({ actionId }) => actionId === calendarTaskAction,
);
if (!validateActionSpec(action) || !validateActionSpec(reference))
  throw new Error("Missing a calendar schedule action");

async function openSchedule(page: Page, zh = false) {
  await page
    .getByRole("button", {
      name: zh ? "工作区菜单" : "Workspace menu",
      exact: true,
    })
    .press("ArrowDown");
  const title = zh ? "日历定时任务" : "Calendar schedule";
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title, exact: true });
}

async function openSession(page: Page, zh = false) {
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: zh ? "打开 Virtual serial" : "Open Virtual serial",
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
}

const once = "2026-12-31T08:30:00+08:00";
const end = "2026-12-31T10:00:00+08:00";

test("a signed calendar plan previews an explicit UTC instant and submits on user confirmation", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayAutomationCheck: 1 },
  });
  await openSession(page);
  await page
    .getByRole("textbox", { name: "Send draft", exact: true })
    .fill("CAL");
  const dialog = await openSchedule(page);
  const at = dialog.getByRole("textbox", { name: "Run at (with UTC offset)" });
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  await dialog
    .getByRole("button", { name: "Use bytes from send draft" })
    .click();
  await expect(
    dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }),
  ).toHaveValue("43 41 4C");
  await at.fill("2026-02-31T08:30:00+08:00");
  await expect(arm).toBeDisabled();
  await at.fill(once);
  await at.press("End");
  await withComposition(page, async (compose) => {
    await compose("yi");
    await expect(at).not.toHaveAttribute("aria-invalid", "true");
    await expect(
      dialog.getByText("2026-12-31T00:30:00.000Z · 3 B", { exact: true }),
    ).toBeVisible();
    await confirmWhilePressed(page, arm, () => compose(""));
  });
  await expect(
    dialog.getByText("2026-12-31T00:30:00.000Z · 3 B", { exact: true }),
  ).toBeVisible();
  await repeatEnterAfterTab(page, at, arm);
  const held = () =>
    page.evaluate(() => window.workbenchFixture.automationCheckHeld);
  await expect(arm).toBeFocused();
  expect(await held()).toBe(false);
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
  await expect(arm).toBeEnabled();
  await arm.press("Enter");
  await expect.poll(held).toBe(true);
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());

  await expect(dialog.getByRole("status")).toContainText(
    "Calendar schedule completed.",
  );
  await dialog.getByText("Schedule receipts", { exact: true }).click();
  await expect(
    dialog.getByText(/calendar-tx-1 · Write confirmed/),
  ).toBeVisible();
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(1);
  const observed = await page.evaluate(
    (id) => ({
      invocation: window.workbenchFixture.invocations.find(
        (call) => call.actionId === id,
      ),
      revision: window.workbenchFixture.manualSendRevision,
    }),
    builtinCalendarTaskAction,
  );
  expect(observed.invocation).toMatchObject({
    executionMode: "independent",
    target: { hostId: "workbench-gui-host", sessionEpoch: "1" },
    params: {
      schedule: { kind: "once", at: once },
      sessionRevision: observed.revision,
      bytesBase64: "Q0FM",
    },
  });
});

test("calendar keeps the entire time or cron paste and never arms a valid prefix", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 650 });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  const text = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  const at = text("Run at (with UTC offset)");
  await text("Bytes to send (HEX)").fill("01");
  const longTime = once.padEnd(35) + "invalid";
  await at.focus();
  await page.keyboard.insertText(longTime);
  await dialog.screenshot({ path: info.outputPath("calendar-time-paste.png") });
  await expect(arm).toBeDisabled({ timeout: 1200 });
  await expect(at).toHaveValue(longTime);
  await expect(at).toHaveAccessibleDescription(/UTC offset/);
  await at.fill(once);
  await expect(arm).toBeEnabled();
  await dialog.getByRole("radio", { name: "Repeat with cron" }).click();
  const expr = text("Cron expression");
  const zone = text("IANA time zone");
  const endAt = text("End at (with UTC offset)");
  const count = dialog.getByRole("spinbutton", { name: "Maximum attempts" });
  const preview = dialog.getByRole("button", { name: "Preview times" });
  await endAt.fill(end);
  await zone.fill("UTC");
  await expr.focus();
  const longCron = "* * * * *".padEnd(160) + "extra";
  await page.keyboard.insertText(longCron);
  await expect(expr).toHaveValue(longCron);
  await expect(expr).toHaveAccessibleDescription(/five|160/);
  await expect(preview).toBeDisabled();
  await expect(arm).toBeDisabled();
  await zone.fill("UTC".padEnd(100) + "wrong");
  await endAt.fill("2026-02-31T01:00:00Z");
  await count.fill("33");
  await expect(zone).toHaveAccessibleDescription(/IANA/);
  await expect(endAt).toHaveAccessibleDescription(/UTC offset/);
  await expect(count).toHaveAccessibleDescription(/1.*32/);
  await dialog.screenshot({ path: info.outputPath("calendar-fields.png") });
  await expr.fill("0 8 * * MON-FRI");
  await zone.fill("Asia/Shanghai");
  await endAt.fill(end);
  await count.fill("2");
  await expect(preview).toBeEnabled();
  await expect(arm).toBeEnabled();
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

test("calendar rejects split attempt counts instead of accepting joined digits", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog.getByRole("radio", { name: "Repeat with cron" }).click();
  const count = dialog.getByRole("spinbutton", { name: "Maximum attempts" });
  await count.fill("3");
  await count.selectText();
  await page.keyboard.insertText("1\n2");
  await expect(count).toHaveValue("");
  await count.fill("3");
  await pasteLines(count, "1\r\n2");
  await expect(count).toHaveValue("");
  await expect(count).toHaveAccessibleDescription(/1.*32/);
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

test("cron keeps upcoming slots while composing and clears them after a committed edit", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayAutomationCheck: 1 },
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog.getByRole("radio", { name: "Repeat with cron" }).click();
  const expr = dialog.getByRole("textbox", { name: "Cron expression" });
  const zone = dialog.getByRole("textbox", { name: "IANA time zone" });
  const endAt = dialog.getByRole("textbox", {
    name: "End at (with UTC offset)",
  });
  const bytes = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  const count = dialog.getByRole("spinbutton", { name: "Maximum attempts" });
  const preview = dialog.getByRole("button", { name: "Preview times" });
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  const slots = dialog
    .getByRole("list", { name: "Upcoming slots (UTC)" })
    .getByRole("listitem");
  await expr.fill("* * * * *");
  await zone.fill("UTC");
  await endAt.fill(new Date(Date.now() + 3600000).toISOString());
  await count.fill("2");
  await bytes.fill("00 FF");
  await preview.click();
  await expect(slots).toHaveCount(2);
  const times = await slots.allTextContents();
  await page.setViewportSize({ width: 440, height: 650 });
  for (const field of [zone, expr, endAt, bytes, count]) {
    const value = await field.inputValue();
    await field.press("End");
    await withComposition(page, async (compose) => {
      await compose(field === count ? "1" : "er");
      await expect(slots).toHaveText(times);
      await expect(field).not.toHaveAttribute("aria-invalid", "true");
      await expect(preview).toBeDisabled();
      await expect(
        dialog.getByRole("radio", { name: "Repeat with cron" }),
      ).toBeDisabled();
      await arm.scrollIntoViewIfNeeded();
      if (field === bytes)
        await dialog.screenshot({
          path: info.outputPath("calendar-candidate.png"),
        });
      await confirmWhilePressed(page, arm, () => compose(""));
    });
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(value);
    await expect(slots).toHaveText(times);
  }
  await bytes.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose(" AA");
    await preview.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, preview, () => commit(" BB"));
  });
  await expect(slots).toHaveCount(0);
  await expect(bytes).toHaveValue("00 FF BB");
  expect(
    await page.evaluate(() => window.workbenchFixture.automationCheckHeld),
  ).toBe(false);
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

test("cron previews show upcoming UTC slots without dispatching and clear on edits", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog.getByRole("radio", { name: "Repeat with cron" }).click();
  // Use a future whole hour to avoid a minute boundary while filling the form.
  const hour = 60 * 60 * 1000;
  const now = await page.evaluate(() => Date.now());
  const first = (Math.floor(now / hour) + 6) * hour;
  const localHour = new Date(first + 8 * hour).getUTCHours();
  const slots = [0, 1, 2].map((day) =>
    new Date(first + day * 24 * hour).toISOString(),
  );
  await dialog
    .getByRole("textbox", { name: "Cron expression" })
    .fill("0 " + localHour + " * * *");
  await dialog
    .getByRole("textbox", { name: "IANA time zone" })
    .fill("Asia/Shanghai");
  await dialog
    .getByRole("textbox", { name: "End at (with UTC offset)" })
    .fill(new Date(first + 4 * 24 * hour).toISOString());
  const count = dialog.getByRole("spinbutton", { name: "Maximum attempts" });
  const bytes = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await count.fill("4");
  await bytes.fill("FF");
  const preview = dialog.getByRole("button", { name: "Preview times" });
  const list = dialog.getByRole("list", { name: "Upcoming slots (UTC)" });
  await preview.click();
  await expect(list.getByRole("listitem")).toHaveText(slots);
  await count.fill("2");
  await expect(list).toBeHidden();
  await preview.click();
  await expect(list.getByRole("listitem")).toHaveText(slots.slice(0, 2));
  await bytes.fill("AA");
  await expect(list).toBeHidden();
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

test("cron preview explains missing time support without changing the plan", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    Reflect.deleteProperty(globalThis, "Temporal");
  });
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog.getByRole("radio", { name: "Repeat with cron" }).click();
  await dialog
    .getByRole("textbox", { name: "Cron expression" })
    .fill("* * * * *");
  await dialog.getByRole("textbox", { name: "IANA time zone" }).fill("UTC");
  await dialog
    .getByRole("textbox", { name: "End at (with UTC offset)" })
    .fill(new Date(Date.now() + 3600000).toISOString());
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("FF");
  const preview = dialog.getByRole("button", { name: "Preview times" });
  await page.setViewportSize({ width: 440, height: 650 });
  await expect(preview).toHaveCount(0);
  await expect(
    dialog.getByText(
      "This browser cannot preview cron times. The Host can still run the schedule.",
    ),
  ).toBeVisible();
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  await expect(arm).toBeEnabled();
  await expect(dialog.getByText(/· 1 B per slot$/)).toBeVisible();
  await arm.focus();
  await expect(arm).toBeInViewport();
  await dialog.screenshot({ path: info.outputPath("calendar-legacy.png") });
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

test("a cron plan survives panel close and stops by its accepted operation ID", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: { action: reference, state: "held" },
    watchSessionChanges: true,
    sendHistory: true,
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog.getByRole("radio", { name: "Repeat with cron" }).click();
  const expression = dialog.getByRole("textbox", { name: "Cron expression" });
  const timeZone = dialog.getByRole("textbox", { name: "IANA time zone" });
  await page.setViewportSize({ width: 1240, height: 800 });
  const wideExpression = await expression.boundingBox();
  const wideZone = await timeZone.boundingBox();
  if (!wideExpression || !wideZone)
    throw new Error("Missing wide cron field geometry");
  expect(wideZone.y).toBe(wideExpression.y);
  expect(wideZone.x).toBeGreaterThan(wideExpression.x + wideExpression.width);
  await page.setViewportSize({ width: 440, height: 650 });
  const narrowExpression = await expression.boundingBox();
  const narrowZone = await timeZone.boundingBox();
  if (!narrowExpression || !narrowZone)
    throw new Error("Missing narrow cron field geometry");
  expect(narrowZone.x).toBe(narrowExpression.x);
  expect(narrowZone.y).toBeGreaterThanOrEqual(
    narrowExpression.y + narrowExpression.height,
  );
  await dialog
    .getByRole("textbox", { name: "Cron expression" })
    .fill("15 8 * * MON-FRI");
  await dialog
    .getByRole("textbox", { name: "IANA time zone" })
    .fill("Asia/Shanghai");
  await dialog
    .getByRole("textbox", { name: "End at (with UTC offset)" })
    .fill(end);
  await dialog.getByRole("spinbutton", { name: "Maximum attempts" }).fill("2");
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("FF");
  await dialog.getByRole("button", { name: "Arm schedule" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "The schedule is armed on the Host.",
  );
  const status = dialog.getByRole("status");
  await expect(status).toBeInViewport();
  await status.screenshot({
    path: info.outputPath("calendar-narrow-status.png"),
  });
  await page.setViewportSize({ width: 1240, height: 800 });
  await dialog.screenshot({ path: info.outputPath("calendar-wide.png") });
  await page.setViewportSize({ width: 440, height: 650 });
  const invocation = await page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.find((call) => call.actionId === id),
    calendarTaskAction,
  );
  expect(invocation?.params).toMatchObject({
    count: 2,
    endAt: end,
    schedule: {
      kind: "cron",
      expression: "15 8 * * MON-FRI",
      timeZone: "Asia/Shanghai",
    },
  });

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(
    await page.evaluate(() => window.workbenchFixture.emitCalendarPeer()),
  ).toBeGreaterThan(0);
  await openSchedule(page);
  await expect(dialog.getByRole("status")).toContainText(
    "Task fixture-calendar",
  );
  const stop = dialog.getByRole("button", { name: "Stop schedule" });
  await expect(dialog.getByText(/Local draft/)).toBeInViewport();
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("status")).toContainText(
    "Task fixture-calendar",
  );
  await expect(stop).toBeEnabled();
  await repeatEnterAfterTab(page, dialog, stop);
  expect(await invocationCount(page, "operation.cancel")).toBe(0);
  await expect(stop).toBeEnabled();
  await stop.press("Enter");
  await waitForAutomationCancellation(page, "fixture-calendar");
  await expect(dialog.getByRole("status")).not.toContainText(
    "Host confirmed that the task stopped.",
  );
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  expect(await invocationCount(page, "operation.cancel")).toBe(1);
  expect(await invocationCount(page, calendarTaskAction)).toBe(1);
});

for (const input of ["pointer", "Space", "edit"] as const) {
  test(`calendar start press expires after a gate or draft change (${input})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 430, height: 580 });
    await seedWorkbenchFixture(page, {
      language: "zh",
      theme: "dark",
      watchSessionChanges: true,
      automation: { action, state: "held" },
    });
    await openSession(page, true);
    const dialog = await openSchedule(page, true);
    const at = dialog.getByRole("textbox", { name: "执行时间（带 UTC 偏移）" });
    const bytes = dialog.getByRole("textbox", { name: "发送字节（HEX）" });
    const start = dialog.getByRole("button", { name: "启用计划", exact: true });
    await at.fill(once);
    await bytes.fill("AA 55");
    if (input === "edit") await releaseAfterEdit(page, start, bytes, "AA 56");
    else await releaseAfterGateChange(page, start, input);

    await dialog.screenshot({ path: info.outputPath("calendar-released.png") });
    expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    const destination = dialog.locator('[id$="-destination"]');
    await expect(input === "edit" ? bytes : destination).toBeFocused();
    await expect(destination.getByRole("status")).toHaveText(
      "任务未提交。请核对目标、内容和权限后重新启动。",
    );
    await expect(at).toHaveValue(once);
    await expect(bytes).toHaveValue(input === "edit" ? "AA 56" : "AA 55");

    await start.press("Enter");
    const status = dialog.getByRole("status");
    await expect(status).toContainText("已结算 1 / 1 个时隙");
    await expect(status).toContainText("计划已在 Host 生效。");
    await expect(status).not.toContainText(/等待执行|日历定时任务已完成/);
    const stop = dialog.getByRole("button", { name: "停止计划", exact: true });
    await expect(stop).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(
        (id) =>
          window.workbenchFixture.invocations.find((c) => c.actionId === id)
            ?.params.bytesBase64,
        builtinCalendarTaskAction,
      ),
    ).toBe(input === "edit" ? "qlY=" : "qlU=");
    await dialog.screenshot({ path: info.outputPath("calendar-settled.png") });
    await stop.press("Enter");
    await waitForAutomationCancellation(page, "fixture-calendar");
    await expect(status).toContainText("正在等待 Host 停止任务");
    await page.evaluate(() =>
      window.workbenchFixture.finishAutomationCancellation(),
    );
    await expect(status).toContainText("Host 已确认任务停止。");
    expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(1);
    expect(await invocationCount(page, "operation.cancel")).toBe(1);
  });
}

test("calendar schedule blocks admission during a write conflict and retains the plan", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: { action, state: "ready" },
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  const at = dialog.getByRole("textbox", { name: "Run at (with UTC offset)" });
  const bytes = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await at.fill(once);
  await bytes.fill("AA");
  const start = dialog.getByRole("button", { name: "Arm schedule" });
  await expect(start).toBeEnabled();
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });

  await expect(start).toBeDisabled();
  await expect(
    dialog.getByText("Connection parameters need confirmation"),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("calendar-gate.png") });
  await publishSessionChange(page, 3, { txGate: "control_unknown" });
  await expect(
    dialog.getByText("Outcome unknown. Sending paused."),
  ).toBeVisible();
  await expect(start).toBeDisabled();
  await publishSessionChange(page, 4, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  await expect(start).toBeDisabled();
  await publishSessionChange(page, 5);
  await expect(start).toBeEnabled();
  await expect(at).toHaveValue(once);
  await expect(bytes).toHaveValue("AA");
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

test("a file protocol lease or changed authoritative session revision blocks schedule admission", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayAutomationCheck: 1 },
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("AA");
  await dialog.getByRole("button", { name: "Arm schedule" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = "revoking";
    window.workbenchFixture.releaseAutomationCheck();
  });

  await expect(dialog.getByRole("alert")).toContainText(
    /file protocol took exclusive control/,
  );
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
  await page.evaluate(() => {
    window.workbenchFixture.automationProtocolLease = undefined;
    window.workbenchFixture.calendarSessionRevision = "99";
  });
  await dialog.getByRole("button", { name: "Arm schedule" }).click();
  await expect(dialog.getByRole("alert")).toContainText(/changed|revision/i);
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});

async function invocationCount(page: Page, actionId: string) {
  return page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter((call) => call.actionId === id)
        .length,
    actionId,
  );
}

test("an accepted schedule waits for Host arming progress", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "held", calendarInitiallyQueued: true },
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("01");
  await dialog.getByRole("button", { name: "Arm schedule" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for the Host to arm the schedule.",
  );
  await expect(dialog.getByRole("status")).not.toContainText(
    "The schedule is armed on the Host.",
  );
  await expect(
    dialog.getByRole("button", { name: "Stop schedule" }),
  ).toBeEnabled();
});

test("a completed calendar task can reread its report without another submission", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  const status = dialog.getByRole("status");
  const field = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await field.fill("01");
  await page.evaluate(() => {
    window.workbenchFixture.automationReadFailures = 1;
  });
  await arm.click();
  const retry = dialog.getByRole("button", { name: "Check result again" });
  await expect(retry).toBeVisible();
  await expect(status).not.toContainText("Task status is unconfirmed");
  await expect(arm).toBeEnabled();
  await expect(
    dialog.getByRole("button", { name: "Stop schedule" }),
  ).toHaveCount(0);
  await expect(field).toBeEnabled();
  await retry.press("Enter");
  await expect(status).toContainText("Calendar schedule completed.");
  await expect(status).toBeFocused();
  await field.fill("02");
  await expect(status).toContainText("Last run");
  await expect(
    dialog.locator("summary").filter({ hasText: "Schedule receipts" }),
  ).toContainText("Last run");
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(1);
});

test("stopping calendar preflight keeps the draft without submitting or cancelling a Host task", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "ready", delayAutomationCheck: 1 },
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  const field = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await field.fill("0F");
  await arm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await dialog.getByRole("button", { name: "Stop schedule" }).click();
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect(dialog.getByRole("status")).toContainText(
    "The schedule was not submitted",
  );
  await expect(arm).toBeEnabled();
  await expect(field).toHaveValue("0F");
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
  expect(await invocationCount(page, "operation.cancel")).toBe(0);
});

test("a delayed calendar stop error cannot contradict confirmed cancellation", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: { action, state: "held", delayFirstCancellationReply: true },
  });
  await openSession(page);
  const dialog = await openSchedule(page);
  const status = dialog.getByRole("status");
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("02");
  await dialog.getByRole("button", { name: "Arm schedule" }).click();
  await expect(status).toContainText("The schedule is armed on the Host.");
  await dialog.getByRole("button", { name: "Stop schedule" }).click();
  const held = () =>
    page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld);
  await expect.poll(held).toBe(true);
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toContainText("Host confirmed that the task stopped.");
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationCancelReply(),
  );
  await expect.poll(held).toBe(false);
  await dialog.screenshot({ path: info.outputPath("calendar-after-stop.png") });
  await expect(dialog.getByRole("alert")).toHaveCount(0, { timeout: 1200 });
  await expect(status).toContainText("Host confirmed that the task stopped.");
  await expect(status).toBeFocused();
  expect(await invocationCount(page, "operation.cancel")).toBe(1);
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(1);
});

test("calendar observation failures leave the original task reachable in a short window", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await seedWorkbenchFixture(page, { automation: { action, state: "held" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("01");
  await page.evaluate(() => {
    window.workbenchFixture.denyAutomationObservation = true;
  });
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  const stop = dialog.getByRole("button", { name: "Stop schedule" });
  const retry = dialog.getByRole("button", { name: "Check result again" });
  const status = dialog.getByRole("status");
  await arm.click();
  await expect(retry).toBeEnabled();
  await expect(arm).toBeHidden();
  for (const button of [retry, stop]) {
    await expect(button).toHaveAccessibleDescription(
      /Destination Virtual serial · session generation 1 .*Task fixture-calendar/,
    );
  }
  const left = (await retry.boundingBox())!;
  const right = (await stop.boundingBox())!;
  expect(left.y).toBeCloseTo(right.y, 0);
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  await dialog.screenshot({ path: info.outputPath("calendar-unobserved.png") });
  await expect(dialog.getByText(/Destination Virtual serial/)).toBeInViewport({
    ratio: 1,
    timeout: 1200,
  });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(status).toBeFocused();
  await expect(status).toContainText("Task status is unconfirmed");
  await expect(status).not.toContainText("slots settled");
  await page.evaluate(() => {
    window.workbenchFixture.denyAutomationObservation = false;
  });
  await retry.click();
  await expect(status).toContainText("The schedule is armed on the Host.");
  await expect(status).toBeFocused();
  await stop.press("Enter");
  await waitForAutomationCancellation(page, "fixture-calendar");
  await expect(status).toContainText("Waiting for Host to stop");
  await expect(status).toBeFocused();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toContainText("Host confirmed that the task stopped.");
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(1);
});

test("a late cancellation error belongs to the previous task", async ({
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
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("02");
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  await arm.click();
  await expect(dialog.getByRole("status")).toContainText(
    "The schedule is armed on the Host.",
  );
  await dialog.getByRole("button", { name: "Stop schedule" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld),
    )
    .toBe(true);
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  await arm.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationCancelReply(),
  );
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld),
    )
    .toBe(false);
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect(dialog.getByRole("status")).toContainText(
    "Task fixture-calendar-2",
  );
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("an unsubmitted schedule is registered as unsaved work", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Unfinished work" }),
  ).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Calendar schedule" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Run at (with UTC offset)" }),
  ).toHaveValue(once);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Discard and continue" }).click();
  await expect(dialog).toBeHidden();
  await openSchedule(page);
  await expect(
    dialog.getByRole("textbox", { name: "Run at (with UTC offset)" }),
  ).toHaveValue("");
});

test("long HEX clears the calendar preview until corrected", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "ready" } });
  await openSession(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Run at (with UTC offset)" })
    .fill(once);
  const arm = dialog.getByRole("button", { name: "Arm schedule" });
  const field = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await rejectLongHex(field, arm);
  await expect(
    dialog.getByText(/2026-12-31T00:30:00.000Z · 2 B/),
  ).toBeVisible();
  await field.fill("4");
  await expect(dialog.getByText(/2026-12-31T00:30:00/)).toHaveCount(0);
  await expect(arm).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("calendar-invalid.png") });
  await field.fill("41 42");
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
  await arm.click();
  await expect
    .poll(() => invocationCount(page, builtinCalendarTaskAction))
    .toBe(1);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.find((call) => call.actionId === id)
          ?.params.bytesBase64,
      builtinCalendarTaskAction,
    ),
  ).toBe("QUI=");
});

test("a long HEX error stays reachable in the narrow Chinese calendar", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 640, height: 600 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    automation: { action, state: "ready" },
  });
  await openSession(page, true);
  const dialog = await openSchedule(page, true);
  await dialog
    .getByRole("textbox", { name: "执行时间（带 UTC 偏移）" })
    .fill(once);
  const field = dialog.getByRole("textbox", {
    name: "发送字节（HEX）",
    exact: true,
  });
  const arm = dialog.getByRole("button", { name: "启用计划", exact: true });
  await field.fill("41".padEnd(1024) + "42");
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription("最多 1024 个字符，含空格。");
  await expect(arm).toBeDisabled();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await dialog.screenshot({ path: info.outputPath("calendar-zh-dark.png") });
  await field.fill("41".repeat(256).padEnd(1024));
  await expect(arm).toBeEnabled();
  expect(await invocationCount(page, builtinCalendarTaskAction)).toBe(0);
});
