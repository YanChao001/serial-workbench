import type {
  EventTime,
  RawEvent,
  StreamItem,
  TextEncoding,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import { continuesMessage, streamSourceKey } from "@/lib/stream-source";
import { createTextDecoder } from "@/lib/text-encoding";
import type { StreamHexSelection } from "./stream-hex-selection";
import {
  readStreamByteSelection,
  type StreamByteRow,
} from "./stream-byte-selection";
import { streamEventBookmark, type StreamBookmark } from "./stream-location";
import type { StreamSourceEvents } from "./stream-record-source";

export const STREAM_COPY_LIMIT = 65_536;
type Receive = Extract<RawEvent, { kind: "rx" }>;

// Resolve against the current retained source, never against rendered text or a
// partly evicted display row. Only assemble on an explicit copy request.
export function readWholeMessage(
  items: readonly StreamItem[],
  anchor: Receive,
) {
  const message = anchor.payload.message;
  if (!message) return;
  const length = BigInt(message.messageLength);
  if (length === 0n || length > BigInt(STREAM_COPY_LIMIT)) return;
  const scope = streamSourceKey(anchor);
  const start = String(
    BigInt(anchor.payload.byteStart) - BigInt(message.fragmentOffset),
  );
  const result = new Uint8Array(Number(length));
  let previous: Receive | undefined;
  let found = false;
  let offset = 0;
  for (const item of items) {
    const event = item.event;
    if (
      !previous &&
      (event?.kind !== "rx" ||
        event.payload.byteStart !== start ||
        event.payload.message?.messageId !== message.messageId ||
        streamSourceKey(event) !== scope)
    )
      continue;
    if (
      event?.kind !== "rx" ||
      streamSourceKey(event) !== scope ||
      event.configurationRevision !== anchor.configurationRevision
    )
      return;
    const part = event.payload.message;
    if (
      !part ||
      part.messageType !== message.messageType ||
      part.messageLength !== message.messageLength ||
      part.fragmentOffset !== String(offset)
    )
      return;
    if (
      previous &&
      (previous.payload.byteEnd !== event.payload.byteStart ||
        !continuesMessage(previous, event))
    )
      return;
    if (
      event.eventSeq === anchor.eventSeq &&
      part.fragmentOffset === message.fragmentOffset
    ) {
      if (event.payload.bytesBase64 !== anchor.payload.bytesBase64) return;
      found = true;
    }
    const size =
      BigInt(event.payload.byteEnd) - BigInt(event.payload.byteStart);
    if (size <= 0n || BigInt(offset) + size > length) return;
    if (event.payload.bytesBase64.length !== Math.ceil(Number(size) / 3) * 4)
      return;
    const bytes = base64ToBytes(event.payload.bytesBase64);
    if (bytes.length !== Number(size)) return;
    result.set(bytes, offset);
    offset += bytes.length;
    if (offset === result.length) return found ? result : undefined;
    previous = event;
  }
}

export const STREAM_COPY_FORMATS = [
  "text",
  "hex",
  "timed",
  "c",
  "python",
  "base64",
] as const;
export type StreamCopyFormat = (typeof STREAM_COPY_FORMATS)[number];

type TimedPart = {
  start: number;
  end: number;
  time: EventTime;
  endsMessage?: true;
};

export type StreamCopySample = {
  bytes: Uint8Array;
  offset: bigint;
  direction: "RX" | "TX";
  parts: TimedPart[];
};

export type LocatedStreamCopySample = StreamCopySample & {
  anchor: StreamBookmark;
};

export function readStreamCopySample(
  rows: readonly (StreamByteRow & { itemIndexes: number[] })[],
  projected: readonly { item: StreamItem; itemIndex: number }[],
  selection: StreamHexSelection,
  sourceEvents?: StreamSourceEvents,
): LocatedStreamCopySample | undefined {
  const raw = readStreamByteSelection(rows, selection, STREAM_COPY_LIMIT);
  if (!raw) return;
  const items = new Map(
    projected.map(({ item, itemIndex }) => [itemIndex, item]),
  );
  const parts: TimedPart[] = [];
  let direction: StreamCopySample["direction"] | undefined;
  let anchor: StreamBookmark | undefined;
  let previousEvent: RawEvent | undefined;
  for (const segment of raw.segments) {
    let position = segment.start;
    for (const index of rows[segment.rowIndex]!.itemIndexes) {
      const item = items.get(index);
      if (item?.kind !== "source") return;
      const displayed = item.event;
      if (
        displayed.kind !== "rx" &&
        displayed.kind !== "tx" &&
        displayed.kind !== "tx_intent"
      )
        return;
      const end = BigInt(displayed.payload.byteEnd);
      const limit = end < segment.end ? end : segment.end;
      if (limit <= position) continue;
      for (const event of sourceEvents?.(displayed) ?? [displayed]) {
        if (
          event.kind !== "rx" &&
          event.kind !== "tx" &&
          event.kind !== "tx_intent"
        )
          return;
        const start = BigInt(event.payload.byteStart);
        const sourceEnd = BigInt(event.payload.byteEnd);
        if (sourceEnd <= position) continue;
        if (start > position) return;
        const current = event.kind === "rx" ? "RX" : "TX";
        if (direction && current !== direction) return;
        direction = current;
        const stop = sourceEnd < limit ? sourceEnd : limit;
        anchor ??= streamEventBookmark(event);
        const previous = parts.at(-1);
        if (previous && previousEvent === event)
          previous.end = Number(stop - raw.offset);
        else {
          // 用户可以跨报文选字节，但两个报文的字节不能拼成一个字符。
          if (
            previous &&
            previousEvent?.kind === "rx" &&
            event.kind === "rx" &&
            !continuesMessage(previousEvent, event)
          )
            previous.endsMessage = true;
          parts.push({
            start: Number(position - raw.offset),
            end: Number(stop - raw.offset),
            time: event.time,
          });
        }
        previousEvent = event;
        position = stop;
        if (position === limit) break;
      }
      if (position !== limit) return;
      if (position === segment.end) break;
    }
    if (position !== segment.end) return;
  }
  if (!direction || !anchor) return;
  return { bytes: raw.bytes, offset: raw.offset, direction, parts, anchor };
}

export function formatStreamCopy(
  sample: StreamCopySample,
  format: StreamCopyFormat,
  encoding: TextEncoding,
  timeSource: "source" | "received",
): string {
  const { bytes, direction, offset, parts } = sample;
  switch (format) {
    case "hex":
      return formatHex(bytes);
    case "base64":
      return bytesToBase64(bytes);
    case "c": {
      const lines: string[] = [];
      for (let start = 0; start < bytes.length; start += 16) {
        const values = formatHex(bytes.subarray(start, start + 16))
          .split(" ")
          .map((pair) => "0x" + pair);
        lines.push("  " + values.join(", ") + ",");
      }
      return "const unsigned char data[] = {\n" + lines.join("\n") + "\n};";
    }
    case "python":
      return (
        'b"' +
        formatHex(bytes)
          .split(" ")
          .map((pair) => "\\x" + pair)
          .join("") +
        '"'
      );
    case "text":
    case "timed": {
      const decoder = createTextDecoder(encoding);
      if (format === "text" && !parts.some((part) => part.endsMessage))
        return decoder.decode(bytes);
      return parts
        .map(({ start, end, time, endsMessage }, index) => {
          const text = decoder.decode(bytes.subarray(start, end), {
            stream: !endsMessage && index + 1 < parts.length,
          });
          if (format === "text") return text;
          const timestamp =
            timeSource === "source"
              ? (time.sourceWallTime ?? time.receivedWallTime)
              : time.receivedWallTime;
          return [
            timestamp,
            direction,
            (offset + BigInt(start)).toString(),
            JSON.stringify(text),
          ].join("\t");
        })
        .join(format === "text" ? "" : "\n");
    }
  }
}
