import { expect, test, type Page } from "@playwright/test";
import { zhCN } from "../../src/i18n/zh-CN";
import { defaults } from "./json-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

const wide = { width: 1360, height: 820 };
const panelButton = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

async function openBench(page: Page, right = false) {
  await page.setViewportSize(wide);
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    workspace: {
      ...defaults.workspace,
      name: "Panel bench",
      layout: {
        ...defaults.workspace.layout,
        ...(right ? { sendDock: "right" as const } : {}),
      },
    },
  });
  await page.goto("./#/");
  await expect(panelButton(page, "Send panel layout")).toBeVisible();
}

async function choose(page: Page, panel: "Send" | "Receive", action: string) {
  await panelButton(page, panel + " panel layout").press("Enter");
  const role = action.startsWith("Dock ") ? "menuitemradio" : "menuitem";
  await page.getByRole(role, { name: action, exact: true }).press("Enter");
}

async function expectSendAt(
  page: Page,
  side: "top" | "bottom" | "left" | "right",
) {
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const send = page.getByRole("region", { name: "Send", exact: true });
  await expect(receive).toBeInViewport();
  await expect(send).toBeInViewport();
  await expect
    .poll(async () => {
      const rx = await receive.boundingBox();
      const tx = await send.boundingBox();
      if (!rx || !tx) return;
      if (tx.x + tx.width <= rx.x + 1) return "left";
      if (rx.x + rx.width <= tx.x + 1) return "right";
      if (tx.y + tx.height <= rx.y + 1) return "top";
      if (rx.y + rx.height <= tx.y + 1) return "bottom";
    })
    .toBe(side);
}

async function expectNoSend(page: Page) {
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
}

test("a short stack keeps the receive toolbar above the draft and both keyboard targets usable", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 258 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    motion: "reduced",
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const receive = page.locator(".workbench-receive-toolbar");
  const frame = page.locator(".workbench-receive-frame");
  const send = page.locator(".workbench-compose-toolbar");
  const panels = page.locator(".workbench-panels");
  const dock = await panels.getAttribute("data-send-dock");
  await expect(receive).toBeVisible();
  await expect(draft).toBeEditable();
  await page.screenshot({ path: info.outputPath("short-receive.png") });
  const rx = (await receive.boundingBox())!;
  const tx = (await send.boundingBox())!;
  const view = (await frame.boundingBox())!;
  expect(tx.y).toBeGreaterThanOrEqual(rx.y + rx.height);
  expect(view.height).toBeGreaterThanOrEqual(32);
  expect(tx.y).toBeGreaterThanOrEqual(view.y + view.height);
  await draft.focus();
  await page.keyboard.type("KEEP");
  await expect(draft).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("short-draft.png") });
  const encoding = receive.getByRole("combobox");
  await encoding.focus();
  await expect(encoding).toBeInViewport({ ratio: 1 });
  await encoding.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(encoding).toBeFocused();
  await page.setViewportSize({ width: 1120, height: 744 });
  await expect
    .poll(() => panels.evaluate((el) => el.scrollHeight - el.clientHeight))
    .toBeLessThanOrEqual(1);
  await expect(panels).toHaveAttribute("data-send-dock", dock!);
  await expect(draft).toHaveValue("KEEP");
  await expect(draft).toBeInViewport({ ratio: 1 });
  await expectNoSend(page);
});

test("held activation stops at the panel handle, menu and restore button", async ({
  page,
}, info) => {
  await openBench(page);
  const trigger = panelButton(page, "Send panel layout");
  const restore = panelButton(page, "Expand send panel");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const menu = page.getByRole("menu");
  const collapse = page.getByRole("menuitem", { name: "Collapse send panel" });
  await draft.fill("hold 123");
  await trigger.focus();
  await page.keyboard.down("Enter");
  await collapse.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(collapse).toBeFocused();
  await page.keyboard.down("Enter");
  await expect(restore).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.screenshot({ path: info.outputPath("restore-held.png") });
  await expect(restore).toBeFocused();
  await expect(draft).toBeHidden();
  await page.keyboard.down("Enter");
  await expect(trigger).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(menu).toBeHidden();
  await expect(draft).toHaveValue("hold 123");
  await expectNoSend(page);
});

