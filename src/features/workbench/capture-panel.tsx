import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import { recordingKey } from "./capture-receipt";
import { useMemo } from "react";
import type {
  ObjectRef,
  Operation,
  OperationSummary,
  Target,
} from "@serial-workbench/contracts";
import { parseU64 } from "@/lib/u64";
import { isOperationActive } from "@/lib/operation-state";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import type { WorkbenchLabels } from "./labels";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { useToolActionAvailability } from "./use-tool-action-availability";
import { OperationDetails } from "./operation-details";
import { operationName, operationProgress } from "./operation-text";
import {
  RecordingStatus,
  type CaptureStatusReader,
  type CaptureStopper,
} from "./capture-status";

// 操作摘要可先于详情到达。只用已授权、同修订的终态补全原因，不回显错误原文。
function queueFailure(
  summary: OperationSummary,
  detail: Operation | undefined,
  labels: WorkbenchLabels["operationText"]["queue"],
) {
  if (
    !detail ||
    summary.state !== "failed" ||
    detail.state !== summary.state ||
    summary.errorCode !== "CAPTURE_IO_FAILED" ||
    detail.error?.code !== summary.errorCode ||
    (summary.actionId !== "capture.start" &&
      summary.actionId !== "lan.recording.start") ||
    detail.revision !== summary.revision
  )
    return;
  const fields = detail.error.details;
  const reason = fields?.queueReason;
  if (reason === "channel_full") return { message: labels.full };
  if (reason === "channel_closed") return { message: labels.closed };
  if (reason !== "capture_budget" && reason !== "host_budget") return;
  const requested = parseU64(fields?.requestedBytes);
  const available = parseU64(fields?.availableBytes);
  return {
    message: reason === "capture_budget" ? labels.local : labels.host,
    bytes:
      requested !== undefined && requested > 0n && available !== undefined
        ? labels.bytes(requested.toString(), available.toString())
        : undefined,
  };
}

function CaptureOperationSummary({
  operation,
  detail,
  labels,
}: {
  operation: OperationSummary;
  detail?: Operation;
  labels: WorkbenchLabels;
}) {
  const text = labels.operationText;
  const queue = queueFailure(operation, detail, text.queue);
  const message =
    queue?.message ??
    (operation.errorCode ? text.failure(operation.errorCode) : undefined);
  return (
    <>
      <div className="workbench-operation-heading">
        <span className="font-medium">
          {operationName(operation.actionId, text)}
        </span>
        <span>{text.states[operation.state]}</span>
        <OperationDetails
          operation={operation}
          label={text.details}
          text={text}
        />
      </div>
      {operation.progress && (
        <p>
          {operation.progress.unit === "records" &&
          (operation.actionId === "capture.start" ||
            operation.actionId === "lan.recording.start")
            ? `${labels.synced} `
            : null}
          {operationProgress(operation.progress, text)}
        </p>
      )}
      {message && <p className="text-muted-foreground">{message}</p>}
      {queue?.bytes && <p className="text-muted-foreground">{queue.bytes}</p>}
    </>
  );
}

