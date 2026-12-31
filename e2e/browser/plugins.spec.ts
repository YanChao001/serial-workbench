import {
  confirmWhilePressed,
  holdCompositionEnter,
  withComposition,
} from "./keyboard";
import { pasteLines } from "./automation-hex";
import { en } from "../../src/i18n/en";
import { auditAccessibility } from "./accessibility";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  expect,
  test,
  type Locator,
  type Page,
  type TestInfo,
} from "@playwright/test";
import { hostRetry, listRetry } from "../plugin-recovery-locators";
import { xyCaptureFixture } from "./xy-capture.fixture";
import { checkChartSelection } from "./chart-selection";
import type {
  NodePackageInstallation,
  NodePackageRuntimeStatus,
  NodePackageSourceKey,
} from "@serial-workbench/contracts";
import automationManifest from "../../packages/plugin-sdk/examples/reference-automation/builtin-manifest.json" with { type: "json" };
import bundledAutomation from "../../crates/host/resources/node-packages/automation.json" with { type: "json" };
import bundledChart from "../../crates/host/resources/node-packages/chart.json" with { type: "json" };
import bundledFraming from "../../crates/host/resources/node-packages/framing.json" with { type: "json" };
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import { alignXY } from "../../packages/plugin-sdk/examples/reference-statistics/align-xy";
import { summarize } from "../../packages/plugin-sdk/examples/reference-statistics/main";
import { spectrum } from "../../packages/plugin-sdk/examples/reference-statistics/spectrum";
import { getLocale } from "../../src/i18n/registry";
import { createTranslator } from "../../src/i18n/translate";
import {
  delayClipboardWrite,
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";

function exampleManifest(example: string) {
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        `../../packages/plugin-sdk/examples/reference-${example}/manifest.json`,
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error(`Invalid ${example} manifest`);
  return manifest;
}

const terminalManifest = exampleManifest("terminal");

const archiveSha256 = "a".repeat(64);
const publicKeySha256 = "b".repeat(64);
const source = {
  source: "Workbench",
  keyId: "terminal-signing",
  publicKey: [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21,
    22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
  ],
  publicKeySha256,
  approved: true,
} satisfies NodePackageSourceKey;

async function tabToPluginControl(page: Page, target: Locator, maxSteps = 8) {
  for (let i = 0; i < maxSteps; i++) {
    if (await target.evaluate((node) => node === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

function statisticsPlugin() {
  return xyCaptureFixture().plugin;
}

function terminalPlugin() {
  return {
    archive: {
      reference: {
        kind: "file",
        id: "reference-terminal",
        hostId: "workbench-gui-host",
      },
      name: "terminal.zip",
      length: "4096",
      mime: "application/zip",
    },
    installation: {
      manifest: terminalManifest,
      archiveSha256,
      verifiedSource: {
        source: source.source,
        keyId: source.keyId,
        publicKeySha256,
      },
      enabled: false,
      executionTrust: null,
    },
    source,
  };
}

function terminalMarket(holdInstall = false) {
  const plugin = terminalPlugin();
  const release = {
    version: terminalManifest.version,
    publishedAt: "2026-11-24T01:00:00Z",
    archiveSha256,
    archiveBytes: "4096",
    source: plugin.installation.verifiedSource,
  };
  const terminal = {
    id: terminalManifest.id,
    name: "Serial Terminal Market",
    description: "Monitor and respond to serial data.",
    license: "Apache-2.0",
    tags: ["terminal"],
    rating: {
      score: 4.25,
      count: "12",
      observedAt: "2026-11-24T00:00:00Z",
      discussionUrl: "https://example.invalid/discussions/terminal",
    },
    releases: [
      release,
      { ...release, version: "0.1.2", archiveSha256: "1".repeat(64) },
    ],
  };
  const catalogDigest = "d".repeat(64);
  const market = {
    first: { catalogDigest, packages: [terminal], nextAfter: terminal.id },
    next: {
      catalogDigest,
      packages: [
        {
          ...terminal,
          id: "terminal.unapproved",
          name: "Additional Terminal",
          releases: [
            {
              ...release,
              source: { ...release.source, publicKeySha256: "f".repeat(64) },
            },
          ],
        },
      ],
    },
    holdInstall,
  } satisfies NonNullable<
    NonNullable<Parameters<typeof seedWorkbenchFixture>[1]["plugin"]>["market"]
  >;
  return { ...plugin, market };
}

for (const language of ["en", "zh"] as const) {
  test(`plugin keyboard navigation and accessibility (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize(
      zh ? { width: 410, height: 520 } : { width: 1240, height: 840 },
    );
    await seedWorkbenchFixture(page, {
      plugin: terminalMarket(),
      language,
      theme: zh ? "dark" : "light",
      backgroundIntensity: 0,
    });
    await page.goto("./#/plugins");
    const installed = page.getByRole("tab", { selected: true });
    await expect(installed).toBeVisible();
    await auditAccessibility(page, info, "installed");
    await installed.focus();
    await page.keyboard.press("ArrowRight");
    const market = page.getByRole("tab", {
      name: zh ? "插件市场" : "Plugin market",
    });
    await expect(market).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(market).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Tab");
    const search = page.getByRole("searchbox");
    await expect(search).toBeFocused();
    await search.press("Enter");
    const card = page.getByRole("button", { name: /Serial Terminal Market/ });
    await expect(card).toHaveAccessibleName("Serial Terminal Market 0.1.3");
    await auditAccessibility(page, info, "market");
    await tabToPluginControl(page, card);
    await page.keyboard.press("Enter");
    const details = page.getByRole("dialog", {
      name: "Serial Terminal Market",
    });
    await expect(details).toBeVisible();
    const materials = details
      .locator("summary")
      .filter({ hasText: zh ? "目录声明许可" : "Catalog license" });
    await expect(materials).toContainText("Apache-2.0");
    await materials.press("Enter");
    await expect(
      details.getByText(archiveSha256, { exact: true }),
    ).toBeVisible();
    await auditAccessibility(page, info, "details");
    await page.keyboard.press("Escape");
    await expect(details).toBeHidden();
    await expect(card).toBeFocused();
    await page.keyboard.press("Tab");
    const more = page.getByRole("button", {
      name: zh ? "加载更多" : "Load more",
    });
    await expect(more).toBeFocused();
    await page.keyboard.press("Enter");
    const next = page.getByRole("button", { name: /Additional Terminal/ });
    await expect(next).toBeVisible();
    await expect(next).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("dialog", { name: "Additional Terminal" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(next).toBeFocused();
  });
}

for (const [reason, message] of [
  ["catalogSignature", "The market catalog signature could not be verified."],
  ["catalogIdentity", "The market catalog ID does not match"],
] as const) {
  test(`market verification explains ${reason} and recovers on retry`, async ({
    page,
  }) => {
    const plugin = terminalMarket();
    const continuation = reason === "catalogSignature";
    const diagnostic = "Internal market verification diagnostic";
    await seedWorkbenchFixture(page, {
      backgroundIntensity: 0,
      plugin: {
        ...plugin,
        market: {
          ...plugin.market,
          searchFailure: {
            onRead: continuation ? 2 : 1,
            error: {
              code: "INTEGRITY_FAILED",
              message: diagnostic,
              retryable: false,
              details: { component: "marketplace", reason },
            },
          },
        },
      },
    });
    await page.goto("./#/plugins");
    await page.getByRole("tab", { name: "Plugin market" }).click();
    const input = page.getByRole("searchbox", { name: "Search plugins" });
    const card = page.getByRole("button", { name: /Serial Terminal Market/ });
    const notice = page.getByText(message);
    await input.fill("terminal");
    await input.press("Enter");
    if (continuation) {
      await expect(card).toBeVisible();
      await page.getByRole("button", { name: "Load more" }).click();
    }
    await expect(notice).toBeVisible();
    await expect(page.getByText(diagnostic)).toHaveCount(0);
    await expect(page.getByText(reason)).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(
      0,
    );
    if (continuation) await expect(input).toBeFocused();
    await input.press("Enter");
    await expect(card).toBeVisible();
    await expect(notice).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.marketReads),
    ).toEqual([
      { text: "terminal" },
      ...(continuation
        ? [
            {
              text: "terminal",
              after: terminalManifest.id,
              catalogDigest: plugin.market.first.catalogDigest,
            },
          ]
        : []),
      { text: "terminal" },
    ]);
  });
}

for (const language of ["zh", "en"] as const) {
  test(`complete plugin queries respect the same limit across tabs (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const plugin = terminalMarket();
    await page.setViewportSize({ width: zh ? 394 : 1100, height: 590 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      plugin: {
        ...plugin,
        initiallyInstalled: true,
        market: { ...plugin.market, holdNextPage: true },
      },
    });
    await page.goto("./#/plugins");
    const input = page.getByRole("searchbox");
    const limit = "a".repeat(255) + "📟";
    const tooLong = limit + "B";
    await input.focus();
    await page.keyboard.insertText(tooLong);
    await expect(input).toHaveValue(tooLong, { timeout: 1500 });
    await expect(input).toHaveAccessibleDescription(/256/);
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(
      page.getByText(zh ? "没有符合条件的插件。" : "No matching plugins."),
    ).toBeHidden();
    await page
      .getByRole("tab", { name: zh ? "插件市场" : "Plugin market" })
      .click();
    const submit = page
      .getByRole("search")
      .getByRole("button", { name: zh ? "搜索" : "Search", exact: true });
    const reads = () =>
      page.evaluate(() => window.workbenchFixture.marketReads);
    await input.press("Enter");
    await expect(submit).toBeDisabled();
    await expect(input).toHaveValue(tooLong);
    expect(await reads()).toEqual([]);
    await page.screenshot({
      path: info.outputPath("market-query-" + language + ".png"),
    });
    await input.press("End");
    await input.press("Backspace");
    await expect(input).toHaveValue(limit);
    await expect(submit).toBeEnabled();
    await input.press("Enter");
    const more = page.getByRole("button", {
      name: zh ? "加载更多" : "Load more",
    });
    await expect(more).toBeVisible();
    expect(await reads()).toEqual([{ text: limit }]);
    await more.click();
    await expect(more).toHaveAttribute("aria-busy", "true");
    await input.fill(tooLong);
    await page.evaluate(() => window.workbenchFixture.finishMarketPage!());
    await expect(input).toHaveAccessibleDescription(/256/);
    await expect(more).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Additional Terminal/ }),
    ).toBeHidden();
    expect(await reads()).toHaveLength(2);
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("returning to a paused market page allows a manual retry without loading in the background", async ({
  page,
}) => {
  const plugin = terminalMarket();
  await seedWorkbenchFixture(page, {
    plugin: { ...plugin, market: { ...plugin.market, holdNextPage: true } },
  });
  await page.goto("./#/plugins");
  await page.getByRole("tab", { name: "Plugin market" }).click();
  const search = page.getByRole("searchbox", { name: "Search plugins" });
  await search.fill("terminal");
  await search.press("Enter");
  const more = page.getByRole("button", { name: "Load more" });
  const first = page.getByRole("button", { name: /Serial Terminal Market/ });
  const second = page.getByRole("button", { name: /Additional Terminal/ });
  const reads = () => page.evaluate(() => window.workbenchFixture.marketReads);
  await more.press("Enter");
  await expect(more).toHaveAttribute("aria-busy", "true");
  await expect.poll(reads).toHaveLength(2);
  await page.evaluate(() => {
    location.hash = "#/settings";
  });
  await expect(
    page.getByRole("searchbox", { name: "Search settings" }),
  ).toBeVisible();
  await page.evaluate(() => {
    window.addEventListener(
      "finish-old-page",
      window.workbenchFixture.finishMarketPage!,
      { once: true },
    );
  });
  await page.goBack();
  await expect(first).toBeVisible();
  await expect(search).toHaveValue("terminal");
  await expect(more).toBeEnabled();
  await expect(more).toHaveAttribute("aria-busy", "false");
  expect(await reads()).toHaveLength(2);
  await more.press("Enter");
  await expect.poll(reads).toHaveLength(3);
  await page.evaluate(async () => {
    window.dispatchEvent(new Event("finish-old-page"));
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  });
  await expect(second).toHaveCount(0);
  await expect(more).toHaveAttribute("aria-busy", "true");
  await expect(more).toBeFocused();
  await page.evaluate(() => window.workbenchFixture.finishMarketPage!());
  await expect(second).toBeFocused();
  const continuation = {
    text: "terminal",
    after: terminalManifest.id,
    catalogDigest: plugin.market.first.catalogDigest,
  };
  expect(await reads()).toEqual([
    { text: "terminal" },
    continuation,
    continuation,
  ]);
});

test("late market pages keep focus on the user's new control", async ({
  page,
}) => {
  const plugin = terminalMarket();
  await seedWorkbenchFixture(page, {
    plugin: { ...plugin, market: { ...plugin.market, holdNextPage: true } },
  });
  await page.goto("./#/plugins");
  await page.getByRole("tab", { name: "Plugin market" }).click();
  const search = page.getByRole("searchbox");
  await search.press("Enter");
  const more = page.getByRole("button", { name: "Load more" });
  await more.focus();
  const before = await more.boundingBox();
  await more.press("Enter");
  await expect(more).toHaveAttribute("aria-busy", "true");
  await expect(more).toBeFocused();
  expect(await more.boundingBox()).toEqual(before);
  await page.keyboard.press("Enter");
  await expect(page.getByText("Searching the plugin market…")).toBeVisible();
  await search.press("Enter");
  expect(
    await page.evaluate(() => window.workbenchFixture.marketReads),
  ).toHaveLength(2);
  await page.evaluate(() => window.workbenchFixture.finishMarketPage!());
  await expect(
    page.getByRole("button", { name: /Additional Terminal/ }),
  ).toBeVisible();
  await expect(search).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.marketReads),
  ).toHaveLength(2);
});

async function openInstalledMarket(
  page: Page,
  language: "en" | "zh",
  installed: { version: string; archiveSha256: string },
) {
  const t = createTranslator(getLocale(language).messages);
  const plugin = terminalMarket();
  await seedWorkbenchFixture(page, {
    language,
    plugin: {
      ...plugin,
      initiallyInstalled: true,
      installation: {
        ...plugin.installation,
        manifest: { ...terminalManifest, version: installed.version },
        archiveSha256: installed.archiveSha256,
      },
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("tab", { name: t("plugins.market.title") }).click();
  await page.getByRole("searchbox").press("Enter");
  await page
    .getByRole("button", { name: /Serial Terminal Market/ })
    .press("Enter");
  const dialog = page.getByRole("dialog", { name: "Serial Terminal Market" });
  const versions = dialog.getByRole("combobox", {
    name: t("plugins.market.version"),
  });
  const select = async (version: string) => {
    await versions.press("Enter");
    await page
      .getByRole("option", { name: version, exact: true })
      .press("Enter");
    await expect(versions).toHaveText(version);
  };
  const install = (version: string, upgrade = false) =>
    dialog.getByRole("button", {
      name: t(
        upgrade
          ? "plugins.market.upgradeVersion"
          : "plugins.market.installVersion",
        { version },
      ),
      exact: true,
    });
  return { t, dialog, select, install };
}

for (const language of ["zh", "en"] as const) {
  test(
    "market keeps the inspected archive across tabs and installed search matches its version " +
      language,
    async ({ page }, info) => {
      await page.setViewportSize(
        language === "zh"
          ? { width: 390, height: 580 }
          : { width: 1060, height: 720 },
      );
      const { t, dialog, select, install } = await openInstalledMarket(
        page,
        language,
        {
          version: "0.1.2",
          archiveSha256: "1".repeat(64),
        },
      );
      const card = page.getByRole("button", { name: /Serial Terminal Market/ });
      const installedTab = page.getByRole("tab", {
        name: t("plugins.installed"),
        exact: true,
      });
      const marketTab = page.getByRole("tab", {
        name: t("plugins.market.title"),
        exact: true,
      });
      const installed = page.getByRole("button", { name: /Serial Monitor/ });
      const manage = dialog.getByRole("button", {
        name: t("plugins.market.manageInstalled"),
      });
      const search = page.getByRole("searchbox");
      await select("0.1.2");
      await expect(manage).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(card).toBeFocused();
      await page.screenshot({
        path: info.outputPath("market-return-" + language + ".png"),
      });
      await expect(card).toContainText("0.1.2");
      await page
        .getByRole("button", { name: t("plugins.market.more") })
        .press("Enter");
      await expect(
        page.getByRole("button", { name: /Additional Terminal/ }),
      ).toContainText("0.1.3");
      await expect(card).toContainText("0.1.2");
      await installedTab.click();
      await expect(installed).toContainText("0.1.2");
      await marketTab.click();
      await card.press("Enter");
      await expect(
        dialog.getByRole("combobox", { name: t("plugins.market.version") }),
      ).toHaveText("0.1.2");
      await expect(manage).toHaveAccessibleDescription(
        t("plugins.market.installedArchive"),
      );
      await expect(install("0.1.3", true)).toHaveCount(0);
      await page.keyboard.press("Escape");
      await search.press("Enter");
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.marketReads.length),
        )
        .toBe(3);
      await expect(card).toContainText("0.1.3");
      await installedTab.click();
      await search.fill("0.1.3");
      await expect(installed).toHaveCount(0);
      await search.fill("0.1.2");
      await page.screenshot({
        path: info.outputPath("installed-filter-" + language + ".png"),
      });
      await expect(installed).toBeInViewport();
      const labels = [
        t("plugins.exportAllLicenses"),
        t("plugins.sources"),
        t("plugins.install"),
      ];
      const actions = await Promise.all(
        labels.map(async (name) => {
          const action = page.getByRole("button", { name, exact: true });
          await expect(action).toBeInViewport({ ratio: 1 });
          const bounds = (await action.boundingBox())!;
          return bounds.y + bounds.height / 2;
        }),
      );
      expect(Math.max(...actions) - Math.min(...actions)).toBeLessThan(1);
      if (language === "en") {
        const box = (await search.boundingBox())!;
        expect(Math.abs(actions[0]! - box.y - box.height / 2)).toBeLessThan(1);
      }
      await installed.press("Enter");
      const details = page.getByRole("dialog", { name: "Serial Monitor" });
      await expect(details).toContainText("0.1.2");
      await page.keyboard.press("Escape");
      await expect(installed).toBeFocused();
      expect(
        await page.evaluate(() => window.workbenchFixture.marketReads.length),
      ).toBe(3);
      expect(
        await page.evaluate(() => window.workbenchFixture.pluginIntents),
      ).toEqual([]);
    },
  );
}

for (const language of ["zh", "en"] as const) {
  test(`publisher fingerprint selects only its digits (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 360, height: 460 });
    const { t, dialog } = await openInstalledMarket(page, language, {
      version: terminalManifest.version,
      archiveSha256,
    });
    const label = t("plugins.market.verifyPublisher");
    const trigger = dialog.getByRole("button", { name: label, exact: true });
    await trigger.focus();
    await page.keyboard.down("Enter");
    const popup = page.getByRole("dialog", { name: label, exact: true });
    const copy = popup.getByRole("button", {
      name: t("plugins.market.copyFingerprint"),
    });
    const status = popup.getByRole("status");
    const writes = () =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo);
    await expect(copy).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(popup).toContainText(t("plugins.keyFingerprint"));
    const digest = popup.getByText(publicKeySha256, { exact: true });
    await expect(digest).toBeVisible();
    await digest.click();
    await page.screenshot({
      path: info.outputPath("publisher-selected-" + language + ".png"),
    });
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      publicKeySha256,
    );
    expect(await writes()).toEqual([]);
    const fail = await delayClipboardWrite(page);
    await copy.press("Enter");
    await expect(copy).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Enter");
    await expect.poll(writes).toEqual([publicKeySha256]);
    await fail(true);
    await expect(status).toHaveText(t("workbench.copyFailed"));
    await expect(copy).toBeFocused();
    await page.screenshot({
      path: info.outputPath("publisher-error-" + language + ".png"),
    });
    await copy.click();
    await expect(status).toHaveText(t("common.copied"));
    expect(await writes()).toEqual([publicKeySha256, publicKeySha256]);
    const finish = await delayClipboardWrite(page);
    await copy.press("Enter");
    await expect(copy).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(popup).toBeHidden();
    await trigger.press("Enter");
    await expect(copy).toBeFocused();
    await finish();
    await expect(status).toBeEmpty();
    await expect(copy).toBeEnabled();
    await expect(popup).toBeInViewport({ ratio: 1 });
    expect(await popup.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(
      0,
    );
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("narrow market compares conflicting archives only for the same installed version", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 720 });
  const installedHash = "e".repeat(64);
  const { t, dialog, select, install } = await openInstalledMarket(page, "zh", {
    version: "0.1.2",
    archiveSha256: installedHash,
  });
  await expect(install("0.1.3", true)).toBeEnabled();
  await select("0.1.2");
  const warning = t("plugins.market.archiveMismatch");
  await expect(dialog.getByText(warning)).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "管理已安装插件" }),
  ).toHaveCount(0);
  await expect(install("0.1.2")).toBeDisabled();
  await expect(install("0.1.2")).toHaveAccessibleDescription(warning);
  await expect(
    dialog.getByText(t("plugins.market.installedArchive")),
  ).toHaveCount(0);
  const materials = dialog.locator("details").filter({
    hasText: t("plugins.market.license"),
  });
  await materials.locator("summary").press("Enter");
  const digest = (hash: string) => materials.getByText(hash, { exact: true });
  await expect(digest("1".repeat(64))).toBeVisible();
  await expect(digest(installedHash)).toBeVisible();
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({
    path: info.outputPath("market-archive-mismatch.png"),
  });
  await select("0.1.3");
  await expect(install("0.1.3", true)).toBeEnabled();
  await expect(dialog.getByText(warning)).toHaveCount(0);
  await expect(digest(installedHash)).toHaveCount(0);
  await expect(digest(archiveSha256)).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("narrow Chinese market opens installed details without trusting or enabling the plugin", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 640 });
  const { t, dialog } = await openInstalledMarket(page, "zh", {
    version: terminalManifest.version,
    archiveSha256,
  });
  const manage = dialog.getByRole("button", {
    name: "管理已安装插件",
    exact: true,
  });
  const version = dialog.getByRole("combobox", {
    name: t("plugins.market.version"),
  });
  await version.press("Tab");
  await expect(manage).toBeFocused();
  await expect(manage).toHaveAccessibleDescription(
    t("plugins.market.installedArchive"),
  );
  await expect(
    dialog.getByRole("button", {
      name: t("plugins.market.installVersion", {
        version: terminalManifest.version,
      }),
    }),
  ).toHaveCount(0);
  await expect(
    dialog.getByText(
      t("plugins.market.installedVersion", {
        version: terminalManifest.version,
      }),
    ),
  ).toHaveCount(0);
  await expect(manage).toBeInViewport({ ratio: 1 });
  const bottom = (element: typeof version) =>
    element.evaluate((el) => el.getBoundingClientRect().bottom);
  expect(
    Math.abs((await bottom(version)) - (await bottom(manage))),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("market-manage-zh.png") });
  await manage.press("Enter");
  const details = page.getByRole("dialog", { name: "Serial Monitor" });
  await expect(
    details.getByRole("button", { name: t("plugins.confirmExecution") }),
  ).toBeVisible();
  expect(
    await details.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("market-installed-zh.png") });
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(manage).toBeFocused();
  await expect(manage).toBeInViewport();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("one Escape press exits only the current plugin layer and returns to its opener", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 640 });
  const { dialog } = await openInstalledMarket(page, "en", {
    version: terminalManifest.version,
    archiveSha256,
  });
  const manage = dialog.getByRole("button", {
    name: "Manage installed plugin",
  });
  await manage.press("Enter");
  const details = page.getByRole("dialog", { name: "Serial Monitor" });
  const more = details.getByRole("button", { name: "More actions" });
  await more.click();
  await page.getByRole("menuitem", { name: "Uninstall" }).click();
  const confirm = page.getByRole("dialog", { name: "Uninstall" });
  const cancel = confirm.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeFocused();
  await page.keyboard.down("Escape");
  await expect(more).toBeFocused();
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await page.screenshot({ path: info.outputPath("after-cancel.png") });
  await expect(more).toBeFocused();
  await more.dispatchEvent("keydown", { key: "Escape", isComposing: true });
  await expect(more).toBeFocused();
  await page.keyboard.down("Escape");
  await expect(manage).toBeFocused();
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await page.screenshot({ path: info.outputPath("after-details.png") });
  await expect(manage).toBeFocused();
  await manage.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await expect(manage).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("button", { name: /Serial Terminal Market/ }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("uninstall from market details returns to search and preserves the result list", async ({
  page,
}) => {
  const { dialog } = await openInstalledMarket(page, "en", {
    version: terminalManifest.version,
    archiveSha256,
  });
  await dialog
    .getByRole("button", { name: "Manage installed plugin" })
    .press("Enter");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Uninstall" }).click();
  await page
    .getByRole("dialog", { name: "Uninstall" })
    .getByRole("button", { name: "Uninstall" })
    .press("Enter");
  await expectUninstallClosed(page);
  const card = page.getByRole("button", { name: /Serial Terminal Market/ });
  await expect(card).toBeVisible();
  await card.press("Enter");
  await expect(
    dialog.getByRole("button", { name: "Install 0.1.3" }),
  ).toBeEnabled();
  await expect(
    dialog.getByRole("button", { name: "Manage installed plugin" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.pluginIntents.map((intent) => intent.kind),
    ),
  ).toEqual(["uninstall"]);
  expect(
    await page.evaluate(() => window.workbenchFixture.marketReads),
  ).toHaveLength(1);
});

test("market distinguishes an installed archive from a blocked downgrade", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1240, height: 840 });
  const { t, dialog, select, install } = await openInstalledMarket(page, "en", {
    version: "0.1.3",
    archiveSha256,
  });
  const frame = await dialog.boundingBox();
  const installed = dialog.getByText(t("plugins.market.installedArchive"));
  await expect(installed).toBeVisible();
  await expect(install("0.1.3")).toHaveCount(0);
  const manage = dialog.getByRole("button", {
    name: "Manage installed plugin",
  });
  await expect(manage).toHaveAccessibleDescription(
    t("plugins.market.installedArchive"),
  );
  await select("0.1.2");
  await expect(manage).toHaveCount(0);
  await expect(installed).toHaveCount(0);
  await expect(install("0.1.2")).toBeDisabled();
  await expect(install("0.1.2")).toHaveAccessibleDescription(
    t("plugins.market.upgradeRequired"),
  );
  await expect.poll(() => dialog.boundingBox()).toEqual(frame);
  await expect(
    dialog.getByText(t("plugins.market.archiveMismatch")),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

for (const language of ["zh", "en"] as const) {
  test(`plugin search focuses only the active results and preserves a trimmed query (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const plugin = terminalMarket();
    if (!zh)
      plugin.market.next.packages.push({
        ...plugin.market.next.packages[0]!,
        id: "terminal.third",
        name: "Third Terminal",
      });
    await page.setViewportSize(
      zh ? { width: 415, height: 640 } : { width: 740, height: 720 },
    );
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      motion: "reduced",
      plugin: {
        ...plugin,
        initiallyInstalled: true,
        market: { ...plugin.market, holdNextPage: true },
      },
    });
    await page.goto("./#/plugins");
    const search = page.getByRole("searchbox");
    const cards = page.locator(
      '[data-slot="tabs-content"][data-state="active"] li > button[aria-haspopup="dialog"]',
    );
    const reads = () =>
      page.evaluate(() => window.workbenchFixture.marketReads);
    const first = cards.first();
    async function visit(kind: string) {
      await expect(first).toBeVisible();
      await search.press("Shift+ArrowDown");
      await expect(search).toBeFocused();
      await search.dispatchEvent("keydown", {
        key: "ArrowDown",
        isComposing: true,
      });
      await expect(search).toBeFocused();
      await search.press("ArrowDown");
      await page.screenshot({
        path: info.outputPath(kind + "-" + language + ".png"),
      });
      await expect(first).toBeFocused();
      await first.press("Enter");
      const detail = page.getByRole("dialog");
      await expect(detail).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(detail).toBeHidden();
      await expect(first).toBeFocused();
      await expect(first).toBeInViewport();
    }
    await search.fill("no-match-in-fixture");
    await expect(cards).toHaveCount(0);
    await search.press("ArrowDown");
    await expect(search).toBeFocused();
    await search.fill("terminal");
    await visit("installed");
    expect(await reads()).toHaveLength(0);
    await page
      .getByRole("tab", { name: zh ? "插件市场" : "Plugin market" })
      .click();
    await search.press("ArrowDown");
    await expect(search).toBeFocused();
    expect(await reads()).toHaveLength(0);
    await search.press("Enter");
    await visit("market");
    const more = page.getByRole("button", {
      name: zh ? "加载更多" : "Load more",
    });
    await more.press("Enter");
    await expect.poll(reads).toHaveLength(2);
    await search.fill(" terminal ");
    await expect(first).toBeVisible();
    await page.evaluate(() => window.workbenchFixture.finishMarketPage!());
    await expect(cards).toHaveCount(zh ? 2 : 3, { timeout: 2500 });
    await expect(search).toBeFocused();
    await search.press("ArrowDown");
    await expect(first).toBeFocused();
    if (!zh) {
      await page.keyboard.press("ArrowRight");
      await expect(cards.nth(1)).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(cards.last()).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(first).toBeFocused();
      await page.screenshot({ path: info.outputPath("market-grid.png") });
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowLeft");
      await expect(first).toBeFocused();
      await page.setViewportSize({ width: 415, height: 640 });
    }
    await page.keyboard.press("ArrowDown");
    await expect(cards.nth(1)).toBeFocused();
    if (!zh) await page.keyboard.press("ArrowDown");
    await expect(cards.last()).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(search).toBeFocused();
    await search.press("ArrowUp");
    await expect(cards.last()).toBeFocused();
    if (!zh) await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(first).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(search).toBeFocused();
    await page
      .getByRole("tab", { name: zh ? "已安装" : "Installed", exact: true })
      .click();
    await search.press("ArrowDown");
    await expect(first).toBeFocused();
    await expect(cards).toHaveCount(1);
    expect(await reads()).toHaveLength(2);
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });

  test(`plugin search keeps the installed list and market pages through composition (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const plugin = terminalMarket();
    const second = plugin.market.next.packages[0]!;
    second.name = plugin.market.first.packages[0]!.name;
    await page.setViewportSize({ width: zh ? 415 : 880, height: 650 });
    await seedWorkbenchFixture(page, {
      language,
      theme: zh ? "dark" : "light",
      plugin: {
        ...plugin,
        initiallyInstalled: true,
        market: { ...plugin.market, holdNextPage: true },
      },
    });
    await page.goto("./#/plugins");
    const search = page.getByRole("searchbox");
    const input = " terminal ";
    await search.fill(input);
    const installed = page.locator(
      '[data-slot="tabs-content"][data-state="active"] li > button[aria-haspopup="dialog"]',
    );
    await expect(installed).toHaveCount(1);
    const reads = () =>
      page.evaluate(() => window.workbenchFixture.marketReads);
    await withComposition(page, async (compose, commit) => {
      await search.press("End");
      await compose("zhong");
      await expect(search).toHaveValue(input + "zhong");
      expect.soft(await installed.count()).toBe(1);
      await compose("");
      await expect(search).toHaveValue(input);
      await expect(installed).toHaveCount(1);
      expect(await reads()).toEqual([]);
      await page
        .getByRole("tab", { name: zh ? "插件市场" : "Plugin market" })
        .click();
      await search.press("Enter");
      const cards = page.getByRole("button", {
        name: /Serial Terminal Market/,
      });
      const more = page.getByRole("button", {
        name: zh ? "加载更多" : "Load more",
      });
      await expect(cards).toHaveCount(1);
      await more.press("Enter");
      await expect(more).toHaveAttribute("aria-busy", "true");
      await expect.poll(reads).toHaveLength(2);
      await search.press("End");
      await compose("zhong");
      await expect(search).toHaveValue(input + "zhong");
      await page.screenshot({
        path: info.outputPath(`market-waiting-${language}.png`),
      });
      expect.soft(await cards.count()).toBe(1);
      await page.evaluate(() => window.workbenchFixture.finishMarketPage!());
      await expect(cards).toHaveCount(2, { timeout: 2000 });
      await expect(search).toBeFocused();
      await compose("");
      await expect(search).toHaveValue(input);
      await expect(cards.last()).toContainText(second.id);
      await compose("wen");
      await compose("");
      await expect(cards).toHaveCount(2);
      expect(await reads()).toHaveLength(2);
      await page.screenshot({
        path: info.outputPath(`market-kept-${language}.png`),
      });
      await compose("wen");
      await commit("温");
      await expect(search).toHaveValue(input + "温");
      await expect(cards).toHaveCount(0);
      expect(await reads()).toHaveLength(2);
      await search.press("Enter");
      await expect(cards).toHaveCount(1);
      const requests = await reads();
      expect(requests).toHaveLength(3);
      expect(requests.at(-1)).toEqual({ text: "terminal 温" });
      expect(
        await page.evaluate(() => window.workbenchFixture.pluginIntents),
      ).toEqual([]);
    });
  });

  test(`market keyboard separates search, same-name pages and install (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const plugin = terminalMarket();
    const original = plugin.market.first.packages[0]!;
    const other = plugin.market.next.packages[0]!;
    other.name = original.name;
    await page.setViewportSize({ width: zh ? 394 : 850, height: 590 });
    await seedWorkbenchFixture(page, { language, plugin });
    await page.goto("./#/plugins");
    await page
      .getByRole("tab", { name: zh ? "插件市场" : "Plugin market" })
      .click();
    const search = page.getByRole("searchbox");
    const reads = () =>
      page.evaluate(() => window.workbenchFixture.marketReads.length);
    const intents = () =>
      page.evaluate(() => window.workbenchFixture.pluginIntents);
    await search.fill("terminal");
    const hint = page.getByText(
      zh
        ? "按 Enter 搜索，留空浏览全部。"
        : "Press Enter to search. Leave the search box empty to browse all plugins.",
    );
    await expect(hint).toBeVisible();
    await page.screenshot({ path: info.outputPath("market-unsubmitted.png") });
    await search.dispatchEvent("compositionstart");
    await page.keyboard.press("Enter");
    await search.dispatchEvent("compositionend");
    expect(await reads()).toBe(0);
    await page.keyboard.down("Enter");
    const cards = page.getByRole("button", { name: /Serial Terminal Market/ });
    await expect(cards).toHaveCount(1);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const more = page.getByRole("button", {
      name: zh ? "加载更多" : "Load more",
    });
    await expect(more).toBeVisible();
    expect(await reads()).toBe(1);
    await expect(hint).toBeHidden();
    await more.press("Enter");
    await expect(cards).toHaveCount(2);
    await expect(cards.last()).toBeFocused();
    if (!zh) {
      const firstCard = await cards.first().boundingBox();
      const lastCard = await cards.last().boundingBox();
      expect(firstCard).not.toBeNull();
      expect(lastCard?.height).toBe(firstCard?.height);
    }
    await page.screenshot({ path: info.outputPath("market-twins.png") });
    await expect(cards.first()).toContainText(original.id);
    await expect(cards.last()).toContainText(other.id);
    await cards.first().focus();
    await page.keyboard.down("Enter");
    const dialog = page.getByRole("dialog", {
      name: original.name,
      exact: true,
    });
    const install = dialog.getByRole("button", {
      name: zh ? "安装 0.1.3" : "Install 0.1.3",
    });
    await expect(install).toBeEnabled();
    await expect(dialog.getByText(original.id, { exact: true })).toBeVisible();
    await expect(dialog).toHaveAccessibleDescription(original.id);
    await tabToPluginControl(page, install, 6);
    await dialog.screenshot({ path: info.outputPath("market-target.png") });
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await intents()).toEqual([]);
    await page.keyboard.press("Enter");
    await expect.poll(intents).toEqual([
      expect.objectContaining({
        kind: "marketInstall",
        params: expect.objectContaining({
          packageId: original.id,
          archiveSha256,
        }),
      }),
    ]);
    expect(await reads()).toBe(2);
  });
}

test("market long descriptions keep version and install controls reachable", async ({
  page,
}, info) => {
  const plugin = terminalMarket();
  plugin.market.first.packages[0]!.description =
    "Read and plot measurements from the selected serial session. "
      .repeat(8)
      .trim();
  await page.setViewportSize({ width: 372, height: 320 });
  await seedWorkbenchFixture(page, { plugin });
  await page.goto("./#/plugins");
  await page.getByRole("tab", { name: "Plugin market" }).click();
  await page.getByRole("searchbox").press("Enter");
  await page.getByRole("button", { name: /Serial Terminal Market/ }).click();
  const dialog = page.getByRole("dialog", { name: "Serial Terminal Market" });
  const install = dialog.getByRole("button", { name: "Install 0.1.3" });
  await install.focus();
  await expect(install).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("market-long.png") });
  await expect(install).toBeInViewport({ ratio: 1 });
  await expect(
    dialog.getByRole("combobox", { name: "Available version" }),
  ).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("market searches, cites ratings, binds pagination and installs the selected release", async ({
  page,
}, testInfo) => {
  const plugin = terminalMarket();
  await page.setViewportSize({ width: 1240, height: 840 });
  await seedWorkbenchFixture(page, { plugin, backgroundIntensity: 0 });
  await page.goto("./#/plugins");
  const search = page.getByRole("search", { name: "Plugins" });
  const input = search.getByRole("searchbox", { name: "Search plugins" });
  await input.fill(" terminal ");
  await input.press("Enter");
  await page.getByRole("tab", { name: "Plugin market" }).click();
  const market = page.getByRole("region", { name: "Plugin market" });
  await expect(input).toHaveValue(" terminal ");
  await expect(market.getByRole("searchbox")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.marketReads))
    .toHaveLength(0);
  await input.press("Enter");
  await expect(input).toBeFocused();
  const card = market.getByRole("button", { name: /Serial Terminal Market/ });
  await expect(card).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("plugin-search-wide.png"),
  });
  await card.click();
  const terminal = page.getByRole("dialog", { name: "Serial Terminal Market" });
  await expect(terminal.getByText("4.25 / 5 (12)")).toBeVisible();
  await terminal.evaluate(async (element) => {
    await Promise.all(
      element.getAnimations().map((animation) => animation.finished),
    );
  });
  const terminalBox = await terminal.boundingBox();
  await expect(
    terminal.getByText(publicKeySha256, { exact: false }),
  ).toHaveCount(0);
  const verifyPublisher = terminal.getByRole("button", {
    name: "Verify publisher",
  });
  const publisher = page.getByRole("dialog", { name: "Verify publisher" });
  const fingerprint = publisher.getByText(publicKeySha256, { exact: false });
  await verifyPublisher.click();
  await expect(fingerprint).toBeVisible();
  await page.keyboard.down("Escape");
  await expect(verifyPublisher).toBeFocused();
  await verifyPublisher.press("Enter");
  await expect(fingerprint).toBeVisible();
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  await expect(verifyPublisher).toHaveAttribute("aria-expanded", "true");
  await publisher.dispatchEvent("keydown", { key: "Escape", keyCode: 229 });
  await expect(fingerprint).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("publisher-reopened.png"),
  });
  await page.keyboard.press("Escape");
  await expect(verifyPublisher).toBeFocused();
  await verifyPublisher.click();
  await expect(fingerprint).toBeVisible();
  const versionTrigger = terminal.getByRole("combobox", {
    name: "Available version",
  });
  await versionTrigger.click();
  await expect(publisher).toBeHidden();
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(versionTrigger).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(await terminal.boundingBox()).toEqual(terminalBox);
  await expect(terminal.locator("time")).toHaveAttribute(
    "datetime",
    "2026-11-24T00:00:00Z",
  );
  await terminal.getByRole("button", { name: "View discussion" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.openedExternalLinks),
    )
    .toEqual(["https://example.invalid/discussions/terminal"]);
  await page.keyboard.press("Escape");
  await market.getByRole("button", { name: "Load more" }).click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.marketReads))
    .toEqual([
      { text: "terminal" },
      {
        text: "terminal",
        after: terminalManifest.id,
        catalogDigest: plugin.market.first.catalogDigest,
      },
    ]);

  await market.getByRole("button", { name: /Additional Terminal/ }).click();
  const additional = page.getByRole("dialog", { name: "Additional Terminal" });
  await expect(
    additional.getByRole("button", { name: "Install 0.1.3" }),
  ).toBeDisabled();
  await additional.getByRole("button", { name: "Manage sources" }).click();
  await expect(
    page.getByRole("dialog", { name: "Manage sources" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("button", { name: "Manage sources" }),
  ).toBeFocused();
  await market.getByRole("button", { name: /Serial Terminal Market/ }).click();
  const digest = terminal
    .locator("details")
    .filter({ hasText: "Catalog license" });
  await digest.locator("summary").press("Enter");
  await expect(digest.locator("code")).toHaveText(archiveSha256);
  const versions = terminal.getByRole("combobox", {
    name: "Available version",
  });
  await versions.press("Enter");
  await page.getByRole("option", { name: "0.1.2", exact: true }).click();
  await expect(digest.locator("code")).toHaveText("1".repeat(64));
  await expect(
    terminal.getByRole("button", { name: "Install 0.1.2" }),
  ).toBeEnabled();
  await versions.press("Enter");
  await page.getByRole("option", { name: "0.1.3", exact: true }).click();
  await expect(digest.locator("code")).toHaveText(archiveSha256);
  await page.screenshot({
    path: testInfo.outputPath("market-search-wide.png"),
  });
  await terminal.getByRole("button", { name: "Install 0.1.3" }).click();
  const receipt = terminal
    .getByRole("status")
    .filter({ hasText: "Installed Serial Monitor 0.1.3." });
  await expect(receipt).toBeVisible();
  await expect(terminal.getByText("This release is installed.")).toBeVisible();
  const manage = terminal.getByRole("button", {
    name: "Manage installed plugin",
    exact: true,
  });
  await manage.press("Enter");
  const details = page.getByRole("dialog", { name: "Serial Monitor" });
  await expect(
    details.getByRole("button", { name: "Trust this plugin" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(manage).toBeFocused();
  await expect(versions).toHaveText("0.1.3");
  await versions.press("Enter");
  await page.getByRole("option", { name: "0.1.2", exact: true }).press("Enter");
  await expect(versions).toHaveText("0.1.2");
  await expect(manage).toHaveCount(0);
  await expect(receipt).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(terminal).toBeHidden();
  await expect(input).toHaveValue(" terminal ");
  await expect(
    market.getByRole("button", { name: /Additional Terminal/ }),
  ).toBeVisible();
  const result = page.getByRole("group", { name: "Market installation" });
  await expect(result).toContainText(terminalManifest.id);
  await expect(result).toContainText("Installed Serial Monitor 0.1.3.");
  await expect(
    result.getByRole("button", { name: "Cancel installation" }),
  ).toHaveCount(0);
  await result.getByRole("button", { name: "Dismiss result" }).press("Enter");
  await expect(input).toBeFocused();
  await expect(result).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.marketReads),
  ).toHaveLength(2);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([
    {
      kind: "marketInstall",
      expectedRevision: "0",
      params: {
        catalogDigest: plugin.market.first.catalogDigest,
        packageId: terminalManifest.id,
        version: terminalManifest.version,
        archiveSha256,
      },
    },
  ]);
});

for (const language of ["en", "zh"] as const) {
  test(`market download remains identifiable after dismissing details and replacing the search (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize({ width: zh ? 360 : 780, height: 520 });
    await seedWorkbenchFixture(page, {
      plugin: terminalMarket(true),
      language,
      theme: zh ? "dark" : "light",
    });
    await page.goto("./#/plugins");
    const market = page.getByRole("tab", {
      name: zh ? "插件市场" : "Plugin market",
    });
    await market.click();
    const search = page.getByRole("searchbox");
    await search.press("Enter");
    const card = page.getByRole("button", { name: /Serial Terminal Market/ });
    await card.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Serial Terminal Market" });
    const stop = zh ? "取消安装" : "Cancel installation";
    await dialog
      .getByRole("button", { name: zh ? "安装 0.1.3" : "Install 0.1.3" })
      .press("Enter");
    await expect(dialog.getByRole("button", { name: stop })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(card).toBeFocused();
    await card.press("Enter");
    await expect(dialog.getByRole("button", { name: stop })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(card).toBeFocused();
    await search.fill("another device");
    await expect(card).toHaveCount(0);
    await page.screenshot({
      path: info.outputPath("market-pending-search.png"),
    });
    const task = page.getByRole("group", {
      name: zh ? "市场安装任务" : "Market installation",
    });
    const cancel = task.getByRole("button", { name: stop });
    await expect(cancel).toBeEnabled();
    await expect(cancel).toHaveAccessibleDescription(
      /swb\.reference\.terminal.*0\.1\.3/,
    );
    await expect(search).toBeFocused();
    await page
      .getByRole("tab", { name: zh ? "已安装" : "Installed", exact: true })
      .click();
    await expect(cancel).toBeEnabled();
    await expect(task).toContainText(terminalManifest.id);
    await expect(task).toContainText(terminalManifest.version);
    await expect(task).toBeInViewport({ ratio: 1 });
    expect(
      await task.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    const cancels = () =>
      page.evaluate(() => window.workbenchFixture.marketCancels);
    expect(await cancels()).toEqual([]);
    const beforeStop = await cancel.boundingBox();
    await cancel.press("Enter");
    await expect(cancel).toBeDisabled();
    await expect(task.getByRole("status")).toBeFocused();
    if (zh) expect(await cancel.boundingBox()).toEqual(beforeStop);
    await expect(task).toContainText(
      zh ? "正在等待安装停止" : "Waiting for installation to stop",
    );
    await page.screenshot({ path: info.outputPath("market-stop-wait.png") });
    await expect.poll(cancels).toEqual(["fixture-market-install"]);
    if (!zh) await search.focus();
    await page.evaluate(() =>
      window.workbenchFixture.finishMarketCancellation(),
    );
    await expect(task).toContainText(
      zh ? "安装已取消。" : "Installation canceled.",
    );
    await expect(zh ? task.getByRole("status") : search).toBeFocused();
    if (!zh) await page.setViewportSize({ width: 320, height: 480 });
    expect(
      await task.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath("market-stop-done.png") });
    await task
      .getByRole("button", {
        name: zh ? "关闭安装结果" : "Dismiss result",
      })
      .press("Enter");
    await expect(search).toBeFocused();
    await expect(task).toHaveCount(0);
    await market.click();
    await expect(search).toHaveValue("another device");
    expect(await cancels()).toEqual(["fixture-market-install"]);
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toHaveLength(1);
  });
}

test("narrow Chinese market waits for the original download to cancel", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 410, height: 520 });
  await seedWorkbenchFixture(page, {
    plugin: terminalMarket(true),
    language: "zh",
    theme: "dark",
    backgroundIntensity: 0,
  });
  await page.goto("./#/plugins");

  await page.getByRole("tab", { name: "插件市场" }).click();
  const market = page.getByRole("region", { name: "插件市场" });
  const search = page.getByRole("search", { name: "插件" });
  await expect(
    search.getByRole("searchbox", { name: "搜索插件" }),
  ).toHaveAttribute("placeholder", "名称或标签");
  await search.getByRole("button", { name: "搜索", exact: true }).click();
  const card = market.getByRole("button", { name: /Serial Terminal Market/ });
  await expect(card).toBeVisible();
  expect(
    await search.evaluate(
      (el) =>
        el.getBoundingClientRect().right <=
        document.documentElement.clientWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: testInfo.outputPath("plugin-search-narrow.png"),
  });
  expect(await market.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.getByRole("button", { name: "折叠侧栏", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "展开侧栏", exact: true }),
  ).toBeVisible();
  await card.click();
  const details = page.getByRole("dialog", { name: "Serial Terminal Market" });
  await details
    .getByRole("button", { name: "安装 0.1.3" })
    .scrollIntoViewIfNeeded();
  await page.screenshot({
    path: testInfo.outputPath("market-search-narrow.png"),
  });
  await details.getByRole("button", { name: "安装 0.1.3" }).click();

  const cancel = details.getByRole("button", { name: "取消安装" });
  await expect(cancel).toBeEnabled();
  const versions = details.getByRole("combobox", { name: "可用版本" });
  await versions.press("Enter");
  await page.getByRole("option", { name: "0.1.2", exact: true }).press("Enter");
  await expect(cancel).toHaveCount(0);
  await expect(
    details.getByRole("button", { name: "安装 0.1.2" }),
  ).toBeDisabled();
  expect(
    await page.evaluate(() => window.workbenchFixture.marketCancels),
  ).toEqual([]);
  await versions.press("Enter");
  await page.getByRole("option", { name: "0.1.3", exact: true }).press("Enter");
  await cancel.click();
  await expect(cancel).toBeDisabled();
  await expect(details.getByText("正在等待安装停止…")).toBeFocused();
  await expect(details.getByText("安装已取消。")).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.marketCancels))
    .toEqual(["fixture-market-install"]);
  await page.evaluate(() => window.workbenchFixture.finishMarketCancellation());
  await expect(details.getByText("安装已取消。")).toBeFocused();
  await expect(
    details.getByRole("button", { name: "安装 0.1.3" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: "已安装" }).click();
  await expect(page.getByText("还没有安装插件")).toBeVisible();
});

test("Chinese product cards have distinct icons and keep their positions through details and activation", async ({
  page,
}, testInfo) => {
  if (!validateNodePackageManifest(automationManifest))
    throw new Error("Invalid automation manifest");
  const { source, keyId, publicKeySha256 } = bundledAutomation.sourceApproval;
  const verifiedSource = { source, keyId, publicKeySha256 };
  const chart = {
    id: bundledChart.id,
    version: bundledChart.version,
    archiveSha256: bundledChart.archiveSha256,
    displayName: "Voltage Chart",
    enabled: true,
    sourceVerified: true,
    executionApproved: true,
  };
  await page.setViewportSize({ width: 1280, height: 800 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
    plugin: {
      archive: terminalPlugin().archive,
      initiallyInstalled: true,
      additionalInstalled: [chart],
      installation: {
        manifest: automationManifest,
        archiveSha256: bundledAutomation.archiveSha256,
        verifiedSource,
        enabled: false,
        executionTrust: {
          archiveSha256: bundledAutomation.archiveSha256,
          permissions: automationManifest.permissions,
          verifiedSource,
        },
      },
    },
  });
  await page.goto("./#/plugins");
  const automation = page.getByRole("button", { name: /串口自动化/ });
  const chartCard = page.getByRole("button", { name: /电压图表/ });
  await expect(automation).toBeVisible();
  const tab = page.locator('[data-slot="tabs-content"][data-state="active"]');
  const cards = tab.locator("li > button[aria-haspopup='dialog']");
  await expect(cards).toHaveCount(2);
  const input = page.getByRole("searchbox", { name: "搜索插件" });
  await input.fill("自动化");
  await expect(automation).toBeVisible();
  await expect(chartCard).toHaveCount(0);
  await input.fill(" VOLTAGE ");
  await expect(chartCard).toBeVisible();
  await expect(automation).toHaveCount(0);
  await input.fill(bundledAutomation.id);
  await expect(automation).toBeVisible();
  await expect(chartCard).toHaveCount(0);
  await input.fill("no-such-plugin");
  await expect(tab.getByText("没有符合条件的插件。")).toBeVisible();
  await input.clear();
  await expect(cards).toHaveCount(2);
  expect(
    await page.evaluate(() => window.workbenchFixture.marketReads),
  ).toEqual([]);
  await expect(automation).toHaveCSS("min-height", "56px");
  await expect(chartCard).toHaveCSS("min-height", "56px");
  const icons = await cards.evaluateAll((elements) =>
    elements.map((element) =>
      element.querySelector("svg")?.getAttribute("class"),
    ),
  );
  expect(new Set(icons).size).toBe(2);
  await page.screenshot({ path: testInfo.outputPath("plugin-cards-wide.png") });

  for (const width of [1280, 410]) {
    await page.setViewportSize({ width, height: 800 });
    const before = await cards.evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().toJSON()),
    );
    if (width === 1280) expect(before[0].y).toBe(before[1].y);
    else expect(before[1].y).toBeGreaterThan(before[0].y);
    await automation.click();
    const dialog = page.getByRole("dialog", { name: "串口自动化" });
    await expect(
      dialog.getByText("定时发送、命令序列和触发规则"),
    ).toBeVisible();
    expect(
      await cards.evaluateAll((elements) =>
        elements.map((element) => element.getBoundingClientRect().toJSON()),
      ),
    ).toEqual(before);
    if (width === 410)
      await page.screenshot({
        path: testInfo.outputPath("plugin-details-narrow.png"),
      });
    await page.keyboard.press("Escape");
    await expect(automation).toBeFocused();
  }
  await automation.click();
  const dialog = page.getByRole("dialog", { name: "串口自动化" });

  const enable = dialog.getByRole("button", { name: "启用", exact: true });
  const beforeError = await cards.evaluateAll((elements) =>
    elements.map((element) => element.getBoundingClientRect().toJSON()),
  );
  await page.evaluate(() => {
    window.workbenchFixture.pluginEnableFailure = true;
  });
  await enable.click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "缺少随包 Node 运行时" }),
  ).toBeVisible();
  expect(
    await cards.evaluateAll((elements) =>
      elements.map((element) => element.getBoundingClientRect().toJSON()),
    ),
  ).toEqual(beforeError);
  await expect(page.locator("body")).not.toContainText("private runtime path");
  await page.evaluate(() => {
    window.workbenchFixture.pluginEnableFailure = "terminal";
  });
  await expect(enable).toBeEnabled();
  await enable.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.pluginIntents.length),
    )
    .toBe(2);
  const text = createTranslator(getLocale("zh").messages);
  const toasts = page.locator("[data-sonner-toast]");
  const pluginFailure = toasts.filter({
    hasText: text("plugins.productSourceChanged"),
  });
  await expect(pluginFailure).toBeVisible();
  await expect(toasts).toHaveCount(2);
  await expect(pluginFailure).toHaveAttribute("data-expanded", "false");
  await expect(pluginFailure).toHaveAttribute("data-styled", "false");
  const previousNotice = toasts.filter({
    hasText: text("plugins.runtimeMissing"),
  });
  await expect(previousNotice).toHaveAttribute("data-styled", "true");
  await expect(previousNotice.locator("[data-content]")).toBeHidden();
  const surfaces = await toasts.evaluateAll((nodes) =>
    nodes.map((node) => {
      const style = getComputedStyle(node);
      return [
        style.backgroundColor,
        style.borderColor,
        style.borderRadius,
        style.color,
      ];
    }),
  );
  // 自定义提示和普通消息属于同一错误级别，底色也应一致。
  await expect(pluginFailure).toHaveClass(/\bcn-toast-error\b/);
  await expect(previousNotice).toHaveAttribute("data-type", "error");
  expect(surfaces[0]).toEqual(surfaces[1]);
  await expect(toasts.locator("button, a")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(
    "private signing details",
  );
  await page.screenshot({
    path: testInfo.outputPath("plugin-notices-stacked.png"),
  });
  await expect(toasts.locator("[data-icon]")).toHaveCount(0);
  await page.keyboard.press("Alt+t");
  await expect(previousNotice).toHaveAttribute("data-expanded", "true");
  await expect
    .poll(() =>
      toasts.evaluateAll((cards) => {
        const [current, previous] = cards.map((card) => {
          const title = card.querySelector("[data-title]")!;
          return (title.querySelector("span") ?? title).getBoundingClientRect()
            .left;
        });
        if (current === undefined || previous === undefined) return Infinity;
        return Math.abs(current - previous);
      }),
    )
    .toBeLessThan(1);
  await page.evaluate(() => {
    window.workbenchFixture.pluginEnableFailure = false;
  });
  await enable.click();
  await expect(
    dialog.getByRole("button", { name: "启用", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(automation).toHaveText(/已启用/);
  await expect(chartCard).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual(
    Array.from({ length: 3 }, () => ({
      kind: "setEnabled",
      expectedRevision: "1",
      params: {
        id: bundledAutomation.id,
        archiveSha256: bundledAutomation.archiveSha256,
        enabled: true,
      },
    })),
  );
});

test("external execution trust revocation updates open details and the installed card", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { plugin: statisticsPlugin() });
  await page.goto("./#/plugins");
  const card = page.getByRole("button", {
    name: /Sample Window Statistics and XY Alignment/,
  });
  await expect(card).toContainText("Enabled");
  await card.click();
  const dialog = page.getByRole("dialog");
  const trust = dialog.getByRole("button", { name: "Trust this plugin" });
  await expect(
    dialog.getByRole("button", { name: "More actions", exact: true }),
  ).toBeEnabled();
  await expect(trust).toHaveCount(0);
  await page.evaluate(() => window.workbenchFixture.revokePluginExternally());
  await expect(trust).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card).toContainText("Needs your approval");
  await card.click();
  await expect(trust).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

for (const market of [false, true]) {
  test(`narrow ${market ? "market" : "installed"} plugins distinguish long names and expose the full action`, async ({
    page,
  }, info) => {
    const base = terminalMarket();
    const prefix = "DeviceAcquisitionController".repeat(market ? 4 : 2);
    const name = prefix + "-Station-RX";
    const otherName = prefix + "-Station-TX";
    const id = terminalManifest.id;
    base.market.first.packages[0]!.name = name;
    base.market.next.packages[0]!.name = otherName;
    await page.setViewportSize({ width: 340, height: 460 });
    await seedWorkbenchFixture(page, {
      language: "en",
      theme: "dark",
      plugin: {
        ...base,
        initiallyInstalled: !market,
        installation: {
          ...base.installation,
          manifest: { ...terminalManifest, displayName: name },
        },
        additionalInstalled: market
          ? []
          : [
              {
                id: "vendor.controller.tx",
                version: terminalManifest.version,
                displayName: otherName,
                archiveSha256: "f".repeat(64),
                enabled: false,
                executionApproved: false,
                sourceVerified: true,
              },
            ],
      },
    });
    await page.goto("./#/plugins");
    if (market) {
      await page.getByRole("tab", { name: "Plugin market" }).click();
      await page.getByRole("searchbox").press("Enter");
      await page.getByRole("button", { name: "Load more" }).press("Enter");
    }
    const first = page.getByRole("button", { name: new RegExp(name) });
    const second = page.getByRole("button", { name: new RegExp(otherName) });
    await expect(second).toBeVisible();
    await first.focus();
    await page.screenshot({ path: info.outputPath("long-plugin-cards.png") });
    for (const card of [first, second]) {
      expect
        .soft(
          await card.evaluate((node) =>
            [...node.querySelectorAll("span")]
              .filter(
                (item) =>
                  item.scrollWidth > item.clientWidth + 1 ||
                  item.scrollHeight > item.clientHeight + 1,
              )
              .map((item) => item.textContent),
          ),
        )
        .toEqual([]);
    }
    if (!market) await expect(first).toContainText("Needs your approval");
    await first.press("Enter");
    const details = page.getByRole("dialog", { name, exact: true });
    await expect(details).toBeVisible();
    await page.setViewportSize({ width: 320, height: 230 });
    const action = details.getByRole("button", {
      name: market ? "Install 0.1.3" : "Trust this plugin",
      exact: true,
    });
    await expect(action).toBeEnabled();
    await tabToPluginControl(page, action);
    await details.screenshot({
      path: info.outputPath("long-plugin-details.png"),
    });
    await expect(action).toBeFocused();
    await expect(action).toBeInViewport({ ratio: 1 });
    if (market)
      await expect(details.getByText(id, { exact: true })).toBeInViewport({
        ratio: 1,
      });
    await page.keyboard.press("Escape");
    await expect(first).toBeFocused();
    await page.screenshot({ path: info.outputPath("long-plugin-return.png") });
    await expect(first).toBeInViewport({ ratio: 1 });
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("quick actions keep long plugin names distinguishable on a narrow screen", async ({
  page,
}, info) => {
  const prefix = "DeviceControlStation".repeat(3);
  const names = [prefix + "-RX", prefix + "-TX"] as const;
  await page.setViewportSize({ width: 320, height: 440 });
  await seedWorkbenchFixture(page, {
    language: "en",
    plugin: {
      ...terminalPlugin(),
      initiallyInstalled: true,
      additionalInstalled: [bundledChart, bundledFraming].map(
        ({ id, version, archiveSha256 }, i) => ({
          id,
          version,
          archiveSha256,
          displayName: names[i],
          enabled: true,
          sourceVerified: true,
          executionApproved: true,
        }),
      ),
    },
  });
  await page.goto("./#/");
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("KEEP");
  await draft.press("Control+k");
  const dialog = page.getByRole("dialog", { name: "Quick actions" });
  const input = dialog.getByRole("combobox");
  await input.fill("DeviceControlStation");
  for (const name of names) {
    const label = dialog.getByText(name, { exact: true });
    await expect(label).toBeVisible();
    expect(
      await label.evaluate(
        (node) =>
          node.scrollWidth <= node.clientWidth &&
          node.scrollHeight <= node.clientHeight,
      ),
    ).toBe(true);
  }
  expect(
    await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath("quick-long.png") });
  const selected = dialog.locator('[role="option"][aria-selected="true"]');
  await expect(selected).toContainText("DeviceControlStation", {
    timeout: 1500,
  });
  await input.fill("ControlStation-TX");
  await expect(selected).toHaveText(names[1], { timeout: 1500 });
  await input.press("Escape");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("KEEP");
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const language of ["en", "zh"] as const) {
  test(`same-name plugin keeps its identity through search and confirmation (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const plugin = terminalPlugin();
    const { installation } = plugin;
    const { id, displayName, version, permissions } = terminalManifest;
    const other = "vendor.monitor.alternative";
    await page.setViewportSize({ width: zh ? 360 : 740, height: 560 });
    await seedWorkbenchFixture(page, {
      language,
      plugin: {
        ...plugin,
        initiallyInstalled: true,
        installation: {
          ...installation,
          executionTrust: zh
            ? {
                archiveSha256,
                permissions,
                verifiedSource: installation.verifiedSource,
              }
            : null,
        },
        additionalInstalled: [
          {
            id: other,
            displayName,
            version,
            archiveSha256: "f".repeat(64),
            enabled: false,
            sourceVerified: true,
            executionApproved: zh,
          },
        ],
      },
    });
    await page.goto("./#/plugins");
    const cards = page.getByRole("button", { name: /Serial Monitor/ });
    await expect(cards).toHaveCount(2);
    await page.screenshot({ path: info.outputPath("same-name-cards.png") });
    await expect(cards.filter({ hasText: other })).toHaveCount(1);
    await page
      .getByRole("searchbox", { name: zh ? "搜索插件" : "Search plugins" })
      .fill(id);
    await expect(cards).toHaveCount(1);
    await expect(cards).toContainText(id);
    await cards.press("Enter");
    const details = page.getByRole("dialog", {
      name: "Serial Monitor",
      exact: true,
    });
    await expect(details).toBeVisible();
    const identifier = details.getByText(id, { exact: true });
    await identifier.selectText();
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(
      id,
    );
    const idPattern = new RegExp(id.replaceAll(".", "\\."));
    await expect(details).toHaveAccessibleDescription(idPattern);
    const more = details.getByRole("button", {
      name: zh ? "更多操作" : "More actions",
    });
    const uninstall = zh ? "卸载" : "Uninstall";
    await page.setViewportSize({ width: zh ? 360 : 740, height: 280 });
    for (const action of [
      zh ? "撤销执行信任" : "Trust this plugin",
      uninstall,
    ]) {
      if (zh || action === uninstall) {
        await more.click();
        await page.getByRole("menuitem", { name: action, exact: true }).click();
      } else {
        await details.getByRole("button", { name: action }).press("Enter");
      }
      const review = page.getByRole("dialog", { name: action, exact: true });
      await expect(review).toBeVisible();
      await review.screenshot({
        path: info.outputPath(
          action === uninstall ? "same-uninstall.png" : "same-trust.png",
        ),
      });
      const cancel = review.getByRole("button", {
        name: zh ? "取消" : "Cancel",
      });
      await expect(cancel).toBeFocused();
      await expect(
        review.getByRole("heading", { name: action }),
      ).toBeInViewport({ ratio: 1 });
      await expect(review.getByText(id, { exact: true })).toBeInViewport({
        ratio: 1,
      });
      await expect(cancel).toBeInViewport({ ratio: 1 });
      await expect(review).toHaveAccessibleDescription(idPattern);
      await expect(review).not.toContainText(other);
      const submit = review.getByRole("button", { name: action, exact: true });
      await expect(submit).toHaveAttribute(
        "data-variant",
        zh || action === uninstall ? "destructive" : "default",
      );
      if (!zh && action !== uninstall) {
        const permissions = review.getByText("Permission details", {
          exact: true,
        });
        await permissions.focus();
        await page.keyboard.press("Enter");
        await expect(permissions).toBeInViewport({ ratio: 1 });
        await expect(review.getByText(id, { exact: true })).toBeInViewport({
          ratio: 1,
        });
        await expect(submit).toBeInViewport({ ratio: 1 });
        await review.screenshot({
          path: info.outputPath("permissions-short.png"),
        });
      }
      expect(
        await review.evaluate((node) => node.scrollWidth - node.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.keyboard.press("Escape");
      await expect(review).toBeHidden();
      await expect(
        zh || action === uninstall
          ? more
          : details.getByRole("button", { name: action }),
      ).toBeFocused();
    }
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("quick actions distinguish installed plugins by ID and open details without execution", async ({
  page,
}) => {
  const title = "Serial Monitor";
  await seedWorkbenchFixture(page, {
    plugin: {
      ...terminalPlugin(),
      initiallyInstalled: true,
      additionalInstalled: [
        {
          id: bundledChart.id,
          version: bundledChart.version,
          archiveSha256: bundledChart.archiveSha256,
          displayName: title,
          enabled: true,
          sourceVerified: true,
          executionApproved: true,
        },
      ],
    },
  });
  await page.goto("./#/");
  await expect(
    page.getByRole("button", { name: "Workspace menu" }),
  ).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  const matches = palette.getByRole("option").filter({ hasText: title });
  const terminal = matches.filter({ hasText: terminalManifest.id });
  const details = page.getByRole("dialog", { name: title, exact: true });
  const trust = details.getByRole("button", { name: "Trust this plugin" });

  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await search.fill(terminalManifest.id);
  await expect(terminal).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(trust).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();

  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await search.fill(title);
  await expect(matches).toHaveCount(2);
  await expect(matches.filter({ hasText: bundledChart.id })).toBeVisible();
  await terminal.click();
  await expect(trust).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.startsWith("swb.reference."),
      ),
    ),
  ).toEqual([]);
});

test("a palette result cannot select a replaced archive on the open plugins page", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  await page.goto("./#/plugins");
  await expect(
    page.getByRole("button", { name: /Serial Monitor/ }).first(),
  ).toBeVisible();
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  await palette.getByRole("combobox").fill(terminalManifest.id);
  const result = palette.getByRole("option", {
    name: "Serial Monitor",
    exact: true,
  });
  await expect(result).toBeVisible();
  await page.evaluate(
    (id) =>
      window.workbenchFixture.setExtensionQueryReply("node.packages.list", {
        kind: "node_packages",
        value: {
          revision: "2",
          packages: [
            {
              id,
              displayName: "Replacement",
              archiveSha256: "d".repeat(64),
              enabled: false,
              sourceVerified: true,
              executionApproved: false,
            },
          ],
        },
      }),
    terminalManifest.id,
  );
  await result.click();
  await expect(
    page.getByText(
      "The plugin or connection changed. Select the plugin again.",
    ),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

for (const language of ["en", "zh"] as const) {
  test(`source approval and removal show the exact signing fingerprint (${language})`, async ({
    page,
  }) => {
    const zh = language === "zh";
    if (zh) await page.setViewportSize({ width: 390, height: 650 });
    await seedWorkbenchFixture(page, {
      plugin: { ...terminalPlugin(), source: undefined },
      language,
    });
    await page.goto("./#/plugins");
    const manage = zh ? "管理来源" : "Manage sources";
    await page.getByRole("button", { name: manage }).click();
    const form = page.getByRole("dialog", { name: manage });
    const key = Buffer.from(source.publicKey);
    const digest = createHash("sha256").update(key).digest("hex");
    const intents = () =>
      page.evaluate(() => window.workbenchFixture.pluginIntents);
    await form.getByLabel(zh ? "来源名称" : "Source name").fill(source.source);
    await form
      .getByLabel(zh ? "签名密钥名称" : "Signing key name")
      .fill(source.keyId);
    await form
      .getByLabel(zh ? "发布者公钥" : "Publisher’s public key")
      .fill(key.toString("hex").toUpperCase());
    const add = form.getByRole("button", {
      name: zh ? "添加来源" : "Add source",
    });
    const trust = zh ? "信任此来源" : "Trust this source";
    const remove = zh ? "取消来源信任" : "Remove source trust";
    const review = async (label: string) => {
      const prompt = page.getByRole("dialog", { name: label, exact: true });
      await expect(
        prompt.getByText(`${source.source} / ${source.keyId}`),
      ).toBeVisible();
      const code = prompt.locator("code");
      await expect(code).toHaveText(digest);
      await expect(code).toBeInViewport();
      expect(
        await code.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      return prompt;
    };
    await add.click();
    await (
      await review(trust)
    )
      .getByRole("button", { name: zh ? "取消" : "Cancel", exact: true })
      .click();
    expect(await intents()).toEqual([]);
    await add.focus();
    await page.keyboard.down("Enter");
    const approve = (await review(trust)).getByRole("button", { name: trust });
    await page.keyboard.press("Tab");
    await expect(approve).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    expect(await intents()).toEqual([]);
    await expect(approve).toBeFocused();
    await approve.press("Enter");
    const revoke = form.getByRole("button", { name: remove });
    await expect(revoke).toBeEnabled();
    const identity = {
      source: source.source,
      keyId: source.keyId,
      publicKeySha256: digest,
    };
    const approval = {
      kind: "approveSource",
      expectedRevision: "1",
      params: { ...identity, publicKey: source.publicKey },
    };
    expect(await intents()).toEqual([approval]);
    await expect(form).not.toContainText(digest);
    await expect(form.getByLabel(zh ? "来源名称" : "Source name")).toHaveValue(
      "",
    );
    await page.keyboard.press("Escape");
    await expect(form).toBeHidden({ timeout: 2000 });
    await expect(page.getByRole("button", { name: manage })).toBeFocused();
    await page.getByRole("button", { name: manage }).click();
    await revoke.click();
    const prompt = await review(remove);
    expect(await intents()).toEqual([approval]);
    const confirmRemoval = prompt.getByRole("button", {
      name: remove,
      exact: true,
    });
    await expect(confirmRemoval).toHaveAttribute("data-variant", "destructive");
    await confirmRemoval.click();
    await expect(
      form.getByText(zh ? "已取消信任" : "Trust removed"),
    ).toBeVisible();
    expect(await intents()).toEqual([
      approval,
      { kind: "revokeSource", expectedRevision: "2", params: identity },
    ]);
  });
}

for (const language of ["en", "zh"] as const) {
  test(`source validation keeps pasted input intact and identifies the field (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    await page.setViewportSize({ width: zh ? 378 : 756, height: 480 });
    await seedWorkbenchFixture(page, {
      language,
      plugin: { ...terminalPlugin(), source: undefined },
    });
    await page.goto("./#/plugins");
    const manage = zh ? "管理来源" : "Manage sources";
    await page.getByRole("button", { name: manage }).click();
    const form = page.getByRole("dialog", { name: manage });
    const name = form.getByLabel(zh ? "来源名称" : "Source name");
    const key = form.getByLabel(zh ? "签名密钥名称" : "Signing key name");
    const hex = form.getByLabel(zh ? "发布者公钥" : "Publisher’s public key");
    const valid = Buffer.from(source.publicKey).toString("hex");
    const review = form.getByRole("button", {
      name: zh ? "添加来源" : "Add source",
    });
    await name.fill(source.source);
    await key.fill(source.keyId);
    await hex.fill(valid + "a");
    await review.click();
    await expect(hex).toHaveValue(valid + "a", { timeout: 1500 });
    await expect(hex).toBeFocused();
    await expect(hex).toHaveAttribute("aria-invalid", "true");
    await expect(hex).toHaveAccessibleDescription(/64/);
    await expect(form.getByRole("alert")).toBeInViewport();
    await expect
      .poll(async () => {
        const box = await form.boundingBox();
        const end = await review.boundingBox();
        return box && end ? box.y + box.height - end.y - end.height : Infinity;
      })
      .toBeLessThan(40);
    await page.screenshot({ path: info.outputPath("source-hex-error.png") });
    await hex.fill(valid);
    await expect(form.getByRole("alert")).toHaveCount(0);
    await name.fill("invalid name");
    await key.fill("?!?");
    await review.click();
    await expect(name).toBeFocused();
    await expect(name).toHaveAccessibleDescription(/128/);
    await name.fill(source.source);
    await review.click();
    await expect(key).toBeFocused();
    await expect(key).toHaveAccessibleDescription(/128/);
    await key.fill(source.keyId);
    await key.dispatchEvent("compositionstart");
    await key.press("Enter");
    await key.dispatchEvent("compositionend");
    await expect(key).toBeFocused();
    await expect(page.getByRole("dialog")).toHaveCount(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("source draft survives cancelled closure and clears only on discard", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 376, height: 456 });
  await seedWorkbenchFixture(page, {
    language: "en",
    plugin: { ...terminalPlugin(), source: undefined },
  });
  await page.goto("./#/plugins");
  const manage = page.getByRole("button", { name: "Manage sources" });
  await manage.click();
  const form = page.getByRole("dialog", { name: "Manage sources" });
  const field = form.getByLabel("Source name");
  await field.fill("lab.demo");
  await page.screenshot({ path: info.outputPath("source-draft.png") });
  await field.press("Escape");
  const discard = page.getByRole("button", { name: "Discard and continue" });
  await expect(discard).toBeVisible({ timeout: 2000 });
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("lab.demo");
  await expect(field).toBeFocused();
  await field.press("Escape");
  await discard.click();
  await expect(manage).toBeFocused();
  await manage.click();
  await expect(field).toHaveValue("");
  await field.press("Escape");
  await expect(manage).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("source revision changes dismiss stale removal without submitting it", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 650 });
  await seedWorkbenchFixture(page, {
    plugin: { ...statisticsPlugin(), source },
    language: "zh",
  });
  await page.goto("./#/plugins");
  const manage = "管理来源";
  await page.getByRole("button", { name: manage }).click();
  const form = page.getByRole("dialog", { name: manage });
  const draft = form.getByLabel("来源名称");
  await draft.fill("lab.demo");
  const remove = "取消来源信任";
  await form.getByRole("button", { name: remove }).click();
  const prompt = page.getByRole("dialog", { name: remove });
  await expect(prompt).toBeVisible();
  await page.evaluate((key) => {
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      kind: "node_package_sources",
      value: { revision: "3", keys: [{ ...key, approved: false }] },
    });
    window.workbenchFixture.revokePluginExternally();
  }, source);
  await expect(prompt).toHaveCount(0);
  await expect(form.getByText("已取消信任")).toBeVisible();
  await expect(form.getByRole("alert")).toBeFocused();
  await expect(draft).toHaveValue("lab.demo");
  await form.screenshot({ path: info.outputPath("source-updated-zh.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("native plugin recovery distinguishes Host reconnect from catalog retry", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    hostStart: "failed",
    plugin: terminalPlugin(),
    extensionQueryResults: {
      "node.sources.list": {
        error: { code: "HOST_BUSY", message: "Busy", retryable: true },
      },
    },
  });
  await page.goto("./#/plugins");
  const reconnect = page.locator(hostRetry);
  const retry = page.locator(listRetry);
  await expect(reconnect).toBeVisible();
  await expect(retry).toHaveCount(0);
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  await reconnect.click();
  await expect(retry).toBeVisible();
  await expect(reconnect).toHaveCount(0);
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      kind: "node_package_sources",
      value: { revision: "2", keys: [] },
    }),
  );
  await retry.click();
  await expect(
    page.getByRole("button", { name: "Manage sources" }),
  ).toBeEnabled();
  await expect(retry).toHaveCount(0);
  await expect(
    page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).resolves.toEqual([]);
});

test("plugin details recover a failed list refresh without closing or running the plugin", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  await page.goto("./#/plugins");
  const card = page.getByRole("button", { name: /Serial Monitor/ });
  await expect(card).toBeVisible();
  await page.locator('a[href="#/"]').click();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      error: { code: "HOST_BUSY", message: "Busy", retryable: true },
    }),
  );
  await page.locator('a[href="#/plugins"]').click();
  await expect(page.locator(listRetry)).toBeVisible();
  await card.click();
  const dialog = page.getByRole("dialog", { name: "Serial Monitor" });
  const retry = dialog.getByRole("button", { name: "Retry plugin list" });
  const actions = dialog.getByRole("button", { name: "More actions" });
  await expect(actions).toBeDisabled();
  await expect(retry).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      kind: "node_package_sources",
      value: { revision: "2", keys: [] },
    }),
  );
  await retry.press("Enter");
  await expect(actions).toBeEnabled();
  await expect(retry).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("source management waits for a successful refresh after returning to plugins", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 380, height: 352 });
  await seedWorkbenchFixture(page, { plugin: terminalPlugin() });
  await page.goto("./#/plugins");
  const manage = page.getByRole("button", { name: "Manage sources" });
  await expect(manage).toBeEnabled();
  await page.locator('a[href="#/"]').click();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      error: { code: "HOST_BUSY", message: "Busy", retryable: true },
    }),
  );
  await page.locator('a[href="#/plugins"]').click();
  const retry = page.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeVisible();
  await expect(manage).toBeDisabled();
  await page.evaluate(
    (key) =>
      window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
        kind: "node_package_sources",
        value: {
          revision: "2",
          keys: Array.from({ length: 20 }, (_, index) => ({
            ...key,
            source: "lab." + index,
            approved: true,
          })),
        },
      }),
    source,
  );
  await retry.click();
  await manage.click();
  const form = page.getByRole("dialog", { name: "Manage sources" });
  const add = form.getByRole("button", { name: "Add source" });
  await expect(add).toBeEnabled();
  const entries = form.getByRole("listitem");
  await expect(entries).toHaveCount(20);
  await expect(entries.first()).toBeInViewport();
  await expect(add).not.toBeInViewport();
  await form.getByLabel("Publisher’s public key").focus();
  await page.keyboard.press("Tab");
  await expect(add).toBeFocused();
  await expect(add).toBeInViewport();
  await expect(form.getByRole("heading")).toBeInViewport();
  await form.screenshot({ path: info.outputPath("source-list-short.png") });
});

test("a denied package query leaves built-in commands usable and drops previous results", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  await page.goto("./#/");
  await expect(
    page.getByRole("button", { name: "Workspace menu" }),
  ).toBeVisible();
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  const plugin = palette.getByRole("option", {
    name: "Serial Monitor",
    exact: true,
  });
  await page.keyboard.press("Control+k");
  await search.fill(terminalManifest.id);
  await expect(plugin).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(palette).toBeHidden();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.packages.list", {
      error: {
        code: "PERMISSION_DENIED",
        message: "Not authorized",
        retryable: false,
      },
    }),
  );
  await page.keyboard.press("Control+k");
  await search.fill(terminalManifest.id);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.hostQueries.filter(
            (action) => action === "node.packages.list",
          ).length,
      ),
    )
    .toBeGreaterThanOrEqual(2);
  await expect(plugin).toHaveCount(0);
  await search.fill("Runtime status");
  await expect(
    palette.getByRole("option", { name: "Runtime status" }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Runtime status" }),
  ).toBeVisible();
});

test("installed license inventory retries a failed list check and includes filtered-out packages", async ({
  page,
}, info) => {
  const plugin = terminalMarket();
  const dependency = {
    name: "serial-helper",
    version: "2.0.1",
    path: "node_modules/serial-helper",
    license: "MIT",
  };
  await page.setViewportSize({ width: 410, height: 580 });
  await seedWorkbenchFixture(page, {
    plugin: {
      ...plugin,
      initiallyInstalled: true,
      installation: {
        ...plugin.installation,
        manifest: { ...terminalManifest, dependencies: [dependency] },
      },
    },
  });
  await page.goto("./#/plugins");
  await expect(
    page.getByRole("button", { name: /Serial Monitor/ }),
  ).toBeVisible();
  await page.getByRole("searchbox", { name: "Search plugins" }).fill("missing");
  await expect(page.getByText("No matching plugins.")).toBeVisible();
  const exportAll = page.getByRole("button", {
    name: "Export all plugin licenses",
    exact: true,
  });
  const savedExports = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports);
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.packages.list", {
      error: {
        code: "PERMISSION_DENIED",
        message: "Not authorized",
        retryable: false,
      },
    }),
  );
  await exportAll.press("Enter");
  await expect(
    page.getByText(en["licenses.exportFailed"], { exact: true }),
  ).toBeVisible();
  await expect(exportAll).toBeFocused();
  expect(await savedExports()).toEqual([]);

  const { id, version, displayName, license, notices } = terminalManifest;
  await page.evaluate(
    (summary) =>
      window.workbenchFixture.setExtensionQueryReply("node.packages.list", {
        kind: "node_packages",
        value: { revision: "1", packages: [summary] },
      }),
    {
      id,
      version,
      displayName,
      archiveSha256,
      enabled: false,
      sourceVerified: true,
      executionApproved: false,
    },
  );
  await page.keyboard.press("Enter");
  await expect.poll(savedExports).toHaveLength(1);
  const [saved] = await savedExports();
  expect(saved?.name).toBe("installed-plugin-licenses.json");
  expect(JSON.parse(saved!.content)).toEqual({
    schemaVersion: 1,
    kind: "installed-plugin-licenses",
    revision: "1",
    packages: [
      {
        id,
        version,
        archiveSha256,
        license,
        notices,
        dependencies: [dependency],
      },
    ],
  });
  await expect(exportAll).toBeFocused();
  await page.screenshot({
    path: info.outputPath("installed-license-inventory.png"),
  });
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.invocations),
  ).toEqual([]);
});

test("installed package shows its own notice paths and dependency licenses before granting access", async ({
  page,
}, info) => {
  const plugin = terminalMarket();
  const path = "node_modules/@example/" + "serial-helper-".repeat(6) + "core";
  const dependency = {
    name: "@example/serial-helper",
    version: "2.0.1",
    path,
    license: "MIT",
  };
  await page.setViewportSize({ width: 410, height: 580 });
  await seedWorkbenchFixture(page, {
    plugin: {
      ...plugin,
      initiallyInstalled: true,
      installation: {
        ...plugin.installation,
        manifest: { ...terminalManifest, dependencies: [dependency] },
      },
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /Serial Monitor/ }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Serial Monitor" });
  const panel = dialog
    .locator("details")
    .filter({ hasText: "Package license" });
  const summary = panel.locator("summary");
  await expect(summary).toContainText(terminalManifest.license);
  await expect(panel.locator("code")).toHaveCount(0);
  await summary.press("Enter");
  await expect(panel.locator("code")).toHaveText([
    archiveSha256,
    ...terminalManifest.notices,
    dependency.name + "@" + dependency.version,
    path,
  ]);
  await expect(panel.getByText("MIT", { exact: true })).toBeVisible();
  expect(
    await panel.evaluate(
      (element) => element.scrollWidth <= element.clientWidth,
    ),
  ).toBe(true);
  await panel.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("plugin-materials.png") });
  await auditAccessibility(page, info, "package-declarations");
  const exportButton = { name: "Export package declarations", exact: true };
  await dialog.getByRole("button", exportButton).press("Enter");
  const savedExports = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports);
  await expect.poll(savedExports).toHaveLength(1);
  const [saved] = await savedExports();
  expect(saved?.name).toBe(
    `plugin-licenses-${archiveSha256.slice(0, 12)}.json`,
  );
  expect(JSON.parse(saved!.content)).toEqual({
    schemaVersion: 1,
    kind: "plugin-license-declarations",
    id: terminalManifest.id,
    version: terminalManifest.version,
    archiveSha256,
    license: terminalManifest.license,
    notices: terminalManifest.notices,
    dependencies: [dependency],
  });
  await summary.press("Space");
  await expect(summary).toBeFocused();
  await expect(panel.locator("code")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.getByRole("tab", { name: "Plugin market" }).click();
  await page.getByRole("searchbox").press("Enter");
  await page
    .getByRole("button", { name: /Serial Terminal Market/ })
    .press("Enter");
  const market = page.getByRole("dialog", { name: "Serial Terminal Market" });
  await market
    .locator("summary")
    .filter({ hasText: "Catalog license" })
    .press("Enter");
  await expect(market.getByText(archiveSha256, { exact: true })).toBeVisible();
  await expect(market.getByRole("button", exportButton)).toHaveCount(0);
  const manage = market.getByRole("button", {
    name: "Manage installed plugin",
    exact: true,
  });
  await manage.press("Enter");
  await expect(summary).toBeVisible();
  await summary.press("Enter");
  await expect(dialog.getByRole("button", exportButton)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(manage).toBeFocused();
  await expect(market.getByText(archiveSha256, { exact: true })).toBeVisible();
  expect(await savedExports()).toHaveLength(1);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.workbenchFixture.invocations),
  ).toEqual([]);
});

async function checkPermissionDetails(
  dialog: Locator,
  label: string,
  permissions: NodePackageInstallation["manifest"]["permissions"],
) {
  const details = dialog.locator("details").filter({
    has: dialog.page().getByText(label, { exact: true }),
  });
  const summary = details.locator(":scope > summary");
  await expect(summary).toHaveText(label);
  await expect(details.locator("code")).toHaveCount(0);
  await summary.press("Enter");
  for (const group of permissions.hostApi) {
    const targets = group.targetKinds.join(", ");
    const grants = group.permissions.join(", ");
    const scope = details.locator("dd").filter({ hasText: grants });
    await expect(scope.locator("code")).toHaveText([targets, grants]);
    await expect(scope).toBeVisible();
  }
  for (const values of [
    permissions.executionPurposes,
    permissions.externalTools,
  ]) {
    if (values.length)
      await expect(
        details.getByText(values.join(", "), { exact: true }),
      ).toBeVisible();
  }
  expect(
    await details.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await summary.press("Space");
  await expect(summary).toBeFocused();
  await expect(details.locator("code")).toHaveCount(0);
}

async function openUninstall(page: Page, name: RegExp, hold = false) {
  await page.goto("./#/plugins");
  await page.getByRole("button", { name }).click();
  const details = page.getByRole("dialog", { name });
  await details.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  const item = page.getByRole("menuitem", { name: "Uninstall" });
  if (hold) {
    await item.focus();
    await page.keyboard.down("Enter");
  } else await item.click();
  const confirm = page.getByRole("dialog", { name: "Uninstall" });
  await expect(confirm).toBeVisible();
  return confirm.getByRole("button", { name: "Uninstall" });
}

async function expectUninstallClosed(page: Page) {
  await expect(page.getByRole("dialog", { includeHidden: true })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("searchbox", { name: "Search plugins" }),
  ).toBeFocused();
}

test("archive replacement closes the stale plugin details and uninstall confirmation", async ({
  page,
}) => {
  const plugin = terminalPlugin();
  const { manifest, verifiedSource } = plugin.installation;
  await seedWorkbenchFixture(page, {
    plugin: {
      ...plugin,
      initiallyInstalled: true,
      installation: {
        ...plugin.installation,
        enabled: true,
        executionTrust: {
          archiveSha256,
          verifiedSource,
          permissions: manifest.permissions,
        },
      },
    },
    language: "en",
  });
  await openUninstall(page, /Serial Monitor/);
  const { id, version } = manifest;
  await page.evaluate(
    (replacement) => {
      window.workbenchFixture.setExtensionQueryReply("node.packages.list", {
        kind: "node_packages",
        value: { revision: "2", packages: [replacement] },
      });
      window.workbenchFixture.revokePluginExternally();
    },
    {
      id,
      version,
      displayName: "Replacement",
      archiveSha256: "d".repeat(64),
      enabled: false,
      sourceVerified: true,
      executionApproved: false,
    },
  );
  await expectUninstallClosed(page);
  await expect(page.getByRole("button", { name: /Replacement/ })).toBeVisible();
  await expect(
    page.getByText(
      "The plugin or connection changed. Select the plugin again.",
    ),
  ).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("a refresh failure dismisses plugin confirmation and offers a safe list retry", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    plugin: statisticsPlugin(),
    language: "en",
  });
  const name = /Sample Window Statistics and XY Alignment/;
  const confirm = await openUninstall(page, name);
  await page.evaluate(() => {
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      error: { code: "HOST_BUSY", message: "Busy", retryable: true },
    });
    window.workbenchFixture.revokePluginExternally();
  });
  await expect(confirm).toHaveCount(0);
  const details = page.getByRole("dialog", { name });
  const retry = details.getByRole("button", { name: "Retry plugin list" });
  await expect(
    details.getByRole("button", { name: "More actions" }),
  ).toBeDisabled();
  await expect(retry).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      kind: "node_package_sources",
      value: { revision: "2", keys: [] },
    }),
  );
  await retry.press("Enter");
  await expect(retry).toHaveCount(0);
  await expect(
    details.getByRole("button", { name: "More actions" }),
  ).toBeEnabled();
  await expect(confirm).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("same archive revocation invalidates uninstall confirmation until the user reviews it again", async ({
  page,
}, info) => {
  const plugin = statisticsPlugin();
  await seedWorkbenchFixture(page, { plugin, language: "en" });
  const name = /Sample Window Statistics and XY Alignment/;
  const confirm = await openUninstall(page, name);
  await confirm.focus();
  await page.evaluate(() => window.workbenchFixture.revokePluginExternally());
  await expect(confirm).toHaveCount(0);
  const details = page.getByRole("dialog", { name });
  const notice = details.getByRole("alert").filter({
    hasText:
      "The plugin list changed. Review the current details and try again.",
  });
  await expect(notice).toBeFocused();
  await expect(
    details.getByRole("button", { name: "Trust this plugin" }),
  ).toBeEnabled();
  await details.screenshot({ path: info.outputPath("package-updated-en.png") });
  const intents = () =>
    page.evaluate(() => window.workbenchFixture.pluginIntents);
  expect(await intents()).toEqual([]);

  await details.getByRole("button", { name: "More actions" }).press("Enter");
  await page.getByRole("menuitem", { name: "Uninstall" }).press("Enter");
  await expect(confirm).toBeEnabled();
  expect(await intents()).toEqual([]);
  await confirm.press("Enter");
  await expectUninstallClosed(page);
  const { manifest, archiveSha256 } = plugin.installation;
  expect(await intents()).toEqual([
    {
      kind: "uninstall",
      expectedRevision: "2",
      params: { id: manifest.id, archiveSha256 },
    },
  ]);
});

test("successful uninstall returns focus to plugin search without a stale selection warning", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  const confirm = await openUninstall(page, /Serial Monitor/, true);
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
  await expect(confirm).toBeFocused();
  await confirm.press("Enter");
  await expect(page.getByText("No plugins installed yet")).toBeVisible();
  await expectUninstallClosed(page);
  await page.evaluate(() =>
    window.workbenchFixture.reinstallPluginExternally(),
  );
  await expect(
    page.getByRole("button", { name: /Serial Monitor/ }),
  ).toBeVisible();
  await expectUninstallClosed(page);
  await expect(
    page.getByText(
      "The plugin or connection changed. Select the plugin again.",
    ),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([
    {
      kind: "uninstall",
      expectedRevision: "1",
      params: { id: terminalManifest.id, archiveSha256 },
    },
  ]);
});

for (const reason of ["busy", "loaded"] as const)
  test(`${reason} uninstall keeps the plugin and offers recovery without repeating the operation`, async ({
    page,
  }) => {
    await seedWorkbenchFixture(page, {
      language: "en",
      plugin: {
        ...terminalPlugin(),
        initiallyInstalled: true,
        uninstallBusy: reason,
      },
    });
    const confirm = await openUninstall(page, /Serial Monitor/);
    await confirm.click();
    await expect(
      page.locator("[data-sonner-toast]").filter({
        hasText:
          reason === "loaded"
            ? "save your work and restart the Host"
            : "Host is busy. Try uninstalling again later.",
      }),
    ).toHaveCount(1);
    if (reason === "busy")
      await expect(page.locator("body")).not.toContainText("restart the Host");
    await expect(page.locator("body")).not.toContainText(
      "private package path",
    );
    await expect(
      page
        .getByRole("dialog", { name: /Serial Monitor/ })
        .getByRole("button", { name: "More actions" }),
    ).toBeEnabled();
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.pluginIntents.map((i) => i.kind),
      ),
    ).toEqual(["uninstall"]);
  });

for (const language of ["zh", "en"] as const) {
  test(`device permissions describe the BLE simulator before trust (${language})`, async ({
    page,
  }, info) => {
    const zh = language === "zh";
    const plugin = terminalPlugin();
    const manifest = exampleManifest("ble-simulator");
    await page.setViewportSize({ width: zh ? 380 : 720, height: 580 });
    await seedWorkbenchFixture(page, {
      language,
      plugin: {
        ...plugin,
        initiallyInstalled: true,
        installation: { ...plugin.installation, manifest },
      },
    });
    await page.goto("./#/plugins");
    await page
      .getByRole("button", { name: /BLE UART Simulator/ })
      .press("Enter");
    const name = zh ? "信任此插件" : "Trust this plugin";
    const opener = page.getByRole("button", { name, exact: true });
    await opener.press("Enter");
    const review = page.getByRole("dialog", { name, exact: true });
    await expect(review).toBeVisible();
    await review.screenshot({ path: info.outputPath("ble-summary.png") });
    await expect(review.getByRole("listitem")).toHaveText(
      zh
        ? ["打开或控制设备连接", "查看主机信息"]
        : ["Open or control device connections", "View host information"],
    );
    await checkPermissionDetails(
      review,
      zh ? "权限声明明细" : "Permission details",
      manifest.permissions,
    );
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("permission details show the external tool before plugin trust", async ({
  page,
}) => {
  const manifest = exampleManifest("esptool");
  const plugin = terminalPlugin();
  await seedWorkbenchFixture(page, {
    language: "en",
    plugin: {
      ...plugin,
      initiallyInstalled: true,
      installation: { ...plugin.installation, manifest },
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /Espressif Firmware Flash/ }).click();
  const dialog = page.getByRole("dialog", { name: manifest.displayName });
  await checkPermissionDetails(
    dialog,
    "Permission details",
    manifest.permissions,
  );
  await expect(
    dialog.getByRole("button", { name: "Trust this plugin" }),
  ).toBeVisible();
});

test("declared view and backend stay read-only on a narrow untrusted plugin card", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 520 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /Serial Monitor/ }).click();
  const dialog = page.getByRole("dialog", { name: /Serial Monitor/ });
  await checkPermissionDetails(
    dialog,
    "权限声明明细",
    terminalManifest.permissions,
  );
  const details = dialog
    .locator("details")
    .filter({ hasText: "声明的扩展与入口" });
  const summary = details.locator("summary");
  await expect(details.locator("dl")).toBeHidden();
  await summary.press("Enter");
  await expect(details.locator("dl")).toBeVisible();
  await expect(details.locator("dt")).toHaveText([
    "连接",
    "解析器",
    "视图",
    "主题",
    "后台",
    "网页界面",
  ]);
  await expect(details.locator("dd")).toHaveText([
    "0",
    "0",
    "1",
    "0",
    "Node.js",
    "已声明",
  ]);
  for (const internal of [
    terminalManifest.id,
    terminalManifest.main,
    terminalManifest.webUi!.entry,
    terminalManifest.contributes.views[0]!.id,
  ]) {
    await expect(details).not.toContainText(internal);
  }
  expect(
    await details.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await details.screenshot({ path: info.outputPath("plugin-entries-zh.png") });
  await summary.press("Space");
  await expect(details.locator("dl")).toBeHidden();
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(
    await page.evaluate(() => {
      const { pluginIntents, invocations } = window.workbenchFixture;
      return {
        intents: pluginIntents.length,
        calls: invocations.map((call) => call.actionId),
      };
    }),
  ).toEqual({ intents: 0, calls: [] });
});

for (const { language, theme } of [
  { language: "en", theme: "light" },
  { language: "zh", theme: "dark" },
] as const) {
  test(`plugin view targets stay explicit after reconnect (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(getLocale(language).messages);
    const base = exampleManifest("chart");
    const original = base.contributes.views[0]!;
    const names = ["voltage", "current"];
    const manifest = {
      ...base,
      displayName: "Bench sample",
      contributes: {
        ...base.contributes,
        views: names.map((name) => ({ ...original, id: base.id + "." + name })),
      },
    };
    if (!validateNodePackageManifest(manifest))
      throw new Error("Invalid multi-view fixture");
    await seedWorkbenchFixture(page, {
      language,
      theme,
      existingSessionEpoch: "1",
      extraActions: [
        ...manifest.contributes.parsers,
        ...manifest.contributes.actions,
      ],
      plugin: {
        queueView: true,
        archive: terminalPlugin().archive,
        initiallyInstalled: true,
        installation: {
          manifest,
          archiveSha256,
          enabled: true,
          verifiedSource: null,
          executionTrust: {
            archiveSha256,
            permissions: manifest.permissions,
            verifiedSource: null,
          },
        },
      },
    });
    await page.setViewportSize({
      width: language === "zh" ? 390 : 850,
      height: 760,
    });
    await page.goto("./#/plugins");
    await page.getByRole("button", { name: /Bench sample/ }).click();
    const source = page.getByRole("combobox", {
      name: t("plugins.viewSession"),
    });
    await expect(source).toContainText("session / 1");
    const count = page.getByRole("textbox", { name: t("plugins.chartCount") });
    await count.fill("129");
    await page.screenshot({
      path: info.outputPath("view-target-" + language + ".png"),
    });
    const launch = page.getByRole("button", {
      name: t("plugins.openNamedView", { view: "current" }),
      exact: true,
    });
    const other = page.getByRole("button", {
      name: t("plugins.openNamedView", { view: "voltage" }),
      exact: true,
    });
    const actionRow = async () => {
      const first = await other.boundingBox();
      expect(first).not.toBeNull();
      const second = await launch.boundingBox();
      expect(first?.y).toEqual(second?.y);
      return second?.y;
    };
    await expect(launch).toBeDisabled();
    await expect(count).toHaveAccessibleDescription(
      t("plugins.chartCountError"),
    );
    await count.fill("4");
    await launch.focus();
    const row = await actionRow();
    await page.keyboard.down("Space");
    await publishSessionChange(page, 2, { sessionEpoch: "2" });
    await expect(source).toHaveAccessibleDescription(
      t("plugins.viewSessionChanged"),
    );
    await page.keyboard.up("Space");
    await expect(launch).toBeDisabled();
    await page.screenshot({
      path: info.outputPath("view-reselect-" + language + ".png"),
    });
    const samples = () =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.invocations.filter(
            (call) => call.actionId === id,
          ),
        original.actionId,
      );
    expect(await samples()).toHaveLength(0);
    await expect(source).toBeFocused();
    await expect(source).toHaveAttribute("aria-expanded", "false");
    expect(await actionRow()).toBe(row);
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: /session \/ 2/ }).click();
    await expect(source).toBeFocused();
    await expect(count).toHaveValue("3");
    const start = page.getByRole("textbox", { name: t("plugins.chartStart") });
    const csv = page.getByRole("button", { name: t("plugins.exportChartCsv") });
    await expect(csv).toBeEnabled();
    const exportRow = await csv.boundingBox();
    for (const name of [
      t("plugins.exportChartSvg"),
      t("plugins.exportChartPng"),
    ]) {
      const sibling = page.getByRole("button", { name });
      await expect(sibling).toBeVisible();
      expect((await sibling.boundingBox())?.y).toBe(exportRow?.y);
    }
    await count.selectText();
    await withComposition(page, async (compose, commit) => {
      await compose("8");
      await expect(other).toBeDisabled();
      await expect(csv).toBeDisabled();
      await launch.hover();
      await confirmWhilePressed(page, launch, async () => {
        await expect(count).toBeFocused();
        await commit("4");
      });
      expect(await samples()).toHaveLength(0);
    });
    await start.selectText();
    await withComposition(page, async (compose, commit) => {
      await compose("22");
      await csv.hover();
      await confirmWhilePressed(page, csv, async () => {
        await expect(start).toBeFocused();
        await commit("11");
      });
    });
    await expect(start).toHaveValue("11");
    await expect(count).toHaveValue("4");
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter((item) =>
          item.actionId.endsWith(".exportCsv"),
        ),
      ),
    ).toHaveLength(0);
    await page.screenshot({
      path: info.outputPath("chart-range-" + language + ".png"),
    });
    await launch.press("Enter");
    const stop = page.getByRole("button", { name: t("plugins.stopWaiting") });
    await expect(stop).toBeFocused();
    await expect(stop).toHaveAccessibleDescription(t("plugins.waitingForTask"));
    await expect(page.getByText(t("plugins.waitingForTask"))).toBeInViewport({
      ratio: 1,
    });
    await expect(stop).toBeInViewport({ ratio: 1 });
    await stop.hover();
    await page.mouse.down();
    try {
      await page.screenshot({
        path: info.outputPath("view-wait-" + language + ".png"),
      });
      await page.evaluate(async () => {
        const fixture = window.workbenchFixture;
        const task = fixture.queuedView;
        if (!task) throw new Error("Missing queued view");
        await fixture.emitPeerOperations([
          { ...task, state: "running", revision: "2" },
        ]);
      });
      await expect(launch).toBeFocused();
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.openedNodeViews.length),
        )
        .toBe(1);
      await launch.hover();
    } finally {
      await page.mouse.up();
    }
    await expect(count).toBeEnabled();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.openedNodeViews))
      .toEqual([
        {
          id: base.id + ".current",
          presentation: expect.objectContaining({
            locale: language,
            titles: expect.objectContaining({
              en: expect.stringContaining("current"),
              zh: expect.stringContaining("current"),
            }),
          }),
        },
      ]);
    expect(await samples()).toEqual([
      expect.objectContaining({
        target: expect.objectContaining({ sessionEpoch: "2" }),
        params: { startEventSeq: "11", sampleCount: 4 },
      }),
    ]);
    await expect(launch).toBeFocused();
    expect(
      await launch.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    await launch.press("Space");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.openedNodeViews.length),
      )
      .toBe(2);
    expect(await samples()).toHaveLength(1);
  });
}

