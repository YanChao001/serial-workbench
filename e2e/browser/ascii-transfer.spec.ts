/// <reference lib="dom" />
import { pasteLines } from "./automation-hex";
import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";
import { transferFileLocators } from "../transfer-file-locators";
import { en } from "../../src/i18n/en";
import {
  changeDuringPress,
  openProtocolTransfer,
  transferFile,
} from "./file-transfer.fixture";

function content(bytes: Buffer) {
  return {
    bytesBase64: bytes.toString("base64"),
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}
const sample = Buffer.from("CONF 1\nREAD?\r\nX");
const source = transferFile(
  "ascii-source",
  "instrument-initialization.txt",
  String(sample.length),
  "text/plain",
);

for (const field of ["ending", "rate", "delay"]) {
  test(`ASCII ignores a held press after changing ${field}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 420, height: 540 });
    const dialog = await openProtocolTransfer(page, {
      transferSource: source,
      transferSourceContent: content(sample),
    });
    await dialog.getByRole("tab", { name: "ASCII" }).click();
    const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
    await panel.getByRole("button", { name: "Select source file" }).click();
    const start = panel.getByRole("button", { name: "Send with ASCII" });
    await expect(start).toBeEnabled();
    const sends = () =>
      page.evaluate(() =>
        window.workbenchFixture.invocations
          .filter(({ actionId }) => actionId.endsWith(".ascii-send"))
          .map(({ params }) => params),
      );
    await changeDuringPress(start, async () => {
      if (field === "ending") {
        const ending = panel.getByRole("combobox", { name: "Line ending" });
        await ending.press("ArrowDown");
        await expect(
          page.getByRole("option", { name: "Preserve" }),
        ).toBeFocused();
        await page.keyboard.press("End");
        await expect(
          page.getByRole("option", { name: "CRLF", exact: true }),
        ).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(ending).toHaveText("CRLF");
      } else {
        const input = panel.getByRole("textbox", {
          name: field === "rate" ? "Bytes per second" : "Between lines (ms)",
        });
        await input.fill(field === "rate" ? "240" : "80");
        await expect(input).toBeFocused();
      }
    });
    expect(await sends()).toEqual([]);
    const hint = en["workbench.fileProtocol.pressInterrupted"];
    await expect(start).toHaveAccessibleDescription(hint);
    await expect(panel.getByText(hint)).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({
      path: info.outputPath("ascii-" + field + ".png"),
    });
    await start.press("Enter");
    await expect.poll(sends).toEqual([
      {
        sourceRef: source.reference,
        lineEnding: field === "ending" ? "crlf" : "preserve",
        bytesPerSecond: field === "rate" ? "240" : "960",
        interLineMs: field === "delay" ? "80" : "0",
      },
    ]);
    await expect(panel.getByText(hint)).toHaveCount(0);
  });
}

test("ASCII separates raw transfer, validates pace and uses an explicit send", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 780 });
  const dialog = await openProtocolTransfer(page, {
    transferSource: source,
    transferSourceContent: content(sample),
  });
  const ascii = dialog.getByRole("tab", { name: "ASCII" });
  const raw = dialog.getByRole("tab", { name: "Raw" });
  await expect(raw).toHaveAttribute("aria-selected", "true");
  const tabs = dialog.getByRole("tablist").getByRole("tab");
  const asciiIndex = (await tabs.allTextContents()).indexOf("ASCII");
  expect(asciiIndex).toBeGreaterThan(0);
  await raw.focus();
  for (let index = 1; index <= asciiIndex; index++) {
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(index)).toBeFocused();
  }
  await expect(ascii).toBeFocused();
  await expect(ascii).toHaveAttribute("aria-selected", "true");
  const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
  const start = panel.getByRole("button", { name: "Send with ASCII" });
  await expect(start).toBeDisabled();
  const pick = panel.getByRole("button", { name: "Select source file" });
  const { button, field } = transferFileLocators.source;
  await expect(panel.locator("xpath=." + button)).toHaveAccessibleName(
    "Select source file",
  );
  await pick.press("Enter");
  await expect(panel.locator("xpath=." + field)).toHaveValue(source.name);
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  await expect(pick).toBeFocused();
  await expect(start).toBeEnabled();
  const rate = panel.getByRole("textbox", { name: "Bytes per second" });
  const delay = panel.getByRole("textbox", { name: "Between lines (ms)" });
  for (const input of [rate, delay]) {
    const original = await input.inputValue();
    await pasteLines(input, "2\n4");
    await expect(input).toHaveValue("2 4");
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toHaveAccessibleDescription(/.+/);
    await expect(start).toBeDisabled();
    await input.press("Enter");
    await input.fill(original);
  }
  await rate.fill("0");
  await expect(rate).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await rate.fill("240");
  await delay.fill("5001");
  await expect(delay).toHaveAttribute("aria-invalid", "true");
  await expect(start).toBeDisabled();
  await delay.fill("80");
  await panel.getByRole("combobox", { name: "Line ending" }).click();
  await page.getByRole("option", { name: "CRLF", exact: true }).click();
  const sends = () =>
    page.evaluate(() =>
      window.workbenchFixture.invocations
        .filter(({ actionId }) => actionId.endsWith(".ascii-send"))
        .map(({ params }) => params),
    );
  await expect(panel.getByText("Source file · 15 B")).toBeVisible();
  await expect(
    panel.getByText("Target · Virtual serial · Session session · Epoch 1"),
  ).toBeInViewport({ ratio: 1 });
  await rate.focus();
  await page.keyboard.down("Enter");
  await start.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await sends()).toEqual([]);
  await dialog.screenshot({ path: testInfo.outputPath("ascii-send-wide.png") });
  await start.click();
  await expect.poll(sends).toEqual([
    {
      sourceRef: source.reference,
      lineEnding: "crlf",
      bytesPerSecond: "240",
      interLineMs: "80",
    },
  ]);
});

test("ASCII rejects a non-ASCII source byte before the first line can be sent", async ({
  page,
}, info) => {
  const bytes = Buffer.of(65, 10, 66, 128, 67);
  const dialog = await openProtocolTransfer(page, {
    transferSource: { ...source, length: String(bytes.length) },
    transferSourceContent: content(bytes),
  });
  await dialog.getByRole("tab", { name: "ASCII" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
  await panel.getByRole("button", { name: "Select source file" }).click();
  await expect(panel.getByRole("textbox", { name: "Source file" })).toHaveValue(
    source.name,
  );
  await expect(
    panel.getByRole("button", { name: "Send with ASCII" }),
  ).toBeDisabled({ timeout: 2500 });
  await expect(panel.getByText(/non-ASCII byte.*offset 3/i)).toBeVisible();
  await dialog.screenshot({ path: info.outputPath("ascii-invalid.png") });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.endsWith(".ascii-send"),
      ),
    ),
  ).toEqual([]);
});

test("ASCII describes a partial check without claiming the whole large file is valid", async ({
  page,
}, info) => {
  const bytes = Buffer.alloc(4097, 65);
  bytes[4096] = 0x80;
  await page.setViewportSize({ width: 375, height: 560 });
  const dialog = await openProtocolTransfer(page, {
    transferSource: { ...source, length: String(bytes.length) },
    transferSourceContent: content(bytes),
  });
  await dialog.getByRole("tab", { name: "ASCII" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
  await panel.getByRole("button", { name: "Select source file" }).click();
  await expect(panel.getByText(/Only the first 4096/)).toBeInViewport({
    ratio: 1,
  });
  await expect(
    panel.getByRole("button", { name: "Send with ASCII" }),
  ).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("ascii-prefix.png") });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.endsWith(".ascii-send"),
      ),
    ),
  ).toEqual([]);
});

test("ASCII settings and localized peer hint fit a narrow dark tool", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 375, height: 620 });
  const name = "无空格旧设备初始化文件名称需要换行以便完整查看全部字符.txt";
  const dialog = await openProtocolTransfer(page, {
    language: "zh",
    theme: "dark",
    transferSource: { ...source, name },
    transferSourceContent: content(sample),
  });
  await dialog.getByRole("tab", { name: "ASCII" }).click();
  const panel = dialog.getByRole("tabpanel", { name: "ASCII" });
  await panel.getByRole("button", { name: "选择源文件" }).click();
  await expect(panel.getByRole("textbox", { name: "源文件" })).toHaveValue(
    name,
  );
  await expect(
    panel.getByText("目标 · Virtual serial · 会话 session · 代次 1"),
  ).toBeInViewport({ ratio: 1 });
  await expect(panel.getByText("源文件 · 15 B")).toBeInViewport({ ratio: 1 });
  const form = panel.locator(".workbench-form-fields");
  const fields = await form
    .locator(
      ".workbench-file-selection, [data-slot=select-trigger], input:not([readonly])",
    )
    .evaluateAll((elements) =>
      elements.map((element) => {
        const { x, width, height } = element.getBoundingClientRect();
        return { x, width, height };
      }),
    );
  const [sourceField, ...settingsFields] = fields;
  expect(settingsFields).toEqual([sourceField, sourceField, sourceField]);
  await expect(panel.getByText(/此模式无对端确认/)).toBeInViewport({
    ratio: 1,
  });
  await expect(
    panel.getByRole("button", { name: "用 ASCII 发送" }),
  ).toBeInViewport({ ratio: 1 });
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await dialog.screenshot({
    path: testInfo.outputPath("ascii-send-zh-dark-narrow.png"),
  });
});
