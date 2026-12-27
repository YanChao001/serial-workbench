import { expect, type Locator } from "@playwright/test";

// DOM 文本与可访问名称即使被裁切也完整，另查实际绘制的尾号位置。
export async function tailVisible(control: Locator, suffix: string) {
  return control.evaluate((element, tail) => {
    const nodes = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
      const start = node.nodeValue?.lastIndexOf(tail) ?? -1;
      if (start < 0) continue;
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + tail.length);
      const bounds = element.getBoundingClientRect();
      const parent = (node.parentElement ?? element).getBoundingClientRect();
      const rects = Array.from(range.getClientRects());
      return (
        rects.length > 0 &&
        rects.every(
          (r) =>
            r.width > 0 &&
            r.left >= Math.max(bounds.left, parent.left) - 1 &&
            r.right <= Math.min(bounds.right, parent.right) + 1 &&
            r.top >= bounds.top - 1 &&
            r.bottom <= bounds.bottom + 1,
        )
      );
    }
    return false;
  }, suffix);
}

export async function expectVisibleValue(picker: Locator, text: string) {
  const value = picker.locator('[data-slot="select-value"]');
  await expect(value).toHaveText(text);
  expect
    .soft(
      await value.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.scrollHeight <= el.clientHeight + 1,
      ),
    )
    .toBe(true);
}