test("an active bundled plugin shows its product source without a user key", async ({
  page,
}) => {
  const manifest = exampleManifest("framing");
  const { source, keyId, publicKeySha256 } = bundledFraming.sourceApproval;
  const verifiedSource = { source, keyId, publicKeySha256 };
  await seedWorkbenchFixture(page, {
    plugin: {
      archive: terminalPlugin().archive,
      initiallyInstalled: true,
      installation: {
        manifest,
        archiveSha256: bundledFraming.archiveSha256,
        verifiedSource,
        enabled: true,
        executionTrust: {
          archiveSha256: bundledFraming.archiveSha256,
          permissions: manifest.permissions,
          verifiedSource,
        },
      },
    },
  });
  await page.goto("./#/plugins");
  const row = page.getByRole("button", {
    name: /Serial Workbench Framing.*Enabled/,
  });
  await row.click();
  await expect(page.getByText("Included with Serial Workbench")).toBeVisible();
  const declarations = page
    .locator("details")
    .filter({ hasText: "Declared extensions and entry points" });
  await declarations.locator("summary").click();
  await expect(declarations.locator("dt")).toHaveText([
    "Connections",
    "Parsers",
    "Views",
    "Themes",
    "Background",
    "Web UI",
  ]);
  await expect(declarations.locator("dd")).toHaveText([
    "0",
    "1",
    "0",
    "0",
    "Node.js",
    "None",
  ]);
  await declarations.locator("summary").click();
  await expect(page.getByText(/Untrusted source/)).toHaveCount(0);
  await page.getByRole("button", { name: "More actions" }).click();
  await expect(
    page.getByRole("menuitem", { name: "Disable", exact: true }),
  ).toBeVisible();
});