test("narrow preview follows the temporary position and keeps the side preference", async ({
  page,
}, info) => {
  await openBench(page);
  await page.setViewportSize({ width: 420, height: 680 });
  await expectSendAt(page, "bottom");
  const trigger = panelButton(page, "Send panel layout");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("uncommitted");
  const area = await page.locator(".workbench-panels").boundingBox();
  if (!area) throw Error("Missing panels");
  await trigger.hover();
  await page.mouse.down();
  await page.mouse.move(area.x + 8, area.y + area.height / 2, { steps: 6 });
  const preview = page.locator("[data-panel-drop]");
  await expect(preview).toBeVisible();
  await page.screenshot({ path: info.outputPath("narrow-drop.png") });
  const drop = await preview.boundingBox();
  await page.mouse.up();
  await expectSendAt(page, "top");
  expect(drop?.height).toBeCloseTo(
    (await page.locator(".workbench-send").boundingBox())!.height,
    0,
  );
  await trigger.press("Enter");
  const left = page.getByRole("menuitemradio", { name: /^Dock on left/ });
  await expect(left).toHaveAttribute("aria-checked", "true");
  await expect(left).toContainText("top in narrow windows");
  await page.screenshot({ path: info.outputPath("narrow-menu.png") });
  expect(drop?.width).toBeCloseTo(area.width, 0);
  expect(drop?.y).toBeCloseTo(area.y, 0);
  await page.setViewportSize(wide);
  await expect(left).toHaveAccessibleName("Dock on left");
  await page.keyboard.press("Escape");
  await expectSendAt(page, "left");
  await expect(draft).toHaveValue("uncommitted");
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await expectNoSend(page);
});

test("narrow receive handle explains both sides and cancelling a drag leaves the menu usable", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 400, height: 680 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
    workspace: { ...defaults.workspace, name: "调试台" },
  });
  await page.goto("./#/");
  const trigger = panelButton(page, zhCN["workbench.panels.receive"]);
  await expect(trigger).toBeVisible();
  const panels = page.locator(".workbench-panels");
  const area = await panels.boundingBox();
  if (!area) throw Error("Missing panels");
  await trigger.hover();
  await page.mouse.down();
  await page.mouse.move(area.x + area.width - 6, area.y + area.height / 2, {
    steps: 5,
  });
  const preview = page.locator('[data-panel-drop="bottom"]');
  await expect(preview).toContainText(zhCN["workbench.panels.rightStacked"]);
  for (const key of ["Enter", "ArrowDown", "Space"]) {
    await page.keyboard.press(key);
    await expect(page.getByRole("menu")).toHaveCount(0, { timeout: 1500 });
    await expect(trigger).toBeFocused();
    await expect(preview).toBeVisible();
  }
  await page.screenshot({ path: info.outputPath("receive-narrow-zh.png") });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(preview).toHaveCount(0);
  await expect(panels).toHaveAttribute("data-send-dock", "bottom");
  await expect(page.getByRole("menu")).toBeHidden();
  await trigger.click();
  await expect(
    page.getByRole("menuitemradio", {
      name: zhCN["workbench.panels.leftStacked"],
    }),
  ).toBeVisible();
  const right = page.getByRole("menuitemradio", {
    name: zhCN["workbench.panels.rightStacked"],
  });
  await expect(right).toBeVisible();
  await page.screenshot({ path: info.outputPath("receive-menu-zh.png") });
  await right.click();
  await expect(panels).toHaveAttribute("data-send-dock", "left");
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await expectNoSend(page);
});

