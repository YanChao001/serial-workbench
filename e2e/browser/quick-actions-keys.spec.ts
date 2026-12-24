/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

for (const language of ["zh", "en"] as const) {
  test(`Quick actions only accepts fresh Enter after opening from the title bar (${language})`, async ({
    page,
  }, info) => {
    const t = language === "en" ? en : zhCN;
    await page.setViewportSize({
      width: language === "en" ? 390 : 820,
      height: 520,
    });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "en" ? "light" : "dark",
    });
    await page.goto("./#/");
    const draft = page.getByRole("textbox", {
      name: t["workbench.draft"],
      exact: true,
    });
    await draft.fill("unsent");
    const button = page
      .locator(".app-title-bar")
      .getByRole("button", { name: t["commands.open"], exact: true });
    await button.focus();
    await page.keyboard.down("Enter");
    const dialog = page.getByRole("dialog", { name: t["commands.title"] });
    const input = dialog.getByRole("combobox");
    await expect(input).toBeFocused();
    await expect(
      dialog.locator("[role=option][aria-selected=true]"),
    ).toHaveCount(1);
    await page.screenshot({ path: info.outputPath("quick-start.png") });
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(input).toBeFocused({ timeout: 1700 });
    await expect(input).toHaveAttribute("placeholder", t["commands.search"]);
    const y = () => input.evaluate((node) => node.getBoundingClientRect().top);
    const top = await y();
    const selected = dialog.locator('[role="option"][aria-selected="true"]');
    const first = await selected.innerText();
    await input.dispatchEvent("compositionstart", { data: "" });
    await input.press("ArrowDown");
    await expect(selected).toHaveText(first);
    await input.press("Enter");
    await expect(input).toBeFocused();
    await input.dispatchEvent("compositionend", { data: "" });
    await input.press("ArrowDown");
    await expect(selected).not.toHaveText(first);
    await input.fill("nomatchqzx9482");
    await expect(dialog.getByText(t["commands.empty"])).toBeVisible();
    await input.press("Enter");
    await expect(input).toBeFocused();
    await expect.poll(y).toBeCloseTo(top, 0);
    await page.screenshot({ path: info.outputPath("quick-empty.png") });
    await input.fill(t["commands.openWindow"]);
    await expect(
      dialog.getByRole("option", {
        name: t["commands.openWindow"],
        exact: true,
      }),
    ).toHaveAttribute("aria-selected", "true");
    await expect.poll(y).toBeCloseTo(top, 0);
    expect(await dialog.evaluate((node) => node.clientHeight)).toBeLessThan(
      150,
    );
    await page.screenshot({ path: info.outputPath("quick-one.png") });
    for (const init of [
      { repeat: true },
      { isComposing: true },
      { keyCode: 229 },
    ]) {
      await input.dispatchEvent("keydown", {
        key: "Enter",
        code: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await expect(input).toBeFocused({ timeout: 1500 });
    }
    const calls = () =>
      page.evaluate(() => window.workbenchFixture.otherWindowRequests);
    expect(await calls()).toEqual([]);
    await input.press("Enter");
    await expect(dialog).toBeHidden();
    await expect.poll(calls).toEqual([{}]);
    await expect(button).toBeFocused();
    await expect(draft).toHaveValue("unsent");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}
