/// <reference lib="dom" />
import {
  confirmWhilePressed,
  holdEnter,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import { writeFile } from "node:fs/promises";
import { pasteLines } from "./automation-hex";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import { holdWorkbenchChunk } from "./hold-workbench-chunk";
import {
  observations,
  replaceRawReader,
  seedWorkbenchFixture,
} from "./workbench.fixture";
import { txItem } from "../../src/features/workbench/test-fixtures";
import { workbenchStreamItems } from "./workbench-stream.fixture";
import { expectCopyAsText, selectedCopy } from "./receive-text-copy";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";

function firstVisibleOffset(log: Locator) {
  return log.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    return Array.from(
      element.querySelectorAll<HTMLElement>("[data-offset]"),
    ).find((row) => {
      const box = row.getBoundingClientRect();
      return box.bottom > bounds.top && box.top < bounds.bottom;
    })?.dataset.offset;
  });
}

async function choose(page: Page, name: string, value: string | RegExp) {
  await page.getByRole("combobox", { name, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}

async function cancelSelectionClick(page: Page, button: Locator, log: Locator) {
  await button.hover();
  await page.mouse.down();
  await log.hover();
  await page.mouse.up();
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
}

async function chooseFilter(page: Page, label: string, option: string) {
  const filters = page.getByRole("button", { name: "Record filters" });
  const panel = page.getByRole("dialog", { name: "Record filters" });
  await filters.click();
  await expect(panel).toBeVisible();
  await choose(page, label, option);
  await panel
    .getByRole("combobox", { name: label, exact: true })
    .press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(filters).toBeFocused();
}

function packets(
  start: number,
  count: number,
  bytesPerPacket = 12,
  byteStart = (start - 1) * bytesPerPacket,
): unknown[] {
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  return Array.from({ length: count }, (_, offset) => {
    const sequence = start + offset;
    return {
      kind: "source",
      event: {
        ...source.event,
        kind: "rx",
        eventSeq: String(sequence + 10),
        time: {
          ...source.event.time,
          sourceMonoNs: String(sequence * 200_000_000),
        },
        payload: {
          bytesBase64: Buffer.from(
            `packet-${String(sequence).padStart(4, "0")}\n`.padEnd(
              bytesPerPacket,
              "0",
            ),
          ).toString("base64"),
          byteStart: String(byteStart + offset * bytesPerPacket),
          byteEnd: String(byteStart + (offset + 1) * bytesPerPacket),
        },
      },
    };
  });
}

async function trimToOneRecord(page: Page) {
  const options = page.getByRole("button", {
    name: en["workbench.tools.displayOptions"],
    exact: true,
  });
  await options.click();
  await choose(page, en["workbench.historyRecords"], /^1(?: |$)/);
  await options.click();
}

async function openMissingData(page: Page) {
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", { name: "Troubleshooting", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Troubleshooting",
    exact: true,
  });
  await choose(page, "Problem to check", "Missing data");
  return dialog;
}

test("live gap yields to menus and tools without demoting a subsequent stream failure", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 660 });
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    theme: "dark",
  });
  await page.goto("./#/");
  await page.evaluate(() => {
    window.workbenchFixture.expireRawThrough = "10";
  });
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const stack = page.locator("[data-sonner-toaster]");
  const warning = stack.getByText(en["workbench.gapHelp"], { exact: true });
  await expect(warning).toBeVisible();
  const layer = (element: Locator) =>
    element.evaluate((node) => Number(getComputedStyle(node).zIndex));
  const original = await layer(stack);
  const trigger = page.getByRole("button", {
    name: "Workspace menu",
    exact: true,
  });
  await trigger.press("ArrowDown");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect.poll(() => layer(stack)).toBeLessThan(await layer(menu));
  await menu
    .getByRole("menuitem", { name: "Troubleshooting", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Troubleshooting",
    exact: true,
  });
  await expect(dialog).toBeVisible();
  await expect(menu).toHaveCount(0);
  await expect.poll(() => layer(stack)).toBeLessThan(await layer(dialog));
  await expect(warning).toBeVisible();
  await expect(
    dialog.getByRole("combobox", { name: "Problem to check" }),
  ).toBeVisible();
  await page.screenshot({ path: info.outputPath("notice-dialog.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect.poll(() => layer(stack)).toBe(original);
  await expect(warning).toBeVisible();
  await openMissingData(page);
  await expect(
    dialog.getByText("Reader queue overflow [1, 11)", { exact: true }),
  ).toBeVisible();
  await page.evaluate(() =>
    window.workbenchFixture.endRaw({
      code: "CURSOR_EXPIRED",
      message: "Subscription ended",
      retryable: false,
    }),
  );
  await expect(
    stack.getByText(en["workbench.streamUnavailable"], { exact: true }),
  ).toBeVisible();
  await expect.poll(() => layer(stack)).toBeGreaterThan(await layer(dialog));
  const front = stack.locator('[data-sonner-toast][data-front="true"]');
  await expect
    .poll(async () => {
      const card = await front.boundingBox();
      const tool = await dialog.boundingBox();
      return (
        !!card &&
        !!tool &&
        card.y >= tool.y + tool.height &&
        card.y + card.height <= 660
      );
    })
    .toBe(true);
  await page.screenshot({ path: info.outputPath("notice-failure.png") });
});

for (const [language, fromTerminal] of [
  ["zh", false],
  ["en", false],
  ["en", true],
] as const) {
  test(
    "gap guide locates the first retained RX across pages after metrics refresh " +
      language +
      (fromTerminal ? " from terminal" : ""),
    async ({ page }, info) => {
      const zh = language === "zh";
      const t = zh ? zhCN : en;
      await page.setViewportSize(
        zh ? { width: 390, height: 570 } : { width: 1080, height: 700 },
      );
      await seedWorkbenchFixture(page, {
        language,
        sidebarCollapsed: true,
        theme: zh ? "dark" : "light",
        observations,
      });
      await page.goto("./#/");
      await page.evaluate(() => {
        window.workbenchFixture.expireRawThrough = "10";
      });
      await page
        .getByRole("button", {
          name: t["workbench.open"] + " Virtual serial",
          exact: true,
        })
        .click();
      const log = page.locator(".workbench-stream").getByRole("log");
      await expect(log).toContainText("[1, 11)");
      await page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        packets(1, 600, 12, 120),
      );
      await expect(log.locator('[data-offset="7308"]')).toBeInViewport();
      const subscription = await page.evaluate(
        () => window.workbenchFixture.rawSubscriptions,
      );
      const draft = page.getByRole("textbox", {
        name: t["workbench.draft"],
        exact: true,
      });
      await draft.fill("KEEP 11");
      if (fromTerminal) {
        await page
          .getByRole("link", { name: t["nav.terminal"], exact: true })
          .click();
        await expect(page.locator(".workbench-ansi-screen")).toBeVisible();
      }
      const metrics = page.getByRole("dialog", {
        name: t["workbench.metrics"],
        exact: true,
      });
      const guide = page.getByRole("dialog", {
        name: t["workbench.tools.diagnostics"],
        exact: true,
      });
      await page
        .locator(".workbench-stream-totals")
        .getByRole("button", { name: t["workbench.metrics"], exact: true })
        .press("Enter");
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.workbenchFixture.queryInputs.filter(
                (q) => q.actionId === "session.metrics",
              ).length,
          ),
        )
        .toBeGreaterThanOrEqual(2);
      await metrics
        .getByRole("button", { name: t["workbench.tools.inspectGaps"] })
        .press("Enter");
      await expect(guide.getByText("11", { exact: true })).toBeVisible();
      await page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        packets(601, 5, 12, 7320),
      );
      await guide.screenshot({
        path: info.outputPath("guide-" + language + ".png"),
      });
      const jump = guide.getByRole("button", {
        name: t["workbench.guide.locateNext"] + " · 11",
        exact: true,
      });
      await expect(jump).toBeVisible();
      await jump.press("Enter");
      await expect(guide).toBeHidden();
      await expect(draft).toHaveValue("KEEP 11");
      expect(
        await page.evaluate(() => window.workbenchFixture.rawSubscriptions),
      ).toEqual(subscription);
      const row = log.locator(
        '[data-location-target="true"][data-offset="120"]',
      );
      await expect(row).toBeInViewport();
      await expect(row).toContainText("70 61 63 6B 65 74");
      await expect(log).toBeFocused();
      await page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        packets(606, 1, 12, 7380),
      );
      await expect(row).toBeInViewport();
      await page.screenshot({
        path: info.outputPath("located-" + language + ".png"),
      });
      await log.press("Enter");
      await expect(row).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(log.locator('[data-offset="132"]')).toBeFocused();
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    },
  );
}

test("shows one gap and continues when retention advances during subscription", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.evaluate(() => {
    window.workbenchFixture.expireRawThrough = "10";
  });
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  const log = page
    .getByRole("region", { name: "Receive", exact: true })
    .getByRole("log");
  const gap = log.getByText("Reader queue overflow [1, 11)", { exact: true });
  await expect(gap).toBeVisible();
  await expect(
    page.getByText(en["workbench.gapHelp"], { exact: true }),
  ).toBeVisible();
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    packets(1, 1, 12, 120),
  );
  await expect(log).toContainText("packet-0001");
  await expect(gap).toHaveCount(1);
  await trimToOneRecord(page);
  await expect(gap).toHaveCount(0);
  await expect(log).toContainText("packet-0001");
  const dialog = await openMissingData(page);
  await expect(
    dialog.getByText("Reader queue overflow [1, 11)", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("11", { exact: true })).toBeVisible();
  await expect(dialog.getByText("0", { exact: true })).toHaveCount(2);
  await replaceRawReader(page);
  await expect(
    dialog.getByText("Reader queue overflow [1, 11)", { exact: true }),
  ).toHaveCount(0);
  await expect(dialog.getByText("0", { exact: true })).toHaveCount(2);
  await expect(log).toContainText("packet-0001");
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    packets(2, 1, 12, 132),
  );
  await expect(log).toContainText("packet-0002");
  await expect(
    dialog.getByText("Reader queue overflow [1, 11)", { exact: true }),
  ).toHaveCount(0);
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(1);
});

test("keeps the latest source gap after trimming only for the active subscription", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const sample = workbenchStreamItems()[0];
  if (sample?.kind !== "source") throw new Error("Missing source fixture");
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    [
      {
        kind: "source",
        event: {
          ...sample.event,
          kind: "gap",
          eventSeq: "1",
          payload: {
            reason: "backend_loss",
            knownExtent: true,
            missingByteRange: { direction: "rx", start: "0", end: "37" },
          },
        },
      },
      {
        kind: "source",
        event: {
          ...sample.event,
          kind: "rx",
          eventSeq: "2",
          payload: { bytesBase64: "T0sNCg==", byteStart: "37", byteEnd: "41" },
        },
      },
    ],
  );
  const log = page
    .getByRole("region", { name: "Receive", exact: true })
    .getByRole("log");
  await expect(log).toContainText("OK");
  await trimToOneRecord(page);
  const dialog = await openMissingData(page);
  const summary = dialog.getByText(en["workbench.guide.latestSourceGap"], {
    exact: true,
  });
  await expect(summary).toBeVisible();
  await expect(dialog).toContainText("Backend loss");
  await expect(dialog).toContainText("37 B");
  await expect(dialog.getByText("0", { exact: true })).toHaveCount(2);
  await expect(dialog).not.toContainText(en["workbench.guide.noGap"]);
  await expect(dialog).not.toContainText(en["workbench.guide.sourceGapBytes"]);
  const jump = dialog.getByRole("button", {
    name: en["workbench.guide.locateNext"] + " · 2",
    exact: true,
  });
  await expect(jump).toBeVisible();
  await replaceRawReader(page);
  await expect(jump).toHaveCount(0);
  await expect(summary).toHaveCount(0);
  await expect(dialog).not.toContainText("Backend loss");
  await expect(dialog).toContainText(en["workbench.guide.noGap"]);
  await expect(log).toContainText("OK");
});

test("large receive history keeps offscreen rows out of the DOM and locates retained bytes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  for (let start = 1; start <= 600; start += 50) {
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      packets(start, 50),
    );
    await expect(log).toContainText(
      `packet-${String(start + 49).padStart(4, "0")}`,
    );
  }

  const rows = log.locator(".workbench-stream-row");
  const last = log.locator('[data-offset="7188"]');
  await expect(last).toBeInViewport();
  const mounted = await rows.count();
  const receipt = info.outputPath("mounted-row-count.json");
  await writeFile(receipt, JSON.stringify({ received: 600, mounted }) + "\n");
  await info.attach("mounted-row-count", {
    path: receipt,
    contentType: "application/json",
  });
  expect(mounted).toBeLessThan(192);

  await log.hover();
  await page.mouse.wheel(0, -5400);
  const latest = terminal.getByRole("button", {
    name: en["workbench.returnToLatest"],
  });
  await expect(latest).toBeVisible();
  await expect(last).toHaveCount(0);
  const readingOffset = await firstVisibleOffset(log);
  expect(readingOffset).toBeDefined();
  await log.press("Enter");
  await expect(log.locator(`[data-offset="${readingOffset}"]`)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  await expect(latest).toBeVisible();
  const rowInset = () =>
    log.evaluate((element, offset) => {
      const row = Array.from(
        element.querySelectorAll<HTMLElement>("[data-offset]"),
      ).find((row) => row.dataset.offset === offset);
      return (
        row &&
        row.getBoundingClientRect().top - element.getBoundingClientRect().top
      );
    }, readingOffset);
  const readingInset = await rowInset();
  expect(readingInset).toBeDefined();
  const insetChange = async () =>
    Math.abs(((await rowInset()) ?? Infinity) - (readingInset ?? 0));
  await page.setViewportSize({ width: 420, height: 530 });
  await expect.poll(insetChange).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1240, height: 760 });
  await expect.poll(insetChange).toBeLessThanOrEqual(1);

  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    packets(601, 1),
  );
  await expect(latest).toContainText("1");
  await expect(log).not.toContainText("packet-0601");

  const trigger = terminal.getByRole("button", { name: "Record location" });
  await trigger.click();
  const panel = page.getByRole("dialog", { name: "Record location" });
  await choose(page, "Locate by", "Event");
  await panel.getByRole("textbox", { name: "Event", exact: true }).fill("14");
  await panel.getByRole("button", { name: "Jump", exact: true }).click();
  const target = log.locator('[data-location-target="true"][data-offset="36"]');
  await expect(target).toHaveText(/packet-0004/);
  await expect(target).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await log.press("Enter");
  await expect(target).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(log.locator('[data-offset="48"]')).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(target).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  await page.setViewportSize({ width: 420, height: 530 });
  await expect(target).toBeInViewport();
  await page.setViewportSize({ width: 1240, height: 760 });
  await terminal.getByRole("button", { name: en["workbench.resume"] }).click();
  await expect(log.locator('[data-offset="7200"]')).toBeInViewport();
  await expect(target).toHaveCount(0);
  await page.screenshot({
    path: info.outputPath("receive-window-1240x760.png"),
    animations: "disabled",
  });

  await terminal.getByRole("button", { name: "Search bytes" }).click();
  await terminal
    .getByRole("textbox", { name: "Search bytes" })
    .fill("packet-0011");
  const match = log.locator('[data-offset="120"]');
  await expect(match).toBeInViewport();
  await expect(match).toContainText("packet-0011");

  await page.setViewportSize({ width: 420, height: 530 });
  await expect(match).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("receive-search-420x530.png"),
    animations: "disabled",
  });
});

test("keeps focused HEX boundaries through window activation and eviction", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  const options = page.getByRole("button", { name: "Display options" });
  await options.click();
  await choose(page, en["workbench.historyRecords"], /^500(?: |$)/);
  await options.click();
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);

  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  for (let start = 1; start <= 192; start += 48) {
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      packets(start, 48),
    );
  }
  const first = log.locator('[data-offset="2280"]');
  const last = log.locator('[data-offset="2292"]');
  await expect(last).toBeInViewport();
  await first.focus();
  await log.evaluate((node) => {
    const start = node.querySelector(
      '[data-offset="2280"] [data-hex-source]',
    )?.firstChild;
    const end = node.querySelector(
      '[data-offset="2292"] [data-hex-source]',
    )?.firstChild;
    if (!start || !end) throw new Error("Missing HEX range");
    document.getSelection()!.setBaseAndExtent(start, 0, end, 2);
  });
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    packets(193, 1),
  );
  await expect(log.locator('[data-offset="2304"]')).toBeInViewport();
  await expect(first).toBeFocused();
  const edges = () =>
    log.evaluate(() => {
      const selection = document.getSelection();
      return [selection?.anchorNode, selection?.focusNode].map(
        (edge) =>
          edge?.parentElement?.closest<HTMLElement>("[data-offset]")?.dataset
            .offset,
      );
    });
  await expect.poll(edges).toEqual(["2280", "2292"]);

  await log.hover();
  await page.mouse.wheel(0, -3500);
  const latest = terminal.getByRole("button", {
    name: en["workbench.returnToLatest"],
  });
  await expect(latest).toBeVisible();
  await expect.poll(edges).toEqual(["2280", "2292"]);
  await expect(first).toBeFocused();
  await expect
    .poll(() => log.evaluate((element) => element.scrollTop))
    .toBeLessThan(5500);
  const readOffset = await firstVisibleOffset(log);
  expect(Number(readOffset)).toBeGreaterThan(600);
  for (let start = 194; start <= 550; start += 51) {
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      packets(start, 51),
    );
  }
  await expect(latest).toContainText("357");
  await expect(log.locator(`[data-offset="${readOffset}"]`)).toBeInViewport();
  await expect.poll(edges).toEqual(["2280", "2292"]);
  await expect(first).toBeFocused();
  await log.evaluate((element) =>
    element.ownerDocument.getSelection()?.removeAllRanges(),
  );
  await log.hover();
  await page.mouse.wheel(0, 30000);
  await expect(log.locator('[data-offset="6588"]')).toBeInViewport();
  await expect(first).toBeFocused();
  expect(await log.locator(".workbench-stream-row").count()).toBeLessThan(192);
});

