import { expect, test, type Page } from "@playwright/test";
import { session } from "../../src/features/workbench/test-fixtures";
import { zhCN } from "../../src/i18n/zh-CN";
import { en } from "../../src/i18n/en";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

async function openGuide(page: Page, zh = false) {
  const words = zh ? zhCN : en;
  const name = words["workbench.tools.diagnostics"];
  await page
    .getByRole("button", { name: words["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  await page.getByRole("menuitem", { name, exact: true }).click();
  return page.getByRole("dialog", { name, exact: true });
}

async function inspect(page: Page, problem: string) {
  await page.getByRole("combobox", { name: "Problem to check" }).click();
  await page.getByRole("option", { name: problem, exact: true }).click();
}

test("a failed open keeps its port and retries only after the operator asks", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    connectFailure: {
      code: "ACCESS_DENIED",
      message: "private fixture detail",
      retryable: false,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectCalls))
    .toEqual(["device"]);

  const dialog = await openGuide(page);
  await expect(
    dialog.getByRole("combobox", { name: en["workbench.guide.check"] }),
  ).toHaveText(en["workbench.guide.connectionProblem"]);
  await expect(
    dialog.getByText("Virtual serial", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByText("ACCESS_DENIED", { exact: true })).toHaveCount(
    0,
  );
  await expect(dialog.getByText("private fixture detail")).toHaveCount(0);
  await dialog
    .getByRole("button", {
      name: en["workbench.diagnostics.retryOpen"],
      exact: true,
    })
    .click();
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.connectCalls))
    .toEqual(["device", "device"]);
});

