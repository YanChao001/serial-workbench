import { pasteLines } from "./automation-hex";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { measuredCaptureInputs } from "../../scripts/test-fixtures/uart/capture";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import {
  seedMeasuredUartWorkbench,
  uartWaveformActions,
} from "./uart-waveform.fixture";
import { seedWorkbenchFixture } from "./workbench.fixture";
import { rxSource, workbenchStreamItems } from "./workbench-stream.fixture";

function measuredSamples(name: string) {
  return readFileSync(
    new URL(`../../scripts/test-fixtures/uart/${name}.bin`, import.meta.url),
  );
}

async function openWaveformTool(page: Page, strings = en) {
  const menu = page.getByRole("button", {
    name: strings["workbench.tools.more"],
    exact: true,
  });
  await menu.press("ArrowDown");
  await page
    .getByRole("menuitem", { name: strings["workbench.uart.title"] })
    .click();
  return {
    menu,
    dialog: page.getByRole("dialog", { name: strings["workbench.uart.title"] }),
  };
}

for (const { language, width, height, strings } of [
  { language: "en", width: 1240, height: 760, strings: en },
  { language: "zh", width: 410, height: 460, strings: zhCN },
] as const) {
  test(`offline UART file selection and validation fit at ${width}px`, async ({
    page,
  }, info) => {
    const hostId = "workbench-gui-host";
    const name = "controller-".repeat(12) + "logic-export.txt";
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {
      language,
      theme: language === "zh" ? "dark" : "light",
      sidebarCollapsed: true,
      extraActions: uartWaveformActions,
      transferSource: {
        reference: { hostId, id: "logic-source", kind: "file", revision: "1" },
        name,
        mime: "text/plain",
        length: "32",
      },
    });
    await page.goto("./#/");
    const { menu, dialog } = await openWaveformTool(page, strings);
    const choose = dialog.getByRole("button", {
      name: strings["workbench.uart.choose"],
    });
    await expect(choose).toBeEnabled();
    await choose.focus();
    await choose.press("Enter");
    await expect(
      dialog.getByRole("textbox", {
        name: strings["workbench.uart.captureFile"],
      }),
    ).toHaveValue("");
    await expect(
      dialog.getByText(strings["workbench.uart.fileType"]),
    ).toBeVisible();
    await expect(choose).toBeFocused();
    const picked = await page.evaluate(
      () => window.workbenchFixture.filePickerCalls,
    );
    expect(picked).toMatchObject([{ role: "source" }]);
    const box = await choose.boundingBox();
    if (!box) throw new Error("Missing file chooser geometry");
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(width);
    expect(
      await dialog.evaluate(
        (element) => element.scrollWidth - element.clientWidth,
      ),
    ).toBeLessThanOrEqual(1);
    await info.attach("uart-waveform-dialog", {
      body: await dialog.screenshot(),
      contentType: "image/png",
    });
    await dialog.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();
  });
}

async function emitRuleMatch(page: Page, count: number) {
  await page
    .getByRole("button", { name: en["workbench.tools.more"], exact: true })
    .press("ArrowDown");
  const name = en["ruleTrigger.title"];
  await page.getByRole("menuitem", { name, exact: true }).click();
  const rule = page.getByRole("dialog", { name, exact: true });
  await rule.getByRole("button", { name: "Load example", exact: true }).click();
  await rule.getByRole("button", { name: "Save JSON", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.savedTextExports.length),
    )
    .toBe(1);
  await rule
    .getByRole("button", { name: en["ruleTrigger.arm"], exact: true })
    .click();
  const status = rule.getByRole("status");
  await expect(status).toContainText(en["ruleTrigger.armed"]);

  // 通知只覆盖 #44 的 RX [2, 8)。后一条内容相同，但已经位于 [10, 20)。
  const source = rxSource();
  const data = Buffer.from("x\nALARM\nyy");
  const items = Array.from({ length: count }, (_, index) => ({
    kind: "source",
    event: {
      ...source,
      eventSeq: String(44 + index),
      time: {
        ...source.time,
        sourceMonoNs: String(9007199254740993n + BigInt(index) * 500000n),
      },
      payload: {
        bytesBase64: data.toString("base64"),
        byteStart: String(index * data.length),
        byteEnd: String((index + 1) * data.length),
      },
    },
  }));
  expect(
    await page.evaluate(
      (batch) => window.workbenchFixture.emitRaw(batch),
      items,
    ),
  ).toBe(1);
  await page.evaluate(() => window.workbenchFixture.finishRuleNotification());
  await expect(status).toContainText("Bench alert received");
  await expect(status).toContainText("[2, 8)");
  await page.keyboard.press("Escape");
  await expect(rule).toBeHidden();
}