test("keeps a measured mid-history record when widening would clamp the scroll offset", async ({
  page,
}) => {
  test.setTimeout(45_000);
  await page.setViewportSize({ width: 420, height: 530 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const log = page.getByRole("log");
  for (let start = 1; start <= 420; start += 60) {
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      packets(start, 60, 640),
    );
  }
  await expect(log.locator('[data-offset="268160"]')).toBeInViewport();
  await log.press("Home");
  await expect(log.locator('[data-offset="0"]')).toBeInViewport();
  for (let step = 0; step < 8; step++) {
    const before = await firstVisibleOffset(log);
    await log.evaluate((element) => (element.scrollTop += 6500));
    await expect.poll(() => firstVisibleOffset(log)).not.toBe(before);
  }
  expect(await log.evaluate((element) => element.scrollTop)).toBeGreaterThan(
    40_000,
  );
  const offset = await firstVisibleOffset(log);
  expect(Number(offset)).toBeGreaterThan(30_000);
  expect(Number(offset)).toBeLessThan(230_000);

  const record = log.locator(`[data-offset="${offset}"]`);
  await record.evaluate((row) => {
    const viewport = row.closest<HTMLElement>('[role="log"]');
    if (!viewport) throw new Error("Missing receive viewport");
    const bounds = row.getBoundingClientRect();
    viewport.scrollTop +=
      bounds.top - viewport.getBoundingClientRect().top + bounds.height * 0.8;
  });
  await expect.poll(() => firstVisibleOffset(log)).toBe(offset);
  const narrowInset = await record.evaluate(
    (row) =>
      row.getBoundingClientRect().top -
      row.closest('[role="log"]')!.getBoundingClientRect().top,
  );

  await page.setViewportSize({ width: 1240, height: 760 });
  await expect(record).toBeInViewport();
  const wideHeight = await record.evaluate(
    (row) => row.getBoundingClientRect().height,
  );
  expect(-narrowInset).toBeGreaterThan(wideHeight);

  // 历史行已虚拟化，重挂载后应按记录找回位置，不能依赖之前测得的总高度。
  const beforeSwitch = await firstVisibleOffset(log);
  expect(beforeSwitch).toBe(offset);
  await page.getByRole("button", { name: "New view", exact: true }).click();
  await expect(log).toHaveAttribute("data-following", "true");
  await page
    .getByRole("tab", { name: "Virtual serial (1)", exact: true })
    .click();
  await expect(log).toHaveAttribute("data-following", "false");
  await expect.poll(() => firstVisibleOffset(log)).toBe(beforeSwitch);
  await expect(record).toBeInViewport();
});

test("restores the selected page of a long record after returning to its row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const fixture = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (fixture?.kind !== "source") throw new Error("Missing RX fixture");
  const fragments = [Buffer.alloc(65536, 65), Buffer.from("TAIL")].map(
    (bytes, index) => {
      const offset = index * 65536;
      return {
        kind: "source",
        event: {
          ...fixture.event,
          eventSeq: String(index + 11),
          time: {
            ...fixture.event.time,
            sourceMonoNs: String((index + 1) * 200_000_000),
          },
          payload: {
            bytesBase64: bytes.toString("base64"),
            byteStart: String(offset),
            byteEnd: String(offset + bytes.length),
            message: {
              messageId: "virtualized-long-record",
              messageType: "fixture",
              fragmentOffset: String(offset),
              messageLength: "65540",
            },
          },
        },
      };
    },
  );
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    fragments,
  );
  for (let start = 3; start <= 302; start += 50) {
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      packets(start, 50, 12, 65540 + (start - 3) * 12),
    );
  }

  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  await expect(log.getByText("packet-0302", { exact: true })).toBeInViewport();
  await log.press("Home");
  await expect.poll(() => log.evaluate((element) => element.scrollTop)).toBe(0);
  const detail = log.locator(".workbench-long-record");
  await detail.getByRole("button", { name: /^Long record/i }).click();
  await detail.getByRole("button", { name: "Next record page" }).click();
  await expect(detail.getByRole("status")).toContainText("2/2");
  await terminal
    .getByRole("button", { name: en["workbench.returnToLatest"] })
    .click();
  await expect(detail).toHaveCount(0);
  await log.press("Home");
  await expect(detail.getByRole("status")).toContainText("2/2");
});

async function highlightWorkbench(page: Page) {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const display = terminal.getByRole("button", { name: "Display options" });
  const editor = page.getByRole("dialog", { name: "Text highlight rules" });
  const openEditor = async () => {
    await display.click();
    await page.getByRole("button", { name: "Text highlight rules" }).click();
    await expect(editor).toBeVisible();
  };
  const rule = (number: number) =>
    editor.getByRole("group", { name: "Rule " + number, exact: true });
  const add = editor.getByRole("button", { name: "Add rule", exact: true });
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source") throw new Error("Missing RX");
  const addText = async (text: string, start: number, time: string) => {
    await page.evaluate((item) => window.workbenchFixture.emitRaw([item]), {
      kind: "source",
      event: {
        ...rx.event,
        eventSeq: String(start + 30),
        time: { ...rx.event.time, sourceMonoNs: time },
        payload: {
          bytesBase64: Buffer.from(text).toString("base64"),
          byteStart: String(start),
          byteEnd: String(start + Buffer.byteLength(text)),
        },
      },
    });
  };

  return { terminal, log, display, editor, openEditor, rule, add, addText };
}

test("highlight candidates leave the preview, live RX and rule order intact", async ({
  page,
}, info) => {
  const { openEditor, editor, rule, add, log, display, addText } =
    await highlightWorkbench(page);
  await page.setViewportSize({ width: 560, height: 680 });
  const input = (n: number) =>
    rule(n).getByRole("textbox", { name: "Pattern" });
  const preview = editor.getByRole("status", { name: "Highlight preview" });
  const sample = editor.getByRole("textbox", { name: "Sample text" });
  const up = rule(2).getByRole("button", { name: "Move rule up" });
  const remove = rule(2).getByRole("button", { name: "Remove rule" });
  await addText("超时 42\n", 0, "1");
  const live = page.locator("[role=log] [data-stream-highlight]");
  await expect(log).toContainText("超时");
  await openEditor();
  await sample.fill("超时 42");
  await add.click();
  await input(1).fill("warn");
  await add.click();
  const pattern = input(2);
  await pattern.fill("超");
  const match = preview.locator("[data-stream-highlight]");
  await expect(match).toHaveText("超");
  await expect(live).toHaveText("超");
  await withComposition(page, async (compose, commit) => {
    await compose("shi");
    await expect(pattern).toHaveValue("超shi");
    await addText("超时 43\n", 10, "2");
    await page.screenshot({ path: info.outputPath("highlight-candidate.png") });
    await expect(match).toHaveText("超");
    await expect(live).toHaveText(["超", "超"]);
    await up.hover();
    await confirmWhilePressed(page, up, () => compose(""));
    await expect(pattern).toBeFocused();
    await expect(pattern).toHaveValue("超");
    await compose("shi");
    await remove.hover();
    await confirmWhilePressed(page, remove, () => commit("时"));
  });
  await expect(pattern).toHaveValue("超时");
  await expect(match).toHaveText("超时");
  await expect(live).toHaveText(["超时", "超时"]);
  await pasteLines(pattern, "超\n时");
  await expect(pattern).toHaveValue("超时");
  await expect(pattern).toHaveAccessibleDescription(
    en["workbench.singleLineRequired"],
  );
  await expect(match).toHaveText("超时");
  await sample.press("End");
  await withComposition(page, async (compose) => {
    await compose("候选");
    await expect(sample).toHaveValue("超时 42候选");
    await expect(preview).toHaveText("超时 42");
    await add.hover();
    await confirmWhilePressed(page, add, () => compose(""));
  });
  await expect(sample).toBeFocused();
  await expect(rule(3)).toHaveCount(0);
  await up.click();
  await expect(input(1)).toHaveValue("超时");
  await expect(input(1)).toBeFocused();
  await input(1).fill("超时 ");
  await input(1).fill("超时");
  await expect(match).toHaveText("超时");
  await editor.screenshot({ path: info.outputPath("highlight-applied.png") });
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  await openEditor();
  await expect(input(1)).toHaveValue("超时");
  await expect(input(2)).toHaveValue("warn");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("highlight editing keeps preview and actions reachable and avoids repeat changes", async ({
  page,
}, info) => {
  const { openEditor, editor, rule, add, display, log, addText } =
    await highlightWorkbench(page);
  await page.setViewportSize({ width: 470, height: 554 });
  await openEditor();
  const pattern = (n: number) =>
    rule(n).getByRole("textbox", { name: "Pattern" });
  const sample = editor.getByRole("textbox", { name: "Sample text" });
  const preview = editor.getByRole("status", { name: "Highlight preview" });
  for (const [i, value] of ["warn", "trace", "debug", "error"].entries()) {
    await add.click();
    await pattern(i + 1).fill(value);
  }
  await editor.screenshot({ path: info.outputPath("rules-narrow.png") });
  await holdEnter(page, rule(4).getByRole("button", { name: "Move rule up" }));
  const order = await editor
    .getByRole("textbox", { name: "Pattern" })
    .evaluateAll((nodes) =>
      nodes.map((node) =>
        node instanceof HTMLInputElement ? node.value : "-",
      ),
    );
  expect(order).toEqual(["warn", "trace", "error", "debug"]);
  await expect(preview).toBeInViewport({ ratio: 1 });
  await expect(add).toBeInViewport({ ratio: 1 });
  const oversized = "x".repeat(256) + "y";
  await pattern(1).fill(oversized);
  await expect(pattern(1)).toHaveValue("warn");
  await expect(pattern(1)).toHaveAccessibleDescription(/257\/256/);
  await sample.fill(oversized);
  await expect(sample).toHaveValue("RX ERROR code=42");
  await expect(sample).toHaveAccessibleDescription(/257\/256/);
  await editor.screenshot({ path: info.outputPath("rules-large.png") });
  await sample.fill("x".repeat(256));
  await pattern(1).fill("x".repeat(256));
  await expect(preview.locator("[data-stream-highlight]")).toHaveText(
    "x".repeat(256),
  );
  await page.setViewportSize({ width: 360, height: 412 });
  await sample.focus();
  await page.keyboard.press("Tab");
  await expect(preview).toBeFocused();
  await page.keyboard.press("End");
  await expect
    .poll(() => preview.evaluate((node) => node.scrollTop))
    .toBeGreaterThan(0);
  await expect(add).toBeInViewport({ ratio: 1 });
  await editor.screenshot({ path: info.outputPath("rules-scroll.png") });
  await page.setViewportSize({ width: 470, height: 554 });
  await pattern(1).fill("warn");
  await sample.fill("warn");
  const bold = rule(1).getByRole("switch", { name: "Bold" });
  await bold.click();
  await expect(rule(1).getByRole("status")).toHaveText(
    en["workbench.highlightNoStyle"],
  );
  const color = rule(1).getByRole("switch", { name: "Text color" });
  await color.click();
  const swatch = rule(1).locator('input[type="color"]');
  await swatch.fill("#ab154a");
  await color.click();
  await color.click();
  await expect(swatch).toHaveValue("#ab154a");
  await expect(preview.locator("[data-stream-highlight]")).toHaveCSS(
    "color",
    "rgb(171, 21, 74)",
  );
  for (let i = 5; i <= 8; i++) {
    await add.press("Enter");
    await expect(pattern(i)).toBeFocused();
    await pattern(i).fill("label" + i);
  }
  await expect(add).toBeDisabled();
  await expect(add).toBeInViewport({ ratio: 1 });
  await expect(preview).toBeInViewport({ ratio: 1 });
  await expect(pattern(8)).toBeInViewport({ ratio: 1 });
  await editor.screenshot({ path: info.outputPath("rules-full.png") });
  const lastDelete = rule(8).getByRole("button", { name: "Remove rule" });
  await repeatEnterAfterTab(
    page,
    rule(8).getByRole("switch", { name: "Enabled", exact: true }),
    lastDelete,
  );
  await expect(lastDelete).toBeFocused();
  await expect(add).toBeDisabled();
  await lastDelete.press("Enter");
  await expect(add).toBeEnabled();
  await expect(pattern(7)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  await addText("warn", 0, "1");
  await expect(log.locator("[data-stream-highlight]")).toHaveCSS(
    "color",
    "rgb(171, 21, 74)",
  );
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("highlight rule keyboard edits follow the rule through moves and removal", async ({
  page,
}) => {
  const { openEditor, display, rule, add } = await highlightWorkbench(page);
  await openEditor();
  const pattern = (n: number) =>
    rule(n).getByRole("textbox", { name: "Pattern" });
  const button = (n: number, name: string) =>
    rule(n).getByRole("button", { name });
  for (const [i, value] of ["warn", "error", "trace"].entries()) {
    await add.press("Enter");
    await expect(pattern(i + 1)).toBeFocused();
    await page.keyboard.type(value);
  }

  await button(3, "Move rule up").press("Space");
  await expect(button(2, "Move rule up")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pattern(1)).toBeFocused();
  await expect(pattern(1)).toHaveValue("trace");
  await button(1, "Move rule down").press("Enter");
  await expect(button(2, "Move rule down")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(pattern(3)).toBeFocused();
  await expect(pattern(3)).toHaveValue("trace");

  await button(2, "Remove rule").press("Enter");
  await expect(pattern(2)).toBeFocused();
  await expect(pattern(2)).toHaveValue("trace");
  await button(2, "Remove rule").press("Space");
  await expect(pattern(1)).toBeFocused();
  await expect(pattern(1)).toHaveValue("warn");
  await button(1, "Remove rule").press("Enter");
  await expect(add).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("highlight controls can load after closing without interrupting RX or taking focus", async ({
  page,
}) => {
  const held = await holdWorkbenchChunk(page, "highlight-rule-controls");
  const { openEditor, editor, display, add, addText, log } =
    await highlightWorkbench(page);
  try {
    expect(held.requests()).toBe(0);
    await openEditor();
    await expect.poll(held.requests).toBe(1);
    await expect(editor.getByText(en["common.loading"])).toBeVisible();
    const sample = editor.getByRole("textbox", {
      name: en["workbench.highlightSample"],
    });
    await expect(sample).toBeFocused();
    await sample.fill("local sample");
    await page.keyboard.press("Escape");
    await expect(display).toBeFocused();
    await addText("live RX", 0, "1000000");
    await expect(log).toContainText("live RX");
  } finally {
    held.release();
  }
  await openEditor();
  await expect(add).toBeEnabled();
  await expect(
    editor.getByRole("textbox", { name: en["workbench.highlightSample"] }),
  ).toHaveValue("RX ERROR code=42");
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
});

test("failed highlight controls leave the receive log and dialog usable", async ({
  page,
}) => {
  await page.route("**/assets/highlight-rule-controls-*.js", (route) =>
    route.abort(),
  );
  const { openEditor, editor, display, addText, log } =
    await highlightWorkbench(page);
  await openEditor();
  await expect(editor.getByRole("alert")).toHaveText(
    en["workbench.highlightLoadFailed"],
  );
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  await addText("after failure", 0, "1");
  await expect(log).toContainText("after failure");
});

test("checks a Chinese highlight sample in a narrow dark window without live input", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 520, height: 680 });
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "zh",
    theme: "dark",
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "打开 Virtual serial" }).click();
  const display = page.getByRole("button", {
    name: zhCN["workbench.tools.displayOptions"],
    exact: true,
  });
  await display.click();
  await page.getByRole("button", { name: "文本高亮规则" }).click();
  const editor = page.getByRole("dialog", { name: "文本高亮规则" });
  const sample = editor.getByRole("textbox", { name: "试样文本" });
  await sample.fill("接收 超时 42 ms");
  await editor.getByRole("button", { name: "添加规则" }).click();
  await editor.getByRole("textbox", { name: "表达式" }).fill("超时");
  const preview = editor.getByRole("status", { name: "高亮预览" });
  await expect(preview.locator("[data-stream-highlight]")).toHaveText("超时");
  await editor.screenshot({ path: info.outputPath("rules-zh.png") });
  await expect(preview.locator("[data-stream-highlight]")).toHaveCSS(
    "font-weight",
    "700",
  );
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("previews local text and resumes matching after a highlight timeout without losing RX", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 760 });
  const { log, display, editor, openEditor, rule, add, addText } =
    await highlightWorkbench(page);
  await openEditor();
  const sample = editor.getByRole("textbox", { name: "Sample text" });
  const preview = editor.locator("output");
  await expect(sample).toBeFocused();
  await sample.fill("ERR42");
  await add.click();
  await rule(1).getByRole("combobox", { name: "Match type" }).click();
  await page.getByRole("option", { name: "Regular expression" }).click();
  const pattern = rule(1).getByRole("textbox", { name: "Pattern" });
  // 脚本首载比一次匹配预算更长，简单规则仍应成功。
  await page.route(
    "**/assets/stream-search.worker-*.js",
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 680));
      await route.continue();
    },
    { times: 1 },
  );
  await pattern.fill("ERR\\d+$");
  await expect(preview.locator("[data-stream-highlight]")).toHaveText("ERR42");
  await sample.fill("x".repeat(256));
  await expect(preview).toHaveText("x".repeat(256));
  expect(await editor.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  await expect(log).not.toContainText("ERR42");
  const marks = log.locator("[data-stream-highlight]");
  await addText("ER", 0, "1");
  await addText("R42", 2, "2");
  await expect(marks).toHaveText("ERR42");
  await addText("X", 5, "3");
  await expect(log).toContainText("ERR42X");
  await expect(marks).toHaveCount(0);

  await openEditor();
  await expect(sample).toHaveValue("RX ERROR code=42");
  await expect(preview.locator("[data-stream-highlight]")).toHaveCount(0);
  let stall = true;
  let requested = false;
  await page.route("**/assets/stream-search.worker-*.js", (route) => {
    if (!stall) return route.continue();
    requested = true;
    return route.fulfill({
      contentType: "text/javascript",
      body: 'self.onmessage = () => {}; self.postMessage("ready");',
    });
  });
  await pattern.fill("ERR\\d+");
  await expect.poll(() => requested).toBe(true);
  await addText(" ERR", 6, "4");
  await expect(log).toContainText("ERR42X ERR");
  await expect(
    editor.getByText(en["workbench.highlightTimeout"]),
  ).toBeVisible();
  await addText("84", 10, "5");
  await expect(log).toContainText("ERR42X ERR84");
  stall = false;
  await pattern.fill("ERR[0-9]+");
  await expect(marks).toHaveText(["ERR42", "ERR84"]);
  await expect(editor.getByText(en["workbench.highlightTimeout"])).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  expect(
    await page.evaluate(() => ({
      readers: window.workbenchFixture.rawSubscriptions.length,
      sent: window.workbenchFixture.sentBytes,
    })),
  ).toEqual({ readers: 1, sent: [] });
});

