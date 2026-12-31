/// <reference lib="dom" />
import { confirmWhilePressed, withComposition } from "./keyboard";
import { renderedPixel } from "./rendered-pixel";
import { pasteLines } from "./automation-hex";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { checkDisplayScale } from "./display-scale";
import { spawnSync } from "node:child_process";
import {
  observeTerminalEffects,
  expectNoTerminalEffects,
} from "./terminal-effects";
import { startVim, startCurses, startResizableVim } from "./terminal-peer";
import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import type {
  SharedSettings,
  TerminalTypography,
} from "@serial-workbench/contracts";
import { auditAccessibility } from "./accessibility";
import { defaults } from "./json-fixtures";
import {
  fixtureDevice,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function openAnsi(
  page: Page,
  theme?: "light" | "dark",
  typography?: TerminalTypography,
) {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    theme,
    sharedSettings: typography
      ? {
          terminal: {
            ...(defaults.settings as SharedSettings).terminal,
            typography,
          },
        }
      : {},
  });
  await page.goto("./#/");
  return showAnsi(page);
}

async function showAnsi(page: Page, zh = false) {
  await page
    .getByRole("button", {
      name: zh ? "打开 Virtual serial" : "Open Virtual serial",
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await page
    .getByRole("region", { name: zh ? "接收" : "Receive", exact: true })
    .getByRole("button", { name: zh ? "显示选项" : "Display options" })
    .click();
  await page
    .getByRole("button", { name: zh ? "ANSI 终端" : "ANSI terminal" })
    .click();
  await page.keyboard.press("Escape");
  const viewer = page.getByRole("region", {
    name: zh ? "ANSI 终端" : "ANSI terminal",
  });
  const terminal = viewer.locator(".xterm");
  const rows = terminal.locator(".xterm-rows");
  const input = terminal.locator(".xterm-helper-textarea");
  await expect(input).toBeAttached();
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  let next = Number(source.event.eventSeq);
  let offset = 0;
  return {
    viewer,
    terminal,
    rows,
    input,
    async feed(text: string, afterGap = false) {
      const bytes = Buffer.from(text);
      const batch: unknown[] = [];
      if (afterGap) {
        batch.push({
          kind: "reader_gap",
          gap: {
            hostId: source.event.hostId,
            instanceEpoch: source.event.instanceEpoch,
            sessionId: source.event.sessionId,
            sessionEpoch: source.event.sessionEpoch,
            reason: "reader_overflow",
            missingEventRange: { start: String(next), end: String(next + 1) },
          },
        });
        next++;
        offset++;
      }
      batch.push({
        kind: "source",
        event: {
          ...source.event,
          eventSeq: String(next++),
          payload: {
            byteStart: String(offset),
            byteEnd: String(offset + bytes.length),
            bytesBase64: bytes.toString("base64"),
          },
        },
      });
      await page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        batch,
      );
      offset += bytes.length;
    },
    async firstCell() {
      const box = await rows.boundingBox();
      if (!box) throw new Error("Missing terminal rows");
      return { x: box.x + 3, y: box.y + 4 };
    },
  };
}

test("ANSI and HEX share the original RX bytes and restore display without keyboard consent", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  await keyboard.click();
  await expect(ansi.input).toBeFocused();
  const first = "\x1b[31mA\rB\x1b[";
  const tail = "32mC\x1b[0mD";
  await ansi.feed(first);
  await expect(ansi.rows.locator(".xterm-fg-1")).toHaveText("B");

  const hex = receive.getByRole("radio", { name: "HEX", exact: true });
  await hex.click();
  await expect(ansi.viewer).toHaveCount(0);
  await expect(hex).toBeFocused();
  const log = receive.getByRole("log");
  const raw = log.locator(
    '[data-direction="rx"][data-offset="0"] [data-hex-byte-start="0"]',
  );
  const prefix = "1B 5B 33 31 6D 41 0D 42 1B 5B";
  await expect(raw).toHaveText(prefix);
  await ansi.feed(tail);
  // Contiguous RX events share a row. The overwritten A and both CSI sequences survive.
  await expect(raw).toHaveText(prefix + " 33 32 6D 43 1B 5B 30 6D 44");

  await receive.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  await expect(ansi.rows.locator(":scope > div").first()).toHaveText("BCD");
  await expect(ansi.rows.locator(".xterm-fg-1")).toHaveText("B");
  await expect(ansi.rows.locator(".xterm-fg-2")).toHaveText("C");
  await expect(keyboard).not.toBeChecked();
  await ansi.input.press("X");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(1);
});

test("ANSI holds a pending paste and the draft until an independent switch to raw HEX", async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const ansi = await openAnsi(page, "light");
  await ansi.feed("OK");
  await expect(ansi.rows).toContainText("OK");
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("still editing");
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  await keyboard.click();
  await page.evaluate(() => navigator.clipboard.writeText("not-yet\n"));
  await ansi.input.press("ControlOrMeta+v");
  const review = ansi.viewer.getByRole("group", { name: "Send paste" });
  await expect(review).toBeFocused();
  const hex = receive.getByRole("radio", { name: "HEX", exact: true });
  await page.keyboard.down("Enter");
  await hex.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(hex).not.toBeChecked();
  await expect(review).toBeVisible();
  await hex.dispatchEvent("compositionstart");
  await page.keyboard.press("Enter");
  await hex.dispatchEvent("compositionend");
  await expect(review).toBeVisible();
  await expect(keyboard).toBeChecked();
  await page.screenshot({ path: info.outputPath("mode-pending.png") });
  await page.keyboard.press("Enter");
  await expect(hex).toBeChecked();
  await expect(hex).toBeFocused();
  await expect(ansi.viewer).toHaveCount(0);
  await expect(receive.getByRole("log")).toContainText("4F 4B");
  const options = receive.getByRole("button", { name: "Display options" });
  await options.click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  await expect(keyboard).not.toBeChecked();
  await expect(review).toHaveCount(0);
  await expect(ansi.rows).toContainText("OK");
  await expect(draft).toHaveValue("still editing");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) =>
          call.actionId === "transfer.paste" || call.actionId === "session.tx",
      ),
    ),
  ).toEqual([]);
});

test("clearing ANSI leaves held Enter outside terminal input", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const panel = page.getByRole("region", { name: "Receive", exact: true });
  await ansi.feed("READY");
  await expect(ansi.rows).toContainText("READY");
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await expect(ansi.input).toBeFocused();
  const clear = panel.getByRole("button", {
    name: "Clear receive view",
    exact: true,
  });
  await clear.focus();
  await page.keyboard.down("Enter");
  await expect(clear).toBeDisabled();
  await expect(panel).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(panel).toBeFocused();
  await ansi.feed("NEXT");
  await expect(ansi.rows).toContainText("NEXT");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function expectOriginalRx(page: Page, payload: string) {
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("radio", { name: "HEX", exact: true }).click();
  const raw = receive
    .getByRole("log")
    .locator('[data-direction="rx"] [data-hex-source]');
  await expect
    .poll(async () =>
      (await raw.allTextContents()).join("").replace(/\s+/g, ""),
    )
    .toBe(Buffer.from(payload).toString("hex").toUpperCase());
}

for (const split of [false, true]) {
  test(
    "ANSI fixed screen preserves custom tab stops, saved color and raw bytes " +
      (split ? "across split escapes" : "in one chunk"),
    async ({ page }) => {
      const ansi = await openAnsi(page);
      // 清屏、清除默认制表位，在第 5 列设制表位。保存红色光标后跨行写入，再恢复。
      const chunks = [
        "\x1b[4;1Hold\x1b",
        "[2J\x1b[H\x1b[3",
        "g\x1b[1;5H\x1b",
        "H\rA\tB\x1b[2;1H\x1b[3",
        "1mR\x1b",
        "7\x1b[0m\x1b[3;1HXYZ\x1b[2D!\x1b[K\x1b",
        "8S\x1b[0m.",
      ];
      const payload = chunks.join("");
      const rows = ansi.rows.locator(":scope > div");
      if (split) {
        await ansi.feed(chunks[0]!);
        await expect(rows.nth(3)).toHaveText("old");
        for (const chunk of chunks.slice(1)) await ansi.feed(chunk);
      } else {
        await ansi.feed(payload);
      }
      await expect
        .poll(async () =>
          (await rows.allTextContents())
            .slice(0, 4)
            .map((line) => line.replaceAll("\u00a0", " ").trimEnd()),
        )
        .toEqual(["A   B", "RS.", "X!", ""]);
      await expect(rows.nth(1).locator(".xterm-fg-1")).toHaveText("RS");
      await expectOriginalRx(page, payload);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    },
  );
}

test("ANSI soft wrapping and LF conversion preserve RX and independent send endings", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 900 });
  const ansi = await openAnsi(page);
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  const sender = page.getByRole("region", { name: "Send", exact: true });
  const draft = sender.getByRole("textbox", {
    name: "Send draft",
    exact: true,
  });
  const ending = sender.getByRole("combobox", { name: "Line ending" });
  const count = sender.getByRole("note", { name: "Bytes to send" });
  const lines = ansi.rows.locator(":scope > div");
  const payload = "AB\n" + "X".repeat(120) + "Z";
  await ansi.feed(payload);
  await expect(lines.nth(2)).toContainText("Z");
  const column = () =>
    lines.nth(1).evaluate((row) => row.textContent?.indexOf("X"));
  await expect.poll(column).toBe(0);
  await draft.fill("A");
  const expected: string[] = [];
  for (const [name, bytes] of [
    ["CRLF", "A\r\n"],
    ["LF", "A\n"],
    ["CR", "A\r"],
  ] as const) {
    await ending.click();
    await page.getByRole("option", { name, exact: true }).click();
    if (name === "CRLF") {
      await receive.getByRole("button", { name: "Display options" }).click();
      await page
        .getByRole("switch", { name: "Return to column one on LF" })
        .click();
      await page.keyboard.press("Escape");
    }
    await expect.poll(column).toBe(2);
    await expect(ending).toContainText(name);
    await expect(count).toHaveText(bytes.length + " B");
    await sender
      .getByRole("button", { name: "Send checksum", exact: true })
      .click();
    await expect(
      page.getByLabel("Final bytes (HEX)", { exact: true }),
    ).toHaveText(
      name === "CRLF" ? "41 0D 0A" : name === "LF" ? "41 0A" : "41 0D",
    );
    await page.keyboard.press("Escape");
    await expect(draft).toHaveValue("A");
    await sender.getByRole("button", { name: "Send", exact: true }).click();
    expected.push(Buffer.from(bytes).toString("base64"));
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.sentBytes))
      .toEqual(expected);
  }
  await expectOriginalRx(page, payload);
});

async function terminalGeometry(
  viewer: import("@playwright/test").Locator,
  screen: import("@playwright/test").Locator,
) {
  const lines = screen.locator(":scope > div");
  const summary = viewer.locator(".workbench-ansi-history summary");
  await expect
    .poll(async () =>
      (await summary.innerText()).includes(" × " + (await lines.count())),
    )
    .toBe(true);
  const size = (await summary.innerText()).match(/(\d+) × (\d+)/);
  if (!size) throw new Error("Missing terminal geometry");
  return [size[1]!, size[2]!] as const;
}

for (const app of ["htop", "menuconfig"] as const) {
  test(`real ${app} handles keyboard input on a Linux PTY and restores the screen`, async ({
    page,
  }, info) => {
    test.skip(
      process.env.SWB_TEST_CURSES !== "1",
      "Requires isolated Linux terminal applications",
    );
    await page.setViewportSize({ width: 1440, height: 1050 });
    const ansi = await openAnsi(page);
    await ansi.feed("BEFORE CURSES\r\n");
    await expect(ansi.rows).toContainText("BEFORE CURSES");
    await ansi.viewer
      .getByRole("switch", { name: "Send keyboard input" })
      .click();
    await expect(ansi.input).toBeFocused();
    const [cols, rows] = await terminalGeometry(ansi.viewer, ansi.rows);
    const cwd = info.outputPath("terminal");
    mkdirSync(cwd, { recursive: true });
    if (app === "menuconfig")
      writeFileSync(
        info.outputPath("terminal", "Kconfig"),
        'mainmenu "Workbench"\nconfig SWB_PROBE\n  bool "Serial probe"\n',
      );
    const peer = startCurses(page, app, cwd, cols, rows, ansi.feed);
    const screen = async (pattern: RegExp) => {
      await expect
        .poll(async () => {
          await peer.receive();
          return ansi.rows.textContent();
        })
        .toMatch(pattern);
    };
    try {
      if (app === "htop") {
        await screen(/F1Help/);
        await ansi.input.press("h");
        await peer.forward("h");
        await screen(/htop \d+\.\d+.*CPU usage bar:.*Memory bar:/s);
        await ansi.input.press("Space");
        await peer.forward(" ");
        await screen(/F1Help/);
        await ansi.input.press("q");
        await peer.forward("q");
      } else {
        await screen(/\[ \]\s+Serial probe/);
        await ansi.input.press("y");
        await peer.forward("y");
        await screen(/\[\*\]\s+Serial probe/);
        await ansi.input.press("Escape");
        await ansi.input.press("Escape");
        await peer.forward("\x1b\x1b");
        await screen(/save your new configuration/i);
        await ansi.input.press("Enter");
        await peer.forward("\r");
      }
      await peer.finish();
      expect(peer.output).toContain("\x1b[?1049h");
      expect(peer.output).toContain("\x1b[?1049l");
      await expect(ansi.rows).toContainText("BEFORE CURSES");
      await expect(ansi.rows).not.toContainText(
        app === "htop" ? "F1Help" : "Serial probe",
      );
      if (app === "menuconfig")
        expect(
          readFileSync(info.outputPath("terminal", ".config"), "utf8"),
        ).toMatch(/^CONFIG_SWB_PROBE=y$/m);
    } finally {
      await peer.dispose();
    }
  });
}

