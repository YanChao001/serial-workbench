/// <reference lib="dom" />
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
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

async function openTransfer(page: Page, language: "en" | "zh") {
  const chinese = language === "zh";
  const title = chinese ? "文件传输" : "File transfer";
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    language,
    theme: chinese ? "dark" : "light",
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: /Virtual serial/ }).click();
  await page
    .getByRole("button", { name: chinese ? "工作区菜单" : "Workspace menu" })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  return page.getByRole("dialog", { name: title, exact: true });
}

test("readback verification requires a Kermit transfer pair and fits a narrow localized tool", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 620 });
  const dialog = await openTransfer(page, "zh");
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
});

test("readback controls share the same row in a wide window", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  const dialog = await openTransfer(page, "en");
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
});
