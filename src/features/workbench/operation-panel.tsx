import { useCallback, useId, useRef, useState, type Ref } from "react";
import { formatSampleTime } from "./metric-format";
import { WorkbenchListFilter } from "./workbench-list-filter";
import { operationDeviceLabel } from "./device-names";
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
type Task = {
  operation: Operation;
  key: string;
  name: string;
  targetName: string;
  time: string;
  accepted: number;
  active: boolean;
  visible: boolean;
};

function taskOrder(a: Task, b: Task) {
  // Host 的末项是最后更新的操作。进度和修订号不参与排序。
  return (
    Number(b.active) - Number(a.active) ||
    b.accepted - a.accepted ||
    (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
  );
}

export function OperationPanel({
  operations,
  devices = [],
  sessions = [],
  ...props
}: PanelProps) {
  const { labels } = props;
  const deviceLabel = operationDeviceLabel(devices, sessions);
  const text = labels.operationText;
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const first = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<{ key: string; index: number }>();
  const tasks = operations
    .filter((operation) => isBusinessTask(operation.actionId))
    .map((operation): Task => {
      const name = operationName(operation.actionId, text);
      const targetName = text.taskTarget(
        operation.target,
        deviceLabel(operation.target),
      );
      const time = formatSampleTime(operation.acceptedAt);
      return {
        operation,
        name,
        targetName,
        time,
        key: operationControlKey(operation),
        active: isOperationActive(operation.state),
        accepted: Date.parse(operation.acceptedAt),
        visible:
          !search ||
          [name, targetName, time].some((value) =>
            value.toLowerCase().includes(search),
          ),
      };
    })
    .sort(taskOrder);
  // 终态照常更新。查看详情或操作时，保留焦点所在行的位置。
  if (anchor) {
    const index = tasks.findIndex((task) => task.key === anchor.key);
    if (index >= 0 && index !== anchor.index) {
      tasks.splice(anchor.index, 0, ...tasks.splice(index, 1));
    }
  }
  const shown = tasks.filter((task) => task.visible);
  const filterable = tasks.length > 1 || !!query;
  return (
    <section
      aria-label={labels.tasks}
      data-panel-id="tasks"
      className={
        filterable
          ? "workbench-operations workbench-tasks-filterable"
          : "workbench-operations"
      }
    >
      <h2 className="sr-only">{labels.tasks}</h2>
      {filterable && (
        <div className="flex flex-wrap items-center gap-2">
          <WorkbenchListFilter
            className="min-w-0 flex-[1_1_11rem]"
            label={text.filterTasks}
            query={query}
            onQueryChange={setQuery}
            result={first}
          />
          <span
            role="status"
            className="text-xs tabular-nums text-muted-foreground"
          >
            {text.taskCount(
              shown.length,
              tasks.length,
              shown.filter((task) => task.active).length,
            )}
          </span>
        </div>
      )}
      {!shown.length && (
        <p className="text-muted-foreground">
          {tasks.length ? text.noMatchingTasks : labels.emptyTasks}
        </p>
      )}
      <ul
        onBlurCapture={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            !event.currentTarget.contains(event.relatedTarget)
          )
            setAnchor(undefined);
        }}
      >
        {tasks.map((task, index) => (
          <TaskRow
            key={task.key}
            task={task}
            detailsRef={task === shown[0] ? first : undefined}
            onInspect={() =>
              setAnchor((prev) =>
                prev?.key === task.key ? prev : { key: task.key, index },
              )
            }
            {...props}
          />
        ))}
      </ul>
    </section>
  );
}

function TaskRow({
  task,
  detailsRef,
  onInspect,
  labels,
  readFileReceipts,
  readTransferProgress,
  watchActions,
  onCancelOperation,
  disabled,
}: Omit<PanelProps, "operations" | "sessions" | "devices"> & {
  task: Task;
  detailsRef?: Ref<HTMLButtonElement>;
  onInspect: () => void;
}) {
  const { operation, targetName, name, time, visible, active } = task;
  const id = useId();
  const row = useRef<HTMLLIElement>(null);
  const text = labels.operationText;
  // 其他客户端也可以结束任务。撤下取消按钮前，只接续仍在该按钮上的焦点。
  const cancelRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button.ownerDocument.activeElement === button)
        row.current?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <li
      hidden={!visible}
      onFocusCapture={onInspect}
      ref={row}
      tabIndex={-1}
      aria-labelledby={id + "-name"}
      aria-describedby={id}
    >
      <div className="workbench-operation-heading">
        <span id={id + "-name"} className="font-medium">
          {name}
        </span>
        <span
          role="status"
          className={
            operation.state === "failed"
              ? "text-destructive"
              : active
                ? "font-medium"
                : "text-muted-foreground"
          }
        >
          {text.states[operation.state]}
        </span>
        <OperationDetails
          operation={operation}
          label={text.details}
          triggerRef={detailsRef}
          describedBy={id + "-name " + id}
          text={text}
        >
          <p className="text-xs wrap-anywhere">
            {name} · {targetName}
          </p>
        </OperationDetails>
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
          {time}
        </time>
        <span>{targetName}</span>
      </div>
      {isTransfer(operation.actionId)
        ? visible && (
            <TransferProgress
              operation={operation}
              labels={text.transfer}
              readProgress={readTransferProgress}
            />
          )
        : operation.progress && (
            <p>{operationProgress(operation.progress, text)}</p>
          )}
      {operation.error && (
        <p className="text-xs text-destructive wrap-anywhere">
          {text.failure(operation.error.code)}
        </p>
      )}
      {watchActions && onCancelOperation && active && (
        <OperationActions
          cancelRef={cancelRef}
          describedBy={id}
          inTaskList
          operation={operation}
          disabled={disabled}
          watchActions={watchActions}
          labels={{
            operation: name,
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