test("real Vim negotiates mouse input, edits a row and returns to the main screen", async ({
  page,
}) => {
  test.skip(
    process.env.SWB_TEST_VIM !== "1",
    "Requires an isolated terminal Vim",
  );
  const ansi = await openAnsi(page);
  await ansi.feed("BEFORE VIM");
  await expect(ansi.rows).toContainText("BEFORE VIM");
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await ansi.viewer.getByRole("switch", { name: "Send mouse reports" }).click();
  await expect(ansi.input).toBeFocused();
  const lines = ansi.rows.locator(":scope > div");
  const [cols, rows] = await terminalGeometry(ansi.viewer, ansi.rows);
  const vim = startVim(page, cols, rows, ansi.feed);
  try {
    await expect
      .poll(async () => {
        await vim.receive();
        return await lines.nth(2).textContent();
      })
      .toMatch(/^SWB-3\s*$/);
    expect(vim.output).toContain("\x1b[?1049h");
    expect(vim.output).toContain("\x1b[?25l");
    expect(vim.output).toContain("\x1b[1;" + rows + "r");
    const row = await lines.nth(2).boundingBox();
    if (!row) throw new Error("Missing third Vim row");
    await page.mouse.click(row.x + 3, row.y + row.height / 2);
    await vim.forward("\x1b[<0;1;3M\x1b[<0;1;3m");
    await ansi.input.press("r");
    await ansi.input.press("Z");
    await vim.forward("rZ");
    await expect
      .poll(async () => {
        await vim.receive();
        return await lines.nth(2).textContent();
      })
      .toMatch(/^ZWB-3\s*$/);
    await ansi.input.press("G");
    await vim.forward("G");
    await expect
      .poll(async () => {
        await vim.receive();
        return await ansi.rows.textContent();
      })
      .toContain("SWB-80");
    await expect(ansi.rows).not.toContainText("ZWB-3");
    await page.keyboard.type(":qa!");
    await ansi.input.press("Enter");
    await vim.forward(":qa!\r");
    await vim.finish();
    expect(vim.output).toContain("\x1b[?1049l");
    await expect(ansi.rows).toContainText("BEFORE VIM");
    await expect(ansi.rows).not.toContainText("SWB-80");
  } finally {
    await vim.dispose();
  }
});

test("paired PTY resizes through session control without sending terminal bytes", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    device: {
      ...fixtureDevice,
      fingerprint: {
        transport: "pty",
        evidence: "unreliable",
        topologyPath: "swb-pty:fixture:0",
      },
    },
  });
  await page.goto("./#/");
  const ansi = await showAnsi(page);
  const calls = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) => call.actionId === "session.terminalSize",
      ),
    );
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  const resize = ansi.viewer.getByRole("switch", { name: "Resize paired PTY" });
  const csi = ansi.viewer.getByRole("switch", { name: "Send CSI window size" });
  await expect(resize).toBeEnabled();
  expect(await calls()).toEqual([]);
  await resize.click();
  const confirmed = async () => {
    const [cols, rows] = await terminalGeometry(ansi.viewer, ansi.rows);
    await expect(ansi.viewer).toContainText(`Paired PTY: ${cols} × ${rows}`);
    return { kind: "resize", cols: Number(cols), rows: Number(rows) };
  };
  const initial = await confirmed();
  await expect(csi).not.toBeChecked();
  await page.setViewportSize({ width: 950, height: 650 });
  await expect
    .poll(() => ansi.rows.locator(":scope > div").count())
    .toBeLessThan(initial.rows);
  const small = await confirmed();
  expect(small.cols).toBeLessThan(initial.cols);
  await resize.click();
  await expect(resize).not.toBeChecked();
  await page.setViewportSize({ width: 1240, height: 900 });
  await expect
    .poll(() => ansi.rows.locator(":scope > div").count())
    .toBeGreaterThan(small.rows);
  await delay(400);
  const requests = await calls();
  expect(requests.map((call) => call.params)).toEqual([
    { kind: "probe" },
    initial,
    small,
  ]);
  for (const call of requests)
    expect(call).toMatchObject({
      expectedRevision: "1",
      executionMode: "interactive",
      target: { kind: "session", id: "session", sessionEpoch: "1" },
    });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("real Vim redraws on a Linux PTY after each agreed CSI size report", async ({
  page,
}) => {
  test.skip(
    process.env.SWB_TEST_CURSES !== "1" || process.env.SWB_TEST_VIM !== "1",
    "Requires isolated Linux Vim and Python",
  );
  const ansi = await openAnsi(page);
  await ansi.feed("BEFORE RESIZE\r\n");
  await expect(ansi.rows).toContainText("BEFORE RESIZE");
  const lines = ansi.rows.locator(":scope > div");
  const peer = startResizableVim(page, ansi.feed);
  async function checkSize() {
    const [width, height] = await terminalGeometry(ansi.viewer, ansi.rows);
    const cols = Number(width),
      rows = Number(height);
    await peer.forward(`\x1b[8;${rows};${cols}t`);
    // Read Vim's own &columns and &lines on the status line above its command line.
    await expect
      .poll(async () => {
        await peer.receive();
        return lines.nth(rows - 2).textContent();
      })
      .toContain(`SWB:${cols}x${rows}`);
    return { cols, rows };
  }
  try {
    await ansi.viewer
      .getByRole("switch", { name: "Send keyboard input" })
      .click();
    await ansi.viewer
      .getByRole("switch", { name: "Send CSI window size" })
      .click();
    const initial = await checkSize();
    await page.setViewportSize({ width: 950, height: 650 });
    await expect.poll(() => lines.count()).toBeLessThan(initial.rows);
    const small = await checkSize();
    expect(small.cols).toBeLessThan(initial.cols);
    await page.setViewportSize({ width: 1240, height: 900 });
    await expect.poll(() => lines.count()).toBeGreaterThan(small.rows);
    const large = await checkSize();
    expect(large.cols).toBeGreaterThan(small.cols);
    await ansi.input.focus();
    await page.keyboard.type(":qa!");
    await ansi.input.press("Enter");
    await peer.forward(":qa!\r");
    await peer.finish();
    await expect(ansi.rows).toContainText("BEFORE RESIZE");
    await expect(ansi.rows).not.toContainText("SWB:");
  } finally {
    await peer.dispose();
  }
});

