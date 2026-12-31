/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { publishSessionChange } from "./workbench.fixture";
import { auditAccessibility } from "./accessibility";
import {
  changeDuringPress,
  checkProtocolInput,
  openProtocolTransfer,
  transferFile,
} from "./file-transfer.fixture";

const source = transferFile("readback-fixture-source", "SOURCE.BIN", "6");

async function showRetryForm(page: Page, language: "en" | "zh") {
  const chinese = language === "zh";
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.emitFileProtocolCompletion(
        "sent-001",
        "swb.builtin.file-protocol.kermit-send",
        "2026-11-08T00:00:00Z",
      ),
    ),
  ).toBeGreaterThan(0);
  await page
    .getByRole("combobox", { name: chinese ? "Kermit 发送" : "Kermit send" })
    .click();
  await page.getByRole("option", { name: "sent-001" }).click();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.emitFileProtocolCompletion(
        "read-001",
        "swb.builtin.file-protocol.kermit-receive",
        "2026-11-08T00:00:01Z",
      ),
    ),
  ).toBeGreaterThan(0);
  await page
    .getByRole("combobox", { name: chinese ? "设备回读" : "Device readback" })
    .click();
  await page.getByRole("option", { name: "read-001" }).click();
  const ready = page.getByRole("checkbox", {
    name: chinese ? "不匹配时重传一次" : "Retry once on mismatch",
  });
  await expect(ready).not.toBeChecked();
  await ready.press("Space");
  const start = page.getByRole("button", {
    name: chinese ? "校验并允许重传一次" : "Verify and allow one retry",
  });
  await expect(start).toBeDisabled();
  const name = page.getByRole("textbox", {
    name: chinese ? "对端完整文件名" : "Exact peer file name",
  });
  await checkProtocolInput(name, start, 64);
  const bounded = "x".repeat(60) + ".bin";
  await name.fill(bounded);
  await expect(name).toHaveAccessibleDescription(new RegExp(bounded));
  await expect(start).toBeEnabled();
  await page
    .getByRole("dialog")
    .screenshot({ path: test.info().outputPath("overwrite-name.png") });
  await name.fill("../SOURCE.BIN");
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(name).toHaveAccessibleDescription(/ASCII/);
  await expect(start).toBeDisabled();
  await name.fill("SOURCE.BIN");
  await expect(start).toBeEnabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(
    page
      .getByRole("tabpanel", { name: chinese ? "校验" : "Verify", exact: true })
      .getByText(
        chinese
          ? "目标 · Virtual serial · 会话 session · 代次 1"
          : "Target · Virtual serial · Session session · Epoch 1",
      ),
  ).toBeInViewport({ ratio: 1 });
  return start;
}

test("readback verification requires a Kermit transfer pair and fits a narrow localized tool", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 620 });
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    transferSource: source,
  });
  await dialog.getByRole("tab", { name: "校验", exact: true }).click();
  const panel = dialog.getByRole("tabpanel", { name: "校验", exact: true });
  await expect(
    panel.getByRole("combobox", { name: "Kermit 发送" }),
  ).toBeDisabled();
  await expect(
    panel.getByRole("combobox", { name: "设备回读" }),
  ).toBeDisabled();
  const start = panel.getByRole("button", { name: "开始校验" });
  await expect(start).toBeDisabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText(/再在同一会话从设备接收/)).toBeInViewport({
    ratio: 1,
  });
  await panel.getByRole("combobox", { name: "摘要算法" }).click();
  for (const name of ["SHA-256", "MD5", "CRC-32"]) {
    await expect(page.getByRole("option", { name, exact: true })).toBeVisible();
  }
  await page.getByRole("option", { name: "MD5", exact: true }).click();
  await expect(start).toBeDisabled();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: testInfo.outputPath("readback-zh-dark-narrow.png"),
  });
  await showRetryForm(page, "zh");
  await dialog.screenshot({
    path: testInfo.outputPath("readback-retry-zh-dark-narrow.png"),
  });
});

test("read-only sessions explain retry loss and retain the comparison", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 375, height: 620 });
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    transferSource: source,
    watchSessionChanges: true,
  });
  await dialog.getByRole("tab", { name: "校验", exact: true }).click();
  await showRetryForm(page, "zh");
  const retry = dialog.getByRole("checkbox", { name: "不匹配时重传一次" });
  const name = dialog.getByRole("textbox", { name: "对端完整文件名" });
  const verify = dialog.getByRole("button", { name: "开始校验" });
  const actions = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.includes(".verify-readback"))
        .map(({ actionId, params }) => ({ actionId, params })),
    );
  await name.focus();
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(name).toHaveCount(0);
  await expect(verify).toBeEnabled();
  await dialog.screenshot({
    path: info.outputPath("readback-restricted-zh.png"),
  });
  await expect(retry).toBeDisabled();
  await expect(dialog.getByText(/只读.*校验.*重传/)).toBeInViewport({
    ratio: 1,
  });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await expect(retry).not.toBeChecked();
  await expect(retry).toHaveAccessibleDescription(/只读.*校验/);
  await expect(retry).toBeFocused();
  await page.keyboard.press("Space");
  await expect(retry).not.toBeChecked();
  await expect(verify).toBeInViewport({ ratio: 1 });
  await auditAccessibility(page, info, "readback-read-only");
  await publishSessionChange(page, 3);
  await expect(retry).toBeEnabled();
  await expect(retry).not.toBeChecked();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Space");
  await expect(name).toHaveValue("");
  await expect(
    dialog.getByRole("button", { name: "校验并允许重传一次" }),
  ).toBeDisabled();
  await name.fill("SOURCE.BIN");
  const algorithm = dialog.getByRole("combobox", { name: "摘要算法" });
  await algorithm.focus();
  await publishSessionChange(page, 4, { txGate: "configuration_pending" });
  await expect(retry).toHaveAccessibleDescription(/连接参数待确认.*校验/);
  await expect(algorithm).toBeFocused();
  await expect(algorithm).toHaveText("SHA-256");
  await dialog.screenshot({
    path: info.outputPath("readback-restricted-config-zh.png"),
  });
  await expect(name).toHaveCount(0);
  expect(await actions()).toEqual([]);
  await verify.click();
  await expect.poll(actions).toEqual([
    {
      actionId: "swb.builtin.file-protocol.verify-readback",
      params: {
        sendOperationId: "sent-001",
        readbackOperationId: "read-001",
        algorithm: "sha256",
      },
    },
  ]);
});

