import { expect, type Page } from "@playwright/test";

// Keep the CSS viewport fixed when switching between display densities.
export async function checkDisplayScale(
  page: Page,
  ratios: number[],
  verify: (ratio: number) => Promise<void>,
) {
  const viewport = page.viewportSize();
  if (!viewport) throw new Error("Expected fixed viewport");
  const screen = await page.context().newCDPSession(page);
  try {
    for (const ratio of ratios) {
      await screen.send("Emulation.setDeviceMetricsOverride", {
        ...viewport,
        deviceScaleFactor: ratio,
        mobile: false,
      });
      await expect
        .poll(() => page.evaluate(() => devicePixelRatio))
        .toBe(ratio);
      await verify(ratio);
    }
  } finally {
    await screen.send("Emulation.clearDeviceMetricsOverride");
    await screen.detach();
  }
}