test("highlighted text keeps exactly the selected characters and final newline", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 600 });
  const { log, openEditor, add, rule, addText } =
    await highlightWorkbench(page);
  const text = "INFO ERR 中文 42\n";
  await addText(text, 0, "1");
  const payload = log.locator(".workbench-payload").first();
  await expect(payload).toHaveText(text);
  async function selectText(reverse: boolean) {
    await log.focus();
    await payload.evaluate((el, backwards) => {
      const selection = document.getSelection()!;
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      if (backwards) {
        const mark = el.querySelector("[data-stream-highlight]")!.firstChild!;
        selection.setBaseAndExtent(el, el.childNodes.length, mark, 1);
      }
    }, reverse);
  }
  await selectText(false);
  expect(await selectedCopy(payload)).toBe(text);
  await openEditor();
  await add.click();
  await rule(1).getByRole("textbox", { name: "Pattern" }).fill("ERR");
  await page.keyboard.press("Escape");
  await expect(payload.locator("[data-stream-highlight]")).toHaveText("ERR");
  for (const reverse of [false, true]) {
    await selectText(reverse);
    const expected = reverse ? text.slice(6) : text;
    expect(await selectedCopy(payload)).toBe(expected);
    await page.screenshot({
      path: info.outputPath(reverse ? "reverse.png" : "whole.png"),
      animations: "disabled",
    });
    await expectCopyAsText(page, expected);
    await expect(log).toBeFocused();
  }
  await addText("NEXT", Buffer.byteLength(text), "300000001");
  const last = log.locator(".workbench-payload").last();
  await expect(last).toHaveText("NEXT");
  await log.focus();
  const cross = await log.evaluate((el) => {
    const all = el.querySelectorAll(".workbench-payload");
    const selection = document.getSelection()!;
    selection.setBaseAndExtent(
      all[0]!.querySelector("[data-stream-highlight]")!.firstChild!,
      1,
      all[1]!.firstChild!,
      2,
    );
    return selection.toString();
  });
  expect(cross).toContain("RR 中文 42");
  expect(cross.endsWith("NE")).toBe(true);
  expect(await selectedCopy(payload)).toBe(cross);
  await expectCopyAsText(page, cross);
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("applies ordered text highlights and keeps receiving when a rule is invalid", async ({
  page,
}) => {
  const { terminal, log, display, editor, openEditor, rule, add, addText } =
    await highlightWorkbench(page);
  await addText("ERROR code=42", 0, "1");
  await openEditor();
  await add.click();
  await rule(1).getByRole("textbox", { name: "Pattern" }).fill("ERR");
  await rule(1).getByRole("switch", { name: "Text color" }).click();
  await rule(1)
    .getByLabel("Text color", { exact: true })
    .and(rule(1).locator('input[type="color"]'))
    .fill("#b50000");

  await add.click();
  await rule(2).getByRole("combobox", { name: "Match type" }).click();
  await page.getByRole("option", { name: "Regular expression" }).click();
  await rule(2).getByRole("textbox", { name: "Pattern" }).fill("ERR\\w+|\\d+");
  await rule(2).getByRole("switch", { name: "Background color" }).click();
  await rule(2).getByRole("switch", { name: "Bold" }).click();
  const previewMarks = editor.locator("output [data-stream-highlight]");
  await expect(previewMarks).toHaveText(["ERR", "OR", "42"]);
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();

  const highlights = log.locator("[data-stream-highlight]");
  await expect(highlights).toHaveText(["ERR", "OR", "42"]);
  await expect(highlights.nth(0)).toHaveCSS("color", "rgb(181, 0, 0)");
  await expect(highlights.nth(0)).toHaveCSS("font-weight", "700");
  await expect(highlights.nth(1)).toHaveCSS(
    "background-color",
    "rgb(255, 235, 153)",
  );

  await openEditor();
  await rule(2).getByRole("button", { name: "Move rule up" }).click();
  await expect(previewMarks).toHaveText(["ERROR", "42"]);
  await page.keyboard.press("Escape");
  await expect(highlights).toHaveText(["ERROR", "42"]);

  await openEditor();
  await rule(1).getByRole("switch", { name: "Enabled" }).click();
  await add.click();
  await rule(3).getByRole("combobox", { name: "Match type" }).click();
  await page.getByRole("option", { name: "Regular expression" }).click();
  const badPattern = rule(3).getByRole("textbox", { name: "Pattern" });
  await badPattern.fill("[");
  await expect(badPattern).toHaveAccessibleDescription(
    "Invalid regular expression",
  );
  await expect(badPattern).toBeFocused();
  await expect(rule(3).getByRole("status")).toHaveText(
    "Invalid regular expression",
  );
  await page.keyboard.press("Escape");
  await expect(highlights).toHaveText(["ERR"]);

  await addText("ERR second", 13, "200000001");
  await expect(highlights).toHaveText(["ERR", "ERR"]);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(highlights).toHaveCount(0);
  await expect(log.locator("[data-hex-source]").first()).toHaveText(
    "45 52 52 4F 52 20 63 6F 64 65 3D 34 32",
  );

  await terminal.getByRole("radio", { name: "Text", exact: true }).click();
  await addText(
    "ERR ".repeat(257).padEnd(65536, "A") + "ERR tail",
    23,
    "400000001",
  );
  const detail = log.locator(".workbench-long-record");
  const pageHighlights = detail.locator("[data-stream-highlight]");
  await expect(
    detail.getByRole("button", { name: /^Long record/i }),
  ).toContainText("65544 B");
  await expect(pageHighlights).toHaveCount(0);
  await detail.getByRole("button", { name: /^Long record/i }).click();
  await expect(detail.getByRole("status")).toContainText("1/2");
  await expect(pageHighlights).toHaveCount(256);
  const limit = editor.getByText(en["workbench.highlightLimit"], {
    exact: true,
  });
  await openEditor();
  await expect(limit).toBeVisible();
  await page.keyboard.press("Escape");
  await detail.getByRole("button", { name: "Next record page" }).click();
  await expect(pageHighlights).toHaveText("ERR");
  await openEditor();
  await expect(limit).toHaveCount(0);
  await expect(rule(3).getByRole("status")).toHaveText(
    "Invalid regular expression",
  );
});

test("row timestamps preserve supplied digits and expose the source clock from the keyboard", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 620 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const fixture = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (fixture?.kind !== "source") throw new Error("Missing RX fixture");
  const stamps = ["2026-11-08T05:06:07Z", "2026-11-08T05:06:08.1Z"];
  await page.evaluate(
    (events) => window.workbenchFixture.emitRaw(events),
    stamps.map((sourceWallTime, index) => ({
      kind: "source" as const,
      event: {
        ...fixture.event,
        eventSeq: String(index + 70),
        time: {
          ...fixture.event.time,
          sourceMonoNs: String(1000000000 * (index + 1)),
          sourceWallTime,
        },
        payload: {
          byteStart: String(index),
          byteEnd: String(index + 1),
          bytesBase64: "QQ==",
        },
      },
    })),
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const rows = log.locator("[data-direction=rx]");
  const times = rows.locator("time");
  await expect(times).toHaveCount(2);
  const display = terminal.getByRole("button", { name: "Display options" });
  await display.click();
  await choose(page, "Time format", "UTC date and time");
  await expect(times).toHaveText([
    "2026-11-08 05:06:07Z",
    "2026-11-08 05:06:08.1Z",
  ]);
  await choose(page, "Time format", "Custom UTC");
  const pattern = page.getByRole("textbox", { name: "Time pattern" });
  const valid = "YYYY" + "-".repeat(26) + "MM";
  await pattern.fill(valid);
  await expect(pattern).not.toHaveAttribute("aria-invalid", "true");
  await pattern.fill(valid + "!");
  await expect(pattern).toHaveValue(valid + "!");
  await expect(pattern).toHaveAttribute("aria-invalid", "true");
  await expect(pattern).toHaveAccessibleDescription(/Invalid pattern.*33\/32/);
  await expect(times.first()).toHaveText("2026-11-08 05:06:07Z");
  const panel = page.getByRole("dialog", { name: "Display options" });
  await expect(panel.getByRole("status")).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: info.outputPath("time-pattern.png") });
  await pattern.fill("HH:mm");
  await expect(times.last()).toHaveText("05:06Z");
  await pattern.press("Escape");
  await expect(display).toBeFocused();
  await log.press("Enter");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: en["workbench.receiveContext"] });
  const name = en["workbench.contextRowTime"];
  await menu.getByRole("menuitem", { name }).press("Enter");
  const detail = page.getByRole("dialog", { name });
  await expect(detail).toContainText(stamps[1]!);
  await expect(detail).not.toContainText(stamps[0]!);
  await expect(detail).toContainText("fixture-clock");
  await expect(detail).toContainText("2000000000 ns");
  await expect(detail).toContainText("1000 ns");
  await detail.screenshot({ path: info.outputPath("time-source.png") });
  await page.keyboard.press("Escape");
  await expect(rows.last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("switches timestamp format and precision without obscuring byte counts in a narrow view", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 760 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: false, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const fixture = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (fixture?.kind !== "source") throw new Error("Missing RX fixture");
  const stamp = "2026-11-08T05:06:07.123456789Z";
  await page.evaluate(
    (events) => window.workbenchFixture.emitRaw(events),
    ["1000", "200001001"].map((sourceMonoNs, index) => ({
      kind: "source",
      event: {
        ...fixture.event,
        eventSeq: String(index + 20),
        time: { ...fixture.event.time, sourceMonoNs, sourceWallTime: stamp },
        payload: {
          bytesBase64: "QQ==",
          byteStart: String(index),
          byteEnd: String(index + 1),
        },
      },
    })),
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const times = terminal.getByRole("log").locator('[data-direction="rx"] time');
  await expect(times).toHaveCount(2);
  await expect(times.first()).toHaveAttribute("datetime", stamp);
  await expect(times.first()).toHaveAttribute(
    "title",
    "Receive idle gap 100 ms · Host read · 1000 ns",
  );
  async function checkMetadata(mode: string) {
    for (const width of [320, 400, 720]) {
      await page.setViewportSize({ width, height: 760 });
      await expect(times.last()).toBeInViewport();
      await page.screenshot({
        path: info.outputPath(`time-${mode}-${width}.png`),
        animations: "disabled",
      });
      const fit = await times.last().evaluate((time) => {
        const count = time.nextElementSibling!;
        const a = time.getBoundingClientRect();
        const b = count.getBoundingClientRect();
        const log = time.closest('[role="log"]')!;
        const bounds = log.getBoundingClientRect();
        return {
          visible:
            time.scrollWidth <= time.clientWidth + 1 &&
            count.scrollWidth <= count.clientWidth + 1 &&
            Math.min(a.left, b.left) >= bounds.left - 1 &&
            Math.max(a.right, b.right) <= bounds.left + log.clientWidth + 1,
          separate: a.right <= b.left + 1 || a.bottom <= b.top + 1,
          inline: a.right <= b.left + 1 && Math.abs(a.top - b.top) < 2,
        };
      });
      expect.soft(fit.visible && fit.separate, mode + " " + width).toBe(true);
      if (width >= 400) expect(fit.inline).toBe(true);
    }
  }
  await checkMetadata("local");
  const options = terminal.getByRole("button", { name: "Display options" });
  const radio = (name: string) =>
    page.getByRole("radio", { name, exact: true });
  await options.click();
  await choose(page, "Time format", "UTC date and time");
  await radio("ns").click();
  await expect(times.first()).toHaveText("2026-11-08 05:06:07.123456Z");
  await expect(times.first()).toHaveAttribute(
    "title",
    "2026-11-08 05:06:07.123456Z\nReceive idle gap 100 ms · Host read · 1000 ns",
  );
  await choose(page, "Time format", "Custom UTC");
  const pattern = page.getByRole("textbox", { name: "Time pattern" });
  await expect(pattern).toHaveValue("YYYY-MM-DD HH:mm:ss");
  await pattern.fill("DD/MM/YYYY HH:mm:ss");
  await expect(times.first()).toHaveText("08/11/2026 05:06:07.123456Z");
  await pattern.fill("HH:xx:ss");
  await expect(pattern).toHaveAttribute("aria-invalid", "true");
  await expect(times.first()).toHaveText("2026-11-08 05:06:07.123456Z");
  await expect(
    page.getByText("Invalid pattern. Showing the default date and time."),
  ).toBeVisible();
  await pattern.fill("DD/MM/YYYY HH:mm:ss");
  await expect(pattern).not.toHaveAttribute("aria-invalid", "true");
  await expect(times.first()).toHaveText("08/11/2026 05:06:07.123456Z");
  await expect(times.first()).toHaveAttribute("datetime", stamp);
  await radio("ns").press("Escape");
  await expect(options).toBeFocused();
  await checkMetadata("utc");
  await options.click();
  await radio("Interval").click();
  await expect(pattern).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Time format" })).toHaveCount(
    0,
  );
  await radio("ms").click();
  await expect(times.last()).toHaveText("200.000001 ms");
  await radio("Absolute").click();
  await expect(radio("ns")).toBeChecked();
  await expect(pattern).toHaveValue("DD/MM/YYYY HH:mm:ss");
  await expect(times.last()).toHaveText("08/11/2026 05:06:07.123456Z");
  await choose(page, "Time format", "Local time only");
  await expect(pattern).toHaveCount(0);
  await expect(times.first()).toHaveText(/^\d{2}:\d{2}:\d{2}\.123456$/);
  await expect(times.last()).toHaveAttribute("datetime", stamp);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(1);
});

