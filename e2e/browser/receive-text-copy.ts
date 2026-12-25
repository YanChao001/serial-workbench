/// <reference lib="dom" />
import { expect, type Locator, type Page } from "@playwright/test";

// 只读取受控页面的复制结果，系统剪贴板保持原样。
export function selectedCopy(payload: Locator) {
  return payload.evaluate((element) => {
    const clipboardData = new DataTransfer();
    const copy = new ClipboardEvent("copy", {
      clipboardData,
      bubbles: true,
      cancelable: true,
    });
    element.dispatchEvent(copy);
    return copy.defaultPrevented
      ? clipboardData.getData("text/plain")
      : document.getSelection()?.toString();
  });
}

export async function expectCopyAsText(page: Page, selected: string) {
  const before = await page.evaluate(
    () => window.workbenchFixture.copiedLanInfo.length,
  );
  await page.getByRole("log").press("Shift+F10");
  await page.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Text", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        (index) => window.workbenchFixture.copiedLanInfo[index],
        before,
      ),
    )
    .toBe(selected);
}