test("fixed ANSI viewport keeps whole rows across display scales without sending", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  await ansi.feed("STATIC-TERM");
  await expect(ansi.rows).toContainText("STATIC-TERM");
  const screen = ansi.viewer.locator(".workbench-ansi-screen");
  const lines = ansi.rows.locator(":scope > div");
  const height = await lines
    .first()
    .evaluate((row) => row.getBoundingClientRect().height);
  const fixedHeight = Math.ceil(height * 15);
  await screen.evaluate((element, size) => {
    element.style.height = size + "px";
  }, fixedHeight);
  await expect(lines).toHaveCount(15);
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await expect(
    ansi.viewer.getByRole("switch", { name: "Send CSI window size" }),
  ).not.toBeChecked();
  // CDP 只覆盖像素比。模拟系统另发 resize，xterm 会重测行高，外框保持不变。
  await checkDisplayScale(
    page,
    [1.25, 1.5, 1.75, 2, 1, 2, 1],
    async (ratio) => {
      await page.evaluate(() => window.dispatchEvent(new Event("resize")));
      await expect
        .poll(
          () =>
            screen.evaluate((area, expectedHeight) => {
              const bounds = area.getBoundingClientRect();
              const last = area
                .querySelector(".xterm-rows > div:last-child")!
                .getBoundingClientRect();
              const gap = bounds.bottom - last.bottom;
              return (
                bounds.height === expectedHeight &&
                gap >= -1 &&
                gap < last.height + 1
              );
            }, fixedHeight),
          { message: "Last row visible at " + ratio },
        )
        .toBe(true);
      if (ratio === 1) await expect(lines).toHaveCount(15);
      await expect(ansi.rows).toContainText("STATIC-TERM");
    },
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("ANSI full-screen peer redraws from the reported size after shrink and grow", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const lines = ansi.rows.locator(":scope > div");
  const summary = ansi.viewer.locator(".workbench-ansi-history summary");
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  await ansi.feed("MAIN\x1b[?1049h\x1b[?25l");
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  expect(await writes()).toEqual([]);
  await ansi.viewer
    .getByRole("switch", { name: "Send CSI window size" })
    .click();

  // Parse the agreed stream independently of TX chunk boundaries and local geometry.
  const frames: string[] = [];
  const stream = async () =>
    Buffer.concat(
      (await writes()).map((chunk) => Buffer.from(chunk, "base64")),
    );
  async function redraw() {
    await expect
      .poll(
        async () => (await stream()).toString("latin1").split("t").length - 1,
      )
      .toBe(frames.length + 1);
    const reports = (await stream()).toString("latin1").split("\x1b[8;");
    expect(reports.shift()).toBe("");
    expect(reports).toHaveLength(frames.length + 1);
    const size = reports.at(-1)!.match(/^([1-9]\d{0,4});([1-9]\d{0,4})t$/);
    if (!size) throw new Error("Invalid CSI window size");
    const rows = Number(size[1]),
      cols = Number(size[2]);
    expect(rows).toBeGreaterThan(3);
    expect(cols).toBeGreaterThan(16);
    expect(cols).toBeLessThan(1000);
    frames.push(cols + " " + rows);
    const title = "STATUS " + cols + "x" + rows;
    const footer = "[" + "-".repeat(cols - 2) + "]";
    await ansi.feed("\x1b[2J\x1b[H" + title + "\x1b[" + rows + ";1H" + footer);
    await expect(summary).toContainText(cols + " × " + rows);
    await expect(lines).toHaveCount(rows);
    await expect(lines.first()).toHaveText(title);
    await expect(lines.last()).toHaveText(footer);
    return { cols, rows };
  }
  const initial = await redraw();
  await page.setViewportSize({ width: 950, height: 650 });
  const small = await redraw();
  expect(small.cols).toBeLessThan(initial.cols);
  expect(small.rows).toBeLessThan(initial.rows);
  await page.setViewportSize({ width: 1240, height: 900 });
  const large = await redraw();
  expect(large.cols).toBeGreaterThan(small.cols);
  expect(large.rows).toBeGreaterThan(small.rows);
  await ansi.feed("\x1b[?25h\x1b[?1049l");
  await expect(ansi.rows).toContainText("MAIN");
  await expect(ansi.rows).not.toContainText("STATUS");
  const all = await stream();
  expect(all.toString("latin1")).toBe(
    frames
      .map((frame) => {
        const [width, height] = frame.split(" ");
        return "\x1b[8;" + height + ";" + width + "t";
      })
      .join(""),
  );
  if (process.platform === "linux") {
    const peer = spawnSync(
      "python3",
      ["-I", "-B", "scripts/fixtures/ansi-size-peer.py"],
      {
        input: all,
        encoding: "utf8",
        timeout: 5000,
      },
    );
    expect(peer.status, peer.error?.message ?? peer.stderr).toBe(0);
    expect(peer.stdout.trim().split("\n")).toEqual(frames);
  }
});

for (const language of ["en", "zh"] as const) {
  test(`terminal one-shot size reply preserves the viewport and never inherits a held action (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await seedWorkbenchFixture(page, {
      sidebarCollapsed: true,
      language,
      theme: zh ? "light" : "dark",
    });
    await page.goto("./#/");
    const ansi = await showAnsi(page, zh);
    await page.goto("./#/terminal");
    await page.setViewportSize({ width: zh ? 420 : 760, height: 560 });
    const keys = page.getByRole("switch", {
      name: zh ? "发送按键" : "Send keyboard input",
    });
    const history = page.locator(".workbench-ansi-history");
    const once = page.getByRole("button", {
      name: zh ? "发送一次尺寸" : "Send size once",
    });
    const receipt = page.getByText(
      zh ? /^Host 最近写入 CSI/ : /^Last Host write: CSI/,
    );
    const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
    await keys.click();
    await ansi.feed("READY\r\n");
    await expect(
      page.locator(".workbench-ansi-screen .xterm-rows"),
    ).toContainText("READY");
    const geometry = async () =>
      (await history.innerText()).match(/(\d+) × (\d+)/)?.[0];
    await expect.poll(geometry).toBeTruthy();
    const initial = await geometry();
    if (!initial) throw new Error("Missing terminal geometry");
    const [cols, rows] = initial.split(" × ");
    const expected = [
      Buffer.from("\x1b[8;" + rows + ";" + cols + "t").toString("base64"),
    ];
    await ansi.feed("\x1b[18t");
    await expect(once).toBeEnabled();
    await once.focus();
    await page.screenshot({ path: info.outputPath("size-query.png") });
    expect(await writes()).toEqual([]);
    expect(await geometry()).toBe(initial);
    await page.keyboard.down("Enter");
    try {
      await expect(once).toBeHidden();
      await page.keyboard.down("Enter");
      await expect(receipt).toBeFocused();
      await page.screenshot({ path: info.outputPath("size-written.png") });
      expect(await geometry()).toBe(initial);
      expect(await writes()).toEqual(expected);
      await ansi.feed("\x1b[18t");
      await expect(once).toBeEnabled();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await once.hover();
    await page.mouse.down();
    try {
      await keys.press("Enter");
      await expect(keys).not.toBeChecked();
      await expect(once).toBeHidden();
    } finally {
      await page.mouse.up();
    }
    await keys.click();
    await expect(keys).toBeChecked();
    await expect(once).toBeHidden();
    await expect(history).toContainText(initial);
    expect(await writes()).toEqual(expected);
  });
}

test("ANSI answers a split CSI 18t query only on explicit one-shot consent", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const summary = ansi.viewer.locator(".workbench-ansi-history summary");
  const request = ansi.viewer.getByText(/Peer requested the window size/);
  const once = ansi.viewer.getByRole("button", { name: "Send size once" });
  const report = ansi.viewer.getByRole("switch", {
    name: "Send CSI window size",
  });
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  const expected: string[] = [];
  async function replyOnce() {
    await expect(request).toBeVisible();
    await expect(once).toBeEnabled();
    await expect(report).not.toBeChecked();
    await expect(summary).toContainText(/\d+ × \d+/);
    await delay(200);
    expect(await writes()).toEqual(expected);
    const size = (await summary.innerText()).match(/(\d+) × (\d+)/);
    if (!size) throw new Error("Missing terminal geometry");
    const [, cols, rows] = size;
    await expect(ansi.rows.locator(":scope > div")).toHaveCount(Number(rows));
    await once.focus();
    await page.keyboard.press("Enter");
    await expect(once).toBeFocused();
    expected.push(
      Buffer.from("\x1b[8;" + rows + ";" + cols + "t").toString("base64"),
    );
    await expect.poll(writes).toEqual(expected);
    await expect(ansi.viewer.getByText(/^Last Host write: CSI/)).toHaveText(
      "Last Host write: CSI 8;" + rows + ";" + cols + "t · Peer unconfirmed",
    );
    await expect(once).toBeDisabled();
    await expect(once).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(summary).toContainText(cols + " × " + rows);
    await expect(report).not.toBeChecked();
    return cols;
  }

  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await expect(once).toBeDisabled();
  await ansi.feed("\x1b[18;1t\x1b[8;99;199tREADY");
  await expect(ansi.rows).toContainText("READY");
  await expect(request).toHaveCount(0);
  await ansi.feed("\x1b[1");
  await expect(request).toHaveCount(0);
  await ansi.feed("8t");
  await expect(once).toBeEnabled();
  await summary.focus();
  await page.keyboard.down("Enter");
  try {
    await once.focus();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(once).toBeEnabled();
  expect(await writes()).toEqual([]);
  // Close the history opened by the first Enter before measuring the grid.
  await summary.press("Enter");
  const firstCols = await replyOnce();

  await page.setViewportSize({ width: 950, height: 650 });
  await expect(summary).not.toContainText(firstCols + " × ");
  await delay(200);
  expect(await writes()).toEqual(expected);
  await ansi.feed("\x1b[18t");
  expect(await replyOnce()).not.toBe(firstCols);
});

test("ANSI size queries expire on keyboard revocation, RX gaps and TX gate changes", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  const ansi = await showAnsi(page);
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  const once = ansi.viewer.getByRole("button", { name: "Send size once" });
  await ansi.feed("\x1b[18tBEFORE");
  await expect(ansi.rows).toContainText("BEFORE");
  await keyboard.click();
  await expect(once).toBeDisabled();
  await ansi.feed("\x1b[18t");
  await expect(once).toBeEnabled();
  await keyboard.click();
  await keyboard.click();
  await expect(once).toBeDisabled();
  await ansi.feed("\x1b[18t");
  await expect(once).toBeEnabled();
  await ansi.feed("AFTER GAP", true);
  await expect(ansi.rows).toContainText("AFTER GAP");
  await expect(once).toBeDisabled();
  await ansi.feed("\x1b[18t");
  await expect(once).toBeEnabled();
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });
  await expect(keyboard).toBeDisabled();
  await expect(once).toHaveCount(0);
  await publishSessionChange(page, 3);
  await keyboard.click();
  await expect(once).toBeDisabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("ANSI reports local window sizes only after explicit session consent", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  const report = ansi.viewer.getByRole("switch", {
    name: "Send CSI window size",
  });
  const renderedRows = () => ansi.rows.locator(":scope > div").count();
  const sent = async () => {
    const chunks = await page.evaluate(() => window.workbenchFixture.sentBytes);
    return Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk, "base64")),
    ).toString();
  };
  const reports = async () => (await sent()).split("\x1b[8;").slice(1);
  await expect(report).toHaveCount(0);
  await keyboard.click();
  await expect(report).not.toBeChecked();
  await expect(report).toHaveAccessibleDescription(
    /only if the peer accepts CSI/,
  );
  const receipt = ansi.viewer.getByText(/^Last Host write: CSI/);
  await expect(receipt).toHaveCount(0);
  const originalRows = await renderedRows();
  await page.setViewportSize({ width: 950, height: 650 });
  await expect.poll(renderedRows).not.toBe(originalRows);
  await delay(200);
  expect(await sent()).toBe("");

  await report.click();
  await expect.poll(reports).toHaveLength(1);
  const [initial] = await reports();
  expect(initial).toMatch(/^\d+;\d+t$/);
  expect(Number(initial!.split(";")[0])).toBe(await renderedRows());
  await expect(receipt).toHaveText(
    "Last Host write: CSI 8;" + initial + " · Peer unconfirmed",
  );

  await page.setViewportSize({ width: 1160, height: 760 });
  await expect.poll(reports).toHaveLength(2);
  const changed = (await reports())[1]!;
  expect(changed).toMatch(/^\d+;\d+t$/);
  expect(Number(changed.split(";")[0])).toBe(await renderedRows());
  expect(changed.split(";")[1]).not.toBe(initial!.split(";")[1]);
  await expect(receipt).toHaveText(
    "Last Host write: CSI 8;" + changed + " · Peer unconfirmed",
  );

  await ansi.feed("\x1b[8;99;199tDEVICE");
  await expect(ansi.rows).toContainText("DEVICE");
  expect(await renderedRows()).not.toBe(99);
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("button", { name: "Freeze", exact: true }).click();
  await page.setViewportSize({ width: 1030, height: 705 });
  await expect(report).toHaveCount(0);
  await expect(receipt).toHaveCount(0);
  await delay(200);
  expect(await reports()).toHaveLength(2);
  await receive.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(keyboard).not.toBeChecked();
});

for (const language of ["zh", "en"] as const) {
  test(`terminal local echo keeps tools aligned and typed bytes separate (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize({ width: 1120, height: 740 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      motion: "reduced",
    });
    await page.goto("./#/");
    const ansi = await showAnsi(page, zh);
    await page.goto("./#/terminal");
    const toolbar = page.locator(".workbench-ansi-tools");
    const keys = toolbar.getByRole("switch");
    await keys.click();
    await expect(keys).toBeChecked();
    const screen = page.locator(".workbench-ansi-screen");
    await ansi.feed("READY>");
    await expect(screen.locator(".xterm-rows")).toContainText("READY>");
    const search = toolbar.locator(".workbench-ansi-search");
    const position = await search.boundingBox();
    const original = await screen.boundingBox();
    expect(position).not.toBeNull();
    const footer = page.locator(".workbench-stream-totals");
    const totals = await footer.boundingBox();
    const echoLabel = zh ? "本地键入回显" : "Local keyboard echo";
    const transcript = page
      .getByRole("region", { name: echoLabel })
      .locator("pre");
    await toolbar.locator(".ansi-input-settings").click();
    await page.getByRole("switch", { name: echoLabel }).click();
    await expect(screen.locator(".xterm-helper-textarea")).toBeFocused();
    const command = "read " + "0123456789abcdef".repeat(8) + " END";
    await page.keyboard.type(command);
    await expect(transcript).toHaveText(command);
    await expect(screen.locator(".xterm-rows")).not.toContainText("01234567");
    await page.screenshot({
      path: info.outputPath("local-echo.png"),
      animations: "disabled",
    });
    expect(await search.boundingBox()).toEqual(position);
    expect(await footer.boundingBox()).toEqual(totals);
    await expect(transcript).toBeInViewport({ ratio: 1 });
    const overflow = () =>
      transcript.evaluate((node) => node.scrollHeight - node.clientHeight);
    expect(await overflow()).toBeLessThanOrEqual(1);
    await page.setViewportSize({ width: 420, height: 460 });
    await expect(transcript).toBeInViewport({ ratio: 1 });
    await expect(search).toBeInViewport({ ratio: 1 });
    expect(await overflow()).toBeGreaterThan(1);
    await expect
      .poll(() =>
        transcript.evaluate(
          (node) => node.scrollHeight - node.clientHeight - node.scrollTop,
        ),
      )
      .toBeLessThanOrEqual(1);
    await page.screenshot({
      path: info.outputPath("echo-compact.png"),
      animations: "disabled",
    });
    await page.setViewportSize({ width: 1120, height: 740 });
    await keys.click();
    await expect(transcript).toHaveCount(0);
    await expect.poll(() => screen.boundingBox()).toEqual(original);
    expect(await footer.boundingBox()).toEqual(totals);
    const chunks = await page.evaluate(() => window.workbenchFixture.sentBytes);
    expect(
      Buffer.concat(
        chunks.map((chunk) => Buffer.from(chunk, "base64")),
      ).toString(),
    ).toBe(command);
  });
}

test("ANSI local echo keeps typed input separate from the device and screen export", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  const localEcho = ansi.viewer.getByRole("switch", {
    name: "Local keyboard echo",
  });
  const transcript = ansi.viewer
    .getByRole("region", { name: "Local keyboard echo" })
    .locator("pre");
  const sent = async () => {
    const chunks = await page.evaluate(() => window.workbenchFixture.sentBytes);
    return Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk, "base64")),
    ).toString();
  };
  await ansi.feed("READY>");
  await expect(ansi.rows).toContainText("READY>");
  await expect(localEcho).toHaveCount(0);
  await keyboard.click();
  await ansi.input.press("q");
  await expect(transcript).toHaveCount(0);

  await localEcho.click();
  await expect(ansi.input).toBeFocused();
  await page.keyboard.type("local-echo-X");
  await ansi.input.press("Backspace");
  await page.keyboard.type("9");
  await ansi.input.press("Enter");
  await page.keyboard.type("private-tail");
  await expect
    .poll(() => transcript.textContent())
    .toBe("local-echo-9\nprivate-tail");
  await expect.poll(sent).toBe("qlocal-echo-X\x7f9\rprivate-tail");
  await expect(ansi.rows).not.toContainText("local-echo-9");

  await ansi.feed("\r\nDEVICE: local-echo-9");
  await expect(ansi.rows).toContainText("DEVICE: local-echo-9");
  await expect(transcript).not.toContainText("DEVICE");
  await ansi.viewer
    .getByRole("button", { name: "Export ANSI screen with colors" })
    .click();
  const saved = () =>
    page.evaluate(
      () => window.workbenchFixture.savedTextExports.at(-1)?.content,
    );
  await expect.poll(saved).toContain("DEVICE: local-echo-9");
  expect(await saved()).not.toContain("private-tail");

  await localEcho.click();
  await expect(transcript).toHaveCount(0);
  await localEcho.click();
  await expect(transcript).toBeEmpty();
  await page.keyboard.type("cleared-on-freeze");
  await expect(transcript).toHaveText("cleared-on-freeze");
  await page
    .getByRole("region", { name: "Receive", exact: true })
    .getByRole("button", { name: "Freeze", exact: true })
    .click();
  await expect(transcript).toHaveCount(0);
  await expect(localEcho).toHaveCount(0);
});

