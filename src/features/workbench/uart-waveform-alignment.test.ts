import { expect, it } from "vitest";
import type { StreamItem } from "@serial-workbench/contracts";
import { txItem } from "./test-fixtures";
import {
  alignWaveform,
  matchingMarkers,
  sessionMarkers,
} from "./uart-waveform-alignment";
import { parseAlignment } from "./uart-waveform-record";

const clock = {
  startTick: "-10",
  endTick: "20",
  tickFs: "1000000",
  tickDivisor: "3",
  channels: ["RX"],
};
const pair = {
  clockId: "host",
  tickA: "-5",
  tickB: "5",
  nsA: "18446744073709551610",
  nsB: "18446744073709551615",
};
it("restores a two-point alignment and rejects inconsistent records before applying them", () => {
  const { channels, ...timing } = clock;
  const waveform = {
    ...timing,
    format: "vcd" as const,
    rx: channels[0],
    sha256: "b".repeat(64),
    uart: {
      baud: "9600",
      dataBits: 8,
      parity: "none",
      stopBits: "1",
      inverted: false,
    },
  };
  const record = {
    schemaVersion: 1,
    mode: "manual",
    waveform,
    clockId: pair.clockId,
    anchors: [
      { tick: pair.tickA, sourceMonoNs: pair.nsA },
      { tick: pair.tickB, sourceMonoNs: pair.nsB },
    ],
    durationDeltaNs: "2",
  };
  const read = (changes: Record<string, unknown>) =>
    parseAlignment({ ...record, ...changes }, waveform, clock);
  expect(read({})).toEqual({
    mode: "manual",
    markers: { ...pair, tickC: "", nsC: "" },
  });
  for (const change of [
    { schemaVersion: 2 },
    { mode: "session" },
    { session: {} },
    { anchors: [...record.anchors].reverse() },
    { durationDeltaNs: "3" },
    {
      check: {
        tick: "0",
        sourceMonoNs: "18446744073709551613",
        estimatedNs: "18446744073709551613",
        residualNs: "+1",
      },
    },
    { check: { tick: "0", sourceMonoNs: 123 } },
  ])
    expect(() => read(change)).toThrow("workbench.uart.invalidAlignment");
  for (const change of [
    { rx: "TX" },
    { tickDivisor: "1" },
    { uart: { ...waveform.uart, inverted: true } },
  ])
    expect(() => read({ waveform: { ...waveform, ...change } })).toThrow(
      "workbench.uart.alignmentMismatch",
    );
});

it("interpolates signed capture ticks without rounding u64 anchors or extrapolating", () => {
  const result = alignWaveform(clock, pair);
  expect(result?.deltaNs).toBe("2");
  expect(result?.estimate("-6")).toBeUndefined();
  expect(result?.estimate("-5")).toBe(pair.nsA);
  expect(result?.estimate("0")).toBe("18446744073709551613");
  expect(result?.estimate("5")).toBe(pair.nsB);
  expect(result?.estimate("6")).toBeUndefined();
});
it("locates serial times inside both anchors with signed ticks and exact u64 precision", () => {
  const aligned = alignWaveform(clock, pair);
  expect(aligned?.tickAt(pair.nsA)).toBe(-5n);
  expect(aligned?.tickAt("18446744073709551613")).toBe(1n);
  expect(aligned?.tickAt(pair.nsB)).toBe(5n);
  const coarse = alignWaveform(clock, { ...pair, nsA: "10", nsB: "30" });
  expect(coarse?.tickAt("11")).toBe(-4n);
  expect(coarse?.tickAt("20")).toBe(0n);
  for (const value of ["9", "31", "02", "NaN", "18446744073709551616"])
    expect(coarse?.tickAt(value)).toBeUndefined();
});
it("checks an independent point against the rounded estimate without moving either anchor", () => {
  const result = alignWaveform(clock, pair);
  expect(result?.check("0", "18446744073709551614")).toBe("+1");
  expect(result?.check("0", "18446744073709551613")).toBe("0");
  expect(result?.check("0", "18446744073709551611")).toBe("-2");
  expect(result?.check("-4", "18446744073709551611")).toBe("0");
  expect(result?.estimate(pair.tickA)).toBe(pair.nsA);
  expect(result?.estimate(pair.tickB)).toBe(pair.nsB);
  expect(result?.estimate("0")).toBe("18446744073709551613");
  expect(result?.deltaNs).toBe("2");
});

it("requires a complete check point strictly inside both marker intervals", () => {
  const result = alignWaveform(clock, { ...pair, nsA: "10", nsB: "20" });
  if (!result) throw new Error("Expected a valid alignment");
  const { check } = result;
  expect(check("", "")).toBeUndefined();
  expect(check("0", "")).toBeUndefined();
  expect(check("", "15")).toBeUndefined();
  for (const tick of ["-6", "-5", "5", "6", "0.1", " 0", "0".repeat(37)]) {
    expect(check(tick, "15")).toBeNull();
  }
  for (const ns of ["9", "10", "20", "21", "015", "-1", "15.0", "1e1"]) {
    expect(check("0", ns)).toBeNull();
  }
  expect(check("-4", "11")).toBe("0");
  expect(check("4", "19")).toBe("0");
});

