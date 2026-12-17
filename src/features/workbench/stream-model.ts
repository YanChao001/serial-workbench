import type {
  RawEvent,
  StreamItem,
  TextEncoding,
} from "@serial-workbench/contracts";
import { encodeSend } from "@serial-workbench/host-client";
import { base64ToBytes as decodeBytes } from "@/lib/base64";
import { sameSessionIdentity } from "@/lib/host-target";
import { continuesMessage, streamSourceKey } from "@/lib/stream-source";
export { decodeBytes, streamSourceKey };

export type StreamDirection = "rx" | "tx";
export type StreamMatch = {
  offset: string;
  end: string;
  itemIndex: number;
  span?: { lastItemIndex: number; direction: StreamDirection };
};

export type StreamReviewBoundary = {
  sources: ReadonlyMap<string, ReadonlySet<string>>;
  gaps: ReadonlySet<string>;
};

// 连续同源事件只生成一次来源键，保留完整序号以兼容重叠批次与历史裁剪。
function visitStreamIdentities(
  items: readonly StreamItem[],
  source: (key: string, seq: string) => void,
  gap: (key: string) => void,
) {
  let previous: RawEvent | undefined;
  let key = "";
  for (const item of items) {
    if (item.kind === "reader_gap") {
      gap(JSON.stringify(item.gap));
      continue;
    }
    const event = item.event;
    if (
      !previous ||
      previous.instanceEpoch !== event.instanceEpoch ||
      !sameSessionIdentity(previous, event)
    ) {
      key = streamSourceKey(event);
      previous = event;
    }
    source(key, event.eventSeq);
  }
}

export function streamReviewBoundary(
  items: readonly StreamItem[],
): StreamReviewBoundary {
  const sources = new Map<string, Set<string>>();
  const gaps = new Set<string>();
  visitStreamIdentities(
    items,
    (key, seq) => {
      let sequences = sources.get(key);
      if (!sequences) {
        sequences = new Set();
        sources.set(key, sequences);
      }
      sequences.add(seq);
    },
    (key) => gaps.add(key),
  );
  return { sources, gaps };
}

export function countPendingUpdates(
  boundary: StreamReviewBoundary,
  items: readonly StreamItem[],
) {
  let count = 0;
  visitStreamIdentities(
    items,
    (key, seq) => {
      if (!boundary.sources.get(key)?.has(seq)) count++;
    },
    (key) => {
      if (!boundary.gaps.has(key)) count++;
    },
  );
  return count;
}

export function sliceRawBytes(
  encoded: string,
  length: bigint,
  from: number,
  to: number,
) {
  const padding = encoded.endsWith("==") ? 2 : Number(encoded.endsWith("="));
  if (
    encoded.length % 4 !== 0 ||
    BigInt((encoded.length / 4) * 3 - padding) !== length
  )
    return;
  const aligned = Math.floor(from / 3) * 3;
  return decodeBytes(
    encoded.slice((aligned / 3) * 4, Math.ceil(to / 3) * 4),
  ).subarray(from - aligned, to - aligned);
}

type ProjectedItem = { item: StreamItem; itemIndex: number };

function echoRowStart(rows: readonly ProjectedItem[], marker: RawEvent) {
  if (marker.kind !== "control") return;
  const { firstEventSeq, lastEventSeq, operationId, byteStart, byteEnd } =
    marker.payload;
  const counter = (value: unknown): value is string =>
    typeof value === "string" && /^(0|[1-9]\d{0,19})$/.test(value);
  if (
    typeof operationId !== "string" ||
    !operationId ||
    !counter(firstEventSeq) ||
    !counter(lastEventSeq) ||
    !counter(byteStart) ||
    !counter(byteEnd)
  )
    return;
  const first = BigInt(firstEventSeq);
  const last = BigInt(lastEventSeq);
  if (
    first === 0n ||
    first > last ||
    last + 1n !== BigInt(marker.eventSeq) ||
    BigInt(byteStart) >= BigInt(byteEnd)
  )
    return;
  // 接收历史可能将多次读合为一段，或按容量切开一条 RX，段内保留末次序号。
  let nextByte = byteEnd;
  let nextSeq = last;
  for (let index = rows.length - 1; index >= 0; index--) {
    const { item } = rows[index]!;
    if (item.kind !== "source" || item.event.kind !== "rx") return;
    const { event } = item;
    const seq = BigInt(event.eventSeq);
    if (
      !sameSessionIdentity(event, marker) ||
      event.instanceEpoch !== marker.instanceEpoch ||
      event.configurationRevision !== marker.configurationRevision ||
      seq < first ||
      seq > nextSeq ||
      (index === rows.length - 1 && seq !== last) ||
      event.payload.message ||
      event.payload.byteEnd !== nextByte
    )
      return;
    if (event.payload.byteStart === byteStart) return index;
    nextSeq = seq;
    nextByte = event.payload.byteStart;
  }
}