test("sets the live idle gap without reframing existing packets or restarting the reader", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const flows = log.locator('[data-direction="rx"]');
  const wallTime = (offset: number) => `2026-11-10T11:22:33.45${offset}Z`;
  const emit = async (start: number, sourceNs: string[]) => {
    const fixture = workbenchStreamItems().find(
      (item) => item.kind === "source" && item.event.kind === "rx",
    );
    if (fixture?.kind !== "source") throw new Error("Missing RX");
    const items = sourceNs.map((sourceMonoNs, index) => {
      const offset = start + index;
      return {
        kind: "source",
        event: {
          ...fixture.event,
          eventSeq: String(offset + 20),
          time: {
            ...fixture.event.time,
            sourceMonoNs,
            receivedWallTime: wallTime(offset),
          },
          payload: {
            bytesBase64: Buffer.from(String.fromCharCode(65 + offset)).toString(
              "base64",
            ),
            byteStart: String(offset),
            byteEnd: String(offset + 1),
          },
        },
      };
    });
    await page.evaluate(
      (events) => window.workbenchFixture.emitRaw(events),
      items,
    );
  };
  await emit(0, ["0", "50000000"]);
  await expect(flows).toHaveCount(1);
  await expect(flows.nth(0).locator(".workbench-payload")).toHaveText("AB");
  await expect(flows.nth(0).locator("time")).toHaveAttribute(
    "title",
    "Receive idle gap 100 ms · Host read · 1000 ns",
  );
  await expect(
    flows.nth(0).locator('.workbench-stream-meta [title="2 B"]'),
  ).toBeVisible();

  await terminal.getByRole("button", { name: "Display options" }).click();
  const threshold = page.getByRole("combobox", { name: "Receive idle gap" });
  await expect(threshold).toHaveText("100 ms");
  await expect(threshold).toHaveAccessibleDescription(
    /USB buffering can hide gaps/,
  );
  await threshold.press("Enter");
  await page.keyboard.press("Home");
  await expect(
    page.getByRole("option", { name: "1 ms", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(threshold).toBeFocused();
  await expect(threshold).toHaveText("100 ms");
  await expect(page.getByText(/USB buffering can hide gaps/)).toBeVisible();
  await choose(page, "Receive idle gap", "10 ms");
  await expect(threshold).toHaveText("10 ms");
  await threshold.press("Escape");

  await emit(2, ["51000000", "60999999", "70999999", "81000000"]);
  await expect(flows).toHaveCount(4);
  await expect(flows.nth(0).locator(".workbench-payload")).toHaveText("AB");
  await expect(flows.nth(1).locator(".workbench-payload")).toHaveText("CD");
  await expect(flows.nth(2).locator(".workbench-payload")).toHaveText("E");
  await expect(flows.nth(3).locator(".workbench-payload")).toHaveText("F");
  for (const [index, [bytes, lastOffset]] of (
    [
      [2, 1],
      [2, 3],
      [1, 4],
      [1, 5],
    ] as const
  ).entries()) {
    await expect(flows.nth(index).locator("time")).toHaveAttribute(
      "datetime",
      wallTime(lastOffset),
    );
    await expect(
      flows.nth(index).locator(`.workbench-stream-meta [title="${bytes} B"]`),
    ).toBeVisible();
  }
  await expect(flows.nth(1).locator("time")).toHaveAttribute(
    "title",
    "Receive idle gap 10 ms · Host read · 1000 ns",
  );

  await page.setViewportSize({ width: 360, height: 510 });
  await log.press("Enter");
  const name = en["workbench.contextRowTime"];
  for (const [index, gap] of [100, 10].entries()) {
    if (index) await page.keyboard.press("ArrowDown");
    await expect(flows.nth(index)).toBeFocused();
    await page.keyboard.press("Shift+F10");
    await page.getByRole("menuitem", { name }).press("Enter");
    const detail = page.getByRole("dialog", { name });
    await expect(detail).toContainText(wallTime(index * 2 + 1));
    await detail.screenshot({ path: info.outputPath("idle-" + gap + ".png") });
    await expect(detail).toContainText("Receive idle gap " + gap + " ms");
    await page.keyboard.press("Escape");
    await expect(flows.nth(index)).toBeFocused();
  }
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  // Intel Mac 单行接收基准曾在连续两批间隔 133.757 ms。
  await terminal.getByRole("button", { name: "Display options" }).click();
  await choose(page, "Receive idle gap", "1000 ms");
  await expect(threshold).toHaveText("1000 ms");
  await threshold.press("Escape");
  await emit(6, ["100000000", "233757000", "1233757000"]);
  await expect(flows).toHaveCount(6);
  await expect(flows.nth(4).locator(".workbench-payload")).toHaveText("GH");
  await expect(flows.nth(5).locator(".workbench-payload")).toHaveText("I");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

test("folds long receive messages until requested and shows only one bounded page", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const fixture = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (fixture?.kind !== "source") throw new Error("Missing RX fixture");
  const offset = 9_007_199_254_741_067n;
  const first = Buffer.alloc(65536, 65);
  first[first.length - 1] = 0xe4;
  const tail = Buffer.concat([
    Buffer.from([0xb8, 0xad]),
    Buffer.from("LONG-TAIL"),
  ]);
  const total = first.length + tail.length;
  const events = [first, tail].map((bytes, index) => {
    const start = index === 0 ? 0 : first.length;
    return {
      kind: "source",
      event: {
        ...fixture.event,
        eventSeq: String(Number(fixture.event.eventSeq) + index),
        time: {
          ...fixture.event.time,
          sourceMonoNs: String(index * 200_000_000 + 1),
        },
        payload: {
          bytesBase64: bytes.toString("base64"),
          byteStart: String(offset + BigInt(start)),
          byteEnd: String(offset + BigInt(start + bytes.length)),
          message: {
            messageId: "long-capture-record",
            messageType: "fixture",
            fragmentOffset: String(start),
            messageLength: String(total + 5),
          },
        },
      },
    };
  });
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    events,
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const detail = log.locator(".workbench-long-record");
  await expect(detail).toHaveCount(1);
  const summary = detail.getByRole("button", { name: /^Long record/i });
  await expect(summary).toContainText(total + "/" + (total + 5) + " B");
  await expect(summary).toContainText("fixture");
  await expect(summary).toContainText("Partial data");
  await expect(detail.locator("pre")).toHaveCount(0);

  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await holdEnter(page, summary);
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await expect(detail.getByRole("status")).toContainText("1/2");
  expect((await detail.locator("pre").textContent())?.length).toBe(65535);
  await detail.getByRole("button", { name: "Next record page" }).click();
  await expect(detail.getByRole("status")).toContainText(
    String(offset + 65536n),
  );
  await expect(detail.getByRole("status")).toContainText("2/2");
  await expect(detail.locator("pre")).toHaveText("中LONG-TAIL");
  await expect(
    detail.getByRole("button", { name: "Next record page" }),
  ).toBeDisabled();

  await summary.press("Space");
  await expect(detail.locator("pre")).toHaveCount(0);
  await summary.press("Enter");
  await expect(summary).toBeFocused();
  const originalViewport = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 620 });
  await expect(summary.locator("svg")).toBeVisible();
  const nav = detail.locator(".workbench-long-record-navigation");
  expect(
    await nav.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await detail.screenshot({ path: info.outputPath("record-resumed.png") });
  await expect(detail.getByRole("status")).toContainText("2/2");
  await expect(detail.locator("pre")).toHaveText("中LONG-TAIL");
  const previousPage = detail.getByRole("button", {
    name: "Previous record page",
  });
  await holdEnter(page, previousPage);
  await expect(previousPage).toBeFocused();
  await expect(previousPage).toBeDisabled();
  await expect(detail.getByRole("status")).toContainText("1/2");
  const nextPage = detail.getByRole("button", { name: "Next record page" });
  await nextPage.press("Enter");
  await expect(nextPage).toBeDisabled();
  await expect(nextPage).toBeFocused();
  await page.setViewportSize(originalViewport);
  const display = terminal.getByRole("button", {
    name: "Display options",
    exact: true,
  });
  await display.click();
  await page
    .getByRole("button", { name: en["workbench.split"], exact: true })
    .click();
  await page.keyboard.press("Escape");
  await expect(detail.getByRole("status")).toContainText("2/2");
  await expect(detail.locator("pre").first()).toHaveText("中LONG-TAIL");
  await expect(detail.locator("pre").last()).toHaveAttribute(
    "data-hex-byte-start",
    String(offset + 65536n),
  );
  await detail.screenshot({ path: info.outputPath("split-long.png") });

  const [left, right] = await payloadBounds(detail.locator("pre"));
  expect(right!.left).toBeGreaterThan(left!.right);
  expect(right!.top).toBe(left!.top);
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const hex = detail.locator("pre");
  await expect(hex).toContainText("B8 AD 4C 4F 4E 47");
  const selectStarter = () =>
    hex.evaluate((entry) => {
      const node = entry.firstChild;
      if (!node) throw new Error("Missing long record HEX page");
      document.getSelection()?.setBaseAndExtent(node, 0, node, 5);
    });
  await selectStarter();
  await terminal.getByRole("button", { name: "Inspect number" }).click();
  const inspector = page.getByRole("dialog", { name: "Inspect number" });
  await expect(inspector).toContainText("B8AD");
  await expect(inspector).toContainText(
    "Byte offset " + String(offset + 65536n),
  );
  await page.keyboard.press("Escape");

  await selectStarter();
  await terminal.getByRole("button", { name: "Byte selection" }).click();
  const copy = page.getByRole("dialog", { name: "Byte selection" });
  await choose(page, "Selection format", "HEX");
  await copy.getByRole("button", { name: "Copy", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
    )
    .toBe("B8 AD");
  await page.keyboard.press("Escape");

  await summary.press("Space");
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await expect(detail.locator("pre")).toHaveCount(0);
  await terminal.getByRole("button", { name: "Search bytes" }).click();
  const query = terminal.getByRole("textbox", { name: "Search bytes" });
  await query.fill("LONG-TAIL");
  const status = terminal
    .locator(".workbench-stream-search")
    .getByRole("status");
  await expect(status).toContainText("1/1");
  await expect(summary).toHaveAttribute("aria-expanded", "true");
  await expect(detail.getByRole("status")).toContainText("2/2");
  await expect(hex).toContainText("B8 AD 4C 4F 4E 47");
  expect(await status.innerText()).toContain("@" + String(offset + 65538n));
  const viewport = page.viewportSize()!;
  await page.setViewportSize({ width: 320, height: 720 });
  await expect(status).toBeInViewport({ ratio: 1 });
  await expect(hex).toBeInViewport();
  await page.screenshot({
    path: info.outputPath("search-long.png"),
    animations: "disabled",
  });
  expect(
    await status.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await page.setViewportSize(viewport);
  await expect(query).toBeFocused();
  await summary.press("Space");
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await query.press("Enter");
  await expect(detail.getByRole("status")).toContainText("2/2");
  await query.press("Escape");
  await expect(log.locator("[data-search-target]")).toHaveCount(0);
  await summary.press("Space");
  await expect(summary).toHaveAttribute("aria-expanded", "false");
  await terminal.getByRole("button", { name: "Record location" }).click();
  const location = page.getByRole("dialog", { name: "Record location" });
  await choose(page, "Locate by", "Event");
  await location
    .getByRole("textbox", { name: "Event", exact: true })
    .fill(events[1]!.event.eventSeq);
  await location.getByRole("button", { name: "Jump", exact: true }).click();
  await expect(location.getByRole("status")).toContainText(
    "Event " + events[1]!.event.eventSeq,
  );
  await page.keyboard.press("Escape");
  await expect(detail.getByRole("status")).toContainText("2/2");
  await expect(detail.getByRole("status")).toContainText(
    String(offset + 65536n),
  );
  await expect(hex).toContainText("B8 AD 4C 4F 4E 47");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

test("numbers display records and restores an exact copied event through filtering and eviction", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 530 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  const gap = {
    kind: "reader_gap",
    gap: {
      hostId: source.event.hostId,
      instanceEpoch: source.event.instanceEpoch,
      sessionId: source.event.sessionId,
      sessionEpoch: source.event.sessionEpoch,
      reason: "reader_overflow",
      missingEventRange: { start: "1", end: "10" },
    },
  };
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    [gap, ...packets(1, 36)],
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  await expect(log.locator('[data-direction="rx"]')).toHaveCount(36);
  const trigger = terminal.getByRole("button", { name: "Record location" });
  const panel = page.getByRole("dialog", { name: "Record location" });
  const target = log.locator('[data-location-target="true"]');
  await expect(log.locator(".workbench-stream-location")).toHaveCount(0);
  await trigger.click();
  await panel.getByRole("switch", { name: "Show record numbers" }).click();
  const jump = async (mode: string, value: string) => {
    await choose(page, "Locate by", mode);
    await panel.getByRole("textbox", { name: mode, exact: true }).fill(value);
    await panel.getByRole("button", { name: "Jump", exact: true }).click();
  };

  await jump("Packet", "1");
  await expect(target).toHaveAttribute("data-offset", "0");
  await expect(target.locator(".workbench-stream-location")).toContainText(
    "Packet 1",
  );
  await expect(target.locator(".workbench-stream-location")).toContainText(
    "Event 11",
  );
  await expect(panel.getByRole("status")).toContainText("Located line 2");
  await expect(target).toBeInViewport();

  await jump("Event", "32");
  await expect(target).toHaveAttribute("data-offset", "252");
  await expect(target).toBeInViewport();
  await panel.getByRole("button", { name: "Copy event location" }).click();
  const copied = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1));
  const expected =
    "SWB1 " +
    JSON.stringify([
      source.event.hostId,
      source.event.instanceEpoch,
      source.event.sessionId,
      source.event.sessionEpoch,
      "32",
      "252",
    ]);
  await expect.poll(copied).toBe(expected);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await terminal.getByRole("button", { name: "Search bytes" }).click();
  await chooseFilter(page, "Direction", "TX");
  await expect(log.locator('[data-direction="rx"]')).toHaveCount(0);
  await trigger.click();
  await jump("Copied location", expected);
  await expect(target).toHaveAttribute("data-offset", "252");
  await expect(target).toBeInViewport();
  await expect(panel.getByRole("status")).toContainText("Event 32");
  await jump("Line", "2");
  await expect(target).toHaveAttribute("data-offset", "0");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  await terminal
    .getByRole("button", { name: en["workbench.tools.clearView"], exact: true })
    .click();
  await expect(log.locator('[data-direction="rx"]')).toHaveCount(0);
  await trigger.click();
  await jump("Copied location", expected);
  await expect(panel.getByRole("status")).toHaveText(
    "This record is unavailable in the current history.",
  );
  await expect(target).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

function receiveMessageFixture() {
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source") throw new Error("Missing RX fixture");
  return (seq: number, bytes = Buffer.alloc(0), offset = 0) => ({
    kind: "source",
    event: {
      ...rx.event,
      eventSeq: String(seq),
      payload: {
        byteStart: String(offset),
        byteEnd: String(offset + bytes.length),
        bytesBase64: bytes.toString("base64"),
        message: {
          messageId: `packet-${seq}`,
          messageType: "binary",
          messageLength: String(bytes.length),
          fragmentOffset: "0",
        },
      },
    },
  });
}

for (const [language, theme, t] of [
  ["zh", "dark", zhCN],
  ["en", "light", en],
] as const) {
  test(`receive actions require a fresh key and return focus to the log (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 400, height: 680 });
    await seedWorkbenchFixture(page, {
      language,
      theme,
      sidebarCollapsed: false,
    });
    await page.goto("./#/");
    await page.getByRole("button", { name: /Virtual serial$/ }).click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    const log = page.getByRole("log");
    const toolbar = page.locator(".workbench-receive-toolbar");
    const freeze = toolbar.getByRole("button", {
      name: t["workbench.freeze"],
      exact: true,
    });
    const resume = toolbar.getByRole("button", {
      name: t["workbench.resume"],
      exact: true,
    });
    const clear = toolbar.getByRole("button", {
      name: t["workbench.tools.clearView"],
      exact: true,
    });
    const latest = page.getByRole("button", {
      name: t["workbench.returnToLatest"],
      exact: true,
    });
    const emit = (start: number, count: number) =>
      page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        packets(start, count),
      );
    await emit(1, 30);
    await expect(log).toContainText("packet-0030");
    await log.press("Home");
    async function checkFooter(state: "review" | "frozen") {
      const footer = page.locator(".workbench-stream-totals");
      for (const width of [400, 320]) {
        await page.setViewportSize({ width, height: 680 });
        await page.screenshot({
          path: info.outputPath(`${state}-${width}.png`),
          animations: "disabled",
        });
        const clipped = await footer.evaluate((row) => {
          const bounds = row.parentElement!.getBoundingClientRect();
          return Array.from(
            row.querySelectorAll<HTMLElement>(
              "button, .workbench-stream-status, .workbench-pending-count, [role=group]",
            ),
          )
            .filter((node) => {
              const rect = node.getBoundingClientRect();
              return (
                rect.left < bounds.left - 1 ||
                rect.right > bounds.right + 1 ||
                node.scrollWidth > node.clientWidth + 1
              );
            })
            .map((node) => node.getAttribute("aria-label") ?? node.textContent);
        });
        expect(clipped, `${state} at ${width}`).toEqual([]);
        expect(
          await log.evaluate((node) => node.scrollWidth - node.clientWidth),
        ).toBeLessThanOrEqual(1);
      }
      await page.setViewportSize({ width: 400, height: 680 });
    }
    await checkFooter("review");
    await expect(latest).toBeInViewport({ ratio: 1 });
    await latest.focus();
    await page.keyboard.down("Enter");
    await expect(log).toBeFocused();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(log).toHaveAttribute("data-following", "true");
    await expect(log).toBeFocused();
    await freeze.focus();
    await page.keyboard.down("Enter");
    await expect(resume).toBeFocused();
    await page.keyboard.down("Enter");
    await expect(resume).toBeFocused();
    await moveFocus(page, clear);
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(log).toContainText("packet-0030");
    await emit(31, 1);
    await expect(page.locator(".workbench-pending-count")).toBeVisible();
    await expect(log).not.toContainText("packet-0031");
    await checkFooter("frozen");
    await resume.press("Enter");
    await expect(log).toContainText("packet-0031");
    await expect(freeze).toBeFocused();
    await clear.focus();
    await page.keyboard.down("Enter");
    await expect(clear).toBeDisabled();
    await expect(log).toBeFocused();
    await emit(32, 1);
    await expect(log).toContainText("packet-0032");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await expect(log).toBeFocused();
    await expect(log).toContainText("packet-0032");
    await expect(log).not.toContainText("packet-0031");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("empty messages survive freeze and clear at the same RX offset", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const message = receiveMessageFixture();
  const deliver = (...items: ReturnType<typeof message>[]) =>
    page.evaluate((batch) => window.workbenchFixture.emitRaw(batch), items);

  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const empty = log.getByText(en["workbench.emptyMessage"], { exact: true });
  await deliver(message(11), message(12));
  await expect(empty).toHaveCount(2);
  await terminal
    .getByRole("button", { name: en["workbench.freeze"], exact: true })
    .click();
  await deliver(message(13));
  await expect(terminal.locator(".workbench-pending-count")).toBeVisible();
  await expect(empty).toHaveCount(2);
  await terminal
    .getByRole("button", { name: en["workbench.resume"], exact: true })
    .click();
  await expect(empty).toHaveCount(3);
  await terminal
    .getByRole("button", { name: en["workbench.tools.clearView"], exact: true })
    .click();
  await expect(empty).toHaveCount(0);
  await deliver(message(14), message(15, Buffer.from("next")));
  await expect(empty).toHaveCount(1);
  await expect(log.locator(".workbench-payload")).toHaveText("next");
});

test("copying adjacent messages keeps their HEX bytes but decodes each message separately", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const message = receiveMessageFixture();
  await page.evaluate(
    (batch) => window.workbenchFixture.emitRaw(batch),
    [
      message(11, Buffer.from("41e4", "hex")),
      message(12, Buffer.from("b8ad42", "hex"), 2),
    ],
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const fragments = ["A\uFFFD", "\uFFFD\uFFFDB"];
  await expect(
    terminal.getByRole("log").locator(".workbench-payload"),
  ).toHaveText(fragments);
  await terminal.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("button", { name: "ANSI terminal" }).click();
  await page.keyboard.press("Escape");
  const ansi = page.getByRole("region", { name: "ANSI terminal" });
  await expect(ansi.locator(".xterm-rows > div").first()).toHaveText(
    fragments.join(""),
  );
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const hex = terminal.getByRole("log").locator("[data-hex-source]");
  await expect(hex).toHaveCount(2);
  await hex.evaluateAll(([first, last]) => {
    const start = first?.firstChild;
    const end = last?.firstChild;
    if (!start || !end) throw new Error("Missing message selection endpoints");
    document.getSelection()?.setBaseAndExtent(start, 0, end, 8);
  });
  await terminal.getByRole("button", { name: "Byte selection" }).click();
  const panel = page.getByRole("dialog", { name: "Byte selection" });
  await expect(panel).toContainText("RX · 5 B");
  const copy = panel.getByRole("button", { name: "Copy", exact: true });
  const clipboard = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1));
  await choose(page, "Decoding", "UTF-8");
  await copy.click();
  await expect.poll(clipboard).toBe(fragments.join(""));
  await choose(page, "Selection format", "HEX");
  await copy.click();
  await expect.poll(clipboard).toBe("41 E4 B8 AD 42");
});

test("an incomplete RX character preserves records until a fresh search after resume", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const rx = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source") throw new Error("Missing RX fixture");
  const packet = (index: number, offset: number, bytes: Buffer) => ({
    kind: "source",
    event: {
      ...rx.event,
      eventSeq: String(30 + index),
      time: {
        ...rx.event.time,
        sourceMonoNs: String((index + 1) * 1_000_000_000),
      },
      payload: {
        bytesBase64: bytes.toString("base64"),
        byteStart: String(offset),
        byteEnd: String(offset + bytes.length),
      },
    },
  });
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    [
      packet(0, 0, Buffer.from("quiet\n")),
      packet(1, 6, Buffer.from([0x41, 0xe4, 0xb8])),
    ],
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  await expect(log).toContainText("quiet");
  await expect(log.locator('[data-offset="6"]')).toContainText("A");
  await terminal.getByRole("button", { name: "Search bytes" }).click();
  const query = terminal.getByRole("textbox", { name: "Search bytes" });
  const result = terminal
    .locator(".workbench-stream-search")
    .getByRole("status");
  await query.fill("中");
  await expect(result).toHaveText(en["workbench.searchPartial"]);
  await chooseFilter(page, "Match visibility", "Matching records only");
  await expect(log).toContainText("quiet");
  await expect(log.locator('[data-offset="6"]')).toContainText("A");

  await page.evaluate(
    (item) => window.workbenchFixture.emitRaw([item]),
    packet(2, 9, Buffer.from([0xad])),
  );
  await terminal
    .getByRole("button", { name: en["workbench.resume"], exact: true })
    .click();
  await expect(log).toContainText("中");
  await query.press("Enter");
  await expect(result).toContainText("1/1");
  await chooseFilter(page, "Match visibility", "Matching records only");
  await expect(log).not.toContainText("quiet");
  await expect(log).toContainText("中");
});

test("TX receipt state stays with its row through late settlement and keyboard review", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 720 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "打开 Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const outcomes = ["partial", "unknown", "rejected", "accepted"] as const;
  function sample(index: number, intent = false) {
    const item = txItem(
      intent ? "tx_intent" : "tx",
      String(index * 5),
      outcomes[index],
    );
    if (
      item.kind !== "source" ||
      (item.event.kind !== "tx_intent" && item.event.kind !== "tx")
    )
      throw new Error("Missing TX fixture");
    item.event.hostId = "workbench-gui-host";
    item.event.eventSeq = String(intent ? 1 : index + 2);
    item.event.time.sourceMonoNs = item.event.eventSeq;
    item.event.payload.operationId = "send-" + index;
    return item;
  }
  const emit = async (items: unknown[]) =>
    expect(
      await page.evaluate(
        (data) => window.workbenchFixture.emitRaw(data),
        items,
      ),
    ).toBe(1);
  await emit([sample(0, true)]);
  const log = page.getByRole("log");
  const tx = log.locator('[data-direction="tx"]');
  const trigger = tx.first().getByRole("button", { name: "回执", exact: true });
  const detail = page.getByRole("dialog", { name: "回执", exact: true });
  await expect(trigger).toBeVisible();
  await expect(tx.first().getByText("暂无回执", { exact: true })).toBeVisible();
  await expect(trigger).toHaveAccessibleDescription(/尚无回执.*\[0, 5\)/);
  await log.screenshot({ path: info.outputPath("receipt-pending.png") });
  await trigger.press("Enter");
  await expect(detail).toContainText(zhCN["workbench.awaitingReceipt"]);
  await emit(outcomes.map((_, i) => sample(i)));
  await expect(tx).toHaveCount(4);
  await expect(detail).toContainText("后端已接受字节: [0, 2)");
  await expect(detail).toContainText("后端未接纳字节: [2, 5)");
  await expect(detail).toContainText(zhCN["workbench.peerUnconfirmed"]);
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(tx.getByText("暂无回执", { exact: true })).toHaveCount(0);
  await expect(
    tx.nth(3).getByText(zhCN["workbench.accepted"], { exact: true }),
  ).toHaveCount(0);
  expect(
    await log.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await log.screenshot({ path: info.outputPath("receipt-results.png") });
  for (const [i, state] of outcomes.entries()) {
    const row = tx.nth(i);
    const label = zhCN[`workbench.${state}`];
    await expect(row).toHaveAttribute("data-outcome", state);
    if (state !== "accepted")
      await expect(row.getByText(label, { exact: true })).toBeVisible();
    await expect(
      row.getByRole("button", { name: "回执" }),
    ).toHaveAccessibleDescription(new RegExp(label));
  }
  const second = tx.nth(1).getByRole("button", { name: "回执" });
  await second.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await second.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(detail).toBeHidden();
  await holdEnter(page, second);
  await expect(detail).toContainText("后端已接受字节: [5, 7)");
  await expect(detail).toContainText("结果未知字节: [7, 10)");
  await expect(detail).not.toContainText(zhCN["workbench.unacceptedBytes"]);
  await detail.screenshot({ path: info.outputPath("receipt-unknown.png") });
  await page.keyboard.press("Escape");
  await expect(second).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("hiding TX discards the byte selection but keeps an identical RX and receipt", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 584 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "打开 Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const items = workbenchStreamItems();
  const rx = items.find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  const tx = items.find(
    (item) => item.kind === "source" && item.event.kind === "tx",
  );
  if (
    rx?.kind !== "source" ||
    rx.event.kind !== "rx" ||
    tx?.kind !== "source" ||
    tx.event.kind !== "tx"
  )
    throw new Error("Missing records");
  rx.event.payload.bytesBase64 = tx.event.payload.bytesBase64;
  rx.event.payload.byteEnd = tx.event.payload.byteEnd;
  const sample: unknown[] = items;
  await page.evaluate(
    (events: unknown[]) => window.workbenchFixture.emitRaw(events),
    sample,
  );
  const terminal = page.getByRole("region", {
    name: zhCN["workbench.terminal"],
    exact: true,
  });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = terminal.getByRole("log");
  const txRow = log.locator("[data-direction=tx]");
  const outgoing = txRow.locator("[data-hex-source]");
  const received = log.locator("[data-direction=rx] [data-hex-source]");
  const body = "53 54 41 54 55 53 3F";
  await expect(outgoing).toHaveText(body);
  await expect(received).toHaveText(body);
  await outgoing.evaluate((element) => {
    const text = element.firstChild!;
    document.getSelection()?.setBaseAndExtent(text, 0, text, 5);
  });
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(
    "53 54",
  );
  const display = terminal.getByRole("button", {
    name: zhCN["workbench.tools.displayOptions"],
  });
  await display.click();
  const toggle = page.getByRole("switch", {
    name: zhCN["workbench.showTransmitEcho"],
  });
  await toggle.press("Space");
  await expect(toggle).not.toBeChecked();
  await toggle.press("Escape");
  await expect(display).toBeFocused();
  await expect(outgoing).toHaveCount(0);
  await expect(received).toHaveText(body);
  await expect(
    txRow.getByRole("button", { name: zhCN["workbench.receipt"] }),
  ).toBeVisible();
  const hidden = txRow.getByText(zhCN["workbench.transmitHidden"]);
  await expect(hidden).toBeVisible();
  await terminal.screenshot({
    path: info.outputPath("direction-hidden-zh.png"),
  });
  await hidden.click({ button: "right" });
  const menu = page.getByRole("menu", {
    name: zhCN["workbench.receiveContext"],
  });
  for (const name of [
    zhCN["workbench.contextSend"],
    zhCN["workbench.contextCopyAs"],
  ])
    await expect(menu.getByRole("menuitem", { name })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  await page.keyboard.press("Escape");
  await display.click();
  await toggle.click();
  await toggle.press("Escape");
  await expect(outgoing).toHaveText(body);
  await expect(received).toHaveText(body);
  await expect(hidden).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("find reveals the exact text at the end of an unwrapped line after changing encoding", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 460, height: 650 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw Error("Missing RX fixture");
  const needle = "通道07";
  const prefix = needle + " / " + "DATA ".repeat(180) + "🔋";
  const line = prefix + needle;
  const bytes = Buffer.from(line, "utf16le");
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    [
      {
        kind: "source",
        event: {
          ...source.event,
          payload: {
            byteStart: "0",
            byteEnd: String(bytes.length),
            bytesBase64: bytes.toString("base64"),
          },
        },
      },
    ],
  );
  await choose(page, en["workbench.receiveEncoding"], "UTF-16 LE");
  await terminal
    .getByRole("button", { name: "Display options", exact: true })
    .click();
  const wrap = page.getByRole("switch", { name: "Wrap received text" });
  await wrap.click();
  await wrap.press("Escape");
  const payload = log.locator("[data-unwrapped]");
  await expect(payload).toHaveText(line);
  await terminal.getByRole("button", { name: "Search bytes" }).click();
  const input = terminal.getByRole("textbox", { name: "Search bytes" });
  await input.fill(needle);
  const result = terminal
    .locator(".workbench-stream-search")
    .getByRole("status");
  await expect(result).toContainText("1/2");
  await input.press("Enter");
  await expect(result).toContainText("2/2");
  await expect(result).toContainText("@" + String(prefix.length * 2));
  await expect
    .poll(() => payload.evaluate((el) => el.scrollLeft), { timeout: 2500 })
    .toBeGreaterThan(0);
  const marked = payload.locator("mark");
  await expect(marked).toHaveText(needle);
  await expect(marked).toBeInViewport({ ratio: 1 });
  await expect(input).toBeFocused();
  await page.screenshot({ path: info.outputPath("matched-tail.png") });
  await marked.evaluate((el) => window.getSelection()?.selectAllChildren(el));
  expect(await selectedCopy(payload)).toBe(needle);
  await input.focus();
  await page.setViewportSize({ width: 360, height: 650 });
  await expect(marked).toBeInViewport({ ratio: 1 });
  await input.press("Shift+Enter");
  await expect(result).toContainText("1/2");
  await expect(marked).toBeInViewport({ ratio: 1 });
  await expect.poll(() => payload.evaluate((el) => el.scrollLeft)).toBe(0);
  await payload.evaluate((el) => window.getSelection()?.selectAllChildren(el));
  expect(await selectedCopy(payload)).toBe(line);
  await input.fill("");
  await expect(marked).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("filters regex matches across receive records and isolates transmit search and view", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 550 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const fixtures = workbenchStreamItems();
  const rx = fixtures.find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  const tx = fixtures.find(
    (item) => item.kind === "source" && item.event.kind === "tx",
  );
  if (rx?.kind !== "source" || tx?.kind !== "source" || tx.event.kind !== "tx")
    throw new Error("Missing direction fixtures");
  const rows = [
    { input: "prefix HIT-", byteStart: 0, kind: "rx" },
    { input: "HIT-TX", byteStart: 0, kind: "tx" },
    { input: "END", byteStart: 11, kind: "rx" },
    { input: "quiet-rx", byteStart: 14, kind: "rx" },
    { input: "quiet-tx", byteStart: 6, kind: "tx" },
  ].map(({ input, kind, byteStart }, index) => {
    const event = kind === "rx" ? rx.event : tx.event;
    const start = String(byteStart);
    const end = String(byteStart + Buffer.byteLength(input));
    return {
      kind: "source",
      event: {
        ...event,
        eventSeq: String(30 + index),
        time: {
          ...event.time,
          sourceMonoNs: String((index + 1) * 1_000_000_000),
        },
        payload: {
          ...(kind === "tx" ? tx.event.payload : {}),
          bytesBase64: Buffer.from(input).toString("base64"),
          byteStart: start,
          byteEnd: end,
          ...(kind === "tx"
            ? {
                acceptedRanges: [
                  { start: "0", end: String(Buffer.byteLength(input)) },
                ],
              }
            : {}),
        },
      },
    };
  });
  await page.evaluate((items) => window.workbenchFixture.emitRaw(items), rows);

  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  const input = terminal.getByRole("textbox", { name: "Search bytes" });
  const search = terminal.getByRole("button", { name: "Search bytes" });
  const result = terminal
    .locator(".workbench-stream-search")
    .getByRole("status");
  const span = (direction: string, offset: number) =>
    log.locator(
      '[data-direction="' + direction + '"][data-offset="' + offset + '"]',
    );
  await expect(span("rx", 0)).toContainText("prefix HIT-");
  await expect(span("rx", 11)).toContainText("END");
  await expect(span("tx", 0)).toContainText("HIT-TX");
  await search.click();
  await chooseFilter(page, "Direction", "TX");
  await expect(span("rx", 0)).toHaveCount(0);
  await expect(span("tx", 6)).toContainText("quiet-tx");
  await expect(
    terminal.getByRole("group", { name: en["workbench.displayedRxBytes"] }),
  ).toContainText("0 B");
  await chooseFilter(page, "Direction", "Both directions");

  await terminal
    .getByRole("button", { name: en["workbench.searchRegex"] })
    .click();
  await input.fill("HIT-(END|TX)");
  await expect(result).toContainText("1/2");
  const targets = log.locator('[data-search-target="true"]');
  const offsets = () =>
    targets.evaluateAll((nodes) =>
      nodes.map((n) => [
        n.getAttribute("data-direction"),
        n.getAttribute("data-offset"),
      ]),
    );
  const capture = (name: string) =>
    page.screenshot({
      path: info.outputPath(name + ".png"),
      animations: "disabled",
    });
  await capture("search-rx");
  await expect(targets.locator("mark")).toHaveText(["HIT-", "END"]);
  expect.soft(await offsets()).toEqual([
    ["rx", "0"],
    ["rx", "11"],
  ]);
  expect.soft(await result.innerText()).toContain("@7");
  await input.press("Enter");
  await expect(result).toContainText("2/2");
  await capture("search-tx");
  await expect(targets.locator("mark")).toHaveText("HIT-TX");
  const display = terminal.getByRole("button", {
    name: en["workbench.tools.displayOptions"],
  });
  const toggle = page.getByRole("switch", {
    name: en["workbench.showTransmitEcho"],
  });
  const targetTx = span("tx", 0);
  await display.click();
  await toggle.click();
  await toggle.press("Escape");
  await expect(targetTx.locator(".workbench-payload")).toHaveCount(0);
  await expect(targetTx).not.toContainText("HIT-TX");
  await expect(
    targetTx.getByText(en["workbench.transmitHidden"]),
  ).toBeVisible();
  await expect(
    targetTx.getByRole("button", { name: en["workbench.receipt"] }),
  ).toBeVisible();
  await expect(result).toContainText("2/2");
  await capture("search-tx-hidden");
  await expect(result).toContainText(en["workbench.transmitHidden"]);
  const reveal = terminal.getByRole("button", {
    name: en["workbench.showTransmitEcho"],
  });
  await expect(reveal).toBeVisible();
  await input.press("Shift+Enter");
  await expect(result).toContainText("1/2");
  await expect(result).not.toContainText(en["workbench.transmitHidden"]);
  await expect(reveal).toBeVisible();
  await input.press("Enter");
  await expect(result).toContainText("2/2");
  await page.setViewportSize({ width: 340, height: 548 });
  await expect(reveal).toBeInViewport({ ratio: 1 });
  await capture("search-tx-narrow");
  const nextHit = terminal.getByRole("button", {
    name: en["workbench.find"],
    exact: true,
  });
  const txPosition = await nextHit.boundingBox();
  await nextHit.click();
  await expect(result).toContainText("1/2");
  expect(await nextHit.boundingBox()).toEqual(txPosition);
  await nextHit.click();
  await expect(result).toContainText("2/2");
  await reveal.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await expect(targetTx.locator(".workbench-payload")).toHaveCount(0);
  await reveal.press("Enter");
  await expect(input).toBeFocused();
  await expect(targetTx.locator(".workbench-payload")).toHaveText("HIT-TX");
  await expect(result).not.toContainText(en["workbench.transmitHidden"]);
  await expect(reveal).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.setViewportSize({ width: 720, height: 550 });
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await input.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
  await input.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await expect(result).toContainText("2/2");
  expect.soft(await offsets()).toEqual([["tx", "0"]]);
  expect.soft(await result.innerText()).toContain("@0");
  await expect(input).toBeFocused();
  await input.press("Shift+Enter");
  await expect(result).toContainText("1/2");
  await chooseFilter(page, "Match visibility", "Matching records only");
  await expect(span("rx", 0)).toContainText("prefix HIT-");
  await expect(span("rx", 11)).toContainText("END");
  await expect(span("tx", 0)).toContainText("HIT-TX");
  await expect(span("rx", 14)).toHaveCount(0);
  await expect(span("tx", 6)).toHaveCount(0);
  await expect(
    terminal.getByRole("group", { name: en["workbench.displayedRxBytes"] }),
  ).toContainText("14 B");
  await expect(
    terminal.getByRole("group", { name: en["workbench.displayedTxBytes"] }),
  ).toContainText("6 B");

  await chooseFilter(page, "Direction", "TX");
  await expect(result).toContainText("1/1");
  await expect(span("tx", 0)).toContainText("HIT-TX");
  await expect(span("rx", 11)).toHaveCount(0);
  await chooseFilter(page, "Match visibility", "Hide matching records");
  await expect(span("tx", 0)).toHaveCount(0);
  await expect(span("tx", 6)).toContainText("quiet-tx");

  await chooseFilter(page, "Direction", "Both directions");
  await expect(span("rx", 0)).toHaveCount(0);
  await capture("search-hidden");
  await expect(targets).toHaveCount(0);
  await expect(result).toHaveText("Hidden matches · 2");
  await expect(span("rx", 11)).toHaveCount(0);
  await expect(span("rx", 14)).toContainText("quiet-rx");
  await expect(
    terminal.getByRole("button", { name: en["workbench.find"], exact: true }),
  ).toBeDisabled();
  await chooseFilter(page, "Match visibility", "Show all records");
  await expect(targets).toHaveCount(2);
  await input.fill("[");
  await expect(result).toHaveText(en["workbench.searchInvalid"]);
  await expect(targets).toHaveCount(0);
  await expect(span("rx", 0)).toContainText("prefix HIT-");
  await expect(span("tx", 0)).toContainText("HIT-TX");
  await input.press("Escape");
  await expect(search).toBeFocused();
  await expect(
    log.locator('[data-direction="rx"], [data-direction="tx"]'),
  ).toHaveCount(5);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

test("copies and exports one HEX selection with exact offsets and explicit presentation", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  const offset = 9_007_199_254_741_021n;
  const events = [
    {
      bytes: "ff41e4",
      byteStart: offset,
      byteEnd: offset + 3n,
      mono: "1000000000",
      sourceTime: "2026-11-08T05:06:07.123456789Z",
      received: "2026-11-24T01:00:02.002Z",
    },
    {
      bytes: "b8ad4200",
      byteStart: offset + 3n,
      byteEnd: offset + 7n,
      mono: "3000000000",
      sourceTime: undefined,
      received: "2026-11-24T01:00:03.003Z",
    },
  ].map(({ bytes, byteStart, byteEnd, mono, sourceTime, received }, index) => ({
    kind: "source",
    event: {
      ...source.event,
      eventSeq: String(Number(source.event.eventSeq) + index),
      time: {
        ...source.event.time,
        sourceMonoNs: mono,
        sourceWallTime: sourceTime,
        receivedWallTime: received,
      },
      payload: {
        byteStart: byteStart.toString(),
        byteEnd: byteEnd.toString(),
        bytesBase64: Buffer.from(bytes, "hex").toString("base64"),
      },
    },
  }));
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    events,
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const trigger = terminal.getByRole("button", { name: "Byte selection" });
  const panel = page.getByRole("dialog", { name: "Byte selection" });
  await trigger.click();
  await expect(panel).toContainText("Up to 64 KiB");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  const log = terminal.getByRole("log");
  const hex = log.locator("[data-hex-source]");
  await expect(hex).toHaveCount(2);
  const selectBytes = () =>
    hex.evaluateAll(([first, last]) => {
      const start = first?.firstChild;
      const end = last?.firstChild;
      if (!start || !end) throw new Error("Missing HEX payload");
      document.getSelection()?.setBaseAndExtent(start, 3, end, 8);
    });

  await selectBytes();
  await cancelSelectionClick(page, trigger, log);
  await expect(panel).toBeHidden();
  await trigger.press("Enter");
  await expect(panel).toContainText("Up to 64 KiB");
  await expect(
    panel.getByRole("button", { name: "Copy", exact: true }),
  ).toHaveCount(0);
  await trigger.press("Escape");
  await expect(panel).toBeHidden();
  await expect(trigger).toBeFocused();

  const inspector = terminal.getByRole("button", { name: "Inspect number" });
  const numeric = page.getByRole("dialog", { name: "Inspect number" });
  await selectBytes();
  await cancelSelectionClick(page, inspector, log);
  await inspector.press("Space");
  await expect(numeric).toContainText("Select 1–8 contiguous bytes");
  await page.keyboard.press("Escape");
  await expect(inspector).toBeFocused();

  const options = terminal.getByRole("button", { name: "Display options" });
  const lowercase = page.getByRole("switch", { name: "Lowercase HEX" });
  await selectBytes();
  await cancelSelectionClick(page, options, log);
  await options.press("Enter");
  await lowercase.click();
  await expect(lowercase).toBeChecked();
  await page.keyboard.press("Escape");
  await expect(options).toBeFocused();
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe("");
  await options.click();
  await lowercase.click();
  await expect(lowercase).not.toBeChecked();
  await choose(page, "Time format", "Custom UTC");
  await page.getByRole("textbox", { name: "Time pattern" }).fill("HH:mm");
  await page.keyboard.press("Escape");
  await expect(log.locator("time").first()).toHaveText("05:06Z");

  await selectBytes();
  await trigger.click();
  await expect(panel).toContainText("RX · 5 B");
  const expectedCopies: string[] = [];
  const copy = async (expected: string) => {
    expectedCopies.push(expected);
    await panel.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(panel.getByRole("status")).toHaveText("Copied to clipboard");
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
      )
      .toBe(expected);
  };
  const copyAction = panel.getByRole("button", { name: "Copy", exact: true });
  const holdAcrossAction = async (action: Locator) => {
    await panel.focus();
    await page.keyboard.down("Enter");
    try {
      await action.focus();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
  };
  await holdAcrossAction(copyAction);
  expect(
    await page.evaluate(() => window.workbenchFixture.copiedLanInfo),
  ).toEqual([]);
  await choose(page, "Decoding", "UTF-8");
  await copy("A中B");
  await choose(page, "Decoding", "Latin-1");
  await copy("A\u00E4\u00B8\u00ADB");
  await choose(page, "Decoding", "UTF-8");
  await choose(page, "Selection format", "HEX");
  await copy("41 E4 B8 AD 42");
  await choose(page, "Selection format", "Base64");
  await copy("QeS4rUI=");
  await choose(page, "Selection format", "Python bytes");
  await copy('b"\\x41\\xE4\\xB8\\xAD\\x42"');
  await choose(page, "Selection format", "C array");
  await copy(
    "const unsigned char data[] = {\n  0x41, 0xE4, 0xB8, 0xAD, 0x42,\n};",
  );

  await choose(page, "Selection format", "Text with timestamps");
  const rest =
    "\tRX\t" +
    (offset + 1n).toString() +
    '\t"A"\n' +
    "2026-11-24T01:00:03.003Z\tRX\t" +
    (offset + 3n).toString() +
    '\t"中B"';
  await copy("2026-11-08T05:06:07.123456789Z" + rest);
  await choose(page, "Timestamp", "Received time");
  await copy("2026-11-24T01:00:02.002Z" + rest);

  const copied = await page.evaluate(
    () => window.workbenchFixture.copiedLanInfo,
  );
  expect(copied).toEqual(expectedCopies);
  await writeFile(
    info.outputPath("selection-copy.json"),
    JSON.stringify(
      {
        range: [(offset + 1n).toString(), (offset + 6n).toString()],
        bytes: "41 E4 B8 AD 42",
        copied,
      },
      null,
      2,
    ) + "\n",
  );

  await page.setViewportSize({ width: 420, height: 600 });
  const save = panel.getByRole("button", {
    name: /^Save /,
  });
  const saved = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports.at(-1));
  await choose(page, "Selection format", "HTML");
  await choose(page, "Export theme", "Dark");
  await expect(panel.locator("pre")).toContainText("41 E4 B8 AD 42");
  expect(
    await panel.evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
  ).toBe(true);
  await holdAcrossAction(save);
  expect(await saved()).toBeUndefined();
  await save.click();
  await expect(panel.getByRole("status")).toHaveText("Selection saved");
  const html = await saved();
  expect(html?.name).toBe(`serial-selection-rx-${offset + 1n}.html`);
  expect(html?.content).toContain(`[${offset + 1n}, ${offset + 6n})`);
  expect(html?.content).toContain("color-scheme:dark");
  expect(html?.content).toContain("|A...B|");

  await choose(page, "Selection format", "SVG");
  await choose(page, "Export theme", "Light");
  await expect(panel.locator("pre")).toContainText("|A...B|");
  await save.click();
  await expect(panel.getByRole("status")).toHaveText("Selection saved");
  const svg = await saved();
  expect(svg?.name).toBe(`serial-selection-rx-${offset + 1n}-p1.svg`);
  expect(svg?.content).toContain('fill="#ffffff"');
  expect(svg?.content).toContain("41 E4 B8 AD 42");
  if (!svg) throw new Error("Missing saved image");
  await info.attach("selection.svg", {
    body: svg.content,
    contentType: "image/svg+xml",
  });
  await panel.screenshot({
    path: info.outputPath("byte-selection-export.png"),
  });
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();

  const largeStart = offset + 7n;
  const finalPageBytes = Buffer.from('<&>"');
  const large = Buffer.concat([Buffer.alloc(1024, 0x5a), finalPageBytes]);
  const largeEnd = largeStart + BigInt(large.length);
  const finalStart = largeEnd - BigInt(finalPageBytes.length);
  await page.evaluate(
    (event) => window.workbenchFixture.emitRaw([{ kind: "source", event }]),
    {
      ...source.event,
      eventSeq: String(BigInt(source.event.eventSeq) + 2n),
      time: { ...source.event.time, sourceMonoNs: "5000000000" },
      payload: {
        byteStart: String(largeStart),
        byteEnd: String(largeEnd),
        bytesBase64: large.toString("base64"),
      },
    },
  );
  const longHex = log.locator(`[data-hex-byte-start="${largeStart}"]`);
  await expect(longHex).toHaveCount(1);
  await longHex.evaluate((element) => {
    const text = element.firstChild;
    if (!(text instanceof Text)) throw new Error("Missing selectable HEX text");
    document.getSelection()?.setBaseAndExtent(text, 0, text, text.length);
  });
  await trigger.click();
  await expect(panel).toContainText(`RX · ${large.length} B`);
  await choose(page, "Selection format", "SVG");
  await expect(save).toHaveText("Save page 1/2");
  await expect(panel).toContainText(en["workbench.selectionPreviewLimit"]);
  await page.setViewportSize({ width: 360, height: 395 });
  await expect(save).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: info.outputPath("byte-first-page.png") });
  await choose(page, "Image page", "2/2");
  await expect(
    panel.getByText(`2/2 · [${finalStart}, ${largeEnd})`),
  ).toBeVisible();
  await expect(panel.locator("pre")).toHaveText('3C 26 3E 22\n|<&>"|');
  await save.click();
  await expect(panel.getByRole("status")).toHaveText("Selection saved");
  await expect(panel).not.toContainText(en["workbench.selectionPreviewLimit"]);
  await expect(save).toBeFocused();
  await expect(save).toHaveText("Save page 2/2");
  await expect(save).toBeInViewport({ ratio: 1 });
  await panel.screenshot({ path: info.outputPath("byte-last-page.png") });
  const lastPageSvg = await saved();
  expect(lastPageSvg?.name).toBe(`serial-selection-rx-${largeStart}-p2.svg`);
  expect(lastPageSvg?.content).toContain('width="860" height="100"');
  expect(lastPageSvg?.content).toContain(`[${largeStart}, ${largeEnd})`);
  expect(lastPageSvg?.content).toContain(`2/2 · [${finalStart}, ${largeEnd})`);
  expect(lastPageSvg?.content).toContain("|&lt;&amp;&gt;&quot;|");
  expect(lastPageSvg?.content).not.toContain("5A 5A");

  await choose(page, "Selection format", "HTML");
  await expect(panel.getByRole("combobox", { name: "Image page" })).toHaveCount(
    0,
  );
  await save.click();
  await expect(panel.getByRole("status")).toHaveText("Selection saved");
  await expect(save).toHaveText("Save all pages (2)");
  await panel.screenshot({ path: info.outputPath("byte-all-pages.png") });
  await expect(panel).toContainText(en["workbench.selectionPreviewLimit"]);
  await expect(save).toBeInViewport({ ratio: 1 });
  const fullHtml = await saved();
  expect(fullHtml?.name).toBe(`serial-selection-rx-${largeStart}.html`);
  expect(fullHtml?.content).toContain(`1/2 · [${largeStart}, ${finalStart})`);
  expect(fullHtml?.content).toContain(`2/2 · [${finalStart}, ${largeEnd})`);
  expect(fullHtml?.content).toContain("5A 5A");
  expect(fullHtml?.content).toContain("|&lt;&amp;&gt;&quot;|");
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

test("HEX inspector distinguishes a reverse three-byte selection from its interpreted prefix", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "zh",
    theme: "dark",
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "打开 Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const input: unknown[] = workbenchStreamItems().filter(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  await page.evaluate((items) => window.workbenchFixture.emitRaw(items), input);
  const terminal = page.getByRole("region", {
    name: zhCN["workbench.terminal"],
    exact: true,
  });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const payload = terminal.getByRole("log").locator("[data-hex-source]");
  await expect(payload).toHaveText("4F 4B 0D 0A");
  await payload.evaluate((element) => {
    const node = element.firstChild!;
    document.getSelection()?.setBaseAndExtent(node, 11, node, 3);
  });
  const inspect = terminal.getByRole("button", {
    name: zhCN["workbench.inspectNumber"],
  });
  await inspect.click();
  const panel = page.getByRole("dialog", {
    name: zhCN["workbench.inspectNumber"],
  });
  await expect(panel).toContainText("4B 0D");
  await panel.screenshot({ path: info.outputPath("hex-three.png") });
  await expect(panel).toContainText("字节选区 3 B");
  await page.setViewportSize({ width: 340, height: 430 });
  await expect(panel).toBeInViewport({ ratio: 1 });
  expect(
    await panel.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(panel).toContainText("未参与解析");
  await expect(panel.locator("dd").nth(1)).toHaveText("0A");
  await expect(
    panel.getByRole("combobox", { name: zhCN["workbench.numberWidth"] }),
  ).toHaveAccessibleDescription(/未参与解析.*0A/);
  const order = panel.getByRole("combobox", {
    name: zhCN["workbench.checksumOrder"],
  });
  await choose(
    page,
    zhCN["workbench.checksumOrder"],
    zhCN["workbench.checksumLittleEndian"],
  );
  await expect(panel).toContainText("0D4B");
  await choose(page, zhCN["workbench.numberWidth"], "8");
  await expect(order).toBeDisabled();
  await expect(order).toHaveText("—");
  await expect(panel.locator("dd").nth(1)).toHaveText("0D 0A");
  await panel.screenshot({ path: info.outputPath("hex-byte.png") });
  await choose(page, zhCN["workbench.numberWidth"], "16");
  await expect(order).toHaveText(zhCN["workbench.checksumLittleEndian"]);
  await order.press("Enter");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(order).toBeFocused();
  await expect(panel).toBeVisible();
  await expect(panel).toContainText("0D4B");
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const selection = document.getSelection();
        return [
          selection?.toString(),
          selection?.anchorOffset,
          selection?.focusOffset,
        ];
      }),
    )
    .toEqual(["4B 0D 0A", 11, 3]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("HEX numeric inspector interprets selected raw bytes with explicit width and byte order", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: true,
    language: "en",
    motion: "full",
  });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  const start = 9_007_199_254_741_039n;
  await page.evaluate((item) => window.workbenchFixture.emitRaw([item]), {
    kind: "source",
    event: {
      ...source.event,
      payload: {
        byteStart: start.toString(),
        byteEnd: (start + 8n).toString(),
        bytesBase64: Buffer.from("80000000ffffffff", "hex").toString("base64"),
      },
    },
  });
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const inspect = terminal.getByRole("button", { name: "Inspect number" });
  await expect(inspect).toHaveCount(0);
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Inspect number" });
  await inspect.click();
  await expect(panel).toContainText("Select 1–8 contiguous bytes");
  await expect(panel).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();

  await terminal.getByRole("button", { name: "Display options" }).click();
  const ascii = page.getByRole("switch", { name: "Show ASCII column" });
  await ascii.click();
  await ascii.press("Escape");
  const hex = terminal.getByRole("log").locator("[data-hex-source]");
  await expect(hex).toContainText("80 00 00 00 FF FF FF FF");
  await hex.evaluate((entry) => {
    const node = entry.firstChild;
    if (!node || !node.textContent?.endsWith("........"))
      throw new Error("Missing ASCII column");
    const end = node.textContent.length;
    document.getSelection()?.setBaseAndExtent(node, end - 8, node, end);
  });
  await inspect.click();
  const value = (name: string) =>
    panel
      .locator("dt")
      .filter({ hasText: new RegExp("^" + name + "$") })
      .locator("xpath=following-sibling::dd[1]");
  await expect(value(en["workbench.numberSourceBytes"])).toHaveText(
    "80 00 00 00 FF FF FF FF",
  );
  await expect(panel).toContainText("Byte offset " + start.toString());
  await expect(value("HEX")).toHaveText("80000000FFFFFFFF");
  await panel.screenshot({ path: info.outputPath("hex-wide.png") });
  await expect(value("BIN")).toHaveCSS("user-select", "text");
  await value("BIN").selectText();
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(
    "1" + "0".repeat(31) + "1".repeat(32),
  );
  await expect(value("Unused bytes")).toHaveCount(0);

  await choose(page, "Width (bits)", "32");
  await expect(value(en["workbench.numberSourceBytes"])).toHaveText(
    "80 00 00 00",
  );
  await expect(value("Unused bytes")).toHaveText("FF FF FF FF");
  expect(await page.evaluate(() => document.getSelection()?.toString())).toBe(
    "",
  );
  await expect(value("Signed DEC")).toHaveText("-2147483648");
  await expect(value("Unsigned DEC")).toHaveText("2147483648");
  await expect(value("Float 32")).toHaveText("-0");
  await expect(value("BIN")).toHaveText("1" + "0".repeat(31));
  await expect(value("OCT")).toHaveText("20000000000");
  const order = panel.getByRole("combobox", { name: "Byte order" });
  await order.click();
  await expect(page.getByRole("listbox")).toHaveCSS("animation-name", "none");
  await page.keyboard.press("Escape");
  await expect(order).toBeFocused();
  await expect(order).toHaveAttribute("aria-expanded", "false");
  await expect(value("HEX")).toHaveText("80000000");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await choose(page, "Byte order", "Low byte first");
  // 确认后不等待退场，下一次 Esc 应能直接退出检查器。
  expect(await page.locator('[data-slot="select-content"]').count()).toBe(0);
  await expect(value("HEX")).toHaveText("00000080");
  await expect(value("Signed DEC")).toHaveText("128");
  await expect(value(en["workbench.numberSourceBytes"])).toHaveText(
    "80 00 00 00",
  );
  await page.keyboard.press("Escape");
  await expect(inspect).toBeFocused();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

test("HEX formatting restores a cross-line byte selection across case, grouping and ASCII changes", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 460 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);

  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing RX fixture");
  const offset = "9007199254741018";
  const bytes = Buffer.from("415a207e00ff0a6132427f21", "hex");
  await page.evaluate((item) => window.workbenchFixture.emitRaw([item]), {
    kind: "source",
    event: {
      ...source.event,
      payload: {
        byteStart: offset,
        byteEnd: (BigInt(offset) + BigInt(bytes.length)).toString(),
        bytesBase64: bytes.toString("base64"),
      },
    },
  });
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  const payload = terminal
    .getByRole("log")
    .locator('[data-offset="' + offset + '"] [data-hex-source]');
  await expect(payload).toHaveText("41 5A 20 7E 00 FF 0A 61 32 42 7F 21");
  const select = async (start: number, end: number) =>
    payload.evaluate(
      (element, range) => {
        if (!element.firstChild) throw new Error("Missing HEX text node");
        element.ownerDocument
          .getSelection()
          ?.setBaseAndExtent(
            element.firstChild,
            range.start,
            element.firstChild,
            range.end,
          );
      },
      { start, end },
    );
  const selection = () =>
    page.evaluate(() => window.getSelection()?.toString());

  await select(18, 26);
  await expect.poll(selection).toBe("0A 61 32");
  const options = terminal.getByRole("button", { name: "Display options" });
  await options.click();
  const menu = page.getByRole("dialog", { name: "Display options" });
  await expect(menu).toBeVisible();
  await expect
    .poll(() =>
      menu.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return (
          bounds.top >= 0 &&
          bounds.bottom <= innerHeight &&
          element.scrollHeight > element.clientHeight
        );
      }),
    )
    .toBe(true);
  expect(
    await menu.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await choose(page, "HEX bytes per line", "8");
  await choose(page, "HEX bytes per group", "4");
  await page.getByRole("switch", { name: "Lowercase HEX" }).click();
  await page.getByRole("switch", { name: "Show HEX addresses" }).click();
  const ascii = page.getByRole("switch", { name: "Show ASCII column" });
  await ascii.click();
  const lineWidth = menu.getByRole("combobox", {
    name: en["workbench.hexColumns"],
  });
  await expect(lineWidth).toHaveAccessibleDescription(
    en["workbench.hexFitHint"],
  );
  await expect(
    menu.getByRole("switch", { name: en["workbench.wrapReceiveText"] }),
  ).toHaveCount(0);
  await lineWidth.scrollIntoViewIfNeeded();
  await menu.screenshot({ path: info.outputPath("hex-display.png") });
  await ascii.press("Escape");
  await expect(options).toBeFocused();
  const displayed =
    "002000000000001a  415a207e 00ff0a61  AZ ~...a\n0020000000000022  32427f21" +
    " ".repeat(11) +
    "2B.!";
  await expect.poll(() => payload.textContent()).toBe(displayed);
  await expect.poll(selection).toBe("0a61  AZ ~...a\n0020000000000022  32");

  await select(displayed.lastIndexOf("2B.!") + 1, displayed.indexOf("AZ") + 6);
  await options.click();
  await ascii.click();
  await ascii.press("Escape");
  await expect.poll(selection).toBe("0a61\n0020000000000022  32");
  await expect
    .poll(() =>
      page.evaluate(() => {
        const selected = window.getSelection();
        return Boolean(
          selected && selected.anchorOffset > selected.focusOffset,
        );
      }),
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
});

test("Tab skips receive payloads and Enter reviews text and HEX in the current row", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    packets(1, 40, 96),
  );
  const terminal = page.getByRole("region", { name: "Receive", exact: true });
  const log = terminal.getByRole("log");
  await expect(log).toContainText("packet-0040");
  const options = terminal.getByRole("button", {
    name: "Display options",
    exact: true,
  });
  await options.click();
  await page.getByRole("switch", { name: "Wrap received text" }).click();
  await page
    .getByRole("button", { name: en["workbench.split"], exact: true })
    .click();
  await choose(page, "HEX bytes per line", "16");
  const columns = page.getByRole("combobox", { name: "HEX bytes per line" });
  await expect(columns).toHaveAttribute("aria-expanded", "false");
  await columns.press("Escape");
  await expect(options).toBeFocused();
  await expect(log.locator('[data-offset="3744"]')).toBeInViewport();
  await page.keyboard.press("Shift+F6");
  await expect(log).toBeFocused();
  const top = await firstVisibleOffset(log);
  expect(top).toBeDefined();
  await page.keyboard.press("Tab");
  expect(await log.evaluate((el) => el.contains(document.activeElement))).toBe(
    false,
  );
  await page.keyboard.press("Shift+Tab");
  await expect(log).toBeFocused();
  expect(await firstVisibleOffset(log)).toBe(top);
  await page.keyboard.press("Enter");
  const row = log.locator(`[data-offset="${top}"]`);
  await expect(row).toBeFocused();
  await page.keyboard.press("ArrowUp");
  const previous = log.locator(`[data-offset="${Number(top) - 96}"]`);
  await expect(previous).toBeFocused();
  const text = previous.locator("[data-unwrapped]");
  const hex = previous.locator("[data-hex-grouped]");
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(text).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => text.evaluate((el) => el.scrollLeft))
    .toBeGreaterThan(0);
  await page.keyboard.press("Enter");
  await expect(hex).toBeFocused();
  await expect(hex).toBeInViewport();
  await page.screenshot({ path: info.outputPath("review-body.png") });
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(hex).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(previous).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(log).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  const checkPosition = async () => {
    await expect(log).toHaveAttribute("data-following", "false");
    const position = await firstVisibleOffset(log);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await expect(log).toBeFocused();
    expect(await firstVisibleOffset(log)).toBe(position);
  };
  await checkPosition();
  await page.keyboard.press("Home");
  await expect.poll(() => firstVisibleOffset(log)).toBe("0");
  await checkPosition();
  await auditAccessibility(page, info, "receive-review");
});

function payloadBounds(locator: Locator) {
  return locator.evaluateAll((nodes) =>
    nodes.map((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return { left, right, top, bottom };
    }),
  );
}

test("split view aligns raw text and HEX across records and keeps both readable when narrow", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1080, height: 680 });
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "打开 Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const samples = ["OK", "27.5 °C", "0123456789ABCDEF".repeat(4)];
  let start = 0;
  const item = workbenchStreamItems().find(
    (entry) => entry.kind === "source" && entry.event.kind === "rx",
  );
  if (item?.kind !== "source") throw new Error("Missing RX fixture");
  const data: unknown[] = samples.map((sample, index) => {
    const bytes = Buffer.from(sample);
    const payload = {
      bytesBase64: bytes.toString("base64"),
      byteStart: String(start),
      byteEnd: String(start + bytes.length),
    };
    start += bytes.length;
    return {
      ...item,
      event: {
        ...item.event,
        eventSeq: String(index + 1),
        time: { ...item.event.time, sourceMonoNs: String(index * 200_000_000) },
        payload,
      },
    };
  });
  await page.evaluate((items) => window.workbenchFixture.emitRaw(items), data);
  const display = page.getByRole("button", {
    name: zhCN["workbench.tools.displayOptions"],
    exact: true,
  });
  const split = page.getByRole("button", {
    name: zhCN["workbench.split"],
    exact: true,
  });
  await display.click();
  await holdEnter(page, split);
  await expect(split).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(display).toBeFocused();
  const log = page.getByRole("log");
  const rows = log.locator('[data-direction="rx"]');
  await expect(rows).toHaveCount(3);
  await log.screenshot({ path: info.outputPath("split-wide.png") });
  const text = rows.locator(".workbench-payload:not([data-hex-source])");
  const hex = rows.locator("[data-hex-source]");
  const wideText = await payloadBounds(text);
  const wideHex = await payloadBounds(hex);
  await page.setViewportSize({ width: 368, height: 780 });
  await log.screenshot({ path: info.outputPath("split-narrow.png") });
  const narrowText = await payloadBounds(text);
  const narrowHex = await payloadBounds(hex);
  for (const [i, sample] of samples.entries()) {
    expect(wideHex[i]!.left).toBe(wideHex[0]!.left);
    expect(wideHex[i]!.left - wideText[i]!.right).toBeGreaterThanOrEqual(6);
    expect(Math.abs(wideText[i]!.top - wideHex[i]!.top)).toBeLessThan(2);
    expect(narrowHex[i]!.top).toBeGreaterThanOrEqual(narrowText[i]!.bottom);
    expect(await text.nth(i).textContent()).toBe(sample);
    expect(
      (await hex.nth(i).textContent())?.replaceAll(" ", "").toLowerCase(),
    ).toBe(Buffer.from(sample).toString("hex"));
  }
  expect(
    await log.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  await display.click();
  const ansi = page.getByRole("button", {
    name: zhCN["workbench.ansiScreen"],
    exact: true,
  });
  await ansi.click();
  await expect(split).toHaveAttribute("aria-pressed", "false");
  await split.press("Enter");
  await expect(ansi).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await expect(hex.nth(1)).toHaveAttribute("data-hex-byte-start", "2");
  await page
    .getByRole("region", { name: zhCN["workbench.terminal"], exact: true })
    .getByRole("radio", { name: "HEX", exact: true })
    .click();
  await expect(hex.nth(1)).toHaveAttribute("data-hex-byte-start", "2");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("receive text and HEX line layout preserve the raw bytes and their offset", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 600 });
  await seedWorkbenchFixture(page, { sidebarCollapsed: true, language: "en" });
  await page.goto("./#/");
  await page.getByRole("button", { name: "Open Virtual serial" }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = "packet-0001\n".padEnd(243, "0");
  const transmit = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "tx",
  );
  if (!transmit) throw new Error("Missing TX fixture");
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    [transmit, ...packets(1, 1, 243)],
  );

  const terminal = page.getByRole("region", {
    name: en["workbench.terminal"],
    exact: true,
  });
  const log = terminal.getByRole("log");
  const row = log.locator('[data-direction="rx"][data-offset="0"]');
  const body = row.locator(".workbench-payload");
  await expect(body).toHaveCSS("white-space", "pre-wrap");
  const options = terminal.getByRole("button", {
    name: "Display options",
    exact: true,
  });
  await options.click();
  await expect(
    page.getByRole("combobox", { name: en["workbench.hexColumns"] }),
  ).toHaveCount(0);
  const wrap = page.getByRole("switch", { name: "Wrap received text" });
  await expect(wrap).toBeChecked();
  await wrap.click();
  await expect(wrap).not.toBeChecked();
  await wrap.press("Escape");
  await expect(options).toBeFocused();
  await expect(body).toHaveCSS("white-space", "pre");
  expect(await body.textContent()).toBe(source);
  expect(
    await body.evaluate((element) => element.scrollWidth - element.clientWidth),
  ).toBeGreaterThan(0);

  await terminal.getByRole("radio", { name: "HEX", exact: true }).click();
  await options.click();
  await choose(page, "HEX bytes per line", "8");
  const hex = row.locator('[data-hex-grouped="true"]');
  await expect(hex).toHaveCSS("white-space", "pre");
  const lines = (await hex.textContent())?.split("\n") ?? [];
  expect(lines.map((line) => line.split(" ").length)).toEqual([
    ...Array<number>(30).fill(8),
    3,
  ]);
  expect(lines.join(" ").replaceAll(" ", "").toLowerCase()).toBe(
    Buffer.from(source).toString("hex"),
  );
  const tx = log.locator('[data-direction="tx"]');
  const txBody = tx.locator('[data-hex-grouped="true"]');
  await expect(txBody).toBeVisible();
  await page.getByRole("switch", { name: "Show outgoing bytes" }).click();
  await expect(txBody).toHaveCount(0);
  await expect(tx.getByText(en["workbench.transmitHidden"])).toBeVisible();
  await expect(hex).toBeVisible();
  await expect(
    tx.getByRole("button", { name: en["workbench.receipt"] }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(log).toHaveAttribute("data-following", "true");
  await expect(options).toBeFocused();
  await hex.evaluate((element) => element.focus({ preventScroll: true }));
  await expect(hex).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(log).toHaveAttribute("data-following", "true");
  const top = () => log.evaluate((element) => element.scrollTop);
  await expect.poll(top).toBeGreaterThan(50);
  const bottom = await top();
  await page.keyboard.press("PageUp");
  await expect.poll(top).toBeLessThan(bottom - 40);
  await expect(log).toHaveAttribute("data-following", "false");
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    packets(2, 1, 243),
  );
  await expect(
    log.locator('[data-direction="rx"][data-offset="243"]'),
  ).toBeVisible();
  await expect(log).toHaveAttribute("data-following", "false");
  expect(await top()).toBeLessThan(bottom - 40);
  const latest = terminal.getByRole("button", {
    name: en["workbench.returnToLatest"],
  });
  await latest.click();
  await expect(log).toHaveAttribute("data-following", "true");
  await expect.poll(top).toBeGreaterThan(bottom);
  await hex.evaluate((element) => element.focus({ preventScroll: true }));
  await page.keyboard.press("Shift+Space");
  await expect(latest).toBeVisible();
  await expect(log).toHaveAttribute("data-following", "false");

  await page.keyboard.press("Shift+F6");
  await expect(log).toBeFocused();
  await page.keyboard.press("Tab");
  const receipt = tx.getByRole("button", { name: en["workbench.receipt"] });
  await expect(receipt).toBeFocused();
  await page.keyboard.press("Tab");
  expect(await log.evaluate((el) => el.contains(document.activeElement))).toBe(
    false,
  );
  await page.keyboard.press("Shift+Tab");
  await expect(receipt).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(log).toBeFocused();
});

test("copy feedback leaves room to return to latest while reviewing a narrow log", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: false });
  await page.goto("./#/");
  await page.getByRole("button", { name: /Virtual serial$/ }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const log = page.getByRole("log");
  const latest = page.getByRole("button", {
    name: en["workbench.returnToLatest"],
    exact: true,
  });
  await page.evaluate(
    (items) => window.workbenchFixture.emitRaw(items),
    packets(1, 30),
  );
  await expect(log).toContainText("packet-0030");
  await log.press("Home");
  await expect(latest).toBeVisible();
  const offset = await firstVisibleOffset(log);
  const bounds = await latest.boundingBox();
  const payload = log.locator(".workbench-payload").first();
  await payload.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await expectCopyAsText(page, (await payload.textContent())!);
  const feedback = page.getByText(en["workbench.copyDone"], { exact: true });
  await expect(feedback).toBeVisible();
  await expect(log).toBeFocused();
  await page.screenshot({
    path: info.outputPath("copy-review-320.png"),
    animations: "disabled",
  });
  await expect(latest).toBeInViewport({ ratio: 1 });
  expect(await latest.boundingBox()).toEqual(bounds);
  await expect(feedback).toBeInViewport({ ratio: 1 });
  const hint = (await feedback.boundingBox())!;
  expect(hint.y + hint.height).toBeLessThanOrEqual(bounds!.y);
  await expect(feedback).toBeHidden();
  await expect(log).toBeFocused();
  expect(await firstVisibleOffset(log)).toBe(offset);
  await latest.press("Enter");
  await expect(log).toHaveAttribute("data-following", "true");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("small upward scrolling keeps the latest button available throughout history review", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    packets(1, 40),
  );
  const log = page.getByRole("log");
  await expect(log).toContainText("packet-0040");
  await expect
    .poll(() =>
      log.evaluate(
        (element) =>
          element.scrollHeight - element.scrollTop - element.clientHeight,
      ),
    )
    .toBeLessThanOrEqual(1);
  const latest = page.getByRole("button", {
    name: en["workbench.returnToLatest"],
    exact: true,
  });
  await log.hover();
  const endTop = await log.evaluate((element) => element.scrollTop);
  for (const delta of [-8, -8, -12, -32]) {
    const previousTop = await log.evaluate((element) => element.scrollTop);
    await page.mouse.wheel(0, delta);
    await expect
      .poll(() => log.evaluate((element) => element.scrollTop))
      .toBeLessThan(previousTop - 4);
    await expect(latest).toBeVisible();
  }
  expect(await log.evaluate((element) => element.scrollTop)).toBeLessThan(
    endTop - 40,
  );
  await log.press("Control+End");
  await expect(latest).toBeHidden();
});

for (const sample of [
  { language: "zh", theme: "dark", width: 1400, height: 925 },
  { language: "en", theme: "light", width: 720, height: 600 },
] as const)
  test(`reviewing receive history stays live and pending data is explained in the totals (${sample.language})`, async ({
    page,
  }, info) => {
    const words = sample.language === "zh" ? zhCN : en;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, { ...sample, sidebarCollapsed: true });
    await page.goto("./#/");
    await page
      .getByRole("button", {
        name: `${words["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    const log = page.getByRole("log");
    const footer = page.locator(".workbench-stream-totals");
    const footerHeight = (await footer.boundingBox())!.height;
    for (let start = 1; start <= 40; start += 10) {
      await page.evaluate(
        (items: unknown[]) => window.workbenchFixture.emitRaw(items),
        packets(start, 10),
      );
      await expect(log).toContainText(
        `packet-${String(start + 9).padStart(4, "0")}`,
      );
      await expect
        .poll(() =>
          log.evaluate(
            (element) =>
              element.scrollHeight - element.scrollTop - element.clientHeight,
          ),
        )
        .toBeLessThanOrEqual(24);
    }
    await log.hover();
    const endTop = await log.evaluate((element) => element.scrollTop);
    await page.mouse.wheel(0, -180);
    const latest = footer.getByRole("button", {
      name: words["workbench.returnToLatest"],
      exact: true,
    });
    await expect(latest).toBeVisible();
    await expect
      .poll(() => log.evaluate((element) => element.scrollTop))
      .toBeLessThan(endTop - 100);
    const previousTop = await log.evaluate((element) => element.scrollTop);
    for (let start = 41; start <= 60; start += 10) {
      await page.evaluate(
        (items: unknown[]) => window.workbenchFixture.emitRaw(items),
        packets(start, 10),
      );
      await expect(log).toContainText(
        `packet-${String(start + 9).padStart(4, "0")}`,
      );
    }
    await expect(
      page.getByRole("button", {
        name: words["workbench.freeze"],
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: words["workbench.resume"],
        exact: true,
      }),
    ).toHaveCount(0);
    await expect(footer).toContainText(
      words["workbench.newUpdates"].replace("{count}", "20"),
    );
    expect((await footer.boundingBox())!.height).toBe(footerHeight);
    await expect(latest).toHaveText(
      words["workbench.newUpdates"].replace("{count}", "20"),
    );
    expect(
      Math.abs(
        (await log.evaluate((element) => element.scrollTop)) - previousTop,
      ),
    ).toBeLessThanOrEqual(2);
    await page.screenshot({ path: info.outputPath("viewing-history.png") });
    await latest.click();
    await expect(latest).toBeHidden();
    await expect
      .poll(() =>
        log.evaluate(
          (element) =>
            element.scrollHeight - element.scrollTop - element.clientHeight,
        ),
      )
      .toBeLessThanOrEqual(24);

    // Reaching the end by native scrolling also restores following.
    await log.hover();
    await page.mouse.wheel(0, -180);
    await expect(latest).toBeVisible();
    await log.press("Control+End");
    await expect(latest).toBeHidden();
    await page
      .getByRole("button", { name: words["workbench.freeze"], exact: true })
      .click();
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      packets(61, 7),
    );
    await expect(log).not.toContainText("packet-0067");
    await expect(footer).toContainText(words["workbench.displayPaused"]);
    await expect(footer).toContainText(
      words["workbench.pendingUpdates"].replace("{count}", "7"),
    );
    expect((await footer.boundingBox())!.height).toBe(footerHeight);
    await expect(page.getByText("+7", { exact: true })).toHaveCount(0);
    expect(
      await footer.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: info.outputPath("paused-display-footer.png"),
    });
    await page
      .getByRole("button", { name: words["workbench.resume"], exact: true })
      .click();
    await expect(log).toContainText("packet-0067");
    await expect(footer).not.toContainText(words["workbench.displayPaused"]);
    // Large, wrapped rows settle their browser layout after the initial append.
    // Both live following and reading history must survive those later resizes.
    for (let sequence = 68; sequence <= 70; sequence++) {
      await page.evaluate(
        (items: unknown[]) => window.workbenchFixture.emitRaw(items),
        packets(sequence, 1, 16384, 804 + (sequence - 68) * 16384),
      );
      await expect(log).toContainText(
        `packet-${String(sequence).padStart(4, "0")}`,
      );
      await expect
        .poll(() =>
          log.evaluate(
            (element) =>
              element.scrollHeight - element.scrollTop - element.clientHeight,
          ),
        )
        .toBeLessThanOrEqual(24);
    }
    await log.hover();
    const largeEndTop = await log.evaluate((element) => element.scrollTop);
    await page.mouse.wheel(0, -240);
    await expect(latest).toBeVisible();
    await expect
      .poll(() => log.evaluate((element) => element.scrollTop))
      .toBeLessThan(largeEndTop - 120);
    const largeTop = await log.evaluate((element) => element.scrollTop);
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      packets(71, 1, 16384, 804 + 3 * 16384),
    );
    await expect(log).toContainText("packet-0071");
    await expect(
      page.getByRole("button", {
        name: words["workbench.freeze"],
        exact: true,
      }),
    ).toBeVisible();
    expect(
      Math.abs((await log.evaluate((element) => element.scrollTop)) - largeTop),
    ).toBeLessThanOrEqual(2);
    await latest.click();
    await expect
      .poll(() =>
        log.evaluate(
          (element) =>
            element.scrollHeight - element.scrollTop - element.clientHeight,
        ),
      )
      .toBeLessThanOrEqual(24);
    const options = page.getByRole("button", {
      name: words["workbench.tools.displayOptions"],
      exact: true,
    });
    await options.click();
    await choose(page, words["workbench.historyRecords"], /^10(?: |$)/);
    await options.click();
    await log.hover();
    await page.mouse.wheel(0, -40);
    await expect(latest).toBeVisible();
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      packets(72, 2, 12, 804 + 4 * 16384),
    );
    await expect(latest).toHaveText(
      words["workbench.newUpdates"].replace("{count}", "2"),
    );
    await expect(
      footer.getByText(words["workbench.historyTrimmed"], { exact: true }),
    ).toBeVisible();
    expect((await footer.boundingBox())!.height).toBe(footerHeight);
    expect(
      await footer.evaluate(
        (element) => element.scrollWidth <= element.clientWidth,
      ),
    ).toBe(true);
    const spacing = await page.locator(".workbench").evaluate((root) => {
      const rect = (selector: string) => {
        const element = root.querySelector(selector);
        if (!element)
          throw new Error(`Missing receive spacing region ${selector}`);
        return element.getBoundingClientRect();
      };
      const row = rect(".workbench-stream-row:last-child");
      const time = rect(".workbench-stream-row:last-child time");
      const message = rect(
        ".workbench-stream-row:last-child .workbench-stream-content",
      );
      const bytes = rect(
        ".workbench-stream-row:last-child .workbench-stream-meta > span",
      );
      const receive = rect(".workbench-receive-frame");
      const receivedBytes = rect(".workbench-stream-totals > span:last-child");
      const draft = rect(".workbench-draft-frame");
      const draftBytes = rect(".workbench-draft-bytes");
      return {
        timestampInset: row.bottom - time.bottom,
        receiveInset: receive.bottom - receivedBytes.bottom,
        draftInset: draft.bottom - draftBytes.bottom,
        messageGap: time.top - message.bottom,
        byteGap: bytes.left - time.right,
        receiveFooterHeight: rect(".workbench-stream-totals").height,
        draftFooterHeight: draft.bottom - rect(".workbench-draft").bottom,
      };
    });
    await info.attach("receive-spacing", {
      body: JSON.stringify(spacing),
      contentType: "application/json",
    });
    expect(
      Math.abs(spacing.timestampInset - spacing.draftInset),
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(spacing.receiveInset - spacing.draftInset),
    ).toBeLessThanOrEqual(0.5);
    expect(Math.abs(spacing.messageGap - spacing.byteGap)).toBeLessThanOrEqual(
      0.5,
    );
    expect(spacing.receiveFooterHeight).toBe(spacing.draftFooterHeight);
    await page.screenshot({
      path: info.outputPath("compact-history-footer.png"),
    });
    expect(errors).toEqual([]);
  });

test("source retention warns without dropping merged text and resets on clear", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source" || source.event.kind !== "rx")
    throw new Error("Missing RX fixture");
  await page.evaluate((base) => {
    for (let start = 0; start < 16385; start += 128) {
      window.workbenchFixture.emitRaw(
        Array.from({ length: Math.min(128, 16385 - start) }, (_, offset) => {
          const index = start + offset;
          return {
            kind: "source",
            event: {
              ...base,
              eventSeq: String(index + 11),
              time: { ...base.time, sourceMonoNs: String(index * 1000) },
              payload: {
                bytesBase64: btoa(
                  index === 0 ? "A" : index === 16384 ? "Z" : "x",
                ),
                byteStart: String(index),
                byteEnd: String(index + 1),
              },
            },
          };
        }),
      );
    }
  }, source.event);
  const warning = page.getByText(en["workbench.sourceTrimmed"], {
    exact: true,
  });
  await expect(warning).toBeVisible();
  await expect(
    page.getByText(en["workbench.historyTrimmed"], { exact: true }),
  ).toHaveCount(0);
  const log = page.getByRole("log");
  await expect(log.locator(".workbench-payload")).toHaveText(/^Ax{16383}Z$/);
  const options = page.getByRole("button", {
    name: en["workbench.tools.displayOptions"],
    exact: true,
  });
  await options.click();
  const usage = page.getByRole("group", {
    name: en["workbench.historyRetention"],
  });
  await expect(usage.getByRole("definition").first()).toHaveText(
    /^1 \/ [\d,]+ · 16,385 B$/,
  );
  await expect(usage.getByRole("definition").last()).toHaveText(
    "16,384 / 16,384 · 16,384 B" + en["workbench.historyEvicted"] + " 1 · 1 B",
  );
  await page.keyboard.press("Escape");
  await page
    .getByRole("button", { name: en["workbench.tools.clearView"], exact: true })
    .click();
  await expect(warning).toHaveCount(0);
  await expect(log.locator('[data-direction="rx"]')).toHaveCount(0);
});

test("a fragmented continuous burst stays complete below the data budget and clears by byte boundary", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { sidebarCollapsed: true });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (source?.kind !== "source") throw new Error("Missing source");
  const fragment = (index: number) => ({
    kind: "source",
    event: {
      ...source.event,
      kind: "rx",
      eventSeq: String(index + 11),
      time: { ...source.event.time, sourceMonoNs: String(index * 1_000_000) },
      payload: {
        bytesBase64: Buffer.from("0123456789abcdef").toString("base64"),
        byteStart: String(index * 16),
        byteEnd: String((index + 1) * 16),
      },
    },
  });
  for (let index = 0; index < 5000; index += 100)
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      Array.from({ length: 100 }, (_, offset) => fragment(index + offset)),
    );
  const log = page.getByRole("log");
  const detail = log.locator(".workbench-long-record");
  await expect(
    detail.getByRole("button", { name: /^Long record/i }),
  ).toContainText("80000 B");
  await expect(detail.locator("pre")).toHaveCount(0);
  await detail.getByRole("button", { name: /^Long record/i }).click();
  await expect(detail.getByRole("status")).toContainText("1/2");
  const firstPage = await detail.locator("pre").textContent();
  expect(firstPage).toHaveLength(65536);
  await detail.getByRole("button", { name: "Next record page" }).click();
  await expect(detail.getByRole("status")).toContainText("2/2");
  const secondPage = await detail.locator("pre").textContent();
  expect((firstPage ?? "") + (secondPage ?? "")).toBe(
    "0123456789abcdef".repeat(5000),
  );
  await expect(log.locator('[data-direction="rx"]')).toHaveCount(1);
  await expect(
    page.getByText(en["workbench.historyTrimmed"], { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("button", { name: en["workbench.tools.clearView"], exact: true })
    .click();
  await expect(log.locator('[data-direction="rx"]')).toHaveCount(0);
  await page.evaluate(
    (items: unknown[]) => window.workbenchFixture.emitRaw(items),
    [fragment(5000)],
  );
  await expect(log.locator(".workbench-payload")).toHaveText(
    "0123456789abcdef",
  );
  const receive = page.getByRole("region", { name: "Receive", exact: true });
  await receive.getByRole("button", { name: "Display options" }).click();
  await page.getByRole("radio", { name: "Relative", exact: true }).click();
  const ms = page.getByRole("radio", { name: "ms", exact: true });
  await ms.click();
  await ms.press("Escape");
  const time = log.locator('[data-direction="rx"] time');
  await expect(time).toHaveText("0 ms");
  for (const index of [5001, 5002]) {
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      [fragment(index)],
    );
    await expect(log.locator(".workbench-payload")).toHaveText(
      "0123456789abcdef".repeat(index - 4999),
    );
    await expect(time).toHaveText(`${index - 5000} ms`);
  }
  await expect(
    page.getByText(en["workbench.historyTrimmed"], { exact: true }),
  ).toHaveCount(0);
});

test("controls have a connected-only entry and leave the parameter dialog focused on configuration", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, {
    language: "zh",
    theme: "dark",
    sidebarCollapsed: true,
  });
  await page.goto("./#/");
  const button = page.getByRole("button", {
    name: "控制线与回执",
    exact: true,
  });
  await expect(button).toBeDisabled();
  await page
    .getByRole("button", { name: "打开 Virtual serial", exact: true })
    .click();
  await expect(button).toBeEnabled();
  await page.getByRole("button", { name: "连接参数", exact: true }).click();
  const parameters = page.getByRole("dialog", {
    name: "连接参数",
    exact: true,
  });
  await expect(parameters.getByRole("tab")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.hostQueries.filter(
        (action) => action === "session.inputs",
      ),
    ),
  ).toHaveLength(0);
  await parameters.press("Escape");
  const controls = page.getByRole("dialog", {
    name: "控制线与回执",
    exact: true,
  });
  for (let index = 0; index < 6; index++) {
    await button.click();
    await expect(
      controls.getByRole("button", { name: "置位 DTR", exact: true }),
    ).toBeVisible();
    await controls.getByRole("tab", { name: /回执/ }).click();
    await controls.getByRole("tab", { name: "控制线", exact: true }).click();
    await controls.press("Escape");
    await expect(controls).toBeHidden();
  }
  await button.click();
  await controls.screenshot({
    path: info.outputPath("control-lines-and-receipts.png"),
  });
  await expect(
    page.getByText(zhCN["nativeError.hostBusy"], { exact: true }),
  ).toHaveCount(0);
});

