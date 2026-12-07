import { expect, it } from "vitest";
import type { RawEvent } from "@serial-workbench/contracts";
import { streamSourceKey } from "@/lib/stream-source";
import { createLiveChart, type LiveChartInput } from "./live-field-chart-model";

const identity = {
  hostId: "host",
  instanceEpoch: "1",
  sessionId: "actual-session",
  sessionEpoch: "3",
};
const origin = 9007199254740993n;
const input: LiveChartInput = {
  sourceKey: streamSourceKey(identity),
  configurationRevision: "1",
  clockId: "clock",
  anchor: String(origin),
  width: 4,
  fields: ["voltage", "current"],
  format: "json",
  definition: JSON.stringify({
    version: "1",
    byteLength: 4,
    fields: [
      { id: "voltage", kind: "integer", byteOffset: 0, width: 2, order: "big" },
      { id: "current", kind: "integer", byteOffset: 2, width: 2, order: "big" },
    ],
  }),
};

function event(eventSeq: string) {
  return {
    ...identity,
    eventSeq,
    configurationRevision: "1",
    time: {
      clockId: "clock",
      sourceMonoNs: eventSeq,
      receivedWallTime: "2026-12-01T00:00:00Z",
      precision: {
        source: "host_read" as const,
        resolutionNs: "1",
        syncMethod: "none" as const,
      },
    },
  };
}

function rx(eventSeq: string, offset: number, bytes: number[]): RawEvent {
  return {
    ...event(eventSeq),
    kind: "rx",
    payload: {
      bytesBase64: Buffer.from(bytes).toString("base64"),
      byteStart: String(origin + BigInt(offset)),
      byteEnd: String(origin + BigInt(offset + bytes.length)),
    },
  };
}

it("assembles split Raw frames and retains exact shared provenance across channels", () => {
  const chart = createLiveChart(input);
  expect(chart.push([rx("7", 0, [1, 2, 3])]).total).toBe(0);
  expect(chart.push([rx("8", 3, [4])]).total).toBe(1);
  expect(chart.preview({ version: 0 }).sample).toEqual({
    index: 0,
    values: [258, 772],
    byteStart: String(origin),
    byteEnd: String(origin + 4n),
    eventStart: "7",
    eventEnd: "9",
  });
});

it("keeps selected field order, signed 48-bit values and unsigned 24-bit values", () => {
  const chart = createLiveChart({
    ...input,
    width: 9,
    fields: ["counter", "signed"],
    definition: JSON.stringify({
      version: "1",
      byteLength: 9,
      fields: [
        {
          id: "signed",
          kind: "integer",
          byteOffset: 0,
          width: 6,
          order: "little",
          signed: true,
        },
        {
          id: "counter",
          kind: "integer",
          byteOffset: 6,
          width: 3,
          order: "big",
        },
      ],
    }),
  });
  chart.push([rx("7", 0, [0, 0, 0, 0, 0, 128, 255, 255, 255])]);
  expect(chart.preview({ version: 0 }).sample?.values).toEqual([
    2 ** 24 - 1,
    -(2 ** 47),
  ]);
});

it("retains calibration and suppresses readings for invalid checksums", () => {
  const chart = createLiveChart({
    ...input,
    width: 2,
    fields: ["scaled"],
    definition: JSON.stringify({
      version: "1",
      byteLength: 2,
      fields: [
        {
          id: "scaled",
          kind: "integer",
          byteOffset: 0,
          width: 1,
          order: "big",
          scale: "0.5",
        },
        {
          id: "check",
          kind: "checksum",
          byteOffset: 1,
          algorithm: "sum",
          coverageStart: 0,
          coverageEnd: 1,
          order: "big",
        },
      ],
    }),
  });
  chart.push([rx("7", 0, [6, 6, 8, 7])]);
  expect(chart.preview({ version: 0, cursor: 0 }).sample?.values).toEqual([3]);
  expect(chart.preview({ version: 1, cursor: 1 }).sample?.values).toEqual([
    NaN,
  ]);
});

it("keeps trace corners and exact cursor values when a segment has collinear points", () => {
  const chart = createLiveChart(input);
  chart.push([rx("7", 0, [0, 1, 0, 2, 0, 2, 0, 2, 0, 3, 0, 2, 0, 2, 0, 2])]);
  const snapshot = chart.preview({ version: 0, cursor: 1 });
  expect(snapshot.traces.map(({ path }) => path.match(/L/g)?.length)).toEqual([
    2, 1,
  ]);
  expect(snapshot.sample?.values).toEqual([2, 2]);
  expect(snapshot.sample?.byteStart).toBe(String(origin + 4n));
});

it("breaks the trace across known lost bytes and retires upon configuration change", () => {
  const chart = createLiveChart(input);
  chart.push([rx("7", 0, [0, 1, 0, 2])]);
  const gap: RawEvent = {
    ...event("8"),
    kind: "gap",
    payload: {
      knownExtent: true,
      reason: "purge",
      direction: "rx",
      missingByteRange: {
        direction: "rx",
        start: String(origin + 4n),
        end: String(origin + 8n),
      },
    },
  };
  chart.push([gap, rx("9", 8, [0, 3, 0, 4])]);
  const snapshot = chart.preview({ version: 1 });
  expect(snapshot.traces.map(({ path }) => path.match(/M/g)?.length)).toEqual([
    2, 2,
  ]);
  expect(snapshot.sample?.values).toEqual([3, 4]);
  expect(snapshot.sample?.byteStart).toBe(String(origin + 8n));
  expect(
    chart.push([{ ...rx("10", 12, [0, 5, 0, 6]), configurationRevision: "2" }]),
  ).toEqual({
    total: 2,
    stopped: true,
  });
  expect(chart.push([rx("10", 12, [0, 5, 0, 6])]).total).toBe(2);
});
