import {
  TX_MAX_BYTES,
  type DeviceDescriptor,
  type Operation,
  type OperationSummary,
  type SessionSnapshot,
  type Target,
  type TxReceipt,
} from "@serial-workbench/contracts";
import { matchesSessionOperation } from "@/lib/host-target";
import { isOperationTerminal, operationSummary } from "@/lib/operation-state";
import { bytesToBase64 } from "@/lib/base64";
import { parseU64 } from "@/lib/u64";
import type { OperationInputReader } from "./operation-input";
import { decodeBytes } from "./stream-model";
import { deviceLabelsById } from "./device-names";

export const maxHistoryBatch = 16;

export type SendHistoryRow = {
  operation: OperationSummary;
  port?: string;
};

export type HistoryPayload = {
  operationId: string;
  bytes: Uint8Array;
  bytesBase64: string;
};

// LAN 客户端看不到主机级操作列表，只能复用当前附着已收到的本会话回执。
export function sharedSendHistory(
  operations: readonly Operation[],
  actorId: string,
  target: Target | undefined,
) {
  if (!target) return [];
  return operations
    .filter(
      (op) =>
        op.actorId === actorId &&
        matchesSend(op, target) &&
        isOperationTerminal(op.state),
    )
    .map(operationSummary);
}

export function historyRows(
  summaries: readonly OperationSummary[],
  sessions: readonly SessionSnapshot[],
  devices: readonly DeviceDescriptor[],
  hostId: string,
  pinned: ReadonlySet<string>,
): SendHistoryRow[] {
  const names = deviceLabelsById(
    devices.filter((device) => device.hostId === hostId),
  );
  const current = new Map(
    sessions.map((session) => [session.sessionId, session]),
  );
  // 打开回执只给出会话号。仅在没有当前快照且历史来源唯一时用它补全端口。
  const opened = new Map<string, string | undefined>();
  for (const summary of summaries) {
    const { actionId, state, executionHostId, target, revealTarget } = summary;
    const { sessionId } = revealTarget;
    if (
      actionId !== "device.open" ||
      state !== "succeeded" ||
      executionHostId !== hostId ||
      target.hostId !== hostId ||
      target.kind !== "device" ||
      !sessionId ||
      current.has(sessionId)
    )
      continue;
    if (!opened.has(sessionId)) opened.set(sessionId, target.id);
    else if (opened.get(sessionId) !== target.id)
      opened.set(sessionId, undefined);
  }
  return summaries
    .filter(
      ({ actionId, state, executionHostId, target }) =>
        actionId === "session.tx" &&
        isOperationTerminal(state) &&
        executionHostId === hostId &&
        target.hostId === hostId &&
        target.kind === "session" &&
        target.id === target.sessionId &&
        target.sessionEpoch !== undefined,
    )
    .map((operation) => {
      const { id, sessionEpoch } = operation.target;
      const session = current.get(id);
      const deviceId =
        session && session.sessionEpoch === sessionEpoch
          ? session.deviceId
          : opened.get(id);
      return {
        operation,
        port: deviceId ? (names.get(deviceId) ?? deviceId) : undefined,
      };
    })
    .sort(
      (left, right) =>
        Number(pinned.has(right.operation.operationId)) -
          Number(pinned.has(left.operation.operationId)) ||
        right.operation.acceptedAt.localeCompare(left.operation.acceptedAt) ||
        right.operation.operationId.localeCompare(left.operation.operationId),
    );
}

export function filterHistoryRows(
  rows: readonly SendHistoryRow[],
  search: string,
) {
  const query = search.trim().toLowerCase();
  if (!query) return rows;
  return rows.filter(({ operation, port }) =>
    [
      port,
      operation.target.sessionId,
      operation.target.sessionEpoch,
      operation.target.hostId,
      operation.operationId,
      operation.actorId,
      operation.state,
      operation.acceptedAt,
      operation.settledAt,
      operation.errorCode,
    ].some((value) => value?.toLowerCase().includes(query)),
  );
}

