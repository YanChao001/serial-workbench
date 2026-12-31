import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  KERMIT_FILE_NAME_MAX_BYTES,
  type Operation,
  type TransferDigestAlgorithm,
  type TransferReadbackParams,
  type TransferReadbackRetryParams,
} from "@serial-workbench/contracts";
import { matchesSessionOperation } from "@/lib/host-target";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { isYmodemFileName } from "../../../packages/plugin-sdk/examples/reference-file-protocol/ymodem.ts";
import {
  kermitReceive,
  kermitSend,
  useFileProtocolTask,
  verifyReadback,
  verifyReadbackRetry,
  type FileProtocolProps,
} from "./file-protocol-actions";
import { SingleTokenInput } from "./single-token-input";
import { formatByteSize } from "./metric-format";
import { FileProtocolForm } from "./file-protocol-controls";

function OperationSelect({
  label,
  operations,
  value,
  disabled,
  onChange,
}: {
  label: string;
  operations: readonly Operation[];
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const labelId = useId();
  const suffixes = new Set<string>();
  const duplicates = new Set<string>();
  for (const { operationId } of operations) {
    const suffix = operationId.slice(-8);
    if (suffixes.has(suffix)) duplicates.add(suffix);
    suffixes.add(suffix);
  }
  return (
    <div className="grid min-w-0 gap-1">
      <span id={labelId}>{label}</span>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger
          aria-labelledby={labelId}
          title={value || undefined}
          className="w-full"
        >
          <SelectValue placeholder="—" />
        </SelectTrigger>
        <SelectContent>
          {operations.map((operation) => (
            <SelectItem
              key={operation.operationId}
              value={operation.operationId}
              title={operation.operationId}
            >
              {operation.progress
                ? `${formatByteSize(operation.progress.completed)} · `
                : ""}
              {duplicates.has(operation.operationId.slice(-8))
                ? operation.operationId
                : operation.operationId.slice(-8)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function TransferReadback(
  props: FileProtocolProps & {
    retryAccess: "unsupported" | "restricted" | "allowed";
  },
) {
  const { t, operations, target, retryAccess, writeNotice } = props;
  const algorithmId = useId();
  const retryId = useId();
  const nameId = useId();
  const retryHintId = useId();
  const task = useFileProtocolTask(props, "readback");
  const [sendId, setSendId] = useState("");
  const [readbackId, setReadbackId] = useState("");
  const [algorithm, setAlgorithm] = useState<TransferDigestAlgorithm>("sha256");
  // undefined 表示只校验，空字符串表示已勾选、等待输入文件名。
  const [overwriteName, setOverwriteName] = useState<string>();
  const retryEnabled = overwriteName !== undefined;
  const completed = operations.filter(
    (operation) =>
      matchesSessionOperation(operation, target) &&
      operation.state === "succeeded",
  );
  const sends = completed.filter(({ actionId }) => actionId === kermitSend);
  const send = sends.find(({ operationId }) => operationId === sendId);
  const settled = send?.settledAt ?? send?.acceptedAt;
  const receivers = completed.filter(
    (operation) =>
      operation.actionId === kermitReceive &&
      settled !== undefined &&
      Date.parse(operation.acceptedAt) >= Date.parse(settled),
  );
  const returned = receivers.find(
    ({ operationId }) => operationId === readbackId,
  );
  // 只读会话仍能比对已完成的文件。写入恢复后需要重新确认覆盖。
  const showRetry = !!returned && retryAccess !== "unsupported";
  const canRetry = retryAccess === "allowed" && !task.busy;
  const retryNotice =
    !task.busy && returned && retryAccess === "restricted"
      ? (writeNotice ?? t("workbench.writeRestricted"))
      : undefined;
  if (retryEnabled && (!returned || !canRetry)) setOverwriteName(undefined);

  const algorithmControl = useRef<HTMLButtonElement>(null);
  const retryControl = useRef<HTMLButtonElement>(null);
  const retryFocused = useRef(false);
  const retryFocus = {
    onFocus() {
      retryFocused.current = true;
    },
    onBlur() {
      retryFocused.current = false;
    },
  };
  useLayoutEffect(() => {
    if (!retryFocused.current || retryEnabled) return;
    // 文件名移除后回到重传开关，能力或记录消失时回到仍可用的算法选择。
    if (!showRetry) retryFocused.current = false;
    (retryControl.current ?? algorithmControl.current)?.focus();
  }, [retryEnabled, showRetry]);

  const receipt =
    send &&
    returned &&
    task.readback?.sendOperationId === sendId &&
    task.readback.readbackOperationId === readbackId &&
    task.readback.algorithm === algorithm
      ? task.readback
      : undefined;
  const action = t(
    retryEnabled
      ? "workbench.readback.verifyRetry"
      : "workbench.readback.verify",
  );
  const retry = receipt ? task.retry : undefined;
  const validOverwriteName =
    retryEnabled &&
    overwriteName.length <= KERMIT_FILE_NAME_MAX_BYTES &&
    isYmodemFileName(overwriteName);
  const invalidName = !!overwriteName && !validOverwriteName;

  function start() {
    if (!send || !returned || task.busy) return;
    const comparison = {
      sendOperationId: send.operationId,
      readbackOperationId: returned.operationId,
      algorithm,
    } satisfies TransferReadbackParams;
    if (!retryEnabled) {
      task.start(verifyReadback, comparison);
    } else if (canRetry && validOverwriteName) {
      const params = {
        comparison,
        overwriteName,
      } satisfies TransferReadbackRetryParams;
      setOverwriteName(undefined);
      task.start(verifyReadbackRetry, params);
    }
  }

  return (
    <FileProtocolForm
      props={props}
      task={task}
      label={action}
      parameters={[sendId, readbackId, algorithm, overwriteName]}
      onStart={start}
      showStatus={!task.readback || !!receipt}
      disabled={
        task.busy || !send || !returned || (retryEnabled && !validOverwriteName)
      }
    >
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <OperationSelect
          label={t("workbench.readback.sent")}
          operations={sends}
          value={send?.operationId ?? ""}
          disabled={task.busy || !sends.length}
          onChange={(value) => {
            setSendId(value);
            setReadbackId("");
            setOverwriteName(undefined);
          }}
        />
        <OperationSelect
          label={t("workbench.readback.received")}
          operations={receivers}
          value={returned?.operationId ?? ""}
          disabled={task.busy || !receivers.length}
          onChange={(value) => {
            setReadbackId(value);
            setOverwriteName(undefined);
          }}
        />
      </div>
      <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-end gap-x-4 gap-y-2">
        <div className="grid min-w-0 gap-1">
          <span id={algorithmId}>{t("workbench.readback.algorithm")}</span>
          <Select
            value={algorithm}
            disabled={task.busy}
            onValueChange={(value) => {
              if (
                value !== algorithm &&
                (value === "sha256" || value === "md5" || value === "crc32")
              ) {
                setAlgorithm(value);
                setOverwriteName(undefined);
              }
            }}
          >
            <SelectTrigger ref={algorithmControl} aria-labelledby={algorithmId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="sha256">SHA-256</SelectItem>
              <SelectItem value="md5">MD5</SelectItem>
              <SelectItem value="crc32">CRC-32</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {showRetry && (
          <label htmlFor={retryId} className="flex min-h-8 items-center gap-2">
            <Checkbox
              ref={retryControl}
              id={retryId}
              checked={retryEnabled}
              disabled={task.busy}
              aria-disabled={retryNotice ? true : undefined}
              aria-describedby={retryNotice ? retryHintId : undefined}
              {...retryFocus}
              onCheckedChange={(checked) => {
                if (canRetry)
                  setOverwriteName(checked === true ? "" : undefined);
              }}
            />
            {t("workbench.readback.allowRetry")}
          </label>
        )}
        {retryNotice && (
          <p
            id={retryHintId}
            role="status"
            className="col-span-2 text-sm text-muted-foreground wrap-anywhere"
          >
            {t("workbench.readback.verifyOnly", { reason: retryNotice })}
          </p>
        )}
        {returned && retryEnabled && (
          <div className="col-span-2 grid min-w-0 gap-1">
            <label htmlFor={nameId}>
              {t("workbench.readback.overwriteName")}
            </label>
            <SingleTokenInput
              id={nameId}
              aria-describedby={retryHintId}
              aria-invalid={invalidName}
              className="max-w-sm"
              value={overwriteName}
              {...retryFocus}
              disabled={task.busy}
              onValueChange={setOverwriteName}
            />
            <p
              id={retryHintId}
              className={
                invalidName
                  ? "text-destructive wrap-anywhere"
                  : "text-muted-foreground wrap-anywhere"
              }
            >
              {invalidName
                ? t("workbench.kermit.invalidName", {
                    max: KERMIT_FILE_NAME_MAX_BYTES,
                  })
                : validOverwriteName
                  ? t("workbench.readback.retryTarget", { name: overwriteName })
                  : t("workbench.readback.retryHint")}
            </p>
          </div>
        )}
      </div>
      {!returned && (
        <p className="text-muted-foreground">{t("workbench.readback.hint")}</p>
      )}
      {receipt && (
        <dl className="grid min-w-0 gap-2">
          <div>
            <dt>
              {t("workbench.readback.originalDigest", {
                bytes: formatByteSize(receipt.original.bytes),
              })}
            </dt>
            <dd>
              <code className="break-all">{receipt.original.digest}</code>
            </dd>
          </div>
          <div>
            <dt>
              {t("workbench.readback.deviceDigest", {
                bytes: formatByteSize(receipt.readback.bytes),
              })}
            </dt>
            <dd>
              <code className="break-all">{receipt.readback.digest}</code>
            </dd>
          </div>
        </dl>
      )}
      {retry?.kind === "blocked" && (
        <p role="status">{t("workbench.readback.retryBlocked")}</p>
      )}
      {retry?.kind === "acknowledged" && (
        <p role="status">
          {t("workbench.readback.retryAcknowledged", {
            bytes: formatByteSize(retry.bytes),
          })}
        </p>
      )}
      {retry?.kind === "failed" && (
        <p role="alert">{props.operationText.failure(retry.errorCode)}</p>
      )}
    </FileProtocolForm>
  );
}