for (const panel of ["Send", "Receive"] as const) {
  test(`cancelling a ${panel} drag keeps fullscreen and releases capture before the menu`, async ({
    page,
  }, info) => {
    await openBench(page);
    const shell = page.locator(".app-shell");
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await draft.fill("KEEP unsent");
    await draft.press("F11");
    await expect(shell).toHaveClass(/app-shell-immersive/);
    const handle = page.getByRole("button", {
      name: panel + " panel layout",
      exact: true,
    });
    const panels = page.locator(".workbench-panels");
    const area = (await panels.boundingBox())!;
    const capture = await handle.evaluateHandle((node) => {
      let pointer: number | undefined;
      node.addEventListener(
        "gotpointercapture",
        (event) => {
          pointer = (event as PointerEvent).pointerId;
        },
        { once: true },
      );
      return () => pointer !== undefined && node.hasPointerCapture(pointer);
    });
    const preview = page.locator("[data-panel-drop]");
    await handle.hover();
    await page.mouse.down();
    try {
      await page.mouse.move(
        area.x + area.width - 10,
        area.y + area.height / 2,
        { steps: 6 },
      );
      await expect(preview).toBeVisible();
      expect(await capture.evaluate((read) => read())).toBe(true);
      await handle.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
      await expect(preview).toBeVisible();
      await page.keyboard.down("Escape");
      await page.keyboard.down("Escape");
      await page.keyboard.up("Escape");
      await expect(preview).toHaveCount(0);
      expect(await capture.evaluate((read) => read())).toBe(false);
      await expect(handle).toBeFocused();
      await expect(shell).toHaveClass(/app-shell-immersive/);
    } finally {
      await page.mouse.up();
      await capture.dispose();
    }
    await page.keyboard.press("ArrowDown");
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    await page.screenshot({
      path: info.outputPath("cancel-" + panel + ".png"),
    });
    await page.keyboard.press("Escape");
    await expect(handle).toBeFocused();
    await expect(shell).toHaveClass(/app-shell-immersive/);
    await expect(panels).toHaveAttribute("data-send-dock", "bottom");
    await expect(draft).toHaveValue("KEEP unsent");
    await page.keyboard.press("Escape");
    await expect(shell).not.toHaveClass(/app-shell-immersive/);
    expect(
      await page.evaluate(() => window.workbenchFixture.fullscreenChanges),
    ).toEqual([true, false]);
    await expectNoSend(page);
  });
}

test("quick actions take focus without committing a panel drag behind the dialog", async ({
  page,
}, info) => {
  await openBench(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("uncommitted");
  const trigger = panelButton(page, "Send panel layout");
  const area = await page.locator(".workbench-panels").boundingBox();
  if (!area) throw Error("Missing panels");
  await trigger.hover();
  await page.mouse.down();
  try {
    await page.mouse.move(area.x + area.width / 2, area.y + 8, { steps: 6 });
    const preview = page.locator("[data-panel-drop]");
    await expect(preview).toBeVisible();
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", {
      name: "Quick actions",
      exact: true,
    });
    await expect(dialog.getByRole("combobox")).toBeFocused();
    await page.screenshot({ path: info.outputPath("dock-drag-palette.png") });
    await expect(preview).toBeHidden();
  } finally {
    await page.mouse.up();
  }
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expectSendAt(page, "bottom");
  await expect(draft).toHaveValue("uncommitted");
  await trigger.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expectNoSend(page);
});

