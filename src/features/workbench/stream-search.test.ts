import { expect, it } from "vitest";
import type { StreamItem } from "@serial-workbench/contracts";
import { txItem } from "./test-fixtures";
import { searchStream } from "./stream-search";
import { streamTextMatch } from "./stream-highlight-text";
import { encodeText, prepareTextEncoding } from "@/lib/text-encoding";

it("finds GBK and UTF-16 text across receive chunks with original byte offsets", async () => {
  await prepareTextEncoding("gbk");
  for (const encoding of ["gbk", "utf-16le", "utf-16be"] as const) {
    const bytes = encodeText("A你好B", encoding);
    const items = [rx(bytes.slice(0, 2)), rx(bytes.slice(2), "2")];
    const result = searchStream(items, "你好", "text", {
      ...options,
      encoding,
    });
    const start = encoding === "gbk" ? "1" : "2";
    expect(result.matches).toEqual([
      {
        offset: start,
        end: String(Number(start) + 4),
        itemIndex: encoding === "gbk" ? 0 : 1,
      },
    ]);
    expect(
      streamTextMatch(
        "A你好B",
        encoding,
        0n,
        BigInt(bytes.length),
        result.matches[0]!,
        items,
        [0, 1],
      ),
    ).toEqual({ start: 1, end: 3 });
  }
});

it("maps only the visible page and refuses an ambiguous partial character", () => {
  const start = 9007199254740993n;
  const items = [rx(encodeText("x中🔋end", "utf-8"), String(start))];
  const match = {
    itemIndex: 0,
    offset: String(start + 8n),
    end: String(start + 11n),
  };
  expect(
    streamTextMatch(
      "🔋end",
      "utf-8",
      start + 4n,
      start + 11n,
      match,
      items,
      [0],
    ),
  ).toEqual({ start: 2, end: 5 });
  expect(
    streamTextMatch("x中", "utf-8", start, start + 4n, match, items, [0]),
  ).toBeUndefined();
  expect(
    streamTextMatch(
      "中🔋end",
      "utf-8",
      start + 2n,
      start + 11n,
      match,
      items,
      [0],
    ),
  ).toBeUndefined();
});

const options = { caseSensitive: false, wholeWord: false, regex: false };
function rx(bytes: Uint8Array, start = "0"): StreamItem {
  const template = txItem("tx");
  if (template.kind !== "source") throw new Error("Expected source fixture");
  return {
    kind: "source",
    event: {
      ...template.event,
      kind: "rx",
      payload: {
        bytesBase64: btoa(String.fromCharCode(...bytes)),
        byteStart: start,
        byteEnd: (BigInt(start) + BigInt(bytes.length)).toString(),
      },
    },
  };
}
const text = (value: string, start?: string) =>
  rx(new TextEncoder().encode(value), start);

it.each([
  ["utf-8", "中"],
  ["gbk", "中"],
  ["gb18030", "😀"],
  ["big5", "中"],
  ["shift-jis", "日"],
  ["utf-16le", "😀"],
  ["utf-16be", "😀"],
] as const)(
  "keeps prefix matches until a split %s character is complete",
  async (encoding, character) => {
    await prepareTextEncoding(encoding);
    const settings = { ...options, encoding };
    const prefix = encodeText("A", encoding).length;
    const bytes = encodeText("A" + character, encoding);
    for (let cut = prefix + 1; cut < bytes.length; cut++) {
      const head = rx(bytes.subarray(0, cut));
      expect(searchStream([head], "A", "text", settings)).toEqual({
        matches: [{ offset: "0", end: String(prefix), itemIndex: 0 }],
        partial: true,
      });
      expect(searchStream([head], character, "text", settings)).toEqual({
        matches: [],
        partial: true,
      });
      const tail = rx(bytes.subarray(cut), String(cut));
      expect(searchStream([head, tail], character, "text", settings)).toEqual({
        matches: [
          { offset: String(prefix), end: String(bytes.length), itemIndex: 0 },
        ],
      });
    }
  },
);

it("keeps BOM offsets and raw HEX searchable across an incomplete text boundary", () => {
  const head = rx(Uint8Array.of(0xef, 0xbb, 0xbf, 0x41, 0xe4, 0xb8));
  const next = text("B", "7");
  expect(searchStream([head, next], "B", "text", options)).toEqual({
    matches: [{ offset: "7", end: "8", itemIndex: 1 }],
    partial: true,
  });
  expect(searchStream([head], "E4 B8", "hex", options)).toEqual({
    matches: [{ offset: "4", end: "6", itemIndex: 0 }],
  });
  const tail = rx(Uint8Array.of(0xad), "6");
  expect(searchStream([head, tail], "A中", "text", options)).toEqual({
    matches: [{ offset: "3", end: "7", itemIndex: 0 }],
  });
});

