import type { RawEvent } from "@serial-workbench/contracts";
import type { HistoryStreamItem } from "@/lib/receive-history";
import { streamSourceKey } from "@/lib/stream-source";
import { parseU64, U64_MAX } from "@/lib/u64";
import { sliceRawBytes } from "./stream-model";

type CompletedReceiveFrame = {
  // 同步消费。扫描器会将同一帧缓冲用于下一帧。
  bytes: Uint8Array;
  byteStart: bigint;
  eventStart: string;
  eventEnd: bigint;
  firstRecord: string | undefined;
  lastRecord: string | undefined;
  breakBefore: boolean;
};

type ScanOptions = {
  sourceKey: string;
  anchor: bigint;
  width: number;
  frameLimit?: number;
  byteLimit?: number;
  endByte?: bigint;
};

export function createFixedReceiveScan(
  {
    sourceKey,
    anchor,
    width,
    frameLimit = Number.MAX_SAFE_INTEGER,
    byteLimit = Number.MAX_SAFE_INTEGER,
    endByte,
  }: ScanOptions,
  onFrame: (frame: CompletedReceiveFrame, lastEvent: RawEvent) => void,
) {
  const frame = new Uint8Array(width);
  const span = BigInt(width);
  let frameStart: { eventSeq: string; byteStart: string } | undefined;
  let revision: string | undefined;
  let clock: string | undefined;
  let lastEvent: bigint | undefined;
  let nextByte: bigint | undefined;
  let coveredByte = anchor;
  let byteStart = anchor;
  let eventStart = "";
  let firstRecord: string | undefined;
  let filled = 0;
  let consumed = 0;
  let emitted = 0;
  let gap = false;
  let breakBefore = false;
  let stop: "limit" | "boundary" | undefined;

  function noteGap() {
    filled = 0;
    gap = true;
    breakBefore = true;
  }

  function stopAtBoundary() {
    noteGap();
    stop = "boundary";
  }

  function push(item: HistoryStreamItem, recordOrdinal?: string) {
    if (stop) return;
    if (item.kind === "reader_gap") {
      if (!frameStart || streamSourceKey(item.gap) !== sourceKey) return;
      noteGap();
      const ranges = item.gap.missingByteRanges;
      if (!ranges) {
        stop = "boundary";
        return;
      }
      for (const range of ranges) {
        if (range.direction !== "rx") continue;
        const end = parseU64(range.end);
        if (end === undefined) {
          stop = "boundary";
          return;
        }
        if (nextByte === undefined || end > nextByte) nextByte = end;
      }
      return;
    }
    if (item.kind !== "source" || streamSourceKey(item.event) !== sourceKey)
      return;
    const { event } = item;
    const seq = parseU64(event.eventSeq);
    if (seq === undefined || seq === U64_MAX) return;
    if (frameStart) {
      if (
        event.configurationRevision !== revision ||
        event.kind === "configuration_boundary" ||
        event.kind === "lifecycle" ||
        (lastEvent !== undefined && seq <= lastEvent)
      ) {
        stopAtBoundary();
        return;
      }
      if (event.kind === "gap" && event.payload.direction !== "tx") {
        noteGap();
        const skipped = event.payload.missingByteRange;
        if (!event.payload.knownExtent || skipped?.direction !== "rx") {
          stop = "boundary";
          return;
        }
        nextByte = parseU64(skipped.end);
      }
      if (
        (lastEvent !== undefined && seq !== lastEvent + 1n) ||
        event.kind === "gap" ||
        event.time.clockId !== clock
      )
        noteGap();
      lastEvent = seq;
      clock = event.time.clockId;
    }
    if (event.kind !== "rx") return;
    const start = parseU64(event.payload.byteStart);
    const end = parseU64(event.payload.byteEnd);
    if (start === undefined || end === undefined || end <= start) return;
    if (!frameStart) {
      if (anchor < start || anchor >= end) return;
      frameStart = { eventSeq: event.eventSeq, byteStart: String(anchor) };
      revision = event.configurationRevision;
      clock = event.time.clockId;
      lastEvent = seq;
    }
    if (nextByte !== undefined && start !== nextByte) {
      if (start < nextByte) {
        stopAtBoundary();
        return;
      }
      noteGap();
    }
    const available = start < anchor ? anchor : start;
    const phase = (available - anchor) % span;
    const aligned =
      filled || phase === 0n ? available : available + span - phase;
    nextByte = end;
    if (endByte !== undefined && aligned >= endByte) {
      stop = "limit";
      return;
    }
    if (aligned >= end) return;
    const dataEnd = endByte !== undefined && endByte < end ? endByte : end;
    const remaining = BigInt(
      Math.min(byteLimit - consumed, (frameLimit - emitted) * width - filled),
    );
    const sliceEnd =
      aligned + remaining < dataEnd ? aligned + remaining : dataEnd;
    const data = sliceRawBytes(
      event.payload.bytesBase64,
      end - start,
      Number(aligned - start),
      Number(sliceEnd - start),
    );
    if (!data) {
      noteGap();
      return;
    }
    coveredByte = sliceEnd;
    for (let index = 0; index < data.length; index++) {
      if (filled === 0) {
        byteStart = aligned + BigInt(index);
        eventStart = event.eventSeq;
        firstRecord = recordOrdinal;
      }
      frame[filled++] = data[index]!;
      consumed++;
      if (filled === width) {
        onFrame(
          {
            bytes: frame,
            byteStart,
            eventStart,
            eventEnd: seq + 1n,
            firstRecord,
            lastRecord: recordOrdinal,
            breakBefore,
          },
          event,
        );
        filled = 0;
        emitted++;
        breakBefore = false;
      }
    }
    if (sliceEnd < end || sliceEnd === endByte) stop = "limit";
  }

  return {
    push,
    state: () => ({ frameStart, coveredByte, gap: gap || filled !== 0, stop }),
  };
}
