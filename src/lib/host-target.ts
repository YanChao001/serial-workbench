import type { Operation, Target } from "@serial-workbench/contracts";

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
