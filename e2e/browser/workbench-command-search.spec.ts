/// <reference lib="dom" />
import { expect, type Page, test } from "@playwright/test";
import { repeatEnterAfterTab, withComposition } from "./keyboard";
import { rxSource } from "./workbench-stream.fixture";
import { quickActions } from "./quick-actions";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { releaseAfterRowChange } from "./press-choice";
import { fixtureDevice, seedWorkbenchFixture } from "./workbench.fixture";

test.describe("native editing shortcuts", () => {
  // Desktop Chrome advertises Windows even when Chromium uses macOS editing keys.
  if (process.platform === "darwin") {
    test.use({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)" });
  }

  test("legacy quick actions override leaves mixed input comments to the editor", async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      language: "en",
      sidebarCollapsed: true,
      shortcutOverrides: {
        "command-palette": {
          key: "/",
          primary: true,
          alt: false,
          shift: false,
        },
      },
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: "Open Virtual serial" }).click();
    const chord = "ControlOrMeta+Slash";
    const sender = page.getByRole("region", { name: "Send", exact: true });
    const draft = sender.getByRole("textbox", { name: "Send draft" });
    await draft.fill("41");
    await draft.press(chord);
    await expect(draft).toBeFocused();
    const palette = page.getByRole("dialog", { name: "Quick actions" });
    await expect(palette).toBeHidden();
    await sender.getByRole("button", { name: "Mixed input" }).click();
    const mixed = page.getByRole("textbox", { name: "Mixed input" });
    await mixed.fill("41\n42");
    await mixed.press(chord);
    await expect(mixed).toHaveValue("41\n/*42*/");
    await expect(mixed).toBeFocused();
    await mixed.press("Escape");
    await expect(draft).toHaveValue("41");
    await page
      .getByRole("button", { name: "Quick actions", exact: true })
      .first()
      .press(chord);
    await expect(palette.getByRole("combobox")).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test("legacy quick actions override leaves select all in the send draft", async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      language: "en",
      shortcutOverrides: {
        "command-palette": {
          key: "a",
          primary: true,
          alt: false,
          shift: false,
        },
      },
    });
    await page.goto("./#/");
    const open = page.getByRole("button", { name: "Open Virtual serial" });
    await open.click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await draft.fill("not sent");
    const selectAll = "ControlOrMeta+a";
    await draft.press(selectAll);
    await expect(draft).toBeFocused();
    await expect(draft).toHaveJSProperty("selectionStart", 0);
    await expect(draft).toHaveJSProperty("selectionEnd", "not sent".length);
    await draft.press("b");
    await expect(draft).toHaveValue("b");
    await enableAnsiInput(page);
    await page.keyboard.press(selectAll);
    const palette = page.getByRole("dialog", { name: "Quick actions" });
    await expect(palette.getByRole("combobox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(palette).toBeHidden();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await page
      .getByRole("button", { name: "Quick actions", exact: true })
      .first()
      .focus();
    await page.keyboard.press(selectAll);
    await expect(palette.getByRole("combobox")).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
});

async function openAnsiInput(page: Page, multiple = false) {
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    shortcutOverrides: multiple
      ? {
          "next-view": { key: "F7", primary: false, shift: false, alt: false },
          "previous-view": { key: "1", primary: true, shift: true, alt: false },
        }
      : undefined,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  if (multiple) await quickActions(page)("New view");
  return enableAnsiInput(page);
}

async function enableAnsiInput(page: Page) {
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  const terminal = page.getByRole("region", { name: "ANSI terminal" });
  await terminal.getByRole("switch", { name: "Send keyboard input" }).click();
  await expect(terminal.locator(".xterm-helper-textarea")).toBeFocused();
  return terminal;
}

test("byte search needs a fresh press for options, nested filters and closing", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 320 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  await button("Open Virtual serial").click();
  await expect(button("Close session")).toBeEnabled();
  const draft = page.locator("textarea.workbench-draft");
  await draft.fill("KEEP DRAFT");
  await draft.press("Control+Shift+f");
  const query = page.locator("input.workbench-search");
  await expect(query).toBeFocused();
  await query.fill("[");
  const regex = button("Regular expression");
  await repeatEnterAfterTab(page, query, regex);
  await expect(regex).toHaveAttribute("aria-pressed", "false");
  await regex.dispatchEvent("compositionstart");
  await page.keyboard.press("Enter");
  await regex.dispatchEvent("compositionend");
  await expect(regex).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  const status = page.locator('.workbench-stream-search [role="status"]');
  await expect(status).toHaveText("Invalid expression");
  const close = button("Close search");
  await repeatEnterAfterTab(page, query, close);
  await expect(close).toBeFocused();
  await page.keyboard.press("Tab");
  const filters = button("Record filters");
  await expect(filters).toBeFocused();
  await expect(filters).toBeInViewport({ ratio: 1 });
  for (const names of [
    ["Match case", "Whole word", "Regular expression"],
    ["Previous match", "Find next", "Close search", "Record filters"],
  ]) {
    const rows = await Promise.all(
      names.map((name) =>
        button(name).evaluate((el) => el.getBoundingClientRect().top),
      ),
    );
    expect(new Set(rows).size).toBe(1);
  }
  const mode = page.locator(".workbench-stream-search .workbench-choice");
  expect((await mode.boundingBox())?.height).toBe(
    (await query.boundingBox())?.height,
  );
  await page.screenshot({ path: info.outputPath("short-search.png") });
  await page.keyboard.down("Enter");
  const direction = page.getByRole("combobox", {
    name: "Direction",
    exact: true,
  });
  try {
    await expect(direction).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(direction).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(direction).toBeFocused();
  await page.screenshot({ path: info.outputPath("short-filter.png") });
  await page.keyboard.press("Escape");
  await expect(filters).toBeFocused();
  await expect(filters).toBeInViewport({ ratio: 1 });
  await expect(query).toHaveValue("[");
  await page.keyboard.press("Shift+Tab");
  await expect(close).toBeFocused();
  await page.keyboard.down("Enter");
  const trigger = button("Search bytes");
  try {
    await expect(trigger).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(trigger).toBeFocused();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  await expect(query).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(query).toBeFocused();
  await expect(query).toHaveValue("[");
  await expect(status).toHaveText("Invalid expression");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(draft).toHaveValue("KEEP DRAFT");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("pane shortcuts reveal the focused control beside a wrapped search error", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 440, height: 330 });
  await seedWorkbenchFixture(page, {
    language: "en",
    watchSessionChanges: true,
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  const draft = page.locator("textarea.workbench-draft");
  await draft.fill("KEEP DRAFT");
  await draft.press("Control+Shift+f");
  const query = page.locator("input.workbench-search");
  await expect(query).toBeFocused();
  await page
    .getByRole("button", { name: "Regular expression", exact: true })
    .click();
  await query.fill("[");
  const status = page.locator('.workbench-stream-search [role="status"]');
  await expect(status).toHaveText("Invalid expression");
  await expect(query).toHaveAttribute("aria-invalid", "true");
  await expect(query).toHaveAccessibleDescription("Invalid expression");
  await expect(status).toBeInViewport({ ratio: 1 });
  await query.press("F6");
  await expect(draft).toBeFocused();
  await expect(draft).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("zoom-draft.png") });
  await draft.press("Control+Shift+f");
  await expect(query).toBeFocused();
  await expect(query).toBeInViewport({ ratio: 1 });
  await quickActions(page)("Focus send draft", true, "F6");
  await expect(draft).toBeFocused();
  await expect(draft).toBeInViewport({ ratio: 1 });
  await quickActions(page)("Search bytes", true, "Ctrl+Shift+F");
  await expect(query).toBeFocused();
  await expect(query).toBeInViewport({ ratio: 1 });
  await query.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await query.dispatchEvent("keydown", { key: "Escape", repeat: true });
  await expect(query).toBeFocused();
  await expect(status).toHaveText("Invalid expression");
  await expect(query).toHaveAccessibleDescription("Invalid expression");
  await query.fill("valid");
  await expect(query).not.toHaveAttribute("aria-invalid", "true");
  await expect(query).toHaveAccessibleDescription("");
  await query.press("Escape");
  await expect(
    page.getByRole("button", { name: "Search bytes", exact: true }),
  ).toBeFocused();
  const toolbar = page.locator(".workbench-receive-toolbar");
  await toolbar.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(
    toolbar.getByRole("button", { name: "Freeze", exact: true }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(draft).toHaveValue("KEEP DRAFT");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["en", "zh"] as const) {
  test(`byte search limits options and encoding changes to the current mode and direction (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await page.clock.install();
    await page.setViewportSize({ width: zh ? 460 : 990, height: 700 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    const button = (name: string) =>
      page.getByRole("button", { name, exact: true });
    await button(t["workbench.open"] + " Virtual serial").click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    await page.evaluate(
      (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
      {
        ...rxSource(),
        payload: { byteStart: "0", byteEnd: "5", bytesBase64: "SGVsbG8=" },
      },
    );
    const log = page.getByRole("log");
    await expect(log).toContainText("Hello");
    const draft = page.locator("textarea.workbench-draft");
    await draft.fill("KEEP");
    await draft.press("Control+Shift+f");
    const form = page.locator(".workbench-stream-search");
    const query = form.getByRole("textbox");
    const status = form.getByRole("status");
    const options = [
      t["workbench.searchCase"],
      t["workbench.searchWord"],
      t["workbench.searchRegex"],
    ].map(button);
    for (const option of options) await option.press("Space");
    const hex = form.getByRole("radio", {
      name: "HEX " + t["workbench.search"],
      exact: true,
    });
    await hex.check();
    for (const option of options) {
      await expect(option).toBeDisabled();
      expect.soft(await option.getAttribute("aria-pressed")).toBe("false");
      expect.soft(await option.getAttribute("data-variant")).toBe("ghost");
    }
    await query.fill("6C");
    await page.clock.fastForward(250);
    await expect(status).toContainText("1/2");
    await query.press("Enter");
    await expect(status).toContainText("2/2");
    await expect(status).toContainText("@3");
    const choose = async (name: string, value: string) => {
      await page.getByRole("combobox", { name, exact: true }).click();
      await page.getByRole("option", { name: value, exact: true }).click();
      await page.clock.fastForward(250);
    };
    const rx = t["workbench.receiveEncoding"];
    const tx = t["workbench.sendEncoding"];
    await choose(tx, "GBK");
    await expect.soft(status).toContainText("2/2", { timeout: 1000 });
    await expect.soft(status).toContainText("@3", { timeout: 1000 });
    await form.screenshot({ path: info.outputPath(`hex-${language}.png`) });
    const resume = button(t["workbench.resume"]);
    await resume.click();
    await expect(log).toHaveAttribute("data-following", "true");
    await choose(rx, "GBK");
    await choose(tx, "UTF-8");
    await expect
      .soft(log)
      .toHaveAttribute("data-following", "true", { timeout: 1000 });
    await expect.soft(status).toBeEmpty({ timeout: 1000 });
    await form
      .getByRole("radio", {
        name: t["workbench.text"] + " " + t["workbench.search"],
        exact: true,
      })
      .check();
    for (const option of options) {
      await expect(option).toBeEnabled();
      await expect(option).toHaveAttribute("aria-pressed", "true");
      await expect(option).toHaveAttribute("data-variant", "secondary");
    }
    await query.fill("Hello");
    await page.clock.fastForward(250);
    await expect(status).toContainText("1/1");
    await form.screenshot({ path: info.outputPath(`text-${language}.png`) });
    for (const direction of ["RX", "TX"]) {
      await button(t["workbench.searchFilters"]).click();
      await choose(t["workbench.searchDirection"], direction);
      await page.keyboard.press("Escape");
      await expect(resume).toBeEnabled();
      await resume.click();
      await expect(log).toHaveAttribute("data-following", "true");
      if (direction === "RX") await choose(tx, "GBK");
      else await choose(rx, "UTF-8");
      await expect
        .soft(log)
        .toHaveAttribute("data-following", "true", { timeout: 1000 });
    }
    // 当前只查 TX，手选发送编码仍应按新条件执行查找。
    await choose(tx, "UTF-8");
    await expect(log).toHaveAttribute("data-following", "false");
    await expect(draft).toHaveValue("KEEP");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(
    "byte search follows incoming data until the IME commits (" +
      language +
      ")",
    async ({ page }, info) => {
      await page.clock.install();
      const zh = language === "zh";
      await page.setViewportSize({ width: zh ? 440 : 880, height: 610 });
      await seedWorkbenchFixture(page, {
        language,
        theme: zh ? "dark" : "light",
        sidebarCollapsed: true,
      });
      await page.goto("./#/");
      await page
        .getByRole("button", {
          name: (zh ? "打开 " : "Open ") + "Virtual serial",
          exact: true,
        })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBe(1);
      const log = page.getByRole("log");
      const draft = page.locator("textarea.workbench-draft");
      await draft.fill("KEEP");
      await draft.press("Control+Shift+f");
      const query = page.locator("input.workbench-search");
      await expect(query).toBeFocused();
      await withComposition(page, async (compose, commit) => {
        await compose("zhong");
        await expect(query).toHaveValue("zhong");
        await page.clock.fastForward(250);
        const bytes = Buffer.from("温度正常 · 中文记录");
        const sample = {
          kind: "source",
          event: {
            ...rxSource(),
            payload: {
              byteStart: "0",
              byteEnd: String(bytes.length),
              bytesBase64: bytes.toString("base64"),
            },
          },
        };
        await page.evaluate(
          (item) => window.workbenchFixture.emitRaw([item]),
          sample,
        );
        await expect(log).toHaveAttribute("data-following", "true");
        await expect(log).toContainText("中文记录");
        await expect(query).toBeFocused();
        await compose("");
        await expect(query).toHaveValue("");
        await page.clock.fastForward(250);
        await expect(log).toHaveAttribute("data-following", "true");
        await compose("zhong");
        await commit("中");
        await expect(query).toHaveValue("中");
        await page.clock.fastForward(250);
        await expect(log).toHaveAttribute("data-following", "false");
        await expect(
          page.locator('.workbench-stream-search [role="status"]'),
        ).toContainText("1/1");
        await page.screenshot({
          path: info.outputPath("search-commit-" + language + ".png"),
        });
        await expect(query).toBeFocused();
        await expect(draft).toHaveValue("KEEP");
        expect(
          await page.evaluate(() => window.workbenchFixture.sentBytes),
        ).toEqual([]);
      });
    },
  );
}

test("active IME preedit keeps unmarked pane keys and Escape in the editor", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  const draft = page.locator("textarea.workbench-draft");
  await draft.fill("KEEP");
  const query = page.locator("input.workbench-search");
  await draft.dispatchEvent("compositionstart", { data: "" });
  for (const shortcut of ["F4", "Shift+F6", "Control+Shift+f"]) {
    await page.keyboard.press(shortcut);
    await expect(draft).toBeFocused();
    await expect(query).toHaveCount(0);
  }
  await draft.dispatchEvent("compositionend", { data: "" });
  await draft.press("Control+Shift+f");
  await expect(query).toBeFocused();
  await query.dispatchEvent("compositionstart", { data: "" });
  await page.keyboard.press("Escape");
  await expect(query).toBeFocused();
  await page.keyboard.press("F6");
  await expect(query).toBeFocused();
  await query.dispatchEvent("compositionend", { data: "" });
  await query.press("Escape");
  await expect(query).toHaveCount(0);
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("held pane keys stay reserved without taking focus a second time", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  const draft = page.locator("textarea.workbench-draft");
  await draft.fill("KEEP");
  await draft.press("F4");
  const select = page.locator(".workbench-device-select");
  await expect(select).toBeFocused();
  await expect(select).toHaveAttribute("aria-keyshortcuts", "F4");
  await expect(page.getByRole("log", { name: "Receive" })).toHaveAttribute(
    "aria-keyshortcuts",
    "Shift+F6",
  );
  await expect(
    page.getByRole("region", { name: "Receive", exact: true }),
  ).not.toHaveAttribute("aria-keyshortcuts");
  const consumed = await select.evaluate((target) => {
    const event = new KeyboardEvent("keydown", {
      key: "F6",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  });
  expect(consumed).toBe(true);
  await expect(select).toBeFocused();
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP");
});

test("device focus keeps the selected port and waits for an explicit open", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  const select = page.locator(".workbench-device-select");
  const open = page.getByRole("button", { name: "Open Virtual serial" });
  await expect(open).toBeEnabled();
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("keep this draft");
  await draft.press("F4");
  await expect(select).toBeFocused();
  await expect(select).toHaveAttribute("aria-expanded", "false");
  await select.press("Enter");
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  await page.keyboard.press("F4");
  await expect(list).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(select).toBeFocused();
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await quickActions(page)("Focus device selector", true, "F4");
  await expect(select).toBeFocused();
  await expect(select).toHaveAttribute("aria-expanded", "false");
  await expect(open).toBeEnabled();
  await expect(draft).toHaveValue("keep this draft");
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );

  // 按住回车从草稿经 F4 和参数按钮移到连接动作。仅松开后再按才允许开关端口。
  async function holdAcrossDeviceFocus(action: typeof open) {
    await draft.focus();
    await page.keyboard.down("Enter");
    try {
      await page.keyboard.press("F4");
      await expect(select).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      await expect(action).toBeFocused();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
  }
  const opens = () =>
    page.evaluate(() => window.workbenchFixture.connectRequests.length);
  const closes = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          (call) => call.actionId === "session.close",
        ).length,
    );
  await holdAcrossDeviceFocus(open);
  expect(await opens()).toBe(0);
  await page.keyboard.press("Enter");
  const close = page.getByRole("button", {
    name: "Close session",
    exact: true,
  });
  await expect(close).toBeEnabled();
  expect(await opens()).toBe(1);
  await page.evaluate(() => {
    window.workbenchFixture.holdOpenSessionClose = true;
  });
  await holdAcrossDeviceFocus(close);
  expect(await closes()).toBe(0);
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() => !!window.workbenchFixture.finishSessionClose),
    )
    .toBe(true);
  await expect(select).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.finishSessionClose?.());
  await expect(open).toBeEnabled();
  await expect(select).toBeFocused();
  expect(await closes()).toBe(1);
  expect(await opens()).toBe(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("the byte search shortcut leaves ANSI keyboard input without writing and follows rebinding", async ({
  page,
}) => {
  const terminal = await openAnsiInput(page);
  const search = page.getByRole("textbox", {
    name: "Search bytes",
    exact: true,
  });
  const trigger = page.getByRole("button", {
    name: "Search bytes",
    exact: true,
  });
  await expect(trigger).toHaveAttribute("aria-keyshortcuts", "Control+Shift+F");
  await page.keyboard.press("Control+Shift+f");
  await expect(search).toBeFocused();
  await expect(terminal).toBeHidden();
  await search.press("Escape");
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const name = "Change shortcut for Search bytes";
  await help.getByRole("button", { name }).click();
  const capture = help.getByRole("textbox", { name });
  await capture.press("F6");
  await expect(help.getByRole("status")).toContainText(
    "Already used by Focus send draft",
  );
  await capture.press("F7");
  await help.getByRole("button", { name: "Save", exact: true }).click();
  await expect(capture).toBeHidden();
  await page.keyboard.press("F7");
  await expect(search).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(trigger).toHaveAttribute("aria-keyshortcuts", "F7");
  await page.keyboard.press("F7");
  await expect(search).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("pane shortcuts leave live ANSI safely and may be rebound without interfering with dialogs", async ({
  page,
}) => {
  await openAnsiInput(page);
  await page.keyboard.press("F4");
  await expect(page.locator(".workbench-device-select")).toBeFocused();
  await page.locator(".xterm-helper-textarea").focus();
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await expect(receive).toHaveAttribute("aria-keyshortcuts", "Shift+F6");
  await expect(receive.locator('[role="log"]')).not.toHaveAttribute(
    "aria-keyshortcuts",
  );
  await expect(page.locator(".xterm-helper-textarea")).not.toHaveAttribute(
    "aria-keyshortcuts",
    /Shift\+F6/,
  );
  await expect(draft).toHaveAttribute("aria-keyshortcuts", /\bF6\b/);
  await page.keyboard.press("Shift+F6");
  await expect(receive).toBeFocused();
  await page.keyboard.press("F6");
  await expect(draft).toBeFocused();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const name = "Change shortcut for Focus send draft";
  const edit = help.getByRole("button", { name });
  await edit.focus();
  await page.keyboard.press("Shift+F6");
  await expect(edit).toBeFocused();
  await edit.click();
  const capture = help.getByRole("textbox", { name });
  await capture.press("F4");
  await expect(help.getByRole("status")).toContainText(
    "Already used by Focus device selector",
  );
  await capture.press("Shift+F6");
  await expect(help.getByRole("status")).toContainText(
    "Already used by Focus receive log",
  );
  const save = help.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await capture.press("F7");
  await save.click();
  await expect(capture).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveAttribute("aria-keyshortcuts", /\bF7\b/);
  await expect(draft).not.toHaveAttribute("aria-keyshortcuts", /\bF6\b/);
  await expect(draft).toHaveAttribute(
    "aria-keyshortcuts",
    /(Control|Meta)\+Enter/,
  );
  await page.keyboard.press("Shift+F6");
  await expect(receive).toBeFocused();
  await page.keyboard.press("F6");
  await expect(receive).toBeFocused();
  await page.keyboard.press("F7");
  await expect(draft).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("remapped view shortcuts switch from ANSI input without sending or escaping a dialog", async ({
  page,
}) => {
  await openAnsiInput(page, true);
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("F7");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("F8");
  await expect(tabs.first()).toBeFocused();
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await help
    .getByRole("button", { name: "Change shortcut for Next view" })
    .focus();
  await page.keyboard.press("F7");
  await expect(help).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("a shifted digit switches views from ANSI and conflicts with the same recorded shortcut", async ({
  page,
}) => {
  await openAnsiInput(page, true);
  const tabs = page.getByRole("tab");
  await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Control+Shift+Digit1");
  await expect(tabs.first()).toBeFocused();
  await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("F1");
  const help = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  const name = "Change shortcut for Next view";
  await help.getByRole("button", { name }).click();
  const capture = help.getByRole("textbox", { name });
  await capture.press("Control+Shift+Digit1");
  await expect(capture).toHaveValue("Ctrl+Shift+1");
  await expect(help.getByRole("status")).toContainText(
    "Already used by Previous view",
  );
  await expect(
    help.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("Ctrl+K opens a workbench tool from ANSI input without sending keys", async ({
  page,
}) => {
  const terminal = await openAnsiInput(page);
  await page.keyboard.press("F8");
  await page.keyboard.press("Shift+F8");
  await expect(terminal.locator(".xterm-helper-textarea")).toBeFocused();

  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  await expect(search).toBeFocused();
  const name = en["workbench.metrics"];
  await search.fill(name);
  await expect(palette.getByRole("option", { name })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
  const metrics = page.getByRole("dialog", { name, exact: true });
  await expect(metrics).toBeVisible();
  // 焦点可先落在加载占位区，此时快捷操作弹窗还在退场。
  await expect(
    page.locator('[data-slot="dialog-content"][data-state="closed"]'),
  ).toHaveCount(0);
  const runtime = metrics.getByRole("region", { name, exact: true });
  for (const part of [
    en["workbench.sessionMetrics"],
    en["workbench.hostMetrics"],
  ]) {
    await expect(
      runtime.getByRole("region", { name: part, exact: true }),
    ).toHaveAttribute("aria-busy", "false");
  }
  await expect(metrics.locator(":focus")).toHaveCount(1);
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(metrics).toBeHidden();
  await expect(
    page.getByRole("button", { name: en["workbench.tools.more"], exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("控制线入口随会话解锁，未连接时说明原因", async ({ page }) => {
  await seedWorkbenchFixture(page, { language: "zh" });
  await page.goto("./#/");
  const open = page.getByRole("button", { name: "打开 Virtual serial" });
  await expect(open).toBeEnabled();
  const palette = page.getByRole("dialog", { name: "快速操作" });
  const controls = palette.getByRole("option", { name: /控制线与回执/ });
  async function search() {
    await page.keyboard.press("Control+k");
    await palette.getByRole("combobox").fill("控制线与回执");
  }
  await search();
  await expect(controls).toBeDisabled();
  await expect(controls).toContainText("请先打开可控制的设备会话");
  await page.keyboard.press("Escape");
  await open.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await search();
  await expect(controls).toBeEnabled();
  await expect(controls).not.toContainText("请先打开可控制的设备会话");
  await controls.click();
  await expect(
    page.getByRole("dialog", { name: "控制线与回执" }),
  ).toBeVisible();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("searching for workspace export opens the file menu without writing a file", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const menu = page.getByRole("button", { name: "Workspace menu" });
  await expect(menu).toBeEnabled();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  await palette.getByRole("combobox").fill("Export workspace file");
  await expect(
    palette.getByRole("option", { name: "Workspace · Files" }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  const files = page.getByRole("dialog", { name: "Files", exact: true });
  await expect(
    files.getByRole("button", { name: "Export workspace file" }),
  ).toBeVisible();
  await expect(files.locator(":focus")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(files).toBeHidden();
  await expect(
    page.getByRole("button", { name: "Files", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter((call) =>
        call.actionId.startsWith("workspace.export"),
      ),
    ),
  ).toEqual([]);
});

test("quick actions focus Open without connecting until the next Enter", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  const open = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await expect(open).toBeEnabled();
  const command = quickActions(page);
  const name = "Focus: Open Virtual serial";
  const opens = () => page.evaluate(() => window.workbenchFixture.connectCalls);
  await command(name);
  await expect(open).toBeFocused();
  expect(await opens()).toEqual([]);

  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  await command(name, false);
  expect(await opens()).toEqual(["device"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("quick actions require reselection after the same port changes identity", async ({
  page,
}, info) => {
  const board = {
    ...fixtureDevice,
    fingerprint: {
      transport: "serial",
      evidence: "serialNumber",
      serialNumber: "ORIGINAL",
    } as const,
  };
  await seedWorkbenchFixture(page, {
    device: board,
    watchDeviceDirectory: true,
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const open = page.getByRole("button", {
    name: "Open Virtual serial",
    exact: true,
  });
  await expect(open).toBeEnabled();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  const name = "Focus: Open Virtual serial";
  await search.fill(name);
  const command = palette.getByRole("option", { name, exact: true });
  await expect(command).toHaveAttribute("aria-selected", "true");
  const publish = (value: typeof fixtureDevice) =>
    page.evaluate(
      (device) => window.workbenchFixture.publishDeviceDirectory([device]),
      value,
    );
  expect(await publish({ ...board, description: "New description" })).toBe(1);
  await expect(command).toHaveAttribute("aria-selected", "true");
  expect(
    await publish({
      ...board,
      fingerprint: { ...board.fingerprint, serialNumber: "REPLACEMENT" },
    }),
  ).toBe(1);
  await expect(search).toHaveAccessibleDescription(
    en["commands.selectionChanged"],
  );
  await palette.screenshot({ path: info.outputPath("quick-port-change.png") });
  await search.press("Enter");
  await expect(palette).toBeVisible();
  await expect(search).toBeFocused();
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(palette).toBeHidden();
  await expect(open).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function openViewCommands(
  page: Page,
  secondDevice?: typeof fixtureDevice,
) {
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    secondDevice,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const tabs = page.getByRole("tab");
  await expect(tabs).toHaveCount(1);
  return { tabs, command: quickActions(page) };
}

test("quick actions create and close the selected view while preserving the original draft", async ({
  page,
}) => {
  const { tabs, command } = await openViewCommands(page);
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await command("Next view", false);
  await draft.fill("keep this draft");
  await command("New view");
  await expect(tabs).toHaveCount(2);
  await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(draft).toHaveValue("");
  await draft.fill("second draft");
  await draft.press("F8");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("second draft");
  await command("Next view", true, "F8");
  await expect(tabs.first()).toBeFocused();
  await expect(draft).toHaveValue("keep this draft");
  await command("Previous view", true, "Shift+F8");
  await expect(tabs.nth(1)).toBeFocused();
  await expect(draft).toHaveValue("second draft");
  await command("Close view");
  await expect(tabs).toHaveCount(1);
  await expect(tabs).toHaveAttribute("aria-selected", "true");
  await expect(draft).toHaveValue("keep this draft");
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  expect(
    await page.evaluate(() => {
      const { connectCalls, invocations, sentBytes } = window.workbenchFixture;
      return {
        connectCalls,
        closes: invocations.filter(
          ({ actionId }) => actionId === "session.close",
        ),
        sentBytes,
      };
    }),
  ).toEqual({ connectCalls: ["device"], closes: [], sentBytes: [] });
});

test("quick actions save both views and close views without closing the serial session", async ({
  page,
}) => {
  const { tabs, command } = await openViewCommands(page);
  await command("Close other views", false);
  await page
    .getByRole("button", { name: "New view", exact: true })
    .press("Enter");
  await expect(tabs).toHaveCount(2);
  await command("Save current layout");
  const savedViews = () =>
    page.evaluate(() =>
      window.workbenchFixture.workspaceWrites.map(({ views }) => views.length),
    );
  await expect.poll(savedViews).toEqual([2]);
  await expect(
    page.getByRole("button", { name: "Save current layout", exact: true }),
  ).toBeEnabled();
  const selected = page.getByRole("tab", { selected: true });
  // 首尾与重名编号分段绘制，innerText 会在段间插入换行。按完整标签核对目标。
  const selectedName = "Virtual serial (2)";
  await expect(selected).toHaveAccessibleName(selectedName);
  await expect(selected).toHaveText(selectedName);
  await command("Close other views");
  await expect(tabs).toHaveCount(1);
  await expect(selected).toHaveAccessibleName(selectedName);
  await expect(selected).toHaveText(selectedName);
  await command("Close all views");
  await expect(tabs).toHaveCount(0);
  await command("Close all views", false);
  const opens = () => page.evaluate(() => window.workbenchFixture.connectCalls);
  expect(await opens()).toEqual(["device"]);
  // Explicit Open asks the Host for access again. The fixture returns the same session.
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect(tabs).toHaveCount(1);
  expect(await opens()).toEqual(["device", "device"]);
  await expect(
    page.getByRole("button", { name: "Close session", exact: true }),
  ).toBeEnabled();
  expect(await savedViews()).toEqual([2]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "session.close",
      ),
    ),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const action of [
  "New view",
  "Close view",
  "Close other views",
  "Close all views",
]) {
  test(`quick action ${action} returns keyboard focus to the visible workspace`, async ({
    page,
  }) => {
    const { tabs, command } = await openViewCommands(page);
    if (action !== "New view") {
      await page.getByRole("button", { name: "New view", exact: true }).click();
      await expect(tabs).toHaveCount(2);
    }
    await page
      .getByRole("textbox", { name: "Send draft", exact: true })
      .focus();
    await command(action);
    await expect(tabs).toHaveCount(
      action === "New view" ? 2 : action === "Close all views" ? 0 : 1,
    );
    if (action === "Close all views")
      await expect(
        page.getByRole("combobox", { name: "Choose device" }),
      ).toBeFocused();
    else await expect(page.getByRole("tab", { selected: true })).toBeFocused();
    if (action === "Close view") {
      await page
        .getByRole("textbox", { name: "Send draft", exact: true })
        .focus();
      await command("Close view");
      await expect(tabs).toHaveCount(0);
      await expect(
        page.getByRole("combobox", { name: "Choose device" }),
      ).toBeFocused();
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

async function openViewsWithPendingConnection(page: Page) {
  const { tabs, command } = await openViewCommands(page, {
    ...fixtureDevice,
    deviceId: "peer-device",
    systemName: "Peer serial",
  });
  await command("New view");
  await expect(tabs).toHaveCount(2);
  const gate = await page.evaluateHandle(() => {
    const native = Reflect.get(window, "__TAURI_INTERNALS__") as {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
    };
    const invoke = native.invoke.bind(native);
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => {
      release = resolve;
    });
    native.invoke = async (command, args) => {
      const result = await invoke(command, args);
      if (command === "host_connect_device" && args?.deviceId === "peer-device")
        await waiting;
      return result;
    };
    return { release };
  });
  await page.getByRole("combobox", { name: "Choose device" }).click();
  await page.getByRole("option", { name: "Peer serial" }).click();
  await page.getByRole("button", { name: "Open Peer serial" }).press("Enter");
  const opens = () => page.evaluate(() => window.workbenchFixture.connectCalls);
  await expect.poll(opens).toEqual([fixtureDevice.deviceId, "peer-device"]);
  return { tabs, gate, opens };
}

test("quick actions do not close other views after a late connection switches the selected view", async ({
  page,
}, info) => {
  const { tabs, gate, opens } = await openViewsWithPendingConnection(page);
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  const close = palette.getByRole("option", {
    name: "Close other views",
    exact: true,
  });
  await search.fill("Close other views");
  await expect(close).toHaveAttribute("aria-selected", "true");
  await close.hover();
  await page.mouse.down();
  try {
    await gate.evaluate(({ release }) => release());
    await expect(page.getByRole("tab", { includeHidden: true })).toHaveCount(3);
    await expect(search).toHaveAccessibleDescription(
      en["commands.selectionChanged"],
    );
  } finally {
    await page.mouse.up();
  }
  await expect(page.getByRole("tab", { includeHidden: true })).toHaveCount(3);
  await expect(close).toBeVisible();
  await expect(search).toHaveAccessibleDescription(
    en["commands.selectionChanged"],
  );
  await palette.screenshot({ path: info.outputPath("quick-view-change.png") });
  await search.press("Enter");
  await expect(palette).toBeVisible();
  await expect(search).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("tab", { name: "Peer serial", selected: true }),
  ).toBeVisible();
  await expect(tabs).toHaveCount(3);
  expect(await opens()).toEqual([fixtureDevice.deviceId, "peer-device"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("workspace menu dismisses a focused close action when a late connection switches views", async ({
  page,
}) => {
  const { tabs, gate, opens } = await openViewsWithPendingConnection(page);
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  const other = page.getByRole("menuitem", { name: "Close other views" });
  async function focusOther() {
    await expect(other).toBeVisible();
    await page.keyboard.press("End");
    await expect(
      page.getByRole("menuitem", { name: "Close all views" }),
    ).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(other).toBeFocused();
  }
  await menu.press("ArrowDown");
  await focusOther();
  await gate.evaluate(({ release }) => release());
  const peer = page.getByRole("tab", { name: "Peer serial", selected: true });
  await expect(other).toBeHidden();
  await expect(peer).toBeVisible();
  await expect(menu).toBeFocused();
  await expect(tabs).toHaveCount(3);

  await page.keyboard.down("Enter");
  try {
    await focusOther();
    await page.keyboard.down("Enter");
    await expect(other).toBeFocused();
  } finally {
    await page.keyboard.up("Enter");
  }
  await page.keyboard.press("Enter");
  await expect(tabs).toHaveCount(1);
  await expect(peer).toBeFocused();
  expect(await opens()).toEqual([fixtureDevice.deviceId, "peer-device"]);
  expect(
    await page.evaluate(() => {
      const { invocations, sentBytes } = window.workbenchFixture;
      return {
        closes: invocations.filter(
          ({ actionId }) => actionId === "session.close",
        ),
        sentBytes,
      };
    }),
  ).toEqual({ closes: [], sentBytes: [] });
});

test("workspace menu view buttons ignore held Enter after tabbing from the selected view", async ({
  page,
}) => {
  const { tabs } = await openViewCommands(page);
  const selected = page.getByRole("tab", { selected: true });
  const add = page.getByRole("button", { name: "New view", exact: true });
  const close = page.getByRole("button", { name: "Close view", exact: true });
  await repeatEnterAfterTab(page, selected, add);
  await expect(tabs).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(tabs).toHaveCount(2);
  await repeatEnterAfterTab(page, selected, close);
  await expect(tabs).toHaveCount(2);
  await page.keyboard.press("Enter");
  await expect(tabs).toHaveCount(1);
  await expect(tabs).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual([fixtureDevice.deviceId]);
});

for (const change of ["wheel", "resize"] as const) {
  test(`workspace menu never closes a different view on release after ${change}`, async ({
    page,
  }, info) => {
    const width = 840;
    const height = 540;
    await page.setViewportSize({ width, height });
    const { tabs, command } = await openViewCommands(page);
    const draft = page.getByRole("textbox", {
      name: "Send draft",
      exact: true,
    });
    await draft.fill("FIRST");
    await command("New view");
    await draft.fill("SECOND");
    const trigger = page.getByRole("button", {
      name: "Workspace menu",
      exact: true,
    });
    const other = page.getByRole("menuitem", {
      name: "Close other views",
      exact: true,
    });
    const all = page.getByRole("menuitem", {
      name: "Close all views",
      exact: true,
    });
    await trigger.press("ArrowDown");
    await page.keyboard.press("End");
    await expect(all).toBeFocused();
    await expect(all).toBeInViewport({ ratio: 1 });
    if (change === "wheel")
      await other.evaluate((el) => el.scrollIntoView({ block: "end" }));
    const [pressed, released] =
      change === "wheel" ? [other, all] : [all, other];
    await releaseAfterRowChange(pressed, released, async (rowHeight) => {
      if (change === "wheel") await page.mouse.wheel(0, 300);
      else
        await page.setViewportSize({
          width,
          height: height + Math.round(rowHeight),
        });
    });
    await page.screenshot({
      path: info.outputPath("release-" + change + ".png"),
    });
    await expect(page.getByRole("tab", { includeHidden: true })).toHaveCount(2);
    await expect(all).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(draft).toHaveValue("SECOND");
    await tabs.first().click();
    await expect(draft).toHaveValue("FIRST");
    if (change === "wheel") {
      await trigger.click();
      await other.click();
    } else {
      await trigger.hover();
      await page.mouse.down();
      try {
        await other.hover();
      } finally {
        await page.mouse.up();
      }
    }
    await expect(tabs).toHaveCount(1);
    await expect(draft).toHaveValue("FIRST");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("workspace menu returns keyboard focus after closing other views and all views", async ({
  page,
}) => {
  const { tabs, command } = await openViewCommands(page);
  await command("New view");
  await expect(tabs.nth(1)).toBeFocused();
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  for (const name of ["Close other views", "Close all views"]) {
    await menu.press("Enter");
    await page.getByRole("menuitem", { name, exact: true }).press("Enter");
    if (name === "Close other views") await expect(tabs).toBeFocused();
    else
      await expect(
        page.getByRole("combobox", { name: "Choose device" }),
      ).toBeFocused();
  }
});
