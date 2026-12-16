import { expect, type Page } from "@playwright/test";

export function quickActions(page: Page) {
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  async function command(name: string, available = true, shortcut?: string) {
    await page.keyboard.press("Control+k");
    const search = palette.getByRole("combobox");
    await expect(search).toBeFocused();
    await search.fill(name);
    const result = palette.getByRole("option", {
      name: shortcut ? `${name} ${shortcut}` : name,
      exact: true,
    });
    if (available) {
      await expect(result).toHaveAttribute("aria-selected", "true");
      await page.keyboard.press("Enter");
    } else {
      await expect(result).toHaveCount(0);
      await page.keyboard.press("Escape");
    }
    await expect(palette).toBeHidden();
  }
  return command;
}
