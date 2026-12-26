import { expect, it } from "vitest";
import type { RawEvent, StreamItem } from "@serial-workbench/contracts";
import {
  historyAfter,
  historyPosition,
  ReceiveHistoryBuffer,
} from "@/lib/receive-history";
import {
  compactStreamTime,
  compileTimePattern,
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

it("formats custom local and UTC timestamps after conversion and precision limiting", () => {
  const stamp = "2026-11-11T01:02:03.123456789+08:00";
  const options = {
    format: "customUtc",
    unit: "ns",
    resolutionNs: "1000",
    pattern: compileTimePattern("DD/MM/YYYY HH:mm:ss"),
  } as const;
  expect(compactStreamTime(stamp, undefined, options)).toBe(
    "10/11/2026 17:02:03.123456Z",
  );
  expect(
    compactStreamTime(stamp, "Asia/Shanghai", {
      ...options,
      format: "customLocal",
      pattern: compileTimePattern("HHmmss YYYY.MM.DD"),
    }),
  ).toBe("010203.123456 2026.11.11");
  expect(
    compactStreamTime(stamp, undefined, {
      ...options,
      pattern: compileTimePattern("HH:mm"),
    }),
  ).toBe("17:02Z");
  expect(
    compactStreamTime(stamp, undefined, {
      ...options,
      pattern: compileTimePattern("HH:xx:ss"),
    }),
  ).toBe("2026-11-10 17:02:03.123456Z");
  expect(compactStreamTime("bad", undefined, options)).toBe("bad");
});
it("rejects an oversized time pattern even with a valid prefix", () => {
  const valid = "YYYY" + "-".repeat(26) + "MM";
  expect(compileTimePattern(valid)).toBeDefined();
  expect(compileTimePattern(valid + "!")).toBeUndefined();
  expect(compileTimePattern("YYYY" + "-".repeat(27) + "MM")).toBeUndefined();
});

it.each(["", ".1", ".01", ".000", ".123"])(
  "keeps supplied wall-clock digits %s at millisecond precision",
  (fraction) => {
    const stamp = "2026-11-08T05:06:07" + fraction + "+08:00";
    expect(compactStreamTime(stamp, "Asia/Shanghai")).toBe(
      "2026-11-08 05:06:07" + fraction,
    );
    const options = {
      format: "utcDateTime",
      unit: "ms",
      resolutionNs: "1000",
    } as const;
    expect(compactStreamTime(stamp, undefined, options)).toBe(
      "2026-11-07 21:06:07" + fraction + "Z",
    );
    expect(
      compactStreamTime(stamp, "Asia/Shanghai", {
        ...options,
        format: "localTimeOnly",
      }),
    ).toBe("05:06:07" + fraction);
  },
);

it("rejects partial, repeated or unsupported timestamp fields", () => {
  for (const pattern of [
    "",
    "--",
    "YYYY-",
    " HH:mm",
    "HH:MM:ss HH",
    "YYYY-M-DD",
    "HH:mm:ss\\n",
    "HH:xx:ss",
  ])
    expect(compileTimePattern(pattern)).toBeUndefined();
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
  expect(streamTimeTitle(item, labels)).toBe("Host read · 1000000 ns");
  expect(streamTimeTitle({ ...item, receiveIdleMs: 100 }, labels)).toBe(
    "Receive idle gap 100 ms · Host read · 1000000 ns",
  );
});

it.each([
  ["device", "Device"],
  ["sample_clock", "Sample clock"],
  ["line_capture", "Line capture"],
] as const)(
  "keeps %s timing separate from Host read resolution",
  (kind, label) => {
    const item = source("987654321", "instrument");
    if (item.kind !== "source") throw Error("Expected source");
    item.event.time.precision = {
      source: kind,
      resolutionNs: "20",
      syncMethod: "external",
      rttNs: "103",
    };
    const title = streamTimeTitle(item, labels);
    expect(title).toContain(label + " · 20 ns");
    expect(title).toContain("Clock ID · instrument");
    expect(title).toContain("Synchronization · external");
    item.event.time.precision.syncMethod = "none";
    expect(streamTimeTitle(item, labels)).toContain(
      "Synchronization · Not synchronized",
    );
    expect(title).toContain("Round trip · 103 ns");
    expect(title).not.toContain("Estimated offset");
  },
);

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

function chunk(index: number, elapsed: number, session = "session") {
  const item = source(String(9_007_199_254_740_993n + BigInt(elapsed)));
  if (item.kind !== "source" || item.event.kind !== "rx")
    throw new Error("Expected an RX fixture");
  item.event.sessionId = session;
  item.event.eventSeq = String(index + 1);
  item.event.time.precision.resolutionNs = "1";
  item.event.payload = {
    byteStart: String(index * 2),
    byteEnd: String(index * 2 + 2),
    bytesBase64: "QUI=",
  };
  return item;
}

it("keeps compacted RX origins and detects a clock reset hidden by a later chunk", () => {
  const history = new ReceiveHistoryBuffer();
  history.append([chunk(0, 10), chunk(1, 14), chunk(2, 5)]);
  const frozen = history.items();
  history.append([
    chunk(3, 15),
    chunk(4, 200_000_015),
    chunk(5, 200_000_024),
    chunk(0, 200_000_025, "other"),
    chunk(1, 200_000_032, "other"),
  ]);
  expect(presentStreamTimes(frozen)[1]?.relativeNs).toBe("0");
  const displayed = history.items();
  expect(presentStreamTimes(displayed)).toMatchObject([
    { relativeNs: "4", intervalNs: null },
    { relativeNs: "10", intervalNs: null },
    { relativeNs: "200000019", intervalNs: "200000009" },
    { relativeNs: "7", intervalNs: null },
  ]);
  const rebuilt = new ReceiveHistoryBuffer();
  rebuilt.append(displayed);
  expect(presentStreamTimes(rebuilt.items())).toEqual(
    presentStreamTimes(displayed),
  );
});

it("drops the RX time anchor only when its last byte is cleared or trimmed", () => {
  const history = new ReceiveHistoryBuffer();
  history.append([chunk(0, 10), chunk(1, 14)]);
  const displayed = history.items();
  for (const removed of [1, 2]) {
    const relativeNs = removed === 1 ? "4" : "0";
    const cleared = historyAfter(displayed, {
      eventSeq: "1",
      rxEnd: String(removed),
      txEnd: "0",
    });
    expect(presentStreamTimes(cleared)[0]?.relativeNs).toBe(relativeNs);
    history.setLimits({ maxRecords: 1, maxBytes: 4 - removed });
    expect(presentStreamTimes(history.items())[0]?.relativeNs).toBe(relativeNs);
  }
  expect(presentStreamTimes(displayed)[0]?.relativeNs).toBe("4");
});

it("uses the first retained raw time when trimming a compacted RX prefix", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 8, maxBytes: 5 },
    { preserveSource: true },
  );
  history.append([chunk(0, 10), chunk(1, 15), chunk(2, 22), chunk(3, 28)]);
  expect(presentStreamTimes(history.items())[0]?.relativeNs).toBe("13");
  history.append([chunk(4, 35)]);
  expect(presentStreamTimes(history.items())[0]?.relativeNs).toBe("13");
});

