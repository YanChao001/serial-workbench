import { expect, test, type Page } from "@playwright/test";
import type { Operation } from "@serial-workbench/contracts";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { builtinRepeatSendAction } from "../../packages/plugin-sdk/examples/reference-automation/repeat-send-settings";
import { builtinCalendarTaskAction } from "../../packages/plugin-sdk/examples/reference-automation/calendar-settings";
import { builtinCommandSequenceAction } from "../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { builtinConnectionSequenceAction } from "../../packages/plugin-sdk/examples/reference-automation/connection-sequence-model";
import { operation } from "../../src/features/workbench/test-fixtures";
import { builtinAutomation } from "./json-fixtures";
import { releaseAfterChange } from "./schedule-activation";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";

const tools = {
  replayTransmit: {
    actionId: "replay.transmit",
    title: "Transmit recorded TX",
    stopName: "Stop transmission",
  },
  connectionSequence: {
    actionId: builtinConnectionSequenceAction,
    title: "Connection sequence",
    stopName: "Cancel",
  },
  repeatSend: {
    actionId: builtinRepeatSendAction,
    title: "Scheduled send",
    stopName: "Stop scheduled send",
  },
  calendarSchedule: {
    actionId: builtinCalendarTaskAction,
    title: "Calendar schedule",
    stopName: "Stop schedule",
  },
  commandSequence: {
    actionId: builtinCommandSequenceAction,
    title: "Command sequence",
    stopName: "Stop sequence",
  },
} as const;
type Tool = keyof typeof tools;
function task(
  tool: Tool,
  name: "A" | "B",
  actorId = "workbench-gui-actor",
): Operation {
  const sessionTask = tool !== "connectionSequence";
  const { hostId, deviceId } = fixtureDevice;
  return {
    ...operation("task-" + name),
    executionHostId: hostId,
    requestId: crypto.randomUUID(),
    actorId,
    actionId: tools[tool].actionId,
    executionMode: "independent",
    state: name === "A" ? "queued" : "running",
    acceptedAt: name === "A" ? "2026-11-08T00:00:00Z" : "2026-11-08T00:01:00Z",
    target: sessionTask
      ? {
          kind: "session",
          hostId,
          id: "session",
          sessionId: "session",
          sessionEpoch: "1",
        }
      : { kind: "device", hostId, id: deviceId },
    revealTarget: { pageId: "workbench", panelId: tool },
  };
}
async function publish(page: Page, ...tasks: Operation[]) {
  // 只等待订阅就绪。发布会推进游标，同一批不能重发。
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.watchingOperations))
    .toBe(true);
  expect(
    await page.evaluate(
      (ops) => window.workbenchFixture.emitPeerOperations(JSON.parse(ops)),
      JSON.stringify(tasks),
    ),
  ).toBeGreaterThan(0);
}
async function cancellations(page: Page) {
  return page.evaluate(() =>
    window.workbenchFixture.invocations
      .filter((call) => call.actionId === "operation.cancel")
      .map((call) => call.target.id),
  );
}

