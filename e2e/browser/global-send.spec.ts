import { expect, test, type Page } from "@playwright/test";
import type { RpcRequest } from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import type { GlobalSendEvent } from "../../src/lib/generated/bindings";
import { seedWorkbenchFixture } from "./workbench.fixture";

declare global {
  interface Window {
    globalSendProbe: {
      enabled: boolean;
      revision: number;
      allowed: boolean;
      publishedTargets: number;
      settingsUnavailable: boolean;
      settingsOpened: number;
      delayNextChange?: boolean;
      finishChange?: () => void;
      press(revision: number): void;
      changeSystemBinding(trigger: string | null): void;
    };
  }
}

for (const [language, t, platform, modifier, key] of [
  ["en", en, "Windows NT 10.0", "Control", "Ctrl+/"],
  ["zh", zhCN, "Macintosh; Intel Mac OS X 10_15_7", "Meta", "⌘/"],
] as const) {
  test.describe(`mixed input shortcut on ${platform}`, () => {
    test.use({ userAgent: `Mozilla/5.0 (${platform})` });
    test("F1 rejects the comment shortcut for quick actions and global send", async ({
      page,
    }) => {
      await seedWorkbenchFixture(page, { language });
      await page.goto("./#/");
      await expect(page.locator("textarea.workbench-draft")).toBeEditable();
      await page.keyboard.press("F1");
      const help = page.getByRole("dialog", { name: t["commands.shortcuts"] });
      const label = t["commands.shortcutComment"];
      const row = help.getByRole("listitem").filter({ hasText: label });
      const search = help.getByRole("searchbox");
      await search.fill(key);
      await expect(help.getByRole("listitem")).toHaveCount(1);
      await expect(row.locator("kbd")).toHaveText(key);
      await expect(row.getByRole("button")).toHaveCount(0);
      await row.screenshot({
        path: test.info().outputPath("mixed-shortcut.png"),
      });
      await search.clear();
      const save = help.getByRole("button", {
        name: t["common.save"],
        exact: true,
      });
      for (const command of [t["commands.open"], t["commands.globalSend"]]) {
        const name = t["commands.shortcutChange"].replace("{name}", command);
        await help.getByRole("button", { name, exact: true }).click();
        const capture = help.getByRole("textbox", { name, exact: true });
        await capture.press(modifier + "+Slash");
        await expect(capture).toHaveValue(key);
        await expect(help.getByRole("status")).toContainText(label);
        await expect(save).toBeDisabled();
        await capture.press(modifier + "+Shift+Slash");
        await expect(save).toBeEnabled();
        await help.getByRole("button", { name: t["common.cancel"] }).click();
      }
    });
  });
}

