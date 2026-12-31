import { guardControlActivation } from "@/commands/guard-action-enter";
import { useId, useState, type ReactNode } from "react";
import { GuardedActionButton } from "./guarded-action-button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Translate } from "@/i18n/translate";
import {
  zmodemArmReceive,
  zmodemReceive,
  type FileProtocolProps,
  type useFileProtocolTask,
} from "./file-protocol-actions";
import { formatByteSize, formatSampleTime } from "./metric-format";
import { parseU64 } from "@/lib/u64";
import { operationProgress } from "./operation-text";
import { TransferProgressBar } from "./transfer-progress";
import { WorkbenchWait } from "./workbench-wait";
import { OperationActions } from "./operation-actions";

export type ProtocolDirection = "send" | "receive";
export type ProtocolBlockBytes = "128" | "1024";
type OptionProps<Value> = {
  t: Translate;
  value: Value;
  disabled: boolean;
  onChange: (value: Value) => void;
};

export function FileProtocolDirection({
  t,
  value,
  disabled,
  onChange,
}: OptionProps<ProtocolDirection>) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span id={id}>{t("workbench.xmodem.direction")}</span>
      <ToggleGroup
        type="single"
        aria-labelledby={id}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === "send" || next === "receive") onChange(next);
        }}
      >
        <ToggleGroupItem value="send">
          {t("workbench.xmodem.send")}
        </ToggleGroupItem>
        <ToggleGroupItem value="receive">
          {t("workbench.xmodem.receive")}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

export function FileProtocolBlockSize({
  t,
  value,
  disabled,
  onChange,
}: OptionProps<ProtocolBlockBytes>) {
  const id = useId();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span id={id}>{t("workbench.xmodem.blockBytes")}</span>
      <ToggleGroup
        type="single"
        aria-labelledby={id}
        value={value}
        disabled={disabled}
        onValueChange={(next) => {
          if (next === "128" || next === "1024") onChange(next);
        }}
      >
        <ToggleGroupItem value="128">
          {t("workbench.xmodem.block128")}
        </ToggleGroupItem>
        <ToggleGroupItem value="1024">
          {t("workbench.xmodem.block1024")}
        </ToggleGroupItem>
      </ToggleGroup>
    </div>
  );
}

type ProtocolTask = ReturnType<typeof useFileProtocolTask>;

export function FileProtocolForm({
  props,
  task,
  label,
  onStart,
  parameters,
  disabled,
  summary,
  alternate,
  showStatus = true,
  children,
}: {
  props: FileProtocolProps;
  task: ProtocolTask;
  label: string;
  onStart: () => void;
  disabled: boolean;
  summary?: ReactNode;
  parameters: readonly (string | boolean | undefined)[];
  alternate?:
    false | { label: string; descriptionId: string; onStart: () => void };
  showStatus?: boolean;
  children: ReactNode;
}) {
  const [interrupted, setInterrupted] = useState(false);
  const interruptedId = useId();
  const showInterruption =
    interrupted && !disabled && !task.notice && !task.active;
  const description = showInterruption ? interruptedId : task.noticeId;
  const { target, revision } = props;
  const guard = {
    disabled,
    scope: disabled
      ? "disabled"
      : JSON.stringify([
          target?.hostId,
          target?.sessionId,
          target?.sessionEpoch,
          revision,
          task.selectionVersion,
          parameters,
        ]),
    onInterrupt: () => {
      if (!task.active && (!task.work.busy || task.picker))
        setInterrupted(true);
    },
  };
  function start(action: () => void) {
    setInterrupted(false);
    action();
  }
  const action = task.operation?.actionId;
  const actionLabel =
    action === zmodemArmReceive && task.operation?.progress
      ? zmodemReceive
      : action;
  const operationLabel = actionLabel
    ? (props.operationText.actions[actionLabel] ?? label)
    : label;
  const external = task.active && !task.fromForm;
  const statusId = useId();
  const destinationId = useId();
  const status = (
    <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="font-medium">{operationLabel}</span>
      <FileProtocolStatus task={task} props={props} />
    </div>
  );
  return (
    <div
      className="flex h-full min-h-0 flex-col gap-2"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto">
        {external && task.operation ? (
          <ProtocolActivity
            operation={task.operation}
            props={props}
            id={statusId}
          >
            {status}
          </ProtocolActivity>
        ) : (
          children
        )}
      </div>
      {!external && summary}
      {task.work.error && <p role="alert">{task.work.error}</p>}
      {!external && showStatus && task.operation && (
        <div id={statusId}>{status}</div>
      )}
      {task.picker && task.notice && task.noticeId ? (
        <WorkbenchWait
          stopLabel={props.t("workbench.stopWaiting")}
          id={task.noticeId}
          message={task.notice}
          trigger={task.picker.trigger}
          onStop={task.picker.stop}
        />
      ) : (
        task.notice && (
          <p id={task.noticeId} role="status" className="text-sm wrap-anywhere">
            {task.notice}
          </p>
        )
      )}
      {showInterruption && (
        <p id={interruptedId} role="status" className="text-sm wrap-anywhere">
          {props.t("workbench.fileProtocol.pressInterrupted")}
        </p>
      )}
      <div className="workbench-tool-footer">
        {props.destination && (
          <p
            id={destinationId}
            className={`min-w-0 flex-1 text-sm font-medium text-balance break-keep wrap-anywhere ${alternate && !task.active ? "basis-full" : "basis-32"}`}
          >
            {props.destination}
          </p>
        )}
        {task.active ? (
          <FileProtocolCancel
            task={task}
            props={props}
            label={operationLabel}
            describedBy={
              props.destination ? statusId + " " + destinationId : statusId
            }
          />
        ) : (
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {alternate && (
              <GuardedActionButton
                {...guard}
                variant="outline"
                aria-describedby={[description, alternate.descriptionId]
                  .filter(Boolean)
                  .join(" ")}
                onClick={() => start(alternate.onStart)}
              >
                {alternate.label}
              </GuardedActionButton>
            )}
            <GuardedActionButton
              {...guard}
              onClick={() => start(onStart)}
              aria-describedby={description}
            >
              {label}
            </GuardedActionButton>
          </div>
        )}
      </div>
    </div>
  );
}