test("ANSI local echo clears when keyboard sending stops or the TX gate closes", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    watchSessionChanges: true,
  });
  await page.goto("./#/");
  const ansi = await showAnsi(page);
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  const echo = ansi.viewer.getByRole("switch", { name: "Local keyboard echo" });
  const transcript = ansi.viewer
    .getByRole("region", { name: "Local keyboard echo" })
    .locator("pre");
  const enable = async () => {
    await expect(keyboard).not.toBeChecked();
    await keyboard.click();
    await expect(echo).not.toBeChecked();
    await echo.click();
    await expect(transcript).toBeEmpty();
  };
  await enable();
  await ansi.input.press("a");
  await expect(transcript).toHaveText("a");
  await keyboard.click();
  await expect(transcript).toHaveCount(0);
  await enable();
  await ansi.input.press("b");
  await expect(transcript).toHaveText("b");
  await publishSessionChange(page, 2, { txGate: "configuration_pending" });
  await expect(transcript).toHaveCount(0);
  await expect(keyboard).toBeDisabled();
  await publishSessionChange(page, 3);
  await enable();
  await ansi.input.press("c");
  await expect(transcript).toHaveText("c");
  await publishSessionChange(page, 4, { configurationRevision: "2" });
  await expect(transcript).toHaveCount(0);
  await enable();
  await expect(ansi.rows).toHaveText("");
});

for (const language of ["en", "zh"] as const) {
  test(
    "ANSI paste discloses line endings without exposing the clipboard (" +
      language +
      ")",
    async ({ page, context }, info) => {
      const zh = language === "zh";
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.setViewportSize(
        zh ? { width: 440, height: 650 } : { width: 1140, height: 760 },
      );
      await seedWorkbenchFixture(page, {
        sidebarCollapsed: true,
        language,
        theme: zh ? "light" : "dark",
        watchSessionChanges: true,
      });
      await page.goto("./#/");
      const ansi = await showAnsi(page, zh);
      const keyboard = ansi.viewer.getByRole("switch", {
        name: zh ? "发送键盘输入" : "Send keyboard input",
      });
      await keyboard.click();
      const name = zh ? "发送粘贴内容" : "Send paste";
      const group = ansi.viewer.getByRole("group", { name });
      const send = group.getByRole("button", { name });
      const hint = group.getByRole("status");
      async function paste(text: string) {
        await ansi.input.focus();
        await page.evaluate(
          (value) => navigator.clipboard.writeText(value),
          text,
        );
        await ansi.input.press("ControlOrMeta+v");
        await expect(group).toBeFocused();
      }
      const reveal = group.getByRole("button", {
        name: zh ? "查看正文" : "Show text",
      });
      await paste("demo_A\n\tB\n");
      await expect(hint).toContainText("Virtual serial");
      await expect(hint).toContainText(zh ? "行数 2" : "Lines 2");
      await expect(hint).toContainText(
        zh ? "其他控制字符 1" : "Other controls 1",
      );
      await expect(send).toHaveAccessibleDescription(
        zh ? /末尾有回车.*可能执行命令/ : /Ends with CR.*may run commands/,
      );
      await expect(group).not.toContainText("demo_A");
      await expect(group.locator("pre")).toHaveCount(0);
      await expect(hint).toBeInViewport();
      const intervals = group.getByRole("combobox");
      await expect(intervals).toHaveCount(2);
      for (const interval of await intervals.all()) {
        expect(
          await interval.evaluate((button) => {
            const label = button.closest("label");
            const caption = label?.firstElementChild;
            if (!label || !caption || caption.contains(button)) return false;
            const text = caption.getBoundingClientRect();
            const trigger = button.getBoundingClientRect();
            const lineHeight = parseFloat(getComputedStyle(caption).lineHeight);
            return (
              text.height <= lineHeight + 1 &&
              (trigger.left >= text.right - 1 ||
                trigger.top >= text.bottom - 1) &&
              trigger.right <= label.getBoundingClientRect().right + 1
            );
          }),
        ).toBe(true);
      }
      await page.screenshot({
        path: info.outputPath("paste-hidden-" + language + ".png"),
      });
      await page.keyboard.press("Tab");
      await expect(reveal).toBeFocused();
      await reveal.press("Enter");
      const body = group.locator("pre");
      await expect(body).toHaveText("demo_A\\r\n\\tB\\r\n");
      expect(
        await group.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await send.focus();
      await expect(send).toBeInViewport();
      await page.screenshot({
        path: info.outputPath("paste-revealed-" + language + ".png"),
      });
      await auditAccessibility(page, info, "paste-" + language);
      expect(
        await send.evaluate((button) =>
          button.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              isComposing: true,
              bubbles: true,
              cancelable: true,
            }),
          ),
        ),
      ).toBe(false);
      await intervals.first().click();
      await page.keyboard.press("Escape");
      await expect(intervals.first()).toBeFocused();
      await expect(group).toBeVisible();
      await send.press("Escape");
      await expect(group).toHaveCount(0);
      await expect(ansi.input).toBeFocused();
      await paste("private");
      await expect(body).toHaveCount(0);
      await expect(hint).not.toContainText("CR");
      await reveal.click();
      await expect(body).toHaveText("private");
      await paste("private");
      await expect(body).toHaveCount(0);
      await reveal.click();
      await paste("replacement\n");
      await expect(body).toHaveCount(0);
      await expect(group).not.toContainText("replacement");
      await publishSessionChange(page, 2, { txGate: "configuration_pending" });
      await expect(group).toHaveCount(0);
      await expect(keyboard).toBeDisabled();
      await publishSessionChange(page, 3);
      await expect(keyboard).toBeEnabled();
      await expect(keyboard).not.toBeChecked();
      await keyboard.click();
      await paste("do-not-send");
      await publishSessionChange(page, 4, { configurationRevision: "2" });
      await expect(group).toHaveCount(0);
      await expect(keyboard).not.toBeChecked();
      expect(
        await page.evaluate(() =>
          window.workbenchFixture.invocations.filter(
            (call) =>
              call.actionId === "transfer.paste" ||
              call.actionId === "session.tx",
          ),
        ),
      ).toEqual([]);
    },
  );
}

for (const language of ["en", "zh"] as const) {
  test(
    "ANSI paste shortcut never becomes terminal data when paste disappears (" +
      language +
      ")",
    async ({ page, context }, info) => {
      const zh = language === "zh";
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      if (zh) await page.setViewportSize({ width: 440, height: 650 });
      await seedWorkbenchFixture(page, {
        sidebarCollapsed: true,
        language,
        theme: zh ? "light" : "dark",
      });
      await page.goto("./#/");
      const ansi = await showAnsi(page, zh);
      const keyboard = ansi.viewer.getByRole("switch", {
        name: zh ? "发送键盘输入" : "Send keyboard input",
      });
      const group = ansi.viewer.getByRole("group", {
        name: zh ? "发送粘贴内容" : "Send paste",
      });
      await keyboard.click();
      await page.evaluate(() => navigator.clipboard.writeText("private\n"));
      await ansi.input.press("ControlOrMeta+v");
      await expect(group).toBeFocused();
      await group
        .getByRole("button", { name: zh ? "查看正文" : "Show text" })
        .click();
      await expect(group).toContainText("private");
      await page.evaluate(() =>
        window.workbenchFixture.setPasteAvailable(false),
      );
      await expect(group).toHaveCount(0);
      await expect(keyboard).toBeChecked();
      await expect(keyboard).toBeFocused();
      const unavailable = ansi.viewer.getByText(
        zh
          ? "终端粘贴不可用，可粘贴到发送区。"
          : "Paste is unavailable. Use the send draft instead.",
        { exact: true },
      );
      await expect(unavailable).toBeInViewport();
      await ansi.input.focus();
      await page.keyboard.press("ControlOrMeta+v");
      if (process.platform !== "darwin")
        await page.keyboard.press("Shift+Insert");
      await page.keyboard.press("x");
      await page.screenshot({
        path: info.outputPath("paste-off-" + language + ".png"),
      });
      await expect
        .poll(async () => Array.from(await terminalWrites(page)))
        .toEqual([120]);
      await expect(ansi.viewer).not.toContainText("private");
      await expect(group).toHaveCount(0);
      await page.evaluate(() =>
        window.workbenchFixture.setPasteAvailable(true),
      );
      await expect(unavailable).toHaveCount(0);
      await expect(group).toHaveCount(0);
      await page.keyboard.press("ControlOrMeta+v");
      await expect(group).toBeFocused();
      await expect(group).not.toContainText("private");
      await page.keyboard.press("Escape");
      await expect(ansi.input).toBeFocused();
      expect(
        await page.evaluate(() =>
          window.workbenchFixture.invocations.filter(
            (call) => call.actionId === "transfer.paste",
          ),
        ),
      ).toEqual([]);
    },
  );
}

test("ANSI paste requires a fresh confirmation after a peer mode change", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 950, height: 650 });
  const ansi = await openAnsi(page, "dark");
  await ansi.feed("\x1b[?2004hREADY");
  await expect(ansi.rows).toContainText("READY");
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await page.evaluate(() => navigator.clipboard.writeText("echo 7\n"));
  await ansi.input.press("ControlOrMeta+v");
  const group = ansi.viewer.getByRole("group", { name: "Send paste" });
  const send = group.getByRole("button", { name: "Send paste" });
  const writes = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        (call) =>
          call.actionId === "transfer.paste" || call.actionId === "session.tx",
      ),
    );
  await expect(group.getByRole("status")).toContainText("Bytes to send 19");
  await expect(group.getByRole("status")).toContainText("Ends with CR");
  await expect(group.getByRole("status")).not.toContainText("may run commands");
  await ansi.feed("\x1b[?2004lCHANGED");
  await expect(ansi.rows).toContainText("CHANGED");
  await send.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(group.getByRole("status")).toContainText(
      "Paste mode changed. Review and confirm again.",
    );
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  expect(await writes()).toEqual([]);
  await expect(send).toBeFocused();
  await expect(send).toHaveAccessibleDescription(
    /Bytes to send 7.*Paste mode changed.*Ends with CR.*may run commands/,
  );
  await group.screenshot({ path: test.info().outputPath("paste-mode.png") });
  await page.keyboard.press("Enter");
  await expect(ansi.viewer.getByRole("status")).toContainText(
    "Paste sent. Bytes written 7",
  );
  expect(await writes()).toMatchObject([
    {
      actionId: "transfer.paste",
      params: { bytesBase64: Buffer.from("echo 7\r").toString("base64") },
    },
  ]);
});

for (const language of ["en", "zh"] as const) {
  test(
    "ANSI shell validates pasted settings without rewriting the command (" +
      language +
      ")",
    async ({ page, context }, info) => {
      const zh = language === "zh";
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.setViewportSize(
        zh ? { width: 440, height: 650 } : { width: 1140, height: 760 },
      );
      await seedWorkbenchFixture(page, {
        sidebarCollapsed: true,
        language,
        theme: zh ? "light" : "dark",
        watchSessionChanges: true,
      });
      await page.goto("./#/");
      const ansi = await showAnsi(page, zh);
      await ansi.viewer
        .getByRole("switch", {
          name: zh ? "发送键盘输入" : "Send keyboard input",
        })
        .click();
      await page.screenshot({
        path: info.outputPath("toolbar-" + language + ".png"),
      });
      const shell = ansi.viewer.locator(".workbench-ansi-shell");
      const summary = shell.locator("summary");
      await summary.click();
      const term = shell.getByRole("textbox", { name: "TERM" });
      const rows = shell.getByLabel(zh ? "行数" : "Rows", { exact: true });
      const insert = shell.getByRole("button", {
        name: zh ? "插入 shell 设置命令" : "Insert shell settings",
      });
      const prefix = "x".repeat(64);
      async function checkInvalid(field: typeof rows, text: string) {
        await field.focus();
        await field.selectText();
        await page.evaluate(
          (value) => navigator.clipboard.writeText(value),
          text,
        );
        await field.press("ControlOrMeta+v");
        await expect(field).toHaveValue(text.replace("\n", " "));
        await expect(field).toHaveAttribute("aria-invalid", "true");
        await expect(insert).toBeDisabled();
        await expect(shell.locator("code")).toHaveText("—");
      }
      await checkInvalid(term, prefix + ";");
      await checkInvalid(term, "xterm\n256");
      await term.fill(prefix);
      await checkInvalid(rows, "1e2");
      await checkInvalid(rows, "12a4");
      await checkInvalid(rows, "3\n7");
      await checkInvalid(rows, "-");
      await expect(rows).toHaveAccessibleDescription(/65535/);
      await insert.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath("shell-invalid-" + language + ".png"),
      });
      await rows.fill("35");
      await shell
        .getByRole("button", { name: zh ? "行数 +1" : "Rows +1" })
        .click();
      await expect(rows).toHaveValue("36");
      await rows.press("ArrowUp");
      await expect(rows).toHaveValue("37");
      await rows.press("Escape");
      await expect(summary).toBeFocused();
      await expect(term).toBeHidden();
      await summary.press("Enter");
      await expect(term).toHaveValue(prefix);
      await expect(rows).toHaveValue("37");
      await expect(insert).toBeEnabled();
      await expect(insert).toHaveAccessibleDescription(
        /Virtual serial.*export TERM=.*LINES=37/,
      );
      await expect(shell.locator("code")).toContainText("TERM=" + prefix);
      expect(
        await shell.evaluate(
          (element) => element.scrollWidth - element.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      expect(
        await shell
          .getByRole("status")
          .evaluate((element) => element.scrollWidth - element.clientWidth),
      ).toBeLessThanOrEqual(1);
      await insert.scrollIntoViewIfNeeded();
      await page.screenshot({
        path: info.outputPath("shell-ready-" + language + ".png"),
      });
      const fields = await shell
        .locator('input,[data-slot="select-trigger"]')
        .evaluateAll((elements) =>
          elements.map((element) => {
            const rect = element.getBoundingClientRect();
            return [rect.y, rect.height];
          }),
        );
      expect(fields).toHaveLength(4);
      expect(fields[0]).toEqual(fields[1]);
      expect(fields[2]).toEqual(fields[3]);
      await auditAccessibility(page, info, "shell-" + language);
      await publishSessionChange(page, 2, { configurationRevision: "2" });
      await expect(shell).toHaveCount(0);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    },
  );
}

