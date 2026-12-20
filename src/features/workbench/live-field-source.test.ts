import type { StreamItem, Target } from "@serial-workbench/contracts";
import { expect, test } from "vitest";
import { selectRetainedRx } from "./stream-chart-selection";
import { streamSourceKey } from "@/lib/stream-source";
import {
  beginLiveFieldSource,
  selectRetainedLiveFrame,
} from "./live-field-source";

const target: Target = {
  hostId: "host",
  kind: "session",
  id: "session",
  sessionId: "session",
  sessionEpoch: "3",
};
const origin = 9007199254740993n;
const byte = (offset: number) => String(origin + BigInt(offset));

function rx(
  seq: number,
  offset: number,
  data: number[],
  configurationRevision = "4",
): Extract<StreamItem, { kind: "source" }> {
  return {
    kind: "source",
    event: {
      hostId: target.hostId,
      sessionId: target.id,
      instanceEpoch: "2",
      sessionEpoch: "3",
      configurationRevision,
      eventSeq: String(seq),
      kind: "rx",
      time: {
        sourceMonoNs: String(seq * 1000),
        clockId: "test-clock",
        receivedWallTime: "2026-11-24T00:00:00Z",
        precision: {
          source: "host_read",
          resolutionNs: "1000",
          syncMethod: "none",
        },
      },
      payload: {
        byteStart: byte(offset),
        byteEnd: byte(offset + data.length),
        bytesBase64: btoa(String.fromCharCode(...data)),
      },
    },
  };
}

const start = rx(10, 0, [255, 0, 1, 1, 0]);
const anchor = {
  hex: "00 01 01",
  byteStart: byte(1),
  byteEnd: byte(4),
  eventStart: "10",
  eventEnd: "11",
};

test("a receipt without a clock or revision still needs the exact retained RX span", () => {
  const key = streamSourceKey(start.event);
  const frame = { ...anchor, eventEnd: "12", byteEnd: byte(6) };
  const second = rx(11, 5, [2, 3]);
  const items = [start, second];
  expect(selectRetainedRx(items, key, frame)?.hex).toBe("00 01 01 00 02");
  for (const other of [{ instanceEpoch: "3" }, { sessionEpoch: "4" }]) {
    const stale = streamSourceKey({ ...start.event, ...other });
    expect(selectRetainedRx(items, stale, frame)).toBeUndefined();
  }
  expect(
    selectRetainedRx(items, key, { ...frame, eventEnd: "13" }),
  ).toBeUndefined();
  for (const discontinuity of [
    rx(11, 4, [1, 2]),
    rx(11, 5, [2, 3], "5"),
    rx(12, 5, [2, 3]),
  ]) {
    expect(
      selectRetainedRx([start, discontinuity], key, frame),
    ).toBeUndefined();
  }
});

test("a live chart frame resolves only within its retained source, revision and clock", () => {
  const second = rx(11, 5, [2, 2]);
  const source = {
    key: streamSourceKey(start.event),
    revision: start.event.configurationRevision,
    clock: start.event.time.clockId,
  };
  const frame = {
    eventStart: "10",
    eventEnd: "12",
    byteStart: byte(4),
    byteEnd: byte(7),
  };
  const gap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: target.hostId,
      instanceEpoch: start.event.instanceEpoch,
      sessionId: target.id,
      sessionEpoch: "3",
      reason: "reader_overflow",
      missingEventRange: { start: "11", end: "12" },
    },
  };
  const selection = selectRetainedLiveFrame([start, second], source, frame);
  expect(selection).toMatchObject({
    hex: "00 02 02",
    range: {
      start: { offset: origin + 4n },
      end: { offset: origin + 7n },
    },
  });
  expect(selectRetainedLiveFrame([second], source, frame)).toBeUndefined();
  expect(
    selectRetainedLiveFrame([start, gap, second], source, frame),
  ).toBeUndefined();
  expect(
    selectRetainedLiveFrame(
      [start, second],
      { ...source, revision: "5" },
      frame,
    ),
  ).toBeUndefined();
  expect(
    selectRetainedLiveFrame(
      [start, second],
      { ...source, clock: "other" },
      frame,
    ),
  ).toBeUndefined();
});

test("live fields continue a verified anchor in the same RX event and across the next one", () => {
  const live = beginLiveFieldSource([start], target, anchor);
  expect(live).toBeDefined();
  expect(live?.update([start])).toEqual({
    kind: "frame",
    frame: anchor,
    pending: 1,
  });
  const second = rx(11, 5, [2, 2]);
  const updated = live?.update([second]);
  expect(updated).toEqual({
    kind: "frame",
    frame: {
      hex: "00 02 02",
      byteStart: byte(4),
      byteEnd: byte(7),
      eventStart: "10",
      eventEnd: "12",
    },
    pending: 0,
  });
  expect(live?.update([second])).toBe(updated);
  if (updated?.kind !== "frame") throw new Error("Expected a complete frame");
  const selection = live?.selection([start, second], updated.frame);
  expect(selection).toMatchObject({
    hex: "00 02 02",
    range: {
      start: { offset: origin + 4n },
      end: { offset: origin + 7n },
    },
  });
  expect(live?.selection([second], updated.frame)).toBeUndefined();
});

