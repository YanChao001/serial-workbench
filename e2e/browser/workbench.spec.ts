/// <reference lib="dom" />
import { writeFile } from "node:fs/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { zhCN } from "../../src/i18n/zh-CN";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

test.use({ timezoneId: "Asia/Shanghai" });

const runtimeFailures = new WeakMap<Page, string[]>();
const consoleRecords = new WeakMap<Page, { type: string; text: string }[]>();
test.beforeEach(async ({ page }) => {
  consoleRecords.set(page, []);
  const failures: string[] = [];
  runtimeFailures.set(page, failures);
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    consoleRecords
      .get(page)
      ?.push({ type: message.type(), text: message.text() });
    if (message.type() === "error") failures.push(message.text());
  });
  page.on("response", (response) => {
    if (response.url().includes("/assets/") && response.status() >= 400)
      failures.push(`${response.status()} ${response.url()}`);
  });
});
test.afterEach(async ({ page }, testInfo) => {
  const failures = runtimeFailures.get(page) ?? [];
  const fixture = await page.evaluate(() => window.workbenchFixture);
  const record = testInfo.outputPath("runtime-and-ipc.json");
  await writeFile(
    record,
    JSON.stringify(
      { failures, console: consoleRecords.get(page) ?? [], fixture },
      null,
      2,
    ),
  );
  await testInfo.attach("runtime-and-ipc", {
    path: record,
    contentType: "application/json",
  });
  expect(failures).toEqual([]);
  expect(fixture.unexpectedCommands).toEqual([]);
});

async function expectSenderReachable(page: Page, enabled: boolean) {
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const send = page.getByRole("button", { name: "Send", exact: true });
  await expect(draft).toBeEditable();
  await expect(page.locator(".workbench-draft-frame")).toBeInViewport({
    ratio: 1,
  });
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expect(send).toBeInViewport({ ratio: 1 });
  if (enabled) {
    await expect(send).toBeEnabled();
    // A trial click checks hit testing without submitting another operation.
    await send.click({ trial: true });
  } else await expect(send).toBeDisabled();
  const layout = await page.locator("main").evaluate((main) => ({
    mainWidth: main.clientWidth,
    mainScrollWidth: main.scrollWidth,
    mainHeight: main.clientHeight,
    mainScrollHeight: main.scrollHeight,
    documentWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
    viewportWidth: innerWidth,
    scrollTop: document.scrollingElement?.scrollTop,
  }));
  expect(layout.mainScrollWidth).toBeLessThanOrEqual(layout.mainWidth + 1);
  expect(layout.mainScrollHeight).toBeLessThanOrEqual(layout.mainHeight + 1);
  expect(layout.documentWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
  expect(layout.bodyWidth).toBeLessThanOrEqual(layout.viewportWidth + 1);
  expect(layout.scrollTop).toBe(0);
}

async function connect(page: Page) {
  const open = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await expect(open).toBeEnabled();
  await open.click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
}

test("default terminal keeps byte columns aligned on the send surface", async ({
  page,
}, testInfo) => {
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(draft).toBeEditable();
  const widths = await draft.evaluate((element) => {
    const style = getComputedStyle(element);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("Canvas text measurement is unavailable");
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    return {
      family: style.fontFamily,
      size: style.fontSize,
      narrow: context.measureText("iiiiiiii").width,
      wide: context.measureText("WWWWWWWW").width,
    };
  });
  expect(widths.narrow).toBeGreaterThan(0);
  expect(Math.abs(widths.narrow - widths.wide)).toBeLessThan(0.05);
  await writeFile(
    testInfo.outputPath("terminal-font-metrics.json"),
    JSON.stringify(
      {
        ...widths,
        userAgent: await page.evaluate(() => navigator.userAgent),
        viewport: page.viewportSize(),
      },
      null,
      2,
    ),
  );
});

test("send byte information stays passive while draft conversion preserves the desktop layout", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  await connect(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const geometry = () =>
    page.evaluate(() => {
      const rect = (selector: string) => {
        const box = document.querySelector(selector)!.getBoundingClientRect();
        return { x: box.x, y: box.y, width: box.width, height: box.height };
      };
      return {
        toolbar: rect(".workbench-compose-toolbar"),
        draft: rect(".workbench-draft-frame"),
        send: rect(".workbench-send-button"),
        receive: rect(".workbench-stream-log"),
      };
    });
  const initial = await geometry();
  await draft.fill("哈哈创森散地");
  await expect(page.locator(".workbench-compose-toolbar")).not.toContainText(
    "E5 93 88",
  );
  const bytes = page.locator(".workbench-draft-bytes");
  await expect(bytes).toHaveText("18 B");
  await expect(bytes).not.toHaveAttribute("tabindex");
  await expect(
    page.locator(".workbench-preview-trigger,.workbench-byte-preview"),
  ).toHaveCount(0);
  await draft.fill("哈哈创森散地".repeat(80));
  expect(await geometry()).toEqual(initial);
  const sender = page.getByRole("region", { name: "Send", exact: true });
  await sender.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(draft).toHaveValue(
    Array(80)
      .fill("E5 93 88 E5 93 88 E5 88 9B E6 A3 AE E6 95 A3 E5 9C B0")
      .join(" "),
  );
  await expect(bytes).toHaveText("1.44 KB");
  expect(await geometry()).toEqual(initial);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await sender.getByRole("radio", { name: "Text", exact: true }).click();
  await expect(draft).toHaveValue("哈哈创森散地".repeat(80));
  await draft.focus();
  await expect(draft).toBeFocused();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Receipt", exact: true }),
  ).toBeEnabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual([
    Buffer.from("哈哈创森散地".repeat(80)).toString("base64"),
  ]);
  expect(await geometry()).toEqual(initial);
  await page.screenshot({
    path: testInfo.outputPath("fixed-send-toolbar.png"),
  });
  const receipt = testInfo.outputPath("send-layout.json");
  await writeFile(
    receipt,
    JSON.stringify({ initial, final: await geometry() }, null, 2),
  );
  await testInfo.attach("send-layout", {
    path: receipt,
    contentType: "application/json",
  });
});

