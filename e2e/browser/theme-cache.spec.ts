import { appConfig } from "./json-fixtures";
import { seedBrowserSettings } from "./browser-settings.fixture";
import { expect, test, type Page } from "@playwright/test";
import { seedWorkbenchFixture } from "./workbench.fixture";

const writes = (page: Page) =>
  page.evaluate(() =>
    window.workbenchFixture.settingsWrites.map((value) => value.theme),
  );
const themeChoice = (page: Page, name: string) =>
  page.locator("#settings-theme").getByRole("button", { name, exact: true });

test("theme choices ignore held Enter even after focus moves", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/settings");
  const dark = themeChoice(page, "Dark");
  const system = themeChoice(page, "System");
  await dark.focus();
  await page.keyboard.down("Enter");
  try {
    await expect.poll(() => writes(page)).toEqual(["dark"]);
    await page.keyboard.press("Tab");
    await expect(system).toBeFocused();
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(dark).toHaveAttribute("aria-pressed", "true");
  expect(await writes(page)).toEqual(["dark"]);
  await page.keyboard.press("Enter");
  await expect.poll(() => writes(page)).toEqual(["dark", "system"]);
});

test("theme choices skip unchanged modes in settings, View and Quick actions", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/settings");
  await themeChoice(page, "Light").click();
  await page
    .getByRole("button", { name: "View", exact: true })
    .press("ArrowDown");
  const light = page.getByRole("menuitemradio", { name: "Light", exact: true });
  await expect(light).toBeChecked();
  await light.press("Enter");
  await expect(light).toBeHidden();
  await page.keyboard.press("Control+k");
  const quick = page.getByRole("dialog", { name: "Quick actions" });
  await quick.getByRole("combobox").fill("Light");
  await quick
    .getByRole("option")
    .filter({ hasText: /^Light$/ })
    .click();
  await expect(quick).toBeHidden();
  await themeChoice(page, "Dark").click();
  await expect.poll(async () => (await writes(page)).at(-1)).toBe("dark");
  expect(await writes(page)).toEqual(["dark"]);
});

test("theme choices distinguish system mode from the same visible color", async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: "light" });
  await seedWorkbenchFixture(page, { language: "en", theme: "light" });
  await page.goto("./#/settings");
  const system = themeChoice(page, "System");
  const toggle = page.getByRole("button", {
    name: "Toggle theme",
    exact: true,
  });
  await system.click();
  await expect(toggle).toHaveAccessibleDescription(
    "Switch from System to Dark",
  );
  await expect.poll(() => writes(page)).toEqual(["system"]);
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect(system).toHaveAttribute("aria-pressed", "true");
  await expect(toggle).toHaveAccessibleDescription(
    "Switch from System to Light",
  );
  await themeChoice(page, "Dark").click();
  await expect.poll(() => writes(page)).toEqual(["system", "dark"]);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(toggle).toHaveAccessibleDescription("Switch from Dark to Light");
  await toggle.click();
  await expect(themeChoice(page, "Light")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect.poll(() => writes(page)).toEqual(["system", "dark", "light"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["zh", "en"] as const) {
  test(`theme choices fit one row in narrow settings (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 620 });
    await seedBrowserSettings(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      background: "plain",
    });
    await page.goto("./#/settings");
    const choices = page.locator("#settings-theme button");
    await expect(choices).toHaveCount(3);
    await page.screenshot({ path: info.outputPath(`theme-${language}.png`) });
    const positions = await choices.evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().top),
    );
    expect(new Set(positions).size).toBe(1);
    await page.setViewportSize({ width: 260, height: 540 });
    const rows = await choices.evaluateAll((buttons) =>
      buttons.map((button) => button.getBoundingClientRect().top),
    );
    expect(new Set(rows).size).toBe(3);
    await expect(page.locator("#settings-theme")).toBeInViewport();
    await page.screenshot({
      path: info.outputPath(`theme-small-${language}.png`),
    });
  });
}

test("另一个标签页的主题缓存不会覆盖当前偏好或引发主题反复切换", async ({
  page,
  context,
}) => {
  await seedBrowserSettings(page);
  await page.goto("./#/settings");
  await page
    .locator("#settings-theme")
    .getByRole("button", { name: "Light", exact: true })
    .click();
  const other = await context.newPage();
  await other.goto("./#/settings");
  await expect(
    other
      .locator("#settings-theme")
      .getByRole("button", { name: "Light", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  for (const tab of [page, other])
    await tab.evaluate((key) => {
      document.documentElement.dataset.themeCacheEvents = "0";
      window.addEventListener("storage", (event) => {
        if (event.key === key)
          document.documentElement.dataset.themeCacheEvents = String(
            Number(document.documentElement.dataset.themeCacheEvents) + 1,
          );
      });
    }, `${appConfig.browserStorageNamespace}:preview-theme-v0`);
  await page
    .locator("#settings-theme")
    .getByRole("button", { name: "Dark", exact: true })
    .click();
  // 连续观察若干帧，覆盖另一标签页收到 storage 后的 React 提交。
  const themes = await other.evaluate(async () => {
    const values: boolean[] = [];
    for (let frame = 0; frame < 12; frame++) {
      await new Promise(requestAnimationFrame);
      values.push(document.documentElement.classList.contains("dark"));
    }
    return values;
  });
  expect(themes).toEqual(Array<boolean>(12).fill(false));
  for (const tab of [page, other])
    expect(
      Number(await tab.locator("html").getAttribute("data-theme-cache-events")),
    ).toBeLessThanOrEqual(1);
  await expect(page.locator("html")).toHaveClass(/dark/);
  expect(
    await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? "{}").value.theme,
      `${appConfig.browserStorageNamespace}:preview-settings-v0`,
    ),
  ).toBe("dark");
  await other.reload();
  await expect(other.locator("html")).toHaveClass(/dark/);
  await expect(
    other
      .locator("#settings-theme")
      .getByRole("button", { name: "Dark", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
});