async function setup(
  page: Page,
  language: "zh" | "en",
  delay = false,
  actionId: string = builtinConnectionSequenceAction,
) {
  const action = builtinAutomation.contributes.actions.find(
    (entry) => entry.actionId === actionId,
  );
  if (!validateActionSpec(action))
    throw new Error("Missing built-in automation action: " + actionId);
  await seedWorkbenchFixture(page, {
    language,
    watchOperations: true,
    cancelPublished: true,
    watchSessionChanges: true,
    automation: {
      action,
      state: "held",
      delayFirstCancellationReply: delay,
      connectionReport: { steps: [{ kind: "open" }] },
    },
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
}
async function open(page: Page, tool: Tool, delay = false) {
  const { title, stopName, actionId } = tools[tool];
  await setup(
    page,
    "en",
    delay,
    tool === "replayTransmit" ? builtinConnectionSequenceAction : actionId,
  );
  if (tool !== "connectionSequence") {
    await page
      .getByRole("button", { name: "Open Virtual serial", exact: true })
      .click();
    await expect(
      page.getByRole("tab", { name: "Virtual serial", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .click();
    await page.getByRole("menuitem", { name: title }).click();
  } else {
    await page
      .getByRole("button", { name: "Connection parameters", exact: true })
      .click();
    await page
      .getByRole("dialog", { name: "Connection parameters" })
      .getByRole("button", { name: title })
      .click();
  }
  const dialog = page.getByRole("dialog", { name: title });
  await expect(dialog).toBeVisible();
  const stop = dialog.getByRole("button", {
    name: stopName,
    exact: true,
  });
  const status = dialog.getByRole("status");
  return { dialog, stop, status };
}
for (const tool of [
  "repeatSend",
  "calendarSchedule",
  "commandSequence",
] as const) {
  for (const input of ["Space", "pointer"] as const) {
    test(`${tool} keeps a held ${input} stop bound to the displayed schedule`, async ({
      page,
    }, info) => {
      const { dialog, stop, status } = await open(page, tool);
      const a = task(tool, "A");
      const b = task(tool, "B");
      await publish(page, a);
      await expect(status).toContainText("Task task-A");
      await releaseAfterChange(page, stop, input, async () => {
        await publish(page, { ...a, revision: "2", state: "cancelled" }, b);
        await expect(status).toContainText("Task task-B");
      });
      await dialog.screenshot({ path: info.outputPath("switched.png") });
      expect(await cancellations(page)).toEqual([]);
      await expect(status).toBeFocused();
      await expect(stop).toHaveAccessibleDescription(
        /Destination Virtual serial .*Task task-B/,
      );
      await releaseAfterChange(page, stop, input, async () => {
        const unit =
          tool === "repeatSend"
            ? "rounds"
            : tool === "calendarSchedule"
              ? "slots"
              : "steps";
        await publish(page, {
          ...b,
          revision: "2",
          progress: { completed: "1", total: "5", unit },
        });
        await expect(status).toContainText(/1 of 5|Completed steps 1/);
      });
      await expect.poll(() => cancellations(page)).toEqual(["task-B"]);
    });
  }
}

for (const tool of ["replayTransmit", "connectionSequence"] as const) {
  for (const input of ["Space", "pointer"] as const) {
    test(`${tool} keeps a held ${input} stop on its original task`, async ({
      page,
    }, info) => {
      const { dialog, stop, status } = await open(page, tool);
      if (input === "Space")
        await page.setViewportSize({ width: 420, height: 660 });
      const first = task(tool, "A");
      await publish(page, first);
      await expect(status).toContainText("Queued");
      await releaseAfterChange(page, stop, input, async () => {
        await publish(
          page,
          { ...first, state: "cancelled", revision: "2" },
          task(tool, "B"),
        );
        await expect(status).toContainText("Running");
      });
      await dialog.screenshot({ path: info.outputPath("replaced.png") });
      expect(await cancellations(page)).toEqual([]);
      await expect(status).toBeFocused();
      await expect(stop).toHaveAccessibleDescription(
        /task-B.*This window.*Virtual serial.*Running/,
      );
      if (tool === "replayTransmit")
        await expect(stop).toHaveAccessibleDescription(
          /Session session.*Epoch 1/,
        );
      await stop.press("Enter");
      await expect(status).toContainText("Stop requested");
      expect(await cancellations(page)).toEqual(["task-B"]);
      await expect(stop).toBeDisabled();
      await publish(page, {
        ...task(tool, "B"),
        state: "cancelled",
        revision: "3",
      });
      await expect(status).toHaveText("Stopped");
      await expect(stop).toHaveCount(0);
    });
  }

  test(`${tool} releases the old waiter without applying its late rejection to another task`, async ({
    page,
  }, info) => {
    const { dialog, stop, status } = await open(page, tool, true);
    const first = task(tool, "A");
    await publish(page, first);
    await stop.click();
    const held = () =>
      page.evaluate(() => window.workbenchFixture.automationCancelReplyHeld);
    await expect.poll(held).toBe(true);
    await expect(stop).toBeDisabled();
    await expect(dialog).toContainText("Requesting stop");
    await expect(status).toHaveText("Queued");
    await dialog.screenshot({ path: info.outputPath("pending.png") });
    await publish(
      page,
      { ...first, revision: "3", state: "cancelled" },
      task(tool, "B"),
    );
    await expect(status).toHaveText("Running");
    await expect(stop).toBeEnabled();
    await page.evaluate(() =>
      window.workbenchFixture.releaseAutomationCancelReply(),
    );
    await expect.poll(held).toBe(false);
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    await stop.press("Enter");
    await expect(status).toHaveText("Stop requested");
    await expect(dialog.getByRole("alert")).toHaveCount(0);
    expect(await cancellations(page)).toEqual(["task-A", "task-B"]);
  });

  test(`${tool} identifies another client's task when located from activity`, async ({
    page,
  }, info) => {
    await setup(page, "zh");
    const replay = tool === "replayTransmit";
    await expect(
      page.getByRole("button", { name: "活动", exact: true }),
    ).toBeVisible();
    await publish(page, task(tool, "B", "another-client"));
    await page.getByRole("button", { name: "活动", exact: true }).click();
    await page
      .getByRole("button", { name: "定位 task-B", exact: true })
      .press("Enter");
    const dialog = page.getByRole("dialog", {
      name: replay ? "发送式回放" : "连接时序",
      exact: true,
    });
    await expect(dialog.getByRole("status")).toHaveText("执行中");
    await page.setViewportSize({ width: 420, height: 660 });
    await expect(dialog).toContainText("其他客户端");
    await expect(dialog.getByRole("textbox")).toHaveCount(0);
    await expect(
      dialog.getByRole("button", { name: /确认并发送|连接并运行/ }),
    ).toHaveCount(0);
    const back = dialog.getByRole("button", { name: "返回活动" });
    await expect(back).toBeVisible();
    const returnToList = async () => {
      await back.press("Enter");
      await expect(
        page.getByRole("dialog", { name: "活动", exact: true }),
      ).toBeVisible();
    };
    await expect(dialog).toContainText("task-B");
    await expect(dialog.getByRole("status")).toBeInViewport({ ratio: 1 });
    expect((await dialog.boundingBox())?.height).toBeLessThan(300);
    expect(
      await page.evaluate(
        (actionId) =>
          window.workbenchFixture.invocations
            .map((item) => item.actionId)
            .filter((id) => id === actionId || id === "replay.transmit"),
        builtinConnectionSequenceAction,
      ),
    ).toEqual([]);
    await dialog.screenshot({ path: info.outputPath("peer.png") });
    expect(await cancellations(page)).toEqual([]);
    if (!replay) {
      await expect(
        dialog.getByRole("button", { name: "取消", exact: true }),
      ).toHaveCount(0);
      await expect(dialog).toContainText("Virtual serial");
      await returnToList();
      return;
    }
    const stop = dialog.getByRole("button", { name: "停止发送" });
    await expect(stop).toBeInViewport({ ratio: 1 });
    await expect(stop).toHaveAccessibleDescription(
      /task-B.*其他客户端.*会话 session.*代次 1/,
    );
    await stop.press("Enter");
    await expect(dialog.getByRole("status")).toHaveText("已请求停止");
    expect(await cancellations(page)).toEqual(["task-B"]);
    await returnToList();
  });
}
