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
    const narrow = { width: 410, height: 720 };
    const wide = { width: 1240, height: 720 };
    await page.setViewportSize(language === "zh" ? narrow : wide);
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
      const guide = dialog.locator("details[open] ol");
      const expected = {
        Windows:
          language === "zh"
            ? ["高级选项", "可选更新"]
            : ["Advanced options", "Optional updates"],
        macOS:
          language === "zh"
            ? ["macOS 15", "登录项与扩展", "隐私与安全性"]
            : ["macOS 15", "Login Items & Extensions", "Privacy & Security"],
        Linux: ["ls -l /dev/ttyUSB0", "id -nG", "dialout", "uucp"],
      };
      for (const text of expected[system])
        await expect(guide).toContainText(text);
      expect(
        await guide.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      if (system === "macOS")
        await guide.screenshot({ path: info.outputPath("driver-guide.png") });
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
    const publishPort = (
      deviceId: string,
      systemName: string,
      driver = "usbserial-v1",
    ) =>
      page.evaluate(
        (device) => window.workbenchFixture.publishDeviceDirectory([device]),
        {
          ...fixtureDevice,
          deviceId,
          systemName,
          driver,
          fingerprint: {
            transport: "serial",
            evidence: "serialNumber",
            vid: 1,
            pid: 2,
            serialNumber: "test-adapter",
          } as const,
        },
      );
    const first = "/dev/ttyUSB-test";
    await publishPort("test-port", first);
    const count = t["workbench.tools.serialFound"].replace("{count}", "1");
    const status = dialog.getByRole("status").filter({ hasText: count });
    await expect(status.getByText(count, { exact: true })).toBeVisible();
    const added = t["workbench.tools.portsAdded"];
    const removed = t["workbench.tools.portsRemoved"];
    await expect(status).toContainText(added);
    await expect(status).not.toContainText(removed);
    await expect(status.locator("bdi")).toHaveText([first]);

    // 复查把当前目录作为新基线。换一个端口时总数不变，仍应显示增减。
    await refresh.press("Enter");
    await expect.poll(refreshCount).toBe(before + 2);
    await expect(status).toHaveText(count);

    if (language === "en") await page.setViewportSize(narrow);
    await publishPort("test-port", first, "usbserial-v2");
    await expect(status).toContainText(t["workbench.tools.portDriverChanged"]);
    await expect(status).toContainText(/usbserial-v1\s*→\s*usbserial-v2/);
    await expect(status).not.toContainText(
      t["workbench.tools.portIdentityChanged"],
    );
    await expect(status.getByRole("button")).toBeVisible();
    for (const region of [dialog, status]) {
      expect(
        await region.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
    await status.screenshot({ path: info.outputPath("driver-changes.png") });
    await status.getByRole("button").press("Enter");
    await expect(
      dialog.getByRole("heading", { name: first, exact: true }),
    ).toBeFocused();
    // 查看详情不改变刷新时的对照点，恢复旧驱动后差异应消失。
    await publishPort("test-port", first);
    await expect(status).toHaveText(count);
    expect(await refreshCount()).toBe(before + 2);
    if (language === "en") await page.setViewportSize(wide);

    await publishPort("replacement", first);
    await expect(status).toContainText(
      t["workbench.tools.portIdentityChanged"],
    );
    await expect(status).not.toContainText(added);
    await expect(status).not.toContainText(removed);
    await expect(status.locator("bdi")).toHaveText([first]);
    const next =
      "/dev/serial/by-id/usb-Workbench_Test_Adapter_0123456789ABCDEF-if00-port0";
    await publishPort("replacement", next);
    await expect(status).toContainText(added);
    await expect(status).toContainText(removed);
    await expect(status).toContainText(t["workbench.tools.portMoves"]);
    await expect(status.locator("bdi")).toHaveText([
      next,
      first,
      `${first} → ${next}`,
    ]);
    await status.screenshot({ path: info.outputPath("port-changes.png") });
    await auditAccessibility(page, info, "port-changes");
    const filter = dialog.getByRole("searchbox", {
      name: t["workbench.tools.filterDevices"],
    });
    await filter.fill("no-such-port");
    const inspect = status.getByRole("button");
    await expect(inspect).toHaveCount(1);
    await inspect.press("Enter");
    await expect(
      dialog.getByRole("heading", { name: next, exact: true }),
    ).toBeFocused();
    await expect(filter).toHaveValue("");
    await filter.fill("Workbench_Test");
    await inspect.press("Enter");
    await expect(filter).toHaveValue("Workbench_Test");
    await expect(
      dialog.getByRole("heading", { name: next, exact: true }),
    ).toBeFocused();
    await page.evaluate(() =>
      window.workbenchFixture.publishDeviceDirectory([]),
    );
    await expect(filter).toBeFocused();
    await expect(filter).toHaveValue("Workbench_Test");
    const publishPair = (swapped: boolean) =>
      page.evaluate(
        (devices) => window.workbenchFixture.publishDeviceDirectory(devices),
        ["A", "B"].map((serialNumber, index) => ({
          ...fixtureDevice,
          deviceId: "adapter-" + serialNumber,
          systemName: (index === 0) !== swapped ? "COM11" : "COM12",
          fingerprint: {
            transport: "serial",
            evidence: "serialNumber",
            vid: 1,
            pid: 2,
            serialNumber,
          } as const,
        })),
      );
    await filter.fill("");
    await publishPair(false);
    const pairCount = t["workbench.tools.serialFound"].replace("{count}", "2");
    const pairStatus = dialog
      .getByRole("status")
      .filter({ hasText: pairCount });
    await expect(pairStatus).toContainText(added);
    await refresh.press("Enter");
    await expect(pairStatus).toHaveText(pairCount);
    await publishPair(true);
    await expect(pairStatus).toContainText("COM11 → COM12");
    await expect(pairStatus).toContainText("COM12 → COM11");
    await expect(pairStatus).not.toContainText(added);
    await expect(pairStatus).not.toContainText(removed);
    await pairStatus
      .getByRole("button", {
        name: t["workbench.tools.inspectPort"].replace("{name}", "COM12"),
        exact: true,
      })
      .press("Enter");
    await expect(
      dialog.getByRole("heading", { name: "COM12", exact: true }),
    ).toBeFocused();
    expect(await refreshCount()).toBe(before + 3);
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
