import type { RawEvent } from "@serial-workbench/contracts";
import { parseHex } from "@serial-workbench/host-client";
import { sameSessionIdentity } from "@/lib/host-target";
import { parseU64 } from "@/lib/u64";
import {
  ProtocolFieldError,
  type compileProtocolFields,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { sameJsonValue } from "./workspace-model";
import { retainedSource } from "./field-chart-model";
import type { FramingInspection } from "./framing-anomalies-model";

export const busIntervals = [10, 100, 1000] as const;
export type BusInterval = (typeof busIntervals)[number];
type Codec = ReturnType<typeof compileProtocolFields>;
const maxBuckets = 60;

type GapKind = "gap" | "readerGap" | "sequenceJump";
type GapRange = {
  start: bigint;
  end: bigint;
  kind: Exclude<GapKind, "sequenceJump">;
};

function gapAttribution(inspection: FramingInspection, instance: string) {
  const ranges: GapRange[] = [];
  for (const item of inspection.items) {
    const reader = item.kind === "reader_gap";
    const owner = reader ? item.gap : item.event;
    if (
      owner.instanceEpoch !== instance ||
      !sameSessionIdentity(owner, inspection.target)
    )
      continue;
    const range = reader
      ? item.gap.missingEventRange
      : item.event.kind === "gap"
        ? item.event.payload.missingEventRange
        : undefined;
    if (!range) continue;
    const start = parseU64(range.start);
    const end = parseU64(range.end);
    if (start !== undefined && end !== undefined && start < end)
      ranges.push({ start, end, kind: reader ? "readerGap" : "gap" });
  }
  ranges.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));

  // 按跳号顺序消费区间。跨过多个跳号的证据只需保留各类最远右端。
  const through = { gap: 0n, readerGap: 0n };
  let cursor = 0;
  return (start: bigint, end: bigint, kinds: Set<GapKind>) => {
    if (through.gap > start) kinds.add("gap");
    if (through.readerGap > start) kinds.add("readerGap");
    let covered =
      through.gap > through.readerGap ? through.gap : through.readerGap;
    if (covered < start) covered = start;
    while (cursor < ranges.length && ranges[cursor]!.start < end) {
      const range = ranges[cursor++]!;
      if (range.end <= start) continue;
      kinds.add(range.kind);
      if (range.start > covered) kinds.add("sequenceJump");
      if (range.end > covered) covered = range.end;
      if (range.end > through[range.kind]) through[range.kind] = range.end;
    }
    if (covered < end) kinds.add("sequenceJump");
  };
}

type BusBucket = {
  offsetMs: bigint;
  receivedBytes: bigint;
  acceptedBytes: bigint;
  unknownBytes: bigint;
  parsedFrames: number;
  failedFrames: number;
  gaps: Set<GapKind>;
  complete: boolean;
  framesComplete: boolean;
};

function length(start: string, end: string) {
  const from = parseU64(start);
  const after = parseU64(end);
  return from !== undefined && after !== undefined && after > from
    ? after - from
    : 0n;
}

function txBytes(ranges: { start: string; end: string }[]) {
  return ranges.reduce(
    (bytes, { start, end }) => bytes + length(start, end),
    0n,
  );
}

function invalidFrame(codec: Codec, bytes: Uint8Array) {
  if (bytes.length !== codec.byteLength) return true;
  try {
    return codec.decode(bytes).some((field) => field.checksum?.valid === false);
  } catch (error) {
    if (error instanceof ProtocolFieldError) return true;
    throw error;
  }
}

