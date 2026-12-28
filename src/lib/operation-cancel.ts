import type { OperationSummary } from "@serial-workbench/contracts";
import type { HostContextValue } from "@/providers/host-context";

type CancelTarget = Pick<OperationSummary, "operationId" | "executionHostId">;

export function operationControlKey(operation: OperationSummary) {
  const { target } = operation;
  return JSON.stringify([
    operation.executionHostId,
    operation.operationId,
    operation.actorId,
    operation.actionId,
    target.hostId,
    target.kind,
    target.id,
    target.sessionId,
    target.sessionEpoch,
  ]);
}

export function cancelInput(operation: CancelTarget) {
  return {
    actionId: "operation.cancel",
    target: {
      hostId: operation.executionHostId,
      kind: "operation",
      id: operation.operationId,
    },
    params: { reason: "user" },
  } as const;
}

export async function requestOperationCancel(
  host: Pick<HostContextValue, "checkAction" | "invoke" | "waitForOperation">,
  operation: CancelTarget,
  signal?: AbortSignal,
) {
  const input = cancelInput(operation);
  const check = await host.checkAction(input, signal);
  signal?.throwIfAborted();
  if (!check.allowed) throw { code: "PERMISSION_DENIED" };
  const accepted = await host.invoke(
    { ...input, executionMode: "independent" },
    signal,
  );
  const receipt = await host.waitForOperation(accepted, signal);
  signal?.throwIfAborted();
  if (
    receipt.actionId !== input.actionId ||
    receipt.executionHostId !== operation.executionHostId ||
    receipt.target.hostId !== input.target.hostId ||
    receipt.target.kind !== input.target.kind ||
    receipt.target.id !== operation.operationId
  )
    throw { code: "CONTRACT_MISMATCH" };
  if (receipt.state !== "succeeded")
    throw { code: receipt.error?.code ?? "OPERATION_FAILED" };
  if (
    receipt.result?.kind !== "cancellation_requested" ||
    receipt.result.value.operationId !== operation.operationId
  )
    throw { code: "CONTRACT_MISMATCH" };
}