const otherPublisherKey = {
  ...source,
  keyId: "alternate",
  publicKeySha256: "c".repeat(64),
};

async function openSigningReview(page: Page, language: "en" | "zh") {
  const t = createTranslator(getLocale(language).messages);
  await page.setViewportSize({
    width: language === "zh" ? 390 : 790,
    height: 572,
  });
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "dark" : "light",
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  await page.goto("./#/plugins");
  const card = page.getByRole("button", { name: /Serial Monitor/ });
  await expect(card).toBeVisible();
  await page.evaluate(
    (keys) => window.workbenchFixture.replaceSourcesExternally(keys),
    [otherPublisherKey, source],
  );
  await card.click();
  const details = page.getByRole("dialog", {
    name: "Serial Monitor",
    exact: true,
  });
  const grant = { name: t("plugins.confirmExecution"), exact: true };
  const open = details.getByRole("button", grant);
  await expect(open).toBeEnabled();
  await open.press("Enter");
  const review = page.getByRole("dialog", grant);
  await expect(review).toBeVisible();
  const intents = () =>
    page.evaluate(() => window.workbenchFixture.pluginIntents);
  return { t, review, details, open, intents, grant };
}

for (const language of ["zh", "en"] as const) {
  test(`uninstall review tracks only the installed publisher (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(getLocale(language).messages);
    const approved = language === "zh";
    await page.setViewportSize({ width: approved ? 360 : 780, height: 440 });
    await seedWorkbenchFixture(page, {
      language,
      theme: approved ? "dark" : "light",
      plugin: {
        ...terminalPlugin(),
        initiallyInstalled: true,
        source: { ...source, approved },
      },
    });
    await page.goto("./#/plugins");
    await page.getByRole("button", { name: /Serial Monitor/ }).click();
    const details = page.getByRole("dialog", { name: "Serial Monitor" });
    const grant = { name: t("plugins.uninstall"), exact: true };
    const review = page.getByRole("dialog", grant);
    const confirm = review.getByRole("button", grant);
    const open = async () => {
      await details
        .getByRole("button", { name: t("plugins.moreActions") })
        .press("Enter");
      await page.getByRole("menuitem", grant).press("Enter");
      await expect(
        review.getByRole("button", { name: t("common.cancel") }),
      ).toBeFocused();
    };
    const label = (trusted: boolean) =>
      t(trusted ? "plugins.verifiedSource" : "plugins.sourceNoLongerTrusted", {
        source: source.source + " / " + source.keyId,
      });
    const replace = (keys: NodePackageSourceKey[]) =>
      page.evaluate(
        (values) => window.workbenchFixture.replaceSourcesExternally(values),
        keys,
      );
    await open();
    await review.screenshot({
      path: info.outputPath("uninstall-" + language + ".png"),
    });
    const identity =
      "Serial Monitor · " +
      t("plugins.version", { version: terminalManifest.version });
    const description = (trusted: boolean) =>
      [identity, label(trusted), t("plugins.uninstallDescription")].join(" ");
    await expect(review).toHaveAccessibleDescription(description(approved));
    if (approved) {
      await replace([otherPublisherKey, source]);
      await expect(
        page.getByText(/Workbench · terminal-signing/),
      ).toBeVisible();
      await expect(confirm).toBeEnabled();
    }
    await confirm.focus();
    await replace(approved ? [otherPublisherKey] : [source]);
    await expect(review).toHaveCount(0, { timeout: 2500 });
    await expect(details.getByText(t("plugins.sourcesChanged"))).toBeFocused();
    await page.keyboard.press("Enter");
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
    await open();
    await expect(review).toHaveAccessibleDescription(description(!approved));
    await expect(review).not.toContainText(otherPublisherKey.keyId);
    await expect(review).not.toContainText(publicKeySha256);
    await review
      .locator("summary")
      .filter({ hasText: t("plugins.keyFingerprint") })
      .press("Enter");
    await expect(
      review.getByText(publicKeySha256, { exact: true }),
    ).toBeVisible();
    expect(
      await review.evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
    await review.screenshot({
      path: info.outputPath("reviewed-" + language + ".png"),
    });
    await confirm.press("Enter");
    await expect(review).toHaveCount(0);
    await expect(page.getByRole("searchbox")).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([
      {
        kind: "uninstall",
        expectedRevision: "1",
        params: { id: terminalManifest.id, archiveSha256 },
      },
    ]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("execution review identifies the signing key for trust and removal", async ({
  page,
}, info) => {
  const { t, review, open, details, grant, intents } = await openSigningReview(
    page,
    "zh",
  );
  await review.screenshot({ path: info.outputPath("execution-trust-zh.png") });
  await expect(review).toHaveAccessibleDescription(/terminal-signing/, {
    timeout: 2200,
  });
  await expect(review).not.toContainText(otherPublisherKey.keyId);
  await expect(
    review.getByRole("button", { name: t("common.cancel") }),
  ).toBeFocused();
  await expect(review).not.toContainText(publicKeySha256);
  await review
    .locator("summary")
    .filter({ hasText: t("plugins.keyFingerprint") })
    .press("Enter");
  await expect(
    review.getByText(publicKeySha256, { exact: true }),
  ).toBeVisible();
  await expect(review).not.toContainText(archiveSha256);
  await review.screenshot({
    path: info.outputPath("execution-fingerprint-zh.png"),
  });
  expect(
    await review.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(open).toBeFocused();
  await expect(details).toContainText(source.keyId);
  expect(await intents()).toEqual([]);
  await open.press("Enter");
  await review.getByRole("button", grant).press("Enter");
  const enable = details.getByRole("button", {
    name: t("plugins.enable"),
    exact: true,
  });
  await expect(enable).toBeFocused();
  expect(await intents()).toEqual([
    {
      kind: "confirmExecutionTrust",
      expectedRevision: "1",
      params: { id: terminalManifest.id, archiveSha256 },
    },
  ]);
  await details
    .getByRole("button", { name: t("plugins.moreActions") })
    .press("Enter");
  const remove = { name: t("plugins.revokeExecution"), exact: true };
  await page.getByRole("menuitem", remove).press("Enter");
  const revoke = page.getByRole("dialog", remove);
  await expect(revoke).toHaveAccessibleDescription(/terminal-signing/);
  await expect(
    revoke.getByRole("button", { name: t("common.cancel"), exact: true }),
  ).toBeFocused();
  await revoke.screenshot({ path: info.outputPath("execution-revoke-zh.png") });
  await page.keyboard.press("Enter");
  await expect(revoke).toBeHidden();
  await expect(
    details.getByRole("button", { name: t("plugins.moreActions") }),
  ).toBeFocused();
  expect(await intents()).toHaveLength(1);
  await details
    .getByRole("button", { name: t("plugins.moreActions") })
    .press("Enter");
  await page.getByRole("menuitem", remove).press("Enter");
  await revoke.getByRole("button", remove).press("Enter");
  await expect(open).toBeFocused();
  expect(await intents()).toHaveLength(2);
  expect((await intents())[1]).toEqual({
    kind: "revokeExecutionTrust",
    expectedRevision: "2",
    params: { id: terminalManifest.id, archiveSha256 },
  });
});

test("execution review expires after source replacement without a package change", async ({
  page,
}, info) => {
  const { t, review, details, open, intents } = await openSigningReview(
    page,
    "en",
  );
  const compare = review
    .locator("summary")
    .filter({ hasText: t("plugins.compareDigest") });
  await compare.press("Enter");
  await review.getByRole("textbox").fill(archiveSha256);
  await expect(review.getByText(t("plugins.digestMatches"))).toBeVisible();
  await page.evaluate(
    (key) => window.workbenchFixture.replaceSourcesExternally([key]),
    { ...source, publicKeySha256: "d".repeat(64) },
  );
  await expect(review).toBeHidden({ timeout: 2600 });
  await expect(open).toBeDisabled();
  await expect(details.getByRole("alert")).toBeFocused();
  await expect(details.getByRole("alert")).toHaveText(
    t("plugins.sourcesChanged"),
  );
  await expect(details).toContainText(source.keyId);
  await details.screenshot({
    path: info.outputPath("execution-expired-en.png"),
  });
  expect(await intents()).toEqual([]);
  await page.evaluate(
    (key) => window.workbenchFixture.replaceSourcesExternally([key]),
    source,
  );
  await expect(open).toBeEnabled();
  await open.click();
  await compare.press("Enter");
  await expect(review.getByRole("textbox")).toHaveValue("");
  expect(await intents()).toEqual([]);
});

test("execution review uses the new permissions after a market upgrade", async ({
  page,
}, info) => {
  const plugin = terminalMarket();
  const { verifiedSource } = plugin.installation;
  const old = "1".repeat(64);
  const permissions = terminalManifest.permissions;
  const next = {
    ...terminalManifest,
    permissions: {
      ...permissions,
      hostApi: [
        ...permissions.hostApi,
        { targetKinds: ["host"], permissions: ["metadata.read"] },
      ],
    },
  };
  if (!validateNodePackageManifest(next))
    throw new Error("Invalid upgraded manifest");
  await seedWorkbenchFixture(page, {
    language: "en",
    plugin: {
      ...plugin,
      initiallyInstalled: true,
      installation: {
        ...plugin.installation,
        manifest: { ...terminalManifest, version: "0.1.2" },
        archiveSha256: old,
        enabled: true,
        executionTrust: { archiveSha256: old, verifiedSource, permissions },
      },
      replacement: { ...plugin.installation, manifest: next },
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("tab", { name: "Plugin market" }).click();
  await page.getByRole("searchbox").press("Enter");
  await page.getByRole("button", { name: /Serial Terminal Market/ }).click();
  const market = page.getByRole("dialog", { name: "Serial Terminal Market" });
  await market.getByRole("button", { name: "Upgrade to 0.1.3" }).click();
  await market.getByRole("button", { name: "Manage installed plugin" }).click();
  const details = page.getByRole("dialog", { name: "Serial Monitor" });
  await expect(details).toContainText("Needs your approval");
  await expect(details).toContainText("Not running");
  await expect(
    details.getByRole("button", { name: "Enable", exact: true }),
  ).toHaveCount(0);
  const grant = { name: "Trust this plugin", exact: true };
  await details.getByRole("button", grant).click();
  const review = page.getByRole("dialog", grant);
  await expect(review.getByRole("listitem")).toHaveText([
    "Read sent and received session data",
    "View host information",
  ]);
  await checkPermissionDetails(review, "Permission details", next.permissions);
  await review.screenshot({
    path: info.outputPath("execution-upgrade-en.png"),
  });
  await review.getByRole("button", grant).click();
  await expect(
    details.getByRole("button", { name: "Enable", exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([
    expect.objectContaining({ kind: "marketInstall" }),
    {
      kind: "confirmExecutionTrust",
      expectedRevision: "2",
      params: { id: terminalManifest.id, archiveSha256 },
    },
  ]);
});

test("execution review preserves the explicit local unsigned path", async ({
  page,
}) => {
  const plugin = terminalPlugin();
  await seedWorkbenchFixture(page, {
    language: "en",
    plugin: {
      ...plugin,
      source: undefined,
      initiallyInstalled: true,
      installation: { ...plugin.installation, verifiedSource: null },
    },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /Serial Monitor/ }).click();
  const grant = { name: "Trust this plugin", exact: true };
  await page.getByRole("button", grant).press("Enter");
  const review = page.getByRole("dialog", grant);
  await expect(review).toContainText(en["plugins.unverified"]);
  await expect(review.getByText(en["plugins.keyFingerprint"])).toHaveCount(0);
  await expect(review.getByText(en["plugins.compareDigest"])).toBeVisible();
  await review.getByRole("button", grant).press("Enter");
  await expect(
    page.getByRole("button", { name: "Enable", exact: true }),
  ).toBeFocused();
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toHaveLength(1);
});

test("execution review prevents use of an active tool when its source is withdrawn", async ({
  page,
}) => {
  const plugin = statisticsPlugin();
  const key = { ...source, ...plugin.installation.verifiedSource };
  await seedStatistics(page, "en", { ...plugin, source: key });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /Sample Window Statistics/ }).click();
  const details = page.getByRole("dialog");
  const input = details.getByRole("textbox", { name: "Analysis input (JSON)" });
  await input.fill("private draft");
  await page.evaluate(() =>
    window.workbenchFixture.replaceSourcesExternally([]),
  );
  await expect(details.getByText(/Untrusted source/)).toBeVisible();
  await expect(input).toHaveCount(0, { timeout: 2000 });
  const more = details.getByRole("button", { name: "More actions" });
  await more.click();
  await expect(
    page.getByRole("menuitem", { name: "Disable", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("menuitem", { name: "Remove plugin trust" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.evaluate(
    (key) => window.workbenchFixture.replaceSourcesExternally([key]),
    key,
  );
  await expect(input).toHaveValue("private draft");
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("narrow plugin trust checks the expected archive digest before explicit approval", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 580 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    plugin: { ...terminalPlugin(), initiallyInstalled: true },
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: /Serial Monitor/ }).press("Enter");
  const details = page.getByRole("dialog", { name: "Serial Monitor" });
  const approve = { name: "信任此插件", exact: true };
  const open = details.getByRole("button", approve);
  const trust = page.getByRole("dialog", approve);
  const confirm = trust.getByRole("button", approve);
  const expected = trust.getByRole("textbox", {
    name: "预期归档 SHA-256（可选）",
    exact: true,
  });
  const alert = trust.getByRole("alert");
  const compare = trust
    .locator("summary")
    .filter({ hasText: "核对归档 SHA-256" });
  await expect(open).toBeEnabled();
  await open.focus();
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(trust).toBeVisible();
  await expect(expected).toHaveCount(0);
  await compare.press("Enter");
  await expect(trust.getByText(archiveSha256, { exact: true })).toBeVisible();
  await expect(confirm).toBeEnabled();
  for (const value of ["a".repeat(63), "g".repeat(64), "c".repeat(64)]) {
    await expected.fill(value);
    await expect(alert).toBeVisible();
    await expect(confirm).toBeDisabled();
  }
  await expect(trust).not.toContainText(publicKeySha256);
  await expect(trust).not.toContainText(terminalManifest.id);
  expect(
    await trust.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await trust.screenshot({ path: info.outputPath("plugin-trust-digest.png") });
  await compare.press("Space");
  await expect(expected).toHaveCount(0);
  await expect(alert).toBeVisible();
  await expect(confirm).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(trust).toBeHidden();
  await expect(open).toBeFocused();
  await page.keyboard.press("Enter");
  await compare.press("Enter");
  await expect(expected).toHaveValue("");
  await expect(alert).toHaveCount(0);
  await expect(confirm).toBeEnabled();
  await expected.fill(`  ${archiveSha256.toUpperCase()}  `);
  await expect(alert).toHaveCount(0);
  await expect(confirm).toBeEnabled();
  const intents = () =>
    page.evaluate(() => window.workbenchFixture.pluginIntents);
  expect(await intents()).toEqual([]);
  await confirm.press("Enter");
  await expect(trust).toBeHidden();
  await expect(
    details.getByRole("button", { name: "启用", exact: true }),
  ).toBeEnabled();
  expect(await intents()).toEqual([
    {
      kind: "confirmExecutionTrust",
      expectedRevision: "1",
      params: { id: terminalManifest.id, archiveSha256 },
    },
  ]);
  expect(
    await page.evaluate(() => window.workbenchFixture.invocations),
  ).toEqual([]);
});

for (const close of [true, false]) {
  test(`local install file selection waits for confirmation (close=${close})`, async ({
    page,
  }, info) => {
    const plugin = terminalPlugin();
    await seedWorkbenchFixture(page, { plugin, language: "en" });
    await page.goto("./#/plugins");
    const open = page.getByRole("button", {
      name: "Install plugin",
      exact: true,
    });
    await open.click();
    const dialog = page.getByRole("dialog", { name: "Install plugin" });
    const choose = dialog.getByRole("button", { name: "Choose plugin file" });
    await page.evaluate(() => {
      window.workbenchFixture.holdPluginFile = true;
    });
    await choose.press("Enter");
    await page.waitForFunction(
      () => !!window.workbenchFixture.finishPluginFile,
    );
    await page.screenshot({ path: info.outputPath("picking.png") });
    if (close) {
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
    }
    await page.evaluate(() => window.workbenchFixture.finishPluginFile?.(true));
    const intents = () =>
      page.evaluate(() => window.workbenchFixture.pluginIntents);
    expect(await intents()).toEqual([]);
    if (close) {
      await expect(open).toBeFocused();
      await open.click();
      await expect(
        dialog.getByText(plugin.archive.name, { exact: true }),
      ).toHaveCount(0);
    } else {
      await expect(
        dialog.getByText(plugin.archive.name, { exact: true }),
      ).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    expect(await intents()).toEqual([]);
  });
}

for (const language of ["zh", "en"] as const) {
  test(`local install starts fresh before the cancelled file returns (${language})`, async ({
    page,
  }, info) => {
    const t = createTranslator(getLocale(language).messages);
    const plugin = terminalPlugin();
    await page.setViewportSize({ width: 364, height: 448 });
    await seedWorkbenchFixture(page, {
      plugin,
      language,
      theme: language === "zh" ? "dark" : "light",
    });
    await page.goto("./#/plugins");
    const title = { name: t("plugins.install"), exact: true };
    const open = page.getByRole("button", title);
    const dialog = page.getByRole("dialog", title);
    const source = dialog.getByRole("combobox", {
      name: t("plugins.installSource"),
    });
    const browse = dialog.getByRole("button", {
      name: t("plugins.chooseFile"),
    });
    const confirm = dialog.getByRole("button", title);
    const pickTrusted = async () => {
      await source.click();
      await page
        .getByRole("option", { name: "Workbench", exact: true })
        .click();
      await page.evaluate(() => {
        window.workbenchFixture.holdPluginFile = true;
      });
      await browse.press("Enter");
      await page.waitForFunction(
        () => !!window.workbenchFixture.finishPluginFile,
      );
      await expect(source).toBeDisabled();
      await expect(confirm).toBeDisabled();
    };

    await open.press("Enter");
    await pickTrusted();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    await open.press("Enter");
    await expect(browse).toBeFocused();
    await page.evaluate(() => window.workbenchFixture.finishPluginFile?.(true));
    await expect(source).toBeEnabled();
    await expect(browse).toBeFocused();
    await expect(
      dialog.getByText(plugin.archive.name, { exact: true }),
    ).toHaveCount(0);
    await expect(confirm).toBeDisabled();
    await expect(confirm).toBeInViewport({ ratio: 1 });
    await dialog.screenshot({
      path: info.outputPath("reopened-" + language + ".png"),
    });
    await expect(source).toHaveText(t("plugins.localFile"));

    await pickTrusted();
    await page.evaluate(() =>
      window.workbenchFixture.finishPluginFile?.(false),
    );
    await expect(browse).toBeFocused();
    await expect(source).toHaveText("Workbench");
    await expect(confirm).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(open).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("local install rejects a replaced source and preserves the file on a cancelled repick", async ({
  page,
}, info) => {
  const plugin = terminalPlugin();
  plugin.archive.name = "signed-" + "adapter.".repeat(18) + "zip";
  await page.setViewportSize({ width: 364, height: 448 });
  await seedWorkbenchFixture(page, { language: "en", plugin });
  await page.goto("./#/plugins");
  await page
    .getByRole("button", { name: "Install plugin", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Install plugin" });
  const select = dialog.getByRole("combobox");
  const confirm = dialog.getByRole("button", {
    name: "Install plugin",
    exact: true,
  });
  await select.click();
  await page.getByRole("option", { name: "Workbench", exact: true }).click();
  await dialog
    .getByRole("button", { name: "Choose plugin file" })
    .press("Enter");
  const file = dialog.getByText(plugin.archive.name, { exact: true });
  await expect(file).toBeVisible();
  await page.evaluate(() => {
    window.workbenchFixture.holdPluginFile = true;
  });
  const change = dialog.getByRole("button", { name: "Change file" });
  await change.press("Enter");
  await page.waitForFunction(() => !!window.workbenchFixture.finishPluginFile);
  await expect(confirm).toBeDisabled();
  await page.evaluate(() => window.workbenchFixture.finishPluginFile?.(false));
  await expect(change).toBeFocused();
  await expect(file).toBeVisible();
  await expect(confirm).toBeEnabled();
  await page.evaluate((key) => {
    window.workbenchFixture.setExtensionQueryReply("node.sources.list", {
      kind: "node_package_sources",
      value: {
        revision: "2",
        keys: [{ ...key, publicKeySha256: "c".repeat(64) }],
      },
    });
    window.workbenchFixture.reinstallPluginExternally();
  }, source);
  await expect(
    dialog.getByRole("alert").filter({ hasText: "source" }),
  ).toBeVisible();
  await expect(file).toBeVisible();
  await expect(confirm).toBeDisabled();
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await expect(confirm).toBeInViewport({ ratio: 1 });
  const warnings = dialog.getByRole("alert");
  await expect(warnings).toHaveCount(2);
  await expect(warnings.first()).toBeInViewport({ ratio: 1 });
  await expect(warnings.last()).toBeInViewport({ ratio: 1 });
  await expect(select).toBeInViewport();
  await dialog.screenshot({
    path: info.outputPath("local-source-changed.png"),
  });
  await select.click();
  await page.getByRole("option", { name: "Workbench", exact: true }).click();
  await expect(confirm).toBeDisabled();
  await change.click();
  await expect(confirm).toBeEnabled();
  await expect(cancel).toBeInViewport({ ratio: 1 });
  await page.keyboard.press("Escape");
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

for (const background of [false, true]) {
  test(`local install from market keeps ownership during submission (background=${background})`, async ({
    page,
  }, info) => {
    const plugin = terminalPlugin();
    await seedWorkbenchFixture(page, { language: "en", plugin });
    await page.goto("./#/plugins");
    await page.getByRole("tab", { name: "Plugin market" }).click();
    await page
      .getByRole("button", { name: "Install plugin", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Install plugin" });
    const install = dialog.getByRole("button", {
      name: "Install plugin",
      exact: true,
    });
    await expect(install).toBeDisabled();
    await page.evaluate(() => {
      window.workbenchFixture.holdPluginInstall = true;
    });
    const choose = dialog.getByRole("button", { name: "Choose plugin file" });
    await choose.focus();
    await page.keyboard.down("Enter");
    await expect(install).toBeEnabled();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(install).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    const intents = () =>
      page.evaluate(() => window.workbenchFixture.pluginIntents);
    expect(await intents()).toEqual([]);
    await install.press("Enter");
    await page.waitForFunction(
      () => !!window.workbenchFixture.finishPluginInstall,
    );
    await expect(
      dialog.getByRole("button", { name: "Installing plugin…" }),
    ).toBeDisabled();
    await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCount(0);
    await dialog.screenshot({ path: info.outputPath("local-wait.png") });
    const search = page.getByRole("searchbox");
    if (background) {
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await search.fill("keep");
      await expect(
        page.getByRole("button", { name: "Installing plugin…" }),
      ).toBeDisabled();
    }
    await page.evaluate(() => window.workbenchFixture.finishPluginInstall?.());
    await expect(page.getByText("Installed Serial Monitor.")).toBeVisible();
    if (background) {
      await expect(search).toBeFocused();
      await expect(search).toHaveValue("keep");
      await expect(
        page.getByRole("tab", { name: "Plugin market" }),
      ).toHaveAttribute("aria-selected", "true");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    } else {
      await expect(
        page.getByRole("dialog", { name: "Serial Monitor" }),
      ).toBeVisible();
    }
    expect(await intents()).toEqual([
      {
        kind: "install",
        expectedRevision: "0",
        params: {
          archiveRef: plugin.archive.reference,
          source: { kind: "local" },
        },
      },
    ]);
  });
}

test("install, trust and enable a plugin without exposing internal identifiers", async ({
  page,
}, testInfo) => {
  await seedWorkbenchFixture(page, { plugin: terminalPlugin(), theme: "dark" });
  await page.goto("./#/plugins");
  await expect(page.getByText("No plugins installed yet")).toBeVisible();
  await expect(page.getByLabel("Signing key name")).toBeHidden();

  await page
    .getByRole("button", { name: "Install plugin", exact: true })
    .click();
  const installer = page.getByRole("dialog", { name: "Install plugin" });
  await installer.getByRole("combobox", { name: "Plugin source" }).click();
  await page.getByRole("option", { name: "Workbench", exact: true }).click();
  await expect(installer.getByRole("combobox")).toHaveText("Workbench");
  await page.screenshot({ path: testInfo.outputPath("install-dark.png") });
  await installer.getByRole("button", { name: "Choose plugin file" }).click();
  await expect(installer.getByText("terminal.zip")).toBeVisible();
  await expect(installer.getByText("4.10 KB")).toBeVisible();
  await expect(
    installer.getByRole("button", { name: "Change file" }),
  ).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath("local-review-dark.png") });
  await installer.getByRole("button", { name: "Install plugin" }).click();

  await expect(page.getByText("Installed Serial Monitor.")).toHaveCount(1);
  const row = page.getByRole("button", {
    name: /Serial Monitor.*Needs your approval/,
  });
  const details = page.getByRole("dialog", {
    name: "Serial Monitor",
    exact: true,
  });
  await expect(details).toBeVisible();
  await expect(
    details.getByText(`Version ${terminalManifest.version}`, { exact: true }),
  ).toBeVisible();
  await expect(
    details.getByText("Signature verified · Workbench"),
  ).toBeVisible();
  await expect(
    details.getByRole("button", { name: "Enable", exact: true }),
  ).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("installed-dark.png") });

  await page
    .getByRole("button", { name: "Trust this plugin", exact: true })
    .click();
  const trust = page.getByRole("dialog", { name: "Trust this plugin" });
  await expect(
    trust.locator("summary").filter({ hasText: "Compare archive SHA-256" }),
  ).toBeVisible();
  await expect(
    trust.getByText("Read sent and received session data"),
  ).toBeVisible();
  await expect(
    trust.getByText(/access files and the network and start programs/),
  ).toBeVisible();
  await checkPermissionDetails(
    trust,
    "Permission details",
    terminalManifest.permissions,
  );
  for (const technicalText of [
    archiveSha256,
    publicKeySha256,
    "fixture-plugin-operation-",
    terminalManifest.id,
    "content.read",
  ]) {
    await expect(page.locator("body")).not.toContainText(technicalText);
  }
  await page.screenshot({ path: testInfo.outputPath("trust-dark.png") });
  await trust.getByRole("button", { name: "Trust this plugin" }).click();
  await expect(
    page.getByRole("button", { name: "Enable", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("dialog", { name: "Serial Monitor" }),
  ).toBeVisible();
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.beforePluginList = () =>
      new Promise<void>((resolve) => {
        delete fixture.beforePluginList;
        fixture.resumePluginList = resolve;
      });
  });
  await page.getByRole("button", { name: "Enable", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => Boolean(window.workbenchFixture.resumePluginList)),
    )
    .toBe(true);
  await expect(
    page.getByRole("menuitem", { name: "Disable", exact: true }),
  ).toHaveCount(0);
  await page.keyboard.press("Escape");
  const enabledCard = page.getByRole("button", {
    name: /Serial Monitor.*Enabled/,
  });
  await page.locator('a[href="#/"]').click();
  await expect(page).toHaveURL(/#\/$/);
  await page.evaluate(() => {
    window.workbenchFixture.resumePluginList?.();
    window.workbenchFixture.limitPluginReads = true;
  });
  await page.locator('a[href="#/plugins"]').click();
  await expect(page).toHaveURL(/#\/plugins$/);
  await expect(
    page.getByRole("button", { name: "Install plugin", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", { name: "Manage sources" }),
  ).toBeEnabled();
  await expect(enabledCard).toBeVisible();
  await enabledCard.click();
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove plugin trust" }).click();
  const revoke = page.getByRole("dialog", { name: "Remove plugin trust" });
  await revoke.getByRole("button", { name: "Remove plugin trust" }).click();
  await expect(
    page.getByRole("button", { name: "Trust this plugin", exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toBeVisible();

  const intents = await page.evaluate(
    () => window.workbenchFixture.pluginIntents,
  );
  expect(intents).toMatchObject([
    {
      kind: "install",
      expectedRevision: "0",
      params: {
        source: { kind: "trusted", source: source.source, keyId: source.keyId },
      },
    },
    {
      kind: "confirmExecutionTrust",
      expectedRevision: "1",
      params: { id: terminalManifest.id, archiveSha256 },
    },
    {
      kind: "setEnabled",
      expectedRevision: "2",
      params: { id: terminalManifest.id, archiveSha256, enabled: true },
    },
    {
      kind: "revokeExecutionTrust",
      expectedRevision: "3",
      params: { id: terminalManifest.id, archiveSha256 },
    },
  ]);

  const manageSources = page.getByRole("button", { name: "Manage sources" });
  await expect(manageSources).toHaveAttribute("aria-expanded", "false");
  await manageSources.click();
  await expect(
    page.getByRole("button", { name: "Remove source trust" }),
  ).toBeVisible();
  await expect(page.locator("body")).not.toContainText(publicKeySha256);
});

test("a narrow Chinese installation shows an actionable error without native diagnostics", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 440, height: 780 });
  await seedWorkbenchFixture(page, {
    plugin: terminalPlugin(),
    language: "zh",
    sidebarCollapsed: true,
  });
  await page.goto("./#/plugins");
  await page.getByRole("button", { name: "安装插件", exact: true }).click();
  const installer = page.getByRole("dialog", { name: "安装插件" });
  await expect(
    installer.getByRole("button", { name: "选择插件文件" }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("install-zh-narrow.png") });
  await page.evaluate(() => {
    window.workbenchFixture.pluginInstallFailure = true;
  });
  const choose = installer.getByRole("button", { name: "选择插件文件" });
  await choose.click();
  const install = installer.getByRole("button", {
    name: "安装插件",
    exact: true,
  });
  await install.click();
  await expect(installer.getByRole("alert")).toHaveText(
    "无法安装插件。请检查文件和所选来源，然后重试。",
  );
  await expect(page.locator("body")).not.toContainText(archiveSha256);
  await expect(choose).toBeFocused();
  await expect(choose).toBeEnabled();
  await expect(install).toBeDisabled();
  await page.screenshot({
    path: testInfo.outputPath("local-install-error.png"),
  });
  await page.evaluate(() => {
    window.workbenchFixture.pluginInstallFailure = false;
  });
  await choose.press("Enter");
  await expect(installer.getByRole("alert")).toHaveCount(0);
  await install.press("Enter");
  await expect(
    page.getByRole("dialog", { name: "Serial Monitor" }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.pluginIntents.map((i) => i.kind),
    ),
  ).toEqual(["install", "install"]);
});

async function expectAnalysisLayout(
  result: Locator,
  chart: Locator,
  evidence: Locator,
  wide: boolean,
) {
  await expect
    .poll(async () => {
      const [plot, panel] = await Promise.all([
        chart.boundingBox(),
        evidence.boundingBox(),
      ]);
      return Boolean(
        plot &&
        panel &&
        (wide
          ? panel.x >= plot.x + plot.width
          : panel.y >= plot.y + plot.height),
      );
    })
    .toBe(true);
  expect(
    await result.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return (
        left >= 0 &&
        right <= window.innerWidth &&
        element.scrollWidth <= element.clientWidth + 1
      );
    }),
  ).toBe(true);
}

const xyFileRef = {
  kind: "plugin_result",
  id: "aligned-xy-report",
  hostId: "workbench-gui-host",
};

function xyReportFile(value: unknown) {
  const bytes = Buffer.from(JSON.stringify(value));
  return {
    fileRef: xyFileRef,
    offset: "0",
    nextOffset: String(bytes.length),
    totalBytes: String(bytes.length),
    bytesBase64: bytes.toString("base64"),
    atEnd: true,
    fingerprint: createHash("sha256").update(bytes).digest("hex"),
  };
}

async function seedStatistics(
  page: Page,
  language: "zh" | "en" = "en",
  plugin: NonNullable<
    Parameters<typeof seedWorkbenchFixture>[1]["plugin"]
  > = statisticsPlugin(),
  theme?: "light" | "dark",
) {
  const { manifest, archiveSha256 } = plugin.installation;
  const { id, version } = manifest;
  const action = manifest.contributes.actions.find(
    (item) => item.actionId === "swb.reference.statistics.alignXY",
  );
  if (!action) throw new Error("Missing professional XY action");
  await seedWorkbenchFixture(page, {
    language,
    theme,
    plugin,
    framing: {
      action,
      additionalActions: manifest.contributes.actions.filter(
        (item) => item !== action,
      ),
      page: xyReportFile(null),
      dependencies: [{ id, version, digest: archiveSha256 }],
    },
  });
  return { id, archiveSha256, action };
}

async function openStatisticsUpgrade(page: Page, language: "en" | "zh") {
  const plugin = statisticsPlugin();
  const { manifest, verifiedSource } = plugin.installation;
  const next = "f".repeat(64);
  const version = "0.2.0";
  const t = createTranslator(getLocale(language).messages);
  const release = {
    version,
    publishedAt: "2026-11-24T01:00:00Z",
    archiveSha256: next,
    archiveBytes: "4096",
    source: verifiedSource,
  };
  const market = terminalMarket().market;
  const entry = {
    ...market.first.packages[0]!,
    description: manifest.description,
    id: manifest.id,
    name: "Sampling Tools",
    releases: [release],
  };
  await seedStatistics(page, language, {
    ...plugin,
    source: { ...source, ...verifiedSource },
    replacement: {
      ...plugin.installation,
      manifest: { ...manifest, version },
      archiveSha256: next,
      executionTrust: {
        ...plugin.installation.executionTrust,
        archiveSha256: next,
      },
    },
    market: {
      ...market,
      first: { catalogDigest: market.first.catalogDigest, packages: [entry] },
    },
  });
  await page.goto("./#/plugins");
  const card = page.getByRole("button", {
    name: /Sample Window Statistics and XY Alignment/,
  });
  await card.click();
  const input = page.getByRole("textbox", { name: t("plugins.xy.input") });
  await input.fill("unsaved XY");
  await page.keyboard.press("Escape");
  await expect(card).toBeVisible();
  const warns = () =>
    page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  await expect.poll(warns).toBe(true);
  const intents = () =>
    page.evaluate(() => window.workbenchFixture.pluginIntents);
  return { card, input, t, version, warns, intents };
}

test("statistics drafts require review before a market upgrade", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 580 });
  const { t, version, warns, intents, card, input } =
    await openStatisticsUpgrade(page, "zh");
  await page.getByRole("tab", { name: t("plugins.market.title") }).click();
  await page.getByRole("searchbox").press("Enter");
  await page.getByRole("button", { name: /Sampling Tools/ }).press("Enter");
  const details = page.getByRole("dialog", { name: "Sampling Tools" });
  const upgrade = details.getByRole("button", {
    name: t("plugins.market.upgradeVersion", { version }),
  });
  await expect(upgrade).toHaveAccessibleDescription(
    t("plugins.market.upgradeTrust"),
  );
  await details.screenshot({ path: info.outputPath("upgrade-entry-zh.png") });
  await upgrade.focus();
  await page.keyboard.down("Enter");
  const review = page.getByRole("dialog", { name: "升级插件" });
  await expect(review).toBeVisible({ timeout: 2200 });
  await expect(review).toContainText(t("plugins.xy.title"));
  await expect(
    review.getByText(`0.1.0 → ${version}`, { exact: true }),
  ).toBeVisible();
  expect(
    await review.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(
    review.getByRole("button", { name: t("common.cancel") }),
  ).toBeFocused();
  await expect(review).toContainText("statistics-signing");
  await expect(review).not.toContainText("unsaved XY");
  await review.screenshot({ path: info.outputPath("upgrade-review-zh.png") });
  await page.keyboard.press("Tab");
  await expect(review.getByRole("button", { name: "升级插件" })).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(review).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(upgrade).toBeFocused();
  expect(await intents()).toEqual([]);
  await expect.poll(warns).toBe(true);
  await upgrade.press("Enter");
  await review.getByRole("button", { name: "升级插件" }).press("Enter");
  await expect(
    details.getByText(t("plugins.market.installedArchive")),
  ).toBeVisible();
  await expect.poll(warns).toBe(false);
  expect(await intents()).toEqual([
    expect.objectContaining({ kind: "marketInstall" }),
  ]);
  await details
    .getByRole("button", { name: t("plugins.market.manageInstalled") })
    .click();
  await expect(input).toHaveValue("");
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(({ actionId }) =>
        actionId.startsWith("swb.reference.statistics."),
      ),
    ),
  ).toEqual([]);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page
    .getByRole("tab", { name: t("plugins.installed"), exact: true })
    .click();
  await expect(card).toContainText(version);
});

test("statistics drafts survive a cancelled or failed local replacement", async ({
  page,
}, info) => {
  const { t, card, input, intents, warns } = await openStatisticsUpgrade(
    page,
    "en",
  );
  const install = page.getByRole("button", {
    name: "Install plugin",
    exact: true,
  });
  await install.click();
  const picker = page.getByRole("dialog", { name: "Install plugin" });
  const choose = picker.getByRole("button", { name: "Choose plugin file" });
  await choose.click();
  const submit = picker.getByRole("button", { name: "Install plugin" });
  await expect(submit).toBeEnabled();
  await submit.press("Enter");
  const review = page.getByRole("dialog", { name: "Continue installation" });
  await expect(review).toBeVisible({ timeout: 2200 });
  await expect(review).toContainText("statistics.zip");
  await expect(review).toContainText(t("plugins.xy.title"));
  await review.screenshot({ path: info.outputPath("upgrade-local-en.png") });
  await page.keyboard.press("Escape");
  await expect(submit).toBeFocused();
  expect(await intents()).toEqual([]);
  await page.evaluate(() => {
    window.workbenchFixture.pluginInstallFailure = true;
  });
  await submit.press("Enter");
  await review.getByRole("button", { name: "Continue installation" }).click();
  await expect(picker.getByRole("alert")).toBeVisible();
  await expect.poll(warns).toBe(true);
  await page.keyboard.press("Escape");
  await card.click();
  await expect(input).toHaveValue("unsaved XY");
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    window.workbenchFixture.pluginInstallFailure = false;
  });
  await install.click();
  await choose.click();
  await submit.click();
  await review.getByRole("button", { name: "Continue installation" }).click();
  await expect.poll(warns).toBe(false);
  await expect(page.getByRole("dialog")).toContainText("0.2.0");
  expect(await intents()).toHaveLength(2);
});

test("statistics drafts protect edited window options and expire a pending local review", async ({
  page,
}) => {
  const { card, input, t, intents, warns } = await openStatisticsUpgrade(
    page,
    "en",
  );
  await card.click();
  await input.fill("");
  await expect.poll(warns).toBe(false);
  await page
    .locator("summary")
    .filter({ hasText: t("plugins.windows.title") })
    .click();
  await page
    .getByRole("textbox", { name: t("plugins.windows.step") })
    .fill("7");
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: "Install plugin", exact: true })
    .click();
  const picker = page.getByRole("dialog", { name: "Install plugin" });
  await picker.getByRole("button", { name: "Choose plugin file" }).click();
  const submit = picker.getByRole("button", { name: "Install plugin" });
  await submit.click();
  const review = page.getByRole("dialog", { name: "Continue installation" });
  await expect(review).toContainText(t("plugins.windows.title"));
  await expect(review).not.toContainText(t("plugins.xy.title"));
  await page.evaluate(() => window.workbenchFixture.revokePluginExternally());
  await expect(review).toBeHidden();
  await expect(submit).toBeDisabled();
  await expect(picker).toContainText(t("plugins.installListChanged"));
  expect(await intents()).toEqual([]);
  await expect.poll(warns).toBe(true);
});

test("runtime refresh failure hides stale tools and retry restores the draft", async ({
  page,
}, info) => {
  const { id, archiveSha256 } = await seedStatistics(page);
  await page.goto("./#/plugins");
  const card = page.getByRole("button", {
    name: /Sample Window Statistics and XY Alignment/,
  });
  await expect(card).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.hostQueries.filter(
        (key) => key === "node.packages.runtime",
      ),
    ),
  ).toEqual([]);
  await card.click();
  const dialog = page.getByRole("dialog");
  const input = dialog.getByRole("textbox", { name: "Analysis input (JSON)" });
  await input.fill("unfinished");
  await page.evaluate(() =>
    window.workbenchFixture.setExtensionQueryReply("node.packages.runtime", {
      error: {
        code: "HOST_BUSY",
        message: "private diagnostic",
        retryable: true,
      },
    }),
  );
  await dialog.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Refresh details" }).click();
  const retry = dialog.getByRole("button", { name: "Retry", exact: true });
  await expect(retry).toBeEnabled();
  await expect(dialog.getByRole("alert")).toHaveText(
    "Couldn’t read the plugin’s runtime status. Retry to restore its tools.",
  );
  await dialog.screenshot({ path: info.outputPath("runtime-error.png") });
  await expect(input).toHaveCount(0, { timeout: 1600 });
  await expect(page.locator("body")).not.toContainText("private diagnostic");
  await page.evaluate(
    (value) =>
      window.workbenchFixture.setExtensionQueryReply("node.packages.runtime", {
        kind: "node_package_runtime",
        value,
      }),
    {
      id,
      archiveSha256,
      phase: "active",
      generation: "2",
    } satisfies NodePackageRuntimeStatus,
  );
  await retry.press("Enter");
  await expect(input).toHaveValue("unfinished");
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("plugin activation keyboard keeps a reachable action after stopping and restarting", async ({
  page,
}, info) => {
  await seedStatistics(page);
  await page.goto("./#/plugins");
  await page
    .getByRole("button", { name: /Sample Window Statistics and XY Alignment/ })
    .press("Enter");
  const dialog = page.getByRole("dialog");
  const more = dialog.getByRole("button", { name: "More actions" });
  await more.press("Enter");
  await page
    .getByRole("menuitem", { name: "Disable", exact: true })
    .press("Enter");
  const enable = dialog.getByRole("button", { name: "Enable", exact: true });
  await expect(enable).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("runtime-disabled.png") });
  await expect(enable).toBeFocused({ timeout: 1800 });
  await enable.press("Enter");
  await expect(enable).toHaveCount(0);
  await expect(more).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.pluginIntents.map((i) => i.kind),
    ),
  ).toEqual(["setEnabled", "setEnabled"]);
});

test("transitional runtime polls status alone, stops on completion and never starts a tool", async ({
  page,
}, info) => {
  await page.clock.install();
  await page.setViewportSize({ width: 390, height: 582 });
  const { archiveSha256, id } = await seedStatistics(page, "zh");
  await page.goto("./#/plugins");
  const update = (phase: NodePackageRuntimeStatus["phase"]) =>
    page.evaluate(
      (value) =>
        window.workbenchFixture.setExtensionQueryReply(
          "node.packages.runtime",
          { kind: "node_package_runtime", value },
        ),
      {
        id,
        archiveSha256,
        phase,
        generation: "2",
      } satisfies NodePackageRuntimeStatus,
    );
  const reads = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.hostQueries.filter(
          (action) => action === "node.packages.detailsRead",
        ).length,
    );
  await update("starting");
  await page
    .getByRole("button", { name: /Sample Window Statistics and XY Alignment/ })
    .click();
  const dialog = page.getByRole("dialog");
  const t = createTranslator(getLocale("zh").messages);
  const input = dialog.getByRole("textbox", { name: t("plugins.xy.input") });
  await expect(dialog.getByText(t("plugins.starting"))).toBeVisible();
  await expect(input).toHaveCount(0);
  const initial = await reads();
  expect(initial).toBeGreaterThan(0);
  await update("active");
  await expect(
    dialog.getByText(t("plugins.running"), { exact: true }),
  ).toBeVisible();
  await expect(input).toBeVisible();
  expect(await reads()).toBe(initial);
  await update("stopping");
  const more = dialog.getByRole("button", { name: t("plugins.moreActions") });
  await more.click();
  await page
    .getByRole("menuitem", { name: t("plugins.refreshDetails") })
    .click();
  await expect(dialog.getByText(t("plugins.stopping"))).toBeVisible();
  await expect(input).toHaveCount(0);
  const refreshed = await reads();
  expect(refreshed).toBeGreaterThan(initial);
  await more.click();
  await expect(
    page.getByRole("menuitem", { name: t("plugins.disable"), exact: true }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await update("inactive");
  await expect(
    dialog.getByText(t("plugins.inactive"), { exact: true }),
  ).toBeVisible();
  expect(await reads()).toBe(refreshed);
  const count = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.hostQueries.filter(
          (key) => key === "node.packages.runtime",
        ).length,
    );
  const settled = await count();
  await page.clock.runFor(2400);
  expect(await count()).toBe(settled);
  await dialog.screenshot({ path: info.outputPath("runtime-idle-zh.png") });
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("a delayed plugin activation does not steal moved focus or repeat a request", async ({
  page,
}, info) => {
  await seedStatistics(page);
  await page.goto("./#/plugins");
  await page
    .getByRole("button", { name: /Sample Window Statistics and XY Alignment/ })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Disable", exact: true }).click();
  const enable = dialog.getByRole("button", { name: "Enable", exact: true });
  await expect(enable).toBeEnabled();
  await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    fixture.beforePluginList = () =>
      new Promise<void>((resolve) => {
        delete fixture.beforePluginList;
        fixture.resumePluginList = resolve;
      });
  });
  await enable.focus();
  await page.keyboard.down("Enter");
  await page.waitForFunction(() => !!window.workbenchFixture.resumePluginList);
  await expect(dialog.getByRole("status")).toHaveText("Enabling…");
  await expect(enable).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "More actions" }),
  ).toBeDisabled();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  await close.focus();
  await dialog.screenshot({ path: info.outputPath("runtime-wait.png") });
  await page.evaluate(() => window.workbenchFixture.resumePluginList?.());
  await expect(dialog.getByText("Running", { exact: true })).toBeVisible();
  await expect(close).toBeFocused();
  const actions = await page.evaluate(
    () => window.workbenchFixture.pluginIntents,
  );
  expect(actions).toEqual([
    expect.objectContaining({
      kind: "setEnabled",
      params: expect.objectContaining({ enabled: false }),
    }),
    expect.objectContaining({
      kind: "setEnabled",
      params: expect.objectContaining({ enabled: true }),
    }),
  ]);
});

test("inactive runtime distinguishes enabled from running", async ({
  page,
}, info) => {
  const { id } = await seedStatistics(page);
  await page.setViewportSize({ width: 386, height: 560 });
  await page.goto("./#/plugins");
  await page.evaluate(
    (value) =>
      window.workbenchFixture.setExtensionQueryReply("node.packages.runtime", {
        kind: "node_package_runtime",
        value,
      }),
    {
      id,
      phase: "inactive",
      generation: "0",
    } satisfies NodePackageRuntimeStatus,
  );
  await page
    .getByRole("button", {
      name: /Sample Window Statistics and XY Alignment.*Enabled/,
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "More actions" }),
  ).toBeEnabled();
  await dialog.screenshot({ path: info.outputPath("runtime-idle.png") });
  await expect(dialog.getByText("Not running", { exact: true })).toBeVisible({
    timeout: 1800,
  });
  await expect(
    dialog.getByRole("textbox", { name: "Analysis input (JSON)" }),
  ).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Restart plugin" }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.pluginIntents),
  ).toEqual([]);
});

test("hidden statistics drafts warn before leaving and are cleared on uninstall", async ({
  page,
}) => {
  await seedStatistics(page);
  await page.goto("./#/plugins");
  const card = page.getByRole("button", {
    name: /Sample Window Statistics and XY Alignment.*Enabled/,
  });
  await card.click();
  const input = page.getByRole("textbox", { name: "Analysis input (JSON)" });
  await input.fill("unfinished");
  await page.keyboard.press("Escape");
  const warns = () =>
    page.evaluate(
      () =>
        !window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    );
  await page.locator('a[href="#/"]').click();
  await expect(card).toBeHidden();
  await expect.poll(warns).toBe(true);
  await page.locator('a[href="#/plugins"]').click();
  await card.click();
  await expect(input).toHaveValue("unfinished");
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Uninstall" }).click();
  const uninstall = page.getByRole("dialog", { name: "Uninstall" });
  await expect(uninstall).toContainText(
    "Uninstalling clears unsaved input in Cross-source XY.",
  );
  await uninstall.getByRole("button", { name: "Uninstall" }).press("Enter");
  await expectUninstallClosed(page);
  await expect.poll(warns).toBe(false);
  await page.evaluate(() =>
    window.workbenchFixture.reinstallPluginExternally(),
  );
  await card.click();
  await expect(input).toHaveValue("");
});

for (const language of ["zh", "en"] as const) {
  test(`offline plugin diagnostics follow the installed archive (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 390, height: 650 });
    const plugin = statisticsPlugin();
    const { manifest, archiveSha256, verifiedSource } = plugin.installation;
    await seedWorkbenchFixture(page, {
      language,
      plugin: { ...plugin, source: { ...source, ...verifiedSource } },
    });
    await page.goto("./#/plugins");
    const card = page.getByRole("button", {
      name: /Sample Window Statistics and XY Alignment/,
    });
    await expect(card).toBeVisible();
    const t = createTranslator(getLocale(language).messages);
    const code = "NODE_RUNTIME_INTEGRITY_FAILED";
    const openFailed = async (digest: string) => {
      const value = {
        id: manifest.id,
        archiveSha256: digest,
        generation: "1",
        phase: "failed",
        error: { code, message: "private runtime path", retryable: false },
      } satisfies NodePackageRuntimeStatus;
      await page.evaluate(
        (value) =>
          window.workbenchFixture.setExtensionQueryReply(
            "node.packages.runtime",
            { kind: "node_package_runtime", value },
          ),
        value,
      );
      await card.click();
    };
    const details = page.getByRole("dialog");
    const retry = details.getByRole("button", {
      name: t("plugins.retryActivation"),
    });
    await openFailed(archiveSha256);
    const notice = details.getByRole("status").filter({ hasText: code });
    await expect(notice).toContainText(t("plugins.runtimeIntegrityFailed"));
    await expect(retry).toBeEnabled();
    await expect(page.locator("body")).not.toContainText(
      "private runtime path",
    );
    expect(
      await notice.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
    await details.screenshot({
      path: info.outputPath(`node-recovery-${language}.png`),
    });
    await page.keyboard.press("Escape");
    await expect(details).toHaveCount(0);
    await openFailed("a".repeat(64));
    await expect(
      details.getByRole("button", { name: t("plugins.moreActions") }),
    ).toBeEnabled();
    await expect(details).not.toContainText(code);
    await expect(details).toContainText(t("plugins.runtimeUnknown"));
    await expect(retry).toHaveCount(0);
    expect(
      await page.evaluate(() => window.workbenchFixture.pluginIntents),
    ).toEqual([]);
  });
}

