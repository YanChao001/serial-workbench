import type { Operation, Target } from "@serial-workbench/contracts";
import { parseU64 } from "@/lib/u64";
import { commandVariablePattern } from "../../../packages/plugin-sdk/src/command-template";
import {
  commandSequenceFrameBytes,
  commandSequenceMaxWriteWaitMs,
  CommandSequenceError,
} from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-model";
import { isRecord } from "@/lib/settings-model";
import { fullAcceptedRange, matchesSend } from "./send-history-model";

export type RecordedCredentialStep = {
  kind: "credential";
  input: string;
  writeWaitMs: number;
};

export function parseRecordedCredentialStep(
  value: unknown,
  path: string,
): RecordedCredentialStep {
  if (
    !isRecord(value) ||
    value.kind !== "credential" ||
    typeof value.input !== "string" ||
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

export function confirmedCredentialWrite(
  admitted: Operation,
  settled: Operation,
  target: Target,
) {
  if (
    !matchesSend(admitted, target, "session.txCredential") ||
    !matchesSend(settled, target, "session.txCredential") ||
    settled.operationId !== admitted.operationId ||
    settled.actorId !== admitted.actorId ||
    settled.requestId !== admitted.requestId ||
    settled.state !== "succeeded" ||
    settled.result?.kind !== "credential_tx"
  )
    return;
  const { sourceRange, outcome, unknownRanges, acceptedRanges } =
    settled.result.value;
  const start = parseU64(sourceRange.start);
  const end = parseU64(sourceRange.end);
  if (
    outcome !== "accepted" ||
    unknownRanges.length ||
    start === undefined ||
    end === undefined
  )
    return;
  const length = end - start;
  if (
    length <= 0n ||
    length > BigInt(commandSequenceFrameBytes) ||
    !fullAcceptedRange(acceptedRanges, length)
  )
    return;
  return { start, end };
}
