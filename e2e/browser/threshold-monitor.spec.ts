import { releaseAfterChange } from "./schedule-activation";
import { pasteLines } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import { repeatEnterAfterTab } from "./keyboard";
import type { DerivedSample } from "@serial-workbench/contracts";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { builtinAutomation, referenceAutomation } from "./json-fixtures";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { meterDefinition, meterWorkspace } from "./meter-workspace.fixture";
import { mockNotifications } from "./notifications.fixture";
import {
  publishSessionChange,
  seedWorkbenchFixture,
  waitForAutomationCancellation,
} from "./workbench.fixture";

const monitor = "swb.reference.automation.monitor";
const identity = {
  hostId: "workbench-gui-host",
  sessionId: "session",
  sessionEpoch: "1",
};

function transition(
  active: boolean,
  position = active ? 1 : 2,
  frame = active ? 2 : 6,
) {
  return {
    position: String(position),
    value: {
      active,
      field: "current",
      value: active ? 12 : 6,
      configurationRevision: "1",
      time: {
        clockId: "meter",
        sourceMonoNs: String(frame),
        receivedWallTime: "2026-12-22T13:00:0" + frame + "Z",
      },
    },
    provenance: {
      parserId: monitor,
      parserVersion: referenceAutomation.version,
      configurationDigest: "0".repeat(64),
      quality: ["complete", "transformed"],
      sources: [
        {
          ...identity,
          direction: "rx",
          eventStart: String(40 + frame),
          eventEnd: String(41 + frame),
          byteStart: String(2 * frame - 2),
          byteEnd: String(2 * frame),
        },
      ],
    },
  } satisfies DerivedSample;
}

async function openPanel(page: Page) {
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Rule triggers", exact: true })
    .click();
  return page.getByRole("dialog", { name: "Rule triggers", exact: true });
}

async function openMonitorForm(page: Page, delayAdmission = false) {
  const action = referenceAutomation.contributes.actions.find(
    (entry) => entry.actionId === monitor,
  );
  const rule = builtinAutomation.contributes.actions.find(
    (entry) => entry.actionId === "swb.builtin.automation.rule",
  );
  if (!validateActionSpec(action) || !validateActionSpec(rule))
    throw new Error("Missing monitor or rule");
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: meterWorkspace,
    sharedSettings: { runInBackground: true },
    secondDevice: {
      deviceId: "peer-device",
      hostId: "workbench-gui-host",
      systemName: "Peer serial",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
    watchSessionChanges: delayAdmission,
    automation: {
      action,
      state: "held",
      delayRuleReply: delayAdmission ? "admission" : undefined,
    },
    extraActions: [rule],
  });
  await page.setViewportSize({ width: 440, height: 780 });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const dialog = await openPanel(page);
  await dialog.getByText("Continuous field monitor", { exact: true }).click();
  await dialog.getByLabel("Alarm threshold").fill("10");
  await dialog.getByLabel("Hysteresis").fill("3");
  await expect(dialog.getByLabel("Consecutive samples")).toHaveValue("2");
  const start = dialog.getByRole("button", {
    name: "Start monitoring",
    exact: true,
  });
  await expect(start).toBeDisabled();
  const calls = () =>
    page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((c) => c.actionId === id),
      monitor,
    );
  return { dialog, start, calls };
}

