import { expect, type Locator } from "@playwright/test";

// 先证实替代项确实移到了按下处，避免布局未变时测试意外通过。
export async function releaseAfterRowChange(
  pressed: Locator,
  released: Locator,
  change: (height: number) => Promise<void>,
  offsetX = 0,
) {
  const mouse = pressed.page().mouse;
  await pressed.hover();
  const box = await pressed.boundingBox();
  if (!box) throw new Error("Missing pressed row");
  const point = {
    x: box.x + box.width / 2 + offsetX,
    y: box.y + box.height / 2,
  };
  await mouse.down();
  try {
    await change(box.height);
    await expect
      .poll(() =>
        released.evaluate(
          (el, p) => el.contains(document.elementFromPoint(p.x, p.y)),
          point,
        ),
      )
      .toBe(true);
    if (offsetX) await mouse.move(point.x, point.y);
  } finally {
    await mouse.up();
  }
}
