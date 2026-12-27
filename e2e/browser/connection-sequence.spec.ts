import { pasteLines } from "./automation-hex";
import { expect, test } from "@playwright/test";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import { builtinConnectionSequenceAction } from "../../packages/plugin-sdk/examples/reference-automation/connection-sequence-model";
import { builtinAutomation } from "./json-fixtures";
import {
  seedWorkbenchFixture,
  waitForAutomationCancellation,
} from "./workbench.fixture";

const action = builtinAutomation.contributes.actions.find(
  (entry) => entry.actionId === builtinConnectionSequenceAction,
);
if (!validateActionSpec(action))
  throw new Error("Missing built-in connection sequence action");

test("hardware flow owns RTS and cancelling a reordered sequence retains its opening receipt", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    automation: {
      action,
      state: "held",
      connectionReport: {
        steps: [{ kind: "open" }, { kind: "delay" }, { kind: "line" }],
      },
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Connection parameters", exact: true })
    .click();
  const parameters = page.getByRole("dialog", {
    name: "Connection parameters",
  });
  await parameters.getByRole("combobox", { name: "Flow control" }).click();
  await page.getByRole("option", { name: "RTS/CTS", exact: true }).click();
  await parameters.getByRole("button", { name: "Connection sequence" }).click();

  const tool = page.getByRole("dialog", { name: "Connection sequence" });
  const start = tool.getByRole("button", { name: "Open and run" });
  const add = tool.getByRole("button", { name: "Add step" });
  const step = (number: number) =>
    tool.getByRole("combobox", { name: `Step ${number}`, exact: true });
  const remove = tool.getByRole("button", { name: "Remove step" });
  for (const number of [1, 2, 3]) {
    await add.press("Enter");
    await expect(step(number)).toBeFocused();
  }
  const down = tool.getByRole("button", { name: "Move step down" });
  await down.first().focus();
  await page.keyboard.down("Enter");
  await expect(down.nth(1)).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(down.nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(step(3)).toBeFocused();
  await remove.nth(1).press("Enter");
  await expect(step(2)).toBeFocused();
  await remove.last().press("Enter");
  await expect(step(1)).toBeFocused();
  await remove.first().press("Enter");
  await expect(add).toBeFocused();
  await expect(start).toBeDisabled();
  await add.click();
  const line = tool.getByRole("combobox", { name: "Control line" });
  await line.click();
  await page.getByRole("option", { name: "RTS", exact: true }).click();
  await expect(start).toBeDisabled();
  await expect(line).toHaveAccessibleDescription(
    "Step 1 · RTS/CTS controls RTS. Choose the other control line.",
  );
  await line.click();
  await page.getByRole("option", { name: "DTR", exact: true }).click();
  await expect(start).toBeEnabled();
  await add.click();
  await tool.getByRole("combobox", { name: "Step 2", exact: true }).click();
  await page.getByRole("option", { name: "Wait", exact: true }).click();
  const delay = tool.getByRole("textbox", { name: "Wait (ms)" });
  await pasteLines(delay, "1\n2");
  await expect(delay).toHaveValue("1 2");
  await expect(delay).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await delay.fill("0");
  await expect(delay).toHaveAccessibleDescription(/1 to 15000/);
  await expect(start).toBeDisabled();
  await delay.fill("1250");
  await tool
    .getByRole("button", { name: "Move step up" })
    .last()
    .press("Enter");
  await expect(step(1)).toBeFocused();
  await expect(
    tool.getByRole("combobox", { name: "Step 1", exact: true }),
  ).toHaveText("Wait");
  await expect(delay).toHaveValue("1250");
  await start.click();
  const cancel = tool.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeEnabled();
  await expect(delay).toBeDisabled();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId === id)
          .map((call) => call.params.definition),
      builtinConnectionSequenceAction,
    ),
  ).toEqual([
    {
      version: 1,
      beforeOpenMs: 0,
      steps: [
        { kind: "delay", milliseconds: 1250 },
        { kind: "line", line: "dtr", value: false },
      ],
    },
  ]);
  await cancel.click();
  await waitForAutomationCancellation(page, "fixture-connection-sequence");
  const status = tool.getByRole("status");
  await expect(status).toContainText("Stop requested");
  await expect(cancel).toBeDisabled();
  await expect(start).toBeDisabled();
  await page.evaluate(() =>
    window.workbenchFixture.finishAutomationCancellation(),
  );
  await expect(status).toHaveText("Stopped");
  const receipts = tool
    .getByRole("region", { name: "Results" })
    .getByRole("listitem");
  await expect(receipts).toHaveCount(1);
  await expect(receipts).toHaveText("Open device · Child operation Completed");
  await tool.getByRole("button", { name: "Show session" }).click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
});

