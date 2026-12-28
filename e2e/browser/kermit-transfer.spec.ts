/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { transferFileLocators } from "../transfer-file-locators";
import {
  checkProtocolInput,
  openProtocolTransfer,
  transferFile,
} from "./file-transfer.fixture";

test("Kermit starts with a selected file and a checked single peer name", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  const source = transferFile("kermit-source", "测量文件.bin", "1025");
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
  });
  await dialog.getByRole("tab", { name: "Raw" }).press("End");
  await expect(dialog.getByRole("tab").last()).toBeFocused();
  await dialog.getByRole("tab", { name: "ASCII" }).press("ArrowLeft");
  await expect(dialog.getByRole("tab", { name: "Kermit" })).toBeFocused();
  const panel = dialog.getByRole("tabpanel", { name: "Kermit" });
  const start = panel.getByRole("button", { name: "Send with Kermit" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "Select source file" });
  const { button, field } = transferFileLocators.source;
  await expect(panel.locator("xpath=." + button)).toHaveAccessibleName(
    "Select source file",
  );
  await pick.press("Enter");
  await expect(panel.locator("xpath=." + field)).toHaveValue(source.name);
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  await expect(pick).toBeFocused();
  const peerName = panel.getByRole("textbox", { name: "Name on peer" });
  await expect(peerName).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await checkProtocolInput(peerName, start, 64);
  await peerName.fill("PORT.BIN");
  await expect(start).toBeEnabled();
  await peerName.focus();
  await page.keyboard.down("Enter");
  await start.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const sends = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".kermit-send"))
        .map(({ params }) => params),
    );
  expect(await sends()).toEqual([]);
  await expect(
    panel.getByText("Target · Virtual serial · Session session · Epoch 1"),
  ).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({ path: testInfo.outputPath("kermit-wide.png") });
  await start.click();
  await expect
    .poll(sends)
    .toEqual([
      { sourceRef: source.reference, name: "PORT.BIN", startEventSeq: "1" },
    ]);
});

test("Kermit receives into the explicitly chosen target in a narrow window", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 540 });
  const target = transferFile("kermit-target", "capture.bin", "0");
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    captureTarget: target,
  });
  await dialog.getByRole("tab", { name: "Kermit" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "Kermit" });
  await panel
    .getByRole("radio", { name: "发送", exact: true })
    .press("ArrowRight");
  await expect(
    panel.getByRole("radio", { name: "接收", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Space");
  const start = panel.getByRole("button", { name: "用 Kermit 接收" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "选择保存位置" });
  await page.evaluate(() => {
    window.workbenchFixture.holdNextProtocolTarget = true;
  });
  await pick.click();
  await expect(pick).toBeDisabled();
  await expect(pick).toBeFocused();
  const stop = panel.getByRole("button", { name: "停止等待", exact: true });
  await expect(stop).toHaveAccessibleDescription("正在选择文件或保存位置…", {
    timeout: 2000,
  });
  await stop.press("Space");
  await expect(pick).toBeFocused();
  await expect(start).toBeDisabled();
  await dialog.screenshot({
    path: testInfo.outputPath("kermit-picker-stopped.png"),
  });
  await page.evaluate(() => window.workbenchFixture.releaseProtocolTarget?.());
  await expect(panel.getByRole("textbox", { name: "保存位置" })).toHaveValue(
    "",
  );
  await pick.press("Enter");
  await expect(panel.getByRole("textbox", { name: "保存位置" })).toHaveValue(
    target.name,
  );
  await expect(pick).toBeFocused();
  expect(
    await page.evaluate(
      () => window.workbenchFixture.filePickerCalls.at(-1)?.role,
    ),
  ).toBe("protocolReadbackTarget");
  await expect(
    panel.getByText("目标 · Virtual serial · 会话 session · 代次 1"),
  ).toBeInViewport({ ratio: 1 });
  await expect(start).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  const receives = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".kermit-receive"))
        .map(({ params }) => params),
    );
  expect(await receives()).toEqual([]);
  await dialog.screenshot({
    path: testInfo.outputPath("kermit-zh-dark-narrow.png"),
  });
  await start.click();
  await expect
    .poll(receives)
    .toEqual([{ targetRef: target.reference, startEventSeq: "1" }]);
});

test("native Kermit file controls show the selected destination before receiving", async ({
  page,
}) => {
  const target = transferFile("native-target", "selected.bin", "0");
  const dialog = await openProtocolTransfer(page, { captureTarget: target });
  await dialog.getByRole("tab", { name: "Kermit" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "Kermit" });
  await panel.getByRole("radio", { name: "Receive", exact: true }).click();
  const { button, field } = transferFileLocators.target;
  const location = panel.locator("xpath=." + field);
  await expect(location).toHaveValue("");
  await panel.locator("xpath=." + button).click();
  await expect(location).toHaveValue(target.name);
  await expect(
    panel.getByRole("button", { name: "Receive with Kermit" }),
  ).toBeEnabled();
});
