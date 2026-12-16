import { expect, type FrameLocator } from "@playwright/test";

export async function stopMonitor(frame: FrameLocator, locale: "zh-CN" | "en") {
  const zh = locale === "zh-CN";
  const button = frame.getByRole("button", {
    name: zh ? "停止读取" : "Stop reading",
  });
  const output = frame.getByLabel(zh ? "串口数据" : "Serial data");
  await expect(button).toBeEnabled();
  const text = await output.textContent();
  await button.press("Space");
  await expect(button).toBeDisabled();
  await expect(output).toBeFocused();
  await expect(frame.getByRole("status")).toHaveText(
    zh ? "读取已停止" : "Reading stopped",
  );
  return async () => {
    await expect(output).toBeVisible();
    await expect(output).toHaveJSProperty("textContent", text);
  };
}
