import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import { readVerifiedFile } from "@/lib/host-reader";
import { sameTarget } from "@/lib/host-target";
import type { HostContextValue } from "@/providers/host-context";

export async function readPluginResult(
  access: Pick<HostContextValue, "waitForOperation" | "readFile">,
  operation: Operation,
  target: Target,
  actionId: string,
  signal: AbortSignal,
): Promise<unknown> {
  const result = await access.waitForOperation(operation, signal);
  const ref =
    result.result?.kind === "reference" && result.result.value.resultRef;
  if (
    !ref ||
    result.actionId !== actionId ||
    result.operationId !== operation.operationId ||
    result.executionHostId !== target.hostId ||
    !sameTarget(result.target, target) ||
    ref.hostId !== target.hostId ||
    ref.kind !== "plugin_result" ||
    ref.id !== operation.operationId
  )
    throw new ContractValidationError(
      "Plugin result belongs to another operation",
    );

  const bytes = await readVerifiedFile(ref, access.readFile, signal);
  signal.throwIfAborted();
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
