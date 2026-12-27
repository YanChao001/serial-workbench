import { holdCompositionEnter } from "./keyboard";
import { pasteLines } from "./automation-hex";
import { expect, test } from "@playwright/test";
import { auditAccessibility } from "./accessibility";
import { checkChartSelection } from "./chart-selection";
import type {
  ReplayReadResult,
  ReplayRecord,
} from "@serial-workbench/contracts";
import { session } from "../../src/features/workbench/test-fixtures";
import { seedWorkbenchFixture } from "./workbench.fixture";

test("recording range decodes a million paged frames and releases them on revocation", async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 900, height: 660 });

  const count = 1_000_000;
  const gapIndex = 500_000;
  const origin = 9007199254740993n;
  const source = {
    hostId: "workbench-gui-host",
    instanceEpoch: "1",
    sessionId: "original-port",
    sessionEpoch: "1",
  };
  const replaySession = { ...session("range-replay"), readOnly: true };
  const payload = Buffer.alloc(count * 2);
  for (let index = 0; index < count; index++)
    payload.writeUInt16BE(index % 65_536, index * 2);
  const records: ReplayRecord[] = [];

  function receive(from: number, to: number) {
    const ordinal = String(records.length + 1);
    records.push({
      kind: "inline",
      record: {
        recordOrdinal: ordinal,
        entry: {
          kind: "event",
          value: {
            ...source,
            eventSeq: ordinal,
            configurationRevision: "1",
            time: {
              clockId: "fixture-clock",
              sourceMonoNs: ordinal,
              receivedWallTime: "2026-11-10T10:00:00Z",
              precision: {
                source: "host_read",
                resolutionNs: "1",
                syncMethod: "none",
              },
            },
            kind: "rx",
            payload: {
              bytesBase64: payload.subarray(from, to).toString("base64"),
              byteStart: String(origin + BigInt(from)),
              byteEnd: String(origin + BigInt(to)),
            },
          },
        },
      },
    });
  }

  receive(0, 3);
  for (let start = 3; start < gapIndex * 2; start += 24_001) {
    receive(start, Math.min(start + 24_001, gapIndex * 2));
  }
  const gapOrdinal = records.length + 1;
  records.push({
    kind: "inline",
    record: {
      recordOrdinal: String(gapOrdinal),
      entry: {
        kind: "reader_gap",
        value: {
          ...source,
          reason: "capture_overflow",
          missingEventRange: {
            start: String(gapOrdinal),
            end: String(gapOrdinal + 1),
          },
          missingByteRanges: [
            {
              direction: "rx",
              start: String(origin + BigInt(gapIndex * 2)),
              end: String(origin + BigInt(gapIndex * 2 + 2)),
            },
          ],
        },
      },
    },
  });
  for (let start = gapIndex * 2 + 2; start < payload.length; start += 24_001) {
    receive(start, Math.min(start + 24_001, payload.length));
  }

  const total = records.length;
  const archivePages: Record<string, ReplayReadResult> = {};
  for (let first = 1; first <= total + 1; first++) {
    const batch = records.slice(first - 1, first);
    const next = first + batch.length;
    archivePages[`from:${first}`] = {
      records: batch,
      nextRecord: String(next),
      archiveTotalRecords: String(total),
      readerGeneration: "1",
      atEnd: next === total + 1,
    };
  }
  await seedWorkbenchFixture(page, {
    language: "en",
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
      archivePages,
    },
  });
  await page.goto("./#/");
  await expect(page.locator(".workbench")).toBeVisible();
  await page.evaluate(() => window.workbenchFixture.releaseHost());
  await page.getByRole("button", { name: "Activity", exact: true }).click();
  await page
    .getByRole("button", { name: "Locate fixture-attached-replay" })
    .click();
  const replay = page.getByRole("region", { name: "Replay", exact: true });
  const browse = replay.getByRole("button", { name: "Browse archive" });
  await browse.click();
  await expect(replay.getByRole("status")).toHaveText(`1–1 / ${total}`);
  await replay
    .getByRole("button", { name: "Replay field chart", exact: true })
    .click();

  const dialog = page.getByRole("dialog", { name: "Replay field chart" });
  const offset = dialog.getByRole("textbox", {
    name: "First frame byte offset",
  });
  const width = dialog.getByRole("textbox", { name: "Frame length (bytes)" });
  const analyze = dialog.getByRole("button", {
    name: "Scan frames",
    exact: true,
  });
  await width.fill("2");
  await pasteLines(offset, "1\n2");
  await expect(offset).toHaveValue("1 2");
  await expect(analyze).toBeDisabled();
  await offset.fill("100000000000000000001");
  await expect(offset).toHaveValue("100000000000000000001");
  await expect(offset).toHaveAccessibleDescription(/18446744073709551615/);
  await expect(analyze).toBeDisabled();
  await offset.fill(String(origin));
  await width.fill("10240");
  await expect(width).toHaveValue("10240");
  await expect(width).toHaveAccessibleDescription(/4096 bytes/);
  await expect(analyze).toBeDisabled();
  await width.fill("2");
  await holdCompositionEnter(page, width);
  await expect(
    dialog.getByRole("textbox", { name: "Field definition" }),
  ).toHaveCount(0);
  await width.press("Enter");
  await dialog.getByRole("textbox", { name: "Field definition" }).fill(
    JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "voltage",
          unit: "mV",
          kind: "integer",
          byteOffset: 0,
          width: 2,
          order: "big",
        },
      ],
    }),
  );
  await dialog.getByText("Field chart", { exact: true }).click();
  await dialog
    .getByRole("button", { name: "Plot fields", exact: true })
    .click();
  await dialog.getByText("Recording range", { exact: true }).click();
  const range = dialog
    .locator("details")
    .filter({
      has: page.getByRole("button", {
        name: "Plot recording range",
        exact: true,
      }),
    })
    .last();
  const countInput = range.getByRole("textbox", { name: /Frame count/ });
  const scan = range.getByRole("button", {
    name: "Plot recording range",
    exact: true,
  });
  await pasteLines(countInput, "1\n2");
  await expect(countInput).toHaveAttribute("aria-invalid", "true");
  await countInput.fill("10000001");
  await expect(countInput).toHaveValue("10000001");
  await expect(countInput).toHaveAccessibleDescription(/1 to 1,000,000/);
  await expect(scan).toBeDisabled();
  await countInput.fill(String(count));
  const archiveReads = () =>
    page.evaluate(
      () =>
        window.workbenchFixture.queryInputs.filter(
          ({ actionId, params }) =>
            actionId === "replay.read" && params.archive !== undefined,
        ).length,
    );
  const beforeScan = await archiveReads();
  await holdCompositionEnter(page, countInput);
  await expect(range.getByRole("status")).toBeEmpty();
  expect(await archiveReads()).toBe(beforeScan);
  await scan.click();
  await expect(range.getByRole("status")).toHaveText(
    "999,999 valid points / 1,000,000 positions",
    { timeout: 50_000 },
  );
  const missing = range.getByText("Missing frame slots in scanned range 1", {
    exact: true,
  });
  await expect(missing).toBeVisible();
  await expect(range.getByText(/Invalid readings/)).toHaveCount(0);
  const cursor = range.getByRole("slider", { name: "Frame cursor" });
  const plot = range.getByRole("img");
  await checkChartSelection(plot, () => expect(cursor).toHaveValue("0"));
  await expect(cursor).not.toHaveValue("0");
  await cursor.press("Home");
  await cursor.press("ArrowRight");
  const readout = range.locator("[aria-live]").filter({ hasText: /^Frame / });
  async function expectReading(expected: string | RegExp) {
    const reading = readout.locator("span").first();
    await expect(reading).toHaveText(expected);
    await expect(cursor).toHaveAttribute(
      "aria-valuetext",
      await reading.innerText(),
    );
  }
  await expect(readout).toHaveAttribute("aria-live", "off");
  await expectReading("Frame 2 · voltage · 1 mV");
  await expect(
    range.getByText(`Record 1–2 · Bytes [${origin + 2n}, ${origin + 4n})`),
  ).toBeVisible();

  const plotWindow = range.getByRole("spinbutton", { name: "Plot window" });
  await pasteLines(plotWindow, "1\n2");
  await expect(plotWindow).toHaveAttribute("aria-invalid", "true");
  await expect(cursor).toHaveValue("1");
  await plotWindow.fill("1.5");
  await expect(readout).toHaveAttribute("aria-live", "polite");
  await expect(cursor).toHaveValue("1");
  await plotWindow.press("Enter");
  await expect(plotWindow).toHaveValue("1");
  await expect(plotWindow).toBeFocused();

  const reads = await archiveReads();
  expect(reads).toBeGreaterThan(0);
  const frame = range.getByRole("textbox", { name: "Frame number" });
  const jump = range.getByRole("button", { name: "Jump", exact: true });
  for (const invalid of ["0", "1.5", "1e4", String(count + 1)]) {
    await frame.fill(invalid);
    await expect(jump).toBeDisabled();
    await frame.press("Enter");
    await expect(cursor).toHaveValue("1");
  }
  await frame.fill("4096");
  await frame.press("Enter");
  await expect(frame).toHaveValue("");
  await expect(cursor).toBeFocused();
  await expectReading("Frame 4,096 · voltage · 4,095 mV");
  await page.keyboard.press("ArrowRight");
  await expect(plotWindow).toHaveValue("2");
  await expectReading("Frame 4,097 · voltage · 4,096 mV");
  await page.keyboard.press("ArrowLeft");
  await expect(plotWindow).toHaveValue("1");
  await expect(cursor).toBeFocused();
  await expectReading("Frame 4,096 · voltage · 4,095 mV");

  await countInput.fill("128");
  await expect(countInput).toHaveAccessibleDescription(
    /Showing the last scan .*1,000,000/,
  );
  await expect(cursor).toHaveValue("4095");
  await countInput.fill("10000001");
  await countInput.press("Enter");
  await expect(scan).toBeDisabled();
  await expect(cursor).toHaveValue("4095");
  await countInput.fill(String(count));
  await expect(range.getByText(/Showing the last scan/)).toHaveCount(0);
  await range
    .getByRole("button", { name: "Jump to first gap · Frame 500,001" })
    .click();
  await expect(cursor).toBeFocused();
  await expect(cursor).toHaveValue(String(gapIndex));
  await expectReading("Frame 500,001 · voltage · Missing frame slot");
  await expect(range.getByText(/Record .*Bytes/)).toHaveCount(0);
  await expect(plot.locator("path[data-chart-gaps]")).toHaveCount(1);
  await range.screenshot({ path: info.outputPath("first-gap.png") });
  await cursor.press("ArrowLeft");
  await frame.fill(String(gapIndex + 1));
  await frame.press("Enter");
  await expectReading(/^Frame 500,001 · voltage · Missing frame slot/);
  await frame.fill(String(count));
  await jump.click();
  await expect(cursor).toBeFocused();
  await expectReading("Frame 1,000,000 · voltage · 16,959 mV");
  await expect(plot.locator("path[data-chart-gaps]")).toHaveCount(0);
  await expect(plot).toHaveAccessibleDescription(
    /voltage \(mV\).*Min 16,384 · Max 16,959.*999,425–1,000,000/,
  );
  const lastRecord = range.getByText(
    `Record ${total} · Bytes [${origin + BigInt(count * 2 - 2)}, ${origin + BigInt(count * 2)})`,
  );
  await expect(lastRecord).toBeVisible();
  await plotWindow.fill(String(Math.floor(gapIndex / 4096) + 1));
  await expect(range.getByRole("img").locator("polyline")).toHaveCount(2);
  await cursor.fill(String(gapIndex));
  await expectReading(/^Frame 500,001 · voltage · Missing frame slot/);
  await plotWindow.fill(String(Math.ceil(count / 4096)));
  await cursor.press("End");
  await expect(readout).toHaveAttribute("aria-live", "off");
  await expectReading("Frame 1,000,000 · voltage · 16,959 mV");
  await expect(missing).toBeVisible();
  await expect(lastRecord).toBeVisible();
  expect(await archiveReads()).toBe(reads);
  await range.screenshot({
    path: info.outputPath("million-recording-range.png"),
  });
  await page.setViewportSize({ width: 420, height: 640 });
  await frame.fill(String(count + 1));
  await expect(frame).toHaveAccessibleDescription(
    "Enter a frame from 1 to 1000000.",
  );
  expect(
    await range.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await range.screenshot({
    path: info.outputPath("million-recording-range-narrow.png"),
  });
  await auditAccessibility(page, info, "recording-range");
  expect(await page.evaluate(() => window.workbenchFixture.sentBytes)).toEqual(
    [],
  );
  await page.setViewportSize({ width: 900, height: 660 });

  await page.evaluate(() =>
    window.workbenchFixture.deniedReplayReads.push("range-replay"),
  );
  await expect(browse).toBeDisabled();
  await expect(dialog).toBeHidden();
  await expect(missing).toHaveCount(0);
  await expect(
    page.getByText("999,999 valid points / 1,000,000 positions"),
  ).toHaveCount(0);
});
