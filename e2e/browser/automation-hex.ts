import { expect, type Locator } from "@playwright/test";

export async function pasteLines(field: Locator, text: string) {
  await field.selectText();
  await field.evaluate((element, content) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", content);
    element.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
  }, text);
}

export async function rejectLongHex(field: Locator, submit: Locator) {
  const over = "41".padEnd(1024) + "42";
  await field.fill("");
  await field.pressSequentially("41");
  await expect(submit).toBeEnabled();
  await field.selectText();
  await field.page().keyboard.insertText(over);
  await expect(submit).toBeDisabled({ timeout: 1500 });
  expect((await field.inputValue()).length).toBe(over.length);
  await expect(field).toHaveAccessibleDescription(/1024 characters/);
  await field.fill("41".repeat(257));
  await expect(submit).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(/256 bytes/);
  await pasteLines(field, "A\r\nB");
  await expect(field).toHaveValue("A B");
  await expect(submit).toBeDisabled();
  await expect(field).toHaveAccessibleDescription(/complete HEX/);
  await pasteLines(field, "41\n42");
  await expect(field).toHaveValue("41 42");
  await expect(submit).toBeEnabled();
  await expect(field).not.toHaveAttribute("aria-invalid", "true");
}
