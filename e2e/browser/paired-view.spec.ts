import { expect, test, type Page } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import { mountBrowserFixture } from "./paired-browser";
import { pairedFrameScript } from "./plugin-frame";
import { getLocale } from "../../src/i18n/registry";

async function serveView(page: Page, stallFirst: boolean) {
  await mountBrowserFixture(page, "paired-view");
  const frame = await pairedFrameScript();
  let requests = 0;
  await page.route("**/browser-plugin-frame", (route) => {
    requests++;
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body:
        stallFirst && requests === 1
          ? "<body></body>"
          : "<body><script>" + frame + "</script></body>",
    });
  });
  return () => requests;
}

test("long paired view title keeps recovery and the reader available when switching language", async ({
  page,
}, info) => {
  const requests = await serveView(page, true);
  const compact = { width: 328, height: 264 };
  await page.setViewportSize(compact);
  await page.goto("./?long#zh");
  const opener = page.getByRole("button", { name: "Open", exact: true });
  await opener.click();
  const dialog = page.getByRole("dialog");
  const title = dialog.getByRole("heading");
  const language = dialog.getByRole("combobox");
  const close = dialog.getByRole("button", { name: "关闭" });
  const loading = dialog.getByRole("status");
  await expect(loading).toHaveText(
    getLocale("zh").messages["plugins.viewLoading"],
  );
  await expect.poll(requests).toBe(1);
  await dialog.screenshot({ path: info.outputPath("loading.png") });
  for (const item of [loading, language, close])
    await expect(item).toBeInViewport({ ratio: 1 });
  await expect(dialog).toHaveAccessibleName(await title.innerText());
  await expect(title).toHaveAttribute("title", await title.innerText());
  await language.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(title).toBeFocused();
  await page.keyboard.press("End");
  await expect
    .poll(() =>
      title.evaluate(
        (el) =>
          el.scrollTop > 0 &&
          el.scrollTop + el.clientHeight >= el.scrollHeight - 1,
      ),
    )
    .toBe(true);
  await page.keyboard.press("Tab");
  await expect(language).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event("drop-reader")));
  const retry = dialog.getByRole("button", {
    name: getLocale("zh").messages["plugins.reloadView"],
  });
  const alert = dialog.getByRole("alert");
  await expect(alert).toHaveText(getLocale("zh").messages["plugins.viewError"]);
  await dialog.screenshot({ path: info.outputPath("retry.png") });
  for (const item of [alert, retry])
    await expect(item).toBeInViewport({ ratio: 1 });
  await auditAccessibility(page, info, "long-title-retry");
  await retry.press("Enter");
  const frame = page.locator("iframe");
  await expect(page.frameLocator("iframe").locator("pre")).toHaveText(
    "RX · session",
  );
  await dialog.screenshot({ path: info.outputPath("connected-zh.png") });
  await expect(title).toContainText("测试台");
  const height = await frame.evaluate((frame) => frame.clientHeight);
  expect(height).toBeGreaterThan(compact.height / 2);
  await language.press("ArrowDown");
  await page.getByRole("option", { name: "English" }).click();
  await expect(title).toContainText("Bench");
  await expect(frame).toHaveAttribute("title", await title.innerText());
  await expect(dialog).toHaveAccessibleName(await title.innerText());
  await expect(language).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("connected-en.png") });
  expect(await frame.evaluate((frame) => frame.clientHeight)).toBe(height);
  expect(await title.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page.frameLocator("iframe").locator("pre")).toHaveText(
    "RX · session",
  );
  await page.keyboard.press("Escape");
  await expect(opener).toBeFocused();
  expect(requests()).toBe(2);
});

