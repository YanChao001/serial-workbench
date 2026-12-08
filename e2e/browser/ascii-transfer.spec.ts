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

const source = {
  reference: {
    hostId: "workbench-gui-host",
    kind: "file",
    id: "ascii-source",
    revision: "1",
  },
  name: "instrument-initialization.txt",
  length: "15",
  mime: "text/plain",
};

test("ASCII separates raw transfer, validates pace and uses an explicit send", async ({
  page,
}, testInfo) => {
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
  const ascii = dialog.getByRole("tab", { name: "ASCII" });
  const raw = dialog.getByRole("tab", { name: "Raw stream" });
  await expect(raw).toHaveAttribute("aria-selected", "true");
  const tabs = dialog.getByRole("tablist").getByRole("tab");
  const asciiIndex = (await tabs.allTextContents()).indexOf("ASCII");
  expect(asciiIndex).toBeGreaterThan(0);
  await raw.focus();
  for (let index = 1; index <= asciiIndex; index++) {
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(index)).toBeFocused();
  }
  await expect(ascii).toBeFocused();
  await expect(ascii).toHaveAttribute("aria-selected", "true");
  const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
  const start = panel.getByRole("button", { name: "Send with ASCII" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "Select source file" });
  await pick.press("Enter");
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  await expect(pick).toBeFocused();
  await expect(start).toBeEnabled();
  const rate = panel.getByRole("textbox", { name: "Bytes per second" });
  const delay = panel.getByRole("textbox", { name: "Between lines (ms)" });
  await rate.fill("0");
  await expect(rate).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await rate.fill("240");
  await delay.fill("5001");
  await expect(delay).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await delay.fill("80");
  await panel.getByRole("combobox", { name: "Line ending" }).click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  const sends = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".ascii-send"))
        .map(({ params }) => params),
    );
  expect(await sends()).toEqual([]);
  await dialog.screenshot({ path: testInfo.outputPath("ascii-send-wide.png") });
  await start.click();
  await expect.poll(sends).toEqual([
    {
      sourceRef: source.reference,
      lineEnding: "crlf",
      bytesPerSecond: "240",
      interLineMs: "80",
    },
  ]);
});

test("ASCII settings and localized peer hint fit a narrow dark tool", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 620 });
  const name = "无空格旧设备初始化文件名称需要换行以便完整查看全部字符.txt";
  await seedWorkbenchFixture(page, {
    extraActions: manifest.contributes.actions,
    language: "zh",
    theme: "dark",
    transferSource: { ...source, name },
  });
  await page.goto("./#/");
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await page.getByRole("button", { name: /Virtual serial/ }).click();
  await page.getByRole("button", { name: "工作区菜单" }).press("ArrowDown");
  await page.getByRole("menuitem", { name: "文件传输", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "文件传输", exact: true });
  await dialog.getByRole("tab", { name: "ASCII" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
  await panel.getByRole("button", { name: "选择源文件" }).click();
  await expect(panel.getByRole("textbox", { name: "源文件" })).toHaveValue(
    name,
  );
  const form = panel.locator(".workbench-form-fields");
  const fields = await form
    .locator(
      ".workbench-file-selection, [data-slot=select-trigger], input:not([readonly])",
    )
    .evaluateAll((elements) =>
      elements.map((element) => {
        const { x, width, height } = element.getBoundingClientRect();
        return { x, width, height };
      }),
    );
  const [sourceField, ...settingsFields] = fields;
  expect(settingsFields).toEqual([sourceField, sourceField, sourceField]);
  await expect(panel.getByText(/此模式无对端确认/)).toBeInViewport({
    ratio: 1,
  });
  await expect(
    panel.getByRole("button", { name: "用 ASCII 发送" }),
  ).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: testInfo.outputPath("ascii-send-zh-dark-narrow.png"),
  });
});
