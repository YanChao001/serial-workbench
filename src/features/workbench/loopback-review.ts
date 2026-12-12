import type {
  SourceRange,
  StreamItem,
  Target,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { checksumBytes } from "../../../packages/plugin-sdk/src/wire-checksum";
import { sameSessionIdentity } from "@/lib/host-target";
import { confirmedTxRange } from "./send-history-model";
import { sliceRawBytes } from "./stream-model";

type Probe = {
  target: Target;
  seed: number;
  runTag: string;
  frameBytes: number;
};
type Frame = {
  sequence: number;
  state: string;
  receivedBytes: number;
  operationId: string;
  source?: SourceRange;
};

const hex = (bytes: Uint8Array) => formatHex(bytes).replaceAll(" ", "");
const crc = (bytes: Uint8Array) => hex(checksumBytes(bytes, "crc32", "big"));
const equals = (left: Uint8Array, right: Uint8Array) =>
  left.length === right.length && left.every((byte, i) => right[i] === byte);

function sequence(bytes: Uint8Array, probe: Probe) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0, true) === probe.seed &&
    hex(bytes.subarray(8, 16)).toLowerCase() === probe.runTag
  )
    return view.getUint32(4, true);
}

// 原始事件按序保留。只定位收据中的半开区间，不在其他流量中搜索相似载荷。
function eventIndex(items: readonly StreamItem[], start: bigint) {
  let low = 0,
    high = items.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    const item = items[mid]!;
    const event =
      item.kind === "source"
        ? item.event.eventSeq
        : item.gap.missingEventRange.start;
    if (BigInt(event) < start) low = mid + 1;
    else high = mid;
  }
  return low;
}

function rawPair(
  items: readonly StreamItem[],
  instanceEpoch: string,
  probe: Probe,
  frame: Frame,
) {
  const { source, operationId } = frame;
  const size = probe.frameBytes;
  if (
    !source ||
    source.direction !== "rx" ||
    !source.byteStart ||
    !source.byteEnd ||
    frame.receivedBytes !== size ||
    (frame.state !== "compared" && frame.state !== "marker_mismatch")
  )
    return;
  const start = BigInt(source.eventStart);
  const span = BigInt(source.eventEnd) - start;
  // 每条非空 RX 至少贡献一个字节，TX 终态可在回显之前、之间或之后出现。
  if (
    span < 1n ||
    span > BigInt(size + 1) ||
    BigInt(source.byteEnd) - BigInt(source.byteStart) !== BigInt(size)
  )
    return;
  const first = eventIndex(items, start);
  const last = first + Number(span) - 1;
  const prior = first - (items[first - 1]?.event?.kind === "tx" ? 2 : 1);
  const intent = items[prior]?.event;
  if (
    intent?.kind !== "tx_intent" ||
    intent.payload.operationId !== operationId ||
    intent.instanceEpoch !== instanceEpoch ||
    !sameSessionIdentity(intent, source) ||
    BigInt(intent.eventSeq) !== start - BigInt(first - prior) ||
    BigInt(intent.payload.byteEnd) - BigInt(intent.payload.byteStart) !==
      BigInt(size)
  )
    return;
  const tx = sliceRawBytes(intent.payload.bytesBase64, BigInt(size), 0, size);
  if (!tx || tx.length !== size || sequence(tx, probe) !== frame.sequence)
    return;
  const rx = new Uint8Array(size);
  let offset = 0,
    confirmed = false;
  for (let i = prior + 1; i <= last + 1; i++) {
    if (i > last && confirmed) break;
    const event = items[i]?.event;
    if (
      !event ||
      !sameSessionIdentity(event, source) ||
      event.instanceEpoch !== instanceEpoch ||
      event.configurationRevision !== intent.configurationRevision ||
      BigInt(event.eventSeq) !== start + BigInt(i - first)
    )
      return;
    if (event.kind === "tx") {
      const receipt = event.payload;
      if (
        confirmed ||
        i === first ||
        i === last ||
        !confirmedTxRange(receipt, operationId, probe.target, BigInt(size)) ||
        receipt.bytesBase64 !== intent.payload.bytesBase64 ||
        receipt.byteStart !== intent.payload.byteStart ||
        receipt.byteEnd !== intent.payload.byteEnd
      )
        return;
      confirmed = true;
    } else {
      if (event.kind !== "rx" || i < first || i > last) return;
      const { byteStart, byteEnd, bytesBase64 } = event.payload;
      const length = BigInt(byteEnd) - BigInt(byteStart);
      if (
        BigInt(byteStart) !== BigInt(source.byteStart) + BigInt(offset) ||
        length <= 0n ||
        length > BigInt(size - offset)
      )
        return;
      const part = sliceRawBytes(bytesBase64, length, 0, Number(length));
      if (!part || part.length !== Number(length)) return;
      rx.set(part, offset);
      offset += part.length;
    }
  }
  if (confirmed && offset === size) return { tx, rx };
}

export function reviewLoopback(
  items: readonly StreamItem[],
  instanceEpoch: string,
  report: Probe & { frames: readonly Frame[] },
) {
  const echoes = new Map<number, Uint8Array>();
  return report.frames.map((frame) => {
    const pair = rawPair(items, instanceEpoch, report, frame);
    if (!pair) return;
    const { tx, rx } = pair;
    const received = sequence(rx, report);
    const earlier = received === undefined ? undefined : echoes.get(received);
    const repeated = earlier !== undefined && equals(earlier, rx);
    if (frame.state === "compared" && equals(tx, rx))
      echoes.set(frame.sequence, rx);
    return { received, repeated, tx: crc(tx), rx: crc(rx) };
  });
}
