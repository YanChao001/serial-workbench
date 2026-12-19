import { describe, expect, it } from "vitest";
import type { MessageFragment, StreamItem } from "@serial-workbench/contracts";
import { ReceiveHistoryBuffer } from "@/lib/receive-history";
import { encodeText, prepareTextEncoding } from "@/lib/text-encoding";
import { receiveEncodingSample, receiveTextSample } from "./encoding-sample";
import {
  countPendingUpdates,
  streamReviewBoundary,
  findNextStreamMatch,
  projectStreamItems,
} from "./stream-model";
import { searchStream } from "./stream-search";
import { txItem } from "./test-fixtures";
import { previousRxParts } from "./previous-rx-export";

it("keeps complete RX segments and gaps in bounded previous-session files", () => {
  const payload = btoa("a".repeat(65536));
  const rows = Array.from({ length: 100 }, (_, index) =>
    rx(
      payload,
      String(index * 65536),
      String((index + 1) * 65536),
      String(index + 1),
    ),
  );
  const gap: StreamItem = {
    kind: "reader_gap",
    gap: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      reason: "reader_overflow",
      missingEventRange: { start: "101", end: "102" },
    },
  };
  const parts = previousRxParts([
    txItem("tx_intent"),
    ...rows,
    txItem("tx"),
    gap,
  ]);
  expect(parts).toHaveLength(2);
  expect(parts.flat()).toEqual([...rows, gap]);
  for (const [index, items] of parts.entries()) {
    const output = JSON.stringify({
      schemaVersion: 1,
      sessionEpoch: "1",
      trimmed: true,
      part: index + 1,
      parts: parts.length,
      items,
    });
    expect(new TextEncoder().encode(output).length).toBeLessThanOrEqual(
      8 * 1024 * 1024,
    );
  }
  expect(previousRxParts([txItem("tx")])).toEqual([]);
});

describe("RS-485 echo display", () => {
  const one = rx("QQ==", "0", "1", "3");
  const two = rx("Qg==", "1", "2", "4");
  if (two.kind !== "source") throw Error("Expected source");
  const marker: StreamItem = {
    kind: "source",
    event: {
      ...two.event,
      eventSeq: "5",
      kind: "control",
      payload: {
        kind: "rs485Echo",
        operationId: "op",
        firstEventSeq: "3",
        lastEventSeq: "4",
        byteStart: "0",
        byteEnd: "2",
      },
    },
  };
  const response = rx("QUI=", "2", "4", "6");
  it("keeps raw indices and identical replies after folding segmented or compacted reads", () => {
    for (const parts of [[one, two], [rx("QUI=", "0", "2", "4")]]) {
      const items = [...parts, marker, response];
      expect(projectStreamItems(items, true)).toEqual([
        { item: marker, itemIndex: parts.length },
        { item: response, itemIndex: parts.length + 1 },
      ]);
      expect(projectStreamItems(items).map((row) => row.item)).toEqual([
        ...parts,
        response,
      ]);
    }
  });
  it("keeps partial, discontinuous and foreign data visible", () => {
    if (one.kind !== "source") throw Error("Expected source");
    for (const parts of [
      [two],
      [one],
      [one, rx("Qg==", "8", "9", "4")],
      [{ ...one, event: { ...one.event, sessionEpoch: "2" } }, two],
    ]) {
      expect(
        projectStreamItems([...parts, marker], true).map((row) => row.item),
      ).toEqual(parts);
    }
  });
});

