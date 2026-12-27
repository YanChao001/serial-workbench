/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("mixed input preserves selected text across held Enter and Space, focus changes and composition", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "dark" });
  await page.goto("./#/");
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", { name: "Send draft" });
  await draft.fill("KEEP");
  await sender.getByRole("button", { name: "Mixed input" }).click();
  const dialog = page.getByRole("dialog", { name: "Mixed input" });
  const mixed = dialog.getByRole("textbox", { name: "Mixed input" });
  await mixed.fill("41 42");
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await mixed.focus();
  await page.keyboard.down("Enter");
  await expect(mixed).toHaveValue("41 42\n");
  await cancel.focus();
  await mixed.focus();
  await mixed.selectText();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.screenshot({ path: info.outputPath("mixed-selection.png") });
  await expect(mixed).toBeFocused();
  await page.emulateMedia({ forcedColors: "active" });
  await expect(dialog.locator(".workbench-source-backdrop")).toBeHidden();
  await page.screenshot({
    path: info.outputPath("mixed-selection-contrast.png"),
  });
  await page.emulateMedia({ forcedColors: "none" });
  await expect(mixed).toHaveValue("41 42\n");
  await cancel.focus();
  await page.keyboard.down("Space");
  try {
    await mixed.focus();
    await mixed.selectText();
    await page.keyboard.down("Space");
  } finally {
    await page.keyboard.up("Space");
  }
  await expect(mixed).toHaveValue("41 42\n");
  await mixed.press("ArrowRight");
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  await expect(mixed).toHaveValue("41 42\n  ");
  await mixed.press("Backspace");
  await mixed.press("Backspace");
  await mixed.selectText();
  await mixed.dispatchEvent("compositionstart");
  await page.keyboard.down("Enter");
  await mixed.dispatchEvent("compositionend");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(mixed).toHaveValue("41 42\n");
  await mixed.dispatchEvent("compositionstart");
  await cancel.focus();
  await mixed.focus();
  await mixed.selectText();
  await page.keyboard.press("Enter");
  await expect(mixed).toHaveValue("\n");
  await page.keyboard.press("Escape");
  await expect(draft).toHaveValue("KEEP");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("mixed input uses the selected send encoding and submits the HEX draft with its ending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    sharedSettings: {
      terminal: {
        receiveMode: "text",
        sendMode: "text",
        lineEnding: { kind: "crlf" },
        sendEncoding: "utf-16le",
      },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect(
    page.getByRole("button", { name: "Close session" }),
  ).toBeEnabled();

  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", { name: "Send draft" });
  await draft.fill("old draft");
  const entry = sender.getByRole("button", { name: "Mixed input" });
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "Mixed input" });
  const mixed = dialog.getByRole("textbox", { name: "Mixed input" });
  const apply = dialog.getByRole("button", { name: "Use as HEX draft" });
  await mixed.fill("41 F");
  await expect(apply).toBeDisabled();
  await mixed.press("Escape");
  await expect(entry).toBeFocused();
  await expect(draft).toHaveValue("old draft");

  await entry.click();
  await mixed.fill(String.raw`41 "中" \x00`);
  await expect(dialog.getByText("41 2D 4E 00", { exact: true })).toBeVisible();
  await apply.click();
  await expect(draft).toHaveValue("41 2D 4E 00");
  await expect(sender.getByRole("radio", { name: "HEX" })).toBeChecked();
  await expect(sender.getByRole("note", { name: "Bytes to send" })).toHaveText(
    "8 B",
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );

  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([
      Buffer.from([0x41, 0x2d, 0x4e, 0, 13, 0, 10, 0]).toString("base64"),
    ]);
});

test("an unconnected send draft can undo and redo without opening a port or sending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft" });
  await draft.fill("AT");
  await draft.press("ControlOrMeta+BracketRight");
  await expect(draft).toHaveValue("  AT");

  const shortcuts = ["ControlOrMeta+Shift+z"];
  if (process.platform !== "darwin") shortcuts.push("Control+y");
  for (const shortcut of shortcuts) {
    await draft.press("ControlOrMeta+z");
    await expect(draft).toHaveValue("AT");
    await draft.press(shortcut);
    await expect(draft).toHaveValue("  AT");
    await expect(draft).toBeFocused();
  }
  const longLine = "  AT".padEnd(65540, "0");
  await draft.fill(longLine);
  await draft.press("ControlOrMeta+BracketRight");
  expect((await draft.inputValue()) === longLine).toBe(true);
  await draft.press("ControlOrMeta+BracketLeft");
  expect((await draft.inputValue()) === longLine.slice(2)).toBe(true);
  await draft.press("ControlOrMeta+z");
  expect((await draft.inputValue()) === longLine).toBe(true);
  expect(
    await page.evaluate(() => {
      const { connectCalls, invocations, sentBytes } = window.workbenchFixture;
      return {
        connectCalls,
        tx: invocations.filter((call) => call.actionId === "session.tx"),
        sentBytes,
      };
    }),
  ).toEqual({ connectCalls: [], tx: [], sentBytes: [] });
});