for (const language of ["zh", "en"] as const) {
  test(`paired view keeps loading and retry usable across compact navigation (${language})`, async ({
    page,
  }, info) => {
    const labels = getLocale(language).messages;
    const requests = await serveView(page, true);
    const wide = { width: 960, height: 640 };
    const narrow = { width: 360, height: 320 };
    await page.setViewportSize(wide);
    await page.goto("./#" + language);
    const sidebar = page.locator("#app-sidebar");
    await expect(sidebar).toBeVisible();
    const opener = page.getByRole("button", { name: "Open", exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog");
    const loading = dialog.getByRole("status");
    const close = dialog.getByRole("button", { name: labels["common.close"] });
    await expect(loading).toHaveText(labels["plugins.viewLoading"]);
    await expect.poll(requests).toBe(1);
    await close.focus();
    await page.keyboard.press("Control+b");
    await page.setViewportSize(narrow);
    await expect(sidebar).toBeHidden();
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");
    await expect(close).toBeFocused();
    await expect(close).toBeInViewport({ ratio: 1 });
    await expect(loading).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("loading-" + language + ".png"),
    });
    await page.evaluate(() => window.dispatchEvent(new Event("drop-reader")));
    const retry = dialog.getByRole("button", {
      name: labels["plugins.reloadView"],
    });
    await expect(dialog.getByRole("alert")).toHaveText(
      labels["plugins.viewError"],
    );
    await expect(retry).toBeInViewport({ ratio: 1 });
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(retry).toBeFocused();
    await page.screenshot({
      path: info.outputPath("retry-" + language + ".png"),
    });
    await retry.press("Enter");
    await expect(page.frameLocator("iframe").locator("pre")).toHaveText(
      "RX · session",
    );
    await page.setViewportSize(wide);
    await expect(sidebar).toBeVisible();
    await expect(dialog.getByRole("heading")).not.toHaveAttribute(
      "tabindex",
      "0",
    );
    await expect(close).toBeFocused();
    await close.press("Enter");
    await expect(opener).toBeFocused();
    await expect(page.locator("body")).toHaveAttribute("data-attachments", "2");
    expect(requests()).toBe(2);
    await opener.press("Control+b");
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
  });
}

for (const { language, event, message } of [
  { language: "en", event: "drop-reader", message: "plugins.viewInterrupted" },
  { language: "zh", event: "reload-page", message: "plugins.viewPageChanged" },
  { language: "en", event: "load-timeout", message: "plugins.viewTimeout" },
  { language: "zh", event: "drop-main", message: "plugins.viewDisconnected" },
  { language: "zh", event: "restart-plugin", message: "plugins.viewExpired" },
] as const) {
  test(`paired view restores focus after ${event} (${language})`, async ({
    page,
  }, info) => {
    const labels = getLocale(language).messages;
    const timeout = event === "load-timeout";
    await serveView(page, timeout);
    if (timeout) await page.clock.install();
    await page.setViewportSize({
      width: language === "zh" ? 360 : 940,
      height: 600,
    });
    await page.goto("./#" + language);
    const opener = page.getByRole("button", { name: "Open", exact: true });
    await opener.click();
    const terminal = page.frameLocator("iframe").locator("pre");
    const dialog = page.getByRole("dialog");
    const languageBox = dialog.getByRole("combobox");
    if (timeout) {
      await expect(dialog.getByRole("status")).toHaveText(
        labels["plugins.viewLoading"],
      );
      await languageBox.focus();
    } else {
      await expect(terminal).toHaveText("RX · session");
      await terminal.focus();
    }
    const original = await dialog.boundingBox();
    if (timeout) await page.clock.runFor(10500);
    else if (event === "reload-page")
      await terminal.evaluate(() => location.reload());
    else
      await page.evaluate(
        (reason) => window.dispatchEvent(new Event(reason)),
        event,
      );
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    expect(await dialog.boundingBox()).toEqual(original);
    await expect(dialog).not.toContainText("private detail");
    await page.screenshot({
      path: info.outputPath("paired-" + event + "-" + language + ".png"),
    });
    await expect(alert).toHaveText(labels[message]);
    await expect(dialog.locator("iframe")).toHaveCount(0);
    await expect(page.locator("body")).toHaveAttribute("data-attachments", "1");
    const close = dialog.getByRole("button", { name: labels["common.close"] });
    await expect(timeout ? languageBox : close).toBeFocused();
    const retry = dialog.getByRole("button", {
      name: labels["plugins.reloadView"],
    });
    if (event === "drop-reader") {
      await expect(retry).toBeVisible();
      await page.keyboard.press("Tab");
      await expect(retry).toBeFocused();
      await page.keyboard.down("Enter");
      await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
      await expect(terminal).toHaveText("RX · session");
      await expect(alert).toHaveCount(0);
      await expect(page.locator("body")).toHaveAttribute(
        "data-attachments",
        "2",
      );
      await terminal.focus();
    } else {
      await expect(retry).toHaveCount(0);
      if (event === "drop-main")
        await page
          .locator("main button")
          .evaluate((button) => button.setAttribute("disabled", ""));
    }
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(
      event === "drop-main" ? page.locator("main") : opener,
    ).toBeFocused();
  });
}
