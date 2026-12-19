import { expect, it, vi } from "vitest";
import type { StreamItem } from "@serial-workbench/contracts";
import { txItem } from "@/features/workbench/test-fixtures";
import {
  DEFAULT_RECEIVE_HISTORY,
  ReceiveHistoryBuffer,
  parseReceiveHistory,
  receiveHistoryLimits,
  setReceiveHistoryLimits,
  subscribeReceiveHistoryLimits,
  historyAfter,
  historyPosition,
  historyTrimmedAfter,
} from "./receive-history";

function record(
  sequence: number,
  bytes: number | string = 1,
  continuous = false,
  start?: number,
): StreamItem {
  const data = typeof bytes === "number" ? "x".repeat(bytes) : bytes;
  const byteLength = data.length;
  const byteStart = start ?? (sequence - 1) * byteLength;
  const source = txItem("tx_intent");
  if (source.kind !== "source") throw new Error("Expected source fixture");
  return {
    kind: "source",
    event: {
      ...source.event,
      kind: "rx",
      eventSeq: String(sequence),
      time: {
        ...source.event.time,
        sourceMonoNs: String(sequence * (continuous ? 1 : 200_000_000)),
      },
      payload: {
        bytesBase64: btoa(data),
        byteStart: String(byteStart),
        byteEnd: String(byteStart + byteLength),
      },
    },
  };
}
function emptyMessage(sequence: number, offset = 0): StreamItem {
  const item = record(sequence, "", true, offset);
  if (item.kind !== "source" || item.event.kind !== "rx")
    throw new Error("Missing RX");
  item.event.payload.message = {
    messageId: `packet-${sequence}`,
    messageType: "binary",
    fragmentOffset: "0",
    messageLength: "0",
  };
  return item;
}
const sequences = (items: readonly StreamItem[]) =>
  items.map((item) => (item.kind === "source" ? item.event.eventSeq : "gap"));

function readerGap(start: string, end: string): StreamItem {
  return {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start, end },
    },
  };
}

it("keeps the first source event after a half-open reader gap on clear and eviction", () => {
  const gap = readerGap("100", "151");
  const source = txItem("tx_intent");
  if (source.kind !== "source") throw new Error("Expected source fixture");
  const loss: StreamItem = {
    kind: "source",
    event: {
      ...source.event,
      eventSeq: "151",
      kind: "gap",
      payload: { reason: "backend_loss", knownExtent: false },
    },
  };
  const cleared = historyPosition([gap]);
  expect(cleared.eventSeq).toBe("150");
  expect(historyAfter([gap, loss], cleared)).toEqual([loss]);
  expect(historyAfter([gap], { ...cleared, eventSeq: "149" })).toEqual([gap]);

  const history = new ReceiveHistoryBuffer(
    { ...DEFAULT_RECEIVE_HISTORY, maxRecords: 1 },
    { preserveSource: true },
  );
  history.append([gap, loss]);
  expect(history.usage()).toMatchObject({
    evictedRecords: 1,
    evictedDisplayBytes: 0,
    evictedSourceEvents: 0,
    evictedSourceBytes: 0,
  });
  expect(history.removed).toEqual(cleared);
  expect(history.items()).toEqual([loss]);
  expect(history.sourceItems()).toEqual([loss]);
});

it.each([
  ["1", "2", "1"],
  ["18446744073709551614", "18446744073709551615", "18446744073709551614"],
  ["0", "0", "0"],
  ["0", "3", "0"],
  ["5", "5", "0"],
  ["5", "3", "0"],
])("maps reader gap [%s, %s) to history position %s", (start, end, last) => {
  const gap = readerGap(start, end);
  const position = historyPosition([gap]);
  expect(position.eventSeq).toBe(last);
  expect(historyAfter([gap], position)).toEqual([]);
});

