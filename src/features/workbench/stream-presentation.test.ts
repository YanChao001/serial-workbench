import { expect, it } from "vitest";
import type { RawEvent, StreamItem } from "@serial-workbench/contracts";
import {
  compactStreamTime,
  presentStreamTimes,
  streamDuration,
  streamTimeTitle,
} from "./stream-presentation";
import { labels, txItem } from "./test-fixtures";

it("shows local wall time with milliseconds without a UTC suffix", () => {
  expect(compactStreamTime("2026-11-11T05:50:01.001Z", "Asia/Shanghai")).toBe(
    "2026-11-11 13:50:01.001",
  );
  expect(compactStreamTime("2026-11-11T05:50:01.001Z", "UTC")).toBe(
    "2026-11-11 05:50:01.001",
  );
});

function source(ns: string, clockId = "clock"): StreamItem {
  const event: RawEvent = {
    hostId: "host",
    instanceEpoch: "1",
    sessionId: "session",
    sessionEpoch: "1",
    eventSeq: "1",
    configurationRevision: "1",
    time: {
      clockId,
      sourceMonoNs: ns,
      receivedWallTime: "2026-11-08T00:00:00Z",
      precision: {
        source: "host_read",
        resolutionNs: "1000000",
        syncMethod: "none",
      },
    },
    kind: "rx",
    payload: { bytesBase64: "QQ==", byteStart: "0", byteEnd: "1" },
  };
  return { kind: "source", event };
}

it("uses the recorded wall-clock digits and respects the declared resolution", () => {
  const timestamp = "2026-11-11T01:02:03.123456789+08:00";
  const options = {
    format: "utcDateTime",
    unit: "ns",
    resolutionNs: "1",
  } as const;
  expect(
    compactStreamTime(timestamp, undefined, {
      ...options,
      unit: "ms",
      resolutionNs: "1000000000",
    }),
  ).toBe("2026-11-10 17:02:03Z");
  expect(compactStreamTime(timestamp, undefined, options)).toBe(
    "2026-11-10 17:02:03.123456789Z",
  );
  expect(
    compactStreamTime(timestamp, undefined, {
      ...options,
      resolutionNs: "1000000",
    }),
  ).toBe("2026-11-10 17:02:03.123Z");
  expect(
    compactStreamTime("2026-11-10T17:02:03.456Z", undefined, options),
  ).toBe("2026-11-10 17:02:03.456Z");
  expect(compactStreamTime("2026-11-10T17:02:03Z", undefined, options)).toBe(
    "2026-11-10 17:02:03Z",
  );
  expect(
    compactStreamTime(timestamp, "Asia/Shanghai", {
      ...options,
      format: "localTimeOnly",
      unit: "µs",
    }),
  ).toBe("01:02:03.123456");
  expect(
    compactStreamTime(timestamp, "UTC", {
      ...options,
      format: "localDateTime",
      unit: "s",
    }),
  ).toBe("2026-11-10 17:02:03");
});

it("rescales exact elapsed nanoseconds without float rounding or zeroing short intervals", () => {
  expect(streamDuration("18446744073709551615", "s")).toBe(
    "18446744073.709551615 s",
  );
  expect(streamDuration("1", "ms")).toBe("0.000001 ms");
  expect(streamDuration("12500", "µs")).toBe("12.5 µs");
  expect(streamDuration("0", "s")).toBe("0 s");
  expect(streamDuration("999", "ns")).toBe("999 ns");
});

it("keeps the ordinary receive title compact and distinguishes the source clock from an idle threshold", () => {
  const item = source("1");
  expect(streamTimeTitle(item, labels)).toBeUndefined();
  expect(streamTimeTitle({ ...item, receiveIdleMs: 100 }, labels)).toBe(
    "Receive idle gap 100 ms · Host read · 1000000 ns",
  );
});