test("terminal shell popup keeps the preview and inserts it once without Enter", async ({
  page,
}, info) => {
  await openAnsi(page, "dark");
  await page.goto("./#/terminal");
  await page.setViewportSize({ width: 440, height: 470 });
  await page
    .getByRole("switch", { name: /^Send (keys|keyboard input)$/ })
    .click();
  const trigger = page.getByRole("button", { name: "POSIX shell settings" });
  await trigger.click();
  const shell = page.getByRole("dialog", { name: "POSIX shell settings" });
  const term = shell.getByRole("textbox", { name: "TERM" });
  await term.fill("screen-256color");
  const insert = shell.getByRole("button", { name: "Insert shell settings" });
  await insert.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("terminal-shell-narrow.png") });
  expect(
    await shell.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await insert.press("Escape");
  await expect(trigger).toBeFocused();
  await trigger.press("Enter");
  await expect(term).toHaveValue("screen-256color");
  const preview = await shell.locator("code").innerText();
  expect(preview).toContain("TERM=screen-256color");
  expect(preview).not.toMatch(/[\r\n]/);
  const writes = () => page.evaluate(() => window.workbenchFixture.sentBytes);
  for (const field of [
    term,
    shell.getByRole("spinbutton", { name: "Rows" }),
    shell.getByRole("spinbutton", { name: "Columns" }),
  ]) {
    await field.focus();
    await withComposition(page, async (compose) => {
      await compose("3");
      await expect(shell.locator("code")).toHaveText(preview);
      await insert.hover();
      await confirmWhilePressed(page, insert, async () => {
        await expect(field).toBeFocused();
        await compose("");
      });
    });
    await expect(shell.locator("code")).toHaveText(preview);
    expect(await writes()).toEqual([]);
  }
  await insert.dispatchEvent("keydown", { key: "Enter", repeat: true });
  expect(await writes()).toEqual([]);
  await insert.press("Enter");
  await expect(shell).toBeHidden();
  await expect(
    page.locator(".workbench-ansi-screen .xterm-helper-textarea"),
  ).toBeFocused();
  await expect.poll(writes).toEqual([Buffer.from(preview).toString("base64")]);
});

test("ANSI inserts session shell settings and leaves execution to the terminal Enter key", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const shell = ansi.viewer.locator(".workbench-ansi-shell");
  const sent = async () => {
    const chunks = await page.evaluate(() => window.workbenchFixture.sentBytes);
    return Buffer.concat(
      chunks.map((chunk) => Buffer.from(chunk, "base64")),
    ).toString();
  };
  await expect(shell).toHaveCount(0);
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await shell.locator("summary").click();
  const insert = shell.getByRole("button", { name: "Insert shell settings" });
  const term = shell.getByRole("textbox", { name: "TERM" });
  await term.fill("xterm;other");
  await expect(insert).toBeDisabled();
  await shell.getByRole("combobox", { name: "Color capability" }).click();
  await page.getByRole("option", { name: "24-bit true color" }).click();
  await term.fill("screen-256color");
  const rows = shell.getByRole("spinbutton", { name: "Rows" });
  const cols = shell.getByRole("spinbutton", { name: "Columns" });
  await rows.fill("37");
  await cols.fill("65536");
  await expect(insert).toBeDisabled();
  await cols.fill("112");

  const override =
    "export TERM=screen-256color COLORTERM=truecolor LINES=37 COLUMNS=112";
  await expect(shell.locator("code")).toHaveText(override);
  await term.press("Enter");
  await expect(term).toBeFocused();
  await cols.focus();
  await page.keyboard.down("Enter");
  try {
    await page.keyboard.press("Tab");
    await expect(insert).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(insert).toBeFocused();
  await expect(shell.getByRole("status")).toContainText("Preview");
  expect(await sent()).toBe("");
  await page.keyboard.down("Enter");
  await expect(shell.getByRole("status")).toContainText("Command queued");
  await expect(shell.getByRole("status")).toContainText(override);
  await expect(ansi.input).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(sent).toBe(override);

  // 在终端重新按下后仍可正常长按。
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect.poll(sent).toBe(override + "\r\r");

  await shell.getByRole("combobox", { name: "Color capability" }).click();
  await page.getByRole("option", { name: "Monochrome" }).click();
  await rows.fill("");
  await cols.fill("");
  await expect(shell.getByRole("status")).toContainText("Preview");
  await insert.click();
  const actual = (await shell.locator("code").textContent()) ?? "";
  expect(actual).toContain(
    `export TERM=vt100 COLORTERM= LINES=${await ansi.rows.locator(":scope > div").count()} COLUMNS=`,
  );
  await expect.poll(sent).toBe(override + "\r\r" + actual);

  await page
    .getByRole("region", { name: "Receive", exact: true })
    .getByRole("button", { name: "Freeze", exact: true })
    .click();
  await expect(shell).toHaveCount(0);
});

async function setWindowFocus(page: Page, focused: boolean) {
  await page.evaluate((focused) => {
    Object.defineProperty(document, "hasFocus", {
      configurable: true,
      value: () => focused,
    });
    window.dispatchEvent(new Event(focused ? "focus" : "blur"));
  }, focused);
}

async function terminalWrites(page: Page) {
  return Buffer.concat(
    (await page.evaluate(() => window.workbenchFixture.sentBytes)).map(
      (chunk) => Buffer.from(chunk, "base64"),
    ),
  );
}

test("ANSI cancels held keys and negotiated mouse gestures across window blur", async ({
  page,
}, info) => {
  const ansi = await openAnsi(page, "dark");
  await ansi.feed("\x1b[?1002;1006hREADY");
  await expect(ansi.rows).toContainText("READY");
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await ansi.viewer.getByRole("switch", { name: "Send mouse reports" }).click();
  await expect(ansi.input).toBeFocused();
  const { x, y } = await ansi.firstCell();
  const sent = () => terminalWrites(page);
  const press = "\x1b[<0;1;1M";
  const release = "\x1b[<0;1;1m";
  await page.mouse.move(x, y);
  await page.keyboard.down("Enter");
  await page.mouse.down();
  await expect.poll(sent).toEqual(Buffer.from("\r" + press));
  // 模拟窗口切走又回来，网页内部焦点元素没有更换。
  await setWindowFocus(page, false);
  await page.keyboard.press("b");
  await setWindowFocus(page, true);
  await expect(ansi.input).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.mouse.move(x + 32, y);
  await page.mouse.up();
  await page.keyboard.press("x");
  await setWindowFocus(page, false);
  await page.mouse.click(x, y);
  await setWindowFocus(page, true);
  await page.mouse.click(x, y);
  await page.screenshot({ path: info.outputPath("ansi-window-focus.png") });
  await expect
    .poll(async () => (await sent()).toString())
    .toBe("\r" + press + "x" + press + release);
});

test("ANSI only forwards negotiated mouse reports from a focused and enabled terminal", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  await ansi.feed("\x1b[?1000;1006hREADY");
  await expect(ansi.rows).toContainText("READY");
  const clickFirstCell = async () => {
    const { x, y } = await ansi.firstCell();
    await page.mouse.click(x, y);
  };
  const sent = () => terminalWrites(page);
  await clickFirstCell();
  const keyboard = ansi.viewer.getByRole("switch", {
    name: "Send keyboard input",
  });
  await keyboard.click();
  await clickFirstCell();
  expect(await sent()).toHaveLength(0);

  const mouse = ansi.viewer.getByRole("switch", { name: "Send mouse reports" });
  await expect(mouse).not.toBeChecked();
  await mouse.click();
  await expect(ansi.input).toBeFocused();
  const { x, y } = await ansi.firstCell();
  await ansi.terminal.dispatchEvent("mousedown", {
    button: 0,
    buttons: 1,
    clientX: x,
    clientY: y,
  });
  await ansi.terminal.dispatchEvent("mouseup", {
    button: 0,
    buttons: 0,
    clientX: x,
    clientY: y,
  });
  await clickFirstCell();
  const sgr = Buffer.from("\x1b[<0;1;1M\x1b[<0;1;1m");
  await expect.poll(sent).toEqual(sgr);

  await ansi.input.press("Shift+Tab");
  await expect(keyboard).toBeFocused();
  await clickFirstCell();
  await expect(ansi.input).toBeFocused();
  await ansi.feed("\x1b[?1006l\x1b[5nLEGACY");
  await expect(ansi.rows).toContainText("LEGACY");
  await clickFirstCell();
  const legacy = Buffer.from([27, 91, 77, 32, 33, 33, 27, 91, 77, 35, 33, 33]);
  await expect.poll(sent).toEqual(Buffer.concat([sgr, legacy]));
  const selectModifier = process.platform === "darwin" ? "Alt" : "Shift";
  const selection = await ansi.firstCell();
  await page.keyboard.down(selectModifier);
  await page.mouse.move(selection.x, selection.y);
  await page.mouse.down();
  await page.mouse.move(selection.x + 28, selection.y, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up(selectModifier);
  await expect(
    ansi.terminal.locator(".xterm-selection > div").first(),
  ).toBeVisible();
  expect(await sent()).toEqual(Buffer.concat([sgr, legacy]));
});

test("OSC 8 only marks usable addresses and keeps blocked replacements inert", async ({
  page,
}, info) => {
  const ansi = await openAnsi(page, "dark");
  const href = "https://example.invalid/reference;section";
  const first = "\x1b]8;id=doc;" + href + "\x1b\\Manual\r\n\x1b]";
  const rest =
    "8;;https://user@example.invalid/private\x07\x1b[32mPrivate\x1b[0m\x1b]8;;\x07\r\n\x1b]8;;file:///log.txt\x07Local\x1b]8;;\x07\r\n\x1b[4mUnderlined\x1b[24m";
  await ansi.feed(first);
  await expect(ansi.rows).toContainText("Manual");
  await ansi.feed(rest);
  await expect(ansi.rows).toContainText("Underlined");
  await ansi.viewer.getByText("Terminal links", { exact: true }).click();
  await expect(ansi.viewer.getByRole("link")).toHaveText([href]);
  const decorated = async (row: number) =>
    ansi.rows
      .locator(":scope > div")
      .nth(row)
      .evaluate((line) =>
        Array.from(line.querySelectorAll("span")).some((element) =>
          getComputedStyle(element).textDecorationLine.includes("underline"),
        ),
      );
  await expect(ansi.rows.locator(".xterm-fg-2")).toHaveText("Private");
  await page.screenshot({ path: info.outputPath("osc-addresses.png") });
  expect(await Promise.all([0, 1, 2, 3].map(decorated))).toEqual([
    true,
    false,
    false,
    true,
  ]);
  const { x, y } = await ansi.firstCell();
  await page.mouse.move(x, y);
  await expect(ansi.terminal.locator(".xterm-screen")).toHaveClass(
    /xterm-cursor-pointer/,
  );
  // 命中测试由屏幕层接管，文字单元只提供位置。
  const blocked = await ansi.rows.locator(".xterm-fg-2").boundingBox();
  if (!blocked) throw new Error("Missing blocked link label");
  const rowY = blocked.y + blocked.height / 2;
  await page.mouse.move(x, rowY);
  await expect(ansi.terminal.locator(".xterm-screen")).not.toHaveClass(
    /xterm-cursor-pointer/,
  );
  await page.mouse.click(x, rowY);
  expect(
    await page.evaluate(() => window.workbenchFixture.openedExternalLinks),
  ).toEqual([]);
  await expectOriginalRx(page, first + rest);
  expect(await terminalWrites(page)).toHaveLength(0);
});

