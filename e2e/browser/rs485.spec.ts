/// <reference lib="dom" />
import { pasteLines } from "./automation-hex";
import { expect, test, type Page } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import { releaseAfterGateChange } from "./schedule-activation";
import {
  fixtureDevice,
  seedWorkbenchFixture,
  publishSessionChange,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function openSender(
  page: Page,
  mode?: "rts" | "drain" | "rtsCts" | "driver" | "rs422" | "history",
  language: "en" | "zh" = "en",
  { watchSessionChanges = false, twin = false } = {},
) {
  await page.setViewportSize({ width: 420, height: 640 });
  const { capabilities, configuration } = session();
  const missing = mode === "history" ? undefined : mode;
  await seedWorkbenchFixture(page, {
    language,
    sidebarCollapsed: true,
    secondDevice: twin ? { ...fixtureDevice, deviceId: "peer" } : undefined,
    watchSessionChanges,
    sendHistory: mode === "history",
    manualSendReceipts: mode === "history" || watchSessionChanges,
    openedCapabilities:
      missing === "driver" || missing === "rs422"
        ? {
            ...capabilities,
            rts: false,
            driverRs485: {
              rs422: missing === "rs422",
              txRts: true,
              afterRts: false,
              beforeMs: 7,
              afterMs: 1500,
              rxDuringTx: true,
            },
          }
        : missing && missing !== "rtsCts"
          ? { ...capabilities, [missing]: false }
          : capabilities,
    openedConfiguration:
      missing === "rtsCts"
        ? { ...configuration, flowControl: "rtsCts" }
        : configuration,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name:
        (language === "zh" ? "打开 Virtual serial" : "Open Virtual serial") +
        (twin ? " · device" : ""),
      exact: true,
    })
    .click();
  const sendName = language === "zh" ? "发送" : "Send";
  const sender = page.getByRole("region", { name: sendName, exact: true });
  const draft = sender.locator("textarea.workbench-draft");
  const send = sender.getByRole("button", { name: sendName, exact: true });
  await draft.fill("A");
  await expect(send).toBeEnabled();
  return {
    draft,
    send,
    trigger: sender.getByRole("button", { name: "RS-485", exact: true }),
    writes: () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId === "session.tx")
          .map((call) => call.params),
      ),
    sent: () => page.evaluate(() => window.workbenchFixture.sentBytes),
  };
}

test("RS-485 keeps a rejected delay visible and returns to the invalid field", async ({
  page,
}, info) => {
  const { send, trigger, writes } = await openSender(page, undefined, "zh");
  const dialog = page.getByRole("dialog", { name: "RS-485", exact: true });
  const enable = dialog.getByRole("checkbox", { name: zhCN["rs485.enable"] });
  const after = dialog.getByRole("textbox", { name: zhCN["rs485.after"] });
  const before = dialog.getByRole("textbox", { name: zhCN["rs485.before"] });
  await trigger.press("Enter");
  await enable.press("Space");
  await page.setViewportSize({ width: 380, height: 380 });
  await pasteLines(after, "1\n2");
  await expect(after).toHaveValue("1 2");
  await expect(after).toHaveAttribute("aria-invalid", "true");
  await after.fill("10001");
  await expect(send).toBeDisabled();
  await expect(after).toHaveValue("10001");
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText(zhCN["rs485.invalid"]);
  await page.screenshot({ path: info.outputPath("rs485-invalid.png") });
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(after).toHaveAccessibleDescription(zhCN["rs485.invalid"]);
  await expect(before).not.toHaveAttribute("aria-invalid", "true");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await page.keyboard.down("Enter");
  try {
    await expect(dialog).toBeVisible();
    await expect(after).toBeFocused();
    await expect(after).toBeInViewport({ ratio: 1 });
    await expect(alert).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("rs485-reopen.png") });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(dialog).toBeHidden();
  } finally {
    await page.keyboard.up("Enter");
  }
  await trigger.press("Enter");
  await expect(after).toBeFocused();
  await page.keyboard.type("1000");
  await expect(after).toHaveValue("1000");
  await expect(after).not.toHaveAttribute("aria-describedby");
  await expect(alert).toHaveCount(0);
  await expect(send).toBeEnabled();
  await before.fill("03");
  await expect(before).toHaveAccessibleDescription(zhCN["rs485.invalid"]);
  await page.keyboard.press("Escape");
  await trigger.press("Enter");
  await expect(before).toBeFocused();
  // 在关闭状态提交后立即重开，同时覆盖旧回焦晚到和面板尚在退场的路径。
  await trigger.evaluate((button) => {
    if (!(button instanceof HTMLButtonElement))
      throw new Error("Missing RS-485 trigger");
    const observer = new MutationObserver(() => {
      if (button.getAttribute("aria-expanded") !== "false") return;
      observer.disconnect();
      button.focus();
      button.click();
    });
    observer.observe(button, {
      attributes: true,
      attributeFilter: ["aria-expanded"],
    });
  });
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(before).toBeFocused();
  await expect(before).toHaveValue("03");
  await auditAccessibility(page, info, "turnaround-before-delay");
  await expect(before).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(send).toBeDisabled();
  expect(await writes()).toEqual([]);
});