it("keeps empty messages at the same RX offset distinct across clear and continuous reads", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 4, maxBytes: 3 },
    { preserveSource: true },
  );
  const first = emptyMessage(2, 1);
  const second = emptyMessage(3, 1);
  history.append([record(1, "a", true), first]);
  const cleared = historyPosition(history.items());
  history.append([second, record(4, "b", true, 1), record(5, "c", true, 2)]);
  const items = history.items();
  expect(sequences(items)).toEqual(["1", "2", "3", "5"]);
  expect(items.slice(1, 3)).toMatchObject([first, second]);
  expect(items[1]?.displayRecord).toBeDefined();
  expect(items[2]?.displayRecord).not.toBe(items[1]?.displayRecord);
  expect(sequences(historyAfter(items, cleared))).toEqual(["3", "5"]);
  expect(sequences(historyAfter(history.sourceItems(), cleared))).toEqual([
    "3",
    "4",
    "5",
  ]);
  expect(history.trimmed).toBe(false);
});

it("does not restore an evicted empty packet as the first byte's timestamp", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 1, maxBytes: 2 },
    { preserveSource: true },
  );
  history.append([
    record(1, "a", true),
    emptyMessage(2, 1),
    record(3, "bc", true, 1),
  ]);
  expect(sequences(history.items())).toEqual(["3"]);
  expect(history.items()[0]?.receiveStart).toBeUndefined();
});

it("evicts empty messages by sequence without treating late TX receipts as removed RX", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 3, maxBytes: 16 },
    { preserveSource: true },
  );
  const receipt = txItem("tx");
  if (receipt.kind !== "source") throw new Error("Missing TX");
  const first = emptyMessage(2);
  const second = emptyMessage(3);
  history.append([
    txItem("tx_intent"),
    first,
    second,
    { ...receipt, event: { ...receipt.event, eventSeq: "4" } },
  ]);
  history.setLimits({ maxRecords: 2, maxBytes: 16 });
  expect(history.sourceItems()).toEqual([first, second]);
  const cleared = historyPosition([first], history.removed);
  history.setLimits({ maxRecords: 1, maxBytes: 16 });
  expect(history.removed).toEqual(cleared);
  expect(history.sourceItems()).toEqual([second]);
  expect(history.items()).toMatchObject([second]);
  expect(historyTrimmedAfter(history.removed, cleared)).toBe(false);
});

it("tracks source-only eviction across clear without claiming display loss", () => {
  const history = new ReceiveHistoryBuffer(undefined, { preserveSource: true });
  history.append([record(1, 1, true)]);
  const cleared = historyPosition(history.items());
  history.append(
    Array.from({ length: 16_383 }, (_, i) => record(i + 2, 1, true)),
  );
  expect(historyTrimmedAfter(history.sourceRemoved)).toBe(false);
  history.append([record(16_385, 1, true)]);
  expect(history.sourceItems()).toHaveLength(16_384);
  expect(historyTrimmedAfter(history.sourceRemoved)).toBe(true);
  expect(historyTrimmedAfter(history.sourceRemoved, cleared)).toBe(false);
  history.append([record(16_386, 1, true)]);
  expect(historyTrimmedAfter(history.sourceRemoved, cleared)).toBe(true);
  expect(history.trimmed).toBe(false);
  expect(historyPosition(history.items()).rxEnd).toBe("16386");
  expect(history.items()[0]).toMatchObject({
    event: { payload: { byteStart: "0" } },
  });
  expect(history.sourceItems()[0]).toMatchObject({
    event: { payload: { byteStart: "2" } },
  });
});

it("retains original RX coordinates across display coalescing and a clipped history boundary", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 3, maxBytes: 12 },
    { preserveSource: true },
  );
  history.append([record(1, 4, true), record(2, 4, true), record(3, 4, true)]);
  const original = history.sourceItems();
  expect(sequences(history.items())).toEqual(["3"]);
  expect(sequences(original)).toEqual(["1", "2", "3"]);

  expect(history.setLimits({ maxRecords: 3, maxBytes: 6 })).toBe(true);
  expect(history.sourceRemoved.rxEnd).toBe("6");
  expect(history.sourceItems()).toMatchObject([
    {
      event: {
        eventSeq: "2",
        payload: { byteStart: "6", byteEnd: "8", bytesBase64: "eHg=" },
      },
    },
    { event: { eventSeq: "3", payload: { byteStart: "8", byteEnd: "12" } } },
  ]);
  expect(sequences(original)).toEqual(["1", "2", "3"]);
});

