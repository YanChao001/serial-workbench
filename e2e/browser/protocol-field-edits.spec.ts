import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { auditAccessibility } from "./accessibility";
import { confirmWhilePressed, withComposition } from "./keyboard";
import { pasteLines } from "./automation-hex";

async function openFields(page: Page, narrow: boolean) {
  const t = narrow ? zhCN : en;
  await page.setViewportSize(
    narrow ? { width: 420, height: 610 } : { width: 1240, height: 760 },
  );
  await seedWorkbenchFixture(page, {
    language: narrow ? "zh" : "en",
    theme: narrow ? "dark" : "light",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const name = t["workbench.tools.framing"];
  const direct = page.getByRole("button", { name, exact: true });
  await expect(page.locator(".workbench")).toBeVisible();
  if (await direct.isVisible()) await direct.click();
  else {
    await page.getByRole("button", { name: t["workbench.tools.more"] }).click();
    await page.getByRole("menuitem", { name, exact: true }).click();
  }
  const dialog = page.getByRole("dialog", { name, exact: true });
  const button = (name: string) =>
    dialog.getByRole("button", { name, exact: true });
  const definition = dialog.getByRole("textbox", {
    name: t["workbench.fields.definition"],
    exact: true,
  });
  const example = button(t["workbench.fields.numericExample"]);
  const edit = button(t["workbench.fields.edit"]);
  const sample = dialog.getByRole("textbox", { name: "sample", exact: true });
  const preview = button(t["workbench.fields.generate"]);
  const generated = dialog.getByLabel(t["workbench.fields.generated"], {
    exact: true,
  });
  const format = dialog.getByRole("combobox", {
    name: t["workbench.fields.format"],
  });
  return {
    t,
    dialog,
    definition,
    example,
    edit,
    sample,
    preview,
    generated,
    format,
    button,
  };
}

for (const narrow of [true, false]) {
  test(`packet editor preserves a preview and undo across cancelled input (${narrow ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const {
      t,
      dialog,
      definition,
      example,
      edit,
      sample,
      preview,
      generated,
      button,
    } = await openFields(page, narrow);
    await example.click();
    const original = await definition.inputValue();
    const ink = definition.locator("..").locator(".workbench-json-ink");
    await expect(ink).toHaveText(original);
    await page.screenshot({ path: info.outputPath("fields-definition.png") });
    await edit.click();
    const reading = dialog.getByRole("textbox", {
      name: "reading",
      exact: true,
    });
    const reset = button(t["workbench.fields.resetValues"]);
    const undo = button(t["workbench.fields.undoReset"]);
    const sampleBox = (await sample.boundingBox())!;
    const readingBox = (await reading.boundingBox())!;
    if (narrow)
      expect(readingBox.y).toBeGreaterThan(sampleBox.y + sampleBox.height);
    else expect(readingBox.y).toBeCloseTo(sampleBox.y, 0);
    const bytes = "F4 FF 3F C0 00 00";
    await sample.fill("-12");
    await reading.fill("1.5");
    await preview.click();
    await expect(generated).toHaveText(bytes);
    await reading.focus();
    await reading.press("End");
    await withComposition(page, async (compose) => {
      await compose("6");
      await expect(reading).toHaveValue("1.56");
      await expect(generated).toHaveText(bytes);
      await page.screenshot({ path: info.outputPath("fields-candidate.png") });
      await compose("");
    });
    await expect(reading).toHaveValue("1.5");
    await expect(generated).toHaveText(bytes);
    await reset.click();
    await expect(undo).toBeFocused();
    await sample.focus();
    await sample.press("End");
    await withComposition(page, async (compose) => {
      await compose("7");
      await undo.hover();
      await confirmWhilePressed(page, undo, () => compose(""));
    });
    await expect(sample).toBeFocused();
    await undo.click();
    await expect(sample).toBeFocused();
    await expect(generated).toHaveText(bytes);
    await sample.press("End");
    await withComposition(page, async (compose, commit) => {
      await compose("3");
      await expect(reset).toBeDisabled();
      await preview.hover();
      await confirmWhilePressed(page, preview, () => commit("4"));
    });
    await expect(sample).toHaveValue("-124");
    await expect(generated).toHaveCount(0);
    await preview.click();
    await expect(generated).toHaveText("84 FF 3F C0 00 00");
    await page.screenshot({ path: info.outputPath("fields-confirmed.png") });
    await pasteLines(sample, "12\n34");
    await expect(sample).toHaveValue("-124");
    await expect(generated).toHaveText("84 FF 3F C0 00 00");
    const rejected = dialog.getByText(t["workbench.singleLineRequired"]);
    await expect(rejected).toBeVisible();
    await sample.fill("-32769");
    await expect(rejected).toHaveCount(0);
    await preview.click();
    await expect(sample).toBeFocused();
    await expect(sample).toHaveAttribute("aria-invalid", "true");
    await sample.fill("-124");
    await preview.click();
    await reset.click();
    await definition.focus();
    await definition.press("Control+End");
    await withComposition(page, async (compose) => {
      await compose("x");
      await expect(ink).toHaveCount(0);
      await undo.hover();
      await confirmWhilePressed(page, undo, () => compose(""));
    });
    await expect(definition).toBeFocused();
    await expect(ink).toHaveText(original);
    await undo.click();
    await expect(generated).toHaveText("84 FF 3F C0 00 00");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });

  test(
    "field edits survive repeat activation and only valid full inputs reach preview " +
      (narrow ? "zh" : "en"),
    async ({ page }, info) => {
      const {
        t,
        dialog,
        definition,
        example,
        edit,
        sample,
        preview,
        generated,
        format,
        button,
      } = await openFields(page, narrow);
      await example.click();
      const original = await definition.inputValue();
      await edit.click();
      await sample.fill("99");
      await preview.click();
      await expect(generated).toHaveText("63 00 00 00 00 00");
      const map = dialog.getByRole("region", {
        name: t["workbench.fields.byteMap"],
      });
      await expect(
        map.getByText(t["workbench.fields.generatedSource"] + " [0, 6)"),
      ).toBeVisible();
      await map.getByRole("button", { name: "sample", exact: true }).click();
      await expect(map.getByText("99", { exact: true })).toBeVisible();
      await expect
        .poll(() => map.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await map.screenshot({ path: info.outputPath("generated-map.png") });
      await button(t["workbench.fields.focusValues"]).click();
      await expect(sample).toBeFocused();
      await expect(sample).toHaveValue("99");
      await expect(definition).toHaveAttribute("readonly", "");
      await expect(format).toBeDisabled();
      const reset = button(t["workbench.fields.resetValues"]);
      const undo = button(t["workbench.fields.undoReset"]);
      await reset.scrollIntoViewIfNeeded();
      await dialog.screenshot({ path: info.outputPath("fields-locked.png") });
      await auditAccessibility(page, info, "locked");
      await example.click();
      const confirmation = page.getByRole("dialog", {
        name: t["workbench.fields.replaceTitle"],
      });
      const cancel = confirmation.getByRole("button", {
        name: t["common.cancel"],
      });
      await expect(cancel).toBeFocused();
      await expect(confirmation).toContainText(
        t["workbench.fields.replaceValues"],
      );
      await confirmation.screenshot({
        path: info.outputPath("fields-confirm.png"),
      });
      await cancel.press("Escape");
      await expect(example).toBeFocused();
      await expect(sample).toHaveValue("99");
      await expect(generated).toHaveText("63 00 00 00 00 00");
      await reset.focus();
      await page.keyboard.down("Enter");
      try {
        await expect(undo).toBeFocused();
        await page.keyboard.down("Enter");
      } finally {
        await page.keyboard.up("Enter");
      }
      await expect(sample).toHaveValue("0");
      await expect(generated).toHaveCount(0);
      await undo.press("Enter");
      await expect(sample).toBeFocused();
      await expect(sample).toHaveValue("99");
      await expect(generated).toHaveText("63 00 00 00 00 00");
      await reset.click();
      await expect(format).toBeEnabled();
      const long = original.padEnd(16384, " ") + "!";
      await definition.fill(long);
      await expect(definition).toHaveValue(long);
      await expect(definition).toHaveAttribute("aria-invalid", "true");
      await expect(edit).toBeDisabled();
      await expect(dialog.getByRole("alert")).toContainText("16384");
      const short = JSON.stringify({
        version: "1",
        byteLength: 1,
        fields: [{ id: "raw", kind: "bytes", width: 1, byteOffset: 0 }],
      });
      await definition.fill(short);
      await edit.click();
      const raw = dialog.getByRole("textbox", { name: "raw", exact: true });
      await raw.fill("ABCD");
      await expect(raw).toHaveValue("ABCD");
      await expect(raw).toHaveAttribute("aria-invalid", "true");
      await expect(preview).toBeDisabled();
      await raw.press("Enter");
      await expect(generated).toHaveCount(0);
      await preview.scrollIntoViewIfNeeded();
      await expect
        .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
      await dialog.screenshot({ path: info.outputPath("fields-invalid.png") });
      await auditAccessibility(page, info, "overflow");
      await raw.fill("AB");
      await preview.click();
      await expect(generated).toHaveText("AB");
      await reset.click();
      await example.click();
      await expect(confirmation).toContainText(
        t["workbench.fields.replaceDefinition"],
      );
      const replace = confirmation.getByRole("button", {
        name: t["workbench.fields.replace"],
        exact: true,
      });
      await replace.click();
      await expect(definition).toBeFocused();
      await expect(definition).toHaveValue(original);
      await expect(generated).toHaveCount(0);
      const activity = await page.evaluate(() => {
        const { sentBytes, connectCalls, invocations } =
          window.workbenchFixture;
        return {
          sentBytes,
          connectCalls,
          writes: invocations.filter((v) => v.actionId === "session.tx"),
        };
      });
      expect(activity).toEqual({ sentBytes: [], connectCalls: [], writes: [] });
    },
  );
}

test("long generated field stays navigable without sending", async ({
  page,
}, info) => {
  const { t, dialog, definition, edit, generated, preview } = await openFields(
    page,
    true,
  );
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 4096,
      fields: [{ id: "tail", kind: "bytes", byteOffset: 4095, width: 1 }],
    }),
  );
  await edit.click();
  await dialog.getByRole("textbox", { name: "tail", exact: true }).fill("AB");
  await preview.click();
  await expect(generated).toHaveText("00 ".repeat(4095) + "AB");
  await generated.press("End");
  await expect(generated).toBeFocused();
  await expect
    .poll(() =>
      generated.evaluate(
        (el) => el.scrollHeight - el.clientHeight - el.scrollTop,
      ),
    )
    .toBeLessThanOrEqual(1);
  await generated.screenshot({ path: info.outputPath("generated-tail.png") });
  const map = dialog.getByRole("region", {
    name: t["workbench.fields.byteMap"],
  });
  const bytes = map.getByRole("region", {
    name: t["workbench.fields.generatedSource"],
  });
  const field = map.getByRole("button", { name: "tail", exact: true });
  await field.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveAccessibleDescription(/4095, 4096/);
  const last = bytes.getByRole("button");
  await expect
    .poll(async () => {
      const frame = await bytes.boundingBox();
      const end = await last.boundingBox();
      return (
        !!end &&
        !!frame &&
        end.y >= frame.y &&
        end.y + end.height <= frame.y + frame.height
      );
    })
    .toBe(true);
  await expect
    .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("map-tail.png") });
  expect(await generated.evaluate((el) => el.clientHeight)).toBeLessThanOrEqual(
    200,
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
