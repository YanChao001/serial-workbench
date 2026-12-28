/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { session } from "../../src/features/workbench/test-fixtures";
import {
  fixtureDevice,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

test("ANSI screen interprets split controls and starts a fresh screen after a receive gap", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const input = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (input?.kind !== "source") throw new Error("Missing RX fixture");
  const receive = (data: string, seq: number, start: number) => ({
    kind: "source",
    event: {
      ...input.event,
      eventSeq: String(seq),
      kind: "rx",
      payload: {
        byteStart: String(start),
        byteEnd: String(start + Buffer.byteLength(data)),
        bytesBase64: Buffer.from(data).toString("base64"),
      },
    },
  });
  const emit = (items: unknown[]) =>
    page.evaluate(
      (batch: unknown[]) => window.workbenchFixture.emitRaw(batch),
      items,
    );
  const first = "old\x1b[";
  const tail = "2J\x1b[HAB\x1b[1DZ\x1b[31mR\x1b[0m\nN";
  await emit([receive(first, 10, 0)]);

  const receivePanel = page.getByRole("region", {
    name: "Receive",
    exact: true,
  });
  const options = receivePanel.getByRole("button", { name: "Display options" });
  await options.click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  const screen = page.getByRole("region", { name: "ANSI terminal" });
  const lines = screen.locator(".xterm-rows > div");
  await expect(lines.first()).toContainText("old");

  await emit([receive(tail, 11, first.length)]);
  await expect(lines.first()).toHaveText("AZR");
  await expect(lines.first().locator(".xterm-fg-1")).toHaveText("R");
  await expect(lines.nth(1)).toHaveText("N");
  const indent = () =>
    lines.nth(1).evaluate((line) => line.textContent?.indexOf("N"));
  expect(await indent()).toBe(0);

  await options.click();
  const lf = page.getByRole("switch", { name: "Return to column one on LF" });
  await lf.click();
  await page.keyboard.press("Escape");
  await expect.poll(indent).toBe(3);

  const movements = "\x1b[3;1HA\tB\x1b[2;12H\x1b7\x1b[4;1Hsave\x1b8S";
  await emit([receive(movements, 12, first.length + tail.length)]);
  await expect(lines.nth(3)).toHaveText("save");
  await expect
    .poll(() => lines.nth(2).evaluate((line) => line.textContent?.indexOf("B")))
    .toBe(8);
  await expect
    .poll(() => lines.nth(1).evaluate((line) => line.textContent?.indexOf("S")))
    .toBe(11);

  const alternate = "\x1b[?1049h\x1b[HALT";
  const main = "\x1b[?1049l";
  const position = first.length + tail.length + movements.length;
  await emit([receive(alternate, 13, position)]);
  await expect(lines.first()).toHaveText("ALT");
  await emit([receive(main, 14, position + alternate.length)]);
  await expect(lines.first()).toHaveText("AZR");
  await screen.locator(".xterm-helper-textarea").press("X");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );

  const gap = {
    kind: "reader_gap",
    gap: {
      hostId: input.event.hostId,
      instanceEpoch: input.event.instanceEpoch,
      sessionId: input.event.sessionId,
      sessionEpoch: input.event.sessionEpoch,
      reason: "reader_overflow",
      missingEventRange: { start: "15", end: "16" },
    },
  };
  await emit([gap, receive("NEW", 16, 100)]);
  await expect(lines.first()).toHaveText("NEW");
  await expect(screen).not.toContainText("AZR");
  await receivePanel.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = receivePanel.getByRole("log");
  await expect(
    log.locator('[data-direction="rx"][data-offset="100"]'),
  ).toContainText("4E 45 57");
});

