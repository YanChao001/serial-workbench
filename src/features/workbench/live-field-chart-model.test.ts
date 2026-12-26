import { expect, it } from "vitest";
import type { RawEvent } from "@serial-workbench/contracts";
import { streamSourceKey } from "@/lib/stream-source";
import {
  createLiveChart,
  liveChartWindow,
  type LiveChartInput,
} from "./live-field-chart-model";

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

const alarm = { field: "voltage", high: 10, hysteresis: 2, consecutive: 2 };
const voltages = (...values: number[]) =>
  values.flatMap((value) => [0, value, 0, 0]);

it("keeps original low alarm values and counts consecutive recovery samples", () => {
  const chart = createLiveChart({
    ...input,
    alarm: { field: "voltage", low: 10, hysteresis: 2, consecutive: 2 },
  });
  const result = chart.push([rx("8", 0, voltages(10, 9, 12, 11, 13, 12))], 7n);
  expect(result.alarm).toMatchObject({
    active: false,
    total: 2,
    events: [
      { active: false, value: 12, index: 5 },
      { active: true, value: 9, index: 1 },
    ],
  });
});

it.each([
  { limit: { high: 0.3 }, trigger: 3, recovery: 2 },
  { limit: { low: 0.7 }, trigger: 7, recovery: 8 },
  { limit: { low: -0.3 }, trigger: -3, recovery: -2 },
])(
  "clears a scaled integer alarm exactly at the decimal recovery boundary for $limit",
  ({ limit, trigger, recovery }) => {
    const chart = createLiveChart({
      ...input,
      width: 1,
      fields: ["voltage"],
      definition: JSON.stringify({
        version: "1",
        byteLength: 1,
        fields: [
          {
            id: "voltage",
            kind: "integer",
            byteOffset: 0,
            width: 1,
            order: "big",
            signed: true,
            scale: "0.1",
          },
        ],
      }),
      alarm: { field: "voltage", ...limit, hysteresis: 0.1, consecutive: 2 },
    });
    const first = rx("8", 0, [trigger, trigger, recovery]);
    expect(chart.push([first], 7n).alarm).toMatchObject({
      active: true,
      total: 1,
    });
    expect(chart.push([rx("9", 3, [recovery])], 7n).alarm).toMatchObject({
      active: false,
      total: 2,
      events: [
        { active: false, value: recovery / 10, index: 3 },
        { active: true, value: trigger / 10, index: 1 },
      ],
    });
  },
);

it("does not clear a low alarm at equality with zero hysteresis", () => {
  const chart = createLiveChart({
    ...input,
    alarm: { field: "voltage", low: 10, hysteresis: 0, consecutive: 1 },
  });
  expect(
    chart.push([rx("8", 0, voltages(10, 10, 10))], 7n).alarm,
  ).toMatchObject({ active: true, total: 1 });
  expect(chart.push([rx("9", 12, voltages(11))], 7n).alarm).toMatchObject({
    active: false,
    total: 2,
  });
});

it("arms after the historical cursor and attributes a split crossing to its exact Raw interval", () => {
  const chart = createLiveChart({ ...input, alarm });
  // 帧首位于历史事件 7，即使末字节随后抵达，也不能用于报警。
  const history = rx("7", 0, [...voltages(12, 12), 0, 11, 0]);
  expect(chart.push([history], 7n).alarm).toBeUndefined();
  const first = rx("8", 11, [0, ...voltages(10), 0, 13]);
  expect(chart.push([first], 7n).alarm).toBeUndefined();
  const raised = chart.push([rx("9", 18, [0, 0])], 7n).alarm;
  expect(raised).toMatchObject({
    active: true,
    total: 1,
    events: [
      {
        active: true,
        value: 13,
        index: 4,
        byteStart: String(origin + 16n),
        byteEnd: String(origin + 20n),
        eventStart: "8",
        eventEnd: "10",
        source: event("9"),
      },
    ],
  });
  expect(raised?.events[0]?.source).toEqual(event("9"));
  // 落在滞回区间内的点打断连续恢复。
  expect(
    chart.push([rx("10", 20, voltages(12, 8, 9, 8))], 7n).alarm,
  ).toBeUndefined();
  const cleared = chart.push([rx("11", 36, voltages(8))], 7n).alarm;
  expect(cleared).toMatchObject({
    active: false,
    total: 2,
    events: [
      { active: false, value: 8, index: 9, source: event("11") },
      { active: true, index: 4 },
    ],
  });
});