async function decodeOverlappedCsv(
  page: Page,
  session?: "markers" | "rule" | "busyRule",
) {
  await page.setViewportSize({ width: 410, height: 600 });
  const [, capture] = measuredCaptureInputs(
    measuredSamples("rx-tx-overlapped"),
    [
      { name: "RX", bit: 3 },
      { name: "TX", bit: 4 },
    ],
    2_000_000,
  );
  const notificationRule = session === "rule" || session === "busyRule";
  const { calls, pickAlignment, pickCapture, cancelPicker } =
    await seedMeasuredUartWorkbench(page, {
      ...capture,
      name: "overlapped.csv",
      notificationRule,
    });
  if (session) {
    await page.getByRole("button", { name: "Open Virtual serial" }).click();
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
      )
      .toBe(1);
  }
  if (notificationRule) {
    await emitRuleMatch(page, session === "busyRule" ? 65 : 2);
  } else if (session === "markers") {
    const items = workbenchStreamItems();
    for (const item of items) {
      if (item.kind !== "source") continue;
      const rx = item.event.kind === "rx";
      item.event.time = {
        ...item.event.time,
        sourceMonoNs: rx ? "9007199255240993" : "9007199254740993",
      };
      if (item.event.kind === "rx") {
        const data = Buffer.from("OK\r\n0123456789");
        item.event.payload.bytesBase64 = data.toString("base64");
        item.event.payload.byteEnd = String(data.length);
      }
    }
    expect(
      await page.evaluate<number, unknown[]>(
        (batch) => window.workbenchFixture.emitRaw(batch),
        items,
      ),
    ).toBe(1);
    await expect(
      page.getByRole("log", { name: en["workbench.terminal"] }),
    ).toContainText("OK");
  }
  const { dialog } = await openWaveformTool(page);
  if (session) {
    const take = dialog.getByRole("button", {
      name: en["workbench.uart.snapshot"],
    });
    await take.press("Enter");
    await expect(take).toBeFocused();
    const clear = dialog.getByRole("button", {
      name: en["workbench.uart.clearSnapshot"],
    });
    await clear.press("Enter");
    await expect(take).toBeFocused();
    await expect(clear).toHaveCount(0);
    await take.press("Enter");
    await expect(
      dialog.getByRole("status").filter({ hasText: "fixture-clock" }),
    ).toBeVisible();
    await dialog.screenshot({
      path: test.info().outputPath("uart-before-file.png"),
    });
  }
  await dialog.getByRole("button", { name: "Choose capture" }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Capture file" }),
  ).toHaveValue("overlapped.csv");
  const inspect = dialog.getByRole("button", { name: "Read channels" });
  await expect(inspect).toBeDisabled();
  await dialog
    .getByRole("textbox", { name: "Sample rate (Hz)" })
    .fill(capture.sampleRateHz);
  await inspect.click();
  await dialog.getByRole("button", { name: "Decode", exact: true }).click();

  await expect(
    dialog.getByRole("heading", { name: "Source tick timeline" }),
  ).toBeVisible();
  return { dialog, capture, calls, pickAlignment, pickCapture, cancelPicker };
}

test("zoomed UART timeline keeps its cursor on cancel and retires details on capture change", async ({
  page,
}, info) => {
  const { dialog, pickCapture, cancelPicker, calls } =
    await decodeOverlappedCsv(page);
  const field = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  const rx = dialog.getByRole("region", { name: "RX", exact: true });
  await rx.getByText("1617–1786", { exact: true }).click();
  const bit = rx.getByText("1 @ 1781", { exact: true });
  await expect(bit).toBeVisible();
  await dialog.getByText(en["workbench.uart.align"], { exact: true }).click();
  await field("Clock ID").fill("scope");
  await field("Tick A").fill("58");
  await field("Serial ns A").fill("9007199254740993");
  await field("Tick B").fill("1058");
  await field("Serial ns B").fill("9007199255240993");
  const lookup = field("Locate serial time (ns)");
  await lookup.fill("9007199254961993");
  await expect(dialog.locator('li[aria-current="true"]')).toHaveCount(2);
  const zoom = dialog.getByRole("combobox", { name: "Timeline zoom" });
  await expect(dialog.getByText("500 ns per tick")).toBeVisible();
  const chart = dialog.getByRole("group", { name: en["workbench.uart.pan"] });
  for (const scale of [2, 4, 8, 16]) {
    await zoom.press("ArrowDown");
    await page.getByRole("option", { name: scale + "×", exact: true }).click();
    await expect(zoom).toHaveText(scale + "×");
    expect(
      await chart.evaluate((el) => el.scrollWidth / el.clientWidth),
    ).toBeCloseTo(scale, 1);
  }
  await expect(chart).toHaveAttribute("tabindex", "0");
  const offset = () => chart.evaluate((el) => el.scrollLeft);
  const left = await offset();
  expect(left).toBeGreaterThan(0);
  await chart.press("ArrowRight");
  await expect.poll(offset).toBeGreaterThan(left);
  await lookup.fill("9007199255140993");
  await expect(dialog.getByText(/Estimated tick 858/)).toBeVisible();
  await expect.poll(offset).toBeGreaterThan(left * 1.5);
  await expect(chart).toHaveAccessibleDescription(/^80[34] 91[12]$/);
  await zoom.focus();
  await zoom.scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("uart-zoom.png") });
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  const choose = dialog.getByRole("button", { name: "Choose capture" });
  await cancelPicker();
  await choose.click();
  await expect(choose).toBeEnabled();
  await expect(zoom).toHaveText("16×");
  await expect(lookup).toHaveValue("9007199255140993");
  await expect(bit).toBeVisible();
  const [vcd] = measuredCaptureInputs(
    measuredSamples("hello-world-8e1"),
    [{ name: "TX", bit: 0 }],
    1_000_000,
  );
  await pickCapture("next.vcd", vcd.captureBase64);
  await choose.click();
  await expect(field("Capture file")).toHaveValue("next.vcd");
  await expect(zoom).toHaveCount(0);
  await expect(bit).toHaveCount(0);
  await dialog.getByRole("button", { name: "Read channels" }).click();
  await dialog.getByRole("combobox", { name: "Parity", exact: true }).click();
  await page.getByRole("option", { name: "Even", exact: true }).click();
  await dialog.getByRole("button", { name: "Decode", exact: true }).click();
  await expect(zoom).toHaveText("1×");
  await expect(chart).not.toHaveAttribute("tabindex", "0");
  await expect(rx).toHaveCount(0);
  await expect(lookup).toHaveCount(0);
  await expect(dialog.locator('li[aria-current="true"]')).toHaveCount(0);
  const tx = dialog.getByRole("region", { name: "TX", exact: true });
  await expect(tx.locator("details[open]")).toHaveCount(0);
  await tx.locator("summary").first().press("Enter");
  await expect(
    tx.locator("details[open]").getByText("Parity valid", { exact: true }),
  ).toBeVisible();
  await expect(tx.getByText("0 @ 1313", { exact: true })).toBeVisible();
  await tx.locator("summary").first().scrollIntoViewIfNeeded();
  await dialog.screenshot({ path: info.outputPath("uart-switched.png") });
  expect(calls).toHaveLength(4);
  expect(calls[0]?.target.id).not.toEqual(calls[2]?.target.id);
});

