/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import type { Operation } from "@serial-workbench/contracts";
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { publishSessionChange } from "./workbench.fixture";
import { auditAccessibility } from "./accessibility";
import {
  checkProtocolInput,
  openProtocolTransfer,
  showProtocolTransfer,
  transferFile,
} from "./file-transfer.fixture";

for (const zh of [true, false]) {
  test(`reopening a running file protocol selects its session task and cancels only that transfer (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const t = zh ? zhCN : en;
    await page.setViewportSize(
      zh ? { width: 386, height: 500 } : { width: 1180, height: 740 },
    );
    const dialog = await openProtocolTransfer(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      watchOperations: true,
      cancelPublished: true,
    });
    const raw = dialog.getByRole("tab", {
      name: t["workbench.xmodem.raw"],
      exact: true,
    });
    const tab = dialog.getByRole("tab", { name: "XMODEM" });
    const panel = dialog.getByRole("tabpanel", { name: "XMODEM" });
    const stop = panel.getByRole("button", {
      name: t["workbench.cancel"],
      exact: true,
    });
    const hostId = "workbench-gui-host";
    const id = "internal-00000001-0001-4000-8000-000000000123";
    const task: Operation = {
      ...operation(id),
      executionHostId: hostId,
      requestId: crypto.randomUUID(),
      actorId: zh ? "workbench-gui-actor" : "other-window",
      owner: { kind: "host", id: hostId },
      actionId: "swb.builtin.file-protocol.xmodem-receive",
      target: {
        kind: "session",
        hostId,
        id: "session",
        sessionId: "session",
        sessionEpoch: "1",
      },
      executionMode: "independent",
      state: "running",
      progress: { completed: "200", total: "800", unit: "bytes" },
    };
    async function publish(...ops: Operation[]) {
      expect(
        await page.evaluate(
          (data) =>
            window.workbenchFixture.emitPeerOperations(JSON.parse(data)),
          JSON.stringify(ops),
        ),
      ).toBeGreaterThan(0);
    }
    const cancellations = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId === "operation.cancel")
          .map((call) => call.target.id),
      );
    await expect(raw).toHaveAttribute("aria-selected", "true");
    await publish(
      {
        ...task,
        operationId: "old-session",
        rootOperationId: "old-session",
        requestId: crypto.randomUUID(),
        actionId: "swb.builtin.file-protocol.ymodem-send",
        target: { ...task.target, sessionEpoch: "2" },
      },
      task,
    );
    await tab.click();
    await expect(stop).toBeEnabled();
    await dialog.screenshot({ path: info.outputPath("task.png") });
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await showProtocolTransfer(page, zh);
    await expect(tab).toHaveAttribute("aria-selected", "true");
    await expect(panel).not.toContainText(id);
    const origin = zh
      ? t["workbench.operation.thisClient"]
      : t["workbench.operation.otherClient"];
    await expect(panel).toContainText(origin);
    await expect(panel).toContainText("200 B / 800 B");
    await expect(stop).toHaveAccessibleDescription(
      new RegExp(
        t["workbench.xmodem.startReceive"] + ".*" + origin + ".*Virtual serial",
      ),
    );
    await expect(stop).toBeInViewport({ ratio: 1 });
    await raw.click();
    await publish({
      ...task,
      revision: "2",
      progress: { completed: "400", total: "800", unit: "bytes" },
    });
    await expect(
      dialog.getByText("400 B / 800 B", { exact: true }),
    ).toBeAttached();
    await expect(raw).toBeFocused();
    await expect(raw).toHaveAttribute("aria-selected", "true");
    await tab.click();
    await expect(panel.getByRole("progressbar")).toHaveAttribute(
      "aria-valuetext",
      "400 B / 800 B",
    );
    await dialog.screenshot({ path: info.outputPath("resumed.png") });
    expect(await cancellations()).toEqual([]);
    await stop.press("Enter");
    await expect.poll(cancellations).toEqual([id]);
    await expect(stop).toBeDisabled();
    await expect(
      panel.getByText(t["workbench.operation.cancelRequested"], {
        exact: true,
      }),
    ).toHaveCount(1);
    await expect(panel).not.toContainText(t["workbench.operation.cancelled"]);
    await publish({
      ...task,
      revision: "4",
      state: "cancelled",
      progress: { completed: "400", total: "800", unit: "bytes" },
    });
    await expect(panel).toContainText(t["workbench.operation.cancelled"]);
    await expect(stop).toHaveCount(0);
    await expect(panel).toContainText("400 B / 800 B");
    await dialog.screenshot({ path: info.outputPath("stopped.png") });
    expect(await cancellations()).toEqual([id]);
  });
}

test("XMODEM releases a pending save location after write access changes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const destination = transferFile("xmodem-old", "received.bin", "0");
  const dialog = await openProtocolTransfer(page, {
    captureTarget: destination,
    watchSessionChanges: true,
  });
  await dialog.getByRole("tab", { name: "XMODEM", exact: true }).click();
  const panel = dialog.getByRole("tabpanel", { name: "XMODEM", exact: true });
  await panel.getByRole("radio", { name: "Receive", exact: true }).click();
  const pick = panel.getByRole("button", { name: "Choose save location" });
  const location = panel.getByRole("textbox", { name: "Save location" });
  const receive = panel.getByRole("button", { name: "Receive with XMODEM" });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextProtocolTarget = true;
  });
  await pick.press("Enter");
  await expect(pick).toBeDisabled();
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.releaseProtocolTarget),
    )
    .toBe(true);
  await dialog.screenshot({ path: info.outputPath("save-pending.png") });
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(receive).toHaveAccessibleDescription("Read only");
  await publishSessionChange(page, 3);
  await expect(receive).not.toHaveAccessibleDescription("Read only");
  await dialog.screenshot({ path: info.outputPath("save-restored.png") });
  await expect(pick).toBeEnabled({ timeout: 2000 });
  await expect(receive).toHaveAccessibleDescription(/Stopped waiting/);
  await page.evaluate(() => window.workbenchFixture.releaseProtocolTarget?.());
  await expect(location).toHaveValue("");
  await expect(receive).toBeDisabled();
  await pick.press("Enter");
  await expect(location).toHaveValue(destination.name);
  await expect(receive).toBeEnabled();
  await expect(pick).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("swb.builtin.file-protocol."),
      ),
    ),
  ).toEqual([]);
  await auditAccessibility(page, info, "xmodem-save-restored");
});

test("XMODEM drops a pending start when write access changes during cursor lookup", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const source = transferFile("xmodem-hold", "board-v3.bin", "1025");
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
    watchSessionChanges: true,
  });
  await dialog.getByRole("tab", { name: "XMODEM", exact: true }).click();
  const panel = dialog.getByRole("tabpanel", { name: "XMODEM", exact: true });
  await panel.getByRole("button", { name: "Select source file" }).click();
  const send = panel.getByRole("button", { name: "Send with XMODEM" });
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("swb.builtin.file-protocol."),
      ),
    );
  const initial = await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.rawCursorGate = new Promise((resolve) => {
      fixture.releaseRawCursor = resolve;
    });
    return fixture.hostQueries.filter((action) => action === "stream.cursor")
      .length;
  });
  await send.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (action) => action === "stream.cursor",
          ).length,
      ),
    )
    .toBeGreaterThan(initial);
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription(/Reading the stream position/);
  await dialog.screenshot({ path: info.outputPath("cursor-pending.png") });
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(send).toHaveAccessibleDescription("Read only");
  await expect(panel.getByText("Read only", { exact: true })).toBeInViewport({
    ratio: 1,
  });
  await dialog.screenshot({ path: info.outputPath("cursor-read-only.png") });
  await publishSessionChange(page, 3);
  await expect(send).toBeEnabled();
  await expect(send).toHaveAccessibleDescription(/Transfer not started/);
  await dialog.screenshot({ path: info.outputPath("cursor-restored.png") });
  await page.evaluate(() => window.workbenchFixture.releaseRawCursor?.());
  await expect(send).toHaveAccessibleDescription(/Transfer not started/);
  expect(await calls()).toEqual([]);
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  await auditAccessibility(page, info, "xmodem-restored");
  await send.click();
  await expect.poll(calls).toHaveLength(1);
  expect(await calls()).toEqual([
    expect.objectContaining({
      actionId: "swb.builtin.file-protocol.xmodem-send",
      params: expect.objectContaining({ sourceRef: source.reference }),
    }),
  ]);
});

test("XMODEM uses explicit start, keyboard tabs and a scoped save location", async ({
  page,
}, testInfo) => {
  const source = transferFile("fixed-protocol-file", "payload.bin", "1025");
  const destination = transferFile(
    "fixed-protocol-target",
    "received.bin",
    "0",
  );
  await page.setViewportSize({ width: 1240, height: 780 });
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
    captureTarget: destination,
  });
  const raw = dialog.getByRole("tab", { name: "Raw" });
  const xmodem = dialog.getByRole("tab", { name: "XMODEM" });
  await expect(raw).toHaveAttribute("aria-selected", "true");
  await raw.press("ArrowRight");
  await expect(xmodem).toBeFocused();
  await expect(xmodem).toHaveAttribute("aria-selected", "true");
  const send = dialog.getByRole("button", { name: "Send with XMODEM" });
  await expect(send).toBeDisabled();
  await dialog.getByRole("button", { name: "Select source file" }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Source file" }),
  ).toHaveValue(source.name);
  await expect(send).toBeEnabled();
  await dialog.screenshot({ path: testInfo.outputPath("xmodem-wide.png") });

  await page.setViewportSize({ width: 420, height: 540 });
  await expect
    .poll(() => dialog.evaluate((node) => node.clientWidth))
    .toBeLessThan(420);
  const sendOption = dialog.getByRole("radio", { name: "Send", exact: true });
  const receiveOption = dialog.getByRole("radio", {
    name: "Receive",
    exact: true,
  });
  await sendOption.press("ArrowRight");
  await expect(receiveOption).toBeFocused();
  await page.keyboard.press("Space");
  await expect(receiveOption).toBeChecked();
  const receive = dialog.getByRole("button", { name: "Receive with XMODEM" });
  await expect(receive).toBeDisabled();
  await dialog.getByRole("button", { name: "Choose save location" }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Save location" }),
  ).toHaveValue(destination.name);
  const length = dialog.getByRole("textbox", {
    name: "Expected bytes (optional)",
  });
  await checkProtocolInput(length, receive, "length");
  await length.fill("67108865");
  await expect(length).toHaveAttribute("aria-invalid", "true");
  await expect(receive).toBeDisabled();
  await length.fill("1025");
  await expect(receive).toBeEnabled();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({ path: testInfo.outputPath("xmodem-narrow.png") });

  await length.focus();
  await page.keyboard.down("Enter");
  await receive.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(receive).toBeEnabled();
  await expect(
    dialog
      .getByRole("tabpanel", { name: "XMODEM" })
      .getByText("Target · Virtual serial · Session session · Epoch 1"),
  ).toBeInViewport({ ratio: 1 });
  const actions = await page.evaluate(() => ({
    picked: window.workbenchFixture.filePickerCalls.map(({ role }) => role),
    started: window.workbenchFixture.invocations.filter(({ actionId }) =>
      actionId.startsWith("swb.builtin.file-protocol."),
    ),
  }));
  expect(actions).toEqual({
    picked: ["source", "protocolTarget"],
    started: [],
  });
  await receive.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(
            ({ actionId }) =>
              actionId === "swb.builtin.file-protocol.xmodem-receive",
          )
          .map(({ params }) => params),
      ),
    )
    .toEqual([
      expect.objectContaining({
        targetRef: destination.reference,
        expectedBytes: "1025",
        maximumBytes: "67108864",
        startEventSeq: "1",
      }),
    ]);
});

test("XMODEM shows translated controls in the dark, narrow workbench", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 420, height: 540 });
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    watchSessionChanges: true,
    captureTarget: transferFile("xmodem-replacement", "capture.bin", "0"),
  });
  await dialog.getByRole("tab", { name: "XMODEM" }).click();
  await dialog.getByRole("radio", { name: "接收" }).click();
  await expect(
    dialog.getByRole("button", { name: "选择保存位置" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("textbox", { name: "预计字节数（可选）" }),
  ).toHaveAccessibleDescription("留空时保留最后一块的填充字节。");
  await expect(
    dialog.getByRole("button", { name: "用 XMODEM 接收" }),
  ).toBeDisabled();
  await dialog.screenshot({ path: testInfo.outputPath("xmodem-zh-dark.png") });
  const panel = dialog.getByRole("tabpanel", { name: "XMODEM", exact: true });
  const receive = panel.getByRole("button", { name: "用 XMODEM 接收" });
  await panel.getByRole("button", { name: "选择保存位置" }).click();
  await expect(receive).toBeEnabled();
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });
  await expect(receive).toHaveAccessibleDescription("连接参数待确认");
  await expect(receive).toBeDisabled();
  await dialog.screenshot({
    path: testInfo.outputPath("xmodem-configuration-zh.png"),
  });
  await publishSessionChange(page, 3);
  await expect(receive).toBeEnabled();
  await publishSessionChange(page, 4, { deviceId: "replacement" });
  await expect(panel.getByText(/目标 · replacement/)).toBeVisible();
  await expect(
    panel.getByRole("radio", { name: "发送", exact: true }),
  ).toBeChecked();
  await panel.getByRole("radio", { name: "接收", exact: true }).click();
  await expect(receive).toBeDisabled();
  await expect(
    panel.getByRole("textbox", { name: "保存位置", exact: true }),
  ).toHaveValue("");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("swb.builtin.file-protocol."),
      ),
    ),
  ).toEqual([]);
});
