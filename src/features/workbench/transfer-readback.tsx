import { useId, useState } from "react";
import type {
  Operation,
  TransferDigestAlgorithm,
  TransferReadbackParams,
} from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  kermitReceive,
  kermitSend,
  sameSession,
  useFileProtocolTask,
  verifyReadback,
  type FileProtocolProps,
} from "./file-protocol-actions";
import { formatByteSize } from "./metric-format";
import { FileProtocolCancel, FileProtocolStatus } from "./xmodem-transfer";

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
  return (
    <div className="grid min-w-0 gap-1">
      <span id={labelId}>{label}</span>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger aria-labelledby={labelId} className="w-full">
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
              {operation.operationId.slice(-8)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function TransferReadback(props: FileProtocolProps) {
  const { t, operations, target, disabled } = props;
  const algorithmId = useId();
  const task = useFileProtocolTask(props, "readback");
  const [sendId, setSendId] = useState("");
  const [readbackId, setReadbackId] = useState("");
  const [algorithm, setAlgorithm] = useState<TransferDigestAlgorithm>("sha256");
  const completed = operations.filter(
    (operation) =>
      sameSession(operation, target) && operation.state === "succeeded",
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
  const receipt =
    task.readback?.sendOperationId === sendId &&
    task.readback.readbackOperationId === readbackId &&
    task.readback.algorithm === algorithm
      ? task.readback
      : undefined;
  const action = t("workbench.readback.verify");

  function start() {
    if (!send || !returned || task.busy) return;
    const params = {
      sendOperationId: send.operationId,
      readbackOperationId: returned.operationId,
      algorithm,
    } satisfies TransferReadbackParams;
    task.start(verifyReadback, params);
  }

  return (
    <div className="workbench-file-protocol grid min-w-0 gap-3">
      {disabled && <p role="status">{t("workbench.readback.unavailable")}</p>}
      <div className="grid min-w-0 gap-2 sm:grid-cols-2">
        <OperationSelect
          label={t("workbench.readback.sent")}
          operations={sends}
          value={send?.operationId ?? ""}
          disabled={task.busy || !sends.length}
          onChange={(value) => {
            setSendId(value);
            setReadbackId("");
          }}
        />
        <OperationSelect
          label={t("workbench.readback.received")}
          operations={receivers}
          value={returned?.operationId ?? ""}
          disabled={task.busy || !receivers.length}
          onChange={setReadbackId}
        />
      </div>
      <div className="grid min-w-0 gap-1">
        <span id={algorithmId}>{t("workbench.readback.algorithm")}</span>
        <Select
          value={algorithm}
          disabled={task.busy}
          onValueChange={(value) => {
            if (value === "sha256" || value === "md5" || value === "crc32")
              setAlgorithm(value);
          }}
        >
          <SelectTrigger aria-labelledby={algorithmId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="sha256">SHA-256</SelectItem>
            <SelectItem value="md5">MD5</SelectItem>
            <SelectItem value="crc32">CRC-32</SelectItem>
          </SelectContent>
        </Select>
      </div>
      {!returned && (
        <p className="text-muted-foreground">{t("workbench.readback.hint")}</p>
      )}
      {task.work.error && <p role="alert">{task.work.error}</p>}
      {(!task.readback || receipt) && (
        <FileProtocolStatus task={task} props={props} />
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
      <div className="workbench-tool-footer">
        <Button
          type="button"
          onClick={start}
          disabled={task.busy || !send || !returned}
        >
          {action}
        </Button>
        <FileProtocolCancel task={task} props={props} label={action} />
      </div>
    </div>
  );
}
