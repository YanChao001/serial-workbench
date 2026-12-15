import { expect, it, vi } from "vitest";
import type { HistoryStreamItem } from "@/lib/receive-history";
import * as base64 from "@/lib/base64";
import { createAnsiCast } from "./ansi-cast";
import { ansiReceiveTail, createAnsiBatchDecoder } from "./ansi-receive";
import {
  collectLongStreamRecords,
  createStreamRowTextDecoder,
  LONG_RECORD_PAGE_BYTES,
  presentLongRecordPage,
} from "./stream-long-record";
import { projectStreamItems } from "./stream-model";
import { txItem } from "./test-fixtures";

const address = 9_007_199_254_741_025n;
function packet(
  data: Uint8Array,
  offset: number,
  declared: bigint,
  sequence: string,
) {
  const source = txItem("tx");
  if (source.kind !== "source") throw new Error("Missing fixture");
  return {
    kind: "source",
    displayRecord: "test-record",
    event: {
      ...source.event,
      eventSeq: sequence,
      kind: "rx",
      payload: {
        bytesBase64: base64.bytesToBase64(data),
        byteStart: (address + BigInt(offset)).toString(),
        byteEnd: (address + BigInt(offset + data.length)).toString(),
        message: {
          messageId: "message",
          messageType: "test",
          fragmentOffset: String(offset),
          messageLength: declared.toString(),
        },
      },
    },
  } satisfies HistoryStreamItem;
}

it("exports ANSI geometry at write boundaries without breaking UTF-8 or duplicating resizes", () => {
  const cast = createAnsiCast();
  const first = { cols: 80, rows: 24 };
  const next = { cols: 100, rows: 30 };
  const packets = ansiReceiveTail([
    packet(Uint8Array.of(65, 0xe4), 0, 5n, "1"),
    packet(Uint8Array.of(0xb8, 0xad, 66), 2, 5n, "2"),
  ]);
  cast.observe(next, 0);
  expect(cast.serialize(packets, "utf-8")).toBeUndefined();
  cast.observe(first, 1);
  cast.observe(first, 1);
  cast.observe(next, 1);
  cast.observe(next, 1);
  cast.observe(next, 2);
  const text = cast.serialize(packets, "utf-8")!;
  expect(text.endsWith("\n")).toBe(true);
  const events = text
    .trim()
    .split("\n")
    .map((line): unknown => JSON.parse(line));
  expect(events).toEqual([
    { version: 2, width: 80, height: 24 },
    [0, "o", "A"],
    [expect.any(Number), "r", "100x30"],
    [expect.any(Number), "o", "中B"],
  ]);
  expect(cast.serialize(packets, "utf-8")).toBe(text);
});

it("rejects an overfull ANSI timeline instead of silently dropping the tail", () => {
  const cast = createAnsiCast();
  const packets = ansiReceiveTail([packet(Uint8Array.of(65), 0, 1n, "1")]);
  for (let i = 0; i < 16384; i++)
    cast.observe({ cols: 80 + (i % 2), rows: 24 }, 1);
  expect(cast.serialize(packets, "utf-8")).toBeDefined();
  cast.observe({ cols: 80, rows: 24 }, 1);
  expect(cast.serialize(packets, "utf-8")).toBeUndefined();
});

it("preserves raw ANSI events only for the same session, configuration and entire retained range", () => {
  const a = packet(Uint8Array.of(65), 0, 2n, "1");
  const b = packet(Uint8Array.of(66), 1, 2n, "2");
  const whole = packet(Uint8Array.of(65, 66), 0, 2n, "2");
  expect(ansiReceiveTail([whole], [a, b])).toEqual([a.event, b.event]);
  expect(ansiReceiveTail([whole], [b])).toEqual([whole.event]);
  expect(ansiReceiveTail([whole], [a])).toEqual([whole.event]);
  for (const field of [
    "sessionEpoch",
    "configurationRevision",
    "instanceEpoch",
  ] as const) {
    const changed = [a, b].map((item) => ({
      ...item,
      event: { ...item.event, [field]: "987654321" },
    }));
    expect(ansiReceiveTail([whole], changed)).toEqual([whole.event]);
  }
});

