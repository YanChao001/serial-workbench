import { expect, type Page, type Locator } from "@playwright/test";
import { publishSessionChange } from "./workbench.fixture";

// 确保松手时按钮重新可用，鼠标也仍然命中它，避免仅靠禁用和布局移动让测试通过。
export async function releaseAfterChange(
  page: Page,
  button: Locator,
  input: "Space" | "pointer",
  change: () => Promise<void>,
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
    await change();
    await expect(button).toBeEnabled();
    if (input === "pointer") await button.hover();
  } finally {
    if (input === "Space") await page.keyboard.up("Space");
    else await page.mouse.up();
  }
}

export async function releaseAfterEdit(
  page: Page,
  button: Locator,
  editor: Locator,
  next: string,
) {
  expect(await editor.inputValue()).not.toBe(next);
  await releaseAfterChange(page, button, "pointer", async () => {
    for (let n = 0; n < 30; n++) {
      await page.keyboard.press("Shift+Tab");
      if (
        await editor.evaluate((element) => element === document.activeElement)
      )
        break;
    }
    await expect(editor).toBeFocused();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.insertText(next);
    await expect(editor).toHaveValue(next);
  });
}

export function releaseAfterGateChange(
  page: Page,
  button: Locator,
  input: "Space" | "pointer",
  revision = 2,
) {
  return releaseAfterChange(page, button, input, async () => {
    await publishSessionChange(page, revision, {
      txGate: "configuration_pending",
    });
    await expect(button).toBeDisabled();
    await publishSessionChange(page, revision + 1);
  });
}
