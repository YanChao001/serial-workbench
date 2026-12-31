/// <reference lib="dom" />
import {
  observeTerminalEffects,
  expectNoTerminalEffects,
  recordedRequests,
} from "./terminal-effects";
import { auditAccessibility } from "./accessibility";
import { pasteLines } from "./automation-hex";
import {
  confirmWhilePressed,
  holdCompositionEnter,
  holdEnter,
  repeatEnterAfterTab,
  withComposition,
} from "./keyboard";
import { fieldDraftPrompt } from "../chart-draft-locators";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { checkChartSelection } from "./chart-selection";
import type {
  CaptureRecord,
  ReplayReadResult,
  ReplayRecord,
} from "@serial-workbench/contracts";
import { validateNodePackageManifest } from "../../packages/contracts/src/generated/validators.mjs";
import {
  operation,
  session,
  txItem,
} from "../../src/features/workbench/test-fixtures";
import { en } from "../../src/i18n/en";
import { zhCN } from "../../src/i18n/zh-CN";
import { defaults } from "./json-fixtures";
import { xyCaptureFixture } from "./xy-capture.fixture";
import {
  holdNextFile,
  seedWorkbenchFixture,
  type ReplayLayoutFixture,
} from "./workbench.fixture";
import { workbenchStreamItems } from "./workbench-stream.fixture";

test("replay preserves terminal colors while keeping recorded links in the data view", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1240, height: 760 });
  const recorded = workbenchStreamItems().find(
    (item) => item.kind === "source" && item.event.kind === "rx",
  );
  if (recorded?.kind !== "source")
    throw new Error("Missing recorded RX fixture");
  const label = "Replay device manual";
  const bytes = Buffer.from(
    "\x1b]8;;https://example.invalid/replay\x07\x1b[32m" +
      label +
      "\x1b[0m\x1b]8;;\x07" +
      recordedRequests,
  );
  await seedWorkbenchFixture(page, {
    language: "en",
    sidebarCollapsed: true,
    hostStart: "pending",
    replay: {
      session: { ...session("recorded-ansi"), readOnly: true },
      files: {},
      page: {
        readerGeneration: "1",
        nextRecord: "1",
        atEnd: true,
        records: [
          {
            kind: "inline",
            record: {
              recordOrdinal: "0",
              entry: {
                kind: "event",
                value: {
                  ...recorded.event,
                  kind: "rx",
                  payload: {
                    byteStart: "0",
                    byteEnd: String(bytes.length),
                    bytesBase64: bytes.toString("base64"),
                  },
                },
              },
            },
          },
        ],
      },
    },
  });
  await page.goto("./#/");
  await observeTerminalEffects(page);
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("button", { name: "Locate fixture-attached-replay" })
    .click();
  const replay = page.getByRole("region", { name: "Replay", exact: true });
  await replay
    .getByRole("button", { name: "Read replay", exact: true })
    .click();
  await expect(replay.getByRole("log")).toContainText(label);
  await replay
    .getByRole("button", {
      name: "Switch to HEX to inspect original bytes",
    })
    .click();
  await page
    .getByRole("button", { name: "ANSI terminal", exact: true })
    .click();
  await page.keyboard.press("Escape");
  const ansi = replay.getByRole("region", { name: "ANSI terminal" });
  const cell = ansi.locator(".xterm-rows .xterm-fg-2");
  await expect(cell).toHaveText(label);
  await expect(ansi.getByText("Terminal links", { exact: true })).toHaveCount(
    0,
  );
  const bounds = await cell.boundingBox();
  if (!bounds) throw new Error("Missing recorded terminal cell");
  await page.mouse.click(bounds.x + 3, bounds.y + 4);
  await expectNoTerminalEffects(page);
  await ansi.screenshot({ path: info.outputPath("replay-ansi.png") });
});

test("replay chart traces a compacted and filtered field to both original capture records", async ({
  page,
}, info) => {
  const replaySession = { ...session("chart-replay"), readOnly: true };
  const manifest: unknown = JSON.parse(
    readFileSync(
      new URL(
        "../../packages/plugin-sdk/examples/reference-mdf4/manifest.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (!validateNodePackageManifest(manifest))
    throw new Error("Invalid MDF4 manifest");
  const [action] = manifest.contributes.actions;
  if (!action) throw new Error("MDF4 export action is missing");
  const output = Buffer.from("MDF     4.10    ", "ascii");
  const bytes = Buffer.alloc(90);
  for (let frame = 1; frame <= 45; frame++)
    bytes.writeUInt16BE(frame, (frame - 1) * 2);
  function capture(
    recordOrdinal: string,
    eventSeq: string,
    start: number,
    chunk: Buffer,
  ): ReplayRecord {
    return {
      kind: "inline",
      record: {
        recordOrdinal,
        entry: {
          kind: "event",
          value: {
            hostId: "workbench-gui-host",
            instanceEpoch: "1",
            sessionId: "recorded-port",
            sessionEpoch: "2",
            configurationRevision: "1",
            eventSeq,
            time: {
              sourceMonoNs: eventSeq,
              clockId: "capture-clock",
              receivedWallTime: "2026-11-24T00:00:00.123456789Z",
              precision: {
                source: "host_read",
                resolutionNs: "1",
                syncMethod: "none",
              },
            },
            kind: "rx",
            payload: {
              bytesBase64: chunk.toString("base64"),
              byteStart: String(start),
              byteEnd: String(start + chunk.length),
            },
          },
        },
      },
    };
  }
  const xyFixture = xyCaptureFixture();
  await seedWorkbenchFixture(page, {
    language: "en",
    hostStart: "pending",
    plugin: xyFixture.plugin,
    extraActions: [xyFixture.action],
    framing: {
      action,
      dependencies: [
        { id: manifest.id, version: manifest.version, digest: "c".repeat(64) },
      ],
      page: {
        fileRef: {
          hostId: "workbench-gui-host",
          kind: "plugin_result",
          id: "mdf4-operation",
          revision: "1",
        },
        offset: "0",
        nextOffset: String(output.length),
        totalBytes: String(output.length),
        atEnd: true,
        bytesBase64: output.toString("base64"),
        fingerprint: createHash("sha256").update(output).digest("hex"),
      },
    },
    replay: {
      session: replaySession,
      files: {},
      page: {
        readerGeneration: "1",
        nextRecord: "45",
        atEnd: true,
        records: [
          capture("39", "51", 100, bytes.subarray(0, 63)),
          capture("40", "52", 163, bytes.subarray(63)),
          {
            kind: "inline",
            record: {
              recordOrdinal: "41",
              entry: {
                kind: "reader_gap",
                value: {
                  hostId: "workbench-gui-host",
                  instanceEpoch: "1",
                  sessionId: "recorded-port",
                  sessionEpoch: "2",
                  reason: "capture_overflow",
                  missingEventRange: { start: "53", end: "54" },
                  missingByteRanges: [
                    { direction: "rx", start: "190", end: "192" },
                  ],
                },
              },
            },
          },
          capture("42", "54", 192, Buffer.from([0, 90])),
          {
            kind: "inline",
            record: {
              recordOrdinal: "43",
              entry: {
                kind: "event",
                value: {
                  hostId: "workbench-gui-host",
                  instanceEpoch: "1",
                  sessionId: "recorded-port",
                  sessionEpoch: "2",
                  configurationRevision: "1",
                  eventSeq: "55",
                  time: {
                    sourceMonoNs: "55",
                    clockId: "capture-clock",
                    receivedWallTime: "2026-11-24T00:00:00Z",
                    precision: {
                      source: "host_read",
                      resolutionNs: "1",
                      syncMethod: "none",
                    },
                  },
                  kind: "gap",
                  payload: {
                    knownExtent: false,
                    direction: "rx",
                    reason: "purge",
                  },
                },
              },
            },
          },
          capture("44", "56", 194, Buffer.from([0, 94])),
        ],
      },
    },
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Activity" })
    .getByRole("button", { name: "Locate fixture-attached-replay" })
    .click();
  const replay = page.getByRole("region", { name: "Replay", exact: true });
  await replay.getByRole("button", { name: "Read replay" }).click();
  await replay.getByRole("radio", { name: "HEX", exact: true }).click();
  const raw = replay.getByRole("log").locator("[data-hex-source]");
  await expect(raw).toHaveCount(4);
  const gaps = replay.getByRole("log").locator('[data-direction="gap"]');
  await expect(gaps).toHaveCount(2);
  await expect(gaps.first()).toContainText(
    "Missing source events [53, 54) · Byte range RX [190, 192)",
  );
  await expect(gaps.last()).toContainText(
    "Queue cleared · Byte range RX Unknown",
  );
  await expect(
    page.getByText(en["workbench.gapHelp"], { exact: true }),
  ).toHaveCount(0);
  await raw.evaluateAll(([first, second]) => {
    const start = first?.firstChild;
    const end = second?.firstChild;
    if (!start || !end) throw new Error("Missing replay HEX payload");
    document.getSelection()?.setBaseAndExtent(start, 62 * 3, end, 2);
  });
  await replay
    .getByRole("button", { name: "Plot selected receive bytes" })
    .click();
  const dialog = page.getByRole("dialog", { name: "Replay field chart" });
  const anchor = dialog.getByLabel(en["workbench.fieldChart.replayOffset"]);
  const frameLength = dialog.getByLabel(en["workbench.framing.fixedLength"]);
  await expect(anchor).toBeVisible();
  await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await expect(dialog).toContainText("recorded-port");
  await expect(dialog).not.toContainText("workbench-gui-host");
  const identity = dialog.getByRole("button", {
    name: "Source details",
    exact: true,
  });
  await anchor.press("Shift+Tab");
  await expect(identity).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("workbench-gui-host");
  await expect(page.getByRole("tooltip")).toContainText("recorded-port");
  await identity.press("Escape");
  await expect(page.getByRole("tooltip")).toBeHidden();
  const scan = dialog.getByRole("button", {
    name: en["workbench.framing.scan"],
  });
  await anchor.fill("100");
  await frameLength.fill("2");
  const lines = await Promise.all(
    [anchor, frameLength, scan].map(
      async (control) => (await control.boundingBox())!.y,
    ),
  );
  expect(Math.max(...lines) - Math.min(...lines)).toBeLessThan(2);
  await scan.click();
  await expect(
    dialog.getByText("46 complete frames", { exact: false }),
  ).toContainText("Some frames cannot be assembled");
  await dialog
    .getByRole("textbox", { name: en["workbench.fields.definition"] })
    .fill(
      JSON.stringify({
        version: "1",
        byteLength: 2,
        fields: [
          {
            id: "voltage",
            kind: "integer",
            byteOffset: 0,
            width: 2,
            order: "big",
            scale: "0.5",
            unit: "V",
          },
        ],
      }),
    );
  const chartTitle = dialog.getByText("Field chart", { exact: true });
  await holdEnter(page, chartTitle);
  await expect(chartTitle).toBeFocused();
  const chart = dialog.getByRole("region", {
    name: "Field chart",
    exact: true,
  });
  await chart.getByRole("button", { name: "Plot fields" }).click();
  await expect(chart.getByRole("status")).toHaveText("Frame 32 · 16 V");
  const loadTitle = dialog.getByText("Bus load", { exact: true });
  await holdEnter(page, loadTitle);
  await expect(loadTitle).toBeFocused();
  const bus = dialog.getByRole("region", { name: "Bus load" });
  await expect(bus.getByText(/Clock capture-clock/)).toBeVisible();
  await expect(bus.getByText("Source gap", { exact: true })).toBeVisible();
  await expect(bus.getByText("Reader gap", { exact: true })).toBeVisible();
  await expect(bus.getByText("Unexplained sequence jump")).toHaveCount(0);
  await expect(
    page.getByText(en["workbench.gapHelp"], { exact: true }),
  ).toHaveCount(0);
  await expect(bus.getByText("94 B observed", { exact: true })).toBeVisible();
  const trend = bus.getByRole("group", { name: "Bus load trend" });
  await expect(trend.getByRole("button")).toHaveAccessibleName(
    /Rate unavailable/,
  );
  await bus.screenshot({ path: info.outputPath("replay-bus-gaps.png") });
  await holdEnter(page, loadTitle);
  await expect(bus).toBeHidden();
  const rules = dialog.getByText(en["workbench.anomalies.title"], {
    exact: true,
  });
  await holdEnter(page, rules);
  await expect(rules).toBeFocused();
  const anomalies = rules.locator("..");
  const sequenceRule = anomalies.getByLabel(en["workbench.anomalies.sequence"]);
  await expect(sequenceRule).toBeVisible();
  await sequenceRule.fill("voltage");
  await anomalies
    .getByRole("button", { name: en["workbench.anomalies.inspect"] })
    .click();
  await expect(anomalies.getByRole("status")).toContainText(
    "Frames checked 46 · Findings 0",
  );
  await sequenceRule.press("End");
  await withComposition(page, async (compose) => {
    await compose("ya");
    await expect(sequenceRule).toHaveValue("voltageya");
    await compose("");
  });
  await expect(sequenceRule).toHaveValue("voltage");
  await expect(anomalies.getByRole("status")).toContainText(
    "Intervals skipped due to gaps in source data · 1",
  );
  await expect(anomalies.getByRole("listitem")).toHaveCount(0);
  await anomalies.screenshot({ path: info.outputPath("anomaly-gaps.png") });
  await holdEnter(page, rules);
  await expect(sequenceRule).toBeHidden();
  await rules.press("Space");
  await expect(sequenceRule).toHaveValue("voltage");
  await expect(anomalies.getByRole("status")).toContainText(
    "Intervals skipped due to gaps in source data · 1",
  );
  await rules.press("Enter");
  const drawn = chart.getByRole("img");
  await expect(drawn.locator("polyline")).toHaveCount(2);
  const statistics = chart.getByText("Statistics", { exact: true });
  await holdEnter(page, statistics);
  await expect(statistics).toBeFocused();
  const stat = (name: string) =>
    chart.getByText(name, { exact: true }).locator("+ dd");
  const missing = stat("Missing points");
  const positions = stat("Missing fixed frame positions");
  await expect(positions).toHaveText("1");
  await expect(
    chart.getByText("Recognized frames without a field value"),
  ).toHaveCount(0);
  await expect(missing).toHaveText("1 / 47 (2.13%)");
  await chart.getByRole("checkbox", { name: "Compact curve" }).check();
  await expect(drawn.locator("polyline")).toHaveCount(2);
  await expect(drawn.locator("circle")).toHaveCount(33);
  await expect(drawn.locator("path[data-chart-gaps]")).toHaveCount(1);
  await expect(chart.getByText("32 / 46", { exact: true })).toBeVisible();
  await expect(missing).toHaveText("1 / 47 (2.13%)");
  await expect(positions).toHaveText("1");
  await drawn.screenshot({ path: info.outputPath("replay-trace-lttb.png") });
  await chart
    .locator("dl")
    .filter({ hasText: "Missing points" })
    .screenshot({ path: info.outputPath("replay-trace-statistics.png") });
  await expect(drawn).toHaveAccessibleDescription(
    /voltage \(V\).*Min 0.5 · Max 45.*Frames 1–46/,
  );
  await chart.evaluate((node) => node.scrollIntoView({ block: "start" }));
  await dialog.screenshot({ path: info.outputPath("field-panel.png") });
  const csv = chart.getByRole("button", { name: "Export CSV", exact: true });
  await expect(csv).toHaveAccessibleDescription("Export frames 1–46");
  const exported = () =>
    page.evaluate(() => window.workbenchFixture.savedTextExports.at(-1));
  await csv.click();
  await expect(chart.getByText("Field chart CSV saved.")).toBeVisible();
  const fullExport = await exported();
  expect(fullExport?.name).toBe("serial-workbench-field-chart.csv");
  expect(fullExport?.content.trimEnd().split("\r\n")).toHaveLength(47);

  await chart.getByText("Locate by source byte", { exact: true }).click();
  const eventNumber = chart.getByRole("textbox", {
    name: "Source event number",
  });
  const byteOffset = chart.getByRole("textbox", { name: "Source byte offset" });
  await eventNumber.fill("52");
  await byteOffset.fill("100000000000000000001");
  await expect(byteOffset).toHaveValue("100000000000000000001");
  await expect(byteOffset).toHaveAccessibleDescription(/18446744073709551615/);
  await expect(
    chart.getByRole("button", { name: "Locate byte" }),
  ).toBeDisabled();
  await byteOffset.fill("165");
  await eventNumber.fill("100000000000000000001");
  await expect(eventNumber).toHaveAccessibleDescription(/18446744073709551615/);
  await expect(
    chart.getByRole("button", { name: "Locate byte" }),
  ).toBeDisabled();
  await eventNumber.fill("52");
  const cursor = chart.getByRole("slider", { name: "Frame cursor" });
  const originalFrame = await cursor.getAttribute("aria-valuetext");
  await holdCompositionEnter(page, byteOffset);
  expect(await cursor.getAttribute("aria-valuetext")).toBe(originalFrame);
  await expect(chart.getByRole("status")).not.toHaveText("Frame 33 · 16.5 V");
  await byteOffset.press("Enter");
  await expect(chart.getByRole("status")).toHaveText("Frame 33 · 16.5 V");
  await expect(chart.getByRole("listitem")).toContainText("Capture record 40");

  for (const input of [anchor, frameLength]) {
    const original = await input.inputValue();
    await input.press("End");
    await withComposition(page, async (compose) => {
      await compose("er");
      await expect(input).toHaveValue(original + "er");
      if (input === anchor)
        await dialog.screenshot({
          path: info.outputPath("replay-scan-candidate.png"),
        });
      await expect(chart.getByRole("status")).toHaveText("Frame 33 · 16.5 V");
      await expect(input).toHaveAttribute("aria-invalid", "false");
      await confirmWhilePressed(page, scan, () => compose(""));
    });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(original);
    await expect(byteOffset).toHaveValue("165");
    await expect(chart.getByRole("listitem")).toContainText(
      "Capture record 40",
    );
    await rules.press("Enter");
    await expect(sequenceRule).toHaveValue("voltage");
    await expect(anomalies.getByRole("status")).toContainText(
      "Intervals skipped due to gaps in source data · 1",
    );
    await rules.press("Enter");
  }

  await chart.getByRole("checkbox", { name: "Last 32 frames" }).check();
  await expect(csv).toHaveAccessibleDescription("Export frames 15–46");
  await expect(chart.getByText("Field chart CSV saved.")).toHaveCount(0);
  await expect(positions).toHaveText("1");
  await expect(missing).toHaveText("1 / 33 (3.03%)");
  const line = chart.getByRole("img", { name: "Field value by frame order" });
  const position = { x: 3, y: 5 };
  await checkChartSelection(
    line,
    () => expect(cursor).toHaveValue("33"),
    position,
  );
  await expect(cursor).toHaveValue("15");
  const readout = chart.getByRole("status");
  await cursor.press("End");
  await expect(readout).toHaveAttribute("aria-live", "off");
  await expect(readout).toHaveText("Frame 46 · 45 V");
  await expect(cursor).toHaveAttribute("aria-valuetext", "Frame 46 · 45 V");
  for (let move = 0; move < 14; move++) await cursor.press("ArrowLeft");
  await expect(readout).toHaveText("Frame 32 · 16 V");
  await expect(cursor).toHaveAttribute("aria-valuetext", "Frame 32 · 16 V");
  await cursor.press("Tab");
  await expect(readout).toHaveAttribute("aria-live", "polite");
  const visibility = (hidden: boolean) =>
    page.evaluate((value) => {
      if (value)
        Object.defineProperty(document, "visibilityState", {
          configurable: true,
          value: "hidden",
        });
      else Reflect.deleteProperty(document, "visibilityState");
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
  await visibility(true);
  await expect(readout).toHaveAttribute("aria-live", "off");
  await expect(readout).toHaveText("Frame 32 · 16 V");
  await visibility(false);
  await expect(readout).toHaveAttribute("aria-live", "polite");
  await expect(chart.getByRole("listitem")).toHaveText([
    /Event 51 · Bytes \[162, 163\) · Capture record 39.*00/,
    /Event 52 · Bytes \[163, 164\) · Capture record 40.*20/,
  ]);
  const field = dialog.getByRole("row", { name: /voltage/ });
  await expect(field).toHaveAttribute("data-chart-selected", "true");
  await expect(field).toContainText("Bytes [162, 164)");
  const byteMap = dialog.getByRole("region", {
    name: en["workbench.fields.byteMap"],
  });
  await byteMap.getByRole("button", { name: "Inspect voltage bytes" }).click();
  await expect(
    byteMap.getByText("Original bytes [162, 164)", { exact: true }),
  ).toBeVisible();
  await expect(
    byteMap.getByText("Bytes [162, 164)", { exact: true }),
  ).toBeVisible();
  await expect(byteMap.getByText("16 V", { exact: true })).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: en["workbench.fields.edit"] }),
  ).toHaveCount(0);
  const definition = dialog.getByRole("textbox", {
    name: en["workbench.fields.definition"],
  });
  const originalDefinition = await definition.inputValue();
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "voltage",
          kind: "integer",
          byteOffset: 1,
          width: 1,
          order: "big",
          scale: "0.5",
          unit: "V",
        },
        {
          id: "channel",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
        },
      ],
    }),
  );
  await chart.getByRole("button", { name: "Plot fields" }).click();
  const mode = chart.getByRole("combobox", { name: "Plot type" });
  await mode.click();
  await page.getByRole("option", { name: "XY line", exact: true }).click();
  const xy = chart.getByRole("img", {
    name: "XY line of channel versus voltage",
  });
  await expect(xy.locator("polyline")).toHaveCount(1);
  await expect(xy.locator("circle")).toHaveCount(32);
  await expect(xy).toHaveAccessibleDescription(
    /32 same-frame pairs · X 7.5 – 45 V · Y 0/,
  );
  await csv.click();
  await expect(chart.getByText("Field chart CSV saved.")).toBeVisible();
  const filteredRows = (await exported())?.content.trimEnd().split("\r\n");
  expect(filteredRows).toHaveLength(33);
  expect(filteredRows?.[1]).toMatch(/^15,xy,start,,true,/u);
  expect(filteredRows?.at(-1)).toMatch(/^46,xy,gap,1,true,/u);
  expect(filteredRows?.at(-1)).toContain(",voltage,45,V,90,");
  expect(filteredRows?.at(-1)).toContain(",channel,0,,0,");
  expect(filteredRows?.at(-1)).toContain(
    '""event"":""54"",""start"":""193"",""end"":""194"",""hex"":""5A"",""record"":""42""',
  );
  const stagedAxes = chart.getByRole("region", { name: "Cross-source XY" });
  await stagedAxes.getByRole("button", { name: "Stage as X" }).click();
  await expect(
    stagedAxes.getByText("X · voltage (V) · 32 samples"),
  ).toBeVisible();
  await expect(stagedAxes.getByText("Frames 15–46")).toBeVisible();
  await expect(stagedAxes.getByText(/Replay chart-replay @/)).toBeVisible();
  await expect(
    stagedAxes.getByText(/recorded-port.*capture-clock/),
  ).toBeVisible();
  const xField = chart.getByRole("combobox", {
    name: en["workbench.fieldChart.xField"],
  });
  await xField.click();
  await page.getByRole("option", { name: "channel", exact: true }).click();
  await stagedAxes.getByRole("button", { name: "Replace X" }).click();
  await expect(stagedAxes.getByText("X · channel · 32 samples")).toBeVisible();
  await stagedAxes.getByRole("button", { name: "Stage as Y" }).click();
  await expect(stagedAxes.getByText("Y · channel · 32 samples")).toBeVisible();
  await xField.click();
  await page.getByRole("option", { name: "voltage (V)", exact: true }).click();
  await stagedAxes.getByRole("button", { name: "Replace X" }).click();
  await expect(
    stagedAxes.getByText("X · voltage (V) · 32 samples"),
  ).toBeVisible();
  await expect(stagedAxes.getByText("Y · channel · 32 samples")).toBeVisible();
  const openXy = stagedAxes.getByRole("button", {
    name: "Open cross-source XY",
  });
  await expect(openXy).toBeEnabled();
  await stagedAxes.screenshot({ path: info.outputPath("xy-staged.png") });
  await xy.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await dialog.screenshot({ path: info.outputPath("xy-same.png") });
  await openXy.click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(dialog).toBeVisible();
  const mdf4 = chart.getByRole("button", { name: "Export MDF4", exact: true });
  await expect(mdf4).toHaveAccessibleDescription("Export frames 15–46");
  await page.evaluate(() => {
    window.workbenchFixture.chartArtifactSaveResult = false;
  });
  await mdf4.click();
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.chartArtifactSaves.length),
    )
    .toBe(1);
  await expect(mdf4).toBeEnabled();
  await expect(chart.getByText("Field chart MDF4 saved.")).toHaveCount(0);
  await page.evaluate(() => {
    window.workbenchFixture.chartArtifactSaveResult = true;
  });
  await mdf4.click();
  await expect(chart.getByText("Field chart MDF4 saved.")).toBeVisible();
  const actionId = action.actionId;
  const invocation = await page.evaluate(
    (id) =>
      window.workbenchFixture.invocations.find((item) => item.actionId === id),
    actionId,
  );
  expect(invocation).toMatchObject({
    target: {
      hostId: "workbench-gui-host",
      kind: "session",
      sessionId: "chart-replay",
      sessionEpoch: replaySession.sessionEpoch,
    },
    executionMode: "independent",
  });
  const snapshot = invocation?.params;
  expect(snapshot?.startTimeNs).toBe(
    String(
      BigInt(Date.parse("2026-11-24T00:00:00Z")) * 1_000_000n + 123_456_789n,
    ),
  );
  const channels = snapshot?.channels;
  expect(channels).toMatchObject([
    { name: "primary_voltage", unit: "V" },
    { name: "paired_channel" },
    { name: "frame_index" },
    { name: "event_start" },
    { name: "event_end" },
    { name: "byte_start" },
    { name: "byte_end" },
    { name: "break_before" },
    { name: "first_record" },
    { name: "last_record" },
  ]);
  const samples = snapshot?.samples;
  expect(Array.isArray(samples)).toBe(true);
  if (!Array.isArray(samples)) throw new Error("Missing MDF4 samples");
  expect(samples).toHaveLength(32);
  expect(samples[0]).toEqual({
    elapsedNs: "0",
    values: ["7.5", "0", "15", "51", "52", "128", "130", "0", "39", "39"],
  });
  expect(samples.at(-1)).toEqual({
    elapsedNs: "3",
    values: ["45", "0", "46", "54", "55", "192", "194", "1", "42", "42"],
  });
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.chartArtifactSaves.at(-1),
    ),
  ).toMatchObject({ operationId: "mdf4-operation" });
  const lastPoint = xy.locator("circle").last();
  await cursor.press("Home");
  await checkChartSelection(lastPoint, () => expect(cursor).toHaveValue("15"));
  const xyReading = "Frame 46 · X 45 V · Y 0";
  await expect(readout).toHaveText(xyReading);
  await expect(cursor).toHaveAttribute("aria-valuetext", xyReading);
  await expect(
    chart.getByRole("button", { name: "Show Y field bytes" }),
  ).toBeVisible();
  await mode.click();
  await page.getByRole("option", { name: "Scatter", exact: true }).click();
  const scatter = chart.getByRole("img", {
    name: "Scatter plot of channel versus voltage",
  });
  await expect(scatter.locator("circle")).toHaveCount(32);
  await expect(scatter.locator("polyline")).toHaveCount(0);
  await mode.click();
  await page.getByRole("option", { name: "Frame order", exact: true }).click();
  for (let move = 0; move < 14; move++) await cursor.press("ArrowLeft");
  await definition.fill(originalDefinition);
  await chart.getByRole("button", { name: "Plot fields" }).click();
  await expect(chart.getByRole("status")).toHaveText("Frame 32 · 16 V");
  await chart
    .getByRole("button", { name: "Show bytes in receive view" })
    .click();
  const draftPrompt = page.locator(fieldDraftPrompt);
  await draftPrompt
    .getByRole("button", { name: "Discard and continue", exact: true })
    .click();
  await expect(dialog).toBeHidden();
  await expect(replay.getByLabel("Selected source bytes")).toContainText(
    "00 20",
  );
  await expect(replay.getByLabel("Selected source bytes")).toContainText(
    "[162, 164)",
  );
  await expect
    .poll(() => page.evaluate(() => document.getSelection()?.toString()))
    .toBe("00 20");
  await replay.getByRole("button", { name: "Read replay" }).click();
  await expect(replay.getByLabel("Selected source bytes")).toHaveCount(0);
  await page.goto("./#/plugins?analysis=xy");
  const analysis = page.getByRole("region", { name: "Cross-source XY" });
  await expect(analysis.getByText(/Replay chart-replay @/)).toHaveCount(2);
  await analysis.getByRole("button", { name: "Load staged channels" }).click();
  const input = JSON.parse(
    await analysis
      .getByRole("textbox", { name: "Analysis input (JSON)" })
      .inputValue(),
  );
  expect(input.x.sourceId).toBe("voltage");
  expect(input.x).not.toHaveProperty("owner");
  expect(input.x).not.toHaveProperty("unit");
  expect(input.y.sourceId).toBe("channel");
  expect(input.x.clockId).toBe(input.y.clockId);
  expect(input.anchors).toBeUndefined();
  expect(input.x.samples).toHaveLength(32);
  expect(input.x.samples[0]).toEqual({ monoNs: "51", value: "7.5" });
  expect(input.x.samples.at(-1)).toEqual({
    monoNs: "54",
    value: "45",
    gapBefore: true,
  });

  await page.evaluate(() => {
    window.workbenchFixture.deniedReplayReads.push("chart-replay");
  });
  await expect(
    analysis.getByRole("textbox", { name: "Analysis input (JSON)" }),
  ).toHaveValue("");
  const loadStaged = analysis.getByRole("button", {
    name: "Load staged channels",
  });
  await expect(loadStaged).toHaveCount(0);
  await expect(analysis.getByText(/Replay chart-replay @/)).toHaveCount(0);
  await page.evaluate(() => {
    window.workbenchFixture.deniedReplayReads.length = 0;
  });
  await expect(loadStaged).toHaveCount(0);
});