test("readback ignores a held press after changing the overwrite name", async ({
  page,
}) => {
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
    watchSessionChanges: true,
  });
  await dialog.getByRole("tab", { name: "Verify", exact: true }).click();
  await showRetryForm(page, "en");
  const button = dialog.getByRole("button", {
    name: "Verify and allow one retry",
  });
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.includes("verify-readback"))
        .map(({ params }) => params),
    );
  await changeDuringPress(button, () =>
    dialog
      .getByRole("textbox", { name: "Exact peer file name" })
      .fill("OTHER.BIN"),
  );
  expect(await calls()).toEqual([]);
  await button.press("Enter");
  await expect.poll(calls).toMatchObject([
    {
      overwriteName: "OTHER.BIN",
      comparison: {
        sendOperationId: "sent-001",
        readbackOperationId: "read-001",
      },
    },
  ]);
});

test("changing the readback algorithm disarms a prepared peer overwrite", async ({
  page,
}) => {
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
    watchSessionChanges: true,
  });
  await dialog.getByRole("tab", { name: "Verify", exact: true }).click();
  await showRetryForm(page, "en");
  await dialog.getByRole("combobox", { name: "Digest algorithm" }).click();
  await page.getByRole("option", { name: "CRC-32" }).click();
  await expect(
    dialog.getByRole("checkbox", { name: "Retry once on mismatch" }),
  ).not.toBeChecked({ timeout: 2000 });
  await expect(
    dialog.getByRole("textbox", { name: "Exact peer file name" }),
  ).toHaveCount(0);
  const verify = dialog.getByRole("button", { name: "Verify readback" });
  await expect(verify).toBeEnabled();
  await verify.focus();
  await publishSessionChange(page, 2, { readOnly: true });
  await expect(
    dialog.getByRole("checkbox", { name: "Retry once on mismatch" }),
  ).toHaveAccessibleDescription(/Read only.*verify/);
  await expect(verify).toBeFocused();
  await expect(
    dialog.getByRole("combobox", { name: "Digest algorithm" }),
  ).toHaveText("CRC-32");
  await dialog.screenshot({
    path: test.info().outputPath("readback-restricted-en.png"),
  });
});

test("readback operations with equal suffixes remain distinguishable", async ({
  page,
}) => {
  const dialog = await openProtocolTransfer(page, { transferSource: source });
  await dialog.getByRole("tab", { name: "Verify", exact: true }).click();
  for (const id of ["one-20261226", "two-20261226"]) {
    await page.evaluate(
      (key) =>
        window.workbenchFixture.emitFileProtocolCompletion(
          key,
          "swb.builtin.file-protocol.kermit-send",
          "2026-11-08T00:00:00Z",
        ),
      id,
    );
  }
  const chooser = dialog.getByRole("combobox", { name: "Kermit send" });
  await chooser.click();
  const options = page.getByRole("option");
  await expect(options).toHaveCount(2);
  expect(new Set(await options.allTextContents()).size).toBe(2);
  await page.getByRole("option", { name: /two-20261226/ }).click();
  await expect(chooser).toHaveAttribute("title", "two-20261226");
});

test("readback controls share the same row in a wide window", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  const dialog = await openProtocolTransfer(page, {
    language: "en",
    theme: "light",
    transferSource: source,
  });
  await dialog.getByRole("tab", { name: "Verify", exact: true }).click();
  const panel = dialog.getByRole("tabpanel", { name: "Verify", exact: true });
  const send = panel.getByRole("combobox", { name: "Kermit send" });
  const readback = panel.getByRole("combobox", { name: "Device readback" });
  const [left, right] = await Promise.all([
    send.boundingBox(),
    readback.boundingBox(),
  ]);
  expect(left).not.toBeNull();
  expect(right).not.toBeNull();
  expect(left?.y).toBe(right?.y);
  expect(left?.x ?? 0).toBeLessThan(right?.x ?? 0);
  await expect(
    panel.getByRole("button", { name: "Verify readback" }),
  ).toBeDisabled();
  await dialog.screenshot({
    path: testInfo.outputPath("readback-en-light-wide.png"),
  });
  const start = await showRetryForm(page, "en");
  await dialog.screenshot({
    path: testInfo.outputPath("readback-retry-en-light-wide.png"),
  });
  const retries = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".verify-readback-retry"))
        .map(({ params }) => params),
    );
  await panel.getByRole("textbox", { name: "Exact peer file name" }).focus();
  await page.keyboard.down("Enter");
  await start.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await retries()).toEqual([]);
  await start.click();
  await expect.poll(retries).toEqual([
    {
      comparison: {
        sendOperationId: "sent-001",
        readbackOperationId: "read-001",
        algorithm: "sha256",
      },
      overwriteName: "SOURCE.BIN",
    },
  ]);
});