export function busLoad(
  inspection: FramingInspection,
  intervalMs: BusInterval,
  codec?: Codec,
) {
  const events = new Map<bigint, RawEvent>();
  const { target } = inspection;
  for (const item of inspection.items) {
    if (item.kind !== "source") continue;
    const event = item.event;
    const seq = parseU64(event.eventSeq);
    if (seq === undefined || !sameSessionIdentity(event, target)) continue;
    // 原批重投只计一次。相同序号的来源或内容冲突时不能任取一条。
    const previous = events.get(seq);
    if (previous && !sameJsonValue(previous, event)) return undefined;
    events.set(seq, event);
  }
  const sequences = [...events.keys()].sort((left, right) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const first = events.get(sequences[0] ?? -1n);
  const last = events.get(sequences.at(-1) ?? -1n);
  const origin = parseU64(first?.time.sourceMonoNs);
  const observedThrough = parseU64(last?.time.sourceMonoNs);
  if (
    !first ||
    origin === undefined ||
    observedThrough === undefined ||
    observedThrough < origin
  )
    return undefined;
  const width = BigInt(intervalMs) * 1_000_000n;
  const lastBucket = (observedThrough - origin) / width;
  const firstBucket =
    lastBucket >= BigInt(maxBuckets)
      ? lastBucket - BigInt(maxBuckets) + 1n
      : 0n;
  const buckets: BusBucket[] = Array.from(
    { length: Number(lastBucket - firstBucket + 1n) },
    (_, row) => ({
      offsetMs: (firstBucket + BigInt(row)) * BigInt(intervalMs),
      receivedBytes: 0n,
      acceptedBytes: 0n,
      unknownBytes: 0n,
      parsedFrames: 0,
      failedFrames: 0,
      gaps: new Set<GapKind>(),
      complete: false,
      framesComplete: false,
    }),
  );
  const bucketIndex = (time: bigint) => (time - origin) / width - firstBucket;
  const tick = new Map<bigint, bigint>();
  const attribute = gapAttribution(inspection, first.instanceEpoch);
  let previousSeq: bigint | undefined;
  let previousTime = origin;
  let resolution = 0n;
  for (const seq of sequences) {
    const event = events.get(seq)!;
    const time = parseU64(event.time.sourceMonoNs);
    if (
      event.time.clockId !== first.time.clockId ||
      event.instanceEpoch !== first.instanceEpoch ||
      time === undefined ||
      time < previousTime
    )
      return undefined;
    const eventResolution = parseU64(event.time.precision.resolutionNs);
    if (eventResolution === undefined) return undefined;
    if (eventResolution > resolution) resolution = eventResolution;
    tick.set(seq, time);
    const index = bucketIndex(time);
    if (
      event.kind === "gap" ||
      (previousSeq !== undefined && seq !== previousSeq + 1n)
    ) {
      const kinds = new Set<GapKind>();
      if (event.kind === "gap") kinds.add("gap");
      if (previousSeq !== undefined && seq > previousSeq + 1n)
        attribute(previousSeq + 1n, seq, kinds);
      const from = bucketIndex(previousTime);
      for (let row = from >= 0n ? Number(from) : 0; row <= Number(index); row++)
        for (const kind of kinds) buckets[row]!.gaps.add(kind);
    }
    previousSeq = seq;
    previousTime = time;
    const bucket = buckets[Number(index)];
    if (!bucket) continue;
    if (event.kind === "rx") {
      bucket.receivedBytes += length(
        event.payload.byteStart,
        event.payload.byteEnd,
      );
    } else if (event.kind === "tx") {
      bucket.acceptedBytes += txBytes(event.payload.acceptedRanges);
      bucket.unknownBytes += txBytes(event.payload.unknownRanges);
    }
  }

  let unresolved = 0;
  let parsedThrough: bigint | undefined;
  for (const frame of inspection.frames) {
    const after = parseU64(frame.eventEnd);
    const bytes = parseHex(frame.hex);
    if (after === undefined || !retainedSource(frame, bytes, events)) {
      unresolved += 1;
      continue;
    }
    const time = tick.get(after - 1n);
    if (time === undefined) {
      unresolved += 1;
      continue;
    }
    if (parsedThrough === undefined || time > parsedThrough)
      parsedThrough = time;
    const bucket = buckets[Number(bucketIndex(time))];
    if (!bucket) continue;
    bucket.parsedFrames += 1;
    if (codec && invalidFrame(codec, bytes)) bucket.failedFrames += 1;
  }
  const endSeq = parseU64(inspection.endEventSeq);
  const frameCoverage =
    endSeq === undefined
      ? parsedThrough
      : (tick.get(endSeq - 1n) ?? parsedThrough);
  const frameStartSeq = inspection.frameStart
    ? parseU64(inspection.frameStart.eventSeq)
    : sequences[0];
  const frameStartEvent =
    frameStartSeq === undefined ? undefined : events.get(frameStartSeq);
  const frameStartTime =
    frameStartSeq === undefined ? undefined : tick.get(frameStartSeq);
  const selectedByte = inspection.frameStart?.byteStart;
  // 块内游标和同时间刻度的前序事件都可能留下未扫描的前缀。
  const partialStart =
    (selectedByte !== undefined &&
      (frameStartEvent?.kind !== "rx" ||
        selectedByte !== frameStartEvent.payload.byteStart)) ||
    (frameStartSeq !== undefined &&
      frameStartTime !== undefined &&
      tick.get(frameStartSeq - 1n) === frameStartTime);
  const resolutionTooCoarse = resolution > width;
  for (const bucket of buckets) {
    const start = origin + bucket.offsetMs * 1_000_000n;
    const end = start + width;
    bucket.complete =
      !resolutionTooCoarse && bucket.gaps.size === 0 && end <= observedThrough;
    bucket.framesComplete =
      bucket.complete &&
      unresolved === 0 &&
      frameStartTime !== undefined &&
      (start > frameStartTime || (start === frameStartTime && !partialStart)) &&
      frameCoverage !== undefined &&
      end <= frameCoverage;
  }
  return {
    clock: first.time.clockId,
    resolution: String(resolution),
    resolutionTooCoarse,
    origin: String(origin),
    observedThrough: String(observedThrough),
    buckets,
    unresolved,
    hasCodec: Boolean(codec),
  };
}

export function busRates(
  bucket: BusBucket,
  interval: BusInterval,
  hasCodec: boolean,
) {
  const factor = BigInt(1000 / interval);
  return {
    received: bucket.complete ? bucket.receivedBytes * factor : undefined,
    accepted: bucket.complete ? bucket.acceptedBytes * factor : undefined,
    frames: bucket.framesComplete
      ? BigInt(bucket.parsedFrames) * factor
      : undefined,
    errors:
      hasCodec && bucket.framesComplete && bucket.parsedFrames > 0
        ? bucket.failedFrames / bucket.parsedFrames
        : undefined,
  };
}