test("byte eviction policy changes in place at the live cache boundary", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, { language: "en", sidebarCollapsed: true });
  await page.goto("./#/");
  await page
    .getByRole("button", {
      name: `${en["workbench.open"]} Virtual serial`,
      exact: true,
    })
    .click();
  const readers = () =>
    page.evaluate(() => window.workbenchFixture.rawSubscriptions.length);
  await expect.poll(readers).toBe(1);
  await page
    .getByRole("button", { name: en["workbench.freeze"], exact: true })
    .click();
  await page
    .getByRole("button", {
      name: en["workbench.tools.displayOptions"],
      exact: true,
    })
    .click();
  const usage = page
    .getByRole("group", { name: en["workbench.historyRetention"] })
    .getByRole("definition");
  const emit = (items: unknown[]) =>
    page.evaluate((batch) => window.workbenchFixture.emitRaw(batch), items);
  const capacity = 1024 * 1024;
  for (let start = 1; start <= 64; start += 8)
    await emit(packets(start, 8, 16384));
  await emit(packets(65, 1, 12, capacity));
  const trimmed = en["workbench.historyEvicted"];
  await expect(usage).toHaveText([
    `65 / 1,024 · 1,048,576 B${trimmed} 0 · 12 B`,
    `65 / 16,384 · 1,048,576 B${trimmed} 0 · 12 B`,
  ]);
  await choose(
    page,
    en["workbench.historyEviction"],
    en["workbench.historyPreferWhole"],
  );
  await emit(packets(66, 1, 12, capacity + 12));
  await expect(usage).toHaveText([
    `65 / 1,024 · 1,032,216 B${trimmed} 1 · 16,384 B`,
    `65 / 16,384 · 1,032,216 B${trimmed} 1 · 16,384 B`,
  ]);
  expect(await readers()).toBe(1);
});