it("keeps both histories ordered through repeated eviction, compaction and a partial trim", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 4, maxBytes: 16 },
    { preserveSource: true },
  );
  for (let index = 1; index <= 4; index++) history.append([record(index, 4)]);
  const previous = history.sourceItems();
  for (let index = 5; index <= 27; index++) {
    history.append([record(index, 4)]);
    const expected = [index - 3, index - 2, index - 1, index].map(String);
    expect(sequences(history.items())).toEqual(expected);
    expect(sequences(history.sourceItems())).toEqual(expected);
  }
  expect(history.setLimits({ maxRecords: 4, maxBytes: 6 })).toBe(true);
  for (const items of [history.items(), history.sourceItems()]) {
    expect(sequences(items)).toEqual(["26", "27"]);
    expect(items[0]).toMatchObject({
      event: {
        payload: { byteStart: "102", byteEnd: "104", bytesBase64: "eHg=" },
      },
    });
  }
  expect(sequences(previous)).toEqual(["1", "2", "3", "4"]);
});

it("only re-encodes the incomplete Base64 group when a displayed RX segment grows", () => {
  const history = new ReceiveHistoryBuffer();
  const inputs = Array.from({ length: 192 }, (_, i) => {
    const data = String.fromCharCode(i, 255 - i, 0, 255).repeat(64);
    return { item: record(i + 1, data, true), data };
  });
  const encode = vi.spyOn(globalThis, "btoa");
  try {
    let received = "";
    for (const { item, data } of inputs) {
      history.append([item]);
      received += data;
      const [snapshot] = history.items();
      if (snapshot?.kind !== "source" || snapshot.event.kind !== "rx")
        throw new Error("Missing RX");
      expect(atob(snapshot.event.payload.bytesBase64)).toBe(received);
      expect(history.items()[0]).toBe(snapshot);
    }
    const work = encode.mock.calls.reduce(
      (total, [data]) => total + data.length,
      0,
    );
    expect(work).toBeLessThanOrEqual(received.length + 2 * inputs.length);
  } finally {
    encode.mockRestore();
  }
});

it("invalidates the encoded prefix on a partial trim and preserves earlier snapshots", () => {
  const history = new ReceiveHistoryBuffer();
  history.append([record(1, "abcd", true)]);
  const saved = history.items();
  history.append([record(2, "efgh", true), record(3, "ijkl", true)]);
  expect(history.items()[0]).toMatchObject({
    event: { payload: { bytesBase64: btoa("abcdefghijkl") } },
  });
  history.setLimits({ maxRecords: 1, maxBytes: 7 });
  history.setLimits(DEFAULT_RECEIVE_HISTORY);
  history.append([record(4, "mnop", true)]);
  expect(history.items()[0]).toMatchObject({
    event: { payload: { byteStart: "5", bytesBase64: btoa("fghijklmnop") } },
  });
  expect(saved[0]).toMatchObject({
    event: { payload: { bytesBase64: btoa("abcd") } },
  });
});

it("keeps a continuous hardware burst below the configured data limit even when reads are fragmented", () => {
  const history = new ReceiveHistoryBuffer(DEFAULT_RECEIVE_HISTORY);
  history.append(
    Array.from({ length: 5000 }, (_, index) => record(index + 1, 16, true)),
  );
  const retained = history
    .items()
    .reduce(
      (bytes, item) =>
        bytes +
        (item.kind === "source" && item.event.kind === "rx"
          ? atob(item.event.payload.bytesBase64).length
          : 0),
      0,
    );
  expect(retained).toBe(80000);
  expect(history.trimmed).toBe(false);
});