test("statistics drafts survive details closure and explicit runtime recovery", async ({
  page,
}) => {
  const { id, archiveSha256, action } = await seedStatistics(page);
  await page.goto("./#/plugins");
  const t = createTranslator(getLocale("en").messages);
  const card = page.getByRole("button", {
    name: /Sample Window Statistics and XY Alignment.*Enabled/,
  });
  await card.click();
  const dialog = page.getByRole("dialog");
  const panels = ["xy", "windows", "spectrum"] as const;
  const drafts = { xy: "", windows: "", spectrum: "" };
  const length = dialog.getByRole("textbox", {
    name: t("plugins.windows.length"),
  });
  const step = dialog.getByRole("textbox", { name: t("plugins.windows.step") });
  async function checkDrafts(initialize = false) {
    for (const key of panels) {
      const name = t(`plugins.${key}.title`);
      const panel = dialog.getByRole("region", { name, exact: true });
      if (key !== "xy") {
        const summary = dialog.locator("summary").filter({ hasText: name });
        await expect(summary).toBeVisible();
        if (!(await panel.isVisible())) await summary.press("Enter");
      }
      const input = panel.getByRole("textbox", {
        name: t(`plugins.${key}.input`),
      });
      if (initialize) {
        await panel
          .getByRole("button", { name: t(`plugins.${key}.example`) })
          .click();
        const example = await input.inputValue();
        drafts[key] =
          key === "xy"
            ? example.replace('"sine"', '"sensor-x"')
            : example.replace('"V"', key === "windows" ? '"mV"' : '"A"');
        expect(drafts[key]).not.toBe(example);
        await input.fill(drafts[key]);
      }
      await expect(input).toHaveValue(drafts[key]);
    }
    if (initialize) {
      await length.fill("4");
      await step.fill("2");
    }
    await expect(length).toHaveValue("4");
    await expect(step).toHaveValue("2");
  }
  await checkDrafts(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await card.click();
  await checkDrafts();

  const report = alignXY(JSON.parse(drafts.xy), new AbortController().signal);
  await page.evaluate(
    (file) => window.workbenchFixture.setFramingResult(file),
    xyReportFile(report),
  );
  await dialog.getByRole("button", { name: t("plugins.xy.run") }).click();
  const result = dialog.getByRole("region", { name: t("plugins.xy.result") });
  await expect(result).toBeVisible();
  const privateMessage = "private-runtime-path-sentinel";
  const runtime = (
    status: Pick<
      NodePackageRuntimeStatus,
      "id" | "archiveSha256" | "phase" | "generation"
    > & {
      error?: {
        code: "NODE_RUNTIME_MISSING";
        message: string;
        retryable: false;
      };
    },
  ) =>
    page.evaluate(
      (value) =>
        window.workbenchFixture.setExtensionQueryReply(
          "node.packages.runtime",
          {
            kind: "node_package_runtime",
            value,
          },
        ),
      status,
    );
  await runtime({
    id,
    archiveSha256,
    phase: "failed",
    generation: "1",
    error: {
      code: "NODE_RUNTIME_MISSING",
      message: privateMessage,
      retryable: false,
    },
  });
  await dialog.getByRole("button", { name: t("plugins.moreActions") }).click();
  await page
    .getByRole("menuitem", { name: t("plugins.refreshDetails") })
    .click();
  const restart = dialog.getByRole("button", {
    name: t("plugins.retryActivation"),
  });
  await expect(restart).toBeEnabled();
  await expect(dialog.getByText(t("plugins.runtimeMissing"))).toBeVisible();
  await expect(page.locator("body")).not.toContainText(privateMessage);
  await expect(result).toHaveCount(0);
  const intents = () =>
    page.evaluate(() => window.workbenchFixture.pluginIntents);
  expect(await intents()).toEqual([]);
  await runtime({ id, archiveSha256, phase: "active", generation: "2" });
  await restart.press("Enter");
  await expect(restart).toHaveCount(0);
  await checkDrafts();
  await expect(result).toHaveCount(0);
  await expect(dialog.getByText(t("plugins.runtimeMissing"))).toHaveCount(0);
  expect(await intents()).toEqual([
    {
      kind: "setEnabled",
      expectedRevision: "1",
      params: { id, archiveSha256, enabled: true },
    },
  ]);
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.invocations
          .filter((call) => call.actionId.startsWith(id + "."))
          .map((call) => call.actionId),
      id,
    ),
  ).toEqual([action.actionId]);
});