it("preserves adjacent ticks and signed differences above the safe integer range", () => {
  const tickA = "9007199254740992";
  const tickB = "9007199254740994";
  const result = alignWaveform(
    { ...clock, startTick: tickA, endTick: tickB },
    { ...pair, tickA, tickB, nsA: "0" },
  );
  expect(result?.check("9007199254740993", "1")).toBe("-9223372036854775807");
  expect(result?.check("9007199254740993", "18446744073709551614")).toBe(
    "+9223372036854775806",
  );
});

it("distinguishes incomplete markers from invalid capture or clock ranges", () => {
  expect(alignWaveform(clock, { ...pair, clockId: " " })).toBeUndefined();
  for (const changes of [
    { tickA: "-11" },
    { tickB: "21" },
    { tickB: "-5" },
    { tickA: "6" },
    { tickA: "1.0" },
    { nsA: "-1" },
    { nsB: pair.nsA },
    { nsB: "18446744073709551616" },
  ]) {
    expect(alignWaveform(clock, { ...pair, ...changes })).toBeNull();
  }
});

const target = {
  kind: "session",
  id: "session",
  hostId: "host",
  sessionId: "session",
  sessionEpoch: "1",
};

function markers(items: StreamItem[]) {
  return sessionMarkers({ target, instanceEpoch: "1", items });
}

function receive(seq: number) {
  const { event } = txItem("tx");
  if (!event) throw new Error("Missing test event");
  return {
    kind: "source",
    event: {
      ...event,
      kind: "rx",
      eventSeq: String(seq),
      time: { ...event.time, sourceMonoNs: String(seq) },
      payload: {
        byteStart: String(seq - 1),
        byteEnd: String(seq),
        bytesBase64: "AA==",
      },
    },
  } as const;
}

it("keeps the latest 64 event markers in source order and ignores transmit intents", () => {
  expect(markers([txItem("tx_intent"), txItem("tx"), receive(3)])).toEqual([
    {
      seq: "2",
      ns: "2",
      clockId: "clock",
      direction: "TX",
      preview: "48 65 6C 6C 6F",
    },
    { seq: "3", ns: "3", clockId: "clock", direction: "RX", preview: "00" },
  ]);
  const recent = markers(Array.from({ length: 70 }, (_, i) => receive(i + 1)));
  expect(recent).toHaveLength(64);
  expect(recent[0]?.seq).toBe("7");
  expect(recent.at(-1)?.seq).toBe("70");
});

it("picks only retained RX blocks of the latest rule match in the frozen session", () => {
  const items = [receive(1), receive(2), receive(3), receive(4)];
  const source = {
    eventStart: "2",
    eventEnd: "4",
    byteStart: "1",
    byteEnd: "3",
  };
  const capture = (stream: StreamItem[], match = source) =>
    sessionMarkers({
      target,
      instanceEpoch: "1",
      items: stream,
      readMatch: () => match,
    });
  const points = capture(items);
  const selected = matchingMarkers(points, "matched", "00");
  expect(selected?.map((p) => p.seq)).toEqual(["2", "3"]);
  expect(matchingMarkers(points, "matched", "FF")).toEqual([]);
  expect(matchingMarkers(points, "RX", "00")).toHaveLength(4);
  expect(capture(items.slice(2)).some((p) => p.matched)).toBe(false);
  expect(
    capture(items, { ...source, byteEnd: "4" }).some((p) => p.matched),
  ).toBe(false);
  expect(capture([receive(2), receive(4)]).some((p) => p.matched)).toBe(false);
  expect(
    capture(Array.from({ length: 66 }, (_, i) => receive(i + 1))).some(
      (p) => p.matched,
    ),
  ).toBe(false);
  expect(
    sessionMarkers({
      target,
      instanceEpoch: "2",
      items,
      readMatch: () => source,
    }),
  ).toEqual([]);
});

