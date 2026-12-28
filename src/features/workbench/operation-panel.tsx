import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { formatSampleTime } from "./metric-format";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  const [status, setStatus] = useState("all");
  const panel = useRef<HTMLElement>(null);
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
      const active = isOperationActive(operation.state);
      const matchesStatus =
        status === "all" ||
        status === operation.state ||
        (status === "active" && active) ||
        (status === "finished" && !active);
      return {
        operation,
        name,
        targetName,
        time,
        key: operationControlKey(operation),
        active,
        accepted: Date.parse(operation.acceptedAt),
        visible:
          matchesStatus &&
          (!search ||
            [name, targetName, time].some((value) =>
              value.toLowerCase().includes(search),
            )),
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
  const filterable = tasks.length > 1 || !!query || status !== "all";
  // 终态可能使当前行退出筛选，列表裁剪也会撤下整行。不要把按键交给下一项的取消按钮。
  useLayoutEffect(() => {
    if (!anchor || shown.some((task) => task.key === anchor.key)) return;
    setAnchor(undefined);
    const root = panel.current;
    if (!root) return;
    const { activeElement, body } = root.ownerDocument;
    if (
      activeElement === body ||
      (root.contains(activeElement) && activeElement?.closest("[hidden]"))
    ) {
      (
        root.querySelector<HTMLInputElement>('input[type="search"]') ?? root
      ).focus({ preventScroll: true });
    }
  }, [anchor, shown]);
  return (
    <section
      aria-label={labels.tasks}
      data-panel-id="tasks"
      ref={panel}
      tabIndex={-1}
      className={
        filterable
          ? "workbench-operations workbench-tasks-filterable"
          : "workbench-operations"
      }
    >
      <h2 className="sr-only">{labels.tasks}</h2>
      {filterable && (
        <div className="grid min-w-0 grid-cols-[minmax(5rem,1fr)_minmax(0,max-content)_auto] items-center gap-2">
          <WorkbenchListFilter
            className="min-w-0"
            placeholder={text.searchTasks}
            label={text.filterTasks}
            query={query}
            onQueryChange={setQuery}
            result={first}
          />
          <Select value={status} onValueChange={setStatus}>
            <SelectTrigger
              aria-label={text.detailFields.status}
              className="max-w-full"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{text.allStates}</SelectItem>
              <SelectItem value="active">{text.activeTasks}</SelectItem>
              <SelectItem value="finished">{text.finishedTasks}</SelectItem>
              {Object.entries(text.states).map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span
            role="status"
            className="text-xs tabular-nums text-muted-foreground"
          >
            {search || status !== "all"
              ? `${shown.length} / ${tasks.length}`
              : text.taskCount(
                  tasks.length,
                  tasks.filter((task) => task.active).length,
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
      <div className="workbench-operation-heading workbench-task-heading">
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
        {visible && (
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
        )}
      </div>
      <div className="workbench-task-meta flex min-w-0 items-center justify-between gap-2">
        <div
          id={id}
          className="workbench-task-identity flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground wrap-anywhere"
        >
          <span className="flex flex-wrap items-center gap-x-2 tabular-nums">
            <time
              className="tabular-nums"
              dateTime={operation.acceptedAt}
              title={operation.acceptedAt}
            >
              <span className="sr-only">{text.detailFields.accepted} </span>
              {time}
            </time>
            {!isTransfer(operation.actionId) && operation.progress && (
              <span className="tabular-nums text-foreground">
                {operationProgress(operation.progress, text)}
              </span>
            )}
          </span>
          <span className="workbench-task-target">{targetName}</span>
        </div>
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
      </div>
      {isTransfer(operation.actionId) && visible && (
        <TransferProgress
          operation={operation}
          labels={text.transfer}
          readProgress={readTransferProgress}
        />
      )}
      {operation.error && (
        <p className="text-xs text-destructive wrap-anywhere">
          {text.failure(operation.error.code)}
        </p>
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
