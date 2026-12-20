import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { validateSourceRange } from "../../../packages/contracts/src/generated/validators.mjs";
import type { RxSourceSpan } from "./stream-chart-selection";
import { matchesSessionOperation } from "@/lib/host-target";
import { readVerifiedFile } from "@/lib/host-reader";
import { isRecord } from "@/lib/settings-model";
import type { HostContextValue } from "@/providers/host-context";

import { sqliteRuleAction } from "../../../packages/plugin-sdk/examples/reference-rule-sqlite/actions.ts";

export const ruleActionIds = [
  "swb.builtin.automation.rule",
  "swb.reference.automation.rule",
  sqliteRuleAction,
] as const;
export type RuleActionId = (typeof ruleActionIds)[number];

export function sameRule(operation: Operation, target: Target) {
  return (
    ruleActionIds.some((action) => action === operation.actionId) &&
    operation.executionMode === "independent" &&
    matchesSessionOperation(operation, target)
  );
}

const outcomes = [
  "notification",
  "written",
  "transmit_unconfirmed",
  "action_completed",
  "action_failed",
  "action_unconfirmed",
  "timed_out",
  "source_changed",
  "already_armed",
] as const;
type Outcome = (typeof outcomes)[number];
export type RuleResult =
  | { outcome: "timed_out" | "source_changed" | "already_armed" }
  | {
      outcome: "notification";
      message: string;
      source: RxSourceSpan;
    }
  | {
      outcome: Exclude<
        Outcome,
        "notification" | "timed_out" | "source_changed" | "already_armed"
      >;
      operationId: string;
      source: RxSourceSpan;
    };

export async function readRuleResult(
  accepted: Operation,
  completed: Operation,
  target: Target,
  read: HostContextValue["readFile"],
  signal: AbortSignal,
): Promise<RuleResult> {
  const reference =
    completed.result?.kind === "reference"
      ? completed.result.value.resultRef
      : undefined;
  if (
    !sameRule(accepted, target) ||
    !sameRule(completed, target) ||
    completed.operationId !== accepted.operationId ||
    completed.actionId !== accepted.actionId ||
    completed.state !== "succeeded" ||
    reference?.kind !== "plugin_result" ||
    reference.id !== accepted.operationId ||
    reference.hostId !== target.hostId
  )
    throw new ContractValidationError(
      "Rule result belongs to a different operation",
    );
  const bytes = await readVerifiedFile(reference, read, signal);
  signal.throwIfAborted();
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  if (!isRecord(value))
    throw new ContractValidationError("Invalid rule result");
  const outcome = outcomes.find((entry) => entry === value.outcome);
  if (!outcome) throw new ContractValidationError("Unknown rule outcome");
  if (
    outcome === "timed_out" ||
    outcome === "source_changed" ||
    outcome === "already_armed"
  )
    return { outcome };

  if (completed.actionId === sqliteRuleAction && !outcome.startsWith("action_"))
    throw new ContractValidationError("Unexpected SQLite rule effect");
  const source = value.source;
  if (
    !validateSourceRange(source) ||
    source.hostId !== target.hostId ||
    source.sessionId !== target.sessionId ||
    source.sessionEpoch !== target.sessionEpoch ||
    source.direction !== "rx" ||
    source.byteStart === undefined ||
    source.byteEnd === undefined ||
    BigInt(source.byteStart) >= BigInt(source.byteEnd) ||
    BigInt(source.eventStart) >= BigInt(source.eventEnd)
  )
    throw new ContractValidationError("Invalid rule match source");
  const { byteStart, byteEnd, eventStart, eventEnd } = source;
  const range = { byteStart, byteEnd, eventStart, eventEnd };
  if (outcome === "notification") {
    if (
      typeof value.message !== "string" ||
      !value.message.trim() ||
      value.message.length > 256
    )
      throw new ContractValidationError("Invalid rule notification");
    return { outcome, message: value.message, source: range };
  }
  if (typeof value.operationId !== "string" || !value.operationId)
    throw new ContractValidationError("Rule effect has no operation receipt");
  return { outcome, operationId: value.operationId, source: range };
}
