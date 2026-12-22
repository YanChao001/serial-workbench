import {
  ContractValidationError,
  type Operation,
  type SessionSnapshot,
  type Target,
} from "@serial-workbench/contracts";
import { requireNoWriteConflict } from "./session-write";
import { validateSourceRange } from "../../../packages/contracts/src/generated/validators.mjs";
import { matchesSessionOperation } from "@/lib/host-target";
import type { HostConnection } from "@/lib/host-client";
import { readVerifiedFile } from "@/lib/host-reader";
import { isRecord } from "@/lib/settings-model";
import type { HostContextValue } from "@/providers/host-context";
import {
  builtinCommandSequenceAction,
  commandSequenceAction,
} from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";

export { builtinCommandSequenceAction, commandSequenceAction };
export type SequenceActionId =
  typeof builtinCommandSequenceAction | typeof commandSequenceAction;

const outcomes = [
  "completed",
  "response_timeout",
  "response_ambiguous",
  "unexpected_response",
  "source_changed",
  "transmit_unconfirmed",
  "stop_condition",
] as const;
const attemptOutcomes = [
  "written",
  "matched",
  "response_timeout",
  "response_ambiguous",
  "unexpected_response",
  "source_changed",
  "transmit_unconfirmed",
  "stop_condition",
] as const;

function includes<const T extends readonly string[]>(
  values: T,
  value: unknown,
): value is T[number] {
  return values.some((known) => known === value);
}

export function sameSequence(operation: Operation, target: Target) {
  return (
    (operation.actionId === builtinCommandSequenceAction ||
      operation.actionId === commandSequenceAction) &&
    matchesSessionOperation(operation, target)
  );
}

// 自动化动作声明了 device.modify，Host 在动作接纳时检查独占，不区分规则的具体效果。
export async function verifyAutomationSession(
  connection: HostConnection,
  target: Target,
  expected: SessionSnapshot,
  signal?: AbortSignal,
) {
  const current = await readWritableAutomationSession(
    connection,
    target,
    expected,
    signal,
  );
  if (current.revision !== expected.revision)
    throw { code: "AUTOMATION_SESSION_CHANGED" };
}

export async function readAutomationSession(
  connection: HostConnection,
  target: Target,
  expected: SessionSnapshot,
  signal?: AbortSignal,
) {
  const result = await connection.client.query(
    connection.buildQuery("session.get", target),
    signal,
  );
  signal?.throwIfAborted();
  if (
    connection.attachment.hostId !== target.hostId ||
    result.kind !== "session" ||
    result.value.sessionId !== target.sessionId ||
    result.value.sessionEpoch !== target.sessionEpoch
  )
    throw { code: "AUTOMATION_SESSION_CHANGED" };
  const current = result.value;
  if (
    current.state !== "open" ||
    current.deviceId !== expected.deviceId ||
    current.configurationRevision !== expected.configurationRevision
  )
    throw { code: "AUTOMATION_SESSION_CHANGED" };
  return current;
}

export async function readWritableAutomationSession(
  connection: HostConnection,
  target: Target,
  expected: SessionSnapshot,
  signal?: AbortSignal,
) {
  const current = await readAutomationSession(
    connection,
    target,
    expected,
    signal,
  );
  requireNoWriteConflict(current);
  if (current.readOnly || current.txGate !== "ready")
    throw { code: "AUTOMATION_SESSION_CHANGED" };
  return current;
}

function path(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 256 &&
    /^\$(?:\.(?:steps|then|else|expect|retry|onMatch|onTimeout)|\[[0-9]+\])+$/.test(
      value,
    )
  );
}

function parseResult(value: unknown, target: Target) {
  if (
    !isRecord(value) ||
    !includes(outcomes, value.outcome) ||
    (value.stoppedAt !== undefined && !path(value.stoppedAt)) ||
    typeof value.completedSteps !== "number" ||
    !Number.isInteger(value.completedSteps) ||
    value.completedSteps < 0 ||
    value.completedSteps > 64 ||
    !Array.isArray(value.attempts) ||
    value.attempts.length > 64
  )
    throw new ContractValidationError("Invalid command sequence result");
  const attempts = value.attempts.map((entry: unknown) => {
    if (
      !isRecord(entry) ||
      !path(entry.path) ||
      typeof entry.operationId !== "string" ||
      entry.operationId.length === 0 ||
      entry.operationId.length > 128 ||
      !includes(attemptOutcomes, entry.outcome)
    )
      throw new ContractValidationError("Invalid command sequence receipt");
    const raw = entry.source;
    let source: { byteStart: string; byteEnd: string } | undefined;
    if (raw !== undefined) {
      if (
        entry.outcome !== "matched" ||
        !validateSourceRange(raw) ||
        raw.hostId !== target.hostId ||
        raw.sessionId !== target.sessionId ||
        raw.sessionEpoch !== target.sessionEpoch ||
        raw.direction !== "rx" ||
        typeof raw.byteStart !== "string" ||
        typeof raw.byteEnd !== "string" ||
        BigInt(raw.eventStart) >= BigInt(raw.eventEnd) ||
        BigInt(raw.byteStart) >= BigInt(raw.byteEnd)
      )
        throw new ContractValidationError(
          "Invalid command sequence response range",
        );
      source = { byteStart: raw.byteStart, byteEnd: raw.byteEnd };
    } else if (entry.outcome === "matched") {
      throw new ContractValidationError("Matched response has no source range");
    }
    return {
      path: entry.path,
      operationId: entry.operationId,
      outcome: entry.outcome,
      source,
    };
  });
  return {
    completedSteps: value.completedSteps,
    outcome: value.outcome,
    stoppedAt: value.stoppedAt,
    attempts,
  };
}

export type SequenceResult = ReturnType<typeof parseResult>;

export async function readSequenceResult(
  accepted: Operation,
  completed: Operation,
  target: Target,
  read: HostContextValue["readFile"],
  signal: AbortSignal,
) {
  const ref =
    completed.result?.kind === "reference"
      ? completed.result.value.resultRef
      : undefined;
  if (
    !sameSequence(accepted, target) ||
    !sameSequence(completed, target) ||
    accepted.operationId !== completed.operationId ||
    accepted.actionId !== completed.actionId ||
    accepted.executionMode !== completed.executionMode ||
    completed.state !== "succeeded" ||
    ref?.kind !== "plugin_result" ||
    ref.id !== accepted.operationId ||
    ref.hostId !== target.hostId
  )
    throw new ContractValidationError(
      "Sequence result belongs to another operation",
    );
  const bytes = await readVerifiedFile(ref, read, signal);
  signal.throwIfAborted();
  return parseResult(
    JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)),
    target,
  );
}