for (const language of ["zh", "en"] as const) {
  test(`connection controls fit before and after opening a narrow session (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await page.setViewportSize({ width: 320, height: 680 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: false,
    });
    await page.goto("./#/");
    const bar = page.locator(".workbench-connection");
    const device = bar.getByRole("combobox", {
      name: t["workbench.tools.chooseDevice"],
      exact: true,
    });
    const menu = bar.getByRole("button", {
      name: t["workbench.tools.more"],
      exact: true,
    });
    const save = bar.getByRole("button", {
      name: t["workbench.tools.saveCurrentLayout"],
      exact: true,
    });
    const open = bar.getByRole("button", { name: /Virtual serial$/ });
    const close = bar.getByRole("button", {
      name: t["workbench.closeSession"],
      exact: true,
    });
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    const check = async (connected: boolean) => {
      for (const width of [320, 360, 390, 400, 420, 640, 1050]) {
        await page.setViewportSize({ width, height: 680 });
        if (width <= 400)
          await page.screenshot({
            path: info.outputPath(
              `connection-${connected ? "live" : "idle"}-${width}.png`,
            ),
            animations: "disabled",
          });
        const overflow = await bar.evaluate(
          (row) => row.scrollWidth - row.clientWidth,
        );
        expect(overflow, `${width}px`).toBeLessThanOrEqual(1);
        for (const button of [device, connected ? close : open, save, menu])
          await expect(button).toBeInViewport({ ratio: 1 });
        if (connected)
          await expect(bar.getByRole("tab", { selected: true })).toBeInViewport(
            { ratio: 0.99 },
          );
        if (width === 1050 || (!connected && width >= 400))
          await expect(bar).toHaveCSS("height", "32px");
        const value = device.locator('[data-slot="select-value"]');
        await expect(value).toHaveText("Virtual serial");
        expect(
          await value.evaluate((node) => node.scrollWidth - node.clientWidth),
        ).toBeLessThanOrEqual(1);
        if (width !== 320) continue;
        await menu.press("Enter");
        await expect(page.getByRole("menu")).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(menu).toBeFocused();
        await expect(menu).toBeInViewport({ ratio: 1 });
        expect(
          await page.locator(".workbench").evaluate((root) => root.scrollLeft),
        ).toBe(0);
      }
      await page.setViewportSize({ width: 320, height: 680 });
    };
    await expect(open).toBeEnabled();
    await draft.fill("AT");
    await check(false);
    await expect(device).toBeInViewport({ ratio: 1 });
    await device.focus();
    await expect(device).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(device).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toEqual([]);
    await open.press("Enter");
    await expect(close).toBeEnabled();
    await check(true);
    const add = bar.getByRole("button", {
      name: t["workbench.duplicateView"],
      exact: true,
    });
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.press("Enter");
    await expect(bar.getByRole("tab")).toHaveCount(2);
    const active = bar.getByRole("tab", { selected: true });
    await expect(active).toBeInViewport({ ratio: 0.99 });
    await active.press("Home");
    await expect(bar.getByRole("tab").first()).toBeFocused();
    await expect(bar.getByRole("tab").first()).toBeInViewport({ ratio: 0.99 });
    await expect(draft).toHaveValue("AT");
    expect(
      await page.evaluate(() => window.workbenchFixture.connectCalls),
    ).toHaveLength(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("a new serial view stays visible in an overflowing tab strip without moving focus", async ({
  page,
}) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  await connect(page);
  const add = page.getByRole("button", { name: "New view", exact: true });
  await add.focus();
  for (let count = 2; count <= 9; count++) {
    await page.keyboard.press("Enter");
    await expect(page.getByRole("tab")).toHaveCount(count);
    await expect(add).toBeFocused();
  }
  const active = page.getByRole("tab", { selected: true });
  await expect(active).toBeInViewport({ ratio: 0.99 });
  await expect(page.getByRole("tab").first()).not.toBeInViewport();
  await active.press("Home");
  await expect(page.getByRole("tab").first()).toBeFocused();
  await expect(page.getByRole("tab").first()).toBeInViewport({ ratio: 0.99 });
});

for (const method of ["Delete", "close button"] as const) {
  test(`closing the last view by ${method} returns keyboard focus to the device choice`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {});
    await page.goto("./#/");
    await connect(page);
    const tab = page.getByRole("tab");
    await expect(tab).toHaveCount(1);
    if (method === "Delete") await tab.press("Delete");
    else {
      const close = page.getByRole("button", {
        name: "Close view",
        exact: true,
      });
      await close.focus();
      await page.keyboard.press("Enter");
    }
    await expect(tab).toHaveCount(0);
    const device = page.getByRole("combobox", {
      name: "Choose device",
      exact: true,
    });
    await expect(device).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();
  });
}

for (const language of ["en", "zh"] as const) {
  test(`live byte presentation keeps receipts and exact time available in ${language}`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width: 880, height: 600 });
    await seedWorkbenchFixture(page, { language });
    await page.goto("./#/");
    await page.getByRole("button", { name: /Virtual serial$/ }).click();
    await expect(
      page.getByRole("button", {
        name: language === "en" ? "Close session" : "关闭会话",
        exact: true,
      }),
    ).toBeEnabled();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    await page.locator(".workbench-draft").fill("STATUS?");
    await page
      .getByRole("button", {
        name: language === "en" ? "Send" : "发送",
        exact: true,
      })
      .click();
    await page
      .getByRole("button", {
        name: language === "en" ? "Receipt" : "回执",
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("status", {
        name: language === "en" ? "Receipt" : "回执",
        exact: true,
      }),
    ).toContainText(language === "en" ? "Completed" : "已完成");
    await page.keyboard.press("Escape");
    const items: unknown[] = workbenchStreamItems();
    expect(
      await page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        items,
      ),
    ).toBe(1);
    const log = page.getByRole("log");
    await expect(log.locator('[data-direction="tx"]')).toHaveCount(1);
    await expect(log.locator('[data-direction="rx"]')).toHaveCount(1);
    await expect(log).toContainText("STATUS?");
    await expect(log).toContainText("OK");
    await page.screenshot({
      path: testInfo.outputPath(`stream-${language}-compact.png`),
      animations: "disabled",
    });
    const receiptName = language === "en" ? "Receipt" : "回执";
    const receipt = page.getByRole("dialog", {
      name: receiptName,
      exact: true,
    });
    await expect(receipt).toHaveCount(0);
    await log.getByRole("button", { name: receiptName, exact: true }).focus();
    await page.keyboard.press("Enter");
    await expect(receipt).toContainText(
      language === "en" ? "Accepted by backend" : "后端已接受",
    );
    await expect(receipt.locator(".workbench-tx-facts")).toBeVisible();
    await expect(receipt).toContainText("[0, 7)");
    await expect(receipt).toContainText(
      language === "en"
        ? "No device acknowledgement provided"
        : "设备确认未提供",
    );
    const time = log.locator(".workbench-stream-time").first();
    await expect(time).toHaveText("2026-11-10 19:22:33.456");
    await expect(time).toHaveAttribute("datetime", "2026-11-10T11:22:33.456Z");
    await page.screenshot({
      path: testInfo.outputPath(`stream-${language}-details.png`),
      animations: "disabled",
    });
  });
}

for (const theme of ["light", "dark"] as const) {
  for (const viewport of [
    { width: 1120, height: 744 },
    { width: 880, height: 600 },
  ]) {
    for (const sidebarCollapsed of [false, true]) {
      test(`sender stays reachable with a high transparency image: ${theme}, ${viewport.width}x${viewport.height}, sidebar ${sidebarCollapsed ? "collapsed" : "expanded"}`, async ({
        page,
      }, testInfo) => {
        await page.setViewportSize(viewport);
        await seedWorkbenchFixture(page, { theme, sidebarCollapsed });
        await page.goto("./#/");
        await expect(page.locator("html")).toHaveCSS("color-scheme", theme);
        await expect(page.locator("html")).toHaveAttribute(
          "data-background-intensity",
          "90",
        );
        const wallpaper = page.locator("img[data-bundled-wallpaper]");
        await expect(wallpaper).toBeVisible();
        await wallpaper.evaluate((image: HTMLImageElement) => image.decode());
        await expect(page.locator(".app-sidebar")).toHaveAttribute(
          "data-collapsed",
          String(sidebarCollapsed),
        );
        await expectSenderReachable(page, false);
        const geometry = await page.locator(".workbench").evaluate((root) => {
          const bounds = root.getBoundingClientRect();
          const title = document
            .querySelector(".app-title-bar")!
            .getBoundingClientRect();
          const rows = [
            ".workbench-connection",
            ".workbench-receive-toolbar",
            ".workbench-compose-toolbar",
          ].map((selector) => {
            const row = root.querySelector(selector)!;
            const box = row.getBoundingClientRect();
            const controls = [
              ...row.querySelectorAll(
                '.workbench-icon-button, [data-slot="select-trigger"], [data-slot="toggle-group-item"]',
              ),
            ].filter((element) => element.checkVisibility());
            return {
              height: box.height,
              controls: controls.map((control) => {
                const rect = control.getBoundingClientRect();
                return {
                  height: rect.height,
                  insetTop: rect.top - box.top,
                  insetBottom: box.bottom - rect.bottom,
                  iconWidth: control.classList.contains("workbench-icon-button")
                    ? rect.width
                    : null,
                };
              }),
            };
          });
          const panels = [
            ".workbench-receive-frame",
            ".workbench-compose-body",
          ].map((selector) =>
            root.querySelector(selector)!.getBoundingClientRect(),
          );
          return {
            titleHeight: title.height,
            rows,
            panelInsets: panels.map((panel) => [
              panel.left - bounds.left,
              bounds.right - panel.right,
            ]),
            senderBottomInset: bounds.bottom - panels[1]!.bottom,
          };
        });
        expect(geometry.titleHeight).toBe(32);
        expect(geometry.panelInsets).toEqual([
          [4, 4],
          [4, 4],
        ]);
        expect(geometry.senderBottomInset).toBe(4);
        for (const row of geometry.rows) {
          expect(row.height).toBe(32);
          expect(row.controls.length).toBeGreaterThan(0);
          for (const control of row.controls) {
            expect([
              control.height,
              control.insetTop,
              control.insetBottom,
            ]).toEqual([24, 4, 4]);
            if (control.iconWidth !== null) expect(control.iconWidth).toBe(24);
          }
        }
        const connection = page.getByRole("button", {
          name: "Open Virtual serial",
          exact: true,
        });
        const frame = await connection.evaluate((button) => {
          const style = getComputedStyle(button);
          return [
            style.borderTopColor,
            style.borderTopWidth,
            style.borderRadius,
            style.backgroundColor,
            style.backdropFilter,
          ];
        });
        const port = page.getByRole("combobox", {
          name: "Choose device",
          exact: true,
        });
        await expect(port).toHaveCSS("border-top-color", frame[0]!);
        await expect(port).toHaveCSS("background-color", frame[3]!);
        await expect(port).toHaveCSS("backdrop-filter", frame[4]!);
        for (const toolbar of [
          ".workbench-connection",
          ".workbench-receive-toolbar",
          ".workbench-compose-toolbar",
        ]) {
          const frames = await page
            .locator(toolbar)
            .locator('.workbench-icon-button[data-variant="ghost"]:visible')
            .evaluateAll((buttons) =>
              buttons.map((button) => {
                const style = getComputedStyle(button);
                return [
                  style.borderTopColor,
                  style.borderTopWidth,
                  style.borderRadius,
                  style.backgroundColor,
                  style.backdropFilter,
                ];
              }),
            );
          expect(frames.length).toBeGreaterThan(0);
          for (const visibleFrame of frames)
            expect(visibleFrame).toEqual(frame);
        }
        const disabledSendTool = page
          .locator(".workbench-compose-toolbar")
          .getByRole("button", { name: "Receipt", exact: true });
        await expect(disabledSendTool).toBeDisabled();
        await expect(disabledSendTool).toHaveCSS("opacity", "1");
        await expect(disabledSendTool.locator("svg")).toHaveCSS(
          "opacity",
          "0.5",
        );
        const parameters = page.getByRole("button", {
          name: "Connection parameters",
          exact: true,
        });
        // 提示响应主动键盘导航，程序恢复焦点不应自动打开提示。
        await page.keyboard.press("Tab");
        await parameters.focus();
        await expect(parameters).toHaveAccessibleDescription(/9600 \/ 8N1/);
        await expect(parameters).toBeFocused();
        await expect
          .poll(() =>
            parameters.evaluate(
              (button) => getComputedStyle(button).borderTopColor,
            ),
          )
          .not.toBe(frame[0]);
        await expect(page.getByRole("tab")).toHaveCount(0);
        await page
          .getByRole("textbox", { name: "Send draft", exact: true })
          .fill("Unsaved offline draft");
        await expectSenderReachable(page, false);
        await page.screenshot({
          path: testInfo.outputPath("unconnected.png"),
          animations: "disabled",
        });
        expect(
          await page.evaluate(() => window.workbenchFixture.connectCalls),
        ).toEqual([]);
        await connect(page);
        expect(
          await page.evaluate(() => window.workbenchFixture.connectCalls),
        ).toEqual(["device"]);
        await page
          .getByRole("textbox", { name: "Send draft", exact: true })
          .fill("STATUS?");
        await expectSenderReachable(page, true);
        await page.keyboard.press("Tab");
        await parameters.focus();
        await expect(parameters).toHaveAccessibleDescription(/115200 \/ 8N1/);
        await page.getByRole("button", { name: "Send", exact: true }).click();
        await page
          .getByRole("button", { name: "Receipt", exact: true })
          .click();
        await expect(
          page.getByRole("status", { name: "Receipt", exact: true }),
        ).toContainText("Completed");
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("status", { name: "Receipt", exact: true }),
        ).toHaveCount(0);
        await expectSenderReachable(page, true);
        await page.screenshot({
          path: testInfo.outputPath("connected.png"),
          animations: "disabled",
        });
        const toggle = page.getByRole("button", {
          name: sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar",
          exact: true,
        });
        await toggle.click();
        await expect(page.locator(".app-sidebar")).toHaveAttribute(
          "data-collapsed",
          String(!sidebarCollapsed),
        );
        await expectSenderReachable(page, true);
        expect(
          await page.evaluate(() => window.workbenchFixture.sentBytes),
        ).toEqual(["U1RBVFVTPw=="]);
      });
    }
  }
}

async function keyboardOpenAndClose(
  page: Page,
  trigger: Locator,
  popup: Locator,
) {
  await trigger.focus();
  await page.keyboard.press("Enter");
  await expect(popup).toBeVisible();
  await expect
    .poll(() =>
      popup.evaluate((element) => element.contains(document.activeElement)),
    )
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect(trigger).toBeFocused();
}

test("keyboard tool dialogs, display popover and palette preserve focus without moving the sender", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, { theme: "light" });
  await page.goto("./#/");
  await expect(
    page.getByRole("button", { name: "Open Virtual serial", exact: true }),
  ).toBeEnabled();
  await keyboardOpenAndClose(
    page,
    page.getByRole("button", { name: /^Connection parameters/ }),
    page.getByRole("dialog", { name: "Connection parameters", exact: true }),
  );
  await keyboardOpenAndClose(
    page,
    page.getByRole("button", { name: "Workspace", exact: true }),
    page.getByRole("dialog", { name: "Workspace", exact: true }),
  );
  await keyboardOpenAndClose(
    page,
    page.getByRole("button", { name: "Display options", exact: true }),
    page.locator('[data-slot="popover-content"]'),
  );
  const quick = page
    .locator(".app-title-bar")
    .getByRole("button", { name: "Quick actions", exact: true });
  await quick.focus();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog").getByRole("combobox")).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.hostQueries))
    .toContain("node.packages.list");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(quick).toBeFocused();
  await expectSenderReachable(page, false);
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  await testInfo.attach("accessibility", {
    body: JSON.stringify(scan.violations, null, 2),
    contentType: "application/json",
  });
  expect(scan.violations).toEqual([]);
});

test("saved send panel includes wrapped controls after resizing and reopening", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 610 });
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const panel = page.getByRole("region", { name: "Send", exact: true });
  const frame = panel.locator(".workbench-draft-frame");
  const save = page.getByRole("button", {
    name: "Save current layout",
    exact: true,
  });
  await expect(save).toBeEnabled();
  const height = (box: Locator) =>
    box.evaluate((element) => element.getBoundingClientRect().height);
  // 默认文档的 240 没有自定义标记，首次打开仍用紧凑高度。
  await expect(frame).toHaveCSS(
    "height",
    await frame.evaluate((element) => getComputedStyle(element).minHeight),
  );
  const overhead = Math.round((await height(panel)) - (await height(frame)));
  expect(overhead).toBeGreaterThan(36);
  const resizeTo = async (total: number) => {
    const initial = await frame.boundingBox();
    if (!initial) throw new Error("Missing resizable draft");
    const delta = total - Math.round(await height(panel));
    const x = initial.x + initial.width - 3;
    const y = initial.y + initial.height - 3;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + delta);
    await page.mouse.up();
    expect(await height(frame)).toBeCloseTo(initial.height + delta, 0);
    expect(Math.round(await height(panel))).toBe(total);
  };
  const checkLayout = async (total: number) => {
    const draftHeight = total - overhead;
    await expect
      .poll(() => frame.evaluate((element) => element.style.height))
      .toBe("");
    await expect
      .poll(async () => Math.abs((await height(frame)) - draftHeight))
      .toBeLessThanOrEqual(1);
    expect(Math.abs((await height(panel)) - total)).toBeLessThanOrEqual(1);
    await expect(frame).toBeInViewport({ ratio: 1 });
    await expect(
      panel.getByRole("button", { name: "Send", exact: true }),
    ).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  };
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.workspaceWrites.map(({ layout }) => layout),
    );
  for (const total of [240, 244]) {
    await resizeTo(total);
    expect(await writes()).toEqual([]);
    await save.click();
    await expect.poll(writes).toHaveLength(1);
    const [saved] = await writes();
    expect(saved?.panelHeight).toBe(total);
    if (total === 240) expect(saved).toHaveProperty("panelHeightCustom", true);
    else expect(saved).not.toHaveProperty("panelHeightCustom");
    await checkLayout(total);
    await page.reload();
    await checkLayout(total);
  }
  await page.screenshot({ path: info.outputPath("restored-send.png") });
  await page.setViewportSize({ width: 420, height: 360 });
  await expect(page.locator(".workbench-receive-frame")).toBeVisible();
  await expect(frame).toBeInViewport({ ratio: 1 });
  expect(await height(panel)).toBeLessThan(244);
  await page.setViewportSize({ width: 420, height: 610 });
  await checkLayout(244);
  await resizeTo(228);
  expect(await writes()).toEqual([]);
});

for (const language of ["zh", "en"] as const) {
  test(`receive tools fit text and HEX without moving focus off screen (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await page.setViewportSize({ width: 400, height: 680 });
    await seedWorkbenchFixture(page, {
      language,
      sidebarCollapsed: !zh,
      theme: zh ? "dark" : "light",
    });
    await page.goto("./#/");
    const toolbar = page.locator(".workbench-receive-toolbar");
    const display = toolbar.getByRole("button", {
      name: t["workbench.tools.displayOptions"],
      exact: true,
    });
    const clear = toolbar.getByRole("button", {
      name: t["workbench.tools.clearView"],
      exact: true,
    });
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("AT");
    for (const mode of ["text", "hex"] as const) {
      const option = toolbar.getByRole("radio", {
        name: t[`workbench.${mode}`],
        exact: true,
      });
      await option.click();
      await expect(option).toBeChecked();
      for (const width of [400, 320, 360, 420, 1050]) {
        await page.setViewportSize({ width, height: 680 });
        await page.screenshot({
          path: info.outputPath(`receive-${mode}-${width}.png`),
          animations: "disabled",
        });
        const overflow = await toolbar.evaluate(
          (row) => row.scrollWidth - row.clientWidth,
        );
        expect(overflow, `${mode} at ${width}`).toBeLessThanOrEqual(1);
        await expect(display).toBeInViewport({ ratio: 1 });
        await expect(clear).toBeInViewport({ ratio: 1 });
        await expect(page.locator(".workbench-receive-frame")).toBeInViewport({
          ratio: 1,
        });
        if (width === 1050) await expect(toolbar).toHaveCSS("height", "32px");
        if (width !== 320) continue;
        await display.press("Enter");
        const popup = page.locator('[data-slot="popover-content"]');
        await expect(popup).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(display).toBeFocused();
        await expect(display).toBeInViewport({ ratio: 1 });
        expect(
          await page.locator(".workbench").evaluate((root) => root.scrollLeft),
        ).toBe(0);
      }
    }
    await expect(draft).toHaveValue("AT");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const sidebarCollapsed of [true, false]) {
  for (const language of ["zh", "en"] as const) {
    test(`narrow send tools stay reachable before and after keyboard focus (${language}, sidebar ${sidebarCollapsed ? "collapsed" : "expanded"})`, async ({
      page,
    }, info) => {
      const zh = language === "zh";
      const t = zh ? zhCN : en;
      await page.setViewportSize({ width: 420, height: 760 });
      await seedWorkbenchFixture(page, {
        language,
        sidebarCollapsed,
        theme: zh ? "dark" : "light",
      });
      await page.goto("./#/");
      const draft = page.getByRole("textbox", {
        name: t["workbench.draft"],
        exact: true,
      });
      const clear = page.getByRole("button", {
        name: t["workbench.clearDraft"],
        exact: true,
      });
      const send = page.getByRole("button", {
        name: t["workbench.send"],
        exact: true,
      });
      const toolbar = page.locator(".workbench-compose-toolbar");
      const workbench = page.locator(".workbench");
      const text = "保留草稿";
      await draft.fill(text);
      for (const [width, height] of [
        [420, 760],
        [420, 360],
        [400, 680],
        [400, 360],
        [390, 680],
        [360, 680],
        [320, 680],
      ] as const) {
        await page.setViewportSize({ width, height });
        await expect(clear).toBeInViewport({ ratio: 1 });
        await expect(draft).toBeInViewport({ ratio: 1 });
        await expect(send).toBeInViewport({ ratio: 1 });
        await expect(page.locator(".workbench-receive-frame")).toBeVisible();
        expect(
          await toolbar.evaluate((row) => row.scrollWidth - row.clientWidth),
        ).toBeLessThanOrEqual(1);
        await draft.press("Shift+Tab");
        await expect(clear).toBeFocused();
        await expect(clear).toBeInViewport({ ratio: 1 });
        expect(await workbench.evaluate((root) => root.scrollLeft)).toBe(0);
        await clear.press("Tab");
        await expect(draft).toBeFocused();
        await expect(draft).toHaveValue(text);
        await page.screenshot({
          path: info.outputPath(`send-${width}-${height}.png`),
          animations: "disabled",
        });
        const lines = await toolbar.evaluate((row) => {
          const counts = new Map<number, number>();
          for (const button of row.querySelectorAll("button")) {
            const { y, width, height } = button.getBoundingClientRect();
            if (!height || !width) continue;
            const center = Math.round(y + height / 2);
            counts.set(center, (counts.get(center) ?? 0) + 1);
          }
          return [...counts.values()];
        });
        const maxRows = (sidebarCollapsed ? 2 : 3) + (width < 360 ? 1 : 0);
        expect(lines.length, String(width)).toBeLessThanOrEqual(maxRows);
        expect(lines.at(-1), String(width)).toBeGreaterThan(1);
      }
      await page.setViewportSize({ width: 1050, height: 760 });
      await expect(toolbar).toHaveCSS("height", "32px");
      await expect(clear).toBeInViewport({ ratio: 1 });
      await expect(draft).toHaveValue(text);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    });
  }
}
test("Chinese workbench exposes the approved device and sender labels", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 880, height: 600 });
  await seedWorkbenchFixture(page, { theme: "dark", language: "zh" });
  await page.goto("./#/");
  await expect(page.locator("main h1")).toHaveText("收发调试");
  await expect(
    page.getByRole("button", { name: /^\u8fde\u63a5\u53c2\u6570/ }),
  ).toBeEnabled();
  await expect(
    page.getByRole("textbox", {
      name: "\u53d1\u9001\u8349\u7a3f",
      exact: true,
    }),
  ).toBeEditable();
  await expect(
    page.getByRole("button", { name: "\u53d1\u9001", exact: true }),
  ).toBeDisabled();
  const parameters = page.getByRole("button", {
    name: "连接参数",
    exact: true,
  });
  await parameters.focus();
  await expect(parameters).toHaveAccessibleDescription(/9600 \/ 8N1/);
  await page.screenshot({
    path: testInfo.outputPath("chinese-unconnected.png"),
  });
});