test("OSC 8 uses the host opener for explicit mouse and keyboard activation", async ({
  page,
}, info) => {
  const ansi = await openAnsi(page);
  const href = "https://example.invalid/manual";
  const osc = (uri: string, label: string) =>
    `\x1b]8;;${uri}\x07${label}\x1b]8;;\x07`;
  await ansi.feed(
    `${osc(href, "Manual")}\r\n${osc("file:///private.txt", "Local file")}\r\n${osc("https://user@example.invalid/secret", "Credentials")}`,
  );
  await expect(ansi.rows).toContainText("Credentials");
  const opened = () =>
    page.evaluate(() => window.workbenchFixture.openedExternalLinks);
  expect(await opened()).toEqual([]);
  const { x, y } = await ansi.firstCell();
  await page.mouse.move(x, y);
  await expect(ansi.terminal.locator(".xterm-screen")).toHaveClass(
    /xterm-cursor-pointer/,
  );
  await page.mouse.click(x, y);
  await expect.poll(opened).toEqual([href]);

  const summary = ansi.viewer.getByText("Terminal links", { exact: true });
  const search = ansi.viewer.locator(".workbench-ansi-search summary");
  await expect(summary).toBeVisible();
  expect((await summary.boundingBox())?.y).toBe(
    (await search.boundingBox())?.y,
  );
  await page.screenshot({ path: info.outputPath("ansi-link-collapsed.png") });
  await summary.click();
  await expect(ansi.viewer.getByRole("link")).toHaveCount(1);
  const link = ansi.viewer.getByRole("link", { name: href });
  await link.evaluate((anchor: HTMLAnchorElement) => anchor.click());
  expect(await opened()).toEqual([href]);
  await link.focus();
  await link.dispatchEvent("compositionstart");
  await page.keyboard.press("Enter");
  await link.dispatchEvent("compositionend");
  expect(await opened()).toEqual([href]);
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.screenshot({ path: info.outputPath("ansi-link-key.png") });
  await expect.poll(opened).toEqual([href, href]);
  await link.click({ button: "middle" });
  await expect.poll(opened).toEqual([href, href, href]);
  await link.press("Escape");
  await expect(summary).toBeFocused();
  await expect(link).toBeHidden();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await opened()).toEqual([href, href, href]);
  await page.setViewportSize({ width: 410, height: 600 });
  const longUrl = "https://example.invalid/" + "p".repeat(160);
  await ansi.feed(osc(longUrl, "Reference"));
  const reference = ansi.viewer.getByRole("link", { name: longUrl });
  await reference.focus();
  await expect(reference).toBeInViewport();
  expect(
    await reference.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("ansi-link-narrow.png") });
  await ansi.feed("New continuous interval", true);
  await expect(ansi.rows).toContainText("New continuous interval");
  await expect(
    ansi.viewer.getByText("Terminal links", { exact: true }),
  ).toHaveCount(0);
});

test("incoming ANSI control requests leave the clipboard, files and serial writes under user control", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  await ansi.viewer
    .getByRole("switch", { name: "Send keyboard input" })
    .click();
  await observeTerminalEffects(page);
  const clipboardSample = Buffer.from("fixture clipboard").toString("base64");
  const label = "Visible terminal text";
  await ansi.feed("\x1b]52;c;");
  await ansi.feed(clipboardSample + "\x07");
  await ansi.feed("\x1b]52;c;?\x1b\\");
  await ansi.feed("\x1b]1337;File=inline=0:Zml4dHVyZQ==\x07");
  await ansi.feed("\x1b[32m" + label + "\x1b[0m");
  await expect(ansi.rows.locator(".xterm-fg-2")).toHaveText(label);
  await expectNoTerminalEffects(page);

  await ansi.viewer
    .getByRole("button", { name: "Export ANSI screen with colors" })
    .click();
  const saved = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports.at(-1));
  await expect
    .poll(async () => (await saved())?.name)
    .toBe("serial-workbench-ansi-screen.txt");
  const content = (await saved())?.content;
  expect(content).toContain(label);
  expect(content).toContain("\x1b[0;38;2;");
  expect(content).not.toContain("\x1b]");
  expect(content).not.toContain(clipboardSample);
  expect(
    await page.evaluate(() => window.workbenchFixture.terminalActions),
  ).toEqual(["save_text_export"]);
});

test("ANSI replay follows local sizes and discards events before a receive gap", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  const history = ansi.viewer.locator(".workbench-ansi-history");
  const summary = history.locator("summary");
  const save = history.getByRole("button", {
    name: "Export ANSI replay (asciicast v2)",
  });
  await summary.click();
  await expect(save).toBeDisabled();
  await expect(summary).toContainText(/\d+ × \d+/);
  const size = async () =>
    (await summary.innerText())
      .match(/(\d+) × (\d+)/)
      ?.slice(1)
      .map(Number);
  const originalWidth = (await size())?.[0];
  await page.setViewportSize({ width: 1120, height: 900 });
  await expect.poll(async () => (await size())?.[0]).not.toBe(originalWidth);
  const initial = await size();
  await ansi.feed("old\r\n\x1b[?1049h\x1b[?25l\x1b[HTOP");
  await expect(ansi.rows).toContainText("TOP");
  await page.setViewportSize({ width: 960, height: 720 });
  await expect.poll(async () => (await size())?.[0]).not.toBe(initial?.[0]);
  const resized = await size();
  await ansi.feed("\x1b[2;4r\x1b[4;1Hrow\r\nnext");
  await expect(ansi.rows).toContainText("next");
  await expect(ansi.rows.locator(":scope > div").first()).toHaveText("TOP");
  await ansi.feed("\x1b[?25h\x1b[?1049l");
  await expect(ansi.rows).toContainText("old");
  await save.click();
  const saved = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports);
  await expect.poll(saved).toHaveLength(1);
  const file = (await saved())[0]!;
  expect(file.name).toBe("serial-workbench-ansi.cast.txt");
  const [header, ...events] = file.content
    .trim()
    .split("\n")
    .map((line: string): unknown => JSON.parse(line));
  expect(header).toEqual({
    version: 2,
    width: initial?.[0],
    height: initial?.[1],
  });
  expect(events).toContainEqual([expect.any(Number), "r", resized?.join("x")]);
  expect(events[0]).toEqual([0, "o", "old\r\n\x1b[?1049h\x1b[?25l\x1b[HTOP"]);
  expect(events).toContainEqual([
    expect.any(Number),
    "o",
    "\x1b[2;4r\x1b[4;1Hrow\r\nnext",
  ]);
  const playerPage = await page.context().newPage();
  try {
    await playerPage.addScriptTag({
      path: fileURLToPath(
        import.meta
          .resolve("asciinema-player/dist/bundle/asciinema-player.min.js"),
      ),
    });
    await playerPage.addStyleTag({
      path: fileURLToPath(
        import.meta
          .resolve("asciinema-player/dist/bundle/asciinema-player.css"),
      ),
    });
    const player = await playerPage.evaluateHandle((data) => {
      const { AsciinemaPlayer } = window as Window & {
        AsciinemaPlayer?: typeof import("asciinema-player");
      };
      if (!AsciinemaPlayer) throw new Error("Asciinema player did not load");
      return AsciinemaPlayer.create({ data, minFrameTime: 0 }, document.body, {
        preload: true,
        fit: "none",
        controls: false,
      });
    }, file.content);
    const screen = playerPage.locator(".ap-term");
    const rows = screen.locator(".ap-row");
    const seek = async (time: number, dimensions: number[]) => {
      await player.evaluate((instance, t) => instance.seek(t), time);
      await expect(screen).toHaveCSS("--term-cols", String(dimensions[0]));
      await expect(rows).toHaveCount(dimensions[1]!);
    };
    const times = events.map((event) => {
      if (!Array.isArray(event) || typeof event[0] !== "number")
        throw new Error("Invalid cast timestamp");
      return event[0];
    });
    expect(times).toEqual([...times].sort((a, b) => a - b));
    await seek(times[1]! / 2, initial!);
    await expect(rows.first()).toHaveText("TOP");
    await seek((times.at(-2)! + times.at(-1)!) / 2, resized!);
    await expect(rows.first()).toHaveText("TOP");
    await expect(rows.nth(3)).toHaveText("next");
    await seek(times.at(-1)!, resized!);
    await expect(screen).toContainText("old");
    await expect(screen).not.toContainText("TOP");
  } finally {
    await playerPage.close();
  }
  await ansi.feed("fresh", true);
  await expect(ansi.rows).toContainText("fresh");
  await save.click();
  await expect.poll(saved).toHaveLength(2);
  expect((await saved())[1]!.content).not.toContain("old");
  expect((await saved())[1]!.content).toContain("fresh");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["en", "zh"] as const) {
  test(
    "ANSI history keeps held Enter out of settings, search and exports (" +
      language +
      ")",
    async ({ page }, info) => {
      const zh = language === "zh";
      await page.setViewportSize(
        zh ? { width: 440, height: 650 } : { width: 1140, height: 760 },
      );
      await seedWorkbenchFixture(page, {
        sidebarCollapsed: true,
        language,
        theme: zh ? "light" : "dark",
      });
      await page.goto("./#/");
      const ansi = await showAnsi(page, zh);
      const history = ansi.viewer.locator(".workbench-ansi-history");
      const summary = history.locator("summary");
      const search = ansi.viewer.locator(".workbench-ansi-search");
      const openSearch = search.locator("summary");
      const limit = history.getByRole("spinbutton", {
        name: zh ? "回滚行数上限" : "Scrollback limit",
      });
      const replay = history.getByRole("button", { name: /asciicast/ });
      const colors = ansi.viewer.getByRole("button", {
        name: zh ? "导出 ANSI 彩色屏幕" : "Export ANSI screen with colors",
      });
      const saved = () =>
        page.evaluate(() =>
          window.workbenchFixture.savedTextExports.map((file) => file.name),
        );
      await ansi.feed("needle needle\r\n");
      await expect(ansi.rows).toContainText("needle");
      const held = async (target: Locator) => {
        await ansi.input.focus();
        await page.keyboard.down("Enter");
        try {
          await target.focus();
          await expect(target).toBeFocused();
          await page.keyboard.down("Enter");
        } finally {
          await page.keyboard.up("Enter");
        }
      };
      const sameRow = async (left: Locator, right: Locator) => {
        await page.evaluate(() => document.fonts.ready);
        const [a, b] = await Promise.all([
          left.boundingBox(),
          right.boundingBox(),
        ]);
        if (!a || !b) throw new Error("Missing terminal control");
        expect(Math.abs(a.y - b.y)).toBeLessThan(2);
        expect(a.x + a.width).toBeLessThanOrEqual(b.x + 1);
      };
      await sameRow(summary, openSearch);
      await page.screenshot({
        path: info.outputPath("rest-" + language + ".png"),
      });
      await summary.click();
      await expect(replay).toBeEnabled();
      await limit.fill("0");
      await page.screenshot({
        path: info.outputPath("history-" + language + ".png"),
      });
      expect(
        await limit.evaluate((field) =>
          field.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "Enter",
              isComposing: true,
              bubbles: true,
              cancelable: true,
            }),
          ),
        ),
      ).toBe(false);
      await limit.dispatchEvent("keydown", {
        key: "Escape",
        isComposing: true,
      });
      await expect(limit).toBeFocused();
      await held(limit);
      await held(replay);
      await held(colors);
      await openSearch.click();
      const query = search.getByRole("textbox");
      await expect(query).toBeFocused();
      const regex = search.getByRole("switch", {
        name: zh ? "正则表达式" : "Regular expression",
      });
      await regex.click();
      await query.focus();
      const overflow = "needle|" + "a".repeat(1017) + "(";
      await page.keyboard.insertText(overflow);
      await query.press("Enter");
      await expect(query).toHaveAccessibleDescription(/1,?024/, {
        timeout: 1700,
      });
      await expect(query).toHaveValue(overflow);
      await expect(query).toHaveAttribute("aria-invalid", "true");
      await expect(
        search.getByRole("button", { name: zh ? "下一处匹配" : "Next match" }),
      ).toBeDisabled();
      await expect(
        search.getByRole("button", {
          name: zh ? "搜索 ANSI 屏幕" : "Search ANSI screen",
        }),
      ).toBeDisabled();
      await page.screenshot({
        path: info.outputPath("ansi-query-" + language + ".png"),
      });
      await regex.click();
      await query.fill("needle");
      await query.press("Enter");
      const result = search.locator('[aria-live="polite"]');
      await expect(result).toHaveText("1/2");
      await held(
        search.getByRole("button", { name: zh ? "下一处匹配" : "Next match" }),
      );
      await sameRow(
        search.getByRole("button", {
          name: zh ? "上一个匹配" : "Previous match",
        }),
        search.getByRole("button", { name: zh ? "下一处匹配" : "Next match" }),
      );
      await page.screenshot({
        path: info.outputPath("search-" + language + ".png"),
      });
      expect.soft(await saved()).toEqual([]);
      expect
        .soft(
          await page.evaluate(() =>
            window.workbenchFixture.clientStateWrites.some(
              (write) => write.preferences.ansiScrollbackLines === 0,
            ),
          ),
        )
        .toBe(false);
      await expect.soft(summary).toContainText("3,000", { timeout: 700 });
      await expect.soft(result).toHaveText("1/2", { timeout: 700 });
      await query.press("Escape");
      await expect(openSearch).toBeFocused();
      await limit.press("Escape");
      await expect(summary).toBeFocused({ timeout: 1200 });
      await expect(limit).toBeHidden();
      await summary.press("Enter");
      await expect(limit).toHaveValue("0");
      await limit.fill("50001");
      await expect(limit).toHaveAttribute("aria-invalid", "true");
      await expect(limit).toHaveAccessibleDescription(/50,000/);
      await limit.fill("2400");
      await expect(limit).toHaveAccessibleDescription(
        zh ? /较早|早期/ : /earlier|older/i,
      );
      await limit.press("Enter");
      await expect(summary).toContainText("2,400");
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.workbenchFixture.clientStateWrites.filter(
                (write) => write.preferences.ansiScrollbackLines === 2400,
              ).length,
          ),
        )
        .toBe(1);
      // 保存期间的回车不能打开第二个导出，也不能丢失原焦点。
      await page.evaluate(() => {
        const fixture = window.workbenchFixture;
        fixture.textExportGate = new Promise((_, reject) => {
          fixture.releaseTextExport = () => {
            delete fixture.textExportGate;
            reject(new Error("Controlled export failure"));
          };
        });
      });
      await replay.press("Enter");
      await expect(replay).toBeDisabled();
      await expect(colors).toBeDisabled();
      await expect(replay).toBeFocused();
      await page.keyboard.press("Enter");
      await page.evaluate(() => window.workbenchFixture.releaseTextExport?.());
      await expect(history.getByRole("status")).toHaveText(
        zh ? "无法保存 ANSI 回放。" : "Could not save the ANSI replay.",
      );
      await expect(replay).toBeFocused();
      expect(await saved()).toEqual([]);
      await replay.press("Enter");
      await expect(history.getByRole("status")).toHaveCount(0);
      await expect.poll(saved).toEqual(["serial-workbench-ansi.cast.txt"]);
      await colors.press("Enter");
      await expect
        .poll(saved)
        .toEqual([
          "serial-workbench-ansi.cast.txt",
          "serial-workbench-ansi-screen.txt",
        ]);
      await auditAccessibility(page, info, "ansi-history-" + language);
      expect(
        await page.evaluate(() =>
          window.workbenchFixture.invocations.filter(
            (call) => call.actionId === "session.tx",
          ),
        ),
      ).toEqual([]);
    },
  );
}