it("starts fresh streaks after gaps without silently clearing a raised alarm", () => {
  const chart = createLiveChart({ ...input, alarm });
  expect(chart.push([rx("7", 0, voltages(12))], 6n).alarm).toBeUndefined();
  // 先跳过事件但字节连续，再跳过字节但事件连续。
  expect(chart.push([rx("9", 4, voltages(11))], 6n).alarm).toBeUndefined();
  expect(chart.push([rx("10", 8, voltages(10, 7))], 6n).alarm).toMatchObject({
    active: true,
    total: 1,
  });
  expect(chart.push([rx("11", 20, voltages(7))], 6n).alarm).toBeUndefined();
  expect(chart.push([rx("12", 24, voltages(7))], 6n).alarm).toMatchObject({
    active: false,
    total: 2,
  });
});

it("keeps the newest 32 transitions in order even when they occur within one batch", () => {
  const chart = createLiveChart({
    ...input,
    alarm: { ...alarm, field: "current", consecutive: 1, hysteresis: 0 },
  });
  // 零滞回时恰好等于上限仍不能解除报警。
  const bytes = Array.from({ length: 20 }, () => [
    0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 9,
  ]).flat();
  const state = chart.push([rx("7", 0, bytes)], 6n).alarm;
  expect(state).toMatchObject({ total: 40, active: false });
  expect(state?.events).toHaveLength(32);
  expect(state?.events[0]).toMatchObject({ active: false, index: 59 });
  expect(state?.events.at(-1)).toMatchObject({ active: true, index: 12 });
});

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

const scaledInput: LiveChartInput = {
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
};

it("retains calibration and suppresses readings for invalid checksums", () => {
  const chart = createLiveChart(scaledInput);
  chart.push([rx("7", 0, [6, 6, 8, 7])]);
  expect(chart.preview({ version: 0, cursor: 0 }).sample?.values).toEqual([3]);
  const invalid = chart.preview({ version: 1, cursor: 1 });
  expect(invalid.sample?.values).toEqual([NaN]);
  expect(invalid.missingFrameSlots).toBe(0n);
  expect(invalid).toMatchObject({ checksumFailures: 1, decodeFailures: 0 });
  expect(invalid.traces[0]).toMatchObject({ validCount: 1, selectedCount: 1 });
});

it("compares calibrated values and resets debounce when a checksum fails", () => {
  const chart = createLiveChart({
    ...scaledInput,
    alarm: { ...alarm, field: "scaled" },
  });
  const frames = rx("7", 0, [20, 20, 24, 23, 22, 22]);
  expect(chart.push([frames], 6n).alarm).toBeUndefined();
  expect(chart.push([rx("8", 6, [20, 20])], 6n).alarm).toMatchObject({
    active: true,
    events: [{ index: 3, value: 10 }],
  });
});

