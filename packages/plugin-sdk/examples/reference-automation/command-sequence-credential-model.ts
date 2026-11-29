import type { CredentialTxReceipt } from "@serial-workbench/contracts";
import { commandVariablePattern } from "../../src/command-template.ts";
import {
  compilePortableSequence,
  type PortableSequenceStep,
} from "./command-sequence-file-model.ts";
import {
  commandSequenceFrameBytes,
  commandSequenceMaxBytes,
  commandSequenceMaxWriteWaitMs,
  CommandSequenceError,
} from "./command-sequence-model.ts";

export type RecordedCredentialStep = {
  kind: "credential";
  input: string;
  writeWaitMs: number;
};

type CredentialPlanStep = RecordedCredentialStep & { path: string };
export type CredentialSequenceStep = PortableSequenceStep | CredentialPlanStep;

function decimal(value: string) {
  if (!/^(0|[1-9][0-9]{0,19})$/.test(value)) return;
  const number = BigInt(value);
  return number <= 18_446_744_073_709_551_615n ? number : undefined;
}

export function credentialWriteRange(receipt: CredentialTxReceipt) {
  if (receipt.outcome !== "accepted" || receipt.unknownRanges.length) return;
  const start = decimal(receipt.sourceRange.start);
  const end = decimal(receipt.sourceRange.end);
  if (start === undefined || end === undefined) return;
  const length = end - start;
  if (length <= 0n || length > BigInt(commandSequenceFrameBytes)) return;
  let cursor = 0n;
  for (const range of receipt.acceptedRanges) {
    const from = decimal(range.start);
    const to = decimal(range.end);
    if (from !== cursor || to === undefined || to <= cursor || to > length)
      return;
    cursor = to;
  }
  if (cursor === length) return receipt.sourceRange;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseRecordedCredentialStep(
  value: unknown,
  path: string,
): RecordedCredentialStep {
  if (
    !isRecord(value) ||
    value.kind !== "credential" ||
    typeof value.input !== "string" ||
    value.input.length > 128 ||
    !commandVariablePattern.test(value.input) ||
    typeof value.writeWaitMs !== "number" ||
    !Number.isInteger(value.writeWaitMs) ||
    value.writeWaitMs < 1 ||
    value.writeWaitMs > commandSequenceMaxWriteWaitMs ||
    Object.keys(value).length !== 3
  )
    throw new CommandSequenceError(
      path,
      "Expected only a named credential input and write timeout",
    );
  return {
    kind: "credential",
    input: value.input,
    writeWaitMs: value.writeWaitMs,
  };
}

export function compileCredentialSequence(
  definition: unknown,
): CredentialSequenceStep[] {
  if (
    typeof definition !== "string" ||
    definition.length > commandSequenceMaxBytes ||
    new TextEncoder().encode(definition).length > commandSequenceMaxBytes
  )
    throw new CommandSequenceError(
      "$",
      "Expected a bounded UTF-8 JSON definition",
    );
  let value: unknown;
  try {
    value = JSON.parse(definition);
  } catch {
    throw new CommandSequenceError("$", "Invalid JSON definition");
  }
  if (!isRecord(value) || value.version !== 3)
    return compilePortableSequence(definition);
  if (!Array.isArray(value.steps) || value.steps.length > 64)
    throw new CommandSequenceError("$.steps", "Expected a bounded step list");
  const credentials = new Map<string, CredentialPlanStep>();
  const names = new Set<string>();
  let file = false;
  const steps = value.steps.map((step: unknown, index) => {
    if (isRecord(step) && step.kind === "file") file = true;
    if (!isRecord(step) || step.kind !== "credential") return step;
    const path = "$.steps[" + index + "]";
    const typed = parseRecordedCredentialStep(step, path);
    names.add(typed.input);
    credentials.set(path, { ...typed, path });
    // Keep the same step count and definition positions for the common compiler.
    return { kind: "send", hex: "00", writeWaitMs: typed.writeWaitMs };
  });
  if (!names.size || names.size > 32)
    throw new CommandSequenceError(
      "$.steps",
      "Version 3 requires one to 32 credential inputs",
    );
  const plan = compilePortableSequence(
    JSON.stringify({ ...value, version: file ? 2 : 1, steps }),
  );
  return plan.map((step) => credentials.get(step.path) ?? step);
}
