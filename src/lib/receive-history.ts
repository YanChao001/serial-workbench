import type {
  ByteRange,
  EventTime,
  RawEvent,
  ReaderGap,
  StreamItem,
} from "@serial-workbench/contracts";
import type { ReceiveHistory } from "./generated/bindings";
import generatedDefaults from "./generated/client-defaults.json";
import {
  breaksReceiveTiming,
  continuesMessage,
  isEmptyMessage,
  streamSourceKey,
} from "./stream-source";

export type ReceiveHistoryUsage = ReturnType<ReceiveHistoryBuffer["usage"]>;
export type { ReceiveHistory } from "./generated/bindings";
export const DEFAULT_RECEIVE_HISTORY: Readonly<ReceiveHistory> =
  generatedDefaults.preferences.receiveHistory;

export function parseReceiveHistory(value: unknown): ReceiveHistory {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw { code: "INVALID_DOCUMENT" };
  const fields = value as Record<string, unknown>;
  if (
    Object.keys(fields).some(
      (key) =>
        key !== "maxRecords" &&
        key !== "maxBytes" &&
        key !== "preferWholeRecords",
    ) ||
    ("preferWholeRecords" in fields &&
      typeof fields.preferWholeRecords !== "boolean") ||
    typeof fields.maxRecords !== "number" ||
    !Number.isInteger(fields.maxRecords) ||
    fields.maxRecords < 1 ||
    fields.maxRecords > 20000 ||
    typeof fields.maxBytes !== "number" ||
    !Number.isInteger(fields.maxBytes) ||
    fields.maxBytes < 1024 * 1024 ||
    fields.maxBytes > 16 * 1024 * 1024
  )
    throw { code: "INVALID_DOCUMENT" };
  return {
    maxRecords: fields.maxRecords,
    maxBytes: fields.maxBytes,
    ...(fields.preferWholeRecords ? { preferWholeRecords: true } : {}),
  };
}