test("closing a session tool after resizing a collapsed layout returns to a visible trigger and keeps the draft selection", async ({
  page,
}, info) => {
  await openBench(page, true);
  await panelButton(page, "Open Virtual serial").press("Enter");
  await expect(panelButton(page, "Close session")).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("unsent sample");
  await draft.press("End");
  for (let i = 0; i < "sample".length; i++)
    await draft.press("Shift+ArrowLeft");
  await choose(page, "Receive", "Collapse receive panel");
  const expand = panelButton(page, "Expand receive panel");
  await expect(expand).toBeFocused();
  const name = "Control lines and receipts";
  const trigger = panelButton(page, name);
  await trigger.press("Enter");
  const panel = page.getByRole("dialog", { name, exact: true });
  await expect(
    panel.getByRole("button", { name: "DTR on", exact: true }),
  ).toBeEnabled();
  await page.setViewportSize({ width: 390, height: 520 });
  await expect(panel).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await page.screenshot({ path: info.outputPath("dock-tool-return.png") });
  const visibleTrigger = (await trigger.isVisible())
    ? trigger
    : panelButton(page, "Workspace menu");
  await expect(visibleTrigger).toBeFocused();
  await expect(visibleTrigger).toBeInViewport({ ratio: 1 });
  await expect(expand).toBeVisible();
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("unsent sample");
  await expect(draft).toHaveJSProperty("selectionStart", 7);
  await expect(draft).toHaveJSProperty("selectionEnd", 13);
  await expand.press("Enter");
  await page.setViewportSize(wide);
  await expectSendAt(page, "right");
  await expectNoSend(page);
});

test("F6 and Quick actions focus collapsed panes without losing the draft selection or sending", async ({
  page,
}) => {
  await openBench(page);
  await panelButton(page, "Open Virtual serial").press("Enter");
  await expect(panelButton(page, "Close session")).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const log = page.getByRole("log", { name: "Receive", exact: true });
  const expectDraft = async () => {
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("unsent sample");
    await expect(draft).toHaveJSProperty("selectionStart", 7);
    await expect(draft).toHaveJSProperty("selectionEnd", 13);
  };

  await choose(page, "Receive", "Collapse receive panel");
  await expect(log).toBeHidden();
  await draft.fill("unsent sample");
  await draft.press("End");
  for (let i = 0; i < "sample".length; i++)
    await draft.press("Shift+ArrowLeft");
  await expectDraft();
  await page.keyboard.press("Shift+F6");
  await expect(log).toBeFocused();
  await page.keyboard.press("F6");
  await expectDraft();

  // 让 F6 落在菜单退场期间，确认关闭回调没有把焦点抢回布局按钮。
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.addStyleTag({
    content:
      '[data-slot="dropdown-menu-content"][data-state="closed"] { animation-duration: 500ms !important; }',
  });
  await choose(page, "Send", "Collapse send panel");
  await expect(draft).toBeHidden();
  await expect(panelButton(page, "Expand send panel")).toBeFocused();
  await page.keyboard.press("F6");
  await expect(page.locator('[data-slot="dropdown-menu-content"]')).toHaveCount(
    0,
  );
  await expectDraft();
  await page.keyboard.press("Shift+F6");
  await expect(log).toBeFocused();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Quick actions" });
  const search = dialog.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill("Focus send draft");
  await expect(
    dialog.getByRole("option", { name: /Focus send draft/ }),
  ).toHaveAttribute("aria-selected", "true");
  await search.press("Enter");
  await expect(dialog).toBeHidden();
  await expectDraft();
  await expectNoSend(page);
});

test("byte search reveals a collapsed receiver, reselects the query and keeps the send draft", async ({
  page,
}) => {
  await openBench(page);
  await panelButton(page, "Open Virtual serial").press("Enter");
  await expect(panelButton(page, "Close session")).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const input = page.getByRole("textbox", {
    name: "Search bytes",
    exact: true,
  });
  await choose(page, "Receive", "Collapse receive panel");
  await draft.fill("keep this unsent");
  await draft.press("Control+Shift+f");
  await expect(input).toBeFocused();
  await input.fill("sample");
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await page.keyboard.press("Control+Shift+f");
  await expect(input).toBeFocused();
  await expect(input).toHaveJSProperty("selectionStart", 0);
  await expect(input).toHaveJSProperty("selectionEnd", 6);
  await input.press("Escape");
  await expect(input).toBeHidden();
  await expect(panelButton(page, "Search bytes")).toBeFocused();
  await choose(page, "Receive", "Collapse receive panel");
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Quick actions" });
  const search = dialog.getByRole("combobox");
  await search.fill("Search bytes");
  await search.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("sample");
  await expect(draft).toHaveValue("keep this unsent");
  await expectNoSend(page);
});