async function rejectLongGrid(field: Locator, run: Locator) {
  const sample = await field.inputValue();
  const tooLong = sample.padEnd(524288, " ") + "!";
  await field.fill(tooLong);
  expect((await field.inputValue()).length).toBe(tooLong.length);
  await expect(field).toHaveAccessibleDescription(/524288/);
  await expect(run).toBeDisabled();
  await field.fill("[]");
  await run.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).not.toHaveAccessibleDescription(/524288/);
  await field.fill(sample);
  await expect(run).toBeEnabled();
}

test("professional XY preserves small changes above a large offset and rejects a report for another source", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 460, height: 730 });
  await seedStatistics(page, "zh", statisticsPlugin(), "dark");
  await page.goto("./#/plugins");
  await page
    .getByRole("button", { name: /Sample Window Statistics and XY Alignment/ })
    .click();
  const t = createTranslator(getLocale("zh").messages);
  const panel = page.getByRole("region", {
    name: t("plugins.xy.title"),
    exact: true,
  });
  const input = panel.getByRole("textbox", { name: t("plugins.xy.input") });
  const series = (sourceId: string, samples: string[]) => ({
    sourceId,
    clockId: "shared",
    samples: samples.map((value, index) => ({
      monoNs: String(index + 1),
      value,
    })),
  });
  const request = {
    x: series("encoder", [
      "100000000000000000",
      "100000000000000016",
      "100000000000000032",
    ]),
    y: series("voltage", ["1", "2", "3"]),
    method: "exact",
    maxGapNs: "2",
  };
  const report = alignXY(request, new AbortController().signal);
  const run = panel.getByRole("button", { name: t("plugins.xy.run") });
  const result = panel.getByRole("region", { name: t("plugins.xy.result") });
  await input.fill(JSON.stringify(request));
  await page.evaluate(
    (file) => window.workbenchFixture.setFramingResult(file),
    xyReportFile(report),
  );
  await run.click();
  const plot = result.getByRole("img");
  await expect(plot.locator("circle").nth(1)).toHaveAttribute("cx", "185");
  const extent = await result
    .locator("figcaption > div")
    .first()
    .locator("span")
    .last()
    .innerText();
  expect(extent.split(" – ").map(Number)).toEqual([1e17, 1e17 + 32]);
  await result.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: info.outputPath("xy-exact-zh.png") });
  await auditAccessibility(page, info, "xy-exact-zh");
  await page.evaluate(
    (file) => window.workbenchFixture.setFramingResult(file),
    xyReportFile({ ...report, x: { ...report.x, sourceId: "different" } }),
  );
  await run.click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: t("plugins.xy.failed") }),
  ).toBeVisible();
  await expect(result).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("professional XY displays the verified result and inspects calibrated sample origins", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1240, height: 840 });
  const stats = exampleManifest("statistics");
  const action = stats.contributes.actions.find(
    ({ actionId }) => actionId === "swb.reference.statistics.alignXY",
  );
  if (!action) throw new Error("Missing professional XY action");
  const verifiedSource = {
    source: source.source,
    keyId: source.keyId,
    publicKeySha256,
  };
  await seedWorkbenchFixture(page, {
    language: "en",
    theme: "light",
    sidebarCollapsed: true,
    plugin: {
      ...terminalPlugin(),
      initiallyInstalled: true,
      installation: {
        manifest: stats,
        archiveSha256,
        enabled: true,
        verifiedSource,
        executionTrust: {
          archiveSha256,
          permissions: stats.permissions,
          verifiedSource,
        },
      },
    },
    framing: {
      action,
      page: xyReportFile(null),
      dependencies: [
        { id: stats.id, version: stats.version, digest: archiveSha256 },
      ],
    },
  });
  await page.goto("./#/plugins");
  await page
    .getByRole("button", {
      name: /Sample Window Statistics and XY Alignment.*Enabled/,
    })
    .click();
  const panel = page.getByRole("region", { name: "Cross-source XY" });
  const input = panel.getByRole("textbox", { name: "Analysis input (JSON)" });
  await panel.getByRole("button", { name: "Load Lissajous example" }).click();
  const example: unknown = JSON.parse(await input.inputValue());
  const report = alignXY(example, new AbortController().signal);
  await page.evaluate(
    (result) => window.workbenchFixture.setFramingResult(result),
    xyReportFile(report),
  );
  await panel.getByRole("button", { name: "Align channels" }).click();
  const result = panel.getByRole("region", { name: "Alignment result" });
  await expect(
    result.getByText("33 paired points out of 33 X samples"),
  ).toBeVisible();
  await expect(result.getByText("32000 / 32032")).toBeVisible();
  const sample = result.getByRole("spinbutton", { name: "X sample number" });
  await sample.focus();
  await sample.press("ArrowUp");
  await expect(result.getByText("Interpolated", { exact: true })).toBeVisible();
  await expect(result.getByText(/X #2.*51000 ns/)).toBeVisible();
  await expect(result.getByText(/Y #1.*20000 ns/)).toBeVisible();
  await expect(result.getByText(/Y #2.*22002 ns/)).toBeVisible();
  await expect(result.getByText(/32032000\/64064000/)).toBeVisible();
  const trace = result.locator("[data-xy-trace]");
  const style = result.getByLabel("Plot style", { exact: true });
  const connected = style.getByRole("radio", {
    name: "Connected",
    exact: true,
  });
  const scatter = style.getByRole("radio", { name: "Scatter", exact: true });
  await expect(style).toHaveClass(/\bui-segmented-control\b/);
  await expect(connected).toBeChecked();
  await expect(trace).toHaveCount(1);
  await connected.focus();
  await page.keyboard.down("Enter");
  await page.keyboard.press("ArrowRight");
  await expect(scatter).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(connected).toBeChecked();
  await expect(trace).toHaveCount(1);
  await scatter.press("Space");
  await expect(trace).toHaveCount(0);
  await scatter.click();
  await expect(scatter).toBeChecked();
  await connected.click();
  await expect(trace).toHaveCount(1);
  const plot = result.getByRole("figure");
  await expectAnalysisLayout(result, plot, sample, true);
  await result.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await expect(plot.locator("figcaption")).toBeInViewport({ ratio: 1 });
  await result.screenshot({ path: testInfo.outputPath("professional-xy.png") });
  await page.setViewportSize({ width: 400, height: 690 });
  await expectAnalysisLayout(result, plot, sample, false);
  await result.evaluate((element) =>
    element.scrollIntoView({ block: "start" }),
  );
  await expect(sample).toBeInViewport({ ratio: 1 });
  await page.screenshot({
    path: testInfo.outputPath("professional-xy-narrow.png"),
    animations: "disabled",
  });

  // Sample 9 is the unique positive X maximum in the example.
  const peak = plot.locator("circle").nth(8);
  await checkChartSelection(peak, () => expect(sample).toHaveValue("2"));
  await expect(sample).toHaveValue("9");
  await expect(result.getByText(/X #9.*58000 ns/)).toBeVisible();

  // 首尾样本的坐标相同，时间不同。重选当前点时保留末帧的来源。
  await sample.fill("33");
  await expect(result.getByText(/X #33.*82000 ns/)).toBeVisible();
  await plot.locator("circle").last().click();
  await expect(sample).toHaveValue("33");
  await expect(result.getByText(/X #33.*82000 ns/)).toBeVisible();
  await expect(result.getByText(/2 samples share this point/)).toBeVisible();
  await sample.fill("");
  await expect(sample).toHaveValue("");
  await sample.pressSequentially("12");
  await expect(result.getByText(/X #12.*61000 ns/)).toBeVisible();
  await sample.fill("34");
  await sample.press("Enter");
  await expect(sample).toHaveValue("12");
  await auditAccessibility(page, testInfo, "xy-interpolated");
  const corrupt = { ...xyReportFile(report), fingerprint: "0".repeat(64) };
  await page.evaluate(
    (value) => window.workbenchFixture.setFramingResult(value),
    corrupt,
  );
  await panel.getByRole("button", { name: "Align channels" }).click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: "Couldn’t read a verified report" }),
  ).toBeVisible();
  await expect(result).toHaveCount(0);
  const oversized = "{}".padEnd(49152, " ") + "!";
  await input.fill(oversized);
  expect(await input.inputValue()).toBe(oversized);
  await expect(input).toHaveAccessibleDescription(/49152 characters/);
  await expect(
    panel.getByRole("button", { name: "Align channels" }),
  ).toBeDisabled();
  await input.fill("[]");
  await panel.getByRole("button", { name: "Align channels" }).click();
  await expect(panel.getByRole("alert")).toContainText(
    "Enter a valid JSON object",
  );
  await expect(input).toBeFocused();
  const calls = await page.evaluate(() =>
    window.workbenchFixture.invocations.filter(
      ({ actionId }) => actionId === "swb.reference.statistics.alignXY",
    ),
  );
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({
    target: { kind: "host", id: xyFileRef.hostId },
    params: example,
  });
});

for (const { language, theme } of [
  { language: "en", theme: "light" },
  { language: "zh", theme: "dark" },
] as const) {
  test(`professional spectrum shows window peaks, missing waterfall rows and histogram counts (${language})`, async ({
    page,
  }, testInfo) => {
    const t = createTranslator(getLocale(language).messages);
    await page.setViewportSize({ width: 1240, height: 840 });
    const plugin = statisticsPlugin();
    const { manifest, archiveSha256 } = plugin.installation;
    const action = manifest.contributes.actions.find(
      ({ actionId }) => actionId === "swb.reference.statistics.spectrum",
    );
    if (!action) throw new Error("Missing spectrum action");
    const reference = {
      kind: "plugin_result",
      id: "spectrum-result",
      hostId: "workbench-gui-host",
    };
    function reportFile(value: unknown) {
      const bytes = Buffer.from(JSON.stringify(value));
      return {
        fileRef: reference,
        offset: "0",
        nextOffset: String(bytes.length),
        totalBytes: String(bytes.length),
        bytesBase64: bytes.toString("base64"),
        atEnd: true,
        fingerprint: createHash("sha256").update(bytes).digest("hex"),
      };
    }
    await seedWorkbenchFixture(page, {
      language,
      theme,
      sidebarCollapsed: true,
      plugin,
      framing: {
        action,
        page: reportFile(null),
        dependencies: [
          { id: manifest.id, version: manifest.version, digest: archiveSha256 },
        ],
      },
    });
    await page.goto("./#/plugins");
    await page
      .getByRole("button", {
        name: /Sample Window Statistics and XY Alignment/,
      })
      .click();
    await page.getByText(t("plugins.spectrum.title"), { exact: true }).click();
    const panel = page.getByRole("region", {
      name: t("plugins.spectrum.title"),
    });
    await panel
      .getByRole("button", { name: t("plugins.spectrum.example") })
      .click();
    const draft = panel.getByRole("textbox", {
      name: t("plugins.spectrum.input"),
    });
    await rejectLongGrid(
      draft,
      panel.getByRole("button", { name: t("plugins.spectrum.run") }),
    );
    const clock = "recorder-" + "0123456789".repeat(5);
    await draft.fill(
      (await draft.inputValue()).replace("example-clock", clock),
    );
    const input: unknown = JSON.parse(await draft.inputValue());
    const output = spectrum(input, new AbortController().signal);
    await page.evaluate(
      (file) => window.workbenchFixture.setFramingResult(file),
      reportFile(output),
    );
    await panel
      .getByRole("button", { name: t("plugins.spectrum.run") })
      .click();
    const result = panel.getByRole("region", {
      name: t("plugins.spectrum.result"),
    });
    await expect(result.getByRole("status")).toContainText("1,000 Hz");
    await expect(result.getByRole("status")).toContainText("16/24");
    await expect(
      result.getByRole("img", { name: t("plugins.spectrum.waterfallImage") }),
    ).toBeVisible();
    await expect(
      result.getByRole("img", { name: t("plugins.spectrum.spectrumImage") }),
    ).toBeVisible();
    await expect(
      result.getByText("250 Hz · 6.021 dB", { exact: true }),
    ).toBeVisible();
    const waterfall = result.getByRole("region", {
      name: t("plugins.spectrum.waterfall"),
    });
    const histogram = result.getByRole("region", {
      name: t("plugins.spectrum.histogram"),
    });
    await expectAnalysisLayout(result, waterfall, histogram, true);
    await expect(result.getByRole("status")).toContainText(clock);
    await expect(
      histogram.getByRole("row", { name: /0–1/ }).getByRole("cell"),
    ).toHaveText("4");
    const frequency = result.getByRole("combobox", {
      name: t("plugins.spectrum.selectBin"),
    });
    await expect(frequency).toHaveText(t("plugins.spectrum.noBin"));
    await frequency.click();
    await page.getByRole("option", { name: "125 Hz", exact: true }).click();
    await expect(frequency).toHaveText("125 Hz");
    await frequency.click();
    await page.getByRole("option", { name: "250 Hz", exact: true }).click();
    const cursor = waterfall.getByRole("slider", {
      name: t("plugins.spectrum.cursor"),
    });
    await cursor.focus();
    await cursor.press("ArrowRight");
    await expect(cursor).toHaveValue("2");
    await expect(cursor).toHaveAttribute(
      "aria-valuetext",
      /8000000–16000000 ns.*250 Hz · —/,
    );
    await expect(frequency).toHaveText("250 Hz");
    await cursor.press("End");
    await expect(cursor).toHaveValue("3");
    await expect(cursor).toBeFocused();
    await expect(cursor).toHaveAttribute(
      "aria-valuetext",
      /16000000–24000000 ns.*250 Hz · —/,
    );
    await expect(
      waterfall.getByRole("img", { name: t("plugins.spectrum.spectrumImage") }),
    ).toHaveCount(0);
    await cursor.press("Home");
    await expect(cursor).toHaveValue("1");
    await expect(frequency).toHaveText("250 Hz");
    await expect(cursor).toHaveAttribute(
      "aria-valuetext",
      /250 Hz · 6\.021 dB/,
    );
    const figure = waterfall.getByRole("figure");
    await figure.evaluate((element) =>
      element.scrollIntoView({ block: "center" }),
    );
    await figure.screenshot({
      path: testInfo.outputPath("tracked-spectrum.png"),
    });
    await frequency.scrollIntoViewIfNeeded();
    await frequency.press("Enter");
    await page
      .getByRole("option", { name: t("plugins.spectrum.noBin"), exact: true })
      .click();
    await expect(frequency).toHaveText(t("plugins.spectrum.noBin"));
    await expect(
      result.getByText("250 Hz · 6.021 dB", { exact: true }),
    ).toBeVisible();

    const windowChoice = result.getByRole("combobox", {
      name: t("plugins.spectrum.selectWindow"),
    });
    await windowChoice.click();
    await page
      .getByRole("option", { name: "8000000–16000000 ns", exact: true })
      .click();
    await expect(
      result.getByText("500 Hz · 12.041 dB", { exact: true }),
    ).toBeVisible();
    await result.screenshot({
      path: testInfo.outputPath("professional-spectrum.png"),
    });
    await page.setViewportSize({ width: 400, height: 690 });
    await expectAnalysisLayout(result, waterfall, histogram, false);
    await result.evaluate((element) =>
      element.scrollIntoView({ block: "start" }),
    );
    await page.screenshot({
      path: testInfo.outputPath("professional-spectrum-narrow.png"),
      animations: "disabled",
    });
    await histogram.evaluate((element) =>
      element.scrollIntoView({ block: "start" }),
    );
    await page.screenshot({
      path: testInfo.outputPath("professional-histogram-narrow.png"),
      animations: "disabled",
    });
    const image = waterfall.getByRole("img", {
      name: t("plugins.spectrum.waterfallImage"),
    });
    const position = { x: 10, y: 10 };
    await checkChartSelection(
      image,
      () => expect(windowChoice).toHaveText("8000000–16000000 ns"),
      position,
    );
    await expect(windowChoice).toHaveText("0–8000000 ns");
    await expect(
      result.getByText("250 Hz · 6.021 dB", { exact: true }),
    ).toBeVisible();
    await windowChoice.click();
    await page
      .getByRole("option", { name: "16000000–24000000 ns", exact: true })
      .click();
    await expect(
      result.getByText(
        t("plugins.spectrum.windowStatus", {
          state: t("plugins.spectrum.status.empty"),
          from: "17",
          to: "25",
          missing: 8,
        }),
        { exact: true },
      ),
    ).toBeVisible();
    await expect(
      result.getByRole("img", { name: t("plugins.spectrum.spectrumImage") }),
    ).toHaveCount(0);

    const calls = await page.evaluate(() =>
      window.workbenchFixture.invocations.filter(
        ({ actionId }) => actionId === "swb.reference.statistics.spectrum",
      ),
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      target: { kind: "host", id: reference.hostId },
      params: input,
    });
  });
}

for (const presentation of [
  { language: "zh", theme: "dark" },
  { language: "en", theme: "light" },
] as const) {
  test(`professional window statistics preserves form and report order (${presentation.language})`, async ({
    page,
  }, testInfo) => {
    await verifyWindowStatistics(page, testInfo, presentation);
  });
}

async function verifyWindowStatistics(
  page: Page,
  testInfo: TestInfo,
  { language, theme }: { language: "zh" | "en"; theme: "dark" | "light" },
) {
  const t = createTranslator(getLocale(language).messages);
  await page.setViewportSize({ width: 400, height: 640 });
  const plugin = statisticsPlugin();
  const { manifest, archiveSha256 } = plugin.installation;
  const action = manifest.contributes.actions.find(
    ({ actionId }) => actionId === "swb.reference.statistics.windows",
  );
  if (!action) throw new Error("Missing statistical windows action");
  const fileRef = {
    kind: "plugin_result",
    id: "windows-result",
    hostId: "workbench-gui-host",
  };
  const file = (value: unknown) => {
    const bytes = Buffer.from(JSON.stringify(value));
    return {
      fileRef,
      offset: "0",
      nextOffset: String(bytes.length),
      totalBytes: String(bytes.length),
      bytesBase64: bytes.toString("base64"),
      atEnd: true,
      fingerprint: createHash("sha256").update(bytes).digest("hex"),
    };
  };
  await seedWorkbenchFixture(page, {
    language,
    theme,
    sidebarCollapsed: true,
    plugin,
    framing: {
      action,
      page: file(null),
      dependencies: [
        { id: manifest.id, version: manifest.version, digest: archiveSha256 },
      ],
    },
  });
  await page.goto("./#/plugins");
  await page
    .getByRole("button", { name: /Sample Window Statistics and XY Alignment/ })
    .click();
  await page.getByText(t("plugins.windows.title"), { exact: true }).click();
  const panel = page.getByRole("region", { name: t("plugins.windows.title") });
  const settings = panel.getByRole("group", {
    name: t("plugins.windows.settings"),
  });
  const sampleGrid = panel.getByRole("textbox", {
    name: t("plugins.windows.input"),
  });
  const run = panel.getByRole("button", { name: t("plugins.windows.run") });
  const result = panel.getByRole("region", {
    name: t("plugins.windows.result"),
  });
  const example = panel.getByRole("button", {
    name: t("plugins.windows.example"),
  });
  const mode = settings.getByRole("combobox", {
    name: t("plugins.windows.kind"),
  });
  const length = settings.getByRole("textbox", {
    name: t("plugins.windows.length"),
  });
  const step = settings.getByRole("textbox", {
    name: t("plugins.windows.step"),
  });
  await example.click();
  const source = await sampleGrid.inputValue();
  await rejectLongGrid(sampleGrid, run);
  await expectAnalysisLayout(panel, sampleGrid, settings, false);
  await expectAnalysisLayout(panel, example, sampleGrid, false);
  await panel.locator("form").screenshot({
    path: testInfo.outputPath("statistics-form-narrow.png"),
  });
  for (const viewport of [
    { width: 400, height: 640 },
    { width: 1240, height: 840 },
  ]) {
    await page.setViewportSize(viewport);
    const [modeBox, lengthBox, stepBox] = await Promise.all([
      mode.boundingBox(),
      length.boundingBox(),
      step.boundingBox(),
    ]);
    if (!modeBox || !lengthBox || !stepBox)
      throw new Error("Missing window settings geometry");
    expect(lengthBox.height).toBe(modeBox.height);
    expect(stepBox.height).toBe(modeBox.height);
    if (viewport.width === 400) {
      expect(stepBox.y).toBeGreaterThan(lengthBox.y + lengthBox.height);
      expect(stepBox.x).toBeCloseTo(lengthBox.x);
    } else {
      expect(lengthBox.y + lengthBox.height).toBeCloseTo(
        stepBox.y + stepBox.height,
      );
    }
  }
  await expectAnalysisLayout(panel, sampleGrid, settings, true);
  await panel.locator("form").screenshot({
    path: testInfo.outputPath("statistics-form-wide.png"),
  });
  await page.setViewportSize({ width: 400, height: 640 });

  const parsed: unknown = JSON.parse(source);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("Expected a sample grid object");
  const input = {
    ...parsed,
    window: { kind: "count", length: "2", step: "1" },
  };
  const countReport = summarize(input, new AbortController().signal);
  await page.evaluate(
    (report) => window.workbenchFixture.setFramingResult(report),
    file(countReport),
  );
  await sampleGrid.focus();
  await sampleGrid.evaluate((element: HTMLTextAreaElement) => {
    element.setSelectionRange(element.value.length, element.value.length);
  });
  await page.keyboard.press("Enter");
  await expect(sampleGrid).toHaveValue(source + "\n");
  await sampleGrid.fill(source);
  await holdCompositionEnter(page, length);
  await holdCompositionEnter(page, step);
  expect(
    await page.evaluate(() => window.workbenchFixture.lastFramingOperation()),
  ).toBeUndefined();
  await expect(result).toHaveCount(0);
  await step.press("Enter");
  await expect(result.getByRole("status")).toContainText("[5, 9)");
  await expect(result.getByText("1 / 2 · 50%", { exact: true })).toBeVisible();
  const selected = result.getByRole("region", {
    name: t("plugins.windows.selected"),
  });
  const compareToggle = result.getByText(t("plugins.windows.compare"), {
    exact: true,
  });
  await expectAnalysisLayout(result, selected, compareToggle, false);
  await compareToggle.press("Enter");
  const comparison = result.getByRole("table", {
    name: t("plugins.windows.compare"),
  });
  await expect(comparison.getByRole("row")).toHaveCount(5);
  await expect(
    comparison
      .getByRole("row")
      .nth(1)
      .getByRole("cell", { name: "1.25", exact: true })
      .first(),
  ).toBeVisible();
  const compareScroll = result.getByRole("region", {
    name: t("plugins.windows.compare"),
  });
  await compareScroll.focus();
  await compareScroll.press("ArrowRight");
  await expect
    .poll(() => compareScroll.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);
  await expect(comparison.getByRole("row").last()).toContainText(
    t("plugins.windows.tail"),
  );

  await mode.click();
  await page
    .getByRole("option", { name: t("plugins.windows.time"), exact: true })
    .click();
  await expect(result).toHaveCount(0);
  const origin = 18000000000000000000n;
  const time = {
    kind: "time",
    length: "4",
    step: "3",
    clockId: "recorder-" + "0123456789".repeat(5),
    originMonoNs: String(origin),
    periodNs: "10",
  };
  for (const field of [
    "length",
    "step",
    "clockId",
    "originMonoNs",
    "periodNs",
  ] as const) {
    await settings
      .getByRole("textbox", { name: t(`plugins.windows.${field}`) })
      .fill(time[field]);
  }
  const clockId = settings.getByRole("textbox", {
    name: t("plugins.windows.clockId"),
  });
  const originField = settings.getByRole("textbox", {
    name: t("plugins.windows.originMonoNs"),
  });
  for (const [field, extra, original, limit] of [
    [clockId, "X".repeat(65), time.clockId, 64],
    [originField, time.originMonoNs + "9", time.originMonoNs, 20],
  ] as const) {
    await field.fill(extra);
    await run.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue(extra);
    await expect(field).toHaveAttribute("aria-invalid", "true");
    expect(
      await field.evaluate((element: HTMLInputElement) => [
        element.selectionStart,
        element.selectionEnd,
      ]),
    ).toEqual([limit, limit + 1]);
    await field.fill(original);
  }
  await pasteLines(step, "1\n2");
  await run.click();
  await expect(step).toBeFocused();
  await expect(step).toHaveValue("1 2");
  await expect(step).toHaveAccessibleDescription(/18446744073709551615/);
  const message = panel.getByRole("alert");
  await expect(message).toBeVisible();
  const stepBox = await step.boundingBox();
  const errorBox = await message.boundingBox();
  if (!stepBox || !errorBox) throw new Error("Missing window setting error");
  expect(errorBox.y - stepBox.y - stepBox.height).toBeLessThan(12);
  await settings.screenshot({
    path: testInfo.outputPath("statistics-invalid-step.png"),
  });
  await step.fill(time.step);
  const timedInput = { ...input, window: time };
  const timeReport = summarize(timedInput, new AbortController().signal);
  await page.evaluate(
    (report) => window.workbenchFixture.setFramingResult(report),
    file(timeReport),
  );
  await run.click();
  await expect(result.getByRole("status")).toContainText(time.clockId);
  await expect(
    selected.getByText("1.25", { exact: true }).first(),
  ).toBeVisible();
  const lists = selected.locator("dl");
  await expect(lists).toHaveCount(2);
  await expectAnalysisLayout(selected, lists.first(), lists.last(), false);
  await page.setViewportSize({ width: 1240, height: 840 });
  await expectAnalysisLayout(selected, lists.first(), lists.last(), true);
  expect(
    await lists
      .last()
      .locator("dt")
      .evaluateAll((labels) => {
        const cells = labels.map((label) => ({
          row: label.getBoundingClientRect().top,
          baseline: label.nextElementSibling?.getBoundingClientRect().bottom,
        }));
        return cells.every((cell, index) => {
          const previous = cells[index - 1];
          return (
            !previous ||
            cell.row !== previous.row ||
            cell.baseline === previous.baseline
          );
        });
      }),
  ).toBe(true);
  await result.screenshot({
    path: testInfo.outputPath("statistics-window-wide.png"),
  });
  await page.setViewportSize({ width: 400, height: 640 });
  const chooser = result.getByRole("combobox", {
    name: t("plugins.windows.selected"),
  });

  async function selectWindow(number: number, from: bigint, to: bigint) {
    await chooser.scrollIntoViewIfNeeded();
    await chooser.click();
    await page
      .getByRole("option", {
        name: t("plugins.windows.windowNumber", { number }),
        exact: true,
      })
      .click();
    await expect(
      selected.getByText(`[${origin + from}, ${origin + to}) ns`, {
        exact: true,
      }),
    ).toBeVisible();
  }

  await selectWindow(2, 3n, 7n);
  await expect(result.getByText(t("plugins.windows.noSlots"))).toBeVisible();
  await expect(result.getByText("0 / 0 · —", { exact: true })).toBeVisible();
  await selectWindow(4, 9n, 13n);
  await expect(result.getByText(t("plugins.windows.noSamples"))).toBeVisible();
  await expect(result.getByText("1 / 1 · 100%", { exact: true })).toBeVisible();
  await selectWindow(14, 39n, 40n);
  await expect(
    result
      .getByRole("region", { name: t("plugins.windows.selected") })
      .getByText(t("plugins.windows.tail"), { exact: true }),
  ).toBeVisible();
  await selected.screenshot({
    path: testInfo.outputPath("statistics-window-narrow.png"),
  });
  await compareToggle.press("Enter");
  await compareScroll.scrollIntoViewIfNeeded();
  const lastWindow = comparison.getByRole("row").last();
  const range = lastWindow.getByRole("cell").first();
  await expect(range).toContainText("[39, 40)");
  await expect(range).toHaveAttribute(
    "title",
    `[${origin + 39n}, ${origin + 40n}) ns`,
  );
  await expect(range).toBeInViewport({ ratio: 0.98 });
  await compareScroll.screenshot({
    path: testInfo.outputPath("windows-time.png"),
  });
  await compareScroll.evaluate((pane) => {
    pane.scrollLeft = pane.scrollWidth;
  });
  await compareScroll.screenshot({
    path: testInfo.outputPath("windows-p99.png"),
  });
  await expect(lastWindow.getByRole("rowheader")).toBeInViewport({
    ratio: 0.98,
  });
  const selectRow = (number: number) =>
    comparison.getByRole("radio", {
      name: t("plugins.windows.windowNumber", { number }),
      exact: true,
    });
  await expect(selectRow(14)).toBeChecked();
  await expect(lastWindow).toHaveAttribute("aria-current", "true");
  const scrollX = await compareScroll.evaluate((pane) => pane.scrollLeft);
  expect(scrollX).toBeGreaterThan(0);
  await selectRow(13).click();
  await expect(chooser).toHaveText(
    t("plugins.windows.windowNumber", { number: 13 }),
  );
  await expect(
    selected.getByText(`[${origin + 36n}, ${origin + 40n}) ns`, {
      exact: true,
    }),
  ).toBeVisible();
  await page.keyboard.press("ArrowUp");
  await expect(selectRow(12)).toBeChecked();
  await expect(selectRow(12)).toBeFocused();
  await expect(chooser).toHaveText(
    t("plugins.windows.windowNumber", { number: 12 }),
  );
  await expect(
    selected.getByText(`[${origin + 33n}, ${origin + 37n}) ns`, {
      exact: true,
    }),
  ).toBeVisible();
  expect(await compareScroll.evaluate((pane) => pane.scrollLeft)).toBe(scrollX);
  await selectWindow(1, 0n, 4n);
  await expect(selectRow(1)).toBeChecked();
  await compareScroll.scrollIntoViewIfNeeded();
  await expect(comparison.getByRole("rowheader").first()).toBeInViewport({
    ratio: 0.98,
  });
  expect(await compareScroll.evaluate((pane) => pane.scrollLeft)).toBe(scrollX);
  await compareToggle.press("Enter");

  const corrupt = {
    ...timeReport,
    windows: timeReport.windows.map((entry, index) =>
      index === 1 ? { ...entry, missingRate: 1 } : entry,
    ),
  };
  await page.evaluate(
    (report) => window.workbenchFixture.setFramingResult(report),
    file(corrupt),
  );
  await run.click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: t("plugins.windows.failed") }),
  ).toBeVisible();
  await expect(result).toHaveCount(0);
  await step.fill("0");
  await run.click();
  await expect(step).toBeFocused();
  await expect(step).toHaveAttribute("aria-invalid", "true");
  await expect(panel.getByRole("alert")).toHaveText(
    t("workbench.eventInvalid"),
  );
  const calls = await page.evaluate(() =>
    window.workbenchFixture.invocations.filter(
      ({ actionId }) => actionId === "swb.reference.statistics.windows",
    ),
  );
  expect(calls).toHaveLength(3);
  expect(calls[1]).toMatchObject({
    target: { kind: "host", id: fileRef.hostId },
    params: timedInput,
  });
}