it("reports the displayed TX clock, signed offset and uncertainty without rounding", () => {
  const item = txItem("tx");
  if (item.kind !== "source") throw new Error("Expected a source event");
  const displayTime = {
    ...item.event.time,
    clockId: "peer-clock",
    sourceWallTime: "2026-11-08T23:59:59.999999999Z",
    sourceMonoNs: "9007199254740993",
    precision: {
      source: "line_capture" as const,
      resolutionNs: "20",
      syncMethod: "ptp",
      offsetEstimateNs: "-9007199254740993",
      offsetErrorNs: "0",
      rttNs: "139",
    },
  };
  const shown = { ...item, displayTime };
  const title = streamTimeTitle(shown, labels);
  expect(title).toContain("Line capture · 20 ns");
  expect(title).not.toContain("Receive idle gap");
  expect(title).toContain("Clock ID · peer-clock");
  expect(title).toContain("Synchronization · ptp");
  expect(title).toContain(displayTime.sourceWallTime);
  expect(title).toContain(displayTime.receivedWallTime);
  expect(title).toContain("Estimated offset · -9007199254740993 ns");
  expect(title).toContain("Offset uncertainty · 0 ns");
  expect(title).toContain("Round trip · 139 ns");
  expect(presentStreamTimes([shown])[0]?.time).toBe(displayTime);
  expect(
    streamTimeTitle(
      {
        ...item,
        displayTime: {
          ...displayTime,
          precision: { ...displayTime.precision, offsetErrorNs: undefined },
        },
      },
      labels,
    ),
  ).toContain("Offset uncertainty · Unknown");
});

it("keeps hidden blocks in the clock history without measuring against them", () => {
  const times = presentStreamTimes(
    [
      source("10"),
      source("20"),
      source("100", "other"),
      source("30"),
      source("25"),
      source("35"),
      source("42"),
    ],
    new Set([1, 3, 5, 6]),
  );
  expect(times[1]).toMatchObject({ relativeNs: "10", intervalNs: null });
  expect(times[3]).toMatchObject({ relativeNs: "20", intervalNs: null });
  expect(times[5]).toMatchObject({ relativeNs: "10", intervalNs: null });
  expect(times[6]).toMatchObject({ relativeNs: "17", intervalNs: "7" });
});

it("subtracts U64 timestamps without losing nanoseconds above Number precision", () => {
  const times = presentStreamTimes([
    source("9007199254740993"),
    source("9007199254741000"),
  ]);
  expect(times[1]).toMatchObject({
    relativeNs: "7",
    intervalNs: "7",
    absolute: "2026-11-08T00:00:00Z",
    absoluteSource: "received",
  });
});

it("starts a new relative origin when a replay seeks backwards on the same clock", () => {
  const times = presentStreamTimes([source("30"), source("10"), source("15")]);
  expect(times[1]).toMatchObject({ relativeNs: "0", intervalNs: null });
  expect(times[2]).toMatchObject({ relativeNs: "5", intervalNs: "5" });
});

it("detects a backwards seek even when another source separates two samples", () => {
  const times = presentStreamTimes([
    source("10"),
    source("30"),
    source("40", "other"),
    source("20"),
    source("25"),
    source("45", "other"),
  ]);
  expect(times[3]).toMatchObject({ relativeNs: "0", intervalNs: null });
  expect(times[4]).toMatchObject({ relativeNs: "5", intervalNs: "5" });
  expect(times[5]).toMatchObject({ relativeNs: "5", intervalNs: null });
});

it("marks missing time and refuses intervals across a reader gap or a different clock", () => {
  const gap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "1", end: "2" },
    },
  };
  const times = presentStreamTimes([
    source("10"),
    gap,
    source("20"),
    source("30", "other"),
  ]);
  expect(times[1]).toMatchObject({ absolute: null, intervalNs: null });
  expect(times[2]).toMatchObject({ relativeNs: "10", intervalNs: null });
  expect(times[3]).toMatchObject({ relativeNs: "0", intervalNs: null });
  const sought = presentStreamTimes([source("30"), gap, source("10")]);
  expect(sought[2]).toMatchObject({ relativeNs: "0", intervalNs: null });
});

it("uses source wall time when supplied and refuses an interval over a source gap or epoch", () => {
  const first = source("10");
  if (first.kind !== "source") throw new Error("Expected a source event");
  const timestamped: StreamItem = {
    ...first,
    event: {
      ...first.event,
      time: {
        ...first.event.time,
        sourceWallTime: "2026-11-07T23:59:59.999999999Z",
      },
    },
  };
  const gap: StreamItem = {
    ...first,
    event: {
      ...first.event,
      kind: "gap",
      payload: {
        reason: "backend_loss",
        knownExtent: true,
        missingByteRange: { direction: "rx", start: "1", end: "3" },
      },
    },
  };
  const epoch: StreamItem = {
    ...first,
    event: { ...first.event, sessionEpoch: "2" },
  };
  const times = presentStreamTimes([timestamped, gap, source("30"), epoch]);
  expect(times[0]).toMatchObject({
    absolute: "2026-11-07T23:59:59.999999999Z",
    absoluteSource: "source",
  });
  expect(times[1]!.intervalNs).toBeNull();
  expect(times[2]!.intervalNs).toBeNull();
  expect(times[3]).toMatchObject({ relativeNs: "0", intervalNs: null });
});