test("ANSI keyboard sends focused keys while shortcuts and device queries stay local", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    shortcutOverrides: {
      "open-window": { key: "Enter", primary: true, shift: false, alt: false },
      "command-palette": {
        key: "F3",
        primary: false,
        alt: false,
        shift: false,
      },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const panel = page.getByRole("region", { name: "Receive", exact: true });
  await panel.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  const screen = page.getByRole("region", { name: "ANSI terminal" });
  const input = screen.locator(".xterm-helper-textarea");
  const keyboard = screen.getByRole("switch", { name: "Send keyboard input" });
  await expect(keyboard).not.toBeChecked();
  await input.press("X");
  await screen.getByRole("button", { name: "Terminal keys" }).click();
  const help = page.getByRole("dialog", { name: "Terminal keys" });
  await expect(help).toContainText("Shift+Tab");
  await expect(
    help.getByRole("listitem").filter({ hasText: "Quick actions" }),
  ).toContainText("F3");
  await expect(
    help
      .getByRole("listitem")
      .filter({ hasText: "F1" })
      .filter({ hasText: "Keyboard shortcuts" }),
  ).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(help).toBeHidden();
  await input.evaluate((field) => {
    if (!(field instanceof HTMLTextAreaElement))
      throw new Error("Expected xterm input");
    field.addEventListener(
      "focus",
      () => {
        field.dataset.readonlyOnFocus = String(field.readOnly);
      },
      { once: true },
    );
  });
  await keyboard.click();
  await expect(input).toBeFocused();
  await expect(input).toHaveAttribute("data-readonly-on-focus", "false");
  await input.press("ControlOrMeta+Enter");
  await expect(input).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.otherWindowRequests),
  ).toEqual([]);
  // 组字期间，未标记的按键既不切换面板，也不写入已开放键盘的终端。
  await input.dispatchEvent("compositionstart", { data: "" });
  await page.keyboard.press("F4");
  await expect(input).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await input.dispatchEvent("compositionend", { data: "" });
  await expect(input).toBeFocused();

  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  await input.press("ArrowUp");
  const reply = "\x1b[?1h\x1b[5nREADY";
  await page.evaluate((item) => window.workbenchFixture.emitRaw([item]), {
    kind: "source",
    event: {
      ...source.event,
      kind: "rx",
      payload: {
        byteStart: "0",
        byteEnd: String(reply.length),
        bytesBase64: Buffer.from(reply).toString("base64"),
      },
    },
  });
  await expect(screen.locator(".xterm-rows")).toContainText("READY");
  await input.press("ArrowUp");
  await input.press("F2");
  await input.press("Control+a");
  await input.press("Control+k");
  await input.press("Alt+x");
  await input.press("Tab");

  const sent = async () =>
    Buffer.concat(
      (await page.evaluate(() => window.workbenchFixture.sentBytes)).map(
        (chunk) => Buffer.from(chunk, "base64"),
      ),
    );
  const expected = Buffer.from("\x1b[A\x1bOA\x1bOQ\x01\x0b\x1bx\t", "ascii");
  await expect.poll(sent).toEqual(expected);
  // Leave the pointer on the toolbar while the keyboard opens the modal.
  await page.getByRole("button", { name: "New view", exact: true }).hover();
  const hint = page.locator('[data-slot="tooltip-content"]').filter({
    hasText: "New view",
  });
  await expect(hint).toBeVisible();
  await expect(input).toBeFocused();
  await page.keyboard.down("F1");
  const shortcuts = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(shortcuts).toBeVisible();
  await expect(shortcuts.getByRole("searchbox")).toBeFocused();
  await expect(hint).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(shortcuts).toBeHidden();
  await expect(input).toBeFocused();
  expect(await sent()).toEqual(expected);
  // The key is still held when the shortcut dialog returns focus.
  await page.keyboard.down("F1");
  await page.keyboard.up("F1");
  await expect(shortcuts).toBeHidden();
  await page.keyboard.down("ArrowDown");
  await page.keyboard.down("ArrowDown");
  await page.keyboard.up("ArrowDown");
  const afterRepeat = Buffer.concat([expected, Buffer.from("\x1bOB\x1bOB")]);
  await expect.poll(sent).toEqual(afterRepeat);

  // 按键仍未释放时移出焦点再返回，不沿用此前的按键。
  await page.keyboard.down("Enter");
  await keyboard.focus();
  await input.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const afterReturn = Buffer.concat([afterRepeat, Buffer.from("\r")]);
  await expect.poll(sent).toEqual(afterReturn);
  await page.keyboard.press("Shift+Tab");
  await expect(keyboard).toBeFocused();
  await page.keyboard.press("X");
  expect(await sent()).toEqual(afterReturn);
});

