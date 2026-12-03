import { useId, useState, type ReactNode } from "react";
import { XMODEM_FILE_MAX_BYTES } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Translate } from "@/i18n/translate";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import {
  asciiSend,
  type FileProtocolProps,
  useFileProtocolTask,
  xmodemReceive,
  xmodemSend,
} from "./file-protocol-actions";
import { formatByteSize } from "./metric-format";
import { OperationActions } from "./operation-actions";

export function FileTransferModes({
  t,
  protocol,
  batch,
  resumable,
  kermit,
  readback,
  textFile,
  deviceFiles,
  firmware,
  initialMode = "raw",
  children,
}: {
  t: Translate;
  protocol?: ReactNode;
  batch?: ReactNode;
  resumable?: ReactNode;
  kermit?: ReactNode;
  readback?: ReactNode;
  textFile?: ReactNode;
  deviceFiles?: ReactNode;
  firmware?: ReactNode;
  initialMode?: "raw" | "deviceFiles" | "firmware";
  children: ReactNode;
}) {
  if (
    !protocol &&
    !batch &&
    !resumable &&
    !kermit &&
    !readback &&
    !textFile &&
    !deviceFiles &&
    !firmware
  )
    return children;
  return (
    <Tabs
      className="h-full"
      defaultValue={
        (initialMode === "deviceFiles" && deviceFiles) ||
        (initialMode === "firmware" && firmware)
          ? initialMode
          : "raw"
      }
    >
      <TabsList aria-label={t("workbench.tools.transferOptions")}>
        <TabsTrigger value="raw">{t("workbench.xmodem.raw")}</TabsTrigger>
        {protocol && <TabsTrigger value="xmodem">XMODEM</TabsTrigger>}
        {batch && <TabsTrigger value="ymodem">YMODEM</TabsTrigger>}
        {resumable && <TabsTrigger value="zmodem">ZMODEM</TabsTrigger>}
        {readback && (
          <TabsTrigger value="readback">
            {t("workbench.readback.tab")}
          </TabsTrigger>
        )}
        {kermit && <TabsTrigger value="kermit">Kermit</TabsTrigger>}
        {textFile && <TabsTrigger value="ascii">ASCII</TabsTrigger>}
        {deviceFiles && (
          <TabsTrigger value="deviceFiles">
            {t("workbench.deviceFiles.tab")}
          </TabsTrigger>
        )}
        {firmware && (
          <TabsTrigger value="firmware">
            {t("workbench.firmware.tab")}
          </TabsTrigger>
        )}
      </TabsList>
      <TabsContent
        value="raw"
        forceMount
        className="min-h-0 data-[state=inactive]:hidden"
      >
        {children}
      </TabsContent>
      {protocol && (
        <TabsContent
          value="xmodem"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {protocol}
        </TabsContent>
      )}
      {batch && (
        <TabsContent
          value="ymodem"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {batch}
        </TabsContent>
      )}
      {resumable && (
        <TabsContent
          value="zmodem"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {resumable}
        </TabsContent>
      )}
      {readback && (
        <TabsContent
          value="readback"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {readback}
        </TabsContent>
      )}
      {kermit && (
        <TabsContent
          value="kermit"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {kermit}
        </TabsContent>
      )}
      {textFile && (
        <TabsContent
          value="ascii"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {textFile}
        </TabsContent>
      )}
      {firmware && <TabsContent value="firmware">{firmware}</TabsContent>}
      {deviceFiles && (
        <TabsContent
          value="deviceFiles"
          forceMount
          className="data-[state=inactive]:hidden"
        >
          {deviceFiles}
        </TabsContent>
      )}
    </Tabs>
  );
}

export function XmodemTransfer(props: FileProtocolProps) {
  const { t, target, disabled } = props;
  const id = useId();
  const [direction, setDirection] = useState<"send" | "receive">("send");
  const [blockBytes, setBlockBytes] = useState<"128" | "1024">("1024");
  const [expected, setExpected] = useState("");
  const [file, setFile] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, "xmodem");
  const { busy, work } = task;
  const sending = direction === "send";
  const maxBytes = BigInt(XMODEM_FILE_MAX_BYTES);
  const length = parseU64(expected);
  const invalidLength =
    !sending && expected !== "" && (length === undefined || length > maxBytes);
  const tooLarge =
    sending && file && (parseU64(file.length) ?? maxBytes + 1n) > maxBytes;
  const startLabel = t(
    sending ? "workbench.xmodem.startSend" : "workbench.xmodem.startReceive",
  );

  function start() {
    if (!target || !file || busy || invalidLength || tooLarge) return;
    task.start(
      sending ? xmodemSend : xmodemReceive,
      sending
        ? { sourceRef: file.reference, blockBytes }
        : {
            targetRef: file.reference,
            maximumBytes: String(XMODEM_FILE_MAX_BYTES),
            ...(length === undefined ? {} : { expectedBytes: String(length) }),
          },
    );
  }

  return (
    <div className="grid min-w-0 gap-3">
      {disabled && <p role="status">{t("workbench.xmodem.unavailable")}</p>}
      <div className="grid gap-1">
        <span id={id + "-direction"}>{t("workbench.xmodem.direction")}</span>
        <ToggleGroup
          type="single"
          aria-labelledby={id + "-direction"}
          value={direction}
          disabled={busy}
          onValueChange={(value) => {
            if (value === "send" || value === "receive") {
              setDirection(value);
              setFile(undefined);
            }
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
      <div className="grid gap-1">
        <span>
          {t(
            sending ? "workbench.tools.source" : "workbench.xmodem.destination",
          )}
        </span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {file && (
            <span className="min-w-0 break-all" title={file.name}>
              {file.name}
            </span>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={(event) =>
              task.chooseFile(
                sending ? "source" : "protocolTarget",
                event.currentTarget,
                setFile,
              )
            }
            className="aria-disabled:opacity-50"
            aria-disabled={busy}
          >
            {t(
              sending
                ? "workbench.tools.selectSource"
                : "workbench.xmodem.pickDestination",
            )}
          </Button>
        </div>
        {tooLarge && <p role="status">{t("workbench.xmodem.fileTooLarge")}</p>}
      </div>
      {sending ? (
        <div className="grid gap-1">
          <span id={id + "-block"}>{t("workbench.xmodem.blockBytes")}</span>
          <ToggleGroup
            type="single"
            aria-labelledby={id + "-block"}
            value={blockBytes}
            disabled={busy}
            onValueChange={(value) => {
              if (value === "128" || value === "1024") setBlockBytes(value);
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
      ) : (
        <div className="grid gap-1">
          <label htmlFor={id + "-length"}>
            {t("workbench.xmodem.expectedBytes")}
          </label>
          <Input
            id={id + "-length"}
            inputMode="numeric"
            maxLength={8}
            value={expected}
            disabled={busy}
            aria-invalid={invalidLength}
            aria-describedby={id + "-hint"}
            onChange={(event) => setExpected(event.target.value)}
          />
          <p id={id + "-hint"}>
            {t(
              invalidLength
                ? "workbench.xmodem.invalidLength"
                : "workbench.xmodem.padding",
            )}
          </p>
        </div>
      )}
      {work.error && <p role="alert">{work.error}</p>}
      <FileProtocolStatus task={task} props={props} />
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          onClick={start}
          disabled={busy || !file || invalidLength || tooLarge}
        >
          {startLabel}
        </Button>
        <FileProtocolCancel task={task} props={props} label={startLabel} />
      </div>
    </div>
  );
}

type ProtocolTask = ReturnType<typeof useFileProtocolTask>;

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