it("applies idle threshold changes prospectively and retains the clock precision of each packet", () => {
  const chunk = (
    sequence: number,
    milliseconds: number,
    extraNs = 0,
    resolutionNs = "1000",
  ): StreamItem => {
    const item = record(sequence);
    if (item.kind !== "source" || item.event.kind !== "rx")
      throw new Error("Missing RX");
    return {
      ...item,
      event: {
        ...item.event,
        time: {
          ...item.event.time,
          sourceMonoNs: String(
            BigInt(milliseconds) * 1_000_000n + BigInt(extraNs),
          ),
          precision: { ...item.event.time.precision, resolutionNs },
        },
      },
    };
  };
  const history = new ReceiveHistoryBuffer();
  history.append([chunk(1, 0), chunk(2, 50)]);
  expect(history.setReceiveIdleMs(10)).toBe(true);
  // 相邻间隔依次比 10 ms 少 1 ns、等于 10 ms、多 1 ns，最后切换分辨率。
  history.append([chunk(3, 51), chunk(4, 60, 999_999)]);
  expect(history.setReceiveIdleMs(10)).toBe(false);
  history.append([
    chunk(5, 70, 999_999),
    chunk(6, 81),
    chunk(7, 82, 0, "2000"),
  ]);
  expect(sequences(history.items())).toEqual(["2", "4", "5", "6", "7"]);
  expect(history.items().map((item) => item.receiveIdleMs)).toEqual([
    100, 10, 10, 10, 10,
  ]);

  const reconstructed = new ReceiveHistoryBuffer();
  reconstructed.append(history.items());
  expect(reconstructed.items()).toEqual(history.items());
});

it("retains the newest complete records and applies lower limits without new traffic", () => {
  const history = new ReceiveHistoryBuffer({
    ...DEFAULT_RECEIVE_HISTORY,
    maxRecords: 3,
  });
  history.append(Array.from({ length: 6 }, (_, index) => record(index + 1)));
  expect(sequences(history.items())).toEqual(["4", "5", "6"]);
  expect(history.trimmed).toBe(true);
  history.setLimits({ ...DEFAULT_RECEIVE_HISTORY, maxRecords: 5 });
  history.append([record(7), record(8)]);
  expect(sequences(history.items())).toEqual(["4", "5", "6", "7", "8"]);
  expect(history.setLimits({ ...DEFAULT_RECEIVE_HISTORY, maxRecords: 2 })).toBe(
    true,
  );
  expect(sequences(history.items())).toEqual(["7", "8"]);
});

it("enforces the byte budget independently of the record limit", () => {
  const history = new ReceiveHistoryBuffer({
    ...DEFAULT_RECEIVE_HISTORY,
    maxRecords: 20000,
  });
  history.append(
    Array.from({ length: 100 }, (_, index) => record(index + 1, 16384)),
  );
  const items = history.items();
  const bytes = items.reduce(
    (total, item) =>
      total +
      (item.kind === "source" && item.event.kind === "rx"
        ? atob(item.event.payload.bytesBase64).length
        : 0),
    0,
  );
  expect(bytes).toBeLessThanOrEqual(DEFAULT_RECEIVE_HISTORY.maxBytes);
  expect(items.length).toBeGreaterThan(0);
  expect(items.length).toBeLessThan(100);
  expect(sequences(items)).toEqual(
    Array.from({ length: items.length }, (_, index) =>
      String(101 - items.length + index),
    ),
  );
});

it("retains exactly the data-byte budget across continuous segments and trims only the oldest prefix", () => {
  const history = new ReceiveHistoryBuffer(DEFAULT_RECEIVE_HISTORY);
  history.append(
    Array.from({ length: 80 }, (_, index) => record(index + 1, 16384, true)),
  );
  expect(history.items()).toHaveLength(16);
  expect(
    history
      .items()
      .reduce(
        (sum, item) =>
          sum +
          (item.kind === "source" && item.event.kind === "rx"
            ? atob(item.event.payload.bytesBase64).length
            : 0),
        0,
      ),
  ).toBe(1024 * 1024);
  const first = history.items()[0]!;
  expect(
    first.kind === "source" &&
      first.event.kind === "rx" &&
      first.event.payload.byteStart,
  ).toBe("262144");
  expect(history.trimmed).toBe(true);
  expect(history.setLimits(DEFAULT_RECEIVE_HISTORY)).toBe(false);
});