function ProtocolActivity({
  operation,
  props,
  id,
  children,
}: {
  operation: NonNullable<ProtocolTask["operation"]>;
  props: FileProtocolProps;
  id: string;
  children: ReactNode;
}) {
  const { operationText: text, actorId } = props;
  const { progress, acceptedAt } = operation;
  const total = parseU64(progress?.total ?? "");
  const completed = parseU64(progress?.completed ?? "");
  return (
    <div className="grid gap-2 text-sm wrap-anywhere">
      <div id={id} className="grid gap-1">
        {children}
        <div className="flex flex-wrap gap-x-3 text-muted-foreground">
          {actorId && (
            <span>
              {actorId === operation.actorId
                ? text.thisClient
                : text.otherClient}
            </span>
          )}
          <span>
            {text.detailFields.accepted}{" "}
            <time
              className="tabular-nums"
              dateTime={acceptedAt}
              title={acceptedAt}
            >
              {formatSampleTime(acceptedAt)}
            </time>
          </span>
        </div>
      </div>
      {progress &&
        total !== undefined &&
        total > 0n &&
        completed !== undefined &&
        completed <= total && (
          <TransferProgressBar
            completed={completed}
            total={total}
            succeeded={false}
            label={text.transfer.bar}
            valueText={operationProgress(progress, text)}
          />
        )}
    </div>
  );
}

function FileProtocolStatus({
  task,
  props,
}: {
  task: ProtocolTask;
  props: FileProtocolProps;
}) {
  const { operation, active, text } = task;
  if (!operation) return null;
  const files =
    operation.result?.kind === "protocol_batch_files"
      ? operation.result.value
      : undefined;
  return (
    <div role="status">
      {operation.state !== "cancel_requested" &&
        (text ?? props.operationText.states[operation.state])}
      {(active || (!text && !files)) && operation.progress && (
        <span className="ml-2 tabular-nums">
          {operationProgress(operation.progress, props.operationText)}
        </span>
      )}
      {files && (
        <span className="ml-2">
          {props.t("workbench.ymodem.saved", {
            count: files.fileRefs.length,
            bytes: formatByteSize(files.bytes),
          })}
        </span>
      )}
    </div>
  );
}

function FileProtocolCancel({
  task,
  props,
  label,
  describedBy,
}: {
  describedBy: string;
  task: ProtocolTask;
  props: FileProtocolProps;
  label: string;
}) {
  const { operation, active } = task;
  const { host, t, cancel, operationText } = props;
  if (!operation || !active) return null;
  return (
    <OperationActions
      operation={operation}
      describedBy={describedBy}
      watchActions={host.watchActions}
      labels={{
        operation: label,
        cancel: t("workbench.cancel"),
        cancelRequested: operationText.states.cancel_requested,
      }}
      formatError={operationText.failure}
      onCancel={cancel ? (_, signal) => cancel(operation, signal) : undefined}
    />
  );
}