/** 同一发送块的回执更新原行；文件任务的不同块保留各自字节和结果。 */
export function projectStreamItems(
  items: readonly StreamItem[],
  collapseEcho = false,
) {
  const rows: ProjectedItem[] = [];
  const txRows = new Map<string, number>();
  items.forEach((item, itemIndex) => {
    if (
      item.kind === "source" &&
      item.event.kind === "control" &&
      item.event.payload.kind === "rs485Echo"
    ) {
      // 只折叠完整连续的 RX 尾段，换代、缺页或插入其他事件时保留原文。
      const start = collapseEcho ? echoRowStart(rows, item.event) : undefined;
      if (start === undefined) return;
      rows.length = start;
    }
    if (
      item.kind === "source" &&
      (item.event.kind === "tx_intent" || item.event.kind === "tx")
    ) {
      const { event } = item;
      const key = JSON.stringify([
        event.hostId,
        event.instanceEpoch,
        event.sessionId,
        event.sessionEpoch,
        event.payload.operationId,
        event.payload.byteStart,
        event.payload.byteEnd,
      ]);
      const previous = txRows.get(key);
      if (previous !== undefined) {
        if (event.kind === "tx")
          rows[previous] = { item, itemIndex: rows[previous]!.itemIndex };
        return;
      }
      txRows.set(key, rows.length);
    }
    rows.push({ item, itemIndex });
  });
  return rows;
}

export function findNextStreamMatch(
  items: readonly StreamItem[],
  input: string,
  mode: "text" | "hex",
  afterOffset?: string,
): StreamMatch | null {
  const needle = encodeSend(input, mode, { kind: "none" });
  const after = afterOffset === undefined ? undefined : BigInt(afterOffset);
  let first: StreamMatch | null = null;
  for (const match of streamLiteralMatches(items, needle)) {
    first ??= match;
    if (after === undefined || BigInt(match.offset) > after) return match;
  }
  return first;
}

/** 裁剪后的报文可能从 UTF-16 码元的第二个字节开始。 */
export function partialCodeUnit(
  encoding: TextEncoding,
  fragmentOffset: bigint,
) {
  return encoding === "utf-16le" || encoding === "utf-16be"
    ? fragmentOffset % 2n
    : 0n;
}

/** 统一接收连续性边界，文本、HEX 与正则搜索共用。 */
export function* streamSearchChunks(
  items: readonly StreamItem[],
  direction: StreamDirection = "rx",
) {
  let previousEnd: bigint | undefined;
  let previousReceive: Extract<RawEvent, { kind: "rx" }> | undefined;
  let previousSource = "";
  for (const [itemIndex, item] of items.entries()) {
    if (
      item.kind === "reader_gap" ||
      item.event.kind === "gap" ||
      item.event.kind === "configuration_boundary" ||
      item.event.kind === "lifecycle"
    ) {
      previousEnd = undefined;
      continue;
    }
    const event = item.event;
    if (
      event.kind !== "rx" &&
      event.kind !== "tx" &&
      event.kind !== "tx_intent"
    )
      continue;
    if ((event.kind === "rx" ? "rx" : "tx") !== direction) continue;
    const source = JSON.stringify([
      streamSourceKey(event),
      event.configurationRevision,
      event.kind,
    ]);
    const start = BigInt(event.payload.byteStart);
    yield {
      itemIndex,
      start,
      fragmentOffset:
        event.kind === "rx" ? event.payload.message?.fragmentOffset : undefined,
      continuous:
        start === previousEnd &&
        source === previousSource &&
        (event.kind !== "rx" ||
          (previousReceive !== undefined &&
            continuesMessage(previousReceive, event))),
      bytes: decodeBytes(event.payload.bytesBase64),
    };
    previousEnd = BigInt(event.payload.byteEnd);
    if (event.kind === "rx") previousReceive = event;
    previousSource = source;
  }
}

/** 惰性 KMP：下一项可提前停止，完整检索也只扫描一次。 */
export function* streamLiteralMatches(
  items: readonly StreamItem[],
  needle: Uint8Array,
  direction: StreamDirection = "rx",
  includeSpan = false,
): Generator<StreamMatch> {
  if (!needle.length) return;
  // KMP 保留已匹配前缀；重复字节的长查询也只线性扫描接收数据。
  const prefixes = new Uint32Array(needle.length);
  for (let index = 1, matched = 0; index < needle.length; index++) {
    while (matched > 0 && needle[index] !== needle[matched])
      matched = prefixes[matched - 1]!;
    if (needle[index] === needle[matched]) matched++;
    prefixes[index] = matched;
  }
  // 环形记录原始块归属，跨块命中仍定位匹配首字节所在的块。
  const origins = new Uint32Array(needle.length);
  const needleBytes = BigInt(needle.length);
  let ringPosition = 0;
  let matched = 0;
  const reset = () => {
    matched = 0;
    ringPosition = 0;
  };
  for (const { itemIndex, start, bytes, continuous } of streamSearchChunks(
    items,
    direction,
  )) {
    if (!continuous) reset();
    for (let index = 0; index < bytes.length; index++) {
      const byte = bytes[index]!;
      origins[ringPosition] = itemIndex;
      ringPosition = (ringPosition + 1) % needle.length;
      while (matched > 0 && byte !== needle[matched])
        matched = prefixes[matched - 1]!;
      if (byte === needle[matched]) matched++;
      if (matched === needle.length) {
        const end = start + BigInt(index + 1);
        const offset = end - needleBytes;
        yield {
          offset: offset.toString(),
          end: end.toString(),
          itemIndex: origins[ringPosition]!,
          ...(includeSpan
            ? { span: { lastItemIndex: itemIndex, direction } }
            : {}),
        };
        matched = prefixes[matched - 1]!;
      }
    }
  }
}
