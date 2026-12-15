import type { RawEvent } from "@serial-workbench/contracts";
import type { NodeActionHandler } from "../../packages/plugin-sdk/src/node";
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

export async function scanAnomalyFrames(events: RawEvent[], actionId: string) {
  const first = events[0]!;
  const { hostId, sessionId, sessionEpoch, instanceEpoch } = first;
  const nextEventSeq = String(BigInt(events.at(-1)!.eventSeq) + 1n);
  const unexpected = (): never => {
    throw new Error("Unexpected framing capability");
  };
  const handlers = new Map<string, NodeActionHandler>();
  const dispose = await register({
    onDispose: unexpected,
    actions: { register: unexpected },
    queries: { register: unexpected },
    parsers: {
      register: (id, handler) => {
        handlers.set(id, handler);
      },
    },
    contributions: { register: unexpected },
    configuration: { registerAction: unexpected, registerQuery: unexpected },
    transports: { register: unexpected },
    workers: { runConfirmedScript: unexpected, start: unexpected },
  });
  try {
    const scan = handlers.get(actionId);
    if (!scan) throw new Error("Missing framing parser");
    return await scan(
      {
        protocolVersion: "1.0",
        hostId,
        instanceEpoch,
        actorId: "test",
        requestId: "1",
        requestContext: "test",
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
      {
        taskContext: "test",
        signal: new AbortController().signal,
        actions: { invokeChild: unexpected },
        operations: { get: unexpected },
        progress: { report: unexpected },
        files: { protocol: unexpected, captureExport: unexpected },
        streams: {
          read: async ({ startEventSeq }) => {
            if (startEventSeq !== first.eventSeq)
              throw new Error("Unexpected raw cursor");
            return { events, nextEventSeq, hasMore: false };
          },
          followSession: unexpected,
          publishDerived: unexpected,
        },
      },
    );
  } finally {
    await dispose?.();
  }
}
