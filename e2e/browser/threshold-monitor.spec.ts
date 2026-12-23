import { expect, test, type Page } from "@playwright/test";
import type { DerivedSample } from "@serial-workbench/contracts";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { builtinAutomation, referenceAutomation } from "./json-fixtures";
import { meterDefinition, meterWorkspace } from "./meter-workspace.fixture";
import {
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

test("keeps the continuous monitor reading alarms and recoveries off-page until Host confirms cancellation", async ({
  page,
}, info) => {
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
    automation: { action, state: "held" },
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
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.evaluate(() => {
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
  await page.evaluate(() => {
    location.hash = "#/";
  });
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
  expect(await calls()).toHaveLength(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
