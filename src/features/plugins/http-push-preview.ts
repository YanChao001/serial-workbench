import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import {
  maxEvents,
  validBatch,
  type PushBatch,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";

export function retrySeconds(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0)
    throw new Error("Invalid receiver delay");
  return value;
}

export const previewPages = 8;
export type RxPreview = { batch: PushBatch; rxCount: number; hasMore: boolean };

type ScanResult =
  | {
      outcome: "preview";
      cursor: string;
      preview: RxPreview;
      retryAfterSeconds?: number;
    }
  | { outcome: "empty"; cursor: string; hasMore: boolean }
  | { outcome: "gap" | "busy" };

// Only verified RX-free pages can be skipped. Keep the candidate cursor local
// until the scan has a complete result, including when a later read fails.
export async function findRxBatch(
  cursor: string,
  read: (start: string, page: number) => Promise<unknown>,
  signal: AbortSignal,
  stopBefore?: bigint,
): Promise<ScanResult> {
  for (let page = 1; ; page++) {
    signal.throwIfAborted();
    const report = await read(cursor, page);
    signal.throwIfAborted();
    if (!isRecord(report)) throw new Error("Invalid preview");
    const { outcome, nextEventSeq, hasMore, attempts, status, rxCount, batch } =
      report;
    if (attempts !== 0 || status !== 0 || typeof hasMore !== "boolean")
      throw new Error("Invalid preview status");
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
      cursor = nextEventSeq;
      if (next === stopBefore) return { outcome, cursor, hasMore: false };
      if (!hasMore || page === previewPages)
        return { outcome, cursor, hasMore };
      continue;
    }
    if (
      outcome !== "preview" ||
      nextEventSeq !== cursor ||
      !validBatch(batch, cursor) ||
      (stopBefore !== undefined && BigInt(batch.endEventSeq) > stopBefore) ||
      typeof rxCount !== "number" ||
      !Number.isInteger(rxCount) ||
      rxCount < 1 ||
      BigInt(rxCount) > BigInt(batch.endEventSeq) - BigInt(cursor) ||
      rxCount > batch.byteCount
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
      },
      ...(report.retryAfterSeconds === undefined
        ? {}
        : { retryAfterSeconds: retrySeconds(report.retryAfterSeconds) }),
    };
  }
}
