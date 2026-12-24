import {
  commandSequenceFrameBytes,
  commandSequenceMaxBytes,
  CommandSequenceError,
} from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import {
  commandVariablePattern,
  expandCommandTemplate,
  parseCommandTemplate,
} from "../../../packages/plugin-sdk/src/command-template";
import { parseHex } from "../../../packages/plugin-sdk/src/hex";
import { isRecord } from "@/lib/settings-model";
import {
  compileCredentialSequence,
  type CredentialSequenceStep,
} from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-credential-model";

const maxInputs = 32;

export type SequencePreviewStep = CredentialSequenceStep;
type SequenceDraft = {
  plan: readonly SequencePreviewStep[];
  inputs?: {
    names: readonly string[];
    paths: ReadonlyMap<string, string>;
    bind: (values: ReadonlyMap<string, string>) => string | undefined;
  };
};

function previewFrame(
  expectation: unknown,
  variables: ReadonlyMap<string, string>,
) {
  if (!isRecord(expectation) || !Array.isArray(expectation.retry)) return "00";
  const retries: readonly unknown[] = expectation.retry;
  const retryBytes = new Set<number>();
  const maxHexText = commandSequenceFrameBytes * 4;
  for (const retry of retries) {
    if (
      !isRecord(retry) ||
      typeof retry.hex !== "string" ||
      retry.hex.length > maxHexText
    )
      continue;
    const expanded = expandCommandTemplate(
      parseCommandTemplate(retry.hex).parts,
      variables,
      maxHexText,
    );
    if (expanded.kind !== "ready") continue;
    try {
      const bytes = parseHex(expanded.body);
      if (bytes.length === 1) retryBytes.add(bytes[0]!);
    } catch {
      // The compiler will report an invalid retry frame at its original path.
    }
  }
  // A valid sequence has at most three retries, leaving a one-byte preview frame.
  const byte = [0, 1, 2, 3].find((byte) => !retryBytes.has(byte)) ?? 0;
  return byte.toString(16).padStart(2, "0");
}

// Store only the assertion, never the request bytes, file bindings or credential references.
export function sequenceAssertions(steps: readonly SequencePreviewStep[]) {
  const assertions = new Map<
    string,
    { response: Uint8Array; timeoutMs: number }
  >();
  function collect(items: readonly SequencePreviewStep[]) {
    for (const step of items) {
      if (step.kind !== "send" || !step.expect) continue;
      const { bytes, timeoutMs, retry, onMatch, onTimeout } = step.expect;
      assertions.set(step.path, { response: bytes, timeoutMs });
      for (const attempt of retry)
        assertions.set(attempt.path, { response: attempt.response, timeoutMs });
      if (onMatch) collect(onMatch);
      if (onTimeout) collect(onTimeout);
    }
  }
  collect(steps);
  return assertions;
}

export class SequenceDefinitionLimitError extends CommandSequenceError {
  constructor() {
    super("$", "Expected a bounded UTF-8 JSON definition");
  }
}

export function inspectSequenceDraft(definition: string): SequenceDraft {
  if (
    definition.length > commandSequenceMaxBytes ||
    new TextEncoder().encode(definition).length > commandSequenceMaxBytes
  ) {
    throw new SequenceDefinitionLimitError();
  }
  let value: unknown;
  try {
    value = JSON.parse(definition);
  } catch {
    throw new CommandSequenceError("$", "Invalid JSON definition");
  }
  if (!isRecord(value) || !isRecord(value.variables))
    return { plan: compileCredentialSequence(definition) };
  const entries = Object.entries(value.variables);
  const names = entries
    .filter(([, value]) => value === null)
    .map(([name]) => name);
  if (!names.length) return { plan: compileCredentialSequence(definition) };
  if (
    names.length > maxInputs ||
    names.some((name) => !commandVariablePattern.test(name))
  )
    throw new CommandSequenceError(
      "$.variables",
      "Expected at most 32 valid input names",
    );
  if (!Array.isArray(value.steps))
    throw new CommandSequenceError("$.steps", "Expected sequence steps");

  const literalEntries = entries.filter(([, value]) => value !== null);
  const literalVariables = Object.fromEntries(literalEntries);
  const literalValues = new Map(
    literalEntries.filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  const inputPaths = new Map<string, string>();
  const placeholders = new Map(
    names.map((name) => ["$" + "{" + name + "}", name]),
  );
  const steps = value.steps.map((step: unknown, index) => {
    if (!isRecord(step) || step.kind !== "send" || typeof step.hex !== "string")
      return step;
    const name = placeholders.get(step.hex);
    if (!name) return step;
    inputPaths.set("$.steps[" + index + "]", name);
    return { ...step, hex: previewFrame(step.expect, literalValues) };
  });
  const usedNames = new Set(inputPaths.values());
  if (names.some((name) => !usedNames.has(name)))
    throw new CommandSequenceError(
      "$.variables",
      "Each input must be referenced by a full top-level send step",
    );
  const preview = { ...value, steps, variables: literalVariables };
  const plan = compileCredentialSequence(JSON.stringify(preview));
  return {
    plan,
    inputs: {
      names,
      paths: inputPaths,
      bind(values: ReadonlyMap<string, string>) {
        const bindings = names.map((name) => {
          const value = values.get(name);
          if (!value?.trim()) return;
          return [name, value] as const;
        });
        if (bindings.some((entry) => entry === undefined)) return;
        const bound = {
          ...value,
          variables: {
            ...literalVariables,
            ...Object.fromEntries(
              bindings.flatMap((entry) => (entry ? [entry] : [])),
            ),
          },
        };
        const serialized = JSON.stringify(bound);
        compileCredentialSequence(serialized);
        return serialized;
      },
    },
  };
}
