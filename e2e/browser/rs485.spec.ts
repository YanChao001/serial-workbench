/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { session } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function openSender(
  page: Page,
  missing?: "rts" | "drain" | "rtsCts" | "driver" | "rs422",
) {
  await page.setViewportSize({ width: 420, height: 640 });
  const { capabilities, configuration } = session();
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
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
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.locator("textarea.workbench-draft");
  const send = sender.getByRole("button", { name: "Send", exact: true });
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