for (const change of ["sound", "tray", "boundary", "collapse"] as const) {
  test(
    "monitor start ignores an earlier press after " + change,
    async ({ page }, info) => {
      const { dialog, start, calls } = await openMonitorForm(page);
      const boundary = dialog.getByRole("checkbox", {
        name: en["monitor.boundary"],
      });
      await boundary.check();
      const target =
        change === "collapse"
          ? dialog.getByText(en["monitor.title"], { exact: true })
          : change === "boundary"
            ? boundary
            : dialog.getByRole("checkbox", {
                name: en[
                  change === "sound"
                    ? "workbench.alarm.sound"
                    : "workbench.alarm.tray"
                ],
              });
      await releaseAfterChange(page, start, "pointer", async () => {
        await target.press("Space");
        if (change === "collapse" || change === "boundary") {
          if (change === "collapse") await expect(start).toBeHidden();
          else await expect(start).toBeDisabled();
          await target.press("Space");
        }
        await expect(target).toBeFocused();
      });
      await expect(target).toBeFocused();
      await expect(start).toBeEnabled();
      expect(await calls()).toEqual([]);
      await expect(dialog.getByLabel("Alarm threshold")).toHaveValue("10");
      await expect(dialog.getByText(en["monitor.recheck"])).toBeInViewport({
        ratio: 1,
      });
      if (change === "tray")
        await dialog.screenshot({
          path: info.outputPath("monitor-recheck.png"),
        });
      await page.evaluate(() => {
        window.workbenchFixture.automationCursorPosition = "63";
      });
      await start.press("Enter");
      await expect.poll(calls).toHaveLength(1);
      expect((await calls())[0]?.params.startEventSeq).toBe("64");
      await expect(
        dialog.getByText(en["monitor.running"], { exact: true }),
      ).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      const reopened = await openPanel(page);
      await expect(
        reopened.getByText(en["monitor.running"], { exact: true }),
      ).toBeVisible();
      expect(await calls()).toHaveLength(1);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    },
  );
}

