import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import { appConfig } from "./json-fixtures";
import { seedBrowserSettings } from "./browser-settings.fixture";
/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";

const SETTINGS_KEY = `${appConfig.browserStorageNamespace}:preview-settings-v0`;
const browserFailures = new WeakMap<Page, string[]>();

test.beforeEach(async ({ page }, testInfo) => {
  const failures: string[] = [];
  browserFailures.set(page, failures);
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("response", (response) => {
    if (response.url().includes("/assets/") && response.status() >= 400)
      failures.push(`${response.status()} ${response.url()}`);
  });
  page.on("console", (message) => {
    if (
      message.type() === "error" &&
      /content security policy|violates.*directive/i.test(message.text())
    )
      failures.push(message.text());
  });
  if (!testInfo.tags.includes("@cold-start")) await seedBrowserSettings(page);
});

test.afterEach(async ({ page }, testInfo) => {
  const failures = browserFailures.get(page) ?? [];
  if (failures.length)
    await testInfo.attach("browser-runtime-or-asset-errors", {
      body: JSON.stringify(failures, null, 2),
      contentType: "application/json",
    });
  expect(failures).toEqual([]);
});

test.describe("unconfigured browser preview", { tag: "@cold-start" }, () => {
  test.use({ serviceWorkers: "block" });

  test("loads and reloads core routes without external requests", async ({
    page,
    context,
    baseURL,
  }) => {
    if (!baseURL) throw new Error("Missing browser preview base URL");
    const { origin } = new URL(baseURL);
    const external: string[] = [];
    await context.routeWebSocket(/.*/, (socket) => {
      external.push(new URL(socket.url()).origin);
      return socket.close();
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return route.continue();
      external.push(url.origin);
      return route.abort();
    });

    const draft = page.locator("textarea.workbench-draft");
    const theme = page.locator("#settings-theme");
    const plugins = page.getByRole("heading", {
      level: 1,
      name: /^(Plugins|插件)$/,
    });
    await page.goto("./#/");
    await expect(draft).toBeEditable();
    await page.reload();
    await expect(draft).toBeEditable();
    await page.locator('.app-sidebar-tools a[href="#/settings"]').click();
    await expect(theme).toBeVisible();
    await page.reload();
    await expect(theme).toBeVisible();
    await page.locator('#app-sidebar-navigation a[href="#/plugins"]').click();
    await expect(plugins).toBeVisible();
    await page.reload();
    await expect(plugins).toBeVisible();
    expect(external).toEqual([]);
  });
});

