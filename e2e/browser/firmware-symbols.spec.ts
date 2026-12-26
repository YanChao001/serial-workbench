import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

function sha256(image: Buffer) {
  return createHash("sha256").update(image).digest("hex");
}

async function firmwareImage(sample: string) {
  const image = Buffer.from(
    await readFile(`scripts/fixtures/${sample}.base64`, "utf8"),
    "base64",
  );
  return { image, digest: sha256(image) };
}

function markLineTableCompressed(image: Buffer) {
  const copy = Buffer.from(image);
  // symbol-demo is ELF32 little-endian. Resolve the section by its name.
  const sections = copy.readUInt32LE(32);
  const stride = copy.readUInt16LE(46);
  const count = copy.readUInt16LE(48);
  const names = copy.readUInt32LE(
    sections + copy.readUInt16LE(50) * stride + 16,
  );
  for (let i = 0; i < count; i++) {
    const header = sections + i * stride;
    const name = names + copy.readUInt32LE(header);
    if (copy.toString("ascii", name, name + 12) !== ".debug_line\0") continue;
    copy.writeUInt32LE(copy.readUInt32LE(header + 8) | 0x800, header + 8);
    return copy;
  }
  throw new Error("Missing .debug_line in symbol-demo");
}

for (const [language, sample] of [
  ["en", "symbol-demo"],
  ["zh", "symbol-demo"],
  ["en", "symbol-demo-v5"],
] as const) {
  const version = sample === "symbol-demo-v5" ? " (DWARF 5)" : "";
  test(`offline firmware symbols bind the selected build and clear stale rows in ${language}${version}`, async ({
    page,
  }, info) => {
    const t = language === "zh" ? zhCN : en;
    await page.setViewportSize(
      language === "zh"
        ? { width: 390, height: 720 }
        : { width: 1152, height: 840 },
    );
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: t["workbench.tools.more"], exact: true })
      .press("ArrowDown");
    await page
      .getByRole("menuitem", {
        name: t["workbench.tools.diagnostics"],
        exact: true,
      })
      .click();
    const dialog = page.getByRole("dialog", {
      name: t["workbench.tools.diagnostics"],
    });
    await dialog
      .getByRole("combobox", { name: t["workbench.guide.check"] })
      .click();
    await page
      .getByRole("option", { name: t["workbench.guide.symbolsProblem"] })
      .click();
    const { image, digest } = await firmwareImage(sample);
    const decode = dialog.getByRole("button", { name: t["symbols.decode"] });
    await expect(decode).toBeDisabled();
    async function choose(name: string) {
      const pending = page.waitForEvent("filechooser");
      await dialog.getByRole("button", { name, exact: true }).click();
      return await pending;
    }
    await (
      await choose(t["symbols.elf"])
    ).setFiles({
      name: "sample.elf",
      mimeType: "application/octet-stream",
      buffer: image,
    });
    const rows = dialog.getByRole("row");
    const record = (build: string) => build + "\n0x1014 0x1040 0x1054 0x1014";
    async function decodeRecord(build: string) {
      await (
        await choose(t["symbols.record"])
      ).setFiles({
        name: "trace.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(record(build)),
      });
      await decode.click();
    }
    if (sample === "symbol-demo-v5") {
      const previous = await firmwareImage("symbol-demo");
      expect(previous.digest).not.toBe(digest);
      await decodeRecord(previous.digest);
      await expect(dialog.getByRole("alert")).toContainText(
        t["symbols.mismatch"],
      );
      await expect(rows).toHaveCount(0);
    }
    await decodeRecord(digest);
    await expect(rows).toHaveCount(5);
    await expect(rows.nth(1)).toBeInViewport();
    await expect(rows.last()).toBeInViewport({ ratio: 0.95 });
    await expect(
      dialog.getByRole("button", { name: t["symbols.elf"], exact: true }),
    ).toBeInViewport({ ratio: 0.95 });
    await expect(rows.nth(1)).toContainText("increment +0x14");
    await expect(rows.nth(1)).toContainText("symbol-demo.c:2");
    await expect(rows.nth(2)).toContainText("symbol-demo.c:6");
    await expect(rows.nth(3)).toContainText(t["symbols.unknown"]);
    await expect(rows.nth(4)).toContainText("increment +0x14");
    await expect(rows.nth(4)).toContainText("symbol-demo.c:2");
    await expect(dialog.getByText(digest, { exact: false })).toBeVisible();
    expect(
      await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: info.outputPath("symbols.png") });
    if (language === "zh") {
      await page.setViewportSize({ width: 375, height: 360 });
      await decodeRecord(digest);
      await expect(rows).toHaveCount(5);
      await expect(rows.nth(1)).toBeInViewport();
      await dialog.screenshot({ path: info.outputPath("symbols-short.png") });
      await page.setViewportSize({ width: 390, height: 720 });
    }

    const fromFile = await rows.allTextContents();
    const paste = dialog.getByRole("button", { name: t["symbols.paste"] });
    await paste.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(
      dialog.getByRole("button", { name: t["symbols.useFile"] }),
    ).toBeFocused({ timeout: 1500 });
    await expect(rows).toHaveCount(0);
    const text = dialog.getByRole("textbox", { name: t["symbols.text"] });
    await text.focus();
    await text.press("Enter");
    await expect(text).toHaveValue("\n");
    await text.fill("  \n ");
    await expect(decode).toBeDisabled();
    await text.fill(record(digest));
    expect(
      await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await dialog.screenshot({ path: info.outputPath("symbols-paste.png") });
    await decode.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(rows).toHaveCount(fromFile.length);
    await expect(decode).toBeFocused();
    expect(await rows.allTextContents()).toEqual(fromFile);

    if (language === "zh") {
      const longName =
        "controller-" + "debug-with-symbols-".repeat(5) + "v2.elf";
      await (
        await choose(t["symbols.elf"])
      ).setFiles({
        name: longName,
        mimeType: "application/octet-stream",
        buffer: image,
      });
      await expect(
        dialog.getByRole("button", { name: t["symbols.elf"], exact: true }),
      ).toHaveAccessibleDescription(longName);
      const full = digest + "\n" + "0x1014 ".repeat(255) + "0x1040";
      await text.fill(full);
      await decode.click();
      await expect(rows).toHaveCount(257);
      await expect(rows.nth(1)).toBeInViewport();
      await expect(rows.last()).toContainText("symbol-demo.c:6");
      await rows.last().scrollIntoViewIfNeeded();
      await expect(rows.last()).toBeInViewport();
      expect(
        await dialog.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      await text.fill(full + " 0x1014");
      await expect(rows).toHaveCount(0);
      await decode.click();
      await expect(dialog.getByRole("alert")).toContainText(
        t["symbols.report"],
      );
      await expect(rows).toHaveCount(0);
      await dialog.screenshot({ path: info.outputPath("symbols-limit.png") });
    }
    const other = await firmwareImage(
      sample === "symbol-demo" ? "symbol-demo-v5" : "symbol-demo",
    );
    await text.fill(record(other.digest));
    await expect(rows).toHaveCount(0);
    await decode.click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toContainText(t["symbols.mismatch"]);
    await expect(rows).toHaveCount(0);

    await dialog.screenshot({ path: info.outputPath("symbols-mismatch.png") });
    // Valid trailing whitespace exceeds 16 KiB in UTF-8 but not in UTF-16 units.
    const oversized = record(digest) + "\u3000".repeat(5500);
    await text.fill(oversized);
    await expect(alert).toHaveCount(0);
    await decode.click();
    await expect(alert).toContainText(t["symbols.size"]);
    await expect(rows).toHaveCount(0);
    await dialog.getByRole("button", { name: t["symbols.useFile"] }).click();
    await expect(alert).toHaveCount(0);
    await expect(dialog.getByText("trace.txt", { exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: t["symbols.paste"] }).click();
    await expect(text).toHaveValue(oversized);
    await dialog.getByRole("button", { name: t["symbols.useFile"] }).click();
    await decode.click();
    await expect(rows).toHaveCount(fromFile.length);
    expect(await rows.allTextContents()).toEqual(fromFile);

    if (language === "zh") {
      const compressed = markLineTableCompressed(image);
      await (
        await choose(t["symbols.elf"])
      ).setFiles({
        name: "compressed.elf",
        mimeType: "application/octet-stream",
        buffer: compressed,
      });
      await expect(rows).toHaveCount(0);
      await decode.click();
      await expect(alert).toContainText(t["symbols.mismatch"]);
      await expect(rows).toHaveCount(0);
      await decodeRecord(sha256(compressed));
      await expect(dialog.getByText(t["symbols.unsupported"])).toBeVisible();
      await expect(rows).toHaveCount(fromFile.length);
      await expect(rows.nth(1)).toContainText("increment +0x14");
      await expect(rows.nth(1).getByRole("cell").last()).toHaveText(
        t["symbols.unknown"],
      );
      await expect(dialog).not.toContainText("symbol-demo.c:");
      await dialog.screenshot({
        path: info.outputPath("symbols-fallback.png"),
      });
    }

    await (
      await choose(t["symbols.elf"])
    ).setFiles({
      name: "sample.elf",
      mimeType: "application/octet-stream",
      buffer: Buffer.concat([image, Buffer.from([1])]),
    });
    await expect(rows).toHaveCount(0);
    await decode.click();
    await expect(dialog.getByRole("alert")).toContainText(
      t["symbols.mismatch"],
    );
    await expect(rows).toHaveCount(0);
    await dialog.getByRole("button", { name: t["symbols.paste"] }).click();
    await text.fill(record(digest));
    const check = dialog.getByRole("combobox", {
      name: t["workbench.guide.check"],
    });
    await check.click();
    await page
      .getByRole("option", { name: t["workbench.guide.overview"] })
      .click();
    await expect(page.getByRole("listbox")).toBeHidden();
    await expect(check).toBeFocused();
    await page.keyboard.press("Escape");
    const unsaved = page.getByRole("dialog", { name: t["lifecycle.title"] });
    await expect(
      unsaved.getByText(t["workbench.guide.symbolsProblem"], { exact: true }),
    ).toBeVisible();
    await unsaved.getByRole("button", { name: t["common.cancel"] }).click();
    await check.click();
    await page
      .getByRole("option", { name: t["workbench.guide.symbolsProblem"] })
      .click();
    await expect(text).toHaveValue(record(digest));
    await expect(page.getByRole("listbox")).toBeHidden();
    await text.press("Escape");
    await unsaved.getByRole("button", { name: t["lifecycle.discard"] }).click();
    await expect(dialog).toBeHidden();
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
  });
}