it.each([
  { maxRecords: 1, maxBytes: 1024 * 1024 },
  { maxRecords: 2, maxBytes: 5 },
])(
  "keeps RX when a late receipt follows an evicted TX intent ($maxRecords records, $maxBytes bytes)",
  (limits) => {
    const history = new ReceiveHistoryBuffer(limits, { preserveSource: true });
    const intent = txItem("tx_intent");
    const receipt = txItem("tx");
    const source = record(1);
    if (source.kind !== "source" || receipt.kind !== "source")
      throw new Error("Expected source fixtures");
    const rx = { ...source, event: { ...source.event, eventSeq: "2" } };
    const late = { ...receipt, event: { ...receipt.event, eventSeq: "3" } };
    history.append([intent]);
    const cleared = historyPosition(history.items());
    history.append([rx]);
    const retained = history.items();
    history.append([late]);
    expect(sequences(retained)).toEqual(["2"]);
    expect(history.items()).toEqual(retained);
    expect(historyAfter(history.items(), cleared)).toEqual(retained);
    expect(history.sourceItems()).toEqual([rx]);

    const together = new ReceiveHistoryBuffer(limits, { preserveSource: true });
    together.append([intent, rx, late]);
    expect(together.items()).toEqual(retained);
    expect(together.sourceItems()).toEqual([rx]);
  },
);

it("keeps a standalone TX receipt when a new history starts after its intent", () => {
  const history = new ReceiveHistoryBuffer(undefined, { preserveSource: true });
  const receipt = txItem("tx");
  history.append([receipt]);
  expect(history.items()).toEqual([receipt]);
  expect(history.sourceItems()).toEqual([receipt]);
});

it("does not count the final TX receipt twice or restore cleared bytes after compaction and eviction", () => {
  const history = new ReceiveHistoryBuffer({
    ...DEFAULT_RECEIVE_HISTORY,
    maxRecords: 2,
  });
  history.append([txItem("tx_intent"), record(1, 16, true)]);
  const position = historyPosition(history.items());
  history.append([txItem("tx"), record(2, 16, true)]);
  expect(history.items()).toHaveLength(2);
  expect(history.trimmed).toBe(false);
  const afterClear = historyAfter(history.items(), position);
  expect(afterClear).toHaveLength(1);
  expect(
    afterClear[0]?.kind === "source" &&
      afterClear[0].event.kind === "rx" &&
      afterClear[0].event.payload.byteStart,
  ).toBe("16");
  history.append([record(3, 16), record(4, 16)]);
  expect(historyTrimmedAfter(history.removed, position)).toBe(true);
  const cleared = historyPosition(history.items(), history.removed);
  expect(historyTrimmedAfter(history.removed, cleared)).toBe(false);
  expect(historyAfter(history.items(), cleared)).toHaveLength(0);
});

