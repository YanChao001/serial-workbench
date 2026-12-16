/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { openProtocolTransfer, transferFile } from "./file-transfer.fixture";

test("YMODEM submits two ordered sources only after a valid explicit start", async ({
  page,
}, testInfo) => {
  const sources = [
    transferFile("batch-first", "payload.bin", "1025"),
    transferFile("batch-empty", "PAYLOAD.bin", "0"),
  ];
  await page.setViewportSize({ width: 1240, height: 780 });
  const dialog = await openProtocolTransfer(page, {
    batchSources: sources,
  });
  const raw = dialog.getByRole("tab", { name: "Raw" });
  const xmodem = dialog.getByRole("tab", { name: "XMODEM" });
  const ymodem = dialog.getByRole("tab", { name: "YMODEM" });
  await expect(raw).toHaveAttribute("aria-selected", "true");
  await raw.press("ArrowRight");
  await expect(xmodem).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(ymodem).toBeFocused();
  await expect(ymodem).toHaveAttribute("aria-selected", "true");
  const panel = dialog.getByRole("tabpanel", { name: "YMODEM" });
  const start = panel.getByRole("button", { name: "Send batch with YMODEM" });
  await expect(start).toBeDisabled();
  const add = panel.getByRole("button", { name: "Add file" });
  await add.click();
  await expect(add).toBeFocused();
  await add.click();
  const names = panel.getByRole("textbox", { name: "Name on peer" });
  await expect(names).toHaveCount(2);
  await expect(
    panel.getByRole("status").filter({ hasText: "2 of 32 files" }),
  ).toContainText("1,025 B");
  await expect(panel.getByRole("listitem").nth(1)).toContainText("0 B");
  await expect(names.nth(0)).toHaveValue("payload.bin");
  await expect(names.nth(1)).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await names.nth(1).fill("empty.bin");
  await expect(start).toBeEnabled();
  await expect(start).toBeInViewport({ ratio: 1 });
  await dialog.screenshot({
    path: testInfo.outputPath("ymodem-send-wide.png"),
  });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.endsWith(".ymodem-send"),
      ),
    ),
  ).toEqual([]);
  await start.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId.endsWith(".ymodem-send"))
          .map(({ params }) => params),
      ),
    )
    .toEqual([
      {
        blockBytes: "1024",
        startEventSeq: "1",
        sources: [
          { sourceRef: sources[0]!.reference, name: "payload.bin" },
          { sourceRef: sources[1]!.reference, name: "empty.bin" },
        ],
      },
    ]);
});

test("YMODEM chooses a scoped save folder in the Chinese dark narrow workbench", async ({
  page,
}, testInfo) => {
  const directory = transferFile("batch-folder", "接收文件夹", "0");
  await page.setViewportSize({ width: 420, height: 540 });
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    batchDirectory: directory,
    batchSources: [
      transferFile(
        "oversize",
        "firmware-revision-2026-test-image.bin",
        "67108865",
      ),
    ],
  });
  await dialog.getByRole("tab", { name: "YMODEM" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "YMODEM" });
  await panel.getByRole("button", { name: "添加文件" }).click();
  await expect(panel.getByRole("listitem")).toContainText(
    "67,108,865 B（超出 1 B）",
  );
  await expect(
    panel.getByRole("button", { name: "用 YMODEM 批量发送" }),
  ).toBeDisabled();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  const receive = panel.getByRole("radio", { name: "接收", exact: true });
  await panel
    .getByRole("radio", { name: "发送", exact: true })
    .press("ArrowRight");
  await expect(receive).toBeFocused();
  await page.keyboard.press("Space");
  const start = panel.getByRole("button", { name: "用 YMODEM 批量接收" });
  await expect(start).toBeDisabled();
  await panel.getByRole("button", { name: "选择保存文件夹" }).click();
  await expect(panel.getByRole("textbox", { name: "保存位置" })).toHaveValue(
    directory.name,
  );
  await expect(start).toBeEnabled();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: testInfo.outputPath("ymodem-receive-zh-dark-narrow.png"),
  });
  expect(
    await page.evaluate(() => ({
      choice: window.workbenchFixture.filePickerCalls.map(({ role }) => role),
      submitted: window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.endsWith(".ymodem-receive"),
      ),
    })),
  ).toEqual({ choice: ["source", "protocolDirectory"], submitted: [] });
  await start.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId.endsWith(".ymodem-receive"))
          .map(({ params }) => params),
      ),
    )
    .toEqual([{ directoryRef: directory.reference, startEventSeq: "1" }]);
});