for (const language of ["en", "zh"] as const) {
  test(`ANSI paste cannot follow a held confirmation across twin session tabs (${language})`, async ({
    page,
    context,
  }, info) => {
    const zh = language === "zh";
    const t = zh ? zhCN : en;
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
      watchSessionChanges: true,
      secondDevice: { ...fixtureDevice, deviceId: "peer" },
    });
    await page.goto("./#/");
    const port = (id: string) => "Virtual serial · " + id;
    const tab = (id: string) =>
      page.getByRole("tab", { name: port(id), exact: true });
    const screen = page.getByRole("region", {
      name: t["workbench.ansiScreen"],
      exact: true,
    });
    const input = screen.locator(".xterm-helper-textarea");
    const keyboard = screen.getByRole("switch", {
      name: t["workbench.ansiKeyboard"],
    });
    const group = screen.getByRole("group", { name: t["workbench.ansiPaste"] });
    const send = group.getByRole("button", {
      name: t["workbench.ansiPaste"],
      exact: true,
    });
    const calls = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          (c) => c.actionId === "session.tx" || c.actionId === "transfer.paste",
        ),
      );
    async function open(id: string) {
      await page
        .getByRole("button", {
          name: t["workbench.open"] + " " + port(id),
          exact: true,
        })
        .click();
      await expect(tab(id)).toHaveAttribute("aria-selected", "true");
      await page
        .getByRole("button", {
          name: t["workbench.tools.displayOptions"],
          exact: true,
        })
        .click();
      await page
        .getByRole("button", { name: t["workbench.ansiScreen"], exact: true })
        .click();
      await page.keyboard.press("Escape");
      await expect(input).toBeAttached();
    }
    async function paste(id: string, text: string) {
      await expect(keyboard).not.toBeChecked();
      await keyboard.click();
      await expect(input).toBeFocused();
      await page.evaluate(
        (value) => navigator.clipboard.writeText(value),
        text,
      );
      await input.press("ControlOrMeta+v");
      await expect(group).toBeFocused();
      await expect(group.getByRole("status")).toContainText(port(id));
      await expect(group.locator("pre")).toHaveCount(0);
    }
    await open("device");
    await page
      .getByRole("combobox", {
        name: t["workbench.tools.chooseDevice"],
        exact: true,
      })
      .click();
    await page.getByRole("option").filter({ hasText: "peer" }).click();
    await open("peer");
    const options = page.getByRole("button", {
      name: t["workbench.tools.displayOptions"],
      exact: true,
    });
    const lf = page.getByRole("switch", { name: t["workbench.ansiConvertLf"] });
    await options.click();
    await lf.click();
    await expect(lf).not.toBeChecked();
    await page.keyboard.press("Escape");
    await page.setViewportSize(
      zh ? { width: 460, height: 720 } : { width: 1150, height: 720 },
    );
    await paste("peer", "OLD\n");
    await group
      .getByRole("button", { name: t["workbench.ansiPasteReveal"] })
      .click();
    await expect(group.locator("pre")).toContainText("OLD");
    await send.focus();
    await page.screenshot({
      path: info.outputPath("ansi-before-switch-" + language + ".png"),
    });
    await page.keyboard.down("Space");
    try {
      if (zh) await tab("device").click();
      else await page.keyboard.press("Shift+F8");
      await expect(tab("device")).toHaveAttribute("aria-selected", "true");
      await expect(tab("device")).toBeFocused();
      await expect(group).toHaveCount(0);
      await expect(keyboard).not.toBeChecked();
    } finally {
      await page.keyboard.up("Space");
    }
    await options.click();
    await expect(lf).toBeChecked();
    await page.keyboard.press("Escape");
    if (zh) await tab("peer").click();
    else await page.keyboard.press("F8");
    await expect(tab("peer")).toHaveAttribute("aria-selected", "true");
    await expect(keyboard).not.toBeChecked();
    await expect(group).toHaveCount(0);
    await expect(tab("peer")).toBeFocused();
    await expect(screen).not.toContainText("OLD");
    expect(await calls()).toEqual([]);
    await page.screenshot({
      path: info.outputPath("ansi-return-" + language + ".png"),
    });
    await options.click();
    await expect(lf).not.toBeChecked();
    await page.keyboard.press("Escape");
    await paste("peer", "NEW");
    await send.press("Enter");
    await expect.poll(calls).toEqual([
      expect.objectContaining({
        actionId: "transfer.paste",
        target: expect.objectContaining({
          sessionId: "second-session",
          sessionEpoch: "1",
        }),
        params: expect.objectContaining({ bytesBase64: "TkVX" }),
      }),
    ]);
    await expect(group).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    const receive = page.getByRole("region", {
      name: t["workbench.terminal"],
      exact: true,
    });
    await receive.getByText(t["workbench.hex"], { exact: true }).click();
    await expect(screen).toHaveCount(0);
    await tab("device").click();
    await expect(keyboard).not.toBeChecked();
    await tab("peer").click();
    await expect(tab("peer")).toHaveAttribute("aria-selected", "true");
    await expect(screen).toHaveCount(0);
    await expect(
      receive.getByText(t["workbench.hex"], { exact: true }),
    ).toHaveAttribute("data-state", "on");
    await tab("device").click();
    await expect(keyboard).not.toBeChecked();
    await publishSessionChange(page, 2, { sessionEpoch: "2" });
    await expect(screen).toHaveCount(0);
    await expect(tab("device")).toHaveAttribute("aria-selected", "true");
    expect(await calls()).toHaveLength(1);
  });
}

