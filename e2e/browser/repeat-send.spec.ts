import {
  releaseAfterEdit,
  releaseAfterGateChange,
} from "./schedule-activation";
import { en } from "../../src/i18n/en";
import { pasteLines, rejectLongHex } from "./automation-hex";
import {
  confirmWhilePressed,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import { expect, test, type Page } from "@playwright/test";
import {
  fixtureDevice,
  publishSessionChange,
  seedWorkbenchFixture,
  waitForAutomationCancellation,
} from "./workbench.fixture";
import { builtinAutomation, referenceAutomation } from "./json-fixtures";
import {
  builtinRepeatSendAction,
  repeatSendAction,
} from "../../packages/plugin-sdk/examples/reference-automation/repeat-send-settings";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";

const action = referenceAutomation.contributes.actions.find(
  (entry) => entry.actionId === repeatSendAction,
);
if (!validateActionSpec(action))
  throw new Error("Missing reference automation action");
const builtinAction = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === builtinRepeatSendAction,
);
if (!validateActionSpec(builtinAction))
  throw new Error("Missing built-in signed automation action");

async function openSchedule(page: Page) {
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await menu.press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Scheduled send", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Scheduled send", exact: true });
}

async function openVirtualSerial(page: Page) {
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toBeVisible();
}

test("scheduled send keeps confirmed bytes and timing until a new start press", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: {
      action: builtinAction,
      state: "ready",
      delayAutomationCheck: 1,
    },
  });
  await openVirtualSerial(page);
  await page
    .getByRole("textbox", { name: "Send draft", exact: true })
    .fill("PING");
  const dialog = await openSchedule(page);
  const load = dialog.getByRole("button", {
    name: "Use bytes from send draft",
  });
  const start = dialog.getByRole("button", { name: "Start scheduled send" });
  const send = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  const period = dialog.getByRole("spinbutton", {
    name: "Period (ms)",
    exact: true,
  });
  const held = () =>
    page.evaluate(() => window.workbenchFixture.automationCheckHeld);
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ),
      builtinRepeatSendAction,
    );
  await send.fill("01 02");
  await period.fill("25");
  await send.press("End");
  const before = await send.boundingBox();
  await withComposition(page, async (compose, commit) => {
    await compose(" FF");
    await expect(send).toHaveValue("01 02 FF");
    await expect(dialog.getByText("2 B per round")).toBeVisible();
    expect(await send.boundingBox()).toEqual(before);
    await dialog.screenshot({ path: info.outputPath("repeat-candidate.png") });
    await expect(dialog.locator("code")).toHaveText("01 02");
    await expect(load).toBeDisabled();
    await confirmWhilePressed(page, start, () => commit(" FE"));
  });
  await expect(send).toBeFocused();
  await expect(send).toHaveValue("01 02 FE");
  await period.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("0");
    await expect(period).toHaveValue("250");
    await expect(start).toBeDisabled();
    await confirmWhilePressed(page, load, () => commit("0"));
  });
  await expect(period).toHaveValue("250");
  await expect(send).toHaveValue("01 02 FE");
  await dialog
    .getByText("Delay, jitter and receive conditions", { exact: true })
    .click();
  const reply = dialog.getByRole("textbox", {
    name: "Expected reply after each send (HEX)",
  });
  await reply.focus();
  await withComposition(page, async (compose) => {
    await compose("AB");
    await expect(start).toBeDisabled();
    await expect(dialog.getByRole("spinbutton")).toHaveCount(4);
    await compose("");
  });
  expect(await held()).toBe(false);
  expect(await calls()).toEqual([]);
  await start.press("Enter");
  await expect.poll(held).toBe(true);
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect.poll(calls).toHaveLength(1);
  expect((await calls())[0]?.params).toMatchObject({
    sendBase64: "AQL+",
    periodMs: 250,
  });
});

