import { expect, type Page, type Locator } from "@playwright/test";

export async function holdEnter(page: Page, target: Locator) {
  await target.focus();
  try {
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
}

// 保持回车按下，沿工具的实际键盘顺序移动焦点，模拟系统继续派发重复按键。
export async function repeatEnterAfterTab(
  page: Page,
  source: Locator,
  button: Locator,
) {
  await source.focus();
  await page.keyboard.down("Enter");
  try {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      if (await button.evaluate((el) => el === document.activeElement)) break;
    }
    await expect(button).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
}
