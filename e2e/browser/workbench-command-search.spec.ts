/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("Ctrl+K opens a workbench tool from ANSI input without sending keys", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  const terminal = page.getByRole("region", { name: "ANSI terminal" });
  await terminal.getByRole("switch", { name: "Send keyboard input" }).click();
  await expect(terminal.locator(".xterm-helper-textarea")).toBeFocused();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  await expect(search).toBeFocused();
  const name = en["workbench.metrics"];
  await search.fill(name);
  await expect(palette.getByRole("option", { name })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  const metrics = page.getByRole("dialog", { name, exact: true });
  await expect(metrics).toBeVisible();
  await expect(metrics.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(metrics).toBeHidden();
  await expect(
    page.getByRole("button", { name: en["workbench.tools.more"], exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("控制线入口随会话解锁，未连接时说明原因", async ({ page }) => {
  await seedWorkbenchFixture(page, { language: "zh" });
  await page.goto("./#/");
  const open = page.getByRole("button", { name: "打开 Virtual serial" });
  await expect(open).toBeEnabled();
  const palette = page.getByRole("dialog", { name: "快速操作" });
  const controls = palette.getByRole("option", { name: /控制线与回执/ });
  async function search() {
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill("控制线与回执");
  }
  await search();
  await expect(controls).toBeDisabled();
  await expect(controls).toContainText("请先打开可控制的设备会话");
  await page.keyboard.press("Escape");
  await open.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await search();
  await expect(controls).toBeEnabled();
  await expect(controls).not.toContainText("请先打开可控制的设备会话");
  await controls.click();
  await expect(
    page.getByRole("dialog", { name: "控制线与回执" }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("searching for workspace export opens the file menu without writing a file", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const menu = page.getByRole("button", { name: "Workspace menu" });
  await expect(menu).toBeEnabled();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  await palette.getByRole("combobox").fill("Export workspace file");
  await expect(
    palette.getByRole("option", { name: "Workspace · Files" }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  const files = page.getByRole("dialog", { name: "Files", exact: true });
  await expect(
    files.getByRole("button", { name: "Export workspace file" }),
  ).toBeVisible();
  await expect(files.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(files).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Files", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("workspace.export"),
      ),
    ),
  ).toEqual([]);
});
