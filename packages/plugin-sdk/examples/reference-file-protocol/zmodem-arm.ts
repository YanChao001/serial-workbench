import type { readFileProtocolInput, ProtocolRxChunk } from "./session.ts";
import { zFrame, ZmodemWire, ZmodemWireError } from "./zmodem-wire.ts";

/** 返回完成有效启动头的 Raw 事件序号，保留同一事件中紧随其后的字节。 */
export async function waitForZmodemRequest(
  readInput: ReturnType<typeof readFileProtocolInput>,
  waitMs: number,
  signal: AbortSignal,
) {
  let pending: ProtocolRxChunk[] = [];
  let eventSeq: string | undefined;
  const wire = new ZmodemWire(
    {
      async read(remaining, signal) {
        signal.throwIfAborted();
        if (!pending.length)
          pending = (await readInput(remaining, signal)) ?? [];
        signal.throwIfAborted();
        const chunk = pending.shift();
        if (chunk) eventSeq = chunk.eventSeq;
        return chunk?.bytes;
      },
      async write() {
        throw new Error("Awaiting a ZMODEM request has no transmit authority");
      },
    },
    signal,
  );
  const deadline = performance.now() + waitMs;
  while (performance.now() < deadline) {
    try {
      const header = await wire.readHeader(
        Math.ceil(deadline - performance.now()),
      );
      if (!header) return undefined;
      if (header.type === zFrame.ZRQINIT) return eventSeq;
    } catch (error) {
      if (
        !(error instanceof ZmodemWireError) ||
        error.code === "ZMODEM_PEER_CANCELLED"
      )
        throw error;
    }
  }
  return undefined;
}