async function openGlobalSend(page: Page) {
  await page.setViewportSize({ width: 1240, height: 680 });
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    manualSendReceipts: true,
    replay: {
      session: {
        ...session("global-send-replay"),
        deviceId: "explicit-replay-layout",
        readOnly: true,
      },
      files: {},
      page: {
        records: [],
        readerGeneration: "1",
        nextRecord: "0",
        atEnd: true,
      },
    },
    secondDevice: {
      deviceId: "peer-device",
      hostId: "workbench-gui-host",
      systemName: "Peer serial",
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  await page.evaluate(() => {
    const native = Reflect.get(window, "__TAURI_INTERNALS__") as {
      invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
    };
    const invoke = native.invoke.bind(native);
    const probe: Window["globalSendProbe"] = {
      enabled: false,
      revision: 0,
      allowed: true,
      publishedTargets: 0,
      settingsUnavailable: false,
      settingsOpened: 0,
      press: (_revision: number) => {},
      changeSystemBinding: (_trigger: string | null) => {},
    };
    window.globalSendProbe = probe;
    let activeRegistration: unknown;
    let bound = false;
    native.invoke = async (command, args = {}) => {
      if (command === "configure_global_send") {
        const binding = args.binding as { key: string } | null;
        if (probe.delayNextChange) {
          probe.delayNextChange = false;
          await new Promise<void>((resolve) => {
            probe.finishChange = resolve;
          });
          delete probe.finishChange;
        }
        if (binding?.key === "F10")
          throw { code: "CONFLICT", message: "Occupied", retryable: false };
        activeRegistration = binding ? args.registration : undefined;
        bound = !!binding;
        const channel = args.events as {
          onmessage: (value: GlobalSendEvent) => void;
        };
        probe.press = (revision) =>
          channel.onmessage({ kind: "press", revision });
        probe.changeSystemBinding = (trigger) => {
          bound = trigger !== null;
          probe.enabled = false;
          channel.onmessage({ kind: "binding", trigger });
        };
        probe.revision = 0;
        probe.enabled = false;
        const key = binding?.key;
        return {
          trigger: key === "F8" || key === "F7" ? `Alt+${key}` : null,
          canConfigure: key === "F8",
        };
      }
      if (command === "open_global_send_settings") {
        if (
          probe.settingsUnavailable ||
          args.registration !== activeRegistration
        )
          throw {
            code: "WINDOW_ERROR",
            message: "Settings unavailable",
            retryable: false,
          };
        probe.settingsOpened++;
        return null;
      }
      if (command === "set_global_send_target") {
        const revision = Number(args.revision);
        if (
          args.registration !== activeRegistration ||
          revision <= probe.revision
        )
          return null;
        probe.revision = revision;
        probe.enabled = bound && args.enabled === true;
        if (probe.enabled) probe.publishedTargets++;
        return null;
      }
      const request = args.request as RpcRequest | undefined;
      const response = await invoke(command, args);
      if (
        !probe.allowed &&
        request?.method === "action.query" &&
        request.params.actionId === "action.check" &&
        Reflect.get(request.params.params, "actionId") === "session.tx"
      ) {
        return {
          ok: true,
          result: {
            kind: "action_check",
            value: {
              actionId: "session.tx",
              target: request.params.target,
              allowed: false,
            },
          },
        };
      }
      return response;
    };
  });
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const selectedTab = (name: string) =>
    page.getByRole("tab", { name, selected: true, exact: true });
  await expect(selectedTab("Virtual serial")).toBeVisible();
  const draft = page.getByRole("textbox", { name: "Send draft" });
  await draft.fill("AT");
  await expect(draft).toHaveValue("AT");
  await page.keyboard.press("F1");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await dialog.getByRole("searchbox").fill("global send");
  const row = dialog
    .getByRole("listitem")
    .filter({ hasText: "Global send shortcut" });
  const change = row.getByRole("button", { name: /Change shortcut/ });
  const capture = dialog.getByRole("textbox", { name: /Change shortcut/ });
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  const enabled = () => page.evaluate(() => window.globalSendProbe.enabled);
  const revision = () => page.evaluate(() => window.globalSendProbe.revision);
  const press = (value: number) =>
    page.evaluate((value) => window.globalSendProbe.press(value), value);
  // 授权续检可能临时撤下目标。和系统按键一样，在同一时刻取可用版本并投递一次。
  const pressLive = async () => {
    const sent = await page.waitForFunction(() => {
      const probe = window.globalSendProbe;
      if (!probe.enabled) return 0;
      const revision = probe.revision;
      probe.press(revision);
      return revision;
    });
    return sent.jsonValue();
  };
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  return {
    draft,
    dialog,
    row,
    change,
    capture,
    save,
    selectedTab,
    enabled,
    revision,
    press,
    pressLive,
    writes,
  };
}

async function enableGlobalSend(page: Page) {
  const session = await openGlobalSend(page);
  await session.change.click();
  await session.capture.press("Control+Shift+F8");
  await session.save.click();
  await expect(session.row.getByText("Alt+F8", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(session.enabled).toBe(true);
  return session;
}

test("restoring a collapsed sender keeps the selected bytes and rejects old global presses", async ({
  page,
}, info) => {
  const { draft, enabled, revision, press, pressLive, writes } =
    await enableGlobalSend(page);
  await draft.focus();
  await draft.press("ControlOrMeta+a");
  const before = await revision();
  const layout = page.getByRole("button", { name: "Send panel layout" });
  await layout.press("Enter");
  const collapse = page.getByRole("menuitem", { name: "Collapse send panel" });
  await collapse.press("Enter");
  const restore = page.getByRole("button", { name: "Expand send panel" });
  await expect(restore).toBeFocused();
  await expect(draft).toBeHidden();
  await expect.poll(enabled).toBe(false);
  const during = await revision();
  await press(before);
  await press(during);
  expect(await writes()).toEqual([]);
  await page.keyboard.down("Space");
  try {
    await page.keyboard.press("F6");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveJSProperty("selectionStart", 0);
    await expect(draft).toHaveJSProperty("selectionEnd", 2);
    await page.keyboard.down("Space");
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(draft).toHaveValue("AT");
  await expect(draft).toHaveJSProperty("selectionEnd", 2);
  await expect.poll(enabled).toBe(true);
  await expect.poll(revision).toBeGreaterThan(during);
  await press(before);
  await press(during);
  expect(await writes()).toEqual([]);
  await page.screenshot({ path: info.outputPath("restored-send-target.png") });
  await pressLive();
  await expect.poll(writes).toEqual(["QVQ="]);
});

test("identical drafts in two live views keep independent selections and global send targets", async ({
  page,
}, info) => {
  const { draft, enabled, revision, press, pressLive, writes } =
    await enableGlobalSend(page);
  const tabs = page.getByRole("tablist", { name: "Sessions" }).getByRole("tab");
  await draft.press("End");
  await draft.press("Shift+ArrowLeft");
  const first = await revision();
  await page.getByRole("button", { name: "New view", exact: true }).click();
  await expect(tabs).toHaveCount(2);
  await draft.fill("AT");
  await draft.press("Home");
  await expect.poll(enabled).toBe(true);
  const second = await revision();
  expect(second).toBeGreaterThan(first);
  await press(first);
  expect(await writes()).toEqual([]);
  const returnTo = async (index: number) => {
    await tabs.nth(index).click();
    await expect(tabs.nth(index)).toHaveAttribute("aria-selected", "true");
    await expect(draft).not.toBeFocused();
    await page.keyboard.press("F6");
    await expect(draft).toBeFocused();
    await expect(draft).toHaveValue("AT");
  };
  await returnTo(0);
  await expect(draft).toHaveJSProperty("selectionStart", 1);
  await expect(draft).toHaveJSProperty("selectionEnd", 2);
  await expect(draft).toHaveJSProperty("selectionDirection", "backward");
  await page.screenshot({ path: info.outputPath("first-view-selection.png") });
  await expect.poll(enabled).toBe(true);
  await press(second);
  expect(await writes()).toEqual([]);
  await page.keyboard.type("B");
  await expect(draft).toHaveValue("AB");
  await returnTo(1);
  await expect(draft).toHaveJSProperty("selectionStart", 0);
  await expect(draft).toHaveJSProperty("selectionEnd", 0);
  await page.keyboard.type("C");
  await expect(draft).toHaveValue("CAT");
  await press(first);
  await press(second);
  expect(await writes()).toEqual([]);
  await pressLive();
  await expect.poll(writes).toEqual(["Q0FU"]);
  await tabs.first().click();
  await expect(draft).toHaveValue("AB");
});

test("global send pauses during composition outside the send draft", async ({
  page,
}) => {
  const { draft, enabled, revision, press, pressLive, writes } =
    await enableGlobalSend(page);
  await page
    .getByRole("region", { name: "Receive", exact: true })
    .getByRole("button", { name: "Display options" })
    .click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  await page.locator(".workbench-ansi-search summary").click();
  const search = page.getByRole("textbox", { name: "Search ANSI screen" });
  await search.focus();
  await expect.poll(enabled).toBe(true);
  const previous = await search.evaluate((input) => {
    const probe = window.globalSendProbe;
    const before = probe.revision;
    input.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    probe.press(before);
    return before;
  });
  await search.dispatchEvent("blur");
  await expect(search).toBeFocused();
  expect(await writes()).toEqual([]);
  expect(await enabled()).toBe(false);
  const during = await revision();
  await search.dispatchEvent("compositionend");
  await expect.poll(enabled).toBe(true);
  await press(previous);
  await press(during);
  await expect(draft).toHaveValue("AT");
  expect(await writes()).toEqual([]);
  await pressLive();
  await expect.poll(writes).toEqual(["QVQ="]);
});

test("system rebind cancels global send while preparing mapped bytes", async ({
  page,
}) => {
  const { draft, enabled, pressLive, writes } = await enableGlobalSend(page);
  await draft.fill("new");
  const menu = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await menu.press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Character remapping", exact: true })
    .click();
  const mapping = page.getByRole("dialog", {
    name: "Character remapping",
    exact: true,
  });
  await mapping
    .getByRole("radio", { name: "Send preview", exact: true })
    .click();
  await mapping
    .getByRole("combobox", { name: "Letter case", exact: true })
    .click();
  await page.getByRole("option", { name: "Uppercase", exact: true }).click();
  await mapping
    .getByRole("button", { name: "Apply to send", exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(mapping).toBeHidden();
  await expect.poll(enabled).toBe(true);
  await page.evaluate(() => {
    const probe = window.globalSendProbe;
    if (!probe.enabled) throw new Error("No active global send target");
    probe.press(probe.revision);
    probe.changeSystemBinding("Ctrl+Alt+F8");
  });
  await expect.poll(enabled).toBe(true);
  await expect(
    page.getByRole("button", { name: "Send", exact: true }),
  ).toBeEnabled();
  expect(await writes()).toEqual([]);
  await pressLive();
  await expect.poll(writes).toEqual(["TkVX"]);
});

test("desktop global send keeps the registered key on conflict and follows authorized live targets", async ({
  page,
}, info) => {
  const {
    draft,
    dialog,
    row,
    change,
    capture,
    save,
    selectedTab,
    enabled,
    revision,
    press,
    pressLive,
    writes,
  } = await openGlobalSend(page);
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  await change.click();
  await expect(capture).toBeFocused();
  for (const [shortcut, label] of [
    ["Control+Enter", "Ctrl+Enter"],
    ["Control+a", "Ctrl+A"],
    ["Control+c", "Ctrl+C"],
    ["Control+v", "Ctrl+V"],
    ["Control+x", "Ctrl+X"],
    ["Control+z", "Ctrl+Z"],
    ["Control+y", "Ctrl+Y"],
    ["Control+Shift+z", "Ctrl+Shift+Z"],
    ["Control+Shift+v", "Ctrl+Shift+V"],
    ["Shift+F10", "Shift+F10"],
  ] as const) {
    await capture.press(shortcut);
    await expect(capture).toHaveValue(label);
    await expect(dialog.getByRole("status")).toContainText("Already used by");
    await expect(save).toBeDisabled();
  }
  await capture.press("Control+Shift+F9");
  await save.click();
  await expect(change).toBeFocused();
  await expect(row.getByText("Ctrl+Shift+F9", { exact: true })).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("global-send-wide.png") });
  await page.setViewportSize({ width: 420, height: 620 });
  await change.click();
  await capture.press("Control+Shift+F10");
  await expect(save).toBeEnabled();
  await capture.press("Control");
  await expect(capture).toHaveValue("Ctrl+Shift+F10");
  await capture.press("a");
  await expect(capture).toHaveValue("", { timeout: 1500 });
  await expect(save).toBeDisabled();
  await expect(capture).toHaveAccessibleDescription(/Unsupported shortcut/);
  await expect(row.getByText("Ctrl+Shift+F9", { exact: true })).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("invalid-global-shortcut.png"),
  });
  await capture.press("Control+Shift+F10");
  await save.click();
  await expect(dialog.getByRole("status")).toContainText(
    "Try another combination",
  );
  await expect(capture).toHaveValue("Ctrl+Shift+F10");
  await expect(row.getByText("Ctrl+Shift+F9", { exact: true })).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("global-send-narrow-conflict.png"),
  });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(change).toBeFocused();
  await page.keyboard.press("Escape");

  await expect.poll(enabled).toBe(true);
  async function closeDuringRegistration(shortcut: string) {
    await page.evaluate(() => {
      window.globalSendProbe.delayNextChange = true;
    });
    await page.keyboard.press("F1");
    await change.click();
    await capture.press(shortcut);
    await save.click();
    await expect
      .poll(() => page.evaluate(() => !!window.globalSendProbe.finishChange))
      .toBe(true);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(await enabled()).toBe(false);
  }
  await closeDuringRegistration("Control+Shift+F10");
  const pendingRevision = await revision();
  await press(pendingRevision);
  await page.keyboard.press("F1");
  await expect(change).toBeDisabled();
  await expect(
    dialog.getByRole("button", { name: "Change shortcut for Quick actions" }),
  ).toBeDisabled();
  await expect(row).toContainText("Waiting for the system");
  expect(await writes()).toEqual([]);
  await page.evaluate(() => window.globalSendProbe.finishChange?.());
  await expect(change).toBeEnabled();
  await expect(page.getByText(/Try another combination/)).toBeVisible();
  await expect(row).toContainText("Ctrl+Shift+F9");
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(enabled).toBe(true);
  await press(pendingRevision);
  // 原生热键独立于输入框的 keydown。即使正文未变，开始选词也须立即撤销旧目标。
  await draft.focus();
  await expect.poll(enabled).toBe(true);
  const beforeComposition = await draft.evaluate((element) => {
    const probe = window.globalSendProbe;
    const previous = probe.revision;
    element.dispatchEvent(
      new CompositionEvent("compositionstart", { bubbles: true }),
    );
    probe.press(previous);
    return previous;
  });
  await expect.poll(enabled).toBe(false);
  expect(await writes()).toEqual([]);
  await draft.fill("AT+pin");
  await expect(draft).toHaveValue("AT+pin");
  // 模拟应用失焦，文档内焦点仍在草稿。不得把切窗当成选词完成。
  await draft.dispatchEvent("focusout");
  await expect(draft).toBeFocused();
  await expect.poll(enabled).toBe(false);
  const composing = await revision();
  await press(composing);
  await draft.fill("AT");
  await draft.dispatchEvent("compositionend");
  await expect.poll(enabled).toBe(true);
  await expect.poll(revision).toBeGreaterThan(composing);
  await press(beforeComposition);
  await press(composing);
  await draft.dispatchEvent("compositionstart");
  await expect.poll(enabled).toBe(false);
  const interrupted = await revision();
  await draft.blur();
  await expect.poll(enabled).toBe(true);
  await press(interrupted);
  expect(await writes()).toEqual([]);
  const firstTarget = await pressLive();
  await expect.poll(writes).toEqual(["QVQ="]);

  await closeDuringRegistration("Control+Shift+F6");
  await page.evaluate(() => {
    window.location.hash = "#/settings";
  });
  await expect(page.locator("#settings-language")).toBeVisible();
  const beforeReply = await revision();
  await page.evaluate(() => window.globalSendProbe.finishChange?.());
  await expect.poll(revision).toBeGreaterThan(beforeReply);
  await page.keyboard.press("F1");
  await expect(row).toContainText("Ctrl+Shift+F6");
  await expect(change).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect.poll(enabled).toBe(false);
  await press(firstTarget);
  await press(await revision());
  expect(await writes()).toEqual(["QVQ="]);
  // 调试页共用工作区，隐藏的发送框不能沿用上一页的全局热键目标。
  for (const [route, kind] of [
    ["/terminal", "terminal"],
    ["/modbus/master", "master"],
    ["/modbus/slave", "slave"],
  ] as const) {
    await page.evaluate((path) => {
      window.location.hash = "#" + path;
    }, route);
    await expect(page.locator(".workbench")).toHaveAttribute(
      "data-workspace-page",
      kind,
    );
    await expect(draft).toBeHidden();
    await expect.poll(enabled).toBe(false);
    await press(firstTarget);
    await press(await revision());
    expect(await writes()).toEqual(["QVQ="]);
  }
  await page.evaluate(() => {
    window.location.hash = "#/";
  });
  await expect(draft).toHaveValue("AT");
  await expect.poll(enabled).toBe(true);
  await expect.poll(revision).toBeGreaterThan(firstTarget);

  const beforeEmptyDraft = await revision();
  await draft.clear();
  await expect.poll(enabled).toBe(false);
  await press(beforeEmptyDraft);
  await press(await revision());
  expect(await writes()).toEqual(["QVQ="]);
  await draft.fill("AT");
  await expect.poll(enabled).toBe(true);

  const beforeReplay = await revision();
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const activity = page.getByRole("dialog", { name: "Activity", exact: true });
  await activity
    .getByRole("button", {
      name: "Locate fixture-attached-replay",
      exact: true,
    })
    .click();
  await expect(activity).toBeHidden();
  await expect(
    page.getByRole("region", { name: "Replay", exact: true }),
  ).toBeVisible();
  await draft.fill("READ ONLY REPLAY");
  await expect.poll(enabled).toBe(false);
  await press(beforeReplay);
  await press(await revision());
  expect(await writes()).toEqual(["QVQ="]);
  await page.getByRole("tab", { name: "Virtual serial", exact: true }).click();
  await expect(draft).toHaveValue("AT");
  await expect.poll(enabled).toBe(true);

  await page
    .getByRole("combobox", { name: "Choose device", exact: true })
    .click();
  await page.getByRole("option", { name: "Peer serial" }).click();
  await page
    .getByRole("button", { name: "Open Peer serial", exact: true })
    .click();
  await expect(selectedTab("Peer serial")).toBeVisible();
  await draft.fill("OK");
  await expect(draft).toHaveValue("OK");
  await expect.poll(enabled).toBe(true);
  await press(firstTarget);
  await pressLive();
  await expect.poll(writes).toEqual(["QVQ=", "T0s="]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId === "session.tx")
        .map(({ target, expectedRevision }) => [
          target.sessionId,
          expectedRevision,
        ]),
    ),
  ).toEqual([
    ["session", expect.any(String)],
    ["second-session", expect.any(String)],
  ]);

  const authorizedTarget = await revision();
  const publishedTargets = () =>
    page.evaluate(() => window.globalSendProbe.publishedTargets);
  const countBeforeEdit = await publishedTargets();
  await page.evaluate(() => {
    window.globalSendProbe.allowed = false;
  });
  await draft.fill("blocked");
  await expect.poll(enabled).toBe(false);
  const send = page.getByRole("region", { name: "Send", exact: true });
  await expect(
    send.getByRole("button", { name: "Send", exact: true }),
  ).toBeDisabled();
  expect(await publishedTargets()).toBe(countBeforeEdit);
  await press(authorizedTarget);
  await press(await revision());
  expect(await writes()).toEqual(["QVQ=", "T0s="]);

  await page.keyboard.press("F1");
  await dialog.getByRole("searchbox").fill("global send");
  await change.click();
  await dialog.getByRole("button", { name: "Disable" }).click();
  await expect(row.getByText("Off", { exact: true })).toBeVisible();

  await change.click();
  await capture.press("Control+Shift+F8");
  await save.click();
  await expect(row.getByText("Alt+F8", { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 1240, height: 680 });
  await change.click();
  await expect(capture).toBeFocused();
  await expect(capture).toHaveValue("Alt+F8");
  await capture.press("Control+Shift+F7");
  await expect(capture).toHaveValue("Alt+F8");
  await expect(save).toHaveCount(0);
  const openSettings = dialog.getByRole("button", {
    name: "Open system shortcut settings",
  });
  await page.evaluate(() => {
    window.globalSendProbe.settingsUnavailable = true;
  });
  await openSettings.click();
  await expect(dialog.getByRole("status")).toHaveText(
    "The shortcut settings could not be opened. Try again.",
  );
  await expect(capture).toBeFocused();
  await expect(capture).toHaveValue("Alt+F8");
  await page.evaluate(() => {
    window.globalSendProbe.settingsUnavailable = false;
  });
  await openSettings.click();
  await expect(change).toBeFocused();
  expect(await page.evaluate(() => window.globalSendProbe.settingsOpened)).toBe(
    1,
  );
  await expect(row.getByText("Alt+F8", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.globalSendProbe.allowed = true;
  });
  await draft.fill("NEW");
  await expect.poll(enabled).toBe(true);
  const ending = page.getByRole("combobox", {
    name: "Line ending",
    exact: true,
  });
  const layout = page.getByRole("button", { name: "Send panel layout" });
  for (const [trigger, key, role] of [
    [ending, "Enter", "listbox"],
    [layout, "Enter", "menu"],
    [selectedTab("Peer serial"), "Shift+F10", "menu"],
  ] as const) {
    const before = await revision();
    await trigger.press(key);
    const popup = page.getByRole(role);
    await expect(popup).toBeVisible();
    if (role === "listbox") await page.keyboard.press("ArrowDown");
    const during = await revision();
    await press(before);
    await press(during);
    expect(await writes()).toEqual(["QVQ=", "T0s="]);
    expect(await enabled()).toBe(false);
    await page.keyboard.press("Escape");
    await expect(popup).toBeHidden();
    await expect.poll(enabled).toBe(true);
    await expect.poll(revision).toBeGreaterThan(during);
    await press(before);
    await press(during);
    await expect(draft).toHaveValue("NEW");
    expect(await writes()).toEqual(["QVQ=", "T0s="]);
  }
  const beforeSystemChange = await revision();
  await page.evaluate(() =>
    window.globalSendProbe.changeSystemBinding("Ctrl+Alt+F8"),
  );
  await expect.poll(revision).toBeGreaterThan(beforeSystemChange);
  await press(beforeSystemChange);
  expect(await writes()).toEqual(["QVQ=", "T0s="]);
  await pressLive();
  await expect.poll(writes).toEqual(["QVQ=", "T0s=", "TkVX"]);
  await page.keyboard.press("F1");
  await dialog.getByRole("searchbox").fill("global send");
  await expect(row.getByText("Ctrl+Alt+F8", { exact: true })).toBeVisible();
  await page.evaluate(() => window.globalSendProbe.changeSystemBinding(null));
  await expect(row.getByText("Off", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(enabled).toBe(false);
  const unboundRevision = await revision();
  await press(unboundRevision);
  expect(await writes()).toEqual(["QVQ=", "T0s=", "TkVX"]);

  await page.evaluate(() =>
    window.globalSendProbe.changeSystemBinding("Ctrl+Alt+F9"),
  );
  await expect.poll(enabled).toBe(true);
  await expect.poll(revision).toBeGreaterThan(unboundRevision);
  await press(unboundRevision);
  expect(await writes()).toEqual(["QVQ=", "T0s=", "TkVX"]);
  await pressLive();
  await expect.poll(writes).toEqual(["QVQ=", "T0s=", "TkVX", "TkVX"]);

  await page.keyboard.press("F1");
  await dialog.getByRole("searchbox").fill("global send");
  await expect(row.getByText("Ctrl+Alt+F9", { exact: true })).toBeVisible();
  await page.evaluate(() => window.globalSendProbe.changeSystemBinding(null));
  await expect(row.getByText("Off", { exact: true })).toBeVisible();

  await page.setViewportSize({ width: 420, height: 620 });
  await change.click();
  await capture.press("Control+Shift+F7");
  await save.click();
  await expect(row.getByText("Alt+F7", { exact: true })).toBeVisible();
  await change.click();
  await expect(capture).toBeFocused();
  await expect(capture).toHaveAccessibleDescription(
    "Change this shortcut in your desktop’s shortcut settings.",
  );
  await expect(openSettings).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Disable" }),
  ).toBeInViewport();
  await dialog.getByRole("button", { name: "Disable" }).click();
  await expect(row.getByText("Off", { exact: true })).toBeVisible();

  await change.click();
  await capture.press("Control+Shift+F9");
  await save.click();
  await expect(row.getByText("Ctrl+Shift+F9", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(enabled).toBe(true);

  const beforePreprocess = await revision();
  await page.getByRole("button", { name: "Send preprocessing" }).click();
  const preprocess = page.getByRole("dialog", { name: "Send preprocessing" });
  await expect(preprocess).toBeVisible();
  await press(beforePreprocess);
  await press(await revision());
  expect(await writes()).toEqual(["QVQ=", "T0s=", "TkVX", "TkVX"]);
  await expect.poll(enabled).toBe(false);
  await preprocess
    .getByRole("switch", { name: "Enable preprocessing" })
    .click();
  await expect.poll(enabled).toBe(false);
  await press(beforePreprocess);
  expect(await writes()).toEqual(["QVQ=", "T0s=", "TkVX", "TkVX"]);
  await preprocess.getByRole("button", { name: "Load JSON example" }).click();
  await preprocess.getByRole("button", { name: "Generate preview" }).click();
  await expect(
    preprocess.getByRole("region", { name: /Final HEX/ }),
  ).toBeVisible();
  await expect.poll(enabled).toBe(false);
  const duringPreview = await revision();
  await page.keyboard.press("Escape");
  await expect.poll(enabled).toBe(true);
  await press(beforePreprocess);
  await press(duringPreview);
  expect(await writes()).toEqual(["QVQ=", "T0s=", "TkVX", "TkVX"]);
  await pressLive();
  const finalWrites = [
    "QVQ=",
    "T0s=",
    "TkVX",
    "TkVX",
    Buffer.from('{"data":"NEW"}').toString("base64"),
  ];
  await expect.poll(writes).toEqual(finalWrites);

  const connectedRevision = await revision();
  expect(
    await page.evaluate(() => window.workbenchFixture.failHost()),
  ).toBeGreaterThan(0);
  await expect.poll(enabled).toBe(false);
  await expect.poll(revision).toBeGreaterThan(connectedRevision);
  await press(connectedRevision);
  await press(await revision());
  expect(await writes()).toEqual(finalWrites);
});

test("browser shortcuts do not expose system registration", async ({
  page,
}) => {
  await page.goto("./#/settings");
  await page
    .locator(".app-title-bar")
    .getByRole("button", { name: "快速操作", exact: true })
    .focus();
  await page.keyboard.press("F1");
  const dialog = page.getByRole("dialog", { name: "快捷键速查" });
  await expect(dialog.getByText("发送草稿", { exact: true })).toBeVisible();
  await expect(dialog.getByText("全局发送热键")).toHaveCount(0);
  await expect(dialog.getByText("打开另一窗口")).toHaveCount(0);
  await expect(dialog.getByText("将主窗口移回主屏")).toHaveCount(0);
});