it("counts a decode failure once across channels and only while visible", () => {
  const chart = createLiveChart({
    ...input,
    width: 8,
    definition: JSON.stringify({
      version: "1",
      byteLength: 8,
      fields: [
        { id: "voltage", kind: "float", byteOffset: 0, width: 4, order: "big" },
        { id: "current", kind: "float", byteOffset: 4, width: 4, order: "big" },
      ],
    }),
  });
  chart.push([
    rx("7", 0, [0x7f, 0xc0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  ]);
  const failed = chart.preview({ version: 0, cursor: 0 });
  expect(failed).toMatchObject({
    decodeFailures: 1,
    checksumFailures: 0,
    missingFrameSlots: 0n,
  });
  expect(failed.sample?.values).toEqual([NaN, NaN]);
  expect(failed.traces.map((trace) => trace.validCount)).toEqual([1, 1]);
  chart.push([rx("8", 16, Array<number>((liveChartWindow - 1) * 8).fill(0))]);
  const tail = chart.preview({ version: 1 });
  expect(tail).toMatchObject({
    start: 1,
    decodeFailures: 0,
    checksumFailures: 0,
  });
  expect(chart.preview({ version: 2, start: 0 }).decodeFailures).toBe(1);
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

it("separates LTTB thinning from a missing frame and counts only slots inside the visible window", () => {
  const chart = createLiveChart(input);
  const block = (frames: number) => Array<number>(frames * input.width).fill(0);
  const before = 320 * input.width;
  const after = before + input.width;
  const gap: RawEvent = {
    ...event("8"),
    kind: "gap",
    payload: {
      reason: "purge",
      knownExtent: true,
      direction: "rx",
      missingByteRange: {
        direction: "rx",
        start: String(origin + BigInt(before)),
        end: String(origin + BigInt(after)),
      },
    },
  };
  chart.push([rx("7", 0, block(320)), gap, rx("9", after, block(321))]);
  const first = chart.preview({ version: 0, cursor: 320 });
  expect(first.missingFrameSlots).toBe(1n);
  expect(first.gaps).toEqual({ firstAfter: 320, path: "M320 4v88" });
  expect(first.sample?.byteStart).toBe(String(origin + BigInt(after)));
  for (const trace of first.traces) {
    expect(trace).toMatchObject({ validCount: 641, selectedCount: 640 });
    expect(trace.path.match(/M/g)).toHaveLength(2);
  }
  chart.push([
    rx("10", after + 321 * input.width, block(liveChartWindow - 321)),
  ]);
  const tail = chart.preview({ version: 1 });
  expect(tail.start).toBe(320);
  expect(tail.missingFrameSlots).toBe(0n);
  expect(tail.gaps).toBeUndefined();
  expect(chart.preview({ version: 2, start: 0 }).missingFrameSlots).toBe(1n);
});

it("counts an interrupted frame and an unaligned restart by fixed frame position", () => {
  const chart = createLiveChart(input);
  chart.push([
    rx("7", 0, [0, 1, 0, 2, 9, 9]),
    rx("8", 9, [9, 9, 9, 0, 3, 0, 4]),
  ]);
  const view = chart.preview({ version: 0 });
  expect(view.sample?.byteStart).toBe(String(origin + 12n));
  expect(view.missingFrameSlots).toBe(2n);
  expect(view.gaps).toEqual({ firstAfter: 1, path: "M320 4v88" });
  expect(view.traces[0]).toMatchObject({ validCount: 2, selectedCount: 2 });
});

it("marks byte gaps at their shared position without shifting the cursor", () => {
  const chart = createLiveChart(input);
  const frame = [0, 1, 0, 2];
  chart.push([rx("7", 0, frame), rx("8", 8, frame), rx("9", 20, frame)]);
  const view = chart.preview({ version: 0, cursor: 1 });
  expect(view.missingFrameSlots).toBe(3n);
  expect(view.gaps).toEqual({ firstAfter: 1, path: "M168 4v88M472 4v88" });
  expect(view.traces[0]?.markers?.match(/M/g)).toHaveLength(3);
  expect(view.sample?.byteStart).toBe(String(origin + 8n));
  expect(chart.preview({ version: 1, cursor: 2 }).gaps).toBe(view.gaps);
});

it("keeps singleton segments above the LTTB target without claiming frame loss", () => {
  const chart = createLiveChart(input);
  // 序号跳变切断线段，字节仍连续，不能据此推断丢失了固定帧位。
  chart.push(
    Array.from({ length: 641 }, (_, index) =>
      rx(String(7 + index * 2), index * input.width, [0, 1, 0, 2]),
    ),
  );
  const view = chart.preview({ version: 0 });
  expect(view.missingFrameSlots).toBe(0n);
  expect(view.gaps).toBeUndefined();
  expect(view.traces[0]).toMatchObject({ validCount: 641, selectedCount: 641 });
  expect(view.traces[0]?.path.match(/M/g)).toHaveLength(641);
  expect(view.traces[0]?.markers).toBeUndefined();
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
