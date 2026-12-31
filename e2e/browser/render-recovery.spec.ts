import { expect, test } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import { mountBrowserFixture } from "./paired-browser";
import { getLocale } from "../../src/i18n/registry";

for (const scope of ["root", "route"] as const)
  test(`render recovery keeps actions visible after a long failure (${scope})`, async ({
    page,
  }, info) => {
    await mountBrowserFixture(page, "render-recovery");
    const language = scope === "route" ? "zh" : "en";
    const labels = getLocale(language).messages;
    await page.setViewportSize({ width: 352, height: 304 });
    await page.goto("./?" + scope + "#" + language);
    const reload = page.getByRole("button", {
      name: labels["common.reload"],
      exact: true,
    });
    await expect(reload).toBeVisible();
    await page.screenshot({ path: info.outputPath("failure.png") });
    const heading = page.getByRole("heading", {
      name: labels["common.renderError"],
    });
    await expect(heading).toBeFocused();
    await expect(reload).toBeInViewport({ ratio: 1 });
    await expect(page.locator("body")).not.toContainText("fixture-hidden");
    const details = page.locator("summary");
    const message = page.locator("pre");
    await expect(message).toBeHidden();
    const [row, box] = await Promise.all([
      details.boundingBox(),
      page.locator("details").boundingBox(),
    ]);
    expect(row && box && box.width - row.width <= 3).toBe(true);
    await details.press("Enter");
    await page.keyboard.press("Tab");
    await expect(message).toBeFocused();
    await expect(message).toContainText("https://example.invalid/report");
    await page.keyboard.press("End");
    await expect
      .poll(() =>
        message.evaluate(
          (el) =>
            el.scrollTop > 0 &&
            el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
        ),
      )
      .toBe(true);
    expect(
      await message.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await expect(reload).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("details.png") });
    await auditAccessibility(page, info, "failure");
    await details.press("Enter");
    let prompts = 0;
    page.on("dialog", async (d) => {
      if (d.type() === "beforeunload") prompts++;
      await d.dismiss();
    });
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await expect(message).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    await expect(reload).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(reload).toBeFocused();
    expect(prompts).toBe(0);
    if (scope === "route") {
      const draft = page.getByRole("textbox", { name: "Draft" });
      await draft.fill("Edited before recovery");
      await reload.press("Enter");
      await expect.poll(() => prompts).toBe(1);
      await expect(draft).toHaveValue("Edited before recovery");
      await page.evaluate(() => window.dispatchEvent(new Event("repair-page")));
      await page
        .getByRole("button", { name: labels["common.retry"] })
        .press("Enter");
      await expect(page.getByText("Restored")).toBeVisible();
      await expect(draft).toHaveValue("Edited before recovery");
      expect(prompts).toBe(1);
    } else {
      const loaded = page.waitForEvent("load");
      await reload.press("Enter");
      await loaded;
      await expect(heading).toBeFocused();
    }
  });
