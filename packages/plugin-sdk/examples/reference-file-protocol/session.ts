import { setTimeout as sleep } from "node:timers/promises";
import type {
  Call,
  NodeTaskContext,
  Operation,
} from "@serial-workbench/plugin-sdk/node";
import type { XmodemChannel } from "./xmodem.ts";

export type Session = Call["target"] & {
  kind: "session";
  sessionId: string;
  sessionEpoch: string;
};

const ttlMs = 30000;
const renewAfterMs = 10000;
const pollMs = 20;
const settlementMs = 5000;

export type ProtocolRxChunk = { eventSeq: string; bytes: Buffer };

export function readFileProtocolInput(
  task: NodeTaskContext,
  session: Session,
  startEventSeq: string,
  beforeRead: (signal: AbortSignal) => void | Promise<void>,
) {
  let nextEventSeq = startEventSeq;
  let nextRxOffset: string | undefined;
  return async (waitMs: number, signal: AbortSignal) => {
    const end = performance.now() + waitMs;
    while (performance.now() < end) {
      await beforeRead(signal);
      const page = await task.streams.read({
        sessionId: session.sessionId,
        sessionEpoch: session.sessionEpoch,
        startEventSeq: nextEventSeq,
        maxEvents: "32",
        maxBytes: "65536",
      });
      signal.throwIfAborted();
      const chunks: ProtocolRxChunk[] = [];
      for (const event of page.events) {
        if (
          event.hostId !== session.hostId ||
          event.sessionId !== session.sessionId ||
          event.sessionEpoch !== session.sessionEpoch ||
          event.kind === "gap" ||
          event.kind === "configuration_boundary" ||
          (event.kind === "lifecycle" &&
            (event.payload.state === "closed" ||
              event.payload.state === "disconnected" ||
              event.payload.state === "closing"))
        ) {
          throw new Error("The file protocol source lost continuity");
        }
        if (event.kind !== "rx") continue;
        const { byteStart, byteEnd, bytesBase64, message } = event.payload;
        const bytes = Buffer.from(bytesBase64, "base64");
        if (
          message ||
          (nextRxOffset !== undefined && byteStart !== nextRxOffset) ||
          BigInt(byteEnd) - BigInt(byteStart) !== BigInt(bytes.length)
        ) {
          throw new Error("The file protocol source lost continuity");
        }
        if (bytes.length) chunks.push({ eventSeq: event.eventSeq, bytes });
        nextRxOffset = byteEnd;
      }
      nextEventSeq = page.nextEventSeq;
      if (chunks.length) return chunks;
      if (!page.hasMore) {
        const wait = Math.min(pollMs, end - performance.now());
        if (wait > 0) await sleep(wait, undefined, { signal });
      }
    }
    return undefined;
  };
}

function pending(operation: Operation) {
  return (
    operation.state === "queued" ||
    operation.state === "running" ||
    operation.state === "cancel_requested"
  );
}

async function operationWhen(
  task: NodeTaskContext,
  operation: Operation,
  waitMs: number,
  ready: (operation: Operation) => boolean,
) {
  const deadline = performance.now() + waitMs;
  while (!ready(operation) && pending(operation)) {
    if (performance.now() >= deadline) {
      throw new Error(
        "The Host operation did not settle within its time budget",
      );
    }
    await sleep(pollMs, undefined, { signal: task.signal });
    operation = await task.operations.get({
      operationId: operation.operationId,
    });
  }
  task.signal.throwIfAborted();
  return operation;
}

async function control(
  task: NodeTaskContext,
  session: Session,
  actionId: "lease.renew" | "lease.release",
  leaseId: string,
) {
  const operation = await task.actions.invokeChild({
    actionId,
    target: session,
    params: {
      leaseId,
      ...(actionId === "lease.renew" ? { ttlMs: String(ttlMs) } : {}),
    },
  });
  const settled = await operationWhen(
    task,
    operation,
    settlementMs,
    () => false,
  );
  const expected = actionId === "lease.renew" ? "active" : "released";
  if (
    settled.state !== "succeeded" ||
    settled.result?.kind !== "lease" ||
    settled.result.value.leaseId !== leaseId ||
    settled.result.value.kind !== "file_protocol" ||
    settled.result.value.state !== expected
  ) {
    throw new Error(
      "The Host did not confirm the file protocol lease transition",
    );
  }
}