for (const standalone of [true, false]) {
  test(`ANSI history preedit cannot trim or jump before confirmation (${standalone ? "terminal" : "embedded"})`, async ({
    page,
  }, info) => {
    const ansi = await openAnsi(page, standalone ? "dark" : "light");
    if (standalone) {
      await page.goto("./#/terminal");
      await page.setViewportSize({ width: 500, height: 540 });
    }
    const trigger = page.locator(
      standalone
        ? ".workbench-ansi-history"
        : ".workbench-ansi-history summary",
    );
    const panel = standalone
      ? page.getByRole("dialog", { name: "ANSI history" })
      : page.locator(".workbench-ansi-history");
    const rows = page.locator(".workbench-ansi-screen .xterm-rows");
    await expect(trigger).toContainText("3,000");
    await ansi.feed(
      Array.from(
        { length: 240 },
        (_, i) => `row-${String(i + 1).padStart(3, "0")}\r\n`,
      ).join(""),
    );
    await expect(rows).toContainText("row-240");
    const triggerWidth = () =>
      trigger.evaluate((el) => el.getBoundingClientRect().width);
    const width = await triggerWidth();
    await trigger.click();
    const limit = panel.getByRole("spinbutton", { name: "Scrollback limit" });
    const apply = panel.getByRole("button", { name: "Apply limit" });
    const line = panel.getByRole("spinbutton", { name: "Retained line" });
    const jump = panel.getByRole("button", { name: "Jump", exact: true });
    const writes = () =>
      page.evaluate(() =>
        window.workbenchFixture.clientStateWrites
          .map((write) => write.preferences.ansiScrollbackLines)
          .filter((value) => value !== 3000),
      );
    await limit.fill("1");
    await withComposition(page, async (compose) => {
      await compose("2");
      await expect(limit).toHaveValue("12");
      await apply.hover();
      await confirmWhilePressed(page, apply, async () => {
        await expect(limit).toBeFocused();
        await compose("");
      });
    });
    await expect(limit).toHaveValue("1");
    await limit.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.press("Enter");
    await expect(limit).toHaveValue("1");
    await expect(trigger).toContainText("3,000");
    expect(await writes()).toEqual([]);
    await line.fill("1");
    await withComposition(page, async (compose, commit) => {
      await compose("3");
      await jump.hover();
      await confirmWhilePressed(page, jump, () => commit("2"));
    });
    await expect(rows).toContainText("row-240");
    await line.fill("1");
    await jump.click();
    await expect(rows).toContainText("row-001");
    await limit.fill("1");
    await limit.press("ArrowRight");
    await withComposition(page, async (compose, commit) => {
      await compose("3");
      await apply.hover();
      await confirmWhilePressed(page, apply, () => commit("0"));
    });
    await expect(limit).toHaveValue("10");
    await expect(trigger).toContainText("3,000");
    await expect(rows).toContainText("row-001");
    expect(await writes()).toEqual([]);
    await page.screenshot({ path: info.outputPath("history-before-trim.png") });
    await apply.click();
    await expect(trigger).toContainText("Earlier lines unavailable");
    await expect.poll(writes).toEqual([10]);
    await expect(limit).toBeFocused();
    await expect(rows).not.toContainText("row-001");
    if (standalone) {
      await expect(panel).toContainText("Earlier lines unavailable");
      await limit.press("Escape");
      await expect(trigger).toBeFocused();
      await expect.poll(triggerWidth).toBe(width);
      const keyboard = page
        .locator(".workbench-ansi-tools")
        .getByRole("switch");
      const center = (control: Locator) =>
        control.evaluate((el) => {
          const { y, height } = el.getBoundingClientRect();
          return y + height / 2;
        });
      expect(await center(trigger)).toBeCloseTo(await center(keyboard), 0);
      await page.screenshot({ path: info.outputPath("history-trimmed.png") });
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("ANSI history jumps across retained lines and keeps receiving while frozen", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const ansi = await openAnsi(page);
  const history = ansi.viewer.locator(".workbench-ansi-history");
  const summary = history.locator("summary");
  await expect(summary).toContainText("Scrollback limit 3,000");
  await summary.click();
  const limit = history.getByRole("spinbutton", { name: "Scrollback limit" });
  const apply = history.getByRole("button", { name: "Apply limit" });
  await pasteLines(limit, "1\n2");
  await expect(apply).toBeDisabled();
  await expect(limit).toHaveAttribute("aria-invalid", "true");
  await expect(summary).toContainText("3,000");
  await limit.fill("50001");
  await expect(apply).toBeDisabled();
  await limit.fill("12500");
  await apply.click();
  await expect(summary).toContainText("Scrollback limit 12,500");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.clientStateWrites.at(-1)?.preferences
            .ansiScrollbackLines,
      ),
    )
    .toBe(12_500);

  for (let start = 1; start <= 12_000; start += 1_000) {
    const text = Array.from(
      { length: 1_000 },
      (_, index) => `L${String(start + index).padStart(5, "0")}\r\n`,
    ).join("");
    await ansi.feed(text);
  }
  await expect(ansi.rows).toContainText("L12000");
  const line = history.getByRole("spinbutton", { name: "Retained line" });
  await pasteLines(line, "1\n2");
  await expect(line).toHaveAttribute("aria-invalid", "true");
  await expect(
    history.getByRole("button", { name: "Jump", exact: true }),
  ).toBeDisabled();
  await line.fill("6001");
  await history.getByRole("button", { name: "Jump", exact: true }).click();
  await expect(ansi.rows).toContainText("L06001");
  await expect(history.getByText(/^Showing lines/)).toContainText("6,001");
  await history.getByRole("button", { name: "First retained line" }).click();
  await expect(ansi.rows).toContainText("L00001");
  await history.getByRole("button", { name: "Latest retained lines" }).click();
  await expect(ansi.rows).toContainText("L12000");

  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("button", { name: "Freeze", exact: true }).click();
  await ansi.feed("DURING-FREEZE\r\n");
  await expect(ansi.rows).toContainText("L12000");
  await expect(ansi.rows).not.toContainText("DURING-FREEZE");
  await receive.getByRole("button", { name: "Resume", exact: true }).click();
  await expect(ansi.rows).toContainText("DURING-FREEZE");

  const search = ansi.viewer.locator(".workbench-ansi-search");
  await search.locator("summary").click();
  const input = search.getByRole("textbox");
  const results = search.locator('[aria-live="polite"]');
  await input.fill("L00001");
  await input.press("Enter");
  await expect(results).toHaveText("1/1");
  await expect(ansi.rows).toContainText("L00001");
  await limit.fill("10");
  await apply.click();
  await expect(summary).toContainText("Earlier lines unavailable");
  await expect(results).toContainText("Screen changed");
  await input.press("Enter");
  await expect(results).toContainText("No matches");
  await input.press("Escape");
  await history.getByRole("button", { name: "First retained line" }).click();
  await expect(ansi.rows).not.toContainText("L00001");
  await history.getByRole("button", { name: "Latest retained lines" }).click();
  await ansi.feed("\x1b[?1049hALTERNATE");
  await expect(ansi.rows).toContainText("ALTERNATE");
  await expect(history.getByText(/^Showing lines/)).toContainText(
    "Alternate screen",
  );
  await ansi.feed("\x1b[?1049l");
  await expect(history.getByText(/^Showing lines/)).not.toContainText(
    "Alternate screen",
  );
  await expect(ansi.rows).toContainText("DURING-FREEZE");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.clientStateWrites.at(-1)?.preferences
            .ansiScrollbackLines,
      ),
    )
    .toBe(10);
  await page.reload();
  const restored = await showAnsi(page);
  await expect(
    restored.viewer.locator(".workbench-ansi-history summary"),
  ).toContainText("Scrollback limit 10");
  await expect(restored.rows).not.toContainText("DURING-FREEZE");
});

