/// <reference lib="dom" />
import { auditAccessibility } from "./accessibility";
import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";

for (const language of ["en", "zh"] as const) {
  test(`missing serial port guide works before any failed open (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    const name = t["workbench.tools.devices"];
    await page.setViewportSize({
      width: language === "zh" ? 410 : 1240,
      height: 720,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
      watchDeviceDirectory: true,
    });
    await page.goto("./#/");
    const menu = page.getByRole("button", {
      name: t["workbench.tools.more"],
      exact: true,
    });
    await expect(menu).toBeVisible();
    const direct = page.getByRole("button", { name, exact: true });
    if (await direct.isVisible()) await direct.click();
    else {
      await menu.press("ArrowDown");
      await page.getByRole("menuitem", { name, exact: true }).click();
    }
    const dialog = page.getByRole("dialog", { name, exact: true });
    await dialog
      .getByRole("tab", {
        name: t["workbench.tools.onlineDevices"],
        exact: true,
      })
      .click();
    const summary = dialog.getByText(t["workbench.tools.missingPort"], {
      exact: true,
    });
    await summary.press("Enter");
    const platform = dialog.getByRole("combobox", {
      name: t["workbench.tools.portSystem"],
      exact: true,
    });
    for (const [system, steps] of [
      ["Windows", ["windowsDeviceManager", "windowsDriver"]],
      ["macOS", ["macosHardware", "macosAccessory", "macosDriver"]],
      ["Linux", ["linuxMissing", "linuxPermissions", "linuxGroup"]],
    ] as const) {
      await platform.click();
      await page.getByRole("option", { name: system, exact: true }).click();
      for (const key of steps)
        await expect(
          dialog.getByText(t[`workbench.tools.${key}`], { exact: true }),
        ).toBeVisible();
    }
    const refreshCount = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (id) => id === "device.refresh",
          ).length,
      );
    const before = await refreshCount();
    await page.evaluate(() => {
      const fixture = window.workbenchFixture;
      fixture.deviceRefreshGate = new Promise<void>((resolve) => {
        fixture.releaseDeviceRefresh = resolve;
      });
    });
    const refresh = dialog.getByRole("button", {
      name: t["workbench.tools.recheckPorts"],
      exact: true,
    });
    await refresh.press("Enter");
    await expect(
      dialog.getByText(t["workbench.tools.checkingPorts"], { exact: true }),
    ).toBeVisible();
    await expect(refresh).toBeFocused();
    await expect(refresh).toBeDisabled();
    await page.keyboard.press("Enter");
    if (language === "zh") await page.keyboard.press("Shift+Tab");
    await page.evaluate(() => window.workbenchFixture.releaseDeviceRefresh?.());
    await expect.poll(refreshCount).toBe(before + 1);
    await expect(
      dialog.getByText(t["workbench.tools.noSerialFound"], { exact: true }),
    ).toBeVisible();
    await expect(refresh).toBeEnabled();
    await expect(language === "zh" ? platform : refresh).toBeFocused();
    await auditAccessibility(page, info, "missing-port-guide");
    await page.evaluate(() =>
      window.workbenchFixture.publishDeviceDirectory([]),
    );
    await expect(
      dialog.getByText(fixtureDevice.systemName, { exact: true }),
    ).toHaveCount(0);
    await page.evaluate(
      (device) => window.workbenchFixture.publishDeviceDirectory([device]),
      {
        ...fixtureDevice,
        deviceId: "test-port",
        systemName: "/dev/ttyUSB-test",
        fingerprint: { transport: "serial", evidence: "unreliable" } as const,
      },
    );
    await expect(
      dialog.getByText(
        t["workbench.tools.serialFound"].replace("{count}", "1"),
        { exact: true },
      ),
    ).toBeVisible();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
  });
}