test("monitor start cannot reuse Space after losing and regaining action access", async ({
  page,
}) => {
  const { dialog, start, calls } = await openMonitorForm(page);
  await dialog.getByRole("checkbox", { name: en["monitor.boundary"] }).check();
  await releaseAfterChange(page, start, "Space", async () => {
    await page.evaluate(() => {
      window.workbenchFixture.denyAutomationCheck = true;
    });
    await expect(start).toBeDisabled();
    await expect(
      dialog.getByText(en["monitor.title"], { exact: true }),
    ).toBeFocused();
    await expect(
      dialog.getByText(/Permission to run Continuous field monitor/),
    ).toBeVisible();
    await page.evaluate(() => {
      window.workbenchFixture.denyAutomationCheck = false;
    });
  });
  expect(await calls()).toEqual([]);
  await expect(dialog.getByText(en["monitor.recheck"])).toBeVisible();
  await start.press("Space");
  await expect.poll(calls).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("monitor start cancels only the pending check on dialog exit", async ({
  page,
}) => {
  const { dialog, start, calls } = await openMonitorForm(page);
  await dialog.getByRole("checkbox", { name: en["monitor.boundary"] }).check();
  await page.evaluate(() => {
    const f = window.workbenchFixture;
    f.rawCursorGate = new Promise<void>((resolve) => {
      f.releaseRawCursor = resolve;
    });
  });
  await start.press("Enter");
  await expect(
    dialog.getByText(en["monitor.checking"], { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => window.workbenchFixture.releaseRawCursor?.());
  const reopened = await openPanel(page);
  expect(await calls()).toEqual([]);
  await expect(
    reopened.getByText(en["monitor.stopped"], { exact: true }),
  ).toBeVisible();
  await reopened.getByRole("button", { name: en["monitor.reset"] }).click();
  await expect(
    reopened.getByText(en["monitor.title"], { exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("monitor start on read-only session survives dialog exit while awaiting admission", async ({
  page,
}) => {
  const { dialog, start, calls } = await openMonitorForm(page, true);
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(dialog.getByText("Read only", { exact: true })).toBeVisible();
  await dialog.getByRole("checkbox", { name: en["monitor.boundary"] }).check();
  await expect(start).toBeEnabled();
  await start.press("Space");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.automationRuleReplyHeld),
    )
    .toBe("admission");
  await expect(
    dialog.getByText(en["monitor.submitting"], { exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() =>
    window.workbenchFixture.releaseAutomationRuleReply(),
  );
  const reopened = await openPanel(page);
  await expect(
    reopened.getByText(en["monitor.running"], { exact: true }),
  ).toBeVisible();
  expect(await calls()).toHaveLength(1);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "operation.cancel",
      ),
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("editing the monitored rule invalidates the prior frame boundary confirmation", async ({
  page,
}, info) => {
  const { dialog, start, calls } = await openMonitorForm(page);
  const boundary = dialog.getByRole("checkbox", {
    name: en["monitor.boundary"],
  });
  const below = dialog.getByRole("checkbox", {
    name: en["workbench.alarm.below"],
  });
  const count = dialog.getByLabel("Consecutive samples");
  const hysteresis = dialog.getByLabel("Hysteresis");
  const limit = dialog.getByLabel("Alarm threshold");
  await boundary.check();
  await expect(start).toBeEnabled();
  await below.press("Space");
  await expect(below).toBeChecked();
  await expect(dialog).toContainText("Recovery ≥ 13");
  await expect(boundary).not.toBeChecked();
  await expect(start).toBeDisabled();
  await boundary.check();
  await pasteLines(count, "1\n2");
  await expect(count).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await expect(boundary).not.toBeChecked();
  await count.fill("2");
  await limit.selectText();
  await page.keyboard.insertText("-1.25");
  await expect(limit).toHaveValue("-1.25");
  await pasteLines(limit, "1 2");
  await expect(limit).toHaveAttribute("aria-invalid", "true");
  await expect(limit).toHaveAccessibleDescription(/numeric threshold/);
  await limit.fill("10");
  await boundary.check();
  await count.fill("10001");
  await expect(boundary).not.toBeChecked();
  await expect(start).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("monitor-invalid.png") });
  await expect(count).toHaveAccessibleDescription(
    "Enter a whole number from 1 to 10,000.",
  );
  await expect(count).toHaveAttribute("aria-invalid", "true");
  await expect(hysteresis).not.toHaveAttribute("aria-invalid", "true");
  await count.fill("2");
  await boundary.check();
  const field = dialog.getByRole("combobox", {
    name: en["workbench.alarm.field"],
  });
  await field.press("Enter");
  await page.getByRole("option", { name: "voltage", exact: true }).click();
  await expect(limit).toHaveValue("");
  await expect(hysteresis).toHaveValue("0");
  await expect(boundary).not.toBeChecked();
  await limit.fill("8");
  await expect(start).toBeDisabled();
  await boundary.check();
  await hysteresis.fill("-2");
  await expect(start).toBeDisabled();
  await expect(hysteresis).toHaveAttribute("aria-invalid", "true");
  await expect(hysteresis).toHaveAccessibleDescription(/nonnegative/);
  await auditAccessibility(page, info, "monitor-editing");
  await expect(boundary).not.toBeChecked();
  expect(await calls()).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function startMonitor(page: Page) {
  const { dialog, start, calls } = await openMonitorForm(page);
  const lastCursor = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs
          .filter((q) => q.actionId === "stream.derivedRead")
          .at(-1)?.params.after,
    );
  await page.evaluate(() => {
    window.workbenchFixture.automationCursorPosition = "40";
  });
  await dialog
    .getByRole("checkbox", { name: "Next byte starts a frame" })
    .press("Space");
  await expect(start).toBeEnabled();
  expect(await calls()).toHaveLength(0);
  await dialog
    .getByRole("checkbox", { name: en["workbench.alarm.tray"] })
    .check();
  await repeatEnterAfterTab(
    page,
    dialog.getByRole("checkbox", { name: "Next byte starts a frame" }),
    start,
  );
  await expect(start).toBeEnabled();
  expect(await calls()).toHaveLength(0);
  await start.press("Enter");
  await expect.poll(lastCursor).toBe("0");
  const [call] = await calls();
  expect(call).toMatchObject({
    target: { ...identity, kind: "session", id: identity.sessionId },
    executionMode: "independent",
    params: {
      startAtBoundary: true,
      configurationRevision: "1",
      startEventSeq: "41",
    },
  });
  expect(JSON.parse(String(call?.params.definition))).toEqual({
    protocol: JSON.parse(meterDefinition) as unknown,
    field: "current",
    high: 10,
    hysteresis: 3,
    consecutive: 2,
  });
  return { dialog, calls, lastCursor };
}

test("resumes a paused monitor and mutes alerts without losing keyboard focus or restarting", async ({
  page,
}, info) => {
  const { dialog, calls } = await startMonitor(page);
  await page.evaluate(() => {
    window.workbenchFixture.automationObserveFailures = 1;
  });
  const paused = dialog.getByText(en["monitor.interrupted"], { exact: true });
  await expect(paused).toBeVisible();
  const retry = dialog.getByRole("button", { name: en["monitor.retry"] });
  await retry.press("Enter");
  const running = dialog.getByText(en["monitor.running"], { exact: true });
  await expect(running).toBeVisible();
  await expect(running).toBeFocused();
  const mute = dialog.getByRole("button", { name: en["monitor.mute"] });
  await mute.press("Enter");
  await expect(mute).toBeHidden();
  await expect(running).toBeFocused();
  await expect(dialog.getByText(en["monitor.muted"])).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("monitor-muted.png") });
  await page.evaluate((event) => {
    window.workbenchFixture.monitorSamples = [event];
  }, transition(true));
  await expect(
    dialog.getByRole("listitem").filter({ hasText: "RX [2, 4)" }),
  ).toBeVisible();
  expect(await calls()).toHaveLength(1);
  const stop = dialog.getByRole("button", { name: en["monitor.stop"] });
  await stop.press("Enter");
  await waitForAutomationCancellation(page, "fixture-monitor");
  await expect(
    dialog.getByText(en["monitor.stopping"], { exact: true }),
  ).toBeFocused();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(
    dialog.getByText(en["monitor.stopped"], { exact: true }),
  ).toBeVisible();
  expect(await calls()).toHaveLength(1);
});

test("tests notification permission on demand without restarting the monitor or replaying the alarm", async ({
  page,
}, info) => {
  const probe = await mockNotifications(page, "delayed");
  const { dialog, calls } = await startMonitor(page);
  await page.evaluate((sample) => {
    window.workbenchFixture.backgroundRuleAlertResult = "permissionRequired";
    window.workbenchFixture.monitorSamples = [sample];
  }, transition(true));
  const check = dialog.getByRole("button", {
    name: en["desktop.testNotification"],
    exact: true,
  });
  const alarm = dialog.getByRole("listitem").filter({ hasText: "RX [2, 4)" });
  const operation = dialog.getByText("fixture-monitor", { exact: true });
  await expect(operation).toBeVisible();
  await expect(alarm).toContainText("Alarm · current 12");
  await expect(dialog).toContainText(
    en["ruleTrigger.backgroundAlert.permissionRequired"],
  );
  await expect(check).toBeEnabled();
  expect(await probe()).toEqual({ requests: 0, sent: [] });
  await check.scrollIntoViewIfNeeded();
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth <= element.clientWidth + 1,
    ),
  ).toBe(true);
  await dialog.screenshot({ path: info.outputPath("monitor-permission.png") });
  await check.press("Enter");
  await expect.poll(probe).toEqual({ requests: 1, sent: [] });
  await expect(
    dialog.getByRole("button", { name: en["desktop.notificationPending"] }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() =>
    window.dispatchEvent(new Event("grant-test-notification")),
  );
  await openPanel(page);
  await expect(check).toBeEnabled();
  expect(await probe()).toEqual({ requests: 1, sent: [] });
  await check.press("Space");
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
  await expect(check).toBeFocused();
  await expect(operation).toBeVisible();
  await expect(alarm).toContainText("Alarm · current 12");
  await expect(
    dialog.getByRole("button", { name: "Stop monitoring" }),
  ).toBeEnabled();
  expect(await calls()).toHaveLength(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
  ).toEqual(["Virtual serial Alarm · current 12"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("keeps the continuous monitor reading alarms and recoveries off-page until Host confirms cancellation", async ({
  page,
}, info) => {
  const { dialog, calls, lastCursor } = await startMonitor(page);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  const original = page.getByRole("tab", {
    name: "Meter",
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
  await draft.fill("UNSENT");
  await peer.focus();
  await page.evaluate(() => {
    window.workbenchFixture.backgroundRuleAlertResult = "submitted";
    location.hash = "#/settings";
  });
  await expect(
    page.getByRole("button", { name: "Workspace menu", exact: true }),
  ).toBeHidden();
  await page.evaluate((sample) => {
    window.workbenchFixture.monitorSamples = [sample];
  }, transition(true));
  const notice = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: "current" });
  await expect(notice).toContainText("Alarm");
  await expect(notice).toContainText("12");
  await expect.poll(lastCursor).toBe("1");
  await page.evaluate((sample) => {
    window.workbenchFixture.monitorSamples?.push(sample);
  }, transition(false));
  await expect(notice).toContainText("Recovered");
  await expect(notice).toContainText("6");
  await expect.poll(lastCursor).toBe("2");
  // One poll can contain both edges. Keep the original history and show the final state.
  const burst = [transition(true, 3, 8), transition(false, 4, 9)];
  await page.evaluate((samples) => {
    window.workbenchFixture.monitorSamples?.push(...samples);
  }, burst);
  await expect(notice).toContainText("Recovered · current 6 (Alarm 12)");
  await expect.poll(lastCursor).toBe("4");
  const activate = () =>
    page.evaluate(() => window.workbenchFixture.activateRuleAlert());
  const focusCount = () =>
    page.evaluate(() => window.workbenchFixture.ruleWindowFocus);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.backgroundRuleAlerts),
    )
    .toEqual(["Virtual serial Alarm · current 12"]);
  await activate();
  await expect(dialog).toBeVisible();
  const hit = dialog.getByRole("listitem").filter({ hasText: "RX [2, 4)" });
  await expect(hit).toBeFocused();
  await expect(hit).toContainText("Alarm · current 12");
  await expect(
    dialog.getByText("fixture-monitor", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("listitem").first()).toContainText(
    "RX [16, 18)",
  );
  await expect(notice).toBeHidden();
  await expect(hit).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: info.outputPath("monitor-return.png") });
  await page.keyboard.press("Escape");
  await expect(original).toBeFocused();
  await peer.click();
  await expect(draft).toHaveValue("UNSENT");
  await peer.focus();
  await activate();
  await expect.poll(focusCount).toBe(1);
  await expect(dialog).toBeHidden();
  await expect(peer).toHaveAttribute("aria-selected", "true");

  // The notification referred to the first hit. Quick actions should find the
  // latest alarm, even though a recovery followed it in the same batch.
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  const label = "Meter · Review latest monitor alarm";
  const review = palette.getByRole("option", { name: label, exact: true });
  await page.keyboard.press("Control+k");
  await search.fill(label);
  await expect(review).toHaveAttribute("aria-selected", "true");
  await palette.screenshot({ path: info.outputPath("monitor-search.png") });
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  const latest = dialog
    .getByRole("listitem")
    .filter({ hasText: "RX [14, 16)" });
  await expect(latest).toBeFocused();
  await expect(latest).toContainText("Alarm · current 12");
  await expect(latest).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByText("fixture-monitor", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(original).toHaveAttribute("aria-selected", "true");
  await expect(original).toBeFocused();
  expect(await focusCount()).toBe(1);
  await peer.click();
  await expect(draft).toHaveValue("UNSENT");
  await original.click();
  const toolbarReview = page.getByRole("button", {
    name: en["monitor.latestShortcut"],
    exact: true,
  });
  await toolbarReview.press("Enter");
  await expect(latest).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("monitor-latest.png") });
  await page.keyboard.press("Escape");
  await expect(toolbarReview).toBeFocused();
  const reopened = await openPanel(page);
  const events = reopened.getByRole("listitem").filter({ hasText: "RX [" });
  await expect(events).toHaveCount(4);
  await expect(events).toContainText([
    "Recovered · current 6",
    "Alarm · current 12",
    "Recovered · current 6",
    "Alarm · current 12",
  ]);
  await expect(events.last()).toContainText("RX [2, 4)");
  await expect(events.nth(2)).toContainText("RX [10, 12)");
  await expect(events.first()).toContainText("RX [16, 18)");
  await reopened.screenshot({
    path: info.outputPath("continuous-monitor.png"),
  });
  const stop = reopened.getByRole("button", {
    name: "Stop monitoring",
    exact: true,
  });
  await stop.click();
  await waitForAutomationCancellation(page, "fixture-monitor");
  const stopped = reopened.getByText("Monitoring stopped.", { exact: true });
  await expect(stopped).toBeHidden();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(stopped).toBeVisible();
  await expect(stop).toBeHidden();
  await reopened
    .getByRole("button", { name: en["monitor.reset"] })
    .press("Enter");
  await expect(events).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(reopened).toBeHidden();
  await expect(toolbarReview).toHaveCount(0);
  await peer.click();
  await expect(draft).toHaveValue("UNSENT");
  await page.keyboard.press("Control+k");
  await search.fill(label);
  await expect(review).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  expect(await calls()).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
