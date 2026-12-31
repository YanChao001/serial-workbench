import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, test, type Page } from "@playwright/test";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { auditAccessibility } from "./accessibility";
import { withComposition } from "./keyboard";
import { seedBrowserSettings } from "./browser-settings.fixture";

const xterm = createRequire(import.meta.url)("@xterm/xterm/package.json") as {
  version: string;
};

test.use({ serviceWorkers: "block" });

for (const [language, t, button, label] of [
  ["en", en, "Frontend licenses", "Search packages and licenses"],
  ["zh", zhCN, "前端依赖许可", "搜索依赖包和许可证"],
] as const) {
  async function openAbout(page: Page) {
    await page.setViewportSize({ width: 390, height: 640 });
    await seedBrowserSettings(page, { language });
    await page.goto("./#/");
    await expect(page.locator("textarea.workbench-draft")).toBeEditable();
    await page.keyboard.press("Control+k");
    const palette = page.getByRole("dialog", { name: t["commands.title"] });
    const input = palette.getByRole("combobox");
    await expect(input).toBeFocused();
    await input.fill(t["title.about"]);
    await expect(
      palette.getByRole("option", { name: t["title.about"], exact: true }),
    ).toHaveAttribute("aria-selected", "true");
    await input.press("Enter");
    return page.getByRole("dialog", { name: t["title.about"] });
  }

  test(`bundled notices isolate missing and changed files and export from memory (${language})`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    if (!baseURL) throw new Error("Missing browser preview base URL");
    const notice = new URL("./NOTICE", baseURL);
    const license = new URL("./LICENSE", baseURL);
    const external: string[] = [];
    let requests = 0;
    let damaged = true;
    let offline = false;
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== notice.origin) {
        external.push(url.origin);
        return route.abort();
      }
      if (offline) return route.abort();
      if (url.href === notice.href) {
        requests++;
        if (damaged) return route.fulfill({ body: "replacement text" });
      }
      if (damaged && url.href === license.href)
        return route.fulfill({ status: 404 });
      return route.continue();
    });
    const about = await openAbout(page);
    const section = about.getByRole("region", { name: t["licenses.notices"] });
    const open = about.getByRole("button", { name: t["licenses.notices"] });
    await expect(open).toBeVisible();
    expect(requests).toBe(0);
    await open.press("Enter");
    const rows = section.locator("details");
    await expect(rows).toHaveCount(8);
    await expect(
      section.getByText(t["licenses.verified"], { exact: true }),
    ).toHaveCount(6);
    const changed = rows.filter({
      has: page.locator("summary").getByText("NOTICE", { exact: true }),
    });
    await expect(changed.locator("summary")).toContainText(
      t["licenses.changed"],
    );
    await expect(rows.first().locator("summary")).toContainText(
      t["licenses.missing"],
    );
    await changed.locator("summary").press("Enter");
    await expect(changed.locator("code")).toHaveCount(2);
    await expect(changed.getByRole("button")).toHaveCount(0);
    await expect(section.getByText("replacement text")).toHaveCount(0);
    const retry = section.getByRole("button", { name: t["licenses.recheck"] });
    damaged = false;
    await retry.press("Enter");
    await expect(
      section.getByText(t["licenses.verified"], { exact: true }),
    ).toHaveCount(8);
    await expect(retry).toBeFocused();
    offline = true;
    const original = readFileSync(new URL("../../NOTICE", import.meta.url));
    await changed.locator("summary").press("Enter");
    await expect(changed.locator("code")).toHaveText(
      createHash("sha256").update(original).digest("hex"),
    );
    const save = changed.getByRole("button", {
      name: t["licenses.exportNotice"],
    });
    await expect(save).toBeInViewport({ ratio: 0.95 });
    await expect(changed.locator("pre")).toHaveText(original.toString("utf8"));
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      save.press("Enter"),
    ]);
    expect(download.suggestedFilename()).toBe("NOTICE.txt");
    const file = await download.path();
    if (!file) throw new Error("Missing exported notice");
    expect(readFileSync(file)).toEqual(original);
    expect(
      await about.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
    ).toBeLessThanOrEqual(1);
    await auditAccessibility(page, info, "bundled-notices");
    await page.screenshot({
      path: info.outputPath(`bundled-notices-${language}.png`),
    });
    await save.press("Escape");
    await expect(about).toBeHidden();
    expect(requests).toBe(2);
    expect(external).toEqual([]);
  });

  test(`license paging keeps the first new row and final text in view (${language})`, async ({
    page,
  }, info) => {
    const about = await openAbout(page);
    await page.setViewportSize({ width: 390, height: 460 });
    await about
      .getByRole("button", { name: button, exact: true })
      .press("Enter");
    const entries = about.locator("details");
    await expect(entries).toHaveCount(12);
    await expect(about.getByText(t["licenses.verified"])).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`first-${language}.png`) });
    const more = about.getByRole("button", { name: t["licenses.more"] });
    const total: unknown = JSON.parse(
      readFileSync(
        new URL(
          "../../dist-web/third-party/frontend-licenses.json",
          import.meta.url,
        ),
        "utf8",
      ),
    );
    if (!Array.isArray(total)) throw new Error("Invalid inventory");
    for (let i = 12; i < total.length; i += 12) {
      await more.press("Enter");
      await expect(entries).toHaveCount(Math.min(total.length, i + 12));
      const first = entries.nth(i).locator("summary");
      await expect(first).toBeFocused();
      await expect(first).toBeInViewport({ ratio: 0.98 });
    }
    await expect(more).toHaveCount(0);
    const last = entries.last();
    const summary = last.locator("summary");
    await summary.press("Enter");
    await page.screenshot({ path: info.outputPath(`final-${language}.png`) });
    await expect(summary).toBeFocused();
    await expect(summary).toBeInViewport({ ratio: 0.98 });
    await expect(last.locator("pre")).toBeInViewport();
    await expect(about.locator("code")).toBeHidden();
  });

  test(`license search keeps expanded pages until the filter changes (${language})`, async ({
    page,
  }, info) => {
    let reads = 0;
    page.on("request", (request) => {
      if (
        new URL(request.url()).pathname.endsWith(
          "/third-party/frontend-licenses.json",
        )
      )
        reads++;
    });
    const about = await openAbout(page);
    await about
      .getByRole("button", { name: button, exact: true })
      .press("Enter");
    const search = about.getByRole("searchbox");
    await search.fill("MIT");
    const entries = about.locator("details");
    await expect(entries).toHaveCount(12);
    await about
      .getByRole("button", { name: t["licenses.more"] })
      .press("Enter");
    const entry = entries.nth(12);
    const summary = entry.locator("summary");
    await expect(summary).toBeFocused();
    await summary.press("Enter");
    await expect(entry.locator("pre")).toBeInViewport();
    await expect(summary).toBeInViewport({ ratio: 0.95 });
    await expect(summary).toBeFocused();
    await search.focus();
    await search.press("End");
    const list = entries.first().locator("..");
    const scroll = await list.evaluate((el) => el.scrollTop);
    expect(scroll).toBeGreaterThan(0);
    const count = await entries.count();
    async function checkPage(value: string) {
      await expect(search).toBeFocused();
      await expect(search).toHaveValue(value);
      await expect(entries).toHaveCount(count);
      await expect(entry.locator("pre")).toBeInViewport();
      expect(await list.evaluate((el) => el.scrollTop)).toBe(scroll);
    }
    await withComposition(page, async (compose, commit) => {
      await compose("zhong");
      await checkPage("MITzhong");
      await page.screenshot({
        path: info.outputPath(`license-candidate-${language}.png`),
      });
      await compose("");
      await checkPage("MIT");
      await search.fill("mit ");
      await checkPage("mit ");
      await compose("zhong");
      await commit("中");
      await expect(search).toHaveValue("mit 中");
      await expect(entries).toHaveCount(0);
      await expect(about.getByRole("status")).toHaveText(t["licenses.empty"]);
    });
    await search.fill("MIT");
    await expect(entries).toHaveCount(12);
    await search.press("Escape");
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await search.press("Escape");
    await expect(about).toBeHidden();
    expect(reads).toBe(1);
  });

  test(`offline frontend licenses load on demand and open by keyboard (${language})`, async ({
    page,
    context,
    baseURL,
  }, info) => {
    if (!baseURL) throw new Error("Missing browser preview base URL");
    const inventory = new URL("./third-party/frontend-licenses.json", baseURL);
    const bytes = readFileSync(
      new URL(
        "../../dist-web/third-party/frontend-licenses.json",
        import.meta.url,
      ),
    );
    const digest = createHash("sha256").update(bytes).digest("hex");
    const marker = "replacement license text";
    const changed = bytes
      .toString("utf8")
      .replace(/"text"\s*:\s*"/, "$&" + marker);
    const changedDigest = createHash("sha256").update(changed).digest("hex");
    expect(changedDigest).not.toBe(digest);
    const changedRequest = language === "en" ? 2 : 1;
    const external: string[] = [];
    let requests = 0;
    let offline = false;
    await context.routeWebSocket(/.*/, (socket) => {
      external.push(new URL(socket.url()).origin);
      return socket.close();
    });
    await context.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== inventory.origin) {
        external.push(url.origin);
        return route.abort();
      }
      if (url.href === inventory.href) {
        requests++;
        if (language === "en" && requests === 1)
          return route.fulfill({ status: 404 });
        if (requests === changedRequest)
          return route.fulfill({
            contentType: "application/json",
            body: changed,
          });
      }
      if (offline) return route.abort();
      return route.continue();
    });
    const about = await openAbout(page);
    const show = about.getByRole("button", { name: button, exact: true });
    await expect(show).toBeVisible();
    expect(requests).toBe(0);
    await show.press("Enter");
    const search = about.getByRole("searchbox", { name: label, exact: true });
    const save = about.getByRole("button", {
      name: t["licenses.export"],
      exact: true,
    });
    await expect(search).toBeFocused();
    const retry = about.getByRole("button", {
      name: t["common.retry"],
      exact: true,
    });
    if (language === "en") {
      await expect(retry).toBeEnabled();
      await expect(save).toHaveCount(0);
      expect(requests).toBe(1);
      await retry.press("Enter");
    }
    await expect(search).toBeEditable();
    const entries = about.locator("details");
    await expect(about.getByText(t["licenses.changed"])).toBeVisible();
    await expect(about.getByText(t["licenses.expected"])).toBeVisible();
    await expect(about.getByText(t["licenses.actual"])).toBeVisible();
    await expect(about.locator("code")).toHaveText([digest, changedDigest]);
    await expect(about.getByText(marker)).toHaveCount(0);
    await auditAccessibility(page, info, "license-mismatch");
    await page.screenshot({
      path: info.outputPath(`license-mismatch-${language}.png`),
    });
    await expect(entries).toHaveCount(0);
    await expect(save).toHaveCount(0);
    expect(requests).toBe(changedRequest);
    await search.fill("@xterm/xterm");
    await retry.press("Enter");
    await expect(about.getByText(t["licenses.verified"])).toBeVisible();
    await expect(about.getByText(t["licenses.changed"])).toHaveCount(0);
    await expect(search).toHaveValue("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    await expect(entries.locator("summary")).toContainText("@xterm/xterm");
    await search.fill("");
    await expect(entries).toHaveCount(12);
    await about
      .getByRole("button", {
        name: language === "en" ? "Show more" : "显示更多",
      })
      .press("Enter");
    await expect.poll(() => entries.count()).toBeGreaterThan(12);
    await expect(entries.nth(12).locator("summary")).toBeFocused();
    await search.fill("no-matching-package-098765");
    await expect(entries).toHaveCount(0);
    await expect(about.getByRole("status")).toHaveText(t["licenses.empty"]);
    await search.fill("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    const summary = entries.locator("summary");
    await expect(summary).toContainText("@xterm/xterm");
    await expect(summary).toContainText(xterm.version);
    await expect(summary).toContainText("MIT");
    await search.fill("MIT");
    await expect.poll(() => entries.count()).toBeGreaterThan(1);
    await expect(summary.filter({ hasNotText: "MIT" })).toHaveCount(0);

    await search.fill("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    await summary.press("Enter");
    const original = readFileSync(
      new URL("../../node_modules/@xterm/xterm/LICENSE", import.meta.url),
      "utf8",
    ).trim();
    await expect(entries.getByText(original, { exact: true })).toBeVisible();
    await expect(summary).toBeFocused();

    offline = true;
    const checksum = about.locator("code").filter({ hasText: digest });
    const verification = about.getByRole("button", { name: /SHA-256/ });
    await expect(checksum).toBeHidden();
    await verification.press("Enter");
    await expect(verification).toHaveAttribute("aria-expanded", "true");
    await expect(checksum).toBeVisible();
    await expect(checksum).toHaveText(digest);
    await verification.press("Space");
    await expect(checksum).toBeHidden();
    await expect(verification).toBeFocused();
    await expect(entries.getByText(original, { exact: true })).toBeVisible();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      save.press("Enter"),
    ]);
    expect(download.suggestedFilename()).toBe("frontend-licenses.json");
    const file = await download.path();
    if (!file) throw new Error("Missing downloaded license inventory");
    expect(readFileSync(file)).toEqual(bytes);
    await expect(
      about.getByText(t["licenses.download"], { exact: true }),
    ).toBeVisible();
    await expect(save).toBeFocused();
    await expect(search).toHaveValue("@xterm/xterm");
    await expect(entries).toHaveCount(1);
    await expect(entries.getByText(original, { exact: true })).toBeVisible();
    expect(
      await about.evaluate((dialog) => dialog.scrollWidth - dialog.clientWidth),
    ).toBeLessThanOrEqual(1);
    await auditAccessibility(page, info, "offline-licenses");
    await page.screenshot({
      path: info.outputPath(`frontend-licenses-${language}-390.png`),
    });
    expect(requests).toBe(changedRequest + 1);
    await save.press("Escape");
    await expect(about).toBeHidden();
    expect(external).toEqual([]);
  });
}
