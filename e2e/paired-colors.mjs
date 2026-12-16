import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { expect } from "@playwright/test";

export async function checkPairedColors(page, readSettings) {
  const before = await readSettings();
  const colors = {
    format: "serial-workbench.colors",
    version: 1,
    theme: "dark",
    accent: "#33AADD",
  };
  assert.notEqual(before.value.customAccent, colors.accent);
  const chooser = page.waitForEvent("filechooser");
  await page
    .getByRole("button", { name: "Import colors", exact: true })
    .click();
  await (
    await chooser
  ).setFiles({
    name: "colors.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(colors)),
  });
  const apply = page.getByRole("button", { name: "Apply colors", exact: true });
  await expect(apply).toBeVisible();
  assert.deepEqual(await readSettings(), before);
  await apply.press("Enter");
  const revision = String(BigInt(before.revision) + 1n);
  await expect.poll(async () => (await readSettings()).revision).toBe(revision);
  const saved = await readSettings();
  assert.deepEqual(saved.value, {
    ...before.value,
    theme: "dark",
    accent: "custom",
    customAccent: colors.accent,
  });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(page.locator("html")).toHaveAttribute("data-accent", "custom");
  const [file] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export colors", exact: true }).click(),
  ]);
  assert.equal(file.suggestedFilename(), "workbench-colors.json");
  const exported = JSON.parse(await readFile(await file.path(), "utf8"));
  assert.deepEqual(exported, colors);
  return { previous: before.revision, revision, exported };
}