for (const sample of [
  { language: "zh", theme: "dark", width: 1400, height: 925 },
  { language: "en", theme: "light", width: 880, height: 600 },
] as const)
  test(`receive retention saves and resizes live and paused data (${sample.language})`, async ({
    page,
  }, info) => {
    // 1500 条渲染、冻结、保留设置和重载共同验收，保留每步断言的原期限。
    test.setTimeout(60_000);
    const words = sample.language === "zh" ? zhCN : en;
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: sample.width, height: sample.height });
    await seedWorkbenchFixture(page, { ...sample, sidebarCollapsed: true });
    await page.goto("./#/");
    const options = page.getByRole("button", {
      name: words["workbench.tools.displayOptions"],
      exact: true,
    });
    await options.click();
    await choose(page, words["workbench.historyRecords"], "5,000");
    await choose(page, words["workbench.historyCapacity"], "4 MiB");
    await options.click();
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.clientStateWrites.at(-1)?.preferences
              .receiveHistory,
        ),
      )
      .toEqual({ maxRecords: 5000, maxBytes: 4 * 1024 * 1024 });
    await page
      .getByRole("button", {
        name: `${words["workbench.open"]} Virtual serial`,
        exact: true,
      })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    for (let first = 1; first <= 1500; first += 100) {
      await page.evaluate(
        (items: unknown[]) => window.workbenchFixture.emitRaw(items),
        packets(first, 100),
      );
    }
    const log = page.getByRole("log");
    await expect(
      log.getByText("packet-1500", { exact: true }),
    ).toBeInViewport();
    await log.press("Home");
    await expect(
      log.getByText("packet-0001", { exact: true }),
    ).toBeInViewport();
    await page
      .getByRole("button", {
        name: words["workbench.returnToLatest"],
        exact: true,
      })
      .click();
    await expect(
      log.getByText("packet-1500", { exact: true }),
    ).toBeInViewport();
    await page
      .getByRole("button", { name: words["workbench.freeze"], exact: true })
      .click();
    await page.evaluate(
      (items: unknown[]) => window.workbenchFixture.emitRaw(items),
      packets(1501, 10),
    );
    await expect(log).not.toContainText("packet-1510");
    await options.click();
    const usage = page.getByRole("group", {
      name: words["workbench.historyRetention"],
    });
    await expect(usage.getByRole("definition").first()).toHaveText(
      "1,510 / 5,000 · 18,120 B",
    );
    await usage
      .getByRole("combobox", { name: words["workbench.historyRecords"] })
      .click();
    const reduce = page.getByRole("option", { name: /^100 / });
    await expect(reduce).toHaveAccessibleName(
      "100 " + words["workbench.historyTrimCount"].replace("{count}", "1,410"),
    );
    await expect(
      page.getByRole("option", { name: "5,000", exact: true }),
    ).toHaveAccessibleDescription("");
    const choices = page.getByRole("listbox");
    const trimHint = (count: string) =>
      choices.getByText(
        words["workbench.historyTrimCount"].replace("{count}", count),
        { exact: true },
      );
    const firstHint = (await trimHint("1,509").boundingBox())!;
    const lastHint = (await trimHint("486").boundingBox())!;
    expect(Math.abs(firstHint.x - lastHint.x)).toBeLessThanOrEqual(1);
    await choices.screenshot({ path: info.outputPath("cache-impact.png") });
    await reduce.press("Escape");
    await expect(usage.getByRole("definition").first()).toHaveText(
      "1,510 / 5,000 · 18,120 B",
    );
    const policy = usage.getByRole("combobox", {
      name: words["workbench.historyEviction"],
    });
    await expect(policy).toHaveText(words["workbench.historyKeepTail"]);
    await choose(
      page,
      words["workbench.historyEviction"],
      words["workbench.historyPreferWhole"],
    );
    await expect(
      usage.getByText(words["workbench.historyWholeHint"]),
    ).toBeVisible();
    await expect(usage.getByRole("definition").first()).toHaveText(
      "1,510 / 5,000 · 18,120 B",
    );
    await choose(page, words["workbench.historyRecords"], /^100(?: |$)/);
    await expect(usage.getByRole("definition").first()).toHaveText(
      "100 / 100 · 1,200 B" +
        words["workbench.historyEvicted"] +
        " 1,410 · 16,920 B",
    );
    await expect(usage.getByRole("definition").last()).toHaveText(
      "1,510 / 16,384 · 18,120 B",
    );
    await usage.scrollIntoViewIfNeeded();
    await usage.screenshot({
      path: info.outputPath("receive-cache-usage.png"),
    });
    await options.click();
    await expect(log).not.toContainText("packet-0001");
    await expect(log).toContainText("packet-1401");
    await expect(log).toContainText("packet-1500");
    await expect(log).not.toContainText("packet-1510");
    await expect(
      page.getByText(words["workbench.historyTrimmed"], { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText(words["workbench.gapHelp"], { exact: true }),
    ).toHaveCount(0);
    await page
      .getByRole("button", { name: words["workbench.resume"], exact: true })
      .click();
    await expect(log).toContainText("packet-1411");
    await expect(log).toContainText("packet-1510");
    expect(
      await page.evaluate(
        () => window.workbenchFixture.rawSubscriptions.length,
      ),
    ).toBe(1);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.workbenchFixture.clientStateWrites.at(-1)?.preferences
              .receiveHistory?.maxRecords,
        ),
      )
      .toBe(100);
    await page.reload();
    await page
      .getByRole("button", {
        name: words["workbench.tools.displayOptions"],
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("combobox", { name: words["workbench.historyRecords"] }),
    ).toHaveText("100");
    await expect(
      page.getByRole("combobox", { name: words["workbench.historyCapacity"] }),
    ).toHaveText("4 MiB");
    await expect(policy).toHaveText(words["workbench.historyPreferWhole"]);
    expect(errors).toEqual([]);
    await page.screenshot({
      path: info.outputPath("receive-retention-options.png"),
    });
  });
