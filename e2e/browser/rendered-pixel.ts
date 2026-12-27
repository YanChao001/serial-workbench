/// <reference lib="dom" />
import type { Page } from "@playwright/test";

// 截图用 scale: "css"，与 Playwright 的控件坐标保持一致。
export function renderedPixel(
  page: Page,
  rendered: Buffer,
  x: number,
  y: number,
) {
  return page.evaluate(
    async ({ encoded, x, y }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${encoded}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 1;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, Math.floor(x), Math.floor(y), 1, 1, 0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
    },
    { encoded: rendered.toString("base64"), x, y },
  );
}
