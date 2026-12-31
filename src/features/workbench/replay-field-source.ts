import type {
  CaptureRecord,
  RawEvent,
  Target,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { streamSourceKey } from "@/lib/stream-source";
import { captureRecordItems } from "./capture-record-items";
import type { FramingInspection } from "./framing-anomalies-model";
import type { FramingFrame } from "./framing-model";
import { createFixedReceiveScan } from "./fixed-receive-frame-scan";

export function replayFieldSources(records: readonly CaptureRecord[]) {
  const sources = new Map<string, Extract<RawEvent, { kind: "rx" }>>();
  for (const { entry } of records) {
    if (entry.kind !== "event" || entry.value.kind !== "rx") continue;
    const key = streamSourceKey(entry.value);
    if (!sources.has(key)) sources.set(key, entry.value);
  }
  return sources;
}

export function replayFieldPage(
  records: readonly CaptureRecord[],
  source: Extract<RawEvent, { kind: "rx" }>,
  anchor: bigint,
  width: number,
  frameLimit = 128,
) {
  const key = streamSourceKey(source);
  const target: Target = {
    hostId: source.hostId,
    id: source.sessionId,
    kind: "session",
    sessionId: source.sessionId,
    sessionEpoch: source.sessionEpoch,
  };
  const items = captureRecordItems(records).filter((item) =>
    item.kind === "source"
      ? streamSourceKey(item.event) === key
      : item.kind === "reader_gap" && streamSourceKey(item.gap) === key,
  );
  const recordOrdinals = new Map<string, string>();
  for (const { entry, recordOrdinal } of records) {
    if (entry.kind === "event" && streamSourceKey(entry.value) === key)
      recordOrdinals.set(entry.value.eventSeq, recordOrdinal);
  }
  const frames: FramingFrame[] = [];
  const breaks = new Set<string>();
  const scanner = createFixedReceiveScan(
    { sourceKey: key, anchor, width, frameLimit, byteLimit: 65_536 },
    ({ bytes, byteStart, eventStart, eventEnd, breakBefore }) => {
      if (breakBefore) breaks.add(String(byteStart));
      frames.push({
        hex: formatHex(bytes),
        byteStart: String(byteStart),
        byteEnd: String(byteStart + BigInt(width)),
        eventStart,
        eventEnd: String(eventEnd),
      });
    },
  );
  for (const item of items) {
    scanner.push(item);
    if (scanner.state().stop) break;
  }
  const { frameStart, gap, stop } = scanner.state();
  if (!frameStart) return;
  const inspection: FramingInspection = {
    target,
    items,
    frames,
    frameStart,
    recordOrdinals,
    breaks,
    fixedFrameWidth: width,
  };
  const { hostId, instanceEpoch, sessionId, sessionEpoch } = source;
  return {
    source: { hostId, instanceEpoch, sessionId, sessionEpoch },
    inspection,
    gap,
    limited: stop === "limit",
  };
}
