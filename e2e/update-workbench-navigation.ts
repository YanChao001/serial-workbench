import type { Page } from "@playwright/test";

/** Select the normal navigation link when the cached Workbench is hidden. */
export async function showUpgradeWorkbench(page: Page, timeout = 20_000) {
  const shell = page.getByTestId("serial-workbench-shell");
  if (!(await shell.isVisible())) {
    await page.locator('a[href="#/"]:visible').first().click({ timeout });
  }
  await shell.waitFor({ state: "visible", timeout });
}

// 由 Windows 实装和中英文模拟共用。下载确认和窗口停机确认是两个独立步骤。
export async function startDesktopInstall(page: Page) {
  const name = /^(Download and install|下载安装)$/;
  await page.getByRole("button", { name }).click({ timeout: 25_000 });
  await page
    .getByRole("dialog")
    .getByRole("button", { name })
    .click({ timeout: 20_000 });
}

export async function reviewActiveInstall(page: Page) {
  const dialog = page.getByRole("dialog", {
    name: /^(Review before installing|安装更新前确认)$/,
  });
  await dialog
    .getByRole("status")
    .filter({
      hasText:
        /^(Local activity · Active sessions 1 · Unfinished tasks 0|本机当前可见的活动会话 1 个，未结束的任务 0 个。)$/,
    })
    .waitFor({ timeout: 60_000 });
  const id = await dialog.getAttribute("data-lifecycle-request");
  if (!id || !/^[1-9]\d*$/.test(id))
    throw new Error("Missing installation request ID");
  return {
    dialog,
    id,
    later: dialog.getByRole("button", { name: /^(Install later|稍后安装)$/ }),
    proceed: dialog.getByRole("button", {
      name: /^(Continue installation|继续安装)$/,
    }),
  };
}
