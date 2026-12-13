import type { RawEvent, StreamItem } from "@serial-workbench/contracts";
import { historyTxRecordKey } from "@/lib/receive-history";
import { isEmptyMessage, streamSourceKey } from "@/lib/stream-source";

type ReceiveEvent = Extract<RawEvent, { kind: "rx" }>;
type ReceiveRange = { event: ReceiveEvent; start: bigint; end: bigint };

export type StreamSourceEvents = (event: RawEvent) => readonly RawEvent[];

function receiveKey(event: ReceiveEvent) {
  return JSON.stringify([
    streamSourceKey(event),
    event.configurationRevision,
    event.time.clockId,
  ]);
}

// 空报文没有可相交的字节区间，同一偏移上的多条消息按原始事件区分。
function emptyMessageKey(event: ReceiveEvent) {
  if (!isEmptyMessage(event)) return;
  return JSON.stringify([
    receiveKey(event),
    event.eventSeq,
    event.payload.byteStart,
  ]);
}

export function indexStreamSourceEvents(
  items: readonly StreamItem[],
): StreamSourceEvents {
  const receive = new Map<string, ReceiveRange[]>();
  const emptyMessages = new Map<string, ReceiveEvent>();
  const transmit = new Map<string, RawEvent[]>();
  for (const item of items) {
    if (item.kind !== "source") continue;
    const { event } = item;
    if (event.kind === "rx") {
      const emptyKey = emptyMessageKey(event);
      if (emptyKey) {
        emptyMessages.set(emptyKey, event);
        continue;
      }
      const key = receiveKey(event);
      const ranges = receive.get(key) ?? [];
      ranges.push({
        event,
        start: BigInt(event.payload.byteStart),
        end: BigInt(event.payload.byteEnd),
      });
      receive.set(key, ranges);
    } else {
      const key = historyTxRecordKey(item);
      if (!key) continue;
      const events = transmit.get(key) ?? [];
      events.push(event);
      transmit.set(key, events);
    }
  }

  return (event) => {
    if (event.kind !== "rx") {
      const key = historyTxRecordKey({ kind: "source", event });
      return (key && transmit.get(key)) || [event];
    }
    const emptyKey = emptyMessageKey(event);
    if (emptyKey) {
      const original = emptyMessages.get(emptyKey);
      return original ? [original] : [];
    }
    const ranges = receive.get(receiveKey(event));
    if (!ranges) return [];
    const start = BigInt(event.payload.byteStart);
    const end = BigInt(event.payload.byteEnd);
    // 原始接收范围在每个会话来源内随字节游标递增。
    let first = 0;
    let last = ranges.length;
    while (first < last) {
      const middle = Math.floor((first + last) / 2);
      if (ranges[middle]!.end <= start) first = middle + 1;
      else last = middle;
    }
    const events: ReceiveEvent[] = [];
    for (let index = first; index < ranges.length; index++) {
      const range = ranges[index]!;
      if (range.start >= end) break;
      if (range.end > range.start) events.push(range.event);
    }
    return events;
  };
}
