import { expect, test, type Locator, type Page } from "@playwright/test";
import type { StreamItem } from "../../packages/contracts/src/index";
import { session } from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { expectVisibleValue, tailVisible } from "./visible-label";
import { auditAccessibility } from "./accessibility";
import {
  publishSessionChange,
  seedWorkbenchFixture,
} from "./workbench.fixture";

const hostId = "workbench-gui-host";
function records(
  sessionId: string,
  long: boolean,
  startIndex = 0,
  count = 76,
  intervalMs = 10,
): StreamItem[] {
  const source = { hostId, instanceEpoch: "1", sessionId, sessionEpoch: "1" };
  const size = long ? 4 : 2;
  return Array.from({ length: count }, (_, relative) => {
    const index = startIndex + relative;
    if (!long && index === 40)
      return {
        kind: "reader_gap",
        gap: {
          ...source,
          reason: "network_loss",
          missingEventRange: { start: "41", end: "42" },
          missingByteRanges: [{ direction: "rx", start: "80", end: "82" }],
        },
      };
    return {
      kind: "source",
      event: {
        ...source,
        kind: "rx",
        eventSeq: String(index + 1),
        configurationRevision: "1",
        time: {
          clockId: "fixture-comparison-clock",
          sourceMonoNs: String(
            index * intervalMs * 1_000_000 + (long ? 0 : 1_000_000),
          ),
          receivedWallTime: "2026-11-10T11:22:33.456Z",
          precision: {
            source: "host_read",
            resolutionNs: "1000",
            syncMethod: "none",
          },
        },
        payload: {
          bytesBase64: long ? "UEVFUg==" : "T0s=",
          byteStart: String(size * index),
          byteEnd: String(size * (index + 1)),
        },
      },
    };
  });
}

async function scrollTo(log: Locator, row: number) {
  await log.evaluate(
    (element, position) => {
      element.scrollTop = position;
    },
    (row - 1) * 56,
  );
}

async function appendRecords(
  page: Page,
  start: number,
  count: number,
  intervalMs?: number,
) {
  expect(
    await page.evaluate(
      ([leftItems, rightItems]) => [
        window.workbenchFixture.emitRaw(leftItems, "second-session"),
        window.workbenchFixture.emitRaw(rightItems, "session"),
      ],
      [
        records("second-session", true, start, count, intervalMs),
        records("session", false, start, count, intervalMs),
      ] as [unknown[], unknown[]],
    ),
  ).toEqual([1, 1]);
}

async function openSessions(
  page: Page,
  zh: boolean,
  initialCount: number,
  peerName = "Peer serial",
  watchSessionChanges = false,
) {
  await page.setViewportSize({ width: 1240, height: 760 });
  await seedWorkbenchFixture(page, {
    language: zh ? "zh" : "en",
    theme: zh ? "dark" : "light",
    watchSessionChanges,
    secondDevice: {
      deviceId: "peer-device",
      hostId,
      systemName: peerName,
      fingerprint: { transport: "virtual", evidence: "unreliable" },
      capabilities: session().capabilities,
    },
  });
  await page.goto("./#/");
  const open = zh ? "打开 " : "Open ";
  const sameName = peerName === "Virtual serial";
  const first = sameName ? "Virtual serial · device" : "Virtual serial";
  const second = sameName ? "Virtual serial · peer-device" : peerName;
  await page
    .getByRole("button", {
      name: open + first,
      exact: true,
    })
    .click();
  await page
    .getByRole("combobox", {
      name: zh ? "选择设备" : "Choose device",
      exact: true,
    })
    .click();
  await page.getByRole("option", { name: second, exact: true }).click();
  await page
    .getByRole("button", {
      name: open + second,
      exact: true,
    })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(2);

  if (initialCount) await appendRecords(page, 0, initialCount);
}

