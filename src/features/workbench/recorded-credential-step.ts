import type { Operation, Target } from "@serial-workbench/contracts";
import { credentialWriteRange } from "../../../packages/plugin-sdk/examples/reference-automation/command-sequence-credential-model";
import { matchesSend } from "./send-history-model";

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
  const range = credentialWriteRange(settled.result.value);
  if (range) return { start: BigInt(range.start), end: BigInt(range.end) };
}