test("ANSI clipboard waits for confirmation and submits one paced paste", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    secondDevice: { ...fixtureDevice, deviceId: "peer" },
    watchSessionChanges: true,
    openedConfiguration: {
      ...session().configuration,
      baudRate: "1200",
      dataBits: "8",
      parity: "none",
      stopBits: "one",
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const panel = page.getByRole("region", { name: "Receive", exact: true });
  await panel.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  const screen = page.getByRole("region", { name: "ANSI terminal" });
  const input = screen.locator(".xterm-helper-textarea");
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  const rx = "\x1b[?2004hREADY";
  await page.evaluate((item) => window.workbenchFixture.emitRaw([item]), {
    kind: "source",
    event: {
      ...source.event,
      payload: {
        byteStart: "0",
        byteEnd: String(rx.length),
        bytesBase64: Buffer.from(rx).toString("base64"),
      },
    },
  });
  await expect(screen.locator(".xterm-rows")).toContainText("READY");
  await screen.getByRole("switch", { name: "Send keyboard input" }).click();
  await expect(input).toBeFocused();
  const pasteCalls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) =>
          call.actionId === "transfer.paste" || call.actionId === "session.tx",
      ),
    );
  const group = screen.getByRole("group", { name: "Send paste" });
  const brackets = group.getByRole("switch", {
    name: "Use bracketed paste for this send",
  });
  const clipboard = "a\r\nb\n" + "x".repeat(1200);
  const payload = Buffer.from("a\rb\r" + "x".repeat(1200));
  const pacing = {
    chunkBytes: "12",
    bytesPerSecond: "120",
    interChunkMs: "20",
  };
  const paste = async (contents = clipboard) => {
    await input.focus();
    await page.evaluate(
      (text) => navigator.clipboard.writeText(text),
      contents,
    );
    await input.press("ControlOrMeta+v");
    await expect(group).toBeVisible();
  };

  await paste();
  await expect(brackets).toBeChecked();
  await group.screenshot({
    path: test.info().outputPath("ansi-device-target.png"),
  });
  await expect(group.getByRole("status")).toContainText(
    "Virtual serial · device",
  );
  await expect(group.getByRole("status")).toContainText(
    "Bytes to send 1216 · Lines 3",
  );
  await expect(group.getByRole("status")).not.toContainText("Ends with CR");
  const confirmation = await group.boundingBox();
  const terminal = await screen.locator(".workbench-ansi-screen").boundingBox();
  expect(confirmation).not.toBeNull();
  expect(terminal).not.toBeNull();
  if (!confirmation || !terminal) throw new Error("Missing ANSI layout");
  expect(confirmation.y + confirmation.height).toBeLessThanOrEqual(terminal.y);
  expect(await pasteCalls()).toEqual([]);
  await group.getByRole("button", { name: "Cancel" }).focus();
  await page.keyboard.down("Enter");
  await expect(input).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(group).toBeHidden();
  expect(await pasteCalls()).toEqual([]);

  await paste();
  await brackets.click();
  await expect(group.getByRole("status")).toContainText(
    "Bytes to send 1204 · Lines 3",
  );
  await expect(group.getByRole("status")).toContainText("CR may run commands");
  const sendPaste = group.getByRole("button", { name: "Send paste" });
  await group.focus();
  await page.keyboard.down("Enter");
  try {
    await sendPaste.focus();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(sendPaste).toBeFocused();
  expect(await pasteCalls()).toEqual([]);
  await page.keyboard.press("Enter");
  await expect(screen.getByRole("status")).toHaveText(
    "Paste sent. Bytes written 1204",
  );
  const calls = await pasteCalls();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    actionId: "transfer.paste",
    executionMode: "independent",
    target: { sessionId: "session", sessionEpoch: "1" },
    params: {
      ...pacing,
      bytesBase64: payload.toString("base64"),
    },
  });
  await paste();
  await expect(group).toBeFocused();
  await group.getByRole("button", { name: "Send paste" }).click();
  await expect(screen.getByRole("status")).toHaveText(
    "Paste sent. Bytes written 1216",
  );
  const wrapped = Buffer.concat([
    Buffer.from("\x1b[200~"),
    payload,
    Buffer.from("\x1b[201~"),
  ]);
  const orderedCalls = await pasteCalls();
  expect(orderedCalls).toHaveLength(2);
  expect(orderedCalls[1]).toMatchObject({
    params: { ...pacing, bytesBase64: wrapped.toString("base64") },
  });

  const interval = group.getByRole("combobox", { name: /Character interval/ });
  const lineInterval = group.getByRole("combobox", { name: /Line interval/ });
  await paste("A中😀");
  await expect(interval).toBeHidden();
  await brackets.click();
  await expect(lineInterval).toBeHidden();
  await expect(interval).toHaveText("Auto chunking");
  await interval.click();
  await page.getByRole("option", { name: "50 ms", exact: true }).click();
  await expect(group.getByRole("status")).toContainText("Bytes to send 8");
  expect(await pasteCalls()).toHaveLength(2);
  await group.getByRole("button", { name: "Send paste" }).click();
  await expect(screen.getByRole("status")).toHaveText(
    "Paste sent. Bytes written 8",
  );
  expect((await pasteCalls())[2]).toMatchObject({
    actionId: "transfer.paste",
    params: {
      bytesBase64: Buffer.from("A中😀").toString("base64"),
      chunkBytes: "4",
      bytesPerSecond: "120",
      interChunkMs: "50",
      utf8Characters: true,
    },
  });

  await paste("A中\r\n😀");
  await expect(lineInterval).toBeHidden();
  await brackets.click();
  await expect(interval).toHaveText("Auto chunking");
  await lineInterval.click();
  await page.getByRole("option", { name: "250 ms", exact: true }).click();
  await interval.click();
  await page.getByRole("option", { name: "10 ms", exact: true }).click();
  await expect(lineInterval).toHaveText("250 ms");
  expect(await pasteCalls()).toHaveLength(3);
  await group.getByRole("button", { name: "Send paste" }).click();
  await expect(screen.getByRole("status")).toHaveText(
    "Paste sent. Bytes written 9",
  );
  expect((await pasteCalls())[3]).toMatchObject({
    actionId: "transfer.paste",
    params: {
      bytesBase64: Buffer.from("A中\r😀").toString("base64"),
      interChunkMs: "10",
      interLineMs: "250",
      utf8Characters: true,
    },
  });

  await page.evaluate(() => {
    window.workbenchFixture.pasteOutcome = {
      state: "cancelled",
      accepted: "12",
      unknown: "0",
    };
  });
  await paste();
  await group.getByRole("button", { name: "Send paste" }).click();
  await expect(screen.getByRole("status")).toHaveText(
    "Paste cancelled. Bytes written 12",
  );
  expect(await pasteCalls()).toHaveLength(5);

  await page.evaluate(() => {
    window.workbenchFixture.pasteOutcome = {
      state: "unknown",
      accepted: "12",
      unknown: "3",
    };
  });
  await paste();
  await group.getByRole("button", { name: "Send paste" }).click();
  await expect(screen.getByRole("status")).toHaveText(
    "Paste stopped. See Activity for details. Bytes written 12 · Bytes with unknown outcome 3",
  );
  expect(await pasteCalls()).toHaveLength(6);
  await paste("PENDING");
  await publishSessionChange(page, 2, { deviceId: "peer" });
  await expect(page.getByRole("tab", { selected: true })).toHaveAccessibleName(
    "Virtual serial · peer",
  );
  await expect(group).toBeHidden();
  await expect(
    screen.getByRole("switch", { name: "Send keyboard input" }),
  ).not.toBeChecked();
  await publishSessionChange(page, 3);
  await expect(page.getByRole("tab", { selected: true })).toHaveAccessibleName(
    "Virtual serial · device",
  );
  await expect(group).toBeHidden();
  await expect(
    screen.getByRole("switch", { name: "Send keyboard input" }),
  ).not.toBeChecked();
  expect(await pasteCalls()).toHaveLength(6);
});