test("keyboard panel docking restores a saved collapse and reset clears both preferences", async ({
  page,
}) => {
  await openBench(page);
  await expectSendAt(page, "bottom");
  await page.locator(".workbench-draft-frame").evaluate((frame) => {
    frame.style.height = "132px";
  });
  await choose(page, "Send", "Dock on right");
  const save = panelButton(page, "Save current layout");
  const layout = () =>
    page.evaluate(() => window.workbenchFixture.workspaceWrites.at(-1)?.layout);
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await save.click();
  await expect.poll(layout).toMatchObject({
    sendDock: "right",
    panelHeight: defaults.workspace.layout.panelHeight,
  });
  await expectSendAt(page, "right");
  await choose(page, "Send", "Collapse send panel");
  const expand = panelButton(page, "Expand send panel");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(expand).toBeFocused();
  await expect(draft).toBeHidden();
  expect(await layout()).not.toHaveProperty("collapsedPanel");
  await save.click();
  await expect
    .poll(layout)
    .toMatchObject({ sendDock: "right", collapsedPanel: "send" });
  await expectNoSend(page);
  await page.reload();
  await expect(draft).toBeHidden();
  await expand.press("Space");
  await expect(panelButton(page, "Send panel layout")).toBeFocused();
  await expectSendAt(page, "right");
  await choose(page, "Receive", "Reset panel layout");
  await expectSendAt(page, "bottom");
  await save.click();
  await expect.poll(layout).toBeDefined();
  const reset = await layout();
  expect(reset).not.toHaveProperty("sendDock");
  expect(reset).not.toHaveProperty("collapsedPanel");
  await expectNoSend(page);
});

test("keyboard draft height changes preserve text and persist only on layout save", async ({
  page,
}) => {
  await openBench(page);
  await panelButton(page, "Open Virtual serial").press("Enter");
  await expect(panelButton(page, "Close session")).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  const trigger = panelButton(page, "Send panel layout");
  const panel = page.getByRole("region", { name: "Send", exact: true });
  const height = () =>
    panel.evaluate((element) =>
      Math.round(element.getBoundingClientRect().height),
    );
  const adjust = async (action: "Increase" | "Decrease") => {
    await choose(page, "Send", action + " draft height");
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("unsent sample");
  };
  const expectStretched = async () => {
    await trigger.press("Enter");
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(
      page.getByRole("menuitem", {
        name: /^(Increase|Decrease) draft height$/,
      }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  };

  await draft.fill("unsent sample");
  await expectSendAt(page, "bottom");
  const initial = await height();
  await adjust("Increase");
  await expect.poll(height).toBeGreaterThan(initial);
  const enlarged = await height();
  await choose(page, "Send", "Dock at top");
  await expectSendAt(page, "top");
  await adjust("Decrease");
  await expect.poll(height).toBeLessThan(enlarged);
  await adjust("Increase");
  await expect.poll(height).toBe(enlarged);
  await choose(page, "Receive", "Collapse receive panel");
  await expectStretched();
  await panelButton(page, "Expand receive panel").press("Enter");
  await expectSendAt(page, "top");
  await expect.poll(height).toBe(enlarged);
  expect(
    await page.evaluate(() => window.workbenchFixture.workspaceWrites),
  ).toEqual([]);
  await panelButton(page, "Save current layout").press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () => window.workbenchFixture.workspaceWrites.at(-1)?.layout,
      ),
    )
    .toMatchObject({ sendDock: "top", panelHeight: enlarged });
  await expectNoSend(page);
  await page.reload();
  await expectSendAt(page, "top");
  await expect.poll(height).toBe(enlarged);

  for (const side of ["left", "right"] as const) {
    await choose(page, "Send", "Dock on " + side);
    await expectSendAt(page, side);
    await expectStretched();
  }
  await page.setViewportSize({ width: 420, height: 680 });
  await expectSendAt(page, "bottom");
  await draft.fill("unsent sample");
  const narrow = await height();
  await adjust("Increase");
  await expect.poll(height).toBeGreaterThan(narrow);
  await expectNoSend(page);
});