it("preserves explicit message boundaries and the send intent timestamp in display projections", () => {
  const history = new ReceiveHistoryBuffer(DEFAULT_RECEIVE_HISTORY);
  const fragments = [
    // 显式报文的连续分片跨过 100 ms，也不能按字节流静默间隔拆包。
    record(1, 16),
    record(2, 16),
    record(3, 16),
  ].map((item, index): StreamItem => {
    if (item.kind !== "source" || item.event.kind !== "rx")
      throw new Error("Missing RX");
    return {
      ...item,
      event: {
        ...item.event,
        payload: {
          ...item.event.payload,
          message: {
            messageId: index < 2 ? "first" : "second",
            messageType: "frame",
            messageLength: "32",
            fragmentOffset: index === 1 ? "16" : "0",
          },
        },
      },
    };
  });
  history.append(fragments);
  expect(history.items()).toHaveLength(2);
  const first = history.items()[0]!;
  expect(
    first.kind === "source" &&
      first.event.kind === "rx" &&
      first.event.payload.message?.fragmentOffset,
  ).toBe("0");
  const intent = txItem("tx_intent");
  const final = txItem("tx");
  if (intent.kind !== "source" || final.kind !== "source")
    throw new Error("Missing TX");
  const sentAt = { ...intent.event.time, sourceMonoNs: "1" };
  history.append([{ ...intent, event: { ...intent.event, time: sentAt } }]);
  history.append([
    {
      ...final,
      event: {
        ...final.event,
        time: { ...final.event.time, sourceMonoNs: "100" },
      },
    },
  ]);
  expect(history.items().at(-1)?.displayTime).toEqual(sentAt);
});

it("reports independent display and source usage for receipts and live limit changes", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 10, maxBytes: 20 },
    { preserveSource: true },
  );
  history.append([txItem("tx_intent"), txItem("tx")]);
  const initial = history.usage();
  expect(initial).toEqual({
    records: 1,
    displayBytes: 5,
    sourceEvents: 2,
    sourceBytes: 10,
    evictedRecords: 0,
    evictedDisplayBytes: 0,
    evictedSourceEvents: 0,
    evictedSourceBytes: 0,
  });
  history.append([record(3, 8, true, 0)]);
  history.setLimits({ maxRecords: 1, maxBytes: 6 });
  expect(history.usage()).toEqual({
    records: 1,
    displayBytes: 6,
    sourceEvents: 1,
    sourceBytes: 6,
    evictedRecords: 1,
    evictedDisplayBytes: 7,
    evictedSourceEvents: 2,
    evictedSourceBytes: 12,
  });
  expect(initial.sourceBytes).toBe(10);
  expect(initial.evictedDisplayBytes).toBe(0);
  history.setLimits({ maxRecords: 10, maxBytes: 5 });
  history.setLimits({ maxRecords: 10, maxBytes: 20 });
  expect(history.usage()).toMatchObject({
    evictedRecords: 1,
    evictedDisplayBytes: 8,
    evictedSourceEvents: 2,
    evictedSourceBytes: 13,
  });
});

it.each([false, true])(
  "uses the same byte policy live and frozen (whole=%s)",
  (preferWholeRecords) => {
    const initial = { maxRecords: 10, maxBytes: 20 };
    const limits = { ...initial, maxBytes: 7, preferWholeRecords };
    const items = [record(1, "hello"), record(2, "world")];
    const live = new ReceiveHistoryBuffer(initial, { preserveSource: true });
    live.append(items);
    const snapshot = { display: live.items(), source: live.sourceItems() };
    const frozen = ReceiveHistoryBuffer.resizeSnapshot(snapshot, limits);
    expect(live.setLimits(limits)).toBe(true);
    expect(frozen).toEqual({
      display: live.items(),
      source: live.sourceItems(),
    });
    const dropped = preferWholeRecords ? 5 : 3;
    expect(live.usage()).toMatchObject({
      records: preferWholeRecords ? 1 : 2,
      sourceEvents: preferWholeRecords ? 1 : 2,
      evictedRecords: Number(preferWholeRecords),
      evictedSourceEvents: Number(preferWholeRecords),
      evictedDisplayBytes: dropped,
      evictedSourceBytes: dropped,
    });
    expect(live.removed.rxEnd).toBe(String(dropped));
    expect(live.sourceRemoved.rxEnd).toBe(String(dropped));
    expect(snapshot.source).toEqual([record(1, "hello"), record(2, "world")]);
    expect(live.setLimits(initial)).toBe(false);
    expect(live.sourceItems()).toEqual(frozen.source);
  },
);

