/// <reference lib="dom" />
import { expect, test } from "@playwright/test";
import { pasteLines } from "./automation-hex";
import { writeFile } from "node:fs/promises";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";

test("Shift-JIS mode changes preserve the exact body, CRLF and checksum", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 480, height: 640 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.locator("textarea.workbench-draft");
  const mode = (name: string) =>
    sender.getByRole("radio", { name, exact: true });
  const checksum = sender.getByRole("button", {
    name: "Send checksum",
    exact: true,
  });
  const setup = page.getByRole("dialog", {
    name: "Send checksum",
    exact: true,
  });
  const final = setup.getByLabel("Final bytes (HEX)", { exact: true });
  const count = sender.getByRole("note", { name: "Bytes to send" });
  const sent = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  await mode("HEX").click();
  await sender.getByRole("combobox", { name: "Send encoding" }).click();
  await page.getByRole("option", { name: "Shift-JIS", exact: true }).click();
  await sender.getByRole("combobox", { name: "Line ending" }).click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  await draft.fill("87 54");
  await checksum.click();
  await setup.getByRole("combobox", { name: "Algorithm" }).click();
  await page.getByRole("option", { name: "Sum-8", exact: true }).click();
  await expect(final).toHaveText("87 54 0D 0A DB");
  await page.keyboard.press("Escape");
  await mode("Text").click();
  await expect(draft).toHaveValue("Ⅰ");
  await expect(count).toHaveText("5 B");
  await checksum.click();
  await expect(final).toHaveText("87 54 0D 0A DB");
  await page.keyboard.press("Escape");
  await mode("HEX").click();
  await expect(draft).toHaveValue("87 54");

  // 同一个字符的另一种字节序列，转为文本后重新编码将变成 87 54。
  await draft.fill("FA 4A");
  await checksum.click();
  await expect(final).toHaveText("FA 4A 0D 0A 44");
  await page.keyboard.press("Escape");
  for (const target of ["Text", "Line"]) {
    await mode(target).click();
    await expect(
      page
        .getByRole("alert")
        .filter({ hasText: en["workbench.invalidEncoding"] }),
    ).toBeVisible();
    if (target === "Text")
      await page.screenshot({ path: info.outputPath("shift-jis-kept.png") });
    await checksum.click();
    await setup.screenshot({
      path: info.outputPath("shift-jis-checksum-" + target + ".png"),
    });
    await expect(final).toHaveText("FA 4A 0D 0A 44");
    await page.keyboard.press("Escape");
    await expect(checksum).toBeFocused();
    await expect(draft).toHaveValue("FA 4A");
    await expect(mode("HEX")).toBeChecked();
    await expect(count).toHaveText("5 B");
  }
  expect(await sent()).toEqual([]);
  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(sent)
    .toEqual([Buffer.from([0xfa, 0x4a, 0x0d, 0x0a, 0x44]).toString("base64")]);
});

test("the checksum setup verifies the range and submits the displayed Modbus bytes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 640, height: 600 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "light",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "打开 Virtual serial" }).click();
  await expect(page.getByRole("button", { name: "关闭会话" })).toBeEnabled();
  const sender = page.getByRole("region", { name: "发送", exact: true });
  await sender.getByRole("radio", { name: "HEX", exact: true }).click();
  await sender.locator("textarea.workbench-draft").fill("02 07");
  const checksum = sender.getByRole("button", {
    name: "发送校验",
    exact: true,
  });
  await checksum.click();
  const setup = page.getByRole("dialog", { name: "发送校验", exact: true });
  await setup.getByRole("combobox", { name: "算法", exact: true }).click();
  await page
    .getByRole("option", { name: "CRC-16/Modbus", exact: true })
    .click();
  await expect(setup.getByRole("combobox", { name: "字节序" })).toHaveText(
    "低位字节在前",
  );
  await expect(setup.getByLabel("追加字节")).toHaveText("41 12");
  await setup.screenshot({ path: info.outputPath("checksum-modbus.png") });
  await expect(setup).toContainText("[0, 2)");
  await expect(setup).toContainText("[0, 4) / 4");
  await expect(setup.getByLabel("最终发送字节（HEX）")).toBeInViewport({
    ratio: 1,
  });
  const end = setup.getByRole("textbox", { name: "结束字节（不含）" });
  const send = sender.getByRole("button", { name: "发送", exact: true });
  const start = setup.getByRole("textbox", { name: "起始字节（含）" });
  for (const [field, other, last] of [
    [start, end, "0"],
    [end, start, "2"],
  ] as const) {
    const valid = last.padStart(16, "0");
    const invalid = valid + "9";
    await field.focus();
    await page.keyboard.insertText(invalid);
    await expect(send).toBeDisabled({ timeout: 1600 });
    await expect(field).toHaveValue(invalid);
    await expect(field).toHaveAccessibleDescription(/16/);
    await pasteLines(field, "0\n1");
    await expect(field).toHaveValue("0 1");
    await expect(send).toBeDisabled();
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(other).not.toHaveAttribute("aria-invalid", "true");
    await expect(setup.getByLabel("追加字节")).toHaveCount(0);
    await field.fill(valid);
    await expect(send).toBeEnabled();
    await field.clear();
  }
  await end.fill("3");
  await expect(start).not.toHaveAttribute("aria-invalid", "true");
  await expect(end).toHaveAccessibleDescription(/2/);
  await setup.screenshot({
    path: info.outputPath("checksum-range-invalid.png"),
  });
  await expect(send).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await end.fill("2");
  await expect(setup.getByLabel("追加字节")).toHaveText("41 12");
  await end.press("Escape");
  await expect(checksum).toBeFocused();
  await expect(sender.getByRole("note", { name: "发送字节数" })).toHaveText(
    "4 B",
  );
  await send.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([Buffer.from([0x02, 0x07, 0x41, 0x12]).toString("base64")]);
});