test("ANSI search changes and size requests announce only in the foreground window", async ({
  page,
}) => {
  const other = await page.context().newPage();
  const screens = await Promise.all(
    [page, other].map(async (owner, index) => {
      const ansi = await openAnsi(owner);
      const draft = owner.getByRole("textbox", {
        name: "Send draft",
        exact: true,
      });
      const unsent = "UNSENT " + index;
      await draft.fill(unsent);
      await ansi.viewer
        .getByRole("switch", { name: "Send keyboard input" })
        .click();
      await ansi.feed("TARGET\r\n");
      await expect(ansi.rows).toContainText("TARGET");
      const search = ansi.viewer.locator(".workbench-ansi-search");
      const summary = search.locator("summary");
      await summary.click();
      const input = search.getByRole("textbox", { name: "Search ANSI screen" });
      await input.fill("TARGET");
      const result = search.locator("[aria-live]");
      return { owner, ansi, draft, unsent, input, summary, result };
    }),
  );
  for (const active of screens) {
    for (const screen of screens) {
      const { owner, input, result } = screen;
      await setWindowFocus(owner, active === screen);
      await input.press("Enter");
      await expect(result).toHaveText("1/1");
      await expect(result).toHaveAttribute(
        "aria-live",
        active === screen ? "polite" : "off",
      );
    }
    await Promise.all(screens.map(({ ansi }) => ansi.feed("NEXT\r\n\x1b[18t")));
    for (const screen of screens) {
      const request = screen.ansi.viewer.getByText(
        /Peer requested the window size/,
      );
      await expect(request).toBeVisible();
      await expect(request).toHaveAttribute(
        "aria-live",
        screen === active ? "polite" : "off",
      );
      await expect(screen.input).toBeFocused();
      await expect(screen.result).toContainText("Screen changed");
      await expect(screen.result).toHaveAttribute(
        "aria-live",
        screen === active ? "polite" : "off",
      );
    }
  }
  for (const { owner, draft, unsent, input, summary } of screens) {
    await input.press("Escape");
    await expect(summary).toBeFocused();
    await expect(draft).toHaveValue(unsent);
    expect(
      await owner.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  }
  await other.close();
});

for (const language of ["zh", "en"] as const) {
  test(`ANSI search keeps its second result and highlight through composition (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize({ width: zh ? 470 : 940, height: 720 });
    await seedWorkbenchFixture(page, {
      sidebarCollapsed: true,
      language,
      theme: zh ? "dark" : "light",
    });
    await page.goto("./#/");
    const ansi = await showAnsi(page, zh);
    await ansi.feed("First X42\r\nSecond X43\r\n");
    await expect(ansi.rows).toContainText("Second X43");
    const search = ansi.viewer.locator(".workbench-ansi-search");
    const summary = search.locator("summary");
    await summary.click();
    const input = search.getByRole("textbox");
    const status = search.locator('[aria-live="polite"]');
    const selection = ansi.terminal.locator(".xterm-selection > div");
    const pattern = "X[0-9]{2}";
    await search
      .getByRole("switch", { name: zh ? "正则表达式" : "Regular expression" })
      .click();
    await input.fill(pattern);
    await input.press("Enter");
    await expect(status).toHaveText("1/2");
    await input.press("Enter");
    await expect(status).toHaveText("2/2");
    await expect(selection.first()).toBeVisible();
    await input.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("zhong");
      await expect(input).toHaveValue(pattern + "zhong");
      await expect(status).toHaveText("2/2");
      await expect(selection.first()).toBeVisible();
      const bounds = (await selection.first().boundingBox())!;
      const rendered = await page.screenshot({
        path: info.outputPath(`ansi-candidate-${language}.png`),
        scale: "css",
      });
      // 同一行避开字形取样，透明白选区叠在白底上时，DOM 仍会报告可见。
      const selected = await renderedPixel(
        page,
        rendered,
        bounds.x + 2,
        bounds.y + 2,
      );
      const plain = await renderedPixel(
        page,
        rendered,
        bounds.x + bounds.width + 4,
        bounds.y + 2,
      );
      expect(
        Math.max(
          ...selected.map((channel, i) => Math.abs(channel - plain[i]!)),
        ),
      ).toBeGreaterThan(40);
      await compose("");
      await expect(input).toHaveValue(pattern);
      await expect(input).toBeFocused();
      await expect(status).toHaveText("2/2", { timeout: 1500 });
      await expect(selection.first()).toBeVisible();
      await input.press("Enter");
      await expect(status).toHaveText("1/2");
      await compose("zhong");
      await commit("中");
      await expect(input).toHaveValue(pattern + "中");
      await expect(status).toBeEmpty();
      await expect(selection).toHaveCount(0);
    });
    await input.press("Escape");
    await expect(summary).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("terminal search keeps the located text in view without sending keys", async ({
  page,
}, info) => {
  const ansi = await openAnsi(page, "dark");
  await page.goto("./#/terminal");
  const keys = page.getByRole("switch", { name: "Send keyboard input" });
  await keys.click();
  await expect(keys).toBeChecked();
  await ansi.feed("READY 01\r\nREADY 02\r\n");
  const terminal = page.locator(".workbench-ansi-screen .xterm");
  await expect(terminal.locator(".xterm-rows")).toContainText("READY 02");
  const search = page.locator(".workbench-ansi-search");
  await search.click();
  const panel = page.getByRole("dialog", { name: "Search ANSI screen" });
  const field = panel.getByRole("textbox");
  await expect(field).toBeFocused();
  await page.keyboard.type("READY");
  await field.press("Enter");
  await expect(panel.getByText("1/2", { exact: true })).toBeVisible();
  await field.press("Enter");
  await expect(panel.getByText("2/2", { exact: true })).toBeVisible();
  await field.press("Escape");
  await expect(search).toBeFocused();
  const hit = terminal.locator(".xterm-selection > div");
  await expect(hit.first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("terminal-found.png") });
  await ansi.feed("next\r\n");
  await expect(terminal.locator(".xterm-rows")).toContainText("next");
  await expect(hit).toHaveCount(0);
  await expect(keys).toBeChecked();
  const settings = page.getByRole("button", {
    name: "Terminal input settings",
  });
  await settings.click();
  const mouse = page.getByRole("switch", { name: "Send mouse reports" });
  await mouse.click();
  await expect(settings).toHaveAccessibleName(/Send mouse reports/);
  await expect(terminal.locator(".xterm-helper-textarea")).toBeFocused();
  await ansi.feed("\x1b[18t");
  const once = page.getByRole("button", { name: "Send size once" });
  await expect(once).toBeEnabled();
  await keys.click();
  await expect(once).toBeHidden();
  await expect(settings).toBeHidden();
  await keys.click();
  await expect(settings).toHaveAccessibleName("Terminal input settings");
  await settings.press("Enter");
  await expect(mouse).not.toBeChecked();
  await expect(once).toBeHidden();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("ANSI screen search highlights rendered results and leaves overwritten bytes searchable", async ({
  page,
}) => {
  const ansi = await openAnsi(page);
  await ansi.feed(
    `ERASE-ME\x1b[2K\r宽X42\r\nSecond X43\r\n${"a".repeat(260)}尾\r\n`,
  );
  await expect(ansi.rows).toContainText("尾");
  const search = ansi.viewer.locator(".workbench-ansi-search");
  await search.locator("summary").click();
  const input = search.getByRole("textbox", { name: "Search ANSI screen" });
  const submit = search.getByRole("button", { name: "Search ANSI screen" });
  const status = search.locator('[aria-live="polite"]');
  await expect(input).toBeFocused();
  await input.fill("ERASE-ME");
  await submit.click();
  await expect(status).toContainText("No matches");

  await search.getByRole("switch", { name: "Regular expression" }).click();
  await input.fill("X42Second");
  await submit.click();
  await expect(status).toContainText("No matches");
  await input.fill("[");
  await submit.click();
  await expect(status).toContainText("Invalid expression");
  await input.fill("X[0-9]{2}");
  await input.press("Enter");
  await expect(status).toHaveText("1/2");
  const highlights = ansi.terminal.locator(".xterm-selection > div");
  await expect(highlights.first()).toBeVisible();
  for (const flags of [
    { keyCode: 229 },
    { isComposing: true },
    { repeat: true },
  ]) {
    await input.dispatchEvent("keydown", { key: "Enter", ...flags });
    await expect(status).toHaveText("1/2");
    await input.dispatchEvent("keydown", { key: "Escape", ...flags });
    await expect(input).toBeFocused();
  }
  await input.evaluate((field) => {
    field.closest("form")?.addEventListener(
      "submit",
      () => {
        field.setAttribute("data-submitted", "true");
      },
      { once: true },
    );
  });
  await input.dispatchEvent("compositionstart");
  await input.press("Enter");
  expect(await input.getAttribute("data-submitted")).toBeNull();
  await expect(status).toHaveText("1/2");
  await input.dispatchEvent("keydown", { key: "Escape" });
  await expect(input).toBeFocused();
  await input.dispatchEvent("compositionend");
  await input.press("Enter");
  await expect(status).toHaveText("2/2");
  await input.press("Enter");
  await expect(status).toHaveText("1/2");
  await input.press("Shift+Enter");
  await expect(status).toHaveText("2/2");
  await input.press("Escape");
  await expect(search.locator("summary")).toBeFocused();
  await expect(highlights).toHaveCount(0);
  await search.locator("summary").press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("X[0-9]{2}");
  await input.press("Shift+Enter");
  await expect(status).toHaveText("2/2");
  await input.press("Enter");
  await expect(status).toHaveText("1/2");
  await search.getByRole("button", { name: "Next match" }).click();
  await expect(status).toHaveText("2/2");
  await search.getByRole("button", { name: "Previous match" }).click();
  await expect(status).toHaveText("1/2");

  await input.fill("a{260}尾");
  await submit.click();
  await expect(status).toHaveText("1/1");
  await expect(highlights.first()).toBeVisible();
  await expect.poll(() => highlights.count()).toBeGreaterThan(1);
  await ansi.feed("\x1b[?1049hALTERNATE");
  await expect(status).toContainText("Screen changed");
  await expect(highlights).toHaveCount(0);
  await submit.click();
  await expect(status).toContainText("No matches");

  await search.locator("summary").click();
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive
    .getByRole("button", { name: "Search bytes", exact: true })
    .click();
  const rawQuery = receive.getByRole("textbox", { name: "Search bytes" });
  await rawQuery.fill("ERASE-ME");
  await rawQuery.press("Enter");
  await expect(
    receive.getByRole("status").filter({ hasText: "1/1" }),
  ).toBeVisible();
});

for (const initial of ["light", "dark"] as const) {
  test(`ANSI ${initial} screen and export agree on basic, indexed and RGB colors across theme changes`, async ({
    page,
  }) => {
    const ansi = await openAnsi(page, initial);
    await ansi.feed(
      "\x1b[31mBASIC\x1b[0m \x1b[38;5;196;48;5;21mINDEX\x1b[0m " +
        "\x1b[38;2;18;52;86;48;2;28;66;100mTRUE\x1b[0m " +
        "\x1b]8;;https://example.invalid/private\x07LINK\x1b]8;;\x07",
    );
    await expect(ansi.rows).toContainText("LINK");
    for (const theme of [initial, initial === "light" ? "dark" : "light"]) {
      if (theme !== initial)
        await page
          .getByRole("button", { name: "Toggle theme", exact: true })
          .click();
      const basic = theme === "light" ? [159, 32, 43] : [250, 120, 124];
      const background = theme === "light" ? [255, 255, 255] : [23, 30, 44];
      await expect(ansi.rows.getByText("BASIC", { exact: true })).toHaveCSS(
        "color",
        `rgb(${basic.join(", ")})`,
      );
      const indexed = ansi.rows.getByText("INDEX", { exact: true });
      await expect(indexed).toHaveCSS("color", "rgb(255, 0, 0)");
      await expect(indexed).toHaveCSS("background-color", "rgb(0, 0, 255)");
      const trueColor = ansi.rows.getByText("TRUE", { exact: true });
      await expect(trueColor).toHaveCSS("color", "rgb(18, 52, 86)");
      await expect(trueColor).toHaveCSS("background-color", "rgb(28, 66, 100)");

      await ansi.viewer
        .getByRole("button", { name: "Export ANSI screen with colors" })
        .click();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.savedTextExports.length),
        )
        .toBe(theme === initial ? 1 : 2);
      const saved = await page.evaluate(() =>
        window.workbenchFixture.savedTextExports.at(-1),
      );
      expect(saved?.name).toBe("serial-workbench-ansi-screen.txt");
      const content = saved?.content ?? "";
      expect(content).toContain(
        `\x1b[0;38;2;${basic.join(";")};48;2;${background.join(";")}mBASIC`,
      );
      expect(content).toContain("\x1b[0;38;2;255;0;0;48;2;0;0;255mINDEX");
      expect(content).toContain("\x1b[0;38;2;18;52;86;48;2;28;66;100mTRUE");
      expect(content).toContain("LINK");
      expect(content).not.toContain("https://example.invalid/private");
      expect(content.endsWith("\x1b[0m")).toBe(true);
    }
    expect(
      await page.evaluate(
        () => window.workbenchFixture.rawSubscriptions.length,
      ),
    ).toBe(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

for (const ligatures of [false, true]) {
  test(`ANSI maintains cell selection with programming ligatures ${ligatures ? "on" : "off"}`, async ({
    page,
  }) => {
    const fontSource = readFileSync(
      new URL("./fixtures/ansi-ligature.ttf", import.meta.url),
      "base64",
    );
    await page.addInitScript((source) => {
      const font = new FontFace(
        "SWB Ligature Fixture",
        `url(data:font/ttf;base64,${source})`,
      );
      document.fonts.add(font);
      void font.load();
    }, fontSource);
    const ansi = await openAnsi(page, "light", {
      fontFamily: '"SWB Ligature Fixture", monospace',
      fontSize: 20,
      lineHeightPercent: 175,
      ligatures,
    });
    await page.evaluate(() =>
      document.fonts.load('20px "SWB Ligature Fixture"'),
    );
    await ansi.feed("A=>B\r\nW");
    const first = ansi.rows.locator(":scope > div").first();
    await expect(first).toHaveText("A=>B");
    await expect(ansi.viewer).toHaveCSS(
      "font-variant-ligatures",
      ligatures ? "normal" : "none",
    );
    // The fixture font gives two ordinary cells 1000 units and the calt glyph 800.
    const glyphWidth = await first.evaluate((row) => {
      const sample = document.createElement("span");
      const style = getComputedStyle(row);
      sample.style.fontFamily = style.fontFamily;
      sample.style.fontSize = style.fontSize;
      sample.style.fontFeatureSettings = style.fontFeatureSettings;
      sample.style.fontVariantLigatures = style.fontVariantLigatures;
      sample.style.position = "absolute";
      sample.textContent = "=>";
      document.body.append(sample);
      const width = sample.getBoundingClientRect().width;
      sample.remove();
      return width;
    });
    expect(glyphWidth).toBe(ligatures ? 16 : 20);
    if (ligatures)
      await expect(first.getByText("=>", { exact: true })).toBeVisible();

    await page.setViewportSize({ width: 1100, height: 750 });
    const box = await first.boundingBox();
    if (!box) throw new Error("Missing first ANSI row");
    const cellWidth = 10;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + 2.2 * cellWidth, y);
    await page.mouse.down();
    await page.mouse.move(box.x + 2.8 * cellWidth, y, { steps: 3 });
    await page.mouse.up();
    const copied = await ansi.terminal.evaluate((terminal) => {
      const clipboardData = new DataTransfer();
      terminal.dispatchEvent(new ClipboardEvent("copy", { clipboardData }));
      return clipboardData.getData("text/plain");
    });
    expect(copied).toBe(">");
  });
}
