import type { RawEvent, StreamItem } from "@serial-workbench/contracts";
import { streamSourceKey } from "./stream-model";

const SAMPLE_BYTES = 8192;
type Receive = Extract<RawEvent, { kind: "rx" }>;

/** 缺口两侧的字节不参与同一次编码识别。 */
export function receiveEncodingSample(items: readonly StreamItem[]): string {
  return collectReceiveSample(items, false).bytes;
}

/** 文本预览独立保留报文边界，跳过显式标记的二进制帧。 */
export function receiveTextSample(items: readonly StreamItem[]) {
  return collectReceiveSample(items, true);
}

function sameTextSegment(previous: Receive, current: Receive) {
  if (previous.time.clockId !== current.time.clockId) return false;
  const before = previous.payload.message;
  const after = current.payload.message;
  if (!before || !after) return before === after;
  return (
    before.messageId === after.messageId &&
    before.messageType === after.messageType &&
    before.messageLength === after.messageLength &&
    BigInt(before.fragmentOffset) +
      BigInt(previous.payload.byteEnd) -
      BigInt(previous.payload.byteStart) ===
      BigInt(after.fragmentOffset)
  );
}

function collectReceiveSample(items: readonly StreamItem[], textOnly: boolean) {
  let sample = "";
  let latest = { bytes: "", completeMessage: false };
  let source: string | undefined;
  let previous: Receive | undefined;
  for (const item of items) {
    if (
      item.kind === "reader_gap" ||
      ["gap", "configuration_boundary", "lifecycle"].includes(
        item.event.kind,
      ) ||
      (textOnly &&
        item.event.kind === "rx" &&
        item.event.payload.message?.messageType === "binary")
    ) {
      sample = "";
      previous = undefined;
    } else if (item.event.kind === "rx") {
      const key = streamSourceKey(item.event);
      const payload = item.event.payload;
      const message = payload.message;
      if (
        !previous ||
        source !== key ||
        previous.payload.byteEnd !== payload.byteStart ||
        previous.configurationRevision !== item.event.configurationRevision ||
        (textOnly && !sameTextSegment(previous, item.event))
      )
        sample = "";
      previous = item.event;
      source = key;
      if (sample.length < SAMPLE_BYTES) {
        const remaining = SAMPLE_BYTES - sample.length;
        sample += atob(
          payload.bytesBase64.slice(0, Math.ceil(remaining / 3) * 4),
        ).slice(0, remaining);
        latest = {
          bytes: sample,
          completeMessage:
            textOnly &&
            message !== undefined &&
            sample.length < SAMPLE_BYTES &&
            BigInt(message.fragmentOffset) +
              BigInt(payload.byteEnd) -
              BigInt(payload.byteStart) ===
              BigInt(message.messageLength),
        };
      }
    }
  }
  return latest;
}