for (const change of ["tabs", "device"] as const) {
  test(`RS-485 keeps turnaround out of the next destination (${change})`, async ({
    page,
  }, info) => {
    const switchTabs = change === "tabs";
    const t = switchTabs ? en : zhCN;
    const { draft, send, trigger, writes, sent } = await openSender(
      page,
      undefined,
      switchTabs ? "en" : "zh",
      { watchSessionChanges: !switchTabs, twin: true },
    );
    const original = page.getByRole("tab", {
      name: "Virtual serial · device",
      exact: true,
    });
    const other = page.getByRole("tab", {
      name: "Virtual serial · peer",
      exact: true,
    });
    if (switchTabs) {
      await page.setViewportSize({ width: 1050, height: 720 });
      await page
        .getByRole("combobox", {
          name: t["workbench.tools.chooseDevice"],
          exact: true,
        })
        .click();
      await page.getByRole("option").filter({ hasText: "peer" }).click();
      await page
        .getByRole("button", {
          name: "Open Virtual serial · peer",
          exact: true,
        })
        .click();
      await expect(other).toHaveAttribute("aria-selected", "true");
      await draft.fill("B");
      await original.click();
      await expect(draft).toHaveValue("A");
    }
    const dialog = page.getByRole("dialog", { name: "RS-485", exact: true });
    const enable = dialog.getByRole("checkbox", { name: t["rs485.enable"] });
    const high = dialog.getByRole("checkbox", { name: t["rs485.high"] });
    const echo = dialog.getByRole("checkbox", { name: t["rs485.echo"] });
    const before = dialog.getByRole("textbox", { name: t["rs485.before"] });
    const after = dialog.getByRole("textbox", { name: t["rs485.after"] });
    await trigger.click();
    await enable.check();
    await high.uncheck();
    await echo.check();
    await before.fill("7");
    await after.fill("19");
    await page.screenshot({
      path: info.outputPath("rs485-active-" + change + ".png"),
    });
    await page.keyboard.press("Escape");
    await expect(trigger).toHaveAttribute("aria-pressed", "true");
    await send.focus();
    await page.keyboard.down("Space");
    try {
      if (switchTabs) {
        await page.keyboard.press("F8");
        await expect(other).toHaveAttribute("aria-selected", "true");
        await expect(draft).toHaveValue("B");
        await expect(trigger).toHaveAttribute("aria-pressed", "false");
        await page.keyboard.press("Shift+F8");
        await expect(original).toHaveAttribute("aria-selected", "true");
      } else {
        await publishSessionChange(page, 2, { deviceId: "peer" });
        await expect(other).toHaveAttribute("aria-selected", "true");
      }
    } finally {
      await page.keyboard.up("Space");
    }
    expect(await writes()).toEqual([]);
    expect(await sent()).toEqual([]);
    await expect(draft).toHaveValue("A");
    await trigger.click();
    await page.screenshot({
      path: info.outputPath("rs485-reset-" + change + ".png"),
    });
    await expect(enable).not.toBeChecked();
    await enable.check();
    await expect(high).toBeChecked();
    await expect(echo).not.toBeChecked();
    await expect(before).toHaveValue("0");
    await expect(after).toHaveValue("0");
    await enable.uncheck();
    await page.keyboard.press("Escape");
    if (switchTabs) await other.click();
    await expect(other).toHaveAttribute("aria-selected", "true");
    await expect(trigger).toHaveAttribute("aria-pressed", "false");
    await expect(draft).toHaveValue(switchTabs ? "B" : "A");
    await send.press("Enter");
    await expect.poll(sent).toEqual([switchTabs ? "Qg==" : "QQ=="]);
    const calls = await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (c) => c.actionId === "session.tx",
      ),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]?.target).toMatchObject({
      sessionId: switchTabs ? "second-session" : "session",
      sessionEpoch: "1",
    });
    expect(calls[0]?.params).not.toHaveProperty("rs485");
    if (!switchTabs) {
      await expect(send).toBeEnabled();
      await trigger.click();
      await enable.check();
      await after.fill("9");
      await publishSessionChange(page, 4, { deviceId: "device" });
      await expect(original).toHaveAttribute("aria-selected", "true");
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toHaveAttribute("aria-pressed", "false");
      expect(await writes()).toHaveLength(1);
    }
  });
}

