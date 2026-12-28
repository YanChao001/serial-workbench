import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { useId, type ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Translate } from "@/i18n/translate";
import {
  asciiSend,
  zmodemArmReceive,
  zmodemReceive,
  type FileProtocolProps,
  type useFileProtocolTask,
} from "./file-protocol-actions";
import { formatByteSize } from "./metric-format";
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
  alternate?: ReactNode;
  showStatus?: boolean;
  children: ReactNode;
}) {
  const action = task.operation?.actionId;
  const actionLabel =
    action === zmodemArmReceive && task.operation?.progress
      ? zmodemReceive
      : action;
  const operationLabel = actionLabel
    ? (props.operationText.actions[actionLabel] ?? label)
    : label;
  const external = task.active && !task.fromForm;
  return (
    <div
      className="flex h-full min-h-0 flex-col gap-2"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto">
        {external ? (
          <p className="text-sm wrap-anywhere">{task.operation?.operationId}</p>
        ) : (
          children
        )}
      </div>
      {!external && summary}
      {task.work.error && <p role="alert">{task.work.error}</p>}
      {showStatus && task.operation && (
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium">{operationLabel}</span>
          <FileProtocolStatus task={task} props={props} />
        </div>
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
      <div className="workbench-tool-footer">
        {props.destination && (
          <p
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
          />
        ) : (
          <div className="ml-auto flex flex-wrap justify-end gap-2">
            {alternate}
            <Button
              type="button"
              onClick={onStart}
              disabled={disabled}
              aria-describedby={task.noticeId}
            >
              {label}
            </Button>
          </div>
        )}
      </div>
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
      {text ?? props.operationText.states[operation.state]}
      {(active || (operation.actionId === asciiSend && !text)) &&
        operation.progress && (
          <span className="ml-2 tabular-nums">
            {formatByteSize(operation.progress.completed)}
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
}: {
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