it("keeps the first post-clear RX time as the compacted segment grows", () => {
  const history = new ReceiveHistoryBuffer(undefined, { preserveSource: true });
  history.append([chunk(0, 10)]);
  const marker = historyPosition(history.items());
  const visible = () => {
    const raw = historyAfter(history.sourceItems(), marker);
    return historyAfter(history.items(), marker, raw[0]);
  };
  history.append([chunk(1, 15), chunk(2, 22)]);
  const frozen = visible();
  history.append([chunk(3, 28)]);
  expect(presentStreamTimes(frozen)).toMatchObject([
    { relativeNs: "7", intervalNs: null },
  ]);
  expect(presentStreamTimes(visible())).toMatchObject([
    { relativeNs: "13", intervalNs: null },
  ]);
  expect(presentStreamTimes(history.items())[0]?.relativeNs).toBe("18");
});

it("ignores absent or mismatched raw time anchors after clearing RX", () => {
  const history = new ReceiveHistoryBuffer();
  history.append([chunk(0, 10)]);
  const marker = historyPosition(history.items());
  history.append([chunk(1, 15), chunk(2, 22), chunk(3, 28)]);
  const epoch = chunk(1, 15);
  epoch.event.sessionEpoch = "2";
  const clock = chunk(1, 15);
  clock.event.time.clockId = "other";
  for (const raw of [undefined, epoch, clock, chunk(2, 22)]) {
    const shown = historyAfter(history.items(), marker, raw);
    expect(presentStreamTimes(shown)[0]?.relativeNs).toBe("0");
  }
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