describe("pending stream updates", () => {
  it.each(["hostId", "instanceEpoch", "sessionId", "sessionEpoch"] as const)(
    "distinguishes equal sequences across %s even when sources alternate",
    (field) => {
      const first = rx("QQ==", "0", "1");
      if (first.kind !== "source") throw new Error("Expected source");
      const other: StreamItem = {
        ...first,
        event: { ...first.event, [field]: "2" },
      };
      const snapshot = streamReviewBoundary([first]);
      expect(
        countPendingUpdates(snapshot, [
          first,
          other,
          structuredClone(first),
          other,
        ]),
      ).toBe(2);
      expect(
        countPendingUpdates(streamReviewBoundary([other, first]), [
          first,
          other,
        ]),
      ).toBe(0);
    },
  );

  it("counts lower unseen sequences and repeated new gaps after trimming", () => {
    const gap: StreamItem = {
      kind: "reader_gap",
      gap: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        reason: "reader_overflow",
        missingEventRange: { start: "2", end: "3" },
      },
    };
    const next: StreamItem = {
      ...gap,
      gap: { ...gap.gap, missingEventRange: { start: "4", end: "5" } },
    };
    const boundary = streamReviewBoundary([
      rx("QQ==", "0", "1"),
      gap,
      rx("Qg==", "1", "2", "6"),
    ]);
    expect(
      countPendingUpdates(boundary, [
        structuredClone(gap),
        rx("Qw==", "2", "3", "3"),
        next,
        next,
      ]),
    ).toBe(3);
  });

  it("groups a large rolling window by source and counts only retained arrivals", () => {
    const items = Array.from({ length: 10032 }, (_, i) =>
      rx("QQ==", String(i), String(i + 1), String(i + 1)),
    );
    const boundary = streamReviewBoundary(items.slice(0, 10000));
    expect(boundary.sources.size).toBe(1);
    expect(countPendingUpdates(boundary, items.slice(32))).toBe(32);
  });
});

describe("TX block projection", () => {
  it("keeps separate chunks of one file operation and updates each matching intent", () => {
    const firstIntent = txItem("tx_intent");
    const secondIntent = txItem("tx_intent", "5");
    const firstReceipt = txItem("tx", "0", "partial");
    const secondReceipt = txItem("tx", "5", "unknown");
    expect(
      projectStreamItems([
        firstIntent,
        secondIntent,
        firstReceipt,
        secondReceipt,
      ]),
    ).toEqual([
      { item: firstReceipt, itemIndex: 0 },
      { item: secondReceipt, itemIndex: 1 },
    ]);
  });
  it.each(["hostId", "instanceEpoch", "sessionId", "sessionEpoch"] as const)(
    "does not join equal operation IDs and spans across %s",
    (field) => {
      const receipt = txItem("tx");
      if (receipt.kind !== "source") throw new Error("Expected source");
      const different: StreamItem = {
        ...receipt,
        event: { ...receipt.event, [field]: "2" },
      };
      expect(projectStreamItems([txItem("tx_intent"), different])).toHaveLength(
        2,
      );
    },
  );
  it("shows a retained receipt when the intent was trimmed, and never invents a receipt", () => {
    const receipt = txItem("tx");
    const pending = txItem("tx_intent", "5");
    expect(projectStreamItems([receipt, pending])).toEqual([
      { item: receipt, itemIndex: 0 },
      { item: pending, itemIndex: 1 },
    ]);
  });
});

export function rx(
  bytesBase64: string,
  start: string,
  end: string,
  seq = "1",
  message?: MessageFragment,
): StreamItem {
  return {
    kind: "source",
    event: {
      hostId: "host",
      instanceEpoch: "1",
      sessionId: "session",
      sessionEpoch: "1",
      eventSeq: seq,
      configurationRevision: "1",
      time: {
        clockId: "clock",
        sourceMonoNs: "1",
        receivedWallTime: "2026-11-08T00:00:00Z",
        precision: {
          source: "host_read",
          resolutionNs: "1",
          syncMethod: "none",
        },
      },
      kind: "rx",
      payload: {
        bytesBase64,
        byteStart: start,
        byteEnd: end,
        ...(message && { message }),
      },
    },
  };
}