for (const input of ["pointer", "Space"] as const) {
  test(`RS-485 single press expires when the write gate closes and reopens (${input})`, async ({
    page,
  }, info) => {
    const { draft, send, trigger, writes, sent } = await openSender(
      page,
      undefined,
      "zh",
      { watchSessionChanges: true },
    );
    const dialog = page.getByRole("dialog", { name: "RS-485", exact: true });
    const enable = dialog.getByRole("checkbox", { name: zhCN["rs485.enable"] });
    const high = dialog.getByRole("checkbox", { name: zhCN["rs485.high"] });
    const before = dialog.getByRole("textbox", { name: zhCN["rs485.before"] });
    const after = dialog.getByRole("textbox", { name: zhCN["rs485.after"] });
    await trigger.click();
    await enable.check();
    await high.uncheck();
    await before.fill("7");
    await after.fill("19");
    await page.keyboard.press("Escape");
    await releaseAfterGateChange(page, send, input);

    await page.screenshot({
      path: info.outputPath(`rs485-${input}-released.png`),
    });
    expect(await writes()).toEqual([]);
    expect(await sent()).toEqual([]);
    await expect(draft).toHaveValue("A");
    await expect(draft).toBeFocused();
    const notice = page.getByText(zhCN["workbench.sendPressInterrupted"], {
      exact: true,
    });
    await expect(notice).toBeVisible();
    if (input === "Space") {
      await send.focus();
      await page.keyboard.down("Space");
      try {
        await publishSessionChange(page, 4, {
          txGate: "configuration_pending",
        });
        await expect(send).toBeDisabled();
        await publishSessionChange(page, 5);
        await expect(send).toBeEnabled();
        await expect(draft).toBeFocused();
        await page.keyboard.down("Space");
      } finally {
        await page.keyboard.up("Space");
      }
      await expect(draft).toHaveValue("A");
      await expect(notice).toBeVisible();
      expect(await writes()).toEqual([]);
      await page.keyboard.press("Space");
      await expect(draft).toHaveValue("A ");
      await draft.fill("A");
    }
    await trigger.click();
    await expect(enable).toBeChecked();
    await expect(high).not.toBeChecked();
    await expect(before).toHaveValue("7");
    await expect(after).toHaveValue("19");
    await page.keyboard.press("Escape");

    await send.press("Enter");
    await expect.poll(sent).toEqual(["QQ=="]);
    await expect(send).toBeEnabled();
    expect(await writes()).toMatchObject([
      {
        bytesBase64: "QQ==",
        rs485: { txRts: false, beforeMs: "7", afterMs: "19" },
      },
    ]);
  });
}

test("RS-485 validates turnaround delays and restores ordinary single sends", async ({
  page,
}, info) => {
  const { draft, send, trigger, writes, sent } = await openSender(page);
  const dialog = page.getByRole("dialog", { name: "RS-485", exact: true });
  const enable = dialog.getByRole("checkbox", {
    name: "Control RTS for single sends",
  });
  const high = dialog.getByRole("checkbox", { name: "RTS high during TX" });
  const before = dialog.getByRole("textbox", { name: "Before TX (ms)" });
  const after = dialog.getByRole("textbox", { name: "After drain (ms)" });
  await trigger.click();
  await expect(enable).not.toBeChecked();
  await enable.check();
  await expect(high).toBeChecked();
  await expect(before).toHaveValue("0");
  await expect(after).toHaveValue("0");
  await before.fill("1001");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(send).toBeDisabled();
  expect(await writes()).toEqual([]);
  await trigger.click();
  await before.fill("7");
  await after.fill("1000");
  await high.uncheck();
  await expect(high).not.toBeChecked();
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("rs485.png") });
  await page.keyboard.press("Escape");
  await send.click();
  await expect.poll(sent).toEqual(["QQ=="]);
  const first = await writes();
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({
    bytesBase64: "QQ==",
    rs485: { txRts: false, beforeMs: "7", afterMs: "1000" },
  });
  await trigger.click();
  await enable.uncheck();
  await page.keyboard.press("Escape");
  await draft.fill("B");
  await send.click();
  await expect.poll(sent).toEqual(["QQ==", "Qg=="]);
  const both = await writes();
  expect(both).toHaveLength(2);
  expect(both[1]).not.toHaveProperty("rs485");
});

