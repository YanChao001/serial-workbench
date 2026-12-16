import type { RawEvent, StreamItem, Target } from "@serial-workbench/contracts";
import { sameSessionIdentity } from "@/lib/host-target";
import { base64ToBytes } from "@/lib/base64";
import type { ModbusUnitRouting } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-exchange";
import { modbusFrameLimits } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/modbus-frame";
import { createTracePairs } from "./modbus-trace-pair";

export type TraceSource = {
  target: Target;
  instanceEpoch: string;
  configurationRevision: string;
  items: readonly StreamItem[];
};
export type TraceSettings = {
  routing: ModbusUnitRouting;
  timeoutMs: number;
  from?: bigint;
};

function lane() {
  return {
    buffer: new Uint8Array(modbusFrameLimits.tcp),
    used: 0,
    next: undefined as string | undefined,
    first: undefined as RawEvent | undefined,
  };
}

// Only the latest continuous run is eligible. Never guess an MBAP boundary inside a chunk.
export function readModbusTrace(source: TraceSource, settings: TraceSettings) {
  const { target, instanceEpoch, configurationRevision, items } = source;
  const events: RawEvent[] = [];
  let cut = false;
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind === "reader_gap") {
      cut = true;
      break;
    }
    const e = item.event;
    if (settings.from !== undefined && BigInt(e.eventSeq) < settings.from)
      break;
    const after = events.at(-1);
    if (
      events.length >= 512 ||
      !sameSessionIdentity(e, target) ||
      e.instanceEpoch !== instanceEpoch ||
      e.configurationRevision !== configurationRevision ||
      e.kind === "gap" ||
      e.kind === "lifecycle" ||
      e.kind === "configuration_boundary" ||
      (after &&
        (BigInt(e.eventSeq) + 1n !== BigInt(after.eventSeq) ||
          e.time.clockId !== after.time.clockId ||
          BigInt(e.time.sourceMonoNs) > BigInt(after.time.sourceMonoNs)))
    ) {
      cut = true;
      break;
    }
    events.push(e);
    if (settings.from === BigInt(e.eventSeq)) break;
  }
  const first = events.at(-1),
    last = events[0];
  if (
    settings.from !== undefined &&
    (!first || BigInt(first.eventSeq) !== settings.from)
  )
    return "range";
  if (!first || !last) return "empty";
  const pairs = createTracePairs(
    BigInt(settings.timeoutMs) * 1000000n,
    settings.routing,
  );
  const lanes = { tx: lane(), rx: lane() };
  let bytes = 0,
    frames = 0;
  for (const e of events.reverse()) {
    if (e.kind !== "rx" && e.kind !== "tx") continue;
    if (e.kind === "tx") {
      const p = e.payload;
      if (
        p.sessionId !== e.sessionId ||
        p.sessionEpoch !== e.sessionEpoch ||
        p.outcome !== "accepted" ||
        p.unknownRanges.length
      )
        return "unconfirmed";
      let cursor = p.byteStart;
      for (const range of p.acceptedRanges) {
        if (range.start !== cursor || BigInt(range.end) <= BigInt(cursor))
          return "unconfirmed";
        cursor = range.end;
      }
      if (cursor !== p.byteEnd) return "unconfirmed";
    }
    const { bytesBase64, byteStart, byteEnd } = e.payload;
    const stream = lanes[e.kind];
    if (stream.next !== undefined && stream.next !== byteStart) return "range";
    stream.next = byteEnd;
    if (bytesBase64.length > 87384) return "limit";
    let data: Uint8Array;
    try {
      data = base64ToBytes(bytesBase64);
    } catch {
      return "invalid";
    }
    if (BigInt(byteEnd) - BigInt(byteStart) !== BigInt(data.length))
      return "range";
    bytes += data.length;
    if (bytes > 65536) return "limit";
    const { buffer } = stream;
    for (const byte of data) {
      if (!stream.used) stream.first = e;
      buffer[stream.used++] = byte;
      if (stream.used < 6) continue;
      const length = 6 + buffer[4]! * 256 + buffer[5]!;
      if (buffer[2] || buffer[3] || length < 8 || length > buffer.length)
        return "invalid";
      if (stream.used === length) {
        if (++frames > 256) return "limit";
        try {
          pairs.frame(e.kind, buffer.slice(0, length), stream.first!, e);
        } catch {
          return "invalid";
        }
        stream.used = 0;
      }
    }
  }
  const rows = pairs.finish(last);
  // Keep unit and PDU identical. Only the transaction ID may differ.
  const groups = new Map<
    string,
    { min: bigint; max: bigint; count: number; firstId: number }
  >();
  for (const { state, request, elapsed, id } of rows) {
    if (state !== "matched" || !request || elapsed === undefined) continue;
    const key = request.subarray(2).join(",");
    const group = groups.get(key);
    if (!group)
      groups.set(key, { min: elapsed, max: elapsed, count: 1, firstId: id });
    else {
      group.count++;
      if (elapsed < group.min) group.min = elapsed;
      if (elapsed > group.max) group.max = elapsed;
    }
  }
  const spreads = Array.from(groups.values()).filter(
    (group) => group.count > 1,
  );
  return {
    rows,
    spreads,
    first,
    last,
    cut,
    partial: !!(lanes.tx.used || lanes.rx.used),
    settings,
  };
}