test("checksum offsets agree with the final frame across pages and CRLF", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 660 });
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.locator("textarea.workbench-draft");
  const body = "A".repeat(64) + "B";
  await draft.fill(body);
  await sender.getByRole("combobox", { name: "Line ending" }).click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  const trigger = sender.getByRole("button", {
    name: "Send checksum",
    exact: true,
  });
  await trigger.click();
  const setup = page.getByRole("dialog", {
    name: "Send checksum",
    exact: true,
  });
  await setup.getByRole("combobox", { name: "Algorithm" }).click();
  await page.getByRole("option", { name: "Sum-8", exact: true }).click();
  const final = setup.getByLabel("Final bytes (HEX)", { exact: true });
  await expect(final).toHaveText("42 0D 0A 82");
  await setup.screenshot({ path: info.outputPath("checksum-tail.png") });
  await expect(setup).toContainText("[64, 68) / 68");
  await expect(setup).toContainText("[0, 65)");
  await expect(final).toBeInViewport({ ratio: 1 });
  expect(
    await setup.evaluate((panel) => panel.scrollWidth - panel.clientWidth),
  ).toBeLessThanOrEqual(1);
  const end = setup.getByRole("textbox", { name: "End byte (exclusive)" });
  await expect(end).toHaveValue("");
  await expect(end).toHaveAttribute("placeholder", "Auto (65)");
  await setup.getByRole("checkbox").check();
  await expect(end).toHaveValue("");
  await expect(end).toHaveAttribute("placeholder", "Auto (67)");
  await expect(setup).toContainText("[0, 67)");
  await expect(final).toHaveText("42 0D 0A 99");
  const start = setup.getByRole("textbox", { name: "Start byte (inclusive)" });
  await start.fill("64");
  await expect(setup).toContainText("[64, 67)");
  await expect(final).toHaveText("42 0D 0A 59");
  await setup.getByRole("button", { name: /previous/i }).click();
  await expect(setup).toContainText("[0, 64) / 68");
  await expect(final).toHaveText(Array(64).fill("41").join(" "));
  await page.setViewportSize({ width: 320, height: 660 });
  await setup.screenshot({ path: info.outputPath("checksum-first.png") });
  expect(
    await setup.evaluate((panel) => panel.scrollWidth - panel.clientWidth),
  ).toBeLessThanOrEqual(1);
  await setup.getByRole("button", { name: /next/i }).click();
  await expect(final).toHaveText("42 0D 0A 59");
  await expect(draft).toHaveValue(body);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await sender.getByRole("button", { name: "Send", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual([
      Buffer.concat([Buffer.from(body + "\r\n"), Buffer.from([0x59])]).toString(
        "base64",
      ),
    ]);
});

