import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { seedWorkbenchFixture } from "./workbench.fixture";

async function sharing(page: Page, language: "zh" | "en") {
  await page.setViewportSize({ width: 320, height: 420 });
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "light" : "dark",
    motion: "reduced",
    sharedSettings: { fontSize: "lg" },
  });
  await page.goto("./#/settings?focus=lanAccess");
  const t = language === "en" ? en : zhCN;
  const manage = page.getByRole("button", {
    name: t["lanAccess.manage"],
    exact: true,
  });
  await expect(manage).toBeEnabled();
  const panel = page.getByRole("dialog", {
    name: t["lanAccess.title"],
    exact: true,
  });
  const copy = panel.getByRole("button", {
    name: t["lanAccess.copy"],
    exact: true,
  });
  return { t, manage, panel, copy };
}

async function release(page: Page) {
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("release-sharing"));
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
  });
}

async function noWrites(page: Page) {
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.lanCommands.filter((c) => c.kind !== "status"),
    ),
  ).toEqual([]);
}

for (const language of ["en", "zh"] as const) {
  test(`LAN clipboard replies stay with their dialog in ${language}`, async ({
    page,
  }, info) => {
    const { manage, panel, t, copy } = await sharing(page, language);
    await manage.click();
    await expect(copy).toBeVisible();
    await page.screenshot({
      path: info.outputPath("invite-" + language + ".png"),
    });
    expect(
      await panel.evaluate((p) => p.scrollWidth - p.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.evaluate((fail) => {
      window.workbenchFixture.clipboardGate = new Promise<void>(
        (resolve, reject) => {
          window.addEventListener(
            "release-sharing",
            () => (fail ? reject({ code: "HOST_BUSY" }) : resolve()),
            { once: true },
          );
        },
      );
    }, language === "zh");
    await copy.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.copiedLanInfo.length),
      )
      .toBe(1);
    await expect(copy).toHaveAttribute("aria-busy", "true");
    await expect(copy).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Escape");
    await expect(manage).toBeFocused();
    await manage.click();
    await expect(copy).toBeEnabled();
    await release(page);
    expect(await page.getByText(t["lanAccess.copied"]).count()).toBe(0);
    await expect(panel.getByRole("alert")).toHaveCount(0);
    expect(await page.locator("[data-sonner-toast]").count()).toBe(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.copiedLanInfo.length),
    ).toBe(1);
    await copy.click();
    await expect(panel.getByText(t["lanAccess.copied"])).toBeVisible();
    await noWrites(page);
  });
}

test("LAN initial read failure explains reload and restores keyboard focus", async ({
  page,
}, info) => {
  const { manage, panel, t } = await sharing(page, "en");
  await page.evaluate(() => window.workbenchFixture.setLanStatus());
  await manage.click();
  const reload = panel.getByRole("button", { name: t["lanAccess.retry"] });
  await expect(reload).toBeEnabled();
  await page.screenshot({ path: info.outputPath("read-error.png") });
  await expect(panel.getByRole("alert")).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.setLanStatus(window.workbenchFixture.lanStatus()),
  );
  await reload.press("Enter");
  await expect(panel.getByLabel(t["lanAccess.address"])).toBeFocused();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  await noWrites(page);
});

test("LAN initial read can be dismissed without letting an old reply replace a new visit", async ({
  page,
}) => {
  const { manage, panel, copy, t } = await sharing(page, "zh");
  await page.evaluate(() => {
    window.workbenchFixture.lanStatusGate = new Promise<void>((resolve) =>
      window.addEventListener("release-sharing", () => resolve(), {
        once: true,
      }),
    );
  });
  await manage.click();
  await expect(panel.getByText(t["lanAccess.loading"])).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
  await page.evaluate(() =>
    window.workbenchFixture.setLanStatus({
      ...window.workbenchFixture.lanStatus(),
      listener: { kind: "listening", address: "127.0.0.1:8022" },
    }),
  );
  await manage.click();
  await expect(copy).toBeEnabled();
  await release(page);
  await expect(panel.getByText(/127\.0\.0\.1:8022/)).toBeVisible();
  await noWrites(page);
});