test("a burst retains the last complete frame and leaves an incomplete tail pending", () => {
  const live = beginLiveFieldSource([start], target, anchor);
  const burst = rx(11, 5, [
    2,
    2,
    ...Array(129).fill([0, 3, 3]).flat(),
    0,
    4,
    4,
    1,
  ]);
  expect(live?.update([start, burst])).toEqual({
    kind: "frame",
    frame: {
      hex: "00 04 04",
      byteStart: byte(394),
      byteEnd: byte(397),
      eventStart: "11",
      eventEnd: "12",
    },
    pending: 1,
  });
});

test("live fields reject a mismatched anchor and permanently clear on gaps or configuration changes", () => {
  expect(
    beginLiveFieldSource([start], target, { ...anchor, hex: "00 09 09" }),
  ).toBeUndefined();
  const gap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "2",
      sessionId: "session",
      sessionEpoch: "3",
      reason: "reader_overflow",
      missingEventRange: { start: "11", end: "12" },
    },
  };
  const live = beginLiveFieldSource([start], target, anchor);
  expect(live?.update([start, gap])).toEqual({ kind: "source_changed" });
  expect(live?.update([start, rx(11, 5, [2, 2])])).toEqual({
    kind: "source_changed",
  });

  const changed = beginLiveFieldSource([start], target, anchor);
  expect(changed?.update([rx(11, 5, [2, 2], "5")])).toEqual({
    kind: "source_changed",
  });

  const missing = beginLiveFieldSource([start], target, anchor);
  expect(missing?.update([rx(12, 5, [2, 2])])).toEqual({
    kind: "source_changed",
  });
});

test("marked live frames pass over noise, escaped headers and escaped footers", () => {
  const anchor = {
    hex: "AA 01 CC",
    byteStart: byte(0),
    byteEnd: byte(3),
    eventStart: "10",
    eventEnd: "11",
  };
  const start = rx(10, 0, [0xaa, 1, 0xcc]);
  const live = beginLiveFieldSource([start], target, anchor, {
    width: 3,
    header: Uint8Array.of(0xaa),
    footer: Uint8Array.of(0xcc),
    escape: 0x7d,
  });
  expect(live?.update([start, rx(11, 3, [0, 0x7d])])).toEqual({
    kind: "frame",
    frame: anchor,
    pending: 0,
  });
  expect(
    live?.update([
      rx(12, 5, [0xaa, 0, 0xcc, 0, 0xaa, 0x20, 0xcc, 0xaa, 0x7d, 0xcc]),
    ]),
  ).toEqual({
    kind: "frame",
    frame: {
      hex: "AA 20 CC",
      byteStart: byte(9),
      byteEnd: byte(12),
      eventStart: "12",
      eventEnd: "13",
    },
    pending: 0,
  });
});

test("a header and frame can begin in one RX event and complete in the next", () => {
  const start = rx(10, 0, [0xaa, 0xbb, 1, 0xcc]);
  const anchor = {
    hex: "AA BB 01 CC",
    byteStart: byte(0),
    byteEnd: byte(4),
    eventStart: "10",
    eventEnd: "11",
  };
  const live = beginLiveFieldSource([start], target, anchor, {
    width: 4,
    header: Uint8Array.of(0xaa, 0xbb),
    footer: Uint8Array.of(0xcc),
  });
  const prefix = rx(11, 4, [0, 0xaa]);
  expect(live?.update([prefix])).toEqual({
    kind: "frame",
    frame: anchor,
    pending: 1,
  });
  expect(live?.update([prefix, rx(12, 6, [0xbb, 2, 0xcc])])).toEqual({
    kind: "frame",
    frame: {
      hex: "AA BB 02 CC",
      byteStart: byte(5),
      byteEnd: byte(9),
      eventStart: "11",
      eventEnd: "13",
    },
    pending: 0,
  });
});

test("source idle time discards incomplete bytes before a new fixed frame", () => {
  const start = rx(10, 0, [0, 1, 1, 9]);
  const anchor = {
    hex: "00 01 01",
    byteStart: byte(0),
    byteEnd: byte(3),
    eventStart: "10",
    eventEnd: "11",
  };
  const live = beginLiveFieldSource([start], target, anchor, {
    width: 3,
    idleMs: 1,
  });
  expect(live?.update([start])).toEqual({
    kind: "frame",
    frame: anchor,
    pending: 1,
  });
  const next = rx(11, 4, [0, 22, 22]);
  next.event.time.sourceMonoNs = "1010000";
  expect(live?.update([next])).toEqual({
    kind: "frame",
    frame: {
      hex: "00 16 16",
      byteStart: byte(4),
      byteEnd: byte(7),
      eventStart: "11",
      eventEnd: "12",
    },
    pending: 0,
  });
});
