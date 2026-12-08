import type {
  MessageFragment,
  StreamItem,
  TerminalMode,
  TextEncoding,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import type { HistoryStreamItem } from "@/lib/receive-history";
import { createTextDecoder } from "@/lib/text-encoding";
import { decodeBytes, sliceRawBytes, streamSourceKey } from "./stream-model";

export const LONG_RECORD_PAGE_BYTES = 65_536;
export type LongRecordMode = TerminalMode | "split";
const INLINE_BYTES = BigInt(LONG_RECORD_PAGE_BYTES);
// UTF-16 字节页对齐到码元，只需要回看前一个码元以接续代理对。
const PAGE_LOOKBEHIND: Partial<Record<TextEncoding, bigint>> = {
  "utf-8": 4n,
  "utf-16le": 2n,
  "utf-16be": 2n,
  ascii: 0n,
  latin1: 0n,
};

/** 折叠正文按页读取，只有后续短记录才需要延续前文的解码状态。 */
export function createStreamRowTextDecoder(encoding: TextEncoding) {
  let decoder: ReturnType<typeof createTextDecoder> | undefined;
  const deferred: string[] = [];
  return {
    reset() {
      decoder = undefined;
      deferred.length = 0;
    },
    present(bytesBase64: string, folded: boolean) {
      if (folded) {
        deferred.push(bytesBase64);
        return { text: "", bytes: undefined };
      }
      decoder ??= createTextDecoder(encoding);
      for (const encoded of deferred) {
        decoder.decode(decodeBytes(encoded), { stream: true });
      }
      deferred.length = 0;
      const bytes = decodeBytes(bytesBase64);
      return { text: decoder.decode(bytes, { stream: true }), bytes };
    },
  };
}

type RawPart = {
  itemIndex: number;
  bytesBase64: string;
  offset: bigint;
  end: bigint;
};

export type LongStreamRecord = {
  key: string;
  offset: bigint;
  end: bigint;
  message?: MessageFragment;
  parts: readonly RawPart[];
};

type AccumulatingRecord = Omit<LongStreamRecord, "parts"> & {
  owner: string;
  nextFragment?: bigint;
  parts: RawPart[];
};

export function collectLongStreamRecords(
  projected: readonly { item: StreamItem; itemIndex: number }[],
  displayed: readonly HistoryStreamItem[],
): ReadonlyMap<number, LongStreamRecord> {
  const long = new Map<number, LongStreamRecord>();
  let current: AccumulatingRecord | undefined;
  function finish() {
    if (
      current &&
      (current.end - current.offset > INLINE_BYTES ||
        (current.message &&
          BigInt(current.message.messageLength) > INLINE_BYTES))
    ) {
      for (const { itemIndex } of current.parts) long.set(itemIndex, current);
    }
    current = undefined;
  }

  for (const { item, itemIndex } of projected) {
    const event = item.kind === "source" ? item.event : undefined;
    if (
      !event ||
      (event.kind !== "rx" && event.kind !== "tx" && event.kind !== "tx_intent")
    ) {
      finish();
      continue;
    }
    const { byteStart, byteEnd, bytesBase64 } = event.payload;
    const offset = BigInt(byteStart);
    const end = BigInt(byteEnd);
    const message = event.kind === "rx" ? event.payload.message : undefined;
    const fragment = message ? BigInt(message.fragmentOffset) : undefined;
    const group =
      event.kind === "rx" ? displayed[itemIndex]?.displayRecord : undefined;
    const owner = JSON.stringify([
      streamSourceKey(event),
      event.configurationRevision,
      event.time.clockId,
      event.kind,
      message?.messageId ?? group ?? event.eventSeq,
      message?.messageId,
      message?.messageType,
      message?.messageLength,
    ]);
    if (
      !current ||
      current.owner !== owner ||
      current.end !== offset ||
      current.nextFragment !== fragment
    ) {
      finish();
      current = {
        key: JSON.stringify([owner, byteStart]),
        owner,
        offset,
        end,
        message,
        parts: [],
      };
    }
    current.parts.push({ itemIndex, bytesBase64, offset, end });
    current.end = end;
    current.nextFragment =
      fragment === undefined ? undefined : fragment + end - offset;
  }
  finish();
  return long;
}

export function presentLongRecordPage(
  record: LongStreamRecord,
  page: number,
  mode: LongRecordMode,
  encoding: TextEncoding,
) {
  const offset = record.offset + BigInt(page) * INLINE_BYTES;
  const lastOffset = offset + INLINE_BYTES;
  const end = lastOffset < record.end ? lastOffset : record.end;
  if (offset >= end) return { offset, end, text: "", hex: "" };
  const lookbehind =
    offset > record.offset ? PAGE_LOOKBEHIND[encoding] : undefined;
  const decoder =
    mode === "hex"
      ? undefined
      : createTextDecoder(encoding, { ignoreBOM: lookbehind !== undefined });
  const decodeFrom = !decoder
    ? offset
    : lookbehind !== undefined
      ? offset - lookbehind
      : record.offset;
  const bytes =
    mode === "text" ? undefined : new Uint8Array(Number(end - offset));
  const texts: string[] = [];
  for (const part of record.parts) {
    if (part.offset >= end) break;
    if (part.end <= decodeFrom) continue;
    const start = part.offset > decodeFrom ? part.offset : decodeFrom;
    const stop = part.end < end ? part.end : end;
    const from = Number(start - part.offset);
    const to = Number(stop - part.offset);
    const data =
      sliceRawBytes(part.bytesBase64, part.end - part.offset, from, to) ??
      decodeBytes(part.bytesBase64).subarray(from, to);
    const displayStart = start > offset ? start : offset;
    const prefixLength = Number(displayStart - start);
    if (prefixLength > 0)
      decoder?.decode(data.subarray(0, prefixLength), { stream: true });
    if (stop <= offset) continue;
    const slice = data.subarray(prefixLength);
    if (decoder)
      texts.push(decoder.decode(slice, { stream: stop !== record.end }));
    bytes?.set(slice, Number(displayStart - offset));
  }
  return {
    offset,
    end,
    text: texts.join(""),
    hex: bytes ? formatHex(bytes) : "",
  };
}

// Resolve only explicitly opened HEX pages; a folded record cannot be copied through adjacent selection.
export function visibleLongRecordPages<
  T extends {
    longRecord?: LongStreamRecord;
    hexSource?: string;
    offset?: string;
    byteEnd?: string;
    hex?: string;
  },
>(rows: readonly T[], viewport: HTMLElement | null): readonly T[] {
  if (!viewport) return rows;
  const pages = new Map<string, number>();
  for (const node of viewport.querySelectorAll<HTMLElement>(
    "details[open] [data-long-record-page]",
  )) {
    const { hexSource, longRecordPage } = node.dataset;
    const page = Number(longRecordPage);
    if (hexSource && Number.isSafeInteger(page) && page >= 0)
      pages.set(hexSource, page);
  }
  if (!pages.size) return rows;

  return rows.map((row) => {
    const page = row.hexSource ? pages.get(row.hexSource) : undefined;
    if (!row.longRecord || page === undefined) return row;
    const shown = presentLongRecordPage(row.longRecord, page, "hex", "utf-8");
    return {
      ...row,
      offset: shown.offset.toString(),
      byteEnd: shown.end.toString(),
      hex: shown.hex,
    };
  });
}
