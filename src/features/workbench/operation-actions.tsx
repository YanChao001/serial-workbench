import { useMemo, useState, type Ref } from "react";
import type { Operation } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { cancelInput, operationControlKey } from "@/lib/operation-cancel";
import { useToolAction } from "./transfer-capture-actions";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { useToolActionAvailability } from "./use-tool-action-availability";
import { nativeErrorCode } from "@/lib/native-error";
import { WorkbenchNotice } from "./workbench-notice";

export type OperationActionsLabels = Record<
  "operation" | "cancel" | "cancelRequested",
  string
>;
export type OperationActionsProps = {
  operation: Operation;
  watchActions: HostContextValue["watchActions"];
  labels: OperationActionsLabels;
  formatError?: (code: string | undefined) => string;
  disabled?: boolean;
  describedBy?: string;
  cancelRef?: Ref<HTMLButtonElement>;
  inTaskList?: boolean;
  onCancel?: (operationId: string, signal?: AbortSignal) => Promise<unknown>;
};
export function OperationActions(props: OperationActionsProps) {
  return (
    <OperationActionsView
      key={operationControlKey(props.operation)}
      {...props}
    />
  );
}
function OperationActionsView({
  operation,
  labels,
  disabled,
  describedBy,
  cancelRef,
  inTaskList,
  onCancel,
  watchActions,
  formatError,
}: OperationActionsProps) {
  const action = useToolAction(
    (reason) => formatError?.(nativeErrorCode(reason)) ?? labels.operation,
  );
  const [requested, setRequested] = useState(false);
  const { executionHostId, operationId } = operation;
  const inputs = useMemo<HostActionCheckInput[]>(
    () => [cancelInput({ executionHostId, operationId })],
    [executionHostId, operationId],
  );
  const allowed = useToolActionAvailability(inputs, watchActions);
  const cancellable =
    operation.state === "queued" || operation.state === "running";
  if (inTaskList && operation.state === "cancel_requested") return null;
  const error =
    cancellable && action.error ? (
      <span role="alert" className="block text-destructive wrap-anywhere">
        {action.error}
      </span>
    ) : null;
  const canCancel =
    !disabled &&
    !action.busy &&
    !requested &&
    cancellable &&
    !!onCancel &&
    allowed(inputs[0]);
  return (
    <div className="space-y-2">
      <Button
        size="sm"
        variant="outline"
        ref={canCancel ? cancelRef : undefined}
        aria-describedby={describedBy}
        onKeyDownCapture={guardControlActivation}
        disabled={!canCancel}
        onClick={() => {
          if (!canCancel || !onCancel) return;
          void action.run(async (signal) => {
            await onCancel(operationId, signal);
            if (!signal.aborted) setRequested(true);
          });
        }}
      >
        {labels.cancel}
      </Button>
      {(operation.state === "cancel_requested" ||
        (requested && cancellable)) && (
        <p role="status">{labels.cancelRequested}</p>
      )}
      {inTaskList && error}
      <WorkbenchNotice
        inline={inTaskList}
        eventKey={action.eventKey}
        noticeKey={`${operationControlKey(operation)}:${action.failureIndex}`}
        log={{
          module:
            operation.actionId === "session.configure"
              ? "serial"
              : operation.actionId.startsWith("capture.")
                ? "capture"
                : "transfer",
          level: "error",
          message: cancellable ? (action.error ?? "") : "",
          code: action.errorCode,
        }}
      >
        {error}
      </WorkbenchNotice>
    </div>
  );
}
