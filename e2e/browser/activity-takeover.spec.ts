import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";
import { repeatEnterAfterTab } from "./keyboard";

for (const zh of [false, true]) {
  test(`activity takeover requires a separate press and targets the selected client in ${zh ? "Chinese" : "English"}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: zh ? 420 : 1240,
      height: zh ? 640 : 800,
    });
    const target = {
      hostId: fixtureDevice.hostId,
      kind: "session",
      id: "session",
      sessionId: "session",
      sessionEpoch: "1",
    } as const;
    const other = "scope-assistant-" + "remote".repeat(10);
    const names = ["bench-assistant", other];
    await seedWorkbenchFixture(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      activities: names.map((mcpClientId, index) => ({
        activityId: "activity-" + index,
        actorId: "client-" + index,
        mcpClientId,
        requestId: randomUUID(),
        actionId: "session.tx",
        target,
        revealTarget: {
          pageId: "workbench",
          panelId: "send",
          sessionId: "session",
        },
        observations: "1",
        observedAt: "2026-11-21T03:00:00Z",
      })),
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: /Virtual serial/ })
      .first()
      .click();
    await expect(
      page.getByRole("tab", { name: "Virtual serial", exact: true }),
    ).toBeVisible();
    const name = zh ? "活动" : "Activity";
    await page.getByRole("button", { name, exact: true }).click();
    const dialog = page.getByRole("dialog", { name, exact: true });
    const selector = dialog.getByRole("combobox", {
      name: zh ? "要跟随的 AI 客户端" : "AI client to follow",
    });
    async function select(client: string) {
      await selector.click();
      await page.getByRole("option", { name: client, exact: true }).click();
    }
    const hint = dialog.getByText(
      zh
        ? "选中后自动跟随该客户端的活动，可随时暂停。"
        : "Selecting a client starts following its activity. You can pause at any time.",
      { exact: true },
    );
    await expect(hint).toBeVisible();
    await expect(dialog.getByRole("listitem")).toHaveCount(0);
    await dialog.screenshot({ path: info.outputPath("activity-empty.png") });
    await select("bench-assistant");
    await expect(hint).toBeHidden();
    const control = dialog.getByRole("button", {
      name: zh ? "接管 Virtual serial" : "Take control of Virtual serial",
      exact: true,
    });
    const pause = dialog.getByRole("button", {
      name: zh ? "暂停跟随" : "Pause following",
      exact: true,
    });
    const calls = () =>
      page.evaluate(() => window.workbenchFixture.lanTakeovers);
    await expect(control).toBeEnabled();
    await expect(control).toHaveAccessibleDescription(/bench-assistant/);
    await expect(dialog.getByRole("listitem")).toContainText("Virtual serial");
    await repeatEnterAfterTab(page, dialog, pause);
    await expect(pause).toBeFocused();
    await dialog.screenshot({ path: info.outputPath("activity-ready.png") });
    await repeatEnterAfterTab(page, dialog, control);
    expect(await calls()).toEqual([]);
    await expect(pause).toBeVisible();
    await pause.click();
    await expect(
      dialog.getByRole("button", {
        name: zh ? "跟随活动" : "Follow activity",
        exact: true,
      }),
    ).toBeVisible();
    expect(await calls()).toEqual([]);
    await control.press("Enter");
    await expect.poll(calls).toEqual([{ target, actorId: "client-0" }]);
    const done = dialog.getByText(
      zh
        ? "已收回此 AI 客户端在当前串口的写入权限。"
        : "AI write access to this port was revoked.",
      { exact: true },
    );
    await expect(done).toBeVisible();
    await expect(dialog.getByRole("status")).toContainText(
      zh ? "受影响操作 1 项" : "Affected operations: 1",
    );
    await expect(dialog.locator(".workbench-takeover")).toBeFocused();
    await expect(
      dialog.getByText(zh ? /暂停跟随仅/ : /Pausing stops/),
    ).toHaveCount(0);
    await dialog.screenshot({ path: info.outputPath("activity-done.png") });
    await select(other);
    await expect(pause).toBeVisible();
    await expect(control).toHaveAccessibleDescription(new RegExp(other));
    expect(
      await dialog
        .locator(".workbench-dialog-body")
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: info.outputPath("activity-client.png") });
    await expect(done).toBeHidden();
    expect(await calls()).toHaveLength(1);
  });
}
