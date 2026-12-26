import { useId, useRef } from "react";
import { deviceNames } from "./device-names";
import { operationControlKey } from "@/lib/operation-cancel";
import type {
  DeviceDescriptor,
  SessionSnapshot,
  Operation,
} from "@serial-workbench/contracts";
import type { WorkbenchLabels } from "./labels";
import { TransferReceipts, type ReceiptReader } from "./transfer-receipts";
import {
  isBusinessTask,
  isTransfer,
  operationName,
  operationProgress,
} from "./operation-text";
import { OperationDetails } from "./operation-details";
import {
  TransferProgress,
  type TransferReadProgressReader,
} from "./transfer-progress";
import { OperationActions } from "./operation-actions";
import { isOperationActive } from "@/lib/operation-state";
import type { HostContextValue } from "@/providers/host-context";

type PanelProps = {
  devices?: readonly DeviceDescriptor[];
  sessions?: readonly SessionSnapshot[];
  operations: readonly Operation[];
  labels: WorkbenchLabels;
  readFileReceipts?: ReceiptReader;
  readTransferProgress?: TransferReadProgressReader;
  watchActions?: HostContextValue["watchActions"];
  onCancelOperation?: (
    operation: Operation,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  disabled?: boolean;
};
const submittedTime = new Intl.DateTimeFormat(undefined, {
  hour12: false,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
});
export function OperationPanel({
  operations,
  devices = [],
  sessions = [],
  ...props
}: PanelProps) {
  const { labels } = props;
  const names = deviceNames(devices);
  const bySession = new Map(sessions.map((s) => [s.sessionId, s]));
  const byDevice = new Map(devices.map((d) => [d.deviceId, d]));

  const tasks = operations.filter((operation) =>
    isBusinessTask(operation.actionId),
  );
  const text = labels.operationText;
  return (
    <section
      aria-label={labels.tasks}
      data-panel-id="tasks"
      className="workbench-operations"
    >
      <h2 className="sr-only">{labels.tasks}</h2>
      {!tasks.length && (
        <p className="text-muted-foreground">{labels.emptyTasks}</p>
      )}
      <ul>
        {tasks.map((operation) => {
          const { target } = operation;
          const id =
            target.sessionId ??
            (target.kind === "session" ? target.id : undefined);
          const session = id ? bySession.get(id) : undefined;
          const device =
            session && session.sessionEpoch === target.sessionEpoch
              ? byDevice.get(session.deviceId)
              : undefined;
          const label =
            device?.hostId === target.hostId ? names.label(device) : undefined;
          return (
            <TaskRow
              key={operationControlKey(operation)}
              operation={operation}
              targetName={text.taskTarget(target, label)}
              {...props}
            />
          );
        })}
      </ul>
    </section>
  );
}

function TaskRow({
  operation,
  targetName,
  labels,
  readFileReceipts,
  readTransferProgress,
  watchActions,
  onCancelOperation,
  disabled,
}: Omit<PanelProps, "operations" | "sessions" | "devices"> & {
  operation: Operation;
  targetName: string;
}) {
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const text = labels.operationText;
  const submitted = Date.parse(operation.acceptedAt);
  return (
    <li
      ref={row}
      tabIndex={-1}
      aria-labelledby={id + "-name"}
      aria-describedby={id}
    >
      <div className="workbench-operation-heading">
        <span id={id + "-name"} className="font-medium">
          {operationName(operation.actionId, text)}
        </span>
        <span role="status">{text.states[operation.state]}</span>
        <OperationDetails
          operation={operation}
          label={text.details}
          text={text}
        />
      </div>
      <div
        id={id}
        className="flex flex-wrap gap-x-2 gap-y-1 text-xs text-muted-foreground wrap-anywhere"
      >
        <time
          className="tabular-nums"
          dateTime={operation.acceptedAt}
          title={operation.acceptedAt}
        >
          <span className="sr-only">{text.detailFields.accepted} </span>
          {Number.isFinite(submitted)
            ? submittedTime.format(submitted)
            : operation.acceptedAt}
        </time>
        <span>{targetName}</span>
      </div>
      {isTransfer(operation.actionId) ? (
        <TransferProgress
          operation={operation}
          labels={text.transfer}
          readProgress={readTransferProgress}
        />
      ) : (
        operation.progress && (
          <p>{operationProgress(operation.progress, text)}</p>
        )
      )}
      {operation.error && (
        <p role="alert">{text.failure(operation.error.code)}</p>
      )}
      {watchActions &&
        onCancelOperation &&
        isOperationActive(operation.state) && (
          <OperationActions
            describedBy={id}
            inTaskList
            operation={operation}
            disabled={disabled}
            watchActions={watchActions}
            labels={{
              operation: operationName(operation.actionId, text),
              cancel: labels.cancel,
              cancelRequested: labels.cancelRequested,
            }}
            formatError={text.failure}
            onCancel={(_id, signal) => {
              row.current?.focus({ preventScroll: true });
              return onCancelOperation(operation, signal);
            }}
          />
        )}
      {operation.result?.kind === "file_transfer" && readFileReceipts && (
        <TransferReceipts
          receiptsRef={operation.result.value.receiptsRef}
          read={readFileReceipts}
          labels={labels}
        />
      )}
    </li>
  );
}
