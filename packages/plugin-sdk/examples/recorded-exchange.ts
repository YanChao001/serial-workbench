import type { NodeActionHandler } from "@serial-workbench/plugin-sdk/node";

function positive(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value) <= 18_446_744_073_709_551_615n
  );
}

export async function readRecordedExchange(
  call: Parameters<NodeActionHandler>[0],
  task: Parameters<NodeActionHandler>[1],
  budget: number,
  acceptCommand: (command: string) => boolean,
  consume: (bytes: Buffer, seq: string) => "next" | "stop" | "reject",
): Promise<boolean> {
  const { target, hostId, instanceEpoch, params } = call;
  const { sessionId, sessionEpoch } = target;
  const { startEventSeq, configurationRevision } = params;
  task.signal.throwIfAborted();
  if (
    target.kind !== "session" ||
    target.hostId !== hostId ||
    !sessionId ||
    target.id !== sessionId ||
    !sessionEpoch ||
    !positive(startEventSeq) ||
    !positive(configurationRevision)
  )
    throw new Error("Invalid exchange source");

  let cursor = BigInt(startEventSeq);
  let remaining = 32;
  let nextByte: string | undefined;
  while (remaining > 0 && budget > 0) {
    const page = await task.streams.read({
      sessionId,
      sessionEpoch,
      startEventSeq: String(cursor),
      maxEvents: String(remaining),
      maxBytes: String(budget),
    });
    task.signal.throwIfAborted();
    if (
      !page.events.length ||
      page.events.length > remaining ||
      page.nextEventSeq !== String(cursor + BigInt(page.events.length))
    )
      return false;
    remaining -= page.events.length;
    for (const event of page.events) {
      if (
        event.eventSeq !== String(cursor) ||
        event.hostId !== hostId ||
        event.instanceEpoch !== instanceEpoch ||
        event.sessionId !== sessionId ||
        event.sessionEpoch !== sessionEpoch ||
        event.configurationRevision !== configurationRevision ||
        (event.kind !== "tx" && event.kind !== "rx")
      )
        return false;
      cursor++;
      const { byteStart, byteEnd, bytesBase64 } = event.payload;
      if (!bytesBase64 || bytesBase64.length > Math.ceil(budget / 3) * 4)
        return false;
      const bytes = Buffer.from(bytesBase64, "base64");
      budget -= bytes.length;
      if (
        budget < 0 ||
        bytes.toString("base64") !== bytesBase64 ||
        BigInt(byteStart) + BigInt(bytes.length) !== BigInt(byteEnd)
      )
        return false;

      if (event.eventSeq === startEventSeq) {
        if (
          event.kind !== "tx" ||
          event.payload.outcome !== "accepted" ||
          event.payload.sessionId !== sessionId ||
          event.payload.sessionEpoch !== sessionEpoch ||
          !acceptCommand(bytes.toString("latin1"))
        )
          return false;
        continue;
      }
      if (
        event.kind !== "rx" ||
        event.payload.message ||
        (nextByte !== undefined && byteStart !== nextByte)
      )
        return false;
      nextByte = byteEnd;
      const decision = consume(bytes, event.eventSeq);
      if (decision !== "next") return decision === "stop";
    }
    if (!page.hasMore) return true;
  }
  return false;
}