test("scheduled send previews the full draft and submits explicit independent Host work", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action: builtinAction, state: "ready" },
  });
  await openVirtualSerial(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("PING");
  const dialog = await openSchedule(page);
  const copy = dialog.getByRole("button", {
    name: "Use bytes from send draft",
  });
  const original = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await original.fill("01");
  await repeatEnterAfterTab(page, original, copy);
  await expect(original).toHaveValue("01");
  await copy.click();
  await expect(
    dialog.getByText(/Destination Virtual serial · session generation 1/),
  ).toBeVisible();
  const send = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await expect(send).toHaveValue("50 49 4E 47");
  await send.press("Enter");
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinRepeatSendAction,
    ),
  ).toBe(0);

  const start = dialog.getByRole("button", { name: "Start scheduled send" });
  await dialog
    .getByRole("spinbutton", { name: "Period (ms)", exact: true })
    .fill("0");
  await expect(start).toBeDisabled();
  await dialog
    .getByRole("spinbutton", { name: "Period (ms)", exact: true })
    .fill("250");
  await dialog.getByRole("spinbutton", { name: "Number of rounds" }).fill("2");
  await dialog
    .getByText("Delay, jitter and receive conditions", { exact: true })
    .click();
  await dialog.getByRole("spinbutton", { name: "Jitter (± ms)" }).fill("8");
  await dialog
    .getByRole("textbox", { name: "Expected reply after each send (HEX)" })
    .fill("4F 4B");
  await expect(
    dialog.getByText("4 B per round", { exact: true }),
  ).toBeVisible();
  await start.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Scheduled send completed.",
  );
  await expect(dialog.getByRole("status")).toContainText(
    "2 confirmed rounds, 0 missed slots",
  );
  const calls = await page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === id,
      ),
    builtinRepeatSendAction,
  );
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    executionMode: "independent",
    target: { id: "session", sessionId: "session", sessionEpoch: "1" },
    params: {
      sendBase64: "UElORw==",
      periodMs: 250,
      count: 2,
      jitterMs: 8,
      expectBase64: "T0s=",
    },
  });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(draft).toHaveValue("PING");
});

test("scheduled send identifies invalid numbers even with a broken frame or hidden timings", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 590 });
  await seedWorkbenchFixture(page, {
    automation: { action: builtinAction, state: "ready" },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  const run = dialog.getByRole("button", { name: "Start scheduled send" });
  const send = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  const number = (name: string) =>
    dialog.getByRole("spinbutton", { name, exact: true });
  const period = number("Period (ms)");
  const rounds = number("Number of rounds");
  await send.fill("A");
  await period.fill("9");
  await rounds.fill("65");
  await dialog.screenshot({
    path: info.outputPath("repeat-invalid-numbers.png"),
  });
  await expect(period).toHaveAccessibleDescription(/10.*60000/, {
    timeout: 1200,
  });
  await expect(rounds).toHaveAccessibleDescription(/1.*64/);
  await expect(run).toBeDisabled();
  await send.fill("AA");
  await period.fill("100");
  await rounds.fill("2");
  await expect(run).toBeEnabled();
  await rounds.selectText();
  await page.keyboard.insertText("1\n2");
  await dialog.screenshot({
    path: info.outputPath("repeat-separated-number.png"),
  });
  await expect(run).toBeDisabled({ timeout: 1200 });
  await expect(rounds).toHaveAccessibleDescription(/1.*64/);
  for (const bad of ["1 2", "1A2", "12ms", "1,2"]) {
    await rounds.fill("2");
    await pasteLines(rounds, bad);
    await expect(rounds).toHaveValue("");
    await expect(run).toBeDisabled();
  }
  await rounds.fill("2");
  await rounds.press("ArrowUp");
  await expect(rounds).toHaveValue("3");
  await rounds.press("ArrowDown");
  await expect(rounds).toHaveValue("2");
  await expect(run).toBeEnabled();
  const advanced = dialog.getByText("Delay, jitter and receive conditions", {
    exact: true,
  });
  await advanced.click();
  const jitter = number("Jitter (± ms)");
  await jitter.fill("50");
  await expect(jitter).toHaveAccessibleDescription(/0.*49/);
  await period.fill("101");
  await expect(jitter).not.toHaveAttribute("aria-invalid", "true");
  await expect(run).toBeEnabled();
  await period.fill("100");
  await dialog.getByText("Delay, jitter and receive conditions").click();
  const warning = dialog.getByText(/Check timing/);
  await expect(warning).toBeVisible();
  await expect(run).toBeDisabled();
  await warning.click();
  await jitter.fill("49");
  const delay = number("Initial delay (ms)");
  await delay.fill("-1");
  await expect(delay).toHaveAccessibleDescription(/0.*60000/);
  await delay.fill("0");
  const startOn = dialog.getByRole("textbox", {
    name: "Start after receiving (HEX)",
  });
  const reply = dialog.getByRole("textbox", {
    name: "Expected reply after each send (HEX)",
  });
  await startOn.fill("41");
  await reply.fill("42");
  const startTimeout = number("Start condition timeout (ms)");
  const replyTimeout = number("Reply timeout after write (ms)");
  await startTimeout.fill("49");
  await replyTimeout.fill("5001");
  await expect(startTimeout).toHaveAccessibleDescription(/50.*60000/);
  await expect(replyTimeout).toHaveAccessibleDescription(/50.*5000/);
  await expect(run).toBeDisabled();
  await startOn.fill("");
  await reply.fill("");
  await expect(run).toBeEnabled();
  await reply.fill("42");
  await expect(run).toBeDisabled();
  await replyTimeout.fill("5000");
  await expect(run).toBeEnabled();
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id),
      builtinRepeatSendAction,
    );
  expect(await calls()).toHaveLength(0);
  await run.click();
  await expect.poll(async () => (await calls()).length).toBe(1);
  const submitted = (await calls())[0]!.params;
  expect(submitted).toMatchObject({
    periodMs: 100,
    count: 2,
    jitterMs: 49,
    responseTimeoutMs: 5000,
  });
  expect(submitted).not.toHaveProperty("startTimeoutMs");
});

