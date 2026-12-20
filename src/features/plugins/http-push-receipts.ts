import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import {
  maxEvents,
  validBatch,
  type PushBatch,
} from "../../../packages/plugin-sdk/examples/reference-http-push/endpoint.ts";

export const receiptLimit = 8;
export const receiptFileLimit = 16 * 1024;

export type ReceiptOrigin = {
  hostId: string;
  instanceEpoch: string;
  sessionId: string;
  sessionEpoch: string;
  archiveSha256: string;
  receiverSha256: string;
};

export type SavedBatch = {
  start: string;
  batch: PushBatch;
  count: number;
};

export type PushReceipt = SavedBatch & {
  outcome: "delivered" | "failed" | "gap" | "unknown";
  attempts: number;
  status: number;
};

export function checkedPushResult(
  report: unknown,
  original: SavedBatch,
  retries: number,
) {
  if (!isRecord(report)) throw new Error();
  const {
    outcome,
    attempts,
    status,
    rxCount,
    nextEventSeq,
    hasMore,
    retryAfterSeconds,
  } = report;
  if (
    typeof nextEventSeq !== "string" ||
    !parseU64(nextEventSeq) ||
    typeof hasMore !== "boolean" ||
    typeof status !== "number" ||
    !Number.isInteger(status) ||
    status < 0 ||
    status > 599 ||
    typeof attempts !== "number" ||
    !Number.isInteger(attempts) ||
    attempts < 0 ||
    attempts > retries + 1 ||
    typeof rxCount !== "number" ||
    !Number.isInteger(rxCount) ||
    rxCount < 0 ||
    rxCount > maxEvents
  )
    throw new Error();

  if (outcome === "delivered") {
    if (
      original.batch.endEventSeq !== nextEventSeq ||
      original.count !== rxCount ||
      !attempts ||
      status < 200 ||
      status >= 300
    )
      throw new Error();
  } else if (nextEventSeq !== original.start) throw new Error();
  else if (outcome === "failed") {
    if (
      !attempts ||
      rxCount !== original.count ||
      !(status === 0 || status >= 300 || (status >= 100 && status < 200))
    )
      throw new Error();
  } else if (outcome === "cooldown") {
    if (attempts || status || rxCount) throw new Error();
  } else if (outcome === "busy") {
    if (attempts) throw new Error();
  } else if (outcome !== "gap") throw new Error();
  return {
    outcome,
    attempts,
    status,
    rxCount,
    nextEventSeq,
    hasMore,
    retryAfterSeconds,
  };
}

export function excludeDelivered(
  batches: readonly SavedBatch[],
  receipts: readonly PushReceipt[],
) {
  return batches.filter(
    ({ batch }) =>
      !receipts.some(
        (row) =>
          row.outcome === "delivered" && row.batch.sha256 === batch.sha256,
      ),
  );
}

export function receiptReport(
  origin: ReceiptOrigin,
  receipts: readonly PushReceipt[],
) {
  return {
    schemaVersion: 2,
    origin,
    limit: receiptLimit,
    submissions: receipts.map(
      ({ start, batch, count, outcome, attempts, status }) => ({
        startEventSeq: start,
        endEventSeq: batch.endEventSeq,
        rxCount: count,
        byteCount: batch.byteCount,
        idempotencyKey: batch.sha256,
        outcome,
        attempts: outcome === "unknown" ? null : attempts,
        httpStatus: status || null,
      }),
    ),
  };
}

// 文件只用于复核范围和提示重复风险，不能将其中的成功记录当作当前会话的提交回执。
export function savedBatches(
  input: unknown,
  expected: ReceiptOrigin,
): { pending: SavedBatch[]; delivered: SavedBatch[] } | undefined {
  if (
    !isRecord(input) ||
    input.schemaVersion !== 2 ||
    input.limit !== receiptLimit
  )
    return;
  const { origin, submissions } = input;
  if (
    !isRecord(origin) ||
    !Object.entries(expected).every(([key, value]) => origin[key] === value) ||
    !Array.isArray(submissions) ||
    !submissions.length ||
    submissions.length > receiptLimit
  )
    return;
  const batches = new Map<string, SavedBatch>();
  const delivered = new Map<string, SavedBatch>();
  for (const row of submissions) {
    if (!isRecord(row)) return;
    const {
      startEventSeq: start,
      endEventSeq,
      byteCount,
      idempotencyKey: sha256,
      rxCount: count,
      outcome,
      attempts,
      httpStatus,
    } = row;
    const batch = { endEventSeq, byteCount, sha256 };
    if (
      typeof start !== "string" ||
      !parseU64(start) ||
      !validBatch(batch, start) ||
      typeof count !== "number" ||
      !Number.isInteger(count) ||
      count < 1 ||
      BigInt(count) > BigInt(batch.endEventSeq) - BigInt(start)
    )
      return;
    if (outcome === "unknown") {
      if (attempts !== null || httpStatus !== null) return;
    } else {
      if (
        (outcome !== "delivered" &&
          outcome !== "failed" &&
          outcome !== "gap") ||
        typeof attempts !== "number" ||
        !Number.isInteger(attempts) ||
        attempts < 1 ||
        attempts > 4 ||
        (httpStatus !== null &&
          (typeof httpStatus !== "number" ||
            !Number.isInteger(httpStatus) ||
            httpStatus < 100 ||
            httpStatus > 599))
      )
        return;
      const success =
        httpStatus !== null && httpStatus >= 200 && httpStatus < 300;
      if (success !== (outcome === "delivered")) return;
      if (success && !delivered.has(batch.sha256))
        delivered.set(batch.sha256, { start, batch, count });
    }
    // 导出按提交时间倒序排列。跳过非 RX 事件时，不同范围也可能对应相同正文。
    if (!batches.has(batch.sha256))
      batches.set(batch.sha256, { start, batch, count });
  }
  return {
    pending: [...batches.values()].filter(
      ({ batch }) => !delivered.has(batch.sha256),
    ),
    delivered: [...delivered.values()],
  };
}
