/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { releaseAfterRowChange } from "./press-choice";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";
import { zhCN } from "../../src/i18n/zh-CN";
import { en } from "../../src/i18n/en";
import { auditAccessibility } from "./accessibility";
import { workbenchStreamItems } from "./workbench-stream.fixture";

for (const offset of [0, 1])
  test(`device picker cannot choose a new port that replaces a pressed row (${offset}px)`, async ({
    page,
  }, info) => {
    const before = {
      ...fixtureDevice,
      deviceId: "peer-old",
      systemName: "Peer A",
    };
    const after = {
      ...fixtureDevice,
      deviceId: "peer-new",
      systemName: "Peer B",
    };
    await seedWorkbenchFixture(page, {
      language: "en",
      watchDeviceDirectory: true,
      secondDevice: before,
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const trigger = page.getByRole("combobox", {
      name: "Choose device",
      exact: true,
    });
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await draft.fill("TARGET A");
    await trigger.click();
    const first = page.getByRole("option", { name: /Peer A/ });
    const next = page.getByRole("option", { name: /Peer B/ });
    await releaseAfterRowChange(
      first,
      next,
      async () => {
        expect(
          await page.evaluate(
            (devices) =>
              window.workbenchFixture.publishDeviceDirectory(devices),
            [fixtureDevice, after],
          ),
        ).toBe(1);
        await expect(next).toBeVisible();
        await expect(next).toBeEnabled();
      },
      offset,
    );
    await page.screenshot({
      path: info.outputPath("device-change-release.png"),
    });
    await expect(next).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toContainText("Virtual serial");
    await expect(draft).toHaveValue("TARGET A");
    await trigger.click();
    await next.click();
    await expect(trigger).toContainText("Peer B");
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

for (const language of ["zh", "en"] as const) {
  test(`wireless Escape restores the parent menu before the toolbar (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({
      width: language === "zh" ? 820 : 460,
      height: 570,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      motion: language === "zh" ? "reduced" : "full",
      sidebarCollapsed: true,
      secondDevice: {
        ...fixtureDevice,
        deviceId: "mapped",
        systemName: "COM11",
        fingerprint: { transport: "serial", evidence: "unreliable" },
      },
    });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP EDIT");
    const trigger = page.getByRole("button", {
      name: t["workbench.tools.more"],
      exact: true,
    });
    const wireless = page.getByRole("menuitem", {
      name: t["workbench.wireless.title"],
      exact: true,
    });
    const device = page.getByRole("menuitem", { name: /COM11/ });
    await trigger.press("ArrowDown");
    await wireless.press("ArrowRight");
    await expect(device).toBeFocused();
    await device.dispatchEvent("keydown", {
      key: "Escape",
      isComposing: true,
    });
    await expect(device).toBeFocused();
    await device.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
    await expect(device).toBeFocused();
    await page.screenshot({
      path: info.outputPath("wireless-open-" + language + ".png"),
    });
    await page.keyboard.down("Escape");
    await expect(device).toBeHidden();
    await expect(wireless).toBeFocused();
    await page.keyboard.down("Escape");
    await page.keyboard.up("Escape");
    await expect(wireless).toBeFocused();
    await page.screenshot({
      path: info.outputPath("wireless-parent-" + language + ".png"),
    });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("KEEP EDIT");
    await expect(
      page.getByRole("combobox", {
        name: t["workbench.tools.chooseDevice"],
        exact: true,
      }),
    ).toContainText("Virtual serial");
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const wireless of [false, true]) {
  test(`device discovery denied in the ${wireless ? "wireless menu" : "port list"} keeps the current draft`, async ({
    page,
  }, info) => {
    const t = wireless ? zhCN : en;
    await page.setViewportSize({ width: wireless ? 820 : 390, height: 620 });
    await seedWorkbenchFixture(page, {
      language: wireless ? "zh" : "en",
      theme: wireless ? "dark" : "light",
      sidebarCollapsed: true,
      secondDevice: {
        ...fixtureDevice,
        deviceId: "mapped",
        systemName: "COM11",
        fingerprint: { transport: "serial", evidence: "unreliable" },
      },
    });
    await page.goto("./#/");
    if (!wireless)
      await page
        .getByRole("button", {
          name: `${t["workbench.open"]} Virtual serial`,
          exact: true,
        })
        .click();
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("CURRENT EDIT");
    await page.evaluate(() => {
      window.workbenchFixture.deviceRefreshError = {
        code: "PERMISSION_DENIED",
        message: "EXPLICIT_FIXTURE_SECRET",
        retryable: false,
      };
    });
    const trigger = wireless
      ? page.getByRole("button", {
          name: t["workbench.tools.more"],
          exact: true,
        })
      : page.getByRole("combobox", {
          name: t["workbench.tools.chooseDevice"],
          exact: true,
        });
    async function open() {
      await trigger.press(wireless ? "ArrowDown" : "Enter");
      if (wireless)
        await page
          .getByRole("menuitem", {
            name: t["workbench.wireless.title"],
            exact: true,
          })
          .press("ArrowRight");
    }
    await open();
    const list = page
      .getByRole(wireless ? "menu" : "listbox")
      .filter({ hasText: "COM11" })
      .last();
    await expect(list).toBeVisible();
    const alert = list.getByText(t["nativeError.permissionDenied"], {
      exact: true,
    });
    await expect(list).toHaveAccessibleDescription(
      `${t["workbench.deviceRefreshFailed"]} ${t["nativeError.permissionDenied"]}`,
    );
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(page.locator("body")).not.toContainText(
      /EXPLICIT_FIXTURE_SECRET|PERMISSION_DENIED/,
    );
    await expect(page.locator("[data-sonner-toast] [role=alert]")).toHaveCount(
      0,
    );
    await page.screenshot({
      path: info.outputPath(wireless ? "refresh-zh.png" : "refresh-en.png"),
      animations: "disabled",
    });
    await auditAccessibility(page, info, "device-refresh");
    async function close() {
      if (wireless) await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    await close();
    await expect(draft).toHaveValue("CURRENT EDIT");
    const send = page.getByRole("button", {
      name: t["workbench.send"],
      exact: true,
    });
    if (wireless) await expect(send).toBeDisabled();
    else await expect(send).toBeEnabled();
    await page.evaluate(() => {
      delete window.workbenchFixture.deviceRefreshError;
    });
    await open();
    await expect(list).toBeVisible();
    await expect(alert).toHaveCount(0);
    await expect(list).not.toHaveAttribute("aria-describedby");
    await close();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual(wireless ? [] : ["device"]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    // 一轮受限只读查询含两次权限恢复，重新打开后一次成功。
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.hostQueries.filter(
          (id) => id === "device.refresh",
        ),
      ),
    ).toHaveLength(4);
  });
}

for (const language of ["zh", "en"] as const) {
  test(
    "a restored directory needs a fresh press before opening (" +
      language +
      ")",
    async ({ page }, info) => {
      const t = language === "zh" ? zhCN : en;
      await page.setViewportSize({
        width: language === "zh" ? 420 : 1050,
        height: 620,
      });
      await seedWorkbenchFixture(page, {
        language,
        watchDeviceDirectory: true,
        theme: language === "zh" ? "dark" : "light",
        sidebarCollapsed: true,
      });
      await page.goto("./#/");
      const picker = page.locator(".workbench-device-select");
      const open = page.getByRole("button", {
        name: t["workbench.open"] + " Virtual serial",
        exact: true,
      });
      const draft = page.getByRole("textbox", {
        name: t["workbench.draft"],
        exact: true,
      });
      await draft.fill("KEEP");
      const publish = async (stale: boolean) =>
        expect(
          await page.evaluate(
            ({ device, stale }) =>
              window.workbenchFixture.publishDeviceDirectory([device], stale),
            { device: fixtureDevice, stale },
          ),
        ).toBe(1);
      await open.hover();
      await page.mouse.down();
      try {
        await expect(open).toBeFocused();
        await publish(true);
        await expect(open).toBeDisabled();
        await expect(picker).toHaveAccessibleDescription(
          t["workbench.tools.deviceListStale"] + " · Virtual serial",
        );
        await publish(false);
        await expect(open).toBeEnabled();
        await expect(picker).toHaveAccessibleDescription("Virtual serial");
      } finally {
        await page.mouse.up();
      }
      await page.screenshot({
        path: info.outputPath("restore-open-" + language + ".png"),
      });
      expect(
        await page.evaluate(() => window.workbenchFixture.connectRequests),
      ).toEqual([]);
      await expect(draft).toHaveValue("KEEP");
      await expect(picker).toBeFocused();
      await open.press("Enter");
      await expect(
        page.getByRole("button", {
          name: t["workbench.closeSession"],
          exact: true,
        }),
      ).toBeEnabled();
      expect(
        await page.evaluate(() => [
          window.workbenchFixture.connectCalls,
          window.workbenchFixture.sentBytes,
        ]),
      ).toEqual([[fixtureDevice.deviceId], []]);
    },
  );
  test(`stale directory keeps the target and distinguishes a failed refresh from an empty list (${language})`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: 820, height: 600 });
    await seedWorkbenchFixture(page, {
      language,
      watchDeviceDirectory: true,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const picker = page.locator(".workbench-device-select");
    await expect(picker).toContainText("Virtual serial");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("KEEP MY EDIT");
    const stale = t["workbench.tools.deviceListStale"];
    const empty = t["workbench.noDevices"];
    const list = page.getByRole("listbox");
    async function expectFullLabel() {
      const value = picker.locator('[data-slot="select-value"]');
      expect(
        await value.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
    }
    async function close() {
      await page.keyboard.press("Escape");
      await expect(picker).toBeFocused();
    }

    expect(
      await page.evaluate(() =>
        window.workbenchFixture.publishDeviceDirectory([], true),
      ),
    ).toBe(1);
    await expect(picker).toHaveText(t["workbench.deviceListOutdated"]);
    await expect(picker).toHaveAccessibleDescription(stale);
    await expectFullLabel();
    await picker.press("Enter");
    await expect(list).toHaveAccessibleDescription(stale);
    await expect(list).not.toContainText(empty);
    await page.screenshot({
      path: info.outputPath("directory-stale.png"),
      animations: "disabled",
    });
    await close();

    await page.evaluate(
      (device) =>
        window.workbenchFixture.publishDeviceDirectory([device], true),
      fixtureDevice,
    );
    await expect(picker).toContainText("Virtual serial");
    await expect(picker).toHaveAccessibleDescription(
      stale + " · Virtual serial",
    );
    const open = page.getByRole("button", {
      name: t["workbench.open"] + " Virtual serial",
      exact: true,
    });
    await expect(open).toBeDisabled();
    await expect(open).toHaveAccessibleDescription(stale);
    await expectFullLabel();
    await page.screenshot({
      path: info.outputPath("directory-target.png"),
      animations: "disabled",
    });

    await page.evaluate(() =>
      window.workbenchFixture.publishDeviceDirectory([]),
    );
    await expect(picker).toHaveText(empty);
    await expect(picker).not.toHaveAttribute("aria-description");
    await page.evaluate(() => {
      window.workbenchFixture.deviceRefreshError = {
        code: "PERMISSION_DENIED",
        message: "EXPLICIT_FIXTURE_SECRET",
        retryable: false,
      };
    });
    await picker.press("Enter");
    await expect(list).toContainText(t["nativeError.permissionDenied"]);
    await expect(list).not.toContainText(empty);
    await close();
    await expect(picker).toHaveText(t["workbench.deviceRefreshError"]);
    await expectFullLabel();
    await expect(picker).toHaveAccessibleDescription(
      t["workbench.deviceRefreshFailed"],
    );
    await page.evaluate((device) => {
      const fixture = window.workbenchFixture;
      delete fixture.deviceRefreshError;
      fixture.nextDeviceRefresh = [device];
    }, fixtureDevice);
    await picker.press("Enter");
    await expect(list).toContainText("Virtual serial");
    await expect(list).not.toHaveAttribute("aria-describedby");
    await close();
    await expect(picker).toContainText("Virtual serial");
    await expect(picker).toHaveAccessibleDescription("Virtual serial");
    await expect(open).toBeEnabled();
    await expect(draft).toHaveValue("KEEP MY EDIT");
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("a late device refresh failure keeps focus outside the dismissed picker", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  const picker = page.getByRole("combobox", {
    name: "Choose device",
    exact: true,
  });
  await expect(picker).toBeEnabled();
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.deviceRefreshError = {
      code: "HOST_BUSY",
      message: "PRIVATE_REFRESH_REASON",
      retryable: true,
    };
    fixture.deviceRefreshGate = new Promise<void>((resolve) => {
      fixture.releaseDeviceRefresh = resolve;
    });
  });
  await picker.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.hostQueries.includes("device.refresh"),
      ),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(picker).toBeFocused();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("KEEP");
  await page.evaluate(() => window.workbenchFixture.releaseDeviceRefresh?.());
  const alert = page.getByRole("alert");
  await expect(alert).toContainText(en["workbench.deviceRefreshFailed"]);
  await expect(alert).toContainText(en["nativeError.hostBusy"]);
  await expect(alert).not.toContainText("PRIVATE_REFRESH_REASON");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const sample of [
  {
    language: "zh",
    theme: "dark",
    width: 1400,
    height: 925,
    message: "Subscription ended; request a new snapshot",
  },
  {
    language: "en",
    theme: "light",
    width: 410,
    height: 680,
    message:
      "Subscription ended; request a new snapshot\n" + "detail_".repeat(1000),
  },
] as const)
  test(`stream error details keep the notification frame fixed (${sample.language}/${sample.theme})`, async ({
    page,
  }, info) => {
    const messages = sample.language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, {
      ...sample,
      sidebarCollapsed: sample.width < 600,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: `${messages["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBeGreaterThan(0);
    const items = workbenchStreamItems();
    if (sample.language === "zh") {
      items.push({
        kind: "reader_gap",
        gap: {
          hostId: "workbench-gui-host",
          instanceEpoch: "1",
          sessionId: "session",
          sessionEpoch: "1",
          reason: "reader_overflow",
          missingEventRange: { start: "4", end: "5" },
        },
      });
    }
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      items as unknown[],
    );
    if (sample.language === "zh")
      await expect(
        page.locator("[data-sonner-toast]").filter({
          hasText: messages["workbench.gapHelp"],
        }),
      ).toBeVisible();
    const draft = page.getByRole("textbox", {
      name: messages["workbench.draft"],
      exact: true,
    });
    await draft.fill("unsent local draft");
    await expect
      .poll(() =>
        page.evaluate(
          (message) =>
            window.workbenchFixture.endRaw({
              code: "CURSOR_EXPIRED",
              message,
              retryable: false,
            }),
          sample.message,
        ),
      )
      .toBeGreaterThan(0);
    const notice = page.locator("[data-sonner-toast]").filter({
      hasText: messages["workbench.streamUnavailable"],
    });
    await expect(notice).toBeVisible();
    await notice.hover();
    await page.waitForTimeout(450);
    const before = await notice.boundingBox();
    const trigger = notice.getByRole("button", {
      name: messages["workbench.errorDetails"],
      exact: true,
    });
    const help = notice.getByText(messages["workbench.streamCursorHelp"], {
      exact: true,
    });
    await expect(help).toBeVisible();
    await expect(notice).not.toContainText(
      messages["workbench.disconnectHelp"],
    );
    const textBox = await help.boundingBox();
    const buttonBox = await trigger.boundingBox();
    expect(Math.abs(buttonBox!.y - textBox!.y)).toBeLessThan(3);
    expect(buttonBox!.x).toBeGreaterThanOrEqual(
      textBox!.x + textBox!.width - 1,
    );
    for (const key of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      await trigger.dispatchEvent("keydown", { key: "Enter", ...key });
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
    }
    await expect(trigger).toHaveText("");
    await expect(trigger.locator('svg[aria-hidden="true"]')).toBeVisible();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await page.screenshot({
      path: info.outputPath("stream-error-compact.png"),
    });
    if (sample.language === "zh") {
      await page.keyboard.press("Alt+t");
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(trigger).toBeFocused();
      await page.keyboard.down("Enter");
      try {
        await page.keyboard.down("Enter");
      } finally {
        await page.keyboard.up("Enter");
      }
    } else await trigger.click();
    await expect(trigger).toHaveAttribute("aria-expanded", "true");
    await expect(trigger.locator("svg")).toHaveCSS(
      "transform",
      "matrix(-1, 0, 0, -1, 0, 0)",
    );
    await page.waitForTimeout(200);
    const after = await notice.boundingBox();
    await page.screenshot({
      path: info.outputPath("stream-error-details.png"),
    });
    expect(Math.abs(after!.width - before!.width)).toBeLessThan(1);
    expect(Math.abs(after!.height - before!.height)).toBeLessThan(1);
    expect(Math.abs(after!.x - before!.x)).toBeLessThan(1);
    expect(Math.abs(after!.y - before!.y)).toBeLessThan(1);
    const details = page.getByRole("region", {
      name: messages["workbench.errorDetails"],
      exact: true,
    });
    await expect(details).toHaveText(sample.message);
    await expect(details).toBeFocused();
    const panel = page.getByRole("dialog", {
      name: messages["workbench.errorDetails"],
      exact: true,
    });
    const panelBox = await panel.boundingBox();
    expect(panelBox!.y + panelBox!.height).toBeLessThanOrEqual(after!.y);
    expect(
      Math.abs(panelBox!.x + panelBox!.width - (after!.x + after!.width)),
    ).toBeLessThanOrEqual(2);
    expect(after!.y - (panelBox!.y + panelBox!.height)).toBeLessThanOrEqual(12);
    expect(panelBox!.x).toBeGreaterThanOrEqual(0);
    expect(panelBox!.x + panelBox!.width).toBeLessThanOrEqual(sample.width);
    if (sample.language === "zh") {
      const reloading = page.waitForEvent("dialog", {
        predicate: (dialog) => dialog.type() === "beforeunload",
      });
      await page.evaluate(() => {
        setTimeout(() => location.reload(), 0);
      });
      await (await reloading).dismiss();
      await expect(draft).toHaveValue("unsent local draft");
      await expect(panel).toBeVisible();
      await expect
        .poll(async () => (await panel.boundingBox())?.x)
        .toBeCloseTo(panelBox!.x, 0);
      await page.screenshot({
        path: info.outputPath("stream-error-details-after-reload-cancel.png"),
      });
    }
    // 接收区/发送区改高会移动通知；详情必须随真实容器更新定位。
    const gapBefore = after!.y - (panelBox!.y + panelBox!.height);
    await page.evaluate(() => {
      const root = document.documentElement;
      const bottom =
        getComputedStyle(root)
          .getPropertyValue("--workbench-toast-bottom")
          .trim() || "24px";
      root.style.setProperty(
        "--workbench-toast-bottom",
        `calc(${bottom} + 40px)`,
      );
    });
    await expect
      .poll(async () => {
        const anchor = await notice.boundingBox();
        const moved = await panel.boundingBox();
        return Math.abs(anchor!.y - (moved!.y + moved!.height) - gapBefore);
      })
      .toBeLessThanOrEqual(1);
    const movedNotice = await notice.boundingBox();
    expect(after!.y - movedNotice!.y).toBeGreaterThan(30);
    const geometry = await details.evaluate((element) => ({
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
      height: element.clientHeight,
      scrollHeight: element.scrollHeight,
    }));
    expect(geometry.scrollWidth).toBeLessThanOrEqual(geometry.width + 1);
    if (sample.language === "en") {
      expect(geometry.scrollHeight).toBeGreaterThan(geometry.height);
      await details.hover();
      await page.waitForTimeout(5500);
      await expect(details).toBeVisible();
    }
    await expect(draft).toHaveValue("unsent local draft");
    if (sample.language === "zh") await page.keyboard.press("Escape");
    else await trigger.click();
    await expect(details).toBeHidden();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect(trigger).toBeFocused();
    if (sample.language === "zh") {
      await trigger.click();
      await expect(details).toBeVisible();
      const anchor = notice.locator(".app-notification");
      // 模拟重排期间卡片暂时没有可定位的矩形，详情不能跳到视口原点。
      await anchor.evaluate((element) => {
        element.style.display = "none";
      });
      await expect(panel).toBeHidden({ timeout: 1800 });
      await page.keyboard.press("Escape");
      await anchor.evaluate((element) => {
        element.style.removeProperty("display");
      });
      await expect(trigger).toHaveAttribute("aria-expanded", "false");
      await trigger.click();
      await expect
        .poll(async () => {
          const card = await notice.boundingBox();
          const popup = await panel.boundingBox();
          return card && popup
            ? Math.abs(card.x + card.width - popup.x - popup.width)
            : Infinity;
        })
        .toBeLessThanOrEqual(2);
    }
  });

for (const sample of [
  { language: "zh", theme: "dark", width: 1400, height: 925 },
  { language: "en", theme: "light", width: 880, height: 600 },
] as const)
  test(`connection notification stays anchored through hover (${sample.language}/${sample.theme})`, async ({
    page,
  }, info) => {
    const messages = sample.language === "zh" ? zhCN : en;
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, {
      language: sample.language,
      theme: sample.theme,
      motion: "full",
      connectFailure: {
        code: "ACCESS_DENIED",
        message: "Fixture cannot open port",
        retryable: false,
      },
      hostFailure: {
        code: "UNAUTHENTICATED",
        message: "EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
        retryable: false,
      },
    });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: `${messages["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    const toasts = page.locator('[data-sonner-toast][data-removed="false"]');
    await expect(toasts).toHaveCount(1);
    await expect(toasts.getByRole("alert")).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.failHost()))
      .toBeGreaterThan(0);
    const notice = toasts.filter({
      hasText: messages["workbench.hostUnavailable"],
    });
    await expect(toasts).toHaveCount(2);
    await expect(notice).toBeVisible();
    const previous = toasts.and(page.locator('[data-front="false"]'));
    await expect(notice).toHaveAttribute("data-front", "true");
    await expect(notice).toHaveAttribute("data-expanded", "false");
    await expect(previous).toHaveAttribute("data-expanded", "false");
    await expect(previous.locator("[data-content]")).toBeHidden();
    await expect
      .poll(async () => {
        const front = await notice.boundingBox();
        const rear = await previous.boundingBox();
        return (
          !!front &&
          !!rear &&
          rear.y < front.y &&
          rear.y + rear.height > front.y
        );
      })
      .toBe(true);
    await page.screenshot({
      path: info.outputPath("notification-stack-resting.png"),
    });
    await page.keyboard.press("Alt+t");
    await expect(previous).toHaveAttribute("data-expanded", "true");
    await expect(previous.locator("[data-content]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(previous).toHaveAttribute("data-expanded", "false");
    await expect(notice.getByRole("button")).toHaveCount(0);
    await expect(notice.getByRole("link")).toHaveCount(0);
    await expect(
      notice.getByText(messages["nativeError.unauthenticated"]),
    ).toBeVisible();
    await notice.hover();
    await page.waitForTimeout(250);
    const hovered = await notice.boundingBox();
    await page.mouse.move(24, 80);
    await expect(previous).toHaveAttribute("data-expanded", "false");
    const resting = await notice.boundingBox();
    await notice.hover();
    await page.waitForTimeout(250);
    await expect(previous).toHaveAttribute("data-expanded", "true");
    const returned = await notice.boundingBox();
    const toastBoxes = await toasts.evaluateAll((nodes) =>
      nodes
        .map((node) => ({
          top: node.getBoundingClientRect().top,
          bottom: node.getBoundingClientRect().bottom,
        }))
        .sort((a, b) => a.top - b.top),
    );
    await page.screenshot({
      path: info.outputPath("connection-notice-before-or-after.png"),
    });
    await info.attach("hover-geometry", {
      body: JSON.stringify({ hovered, resting, returned }, null, 2),
      contentType: "application/json",
    });
    expect(Math.abs(hovered!.y - resting!.y)).toBeLessThan(1);
    expect(Math.abs(returned!.y - resting!.y)).toBeLessThan(1);
    expect(toastBoxes[0]!.bottom).toBeLessThan(toastBoxes[1]!.top);
    const composer = await page
      .getByRole("region", { name: messages["workbench.send"], exact: true })
      .boundingBox();
    expect(returned!.y + returned!.height).toBeLessThanOrEqual(composer!.y);
    expect(await page.locator("body").innerText()).not.toMatch(
      /EXPLICIT_FIXTURE_SECRET|C:\/private\/fixture-user/,
    );
  });

for (const scenario of [
  "retry",
  "switch before failure",
  "switch before success",
] as const) {
  const switchTarget = scenario !== "retry";
  const fails = scenario !== "switch before success";
  test(`delayed open keeps the original target (${scenario})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({
      width: switchTarget ? 520 : 1280,
      height: 720,
    });
    await seedWorkbenchFixture(page, {
      language: "en",
      theme: switchTarget ? "dark" : "light",
      sidebarCollapsed: switchTarget,
      secondDevice: { ...fixtureDevice, deviceId: "peer" },
      connectFailure: fails
        ? {
            code: "ACCESS_DENIED",
            message: "PRIVATE_OPEN_DETAIL",
            retryable: false,
          }
        : undefined,
    });
    await page.goto("./#/");
    const chooser = page.locator(".workbench-device-select");
    const original = page.getByRole("button", {
      name: "Open Virtual serial · device",
      exact: true,
    });
    await expect(original).toBeEnabled();
    const release = await page.evaluateHandle(() => {
      let finish!: () => void;
      window.workbenchFixture.connectGate = new Promise<void>((resolve) => {
        finish = resolve;
      });
      return finish;
    });
    const calls = () =>
      page.evaluate(() => window.workbenchFixture.connectCalls);
    await original.focus();
    await page.keyboard.down("Enter");
    await expect.poll(calls).toEqual(["device"]);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(chooser).toHaveAttribute("aria-expanded", "false");
    await expect(chooser).toBeFocused();
    const inspect = page.getByRole("button", {
      name: en["workbench.diagnostics.openFailure"],
    });
    const draft = page.getByRole("textbox", {
      name: en["workbench.draft"],
      exact: true,
    });
    if (switchTarget) {
      await page.setViewportSize({ width: 320, height: 720 });
      await chooser.click();
      await page.getByRole("option").filter({ hasText: "peer" }).click();
      const source = chooser.locator(".workbench-port-source");
      await expect(source).toHaveText("peer");
      await expect(source).toBeInViewport({ ratio: 1 });
      await expect(
        page.getByRole("button", {
          name: en["workbench.tools.more"],
          exact: true,
        }),
      ).toBeInViewport({ ratio: 1 });
      await page.screenshot({
        path: info.outputPath("narrow-device-source.png"),
        animations: "disabled",
      });
      await page.setViewportSize({ width: 520, height: 720 });
      await expect(
        page.getByRole("button", { name: "Open Virtual serial · peer" }),
      ).toBeDisabled();
      await draft.fill("KEEP");
    }
    await release.evaluate((finish) => finish());
    await release.dispose();
    const error = page.locator("[data-sonner-toast]").getByRole("alert");
    if (fails) {
      await expect(error).toBeVisible();
      await page.screenshot({
        path: info.outputPath(
          "open-" + (switchTarget ? "switch" : "retry") + ".png",
        ),
      });
      await expect(error).toContainText("Virtual serial · device");
      await expect(error).toContainText(en["nativeError.accessDenied"]);
      await expect(error).not.toContainText("PRIVATE_OPEN_DETAIL");
    }
    expect(await calls()).toEqual(["device"]);
    if (switchTarget) {
      await expect(
        page.getByRole("button", { name: "Open Virtual serial · peer" }),
      ).toBeEnabled();
      await expect(inspect).toHaveCount(0);
      if (!fails) await expect(error).toHaveCount(0);
      await expect(draft).toBeFocused();
      await expect(draft).toHaveValue("KEEP");
    } else {
      await expect(inspect).toBeEnabled();
      await expect(chooser).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(original).toBeFocused();
      await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
      await page.keyboard.press("Enter");
      await expect(
        page.getByRole("button", { name: "Close session", exact: true }),
      ).toBeEnabled();
      expect(await calls()).toEqual(["device", "device"]);
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("connection diagnostics navigates to and focuses the recovery section", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "zh",
    hostStart: "failed",
    hostFailure: {
      code: "UNAUTHENTICATED",
      message: "EXPLICIT_FIXTURE_SECRET",
      retryable: false,
    },
  });
  await page.goto("./#/");
  const notice = page
    .locator("[data-sonner-toast]")
    .filter({ hasText: zhCN["workbench.hostUnavailable"] });
  await expect(notice).toBeVisible();
  await expect(
    notice.getByText(zhCN["nativeError.unauthenticated"]),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: zhCN["commands.title"] });
  await palette.getByRole("combobox").fill(zhCN["shell.diagnostics"]);
  await palette
    .getByRole("option", { name: zhCN["shell.diagnostics"], exact: true })
    .click();
  await expect(page).toHaveURL(/#\/settings\?focus=recovery$/);
  await expect(page.locator("#settings-recovery")).toBeFocused();
});