test("editing an offline draft distinguishes adjacent CRLF and LF breaks", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  const send = page.getByRole("region", { name: "Send", exact: true });
  const draft = send.getByRole("textbox", { name: "Send draft", exact: true });
  const hex = send.getByRole("radio", { name: "HEX", exact: true });
  const text = send.getByRole("radio", { name: "Text", exact: true });
  await hex.click();
  for (const [key, retained] of [
    ["Backspace", "0A"],
    ["Delete", "0D 0A"],
  ] as const) {
    await draft.fill("41 0D 0A 0A 42");
    await text.click();
    await expect(draft).toHaveValue("A\n\nB");
    await draft.focus();
    await draft.evaluate((input: HTMLTextAreaElement) =>
      input.setSelectionRange(2, 2),
    );
    await draft.press(key);
    await expect(draft).toHaveValue("A\nB");
    await draft.evaluate((input: HTMLTextAreaElement) =>
      input.setSelectionRange(input.value.length, input.value.length),
    );
    await page.keyboard.type("C");
    await hex.click();
    await expect(draft).toHaveValue(`41 ${retained} 42 43`);
  }
  await draft.fill("41 0D 58 0A 42");
  await text.click();
  await expect(draft).toHaveValue("A\nX\nB");
  await draft.focus();
  await draft.evaluate((input: HTMLTextAreaElement) =>
    input.setSelectionRange(2, 3, "backward"),
  );
  await draft.press("Delete");
  await expect(draft).toHaveValue("A\nB");
  await draft.press("ControlOrMeta+z");
  await expect(draft).toHaveValue("A\nX\nB");
  await expect(draft).toHaveJSProperty("selectionStart", 2);
  await expect(draft).toHaveJSProperty("selectionEnd", 3);
  await expect(draft).toBeFocused();
  await draft.press("ControlOrMeta+Shift+z");
  await expect(draft).toHaveValue("A\nB");
  await expect(draft).toBeFocused();
  await hex.click();
  await expect(draft).toHaveValue("41 0D 0A 42");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["en", "zh"] as const) {
  test(`send conversion preserves BOM, NUL, UTF-8 and one configured ending (${language})`, async ({
    page,
  }, info) => {
    const chinese = language === "zh";
    const words = {
      send: chinese ? "发送" : "Send",
      text: chinese ? "文本" : "Text",
      count: chinese ? "发送字节数" : "Bytes to send",
      ending: chinese ? "行尾" : "Line ending",
      open: chinese ? "打开 Virtual serial" : "Open Virtual serial",
      close: chinese ? "关闭会话" : "Close session",
      failure: chinese
        ? "这些字节不是有效的 UTF-8，已保留 HEX 草稿。"
        : "Enter complete hexadecimal byte pairs",
    };
    const runtimeErrors: string[] = [];
    page.on("pageerror", (error) => runtimeErrors.push(error.message));
    await page.setViewportSize(
      chinese ? { width: 880, height: 600 } : { width: 1120, height: 744 },
    );
    await seedWorkbenchFixture(page, {
      language,
      theme: chinese ? "dark" : "light",
      sidebarCollapsed: true,
      sharedSettings: {
        background: { kind: "preset", value: "plain" },
        terminal: {
          receiveMode: "text",
          sendMode: "text",
          lineEnding: { kind: "crlf" },
        },
      },
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: words.open, exact: true }).click();
    await expect(
      page.getByRole("button", { name: words.close, exact: true }),
    ).toBeEnabled();
    const sender = page.getByRole("region", { name: words.send, exact: true });
    const input = sender.locator("textarea.workbench-draft");
    const hex = sender.getByRole("radio", { name: "HEX", exact: true });
    const text = sender.getByRole("radio", { name: words.text, exact: true });
    const count = sender.getByRole("note", { name: words.count, exact: true });
    const body = "\uFEFF串口\nA";
    const bodyHex = "EF BB BF E4 B8 B2 E5 8F A3 0A 41";
    const bodyWithNulHex = "EF BB BF 00 E4 B8 B2 E5 8F A3 0A 41";
    await input.fill(body);
    await expect(count).toHaveText("13 B");
    await hex.click();
    await expect(input).toHaveValue(bodyHex);
    await text.click();
    await expect(input).toHaveValue(body);
    await hex.click();
    await input.fill(bodyWithNulHex);
    await text.click();
    await expect(input).toHaveValue("\uFEFF\u0000串口\nA");
    await hex.click();
    await expect(input).toHaveValue(bodyWithNulHex);
    await expect(count).toHaveText("14 B");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    const geometry = await count.evaluate((label) => {
      const frame = label.closest(".workbench-draft-frame")!;
      const input = frame.querySelector("textarea")!;
      const outer = frame.getBoundingClientRect(),
        body = input.getBoundingClientRect(),
        note = label.getBoundingClientRect();
      return {
        tabIndex: (label as HTMLElement).tabIndex,
        interactive: !!label.closest("button,a,[role='button']"),
        frame: {
          y: outer.y,
          bottom: outer.bottom,
          right: outer.right,
          height: outer.height,
        },
        bodyBottom: body.bottom,
        note: { y: note.y, bottom: note.bottom, right: note.right },
        pointerEvents: getComputedStyle(label).pointerEvents,
      };
    });
    expect(geometry.tabIndex).toBe(-1);
    expect(geometry.interactive).toBe(false);
    expect(geometry.pointerEvents).toBe("none");
    expect(geometry.bodyBottom).toBeLessThanOrEqual(geometry.note.y + 0.5);
    expect(geometry.note.bottom).toBeLessThan(geometry.frame.bottom);
    expect(geometry.note.right).toBeLessThan(geometry.frame.right - 8);
    await count.click({ force: true });
    await expect(
      sender.locator(".workbench-byte-preview,.workbench-preview-trigger"),
    ).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("utf8-hex-draft.png") });
    const invalid = chinese ? "E2 82" : "0Z";
    await input.fill(invalid);
    await text.click();
    await expect(hex).toBeChecked();
    await expect(input).toHaveValue(invalid);
    const notice = page.getByRole("alert").filter({ hasText: words.failure });
    await expect(notice).toHaveCount(1);
    await expect(notice).toBeVisible();
    const clearance = async () => {
      const bottom = await notice.evaluate((element) => {
        const toast = element.closest("[data-sonner-toast]");
        if (!toast) throw new Error("Missing notification frame");
        return toast.getBoundingClientRect().bottom;
      });
      const composer = await sender.boundingBox();
      if (!composer) throw new Error("Missing composer frame");
      return bottom - composer.y;
    };
    await expect.poll(clearance).toBeLessThanOrEqual(-3.5);
    const frame = sender.locator(".workbench-draft-frame");
    const initial = await frame.boundingBox();
    if (!initial) throw new Error("Missing resizable draft");
    await page.mouse.move(
      initial.x + initial.width - 3,
      initial.y + initial.height - 3,
    );
    await page.mouse.down();
    await page.mouse.move(
      initial.x + initial.width - 3,
      initial.y + initial.height + 29,
    );
    await page.mouse.up();
    await expect
      .poll(async () => (await frame.boundingBox())?.height ?? 0)
      .toBeGreaterThan(initial.height + 12);
    await expect.poll(clearance).toBeLessThanOrEqual(-3.5);
    // 更改后恢复行尾会重新渲染发送区；持续的同一转换故障仍只有一条通知。
    await sender
      .getByRole("combobox", { name: words.ending, exact: true })
      .click();
    await page.getByRole("option", { name: "LF", exact: true }).click();
    await sender
      .getByRole("combobox", { name: words.ending, exact: true })
      .click();
    await page.getByRole("option", { name: "CRLF", exact: true }).click();
    await expect(notice).toHaveCount(1);
    await expect(input).toHaveValue(invalid);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
    await page.screenshot({
      path: info.outputPath("invalid-draft-preserved.png"),
    });
    await input.fill(bodyWithNulHex);
    const send = sender.getByRole("button", { name: words.send, exact: true });
    await expect(send).toBeEnabled();
    await send.click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes.length))
      .toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([
      Buffer.from([
        0xef, 0xbb, 0xbf, 0, 0xe4, 0xb8, 0xb2, 0xe5, 0x8f, 0xa3, 0x0a, 0x41,
        0x0d, 0x0a,
      ]).toString("base64"),
    ]);
    await expect(input).toHaveValue(bodyWithNulHex);
    expect(runtimeErrors).toEqual([]);
    expect(
      await page.evaluate(() => window.workbenchFixture.unexpectedCommands),
    ).toEqual([]);
    await writeFile(
      info.outputPath("send-conversion-geometry.json"),
      JSON.stringify(geometry, null, 2),
    );
  });
}

