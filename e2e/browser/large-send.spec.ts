/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { TX_MAX_BYTES } from "../../packages/contracts/src/generated/types";
import { validateTxParams } from "../../packages/contracts/src/generated/validators.mjs";
import { session } from "../../src/features/workbench/test-fixtures";
import { zhCN as words } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("a long draft at 1200 baud keeps Send busy until its own write settles", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "zh",
    sidebarCollapsed: true,
    manualSendReceipts: true,
    openedConfiguration: {
      ...session().configuration,
      baudRate: "1200",
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${words["workbench.open"]} Virtual serial`,
      exact: true,
    })
    .click();
  const sender = page.getByRole("region", {
    name: words["workbench.send"],
    exact: true,
  });
  const draft = sender.getByRole("textbox", {
    name: words["workbench.draft"],
    exact: true,
  });
  const send = sender.getByRole("button", {
    name: words["workbench.send"],
    exact: true,
  });
  const busy = sender.getByRole("button", {
    name: words["workbench.sending"],
    exact: true,
  });
  const content = "0123456789".repeat(1650);
  await draft.fill(content);
  await page.evaluate(() => {
    window.workbenchFixture.manualSendState = "queued";
  });
  await send.click();
  const receiptButton = sender.getByRole("button", {
    name: words["workbench.receipt"],
    exact: true,
  });
  const receipt = page.getByRole("status", {
    name: words["workbench.receipt"],
    exact: true,
  });
  await receiptButton.click();
  await expect(receipt).toContainText(words["workbench.queued"]);
  await expect(busy).toBeDisabled();
  await expect(busy).toHaveAttribute("aria-busy", "true");
  await page.evaluate(() => {
    window.workbenchFixture.manualSendState = "running";
  });
  await expect(receipt).toContainText(words["workbench.running"]);
  await expect(busy).toBeDisabled();
  await page.keyboard.press("Escape");
  await draft.press("Control+Enter");
  await expect(busy).toHaveAttribute("aria-busy", "true");
  await sender.screenshot({ path: info.outputPath("large-draft-sending.png") });
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter((call) => call.actionId === "session.tx")
        .map((call) => call.params),
    );
  expect(await calls()).toEqual([
    expect.objectContaining({
      bytesBase64: Buffer.from(content).toString("base64"),
      writeWaitMs: "171875",
    }),
  ]);
  await page.evaluate(() => {
    delete window.workbenchFixture.manualSendState;
  });
  await expect(send).toBeEnabled();
  await expect(send).not.toHaveAttribute("aria-busy");
  await receiptButton.click();
  await expect(receipt).toContainText(words["workbench.succeeded"]);
  await expect(draft).toHaveValue(content);
  expect(await calls()).toHaveLength(1);
});

test("sends a 16.50 KB draft and the exact maximum, then explains oversized final bytes without losing the draft", async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1400, height: 925 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${words["workbench.open"]} Virtual serial`,
      exact: true,
    })
    .click();
  await expect(
    page.getByRole("button", {
      name: words["workbench.closeSession"],
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  const sender = page.getByRole("region", {
    name: words["workbench.send"],
    exact: true,
  });
  const draft = sender.getByRole("textbox", {
    name: words["workbench.draft"],
    exact: true,
  });
  const send = sender.getByRole("button", {
    name: words["workbench.send"],
    exact: true,
  });
  const content = "1234567890".repeat(1650);
  await draft.fill(content);
  await expect(
    sender.getByRole("note", { name: words["workbench.draftByteCount"] }),
  ).toHaveText("16.50 KB");
  await send.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([Buffer.from(content).toString("base64")]);
  await expect(draft).toHaveValue(content);

  await sender
    .getByRole("combobox", { name: words["workbench.lineEnding"] })
    .click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  const maximum = "A".repeat(TX_MAX_BYTES - 2);
  await draft.fill(maximum);
  await expect(send).toBeEnabled();
  await send.click();
  const bytesBase64 = Buffer.from(maximum + "\r\n").toString("base64");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes.at(-1)))
    .toBe(bytesBase64);
  expect(validateTxParams({ bytesBase64, writeWaitMs: "180000" })).toBe(true);
  expect(
    validateTxParams({
      bytesBase64: Buffer.alloc(TX_MAX_BYTES + 1).toString("base64"),
      writeWaitMs: "180000",
    }),
  ).toBe(false);

  await draft.fill(maximum + "B");
  await expect(send).toBeDisabled();
  await expect(draft).toHaveValue(maximum + "B");
  await expect(
    sender.getByRole("note", { name: words["workbench.draftByteCount"] }),
  ).toHaveText("131.07 KB");
  await expect(
    page.getByRole("alert").filter({ hasText: "单次最多发送" }),
  ).toContainText("较大内容请使用“发送文件”");
  expect(
    await page.evaluate(() => window.workbenchFixture.sentBytes.length),
  ).toBe(2);
  expect(errors).toEqual([]);
  await page.screenshot({ path: info.outputPath("large-draft-limit.png") });
});
