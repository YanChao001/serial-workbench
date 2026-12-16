import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

async function firmwareImage(sample: string) {
  const image = Buffer.from(
    await readFile(`scripts/fixtures/${sample}.base64`, "utf8"),
    "base64",
  );
  return { image, digest: createHash("sha256").update(image).digest("hex") };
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
    await seedWorkbenchFixture(page, { language, sidebarCollapsed: true });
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
    async function decodeRecord(build: string) {
      await (
        await choose(t["symbols.record"])
      ).setFiles({
        name: "trace.txt",
        mimeType: "text/plain",
        buffer: Buffer.from(build + "\n0x1014 0x1040 0x1054 0x1014"),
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
    expect(
      await page.evaluate(() => window.workbenchFixture.connectRequests),
    ).toEqual([]);
  });
}