function adjacentMessages() {
  const first = packet(Uint8Array.of(65, 0xe4), 0, 2n, "1");
  const next = packet(Uint8Array.of(0xb8, 0xad, 66), 2, 3n, "2");
  next.event.payload.message.messageId = "next";
  next.event.payload.message.fragmentOffset = "0";
  return [first, next] as const;
}

it("finishes each complete message without combining bytes from adjacent messages", () => {
  const [first, next] = adjacentMessages();
  const decoder = createStreamRowTextDecoder("utf-8");
  expect(decoder.present(first.event, false).text).toBe("A\uFFFD");
  expect(decoder.present(next.event, false).text).toBe("\uFFFD\uFFFDB");
});

it("preserves both ANSI messages but never joins their incomplete characters", () => {
  const packets = ansiReceiveTail(adjacentMessages());
  expect(createAnsiBatchDecoder("utf-8")(packets, 0)).toEqual({
    text: "A\uFFFD\uFFFD\uFFFDB",
    offset: 2,
  });
});

it("keeps an unfinished serial character across successive ANSI writes", () => {
  const packets = ansiReceiveTail(adjacentMessages()).map((event) => ({
    ...event,
    payload: { ...event.payload, message: undefined },
  }));
  const decode = createAnsiBatchDecoder("utf-8");
  const first = decode(packets.slice(0, 1), 0);
  expect(first).toEqual({ text: "A", offset: 1 });
  expect(decode(packets, first.offset)).toEqual({ text: "中B", offset: 2 });
});

it("holds an incomplete character until the last fragment at a full-width offset", () => {
  const length = 9_007_199_254_740_993n;
  const first = packet(Uint8Array.of(0xe4, 0xb8), 0, length, "1").event;
  const last = packet(Uint8Array.of(0xad), 2, length, "2").event;
  first.payload.message.fragmentOffset = String(length - 3n);
  last.payload.message.fragmentOffset = String(length - 1n);
  const decoder = createStreamRowTextDecoder("utf-8");
  expect(decoder.present(first, false).text).toBe("");
  expect(decoder.present(last, false).text).toBe("中");
});

it.each([false, true])(
  "decodes split UTF-8 only within one message (folded=%s)",
  (folded) => {
    const head = packet(Uint8Array.of(0xe4), 0, 3n, "1").event;
    const tail = packet(Uint8Array.of(0xb8, 0xad), 1, 3n, "2").event;
    const decoder = createStreamRowTextDecoder("utf-8");
    decoder.present(head, folded);
    expect(decoder.present(tail, false).text).toBe("中");
    decoder.reset();
    decoder.present(head, folded);
    tail.payload.message.messageId = "other";
    tail.payload.message.fragmentOffset = "0";
    tail.payload.message.messageLength = "2";
    expect(decoder.present(tail, false).text).toBe("\uFFFD\uFFFD");
  },
);

it("pages a long retained message and decodes UTF-8 across the page boundary", () => {
  const start = new Uint8Array(LONG_RECORD_PAGE_BYTES).fill(65);
  start[start.length - 1] = 0xe4;
  const end = Uint8Array.of(0xb8, 0xad, 90);
  const count = BigInt(start.length + end.length);
  const items = [
    packet(start, 0, count, "1"),
    packet(end, start.length, count, "2"),
  ];
  const long = collectLongStreamRecords(projectStreamItems(items), items);
  const record = long.get(0);
  if (!record) throw new Error("Missing long message");
  expect(long.get(1)).toBe(record);
  expect(record.end - record.offset).toBe(count);
  const first = presentLongRecordPage(record, 0, "text", "utf-8");
  expect(first.text).toBe("A".repeat(LONG_RECORD_PAGE_BYTES - 1));
  expect(first.hex).toBe("");
  const last = presentLongRecordPage(record, 1, "split", "utf-8");
  expect(last).toEqual({
    offset: address + BigInt(LONG_RECORD_PAGE_BYTES),
    end: address + count,
    text: "中Z",
    hex: "B8 AD 5A",
  });
  const packets = ansiReceiveTail(items);
  const decode = createAnsiBatchDecoder("utf-8");
  expect(decode(packets, 0)).toEqual({ text: first.text, offset: 1 });
  expect(decode(packets, 1)).toEqual({ text: last.text, offset: 2 });
});

