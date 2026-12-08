/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { zhCN as t } from "../../src/i18n/zh-CN";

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

function file(id: string, name: string, length: string) {
  return {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file",
      id,
      revision: "1",
    },
    name,
    length,
    mime: "application/octet-stream",
  };
}

test("ZMODEM sends only after explicit selection and a valid peer file name", async ({
  page,
}, testInfo) => {
  const source = file("zmodem-source", "数据.bin", "1025");
  await page.setViewportSize({ width: 1240, height: 780 });
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    transferSource: source,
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
  const prefix = file("zmodem-prefix", "partial.bin", "512");
  const target = file("zmodem-target", "received.bin", "0");
  await page.setViewportSize({ width: 420, height: 540 });
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    language: "zh",
    theme: "dark",
    transferSource: prefix,
    captureTarget: target,
  });
  await page.goto("./#/");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: /Virtual serial/ }).click();
  await page.getByRole("button", { name: "工作区菜单" }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "文件传输", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "文件传输", exact: true });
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
  await choosePrefix.click();
  await expect(start).toBeEnabled();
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
  const target = file("auto-target", "received.bin", "0");
  await page.setViewportSize({ width: 420, height: 540 });
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    captureTarget: target,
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
  await dialog.getByRole("tab", { name: "ZMODEM" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ZMODEM" });
  await panel.getByRole("radio", { name: "Receive", exact: true }).click();
  const wait = panel.getByRole("button", { name: "Wait for peer" });
  await expect(wait).toBeDisabled();
  await panel.getByRole("button", { name: "Choose save location" }).click();
  await expect(wait).toBeEnabled();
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
  expect(await armCalls()).toEqual([]);
  await wait.click();
  await expect.poll(armCalls).toEqual([
    {
      actionId: "swb.builtin.file-protocol.zmodem-arm-receive",
      params: { targetRef: target.reference, startEventSeq: "1" },
    },
  ]);
});