test("the empty workspace and HashRouter load below the product subpath", async ({
  page,
}) => {
  await page.goto("./#/");
  await expect(page.getByTestId("serial-workbench-shell")).toBeAttached();
  await expect(page.locator("main")).toBeVisible();
  await expect(page.locator("main h1")).toHaveText("Send & Receive");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(draft).toBeEditable();
  await draft.fill("offline draft");
  await expect(draft).toHaveValue("offline draft");
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("tab")).toHaveCount(0);
  const sidebar = page.locator("#app-sidebar-navigation");
  await expect(sidebar.getByRole("link")).toHaveText([
    "Send & Receive",
    "Terminal",
    "Modbus Master",
    "Modbus Slave",
    "Plugins",
  ]);
  await expect(
    page.locator(".app-sidebar-tools").getByRole("link", {
      name: "Settings",
      exact: true,
    }),
  ).toBeVisible();
  await expect(sidebar.locator('a[href="#/diagnostics"]')).toHaveCount(0);
  await expect(sidebar.locator('a[href="#/recovery"]')).toHaveCount(0);
  await sidebar.getByRole("link", { name: "Plugins", exact: true }).click();
  await expect(page).toHaveURL(/\/serial-workbench\/#\/plugins$/);
  await expect(
    page.getByRole("heading", { name: "Plugins", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Install plugin" }),
  ).toHaveCount(0);
  await page.goto("./#/settings");
  await page.reload();
  await expect(page).toHaveURL(/\/serial-workbench\/#\/settings$/);
  await expect(page.locator("#settings-theme")).toBeVisible();
});

test("theme and language preferences survive a real browser reload", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await page
    .locator("#settings-theme")
    .getByRole("button", { name: "Dark", exact: true })
    .click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page
    .locator("#settings-language")
    .getByRole("combobox", { name: "Language", exact: true })
    .click();
  await page.locator('[role="option"][lang="zh-CN"]').click();
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect
    .poll(() =>
      page.evaluate((key) => {
        const raw = localStorage.getItem(key);
        return raw
          ? (JSON.parse(raw).value as { theme: string; language: string })
          : null;
      }, SETTINGS_KEY),
    )
    .toMatchObject({ theme: "dark", language: "zh" });
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
});

for (const [shortcut, title, chunk, role, other] of [
  [
    "Control+k",
    "Quick actions",
    "command-actions",
    "combobox",
    "shortcut-reference",
  ],
  [
    "F1",
    "Keyboard shortcuts",
    "shortcut-reference",
    "searchbox",
    "command-actions",
  ],
] as const) {
  test(`closing a loading ${title} dialog restores focus without fetching the other mode`, async ({
    page,
  }) => {
    const pending = await holdWorkbenchChunk(page, chunk);
    const unused = await holdWorkbenchChunk(page, other);
    unused.release();
    const trigger = page
      .locator(".app-title-bar")
      .getByRole("button", { name: "Quick actions", exact: true });
    const dialog = page.getByRole("dialog", { name: title });
    try {
      await page.goto("./#/settings");
      await trigger.focus();
      await page.keyboard.press(shortcut);
      await expect.poll(pending.requests).toBe(1);
      await expect(dialog.getByRole("status")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    } finally {
      pending.release();
    }
    await page.keyboard.press(shortcut);
    await expect(dialog.getByRole(role)).toBeFocused();
    expect(unused.requests()).toBe(0);
  });
}

test("late Quick actions content preserves a deliberate move to Close", async ({
  page,
}) => {
  const pending = await holdWorkbenchChunk(page, "command-actions");
  const dialog = page.getByRole("dialog", { name: "Quick actions" });
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  try {
    await page.goto("./#/settings");
    await page
      .locator(".app-title-bar")
      .getByRole("button", { name: "Quick actions", exact: true })
      .click();
    await expect.poll(pending.requests).toBe(1);
    await expect(dialog).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(close).toBeFocused();
  } finally {
    pending.release();
  }
  await expect(dialog.getByRole("combobox")).toBeVisible();
  await expect(close).toBeFocused();
  await close.click();
  await expect(dialog).toBeHidden();
});

test("an unresolved action search cannot replace the current shortcut reference", async ({
  page,
}) => {
  const pending = await holdWorkbenchChunk(page, "command-actions");
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("searchbox");
  try {
    await page.goto("./#/settings");
    await page
      .locator(".app-title-bar")
      .getByRole("button", { name: "Quick actions", exact: true })
      .click();
    await expect.poll(pending.requests).toBe(1);
    await page.keyboard.press("F1");
    await expect(search).toBeFocused();
    await search.fill("enter hex");
    const finished = page.waitForEvent("requestfinished", (request) =>
      request.url().includes("/assets/command-actions-"),
    );
    pending.release();
    await finished;
  } finally {
    pending.release();
  }
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("enter hex");
  await page.keyboard.press("Control+k");
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await input.fill("theme");
  await page.keyboard.press("Control+k");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
});

test("keyboard opens the command palette and restores trigger focus", async ({
  page,
}) => {
  await page.goto("./#/settings");
  const trigger = page
    .locator(".app-title-bar")
    .getByRole("button", { name: "Quick actions", exact: true });
  await trigger.focus();
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox")).toBeFocused();
  const options = dialog.getByRole("option");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("shortcut edits reject conflicts and survive a reload", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await expect(page.getByRole("main")).toBeVisible();
  const quick = page
    .locator(".app-title-bar")
    .getByRole("button", { name: "Quick actions", exact: true });
  const tooltip = page.getByRole("tooltip");
  await expect(quick).toHaveAttribute("aria-keyshortcuts", /^Control\+K$/i);
  await quick.hover();
  await expect(tooltip).toContainText("Ctrl+K");
  await page.mouse.move(640, 400);
  await expect(tooltip).toBeHidden();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const change = help.getByRole("button", {
    name: "Change shortcut for Quick actions",
  });
  await change.click();
  const capture = help.getByRole("textbox", {
    name: "Change shortcut for Quick actions",
  });
  await expect(capture).toBeFocused();
  const save = help.getByRole("button", { name: "Save", exact: true });
  for (const shortcut of [
    "Control+a",
    "Control+c",
    "Control+Shift+v",
    "Control+z",
  ]) {
    await capture.press(shortcut);
    await expect(help.getByRole("status")).toContainText("Text editing");
    await expect(save).toBeDisabled();
  }
  for (const shortcut of ["Control+b", "Shift+F10"]) {
    await capture.press(shortcut);
    await expect(help.getByRole("status")).toContainText("Already used by");
    await expect(save).toBeDisabled();
  }
  await expect(capture).toHaveValue("Shift+F10");
  await capture.press("Control+Shift+y");
  await expect(capture).toHaveValue("Ctrl+Shift+Y");
  await capture.press("Shift+ArrowRight");
  await expect(capture).toHaveValue("", { timeout: 1500 });
  await expect(save).toBeDisabled();
  await expect(help.getByRole("status")).toContainText("Unsupported shortcut");
  await help.getByRole("button", { name: "Use default" }).click();
  await expect(capture).toHaveValue("Ctrl+K");
  await expect(capture).toHaveAttribute("aria-invalid", "false");
  await expect(help.getByRole("status")).toHaveCount(0);
  await expect(save).toBeEnabled();
  await capture.press("Control+Shift+y");
  await save.click();
  await expect(change).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(quick).toHaveAttribute(
    "aria-keyshortcuts",
    /^Control\+Shift\+Y$/i,
  );
  await quick.hover();
  await expect(tooltip).toContainText("Ctrl+Shift+Y");
  await expect(tooltip).not.toContainText("Ctrl+K");
  await page.screenshot({
    path: test.info().outputPath("quick-actions-rebound.png"),
  });
  await page.mouse.move(640, 400);
  await page.keyboard.press("Control+Shift+y");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  await expect(palette.getByRole("combobox")).toBeFocused();
  await page.reload();
  await expect(page.getByRole("main")).toBeVisible();
  await page.keyboard.press("Control+Shift+y");
  await expect(palette.getByRole("combobox")).toBeFocused();
});

test("the title bar advertises Escape only while the rebound fullscreen command is active", async ({
  page,
}, info) => {
  await page.goto("./#/settings");
  const title = page.locator(".app-title-bar");
  const enter = title.getByRole("button", {
    name: "Immersive fullscreen",
    exact: true,
  });
  await expect(enter).toHaveAttribute("aria-keyshortcuts", "F11");
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const name = "Change shortcut for Immersive fullscreen";
  const binding = "Control+Shift+F7";
  await help.getByRole("button", { name }).click();
  await help.getByRole("textbox", { name }).press(binding);
  await help.getByRole("button", { name: "Save", exact: true }).click();
  await expect(help.getByRole("button", { name })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await expect(enter).toHaveAttribute("aria-keyshortcuts", binding);
  await enter.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("Ctrl+Shift+F7");
  await expect(tooltip).not.toContainText(/F11|Esc/);
  await page.screenshot({ path: info.outputPath("fullscreen-rebound.png") });
  await page.mouse.move(640, 400);
  await page.keyboard.press(binding);
  const shell = page.locator(".app-shell");
  await expect(shell).toHaveClass(/app-shell-immersive/);
  await page.mouse.move(640, 1);
  const exit = title.getByRole("button", {
    name: "Exit fullscreen",
    exact: true,
  });
  await expect(exit).toHaveAttribute("aria-keyshortcuts", binding + " Escape");
  await page.keyboard.press("Escape");
  await expect(shell).not.toHaveClass(/app-shell-immersive/);
  await expect(enter).toHaveAttribute("aria-keyshortcuts", binding);
});

test("view shortcuts reserve their keys outside the workbench and persist edits", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await expect(page.getByRole("main")).toBeVisible();
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const change = (name: string) =>
    help.getByRole("button", { name: "Change shortcut for " + name });
  const capture = (name: string) =>
    help.getByRole("textbox", { name: "Change shortcut for " + name });
  const save = help.getByRole("button", { name: "Save", exact: true });
  await page.keyboard.press("F1");
  await change("Next view").click();
  await capture("Next view").press("Shift+F8");
  await expect(help.getByRole("status")).toContainText("Previous view");
  await expect(save).toBeDisabled();
  await capture("Next view").press("Control+Enter");
  await expect(save).toBeDisabled();
  await capture("Next view").press("F7");
  await save.click();
  await expect(change("Next view")).toBeFocused();
  await page.reload();
  await expect(page.getByRole("main")).toBeVisible();
  await page.keyboard.press("F1");
  await change("Quick actions").click();
  await capture("Quick actions").press("F7");
  await expect(help.getByRole("status")).toContainText("Next view");
  await expect(save).toBeDisabled();
  await capture("Quick actions").press("F8");
  await expect(save).toBeEnabled();
});

test("AltGr input does not invoke a custom Ctrl+Alt command", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await expect(page.getByRole("main")).toBeVisible();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const name = "Change shortcut for Quick actions";
  await help.getByRole("button", { name }).click();
  const capture = help.getByRole("textbox", { name });
  await capture.press("Control+Alt+q");
  await expect(capture).toHaveValue("Ctrl+Alt+Q");
  await help.getByRole("button", { name: "Save", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const result = await page.evaluate(() => {
    const event = new KeyboardEvent("keydown", {
      key: "q",
      ctrlKey: true,
      altKey: true,
      modifierAltGraph: true,
      bubbles: true,
      cancelable: true,
    });
    return {
      altGr: event.getModifierState("AltGraph"),
      unconsumed: document.body.dispatchEvent(event),
    };
  });
  expect(result).toEqual({ altGr: true, unconsumed: true });
  await expect(palette).toBeHidden();
  await page.keyboard.press("Control+Alt+q");
  await expect(palette.getByRole("combobox")).toBeFocused();
});

test("shortcut search separates F1 from F10 and F11 and describes the current binding", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await expect(page.getByRole("main")).toBeVisible();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const search = help.getByRole("searchbox");
  const result = help.locator('[aria-live="polite"]');
  await search.fill("F1");
  await expect(help.getByRole("listitem")).toHaveCount(1);
  await expect(result).toHaveText("One match. Keyboard shortcuts, F1");
  await search.press("Enter");
  await expect(search).toBeFocused();
  await search.fill("F10");
  await expect(
    help.getByRole("listitem").filter({ hasText: /(?:Shift\+|⇧)F10/ }),
  ).toContainText("use Up or Down to choose a record");
  await search.fill("F99");
  await expect(result).toHaveText("No matching shortcuts");
  await search.fill("quick");
  const edit = help.getByRole("button", {
    name: "Change shortcut for Quick actions",
  });
  const key = await help
    .getByRole("listitem")
    .filter({ hasText: "Quick actions" })
    .locator("kbd")
    .innerText();
  await search.fill(key === "⌘K" ? "Cmd + K" : "Control + K");
  await expect(result).toHaveText("One match. Quick actions, " + key);
  await search.press("ArrowDown");
  await expect(edit).toBeFocused();
  await expect(edit).toHaveAccessibleDescription(key);
});

test("shortcut search navigates editable matches and only edits one exact result", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await expect(page.getByRole("main")).toBeVisible();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const search = help.getByRole("searchbox");
  const edits = help.getByRole("button", { name: /^Change shortcut for / });
  await expect(search).toBeFocused();
  await search.press("Enter");
  await expect(search).toBeFocused();
  await search.press("ArrowUp");
  await expect(edits.last()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await expect(edits.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(edits.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(search).toBeFocused();
  await search.fill("enter hex");
  await expect(edits).toHaveCount(0);
  await search.press("Enter");
  await expect(search).toBeFocused();
  await search.fill("Next view");
  await expect(edits).toHaveCount(1);
  await search.press("Shift+Enter");
  await search.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(search).toBeFocused();
  await search.press("Enter");
  await expect(
    help.getByRole("textbox", { name: "Change shortcut for Next view" }),
  ).toBeFocused();
  await help.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(edits.first()).toBeFocused();
  await expect(search).toHaveValue("Next view");
});

test("F1 opens keyboard shortcut help from a focused control", async ({
  page,
}) => {
  await page.goto("./#/settings");
  const trigger = page
    .locator(".app-title-bar")
    .getByRole("button", { name: "Quick actions", exact: true });
  await trigger.focus();
  await page.keyboard.press("F1");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const search = dialog.getByRole("searchbox", {
    name: "Search keyboard shortcuts",
  });
  await expect(search).toBeFocused();
  await search.fill("enter hex");
  await expect(dialog.getByText("Send draft", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Send editor in Text, Line or HEX mode"),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