it("keeps the tail of a single oversized receive and evicts an entire merged row when the next row arrives", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 10, maxBytes: 5, preferWholeRecords: true },
    { preserveSource: true },
  );
  history.append([record(1, "abcdefgh", true)]);
  for (const items of [history.items(), history.sourceItems()]) {
    expect(items).toMatchObject([
      { event: { payload: { byteStart: "3", bytesBase64: btoa("defgh") } } },
    ]);
  }
  history.append([record(2, "ij", true, 8)]);
  expect(history.usage()).toMatchObject({
    records: 1,
    displayBytes: 5,
    sourceEvents: 1,
    sourceBytes: 2,
  });
  history.append([record(3, "k", false, 10)]);
  expect(history.usage()).toMatchObject({
    records: 1,
    displayBytes: 1,
    evictedRecords: 1,
    evictedDisplayBytes: 10,
    sourceBytes: 3,
    evictedSourceBytes: 8,
  });
  expect(history.items()).toMatchObject([
    { event: { payload: { byteStart: "10", bytesBase64: btoa("k") } } },
  ]);
});

it("bounds frozen source events even when the display already merged the receipt", () => {
  const history = new ReceiveHistoryBuffer(
    { maxRecords: 10, maxBytes: 20 },
    { preserveSource: true },
  );
  history.append([txItem("tx_intent"), txItem("tx")]);
  const snapshot = { display: history.items(), source: history.sourceItems() };
  const resized = ReceiveHistoryBuffer.resizeSnapshot(snapshot, {
    maxRecords: 10,
    maxBytes: 6,
  });
  expect(resized.display).toBe(snapshot.display);
  expect(resized.source).toEqual([txItem("tx")]);
  expect(snapshot.source).toHaveLength(2);
});

it("publishes only valid changed limits and releases its subscriptions", () => {
  const listener = vi.fn();
  const unsubscribe = subscribeReceiveHistoryLimits(listener);
  try {
    setReceiveHistoryLimits({ maxRecords: 5000, maxBytes: 4 * 1024 * 1024 });
    expect(receiveHistoryLimits().maxRecords).toBe(5000);
    setReceiveHistoryLimits({ maxRecords: 5000, maxBytes: 4 * 1024 * 1024 });
    expect(listener).toHaveBeenCalledOnce();
    const current = receiveHistoryLimits();
    setReceiveHistoryLimits({ ...current, preferWholeRecords: false });
    expect(listener).toHaveBeenCalledOnce();
    setReceiveHistoryLimits({ ...current, preferWholeRecords: true });
    expect(listener).toHaveBeenCalledTimes(2);
    expect(() =>
      parseReceiveHistory({ ...current, preferWholeRecords: "true" }),
    ).toThrow();
    expect(() =>
      parseReceiveHistory({ maxRecords: 0, maxBytes: 1024 * 1024 }),
    ).toThrow();
    expect(() =>
      parseReceiveHistory({ maxRecords: 1, maxBytes: 17 * 1024 * 1024 }),
    ).toThrow();
    expect(receiveHistoryLimits().maxRecords).toBe(5000);
  } finally {
    unsubscribe();
    setReceiveHistoryLimits(DEFAULT_RECEIVE_HISTORY);
  }
  expect(listener).toHaveBeenCalledTimes(2);
});

it.each([
  "9",
  "9007199254740992",
  "9999999999999999999",
  "18446744073709551613",
])("clips RX exactly across cursor %s", (start) => {
  const item = record(1, "ab");
  if (item.kind !== "source" || item.event.kind !== "rx")
    throw new Error("Missing RX");
  const middle = String(BigInt(start) + 1n);
  const end = String(BigInt(start) + 2n);
  item.event.payload.byteStart = start;
  item.event.payload.byteEnd = end;
  const cursor = { rxEnd: middle, txEnd: "0", eventSeq: "0" };
  expect(historyAfter([item], cursor)).toMatchObject([
    {
      event: {
        payload: { byteStart: middle, byteEnd: end, bytesBase64: btoa("b") },
      },
    },
  ]);
  const position = historyPosition([item], cursor);
  expect(position.rxEnd).toBe(end);
  expect(historyAfter([item], position)).toEqual([]);
});
