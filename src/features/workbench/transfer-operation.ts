import type { Operation } from "@serial-workbench/contracts";
import { matchesOperationUpdate } from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import { parseU64 } from "@/lib/u64";

// 传输回执区分已接纳和结果未知的字节。只有还没有回执时才使用任务进度。
export function transferAmounts(operation: Operation) {
  const result =
    operation.result?.kind === "file_transfer"
      ? operation.result.value
      : undefined;
  const progress =
    operation.progress?.unit === "bytes" ? operation.progress : undefined;
  const requested = parseU64(result?.requested ?? progress?.total ?? "");
  const accepted = parseU64(result?.accepted ?? progress?.completed ?? "");
  const unknown = parseU64(result?.unknown ?? "");
  return { result, requested, accepted, unknown };
}

// 候选已限定为同一会话、同一传输方式。先跟随当前任务，终态不能遮住下一笔。
export function followTransfer(
  previous: Operation | undefined,
  candidates: readonly Operation[],
  fallback?: Operation,
) {
  const updated =
    previous &&
    candidates.find(
      (value) =>
        matchesOperationUpdate(value, previous) &&
        (isOperationActive(previous.state) || !isOperationActive(value.state)),
    );
  const latest = updated ?? previous;
  const operation =
    latest && isOperationActive(latest.state)
      ? latest
      : (candidates.find(
          (value) =>
            value.operationId !== latest?.operationId &&
            isOperationActive(value.state),
        ) ??
        latest ??
        fallback);
  const changed =
    !!operation &&
    (operation.operationId !== previous?.operationId ||
      operation.revision !== previous.revision ||
      operation.state !== previous.state);
  return { operation, changed };
}
