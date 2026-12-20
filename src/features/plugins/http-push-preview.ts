import { validateCursor, type Target } from "@serial-workbench/contracts";
import { HostRequestError } from "@serial-workbench/host-client";
import type { HostConnection } from "@/lib/host-client";
import { nextEventSeq } from "@/lib/host-stream-cursor";
import { rawQuery } from "./browser-view-raw";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import {
  maxBytes,
  maxEvents,
  validBatch,
  type PushBatch,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";

// A failed plugin operation alone cannot identify a retention gap. Recheck
// the requested position directly against the authorized Host, without POST.
export async function checkPushStart(
  connection: HostConnection,
  target: Target & { sessionId: string; sessionEpoch: string },
  start: bigint,
  signal: AbortSignal,
) {
  const { sessionId, sessionEpoch } = target;
  try {
    const result = await rawQuery(
      connection,
      "stream.read",
      target,
      {
        sessionId,
        sessionEpoch,
        startEventSeq: String(start),
        maxEvents: "1",
        maxBytes: String(
          Math.min(
            maxBytes,
            Number(connection.attachment.limits.maxBatchBytes),
          ),
        ),
      },
      signal,
    );
    signal.throwIfAborted();
    if (result.kind !== "stream_read")
      throw new Error("Unexpected read result");
    const { events, nextEventSeq, hasMore } = result.value;
    const event = events[0];
    if (
      events.length > 1 ||
      BigInt(nextEventSeq) !== start + BigInt(events.length) ||
      (!event && hasMore) ||
      (event &&
        (event.hostId !== target.hostId ||
          event.instanceEpoch !== connection.attachment.instanceEpoch ||
          event.sessionId !== sessionId ||
          event.sessionEpoch !== sessionEpoch ||
          BigInt(event.eventSeq) !== start))
    )
      throw new Error("Unexpected event at push start");
    if (!event) return { kind: "empty" } as const;
    return event.kind === "gap"
      ? ({ kind: "gap" } as const)
      : ({ kind: "available" } as const);
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof HostRequestError) || error.code !== "CURSOR_EXPIRED")
      throw error;
    const details = error.details.details;
    const oldest: unknown = details?.oldestCursor;
    if (
      details?.snapshotRequired !== true ||
      !validateCursor(oldest) ||
      details.scopeId !== oldest.scopeId
    )
      throw error;
    const next = nextEventSeq(connection, target, oldest);
    if (BigInt(next) <= start) throw error;
    return { kind: "expired", next } as const;
  }
}

export function retrySeconds(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new Error("Invalid receiver delay");
  return value;
}

export const previewPages = 8;
export type RxPreview = {
  batch: PushBatch;
  rxCount: number;
  hasMore: boolean;
  authMode?: "host_bearer";
};

type ScanResult =
  | {
      outcome: "preview";
      cursor: string;
      preview: RxPreview;
      retryAfterSeconds?: number;
    }
  | { outcome: "empty"; cursor: string; hasMore: boolean }
  | { outcome: "gap" | "busy" };

type PageReader = (start: string, page: number) => Promise<unknown>;

async function readPage(
  read: PageReader,
  cursor: string,
  page: number,
  signal: AbortSignal,
  stopBefore?: bigint,
) {
  signal.throwIfAborted();
  const report = await read(cursor, page);
  signal.throwIfAborted();
  return parsePage(report, cursor, stopBefore);
}

// 预览只跳过已核对的无 RX 页。积压检查跨页计数，始终不提交候选游标。
export async function findRxBatch(
  cursor: string,
  read: PageReader,
  signal: AbortSignal,
  stopBefore?: bigint,
): Promise<ScanResult> {
  for (let page = 1; ; page++) {
    const result = await readPage(read, cursor, page, signal, stopBefore);
    if (result.outcome !== "empty" || !result.hasMore || page === previewPages)
      return result;
    cursor = result.cursor;
  }
}

export async function inspectRxBacklog(
  cursor: string,
  read: PageReader,
  signal: AbortSignal,
  stopBefore: bigint,
) {
  let bytes = 0;
  let count = 0;
  let batches = 0;
  for (let page = 1; page <= previewPages; page++) {
    const result = await readPage(read, cursor, page, signal, stopBefore);
    if (result.outcome === "preview") {
      const { batch, rxCount, hasMore } = result.preview;
      bytes += batch.byteCount;
      count += rxCount;
      batches++;
      cursor = batch.endEventSeq;
      if (!hasMore) break;
    } else if (result.outcome === "empty") {
      cursor = result.cursor;
      if (!result.hasMore) break;
    } else return result;
  }
  return { outcome: "backlog" as const, cursor, bytes, count, batches };
}

function parsePage(
  report: unknown,
  cursor: string,
  stopBefore?: bigint,
): ScanResult {
  if (!isRecord(report)) throw new Error("Invalid preview");
  const { outcome, nextEventSeq, hasMore, attempts, status, rxCount, batch } =
    report;
  if (attempts !== 0 || status !== 0 || typeof hasMore !== "boolean")
    throw new Error("Invalid preview status");
  const { authMode } = report;
  if (
    authMode !== undefined &&
    (outcome !== "preview" || authMode !== "host_bearer")
  )
    throw new Error("Invalid preview authentication mode");
  if (outcome === "gap" || outcome === "busy") return { outcome };
  if (outcome === "empty") {
    const next = parseU64(nextEventSeq);
    if (
      typeof nextEventSeq !== "string" ||
      !next ||
      rxCount !== 0 ||
      batch !== undefined ||
      (stopBefore !== undefined && next > stopBefore) ||
      next < BigInt(cursor) ||
      next - BigInt(cursor) > BigInt(maxEvents) ||
      (hasMore && nextEventSeq === cursor)
    )
      throw new Error("Invalid empty page");
    return {
      outcome,
      cursor: nextEventSeq,
      hasMore: hasMore && next !== stopBefore,
    };
  }
  if (
    outcome !== "preview" ||
    nextEventSeq !== cursor ||
    !validBatch(batch, cursor) ||
    (stopBefore !== undefined && BigInt(batch.endEventSeq) > stopBefore) ||
    typeof rxCount !== "number" ||
    !Number.isInteger(rxCount) ||
    rxCount < 1 ||
    BigInt(rxCount) > BigInt(batch.endEventSeq) - BigInt(cursor)
  )
    throw new Error("Invalid RX page");
  return {
    outcome,
    cursor,
    preview: {
      batch: {
        endEventSeq: batch.endEventSeq,
        sha256: batch.sha256,
        byteCount: batch.byteCount,
      },
      rxCount,
      hasMore: hasMore && BigInt(batch.endEventSeq) !== stopBefore,
      ...(authMode && { authMode }),
    },
    ...(report.retryAfterSeconds === undefined
      ? {}
      : { retryAfterSeconds: retrySeconds(report.retryAfterSeconds) }),
  };
}
