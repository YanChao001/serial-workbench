/// <reference lib="dom" />
import { test, expect } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

for (const saved of [true, false]) {
  test(`unavailable tray explains normal close with saved preference ${saved}`, async ({
    page,
  }, info) => {
    const t = saved ? zhCN : en;
    await page.setViewportSize({ width: saved ? 900 : 360, height: 580 });
    await seedWorkbenchFixture(page, {
      language: saved ? "zh" : "en",
      theme: saved ? "dark" : "light",
      sidebarCollapsed: true,
      trayAvailable: false,
      sharedSettings: { runInBackground: saved },
    });
    await page.goto("./#/settings?focus=background");
    const row = page.locator("#settings-background");
    const toggle = row.getByRole("switch", { name: t["desktop.background"] });
    await expect(
      page.getByRole("switch", { name: t["desktop.autostart"] }),
    ).toBeEnabled();
    await row.scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath("tray-preference.png") });
    await expect(
      row.getByText(t["desktop.trayUnavailable"], { exact: true }),
    ).toBeVisible();
    await expect(toggle).toHaveAccessibleDescription(
      t["desktop.trayUnavailable"],
    );
    await expect(toggle).toBeChecked({ checked: saved });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map(
          (item) => item.runInBackground,
        ),
      );
    expect(await writes()).toEqual([]);
    if (saved) {
      await toggle.focus();
      await page.keyboard.press("Space");
      await expect.poll(writes).toEqual([false]);
      await expect(toggle).not.toBeChecked();
      await expect(toggle).toBeDisabled();
      await expect(
        row.getByText(t["desktop.trayUnavailable"], { exact: true }),
      ).toBeFocused();
    } else {
      await expect(toggle).toBeDisabled();
    }
    expect(
      await row.evaluate((el) => {
        // 开关的伪元素向外扩展点击区域，检查可见控件、正文和滚动容器。
        const box = el.getBoundingClientRect();
        const overflow = [0];
        for (const child of el.querySelectorAll(
          "#settings-background-status, [role=switch]",
        )) {
          const bounds = child.getBoundingClientRect();
          overflow.push(box.left - bounds.left, bounds.right - box.right);
          if (child.id) overflow.push(child.scrollWidth - child.clientWidth);
        }
        for (
          let parent = el.parentElement;
          parent;
          parent = parent.parentElement
        ) {
          if (["auto", "scroll"].includes(getComputedStyle(parent).overflowX))
            overflow.push(parent.scrollWidth - parent.clientWidth);
        }
        return Math.max(...overflow);
      }),
    ).toBeLessThanOrEqual(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("background preference does not bypass a two-window quit review", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    sharedSettings: { runInBackground: true },
    drafts: { unconnected: "A" },
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(draft).toHaveValue("A");
  await draft.fill("not sent");
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.windowWorkNames))
    .toEqual(["unsaved"]);
  await page.evaluate(() =>
    window.workbenchFixture.requestLifecycle(41, "quit", ["main", "secondary"]),
  );
  const dialog = page.getByRole("dialog", { name: en["lifecycle.title"] });
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAccessibleDescription(
    en["lifecycle.description"]
      .replace("{action}", en["lifecycle.quitWork"])
      .replace("{count}", "2"),
  );
  await dialog.screenshot({ path: info.outputPath("tray-review.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.lifecycleReplies))
    .toEqual([{ id: 41, approved: false }]);
  await expect(draft).toHaveValue("not sent");
  await expect(draft).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const action of ["close", "quit"] as const) {
  test(`single window review names the requested action: ${action}`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      language: "zh",
      drafts: { unconnected: "A" },
    });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: zhCN["workbench.draft"],
      exact: true,
    });
    await expect(draft).toHaveValue("A");
    await draft.fill("修改后");
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.windowWorkNames))
      .toEqual(["unsaved"]);
    await page.evaluate(
      (operation) => window.workbenchFixture.requestLifecycle(42, operation),
      action,
    );
    const dialog = page.getByRole("dialog", { name: zhCN["lifecycle.title"] });
    await expect(dialog).toHaveAccessibleDescription(
      zhCN[action === "close" ? "lifecycle.closeWork" : "lifecycle.quitWork"],
    );
    await dialog
      .getByRole("button", { name: zhCN["common.cancel"], exact: true })
      .click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.lifecycleReplies))
      .toEqual([{ id: 42, approved: false }]);
    await expect(draft).toHaveValue("修改后");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("Tab reveals tray help after the browser scrolls, Escape and later scrolling dismiss it", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "en", motion: "reduced" });
  await page.goto("./#/settings");
  const help = page.locator("#settings-background").getByRole("button");
  const launch = page.locator("#settings-autostart").getByRole("switch");
  const tip = page.getByRole("tooltip");
  await expect(launch).toBeEnabled();
  await expect(help).toBeVisible();
  await launch.evaluate((el) => {
    const main = el.closest("main")!;
    main.scrollTop +=
      el.getBoundingClientRect().bottom -
      main.getBoundingClientRect().bottom +
      6;
    el.focus({ preventScroll: true });
  });
  await expect(help).not.toBeInViewport();
  await page.keyboard.press("Tab");
  await expect(help).toBeFocused();
  await expect(tip).toContainText(en["desktop.backgroundDescription"]);
  await page.screenshot({ path: info.outputPath("tab-help.png") });
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await expect(help).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(tip).toBeVisible();
  await page.locator("main").evaluate((el) => {
    el.scrollTop -= 48;
  });
  await expect(tip).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.settingsWrites),
  ).toEqual([]);
});

test("available tray exposes hide and quit instructions and ignores held Enter", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/settings?focus=background");
  const row = page.locator("#settings-background");
  const toggle = row.getByRole("switch");
  await expect(toggle).toBeEnabled();
  await expect(row).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(row.getByRole("button")).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText(
    en["desktop.backgroundDescription"],
  );
  await toggle.focus();
  await page.keyboard.down("Enter");
  await expect(toggle).toBeChecked();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(toggle).toBeChecked();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.settingsWrites.map(
          (item) => item.runInBackground,
        ),
      ),
    )
    .toEqual([true]);
});
