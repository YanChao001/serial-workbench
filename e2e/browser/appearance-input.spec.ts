/// <reference lib="dom" />
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function openAppearance(
  page: Page,
  language: "en" | "zh" = "en",
  large = false,
) {
  await seedWorkbenchFixture(page, {
    currentPage: "settings",
    language,
    theme: language === "en" ? "dark" : "light",
    motion: "full",
    backgroundIntensity: 50,
    sharedSettings: {
      font: "geist",
      fontSize: large ? "lg" : "md",
      radius: "soft",
    },
  });
  await page.goto("./#/settings");
  await expect(
    page.locator("#settings-language").getByRole("combobox"),
  ).toBeEnabled();
}

for (const [key, next] of [
  ["radius", "round"],
  ["fontSize", "lg"],
  ["motion", "reduced"],
] as const) {
  test(`appearance ${key} requires a fresh press after moving focus`, async ({
    page,
  }) => {
    await openAppearance(page);
    const group = page.locator("#settings-" + key);
    const selected = group.locator('[data-state="on"]');
    const target = group.locator('[data-slot="toggle-group-item"]').last();
    await selected.focus();
    await page.keyboard.down("Enter");
    await page.keyboard.press("ArrowRight");
    await expect(target).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(target).toHaveAttribute("data-state", "off", {
      timeout: 2000,
    });
    const writes = () =>
      page.evaluate(
        (key) => window.workbenchFixture.settingsWrites.map((v) => v[key]),
        key,
      );
    expect(await writes()).toEqual([]);
    await target.press("Enter");
    await expect(target).toHaveAttribute("data-state", "on");
    await target.click();
    await expect.poll(writes).toEqual([next]);
  });
}

for (const [key, next] of [
  ["language", "zh"],
  ["font", "mono"],
] as const) {
  test(`appearance ${key} ignores Enter repeats in the open menu and restores focus`, async ({
    page,
  }) => {
    await openAppearance(page);
    const trigger = page.locator("#settings-" + key).getByRole("combobox");
    await trigger.focus();
    await page.keyboard.down("Enter");
    const option = page.getByRole("option", {
      name: key === "language" ? "简体中文" : "Mono",
      exact: true,
    });
    await expect(option).toBeVisible();
    await page.keyboard.press(key === "language" ? "Home" : "End");
    await expect(option).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(option).toBeFocused({ timeout: 2000 });
    const writes = () =>
      page.evaluate(
        (key) => window.workbenchFixture.settingsWrites.map((v) => v[key]),
        key,
      );
    expect(await writes()).toEqual([]);
    await page.keyboard.down("Enter");
    await expect(trigger).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
    await expect.poll(writes).toEqual([next]);
    await trigger.click();
    await option.click();
    await expect(trigger).toBeFocused();
    expect(await writes()).toEqual([next]);
    await page.reload();
    await expect(trigger).toContainText(
      key === "language" ? "简体中文" : "Mono",
    );
  });
}

for (const language of ["en", "zh"] as const) {
  test(`appearance choices fit a narrow window at large font size in ${language}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 610 });
    await openAppearance(page, language, true);
    const radius = page.locator("#settings-radius");
    await radius.evaluate((node) => node.scrollIntoView({ block: "start" }));
    await page.screenshot({ path: info.outputPath(`options-${language}.png`) });
    for (const id of ["radius", "fontSize", "motion"]) {
      const group = page.locator(
        "#settings-" + id + " [data-slot=toggle-group]",
      );
      expect(
        await group.evaluate(
          (node) =>
            new Set(
              Array.from(node.querySelectorAll("button"), (b) => b.offsetTop),
            ).size,
        ),
      ).toBe(1);
      expect(
        await group.evaluate(
          (node) =>
            node.scrollWidth <= node.clientWidth &&
            Array.from(node.querySelectorAll("button")).every(
              (item) => item.scrollWidth <= item.clientWidth,
            ),
        ),
      ).toBe(true);
    }
    const controlSizes = await page
      .locator(
        "#settings-language [role=combobox], #settings-font [role=combobox]",
      )
      .evaluateAll((items) =>
        items.map((item) => item.getBoundingClientRect().height),
      );
    expect(controlSizes).toHaveLength(2);
    expect(controlSizes[0]).toBe(controlSizes[1]);
  });
}
