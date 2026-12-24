import type { Operation, Target } from "@serial-workbench/contracts";

import { parseU64 } from "./u64";

/** 文件和历史批次共用目标写权限检查。探测字节仅用于 action.check。 */
export function sessionWriteProbe(target: Target) {
  return {
    actionId: "session.tx",
    target,
    params: { bytesBase64: "AA==", writeWaitMs: "1000" },
  };
}

type SessionIdentity = Pick<Target, "hostId" | "sessionId" | "sessionEpoch">;

export function sameSessionIdentity(
  a: SessionIdentity,
  b: SessionIdentity,
): boolean {
  return (
    a.hostId === b.hostId &&
    a.sessionId === b.sessionId &&
    a.sessionEpoch === b.sessionEpoch
  );
}

export function sameTarget(a: Target, b: Target) {
  return a.kind === b.kind && a.id === b.id && sameSessionIdentity(a, b);
}

/** 每轮以最近确认的操作为基准。同版本允许按当前权限重新读取。 */
export function matchesOperationUpdate(
  value: Operation,
  previous: Operation,
): boolean {
  if (
    value.operationId !== previous.operationId ||
    value.executionHostId !== previous.executionHostId ||
    value.actionId !== previous.actionId ||
    !sameTarget(value.target, previous.target)
  )
    return false;
  const revision = parseU64(value.revision);
  const baseline = parseU64(previous.revision);
  return (
    revision !== undefined && baseline !== undefined && revision >= baseline
  );
}

export function matchesSessionOperation(
  operation: Operation,
  target: Target | undefined,
): boolean {
  return (
    target?.kind === "session" &&
    operation.executionHostId === target.hostId &&
    sameTarget(operation.target, target)
  );
}
