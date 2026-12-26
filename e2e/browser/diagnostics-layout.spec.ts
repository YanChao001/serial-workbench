/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("the diagnostics route saves the exact dialog preview with settings mounted", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    currentPage: "settings",
    diagnosticLogs: "WSS\nline 2",
  });
  await page.goto("./#/settings?section=recovery");
  await expect(page.getByTestId("diagnostics-save")).toBeVisible();
  await page.evaluate(() => {
    location.hash = "#/diagnostics";
  });
  const save = page.getByTestId("diagnostics-save");
  await expect(save).toHaveCount(2);
  const visible = save.filter({ visible: true });
  await expect(visible).toBeEnabled();
  const panel = page.getByRole("region", { name: en["diagnostics.preview"] });
  await expect(panel.locator("time")).toHaveAttribute(
    "datetime",
    "2026-10-28T00:00:00Z",
  );
  const details = panel.locator("button[aria-haspopup=dialog]");
  await details.click();
  const report = page.getByRole("dialog").getByTestId("diagnostics-report");
  await expect(report).toBeVisible();
  const text = await report.textContent();
  expect(text).toContain("WSS");
  await page.keyboard.press("Escape");
  await expect(report).toHaveCount(0);
  await expect(details).toBeFocused();
  await panel
    .getByRole("button", { name: en["diagnostics.copy"], exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual([text]);
  await visible.focus();
  await page.keyboard.down("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedDiagnostics))
    .toEqual([text]);
  await expect(visible).toBeEnabled();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(visible).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.savedDiagnostics),
  ).toEqual([text]);
  await visible.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.savedDiagnostics))
    .toEqual([text, text]);
});

test("the Help command collects a report while the diagnostics page is closed", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "zh",
    diagnosticLogs: "menu fixture",
  });
  await page.goto("./#/");
  await page
    .locator(".app-title-bar")
    .getByRole("button", { name: zhCN["title.help"], exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: zhCN["commands.copyDiagnostics"] })
    .press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
    .toEqual([expect.stringContaining('"recentLogs": "menu fixture"')]);
  await expect(page.getByTestId("diagnostics-save")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.savedDiagnostics),
  ).toEqual([]);
});

const samples = [
  { language: "en", theme: "dark", width: 380, height: 580, messages: en },
  { language: "zh", theme: "dark", width: 410, height: 460, messages: zhCN },
  { language: "en", theme: "light", width: 1240, height: 760, messages: en },
] as const;

for (const { language, theme, width, height, messages } of samples) {
  test(`diagnostics keep actions and a long report usable at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {
      currentPage: "settings",
      language,
      theme,
      sidebarCollapsed: true,
      ...(width === 380 && { sharedSettings: { fontSize: "lg" as const } }),
      diagnosticLogs:
        "serial diagnostic ".repeat(30) + "X".repeat(1300) + "\n".repeat(80),
    });
    await page.goto("./#/settings?focus=recovery");

    const panel = page.getByRole("region", {
      name: messages["diagnostics.preview"],
    });
    const title = panel.getByRole("heading", {
      name: messages["diagnostics.preview"],
    });
    const copy = panel.getByRole("button", {
      name: messages["diagnostics.copy"],
    });
    const save = panel.getByRole("button", {
      name: messages["diagnostics.save"],
    });
    const refresh = panel.getByRole("button", {
      name: messages["diagnostics.refresh"],
    });
    await expect(refresh).toBeEnabled();
    await expect(panel.getByText(messages["diagnostics.logs"])).toBeVisible();

    await expect(
      panel.getByText(messages["diagnostics.included"]),
    ).toBeVisible();
    await expect(panel.getByText("headless-fixture · x64")).toBeVisible();
    await expect(panel.getByText("0.1.0 · Tauri 2.0.0")).toBeVisible();
    expect(
      await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    const geometry = await Promise.all([
      title.boundingBox(),
      copy.boundingBox(),
      save.boundingBox(),
      refresh.boundingBox(),
    ]);
    const [heading, copyBox, saveBox, refreshBox] = geometry;
    if (!heading || !copyBox || !saveBox || !refreshBox)
      throw new Error("Missing diagnostics geometry");
    if (width < 500) {
      expect(copyBox.y).toBeGreaterThan(heading.y + heading.height);
      expect(Math.abs(copyBox.x - refreshBox.x)).toBeLessThan(1);
      expect(Math.abs(saveBox.width - refreshBox.width)).toBeLessThan(1);
      expect(Math.abs(saveBox.y - refreshBox.y)).toBeLessThan(1);
    } else {
      expect(Math.abs(copyBox.y - heading.y)).toBeLessThan(6);
      expect(copyBox.x).toBeGreaterThanOrEqual(heading.x + heading.width);
    }
    for (const action of [copyBox, saveBox, refreshBox]) {
      expect(action.height).toBeGreaterThanOrEqual(28);
      expect(action.x + action.width).toBeLessThanOrEqual(width);
    }

    const disclosure = panel.getByRole("button", {
      name: messages["diagnostics.details"],
    });
    await disclosure.focus();
    const panelBox = await panel.boundingBox();
    await disclosure.press("Enter");
    const report = page.getByRole("dialog", {
      name: messages["diagnostics.details"],
    });
    const preview = report.getByTestId("diagnostics-report");
    await expect(preview).toBeFocused();
    expect(
      await preview.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await preview.press("PageDown");
    await expect
      .poll(() => preview.evaluate((element) => element.scrollTop))
      .toBeGreaterThan(0);

    await report.screenshot({
      path: info.outputPath(`diagnostics-report-${width}.png`),
    });
    await page.keyboard.press("Escape");
    await expect(disclosure).toBeFocused();
    expect(await panel.boundingBox()).toEqual(panelBox);
    await save.focus();
    await save.press("Enter");
    await expect(save).toBeFocused();
    await expect(save).toBeEnabled();
    await expect(preview).toHaveCount(0);
    await expect(
      page.getByText(messages["diagnostics.saved"], { exact: true }),
    ).toHaveCount(0);
    await panel.screenshot({
      path: info.outputPath(`diagnostics-${width}.png`),
    });
  });
}
