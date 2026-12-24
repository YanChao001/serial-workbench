import type {
  Operation,
  OperationState,
  OperationSummary,
} from "@serial-workbench/contracts";

const phases = {
  queued: "active",
  running: "active",
  cancel_requested: "active",
  succeeded: "terminal",
  failed: "terminal",
  cancelled: "terminal",
  interrupted: "terminal",
  unknown: "terminal",
} satisfies Record<OperationState, "active" | "terminal">;

export function isOperationActive(state: OperationState | undefined): boolean {
  return state !== undefined && phases[state] === "active";
}

export function isOperationTerminal(state: OperationState): boolean {
  return phases[state] === "terminal";
}

export function operationSummary(operation: Operation): OperationSummary {
  const {
    operationId,
    executionHostId,
    actorId,
    actionId,
    target,
    executionMode,
    state,
    revision,
    revealTarget,
    acceptedAt,
    startedAt,
    settledAt,
    progress,
    error,
  } = operation;
  return {
    operationId,
    executionHostId,
    actorId,
    actionId,
    target,
    executionMode,
    state,
    revision,
    revealTarget,
    acceptedAt,
    startedAt,
    settledAt,
    progress,
    errorCode: error?.code,
  };
}