export async function withFileProtocolSession<T>(
  task: NodeTaskContext,
  session: Session,
  startEventSeq: string | (() => Promise<string>) | undefined,
  run: (
    channel: XmodemChannel,
    lastAcceptedWrite: () => string | undefined,
  ) => Promise<T>,
  expectedRevision?: string,
): Promise<T> {
  let acquiredAt = performance.now();
  const acquisition = await task.actions.invokeChild({
    actionId: "lease.acquire",
    target: session,
    params: { kind: "file_protocol", ttlMs: String(ttlMs) },
    ...(expectedRevision === undefined ? {} : { expectedRevision }),
  });
  const active = await operationWhen(
    task,
    acquisition,
    ttlMs,
    (operation) =>
      operation.state === "running" &&
      operation.result?.kind === "lease" &&
      operation.result.value.state === "active",
  );
  if (
    active.state !== "running" ||
    active.result?.kind !== "lease" ||
    active.result.value.kind !== "file_protocol" ||
    active.result.value.sessionId !== session.sessionId ||
    active.result.value.sessionEpoch !== session.sessionEpoch
  ) {
    throw new Error(
      "The Host did not grant a file protocol lease for this session",
    );
  }
  const { leaseId } = active.result.value;
  async function requireLease(signal: AbortSignal) {
    signal.throwIfAborted();
    task.signal.throwIfAborted();
    const now = performance.now();
    if (now - acquiredAt >= renewAfterMs) {
      await control(task, session, "lease.renew", leaseId);
      acquiredAt = now;
    }
    signal.throwIfAborted();
  }

  let readInput: ReturnType<typeof readFileProtocolInput> | undefined;
  let lastAcceptedWrite: string | undefined;
  const channel: XmodemChannel = {
    async read(waitMs, signal) {
      if (!readInput) throw new Error("This file protocol has no RX cursor");
      const chunks = await readInput(waitMs, signal);
      return chunks
        ? Buffer.concat(chunks.map(({ bytes }) => bytes))
        : undefined;
    },
    async write(bytes, signal) {
      await requireLease(signal);
      const bytesBase64 = Buffer.from(bytes).toString("base64");
      const operation = await task.actions.invokeChild({
        actionId: "session.tx",
        target: session,
        leaseId,
        params: { bytesBase64, writeWaitMs: "2000", queueWaitMs: "1000" },
      });
      const settled = await operationWhen(
        task,
        operation,
        settlementMs,
        () => false,
      );
      const result = settled.result;
      if (
        settled.state !== "succeeded" ||
        result?.kind !== "tx" ||
        result.value.outcome !== "accepted" ||
        result.value.operationId !== operation.operationId ||
        result.value.sessionId !== session.sessionId ||
        result.value.sessionEpoch !== session.sessionEpoch ||
        result.value.bytesBase64 !== bytesBase64
      ) {
        throw new Error("The Host did not accept the full protocol write");
      }
      signal.throwIfAborted();
      lastAcceptedWrite = operation.operationId;
    },
  };
  let value: T;
  try {
    const cursor =
      typeof startEventSeq === "function"
        ? await startEventSeq()
        : startEventSeq;
    if (cursor !== undefined)
      readInput = readFileProtocolInput(task, session, cursor, requireLease);
    value = await run(channel, () => lastAcceptedWrite);
  } catch (error) {
    // 取消已关闭子操作接纳，Host 等真实结算并撤回尚在生效的租约。
    if (!task.signal.aborted) {
      await control(task, session, "lease.release", leaseId).catch(
        () => undefined,
      );
    }
    throw error;
  }
  task.signal.throwIfAborted();
  await control(task, session, "lease.release", leaseId);
  return value;
}