it("does not flush an unfinished message as a broken character when displaying its current last page", () => {
  const declared = BigInt(LONG_RECORD_PAGE_BYTES + 1);
  const items = [packet(Uint8Array.of(65, 0xf0, 0x9f), 0, declared, "1")];
  const page = () => {
    const record = collectLongStreamRecords(
      projectStreamItems(items),
      items,
    ).get(0)!;
    return presentLongRecordPage(record, 0, "split", "utf-8");
  };
  expect(page()).toMatchObject({ text: "A", hex: "41 F0 9F" });
  items.push(packet(Uint8Array.of(0x98, 0x80), 3, declared, "2"));
  expect(page()).toMatchObject({ text: "A😀", hex: "41 F0 9F 98 80" });
});

it("flushes a truncated character at the declared end of a retained long message", () => {
  const length = BigInt(LONG_RECORD_PAGE_BYTES + 1);
  const items = [
    packet(Uint8Array.of(65, 0xe4), LONG_RECORD_PAGE_BYTES - 1, length, "1"),
  ];
  const record = collectLongStreamRecords(projectStreamItems(items), items).get(
    0,
  )!;
  expect(presentLongRecordPage(record, 0, "split", "utf-8")).toMatchObject({
    text: "A\uFFFD",
    hex: "41 E4",
  });
});

it("summarizes a declared full-width length without joining or allocating missing data", () => {
  const declared = 18_446_744_073_709_551_614n;
  const head = packet(Uint8Array.of(65), 0, declared, "1");
  const tail = packet(Uint8Array.of(66), 3, declared, "3");
  const items = [head, tail];
  const long = collectLongStreamRecords(projectStreamItems(items), items);
  const record = long.get(0);
  if (!record) throw new Error("Missing retained fragment");
  expect(long.get(1)).not.toBe(record);
  expect(record.message?.messageLength).toBe(declared.toString());
  expect(presentLongRecordPage(record, 0, "hex", "utf-8")).toEqual({
    offset: address,
    end: address + 1n,
    text: "",
    hex: "41",
  });
});

it("reads only the UTF-8 lookbehind for a late page, preserving an interior BOM and exact HEX", () => {
  const prefix = new Uint8Array(LONG_RECORD_PAGE_BYTES * 8).fill(0x41);
  prefix.set([0xef, 0xbb, 0xbf]);
  prefix.set([0xf0, 0x9f, 0xa7], prefix.length - 3);
  const tail = Uint8Array.of(0xaa, 0xef, 0xbb, 0xbf, 0xe2, 0x28, 0xa1, 0xf0);
  const total = BigInt(prefix.length + tail.length);
  const items = [
    packet(prefix.subarray(0, prefix.length - 2), 0, total, "1"),
    packet(prefix.subarray(prefix.length - 2), prefix.length - 2, total, "2"),
    packet(tail, prefix.length, total, "3"),
  ];
  const record = collectLongStreamRecords(projectStreamItems(items), items).get(
    0,
  );
  if (!record) throw new Error("Missing long message");
  const decoder = new TextDecoder();
  decoder.decode(prefix, { stream: true });
  const expected = decoder.decode(tail);

  const decode = vi.spyOn(base64, "base64ToBytes");
  try {
    expect(presentLongRecordPage(record, 8, "split", "utf-8")).toEqual({
      offset: address + BigInt(prefix.length),
      end: address + total,
      text: expected,
      hex: "AA EF BB BF E2 28 A1 F0",
    });
    const decoded = decode.mock.calls.reduce(
      (length, [encoded]) => length + encoded.length,
      0,
    );
    expect(decoded).toBeGreaterThan(0);
    expect(decoded).toBeLessThanOrEqual(24);
  } finally {
    decode.mockRestore();
  }
});

