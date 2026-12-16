import type { Locator } from "@playwright/test";

export async function checkChartSelection(
  target: Locator,
  unchanged: () => Promise<void>,
  position?: { x: number; y: number },
) {
  await target.click({ button: "right", position });
  await unchanged();
  // Windows Chromium autoscroll consumes the next left click. Keep pointerdown
  // and auxclick intact and suppress only the middle button's default action.
  await target.evaluate((element) => {
    element.addEventListener(
      "mousedown",
      (event) => {
        if (event instanceof MouseEvent && event.button === 1)
          event.preventDefault();
      },
      { once: true },
    );
  });
  await target.click({ button: "middle", position });
  await unchanged();
  await target.click({ position });
}
