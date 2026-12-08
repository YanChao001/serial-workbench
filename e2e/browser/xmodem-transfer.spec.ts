/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";

const manifest: unknown = JSON.parse(
  readFileSync(
    new URL(
      "../../packages/plugin-sdk/examples/reference-file-protocol/manifest.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
if (!validateNodePackageManifest(manifest))
  throw new Error("Invalid file protocol manifest");

test("XMODEM uses explicit start, keyboard tabs and a scoped save location", async ({
  page,
}, testInfo) => {
  const source = {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file",
      id: "fixed-protocol-file",
      revision: "1",
    },
    name: "payload.bin",
    length: "1025",
    mime: "application/octet-stream",
  };
  const destination = {
    ...source,
    reference: { ...source.reference, id: "fixed-protocol-target" },
    name: "received.bin",
    length: "0",
  };
  await page.setViewportSize({ width: 1240, height: 780 });
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    transferSource: source,
    captureTarget: destination,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await page.getByRole("button", { name: "Workspace menu" }).press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "File transfer", exact: true })
    .click();

  const dialog = page.getByRole("dialog", {
    name: "File transfer",
    exact: true,
  });
  const raw = dialog.getByRole("tab", { name: "Raw stream" });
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
  await length.fill("67108865");
  await expect(length).toHaveAttribute("aria-invalid", "true");
  await expect(receive).toBeDisabled();
  await length.fill("1025");
  await expect(receive).toBeEnabled();
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({ path: testInfo.outputPath("xmodem-narrow.png") });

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
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    extraActions: manifest.contributes.actions,
  });
  await page.goto("./#/");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: /Virtual serial/ }).click();
  await page.getByRole("button", { name: "工作区菜单" }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "文件传输", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "文件传输", exact: true });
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
});