test("multiline sending keeps keyboard selection and undo while mixed comments stay out of TX", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", { name: "Send draft" });
  await draft.fill("x\ny\nz");
  await expect(sender.locator(".workbench-source-lines")).toHaveText("1 2 3");
  await draft.evaluate((entry: HTMLTextAreaElement) =>
    entry.setSelectionRange(0, 4, "backward"),
  );
  await draft.press("Control+BracketRight");
  await expect(draft).toHaveValue("  x\n  y\nz");
  await expect
    .poll(() =>
      draft.evaluate((entry: HTMLTextAreaElement) => [
        entry.selectionStart,
        entry.selectionEnd,
        entry.selectionDirection,
      ]),
    )
    .toEqual([2, 8, "backward"]);
  await draft.press("Control+z");
  await expect(draft).toHaveValue("x\ny\nz");

  const manyLines = Array.from(
    { length: 30 },
    (_, index) => "line " + (index + 1),
  ).join("\n");
  await draft.fill(manyLines);
  const alignedOffset = () =>
    draft.evaluate((entry: HTMLTextAreaElement) => {
      const gutter = entry
        .closest(".workbench-source-editor")
        ?.querySelector(".workbench-source-lines");
      if (!gutter) throw new Error("Missing line numbers");
      const transform = new DOMMatrix(getComputedStyle(gutter).transform);
      return transform.m42 === -entry.scrollTop ? entry.scrollTop : null;
    });
  const bottom = await draft.evaluate((entry: HTMLTextAreaElement) => {
    entry.scrollTop = entry.scrollHeight;
    return entry.scrollTop;
  });
  expect(bottom).toBeGreaterThan(0);
  await expect.poll(alignedOffset).toBe(bottom);
  await draft.fill("x\ny\nz");
  await expect.poll(alignedOffset).toBeLessThan(bottom);

  await sender.getByRole("button", { name: "Mixed input" }).click();
  const dialog = page.getByRole("dialog", { name: "Mixed input" });
  const mixed = dialog.getByRole("textbox", { name: "Mixed input" });
  const original = '41\n42\n"AB"';
  const selectMiddle = () =>
    mixed.evaluate((entry: HTMLTextAreaElement) =>
      entry.setSelectionRange(3, 5),
    );
  await mixed.fill(original);
  await expect(dialog.getByText("41 42 41 42", { exact: true })).toBeVisible();
  await expect(dialog.locator(".workbench-source-lines")).toHaveText("1 2 3");
  await selectMiddle();
  await mixed.press("Control+Slash");
  await expect(mixed).toHaveValue('41\n/*42*/\n"AB"');
  await expect(dialog.locator('[data-source-token="comment"]')).toHaveText(
    "/*42*/",
  );
  await expect(dialog.locator('[data-source-token="string"]')).toHaveText(
    '"AB"',
  );
  await expect(dialog.getByText("41 41 42", { exact: true })).toBeVisible();
  await mixed.press("Control+z");
  await expect(mixed).toHaveValue(original);
  await expect(dialog.getByText("41 42 41 42", { exact: true })).toBeVisible();

  await selectMiddle();
  await dialog.getByRole("button", { name: "Toggle block comment" }).click();
  await expect(mixed).toBeFocused();
  await expect(mixed).toHaveValue('41\n/*42*/\n"AB"');
  await mixed.press("Tab");
  await expect(mixed).not.toBeFocused();
  await dialog.getByRole("button", { name: "Use as HEX draft" }).click();
  await expect(draft).toHaveValue("41 41 42");
  await expect(sender.locator('[data-source-token="hex"]')).toHaveText(
    "41 41 42",
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([Buffer.from([0x41, 0x41, 0x42]).toString("base64")]);
});

test("mixed input keeps a long paste intact instead of applying its valid prefix", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    sharedSettings: {
      terminal: {
        receiveMode: "text",
        sendMode: "text",
        sendEncoding: "utf-8",
        lineEnding: { kind: "crlf" },
      },
    },
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect(
    page.getByRole("button", { name: "Close session" }),
  ).toBeEnabled();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", {
    name: "Send draft",
    exact: true,
  });
  await draft.fill("untouched");
  await sender.getByRole("button", { name: "Mixed input" }).click();
  const dialog = page.getByRole("dialog", { name: "Mixed input" });
  const mixed = dialog.getByRole("textbox", { name: "Mixed input" });
  const apply = dialog.getByRole("button", { name: "Use as HEX draft" });
  await mixed.selectText();
  const pasted = "41".padEnd(65536) + "42";
  await page.keyboard.insertText(pasted);
  expect((await mixed.inputValue()).length).toBe(pasted.length);
  await expect(apply).toBeDisabled();
  await expect(mixed).toHaveAccessibleDescription(/65536/);
  const preview = dialog.getByRole("note", {
    name: "Body bytes before line ending and checksum",
  });
  await expect(preview).toHaveCount(0);
  await dialog.screenshot({ path: info.outputPath("mixed-overflow.png") });
  await dialog.getByRole("button", { name: /Select excess text/ }).click();
  await expect(mixed).toBeFocused();
  expect(
    await mixed.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
  ).toBe("42");
  await mixed.press("Escape");
  await expect(draft).toHaveValue("untouched");
  await sender.getByRole("button", { name: "Mixed input" }).click();
  await mixed.fill("41".padEnd(65535) + "😀");
  await dialog.getByRole("button", { name: /Select excess text/ }).click();
  expect(
    await mixed.evaluate((el: HTMLTextAreaElement) =>
      el.value.slice(el.selectionStart, el.selectionEnd),
    ),
  ).toBe("😀");
  await mixed.fill("41".padEnd(65534) + "42");
  await expect(preview).toHaveText("41 42");
  await apply.click();
  await expect(draft).toHaveValue("41 42");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual(["QUINCg=="]);
});
