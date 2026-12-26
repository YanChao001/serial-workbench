import { useId } from "react";
import type { Operation } from "@serial-workbench/contracts";
import { validateId } from "../../../packages/contracts/src/generated/validators.mjs";
import { Input } from "@/components/ui/input";
import { OptionsSelect } from "@/components/options-select";
import { formatSampleTime } from "./metric-format";
import { operationName } from "./operation-text";
import type { SessionControlsLabels } from "./session-controls";

// 与 Host storage/operations.rs 的 queued_action 对齐。这里只提供候选，手填的旧 ID 仍由 Host 核对。
const queuedActions = new Set([
  "session.tx",
  "session.txCredential",
  "session.configure",
  "session.control",
  "session.terminalSize",
  "session.break",
  "session.setReadOnly",
  "tx.drain",
]);

export { validateId as validBoundaryId };

export function BoundaryField({
  operations,
  value,
  onChange,
  labels,
  disabled,
}: {
  operations: readonly Operation[];
  value: string;
  onChange: (value: string) => void;
  labels: SessionControlsLabels;
  disabled: boolean;
}) {
  const id = useId();
  const invalid = value.length > 0 && !validateId(value.trim());
  const options = operations
    .filter((op) => queuedActions.has(op.actionId))
    .slice(0, 12)
    .map((op) => ({
      value: op.operationId,
      label: [
        formatSampleTime(op.acceptedAt),
        operationName(op.actionId, labels.operationText),
        op.operationId,
      ].join(" · "),
    }));
  return (
    <>
      <label>
        {labels.throughOperation}
        <Input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          aria-invalid={invalid}
          aria-describedby={invalid ? id : undefined}
        />
      </label>
      {invalid && (
        <p
          id={id}
          role="alert"
          className="text-xs text-destructive wrap-anywhere"
        >
          {labels.invalidBoundaryId}
        </p>
      )}
      {options.length > 0 && (
        <div className="workbench-form-row">
          <span>{labels.recentQueue}</span>
          <OptionsSelect
            label={labels.recentQueue}
            value=""
            placeholder={labels.chooseBoundary}
            options={options}
            onValueChange={onChange}
            disabled={disabled}
          />
        </div>
      )}
    </>
  );
}

export function transmitWaitMessage(
  operation: Operation,
  labels: SessionControlsLabels,
) {
  const { result, state, actionId } = operation;
  let message: string | undefined;
  if (actionId === "tx.waitBoundary") {
    if (state === "cancelled") message = labels.boundaryCancelled;
    else if (operation.error?.code === "QUEUE_TIMEOUT")
      message = labels.boundaryTimeout;
    else if (state === "succeeded" && result?.kind === "boundary")
      message = labels.boundaryComplete;
  }
  if (actionId === "tx.drain") {
    if (
      state === "unknown" ||
      (result?.kind === "drained" && result.value.status === "unknown")
    )
      message = labels.drainUnknown;
    else if (state === "cancelled") message = labels.drainCancelled;
    else if (result?.kind === "drained")
      message =
        state === "succeeded" && result.value.status === "confirmed"
          ? labels.drainComplete
          : labels.drainFailed;
  }
  return message;
}

export function TransmitWaitResult({
  operation,
  labels,
  throughOperationId,
}: {
  operation: Operation;
  labels: SessionControlsLabels;
  throughOperationId?: string;
}) {
  const message = transmitWaitMessage(operation, labels);
  const anchor =
    operation.result?.kind === "boundary"
      ? operation.result.value.throughOperationId
      : throughOperationId;
  if (!message && !anchor) return null;
  return (
    <div className="space-y-1 text-xs wrap-anywhere">
      {message && <p>{message}</p>}
      {anchor && (
        <p className="text-muted-foreground">
          {labels.throughOperation} · <bdi className="font-mono">{anchor}</bdi>
        </p>
      )}
    </div>
  );
}