it("centers the retained match and fills the available side without splitting it", () => {
  const items = Array.from({ length: 200 }, (_, i) => receive(i + 1));
  function capture(first: number, last: number, stream: StreamItem[] = items) {
    return sessionMarkers(
      {
        target,
        instanceEpoch: "1",
        items: stream,
        readMatch: () => ({
          eventStart: String(first),
          eventEnd: String(last + 1),
          byteStart: String(first - 1),
          byteEnd: String(last),
        }),
      },
      "match",
    );
  }
  const centered = capture(80, 81);
  expect(centered).toHaveLength(64);
  expect(centered[0]?.seq).toBe("49");
  expect(centered.at(-1)?.seq).toBe("112");
  expect(centered.filter((p) => p.matched).map((p) => p.seq)).toEqual([
    "80",
    "81",
  ]);
  expect(capture(1, 1).at(-1)?.seq).toBe("64");
  expect(capture(200, 200)[0]?.seq).toBe("137");
  expect(capture(30, 93).filter((p) => p.matched)).toHaveLength(64);
  expect(capture(30, 94)).toEqual([]);
  expect(capture(1, 2, items.slice(1))).toEqual([]);
  expect(
    capture(
      1,
      2,
      items.filter((item) => item.event.eventSeq !== "150"),
    ),
  ).toEqual([]);
  expect(
    sessionMarkers({ target, instanceEpoch: "1", items }, "match"),
  ).toEqual([]);
});

it("reattaches exported points still in the continuous segment beyond the latest 64 events", () => {
  const { channels, ...timing } = clock;
  const waveform = {
    ...timing,
    format: "vcd" as const,
    rx: channels[0],
    sha256: "a".repeat(64),
    uart: {
      baud: "9600",
      dataBits: 8,
      parity: "none",
      stopBits: "1",
      inverted: false,
    },
  };
  const record = {
    schemaVersion: 1,
    mode: "session",
    waveform,
    clockId: "clock",
    session: { ...target, instanceEpoch: "1" },
    anchors: [
      { tick: "-5", eventSeq: "5", sourceMonoNs: "5", direction: "RX" },
      { tick: "5", eventSeq: "10", sourceMonoNs: "10", direction: "RX" },
    ],
    check: {
      tick: "0",
      eventSeq: "8",
      sourceMonoNs: "8",
      direction: "RX",
      estimatedNs: "8",
      residualNs: "0",
    },
    durationDeltaNs: "2",
  };
  const source = {
    target,
    instanceEpoch: "1",
    items: Array.from({ length: 130 }, (_, i) => receive(i + 1)),
  };
  expect(parseAlignment(record, waveform, clock, source)).toMatchObject({
    mode: "session",
    selected: { nsA: "5", nsB: "10", nsC: "8" },
    snapshot: expect.arrayContaining([expect.objectContaining({ seq: "8" })]),
  });
  for (const skipped of [5, 8, 10, 110]) {
    const items = source.items.filter(
      (item) => item.event.eventSeq !== String(skipped),
    );
    expect(
      parseAlignment(record, waveform, clock, { ...source, items }).mode,
    ).toBe("detached");
  }
  expect(
    parseAlignment(
      { ...record, check: { ...record.check, direction: "TX" } },
      waveform,
      clock,
      source,
    ).mode,
  ).toBe("detached");
});

it("matches complete leading bytes in either direction without keeping the rest of a frame", () => {
  const rx = receive(3);
  const bytes = Buffer.from("48656c6c6f00ff0102030405aabb", "hex");
  const points = markers([
    txItem("tx"),
    {
      ...rx,
      event: {
        ...rx.event,
        payload: {
          byteStart: "0",
          byteEnd: String(bytes.length),
          bytesBase64: bytes.toString("base64"),
        },
      },
    },
  ]);
  expect(points[1]?.preview).toBe("48 65 6C 6C 6F 00 FF 01 02 03 04 05 …");
  expect(matchingMarkers(points, "both", "4865 6C")).toEqual(points);
  expect(matchingMarkers(points, "RX", "48 65 6c")).toEqual([points[1]]);
  expect(matchingMarkers(points, "TX", "")).toEqual([points[0]]);
  expect(matchingMarkers(points, "both", "65 6C")).toEqual([]);
  expect(matchingMarkers(points, "both", "48656c6c6f00ff0102030405")).toEqual([
    points[1],
  ]);
  for (const invalid of ["48656c6c6f00ff0102030405aa", "4", "g0", "4 8"])
    expect(matchingMarkers(points, "both", invalid)).toBeNull();
  for (const outcome of ["unknown", "partial", "rejected"] as const)
    expect(markers([txItem("tx", "0", outcome)])).toEqual([]);
});

it("stops at a gap, changed identity, changed clock or monotonic rollback", () => {
  const { event } = receive(2);
  const boundaries: StreamItem[] = [
    {
      kind: "reader_gap",
      gap: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        reason: "reader_overflow",
        missingEventRange: { start: "2", end: "3" },
      },
    },
    ...[
      { hostId: "other" },
      { instanceEpoch: "2" },
      { sessionId: "other" },
      { sessionEpoch: "2" },
      { time: { ...event.time, clockId: "other" } },
      { time: { ...event.time, sourceMonoNs: "4" } },
    ].map((change) => ({
      kind: "source" as const,
      event: { ...event, ...change },
    })),
  ];
  for (const boundary of boundaries) {
    expect(markers([receive(1), boundary, receive(3)])).toEqual([
      { seq: "3", ns: "3", clockId: "clock", direction: "RX", preview: "00" },
    ]);
  }
});
