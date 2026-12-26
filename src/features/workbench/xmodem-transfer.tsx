import { SingleTokenInput } from "./single-token-input";
import { useId, useState, type ReactNode } from "react";
import { XMODEM_FILE_MAX_BYTES } from "@serial-workbench/contracts";
import { WorkbenchFileField } from "./workbench-file-field";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { Translate } from "@/i18n/translate";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import {
  type FileProtocolProps,
  useFileProtocolTask,
  xmodemReceive,
  xmodemSend,
} from "./file-protocol-actions";
import {
  FileProtocolBlockSize,
  FileProtocolForm,
  FileProtocolDirection,
  type ProtocolDirection,
  type ProtocolBlockBytes,
} from "./file-protocol-controls";

// 活动定位不会主动聚焦页签，只滚动标签栏，保留正文和对话框焦点。
function revealTransferMode(list: HTMLDivElement | null) {
  if (!list) return;
  const reveal = () => {
    const tab = list.querySelector<HTMLElement>(
      '[role="tab"][aria-selected="true"]',
    );
    if (!tab || !list.clientWidth) return;
    const left = tab.offsetLeft;
    const right = left + tab.offsetWidth;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth)
      list.scrollLeft = right - list.clientWidth;
  };
  reveal();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(reveal);
  observer.observe(list);
  for (const tab of list.children) observer.observe(tab);
  return () => observer.disconnect();
}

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
      <TabsList
        ref={revealTransferMode}
        className="[&>button]:px-1"
        overflow="scroll"
        aria-label={t("workbench.xmodem.modes")}
      >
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
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {protocol}
        </TabsContent>
      )}
      {batch && (
        <TabsContent
          value="ymodem"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {batch}
        </TabsContent>
      )}
      {resumable && (
        <TabsContent
          value="zmodem"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {resumable}
        </TabsContent>
      )}
      {readback && (
        <TabsContent
          value="readback"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {readback}
        </TabsContent>
      )}
      {kermit && (
        <TabsContent
          value="kermit"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
        >
          {kermit}
        </TabsContent>
      )}
      {textFile && (
        <TabsContent
          value="ascii"
          forceMount
          className="min-h-0 data-[state=inactive]:hidden"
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
  const [direction, setDirection] = useState<ProtocolDirection>("send");
  const [blockBytes, setBlockBytes] = useState<ProtocolBlockBytes>("1024");
  const [expected, setExpected] = useState("");
  const [file, setFile] = useState<SelectedFileResource>();
  const task = useFileProtocolTask(props, "xmodem");
  const { busy } = task;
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
    <FileProtocolForm
      props={props}
      task={task}
      label={startLabel}
      onStart={start}
      disabled={busy || !file || !!invalidLength || !!tooLarge}
    >
      {disabled && <p role="status">{t("workbench.xmodem.unavailable")}</p>}
      <FileProtocolDirection
        t={t}
        value={direction}
        disabled={busy}
        onChange={(value) => {
          setDirection(value);
          setFile(undefined);
        }}
      />
      <WorkbenchFileField
        label={t(
          sending ? "workbench.tools.source" : "workbench.xmodem.destination",
        )}
        actionLabel={t(
          sending
            ? "workbench.tools.selectSource"
            : "workbench.xmodem.pickDestination",
        )}
        filename={file?.name}
        ariaDisabled={busy}
        onChoose={(event) =>
          task.chooseFile(
            sending ? "source" : "protocolTarget",
            event.currentTarget,
            setFile,
          )
        }
      />
      {tooLarge && <p role="status">{t("workbench.xmodem.fileTooLarge")}</p>}
      {sending ? (
        <FileProtocolBlockSize
          t={t}
          value={blockBytes}
          disabled={busy}
          onChange={setBlockBytes}
        />
      ) : (
        <div className="workbench-form-row">
          <label htmlFor={id + "-length"}>
            {t("workbench.xmodem.expectedBytes")}
          </label>
          <div className="grid min-w-0 gap-1">
            <SingleTokenInput
              id={id + "-length"}
              inputMode="numeric"

              value={expected}
              disabled={busy}
              aria-invalid={invalidLength}
              aria-describedby={id + "-hint"}
              onValueChange={setExpected}
            />
            <p
              id={id + "-hint"}
              className={
                invalidLength ? "text-destructive wrap-anywhere" : undefined
              }
            >
              {invalidLength
                ? t("workbench.xmodem.invalidLength", {
                    max: XMODEM_FILE_MAX_BYTES,
                  })
                : t("workbench.xmodem.padding")}
            </p>
          </div>
        </div>
      )}
    </FileProtocolForm>
  );
}