for (const input of ["pointer", "Space", "edit"] as const) {
  test(`scheduled send start press expires after a gate or draft change (${input})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 960, height: 700 });
    await seedWorkbenchFixture(page, {
      theme: "light",
      watchSessionChanges: true,
      automation: { action: builtinAction, state: "held" },
    });
    await openVirtualSerial(page);
    const dialog = await openSchedule(page);
    const bytes = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
    const period = dialog.getByRole("spinbutton", {
      name: "Period (ms)",
      exact: true,
    });
    await bytes.fill("01 FF");
    await period.fill("250");
    const start = dialog.getByRole("button", { name: "Start scheduled send" });
    const calls = () =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.invocations.filter(
            (item) => item.actionId === id,
          ),
        builtinRepeatSendAction,
      );
    if (input === "edit") await releaseAfterEdit(page, start, bytes, "01 FE");
    else await releaseAfterGateChange(page, start, input);
    await dialog.screenshot({ path: info.outputPath("repeat-released.png") });
    expect(await calls()).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await expect(bytes).toHaveValue(input === "edit" ? "01 FE" : "01 FF");
    await expect(period).toHaveValue("250");
    await expect(dialog.getByRole("status")).toHaveText(
      en["repeatSend.changed"],
    );
    await expect(
      input === "edit" ? bytes : dialog.locator('[id$="-destination"]'),
    ).toBeFocused();
    await expect(start).toHaveAccessibleDescription(
      /Destination Virtual serial · session generation 1/,
    );
    await start.press("Enter");
    await expect.poll(calls).toHaveLength(1);
    await expect(dialog.getByText(en["repeatSend.changed"])).toHaveCount(0);
    expect((await calls())[0]).toMatchObject({
      target: { sessionId: "session", sessionEpoch: "1" },
      params: { periodMs: 250, sendBase64: input === "edit" ? "Af4=" : "Af8=" },
    });
  });
}

test("scheduled send discards late approval across TX gates and protocol leases", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: {
      action: builtinAction,
      state: "held",
      delayAutomationCheck: 1,
    },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  const send = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await send.fill("01 FF");
  const start = dialog.getByRole("button", { name: "Start scheduled send" });
  const starts = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinRepeatSendAction,
    );
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });
  await expect(start).toBeDisabled();
  await expect(
    dialog.getByText("Connection parameters need confirmation"),
  ).toBeVisible();
  for (const state of ["active", "revoking"] as const) {
    await publishSessionChange(page, state === "active" ? 3 : 4, {
      lease: {
        kind: "file_protocol",
        state,
        leaseId: "transfer",
        actorId: "sender",
        sessionId: "session",
        sessionEpoch: "1",
        ownerOperationId: "operation",
        executionMode: "independent",
        expiresAtMonoNs: "5000",
      },
    });
    await expect(
      dialog.getByText(/A file protocol took exclusive control/),
    ).toBeVisible();
    await expect(start).toBeDisabled();
  }
  await publishSessionChange(page, 5);
  await expect(start).toBeEnabled();
  await repeatEnterAfterTab(page, send, start);
  expect(
    await page.evaluate(() => window.workbenchFixture.automationCheckHeld),
  ).toBe(false);
  await expect(start).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationCheckHeld),
    )
    .toBe(true);
  await publishSessionChange(page, 6, { txGate: "control_unknown" });
  const paused = dialog.getByText("Outcome unknown. Sending paused.");
  await expect(paused).toBeVisible();
  await publishSessionChange(page, 7);
  await expect(paused).toBeHidden();
  await page.evaluate(() => window.workbenchFixture.releaseAutomationCheck());
  await expect(dialog.getByRole("status")).toContainText(
    "Nothing was submitted.",
  );
  await expect(start).toBeEnabled();
  await expect(send).toHaveValue("01 FF");
  expect(await starts()).toBe(0);
  await start.click();
  await expect.poll(starts).toBe(1);
});

test("scheduled send keeps the original task across same-name sessions and late cancellation", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 960, height: 640 });
  await seedWorkbenchFixture(page, {
    automation: {
      action: builtinAction,
      state: "held",
      delayFirstCancellationReply: true,
    },
    secondDevice: { ...fixtureDevice, deviceId: "peer-device" },
  });
  await page.goto("./#/");
  const first = "Virtual serial · device";
  const peer = "Virtual serial · peer-device";
  const open = async (port: string) =>
    page.getByRole("button", { name: "Open " + port, exact: true }).click();
  await open(first);
  const dialog = await openSchedule(page);
  const input = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  const retry = dialog.getByRole("button", { name: "Check task again" });
  const stop = dialog.getByRole("button", { name: "Stop scheduled send" });
  const status = dialog.getByRole("status");
  await input.fill("CA FE");
  await page.evaluate(() => {
    window.workbenchFixture.denyAutomationObservation = true;
  });
  await dialog.getByRole("button", { name: "Start scheduled send" }).click();
  await expect(retry).toBeEnabled();
  await expect(dialog.getByText("Destination " + first)).toBeVisible();
  const close = async () => {
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  };
  await close();
  await page
    .getByRole("combobox", { name: "Choose device", exact: true })
    .click();
  await page.getByRole("option", { name: peer, exact: true }).click();
  await open(peer);
  await openSchedule(page);
  const checkPeer = async () => {
    await expect(dialog.getByText("Destination " + peer)).toBeVisible();
    await expect(input).toBeEnabled();
    await expect(retry).toBeHidden();
    await expect(stop).toBeHidden();
    await expect(dialog).not.toContainText("fixture-repeat");
  };
  await checkPeer();
  await close();
  const switchTo = async (port: string) => {
    await page.getByRole("tab", { name: port, exact: true }).click();
    await openSchedule(page);
  };
  await switchTo(first);
  await page.setViewportSize({ width: 375, height: 420 });
  await expect(retry).toBeEnabled();
  await expect(retry).toBeFocused();
  const destination =
    /Destination Virtual serial · device · session generation 1 .*Task fixture-repeat/;
  for (const button of [retry, stop])
    await expect(button).toHaveAccessibleDescription(destination);
  await expect(
    dialog.getByRole("button", { name: "Start scheduled send" }),
  ).toBeHidden();
  await dialog.screenshot({ path: info.outputPath("same-name-recheck.png") });
  expect((await retry.boundingBox())!.y).toBeCloseTo(
    (await stop.boundingBox())!.y,
    0,
  );
  await expect(dialog.getByText("Destination " + first)).toBeInViewport({
    ratio: 1,
  });
  await expect(stop).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => {
    window.workbenchFixture.denyAutomationObservation = false;
  });
  await retry.press("Enter");
  await expect(status).toContainText("1 of 5 rounds confirmed");
  await stop.press("Enter");
  await waitForAutomationCancellation(page, "fixture-repeat");
  const held = () =>
    page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld);
  await expect.poll(held).toBe(true);
  await expect(status).toContainText("Waiting for Host to stop");
  await close();
  await page.setViewportSize({ width: 960, height: 640 });
  await switchTo(peer);
  await checkPeer();
  await input.fill("BB");
  await expect(
    dialog.getByRole("button", { name: "Start scheduled send" }),
  ).toHaveAccessibleDescription(
    "Destination " + peer + " · session generation 1",
  );
  await page.evaluate(() => {
    window.workbenchFixture.finishAutomationCancellation();
    window.workbenchFixture.releaseAutomationCancelReply();
  });
  await expect.poll(held).toBe(false);
  await checkPeer();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(input).toHaveValue("BB");
  await expect(input).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("same-name-peer.png") });
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Discard and continue" }).click();
  await expect(dialog).toBeHidden();
  await switchTo(first);
  await retry.press("Enter");
  await expect(status).toContainText("Host confirmed that the task stopped.");
  await expect(input).toBeEnabled();
  const calls = await page.evaluate(
    (actionId) =>
      window.workbenchFixture.invocations
        .filter(
          (c) => c.actionId === actionId || c.actionId === "operation.cancel",
        )
        .map((c) => [c.actionId, c.target.id]),
    builtinRepeatSendAction,
  );
  expect(calls).toEqual([
    [builtinRepeatSendAction, "session"],
    ["operation.cancel", "fixture-repeat"],
  ]);
});

test("scheduled send recovers the accepted task on reopening and waits for actual cancellation", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    watchSessionChanges: true,
    automation: { action, state: "held" },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  await dialog
    .getByRole("textbox", { name: "Bytes to send (HEX)" })
    .fill("00 FF");
  await dialog.getByRole("button", { name: "Start scheduled send" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    "1 of 5 rounds confirmed",
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await publishSessionChange(page, 2, { txGate: "control_unknown" });
  await openSchedule(page);
  await expect(
    dialog.getByText("Outcome unknown. Sending paused."),
  ).toBeVisible();
  const stop = dialog.getByRole("button", { name: "Stop scheduled send" });
  await expect(stop).toBeEnabled();
  await repeatEnterAfterTab(page, dialog, stop);
  await expect(stop).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.some(
        (call) => call.actionId === "operation.cancel",
      ),
    ),
  ).toBe(false);
  await stop.press("Enter");
  await expect(dialog.getByRole("status")).toContainText(
    "Waiting for Host to stop the task",
  );
  await waitForAutomationCancellation(page, "fixture-repeat");
  await expect(dialog.getByRole("status")).not.toContainText(
    "Host confirmed that the task stopped.",
  );
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      repeatSendAction,
    ),
  ).toBe(1);
});

test("a lost scheduled send observation blocks restarting across reopen and rechecks only the original task", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 420 });
  await seedWorkbenchFixture(page, {
    automation: { action: builtinAction, state: "held" },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  const input = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await input.fill("CA FE");
  const start = dialog.getByRole("button", { name: "Start scheduled send" });
  const retry = dialog.getByRole("button", { name: "Check task again" });
  const stop = dialog.getByRole("button", { name: "Stop scheduled send" });
  await page.evaluate(() => {
    window.workbenchFixture.denyAutomationObservation = true;
  });
  await start.click();
  await expect(dialog.getByRole("status")).toContainText("fixture-repeat");
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.queryInputs.some(
          (q) =>
            q.actionId === "operation.get" &&
            q.params.operationId === "fixture-repeat",
        ),
      ),
    )
    .toBe(true);
  await expect(dialog.getByRole("status")).toContainText(
    /not authorized|permissions/i,
  );
  await expect(start).toBeHidden();
  await expect(retry).toBeEnabled();
  const status = dialog.getByRole("status");
  const target = dialog.getByText(/Destination Virtual serial/);
  await dialog.screenshot({ path: info.outputPath("repeat-unobserved.png") });
  await expect(target).toBeInViewport({ ratio: 1, timeout: 1200 });
  await expect(stop).toBeInViewport({ ratio: 1, timeout: 1200 });
  await expect(status).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openSchedule(page);
  await expect(dialog.getByRole("status")).toContainText("fixture-repeat");
  await expect(input).toBeDisabled();
  await expect(retry).toBeEnabled();
  await expect(dialog.getByText(/Local draft/)).toBeInViewport();
  await page.evaluate(() => {
    window.workbenchFixture.denyAutomationObservation = false;
  });
  await retry.press("Enter");
  await expect(retry).toBeHidden();
  await expect(status).toBeFocused();
  await expect(stop).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("status")).toContainText(
    "1 of 5 rounds confirmed",
  );
  await stop.click();
  await waitForAutomationCancellation(page, "fixture-repeat");
  await expect(status).toBeFocused();
  await expect(status).toContainText("Waiting for Host to stop");
  await dialog.screenshot({ path: info.outputPath("repeat-stopping.png") });
  await expect(input).toBeDisabled();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(dialog.getByRole("status")).toContainText(
    "Host confirmed that the task stopped.",
  );
  await expect(input).toBeEnabled();
  await expect(dialog.getByText(/Local draft/)).toHaveCount(0);
  await input.fill("CA FE");
  await expect(start).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Discard and continue" }).click();
  await expect(dialog).toBeHidden();
  await openSchedule(page);
  await expect(input).toBeEnabled();
  await expect(retry).toBeHidden();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinRepeatSendAction,
    ),
  ).toBe(1);
});

test("rechecking a restored send can settle before the stop reply", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: {
      action: builtinAction,
      state: "held",
      delayFirstCancellationReply: true,
    },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  const input = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  await input.fill("CA FE");
  const start = dialog.getByRole("button", { name: "Start scheduled send" });
  await start.click();
  const status = dialog.getByRole("status");
  await expect(status).toContainText("1 of 5 rounds confirmed");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openSchedule(page);
  const retry = dialog.getByRole("button", { name: "Check task again" });
  await expect(retry).toBeEnabled();
  await dialog.getByRole("button", { name: "Stop scheduled send" }).click();
  const held = () =>
    page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld);
  await expect.poll(held).toBe(true);
  await expect(status).toContainText("Waiting for Host to stop");
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await retry.click();
  await expect(status).toContainText("Host confirmed that the task stopped.");
  await expect(input).toBeEnabled();
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationCancelReply(),
  );
  await expect.poll(held).toBe(false);
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(status).toContainText("Host confirmed that the task stopped.");
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id),
      builtinRepeatSendAction,
    ),
  ).toHaveLength(1);
});

test("scheduled send leaves device admission untouched when the selected actor is denied", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { automation: { action, state: "denied" } });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  await dialog.getByRole("textbox", { name: "Bytes to send (HEX)" }).fill("AA");
  await dialog.getByRole("button", { name: "Start scheduled send" }).click();
  await expect(dialog.getByRole("status")).toContainText(
    /not authorized|permissions/i,
  );
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      repeatSendAction,
    ),
  ).toBe(0);
});

test("scheduled send retains unsent frames and timing until explicit discard", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    automation: { action: builtinAction, state: "ready" },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  const payload = dialog.getByRole("textbox", { name: "Bytes to send (HEX)" });
  const period = dialog.getByRole("spinbutton", { name: "Period (ms)" });
  await payload.fill("AA 55");
  await period.fill("314");
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("heading", { name: "Unfinished work" }),
  ).toBeVisible();
  await expect(
    page.getByRole("listitem").filter({ hasText: "Scheduled send" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(payload).toHaveValue("AA 55");
  await expect(period).toHaveValue("314");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Discard and continue" }).click();
  await expect(dialog).toBeHidden();
  await openSchedule(page);
  await expect(payload).toHaveValue("");
  await expect(period).toHaveValue("1000");
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ).length,
      builtinRepeatSendAction,
    ),
  ).toBe(0);
});

test("long HEX in any scheduled send frame cannot dispatch a valid prefix", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    automation: { action: builtinAction, state: "ready" },
  });
  await openVirtualSerial(page);
  const dialog = await openSchedule(page);
  const start = dialog.getByRole("button", { name: "Start scheduled send" });
  await dialog
    .getByText("Delay, jitter and receive conditions", { exact: true })
    .click();
  for (const name of [
    "Bytes to send (HEX)",
    "Start after receiving (HEX)",
    "Stop after receiving (HEX)",
    "Expected reply after each send (HEX)",
  ]) {
    await rejectLongHex(dialog.getByRole("textbox", { name }), start);
  }
  const condition = dialog.getByRole("textbox", {
    name: "Stop after receiving (HEX)",
  });
  await condition.fill("4");
  await dialog.getByText(/^Delay, jitter and receive conditions/).click();
  await expect(dialog.getByText("Check the HEX conditions")).toBeVisible();
  await expect(start).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("repeat-collapsed.png") });
  await dialog.getByText("Check the HEX conditions").click();
  await condition.fill("41 42");
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === id,
        ),
      builtinRepeatSendAction,
    );
  expect(await calls()).toHaveLength(0);
  await start.click();
  await expect.poll(calls).toHaveLength(1);
  expect((await calls())[0]?.params).toMatchObject({
    sendBase64: "QUI=",
    startOnBase64: "QUI=",
    stopOnBase64: "QUI=",
    expectBase64: "QUI=",
  });
});