async function rectangles(page: Page) {
  return page.locator(".workbench").evaluate((root) =>
    Object.fromEntries(
      [
        ".workbench-editor",
        ".workbench-replay",
        ".workbench-replay-toolbar",
        ".workbench-stream-log",
        ".workbench-send",
        ".workbench-draft-frame",
        ".workbench-send-button",
      ].map((selector) => {
        const element = root.querySelector(selector);
        if (!element) throw new Error(`Missing replay layout ${selector}`);
        const { x, y, width, height } = element.getBoundingClientRect();
        return [selector, { x, y, width, height }];
      }),
    ),
  );
}

test("attached replay keeps fixed receive and send rectangles through large-record and settlement details", async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 880, height: 600 });
  const hostId = "workbench-gui-host";
  const replaySession = { ...session("fixture-replay"), readOnly: true };
  const files: ReplayLayoutFixture["files"] = {};
  const records: ReplayRecord[] = [];
  const body = Buffer.from("REPLAY-LAYOUT-CONTENT\n".repeat(4000));
  for (let index = 0; index < 30; index++) {
    const ordinal = String(index);
    const record: CaptureRecord = {
      recordOrdinal: ordinal,
      entry: {
        kind: "event",
        value: {
          hostId,
          instanceEpoch: "1",
          sessionId: replaySession.sessionId,
          sessionEpoch: replaySession.sessionEpoch,
          eventSeq: String(index + 1),
          configurationRevision: "1",
          time: {
            clockId: "fixture-clock",
            sourceMonoNs: index === 0 ? "9007199254740993" : String(index + 1),
            receivedWallTime: "2026-11-10T10:00:00Z",
            precision: {
              source: index === 0 ? "sample_clock" : "host_read",
              resolutionNs: index === 0 ? "250" : "1",
              syncMethod: index === 0 ? "logic-analyzer" : "none",
            },
          },
          kind: "rx",
          payload: {
            bytesBase64: body.toString("base64"),
            byteStart: "0",
            byteEnd: String(body.length),
          },
        },
      },
    };
    const bytes = Buffer.from(JSON.stringify(record));
    const fingerprint = createHash("sha256").update(bytes).digest("hex");
    const reference = {
      hostId,
      kind: "capture_record",
      id: `replay-record-${ordinal}`,
      revision: "1",
    };
    files[reference.id] = {
      reference,
      bytesBase64: bytes.toString("base64"),
      fingerprint,
    };
    records.push({
      kind: "reference",
      recordOrdinal: ordinal,
      recordRef: reference,
      jsonBytes: String(bytes.length),
      jsonSha256: fingerprint,
      deviceId: "recorded-device-42",
    });
  }
  for (let index = 30; index < 50; index++)
    records.push({
      kind: "inline",
      record: {
        recordOrdinal: String(index),
        entry: {
          kind: "tx_settlement",
          value: {
            hostId,
            instanceEpoch: "1",
            receipt: {
              operationId: `private-replay-operation-${index}`,
              sessionId: replaySession.sessionId,
              sessionEpoch: replaySession.sessionEpoch,
              outcome: "accepted",
              bytesBase64: "QQ==",
              byteStart: String(index),
              byteEnd: String(index + 1),
              acceptedRanges: [{ start: "0", end: "1" }],
              unknownRanges: [],
              peerAcknowledged: false,
            },
          },
        },
      },
    });
  const replay: ReplayLayoutFixture = {
    session: replaySession,
    files,
    page: { records, readerGeneration: "1", nextRecord: "50", atEnd: true },
  };
  const failures: string[] = [];
  page.on("pageerror", (error) => failures.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") failures.push(message.text());
  });
  await seedWorkbenchFixture(page, {
    sidebarCollapsed: false,
    theme: "dark",
    language: "en",
    hostStart: "pending",
    replay,
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  // 已附着的会话不会越过本窗口的工作区选择；通过真实活动定位入口打开视图。
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  const activity = page.getByRole("dialog", { name: "Activity", exact: true });
  await activity
    .getByRole("button", {
      name: "Locate fixture-attached-replay",
      exact: true,
    })
    .click();
  const panel = page.getByRole("region", { name: "Replay", exact: true });
  await expect(panel).toBeVisible();
  await expect(
    panel.getByRole("button", { name: "Read replay", exact: true }),
  ).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  const baseline = await rectangles(page);
  for (const name of [
    "Read replay",
    "Pause replay",
    "Resume replay",
    "Seek to record",
  ])
    await expect(
      panel.getByRole("button", { name, exact: true }),
    ).toBeInViewport({ ratio: 1 });
  await panel.getByRole("button", { name: "Read replay", exact: true }).click();
  await expect(panel.getByRole("status")).toHaveText("End reached");
  expect(await rectangles(page)).toEqual(baseline);
  await expect(panel).not.toContainText(/private-replay-operation|accepted/);
  await expect(
    panel.getByRole("button", { name: "Load record", exact: true }),
  ).toHaveCount(0);
  await panel
    .getByRole("button", {
      name: en["workbench.captureProvenance.details"],
      exact: true,
    })
    .click();
  const details = page.getByRole("dialog", {
    name: en["workbench.captureProvenance.details"],
    exact: true,
  });
  await expect(details).toBeVisible();
  const size = () =>
    details.evaluate(({ clientWidth, clientHeight }) => ({
      width: clientWidth,
      height: clientHeight,
    }));
  const detailsSize = await size();
  const picker = details.getByRole("combobox", {
    name: "Record",
    exact: true,
  });
  await expect(picker).toBeVisible();
  await expect(details.getByRole("textbox")).toHaveCount(0);
  await expect(
    details.getByRole("button", { name: "Load record" }),
  ).toHaveCount(1);
  expect(await rectangles(page)).toEqual(baseline);
  await details.screenshot({ path: info.outputPath("replay-details.png") });
  const provenance = details.locator(".workbench-record-provenance");
  await provenance.getByText("Recorded sources", { exact: true }).click();
  await expect(provenance).toContainText("recorded-device-42");
  await details
    .getByRole("button", { name: "Load record", exact: true })
    .click();
  await expect(picker).toBeFocused();
  await provenance
    .getByText("Source clock · Sample clock", { exact: true })
    .click();
  await expect(provenance).toContainText("9007199254740993 ns");
  await expect(provenance).toContainText("250 ns");
  await expect(provenance).toContainText("logic-analyzer");
  const scroll = await details.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    const result = {
      height: element.clientHeight,
      scrollHeight: element.scrollHeight,
      top: element.scrollTop,
    };
    element.scrollTop = 0;
    return result;
  });
  expect(scroll.scrollHeight).toBeGreaterThan(scroll.height);
  expect(scroll.top).toBeGreaterThan(0);
  expect(await size()).toEqual(detailsSize);
  expect(await rectangles(page)).toEqual(baseline);
  await provenance.scrollIntoViewIfNeeded();
  await details.screenshot({
    path: info.outputPath("replay-source-clock.png"),
  });
  await picker.click();
  await expect(
    page.getByRole("option", { name: "#0 · Received bytes", exact: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("option", { name: "#1 · Body not loaded", exact: true }),
  ).toHaveCount(1);
  await page
    .getByRole("option", { name: "#30 · Transmit receipt", exact: true })
    .click();
  await expect(details).toContainText("Transmit receipt");
  await expect(details).toContainText("Bytes accepted by backend: [30, 31)");
  await expect(details).not.toContainText(
    "Bytes accepted by backend: [31, 32)",
  );
  await expect(details).not.toContainText("private-replay-operation");
  await expect(provenance.getByText("Unknown", { exact: true })).toBeVisible();
  await expect(details.getByText("TX", { exact: true })).toBeVisible();
  await expect(details.getByRole("textbox")).toHaveCount(0);
  expect(await size()).toEqual(detailsSize);
  expect(await rectangles(page)).toEqual(baseline);
  const record = panel
    .getByRole("log", { name: "Receive", exact: true })
    .locator(".workbench-long-record");
  await expect(
    record.getByRole("button", { name: /^Long record/i }),
  ).toContainText(String(body.length) + " B");
  await expect(record.locator("pre")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await record.getByRole("button", { name: /^Long record/i }).click();
  await expect(record.locator("pre")).toContainText("REPLAY-LAYOUT-CONTENT");
  expect(await rectangles(page)).toEqual(baseline);
  await expect(panel).not.toContainText(/private-replay-operation|accepted/);
  await page.screenshot({
    path: info.outputPath("replay-expanded-record.png"),
  });
  const evidence = await page.evaluate(() => ({
    queries: window.workbenchFixture.queryInputs.filter(
      (query) =>
        query.actionId === "replay.read" || query.actionId === "file.read",
    ),
    unexpectedCommands: window.workbenchFixture.unexpectedCommands,
    rawSubscriptions: window.workbenchFixture.rawSubscriptions,
    connectCalls: window.workbenchFixture.connectCalls,
  }));
  expect(
    evidence.queries.find((query) => query.actionId === "replay.read")?.params,
  ).toMatchObject({ maxRecords: "100", maxBytes: "65536" });
  expect(
    evidence.queries.filter((query) => query.actionId === "file.read").length,
  ).toBeGreaterThan(1);
  expect(evidence.unexpectedCommands).toEqual([]);
  expect(evidence.rawSubscriptions).toEqual([]);
  expect(evidence.connectCalls).toEqual([]);
  expect(failures).toEqual([]);
  await writeFile(
    info.outputPath("fixture-evidence.json"),
    JSON.stringify(
      {
        source:
          "Explicit headless IPC fixture; not Host or native hardware evidence",
        records: records.length,
        baseline,
        final: await rectangles(page),
        evidence,
        failures,
      },
      null,
      2,
    ),
  );
});

for (const {
  language,
  width,
  height,
  browse,
  seek,
  previous,
  next,
  receiveName,
  firstRange,
  lastRange,
  previousRange,
} of [
  {
    language: "en" as const,
    width: 1240,
    height: 760,
    browse: "Browse archive",
    seek: "Seek to record",
    previous: "Previous archive page",
    next: "Next archive page",
    receiveName: "Receive",
    firstRange: "1–100 / 1000000",
    lastRange: "999901–1000000 / 1000000",
    previousRange: "999801–999900 / 1000000",
  },
  {
    language: "zh" as const,
    width: 420,
    height: 530,
    browse: "浏览归档",
    seek: "定位记录",
    previous: "上一页归档",
    next: "下一页归档",
    receiveName: "接收",
    firstRange: "第 1–100 条，共 1000000 条",
    lastRange: "第 999901–1000000 条，共 1000000 条",
    previousRange: "第 999801–999900 条，共 1000000 条",
  },
]) {
  test(`indexed replay displays only the requested archive page at ${width}px (${language})`, async ({
    page,
  }, info) => {
    const hostId = "workbench-gui-host";
    const replaySession = {
      ...session("archive-replay"),
      sessionEpoch: "7",
      readOnly: true,
    };
    const archivePage = (start: number): ReplayReadResult => {
      const records: ReplayRecord[] = Array.from(
        { length: 100 },
        (_, index) => {
          const ordinal = start + index;
          const bytes = Buffer.from(
            `ARCHIVE-${String(ordinal).padStart(7, "0")}\r\n`,
          );
          return {
            kind: "inline",
            record: {
              recordOrdinal: String(ordinal),
              entry: {
                kind: "event",
                value: {
                  hostId,
                  sessionId: "archive-source",
                  sessionEpoch: "3",
                  instanceEpoch: "2",
                  eventSeq: String(ordinal + 1000000),
                  configurationRevision: "1",
                  time: {
                    clockId: "archive-fixture-clock",
                    sourceMonoNs: String(ordinal * 200_000_000),
                    receivedWallTime: "2026-11-10T10:00:00Z",
                    precision: {
                      source: "host_read",
                      resolutionNs: "1",
                      syncMethod: "none",
                    },
                  },
                  kind: "rx",
                  payload: {
                    bytesBase64: bytes.toString("base64"),
                    byteStart: String((ordinal - 1) * bytes.length),
                    byteEnd: String(ordinal * bytes.length),
                  },
                },
              },
            },
          };
        },
      );
      return {
        records,
        readerGeneration: "1",
        nextRecord: String(start + records.length),
        atEnd: start + records.length === 1000001,
        archiveTotalRecords: "1000000",
      };
    };
    await page.setViewportSize({ width, height });
    await seedWorkbenchFixture(page, {
      language,
      sidebarCollapsed: width <= 420,
      hostStart: "pending",
      replay: {
        session: replaySession,
        files: {},
        page: {
          records: [],
          readerGeneration: "1",
          nextRecord: "1",
          atEnd: true,
        },
        archivePages: {
          "from:1": archivePage(1),
          "from:999901": archivePage(999901),
          "before:999901": archivePage(999801),
          "from:999851": archivePage(999851),
        },
      },
    });
    await page.goto("./#/");
    await expect(page.locator(".workbench")).toBeVisible();
    await page.evaluate(() => window.workbenchFixture.releaseHost());
    await page
      .getByRole("button", {
        name: language === "en" ? "Activity" : "活动",
        exact: true,
      })
      .click();
    await page.getByRole("button", { name: /fixture-attached-replay/ }).click();
    const panel = page.locator(".workbench-replay");
    const status = panel.getByRole("status");
    const toggle = panel.getByRole("button", { name: browse, exact: true });
    const receive = panel.getByRole("log", { name: receiveName, exact: true });
    await toggle.focus();
    await toggle.press("Enter");
    await expect(status).toHaveText(firstRange);
    await expect(toggle).toBeFocused();
    await expect(panel.getByRole("button", { name: previous })).toBeDisabled();
    await expect(
      receive.getByText("ARCHIVE-0000001", { exact: true }),
    ).toBeInViewport();
    const words = language === "en" ? en : zhCN;
    const fixedRects = await rectangles(page);
    const detailsButton = panel.getByRole("button", {
      name: words["workbench.captureProvenance.details"],
      exact: true,
    });
    await detailsButton.click();
    const details = page.getByRole("dialog", {
      name: words["workbench.captureProvenance.details"],
      exact: true,
    });
    await expect(
      details.getByRole("combobox", {
        name: words["workbench.captureProvenance.record"],
        exact: true,
      }),
    ).toBeVisible();
    await expect(details).toBeInViewport({ ratio: 1 });
    await expect(details.getByRole("textbox")).toHaveCount(0);
    expect(await rectangles(page)).toEqual(fixedRects);
    await details.screenshot({
      path: info.outputPath("archive-record-details.png"),
    });
    await page.keyboard.press("Escape");
    await expect(detailsButton).toBeFocused();
    const ordinal = panel.getByRole("textbox", { name: seek });
    await ordinal.fill("1000001");
    await expect(ordinal).toHaveAccessibleDescription(/1000000/);
    await expect(ordinal).toHaveAttribute("aria-invalid", "true");
    await ordinal.press("Enter");
    await expect(
      receive.getByText("ARCHIVE-0000001", { exact: true }),
    ).toHaveCount(1);
    await page.screenshot({
      path: info.outputPath("replay-archive-ordinal.png"),
    });
    await ordinal.fill("999901");
    await ordinal.press("Enter");
    await expect(status).toHaveText(lastRange);
    await expect(
      receive.getByText("ARCHIVE-0999901", { exact: true }),
    ).toBeInViewport();
    await expect(
      receive.getByText("ARCHIVE-0000001", { exact: true }),
    ).toHaveCount(0);
    await expect(panel.getByRole("button", { name: next })).toBeDisabled();
    const mountedRows = receive.locator("[data-stream-row-index]");
    await expect(mountedRows).toHaveCount(100);
    const receiveGlyph = mountedRows
      .first()
      .locator(".workbench-direction-glyph");
    await expect(receiveGlyph).toHaveText("↓");
    await expect(receiveGlyph).toBeVisible();
    await expect(receiveGlyph).toHaveAttribute("aria-hidden", "true");
    await receive.press("End");
    const lastRecord = receive.getByText("ARCHIVE-1000000", { exact: true });
    await expect(lastRecord).toBeInViewport();
    const scrollTop = await receive.evaluate((log) => log.scrollTop);
    const archiveReadCount = () =>
      page.evaluate(
        () =>
          window.workbenchFixture.queryInputs.filter(
            ({ actionId }) => actionId === "replay.read",
          ).length,
      );
    const readsBeforeRenewal = await archiveReadCount();
    const withHiddenPage = async (whileHidden?: () => Promise<void>) => {
      // 续检超时后可能并发重试，检查遮蔽和键盘操作期间要一起挂起。
      await page.evaluate((sessionId) => {
        let release!: () => void;
        const waiting = new Promise<void>((resolve) => {
          release = resolve;
        });
        window.workbenchFixture.replayReadCheckGate = {
          sessionId,
          entered: false,
          waiting,
          release,
        };
      }, replaySession.sessionId);
      try {
        await page.waitForFunction(
          () => window.workbenchFixture.replayReadCheckGate?.entered,
        );
        await expect(mountedRows).toHaveCount(0);
        await expect(receive).toHaveAttribute("data-fixed-page", "true");
        await whileHidden?.();
      } finally {
        await page.evaluate(() => {
          const fixture = window.workbenchFixture;
          fixture.replayReadCheckGate?.release();
          delete fixture.replayReadCheckGate;
        });
      }
      await expect(mountedRows).toHaveCount(100);
    };
    await withHiddenPage();
    expect(await archiveReadCount()).toBe(readsBeforeRenewal);
    await expect(lastRecord).toBeInViewport();
    expect(await receive.evaluate((log) => log.scrollTop)).toBe(scrollTop);

    await withHiddenPage(() => receive.press("Home"));
    await expect(
      receive.getByText("ARCHIVE-0999901", { exact: true }),
    ).toBeInViewport();
    expect(await archiveReadCount()).toBe(readsBeforeRenewal);

    const locationTrigger = panel.getByRole("button", {
      name: words["workbench.streamLocation"],
      exact: true,
    });
    const location = page.getByRole("dialog", {
      name: words["workbench.streamLocation"],
      exact: true,
    });
    const chooseLocation = async (name: string) => {
      await location
        .getByRole("combobox", { name: words["workbench.locationType"] })
        .click();
      await page.getByRole("option", { name, exact: true }).click();
      return location.getByRole("textbox", { name, exact: true });
    };
    const jump = location.getByRole("button", {
      name: words["workbench.locationJump"],
      exact: true,
    });
    const eventNumber = "1999905";
    await locationTrigger.click();
    const event = await chooseLocation(words["workbench.locationEvent"]);
    await event.fill(eventNumber);
    await jump.click();
    await expect(location.getByRole("status")).toContainText(
      words["workbench.locationFound"] + " 5",
    );
    const target = receive.locator('[data-location-target="true"]');
    await expect(target).toContainText("ARCHIVE-0999905");
    await expect(target).toBeInViewport();
    await location
      .getByRole("button", {
        name: words["workbench.locationCopy"],
        exact: true,
      })
      .click();
    const expectedReference =
      "SWB1 " +
      JSON.stringify([
        hostId,
        "2",
        "archive-source",
        "3",
        eventNumber,
        String(999904 * Buffer.byteLength("ARCHIVE-0999905\r\n")),
      ]);
    await expect
      .poll(() =>
        page.evaluate(() => window.workbenchFixture.copiedLanInfo.at(-1)),
      )
      .toBe(expectedReference);
    const reference = await chooseLocation(
      words["workbench.locationReference"],
    );
    await reference.fill(expectedReference);
    await jump.click();
    await expect(target).toContainText("ARCHIVE-0999905");
    await page.keyboard.press("Escape");
    await expect(locationTrigger).toBeFocused();

    await receive.press("End");
    await expect(
      receive.getByText("ARCHIVE-1000000", { exact: true }),
    ).toBeInViewport();
    const previousButton = panel.getByRole("button", { name: previous });
    await previousButton.focus();
    await previousButton.press("Enter");
    await expect(status).toHaveText(previousRange);
    await expect(previousButton).toBeFocused();
    await expect(
      receive.getByText("ARCHIVE-0999801", { exact: true }),
    ).toBeInViewport();
    await expect
      .poll(() =>
        panel.evaluate((element) => element.scrollWidth <= element.clientWidth),
      )
      .toBe(true);
    const nextButton = panel.getByRole("button", { name: next });
    await nextButton.press("Enter");
    await expect(status).toHaveText(lastRange);
    await expect(
      receive.getByText("ARCHIVE-0999901", { exact: true }),
    ).toBeInViewport();
    await ordinal.fill("999851");
    await ordinal.press("Enter");
    await expect(
      receive.getByText("ARCHIVE-0999851", { exact: true }),
    ).toBeInViewport();
    await nextButton.focus();
    await page.evaluate(() => {
      window.workbenchFixture.deniedReplayReads.push("archive-replay");
    });
    await expect(toggle).toBeDisabled();
    await expect(toggle).toBeFocused();
    await expect(
      receive.getByText("ARCHIVE-0999851", { exact: true }),
    ).toHaveCount(0);
  });
}

async function openSteppedReplay(
  page: Page,
  payloads: readonly Buffer[],
  theme?: "light" | "dark",
) {
  const hostId = "workbench-gui-host";
  let byteEnd = 0;
  const records: ReplayRecord[] = payloads.map((body, index) => {
    const ordinal = String(index + 1);
    const byteStart = byteEnd;
    byteEnd += body.length;
    return {
      kind: "inline",
      record: {
        recordOrdinal: ordinal,
        entry: {
          kind: "event",
          value: {
            hostId,
            sessionId: "recorded-port",
            sessionEpoch: "2",
            instanceEpoch: "1",
            eventSeq: String(41 + index),
            configurationRevision: "1",
            time: {
              clockId: "fixture-playback-clock",
              sourceMonoNs: String(index * 1000),
              sourceWallTime: `2026-11-10T09:59:59.${String(index).padStart(6, "0")}Z`,
              receivedWallTime: "2026-11-10T10:00:00Z",
              precision: {
                source: "host_read",
                resolutionNs: "1",
                syncMethod: "none",
              },
            },
            kind: "rx",
            payload: {
              bytesBase64: body.toString("base64"),
              byteStart: String(byteStart),
              byteEnd: String(byteEnd),
            },
          },
        },
      },
    };
  });
  return openReplayRecords(page, records, theme);
}

async function openReplayRecords(
  page: Page,
  records: ReplayRecord[],
  theme?: "light" | "dark",
) {
  const hostId = "workbench-gui-host";
  const replaySession = {
    ...session("fixture-playback"),
    sessionEpoch: "7",
    readOnly: true,
  };
  const scope = {
    sessionId: replaySession.sessionId,
    sessionEpoch: replaySession.sessionEpoch,
  };
  const target = { hostId, kind: "session", id: scope.sessionId, ...scope };
  await seedWorkbenchFixture(page, {
    language: "en",
    hostStart: "pending",
    theme,
    replay: {
      session: replaySession,
      files: {},
      page: {
        records,
        readerGeneration: "1",
        nextRecord: String(records.length + 1),
        atEnd: true,
        playback: {
          rate: { kind: "timed", speedPercent: 100 },
          paused: false,
          breakpointHit: false,
        },
      },
    },
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Activity", exact: true })
    .getByRole("button", {
      name: "Locate fixture-attached-replay",
      exact: true,
    })
    .click();

  const panel = page.getByRole("region", { name: "Replay", exact: true });
  return { panel, scope, target };
}

for (const theme of ["light", "dark"] as const) {
  test(`replay protocol colors and field details follow frame changes in ${theme} mode`, async ({
    page,
  }) => {
    const { panel } = await openSteppedReplay(
      page,
      [Buffer.from("a501010708a502010809", "hex")],
      theme,
    );
    await expect
      .poll(() =>
        page
          .locator("html")
          .evaluate((root) => root.classList.contains("dark")),
      )
      .toBe(theme === "dark");
    await panel
      .getByRole("button", { name: "Read replay", exact: true })
      .click();
    await panel
      .getByRole("button", { name: "Replay field chart", exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: "Replay field chart" });
    await dialog
      .getByRole("textbox", { name: "First frame byte offset" })
      .fill("0");
    await dialog
      .getByRole("textbox", { name: en["workbench.framing.fixedLength"] })
      .fill("5");
    await dialog
      .getByRole("button", { name: en["workbench.framing.scan"] })
      .click();
    const definition = dialog.getByRole("textbox", {
      name: en["workbench.fields.definition"],
    });
    const fields = ["header", "address", "length", "payload", "checksum"].map(
      (id, byteOffset) => ({
        id,
        kind: "integer",
        byteOffset,
        width: 1,
        order: "big",
      }),
    );
    const document = { version: "1", byteLength: 5, fields };
    await definition.fill(JSON.stringify(document));
    const decode = dialog.getByRole("button", {
      name: en["workbench.fields.decode"],
    });
    await decode.click();
    const map = dialog.getByRole("region", {
      name: en["workbench.fields.byteMap"],
    });
    const source = map.getByRole("region", {
      name: en["workbench.fields.source"],
    });
    const roleButtons = map.getByRole("group").getByRole("button");
    await expect(roleButtons).toHaveCount(5);
    const colors = await roleButtons.evaluateAll((nodes) =>
      nodes.map((node) => getComputedStyle(node).backgroundColor),
    );
    expect(new Set(colors).size).toBe(5);
    expect(
      await source
        .getByRole("button")
        .evaluateAll((nodes) =>
          nodes.map((node) => getComputedStyle(node).backgroundColor),
        ),
    ).toEqual(colors);
    const payload = map.getByRole("button", { name: "payload", exact: true });
    for (const width of [1240, 420]) {
      await page.setViewportSize({ width, height: 760 });
      await payload.press("Enter");
      await expect(payload).toHaveAccessibleDescription(
        /7.*Bytes \[3, 4\).*07/,
      );
      await expect
        .poll(() => map.evaluate((el) => el.scrollWidth - el.clientWidth))
        .toBeLessThanOrEqual(1);
    }
    await map.getByRole("combobox", { name: "Display role" }).click();
    await page.getByRole("option", { name: "Address", exact: true }).click();
    await dialog.getByRole("combobox", { name: "Source bytes" }).click();
    await page
      .getByRole("option", { name: "Bytes [5, 10)", exact: true })
      .click();
    await expect(source).toHaveText("A5 02 01 08 09");
    await expect(map.getByText("Original bytes [5, 10)")).toBeVisible();
    await expect(map.getByText("Bytes [3, 4)")).toHaveCount(0);
    await decode.click();
    await expect(payload).toHaveAttribute("data-field-role", "address");
    await expect(payload).toHaveAccessibleDescription(/8.*Bytes \[8, 9\).*08/);
    await definition.fill(
      JSON.stringify({ ...document, fields: fields.slice(0, 4) }),
    );
    await decode.click();
    await expect(payload).toHaveAttribute("data-field-role", "payload");
    await expect(payload).toHaveAttribute("aria-pressed", "false");
    await expect(source.locator("[data-unclassified-bytes]")).toHaveText("09");
    const nibble = {
      kind: "bits",
      byteOffset: 0,
      width: 1,
      order: "big",
      bitLength: 4,
    };
    await definition.fill(
      JSON.stringify({
        ...document,
        fields: [
          { ...nibble, id: "header", bitOffset: 4 },
          { ...nibble, id: "address", bitOffset: 0 },
          {
            id: "sum",
            kind: "checksum",
            byteOffset: 4,
            algorithm: "sum",
            order: "big",
            coverageStart: 0,
            coverageEnd: 4,
          },
        ],
      }),
    );
    await decode.click();
    await expect(
      map.getByText(en["workbench.fields.sharedBytes"], { exact: false }),
    ).toBeVisible();
    const shared = source.getByText("A5", { exact: true });
    await shared.click();
    await expect(shared).toHaveAccessibleName("Inspect header bytes · A5");
    await expect(shared).toHaveAccessibleDescription(
      /header.*10.*Bytes \[5, 6\).*Field bits \[4, 8\)/,
    );
    await shared.click();
    await expect(shared).toHaveAccessibleDescription(
      /address.*5.*Bytes \[5, 6\).*Field bits \[0, 4\)/,
    );
    await page.keyboard.press("ArrowRight");
    await expect(source).toBeFocused();
    await expect(
      map.getByRole("button", { name: "sum", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(map.getByText("Expected checksum B0")).toBeVisible();
    await expect(
      dialog
        .getByRole("row")
        .filter({ hasText: "sum" })
        .filter({ hasText: "Expected checksum B0" }),
    ).toHaveCount(1);
    await map.screenshot({ path: test.info().outputPath("shared-map.png") });
    await auditAccessibility(page, test.info(), "shared-byte-map");
  });
}

for (const paired of [true, false]) {
  test(`replay TX copies and bookmarks the ${paired ? "original intent" : "standalone receipt"}`, async ({
    page,
  }, info) => {
    const sent = "2026-11-08T05:06:07.123456789Z";
    const settled = "2026-11-10T10:00:02Z";
    const expected = paired ? sent : settled;
    const kinds = paired ? (["tx_intent", "tx"] as const) : (["tx"] as const);
    const records: ReplayRecord[] = kinds.map((kind, index) => {
      const item = txItem(kind, "0", paired ? "accepted" : "unknown");
      if (item.kind !== "source") throw new Error("Missing TX");
      const event = item.event;
      event.time.receivedWallTime = kind === "tx_intent" ? sent : settled;
      event.time.precision.resolutionNs = kind === "tx_intent" ? "1000" : "1";
      return {
        kind: "inline",
        record: {
          recordOrdinal: String(index + 1),
          entry: { kind: "event", value: event },
        },
      };
    });
    const { panel } = await openReplayRecords(page, records);
    await panel
      .getByRole("button", { name: "Read replay", exact: true })
      .click();
    await panel.getByRole("radio", { name: "HEX", exact: true }).click();
    const log = panel.getByRole("log", { name: "Receive", exact: true });
    const tx = log.locator('[data-direction="tx"]');
    const bytes = tx.locator("[data-hex-source]");
    await expect(bytes).toHaveText("48 65 6C 6C 6F");
    await expect(tx.locator("time")).toHaveAttribute("datetime", expected);
    if (!paired) {
      const trigger = tx.getByRole("button", { name: "Receipt", exact: true });
      await expect(
        tx.getByText(en["workbench.unknown"], { exact: true }),
      ).toBeVisible();
      await trigger.press("Enter");
      const detail = page.getByRole("dialog", { name: "Receipt", exact: true });
      await expect(detail).toContainText("Bytes with unknown outcome: [2, 5)");
      await page.keyboard.press("Escape");
      await expect(trigger).toBeFocused();
    }
    const recordDetails = panel.getByRole("button", {
      name: en["workbench.captureProvenance.details"],
      exact: true,
    });
    await recordDetails.click();
    const details = page.getByRole("dialog", {
      name: en["workbench.captureProvenance.details"],
      exact: true,
    });
    const picker = details.getByRole("combobox", {
      name: "Record",
      exact: true,
    });
    if (paired) {
      await expect(details).toContainText("Transmit intent");
      await expect(details).not.toContainText("Bytes accepted by backend");
      await picker.click();
      await page
        .getByRole("option", { name: "#2 · Transmit receipt", exact: true })
        .click();
      await expect(picker).toBeFocused();
    }
    await expect(details).toContainText(
      paired ? en["workbench.accepted"] : en["workbench.unknown"],
    );
    await details.screenshot({ path: info.outputPath("source-receipt.png") });
    await expect(details).toContainText(
      paired
        ? "Bytes accepted by backend: [0, 5)"
        : "Bytes accepted by backend: [0, 2)",
      { timeout: 1700 },
    );
    if (!paired)
      await expect(details).toContainText("Bytes with unknown outcome: [2, 5)");
    await expect(details).toContainText(en["workbench.peerUnconfirmed"]);
    await expect(details).not.toContainText("file-transfer");
    await page.keyboard.press("Escape");
    await expect(recordDetails).toBeFocused();
    await expect(tx.locator("time")).toHaveAttribute(
      "title",
      paired ? "Host read · 1000 ns" : "Host read · 1 ns",
    );
    const menu = page.getByRole("menu", { name: "Receive actions" });
    async function openSelection() {
      await expect(menu).toBeHidden();
      await bytes.evaluate((element) => {
        const node = element.firstChild;
        if (!node) throw new Error("Missing replay TX bytes");
        document.getSelection()?.setBaseAndExtent(node, 0, node, 14);
      });
      await log.press("Shift+F10");
      await expect(menu).toBeVisible();
    }
    await openSelection();
    await menu.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
    const timed = page.getByRole("menuitem", { name: "Text with timestamps" });
    await expect(timed).toBeEnabled();
    await timed.click();
    await expect
      .poll(() => page.evaluate(() => window.workbenchFixture.copiedLanInfo))
      .toEqual([expected + '\tTX\t0\t"Hello"']);
    await openSelection();
    await menu.getByRole("menuitem", { name: "Add time bookmark" }).click();
    await panel.getByRole("button", { name: "Record location" }).click();
    const location = page.getByRole("dialog", { name: "Record location" });
    const bookmark = location.getByRole("button", {
      name: paired ? /Event 1/ : /Event 2/,
    });
    await expect(bookmark).toContainText(expected);
    await bookmark.click();
    await expect(location.getByRole("status")).toContainText(
      paired ? "Event 1" : "Event 2",
    );
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("read-only replay copies selected bytes and locates the recorded event without sending", async ({
  page,
}) => {
  const { panel } = await openSteppedReplay(page, [
    Buffer.from("A"),
    Buffer.from("BCDE"),
    Buffer.from("F"),
  ]);
  await panel.getByRole("button", { name: "Read replay", exact: true }).click();
  await panel.getByRole("radio", { name: "HEX", exact: true }).click();
  const log = panel.getByRole("log", { name: "Receive", exact: true });
  const row = log.locator('[data-offset="1"] [data-hex-source]');
  await expect(row).toHaveText("42 43 44 45");
  const draft = page.getByRole("textbox", {
    name: en["workbench.draft"],
    exact: true,
  });
  await draft.fill("AT");
  await draft.press("Control+Enter");
  await expect(draft).toHaveValue("AT");
  for (const name of [en["workbench.send"], en["workbench.sendFile"]]) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeDisabled();
    await expect(button).toHaveAccessibleDescription(en["workbench.readOnly"]);
  }
  const menu = page.getByRole("menu", { name: "Receive actions" });
  async function selectMiddleBytes() {
    await expect(menu).toBeHidden();
    await row.evaluate((element) => {
      const node = element.firstChild;
      if (!node) throw new Error("Missing replay HEX bytes");
      document.getSelection()?.setBaseAndExtent(node, 3, node, 8);
    });
    await log.press("Shift+F10");
    await expect(menu).toBeVisible();
  }

  await selectMiddleBytes();
  const send = menu.getByRole("menuitem", { name: "Preview send selection" });
  await expect(send).toBeDisabled();
  await expect(send).toHaveAccessibleDescription(
    en["workbench.replayTransmit.unwritable"],
  );
  await menu.getByRole("menuitem", { name: "Copy as" }).press("ArrowRight");
  await page.getByRole("menuitem", { name: "Text with timestamps" }).click();
  const copied = () =>
    page.evaluate(() => window.workbenchFixture.copiedLanInfo);
  const stamp = "2026-11-10T09:59:59.000001Z";
  // 复制从选中字节 2 开始，书签定位到原事件 42 的起点 1。
  const selected = stamp + '\tRX\t2\t"CD"';
  await expect.poll(copied).toEqual([selected]);

  await selectMiddleBytes();
  await menu.getByRole("menuitem", { name: "Add time bookmark" }).click();
  await selectMiddleBytes();
  await menu.getByRole("menuitem", { name: "Split at this record" }).click();
  const target = log.locator('[data-location-target="true"]');
  await expect(target).toHaveAttribute("data-offset", "1");
  await expect(target.locator(".workbench-payload")).toHaveText([
    "BCDE",
    "42 43 44 45",
  ]);
  await panel.getByRole("button", { name: "Record location" }).click();
  const location = page.getByRole("dialog", { name: "Record location" });
  const bookmark = location.getByRole("button", { name: /Event 42/ });
  await expect(bookmark).toContainText(stamp);
  await bookmark.click();
  await expect(location.getByRole("status")).toContainText("Event 42");
  await location.getByRole("button", { name: "Copy event location" }).click();
  await expect
    .poll(copied)
    .toEqual([
      selected,
      'SWB1 ["workbench-gui-host","1","recorded-port","2","42","1"]',
    ]);
  const fixture = await page.evaluate(() => {
    const { sentBytes, invocations, connectCalls } = window.workbenchFixture;
    return {
      sentBytes,
      connectCalls,
      writes: invocations.filter((call) => call.actionId === "session.tx"),
    };
  });
  expect(fixture).toEqual({ sentBytes: [], connectCalls: [], writes: [] });
});

test("replay decodes split UTF-8 within a page and clears pending bytes on seek", async ({
  page,
}) => {
  const first = Buffer.from("A🚀B");
  const second = Buffer.from("C🚀D");
  const { panel } = await openSteppedReplay(page, [
    first.subarray(0, 3),
    first.subarray(3),
    second.subarray(0, 3),
    second.subarray(3),
    Buffer.from("🚀"),
  ]);
  const receive = panel.getByRole("log", { name: "Receive", exact: true });
  const payload = receive.locator(".workbench-payload");
  const ordinal = panel.getByRole("textbox", { name: "Seek to record" });
  const seeks = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.invocations.filter(
          (op) =>
            op.actionId === "replay.control" &&
            op.params.seekRecord !== undefined,
        ).length,
    );
  await pasteLines(ordinal, "1\n2");
  await expect(ordinal).toHaveValue("1 2");
  await expect(ordinal).toHaveAccessibleDescription(/positive/);
  await ordinal.press("Enter");
  expect(await seeks()).toBe(0);
  await ordinal.clear();
  const seekAndStep = async (record: string) => {
    const before = await seeks();
    await ordinal.fill(record);
    await ordinal.dispatchEvent("compositionstart", { data: "" });
    await ordinal.press("Enter");
    await ordinal.dispatchEvent("compositionend", { data: "" });
    await ordinal.dispatchEvent("keydown", { key: "Enter", keyCode: 229 });
    await ordinal.dispatchEvent("keydown", { key: "Enter", repeat: true });
    await ordinal.press("Meta+Enter");
    expect(await seeks()).toBe(before);
    await page.keyboard.down("Enter");
    try {
      await expect(payload).toHaveCount(0);
      await page.keyboard.press("Tab");
      await expect(
        panel.getByRole("button", { name: "Seek to record" }),
      ).toBeFocused();
      await page.keyboard.down("Enter");
    } finally {
      await page.keyboard.up("Enter");
    }
    await expect(payload).toHaveCount(0);
    expect(await seeks()).toBe(before + 1);
    await panel.getByRole("button", { name: "Step one record" }).click();
  };

  await panel.getByRole("button", { name: "Read replay", exact: true }).click();
  await expect(receive).toContainText("A🚀BC🚀D🚀");
  await panel.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(receive.locator("[data-hex-source]")).toHaveText([
    "41 F0 9F",
    "9A 80 42",
    "43 F0 9F",
    "9A 80 44",
    "F0 9F 9A 80",
  ]);

  await panel
    .getByRole("radio", { name: en["workbench.text"], exact: true })
    .click();
  await seekAndStep("1");
  await expect(payload).toHaveText("A");
  await seekAndStep("4");
  await expect(payload).toHaveText("\uFFFD\uFFFDD");
  await seekAndStep("5");
  await expect(payload).toHaveText("🚀");
  await panel.getByRole("radio", { name: "HEX", exact: true }).click();
  await expect(receive.locator("[data-hex-source]")).toHaveText("F0 9F 9A 80");
});

test("consecutive replay steps complete a split UTF-8 character", async ({
  page,
}) => {
  const bytes = Buffer.from("A🚀B");
  const { panel } = await openSteppedReplay(page, [
    bytes.subarray(0, 3),
    bytes.subarray(3),
  ]);
  const receive = panel.getByRole("log", { name: "Receive", exact: true });
  const step = panel.getByRole("button", { name: "Step one record" });
  const steps = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs.filter(
          (q) => q.actionId === "replay.read" && q.params.singleStep === true,
        ).length,
    );
  const hold = () =>
    page.evaluate(() => {
      window.workbenchFixture.holdReplayStep = true;
    });
  const waiting = () =>
    page.waitForFunction(() => !!window.workbenchFixture.releaseReplayStep);
  const release = () =>
    page.evaluate(() => window.workbenchFixture.releaseReplayStep?.());
  await hold();
  await step.focus();
  await page.keyboard.down("Enter");
  await waiting();
  await expect(step).toBeDisabled();
  await expect(step).toBeFocused();
  await page.keyboard.press("Space");
  expect(await steps()).toBe(1);
  await release();
  await expect(receive.locator(".workbench-payload")).toHaveText("A");
  await expect(step).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  expect(await steps()).toBe(1);
  await hold();
  await page.keyboard.press("Enter");
  await waiting();
  await page.keyboard.press("Tab");
  const seek = panel.getByRole("textbox", { name: "Seek to record" });
  await expect(seek).toBeFocused();
  await release();
  await expect(receive).toContainText("🚀B");
  await expect(seek).toBeFocused();
  await expect(step).toBeDisabled();
  expect(await steps()).toBe(2);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await expect(receive).not.toContainText("\uFFFD");
  const metadata = receive.locator(".workbench-stream-meta");
  await expect(metadata).toContainText(en["workbench.tools.replay"]);
  await expect(receive.locator(".workbench-direction")).not.toContainText(
    en["workbench.tools.replay"],
  );
});

test("attached read-only replay steps, changes speed and stops before its breakpoint", async ({
  page,
}, info) => {
  const { panel, scope, target } = await openSteppedReplay(
    page,
    ["FIRST-STEP", "BEFORE-BREAK", "AT-BREAK", "AFTER-BREAK"].map((text) =>
      Buffer.from(text + "\r\n"),
    ),
  );
  const status = panel.getByRole("status");
  const receive = panel.getByRole("log", { name: "Receive", exact: true });
  const options = panel.getByRole("button", { name: "Playback options" });
  const resume = panel.getByRole("button", { name: "Resume replay" });
  const read = panel.getByRole("button", { name: "Read replay", exact: true });
  await panel.getByRole("button", { name: "Step one record" }).click();
  await expect(status).toHaveText("Paused");
  await expect(receive).toContainText("FIRST-STEP");
  await expect(receive).not.toContainText("BEFORE-BREAK");

  await options.click();
  const speed = page.getByRole("combobox", { name: "Replay speed" });
  await expect(speed).toHaveText("100%");
  await speed.click();
  await page.getByRole("option", { name: "200%", exact: true }).click();
  await expect(speed).toHaveText("200%");
  const breakpoint = page.getByRole("textbox", { name: "Breakpoint record" });
  const clear = page.getByRole("button", { name: "Clear breakpoint" });
  const set = page.getByRole("button", { name: "Set breakpoint" });
  await breakpoint.fill("3");
  await repeatEnterAfterTab(page, breakpoint, set);
  await expect(set).toBeFocused();
  await expect(clear).toBeDisabled();
  await pasteLines(breakpoint, "3\r\n4");
  await expect(breakpoint).toHaveValue("3 4");
  await expect(breakpoint).toHaveAccessibleDescription(/positive/);
  await expect(set).toBeDisabled();
  await page.screenshot({
    path: info.outputPath("replay-invalid-breakpoint.png"),
  });
  await breakpoint.fill("3");
  await set.press("Enter");
  await expect(clear).toBeEnabled();
  await expect(breakpoint).toBeFocused();
  await page.keyboard.press("Escape");

  await resume.click();
  await expect(status).toHaveText("Next record 2");
  await read.click();
  await expect(status).toHaveText("Breakpoint reached 3");
  await expect(receive).toContainText("BEFORE-BREAK");
  await expect(receive).not.toContainText("AT-BREAK");

  await options.click();
  await expect(breakpoint).toHaveValue("3");
  await clear.press("Enter");
  await expect(breakpoint).toHaveValue("");
  await expect(breakpoint).toBeFocused();
  await expect(clear).toBeDisabled();
  await expect(status).toHaveText("Paused");
  await page.keyboard.press("Escape");

  await resume.click();
  await expect(status).toHaveText("Next record 3");
  await read.click();
  await expect(status).toHaveText("End reached");
  await expect(receive).toContainText("AT-BREAK");
  await expect(receive).toContainText("AFTER-BREAK");

  const evidence = await page.evaluate(() => {
    const fixture = window.workbenchFixture;
    return {
      queries: fixture.queryInputs.filter(
        (query) =>
          query.actionId === "replay.read" ||
          (query.actionId === "operation.get" &&
            typeof query.params.operationId === "string" &&
            query.params.operationId.startsWith("fixture-replay-control-")),
      ),
      operations: fixture.invocations,
      unexpectedCommands: fixture.unexpectedCommands,
      rawSubscriptions: fixture.rawSubscriptions,
      connectCalls: fixture.connectCalls,
      sentBytes: fixture.sentBytes,
    };
  });
  const readParams = { ...scope, maxBytes: "65536" };
  const inspection = {
    target,
    params: { ...readParams, maxRecords: "1", inspectPlayback: true },
  };
  const readPage = {
    target,
    params: { ...readParams, maxRecords: "100", reportPlayback: true },
  };
  const terminal = (index: number) => ({
    operationId: `fixture-replay-control-${index}`,
  });
  expect(
    evidence.queries.map((query) =>
      query.actionId === "operation.get"
        ? { operationId: query.params.operationId }
        : { target: query.target, params: query.params },
    ),
  ).toEqual([
    {
      target,
      params: {
        ...readParams,
        maxRecords: "1",
        singleStep: true,
        reportPlayback: true,
      },
    },
    terminal(1),
    inspection,
    terminal(2),
    inspection,
    terminal(3),
    inspection,
    readPage,
    terminal(4),
    inspection,
    terminal(5),
    inspection,
    readPage,
  ]);
  expect(
    evidence.operations
      .filter((operation) => operation.actionId === "replay.control")
      .map(({ target, params, executionMode }) => ({
        target,
        params,
        executionMode,
      })),
  ).toEqual([
    controlCall({
      ...scope,
      paused: true,
      playback: {
        kind: "set_rate",
        rate: { kind: "timed", speedPercent: 200 },
      },
    }),
    controlCall({
      ...scope,
      paused: true,
      playback: { kind: "set_breakpoint", record: "3" },
    }),
    controlCall({ ...scope, paused: false }),
    controlCall({
      ...scope,
      paused: true,
      playback: { kind: "set_breakpoint" },
    }),
    controlCall({ ...scope, paused: false }),
  ]);
  function controlCall(params: object) {
    return { target, params, executionMode: "interactive" };
  }
  expect(
    evidence.operations.some(
      (operation) => operation.actionId === "session.tx",
    ),
  ).toBe(false);
  expect(evidence.unexpectedCommands).toEqual([]);
  expect(evidence.rawSubscriptions).toEqual([]);
  expect(evidence.connectCalls).toEqual([]);
  expect(evidence.sentBytes).toEqual([]);

  await page.setViewportSize({ width: 420, height: 720 });
  const toolbar = page.locator(".workbench-replay-toolbar");
  const toolbarStatus = toolbar.getByRole("status");
  const statusRow = toolbar.locator('[data-slot="toolbar-status"]');
  const playbackOptions = toolbar.getByRole("button", {
    name: "Playback options",
  });
  await expect(toolbarStatus).toBeVisible();
  await expect(toolbarStatus).toHaveCSS("white-space", "nowrap");
  await expect(toolbarStatus).toHaveCSS("text-overflow", "ellipsis");
  await expect(playbackOptions).toBeVisible();
  const toolbarRect = await toolbar.boundingBox();
  const statusRect = await statusRow.boundingBox();
  const playbackOptionsRect = await playbackOptions.boundingBox();
  expect(statusRect!.width).toBeCloseTo(toolbarRect!.width, 0);
  expect(statusRect!.height).toBeCloseTo(playbackOptionsRect!.height, 0);
  await expect
    .poll(() =>
      toolbar.evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
});

async function openComparison(
  page: Page,
  language: "en" | "zh",
  width: number,
  sameName = false,
) {
  const words = language === "en" ? en : zhCN;
  function profile(
    label: string,
    origin: bigint,
    start: number,
    records: number,
    values: number[][],
    offsets: number[],
  ): ReplayLayoutFixture {
    return {
      session: { ...session("replay-" + label), readOnly: true },
      files: {},
      page: {
        readerGeneration: "1",
        nextRecord: String(records + values.length),
        atEnd: true,
        records: values.map((bytes, index) => ({
          kind: "inline",
          record: {
            recordOrdinal: String(records + index),
            entry: {
              kind: "event",
              value: {
                hostId: "workbench-gui-host",
                instanceEpoch: sameName && label === "candidate" ? "9" : "1",
                sessionId: sameName ? "shared-line" : "recorded-" + label,
                sessionEpoch: "2",
                configurationRevision: "1",
                eventSeq: String(15 + index),
                time: {
                  sourceMonoNs: String(origin + BigInt(offsets[index]!)),
                  clockId: label + "-clock",
                  receivedWallTime: "2026-11-24T00:00:00Z",
                  precision: {
                    source: "host_read",
                    resolutionNs: "1",
                    syncMethod: "none",
                  },
                },
                kind: "rx",
                payload: {
                  bytesBase64: Buffer.from([
                    ...new Uint8Array(width - 3),
                    ...bytes,
                  ]).toString("base64"),
                  byteStart: String(start + index * width),
                  byteEnd: String(start + (index + 1) * width),
                },
              },
            },
          },
        })),
      },
    };
  }
  const baseline = profile(
    "baseline",
    9_007_199_254_740_993n,
    100,
    40,
    [
      [1, 8, 11],
      [2, 7, 13],
      [3, 7, 10],
    ],
    [0, 21, 33],
  );
  const candidate = profile(
    "candidate",
    9_007_199_254_800_000n,
    200,
    80,
    [
      [1, 8, 77],
      [2, 7, 13],
      [3, 8, 10],
    ],
    [0, 15, 28],
  );
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "dark" : "light",
    replay: baseline,
    replayPeer: candidate,
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();

  async function stage(start: string, action: string) {
    await page
      .getByRole("button", { name: words["workbench.readReplay"] })
      .click();
    await page
      .getByRole("button", {
        name: words["workbench.fieldChart.replayTitle"],
        exact: true,
      })
      .click();
    const chart = page.getByRole("dialog", {
      name: words["workbench.fieldChart.replayTitle"],
    });
    const offset = chart.getByRole("textbox", {
      name: words["workbench.fieldChart.replayOffset"],
    });
    await offset.fill(start);
    await chart
      .getByRole("textbox", {
        name: words["workbench.framing.fixedLength"],
        exact: true,
      })
      .fill(String(width));
    await chart
      .getByRole("button", { name: words["workbench.framing.scan"] })
      .click();
    const assign = chart.getByRole("button", { name: action });
    await offset.press("End");
    await withComposition(page, async (compose) => {
      await compose("yi");
      await assign.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, assign, () => compose(""));
    });
    await expect(offset).toBeFocused();
    await expect(offset).toHaveValue(start);
    await assign.click();
    await expect(chart).toHaveCount(0);
  }
  await page
    .getByRole("button", {
      name: language === "en" ? "Activity" : "活动",
      exact: true,
    })
    .click();
  await page
    .getByRole("dialog", { name: language === "en" ? "Activity" : "活动" })
    .getByRole("button", {
      name:
        language === "en"
          ? "Locate fixture-attached-replay"
          : "定位 fixture-attached-replay",
      exact: true,
    })
    .click();
  await stage("100", words["workbench.comparison.stageBaseline"]);
  if (language === "en" && !sameName) {
    const opener = page.getByRole("button", {
      name: "Recording comparison (1/2)",
    });
    await opener.click();
    const pending = page.getByRole("dialog", { name: "Recording comparison" });
    await expect(
      pending.getByText("recorded-baseline", { exact: true }),
    ).toBeVisible();
    await expect(
      pending.getByText(words["workbench.comparison.selectBoth"]),
    ).toBeVisible();
    await expect(
      pending.getByRole("button", { name: "Compare frames" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
  }
  await page
    .getByRole("button", { name: words["workbench.tools.more"], exact: true })
    .click();
  await page
    .getByRole("menuitem", { name: words["workbench.openReplay"], exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.workbenchFixture.invocations.filter(
            ({ actionId }) => actionId === "replay.open",
          ).length,
      ),
    )
    .toBe(1);
  await expect(
    page.getByRole("button", {
      name: words["workbench.fieldChart.replayTitle"],
      exact: true,
    }),
  ).toBeDisabled();
  await stage("200", words["workbench.comparison.stageCandidate"]);
  expect(
    await page.evaluate(() =>
      window.workbenchFixture.queryInputs.some(
        ({ actionId, target }) =>
          actionId === "replay.read" && target.id === "replay-candidate",
      ),
    ),
  ).toBe(true);
  await page
    .getByRole("button", {
      name:
        language === "en" ? "Recording comparison (2/2)" : "会话对比（2/2）",
    })
    .click();

  const dialog = page.getByRole("dialog", {
    name: words["workbench.comparison.title"],
  });
  return dialog;
}
async function expectNoWrites(page: Page) {
  expect(
    await page.evaluate(() => {
      const { sentBytes, invocations } = window.workbenchFixture;
      return {
        sentBytes,
        writes: invocations.filter((call) => call.actionId === "session.tx"),
      };
    }),
  ).toEqual({ sentBytes: [], writes: [] });
}

test("comparison distinguishes recordings with the same session and different host instances", async ({
  page,
}, info) => {
  const dialog = await openComparison(page, "zh", 3, true);
  await page.setViewportSize({ width: 420, height: 580 });
  const baseline = dialog.getByRole("group", { name: "基准", exact: true });
  const candidate = dialog.getByRole("group", { name: "对照", exact: true });
  await expect(baseline).toContainText("shared-line · 实例 1");
  await expect(candidate).toContainText("shared-line · 实例 9");
  await dialog.screenshot({
    path: info.outputPath("comparison-instances.png"),
  });
  await expect(baseline).toContainText("字节 100");
  await expect(candidate).toContainText("字节 200");
  const details = baseline.getByRole("button", { name: "来源详情" });
  await details.hover();
  await expect(page.getByRole("tooltip")).toContainText("workbench-gui-host");
  await expect(page.getByRole("tooltip")).toContainText("会话代次 2");
  await page.mouse.move(0, 0);
  await dialog.getByRole("button", { name: "对比报文" }).click();
  const table = dialog.getByRole("region", { name: "帧对比表" });
  await expect(table).toBeFocused();
  await table.press("Enter");
  const hex = dialog.locator("pre");
  await expect(hex).toHaveText(["01 08 0B", "01 08 4D"]);
  await expect(hex.first().locator("..").locator("..")).toContainText(
    "shared-line · 实例 1",
  );
  await expect(hex.last().locator("..").locator("..")).toContainText(
    "shared-line · 实例 9",
  );
  await expect
    .poll(() => dialog.evaluate((el) => el.scrollWidth - el.clientWidth))
    .toBeLessThanOrEqual(1);
  await candidate.getByRole("button").focus();
  await page.keyboard.press("Shift+Tab");
  await expect(details).toBeFocused();
  await expect(page.getByRole("tooltip")).toContainText("实例 1");
  await page.evaluate(() => {
    window.workbenchFixture.deniedReplayReads.push("replay-baseline");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(table).toHaveCount(0);
  await expect(baseline).not.toContainText("shared-line");
  await expect(page.getByRole("tooltip")).toHaveCount(0);
  await expect(dialog.getByRole("status")).toBeFocused();
  await expect(candidate).toContainText("shared-line");
  await expect(dialog).not.toContainText("实例 1");
  await expect(hex).toHaveCount(0);
  await expectNoWrites(page);
});

test("comparison keeps the selected frame during alignment and definition composition", async ({
  page,
}, info) => {
  const dialog = await openComparison(page, "en", 3);
  const compare = dialog.getByRole("button", { name: "Compare frames" });
  const clear = dialog.getByRole("button", { name: "Clear comparison" });
  const report = dialog.getByRole("region", { name: "Comparison results" });
  const alignment = dialog.getByRole("combobox", { name: "Frame alignment" });
  await alignment.click();
  await page.getByRole("option", { name: "Byte prefix" }).click();
  const size = dialog.getByRole("textbox", { name: "Prefix length (bytes)" });
  await compare.click();
  await report.getByRole("button", { name: "Inspect frames 3 → 3" }).click();
  const third = report.getByText("03 08 0A", { exact: true });
  await expect(third).toBeVisible();
  await size.press("End");
  await withComposition(page, async (compose) => {
    await compose("er");
    await expect(size).toHaveValue("1er");
    await dialog.screenshot({ path: info.outputPath("comparison-key.png") });
    await expect(third).toHaveCount(1);
    await expect(size).toHaveAttribute("aria-invalid", "false");
    await expect(alignment).toBeDisabled();
    await confirmWhilePressed(page, compare, () => compose(""));
  });
  await expect(size).toBeFocused();
  await expect(size).toHaveValue("1");
  await holdCompositionEnter(page, size);
  await expect(third).toHaveCount(1);
  await dialog.getByText("Protocol field definition", { exact: true }).click();
  const definition = dialog.getByRole("textbox", {
    name: "Protocol field definition",
  });
  const draft = JSON.stringify({
    version: "1",
    byteLength: 3,
    fields: [
      { id: "unit", kind: "integer", width: 1, order: "big", byteOffset: 0 },
    ],
  });
  await definition.fill(draft);
  await expect(report).toHaveCount(0);
  await alignment.click();
  await page.getByRole("option", { name: "Protocol fields" }).click();
  const keys = dialog.getByRole("textbox", { name: /Field IDs/ });
  await keys.fill("unit");
  await compare.click();
  await expect(report).toBeVisible();
  await page.setViewportSize({ width: 420, height: 580 });
  const ink = dialog.locator(".workbench-json-ink");
  await expect(ink).toHaveText(draft);
  for (const input of [keys, definition]) {
    const original = await input.inputValue();
    await input.press("Control+End");
    await withComposition(page, async (compose) => {
      await compose(" ,");
      await expect(input).toHaveValue(original + " ,");
      if (input === definition) await expect(ink).toHaveCount(0);
      await expect(report).toHaveCount(1);
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await expect(compare).toBeDisabled();
      await clear.scrollIntoViewIfNeeded();
      await confirmWhilePressed(page, clear, () => compose(""));
    });
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(original);
    await expect(report).toHaveCount(1);
  }
  await expect(ink).toHaveText(draft);
  await definition.scrollIntoViewIfNeeded();
  await dialog.screenshot({
    path: info.outputPath("comparison-definition.png"),
  });
  await definition.press("Control+End");
  await withComposition(page, async (compose, commit) => {
    await compose("space");
    await compare.scrollIntoViewIfNeeded();
    await confirmWhilePressed(page, compare, () => commit(" "));
  });
  await expect(definition).toHaveValue(draft + " ");
  await expect(report).toHaveCount(0);
  await compare.click();
  await expect(report).toBeVisible();
  await definition.press("Control+End");
  await withComposition(page, async (compose) => {
    await compose("yi");
    await page.evaluate(() => {
      window.workbenchFixture.deniedReplayReads.push("replay-baseline");
      window.dispatchEvent(new Event("focus"));
    });
    await expect(report).toHaveCount(0);
    await expect(definition).toBeFocused();
    await expect(clear).toBeDisabled();
    await compose("");
  });
  await expect(definition).toHaveValue(draft + " ");
  await expect(clear).toBeEnabled();
  await expect(compare).toHaveCount(0);
  await expectNoWrites(page);
});

test("two recordings compare long frames in synchronized byte pages", async ({
  page,
}, info) => {
  const dialog = await openComparison(page, "zh", 259);
  await dialog.getByRole("button", { name: "对比报文" }).click();
  const table = dialog.getByRole("region", { name: "帧对比表" });
  await expect(table).toBeFocused();
  await table.press("Enter");
  const hex = dialog.locator("pre");
  await expect(hex).toHaveCount(2);
  await expect(dialog.getByText("帧内字节 [0, 256)")).toBeVisible();
  await dialog.getByRole("button", { name: "下一段" }).click();
  await expect(dialog.getByText("帧内字节 [256, 259)")).toBeVisible();
  await expect(hex).toHaveText(["01 08 0B", "01 08 4D"]);
  await expect(dialog.getByRole("button", { name: "下一段" })).toBeDisabled();
  await expect(dialog.getByText("[258, 259)", { exact: true })).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("replay-comparison-zh.png"),
  });
  await page.keyboard.press("Escape");
  await expect(
    dialog.getByRole("button", { name: "查看帧 1 → 1" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog.getByText("帧内字节 [0, 256)")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "上一段" })).toBeDisabled();
  await dialog.getByRole("button", { name: "下一段" }).click();
  await expect(hex).toHaveText(["02 07 0D", "02 07 0D"]);
  await dialog.getByRole("button", { name: "上一段" }).click();
  await dialog.getByRole("button", { name: "返回帧表" }).click();
  await expect(
    dialog.getByRole("button", { name: "查看帧 2 → 2" }),
  ).toBeFocused();
  await dialog.getByRole("button", { name: "清除对比" }).click();
  await expect(dialog).toHaveCount(0);
  await expectNoWrites(page);
});
test("two recordings compare frame bytes, field values and elapsed time and honor access revocation", async ({
  page,
}, info) => {
  const dialog = await openComparison(page, "en", 3);
  await expect(
    dialog.getByText("recorded-baseline", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("recorded-candidate", { exact: true }),
  ).toBeVisible();
  const compare = dialog.getByRole("button", { name: "Compare frames" });
  const report = dialog.getByRole("region", { name: "Comparison results" });
  const decodeError = report.getByText("Field decode failed at frame", {
    exact: true,
  });
  await compare.click();
  await expect(report.getByText("[2, 3)", { exact: true })).toBeVisible();
  await expect(decodeError).toHaveCount(0);

  await dialog.getByText("Protocol field definition", { exact: true }).click();
  const definition = dialog.getByRole("textbox", {
    name: "Protocol field definition",
    exact: true,
  });
  const sum = {
    id: "sum",
    kind: "checksum",
    algorithm: "sum",
    byteOffset: 2,
    coverageStart: 0,
    coverageEnd: 2,
    order: "big",
  };
  await definition.fill(
    JSON.stringify({ version: "1", byteLength: 4, fields: [sum] }),
  );
  await compare.click();
  await expect(decodeError).toHaveCount(2);
  await expect(report.getByText("01 08 0B", { exact: true })).toBeVisible();
  await expect(report.getByText("01 08 4D", { exact: true })).toBeVisible();
  await expect(report.getByText("[2, 3)", { exact: true })).toBeVisible();

  await definition.fill(
    JSON.stringify({ version: "1", byteLength: 3, fields: [sum] }),
  );
  await compare.click();
  await expect(decodeError).toHaveCount(0);
  await report.getByRole("button", { name: "Inspect frames 3 → 3" }).click();
  await expect(
    report.getByText(
      "sum · 0A (Checksum matches) → 0A (Expected checksum 0B)",
      { exact: true },
    ),
  ).toBeVisible();

  await dialog.getByRole("combobox", { name: "Frame alignment" }).click();
  await page
    .getByRole("option", { name: "Protocol fields", exact: true })
    .click();
  await dialog
    .getByRole("textbox", { name: /Field IDs/ })
    .fill("unit,register");
  await definition.fill(
    JSON.stringify({
      version: "1",
      byteLength: 3,
      fields: ["unit", "register", "value"].map((id, byteOffset) => ({
        id,
        kind: "integer",
        width: 1,
        order: "big",
        byteOffset,
      })),
    }),
  );
  await compare.click();
  await expect(report.getByText("01 08 0B", { exact: true })).toBeVisible();
  await expect(report.getByText("01 08 4D", { exact: true })).toBeVisible();
  await expect(
    report.getByText("Capture records 40–40", { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText("Capture records 80–80", { exact: true }),
  ).toBeVisible();
  await expect(
    report.getByText("value · 11 [0B] → 77 [4D]", { exact: true }),
  ).toBeVisible();
  await expect(report.getByText("[2, 3)", { exact: true })).toBeVisible();
  await expect(
    report.getByRole("cell", { name: "-6", exact: true }),
  ).toBeVisible();

  await dialog.screenshot({
    path: info.outputPath("replay-comparison-wide.png"),
  });
  await page.setViewportSize({ width: 420, height: 720 });
  const baselineCard = dialog
    .getByRole("heading", { name: "Baseline", exact: true })
    .first();
  const comparisonCard = dialog
    .getByRole("heading", { name: "Comparison", exact: true })
    .first();
  expect((await comparisonCard.boundingBox())!.y).toBeGreaterThan(
    (await baselineCard.boundingBox())!.y,
  );
  const table = report.getByRole("region", { name: "Frame comparison table" });
  await expect
    .poll(() =>
      table.evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeGreaterThan(0);
  await expect
    .poll(() =>
      dialog
        .locator(".workbench-dialog-body")
        .evaluate((element) => element.scrollWidth - element.clientWidth),
    )
    .toBeLessThanOrEqual(1);
  await table.focus();
  await expect(table).toBeFocused();
  await dialog.screenshot({
    path: info.outputPath("replay-comparison-narrow.png"),
  });
  await table.press("ArrowRight");
  await expect
    .poll(() => table.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(0);

  await report.getByRole("button", { name: "Next change" }).click();
  const firstMissing = report.getByRole("button", {
    name: "Inspect frames 3 → —",
  });
  await expect(firstMissing).toBeFocused();
  await page.keyboard.press("End");
  const lastRow = report.getByRole("button", {
    name: "Inspect frames — → 3",
  });
  await expect(lastRow).toBeFocused();
  await page.keyboard.press("Enter");
  const detail = report.getByRole("region", { name: "Inspect frames — → 3" });
  await expect(detail).toBeFocused();
  await expect(detail.locator("pre")).toHaveCount(1);
  await expect(detail.getByRole("heading", { level: 4 })).toHaveCount(3);
  await expect(detail.getByText("03 08 0A", { exact: true })).toBeVisible();
  await dialog.screenshot({
    path: info.outputPath("replay-comparison-only-right.png"),
  });
  await page.keyboard.press("Escape");
  await expect(lastRow).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(firstMissing).toBeFocused();
  await page.keyboard.press("Home");
  await expect(
    report.getByRole("button", { name: "Inspect frames 1 → 1" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(
    report.getByRole("button", { name: "Inspect frames 2 → 2" }),
  ).toBeFocused();
  await report.getByRole("button", { name: "Previous change" }).click();
  await expect(
    report.getByRole("button", { name: "Inspect frames 1 → 1" }),
  ).toBeFocused();
  await auditAccessibility(page, info, "comparison");
  const keys = dialog.getByRole("textbox", { name: /Field IDs/ });
  for (const value of ["unit,,register", "unit,unit", "a,b,c,d,e"]) {
    await keys.fill(value);
    await expect(compare).toBeDisabled();
    await expect(keys).toHaveAccessibleDescription(/distinct field IDs/);
    await expect(report).toHaveCount(0);
  }
  await keys.fill("unit,wrong");
  await compare.click();
  await expect(keys).toBeFocused();
  await expect(keys).toHaveAccessibleDescription(/wrong is missing/);
  const padded = "unit".padEnd(256) + ",register";
  await keys.selectText();
  await page.keyboard.insertText(padded);
  await expect(keys).toHaveValue(padded);
  await compare.click();
  await expect(lastRow).toHaveCount(1);
  const draft = await definition.inputValue();
  const longDefinition = draft.padEnd(16384) + "!";
  await definition.selectText();
  await page.keyboard.insertText(longDefinition);
  expect((await definition.inputValue()).length).toBe(longDefinition.length);
  await expect(compare).toBeDisabled();
  await expect(definition).toHaveAccessibleDescription(/16384/);
  await definition.fill("{");
  await compare.click();
  await expect(definition).toBeFocused();
  await expect(definition).toHaveAccessibleDescription(/line 1, column/);
  await definition.fill(draft);
  await dialog.getByRole("combobox", { name: "Frame alignment" }).click();
  await page.getByRole("option", { name: "Byte prefix" }).click();
  const size = dialog.getByRole("textbox", { name: "Prefix length (bytes)" });
  await pasteLines(size, "1\r\n2");
  await expect(size).toHaveValue("1 2");
  await expect(size).toHaveAccessibleDescription(/1–3/);
  await expect(compare).toBeDisabled();
  await size.fill("4");
  await expect(compare).toBeDisabled();
  await size.fill("3");
  await size.dispatchEvent("compositionstart", { data: "" });
  await size.press("Enter");
  await size.dispatchEvent("compositionend", { data: "" });
  await expect(report).toHaveCount(0);
  await page.keyboard.down("Enter");
  await expect(table).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(table).toBeFocused();
  await table.press("Enter");
  await expect(report.locator("pre")).toHaveCount(1);
  await page.evaluate(() => {
    window.workbenchFixture.deniedReplayReads.push("replay-baseline");
    window.dispatchEvent(new Event("focus"));
  });
  await expect(report).toHaveCount(0);
  await expect(
    dialog.getByText("No source selected", { exact: true }),
  ).toBeVisible();
  await expect(
    dialog.getByText("recorded-candidate", { exact: true }),
  ).toBeVisible();
  await expect(definition).toHaveValue(draft);
  await expect(dialog.locator("pre")).toHaveCount(0);
  await expect(compare).toHaveCount(0);
  await expect(dialog.getByText(/copy your draft/)).toBeFocused();
  await dialog.screenshot({
    path: info.outputPath("replay-comparison-revoked.png"),
  });
  await dialog.getByRole("button", { name: "Clear comparison" }).click();
  await expect(
    page.getByRole("dialog", { name: "Unfinished work" }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(definition).toHaveValue(draft);
  await expectNoWrites(page);
});

for (const options of [
  {
    width: 410,
    height: 460,
    language: "zh",
    theme: "dark",
    activity: "活动",
    title: "搜索录制",
    content: "搜索内容",
    direction: "方向",
    jump: "跳转到记录",
    located: "已定位录制序号 2",
  },
  {
    width: 1240,
    height: 760,
    language: "en",
    theme: "light",
    activity: "Activity",
    title: "Search recording",
    content: "Search content",
    direction: "Direction",
    jump: "Go to record",
    located: "Located record 2",
  },
] as const) {
  test(
    "recording search shares narrow and wide controls at " + options.width,
    async ({ page }, info) => {
      await page.setViewportSize({
        width: options.width,
        height: options.height,
      });
      await page.emulateMedia({ colorScheme: options.theme });
      const capture = {
        ...session("search-replay"),
        sessionEpoch: "7",
        readOnly: true,
      };
      const records: ReplayRecord[] = ["before", "PING-match", "after"].map(
        (text, index) => ({
          kind: "inline",
          record: {
            recordOrdinal: String(index + 1),
            entry: {
              kind: "event",
              value: {
                hostId: "workbench-gui-host",
                instanceEpoch: "1",
                sessionId: capture.sessionId,
                sessionEpoch: capture.sessionEpoch,
                eventSeq: String(index + 1),
                configurationRevision: "1",
                time: {
                  clockId: "search-clock",
                  sourceMonoNs: String(index * 1000),
                  receivedWallTime: "2026-11-10T10:00:00Z",
                  precision: {
                    source: "host_read",
                    resolutionNs: "1",
                    syncMethod: "none",
                  },
                },
                kind: "rx",
                payload: {
                  bytesBase64: Buffer.from(text).toString("base64"),
                  byteStart: String(index * 20),
                  byteEnd: String(index * 20 + text.length),
                },
              },
            },
          },
        }),
      );
      await seedWorkbenchFixture(page, {
        language: options.language,
        theme: options.theme,
        hostStart: "pending",
        replay: {
          session: capture,
          files: {},
          page: {
            records,
            readerGeneration: "1",
            nextRecord: "4",
            atEnd: true,
            playback: {
              rate: { kind: "fastest" },
              paused: false,
              breakpointHit: false,
            },
          },
          searchPages: [
            {
              hits: [],
              scannedRecords: "1",
              totalRecords: "3",
              complete: false,
            },
            {
              hits: [
                {
                  direction: "rx",
                  firstRecord: "2",
                  lastRecord: "3",
                  byteStart: "20",
                  byteEnd: "25",
                },
              ],
              scannedRecords: "3",
              totalRecords: "3",
              complete: true,
            },
          ],
        },
      });
      await page.goto("./#/");
      await expect(page.locator(".workbench")).toBeVisible();
      await page.evaluate(() => window.workbenchFixture.releaseHost());
      await page
        .getByRole("button", { name: options.activity, exact: true })
        .click();
      await page
        .getByRole("dialog", { name: options.activity })
        .getByRole("button", { name: /fixture-attached-replay/ })
        .click();
      const trigger = page.getByRole("button", { name: options.title });
      await trigger.click();
      const dialog = page.getByRole("dialog", { name: options.title });
      const input = dialog.getByRole("textbox", { name: options.content });
      await expect(input).toBeFocused();
      const searchCalls = () =>
        page.evaluate(
          () =>
            window.workbenchFixture.queryInputs.filter(
              ({ actionId }) => actionId === "replay.search",
            ).length,
        );
      await input.fill("PING");
      await input.dispatchEvent("compositionstart", { data: "" });
      await input.press("Enter");
      await input.dispatchEvent("compositionend", { data: "" });
      await input.press("Shift+Enter");
      await input.fill("测".repeat(86));
      await input.press("Enter");
      expect(await searchCalls()).toBe(0);
      await expect(input).toHaveAccessibleDescription(/256/);
      await expect(input).toBeFocused();
      await input.fill("PING");
      await expect(dialog.getByRole("alert")).toHaveCount(0);
      await pasteLines(input, "PI\r\nNG");
      await expect(input).toHaveValue("PING");
      await expect(input).toHaveAccessibleDescription(/HEX/);
      const words = options.language === "zh" ? zhCN : en;
      const mode = dialog.getByRole("combobox", {
        name: words["workbench.replaySearchMode"],
      });
      await mode.click();
      await page.getByRole("option", { name: "HEX", exact: true }).click();
      await pasteLines(input, "50 4\n9 4E 47");
      await expect(input).toHaveValue("50 4 9 4E 47");
      await input.press("Enter");
      await expect(input).toHaveAccessibleDescription(/HEX/);
      expect(await searchCalls()).toBe(0);
      await mode.click();
      await page
        .getByRole("option", {
          name: words["workbench.replaySearchText"],
          exact: true,
        })
        .click();
      await input.fill("PING");
      await input.focus();
      await page.keyboard.down("Enter");
      try {
        await expect(
          dialog.getByRole("button", { name: options.jump }),
        ).toBeVisible();
        await expect(input).toBeFocused();
        await page.keyboard.down("Enter");
      } finally {
        await page.keyboard.up("Enter");
      }
      expect(await searchCalls()).toBe(2);
      const go = dialog.getByRole("button", { name: options.jump });
      await expect(go).toBeVisible();
      await expect(go).toHaveAccessibleDescription(/RX.*2–3/);
      const geometry = await dialog.evaluate((element) => {
        const children = [
          ...element.querySelectorAll(
            ".workbench-replay-search-fields input, .workbench-replay-search-fields button",
          ),
        ];
        const rect = element.getBoundingClientRect();
        return {
          contained: children.every((child) => {
            const part = child.getBoundingClientRect();
            return part.left >= rect.left && part.right <= rect.right;
          }),
          controlHeightSpread:
            Math.max(
              ...children.map((child) => child.getBoundingClientRect().height),
            ) -
            Math.min(
              ...children.map((child) => child.getBoundingClientRect().height),
            ),
        };
      });
      expect(geometry.contained).toBe(true);
      expect(geometry.controlHeightSpread).toBeLessThan(1);
      const directionText = dialog
        .getByRole("combobox", { name: options.direction, exact: true })
        .locator('[data-slot="select-value"]');
      expect(
        await directionText.evaluate(
          (label) => label.scrollWidth - label.clientWidth,
        ),
      ).toBeLessThanOrEqual(1);
      await dialog.screenshot({
        path: info.outputPath(`replay-search-${options.width}.png`),
      });
      await go.click();
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      await expect(page.getByText(new RegExp(options.located))).toBeVisible();
      await expect(
        page.getByRole("log").filter({ hasText: "PING-match" }),
      ).toBeVisible();
      const calls = await page.evaluate(() =>
        window.workbenchFixture.queryInputs.filter(
          (item) => item.actionId === "replay.search",
        ),
      );
      expect(calls[0]?.params.command).toMatchObject({
        kind: "start",
        bytesBase64: "UElORw==",
      });
      expect(calls[1]?.params.command).toMatchObject({
        kind: "next",
        page: "2",
      });
    },
  );
}

async function selectReplayCommand(page: Page, name: string) {
  await page.keyboard.press("Control+k");
  const palette = page.getByRole("dialog", { name: "Quick actions" });
  const search = palette.getByRole("combobox");
  await expect(search).toBeFocused();
  await search.fill(name);
  await expect(
    palette.getByRole("option", { name, exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(palette).toBeHidden();
}

test("quick actions open the chosen read-only replay without serial writes", async ({
  page,
}) => {
  function recording(id: string): ReplayLayoutFixture {
    return {
      session: { ...session(id), readOnly: true },
      files: {},
      page: {
        records: [],
        readerGeneration: "1",
        nextRecord: "1",
        atEnd: true,
      },
    };
  }
  await seedWorkbenchFixture(page, {
    language: "en",
    replay: recording("replay-existing"),
    replayPeer: recording("replay-selected"),
  });
  await page.goto("./#/");
  await expect(
    page.getByRole("button", { name: "Workspace menu" }),
  ).toBeEnabled();
  await selectReplayCommand(page, "Open replay");
  await page
    .getByRole("region", { name: "Replay", exact: true })
    .getByRole("button", { name: "Read replay" })
    .click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.workbenchFixture.queryInputs
          .filter(({ actionId }) => actionId === "replay.read")
          .map(({ target }) => target.id),
      ),
    )
    .toEqual(["replay-selected"]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function seedRecordedPeer(
  page: Page,
  withBackup = false,
  language: "en" | "zh" = "en",
  switchable = false,
) {
  await page.setViewportSize({ width: 420, height: 660 });
  await seedWorkbenchFixture(page, {
    language,
    theme: language === "zh" ? "dark" : "light",
    ...(switchable && {
      workspace: { ...defaults.workspace, name: "Bench A" },
      captureTails: {
        results: {},
        workspaces: { other: { ...defaults.workspace, name: "Bench B" } },
      },
    }),
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(
    ({ snapshotJson, receiptJson, withBackup }) => {
      const first: unknown = JSON.parse(snapshotJson);
      const receipt: unknown = JSON.parse(receiptJson);
      const native: unknown = Reflect.get(window, "__TAURI_INTERNALS__");
      const object = (value: unknown): value is Record<string, unknown> =>
        typeof value === "object" && value !== null;
      if (
        !object(native) ||
        typeof native.invoke !== "function" ||
        !object(first) ||
        !object(receipt)
      )
        throw new Error("Missing recorded peer fixture");
      const second: Record<string, unknown> = {
        ...first,
        deviceId: "backup-peer-device",
        sessionId: "replay-peer-backup",
      };
      const invoke = native.invoke;
      const fixture = {
        allowed: true,
        eligible: true,
        tooLarge: false,
        failNextRead: "",
        omitResponses: false,
        invocations: [] as unknown[],
      };
      Reflect.set(window, "recordedPeerFixture", fixture);
      let backup = false;
      const source = {
        hostId: "workbench-gui-host",
        kind: "file",
        id: "recorded-source",
        revision: "1",
      };
      let progress = {
        revision: "1",
        completedTurns: "0",
        remainingRequestBytes: "3",
        responseStart: "0",
        responseCount: "0",
        atEnd: false,
      };
      const backupProgress = { ...progress };
      let responses: { recordOrdinal: string; bytesBase64: string }[] = [];
      Reflect.set(
        native,
        "invoke",
        async (command: string, args: Record<string, unknown> = {}) => {
          if (
            command === "choose_file_resource" &&
            args.role === "capturePeerSource"
          ) {
            if (window.workbenchFixture.holdFile)
              return window.workbenchFixture.holdFile();
            return {
              reference: backup ? { ...source, id: "backup-source" } : source,
              name: backup ? "backup.swbc" : "controller.swbc",
              length: "850",
              mime: "application/octet-stream",
            };
          }
          const request = args.request;
          if (
            command === "host_request" &&
            object(request) &&
            object(request.params)
          ) {
            const call = request.params;
            const target = call.target;
            const snapshot =
              call.actionId === "replay.peer.open"
                ? backup
                  ? second
                  : first
                : object(target) && target.id === second.sessionId
                  ? second
                  : first;
            if (request.method === "action.query" && object(target)) {
              if (
                call.actionId === "session.get" &&
                target.id === snapshot.sessionId
              )
                return {
                  ok: true,
                  result: { kind: "session", value: snapshot },
                };
              if (
                call.actionId === "action.check" &&
                object(call.params) &&
                (call.params.actionId === "replay.peer.state" ||
                  call.params.actionId === "replay.peer.close")
              )
                return {
                  ok: true,
                  result: {
                    kind: "action_check",
                    value: {
                      actionId: call.params.actionId,
                      target,
                      allowed:
                        call.params.actionId === "replay.peer.close" ||
                        fixture.allowed,
                    },
                  },
                };
              if (
                call.actionId === "replay.peer.state" &&
                fixture.failNextRead
              ) {
                const code = fixture.failNextRead;
                fixture.failNextRead = "";
                if (code === "PERMISSION_DENIED") fixture.allowed = false;
                return {
                  ok: false,
                  error: {
                    code,
                    message: "Private recording path",
                    retryable: code === "IO",
                  },
                };
              }
              if (call.actionId === "replay.peer.state")
                return {
                  ok: true,
                  result: {
                    kind: "replay_peer_state",
                    value: {
                      sessionId: snapshot.sessionId,
                      sessionEpoch: snapshot.sessionEpoch,
                      progress: snapshot === second ? backupProgress : progress,
                      responses:
                        snapshot === second || fixture.omitResponses
                          ? []
                          : responses,
                    },
                  },
                };
            }
            if (
              request.method === "action.invoke" &&
              (call.actionId === "replay.peer.open" ||
                call.actionId === "replay.peer.submit" ||
                call.actionId === "replay.peer.close")
            ) {
              fixture.invocations.push({
                actionId: call.actionId,
                target,
                params: call.params,
                revision: call.expectedRevision,
              });
              const operationId = crypto.randomUUID();
              const base = {
                ...receipt,
                operationId,
                rootOperationId: operationId,
                executionHostId: call.hostId,
                requestId: call.requestId,
                actionId: call.actionId,
                target,
                executionMode: "independent",
                owner: { kind: "host", id: call.hostId },
                revealTarget: {
                  pageId: "workbench",
                  sessionId: snapshot.sessionId,
                },
              };
              if (call.actionId === "replay.peer.open" && !fixture.eligible)
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...base,
                      state: "failed",
                      error: {
                        code: "REPLAY_PEER_INELIGIBLE",
                        message: "Incomplete recorded source",
                        retryable: false,
                      },
                    },
                  },
                };
              if (call.actionId === "replay.peer.open") {
                backup = withBackup;
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...base,
                      result: {
                        kind: "opened",
                        value: {
                          sessionId: snapshot.sessionId,
                          sessionEpoch: snapshot.sessionEpoch,
                          revision: "1",
                          reused: false,
                        },
                      },
                    },
                  },
                };
              }
              if (call.actionId === "replay.peer.close")
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...base,
                      result: {
                        kind: "replay_peer_closed",
                        value: {
                          sessionId: snapshot.sessionId,
                          sessionEpoch: snapshot.sessionEpoch,
                          revision: "4",
                        },
                      },
                    },
                  },
                };
              if (fixture.tooLarge)
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...base,
                      state: "failed",
                      error: {
                        code: "REPLAY_PEER_LIMIT",
                        message: "Recording grew",
                        retryable: false,
                      },
                    },
                  },
                };
              const data = object(call.params) ? call.params.bytesBase64 : null;
              if (data === "AQ==" && call.expectedRevision === "1") {
                progress = {
                  revision: "2",
                  completedTurns: "0",
                  remainingRequestBytes: "2",
                  responseStart: "0",
                  responseCount: "0",
                  atEnd: false,
                };
              } else if (data === "AgM=" && call.expectedRevision === "2") {
                progress = {
                  revision: "3",
                  completedTurns: "1",
                  remainingRequestBytes: "1",
                  responseStart: "0",
                  responseCount: "1",
                  atEnd: false,
                };
                responses = [{ recordOrdinal: "8", bytesBase64: "3q0=" }];
              } else {
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...base,
                      state: "failed",
                      error: {
                        code: "REPLAY_PEER_MISMATCH",
                        message: "Unexpected byte",
                        retryable: false,
                        details: {
                          turn: 1,
                          matchedBytes: 1,
                          mismatchOffset: 1,
                        },
                      },
                    },
                  },
                };
              }
              return {
                ok: true,
                result: {
                  operation: {
                    ...base,
                    result: { kind: "replay_peer_progress", value: progress },
                  },
                },
              };
            }
          }
          return Reflect.apply(invoke, native, [command, args]);
        },
      );
    },
    {
      withBackup,
      snapshotJson: JSON.stringify({
        ...session("replay-peer-demo"),
        readOnly: true,
      }),
      receiptJson: JSON.stringify(operation(crypto.randomUUID())),
    },
  );
}

async function holdRecording(page: Page) {
  return holdNextFile(page, {
    reference: {
      hostId: "workbench-gui-host",
      kind: "file",
      id: "expired-source",
      revision: "1",
    },
    name: "expired.swbc",
    length: "850",
    mime: "application/octet-stream",
  });
}

test("capture dialog can stop or dismiss a pending replay selection", async ({
  page,
}, info) => {
  await seedWorkbenchFixture(page, { language: "en" });
  await page.goto("./#/");
  const capture = page.getByRole("button", { name: "Capture", exact: true });
  await capture.click();
  const dialog = page.getByRole("dialog", { name: "Capture", exact: true });
  const open = dialog.getByRole("button", { name: "Open replay", exact: true });
  const stop = dialog.getByRole("button", {
    name: "Stop waiting",
    exact: true,
  });
  for (const key of ["Enter", "Escape", "related"]) {
    if (key === "related") await capture.click();
    const held = await holdRecording(page);
    await open.focus();
    await open.press("Enter");
    await held.started();
    await expect(stop).toBeFocused();
    await expect(stop).toHaveAccessibleDescription(
      en["workbench.replayTransmit.picking"],
    );
    if (key === "Enter")
      await page.screenshot({
        path: info.outputPath("capture-replay-wait.png"),
      });
    if (key === "related") {
      await dialog
        .getByRole("button", { name: "Runtime status", exact: true })
        .click();
      await expect(dialog).toBeHidden();
    } else {
      await stop.press(key);
      if (key === "Enter") await expect(open).toBeFocused();
      else await expect(capture).toBeFocused();
    }
    await held.release();
    await expect(
      page.getByRole("button", { name: "Stop waiting", exact: true }),
    ).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window.workbenchFixture.invocations.filter(
          ({ actionId }) =>
            actionId === "replay.open" || actionId === "capture.start",
        ),
      ),
    ).toEqual([]);
  }
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function peerCalls(page: Page) {
  return page.evaluate(
    () =>
      Reflect.get(
        Reflect.get(window, "recordedPeerFixture"),
        "invocations",
      ) as unknown[],
  );
}

for (const language of ["en", "zh"] as const) {
  test(`recorded peer can stop waiting for a file and choose again (${language})`, async ({
    page,
  }, info) => {
    await seedRecordedPeer(page, false, language);
    const t = language === "en" ? en : zhCN;
    const held = await holdRecording(page);
    const menu = page.getByRole("button", {
      name: t["workbench.tools.more"],
      exact: true,
    });
    await menu.click();
    await page
      .getByRole("menuitem", {
        name: t["workbench.replayPeer.open"],
        exact: true,
      })
      .click();
    await held.started();
    const stop = page.getByRole("button", {
      name: t["workbench.stopWaiting"],
      exact: true,
    });
    await expect(stop).toHaveAccessibleDescription(
      t["workbench.replayTransmit.picking"],
    );
    await stop.focus();
    await expect(stop).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath("peer-wait-" + language + ".png"),
    });
    await stop.press("Enter");
    await expect(menu).toBeFocused();
    await expect(
      page.getByText(t["workbench.fileWaitStopped"], { exact: true }).first(),
    ).toBeVisible();
    await held.release();
    await expect(stop).toHaveCount(0);
    await menu.press("Enter");
    await page
      .getByRole("menuitem", {
        name: t["workbench.replayPeer.open"],
        exact: true,
      })
      .click();
    await expect(
      page.getByRole("region", {
        name: t["workbench.replayPeer.title"],
        exact: true,
      }),
    ).toBeVisible();
    expect(await peerCalls(page)).toHaveLength(1);
    expect(
      await page.evaluate(() => window.workbenchFixture.sentBytes),
    ).toEqual([]);
  });
}

test("recorded peer ignores a late selection after switching workspace", async ({
  page,
}, info) => {
  await seedRecordedPeer(page, false, "en", true);
  await page.setViewportSize({ width: 1120, height: 660 });
  const held = await holdRecording(page);
  await selectReplayCommand(page, "Simulate recorded peer");
  await held.started();
  await page.getByRole("button", { name: "Workspace", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "Workspace", exact: true });
  await editor
    .getByRole("combobox", { name: "Choose workspace", exact: true })
    .click();
  await page.getByRole("option", { name: "Bench B", exact: true }).click();
  const field = editor.getByRole("textbox", {
    name: "Workspace name",
    exact: true,
  });
  await expect(field).toHaveValue("Bench B");
  await field.focus();
  await held.release();
  await page.screenshot({ path: info.outputPath("peer-workspace.png") });
  await expect(field).toBeFocused();
  expect(await peerCalls(page)).toEqual([]);
  await editor.press("Escape");
  await expect(editor).toBeHidden();
  await selectReplayCommand(page, "Simulate recorded peer");
  await expect(
    page.getByRole("tab", {
      name: "Recorded peer · controller.swbc",
      exact: true,
    }),
  ).toHaveAttribute("aria-selected", "true");
  expect(await peerCalls(page)).toEqual([
    expect.objectContaining({
      actionId: "replay.peer.open",
      target: expect.objectContaining({ id: "recorded-source" }),
    }),
  ]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

async function failNextPeerRead(
  page: Page,
  code: "IO" | "PERMISSION_DENIED" | "SOURCE_CHANGED" = "IO",
) {
  await page.evaluate(
    (failure) =>
      Reflect.set(
        Reflect.get(window, "recordedPeerFixture"),
        "failNextRead",
        failure,
      ),
    code,
  );
}

async function openPeerTabs(page: Page) {
  await seedRecordedPeer(page, true);
  await page.setViewportSize({ width: 1120, height: 660 });
  const tab = (name: string) =>
    page.getByRole("tab", {
      name: "Recorded peer · " + name + ".swbc",
      exact: true,
    });
  for (const name of ["controller", "backup"]) {
    await selectReplayCommand(page, "Simulate recorded peer");
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
  }
  const peer = page.getByRole("region", { name: "Recorded peer", exact: true });
  return {
    tab,
    peer,
    input: peer.getByRole("textbox", { name: "Input HEX" }),
    send: peer.getByRole("button", { name: "Send to simulated peer" }),
  };
}
test("recorded peer keeps tentative HEX out of requests and tab drafts", async ({
  page,
}, info) => {
  const { tab, peer, input, send } = await openPeerTabs(page);
  const actions = () =>
    page.evaluate(
      () =>
        Reflect.get(
          Reflect.get(window, "recordedPeerFixture"),
          "invocations",
        ) as unknown[],
    );
  await tab("controller").click();
  const progress = peer.getByRole("status");
  await expect(progress).toContainText("Remaining 3 B");
  const before = await actions();
  await input.fill("0");
  await input.press("End");
  await withComposition(page, async (compose, commit) => {
    await compose("1");
    await expect(input).toHaveValue("01");
    await peer.screenshot({ path: info.outputPath("peer-hex-candidate.png") });
    await confirmWhilePressed(page, send, () => commit("1"));
  });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("01");
  await expect(progress).toContainText("Remaining 3 B");
  expect(await actions()).toEqual(before);
  await withComposition(page, async (compose) => {
    await compose("er");
    await expect(input).toHaveValue("01er");
    await expect(input).toHaveAttribute("aria-invalid", "false");
    await expect(send).toBeDisabled();
    await compose("");
  });
  await tab("backup").click();
  await expect(input).toHaveValue("");
  await tab("controller").click();
  await expect(input).toHaveValue("01");
  await expect(send).toBeEnabled();
  expect(await actions()).toEqual(before);
  await send.press("Enter");
  await expect(progress).toContainText("Remaining 2 B");
  await expect(input).toHaveValue("");
  expect(await actions()).toHaveLength(before.length + 1);
  await expectNoWrites(page);
});
test("recorded peer tabs isolate unsubmitted HEX and never restore confirmed input", async ({
  page,
}, info) => {
  const { tab, peer, input, send } = await openPeerTabs(page);
  await input.fill("0A 0");
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await tab("controller").click();
  await expect(input).toHaveValue("");
  await input.fill("01");
  await expect(send).toBeEnabled();
  await tab("backup").click();
  await expect(peer.getByText("backup.swbc")).toBeVisible();
  await peer.screenshot({ path: info.outputPath("peer-return.png") });
  await expect(input).toHaveValue("0A 0");
  await expect(send).toBeDisabled();
  await tab("controller").click();
  await expect(input).toHaveValue("01");
  await send.press("Enter");
  await expect(peer.getByRole("status")).toContainText("Remaining 2 B");
  await tab("backup").click();
  await expect(input).toHaveValue("0A 0");
  await tab("controller").click();
  await expect(input).toHaveValue("");
  await expect(send).toBeDisabled();
  expect(
    await page.evaluate(
      () =>
        Reflect.get(Reflect.get(window, "recordedPeerFixture"), "invocations")
          .length,
    ),
  ).toBe(3);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("recorded peer tabs recheck incomplete responses before enabling a new draft", async ({
  page,
}, info) => {
  const { tab, peer, input, send } = await openPeerTabs(page);
  await tab("controller").click();
  await input.fill("01");
  await send.click();
  await expect(peer.getByRole("status")).toContainText("Remaining 2 B");
  await input.fill("02 03");
  const omit = (value: boolean) =>
    page.evaluate(
      (value) =>
        Reflect.set(
          Reflect.get(window, "recordedPeerFixture"),
          "omitResponses",
          value,
        ),
      value,
    );
  await omit(true);
  await send.click();
  await expect(peer.getByRole("alert")).toContainText("Input accepted");
  await input.fill("04");
  await tab("backup").click();
  await expect(input).toHaveValue("");
  await tab("controller").click();
  await expect(peer.getByText("controller.swbc")).toBeVisible();
  await expect(peer.getByRole("alert")).toContainText("Input accepted");
  await peer.screenshot({ path: info.outputPath("peer-unconfirmed.png") });
  await expect(input).toHaveValue("04");
  await expect(send).toBeDisabled();
  await omit(false);
  await peer.getByRole("button", { name: "Reload progress" }).press("Enter");
  await expect(peer.getByText("DE AD", { exact: true })).toBeVisible();
  await expect(input).toHaveValue("04");
  await expect(input).toBeFocused();
  await expect(send).toBeEnabled();
  await peer.screenshot({ path: info.outputPath("peer-restored.png") });
  await tab("backup").click();
  await failNextPeerRead(page);
  await tab("controller").click();
  await expect(peer.getByRole("alert")).toBeVisible();
  await expect(peer.getByRole("alert")).not.toContainText("Input accepted");
  await expect(input).toHaveValue("04");
  await expect(send).toBeDisabled();
  expect(
    await page.evaluate(
      () =>
        Reflect.get(Reflect.get(window, "recordedPeerFixture"), "invocations")
          .length,
    ),
  ).toBe(4);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("a held peer close does not transfer across tabs", async ({
  page,
}, info) => {
  const { tab } = await openPeerTabs(page);
  await expect(tab("controller")).toBeVisible();
  const actions = () =>
    page.evaluate(
      () =>
        Reflect.get(
          Reflect.get(window, "recordedPeerFixture"),
          "invocations",
        ) as unknown[],
    );
  const close = page.getByRole("button", {
    name: "Close session",
    exact: true,
  });
  await tab("controller").click();
  await expect(tab("controller")).toHaveAttribute("aria-selected", "true");
  await expect(close).toBeEnabled();
  const before = await actions();
  expect(before).toHaveLength(2);
  await close.hover();
  await page.mouse.down();
  try {
    await page.keyboard.press("F8");
    await expect(tab("backup")).toHaveAttribute("aria-selected", "true");
    await expect(close).toBeEnabled();
  } finally {
    await page.mouse.up();
  }
  await page.screenshot({ path: info.outputPath("peer-close-switched.png") });
  expect(await actions()).toEqual(before);
  await expect(tab("backup")).toBeFocused();
  await close.press("Enter");
  await expect(
    page
      .getByRole("region", { name: "Recorded peer", exact: true })
      .getByRole("status"),
  ).toContainText("simulated peer is closed");
  expect(await actions()).toEqual([
    ...before,
    expect.objectContaining({
      actionId: "replay.peer.close",
      target: expect.objectContaining({
        id: "replay-peer-backup",
        sessionEpoch: "1",
      }),
    }),
  ]);
  await expect(tab("backup")).toBeFocused();
  await tab("controller").click();
  await expect(close).toBeEnabled();
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

for (const reason of ["PERMISSION_DENIED", "SOURCE_CHANGED"] as const) {
  test(
    "recorded peer blocks progress retry after " + reason,
    async ({ page }, info) => {
      await seedRecordedPeer(page);
      await failNextPeerRead(page, reason);
      await selectReplayCommand(page, "Simulate recorded peer");
      const peer = page.getByRole("region", {
        name: "Recorded peer",
        exact: true,
      });
      if (reason === "PERMISSION_DENIED") {
        await expect(peer.getByRole("status")).toHaveText(
          en["workbench.replayPeer.accessDenied"],
        );
        await expect(peer.getByRole("textbox")).toHaveCount(0);
      } else {
        await expect(peer.getByRole("alert")).toHaveText(
          en["workbench.replayPeer.sourceChanged"],
        );
        await peer.getByRole("textbox").fill("01 02");
        await expect(
          peer.getByRole("button", { name: "Send to simulated peer" }),
        ).toBeDisabled();
      }
      await expect(
        peer.getByRole("button", { name: "Reload progress" }),
      ).toHaveCount(0);
      await expect(peer).not.toContainText("Private recording path");
      await peer.screenshot({
        path: info.outputPath("blocked-" + reason + ".png"),
      });
      if (reason === "PERMISSION_DENIED") {
        await page.evaluate(() =>
          Reflect.set(
            Reflect.get(window, "recordedPeerFixture"),
            "allowed",
            true,
          ),
        );
        await expect(peer.getByRole("status")).toContainText(
          "Requests matched",
        );
        await expect(peer.getByRole("textbox")).toHaveValue("");
      }
      expect(
        await page.evaluate(() =>
          Reflect.get(
            Reflect.get(window, "recordedPeerFixture"),
            "invocations",
          ),
        ),
      ).toMatchObject([{ actionId: "replay.peer.open" }]);
      expect(
        await page.evaluate(() => window.workbenchFixture.sentBytes),
      ).toEqual([]);
    },
  );
}

test("a simulated peer keeps the Chinese HEX draft through read failure and retry", async ({
  page,
}, info) => {
  await seedRecordedPeer(page, false, "zh");
  await failNextPeerRead(page);
  await page
    .getByRole("button", { name: zhCN["workbench.tools.more"], exact: true })
    .click();
  await page
    .getByRole("menuitem", {
      name: zhCN["workbench.replayPeer.open"],
      exact: true,
    })
    .click();
  const peer = page.getByRole("region", {
    name: zhCN["workbench.replayPeer.title"],
    exact: true,
  });
  const input = peer.getByRole("textbox", {
    name: zhCN["workbench.replayPeer.hexInput"],
  });
  const submit = peer.getByRole("button", {
    name: zhCN["workbench.replayPeer.submit"],
  });
  await expect(peer.getByRole("alert")).toBeVisible();
  await input.fill("01 02");
  await expect(submit).toBeDisabled();
  await page.screenshot({ path: info.outputPath("peer-retry-zh.png") });
  await expect(peer.getByRole("alert")).toHaveText(
    "未能读取模拟对端进度。请重新读取进度后再提交。",
  );
  await expect(input).toHaveAccessibleDescription(
    zhCN["workbench.replayPeer.readFailed"],
  );
  await failNextPeerRead(page);
  const reload = peer.getByRole("button", {
    name: zhCN["workbench.replayPeer.reload"],
  });
  await input.press("End");
  await withComposition(page, async (compose) => {
    await compose("er");
    await expect(input).toHaveAccessibleDescription(
      zhCN["workbench.replayPeer.readFailed"],
    );
    await confirmWhilePressed(page, reload, () => compose(""));
  });
  await expect(input).toHaveValue("01 02");
  await reload.press("Enter");
  await expect(reload).toBeEnabled();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("01 02");
  await expect(submit).toBeDisabled();
  await expect(input).toHaveAccessibleDescription(
    zhCN["workbench.replayPeer.readFailed"],
  );
  await reload.press("Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("01 02");
  await expect(submit).toBeEnabled();
  await page.screenshot({ path: info.outputPath("peer-retry-ok-zh.png") });
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});
test("quick actions open the simulated peer without serial writes", async ({
  page,
}) => {
  await seedRecordedPeer(page);
  await failNextPeerRead(page);
  await selectReplayCommand(page, "Simulate recorded peer");
  const peer = page.getByRole("region", { name: "Recorded peer", exact: true });
  const input = peer.getByRole("textbox");
  await expect(peer.getByRole("alert")).toHaveText(
    "Couldn’t read simulated peer progress. Reload progress before sending.",
  );
  await input.fill("01");
  await expect(
    peer.getByRole("button", { name: "Send to simulated peer" }),
  ).toBeDisabled();
  await peer.getByRole("button", { name: "Reload progress" }).press("Enter");
  await expect(peer.getByRole("alert")).toHaveCount(0);
  await expect(input).toHaveValue("01");
  await expect(input).toBeFocused();
  await expect(
    peer.getByRole("button", { name: "Send to simulated peer" }),
  ).toBeEnabled();
  await expect(
    page.getByRole("tab", {
      name: "Recorded peer · controller.swbc",
      exact: true,
    }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(input).toHaveAccessibleName("Input HEX");
  await expect(page.locator(".workbench-send")).toHaveCount(0);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
});

test("keeps interactive recorded sends on the simulated peer and clears responses on lost access", async ({
  page,
}, info) => {
  await seedRecordedPeer(page);
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .click();
  await expect(
    page.getByRole("menuitem", { name: "Open replay", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Simulate recorded peer", exact: true })
    .click();
  const peer = page.getByRole("region", { name: "Recorded peer", exact: true });
  const input = peer.getByRole("textbox", { name: "Input HEX" });
  const send = peer.getByRole("button", { name: "Send to simulated peer" });
  await expect(
    peer.getByText("controller.swbc", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("tab", {
      name: "Recorded peer · controller.swbc",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.locator(".workbench-send")).toHaveCount(0);
  await input.fill("0");
  await expect(send).toBeDisabled();
  await expect(input).toHaveAccessibleDescription(/hexadecimal/);
  await input.fill("01 02 03 04");
  await expect(input).toHaveAccessibleDescription(/at most 3 B/);
  await expect(send).toBeDisabled();
  await input.fill("01");
  await repeatEnterAfterTab(page, input, send);
  expect(
    await page.evaluate(
      () =>
        Reflect.get(Reflect.get(window, "recordedPeerFixture"), "invocations")
          .length,
    ),
  ).toBe(1);
  await send.press("Enter");
  await expect(peer.getByRole("status")).toContainText("Remaining 2 B");
  await expect(input).toBeFocused();
  await input.fill("FF");
  await send.click();
  await expect(peer.getByRole("alert")).toContainText("differs at byte 2");
  await expect(input).toHaveValue("FF");
  await expect(input).toHaveAccessibleDescription(/differs at byte 2/);
  await input.fill("02 03");
  await expect(peer.getByRole("alert")).toHaveCount(0);
  await failNextPeerRead(page);
  await send.click();
  await expect(peer.getByRole("alert")).toContainText("Input accepted");
  await expect(peer.getByRole("status")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("recorded-peer-reload.png") });
  await expect(input).toHaveValue("");
  await input.fill("04");
  await expect(send).toBeDisabled();
  const reload = peer.getByRole("button", { name: "Reload progress" });
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "recordedPeerFixture"),
      "omitResponses",
      true,
    ),
  );
  await reload.press("Enter");
  await expect(input).toBeFocused();
  await expect(reload).toBeEnabled();
  await expect(peer.getByRole("alert")).toContainText("Input accepted");
  await expect(send).toBeDisabled();
  await page.evaluate(() =>
    Reflect.set(
      Reflect.get(window, "recordedPeerFixture"),
      "omitResponses",
      false,
    ),
  );
  await reload.press("Enter");
  await expect(input).toHaveValue("04");
  await input.clear();
  await expect(peer.getByText("DE AD", { exact: true })).toBeVisible();
  await expect(peer.getByText("RX · record 8", { exact: true })).toBeVisible();
  await expect(send).toBeDisabled();
  await page.screenshot({ path: info.outputPath("recorded-peer-narrow.png") });
  await page.setViewportSize({ width: 1240, height: 820 });
  await page.screenshot({ path: info.outputPath("recorded-peer-wide.png") });

  const observed: unknown = await page.evaluate(() =>
    Reflect.get(Reflect.get(window, "recordedPeerFixture"), "invocations"),
  );
  expect(observed).toEqual([
    expect.objectContaining({
      actionId: "replay.peer.open",
      params: {
        captureRef: expect.objectContaining({ id: "recorded-source" }),
      },
    }),
    ...[
      ["AQ==", "1"],
      ["/w==", "2"],
      ["AgM=", "2"],
    ].map(([bytesBase64, revision]) => ({
      actionId: "replay.peer.submit",
      params: { bytesBase64 },
      revision,
      target: {
        hostId: "workbench-gui-host",
        kind: "session",
        id: "replay-peer-demo",
        sessionId: "replay-peer-demo",
        sessionEpoch: "1",
      },
    })),
  ]);
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.evaluate(() =>
    Reflect.set(Reflect.get(window, "recordedPeerFixture"), "tooLarge", true),
  );
  await input.fill("04");
  await send.click();
  await expect(peer.getByRole("alert")).toContainText(
    "exceeds the simulation size limit",
  );
  await expect(peer.getByText("DE AD", { exact: true })).toBeHidden();
  await page.evaluate(() =>
    Reflect.set(Reflect.get(window, "recordedPeerFixture"), "allowed", false),
  );
  await expect(peer.getByText("DE AD", { exact: true })).toBeHidden();
  await expect(peer.getByRole("status")).toHaveText(
    en["workbench.replayPeer.accessDenied"],
  );
  await page
    .getByRole("button", { name: "Close session", exact: true })
    .click();
  await expect(peer.getByRole("status")).toContainText(
    "simulated peer is closed",
  );
  const closed: unknown = await page.evaluate(() =>
    Reflect.get(Reflect.get(window, "recordedPeerFixture"), "invocations").at(
      -1,
    ),
  );
  expect(closed).toEqual(
    expect.objectContaining({
      actionId: "replay.peer.close",
      target: expect.objectContaining({
        id: "replay-peer-demo",
        sessionEpoch: "1",
      }),
    }),
  );
  await page.evaluate(() =>
    Reflect.set(Reflect.get(window, "recordedPeerFixture"), "eligible", false),
  );
  await page
    .getByRole("button", { name: "Workspace menu", exact: true })
    .click();
  await expect(
    page.getByRole("menuitem", { name: "Open replay", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("menuitem", { name: "Simulate recorded peer", exact: true })
    .click();
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Use Open replay to inspect this recording" }),
  ).toBeVisible();
});