test("RS-485 guards receive selection and single history resend with the current turnaround", async ({
  page,
}) => {
  const { trigger, draft, writes, sent } = await openSender(page, "history");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const input = workbenchStreamItems().filter(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    input as unknown[],
  );
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = receive.getByRole("log");
  const hex = log.locator("[data-direction=rx] [data-hex-source]");
  await expect(hex).toHaveText("4F 4B 0D 0A");
  const selection = page.getByRole("menuitem", {
    name: "Preview send selection",
  });
  async function highlightBytes() {
    await hex.evaluate((element) => {
      const node = element.firstChild!;
      document.getSelection()?.setBaseAndExtent(node, 0, node, 5);
    });
  }
  const history = page.getByRole("dialog", {
    name: "Send history",
    exact: true,
  });
  const resend = history.getByRole("button", {
    name: "Resend in preview order",
  });
  async function previewHistory() {
    await page
      .getByRole("button", { name: "Workspace menu", exact: true })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", { name: "Send history", exact: true })
      .click();
    await history.getByRole("checkbox", { name: /ui-send/ }).check();
    await history
      .getByRole("button", { name: "Preview selected bytes" })
      .click();
    await expect(history.getByText("53 54 41 54 55 53 3F")).toBeVisible();
  }

  const settings = page.getByRole("dialog", { name: "RS-485", exact: true });
  const before = settings.getByRole("textbox", { name: "Before TX (ms)" });
  await trigger.click();
  await settings
    .getByRole("checkbox", { name: "Control RTS for single sends" })
    .check();
  await settings
    .getByRole("checkbox", { name: "RTS high during TX" })
    .uncheck();
  await settings
    .getByRole("textbox", { name: "After drain (ms)" })
    .fill("1000");
  await before.fill("1001");
  await page.keyboard.press("Escape");
  await highlightBytes();
  await log.press("Shift+F10");
  await expect(selection).toBeDisabled();
  await expect(page.getByRole("menuitem", { name: "Copy as" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await previewHistory();
  await expect(resend).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(history).toBeHidden();
  expect(await writes()).toEqual([]);

  await trigger.click();
  await before.fill("7");
  // 弹层移除后立即转去选字节，旧面板的延迟回焦不能抢走 Shift+F10。
  await settings.evaluate((panel) => {
    const log = document.querySelector<HTMLElement>('[role="log"]');
    if (!log) throw new Error("Missing receive log");
    const observer = new MutationObserver(() => {
      if (panel.isConnected) return;
      observer.disconnect();
      log.focus();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
  await highlightBytes();
  await expect(log).toBeFocused();
  await page.keyboard.press("Shift+F10");
  await selection.click();
  const preview = page.getByRole("dialog", { name: "Preview send selection" });
  await expect(preview.locator("pre")).toHaveText("4F 4B");
  expect(await writes()).toEqual([]);
  await preview.getByRole("button", { name: "Confirm send" }).click();
  await expect(preview.getByRole("status")).toContainText("manual-tx-1");
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  await previewHistory();
  expect(await sent()).toEqual(["T0s="]);
  await resend.click();
  await expect(history.getByRole("status")).toContainText(
    "All 1 writes confirmed.",
  );
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("A");
  expect(await sent()).toEqual(["T0s=", "U1RBVFVTPw=="]);
  const rs485 = { txRts: false, beforeMs: "7", afterMs: "1000" };
  expect(await writes()).toMatchObject([
    { bytesBase64: "T0s=", rs485 },
    { bytesBase64: "U1RBVFVTPw==", rs485 },
  ]);
});

for (const mode of ["driver", "rs422"] as const) {
  test(`driver-managed ${mode} is read-only and sends without manual direction`, async ({
    page,
  }, info) => {
    const { send, writes, sent } = await openSender(page, mode);
    const name =
      (mode === "driver" ? "RS-485" : "RS-422") + " · Driver control";
    const button = page.getByRole("button", { name, exact: true });
    await button.press("Enter");
    const dialog = page.getByRole("dialog", { name });
    await expect(dialog).toContainText(
      "Manual RTS and RTS/CTS flow control are unavailable",
    );
    await expect(dialog.getByRole("checkbox")).toHaveCount(0);
    if (mode === "driver") {
      await expect(dialog).toContainText("RTS high during TX, low after TX");
      await expect(dialog).toContainText(
        "Delay before TX 7 ms, after TX 1500 ms",
      );
      await expect(dialog).toContainText("Receive during TX enabled");
      await dialog.screenshot({ path: info.outputPath("driver.png") });
    } else await expect(dialog).not.toContainText("Delay before TX");
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(button).toBeFocused();
    expect(await writes()).toEqual([]);
    await send.click();
    await expect.poll(sent).toEqual(["QQ=="]);
    expect(await writes()).toHaveLength(1);
    expect((await writes())[0]).not.toHaveProperty("rs485");
  });
}

for (const missing of ["rts", "drain", "rtsCts"] as const) {
  test(`RS-485 stays hidden with ${missing} unavailable or reserved`, async ({
    page,
  }) => {
    const { send, trigger, writes, sent } = await openSender(page, missing);
    await expect(trigger).toHaveCount(0);
    await send.click();
    await expect.poll(sent).toEqual(["QQ=="]);
    expect((await writes())[0]).not.toHaveProperty("rs485");
  });
}

for (const compact of [false, true])
  test(
    "RS-485 echo collapse preserves an identical reply after " +
      (compact ? "compacted" : "separate") +
      " reads",
    async ({ page }, info) => {
      const { trigger, sent } = await openSender(page);
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBe(1);
      const receive = page.getByRole("region", {
        name: "Receive",
        exact: true,
      });
      const log = receive.getByRole("log");
      const rows = log.locator('[data-direction="rx"] .workbench-payload');
      const marker = log.getByText("Possible RS-485 echo collapsed", {
        exact: false,
      });
      const dialog = page.getByRole("dialog", { name: "RS-485", exact: true });
      const collapse = dialog.getByRole("checkbox", {
        name: "Collapse RS-485 echo",
      });
      await trigger.click();
      await dialog
        .getByRole("checkbox", { name: "Control RTS for single sends" })
        .check();
      await expect(collapse).not.toBeChecked();
      await collapse.check();
      await page.keyboard.press("Escape");
      await receive.getByRole("radio", { name: "Text", exact: true }).click();
      const item = workbenchStreamItems().find(
        (i) => i.kind === "source" && i.event.kind === "rx",
      );
      if (item?.kind !== "source") throw new Error("Missing RX sample");
      // Exercise both sides of the default 100 ms grouping interval.
      const time = (seq: number) => ({
        ...item.event.time,
        sourceMonoNs: String(seq * (compact ? 1_000_000 : 150_000_000)),
      });
      const rx = (seq: number, offset: number, text: string) => ({
        kind: "source",
        event: {
          ...item.event,
          eventSeq: String(seq),
          time: time(seq),
          payload: {
            bytesBase64: Buffer.from(text).toString("base64"),
            byteStart: String(offset),
            byteEnd: String(offset + text.length),
          },
        },
      });
      async function emit(events: unknown[]) {
        expect(
          await page.evaluate(
            (events: unknown[]) => window.workbenchFixture.emitRaw(events),
            events,
          ),
        ).toBe(1);
      }
      const original = compact ? ["PING"] : ["PI", "NG"];
      await emit([rx(3, 0, "PI"), rx(4, 2, "NG")]);
      await expect(rows).toHaveText(original);
      await expect(marker).toHaveCount(0);
      await emit([
        {
          kind: "source",
          event: {
            ...item.event,
            eventSeq: "5",
            time: time(5),
            kind: "control",
            payload: {
              kind: "rs485Echo",
              operationId: "op",
              firstEventSeq: "3",
              lastEventSeq: "4",
              byteStart: "0",
              byteEnd: "4",
            },
          },
        },
        rx(6, 4, "PING"),
      ]);
      await expect(marker).toHaveCount(1);
      await expect(rows).toHaveText(["PING"]);
      await receive.getByRole("radio", { name: "HEX", exact: true }).click();
      await expect(marker).toHaveCount(1);
      await expect(rows).toHaveText(["50 49 4E 47"]);
      await log.screenshot({ path: info.outputPath("rs485-echo.png") });
      await trigger.click();
      await collapse.uncheck();
      await page.keyboard.press("Escape");
      await expect(marker).toHaveCount(0);
      await expect(rows).toHaveText(
        compact
          ? ["50 49 4E 47", "50 49 4E 47"]
          : ["50 49", "4E 47", "50 49 4E 47"],
      );
      await receive.getByRole("radio", { name: "Text", exact: true }).click();
      await expect(rows).toHaveText([...original, "PING"]);
      expect(await sent()).toEqual([]);
    },
  );