test("custom suffix separates pasted HEX lines before enabling send", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.setViewportSize({ width: 640, height: 600 });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect(
    page.getByRole("button", { name: "Close session" }),
  ).toBeEnabled();
  const sender = page.getByRole("region", { name: "Send", exact: true });
  await sender.locator("textarea.workbench-draft").fill("A");
  const send = sender.getByRole("button", { name: "Send", exact: true });
  await sender
    .getByRole("combobox", { name: "Line ending", exact: true })
    .click();
  await page
    .getByRole("option", { name: "Custom line ending", exact: true })
    .click();
  const trigger = sender.getByRole("button", {
    name: "Custom line ending",
    exact: true,
  });
  await trigger.click();
  const dialog = page.getByRole("dialog", {
    name: "Custom line ending",
    exact: true,
  });
  const suffix = dialog.getByRole("textbox", {
    name: "Custom line ending (HEX)",
  });
  await suffix.fill("AB");
  await pasteLines(suffix, "A\r\nB");
  await expect(send).toBeDisabled({ timeout: 1600 });
  await expect(suffix).toHaveValue("A B");
  await expect(suffix).toHaveAttribute("aria-invalid", "true");
  await expect(suffix).toHaveAccessibleDescription(/character 1/);
  await dialog.screenshot({ path: info.outputPath("line-ending-invalid.png") });
  await suffix.press("ControlOrMeta+Enter");
  expect(
    await suffix.evaluate((el: HTMLInputElement) => [
      el.selectionStart,
      el.selectionEnd,
    ]),
  ).toEqual([0, 1]);
  await suffix.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(send).toBeDisabled();
  await trigger.click();
  await pasteLines(suffix, "0D\n0A");
  await expect(suffix).toHaveValue("0D 0A");
  await suffix.press("Escape");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await send.click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
    .toEqual(["QQ0K"]);
});