test("移除最后一步后长按不会重新添加，恢复空白后可以直接关闭", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 680 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
    automation: {
      action,
      state: "ready",
      connectionReport: { steps: [{ kind: "open" }] },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "连接参数", exact: true }).click();
  const parameters = page.getByRole("dialog", { name: "连接参数" });
  await parameters.getByRole("combobox", { name: "流控" }).click();
  await page.getByRole("option", { name: "DSR/DTR", exact: true }).click();
  await parameters.getByRole("button", { name: "连接时序" }).click();
  const tool = page.getByRole("dialog", { name: "连接时序" });
  const add = tool.getByRole("button", { name: "添加步骤" });
  const start = tool.getByRole("button", { name: "连接并运行" });
  await add.click();
  await expect(
    tool.getByRole("combobox", { name: "控制线" }),
  ).toHaveAccessibleDescription(/第 1 步.*DSR\/DTR 流控已占用 DTR/);
  await expect(start).toBeDisabled();
  await tool.getByRole("combobox", { name: "第 1 步" }).click();
  await page.getByRole("option", { name: "等待", exact: true }).click();
  await tool
    .getByRole("textbox", { name: "等待（ms）", exact: true })
    .fill("15000");
  await add.click();
  await tool.getByRole("combobox", { name: "第 2 步" }).click();
  await page.getByRole("option", { name: "等待就绪字节" }).click();
  await tool.getByRole("textbox", { name: "HEX 字节" }).fill("AA");
  const timeout = tool.getByRole("textbox", { name: "超时（ms）" });
  await timeout.fill("9000");
  await expect(start).toBeEnabled();
  await timeout.fill("9001");
  await expect(start).toBeDisabled();
  await expect(tool.getByText(/24001 ms.*24000 ms/)).toBeInViewport();
  await expect(start).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("connection-total.png") });
  const remove = tool.getByRole("button", { name: "移除步骤" });
  await remove.last().click();
  await remove.first().focus();
  await page.keyboard.down("Enter");
  await expect(add).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(remove).toHaveCount(0);
  await expect(start).toBeDisabled();
  await expect(tool.getByText(/添加步骤，或设置/)).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(tool).toHaveCount(0);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations.filter((v) => v.actionId === id),
      builtinConnectionSequenceAction,
    ),
  ).toEqual([]);
});

