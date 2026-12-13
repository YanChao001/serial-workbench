import type { MessageFragment, StreamItem } from "@serial-workbench/contracts";
import { beforeAll, expect, it } from "vitest";
import { bytesToBase64 } from "@/lib/base64";
import {
  createTextDecoder,
  encodeText,
  prepareTextEncoding,
} from "@/lib/text-encoding";
import type { CharacterRemapRules } from "./character-remap";
import { receiveEncodingSample, receiveTextSample } from "./encoding-sample";
import { projectMappedReceive } from "./mapped-receive";
import { createStreamRowTextDecoder } from "./stream-long-record";
import { txItem } from "./test-fixtures";

const absolute = 9_007_199_254_741_100n;
const rules: CharacterRemapRules = {
  newline: "lf",
  backspace: "apply",
  letterCase: "lower",
  replacements: [],
};

function rx(
  sequence: number,
  offset: number,
  bytes: string | Uint8Array,
  message?: MessageFragment,
) {
  const origin = txItem("tx");
  if (origin.kind !== "source") throw new Error("Missing source event fixture");
  const data =
    typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes;
  const start = absolute + BigInt(offset);
  return {
    kind: "source",
    event: {
      ...origin.event,
      kind: "rx",
      eventSeq: String(sequence),
      payload: {
        bytesBase64: bytesToBase64(data),
        byteStart: String(start),
        byteEnd: String(start + BigInt(data.length)),
        ...(message ? { message } : {}),
      },
    },
  } satisfies StreamItem;
}

function message(
  messageId: string,
  fragmentOffset: string,
  messageLength: string,
  messageType = "text",
): MessageFragment {
  return { messageId, fragmentOffset, messageLength, messageType };
}

beforeAll(() => prepareTextEncoding("gb18030"));

it.each(["utf-8", "gb18030", "utf-16le", "utf-16be"] as const)(
  "keeps every %s split pending only in its continuous segment",
  (encoding) => {
    const data = encodeText("😀", encoding);
    const texts = (items: StreamItem[]) =>
      projectMappedReceive(items, encoding, {
        ...rules,
        letterCase: "keep",
      }).rows.flatMap((row) =>
        row.kind === "rx" && row.result.ok ? [row.result.text] : [],
      );
    for (let cut = 1; cut < data.length; cut++) {
      const head = data.subarray(0, cut);
      const tail = data.subarray(cut);
      const first = rx(1, 0, head);
      const last = rx(3, cut, tail);
      const boundary = { ...first.event, eventSeq: "2" };
      const row = createStreamRowTextDecoder(encoding);
      expect(row.present(first.event, false).text).toBe("");
      expect(row.present(last.event, false).text).toBe("😀");
      expect(texts([first])).toEqual([""]);
      expect(texts([first, last])).toEqual(["😀"]);
      const interrupted: Record<string, StreamItem[]> = {
        seek: [first, rx(1, 0, tail)],
        epoch: [
          first,
          { ...last, event: { ...last.event, sessionEpoch: "2" } },
        ],
        configuration: [
          first,
          { ...last, event: { ...last.event, configurationRevision: "2" } },
        ],
        disconnect: [
          first,
          {
            kind: "source",
            event: {
              ...boundary,
              kind: "lifecycle",
              payload: { state: "disconnected" },
            },
          },
          last,
        ],
        sourceGap: [
          first,
          {
            kind: "source",
            event: {
              ...boundary,
              kind: "gap",
              payload: { reason: "backend_loss", knownExtent: false },
            },
          },
          last,
        ],
        readerGap: [
          first,
          {
            kind: "reader_gap",
            gap: {
              hostId: boundary.hostId,
              instanceEpoch: boundary.instanceEpoch,
              sessionId: boundary.sessionId,
              sessionEpoch: boundary.sessionEpoch,
              reason: "reader_overflow",
              missingEventRange: { start: "2", end: "3" },
            },
          },
          last,
        ],
      };
      const isolated = [
        createTextDecoder(encoding).decode(head),
        createTextDecoder(encoding).decode(tail, { stream: true }),
      ];
      row.present(first.event, true);
      row.reset();
      expect(row.present(last.event, false).text).toBe(isolated[1]);
      for (const [reason, items] of Object.entries(interrupted)) {
        const note = `${reason} at byte ${cut}`;
        expect(texts(items), note).toEqual(isolated);
        expect(receiveEncodingSample(items), note).toBe(
          String.fromCharCode(...tail),
        );
        expect(receiveTextSample(items).bytes, note).toBe(
          String.fromCharCode(...tail),
        );
      }
    }
  },
);

