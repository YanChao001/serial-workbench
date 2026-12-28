/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedBrowserSettings } from "./browser-settings.fixture";

async function fullscreen(page: Page, width = 720) {
  await page.setViewportSize({ width, height: 540 });
  await seedBrowserSettings(page, { sidebarCollapsed: true });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("KEEP unsent");
  await page.mouse.move(260, 270);
  await draft.press("F11");
  const shell = page.locator(".app-shell");
  await expect(shell).toHaveClass(/app-shell-immersive/);
  await expect(draft).toBeFocused();
  const edge = (panel: string) =>
    page.locator('.immersive-edge[aria-controls="' + panel + '"]');
  return { shell, draft, top: edge("app-chrome"), side: edge("app-sidebar") };
}

for (const name of ["top", "side"] as const) {
  test(`delayed ${name} reveal respects a newer keyboard destination`, async ({
    page,
  }) => {
    const view = await fullscreen(page);
    const edge = view[name];
    await edge.focus();
    await edge.evaluate((node) => {
      if (!(node instanceof HTMLButtonElement))
        throw Error("Missing edge button");
      node.click();
      document.querySelector<HTMLElement>("main")!.focus();
    });
    await expect(edge).toHaveAttribute("aria-expanded", "false", {
      timeout: 1600,
    });
    await expect(page.getByRole("main")).toBeFocused();
    await expect(view.draft).toHaveValue("KEEP unsent");
  });
  test(`Escape from the ${name} edge returns to the draft`, async ({
    page,
  }) => {
    const view = await fullscreen(page);
    const edge = view[name];
    await view.draft.evaluate((el: HTMLTextAreaElement) =>
      el.setSelectionRange(2, 6),
    );
    await edge.focus();
    await expect(edge).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(view.shell).not.toHaveClass(/app-shell-immersive/);
    await expect(view.draft).toBeFocused({ timeout: 1300 });
    expect(
      await view.draft.evaluate((el: HTMLTextAreaElement) => [
        el.selectionStart,
        el.selectionEnd,
      ]),
    ).toEqual([2, 6]);
    await expect(view.draft).toHaveValue("KEEP unsent");
  });
}
test("holding Enter to reveal the side leaves the sidebar preference unchanged", async ({
  page,
}) => {
  const { side, draft } = await fullscreen(page, 910);
  await side.focus();
  await page.keyboard.down("Enter");
  const sidebar = page.locator("#app-sidebar");
  await expect(
    sidebar.getByRole("button", { name: "Expand sidebar" }),
  ).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  await expect(draft).toHaveValue("KEEP unsent");
});

for (const width of [720, 721]) {
  test(`F11 exit keeps a visible sidebar destination at ${width}px`, async ({
    page,
  }, info) => {
    const { shell, side, draft } = await fullscreen(page, width);
    await side.focus();
    await page.screenshot({ path: info.outputPath("side-edge.png") });
    await side.press("Enter");
    const trigger = page
      .locator("#app-sidebar")
      .getByRole("button", { name: "Expand sidebar", exact: true });
    await expect(trigger).toBeFocused();
    await page.screenshot({ path: info.outputPath("side-open.png") });
    await page.keyboard.press("F11");
    await expect(shell).not.toHaveClass(/app-shell-immersive/);
    await expect(
      width === 720 ? page.locator(".app-compact-navigation") : trigger,
    ).toBeFocused({ timeout: 1500 });
    await page.screenshot({ path: info.outputPath("side-return.png") });
    await expect(draft).toHaveValue("KEEP unsent");
  });
}
test("the same Escape that closes the menu cannot also leave fullscreen", async ({
  page,
}, info) => {
  const { shell, top, draft } = await fullscreen(page);
  await top.focus();
  await top.press("Enter");
  const menu = page.getByRole("button", {
    name: "Application menu",
    exact: true,
  });
  await expect(menu).toBeFocused();
  await menu.press("ArrowDown");
  const opened = page.getByRole("menu");
  await expect(opened).toBeVisible();
  await opened.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await expect(menu).toHaveAttribute("aria-expanded", "true");
  await page.screenshot({ path: info.outputPath("top-menu.png") });
  await page.keyboard.down("Escape");
  await expect(menu).toBeFocused();
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await expect(shell).toHaveClass(/app-shell-immersive/);
  await expect(menu).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shell).not.toHaveClass(/app-shell-immersive/);
  await expect(menu).toBeFocused();
  await expect(draft).toHaveValue("KEEP unsent");
});

test("reverse Tab across both edges exits to the same main region", async ({
  page,
}) => {
  const { shell, side, top } = await fullscreen(page);
  const main = page.getByRole("main");
  await main.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(side).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(top).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shell).not.toHaveClass(/app-shell-immersive/);
  await expect(main).toBeFocused();
});

test("a fresh edge entry without an origin cannot reuse an abandoned draft focus", async ({
  page,
}) => {
  const { shell, top, side } = await fullscreen(page);
  await side.focus();
  await side.blur();
  await top.focus();
  await expect(top).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(shell).not.toHaveClass(/app-shell-immersive/);
  await expect(page.getByRole("main")).toBeFocused({ timeout: 1500 });
});
