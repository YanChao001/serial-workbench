import { expect, test, type Page } from "@playwright/test";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function expectDock(page: Page, side: "left" | "right") {
  const sidebar = page.locator("#app-sidebar");
  await expect(sidebar).toBeInViewport({ ratio: 1 });
  await expect
    .poll(() =>
      sidebar.evaluate((element) => {
        const bar = element.getBoundingClientRect();
        const main = document.querySelector("main")!.getBoundingClientRect();
        if (bar.width === 0 || main.width === 0) return;
        if (Math.abs(main.right - bar.left) <= 1) return "right";
        if (Math.abs(main.left - bar.right) <= 1) return "left";
      }),
    )
    .toBe(side);
}

async function saveDock(page: Page, right: boolean) {
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  const toggle = editor.getByRole("checkbox", {
    name: "Dock sidebar on the right",
  });
  await expect(toggle).toBeChecked({ checked: !right });
  await toggle.press("Space");
  await expect(toggle).toBeChecked({ checked: right });
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await editor.getByRole("button", { name: "Save", exact: true }).click();
  await expect(
    editor.getByText("Workspace saved", { exact: true }),
  ).toBeVisible();
  const layout = await page.evaluate(
    () => window.workbenchFixture.workspaceWrites.at(-1)?.layout,
  );
  expect(layout).toBeDefined();
  if (right) expect(layout).toHaveProperty("sidebarRight", true);
  else expect(layout).not.toHaveProperty("sidebarRight");
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Send draft" })).toBeVisible();
  await expectDock(page, right ? "right" : "left");
}

test("workspace sidebar docking restores its side and reverses resizing without moving settings", async ({
  page,
}) => {
  const wide = { width: 1180, height: 760 };
  await page.setViewportSize(wide);
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: {
      ...defaults.workspace,
      name: "Bench",
      layout: { sidebarWidth: 176, panelHeight: 192 },
    },
  });
  await page.goto("./#/");
  const sidebar = page.locator("#app-sidebar");
  await expect(sidebar).toHaveCSS("width", "176px");
  await expectDock(page, "left");
  await saveDock(page, true);

  const separator = sidebar.getByRole("separator");
  await expect(sidebar).toHaveCSS("width", "176px");
  await separator.press("ArrowLeft");
  await expect(sidebar).toHaveCSS("width", "184px");
  await separator.press("ArrowRight");
  await expect(sidebar).toHaveCSS("width", "176px");
  const box = await separator.boundingBox();
  const bar = await sidebar.boundingBox();
  if (!box || !bar) throw new Error("Sidebar resize handle is missing");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  expect(Math.abs(x - bar.x)).toBeLessThanOrEqual(2);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y, { steps: 4 });
  await page.mouse.up();
  await expect(sidebar).toHaveCSS("width", "216px");

  await page.setViewportSize({ width: 420, height: 760 });
  await expect(sidebar).toHaveCSS("width", "144px");
  await expectDock(page, "right");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeInViewport({ ratio: 1 });
  await sidebar.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  await expectDock(page, "right");
  await sidebar.getByRole("button", { name: "Expand sidebar" }).click();
  await page.setViewportSize(wide);
  await expect(sidebar).toHaveCSS("width", "216px");
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(page.locator("#settings-language")).toBeVisible();
  await expectDock(page, "left");
  await page.evaluate(() => {
    location.hash = "#/";
  });
  await expectDock(page, "right");
  await saveDock(page, false);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("sidebar heading previews, cancels and saves docking without starting I/O", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1080, height: 740 });
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: { ...defaults.workspace, name: "Drag bench" },
  });
  await page.goto("./#/");
  await expectDock(page, "left");
  const handle = page
    .locator("#app-sidebar")
    .getByRole("button", { name: "Dock sidebar on the right" });
  await expect(handle).toHaveAccessibleName(
    "Workspace Dock sidebar on the right",
  );
  const edge = page.locator("[data-sidebar-drop]");
  async function drag() {
    await handle.hover();
    await page.mouse.down();
    await page.mouse.move(1060, 230, { steps: 4 });
    await expect(edge).toHaveAttribute("data-sidebar-drop", "ready");
    await expect(edge).toBeInViewport({ ratio: 1 });
  }
  await drag();
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(edge).toHaveCount(0);
  await expectDock(page, "left");
  await drag();
  await page.mouse.up();
  await expectDock(page, "right");
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await page
    .getByRole("button", { name: "Save current layout", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.workspaceWrites.at(-1)?.layout.sidebarRight,
      ),
    )
    .toBe(true);
  await page.reload();
  await expectDock(page, "right");
  await page
    .locator("#app-sidebar")
    .getByRole("button", { name: "Dock sidebar on the left" })
    .press("Enter");
  await expectDock(page, "left");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a later dock choice survives a delayed save and immersive navigation follows the saved edge", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1140, height: 760 });
  await seedWorkbenchFixture(page, {
    language: "en",
    workspace: { ...defaults.workspace, name: "Late layout" },
  });
  await page.goto("./#/");
  await expectDock(page, "left");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.exposeBinding("holdLayoutReceipt", () => gate);
  await page.evaluate(() => {
    const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
    if (!native || typeof native !== "object")
      throw Error("Missing native fixture");
    const invoke: unknown = Reflect.get(native, "invoke");
    if (typeof invoke !== "function") throw Error("Missing invoke");
    const hold: unknown = Reflect.get(window, "holdLayoutReceipt");
    if (typeof hold !== "function") throw Error("Missing receipt gate");
    let fullscreen = false;
    Reflect.set(
      native,
      "invoke",
      async (
        command: string,
        args?: { value?: boolean; intent?: { kind?: string } },
      ) => {
        if (command === "plugin:window|is_fullscreen") return fullscreen;
        if (command === "plugin:window|set_fullscreen") {
          fullscreen = args?.value === true;
          return;
        }
        const result: unknown = await Reflect.apply(invoke, native, [
          command,
          args,
        ]);
        if (
          command === "host_apply_document_intent" &&
          args?.intent?.kind === "workspaceSave"
        )
          await hold();
        return result;
      },
    );
  });
  const move = (side: string) =>
    page
      .locator("#app-sidebar")
      .getByRole("button", { name: "Dock sidebar on the " + side });
  const save = page.getByRole("button", {
    name: "Save current layout",
    exact: true,
  });
  await move("right").click();
  await expectDock(page, "right");
  await save.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.workspaceWrites.length),
    )
    .toBe(1);
  await move("left").click();
  await expectDock(page, "left");
  release();
  await expect(save).toBeEnabled();
  await expectDock(page, "left");
  await save.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.workspaceWrites.map(
          (doc) => doc.layout.sidebarRight ?? false,
        ),
      ),
    )
    .toEqual([true, false]);
  await move("right").press("Space");
  await expectDock(page, "right");
  await page.keyboard.press("F11");
  const edge = page.locator('.immersive-edge[data-edge="right"]');
  await expect(edge).toBeVisible();
  await page.mouse.move(1139, 300);
  await expect(edge).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#app-sidebar")).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("F11");
  await expectDock(page, "right");
});