it("uses the same clock and message fragment boundaries for mapped detection and text", () => {
  const head = rx(1, 0, "A", message("id", "0", "3"));
  const tail = rx(2, 1, "B", message("id", "1", "3"));
  const otherClock = {
    ...tail,
    event: { ...tail.event, time: { ...tail.event.time, clockId: "other" } },
  };
  expect(receiveTextSample([head, tail]).bytes).toBe("AB");
  expect(receiveEncodingSample([head, otherClock])).toBe("AB");
  for (const after of [otherClock, rx(2, 1, "B", message("id", "2", "3"))]) {
    expect(receiveTextSample([head, after]).bytes).toBe("B");
    expect(
      projectMappedReceive([head, after], "utf-8", rules).rows,
    ).toHaveLength(2);
  }
});

it("combines contiguous UTF-8, newline and backspace fragments without crossing a separate message", () => {
  const input = [
    rx(1, 0, Uint8Array.of(0xc3), message("a", "0", "5")),
    rx(2, 1, Uint8Array.of(0x89, 0x58, 0x08, 0x0d), message("a", "1", "5")),
    rx(3, 5, "\nQ", message("b", "0", "2")),
    rx(4, 7, "A\bB", message("c", "0", "3", "binary")),
    rx(5, 10, "Z\bA"),
    rx(6, 15, "\bC"),
  ];
  expect(projectMappedReceive(input, "utf-8", rules)).toMatchObject({
    limited: false,
    rows: [
      {
        start: String(absolute),
        end: String(absolute + 5n),
        firstItem: 0,
        firstEvent: "1",
        lastEvent: "2",
        result: { ok: true, text: "é\n" },
      },
      { firstEvent: "3", lastEvent: "3", result: { ok: true, text: "\nq" } },
      { firstEvent: "5", lastEvent: "5", result: { ok: true, text: "a" } },
      { firstEvent: "6", lastEvent: "6", result: { ok: true, text: "c" } },
    ],
  });
});

it("does not discard terminal codec errors for a complete message or flush an open fragment", () => {
  const input = [
    rx(1, 0, "A", message("one", "0", "1")),
    rx(2, 1, "B", message("two", "0", "2")),
  ];
  expect(projectMappedReceive(input, "utf-16le", rules).rows).toMatchObject([
    { result: { ok: true, text: "\ufffd" } },
    { result: { ok: true, text: "" } },
  ]);
});

it("bounds the source projection and preserves high-offset raw locations when expansion exceeds the display limit", () => {
  const length = 65_537;
  const input = [rx(1, 0, "Z".repeat(length))];
  const projection = projectMappedReceive(input, "utf-8", {
    ...rules,
    replacements: [{ source: "Z", replacement: "x".repeat(32) }],
  });
  expect(projection).toMatchObject({
    limited: true,
    rows: [
      {
        firstItem: 0,
        start: String(absolute + 1n),
        end: String(absolute + BigInt(length)),
        result: { ok: false, code: "output" },
      },
    ],
  });
});

it("keeps UTF-16 code units aligned when the recent window starts at an odd byte", () => {
  const input = new Uint8Array(65_537);
  for (let index = 0; index < input.length; index += 2) input[index] = 65;
  expect(
    projectMappedReceive([rx(1, 0, input)], "utf-16le", rules),
  ).toMatchObject({
    limited: true,
    rows: [
      {
        start: String(absolute + 2n),
        end: String(absolute + BigInt(input.length)),
        result: { ok: true, text: "a".repeat(32_767) },
      },
    ],
  });
});
