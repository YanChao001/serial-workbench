import type {
  NodeActionHandler,
  NodeRegister,
} from "@serial-workbench/plugin-sdk/node";

const unavailable = { outcome: "unavailable" } as const;

function positive(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[1-9][0-9]{0,19}$/.test(value) &&
    BigInt(value) <= 18_446_744_073_709_551_615n
  );
}

function identify(line: string, firstRxSeq: string, lastRxSeq: string) {
  const text = line.endsWith("\r") ? line.slice(0, -1) : line;
  if (!/^[\x20-\x7e]+$/.test(text)) return unavailable;
  const fields = text.split(",").map((field) => field.trim());
  if (
    fields.length !== 4 ||
    fields.some((field) => !field || field.length > 128)
  )
    return unavailable;
  return {
    outcome: "identified",
    manufacturer: fields[0]!,
    model: fields[1]!,
    serialNumber: fields[2]!,
    firmware: fields[3]!,
    firstRxSeq,
    lastRxSeq,
  };
}

const inspect: NodeActionHandler = async (call, task) => {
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
    throw new Error("Invalid identification source");

  let cursor = BigInt(startEventSeq);
  let remaining = 32;
  let budget = 65536;
  let nextByte: string | undefined;
  let line = "";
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
      return unavailable;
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
        return unavailable;
      cursor++;
      const { byteStart, byteEnd, bytesBase64 } = event.payload;
      if (!bytesBase64 || bytesBase64.length > Math.ceil(budget / 3) * 4)
        return unavailable;
      const bytes = Buffer.from(bytesBase64, "base64");
      budget -= bytes.length;
      if (
        budget < 0 ||
        bytes.toString("base64") !== bytesBase64 ||
        BigInt(byteStart) + BigInt(bytes.length) !== BigInt(byteEnd)
      )
        return unavailable;

      if (event.eventSeq === startEventSeq) {
        if (
          event.kind !== "tx" ||
          event.payload.outcome !== "accepted" ||
          event.payload.sessionId !== sessionId ||
          event.payload.sessionEpoch !== sessionEpoch ||
          !/^\*IDN\?\r?\n$/i.test(bytes.toString("latin1"))
        )
          return unavailable;
        continue;
      }
      if (
        event.kind !== "rx" ||
        event.payload.message ||
        (nextByte !== undefined && byteStart !== nextByte)
      )
        return unavailable;
      nextByte = byteEnd;
      // A single RX event can include a later, unrelated line.
      const lf = bytes.indexOf(10);
      const end = lf === -1 ? bytes.length : lf;
      if (line.length + end >= 512) return unavailable;
      line += bytes.toString("latin1", 0, end);
      if (lf !== -1)
        return identify(
          line,
          String(BigInt(startEventSeq) + 1n),
          event.eventSeq,
        );
    }
    if (!page.hasMore) break;
  }
  return unavailable;
};

export const register: NodeRegister = (context) => {
  context.actions.register("swb.market.scpi-identity.inspect", inspect);
  return () => {};
};