test("UART last match selects only the notified RX event among identical samples", async ({
  page,
}) => {
  const { dialog } = await decodeOverlappedCsv(page, "rule");
  await dialog.getByText(en["workbench.uart.align"], { exact: true }).click();
  const combo = (name: string) =>
    dialog.getByRole("combobox", { name, exact: true });
  const direction = combo(en["workbench.uart.markerDirection"]);
  const a = combo(en["workbench.uart.nsA"]);
  const b = combo(en["workbench.uart.nsB"]);
  const options = page.getByRole("option");
  const hit = /RX #44 · 78 0A 41 4C 41 52 4D 0A 79 79 · 9007199254740993 ns/;
  const next = /RX #45 · 78 0A 41 4C 41 52 4D 0A 79 79 · 9007199255240993 ns/;
  await direction.press("Enter");
  await page
    .getByRole("option", {
      name: en["workbench.uart.markerMatch"],
      exact: true,
    })
    .press("Enter");
  await a.press("Enter");
  await expect(options).toHaveCount(1);
  await expect(options).toHaveText(hit);
  await options.press("Enter");
  await expect(a).toHaveText(hit);
  await expect(
    page.getByText("Bench alert received", { exact: true }),
  ).toBeHidden();
  const selectedFilter = direction.locator('[data-slot="select-value"]');
  expect(
    await selectedFilter.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await dialog.screenshot({
    path: test.info().outputPath("uart-notification-marker.png"),
  });
  await direction.press("Enter");
  await page.getByRole("option", { name: "RX", exact: true }).press("Enter");
  await expect(a).toHaveText(hit);
  await b.press("Enter");
  await expect(options).toHaveCount(2);
  await expect(page.getByRole("option", { name: hit })).toBeVisible();
  await page.getByRole("option", { name: next }).press("Enter");
  await expect(b).toHaveText(next);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("UART recovers a notified RX just outside the latest 64 identical events", async ({
  page,
}) => {
  const { dialog } = await decodeOverlappedCsv(page, "busyRule");
  await dialog.getByText(en["workbench.uart.align"], { exact: true }).click();
  const a = dialog.getByRole("combobox", {
    name: en["workbench.uart.nsA"],
    exact: true,
  });
  const options = page.getByRole("option");
  await a.press("Enter");
  await expect(options).toHaveCount(64);
  await expect(options.first()).toContainText("RX #45 ·");
  await page.keyboard.press("Escape");

  const recover = dialog.getByRole("button", {
    name: en["workbench.uart.matchSnapshot"],
    exact: true,
  });
  const status = dialog
    .getByRole("status")
    .filter({ hasText: "fixture-clock" });
  await expect(status).toContainText("#45–#108");
  await recover.press("Enter");
  await expect(recover).toBeFocused();
  await expect(status).toContainText("#44–#107");
  await dialog
    .getByRole("combobox", {
      name: en["workbench.uart.markerDirection"],
      exact: true,
    })
    .press("Enter");
  await page
    .getByRole("option", {
      name: en["workbench.uart.markerMatch"],
      exact: true,
    })
    .press("Enter");
  await a.press("Enter");
  await expect(options).toHaveCount(1);
  await options.press("Enter");
  await expect(a).toHaveText(/RX #44 · .* · 9007199254740993 ns/);
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("session marker search narrows a frozen event list and keeps explicit anchors at 410px", async ({
  page,
}, info) => {
  const { dialog } = await decodeOverlappedCsv(page, "markers");
  await dialog.getByText(en["workbench.uart.align"], { exact: true }).click();
  await dialog.getByLabel("Tick A", { exact: true }).fill("58");
  await dialog.getByLabel("Tick B", { exact: true }).fill("1058");
  await expect(
    dialog.getByRole("button", { name: en["workbench.uart.manual"] }),
  ).toBeVisible();
  const combo = (name: string) =>
    dialog.getByRole("combobox", { name, exact: true });
  const direction = combo(en["workbench.uart.markerDirection"]);
  const prefix = dialog.getByRole("textbox", {
    name: en["workbench.uart.markerPrefix"],
  });
  const a = combo(en["workbench.uart.nsA"]);
  const b = combo(en["workbench.uart.nsB"]);
  await prefix.fill("4f 4b");
  await prefix.press("Enter");
  await expect(prefix).toBeFocused();
  await expect(b).toHaveText(en["workbench.uart.pickEvent"]);
  await b.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page
    .getByRole("option", { name: /RX #3 .*4F 4B 0D 0A/ })
    .press("Enter");
  await expect(b).toContainText("RX #3");
  await direction.press("Enter");
  await page.getByRole("option", { name: "TX", exact: true }).click();
  await expect(a).toBeDisabled();
  await expect(b).toContainText("RX #3");
  await prefix.fill("");
  await expect(a).toBeEnabled();
  await expect(a).toHaveText(en["workbench.uart.pickEvent"]);
  await a.press("Enter");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: /TX #2 .*53 54 41/ }).press("Enter");
  await expect(a).toContainText("TX #2");
  await expect(a).toContainText("9007199254740993 ns");
  await expect(b).toContainText("RX #3");
  const recover = dialog.getByRole("button", {
    name: en["workbench.uart.matchSnapshot"],
  });
  await recover.press("Enter");
  await expect(recover).toBeFocused();
  await expect(
    dialog.getByText(en["workbench.uart.matchMissing"]),
  ).toBeVisible();
  await expect(a).toContainText("TX #2");
  await expect(direction).toHaveText("TX");
  await expect(b).toContainText("36 37 … · 9007199255240993 ns");
  for (const trigger of [a, b]) {
    const value = trigger.locator('[data-slot="select-value"]');
    expect(
      await value.evaluate((el) => {
        const text = el.getBoundingClientRect();
        const button = el.closest("button")!.getBoundingClientRect();
        return Math.max(
          el.scrollWidth - el.clientWidth,
          el.scrollHeight - el.clientHeight,
          button.top - text.top,
          text.bottom - button.bottom,
          button.left - text.left,
          text.right - button.right,
        );
      }),
    ).toBeLessThanOrEqual(1);
  }
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);
  await page.screenshot({
    path: info.outputPath("uart-session-marker.png"),
    animations: "disabled",
  });
  await dialog
    .getByRole("button", { name: en["workbench.uart.exportAlignment"] })
    .press("Enter");
  await expect(
    dialog.getByText(en["workbench.uart.alignmentSaved"]),
  ).toBeVisible();
  const report = await page.evaluate(
    () => window.workbenchFixture.savedTextExports[0]!.content,
  );
  expect(JSON.parse(report)).toMatchObject({
    mode: "session",
    clockId: "fixture-clock",
    durationDeltaNs: "0",
    anchors: [
      {
        tick: "58",
        sourceMonoNs: "9007199254740993",
        eventSeq: "2",
        direction: "TX",
      },
      {
        tick: "1058",
        sourceMonoNs: "9007199255240993",
        eventSeq: "3",
        direction: "RX",
      },
    ],
  });
  expect(report).not.toMatch(/4F 4B|53 54|T0sN|U1RBVFVTPw==/);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("imports measured CSV and shows overlapping RX and TX on the same source timeline", async ({
  page,
}) => {
  const { dialog, capture, calls, pickAlignment } =
    await decodeOverlappedCsv(page);
  const rx = dialog.getByRole("region", { name: "RX", exact: true });
  const tx = dialog.getByRole("region", { name: "TX", exact: true });
  await expect(rx.getByRole("heading")).toHaveText("RX");
  await expect(tx.getByRole("heading")).toHaveText("TX");
  await expect(rx.locator("summary")).toHaveCount(10);
  await expect(tx.locator("summary")).toHaveCount(7);
  await expect(rx.getByText("58–232", { exact: true })).toBeVisible();
  await expect(tx.getByText("500–674", { exact: true })).toBeVisible();
  const filter = dialog.getByRole("switch", {
    name: "List only anomalies in this segment",
  });
  await expect(rx.locator("summary").last()).toContainText(
    "Capture ended before frame completion",
  );
  await expect(filter).toHaveAccessibleDescription("Anomalies: 1 of 17 events");
  await filter.press("Space");
  await filter.scrollIntoViewIfNeeded();
  await page.screenshot({ path: test.info().outputPath("uart-filtered.png") });
  await expect(rx.locator("summary")).toHaveCount(1);
  await expect(tx.locator("summary")).toHaveCount(0);
  await expect(tx.getByText(/No frame errors/)).toBeVisible();
  await rx.getByText("1617–1786", { exact: true }).click();
  await expect(
    rx.getByText("Capture ended before frame completion"),
  ).toBeVisible();
  await expect(rx.getByText("1 @ 1781", { exact: true })).toBeVisible();
  await filter.click();
  await expect(tx.locator("summary")).toHaveCount(7);
  await expect(rx.getByText("1 @ 1781", { exact: true })).toBeVisible();

  await rx.getByText("58–232", { exact: true }).click();
  await rx
    .getByRole("button", { name: "Set start as A, RX tick 58", exact: true })
    .press("Enter");
  const field = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  await expect(field("Serial ns A")).toBeFocused();
  await expect(field("Tick A")).toHaveValue("58");
  await field("Clock ID").fill("host-1");
  await field("Serial ns A").fill("9007199254740993");
  await field("Tick B").fill("1058");
  const exportAlignment = dialog.getByRole("button", {
    name: en["workbench.uart.exportAlignment"],
  });
  await expect(exportAlignment).toHaveCount(0);
  await pasteLines(field("Serial ns B"), "90071992\n55240993");
  await expect(field("Serial ns B")).toHaveValue("90071992 55240993");
  await field("Serial ns B").fill("9007199255240993");
  await expect(exportAlignment).toBeEnabled();
  await expect(rx.locator("summary").first()).toContainText(
    "≈ 9007199254740993 ns · host-1",
  );
  const txFrame = tx.locator("summary").filter({ hasText: "500–674" });
  await expect(txFrame).toContainText("≈ 9007199254961993 ns · host-1");
  await expect(rx.locator("summary").last()).not.toContainText("host-1");
  expect(
    await dialog.evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    ),
  ).toBeLessThanOrEqual(1);

  const lookup = field("Locate serial time (ns)");
  const location = dialog
    .getByRole("status")
    .filter({ hasText: "Estimated tick" });
  await pasteLines(lookup, "1\n2");
  await expect(lookup).toHaveValue("1 2");
  await expect(lookup).toHaveAccessibleDescription(/between A and B/);
  await expect(location).toHaveCount(0);
  await lookup.fill("9007199254961993");
  await lookup.press("Enter");
  await expect(lookup).toBeFocused();
  await expect(location).toContainText("Estimated tick 500");
  await expect(location).toContainText("RX · 0x10 · 404–578");
  await expect(location).toContainText("TX · 0x7E · 500–674");
  await expect(location).toBeInViewport({ ratio: 1 });
  await expect(tx.locator('li[aria-current="true"]')).toContainText("500–674");
  await page.screenshot({
    path: test.info().outputPath("lookup.png"),
    animations: "disabled",
  });
  await lookup.fill("9007199255048993");
  await expect(location).toContainText("Estimated tick 674");
  await expect(location).not.toContainText("500–674");
  await lookup.fill("9007199255240994");
  await expect(location).toHaveCount(0);
  await expect(
    dialog.getByText(en["workbench.uart.locateRange"]),
  ).toBeVisible();
  await expect(tx.locator('li[aria-current="true"]')).toHaveCount(0);
  await lookup.fill("9007199254961993");
  const estimates = dialog.locator("summary").filter({ hasText: "host-1" });
  await txFrame.click();
  await tx
    .getByRole("button", { name: "Set start as C, TX tick 500", exact: true })
    .press("Enter");
  await expect(field("Serial ns C")).toBeFocused();
  await expect(field("Tick C")).toHaveValue("500");
  await expect(exportAlignment).toBeDisabled();
  const check = dialog.getByText(/Check C · observed minus estimated/);
  await field("Serial ns C").fill("9007199254962000");
  await expect(check).toHaveText("Check C · observed minus estimated: +7 ns");
  await exportAlignment.press("Enter");
  const saved = dialog.getByText(en["workbench.uart.alignmentSaved"]);
  await expect(saved).toBeVisible();
  const reports = await page.evaluate(
    () => window.workbenchFixture.savedTextExports,
  );
  expect(reports).toHaveLength(1);
  expect(reports[0]?.name).toBe("uart-alignment.json");
  const report = reports[0]!.content;
  const sha256 = createHash("sha256")
    .update(Buffer.from(capture.captureBase64, "base64"))
    .digest("hex");
  expect(JSON.parse(report)).toEqual({
    schemaVersion: 1,
    waveform: {
      format: "csv",
      sha256,
      sampleRateHz: capture.sampleRateHz,
      startTick: "0",
      endTick: "1786",
      tickFs: "1000000000000000",
      tickDivisor: capture.sampleRateHz,
      rx: "RX",
      tx: "TX",
      uart: calls[1]?.params.uart,
    },
    clockId: "host-1",
    mode: "manual",
    anchors: [
      { tick: "58", sourceMonoNs: "9007199254740993" },
      { tick: "1058", sourceMonoNs: "9007199255240993" },
    ],
    durationDeltaNs: "0",
    check: {
      tick: "500",
      sourceMonoNs: "9007199254962000",
      estimatedNs: "9007199254961993",
      residualNs: "+7",
    },
  });
  const reportPanel = check.locator("xpath=ancestor::details[1]");
  await reportPanel.evaluate((element) =>
    element.scrollIntoView({ block: "center" }),
  );
  await expect(exportAlignment).toBeInViewport({ ratio: 1 });
  await expect(
    reportPanel.getByRole("button", {
      name: en["workbench.uart.importAlignment"],
    }),
  ).toBeInViewport({ ratio: 1 });
  await reportPanel.screenshot({
    path: test.info().outputPath("waveform-check.png"),
  });
  await field("Serial ns C").fill("9007199254961986");
  await expect(saved).toHaveCount(0);
  await expect(check).toHaveText("Check C · observed minus estimated: -7 ns");
  const loadReport = reportPanel.getByRole("button", {
    name: en["workbench.uart.importAlignment"],
  });
  const applyReport = reportPanel.getByRole("button", {
    name: en["workbench.uart.applyAlignment"],
  });
  await field("Tick A").fill("59");
  await field("Serial ns A").fill("9007199254741493");
  await field("Tick B").fill("1059");
  await field("Serial ns B").fill("9007199255241493");
  await lookup.fill("9007199254961993");
  await expect(location).toContainText("Estimated tick 500");
  async function expectCurrentMarkers() {
    await expect(field("Tick A")).toHaveValue("59");
    await expect(field("Serial ns A")).toHaveValue("9007199254741493");
    await expect(field("Tick B")).toHaveValue("1059");
    await expect(field("Serial ns B")).toHaveValue("9007199255241493");
    await expect(field("Tick C")).toHaveValue("500");
    await expect(field("Serial ns C")).toHaveValue("9007199254961986");
    await expect(location).toContainText("Estimated tick 500");
  }
  await pickAlignment(report.replace(sha256, "b".repeat(64)));
  await loadReport.press("Enter");
  await expect(
    reportPanel.getByText(en["workbench.uart.alignmentMismatch"]),
  ).toBeVisible();
  await expect(applyReport).toHaveCount(0);
  await expectCurrentMarkers();
  await pickAlignment(report);
  await loadReport.press("Enter");
  await expect(applyReport).toBeEnabled();
  await expectCurrentMarkers();
  await applyReport.focus();
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
  await page.screenshot({
    path: test.info().outputPath("alignment-preview.png"),
    animations: "disabled",
  });
  await applyReport.press("Enter");
  await expect(field("Tick A")).toHaveValue("58");
  await expect(field("Serial ns A")).toHaveValue("9007199254740993");
  await expect(field("Tick B")).toHaveValue("1058");
  await expect(field("Serial ns B")).toHaveValue("9007199255240993");
  await expect(field("Tick C")).toHaveValue("500");
  await expect(field("Serial ns C")).toHaveValue("9007199254962000");
  await expect(check).toHaveText("Check C · observed minus estimated: +7 ns");
  await expect(lookup).toHaveValue("");
  await expect(location).toHaveCount(0);
  expect(calls).toHaveLength(2);
  await field("Serial ns C").fill("9007199255240993");
  await expect(exportAlignment).toBeDisabled();
  await expect(dialog.getByText(/strictly between A and B/)).toBeVisible();
  await expect(txFrame).toContainText("≈ 9007199254961993 ns · host-1");
  await field("Serial ns C").fill("9007199254961993");
  await expect(check).toHaveText("Check C · observed minus estimated: 0 ns");
  await txFrame.click();
  const clockId = field("Clock ID");
  await clockId.fill(" host-1 ");
  await expect(check).toHaveText("Check C · observed minus estimated: 0 ns");
  await expect(txFrame).toContainText("≈ 9007199254961993 ns · host-1");
  for (const clock of ["host-2", "", "host-1"]) {
    await clockId.fill(clock);
    await expect(clockId).toBeFocused();
    await expect(field("Serial ns A")).toHaveValue("");
    await expect(field("Serial ns B")).toHaveValue("");
    await expect(field("Tick A")).toHaveValue("58");
    await expect(field("Tick B")).toHaveValue("1058");
    await expect(
      dialog.locator("summary").filter({ hasText: "≈" }),
    ).toHaveCount(0);
  }
  await field("Serial ns A").fill("9007199254740993");
  await field("Serial ns B").fill("9007199255240993");
  await expect(txFrame).toContainText("≈ 9007199254961993 ns · host-1");
  await clockId.clear();
  await expect(field("Serial ns A")).toHaveValue("");
  await expect(field("Serial ns B")).toHaveValue("");
  for (const edit of ["replace", "clear"]) {
    await field("Serial ns A").fill("9007199254740993");
    await field("Serial ns B").fill("9007199255240993");
    await clockId.pressSequentially("host-1");
    // C 只在 A、B 成对时可编辑。此处不可离开首次输入的时钟字段。
    await clockId.fill(" host-1 ");
    await expect(estimates.first()).toBeVisible();
    if (edit === "replace") {
      await clockId.press("ControlOrMeta+a");
      await page.keyboard.insertText("host-2");
    } else {
      await clockId.clear();
      await clockId.fill("host-1");
    }
    await expect(clockId).toBeFocused();
    await expect(field("Serial ns A")).toHaveValue("");
    await expect(field("Serial ns B")).toHaveValue("");
    await expect(field("Serial ns C")).toHaveCount(0);
    await expect(check).toHaveCount(0);
    await expect(exportAlignment).toHaveCount(0);
    await clockId.clear();
  }
  await field("Serial ns A").fill("9007199254740993");
  await field("Serial ns B").fill("9007199255240993");
  await clockId.pressSequentially("host-1");
  await clockId.press("Tab");
  await expect(field("Tick C")).toHaveValue("500");
  await expect(field("Serial ns C")).toHaveValue("");
  await expect(check).toHaveCount(0);
  await expect(txFrame).toContainText("≈ 9007199254961993 ns · host-1");

  for (const tick of ["59", "58"]) {
    await field("Tick A").fill(tick);
    await expect(field("Tick A")).toBeFocused();
    await expect(field("Tick A")).toHaveValue(tick);
    await expect(field("Serial ns A")).toHaveValue("");
    await expect(field("Tick B")).toHaveValue("1058");
    await expect(field("Serial ns B")).toHaveValue("9007199255240993");
    await expect(field("Clock ID")).toHaveValue("host-1");
    await expect(estimates).toHaveCount(0);
  }
  await field("Serial ns A").fill("9007199254740993");
  await expect(txFrame).toContainText("≈ 9007199254961993 ns · host-1");

  await tx.getByText("500–674", { exact: true }).click();
  await tx
    .getByRole("button", { name: "Set start as B, TX tick 500", exact: true })
    .click();
  await expect(field("Serial ns B")).toBeFocused();
  await expect(field("Tick B")).toHaveValue("500");
  await expect(field("Serial ns B")).toHaveValue("");
  await expect(field("Serial ns A")).toHaveValue("9007199254740993");
  await expect(estimates).toHaveCount(0);
  await dialog
    .getByText("Align with serial log", { exact: true })
    .locator("..")
    .screenshot({ path: test.info().outputPath("uart-picked-markers.png") });
  await field("Serial ns B").fill("9007199254740992");
  await expect(exportAlignment).toHaveCount(0);
  await expect(estimates).toHaveCount(0);
  expect(
    calls.map(({ actionId, params }) => [actionId, params.sampleRateHz]),
  ).toEqual([
    ["swb.builtin.uart-waveform.inspect", "2000000"],
    ["swb.builtin.uart-waveform.decode", "2000000"],
  ]);
  expect(calls[1]?.params).toMatchObject({ rx: "RX", tx: "TX" });
});

test("imports measured VCD and preserves alignment when paging through parity-checked frames", async ({
  page,
}) => {
  const [capture] = measuredCaptureInputs(
    measuredSamples("hello-world-8e1"),
    [{ name: "TX", bit: 0 }],
    1_000_000,
  );
  const { calls } = await seedMeasuredUartWorkbench(page, {
    ...capture,
    name: "hello-even.vcd",
  });
  const { dialog } = await openWaveformTool(page);
  await dialog.getByRole("button", { name: "Choose capture" }).click();
  await expect(
    dialog.getByRole("textbox", { name: "Capture file" }),
  ).toHaveValue("hello-even.vcd");
  await dialog.getByRole("button", { name: "Read channels" }).click();
  await dialog.getByRole("combobox", { name: "Parity", exact: true }).click();
  await page.getByRole("option", { name: "Even", exact: true }).click();
  await dialog.getByRole("button", { name: "Decode", exact: true }).click();
  const tx = dialog.getByRole("region", { name: "TX", exact: true });
  await expect(tx.locator("summary")).toHaveCount(48);
  const firstFrame = tx.locator("details").filter({ hasText: "1270–2225" });
  await firstFrame.locator("summary").click();
  await expect(
    firstFrame.getByText("Parity valid", { exact: true }),
  ).toBeVisible();
  await expect(firstFrame.getByText("0 @ 1313", { exact: true })).toBeVisible();

  await firstFrame
    .getByRole("button", { name: /Set start as A/ })
    .press("Enter");
  const field = (name: string) =>
    dialog.getByRole("textbox", { name, exact: true });
  await field("Clock ID").fill("host-1");
  await field("Serial ns A").fill("1270000");
  await field("Tick B").fill("2225");
  await field("Serial ns B").fill("2225000");
  const lookup = field("Locate serial time (ns)");
  await lookup.fill("1270000");
  const hit = tx.locator('li[aria-current="true"]');
  await expect(hit).toContainText("1270–2225");

  const previous = dialog.getByRole("button", {
    name: "Previous segment",
    exact: true,
  });
  const next = dialog.getByRole("button", {
    name: "Next segment",
    exact: true,
  });
  const filter = dialog.getByRole("switch", {
    name: "List only anomalies in this segment",
  });
  await filter.click();
  await expect(filter).toHaveAccessibleDescription("Anomalies: 0 of 48 events");
  await expect(tx.locator("summary")).toHaveCount(0);
  await expect(previous).toHaveAttribute("aria-disabled", "true");
  await previous.press("Enter");
  await next.press("Enter");
  await expect(filter).toHaveAccessibleDescription("Anomalies: 0 of 8 events");
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute("aria-disabled", "true");
  await next.dispatchEvent("click");
  await expect(filter).toBeChecked();
  await filter.click();
  await expect(tx.locator("summary")).toHaveCount(8);
  await expect(tx.locator("summary").last()).toContainText("0x0A");
  await previous.press("Enter");
  await expect(tx.locator("summary")).toHaveCount(48);
  await expect(previous).toBeFocused();
  await expect(lookup).toHaveValue("1270000");
  await expect(hit).toContainText("1270–2225");
  await expect(firstFrame.locator("summary")).toContainText(
    "≈ 1270000 ns · host-1",
  );
  await next.press("Enter");
  await expect(tx.locator("summary")).toHaveCount(8);
  await expect(next).toBeFocused();
  await next.scrollIntoViewIfNeeded();
  await dialog.screenshot({
    path: test.info().outputPath("uart-segments.png"),
  });
  expect(calls.map(({ params }) => params.txAfter)).toEqual([
    undefined,
    undefined,
    expect.stringMatching(/^\d+$/),
    undefined,
    calls[2]?.params.txAfter,
  ]);
  for (const { params } of calls.slice(1))
    expect(params.uart).toMatchObject({ parity: "even" });
  const firstRemainingRange = await tx
    .locator("summary span")
    .nth(1)
    .textContent();
  expect(firstRemainingRange?.split("–")[0]).toBe(calls[2]?.params.txAfter);
});

test("ambiguous UART channels and invalid rates wait for explicit corrections", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 410, height: 620 });
  const { calls } = await seedMeasuredUartWorkbench(page, {
    name: "multiple.csv",
    captureBase64: Buffer.from("Sample,A.rx,B.rx\n0,1,1\n1000,1,1").toString(
      "base64",
    ),
    baudSync: true,
  });
  const { dialog } = await openWaveformTool(page);
  await dialog.getByRole("button", { name: "Choose capture" }).click();
  const rate = dialog.getByLabel("Sample rate (Hz)");
  const inspect = dialog.getByRole("button", { name: "Read channels" });
  const overflow = "100000000000000000000";
  await rate.fill(overflow);
  await expect(rate).toHaveValue(overflow);
  await expect(rate).toHaveAccessibleDescription(
    en["workbench.uart.rateRange"],
  );
  await expect(inspect).toBeDisabled();
  await rate.fill("1000000000000");
  await expect(inspect).toBeEnabled();
  await rate.fill("1000000000001");
  await expect(inspect).toBeDisabled();
  await rate.fill("153600");
  await rate.press("Enter");
  const rx = dialog.getByRole("combobox", { name: "RX", exact: true });
  const tx = dialog.getByRole("combobox", { name: "TX", exact: true });
  const decode = dialog.getByRole("button", { name: "Decode", exact: true });
  const measure = dialog.getByRole("button", {
    name: en["workbench.uart.measure"],
  });
  const baud = dialog.getByLabel("Baud rate", { exact: true });
  await expect(rx).toHaveText(en["workbench.uart.pickChannel"]);
  await expect(rx).toBeFocused();
  await expect(rx).toHaveAccessibleDescription(
    en["workbench.uart.ambiguousChannel"],
  );
  await expect(measure).toBeDisabled();
  await expect(decode).toBeDisabled();
  await expect(baud).toHaveAccessibleDescription(/38400/);
  await decode.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath("clock-410.png") });
  await rx.press("ArrowDown");
  await page
    .getByRole("option", { name: en["workbench.uart.skipChannel"] })
    .click();
  await expect(rx).toHaveAccessibleDescription(en["workbench.uart.noChannel"]);
  await expect(measure).toBeDisabled();
  await rx.press("ArrowDown");
  await page.getByRole("option", { name: "B.rx" }).click();
  await expect(measure).toBeEnabled();
  await expect(decode).toBeDisabled();
  await baud.fill(overflow);
  await expect(baud).toHaveValue(overflow);
  await expect(decode).toBeDisabled();
  await baud.fill("38401");
  await baud.press("Enter");
  await expect(decode).toBeDisabled();
  await baud.fill("38400");
  await expect(decode).toBeEnabled();
  await tx.click();
  await page.getByRole("option", { name: "B.rx" }).click();
  await expect(tx).toHaveAccessibleDescription(en["workbench.uart.distinct"]);
  await expect(decode).toBeDisabled();
  await expect(measure).toBeDisabled();
  await tx.click();
  await page
    .getByRole("option", { name: en["workbench.uart.skipChannel"] })
    .click();
  for (const key of [{ repeat: true }, { isComposing: true }, { keyCode: 229 }])
    await baud.dispatchEvent("keydown", { key: "Enter", ...key });
  expect(calls).toHaveLength(1);
  await baud.press("Enter");
  await expect(
    dialog.getByRole("heading", { name: "Source tick timeline" }),
  ).toBeVisible();
  expect(calls).toHaveLength(2);
  expect(calls[1]?.params).toMatchObject({
    rx: "B.rx",
    uart: { baud: "38400" },
  });
  expect(calls[1]?.params).not.toHaveProperty("tx");
  expect(
    await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test("measure 0x55 on a selected capture before applying the rate to the offline decoder", async ({
  page,
}, info) => {
  const bits = "11" + "01".repeat(10) + "11";
  const rows = ["Sample,RX"];
  for (const level of bits)
    for (let i = 0; i < 16; i++) rows.push(rows.length - 1 + "," + level);
  const { calls } = await seedMeasuredUartWorkbench(page, {
    name: "sync.csv",
    captureBase64: Buffer.from(rows.join("\n")).toString("base64"),
    baudSync: true,
  });
  const { dialog } = await openWaveformTool(page);
  await dialog.getByRole("button", { name: "Choose capture" }).click();
  await dialog
    .getByRole("textbox", { name: "Sample rate (Hz)" })
    .fill("153600");
  await dialog.getByRole("button", { name: "Read channels" }).click();
  await dialog
    .getByRole("button", { name: en["workbench.uart.measure"] })
    .click();
  const baud = dialog.getByRole("textbox", { name: "Baud rate", exact: true });
  await expect(dialog.getByText(/9600 baud/)).toBeVisible();
  await expect(baud).toHaveValue("115200");
  await expect(
    dialog.getByRole("button", { name: "Decode", exact: true }),
  ).toBeDisabled();
  await dialog.screenshot({ path: info.outputPath("uart-measure.png") });
  await dialog
    .getByRole("button", { name: en["workbench.uart.applyBaud"] })
    .click();
  await expect(baud).toHaveValue("9600");
  expect(calls.map((c) => c.actionId)).toEqual([
    "swb.builtin.uart-waveform.inspect",
    "swb.market.baud-sync.measure",
  ]);
  await dialog.getByRole("button", { name: "Decode", exact: true }).click();
  const frames = dialog
    .getByRole("region", { name: "RX", exact: true })
    .locator("summary");
  await expect(frames).toHaveCount(2);
  await expect(frames).toHaveText([/55/, /55/]);
});
