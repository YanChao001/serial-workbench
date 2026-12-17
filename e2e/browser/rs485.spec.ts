/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { session } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function openSender(page: Page, missing?: "rts" | "drain" | "rtsCts") {
  await page.setViewportSize({ width: 420, height: 640 });
  const { capabilities, configuration } = session();
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    openedCapabilities:
      missing && missing !== "rtsCts"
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
