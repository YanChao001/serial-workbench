import { expect, it } from "vitest";
import type { StreamItem } from "@serial-workbench/contracts";
import { txItem } from "./test-fixtures";
import { alignWaveform, sessionMarkers } from "./uart-waveform-alignment";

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
it("interpolates signed capture ticks without rounding u64 anchors or extrapolating", () => {
  const result = alignWaveform(clock, pair);
  expect(result?.deltaNs).toBe("2");
  expect(result?.estimate("-6")).toBeUndefined();
  expect(result?.estimate("-5")).toBe(pair.nsA);
  expect(result?.estimate("0")).toBe("18446744073709551613");
  expect(result?.estimate("5")).toBe(pair.nsB);
  expect(result?.estimate("6")).toBeUndefined();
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
    { seq: "2", ns: "2", clockId: "clock", direction: "TX" },
    { seq: "3", ns: "3", clockId: "clock", direction: "RX" },
  ]);
  const recent = markers(Array.from({ length: 70 }, (_, i) => receive(i + 1)));
  expect(recent).toHaveLength(64);
  expect(recent[0]?.seq).toBe("7");
  expect(recent.at(-1)?.seq).toBe("70");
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
      { seq: "3", ns: "3", clockId: "clock", direction: "RX" },
    ]);
  }
});