test("draft height actions expose the current size and stop at the visible bounds", async ({
  page,
}, info) => {
  await openBench(page);
  await page.setViewportSize({ width: 420, height: 360 });
  const trigger = panelButton(page, "Send panel layout");
  const increase = page.getByRole("menuitem", {
    name: "Increase draft height",
  });
  const decrease = page.getByRole("menuitem", {
    name: "Decrease draft height",
  });
  const frame = page.locator(".workbench-draft-frame");
  const bounds = await frame.evaluate((element) => {
    const style = getComputedStyle(element);
    return {
      min: parseFloat(style.minHeight),
      max: parseFloat(style.maxHeight),
    };
  });
  await trigger.press("Enter");
  await expect(decrease).toBeDisabled();
  await expect(increase).toHaveAccessibleDescription(
    `Draft height · ${Math.round(bounds.min)} px`,
  );
  await page
    .getByRole("menu")
    .screenshot({ path: info.outputPath("draft-size.png") });
  for (let height = bounds.min; height < bounds.max; height += 24) {
    await increase.press("Enter");
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
  }
  await expect(increase).toBeDisabled();
  await expect(decrease).toHaveAccessibleDescription(
    `Draft height · ${Math.round(bounds.max)} px`,
  );
  await page.setViewportSize({ width: 420, height: 680 });
  await expect(increase).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expectNoSend(page);
});

test("dragging a live panel preserves the send draft and receives data while collapsed", async ({
  page,
}) => {
  await openBench(page);
  await panelButton(page, "Open Virtual serial").click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("unsent sample");
  const panels = await page.locator(".workbench-panels").boundingBox();
  if (!panels) throw Error("Missing receive and send panels");
  await panelButton(page, "Receive panel layout").hover();
  await page.mouse.down();
  await page.mouse.move(
    panels.x + panels.width - 8,
    panels.y + panels.height / 2,
    { steps: 5 },
  );
  await expect(page.locator('[data-panel-drop="right"]')).toBeVisible();
  await page.mouse.up();
  await expectSendAt(page, "left");
  await choose(page, "Receive", "Collapse receive panel");
  const log = page.getByRole("log", { name: "Receive", exact: true });
  await expect(panelButton(page, "Expand receive panel")).toBeVisible();
  await expect(log).toBeHidden();
  await expect(draft).toHaveValue("unsent sample");
  const incoming: unknown[] = workbenchStreamItems().filter(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  expect(
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      incoming,
    ),
  ).toBe(1);
  await panelButton(page, "Expand receive panel").click();
  await expect(log).toContainText("OK");
  await expectSendAt(page, "left");
  await choose(page, "Send", "Dock at top");
  await expectSendAt(page, "top");
  await choose(page, "Send", "Collapse send panel");
  await expect(draft).toBeHidden();
  await panelButton(page, "Expand send panel").click();
  await expect(draft).toHaveValue("unsent sample");
  await expectNoSend(page);
});

test("panel layout adapts to a narrow viewport without replacing the other window's dock", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  await openBench(page, true);
  await openBench(other, true);
  await expectSendAt(page, "right");
  await expectSendAt(other, "right");
  await page.setViewportSize({ width: 420, height: 680 });
  await expectSendAt(page, "bottom");
  await expect(panelButton(page, "Send")).toBeInViewport({ ratio: 1 });
  await choose(other, "Send", "Dock at top");
  await expectSendAt(other, "top");
  await page.setViewportSize(wide);
  await expectSendAt(page, "right");
  await expectSendAt(other, "top");
  for (const current of [page, other]) {
    expect(
      await current.evaluate(() => window.workbenchFixture.workspaceWrites),
    ).toEqual([]);
    await expectNoSend(current);
  }
});
