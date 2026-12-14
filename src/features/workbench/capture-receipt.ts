import type {
  CaptureStatusResult,
  Operation,
} from "@serial-workbench/contracts";

export function recordingKey(
  op: Pick<
    Operation,
    "executionHostId" | "operationId" | "actorId" | "actionId"
  >,
) {
  return JSON.stringify([
    op.executionHostId,
    op.operationId,
    op.actorId,
    op.actionId,
  ]);
}

// 恢复或导入的历史录制可没有归属操作。已知归属不能串到下一次追加。
export function matchesRecording(
  status: CaptureStatusResult,
  operationId: string,
) {
  return (
    status.summary.captureId === status.captureRef.id &&
    (status.ownerOperationId === undefined ||
      status.ownerOperationId === operationId)
  );
}

export function recordingReference(operation: Operation) {
  const result = operation.result;
  const ref =
    result?.kind === "reference"
      ? result.value.resultRef
      : result?.kind === "capture_status" &&
          matchesRecording(result.value, operation.operationId)
        ? result.value.captureRef
        : undefined;
  if (ref?.kind === "capture" && ref.hostId === operation.executionHostId)
    return ref;
}