let limits = DEFAULT_RECEIVE_HISTORY;
const listeners = new Set<() => void>();
export function receiveHistoryLimits(): Readonly<ReceiveHistory> {
  return limits;
}
export function setReceiveHistoryLimits(value: ReceiveHistory) {
  const next = parseReceiveHistory(value);
  if (
    limits.maxRecords === next.maxRecords &&
    limits.maxBytes === next.maxBytes &&
    limits.preferWholeRecords === next.preferWholeRecords
  )
    return;
  limits = next;
  for (const listener of listeners) listener();
}
export function subscribeReceiveHistoryLimits(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 仅用于显示投影。Host 的原始事件、游标和录制内容保持独立。 */
export type HistoryStreamItem = StreamItem & {
  displayRecord?: string;
  receiveIdleMs?: ReceiveIdleMs;
  receiveStart?: ReceiveStart;
  displayTime?: EventTime;
};
export type HistoryPosition = {
  eventSeq: string;
  rxEnd: string;
  txEnd: string;
};
type RxEvent = Extract<RawEvent, { kind: "rx" }>;
type ReceiveStart = { sourceMonoNs: string; byteEnd: string };
type Segment = {
  event: RxEvent;
  receiveStart?: ReceiveStart;
  parts: string[];
  length: number;
  cached?: HistoryStreamItem & { kind: "source"; event: RxEvent };
};
type Entry =
  | {
      kind: "rx";
      id: string;
      segments: Segment[];
      size: number;
      receiveIdleMs?: ReceiveIdleMs;
    }
  | { kind: "record"; item: HistoryStreamItem; size: number; txKey?: string };
const SEGMENT_BYTES = 65536;
export const MAX_SOURCE_EVENTS = 16_384;
export const RECEIVE_IDLE_MS = [1, 5, 10, 20, 50, 100, 200, 500, 1000] as const;
export type ReceiveIdleMs = (typeof RECEIVE_IDLE_MS)[number];
export const DEFAULT_RECEIVE_IDLE_MS: ReceiveIdleMs = 100;
const initialPosition = (): HistoryPosition => ({
  eventSeq: "0",
  rxEnd: "0",
  txEnd: "0",
});
// 已校验的 u64 游标没有前导零。先比位数，同位数按字典序比较，避免每次快照逐项构造 BigInt。
function before(left: string, right: string): boolean {
  return left.length === right.length
    ? left < right
    : left.length < right.length;
}
const maximum = (left: string, right: string) =>
  before(left, right) ? right : left;
// ReaderGap 是 [start, end)，历史位置与 Raw 游标都指向已覆盖的最后一个事件。
function lastMissingEvent({ start, end }: ByteRange): string {
  const first = BigInt(start);
  const after = BigInt(end);
  return first > 0n && first < after ? String(after - 1n) : "0";
}
function receiveRecordId(event: RxEvent): string {
  return JSON.stringify([
    streamSourceKey(event),
    event.eventSeq,
    event.payload.byteStart,
  ]);
}
function retainedStart(start: ReceiveStart | undefined, byteStart: string) {
  return start && BigInt(start.byteEnd) > BigInt(byteStart) ? start : undefined;
}
// 清屏或容量裁剪移除了原首块时，只从同一起点的 Raw 记录恢复时间。
function rawReceiveStart(segment: RxEvent, raw: StreamItem | undefined) {
  if (raw?.kind !== "source" || raw.event.kind !== "rx") return;
  const { event } = raw;
  if (
    isEmptyMessage(event) ||
    event.payload.byteStart !== segment.payload.byteStart ||
    BigInt(event.payload.byteEnd) >= BigInt(segment.payload.byteEnd) ||
    streamSourceKey(event) !== streamSourceKey(segment) ||
    event.time.clockId !== segment.time.clockId
  )
    return;
  return {
    sourceMonoNs: event.time.sourceMonoNs,
    byteEnd: event.payload.byteEnd,
  };
}
function shiftedMessage(
  message: RxEvent["payload"]["message"],
  offset: number,
) {
  return message
    ? {
        ...message,
        fragmentOffset: String(BigInt(message.fragmentOffset) + BigInt(offset)),
      }
    : undefined;
}
export function historyTxRecordKey(item: StreamItem): string | undefined {
  if (
    item.kind !== "source" ||
    (item.event.kind !== "tx" && item.event.kind !== "tx_intent")
  )
    return;
  return JSON.stringify([
    streamSourceKey(item.event),
    item.event.payload.operationId,
    item.event.payload.byteStart,
    item.event.payload.byteEnd,
  ]);
}
function dataSize(item: StreamItem): number {
  if (item.kind !== "source") return 0;
  const { event } = item;
  return event.kind === "rx" ||
    event.kind === "tx" ||
    event.kind === "tx_intent"
    ? Number(BigInt(event.payload.byteEnd) - BigInt(event.payload.byteStart))
    : 0;
}
export function historyPosition(
  items: readonly StreamItem[],
  removed?: HistoryPosition,
): HistoryPosition {
  const position = { ...(removed ?? initialPosition()) };
  for (const item of items) {
    if (item.kind === "reader_gap") {
      position.eventSeq = maximum(
        position.eventSeq,
        lastMissingEvent(item.gap.missingEventRange),
      );
      continue;
    }
    const { event } = item;
    position.eventSeq = maximum(position.eventSeq, event.eventSeq);
    if (event.kind === "rx" && !isEmptyMessage(event))
      position.rxEnd = maximum(position.rxEnd, event.payload.byteEnd);
    if (event.kind === "tx" || event.kind === "tx_intent")
      position.txEnd = maximum(position.txEnd, event.payload.byteEnd);
  }
  return position;
}
/** 有数据的记录按字节边界清空，空报文和控制记录按事件序号清空。 */
export function historyAfter(
  items: readonly HistoryStreamItem[],
  position?: HistoryPosition,
  firstRetainedSource?: StreamItem,
): readonly HistoryStreamItem[] {
  if (!position) return items;
  return restoreSnapshotTime(
    collectAfter(items, position),
    firstRetainedSource,
  );
}

// 只替换新快照的第一项，不修改其他视图仍在引用的压实记录。
function restoreSnapshotTime(
  retained: HistoryStreamItem[],
  firstRetainedSource?: StreamItem,
) {
  const first = retained[0];
  if (
    firstRetainedSource &&
    first?.kind === "source" &&
    first.event.kind === "rx" &&
    !first.receiveStart
  ) {
    const receiveStart = rawReceiveStart(first.event, firstRetainedSource);
    if (receiveStart) retained[0] = { ...first, receiveStart };
  }
  return retained;
}
function collectAfter(
  items: Iterable<HistoryStreamItem>,
  position: HistoryPosition,
): HistoryStreamItem[] {
  const result: HistoryStreamItem[] = [];
  for (const item of items) {
    if (item.kind === "source") {
      const { event } = item;
      if (event.kind === "rx" && !isEmptyMessage(event)) {
        if (!before(position.rxEnd, event.payload.byteEnd)) continue;
        if (before(event.payload.byteStart, position.rxEnd)) {
          const removed = Number(
            BigInt(position.rxEnd) - BigInt(event.payload.byteStart),
          );
          result.push({
            ...item,
            receiveStart: retainedStart(item.receiveStart, position.rxEnd),
            event: {
              ...event,
              payload: {
                ...event.payload,
                byteStart: position.rxEnd,
                message: shiftedMessage(event.payload.message, removed),
                bytesBase64: btoa(
                  atob(event.payload.bytesBase64).slice(removed),
                ),
              },
            },
          });
          continue;
        }
        result.push(item);
      } else if (event.kind === "tx" || event.kind === "tx_intent") {
        if (before(position.txEnd, event.payload.byteEnd)) result.push(item);
      } else if (before(position.eventSeq, event.eventSeq)) {
        result.push(item);
      }
    } else if (
      before(position.eventSeq, lastMissingEvent(item.gap.missingEventRange))
    ) {
      result.push(item);
    }
  }
  return result;
}
export function historyTrimmedAfter(
  removed: HistoryPosition | undefined,
  position?: HistoryPosition,
): boolean {
  return (
    !!removed &&
    (BigInt(removed.rxEnd) > BigInt(position?.rxEnd ?? "0") ||
      BigInt(removed.txEnd) > BigInt(position?.txEnd ?? "0") ||
      BigInt(removed.eventSeq) > BigInt(position?.eventSeq ?? "0"))
  );
}

/** 满载时每个小读块都可能淘汰一条。立即释放旧引用，累计到一半再压实数组。 */
class HistoryQueue<T> {
  private values: (T | undefined)[] = [];
  private head = 0;
  evicted = 0;

  get length() {
    return this.values.length - this.head;
  }
  get first(): T {
    return this.values[this.head]!;
  }
  set first(value: T) {
    this.values[this.head] = value;
  }
  push(item: T) {
    this.values.push(item);
  }
  removeFirst() {
    this.evicted++;
    this.values[this.head++] = undefined;
    if (this.head >= this.length) {
      this.values = this.values.slice(this.head);
      this.head = 0;
    }
  }
  snapshot(): T[] {
    // 仅 head 之前的槽位已被释放。
    return this.values.slice(this.head) as T[];
  }
  *[Symbol.iterator]() {
    for (let i = this.head; i < this.values.length; i++) yield this.values[i]!;
  }
}

export type ReceiveSnapshot = {
  display: readonly HistoryStreamItem[];
  source: readonly StreamItem[];
};

/** 连续接收按显示记录保留，物理读块压实为有界段，容量只计实际数据字节。 */
export class ReceiveHistoryBuffer {
  static resizeSnapshot(
    snapshot: ReceiveSnapshot,
    limits: Readonly<ReceiveHistory>,
  ): ReceiveSnapshot {
    const history = new ReceiveHistoryBuffer(limits);
    history.append(snapshot.display);
    // 冻结时发送意图与回执在显示层已合并，原始层仍须独立执行预算。
    for (const item of snapshot.source) history.appendSource(item);
    const sourceChanged = history.trimSources();
    if (!history.trimmed && !sourceChanged) return snapshot;
    const source = history.sourceItems();
    return {
      display: history.trimmed ? history.items(source[0]) : snapshot.display,
      source,
    };
  }

  private entries = new HistoryQueue<Entry>();
  private transmissions = new Map<string, Extract<Entry, { kind: "record" }>>();
  private retainedBytes = 0;
  private evictedDisplayBytes = 0;
  private evictedSourceBytes = 0;
  private sources = new HistoryQueue<StreamItem>();
  private sourceBytes = 0;
  private receiveIdleMs = DEFAULT_RECEIVE_IDLE_MS;
  private activeReceive?: Extract<Entry, { kind: "rx" }>;
  readonly removed = initialPosition();
  readonly sourceRemoved = initialPosition();
  trimmed = false;
  constructor(
    private limits: Readonly<ReceiveHistory> = receiveHistoryLimits(),
    private options: { preserveSource?: boolean } = {},
  ) {}

  // 同代订阅可共用历史。只返回本批最后一个缺口，由订阅持有摘要。
  append(items: readonly HistoryStreamItem[]) {
    let latestReaderGap: ReaderGap | undefined;
    for (const item of items) {
      if (item.kind === "source" && item.event.kind === "tx") {
        // 同一批中的早先记录也可能已挤掉发送意图。迟到回执不再占用两个窗口的容量。
        this.trim();
        const { byteStart, byteEnd } = item.event.payload;
        if (
          this.removed.txEnd !== "0" &&
          BigInt(byteEnd) <= BigInt(this.removed.txEnd) &&
          BigInt(byteStart) < BigInt(byteEnd)
        )
          continue;
      }
      if (this.options.preserveSource) {
        if (item.kind === "reader_gap") latestReaderGap = item.gap;
        this.appendSource(item);
      }
      let displayItem = item;
      if (item.kind === "source" && item.event.kind === "rx") {
        if (!isEmptyMessage(item.event)) {
          this.appendReceive(
            item.event,
            item.displayRecord,
            item.receiveIdleMs,
            item.receiveStart,
          );
          continue;
        }
        displayItem = {
          ...item,
          displayRecord: item.displayRecord ?? receiveRecordId(item.event),
        };
      }
      const key = historyTxRecordKey(item);
      const previous = key ? this.transmissions.get(key) : undefined;
      if (previous) {
        if (
          item.kind === "source" &&
          item.event.kind === "tx" &&
          previous.item.kind === "source"
        )
          previous.item = {
            ...item,
            displayTime: previous.item.displayTime ?? previous.item.event.time,
          };
        continue;
      }
      this.activeReceive = undefined;
      const size = dataSize(item);
      const entry: Extract<Entry, { kind: "record" }> = {
        kind: "record",
        item: displayItem,
        size,
        txKey: key,
      };
      this.entries.push(entry);
      if (key) this.transmissions.set(key, entry);
      this.retainedBytes += size;
    }
    this.trim();
    this.trimSources();
    return latestReaderGap;
  }
  setLimits(value: Readonly<ReceiveHistory>): boolean {
    this.limits = value;
    const changed = this.trim();
    return this.trimSources() || changed;
  }
  // 使用与裁剪相同的计数器。原始队列和合并后的显示队列各自计费。
  usage() {
    return {
      records: this.entries.length,
      displayBytes: this.retainedBytes,
      sourceEvents: this.sources.length,
      sourceBytes: this.sourceBytes,
      evictedRecords: this.entries.evicted,
      evictedDisplayBytes: this.evictedDisplayBytes,
      evictedSourceEvents: this.sources.evicted,
      evictedSourceBytes: this.evictedSourceBytes,
    };
  }

  setReceiveIdleMs(value: ReceiveIdleMs): boolean {
    if (this.receiveIdleMs === value) return false;
    this.receiveIdleMs = value;
    this.activeReceive = undefined;
    return true;
  }

  items(firstRetainedSource?: StreamItem): readonly HistoryStreamItem[] {
    const items: HistoryStreamItem[] = [];
    for (const entry of this.entries) {
      if (entry.kind === "record") {
        items.push(entry.item);
        continue;
      }
      for (const segment of entry.segments) {
        if (!segment.cached || segment.parts.length > 1) {
          // 首块是上次快照。Base64 每三个字节独立编码，只需重算不足一组的尾部和新增字节。
          const groups = segment.cached
            ? Math.floor(segment.parts[0]!.length / 3)
            : 0;
          const prefix =
            segment.cached?.event.payload.bytesBase64.slice(0, groups * 4) ??
            "";
          const binary = segment.parts.join("");
          const bytesBase64 = prefix + btoa(binary.slice(groups * 3));
          segment.parts = [binary];
          segment.cached = {
            kind: "source",
            displayRecord: entry.id,
            receiveIdleMs: entry.receiveIdleMs,
            receiveStart: segment.receiveStart,
            event: {
              ...segment.event,
              payload: { ...segment.event.payload, bytesBase64 },
            },
          };
        }
        items.push(segment.cached);
      }
    }
    return firstRetainedSource
      ? restoreSnapshotTime(items, firstRetainedSource)
      : items;
  }
  sourceItems(): readonly StreamItem[] {
    return this.trimmed
      ? collectAfter(this.sources, this.removed)
      : this.sources.snapshot();
  }

  private appendSource(item: StreamItem) {
    this.sources.push(item);
    this.sourceBytes += dataSize(item);
  }

  // 单条接收本身超限时保留尾部，持续接收不会反复清空窗口。
  private canClipPrefix(count: number) {
    return !this.limits.preferWholeRecords || count === 1;
  }

  private trimSources() {
    let changed = false;
    while (
      this.sources.length > MAX_SOURCE_EVENTS ||
      this.sourceBytes > this.limits.maxBytes
    ) {
      changed = true;
      const item = this.sources.first;
      const size = dataSize(item);
      const excess = this.sourceBytes - this.limits.maxBytes;
      if (
        this.sources.length <= MAX_SOURCE_EVENTS &&
        this.canClipPrefix(this.sources.length) &&
        excess > 0 &&
        excess < size &&
        item.kind === "source" &&
        item.event.kind === "rx"
      ) {
        const position = initialPosition();
        position.rxEnd = String(
          BigInt(item.event.payload.byteStart) + BigInt(excess),
        );
        this.sourceRemoved.rxEnd = maximum(
          this.sourceRemoved.rxEnd,
          position.rxEnd,
        );
        this.sources.first = historyAfter([item], position)[0]!;
        this.evictedSourceBytes += excess;
        this.sourceBytes -= excess;
        break;
      }
      this.evictedSourceBytes += size;
      this.sourceBytes -= size;
      this.markRemoved(item, this.sourceRemoved);
      this.sources.removeFirst();
    }
    if (changed) this.restoreFirstTime();
    return changed;
  }

  private restoreFirstTime() {
    const entry = this.entries.first;
    const segment = entry?.kind === "rx" && entry.segments[0];
    if (!segment || segment.receiveStart) return;
    const start = rawReceiveStart(segment.event, this.sources.first);
    if (!start) return;
    segment.receiveStart = start;
    segment.cached = undefined;
  }
  private appendReceive(
    event: RxEvent,
    recordId?: string,
    recordedIdleMs?: ReceiveIdleMs,
    receiveStart?: ReceiveStart,
  ) {
    let entry = this.activeReceive;
    const last = entry?.segments.at(-1)?.event;
    const message = event.payload.message;
    if (
      !last ||
      streamSourceKey(last) !== streamSourceKey(event) ||
      last.configurationRevision !== event.configurationRevision ||
      last.payload.byteEnd !== event.payload.byteStart ||
      !continuesMessage(last, event) ||
      (recordId !== undefined && recordId !== entry?.id) ||
      breaksReceiveTiming(
        last.time,
        event.time,
        recordId || message ? undefined : this.receiveIdleMs,
        receiveStart?.sourceMonoNs,
      )
    ) {
      entry = {
        kind: "rx",
        id: recordId ?? receiveRecordId(event),
        segments: [],
        size: 0,
        receiveIdleMs: recordId
          ? recordedIdleMs
          : message
            ? undefined
            : this.receiveIdleMs,
      };
      this.entries.push(entry);
      this.activeReceive = entry;
    }
    const current = entry!;
    const binary = atob(event.payload.bytesBase64);
    let offset = 0;
    while (offset < binary.length) {
      let segment = current.segments.at(-1);
      if (!segment || segment.length === SEGMENT_BYTES) {
        segment = {
          event: {
            ...event,
            payload: {
              ...event.payload,
              byteStart: String(
                BigInt(event.payload.byteStart) + BigInt(offset),
              ),
              message: shiftedMessage(event.payload.message, offset),
            },
          },
          receiveStart: offset === 0 ? receiveStart : undefined,
          parts: [],
          length: 0,
        };
        current.segments.push(segment);
      } else {
        // 段内单调时间不回退。压实前只保留首块时间和有效字节边界。
        segment.receiveStart ??= {
          sourceMonoNs: segment.event.time.sourceMonoNs,
          byteEnd: segment.event.payload.byteEnd,
        };
      }
      const part = binary.slice(
        offset,
        offset + SEGMENT_BYTES - segment.length,
      );
      segment.parts.push(part);
      segment.length += part.length;
      offset += part.length;
      segment.event = {
        ...event,
        payload: {
          ...event.payload,
          byteStart: segment.event.payload.byteStart,
          message: segment.event.payload.message,
          byteEnd: String(BigInt(event.payload.byteStart) + BigInt(offset)),
        },
      };
    }
    current.size += binary.length;
    this.retainedBytes += binary.length;
  }
  private markRemoved(item: StreamItem, removed = this.removed) {
    if (item.kind === "reader_gap") {
      removed.eventSeq = maximum(
        removed.eventSeq,
        lastMissingEvent(item.gap.missingEventRange),
      );
      return;
    }
    const { event } = item;
    if (event.kind === "rx" && !isEmptyMessage(event))
      removed.rxEnd = maximum(removed.rxEnd, event.payload.byteEnd);
    else if (event.kind === "tx" || event.kind === "tx_intent")
      removed.txEnd = maximum(removed.txEnd, event.payload.byteEnd);
    else removed.eventSeq = maximum(removed.eventSeq, event.eventSeq);
  }
  private trim(): boolean {
    let changed = false;
    while (
      this.entries.length > this.limits.maxRecords ||
      this.retainedBytes > this.limits.maxBytes
    ) {
      changed = true;
      const entry = this.entries.first;
      if (
        this.entries.length <= this.limits.maxRecords &&
        this.canClipPrefix(this.entries.length) &&
        entry.kind === "rx" &&
        entry.size > this.retainedBytes - this.limits.maxBytes
      ) {
        let excess = this.retainedBytes - this.limits.maxBytes;
        entry.size -= excess;
        this.evictedDisplayBytes += excess;
        this.retainedBytes -= excess;
        while (excess > 0) {
          const segment = entry.segments[0]!;
          const count = Math.min(excess, segment.length);
          this.markRemoved({
            kind: "source",
            event: {
              ...segment.event,
              payload: {
                ...segment.event.payload,
                byteEnd: String(
                  BigInt(segment.event.payload.byteStart) + BigInt(count),
                ),
              },
            },
          });
          if (count === segment.length) entry.segments.shift();
          else {
            segment.parts = [segment.parts.join("").slice(count)];
            segment.length -= count;
            segment.event = {
              ...segment.event,
              payload: {
                ...segment.event.payload,
                byteStart: String(
                  BigInt(segment.event.payload.byteStart) + BigInt(count),
                ),
                message: shiftedMessage(segment.event.payload.message, count),
              },
            };
            segment.receiveStart = retainedStart(
              segment.receiveStart,
              segment.event.payload.byteStart,
            );
            segment.cached = undefined;
          }
          excess -= count;
        }
        break;
      }
      if (entry.kind === "rx") {
        for (const segment of entry.segments)
          this.markRemoved({ kind: "source", event: segment.event });
        if (this.activeReceive === entry) this.activeReceive = undefined;
      } else {
        this.markRemoved(entry.item);
        if (entry.txKey) this.transmissions.delete(entry.txKey);
      }
      this.evictedDisplayBytes += entry.size;
      this.retainedBytes -= entry.size;
      this.entries.removeFirst();
    }
    if (changed) this.trimmed = true;
    return changed;
  }
}