async function moveFocus(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let i = 0; i < 40; i++) {
    if (await target.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await expect(target).toBeInViewport({ ratio: 1 });
}

for (const [language, theme, t] of [
  ["en", "light", en],
  ["zh", "dark", zhCN],
] as const) {
  test(`short display options reach retention and return to the same HEX selection (${language})`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 360, height: 320 });
    await seedWorkbenchFixture(page, {
      language,
      theme,
      sidebarCollapsed: true,
    });
    await page.goto("./#/");
    await page
      .getByRole("button", { name: `${t["workbench.open"]} Virtual serial` })
      .click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items),
      packets(1, 3),
    );
    const receive = page.getByRole("region", {
      name: t["workbench.terminal"],
      exact: true,
    });
    await receive.getByText("HEX", { exact: true }).first().click();
    const bytes = receive.locator("[data-hex-source]").last();
    await expect(bytes).toContainText("70 61 63 6B");
    await bytes.evaluate((el) => {
      const text = el.firstChild;
      if (!text) throw new Error("Missing HEX packet");
      window.getSelection()?.setBaseAndExtent(text, 11, text, 6);
    });
    const selection = () =>
      page.evaluate(() => window.getSelection()?.toString());
    await expect.poll(selection).toBe("63 6B");
    const name = t["workbench.tools.displayOptions"];
    const trigger = receive.getByRole("button", { name, exact: true });
    await trigger.click();
    const menu = page.getByRole("dialog", { name, exact: true });
    const first = menu.getByRole("button", {
      name: t["workbench.highlightRules"],
    });
    await expect(first).toBeFocused();
    await expect(first).toHaveAttribute("aria-haspopup", "dialog");
    await expect(
      menu.getByRole("combobox", { name: t["workbench.receiveIdleGap"] }),
    ).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("short-display-top.png") });
    const lower = menu.getByRole("switch", {
      name: t["workbench.hexLowerCase"],
    });
    await moveFocus(page, lower);
    await page.keyboard.press("Space");
    await expect(lower).toBeChecked();
    await page.screenshot({ path: info.outputPath("short-display-hex.png") });
    const limit = menu.getByRole("combobox", {
      name: t["workbench.historyRecords"],
    });
    await moveFocus(page, limit);
    const previous = await limit.innerText();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("listbox")).toBeVisible();
    await page.keyboard.press("Home");
    await page.keyboard.press("Escape");
    await expect(limit).toBeFocused();
    await expect(limit).toHaveText(previous);
    const policy = menu.getByRole("combobox", {
      name: t["workbench.historyEviction"],
    });
    await moveFocus(page, policy);
    await page.screenshot({
      path: info.outputPath("short-display-budget.png"),
    });
    await page.keyboard.press("End");
    const hint = menu.getByText(t["workbench.historyHint"], { exact: true });
    await expect(hint).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("short-display-last.png") });
    expect(
      await menu.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await expect(trigger).toBeInViewport({ ratio: 1 });
    await expect.poll(selection).toBe("63 6b");
    await expect(receive.locator("[data-hex-source]")).toHaveCount(3);
    await page.keyboard.press("Enter");
    await expect(first).toBeFocused();
    await page.keyboard.down("Enter");
    try {
      await expect(
        page.getByRole("dialog", {
          name: t["workbench.highlightRules"],
          exact: true,
        }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await expect(menu).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(first).toBeFocused();
    const dual = menu.getByRole("button", { name: t["workbench.split"] });
    await page.keyboard.press("Tab");
    await expect(dual).toBeFocused();
    const ansi = menu.getByRole("button", {
      name: t["workbench.ansiScreen"],
      exact: true,
    });
    const position = await ansi.boundingBox();
    await page.keyboard.press("Space");
    await expect(dual).toHaveAttribute("aria-pressed", "true");
    expect(await ansi.boundingBox()).toEqual(position);
    await page.screenshot({ path: info.outputPath("short-display-dual.png") });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test.describe("compact keyboard search", () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 640, height: 360 } });
  for (const [language, theme, t] of [
    ["en", "light", en],
    ["zh", "dark", zhCN],
  ] as const) {
    test(`recovers the connection and reads the match before sending (${language})`, async ({
      page,
    }, info) => {
      await seedWorkbenchFixture(page, {
        language,
        theme,
        sidebarCollapsed: true,
        connectFailure: {
          code: "ACCESS_DENIED",
          message: "private detail",
          retryable: false,
        },
      });
      await page.goto("./#/");
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      await moveFocus(page, button(`${t["workbench.open"]} Virtual serial`));
      await page.keyboard.press("Enter");
      const calls = () =>
        page.evaluate(() => window.workbenchFixture.connectCalls);
      await expect.poll(calls).toEqual(["device"]);
      const menu = button(t["workbench.tools.more"]);
      await moveFocus(page, menu);
      await page.keyboard.press("ArrowDown");
      const guide = t["workbench.tools.diagnostics"];
      const item = page.getByRole("menuitem", { name: guide, exact: true });
      const entries = page
        .getByRole("menu")
        .getByRole("menuitem", { disabled: false });
      await expect(entries.first()).toBeFocused();
      const count = await entries.count();
      for (let i = 1; i < count; i++) {
        if (await item.evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press("ArrowDown");
        await expect(entries.nth(i)).toBeFocused();
      }
      await expect(item).toBeFocused();
      await expect(item).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: guide });
      await expect(dialog).toContainText("Virtual serial");
      await moveFocus(page, button(t["workbench.diagnostics.retryOpen"]));
      await page.evaluate(() => window.workbenchFixture.clearConnectFailure());
      expect(await calls()).toEqual(["device"]);
      await page.keyboard.press("Enter");
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBe(1);
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(menu).toBeFocused();
      const log = page.getByRole("log", {
        name: t["workbench.terminal"],
        exact: true,
      });
      await page.evaluate(
        (items) => window.workbenchFixture.emitRaw(items),
        packets(1, 48),
      );
      await expect(log).toContainText("packet-0048");
      const search = button(t["workbench.search"]);
      await moveFocus(page, search);
      await page.keyboard.press("Enter");
      const input = page.getByRole("textbox", { name: t["workbench.search"] });
      await expect(input).toBeFocused();
      await page.keyboard.type("packet-0011");
      await expect(
        page.locator('.workbench-stream-search [role="status"]'),
      ).toContainText("1/1");
      const match = log
        .locator(".workbench-payload")
        .filter({ hasText: "packet-0011" });
      for (const [width, height] of [
        [640, 360],
        [420, 360],
      ] as const) {
        await page.setViewportSize({ width, height });
        await expect(input).toBeFocused();
        await expect(match).toBeInViewport({ ratio: 1 });
        await expect
          .poll(() =>
            match.evaluate((el) => {
              const r = el.getBoundingClientRect();
              return el.contains(
                document.elementFromPoint(
                  r.x + r.width / 2,
                  r.y + r.height / 2,
                ),
              );
            }),
          )
          .toBe(true);
        await expect
          .poll(() =>
            page
              .locator(".workbench-panels")
              .evaluate((el) => el.scrollWidth - el.clientWidth),
          )
          .toBeLessThanOrEqual(1);
      }
      await auditAccessibility(page, info, "receive-search");
      await page.screenshot({
        path: info.outputPath("search.png"),
        animations: "disabled",
      });
      await page.setViewportSize({ width: 1240, height: 760 });
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type("packet-0044");
      const later = log
        .locator(".workbench-payload")
        .filter({ hasText: "packet-0044" });
      await expect(later).toBeInViewport({ ratio: 1 });
      await page.setViewportSize({ width: 420, height: 360 });
      await expect(later).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(search).toBeFocused();
      const draft = page.getByRole("textbox", {
        name: t["workbench.draft"],
        exact: true,
      });
      await moveFocus(page, draft);
      await page.keyboard.type("ping");
      await moveFocus(page, button(t["workbench.send"]));
      const sent = () => page.evaluate(() => window.workbenchFixture.sentBytes);
      expect(await sent()).toEqual([]);
      await page.keyboard.press("Enter");
      await expect.poll(sent).toEqual([Buffer.from("ping").toString("base64")]);
      expect(await calls()).toEqual(["device", "device"]);
    });
  }
});
