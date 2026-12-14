import type { Cursor, EventTime, RawEvent } from "@serial-workbench/contracts";

export function sameCursorScope(a: Cursor, b: Cursor) {
  return (
    a.hostId === b.hostId &&
    a.instanceEpoch === b.instanceEpoch &&
    a.scopeId === b.scopeId
  );
}

type Receive = Extract<RawEvent, { kind: "rx" }>;

/** 已分组的历史或显式消息不重算静默间隔，但仍须验证时钟连续。 */
export function breaksReceiveTiming(
  previous: EventTime,
  current: EventTime,
  idleMs: number | undefined,
  startNs = current.sourceMonoNs,
): boolean {
  if (
    previous.clockId !== current.clockId ||
    previous.precision.source !== current.precision.source ||
    previous.precision.resolutionNs !== current.precision.resolutionNs
  )
    return true;
  const elapsed = BigInt(startNs) - BigInt(previous.sourceMonoNs);
  return (
    elapsed < 0n ||
    (idleMs !== undefined && elapsed >= BigInt(idleMs) * 1_000_000n)
  );
}

// 空报文不推进 RX 偏移，同一位置的多条消息用事件序号区分。
export function isEmptyMessage({ payload }: Receive): boolean {
  return (
    payload.message?.messageLength === "0" &&
    payload.byteStart === payload.byteEnd &&
    payload.bytesBase64 === ""
  );
}

/** 调用方另行核对来源和字节水位。空报文独立占一个事件，不延续前后分片。 */
export function continuesMessage(previous: Receive, current: Receive): boolean {
  const before = previous.payload.message;
  const after = current.payload.message;
  if (!before || !after) return before === after;
  if (
    before.messageId !== after.messageId ||
    before.messageType !== after.messageType ||
    before.messageLength !== after.messageLength
  )
    return false;
  const size =
    BigInt(previous.payload.byteEnd) - BigInt(previous.payload.byteStart);
  const nextSize =
    BigInt(current.payload.byteEnd) - BigInt(current.payload.byteStart);
  const nextOffset = BigInt(after.fragmentOffset);
  return (
    size > 0n &&
    nextSize > 0n &&
    BigInt(before.fragmentOffset) + size === nextOffset &&
    nextOffset + nextSize <= BigInt(after.messageLength)
  );
}

/** 同一来源由 Host 实例、会话及会话代次共同定位。 */
export function streamSourceKey(
  source: Pick<
    RawEvent,
    "hostId" | "instanceEpoch" | "sessionId" | "sessionEpoch"
  >,
): string {
  return JSON.stringify([
    source.hostId,
    source.instanceEpoch,
    source.sessionId,
    source.sessionEpoch,
  ]);
}
