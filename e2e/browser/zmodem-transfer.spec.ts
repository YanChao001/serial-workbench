/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { publishSessionChange } from "./workbench.fixture";
import {
  checkProtocolInput,
  changeDuringPress,
  openProtocolTransfer,
  transferFile,
} from "./file-transfer.fixture";
import { transferFileLocators } from "../transfer-file-locators";
import { zhCN as t } from "../../src/i18n/zh-CN";

test("ZMODEM sends only after explicit selection and a valid peer file name", async ({
  page,
}, testInfo) => {
  const source = transferFile("zmodem-source", "数据.bin", "1025");
  await page.setViewportSize({ width: 1240, height: 780 });
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
  });
  const raw = dialog.getByRole("tab", { name: "Raw" });
  const zmodem = dialog.getByRole("tab", { name: "ZMODEM" });
  await raw.press("ArrowRight");
  await dialog.getByRole("tab", { name: "XMODEM" }).press("ArrowRight");
  await dialog.getByRole("tab", { name: "YMODEM" }).press("ArrowRight");
  await expect(zmodem).toBeFocused();
  await expect(zmodem).toHaveAttribute("aria-selected", "true");

  const panel = dialog.getByRole("tabpanel", { name: "ZMODEM" });
  const start = panel.getByRole("button", { name: "Send with ZMODEM" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "Select source file" });
  await pick.click();
  await expect(pick).toBeFocused();
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  const name = panel.getByRole("textbox", { name: "Name on peer" });
  await expect(name).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await checkProtocolInput(name, start, 255);
  await name.fill("payload.bin");
  await expect(start).toBeEnabled();
  await dialog.screenshot({
    path: testInfo.outputPath("zmodem-send-wide.png"),
  });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.endsWith(".zmodem-send"),
      ),
    ),
  ).toEqual([]);
  await start.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId.endsWith(".zmodem-send"))
          .map(({ params }) => params),
      ),
    )
    .toEqual([
      { name: "payload.bin", sourceRef: source.reference, startEventSeq: "1" },
    ]);
});

test("ZMODEM receive binds two distinct resources in a Chinese dark narrow dialog", async ({
  page,
}, testInfo) => {
  const prefix = transferFile("zmodem-prefix", "partial.bin", "512");
  const target = transferFile("zmodem-target", "received.bin", "0");
  await page.setViewportSize({ width: 420, height: 540 });
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    transferSource: prefix,
    captureTarget: target,
  });
  await dialog.getByRole("tab", { name: "ZMODEM" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ZMODEM" });
  const receive = panel.getByRole("radio", { name: "接收", exact: true });
  await panel
    .getByRole("radio", { name: "发送", exact: true })
    .press("ArrowRight");
  await expect(receive).toBeFocused();
  await page.keyboard.press("Space");
  const choosePrefix = panel.getByRole("button", { name: "选择前缀文件" });
  const start = panel.getByRole("button", { name: "用 ZMODEM 接收" });
  await choosePrefix.click();
  const previous = panel.getByRole("textbox", {
    name: t["workbench.zmodem.prefix"],
  });
  await expect(previous).toHaveValue(prefix.name);
  await expect(start).toBeDisabled();
  const save = panel.getByRole("button", { name: "选择保存位置" });
  await save.click();
  await expect(save).toBeFocused();
  await expect(panel.getByRole("textbox", { name: "保存位置" })).toHaveValue(
    target.name,
  );
  await panel.getByRole("button", { name: "移除前缀文件" }).click();
  await expect(previous).toHaveValue("");
  await expect(choosePrefix).toBeFocused();
  await choosePrefix.click();
  await expect(start).toBeEnabled();
  await expect(panel.getByText("512 B")).toBeInViewport({ ratio: 1 });
  await expect(
    panel.getByText("目标 · Virtual serial · 会话 session · 代次 1"),
  ).toBeInViewport({ ratio: 1 });
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: testInfo.outputPath("zmodem-receive-zh-dark-narrow.png"),
  });
  expect(
    await page.evaluate(() => ({
      roles: window.workbenchFixture.filePickerCalls.map(({ role }) => role),
      live: window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.endsWith(".zmodem-receive"),
      ),
    })),
  ).toEqual({ roles: ["source", "protocolTarget", "source"], live: [] });
  await start.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId.endsWith(".zmodem-receive"))
          .map(({ params }) => params),
      ),
    )
    .toEqual([
      {
        targetRef: target.reference,
        prefixRef: prefix.reference,
        startEventSeq: "1",
      },
    ]);
});

test("automatic ZMODEM waits only after explicitly arming a selected target", async ({
  page,
}, testInfo) => {
  const prefix = transferFile("auto-prefix", "old.bin", "512");
  const target = transferFile("auto-target", "received.bin", "0");
  await page.setViewportSize({ width: 420, height: 540 });
  const dialog = await openProtocolTransfer(page, {
    transferSource: prefix,
    captureTarget: target,
    watchSessionChanges: true,
  });
  await dialog.getByRole("tab", { name: "ZMODEM" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ZMODEM" });
  await panel.getByRole("radio", { name: "Receive", exact: true }).click();
  const wait = panel.getByRole("button", { name: "Wait for peer" });
  await expect(wait).toBeDisabled();
  const locator = transferFileLocators.prefix;
  await panel.locator("xpath=." + locator.button).click();
  const selected = panel.locator("xpath=." + locator.field);
  await expect(selected).toHaveValue(prefix.name);
  await expect(wait).toBeDisabled();
  await panel.getByRole("button", { name: "Remove partial file" }).click();
  await expect(selected).toHaveValue("");
  await panel.getByRole("button", { name: "Choose save location" }).click();
  await expect(wait).toBeEnabled();
  await expect(wait).toHaveAccessibleDescription(/60 seconds/);
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });
  await expect(wait).toBeDisabled();
  await expect(wait).toHaveAccessibleDescription(
    /Connection parameters need confirmation.*60 seconds/,
  );
  const start = panel.getByRole("button", { name: "Receive with ZMODEM" });
  await expect(start).toBeDisabled();
  await expect(start).toHaveAccessibleDescription(
    "Connection parameters need confirmation",
  );
  await dialog.screenshot({ path: testInfo.outputPath("zmodem-blocked.png") });
  await publishSessionChange(page, 3);
  await expect(wait).toBeEnabled();
  await expect(start).toBeEnabled();
  await expect(
    panel.getByRole("textbox", { name: "Save location" }),
  ).toHaveValue(target.name);
  await expect(
    panel.getByText("Target · Virtual serial · Session session · Epoch 1"),
  ).toBeInViewport({ ratio: 1 });
  await expect(wait).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({
    path: testInfo.outputPath("zmodem-auto-narrow.png"),
  });
  const armCalls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) =>
          actionId.startsWith("swb.builtin.file-protocol."),
        )
        .map(({ actionId, params }) => ({ actionId, params })),
    );
  await panel.getByRole("textbox", { name: "Save location" }).focus();
  await page.keyboard.down("Enter");
  await wait.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await armCalls()).toEqual([]);
  await changeDuringPress(wait, async () => {
    await publishSessionChange(page, 4, { txGate: "configuration_pending" });
    await expect(wait).toBeDisabled();
    await publishSessionChange(page, 5);
  });
  await expect(wait).toHaveAccessibleDescription(/Not started.*60 seconds/);
  expect(await armCalls()).toEqual([]);
  await wait.click();
  await expect.poll(armCalls).toEqual([
    {
      actionId: "swb.builtin.file-protocol.zmodem-arm-receive",
      params: { targetRef: target.reference, startEventSeq: "1" },
    },
  ]);
});
