import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { useId, type ReactNode } from "react";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Translate } from "@/i18n/translate";
import {
  asciiSend,
  xmodemReceive,
  xmodemSend,
  ymodemReceive,
  ymodemSend,
  type FileProtocolProps,
  type useFileProtocolTask,
} from "./file-protocol-actions";
import { formatByteSize } from "./metric-format";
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

const modemActions = new Map<string, Parameters<Translate>[0]>([
  [xmodemSend, "workbench.xmodem.startSend"],
  [xmodemReceive, "workbench.xmodem.startReceive"],
  [ymodemSend, "workbench.ymodem.startSend"],
  [ymodemReceive, "workbench.ymodem.startReceive"],
]);

export function ModemTransferForm({
  props,
  task,
  label,
  onStart,
  disabled,
  summary,
  children,
}: {
  props: FileProtocolProps;
  task: ProtocolTask;
  label: string;
  onStart: () => void;
  disabled: boolean;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const action = task.operation?.actionId;
  const key = action ? modemActions.get(action) : undefined;
  const operationLabel = key ? props.t(key) : label;
  return (
    <div
      className="flex h-full min-h-0 flex-col gap-2"
      onKeyDownCapture={guardControlActivation}
    >
      <div className="grid min-h-0 flex-1 content-start gap-2 overflow-y-auto">
        {children}
      </div>
      {summary}
      {task.work.error && <p role="alert">{task.work.error}</p>}
      {task.operation && (
        <div className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium">{operationLabel}</span>
          <FileProtocolStatus task={task} props={props} />
        </div>
      )}
      <div className="workbench-tool-footer">
        {props.destination && (
          <p className="min-w-0 flex-1 text-sm font-medium text-balance break-keep wrap-anywhere">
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
          <Button type="button" onClick={onStart} disabled={disabled}>
            {label}
          </Button>
        )}
      </div>
    </div>
  );
}

export function FileProtocolStatus({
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

export function FileProtocolCancel({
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