export function CapturePanel({
  operations,
  summaries,
  labels,
  disabled,
  onStart,
  onStop,
  readStatus,
  startDisabled = disabled,
  onOpenReplay,
  replayPicker,
  replayDisabled = disabled,
  watchActions,
  remote,
}: {
  operations: readonly Operation[];
  summaries: readonly OperationSummary[];
  labels: WorkbenchLabels;
  disabled: boolean;
  onStart?: () => void;
  onStop?: CaptureStopper;
  readStatus?: CaptureStatusReader;
  startDisabled?: boolean;
  onOpenReplay?: () => void;
  replayPicker?: {
    id: string;
    message: string;
    stopLabel: string;
    stop: () => void;
  };
  replayDisabled?: boolean;
  watchActions: HostContextValue["watchActions"];
  remote?: {
    target?: Target;
    operations: readonly Operation[];
    pending: boolean;
    saveLabel: string;
    openLabel: string;
    replayLabel: string;
    error?: string;
    onOpen: (reference: ObjectRef) => void;
    onReplay?: (reference: ObjectRef) => void;
  };
}) {
  useBeforeWorkbenchLeave(() => replayPicker?.stop());
  const target = remote?.target;
  const startChecks = useMemo<HostActionCheckInput[]>(
    () =>
      target ? [{ actionId: "lan.recording.start", target, params: {} }] : [],
    [target],
  );
  const canStart = useToolActionAvailability(startChecks, watchActions);
  const captures = remote
    ? remote.operations
        // 写入失败仍保留录制引用，错误摘要和可核对的水位需要同时显示。
        .filter(({ result, error }) => result === undefined || !!error)
        .map(({ error, ...operation }) => ({
          ...operation,
          errorCode: error?.code,
        }))
    : summaries.filter((operation) =>
        operation.actionId.startsWith("capture."),
      );
  const captureOperations =
    remote?.operations ??
    operations.filter((operation) => operation.actionId === "capture.start");
  // 摘要和详情可分别到达。保持同一行，避免重新挂载时丢失停止请求。
  const rows = new Map<
    string,
    { summary?: OperationSummary; detail?: Operation }
  >();
  for (const summary of captures) rows.set(recordingKey(summary), { summary });
  for (const detail of captureOperations) {
    const key = recordingKey(detail);
    const row = rows.get(key);
    if (row) row.detail = detail;
    else if (detail.result) rows.set(key, { detail });
  }
  function status(operation: Operation) {
    return (
      <RecordingStatus
        operation={operation}
        labels={labels}
        disabled={disabled}
        onStop={onStop}
        read={readStatus}
        watchActions={watchActions}
        open={
          remote && {
            label: remote.openLabel,
            run: remote.onOpen,
            replay: remote.onReplay && {
              label: remote.replayLabel,
              run: remote.onReplay,
            },
          }
        }
      />
    );
  }
  const remoteBusy = remote?.operations.some(
    (operation) =>
      isOperationActive(operation.state) &&
      operation.target.id === target?.id &&
      operation.target.sessionEpoch === target?.sessionEpoch,
  );
  return (
    <section
      aria-label={labels.capture}
      data-panel-id="capture"
      onKeyDownCapture={guardControlActivation}
      className="workbench-operations"
    >
      <h2 className="sr-only">{labels.capture}</h2>
      <div className="workbench-toolbar">
        <Button
          size="sm"
          variant="outline"
          onClick={onStart}
          disabled={
            startDisabled ||
            !onStart ||
            (!!remote &&
              (remote.pending ||
                !!remote.error ||
                remoteBusy ||
                !canStart(startChecks[0])))
          }
        >
          {labels.startCapture}
        </Button>
        {onOpenReplay && (
          <Button
            size="sm"
            variant="outline"
            onClick={replayPicker?.stop ?? onOpenReplay}
            disabled={!replayPicker && replayDisabled}
            aria-describedby={replayPicker?.id}
          >
            {replayPicker?.stopLabel ?? labels.openReplay}
          </Button>
        )}
      </div>
      {replayPicker && (
        <p role="status" id={replayPicker.id}>
          {replayPicker.message}
        </p>
      )}
      {remote ? (
        <p className="text-muted-foreground">{remote.saveLabel}</p>
      ) : null}
      {remote?.error ? (
        <p role="alert" className="text-destructive">
          {remote.error}
        </p>
      ) : !replayPicker && !captures.length && !captureOperations.length ? (
        <p className="text-muted-foreground">{labels.emptyTasks}</p>
      ) : null}
      <ul>
        {Array.from(rows, ([key, { summary, detail }]) => (
          <li key={key}>
            {summary && (
              <CaptureOperationSummary
                operation={summary}
                detail={detail}
                labels={labels}
              />
            )}
            {detail && status(detail)}
          </li>
        ))}
      </ul>
    </section>
  );
}
