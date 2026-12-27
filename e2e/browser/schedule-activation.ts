import { expect, type Page, type Locator } from "@playwright/test";
import { publishSessionChange } from "./workbench.fixture";

// 确保松手时按钮重新可用，鼠标也仍然命中它，避免仅靠禁用和布局移动让测试通过。
export async function releaseAfterGateChange(
  page: Page,
  button: Locator,
  input: "Space" | "pointer",
  revision = 2,
) {
  await expect(button).toBeEnabled();
  if (input === "Space") {
    await button.focus();
    await page.keyboard.down("Space");
  } else {
    await button.hover();
    await page.mouse.down();
  }
  try {
    await publishSessionChange(page, revision, {
      txGate: "configuration_pending",
    });
    await expect(button).toBeDisabled();
    await publishSessionChange(page, revision + 1);
    await expect(button).toBeEnabled();
    if (input === "pointer") await button.hover();
  } finally {
    if (input === "Space") await page.keyboard.up("Space");
    else await page.mouse.up();
  }
}
