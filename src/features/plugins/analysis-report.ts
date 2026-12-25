import {
  ContractValidationError,
  validateJsonValue,
  type Target,
  type Operation,
} from "@serial-workbench/contracts";
import { sameTarget } from "@/lib/host-target";
import { readVerifiedFile } from "@/lib/host-reader";
import type { HostContextValue } from "@/providers/host-context";

export const statisticsPackage = "swb.reference.statistics";

export function parseAnalysisInput(text: string, limit: number) {
  if (text.length > limit) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (
      validateJsonValue(value) &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    )
      return value;
  } catch {
    // Syntax or excessive nesting is reported beside the editor.
  }
  return undefined;
}

export async function readAnalysisReport(
  host: Pick<HostContextValue, "invoke" | "waitForOperation" | "readFile">,
  target: Target,
  archiveSha256: string,
  actionId: string,
  params: NonNullable<ReturnType<typeof parseAnalysisInput>>,
  signal: AbortSignal,
  packageId = statisticsPackage,
  onAccepted?: (operation: Operation) => void,
): Promise<unknown> {
  signal.throwIfAborted();
  const accepted = await host.invoke(
    { actionId, target, params, executionMode: "independent" },
    // 独立提交的接纳回执归 Host 连接。面板关闭只中止后续等待。
    onAccepted ? undefined : signal,
  );
  onAccepted?.(accepted);
  signal.throwIfAborted();
  const finished = await host.waitForOperation(accepted, signal);
  return readAnalysisResult(
    host,
    target,
    archiveSha256,
    actionId,
    signal,
    packageId,
    accepted,
    finished,
  );
}

export async function readAnalysisResult(
  host: Pick<HostContextValue, "readFile">,
  target: Target,
  archiveSha256: string,
  actionId: string,
  signal: AbortSignal,
  packageId: string,
  accepted: Operation,
  finished: Operation,
): Promise<unknown> {
  signal.throwIfAborted();
  const file =
    finished.result?.kind === "reference"
      ? finished.result.value.resultRef
      : undefined;
  if (
    finished.state !== "succeeded" ||
    finished.error ||
    finished.actionId !== actionId ||
    finished.operationId !== accepted.operationId ||
    finished.executionHostId !== target.hostId ||
    !sameTarget(finished.target, target) ||
    !finished.dependencies?.some(
      ({ id, digest }) => id === packageId && digest === archiveSha256,
    ) ||
    file?.hostId !== target.hostId ||
    file.kind !== "plugin_result" ||
    file.id !== finished.operationId
  )
    throw new ContractValidationError(
      "Analysis report belongs to another operation or package",
    );
  const bytes = await readVerifiedFile(file, host.readFile, signal);
  const contents: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  signal.throwIfAborted();
  return contents;
}