for (const zh of [false, true]) {
  test(`receive retention shows both losses before accepting in a short window (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const t = zh ? zhCN : en;
    await openSessions(page, zh, 0);
    await appendRecords(page, 0, 6, 200);
    await page.setViewportSize({ width: 380, height: 420 });
    const display = page.getByRole("button", {
      name: t["workbench.tools.displayOptions"],
      exact: true,
    });
    await display.click();
    const group = page.getByRole("group", {
      name: t["workbench.historyRetention"],
    });
    const maximum = group.getByRole("combobox", {
      name: t["workbench.historyRecords"],
    });
    const usage = group.getByRole("definition").first();
    await expect(usage).toHaveText(/^6 \/ [\d,]+ · 24 B$/);
    await maximum.focus();
    await expect(maximum).toBeInViewport({ ratio: 1 });
    const control = (await maximum.boundingBox())!;
    await maximum.press("Enter");
    const list = page.getByRole("listbox");
    const one = page.getByRole("option", { name: /^1 / });
    const here = t["workbench.historyTrimCount"].replace("{count}", "5");
    const others = t["workbench.historyOtherSessions"].replace("{count}", "1");
    await page.keyboard.press("Home");
    await expect(one).toBeFocused();
    await expect(one).toHaveAccessibleName("1 " + here + " " + others);
    await page.screenshot({
      path: info.outputPath("retention-impact.png"),
      animations: "disabled",
    });
    await expect(one).toBeInViewport({ ratio: 1 });
    const popup = (await list.boundingBox())!;
    expect(Math.abs(popup.x - control.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(popup.width - control.width)).toBeLessThanOrEqual(1);
    expect(await tailVisible(one, here)).toBe(true);
    expect(await tailVisible(one, others)).toBe(true);
    await auditAccessibility(page, info, "receive-trim-impact");
    expect(
      await list.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press("Escape");
    await expect(maximum).toBeFocused();
    await expect(usage).toHaveText(/^6 \/ [\d,]+ · 24 B$/);
    await maximum.press("Escape");
    await page
      .getByRole("tab", { name: "Virtual serial", exact: true })
      .click();
    await display.click();
    await expect(usage).toHaveText(/^6 \/ [\d,]+ · 12 B$/);
  });
}

test("receive retention previews trimming in another session before committing", async ({
  page,
}, info) => {
  await openSessions(page, false, 0);
  // 留出超过合并间隔的静默时间，让每次接收都占一条显示记录。
  await appendRecords(page, 0, 6, 200);
  await page.setViewportSize({ width: 440, height: 600 });
  const display = page.getByRole("button", {
    name: "Display options",
    exact: true,
  });
  await display.click();
  const group = page.getByRole("group", { name: "Display retention" });
  const maximum = group.getByRole("combobox", {
    name: "Maximum display records",
  });
  const usage = group.getByRole("definition").first();
  await expect(usage).toHaveText(/^6 \/ [\d,]+ · 24 B$/);
  await expect(maximum).toHaveAccessibleDescription(
    /All sessions in this window/,
  );
  await maximum.press("Enter");
  const ten = page.getByRole("option", { name: /^10(?: |$)/ });
  await expect(ten).toHaveAccessibleName("10");
  const incoming: unknown[] = records("session", false, 6, 12, 200);
  expect(
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items, "session"),
      incoming,
    ),
  ).toBe(1);
  await ten.focus();
  await expect(ten).toHaveAccessibleName("10 Other sessions affected: 1");
  await page
    .getByRole("listbox")
    .screenshot({ path: info.outputPath("other-session.png") });
  await expect(page.getByRole("option", { name: /^1 / })).toHaveAccessibleName(
    "1 This session: remove 5 Other sessions affected: 1",
  );
  await ten.dispatchEvent("keydown", { key: "Enter", repeat: true });
  await ten.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(ten).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(maximum).toBeFocused();
  await expect(usage).toHaveText(/^6 \/ [\d,]+ · 24 B$/);
  await maximum.press("Escape");
  const tab = (name: string) => page.getByRole("tab", { name, exact: true });
  await tab("Virtual serial").click();
  await display.click();
  await expect(usage).toHaveText(/^18 \/ [\d,]+ · 36 B$/);
  await maximum.click();
  await expect(ten).toHaveAccessibleName("10 This session: remove 8");
  await page.keyboard.press("Escape");
  await maximum.press("Escape");
  await tab("Peer serial").click();
  await display.click();
  await maximum.click();
  await expect(ten).toHaveAccessibleName("10 Other sessions affected: 1");
  await ten.press("Enter");
  await expect(usage).toHaveText("6 / 10 · 24 B");
  await maximum.press("Escape");
  await tab("Virtual serial").click();
  await display.click();
  await expect(usage).toHaveText("10 / 10 · 20 BTrimmed so far: 8 · 16 B");
  await expect(group.getByRole("definition").last()).toHaveText(
    "18 / 16,384 · 36 B",
  );
});

async function openComparison(
  page: Page,
  zh = false,
  initialCount = 76,
  peerName?: string,
  watchSessionChanges = false,
) {
  await openSessions(page, zh, initialCount, peerName, watchSessionChanges);

  const menu = page.getByRole("button", {
    name: zh ? zhCN["workbench.tools.more"] : "Workspace menu",
    exact: true,
  });
  const title = zh
    ? zhCN["workbench.tools.liveComparison"]
    : "Compare live sessions";
  await menu.press("ArrowDown");
  await page.getByRole("menuitem", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title });
  return { menu, dialog };
}

for (const zh of [true, false]) {
  test(
    "long session names stay identifiable when swapping live panes (" +
      (zh ? "zh" : "en") +
      ")",
    async ({ page }, info) => {
      const name = zh
        ? "东车间温度采集控制器串口调试工位-备用接收设备-A018"
        : "ProductionLineTemperatureController-SecondaryReceiveStation-A018";
      const { dialog } = await openComparison(page, zh, 2, name);
      await page.setViewportSize({ width: 700, height: 680 });
      const left = dialog.getByRole("combobox", {
        name: zh ? zhCN["liveCompare.left"] : "Session A",
        exact: true,
      });
      const right = dialog.getByRole("combobox", {
        name: zh ? zhCN["liveCompare.right"] : "Session B",
        exact: true,
      });
      const swap = dialog.getByRole("button", {
        name: zh ? zhCN["liveCompare.swap"] : "Swap sessions",
      });
      await expect(left).toContainText(name);
      await dialog.screenshot({ path: info.outputPath("compare-wide.png") });
      await expectVisibleValue(left, name);
      expect((await left.boundingBox())!.height).toBeGreaterThan(
        (await right.boundingBox())!.height,
      );
      const logs = dialog.locator("[data-compare-side]");
      await expect(logs).toHaveCount(2);
      expect(
        await logs.evaluateAll(([a, b]) =>
          Math.abs(
            a!.getBoundingClientRect().top - b!.getBoundingClientRect().top,
          ),
        ),
      ).toBeLessThanOrEqual(1);
      await page.setViewportSize({ width: 420, height: 560 });
      await swap.press("Space");
      await expect(swap).toBeFocused();
      await expect(left).toContainText("Virtual serial");
      await expectVisibleValue(right, name);
      await dialog.screenshot({ path: info.outputPath("compare-narrow.png") });
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    },
  );
}
test("duplicate session sources stay identifiable across swap, disconnect and recovery", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(
    page,
    false,
    76,
    "Virtual serial",
    true,
  );
  const picker = (side: string) =>
    dialog.getByRole("combobox", { name: "Session " + side, exact: true });
  const left = dialog.getByRole("region", {
    name: "Session A receive records",
  });
  const right = dialog.getByRole("region", {
    name: "Session B receive records",
  });
  const swap = dialog.getByRole("button", { name: "Swap sessions" });
  const link = dialog.getByRole("button", { name: "Link scrolling" });
  const peer = "Virtual serial · peer-device";
  const local = "Virtual serial · device";
  await expect(left.getByText("50 45 45 52").first()).toBeVisible();
  await link.click();
  // 在浏览器派发下一帧的 scroll 之前交换，不能回到上次渲染的位置。
  await swap.evaluate((button) => {
    const root = button.closest('[role="dialog"]')!;
    root.querySelector('[data-compare-side="left"]')!.scrollTop = 13 * 56;
    root.querySelector('[data-compare-side="right"]')!.scrollTop = 32 * 56;
    (button as HTMLButtonElement).click();
  });
  await expect(left.locator('[data-source-event="33"] button')).toContainText(
    "4F 4B",
  );
  await expect(right.locator('[data-source-event="14"] button')).toContainText(
    "50 45 45 52",
  );
  await dialog.screenshot({ path: info.outputPath("same-name-swapped.png") });
  await expect(picker("A")).toHaveText(local);
  await expect(picker("B")).toHaveText(peer);
  await left.locator('[data-source-event="33"] button').click();
  await expect(dialog.locator("pre")).toContainText("4F 4B");
  await publishSessionChange(page, 2, {
    state: "disconnected",
    txGate: "disconnected",
    reconnect: { state: "idle", attempts: "0" },
  });
  await expect(swap).toBeDisabled();
  await expect(link).toBeDisabled();
  await expect(dialog.locator("pre")).toHaveCount(0);
  await expect(left.getByText("4F 4B")).toHaveCount(0);
  await expect(left.getByRole("status")).toHaveText("Disconnected");
  await expect(left).toBeFocused();
  await dialog.screenshot({
    path: info.outputPath("same-name-disconnected.png"),
  });
  await expect(picker("A")).toHaveText(local);
  await expect(picker("B")).toHaveText(peer);
  expect(await right.evaluate((el) => el.scrollTop)).toBe(13 * 56);
  await publishSessionChange(page, 3, { sessionEpoch: "2" });
  await expect(swap).toBeEnabled();
  await expect(left.getByText("Disconnected")).toHaveCount(0);
  await expect(left.getByText("4F 4B")).toHaveCount(0);
  await swap.press("Space");
  await expect(picker("A")).toHaveText(peer);
  await expect(picker("B")).toHaveText(local);
  expect(await left.evaluate((el) => el.scrollTop)).toBe(13 * 56);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("live comparison keeps long logs traversable and reveals details in a short window", async ({
  page,
}, info) => {
  const { dialog, menu } = await openComparison(page);
  const left = dialog.getByRole("region", {
    name: "Session A receive records",
  });
  const right = dialog.getByRole("region", {
    name: "Session B receive records",
  });
  const rightPicker = dialog.getByRole("combobox", {
    name: "Session B",
    exact: true,
  });
  const link = dialog.getByRole("button", { name: "Link scrolling" });
  const swap = dialog.getByRole("button", { name: "Swap sessions" });
  await expect(left.getByText("50 45 45 52").first()).toBeVisible();
  await left.focus();
  await page.keyboard.press("Tab");
  await expect(rightPicker).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(left).toBeFocused();
  await link.focus();
  await page.keyboard.down("Enter");
  try {
    await expect(link).toHaveAttribute("aria-pressed", "false");
    await page.keyboard.down("Enter");
  } finally {
    await page.keyboard.up("Enter");
  }
  await expect(link).toHaveAttribute("aria-pressed", "false");
  await page.setViewportSize({ width: 440, height: 550 });
  const row = left.locator('[data-source-event="1"] button');
  await left.press("ArrowDown");
  await expect(row).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(left.locator('[data-source-event="2"] button')).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  const bytes = dialog.locator("pre");
  const detail = dialog.getByRole("region", {
    name: "Session A · Event 1",
    exact: true,
  });
  await expect(detail).toBeFocused();
  await expect(bytes).toHaveText("50 45 45 52");
  await expect(bytes).toBeInViewport({ ratio: 0.99 });
  await page.screenshot({ path: info.outputPath("inspect-short-en.png") });
  await auditAccessibility(page, info, "comparison-detail");
  await page.keyboard.press("Escape");
  await expect(detail).toHaveCount(0);
  await expect(row).toBeFocused();
  await page.keyboard.press("End");
  await expect(left.locator('[data-source-event="76"] button')).toBeFocused();
  await page.keyboard.press("Home");
  await expect(row).toBeFocused();
  await scrollTo(left, 14);
  await scrollTo(right, 33);
  await expect(left.locator('[data-source-event="14"]')).toBeInViewport();
  await swap.click();
  await expect(rightPicker).toContainText("Peer serial");
  await expect(left.locator('[data-source-event="33"] button')).toContainText(
    "4F 4B",
  );
  await expect(right.locator('[data-source-event="14"] button')).toContainText(
    "50 45 45 52",
  );
  expect(await left.evaluate((log) => log.scrollTop)).toBe(32 * 56);
  expect(await right.evaluate((log) => log.scrollTop)).toBe(13 * 56);
  await link.click();
  await scrollTo(left, 20);
  await expect(right.locator("[data-aligned]")).toHaveAttribute(
    "data-source-event",
    "20",
  );
  await left.locator('[data-source-event="20"] button').click();
  await expect(bytes).toHaveText("4F 4B");
  await swap.click();
  await expect(bytes).toHaveCount(0);
  await expect(dialog.locator("[data-aligned]")).toHaveCount(0);
  await expect(dialog.locator(".workbench-live-compare-status")).toBeEmpty();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(2);
  await dialog.press("Escape");
  await expect(menu).toBeFocused();
});

async function revokePeer(page: Page) {
  await page.evaluate(() => {
    window.workbenchFixture.deniedRawSessions.push("second-session");
    window.workbenchFixture.endRaw(
      {
        code: "PERMISSION_DENIED",
        message: "Content access revoked",
        retryable: false,
      },
      "second-session",
    );
  });
}

test("live comparison retains focus on the same side when the focused record loses access", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(page, true);
  const left = dialog.getByRole("region", { name: "会话 A接收记录" });
  const right = dialog.getByRole("region", { name: "会话 B接收记录" });
  await expect(left.getByText("50 45 45 52").first()).toBeVisible();
  await left.press("End");
  await expect(left.locator('[data-source-event="76"] button')).toBeFocused();
  await revokePeer(page);
  await expect(left.getByText(zhCN["liveCompare.unavailable"])).toBeVisible();
  await expect(left.getByText("50 45 45 52")).toHaveCount(0);
  await expect(dialog.locator("pre")).toHaveCount(0);
  await expect(right.getByText("4F 4B").first()).toBeVisible();
  await expect(left).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("revoked-row.png") });
  await page.keyboard.press("Tab");
  await expect(
    dialog.getByRole("combobox", { name: "会话 B", exact: true }),
  ).toBeFocused();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const [key, label] of [
  ["pointer", "Swap sessions"],
  ["Space", "Swap sessions"],
  ["pointer", "Link scrolling"],
] as const) {
  test(`live comparison invalidates held ${label} after a session change (${key})`, async ({
    page,
  }, info) => {
    const { dialog } = await openComparison(page, false, 3, undefined, true);
    const action = dialog.getByRole("button", { name: label });
    const left = dialog.getByRole("combobox", {
      name: "Session A",
      exact: true,
    });
    const right = dialog.getByRole("combobox", {
      name: "Session B",
      exact: true,
    });
    const old = dialog.getByText("4F 4B", { exact: true });
    const hold = async () => {
      if (key === "Space") {
        await action.focus();
        await page.keyboard.down("Space");
      } else {
        await action.hover();
        await page.mouse.down();
      }
    };
    const release = () =>
      key === "Space" ? page.keyboard.up("Space") : page.mouse.up();
    await expect(old).toHaveCount(3);
    await expect(left).toHaveText("Peer serial");
    await hold();
    try {
      await publishSessionChange(page, 2, { sessionEpoch: "2" });
      await expect(old).toHaveCount(0);
      await expect(action).toBeEnabled();
      await expect(dialog.getByText("50 45 45 52").first()).toBeVisible();
    } finally {
      await release();
    }
    await dialog.screenshot({
      path: info.outputPath("released-" + key + ".png"),
    });
    await expect(left).toHaveText("Peer serial");
    await expect(right).toHaveText("Virtual serial");
    if (label === "Link scrolling")
      await expect(action).toHaveAttribute("aria-pressed", "true");
    const appended: unknown[] = records("second-session", true, 3, 1);
    await hold();
    try {
      expect(
        await page.evaluate(
          (items) => window.workbenchFixture.emitRaw(items, "second-session"),
          appended,
        ),
      ).toBe(1);
      await expect(dialog.getByText("50 45 45 52")).toHaveCount(4);
    } finally {
      await release();
    }
    if (label === "Link scrolling")
      await expect(action).toHaveAttribute("aria-pressed", "false");
    else await expect(right).toHaveText("Peer serial");
    await expect(action).toBeFocused();
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("live comparison pages long records, then drops the bytes and focus target on revocation", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(page, true);
  const left = dialog.getByRole("region", { name: "会话 A接收记录" });
  const right = dialog.getByRole("region", { name: "会话 B接收记录" });
  await expect(left.getByText("50 45 45 52").first()).toBeVisible();
  const [item] = records("second-session", true, 76, 1);
  if (item?.kind !== "source" || item.event.kind !== "rx")
    throw Error("Missing RX fixture");
  const data = Buffer.alloc(513, 0xaa);
  data.fill(0xbb, 256, 512);
  data[512] = 0xcc;
  item.event.payload = {
    ...item.event.payload,
    bytesBase64: data.toString("base64"),
    byteEnd: String(304 + data.length),
  };
  const batch: unknown[] = [item];
  expect(
    await page.evaluate(
      (items) => window.workbenchFixture.emitRaw(items, "second-session"),
      batch,
    ),
  ).toBe(1);
  await page.setViewportSize({ width: 460, height: 630 });
  await expect.poll(() => left.evaluate((el) => el.scrollHeight)).toBe(77 * 56);
  await left.press("End");
  const last = left.locator('[data-source-event="77"] button');
  await expect(last).toBeFocused();
  await last.press("Enter");
  const next = dialog.getByRole("button", { name: "下一段" });
  const prev = dialog.getByRole("button", { name: "上一段" });
  const bytes = dialog.locator("pre");
  await expect(prev).toBeDisabled();
  await expect(bytes).toHaveText(Array(256).fill("AA").join(" "));
  await bytes.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await next.press("Enter");
  await expect(bytes).toHaveText(Array(256).fill("BB").join(" "));
  expect(await bytes.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(dialog.getByText("RX 字节 [560, 816)")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("inspect-bytes-zh.png") });
  await auditAccessibility(page, info, "comparison-zh");
  await next.press("Enter");
  await expect(bytes).toHaveText("CC");
  await expect(next).toBeDisabled();
  await expect(next).toBeFocused();
  await prev.click();
  await dialog.getByRole("button", { name: "关闭详情" }).click();
  await expect(last).toBeFocused();
  await last.press("Enter");
  await expect(bytes).toHaveText(Array(256).fill("AA").join(" "));
  await next.focus();
  await revokePeer(page);
  await expect(bytes).toHaveCount(0);
  await expect(left.getByText(zhCN["liveCompare.unavailable"])).toBeVisible();
  await expect(right.getByText("4F 4B").first()).toBeVisible();
  await expect(dialog.getByRole("button", { name: "联动滚动" })).toBeDisabled();
  await expect(left).toBeFocused();
  const warning = dialog
    .getByRole("alert")
    .filter({ hasText: zhCN["workbench.streamDenied"] });
  await expect(warning).toContainText("Peer serial");
  await expect(warning).toContainText(zhCN["workbench.streamPermissionHelp"]);
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: zhCN["workbench.streamDenied"] }),
  ).toHaveCount(0);
  await dialog
    .getByRole("combobox", { name: "会话 B", exact: true })
    .click({ trial: true });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.screenshot({ path: info.outputPath("revoked-zh.png") });
});

test("live comparison links two authorized scroll positions and keeps the other position when evidence is missing", async ({
  page,
}, info) => {
  const { menu, dialog } = await openComparison(page);
  const left = dialog.getByRole("region", {
    name: "Session A receive records",
  });
  const right = dialog.getByRole("region", {
    name: "Session B receive records",
  });
  await expect(left.getByText("50 45 45 52").first()).toBeVisible();
  await expect(right.getByText("4F 4B").first()).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(2);
  const dialogBounds = await dialog.boundingBox();
  const boundsLeft = await left.boundingBox();
  const boundsRight = await right.boundingBox();
  expect(boundsRight!.x).toBeGreaterThan(boundsLeft!.x + boundsLeft!.width);
  expect(await left.locator("[data-source-event]").count()).toBeLessThan(30);

  async function choose(name: string) {
    await dialog.getByRole("combobox", { name: "Scroll alignment" }).click();
    await page.getByRole("option", { name, exact: true }).click();
  }
  const positioned = () => right.locator("[data-aligned]");
  await choose("By event number");
  await left.press("PageDown");
  await expect(positioned()).toBeInViewport();
  await scrollTo(left, 21);
  await expect(positioned()).toHaveAttribute("data-source-event", "21");

  await choose("By RX byte offset");
  await scrollTo(left, 26);
  await expect(positioned()).toHaveAttribute("data-source-event", "51");
  await expect(positioned()).toBeInViewport();

  await choose("By time");
  await scrollTo(left, 33);
  await expect(positioned()).toHaveAttribute("data-source-event", "33");
  await expect(dialog.locator(".workbench-live-compare-status")).toContainText(
    "1000000 ns",
  );
  await expect(
    dialog.locator(".workbench-live-compare-status"),
  ).toBeInViewport();
  expect(await dialog.boundingBox()).toEqual(dialogBounds);
  await dialog.screenshot({
    path: info.outputPath("live-session-comparison-wide.png"),
  });

  await scrollTo(right, 35);
  await expect(left.locator("[data-aligned]")).toHaveAttribute(
    "data-source-event",
    "35",
  );
  await expect(dialog.locator(".workbench-live-compare-status")).toContainText(
    "-1000000 ns",
  );
  const rightPosition = await right.evaluate((el) => el.scrollTop);
  await choose("By event number");
  await scrollTo(left, 41);
  await expect(
    dialog.getByText("No matching record in the other session.", {
      exact: false,
    }),
  ).toBeVisible();
  expect(await right.evaluate((el) => el.scrollTop)).toBe(rightPosition);
  expect(await dialog.boundingBox()).toEqual(dialogBounds);

  const link = dialog.getByRole("button", { name: "Link scrolling" });
  await link.click();
  await expect(link).toHaveAttribute("aria-pressed", "false");
  await scrollTo(left, 1);
  await left.locator('[data-source-event="1"] button').click();
  await expect(dialog.getByText("RX bytes [0, 4)")).toBeVisible();
  await expect(dialog.locator("pre")).toHaveText("50 45 45 52");
  expect(await right.evaluate((el) => el.scrollTop)).toBe(rightPosition);

  await page.setViewportSize({ width: 420, height: 460 });
  const narrowLeft = await left.boundingBox();
  const narrowRight = await right.boundingBox();
  expect(narrowRight!.y).toBeGreaterThan(narrowLeft!.y + narrowLeft!.height);
  await dialog.screenshot({
    path: info.outputPath("live-session-comparison-narrow.png"),
  });

  await scrollTo(left, 19);
  const leftPosition = await left.evaluate((el) => el.scrollTop);
  expect(leftPosition).toBeGreaterThan(0);
  await expect(left.locator('[data-source-event="19"]')).toBeInViewport();
  await right.locator('[data-source-event="35"] button').click();
  await expect(dialog.locator("pre")).toHaveText("4F 4B");
  const positions = await Promise.all(
    [left, right].map((log) =>
      log.evaluate((el) => ({ top: el.scrollTop, height: el.scrollHeight })),
    ),
  );
  await appendRecords(page, 76, 3);
  for (const [index, log] of [left, right].entries()) {
    const previous = positions[index]!;
    await expect
      .poll(() => log.evaluate((el) => el.scrollHeight))
      .toBe(previous.height + 3 * 56);
    expect(await log.evaluate((el) => el.scrollTop)).toBe(previous.top);
  }
  await expect(dialog.locator("pre")).toHaveText("4F 4B");
  await left.focus();
  const ended = await page.evaluate(() => {
    window.workbenchFixture.deniedRawSessions.push("session");
    return window.workbenchFixture.endRaw(
      {
        code: "PERMISSION_DENIED",
        message: "Content access revoked",
        retryable: false,
      },
      "session",
    );
  });
  expect(ended).toBe(1);
  await expect(
    right.getByText(
      "Receive records for this session are currently unavailable.",
    ),
  ).toBeVisible();
  await expect(right.getByText("4F 4B").first()).toHaveCount(0);
  await expect(dialog.locator("pre")).toHaveCount(0);
  const leftAfterRevocation = await left.evaluate((el) => el.scrollTop);
  expect(leftAfterRevocation).toBe(leftPosition);
  await expect(left.locator('[data-source-event="19"]')).toBeInViewport();
  await expect(left).toBeFocused();
  await info.attach("independent-positions", {
    body: JSON.stringify({
      positionsBeforeAppend: positions,
      leftAfterRevocation,
    }),
    contentType: "application/json",
  });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await dialog.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

for (const input of ["pointer", "Space"]) {
  test(`device timeline keeps the pressed RX across arrivals (${input})`, async ({
    page,
  }, info) => {
    const { dialog } = await openComparison(page, true, 1);
    await page.setViewportSize({
      width: input === "pointer" ? 900 : 440,
      height: 750,
    });
    await dialog
      .getByRole("button", { name: "设备时间轴", exact: true })
      .click();
    const timeline = dialog.getByRole("region", { name: "设备时间轴" });
    const peer = timeline.getByRole("group", {
      name: "Peer serial",
      exact: true,
    });
    const cursor = peer.getByRole("slider");
    const pin = peer.getByRole("button", { name: "固定此条", exact: true });
    const follow = timeline.getByRole("button", { name: "跟随最新" });
    await expect(cursor).toHaveAttribute("aria-valuetext", "事件 1");
    if (input === "pointer") {
      await pin.hover();
      await page.mouse.down();
    } else {
      await pin.focus();
      await page.keyboard.down("Space");
    }
    try {
      await appendRecords(page, 1, 4);
      await expect(cursor).toHaveAttribute("aria-valuetext", "事件 5");
      await expect(follow).toHaveAttribute("aria-pressed", "true");
    } finally {
      if (input === "pointer") await page.mouse.up();
      else await page.keyboard.up("Space");
    }
    await expect(peer.getByRole("button", { name: "已固定" })).toBeFocused();
    await dialog.screenshot({
      path: info.outputPath("held-pin-" + input + ".png"),
    });
    await expect(cursor).toHaveAttribute("aria-valuetext", "事件 1");
    await expect(peer).toContainText("[0, 4)");
    await expect(follow).toHaveAttribute("aria-pressed", "false");
    await follow.press("Enter");
    await expect(cursor).toHaveAttribute("aria-valuetext", "事件 5");
    await pin.press("Enter");
    await appendRecords(page, 5, 1);
    await expect(cursor).toHaveAttribute("aria-valuemax", "5");
    await expect(cursor).toHaveAttribute("aria-valuetext", "事件 5");
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("device timeline pins the only RX before arrival of more data", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(page, true, 1);
  await page.setViewportSize({ width: 440, height: 660 });
  await dialog.getByRole("button", { name: "设备时间轴", exact: true }).click();
  const timeline = dialog.getByRole("region", { name: "设备时间轴" });
  const peer = timeline.getByRole("group", {
    name: "Peer serial",
    exact: true,
  });
  const local = timeline.getByRole("group", {
    name: "Virtual serial",
    exact: true,
  });
  const cursor = peer.getByRole("slider");
  const follow = timeline.getByRole("button", { name: "跟随最新" });
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 1");
  await expect(cursor).toBeDisabled();
  await page.screenshot({ path: info.outputPath("single-zh.png") });
  const pin = peer.getByRole("button", { name: "固定此条", exact: true });
  await pin.press("Enter");
  await expect(peer.getByRole("button", { name: "已固定" })).toBeFocused();
  await appendRecords(page, 1, 4);
  await expect(cursor).toHaveAttribute("aria-valuemax", "4");
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await page.screenshot({ path: info.outputPath("pinned-zh.png") });
  await expect(local.getByText("无匹配的接收记录")).toBeVisible();
  await expect(local.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    "无匹配的接收记录",
  );
  await expect(local.getByRole("slider")).toHaveCSS("opacity", "0");
  await expect(peer).toContainText("+41 ms");
  expect(
    await timeline.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await auditAccessibility(page, info, "timeline-zh");
  await local.getByRole("button", { name: "固定最新" }).click();
  await expect(local.getByRole("button", { name: "已固定" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(local.getByRole("slider")).toHaveAttribute(
    "aria-valuetext",
    "事件 5",
  );
  await follow.click();
  await expect(cursor).toHaveAttribute("aria-valuenow", "4");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("device timeline waits at a trailing gap and pins the first real RX after it", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(page, true, 41);
  await page.setViewportSize({ width: 420, height: 710 });
  await dialog.getByRole("button", { name: "设备时间轴", exact: true }).click();
  const timeline = dialog.getByRole("region", { name: "设备时间轴" });
  const group = timeline.getByRole("group", {
    name: "Virtual serial",
    exact: true,
  });
  const follow = timeline.getByRole("button", { name: "跟随最新" });
  const cursor = group.getByRole("slider");
  const gap = group.getByRole("button", { name: /固定缺口后首条/ });
  await expect(group.getByText(/轨道末尾有接收缺口/)).toBeVisible();
  await expect(gap).toHaveCount(0);
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 40");
  await dialog.screenshot({ path: info.outputPath("timeline-gap-wait.png") });
  await appendRecords(page, 41, 5);
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 46");
  await expect(group.getByText(/轨道末尾有接收缺口/)).toHaveCount(0);
  await expect(gap).toHaveAccessibleName("固定缺口后首条 · 事件 42");
  await gap.press("Enter");
  const release = group.getByRole("button", {
    name: "取消固定 · 事件 42",
    exact: true,
  });
  await expect(release).toBeFocused();
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 42");
  await expect(group).toContainText("[82, 84)");
  await appendRecords(page, 46, 3);
  await expect(cursor).toHaveAttribute("aria-valuemax", "47");
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 42");
  await expect(release).toBeFocused();
  expect(
    await timeline.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({ path: info.outputPath("timeline-gap-pinned.png") });
  await auditAccessibility(page, info, "timeline-after-gap");
  await release.press("Enter");
  await expect(gap).toBeFocused();
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 49");
  await gap.press("Enter");
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 42");
  await follow.press("Enter");
  await expect(cursor).toHaveAttribute("aria-valuetext", "事件 49");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("device timeline keeps a surviving pin and returns to the same comparison positions", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(page);
  const log = (side: string) =>
    dialog.getByRole("region", {
      name: "Session " + side + " receive records",
    });
  await dialog.getByRole("button", { name: "Link scrolling" }).click();
  await scrollTo(log("A"), 14);
  await scrollTo(log("B"), 25);
  const toggle = dialog.getByRole("button", {
    name: "Device timeline",
    exact: true,
  });
  await toggle.click();
  const timeline = dialog.getByRole("region", { name: "Device timeline" });
  const back = dialog.getByRole("button", {
    name: "Back to comparison",
    exact: true,
  });
  await appendRecords(page, 76, 3);
  await back.click();
  await expect(back).toHaveCount(0);
  await expect(toggle).toBeFocused();
  await expect
    .poll(() => log("A").evaluate((el) => el.scrollTop))
    .toBe(13 * 56);
  await expect
    .poll(() => log("B").evaluate((el) => el.scrollTop))
    .toBe(24 * 56);
  await toggle.click();
  const peer = timeline.getByRole("group", {
    name: "Peer serial",
    exact: true,
  });
  const local = timeline.getByRole("group", {
    name: "Virtual serial",
    exact: true,
  });
  const cursor = peer.getByRole("slider");
  await cursor.press("Home");
  await cursor.press("ArrowRight");
  await expect(cursor).toHaveAttribute("aria-valuenow", "1");
  await page.evaluate(() => {
    window.workbenchFixture.deniedRawSessions.push("session");
    window.workbenchFixture.endRaw(
      { code: "PERMISSION_DENIED", message: "Revoked", retryable: false },
      "session",
    );
  });
  await expect(
    local.getByText(
      "Receive records for this session are currently unavailable.",
    ),
  ).toBeVisible();
  await expect(local.getByRole("slider")).toHaveCount(0);
  await expect(cursor).toHaveAttribute("aria-valuenow", "1");
  await expect(cursor).toBeFocused();
  await dialog.screenshot({ path: info.outputPath("survivor-en.png") });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("device timeline links RX cursors, holds a selection during incoming data and resumes live updates", async ({
  page,
}, info) => {
  const { dialog } = await openComparison(page);
  await dialog.getByRole("button", { name: "Device timeline" }).click();
  const timeline = dialog.getByRole("region", { name: "Device timeline" });
  const follow = timeline.getByRole("button", { name: "Follow latest" });
  const cursor = (name: string) =>
    timeline
      .getByRole("group", { name, exact: true })
      .getByRole("slider", { name: "RX cursor" });
  const peer = cursor("Peer serial");
  const local = cursor("Virtual serial");
  async function expectPositions(a: number, b: number) {
    await expect(peer).toHaveAttribute("aria-valuenow", String(a));
    await expect(local).toHaveAttribute("aria-valuenow", String(b));
  }
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  // Reader gaps are boundaries, not RX samples on the second track.
  await expectPositions(75, 74);
  await local.press("Home");
  await expect(follow).toHaveAttribute("aria-pressed", "false");
  await expectPositions(0, 0);
  await local.press("ArrowRight");
  await expectPositions(1, 1);
  await appendRecords(page, 76, 3);
  await expect(peer).toHaveAttribute("aria-valuemax", "78");
  await expect(local).toHaveAttribute("aria-valuemax", "77");
  await expectPositions(1, 1);
  // Peer 400 ms lies between 391 and 411 ms across the missing RX event.
  await peer.press("Home");
  for (let pageIndex = 0; pageIndex < 4; pageIndex++)
    await peer.press("PageUp");
  await expect(peer).toHaveAttribute("aria-valuenow", "40");
  const unmatched = timeline
    .getByRole("group", { name: "Virtual serial", exact: true })
    .getByText("No matching RX");
  await expect(unmatched).toBeVisible();
  await follow.click();
  await expect(unmatched).toBeHidden();
  await expect(follow).toHaveAttribute("aria-pressed", "true");
  await expectPositions(78, 77);
  await appendRecords(page, 79, 2);
  await expectPositions(80, 79);
  const toggle = timeline.getByRole("button", {
    name: "Peer serial",
    exact: true,
  });
  await toggle.click();
  await expect(peer).toHaveCount(0);
  await expect(local).toHaveAttribute("aria-valuenow", "79");
  await toggle.click();
  await expectPositions(80, 79);
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
  ).toBe(2);
  for (const width of [1240, 420]) {
    await page.setViewportSize({ width, height: 760 });
    await expect
      .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await dialog.screenshot({
      path: info.outputPath("device-timeline-" + width + ".png"),
    });
  }
});

test("Chinese narrow workbench explains how to choose two live sessions", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 420, height: 460 });
  await seedWorkbenchFixture(page, { language: "zh", theme: "dark" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page
    .getByRole("menuitem", {
      name: zhCN["workbench.tools.liveComparison"],
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog", {
    name: zhCN["workbench.tools.liveComparison"],
  });
  await expect(
    dialog.getByText(zhCN["liveCompare.needSessions"], { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("combobox", {
      name: zhCN["liveCompare.left"],
      exact: true,
    }),
  ).toBeDisabled();
  await dialog.screenshot({
    path: info.outputPath("live-session-comparison-empty-zh.png"),
  });
});
