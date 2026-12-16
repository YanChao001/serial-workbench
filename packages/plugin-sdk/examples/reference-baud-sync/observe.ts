import { setTimeout as delay } from "node:timers/promises";
import type {
  NodeActionHandler,
  StreamReadResult,
} from "@serial-workbench/plugin-sdk/node";

function positive(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value) <= 18_446_744_073_709_551_615n
  );
}

const interrupted = { status: "interrupted" } as const;

export const observe: NodeActionHandler = async (call, task) => {
  const { target, instanceEpoch, params } = call;
  const { sessionId, sessionEpoch } = target;
  const { boundaryEventSeq, configurationRevision } = params;
  const { signal } = task;
  signal.throwIfAborted();
  if (
    target.kind !== "session" ||
    !sessionId ||
    sessionId !== target.id ||
    !sessionEpoch ||
    !positive(boundaryEventSeq) ||
    !positive(configurationRevision)
  )
    throw new Error("Invalid configuration observation");

  const deadline = performance.now() + 500;
  let cursor = boundaryEventSeq;
  let nextByte: string | undefined;
  let consecutive = 0;
  let matched = false;
  for (let reads = 0; reads < 32; reads++) {
    signal.throwIfAborted();
    const finalRead = performance.now() >= deadline;
    let page: StreamReadResult;
    try {
      page = await task.streams.read({
        sessionId,
        sessionEpoch,
        startEventSeq: cursor,
        maxEvents: "32",
        maxBytes: "65536",
      });
    } catch (error) {
      signal.throwIfAborted();
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "CURSOR_EXPIRED"
      )
        return interrupted;
      throw error;
    }
    signal.throwIfAborted();
    for (const event of page.events) {
      if (
        event.hostId !== target.hostId ||
        event.instanceEpoch !== instanceEpoch ||
        event.sessionId !== sessionId ||
        event.sessionEpoch !== sessionEpoch ||
        event.configurationRevision !== configurationRevision ||
        event.eventSeq !== cursor
      )
        return interrupted;
      cursor = String(BigInt(cursor) + 1n);
      if (event.eventSeq === boundaryEventSeq) {
        if (
          event.kind !== "configuration_boundary" ||
          event.payload.revision !== configurationRevision ||
          event.payload.certainty !== "confirmed"
        )
          return interrupted;
        continue;
      }
      if (
        event.kind === "configuration_boundary" ||
        event.kind === "gap" ||
        event.kind === "lifecycle"
      )
        return interrupted;
      if (event.kind !== "rx") continue;
      const { bytesBase64, byteStart, byteEnd } = event.payload;
      const bytes = Buffer.from(bytesBase64, "base64");
      if (
        (nextByte !== undefined && byteStart !== nextByte) ||
        BigInt(byteEnd) - BigInt(byteStart) !== BigInt(bytes.length)
      )
        return interrupted;
      nextByte = byteEnd;
      for (const byte of bytes) {
        consecutive = byte === 0x55 ? consecutive + 1 : 0;
        if (consecutive >= 4) matched = true;
      }
    }
    if (page.nextEventSeq !== cursor || cursor === boundaryEventSeq)
      return interrupted;
    if (page.hasMore) continue;
    if (finalRead) return { status: matched ? "matched" : "insufficient" };
    const wait = Math.min(25, deadline - performance.now());
    if (wait > 0) await delay(wait, undefined, { signal });
  }
  return interrupted;
};