describe("stream byte search", () => {
  const message = {
    messageId: "one",
    messageType: "text",
    messageLength: "3",
    fragmentOffset: "0",
  };
  const first = rx("QQ==", "0", "1", "1", message);
  const complete = rx("QQ==", "0", "1", "1", {
    ...message,
    messageLength: "1",
  });
  const last = (overrides?: Partial<MessageFragment>) =>
    rx("Qg==", "1", "2", "3", {
      ...message,
      fragmentOffset: "1",
      ...overrides,
    });
  const options = { caseSensitive: true, wholeWord: false, regex: true };

  it.each(["utf-16le", "utf-16be"] as const)(
    "aligns %s text to the retained message while keeping HEX byte-exact",
    async (encoding) => {
      await prepareTextEncoding(encoding);
      const bytes = encodeText("ABC", encoding);
      // The message starts at an odd RX offset, so absolute parity is wrong.
      const fragment = (from: number, to: number) =>
        rx(
          btoa(String.fromCharCode(...bytes.subarray(from, to))),
          String(1 + from),
          String(1 + to),
          String(1 + from),
          { ...message, messageLength: "6", fragmentOffset: String(from) },
        );
      const history = new ReceiveHistoryBuffer();
      history.append([fragment(0, 6)]);
      history.setLimits({ maxRecords: 1, maxBytes: 5 });
      const retained = history.items();
      const settings = { ...options, encoding, regex: false };
      expect(searchStream(retained, "BC", "text", settings)).toEqual({
        matches: [{ offset: "3", end: "7", itemIndex: 0 }],
      });
      const hex = encoding === "utf-16le" ? "00 42" : "41 00";
      expect(searchStream(retained, hex, "hex", settings)).toEqual({
        matches: [{ offset: "2", end: "4", itemIndex: 0 }],
      });
      const split = [fragment(1, 2), fragment(2, 3), fragment(3, 6)];
      expect(
        searchStream(split, "B[C]", "text", {
          ...options,
          encoding,
          direction: "rx",
        }),
      ).toEqual({
        matches: [
          {
            offset: "3",
            end: "7",
            itemIndex: 1,
            span: { lastItemIndex: 2, direction: "rx" },
          },
        ],
      });
      expect(searchStream([fragment(1, 5)], "B", "text", settings)).toEqual({
        matches: [{ offset: "3", end: "5", itemIndex: 0 }],
        partial: true,
      });
      const serial = rx(btoa(String.fromCharCode(...bytes)), "1", "7");
      expect(searchStream([serial], "ABC", "text", settings)).toEqual({
        matches: [{ offset: "1", end: "7", itemIndex: 0 }],
      });
    },
  );

  it("keeps the two search directions independent across message fragments", () => {
    const items = [txItem("tx"), first, txItem("tx", "5"), last()];
    expect(searchStream(items, "A[B]", "text", options).matches).toHaveLength(
      1,
    );
    expect(findNextStreamMatch(items, "41 42", "hex")).toEqual({
      offset: "0",
      end: "2",
      itemIndex: 1,
    });
    expect(
      searchStream(items, "oH", "text", { ...options, direction: "tx" })
        .matches,
    ).toHaveLength(1);
    expect(receiveEncodingSample(items)).toBe("AB");
    expect(receiveTextSample(items).bytes).toBe("AB");
  });

  it.each([
    [
      "new message",
      [
        complete,
        last({ messageId: "two", fragmentOffset: "0", messageLength: "1" }),
      ],
    ],
    ["different ID", [first, last({ messageId: "two" })]],
    ["different type", [first, last({ messageType: "other" })]],
    ["different length", [first, last({ messageLength: "4" })]],
    ["skipped fragment", [first, last({ fragmentOffset: "2" })]],
    ["declared end", [complete, last({ messageLength: "1" })]],
    [
      "empty message",
      [
        first,
        rx("", "1", "1", "2", { ...message, messageLength: "0" }),
        last(),
      ],
    ],
    ["message to stream", [first, rx("Qg==", "1", "2", "2")]],
    ["stream to message", [rx("QQ==", "0", "1"), last()]],
  ] as const)("keeps RX bytes separate at the boundary (%s)", (_, items) => {
    expect(searchStream(items, "A[B]", "text", options).matches).toEqual([]);
    expect(findNextStreamMatch(items, "41 42", "hex")).toBeNull();
    expect(receiveEncodingSample(items)).toBe("B");
    expect(receiveTextSample(items).bytes).toBe("B");
  });

  it("preserves overlapping matches and the first item's index across read blocks", () => {
    const items = [
      rx(btoa("AA"), "10", "12"),
      rx(btoa("AAA"), "12", "15", "2"),
    ];
    let previous: string | undefined;
    const matches = Array.from({ length: 4 }, () => {
      const next = findNextStreamMatch(items, "AAA", "text", previous);
      previous = next?.offset;
      return next;
    });
    expect(matches).toEqual([
      { offset: "10", end: "13", itemIndex: 0 },
      { offset: "11", end: "14", itemIndex: 0 },
      { offset: "12", end: "15", itemIndex: 1 },
      { offset: "10", end: "13", itemIndex: 0 },
    ]);
  });
  it("falls back to a matching prefix without losing a later complete match", () => {
    const items = [
      rx(btoa("ABABABAC"), "0", "8"),
      rx(btoa("ABABAC"), "8", "14", "2"),
    ];
    expect(findNextStreamMatch(items, "ABABAC", "text")).toEqual({
      offset: "2",
      end: "8",
      itemIndex: 0,
    });
    expect(findNextStreamMatch(items, "ABABAC", "text", "2")).toEqual({
      offset: "8",
      end: "14",
      itemIndex: 1,
    });
    expect(findNextStreamMatch(items, "ABABAC", "text", "8")).toEqual({
      offset: "2",
      end: "8",
      itemIndex: 0,
    });
  });
  it.each(["hostId", "instanceEpoch", "sessionId", "sessionEpoch"] as const)(
    "does not join a matching prefix across a different %s",
    (field) => {
      const next = rx("Qg==", "1", "2", "2");
      if (next.kind !== "source") throw new Error("Expected source");
      expect(
        findNextStreamMatch(
          [
            rx("QQ==", "0", "1"),
            { ...next, event: { ...next.event, [field]: "2" } },
          ],
          "AB",
          "text",
        ),
      ).toBeNull();
    },
  );
  it.each(["configuration_boundary", "lifecycle"] as const)(
    "does not join a matching prefix across a %s event",
    (kind) => {
      const before = rx("QQ==", "0", "1");
      if (before.kind !== "source") throw new Error("Expected source");
      const boundary: StreamItem =
        kind === "lifecycle"
          ? {
              kind: "source",
              event: { ...before.event, kind, payload: { state: "closed" } },
            }
          : {
              kind: "source",
              event: {
                ...before.event,
                kind,
                payload: {
                  revision: "2",
                  certainty: "confirmed",
                  receiptRef: {
                    hostId: "host",
                    kind: "operation",
                    id: "configuration",
                  },
                },
              },
            };
      expect(
        findNextStreamMatch(
          [before, boundary, rx("Qg==", "1", "2", "3")],
          "AB",
          "text",
        ),
      ).toBeNull();
    },
  );
  it("searches a long repeated prefix spanning multiple read blocks", () => {
    const items = Array.from({ length: 4 }, (_, index) =>
      rx(
        btoa("A".repeat(16384)),
        String(index * 16384),
        String((index + 1) * 16384),
        String(index + 1),
      ),
    );
    expect(
      findNextStreamMatch(items, "A".repeat(8191) + "B", "text"),
    ).toBeNull();
    expect(findNextStreamMatch(items, "A", "text", "65534")).toEqual({
      offset: "65535",
      end: "65536",
      itemIndex: 3,
    });
    expect(findNextStreamMatch(items, "A", "text", "65535")).toEqual({
      offset: "0",
      end: "1",
      itemIndex: 0,
    });
  });
  it("finds split UTF-8 at original byte offsets beyond JS safe integers", () => {
    expect(
      findNextStreamMatch(
        [
          rx("QeS4", "9007199254740993", "9007199254740996"),
          rx("rUI=", "9007199254740996", "9007199254740998", "2"),
        ],
        "中B",
        "text",
      ),
    ).toEqual({
      offset: "9007199254740994",
      end: "9007199254740998",
      itemIndex: 0,
    });
  });
  it("finds HEX bytes without changing original offsets", () => {
    expect(
      findNextStreamMatch([rx("AEFC/w==", "24", "28")], "41 42 ff", "hex"),
    ).toEqual({ offset: "25", end: "28", itemIndex: 0 });
  });
  it("does not manufacture a match across a reader gap", () => {
    const gap: StreamItem = {
      kind: "reader_gap",
      gap: {
        hostId: "host",
        instanceEpoch: "1",
        sessionId: "session",
        sessionEpoch: "1",
        reason: "reader_overflow",
        missingEventRange: { start: "2", end: "3" },
      },
    };
    expect(
      findNextStreamMatch(
        [rx("QQ==", "0", "1"), gap, rx("Qg==", "1", "2", "3")],
        "AB",
        "text",
      ),
    ).toBeNull();
  });
});