it("finds case-insensitive words and excludes Unicode word prefixes and suffixes", () => {
  const items = [text("Cat cats 中cat cat中 CAT")];
  expect(searchStream(items, "cat", "text", options).matches).toHaveLength(5);
  expect(
    searchStream(items, "cat", "text", {
      ...options,
      wholeWord: true,
    }).matches.map((m) => m.offset),
  ).toEqual(["0", "23"]);
  expect(
    searchStream(items, "Cat", "text", { ...options, caseSensitive: true })
      .matches,
  ).toHaveLength(1);
});
it("maps regex UTF-16 indexes to exact UTF-8 offsets across read chunks and beyond safe integers", () => {
  const bytes = new TextEncoder().encode("A😀中B");
  const start = 9007199254740993n;
  const items = [
    rx(bytes.slice(0, 3), String(start)),
    rx(bytes.slice(3), String(start + 3n)),
  ];
  expect(
    searchStream(items, "😀.B", "text", { ...options, regex: true }).matches,
  ).toEqual([
    { offset: String(start + 1n), end: String(start + 9n), itemIndex: 0 },
  ]);
});
it("never matches across a gap or a configuration change", () => {
  const a = text("A"),
    b = text("B", "1");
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
    searchStream([a, gap, b], "A.B|AB", "text", { ...options, regex: true })
      .matches,
  ).toEqual([]);
  if (b.kind !== "source") throw new Error("Expected source");
  b.event.configurationRevision = "2";
  expect(searchStream([a, b], "AB", "text", options).matches).toEqual([]);
});
it("handles zero-width patterns, invalid patterns and non-UTF-8 HEX search", () => {
  expect(
    searchStream(
      [rx(new Uint8Array([239, 187, 191, 65]))],
      "A",
      "text",
      options,
    ).matches,
  ).toEqual([{ offset: "3", end: "4", itemIndex: 0 }]);
  expect(
    searchStream([text("😀")], "(?=.)", "text", { ...options, regex: true })
      .matches,
  ).toEqual([]);
  expect(
    searchStream([text("a")], "[", "text", { ...options, regex: true }).error,
  ).toBe("syntax");
  const items = [rx(new Uint8Array([255, 65, 0]))];
  expect(searchStream(items, "ff 41", "hex", options).matches).toEqual([
    { offset: "0", end: "2", itemIndex: 0 },
  ]);
  expect(searchStream(items, "A", "text", options).error).toBe("encoding");
});

it("tracks the full cross-record match span independently for receive and send", () => {
  const template = txItem("tx");
  if (template.kind !== "source" || template.event.kind !== "tx")
    throw new Error("Missing TX fixture");
  const outgoing: StreamItem = {
    kind: "source",
    event: {
      ...template.event,
      payload: {
        ...template.event.payload,
        bytesBase64: "QUJD",
        byteStart: "0",
        byteEnd: "3",
      },
    },
  };
  const items = [text("AB"), outgoing, text("C", "2"), text("other", "3")];
  expect(
    searchStream(items, "A.C", "text", {
      ...options,
      direction: "all",
      regex: true,
    }).matches,
  ).toEqual([
    {
      offset: "0",
      end: "3",
      itemIndex: 0,
      span: { lastItemIndex: 2, direction: "rx" },
    },
    {
      offset: "0",
      end: "3",
      itemIndex: 1,
      span: { lastItemIndex: 1, direction: "tx" },
    },
  ]);
  expect(
    searchStream(items, "41 42 43", "hex", { ...options, direction: "rx" })
      .matches,
  ).toEqual([
    {
      offset: "0",
      end: "3",
      itemIndex: 0,
      span: { lastItemIndex: 2, direction: "rx" },
    },
  ]);
  expect(
    searchStream(items, "ABC", "text", { ...options, direction: "tx" }).matches,
  ).toHaveLength(1);
});

it("signals that coverage is incomplete when decoding or result limits omit records", () => {
  const bad = rx(Uint8Array.of(255), "99");
  const result = searchStream([text("A"), bad], "A", "text", {
    ...options,
    direction: "all",
  });
  expect(result.matches).toHaveLength(1);
  expect(result.partial).toBe(true);
  const capped = searchStream([text("A".repeat(10001))], "A", "text", {
    ...options,
    direction: "rx",
  });
  expect(capped.matches).toHaveLength(10000);
  expect(capped.partial).toBe(true);
});

it("interprets transmit text using the transmit encoding", () => {
  const template = txItem("tx");
  if (template.kind !== "source" || template.event.kind !== "tx")
    throw new Error("Missing TX fixture");
  const bytes = encodeText("中文", "utf-16le");
  const outgoing: StreamItem = {
    kind: "source",
    event: {
      ...template.event,
      payload: {
        ...template.event.payload,
        bytesBase64: btoa(String.fromCharCode(...bytes)),
        byteStart: "1",
        byteEnd: "5",
      },
    },
  };
  expect(
    searchStream([text("中文"), outgoing], "中文", "text", {
      ...options,
      direction: "all",
      encoding: "utf-8",
      transmitEncoding: "utf-16le",
    }).matches,
  ).toEqual([
    {
      offset: "0",
      end: "6",
      itemIndex: 0,
      span: { lastItemIndex: 0, direction: "rx" },
    },
    {
      offset: "1",
      end: "5",
      itemIndex: 1,
      span: { lastItemIndex: 1, direction: "tx" },
    },
  ]);
});
