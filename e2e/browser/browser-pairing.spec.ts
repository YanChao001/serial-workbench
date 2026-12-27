import { expect, test } from "@playwright/test";
import { getLocale } from "../../src/i18n/registry";
import { auditAccessibility } from "./accessibility";
import { pasteLines } from "./automation-hex";
import { mountBrowserFixture } from "./paired-browser";

for (const language of ["en", "zh"] as const) {
  test(`browser pairing requires a fresh press after failure and keeps the chosen focus (${language})`, async ({
    page,
  }, info) => {
    await mountBrowserFixture(page, "browser-pairing");
    await page.setViewportSize({
      width: language === "zh" ? 320 : 390,
      height: 450,
    });
    await page.goto("./#" + language);
    const t = getLocale(language).messages;
    const code = page.getByLabel(t["browserPairing.code"], { exact: true });
    const button = page.getByRole("button");
    const count = () =>
      page.evaluate(() => Number(document.body.dataset.requests ?? 0));
    const finish = () =>
      page.evaluate(() => window.dispatchEvent(new Event("finish-pair")));
    const sample = "x".repeat(43);
    await code.fill(sample);
    await code.dispatchEvent("compositionstart");
    await code.press("Enter");
    await code.dispatchEvent("compositionend");
    expect(await count()).toBe(0);
    await code.focus();
    await page.keyboard.down("Enter");
    try {
      await expect(button).toHaveText(t["browserPairing.connecting"]);
      await expect(code).toHaveJSProperty("readOnly", true);
      await page.keyboard.press("Tab");
      await expect(button).toBeFocused();
      await page.keyboard.down("Enter");
      expect(await count()).toBe(1);
      await finish();
      await expect(code).toHaveAccessibleDescription(
        t["browserPairing.unavailable"],
      );
      await page.keyboard.down("Enter");
      await expect(button).toBeFocused();
      expect(await count()).toBe(1);
    } finally {
      await page.keyboard.up("Enter");
    }
    await button.press("Enter");
    await expect.poll(count).toBe(2);
    await expect(button).toBeFocused();
    await finish();
    await expect(code).toHaveAccessibleDescription(t["browserPairing.invalid"]);
    await expect(code).toHaveValue(sample);
    await expect(code).toHaveAttribute("aria-invalid", "true");
    await page.screenshot({
      path: info.outputPath("pairing-" + language + ".png"),
    });
    await expect(button).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await auditAccessibility(page, info, "pairing-error");
  });
}

test("browser pairing validates a split code locally and does not combine its lines", async ({
  page,
}) => {
  await mountBrowserFixture(page, "browser-pairing");
  await page.goto("./#en");
  const t = getLocale("en").messages;
  const code = page.getByLabel(t["browserPairing.code"], { exact: true });
  await code.fill("x".repeat(43));
  await pasteLines(code, "x".repeat(20) + "\r\n" + "x".repeat(23));
  await expect(code).toHaveValue("x".repeat(20) + " " + "x".repeat(23));
  await page.getByRole("button").click();
  await expect(code).toBeFocused();
  await expect(code).toHaveAttribute("aria-invalid", "true");
  await expect(code).toHaveAccessibleDescription(t["browserPairing.format"]);
  expect(
    await page.evaluate(() => document.body.dataset.requests),
  ).toBeUndefined();
  await code.fill("x".repeat(43) + "!");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await code.press("Enter");
  await expect(code).toHaveAccessibleDescription(t["browserPairing.format"]);
  expect(
    await page.evaluate(() => document.body.dataset.requests),
  ).toBeUndefined();
});