for (const zh of [true, false]) {
  test(`held Enter across diagnostic details cannot retry a connection (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const words = zh ? zhCN : en;
    await seedWorkbenchFixture(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      sharedSettings: { fontSize: "lg" },
      connectFailure: {
        code: "ACCESS_DENIED",
        message: "private fixture detail",
        retryable: false,
      },
    });
    await page.goto("./#/");
    const calls = () =>
      page.evaluate(() => window.workbenchFixture.connectCalls);
    await page
      .getByRole("button", {
        name: zh ? "打开 Virtual serial" : "Open Virtual serial",
        exact: true,
      })
      .click();
    await expect.poll(calls).toEqual(["device"]);
    const guide = await openGuide(page, zh);
    await page.setViewportSize({ width: 360, height: 520 });
    const retry = guide.getByRole("button", {
      name: words["workbench.diagnostics.retryOpen"],
      exact: true,
    });
    const error = words["workbench.diagnostics.errorCode"];
    const details = guide.getByRole("button", { name: error, exact: true });
    const code = page.getByRole("textbox", { name: error, exact: true });
    await details.focus();
    await page.keyboard.down("Enter");
    try {
      await expect(code).toHaveValue("ACCESS_DENIED");
      await page.screenshot({ path: info.outputPath("code.png") });
      expect(await code.evaluate((el) => el.clientHeight)).toBeLessThan(100);
      expect(
        await code.evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(1);
      await code.press("Escape");
      await expect(details).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(retry).toBeFocused();
      await page.screenshot({ path: info.outputPath("retry.png") });
      await page.keyboard.down("Enter");
      await expect(retry).toBeFocused();
      expect(await calls()).toEqual(["device"]);
    } finally {
      await page.keyboard.up("Enter");
    }
    await expect(retry).toBeInViewport({ ratio: 1 });
    await retry.press("Enter");
    await expect.poll(calls).toEqual(["device", "device"]);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("a focused retry cannot open a replacement device on Enter", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {
    language: "en",
    watchDeviceDirectory: true,
    connectFailure: {
      code: "BACKEND_DISCONNECTED",
      message: "device removed",
      retryable: false,
    },
  });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const dialog = await openGuide(page);
  const retry = dialog.getByRole("button", {
    name: en["workbench.diagnostics.retryOpen"],
    exact: true,
  });
  await retry.focus();
  await expect(retry).toBeFocused();
  const replacement = {
    deviceId: "other-device",
    hostId: "workbench-gui-host",
    systemName: "Other virtual port",
    fingerprint: { transport: "virtual", evidence: "unreliable" } as const,
    capabilities: session().capabilities,
  };
  expect(
    await page.evaluate(
      (device) => window.workbenchFixture.publishDeviceDirectory([device]),
      replacement,
    ),
  ).toBe(1);
  await expect(
    dialog.getByText(replacement.systemName, { exact: true }),
  ).toBeVisible();
  // 先确认没有可接收回车的打开按钮。按下后才检查会误把请求中的空档当作安全状态。
  await expect(retry).toHaveCount(0);
  await expect(
    dialog.getByRole("button", {
      name: en["workbench.tools.open"],
      exact: true,
    }),
  ).toHaveCount(0);
  await page.screenshot({ path: test.info().outputPath("replacement.png") });
  await expect(
    dialog.getByRole("combobox", { name: en["workbench.guide.check"] }),
  ).toBeFocused({ timeout: 1200 });
  await page.keyboard.press("Enter");
  expect(
    await page.evaluate(() => window.workbenchFixture.connectCalls),
  ).toEqual(["device"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const zh of [false, true]) {
  test(`encoding diagnosis keeps HEX available while detection loads or fails (${zh ? "zh" : "en"})`, async ({
    page,
  }, info) => {
    const words = zh ? zhCN : en;
    await seedWorkbenchFixture(page, {
      language: zh ? "zh" : "en",
      theme: zh ? "dark" : "light",
      sidebarCollapsed: true,
      sharedSettings: { fontSize: "lg" },
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route("**/assets/encoding-detection-*.js", async (route) => {
      await gate;
      await route.abort();
    });
    try {
      await page.goto("./#/");
      await page
        .getByRole("button", {
          name: zh ? "打开 Virtual serial" : "Open Virtual serial",
          exact: true,
        })
        .click();
      const draft = page.getByRole("textbox", {
        name: words["workbench.draft"],
        exact: true,
      });
      await draft.fill("NOT SENT");
      await expect
        .poll(() =>
          page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
        )
        .toBeGreaterThan(0);
      const subscriptions = await page.evaluate(() =>
        window.workbenchFixture.rawSubscriptions.slice(),
      );
      await page.evaluate(
        (value: unknown[]) => window.workbenchFixture.emitRaw(value),
        workbenchStreamItems() as unknown[],
      );
      const guide = await openGuide(page, zh);
      await page.setViewportSize({ width: 360, height: 560 });
      const check = guide.getByRole("combobox", {
        name: words["workbench.guide.check"],
      });
      await check.press("Enter");
      await page
        .getByRole("option", {
          name: words["workbench.guide.encodingProblem"],
          exact: true,
        })
        .click();
      await expect(
        guide.getByText(words["workbench.encodingLoading"], { exact: true }),
      ).toBeVisible();
      const hex = guide.getByRole("button", {
        name: words["workbench.tools.hex"],
        exact: true,
      });
      const apply = guide.getByRole("button", {
        name: words["workbench.guide.applyEncoding"],
      });
      const count = guide
        .getByText(words["workbench.encodingSampleBytes"], { exact: true })
        .locator("..")
        .locator("dd");
      await page.screenshot({ path: info.outputPath("waiting.png") });
      await expect(hex).toBeVisible();
      await expect(count).toHaveText("4");
      await expect(apply).toHaveCount(0);
      await check.focus();
      await page.keyboard.press("Tab");
      await expect(hex).toBeFocused();
      release();
      await expect(guide.getByRole("alert")).toHaveText(
        words["workbench.guide.detectionFailed"],
      );
      if (zh) {
        const label = guide.getByText(
          words["workbench.guide.detectedEncoding"],
          { exact: true },
        );
        expect(
          await label.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length;
          }),
        ).toBe(1);
      }
      await page.screenshot({ path: info.outputPath("failed.png") });
      await expect(hex).toBeFocused();
      await expect(hex).toBeInViewport({ ratio: 1 });
      await expect(count).toHaveText("4");
      await expect(apply).toHaveCount(0);
      const body = guide.locator(".workbench-dialog-body");
      expect(
        await body.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.keyboard.press("Enter");
      await expect(guide).toBeHidden();
      await expect(
        page.getByText("4F 4B 0D 0A", { exact: true }),
      ).toBeVisible();
      await expect(draft).toHaveValue("NOT SENT");
      expect(
        await page.evaluate(() => window.workbenchFixture.rawSubscriptions),
      ).toEqual(subscriptions);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    } finally {
      release();
    }
  });
}

test("encoding diagnosis uses live RX and returns to the same view without resending", async ({
  page,
}) => {
  await seedWorkbenchFixture(page, {});
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  const current = page.getByRole("tab", {
    name: "Virtual serial",
    exact: true,
  });
  await expect(current).toHaveAttribute("aria-selected", "true");
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBeGreaterThan(0);
  const subscription = await page.evaluate(() =>
    window.workbenchFixture.rawSubscriptions.slice(),
  );

  const items = workbenchStreamItems();
  const rx = items.find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (rx?.kind !== "source" || rx.event.kind !== "rx")
    throw new Error("Missing RX sample");
  const bytes = Buffer.concat([
    Buffer.from([0xff, 0xfe]),
    Buffer.from("RX VERIFIED", "utf16le"),
  ]);
  rx.event.payload.bytesBase64 = bytes.toString("base64");
  rx.event.payload.byteEnd = String(bytes.length);
  await page.evaluate(
    (value: unknown[]) => window.workbenchFixture.emitRaw(value),
    items as unknown[],
  );

  const dialog = await openGuide(page);
  await inspect(page, "Garbled text");
  await page.setViewportSize({ width: 320, height: 520 });
  await page.screenshot({ path: test.info().outputPath("candidate.png") });
  const body = dialog.locator(".workbench-dialog-body");
  expect(
    await body.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await expect(dialog.getByText("UTF-16 LE", { exact: true })).toBeVisible();
  await expect(
    dialog.getByText("Byte-order mark", { exact: true }),
  ).toBeVisible();
  await dialog
    .getByRole("button", { name: "Use encoding and view text" })
    .click();
  await expect(dialog).toBeHidden();
  await expect(current).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("RX VERIFIED", { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions),
  ).toEqual(subscription);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await expect(
    page.getByRole("button", { name: en["workbench.tools.more"], exact: true }),
  ).toBeFocused();
});

test("retained byte ranges distinguish reader loss from unknown source loss", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 360, height: 540 });
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  await page
    .getByRole("button", { name: "Open Virtual serial", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
  const source = workbenchStreamItems()[0];
  if (source?.kind !== "source") throw Error("Expected source sample");
  const { hostId, instanceEpoch, sessionId, sessionEpoch } = source.event;
  const subscription = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions,
  );
  const draft = page.getByRole("textbox", { name: "Send draft", exact: true });
  await draft.fill("NOT SENT");
  const items = [
    {
      kind: "reader_gap",
      gap: {
        hostId,
        instanceEpoch,
        sessionId,
        sessionEpoch,
        reason: "reader_overflow",
        missingEventRange: { start: "1", end: "2" },
        missingByteRanges: [{ direction: "rx", start: "0", end: "128" }],
      },
    },
    {
      kind: "source",
      event: {
        ...source.event,
        eventSeq: "2",
        kind: "gap",
        payload: { reason: "backend_loss", knownExtent: false },
      },
    },
    {
      kind: "source",
      event: {
        ...source.event,
        eventSeq: "3",
        kind: "rx",
        payload: { bytesBase64: "T0sNCg==", byteStart: "128", byteEnd: "132" },
      },
    },
  ];
  await page.evaluate((value) => window.workbenchFixture.emitRaw(value), items);
  const guide = await openGuide(page);
  await inspect(page, "Missing data");
  await expect(
    guide.getByText("RX 128 B · TX 0 B", { exact: true }),
  ).toBeVisible();
  await expect(
    guide.getByText(en["workbench.guide.unknownGapBytes"], { exact: true }),
  ).toBeVisible();
  const details = guide.locator(".workbench-dialog-body");
  const hex = guide.getByRole("button", {
    name: en["workbench.tools.hex"],
    exact: true,
  });
  await expect(hex).toBeInViewport();
  await expect(guide.getByText("RX 128 B · TX 0 B")).toBeInViewport();
  expect(
    await details.evaluate((node) => node.scrollWidth - node.clientWidth),
  ).toBeLessThanOrEqual(1);
  const latest = guide
    .getByText(en["workbench.guide.latestSourceGap"], { exact: true })
    .locator("..")
    .locator("dd");
  await expect(latest).toContainText("Backend loss");
  expect(
    await latest.evaluate(
      (node) =>
        node.clientHeight / parseFloat(getComputedStyle(node).lineHeight),
    ),
  ).toBeLessThanOrEqual(3.1);
  await page.screenshot({ path: info.outputPath("gap-small.png") });
  await page.setViewportSize({ width: 860, height: 680 });
  await expect(
    guide.getByText(en["workbench.guide.nextEvent"], { exact: true }),
  ).toBeInViewport();
  await expect(
    guide.getByRole("button", { name: en["workbench.diagnosisLoad"] }),
  ).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath("gap-wide.png") });
  await guide
    .getByRole("button", { name: en["workbench.tools.hex"], exact: true })
    .click();
  await expect(guide).toBeHidden();
  await expect(
    page.getByRole("tab", { name: "Virtual serial", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText("4F 4B 0D 0A", { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("NOT SENT");
  expect(
    await page.evaluate(() => window.workbenchFixture.rawSubscriptions),
  ).toEqual(subscription);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
