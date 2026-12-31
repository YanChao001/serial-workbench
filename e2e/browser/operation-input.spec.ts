import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { operation } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";

for (const language of ["zh", "en"] as const) {
  const t = language === "zh" ? zhCN : en;
  test(`inspects peer input on demand without sending (${language})`, async ({
    page,
  }, info) => {
    const hostId = "workbench-gui-host";
    const operationId = "peer-break";
    await page.setViewportSize({ width: 420, height: 640 });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      existingSessionEpoch: "1",
      peerReceipt: {
        operation: {
          ...operation(operationId),
          requestId: randomUUID(),
          executionHostId: hostId,
          actionId: "session.break",
          target: {
            hostId,
            kind: "session",
            id: "session",
            sessionId: "session",
            sessionEpoch: "1",
          },
        },
        input: { kind: "break", value: { durationMs: "250" } },
      },
    });
    await page.goto("./#/");
    const activity = { name: t["workbench.activity"], exact: true };
    await page.getByRole("button", activity).click();
    const trigger = page.getByRole("dialog", activity).getByRole("button", {
      name: t["common.details"],
      exact: true,
    });
    await trigger.click();
    const panel = page.locator(".workbench-operation-details");
    const reads = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.queryInputs.filter(
            (q) => q.actionId === "operation.input",
          ).length,
      );
    expect(await reads()).toBe(0);
    await panel
      .getByRole("button", {
        name: t["workbench.operationInput"] + " " + operationId,
      })
      .click();
    await expect(panel).toContainText("250");
    await panel.screenshot({ path: info.outputPath("input.png") });
    await expect(panel.getByText("BREAK", { exact: true })).toBeVisible();
    await expect(panel.getByText("250 ms", { exact: true })).toBeVisible();
    const source = panel.locator("pre");
    await expect(source).toHaveCount(0);
    await panel.locator("summary").press("Enter");
    await expect(source.locator('[data-token="property"]')).toContainText(
      "durationMs",
    );
    expect(JSON.parse((await source.textContent())!)).toEqual({
      durationMs: "250",
    });
    await page.keyboard.press("Tab");
    await expect(source).toBeFocused();
    await panel.screenshot({ path: info.outputPath("parameters.png") });
    expect(await panel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(await reads()).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}
