import type { RawEvent } from "@serial-workbench/contracts";
import { runReadOnlyHandler } from "./read-only-handler";
import { register } from "../../packages/plugin-sdk/examples/reference-framing/main";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import { connectTcp } from "../../packages/plugin-sdk/examples/reference-transport/tcp-transport";

// Independent wire bytes: wrap, missing, duplicate, jump, bad sum, short frame.
const wire = Buffer.from(
  "FEFE0AFFFF0A00000A03030A03030AF9F90AFA000AFB0A",
  "hex",
);

export async function readAnomalyPeer(): Promise<Buffer> {
  const host = "127.0.0.1";
  const signal = AbortSignal.timeout(5_000);
  let peer: Socket | undefined;
  const server = createServer((socket) => {
    peer = socket;
    socket.on("error", () => socket.destroy());
    socket.end(wire);
  });
  server.maxConnections = 1;
  try {
    server.listen(0, host);
    await once(server, "listening", { signal });
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("Missing TCP peer address");
    const connection = await connectTcp(host, address.port, signal);
    try {
      const received = Buffer.alloc(wire.length);
      let offset = 0;
      while (offset < received.length) {
        const bytes = await connection.read({
          maxBytes: Math.min(5, received.length - offset),
          waitMs: 500,
          signal,
        });
        if (!bytes) throw new Error("TCP peer ended before the last frame");
        received.set(bytes, offset);
        offset += bytes.length;
      }
      if (!received.equals(wire))
        throw new Error("TCP sample changed in transit");
      return received;
    } finally {
      await connection.close();
    }
  } finally {
    peer?.destroy();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

export async function scanAnomalyFrames(
  events: RawEvent[],
  actionId: string,
  registerParser = register,
) {
  const first = events[0]!;
  const { hostId, sessionId, sessionEpoch, instanceEpoch } = first;
  const nextEventSeq = String(BigInt(events.at(-1)!.eventSeq) + 1n);
  return runReadOnlyHandler(
    registerParser,
    "parsers",
    {
      instanceEpoch,
      actionId,
      target: {
        hostId,
        kind: "session",
        id: sessionId,
        sessionId,
        sessionEpoch,
      },
      params: {
        startEventSeq: first.eventSeq,
        endEventSeq: nextEventSeq,
        delimiterBase64: "Cg==",
        maxFrameLength: 4096,
      },
      revealTarget: { pageId: "workbench" },
    },
    async ({ startEventSeq }) => {
      if (startEventSeq !== first.eventSeq)
        throw new Error("Unexpected raw cursor");
      return { events, nextEventSeq, hasMore: false };
    },
  );
}