test("connection parameters can preview, confirm and reopen one ordered startup task", async ({
  page,
}, info) => {
  const hostId = "workbench-gui-host";
  const connectionReport = {
    outcome: "completed",
    session: {
      hostId,
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    },
    steps: [
      { kind: "before_open", state: "succeeded" },
      { kind: "open", state: "succeeded", operationId: "open" },
      { kind: "send", state: "succeeded", operationId: "wake" },
      {
        kind: "ready",
        state: "succeeded",
        source: {
          hostId,
          sessionId: "session",
          sessionEpoch: "1",
          direction: "rx",
          eventStart: "3",
          eventEnd: "4",
          byteStart: "0",
          byteEnd: "2",
        },
      },
    ],
  };
  await page.setViewportSize({ width: 420, height: 680 });
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    automation: { action, state: "ready", connectionReport },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Connection parameters", exact: true })
    .click();
  await page
    .getByRole("dialog", { name: "Connection parameters", exact: true })
    .getByRole("button", { name: "Connection sequence", exact: true })
    .click();

  const tool = page.getByRole("dialog", { name: "Connection sequence" });
  const start = tool.getByRole("button", { name: "Open and run" });
  const add = tool.getByRole("button", { name: "Add step" });
  await expect(tool.getByText("Virtual serial", { exact: true })).toBeVisible();
  await expect(start).toBeDisabled();
  await expect(start).toBeInViewport();
  const dialogBounds = await tool.boundingBox();
  const runBounds = await start.boundingBox();
  const before = tool.getByRole("textbox", {
    name: "Wait before opening (ms)",
  });
  await pasteLines(before, "1\n2");
  await expect(before).toHaveValue("1 2");
  await expect(before).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await before.fill("30001");
  await expect(before).toHaveAccessibleDescription(/0 to 30000/);
  await expect(start).toBeDisabled();
  await before.fill("30000");
  await expect(start).toBeEnabled();
  await before.fill("100");
  await add.click();
  const firstStep = tool.getByRole("combobox", { name: "Step 1", exact: true });
  await expect(firstStep).toBeFocused();
  await firstStep.click();
  await expect(page.getByRole("listbox")).toBeVisible();
  const frame = page.locator('[data-slot="dialog-content"]');
  expect(await frame.boundingBox()).toEqual(dialogBounds);
  expect(
    await frame.getByText("Open and run", { exact: true }).boundingBox(),
  ).toEqual(runBounds);
  await page
    .getByRole("option", { name: "Send wake bytes", exact: true })
    .click();
  const wake = tool.getByRole("textbox", { name: "HEX bytes" }).first();
  await wake.fill("A!");
  await expect(start).toBeDisabled();
  await expect(wake).toHaveAccessibleDescription(/1 to 256 complete HEX bytes/);
  await wake.fill("A5".repeat(257));
  await expect(wake).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await wake.fill("a5");
  await expect(wake).not.toHaveAttribute("aria-invalid", "true");
  await expect(wake).toHaveValue("a5");

  await add.click();
  await tool.getByRole("combobox", { name: "Step 2", exact: true }).click();
  await page
    .getByRole("option", { name: "Wait for ready bytes", exact: true })
    .click();
  const ready = tool.getByRole("textbox", { name: "HEX bytes" }).last();
  await ready.fill("4f 4b");
  const timeout = tool.getByRole("textbox", { name: "Timeout (ms)" });
  await pasteLines(timeout, "1\n2");
  await expect(timeout).toHaveValue("1 2");
  await expect(timeout).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await timeout.fill("15001");
  await expect(timeout).toHaveAccessibleDescription(
    /Step 2.*Timeout.*1 to 15000/,
  );
  await expect(ready).not.toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await timeout.fill("1000");
  await expect(start).toBeEnabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(ready).toBeInViewport({ ratio: 1 });
  expect(await tool.boundingBox()).toEqual(dialogBounds);
  expect(await start.boundingBox()).toEqual(runBounds);

  const invocations = () =>
    page.evaluate(
      (actionId) =>
        window.workbenchFixture.invocations.filter(
          (value) => value.actionId === actionId,
        ),
      builtinConnectionSequenceAction,
    );
  expect(await invocations()).toEqual([]);
  await page.screenshot({
    path: info.outputPath("connection-sequence-narrow.png"),
  });
  await page.setViewportSize({ width: 1240, height: 800 });
  await expect(start).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("connection-sequence-wide.png"),
  });

  await start.click();
  const receipts = tool.getByRole("region", { name: "Results" });
  const status = tool.getByRole("status");
  await expect(status).toHaveText("Connection sequence completed.");
  await expect(status).toBeInViewport();
  await expect(receipts.getByText(/Matched 2 B/)).toBeVisible();
  expect(await invocations()).toEqual([
    expect.objectContaining({
      actionId: builtinConnectionSequenceAction,
      executionMode: "independent",
      target: expect.objectContaining({ hostId, kind: "device" }),
      params: expect.objectContaining({
        definition: {
          version: 1,
          beforeOpenMs: 100,
          steps: [
            { kind: "send", bytesBase64: "pQ==" },
            { kind: "ready", bytesBase64: "T0s=", timeoutMs: 1000 },
          ],
        },
      }),
    }),
  ]);

  await page.keyboard.press("Escape");
  await expect(tool).toBeHidden();
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: "Connection sequence", exact: true })
    .click();
  await expect(status).toHaveText("Connection sequence completed.");
  expect(await invocations()).toHaveLength(1);
  await tool.getByRole("button", { name: "Show session", exact: true }).click();
  await expect(tool).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  expect(await invocations()).toHaveLength(1);
});
