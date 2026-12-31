import { expect, test, type Locator } from "@playwright/test";
import { pasteLines } from "./automation-hex";
import { confirmWhilePressed, withComposition } from "./keyboard";
import type { FileMetadata } from "@serial-workbench/contracts";

export function firmwareMetadata(file: {
  reference: FileMetadata["fileRef"];
  length: string;
}): FileMetadata {
  return {
    fileRef: file.reference,
    purpose: "read_file",
    length: file.length,
    fingerprint:
      "159c7abbdec46c032123a0adab7c5efbb7ef64202072a70b02e12b49c55c82e9",
  };
}

export async function checkFlashAddress(
  address: Locator,
  review: Locator,
  valid: string,
) {
  await address.fill(valid);
  await expect(review).toBeEnabled();
  const page = address.page();
  const confirm = page.getByRole("dialog", { name: /确认烧录|Review flash/ });
  const range = page
    .locator(".workbench-form-row")
    .filter({ hasText: /擦除范围|Erase range/ })
    .locator("code");
  const original = await range.innerText();
  const firmware = page.getByRole("tab", {
    name: /^(固件|Firmware)$/,
    selected: true,
  });
  const rail = page.getByRole("tablist", {
    name: /^(传输方式|Transfer mode)$/,
  });
  const selected = page
    .getByRole("tabpanel", { name: /^(固件|Firmware)$/ })
    .getByRole("radio", {
      checked: true,
      name: /^(串口|Serial|USB DFU|OpenOCD)$/,
    });
  async function checkNavigation() {
    await expect(rail).toBeInViewport({ ratio: 0.99 });
    // 水平滚动到最右端的标签有亚像素舍入，另查整条导航的可见性。
    await expect(firmware).toBeInViewport({ ratio: 0.95 });
    await expect(selected).toBeInViewport({ ratio: 0.99 });
    await expect(review).toBeInViewport({ ratio: 0.99 });
  }
  await review.scrollIntoViewIfNeeded();
  await checkNavigation();
  await address.press("End");
  await page.keyboard.press("Tab");
  await expect(review).toBeFocused();
  await checkNavigation();
  await page.screenshot({
    path: test.info().outputPath("firmware-review-focus.png"),
  });
  await withComposition(page, async (compose, commit) => {
    // 最后一位是可使地址合法的数字，选词未结束也不能核对。
    await address.fill(valid.slice(0, -1));
    await address.press("End");
    const previous = await range.innerText();
    await compose(valid.slice(-1));
    await expect(address).toHaveValue(valid);
    await review.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: test.info().outputPath("address-preedit.png"),
    });
    await expect(review).toBeDisabled();
    await expect(address).toHaveAccessibleDescription(
      /选词后更新|Finish input/,
    );
    await expect(range).toHaveText(previous);
    await confirmWhilePressed(page, review, () => commit(valid.slice(-1)));
    await expect(confirm).toHaveCount(0);
    await expect(address).toBeFocused();
    await expect(range).toHaveText(original);
    const reviewTop = () =>
      review.evaluate((node) => node.getBoundingClientRect().top);
    const originalTop = await reviewTop();
    await compose("x");
    await expect(address).toHaveValue(valid + "x");
    await expect(range).toHaveText(original);
    await expect(address).toHaveAttribute("aria-invalid", "false");
    expect(await reviewTop()).toBeCloseTo(originalTop, 0);
    await review.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, review, () => compose(""));
    await expect(address).toBeFocused();
    await expect(address).toHaveValue(valid);
    await expect(confirm).toHaveCount(0);
  });
  const split = valid.slice(0, -2) + "\n" + valid.slice(-2);
  await address.focus();
  await address.selectText();
  await address.page().keyboard.insertText(split);
  // 浏览器可能在 beforeinput 之前将换行替换为空格。
  await expect(address).not.toHaveValue(valid);
  await expect(address).toHaveAttribute("aria-invalid", "true");
  await expect(review).toBeDisabled();
  await expect(address).toHaveAccessibleDescription(/单行|one line/);
  await address.fill(valid);
  await pasteLines(address, split);
  await expect(address).toHaveValue("");
  await expect(review).toBeDisabled();
  await address.fill(valid);
  expect(
    await address.evaluate((field, text) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.setData("text/plain", text);
      const event = new DragEvent("drop", {
        dataTransfer,
        bubbles: true,
        cancelable: true,
      });
      field.dispatchEvent(event);
      return event.defaultPrevented;
    }, split),
  ).toBe(true);
  await expect(address).toHaveValue("");
  await expect(review).toBeDisabled();
}

export async function checkReadbackReceipt(
  panel: Locator,
  operationId: string,
  terminal: "succeeded" | "cancelled" | "failed" | "unknown",
  confirmed: string | { usbTarget: string },
) {
  const zh = terminal === "cancelled";
  const details = panel.locator("details").filter({
    hasText: zh ? "烧录回执" : "Flash receipt",
  });
  const summary = details.locator("summary");
  const field = (name: string) =>
    details.locator("dt").and(details.getByText(name, { exact: true }));
  const value = (name: string) =>
    field(name).locator("xpath=following-sibling::dd[1]");

  const mismatch = panel.getByText(
    zh ? "读回内容与固件不符" : "Readback differs from the firmware",
  );
  if (terminal === "failed") await expect(mismatch).toBeVisible();
  else await expect(mismatch).toHaveCount(0);
  await expect(details.locator("dl")).toBeHidden();
  await summary.press("Enter");
  await expect(summary).toBeFocused();
  await expect(value(zh ? "操作 ID" : "Operation ID")).toHaveText(operationId);
  const uid = zh ? "确认的芯片 UID" : "Confirmed chip UID";
  const usb = zh ? "确认的 USB 目标" : "Confirmed USB target";
  const dfu = typeof confirmed !== "string";
  const identity = value(dfu ? usb : uid);
  await expect(field(dfu ? uid : usb)).toHaveCount(0);
  await expect(identity).toBeVisible();
  await expect(identity).toHaveText(dfu ? confirmed.usbTarget : confirmed);
  const digest = value(zh ? "固件 SHA-256" : "Firmware SHA-256");
  await expect(digest).toBeVisible();
  await expect(digest).toHaveText("a".repeat(64));
  if (terminal === "cancelled") {
    await expect(
      panel.getByText("设备内容可能已改变，请先核对再启动。"),
    ).toBeVisible();
    for (const name of ["写入退出码", "读回退出码", "读回 SHA-256"])
      await expect(field(name)).toHaveCount(0);
    for (const row of [panel, details, digest])
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      );
    await details.screenshot({
      path: test.info().outputPath("flash-receipt-narrow.png"),
    });
  } else {
    await expect(value("Write exit code")).toHaveText("0");
    await expect(value("Readback exit code")).toHaveText("0");
    await expect(value("Readback SHA-256")).toHaveText(
      (terminal === "failed" ? "b" : "a").repeat(64),
    );
  }
  await summary.press("Enter");
  await expect(digest).toBeHidden();
}
