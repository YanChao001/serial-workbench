/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { zhCN } from "../../src/i18n/zh-CN";
import { en } from "../../src/i18n/en";
import { workbenchStreamItems } from "./workbench-stream.fixture";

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
    await expect(trigger.locator("..")).toHaveText(
      messages["workbench.disconnectHelp"],
    );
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
      await page.keyboard.press("Enter");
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