export async function readHistoryPayload(
  read: OperationInputReader,
  operationId: string,
  signal: AbortSignal,
): Promise<HistoryPayload> {
  signal.throwIfAborted();
  const input = await read(operationId, signal);
  signal.throwIfAborted();
  if (input.kind !== "tx") throw new SendHistoryError("unavailable");
  const { bytesBase64 } = input.value;
  if (bytesBase64.length > 4 * Math.ceil(TX_MAX_BYTES / 3))
    throw new SendHistoryError("unavailable");
  let bytes: Uint8Array;
  try {
    bytes = decodeBytes(bytesBase64);
  } catch {
    throw new SendHistoryError("unavailable");
  }
  if (
    !bytes.length ||
    bytes.length > TX_MAX_BYTES ||
    bytesToBase64(bytes) !== bytesBase64
  )
    throw new SendHistoryError("unavailable");
  return { operationId, bytes, bytesBase64 };
}

export class SendHistoryError extends Error {
  constructor(readonly reason: "unavailable" | "changed" | "unconfirmed") {
    super(reason);
  }
}

export function matchesSend(
  operation: Operation,
  target: Target,
  actionId: "session.tx" | "session.txCredential" = "session.tx",
) {
  return (
    operation.actionId === actionId &&
    matchesSessionOperation(operation, target)
  );
}

export function confirmedSessionWrite(
  operation: Operation,
  planned: Pick<HistoryPayload, "bytes" | "bytesBase64">,
  target: Target,
) {
  if (
    !matchesSend(operation, target) ||
    operation.state !== "succeeded" ||
    operation.result?.kind !== "tx"
  )
    return;
  const result = operation.result.value;
  if (result.bytesBase64 !== planned.bytesBase64) return;
  return confirmedTxRange(
    result,
    operation.operationId,
    target,
    BigInt(planned.bytes.length),
  );
}

export function confirmedTxRange(
  result: TxReceipt,
  operationId: string,
  target: Target,
  expectedLength: bigint,
) {
  if (
    result.operationId !== operationId ||
    result.sessionId !== target.sessionId ||
    result.sessionEpoch !== target.sessionEpoch ||
    result.outcome !== "accepted" ||
    result.unknownRanges.length !== 0
  )
    return;
  const start = parseU64(result.byteStart);
  const end = parseU64(result.byteEnd);
  if (
    start === undefined ||
    end === undefined ||
    end - start !== expectedLength
  )
    return;
  return fullAcceptedRange(result.acceptedRanges, expectedLength)
    ? { start, end }
    : undefined;
}

function fullAcceptedRange(
  accepted: TxReceipt["acceptedRanges"],
  length: bigint,
) {
  // Accepted ranges are relative to this write. The outer range locates it in the TX stream.
  let cursor = 0n;
  for (const range of accepted) {
    const from = parseU64(range.start);
    const to = parseU64(range.end);
    if (from !== cursor || to === undefined || to <= cursor || to > length)
      return false;
    cursor = to;
  }
  return cursor === length;
}

export async function resendHistoryBatch({
  batch,
  target,
  read,
  send,
  wait,
  onAccepted,
  onConfirmed,
  signal,
}: {
  batch: readonly HistoryPayload[];
  target: Target;
  read: OperationInputReader;
  send: (bytes: Uint8Array, signal: AbortSignal) => Promise<Operation>;
  wait: (operation: Operation, signal: AbortSignal) => Promise<Operation>;
  onAccepted: (operationId: string) => void;
  onConfirmed: (operationId: string) => void;
  signal: AbortSignal;
}) {
  const ids = new Set(batch.map((item) => item.operationId));
  if (
    !batch.length ||
    batch.length > maxHistoryBatch ||
    ids.size !== batch.length
  )
    throw new SendHistoryError("unavailable");
  for (const item of batch) {
    const latest = await readHistoryPayload(read, item.operationId, signal);
    if (latest.bytesBase64 !== item.bytesBase64)
      throw new SendHistoryError("changed");
    signal.throwIfAborted();
    const accepted = await send(latest.bytes, signal);
    onAccepted(accepted.operationId);
    signal.throwIfAborted();
    if (!matchesSend(accepted, target))
      throw new SendHistoryError("unconfirmed");
    const settled = await wait(accepted, signal);
    signal.throwIfAborted();
    if (
      settled.operationId !== accepted.operationId ||
      !confirmedSessionWrite(settled, latest, target)
    )
      throw new SendHistoryError("unconfirmed");
    onConfirmed(settled.operationId);
  }
}