it.each(["utf-16le", "utf-16be"] as const)(
  "realigns a retained %s message after an odd-byte seek without changing HEX or dropping a split surrogate",
  (encoding) => {
    const bytes = new Uint8Array(LONG_RECORD_PAGE_BYTES + 1);
    bytes[0] = 0xaa;
    const view = new DataView(bytes.buffer);
    const little = encoding === "utf-16le";
    for (let index = 1; index < bytes.length - 4; index += 2)
      view.setUint16(index, 0x41, little);
    view.setUint16(bytes.length - 4, 0xd83d, little);
    view.setUint16(bytes.length - 2, 0xde00, little);
    const retained = packet(bytes, 1, BigInt(bytes.length + 1), "2");
    const record = collectLongStreamRecords(projectStreamItems([retained]), [
      retained,
    ]).get(0)!;
    const expected = "A".repeat((bytes.length - 5) / 2);
    expect(presentLongRecordPage(record, 1, "text", encoding).text).toBe("😀");
    const first = presentLongRecordPage(record, 0, "split", encoding);
    expect(first.text).toBe(expected);
    expect(first.hex.startsWith("AA ")).toBe(true);
    const row = createStreamRowTextDecoder(encoding).present(
      retained.event,
      false,
    );
    expect(row.text).toBe(expected + "😀");
    expect(row.bytes?.[0]).toBe(0xaa);
  },
);

it.each(["utf-16le", "utf-16be"] as const)(
  "continues a %s surrogate across pages without rescanning the prefix",
  (encoding) => {
    const littleEndian = encoding === "utf-16le";
    const prefix = new Uint8Array(LONG_RECORD_PAGE_BYTES * 3);
    const view = new DataView(prefix.buffer);
    view.setUint16(0, 0xfeff, littleEndian);
    view.setUint16(prefix.length - 2, 0xd83e, littleEndian);
    const tail = new Uint8Array(4);
    const tailView = new DataView(tail.buffer);
    tailView.setUint16(0, 0xddea, littleEndian);
    tailView.setUint16(2, 0xfeff, littleEndian);
    const total = BigInt(prefix.length + tail.length);
    const items = [
      packet(prefix, 0, total, "1"),
      packet(tail, prefix.length, total, "2"),
    ];
    const record = collectLongStreamRecords(
      projectStreamItems(items),
      items,
    ).get(0);
    if (!record) throw new Error("Missing long message");
    const decode = vi.spyOn(base64, "base64ToBytes");
    try {
      expect(presentLongRecordPage(record, 3, "text", encoding).text).toBe(
        "🧪\uFEFF",
      );
      expect(decode).toHaveBeenCalled();
      expect(
        decode.mock.calls.reduce(
          (length, [encoded]) => length + encoded.length,
          0,
        ),
      ).toBeLessThanOrEqual(12);
    } finally {
      decode.mockRestore();
    }
  },
);

it.each([
  ["ascii", "A\uFFFD"],
  ["latin1", "A\u00E9"],
] as const)(
  "reads %s from a late page without decoding preceding bytes",
  (encoding, expected) => {
    const prefix = new Uint8Array(LONG_RECORD_PAGE_BYTES * 2);
    const tail = Uint8Array.of(0x41, 0xe9);
    const total = BigInt(prefix.length + tail.length);
    const items = [
      packet(prefix, 0, total, "1"),
      packet(tail, prefix.length, total, "2"),
    ];
    const record = collectLongStreamRecords(
      projectStreamItems(items),
      items,
    ).get(0);
    if (!record) throw new Error("Missing long message");
    const decode = vi.spyOn(base64, "base64ToBytes");
    try {
      expect(presentLongRecordPage(record, 2, "text", encoding).text).toBe(
        expected,
      );
      expect(decode.mock.calls).toEqual([["Qek="]]);
    } finally {
      decode.mockRestore();
    }
  },
);
