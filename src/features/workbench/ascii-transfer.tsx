import { useId, useState } from "react";
import {
  ASCII_MAX_BYTES_PER_SECOND,
  ASCII_MAX_LINE_DELAY_MS,
  XMODEM_FILE_MAX_BYTES,
  type AsciiLineEnding,
  type AsciiSendParams,
} from "@serial-workbench/contracts";
import { useTransferSample } from "./use-transfer-sample";
import { WorkbenchFileField } from "./workbench-file-field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { SelectedFileResource } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import {
  asciiSend,
  type FileProtocolProps,
  useFileProtocolTask,
} from "./file-protocol-actions";
import { ModemTransferForm } from "./file-protocol-controls";

// 与内置发送器的首个读块一致，避免为大文件在界面重复读取全文。
const sampleLimit = 4096n;

export function AsciiTransfer(props: FileProtocolProps) {
  const { t, disabled } = props;
  const id = useId();
  const task = useFileProtocolTask(props, "ascii");
  const { busy } = task;
  const [file, setFile] = useState<SelectedFileResource>();
  const [lineEnding, setLineEnding] = useState<AsciiLineEnding>("preserve");
  const [rate, setRate] = useState("960");
  const [delay, setDelay] = useState("0");
  const bytesPerSecond = parseU64(rate);
  const interLineMs = parseU64(delay);
  const invalidRate =
    bytesPerSecond === undefined ||
    bytesPerSecond < 1n ||
    bytesPerSecond > BigInt(ASCII_MAX_BYTES_PER_SECOND);
  const invalidDelay =
    interLineMs === undefined || interLineMs > BigInt(ASCII_MAX_LINE_DELAY_MS);
  const fileSize = file && parseU64(file.length);
  const tooLarge =
    fileSize !== undefined && fileSize > BigInt(XMODEM_FILE_MAX_BYTES);
  const sampleLength =
    fileSize !== undefined && !tooLarge && !disabled
      ? fileSize < sampleLimit
        ? fileSize
        : sampleLimit
      : undefined;
  const sample = useTransferSample(file, 0n, sampleLength, props.host.readFile);
  const checking = !!sampleLength && sample === undefined;
  const invalidOffset = sample?.findIndex((byte) => byte > 0x7f) ?? -1;
  const cannotSend =
    busy ||
    !file ||
    invalidRate ||
    invalidDelay ||
    tooLarge ||
    checking ||
    invalidOffset >= 0;
  const label = t("workbench.ascii.startSend");
  const endings = {
    preserve: t("workbench.ascii.preserve"),
    lf: "LF",
    cr: "CR",
    crlf: "CRLF",
  } satisfies Record<AsciiLineEnding, string>;

  function start() {
    if (!file || cannotSend) return;
    const params = {
      sourceRef: file.reference,
      lineEnding,
      bytesPerSecond: String(bytesPerSecond),
      interLineMs: String(interLineMs),
    } satisfies AsciiSendParams;
    task.start(asciiSend, params);
  }

  return (
    <ModemTransferForm
      props={props}
      task={task}
      label={label}
      disabled={cannotSend}
      onStart={start}
    >
      {disabled && <p role="status">{t("workbench.ascii.unavailable")}</p>}
      <div className="workbench-form-fields">
        <WorkbenchFileField
          label={t("workbench.tools.source")}
          actionLabel={t("workbench.tools.selectSource")}
          filename={file?.name}
          ariaDisabled={busy}
          onChoose={(event) =>
            task.chooseFile("source", event.currentTarget, setFile)
          }
        />
        {tooLarge && <p role="status">{t("workbench.ascii.tooLarge")}</p>}
        <div className="workbench-form-row">
          <label htmlFor={id + "-ending"}>{t("workbench.lineEnding")}</label>
          <Select
            value={lineEnding}
            disabled={busy}
            onValueChange={(value) => {
              if (
                value === "preserve" ||
                value === "lf" ||
                value === "cr" ||
                value === "crlf"
              )
                setLineEnding(value);
            }}
          >
            <SelectTrigger id={id + "-ending"} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(endings).map(([value, text]) => (
                <SelectItem key={value} value={value}>
                  {text}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="workbench-form-row">
          <label htmlFor={id + "-rate"}>
            {t("workbench.tools.bytesPerSecond")}
          </label>
          <div className="grid min-w-0 gap-1">
            <Input
              id={id + "-rate"}
              inputMode="numeric"
              value={rate}
              disabled={busy}
              aria-invalid={invalidRate}
              aria-describedby={invalidRate ? id + "-rate-error" : undefined}
              onChange={(event) => setRate(event.target.value)}
            />
            {invalidRate && (
              <p id={id + "-rate-error"}>
                {t("workbench.ascii.invalidRate", {
                  max: ASCII_MAX_BYTES_PER_SECOND,
                })}
              </p>
            )}
          </div>
        </div>
        <div className="workbench-form-row">
          <label htmlFor={id + "-delay"}>
            {t("workbench.ascii.lineDelay")}
          </label>
          <div className="grid min-w-0 gap-1">
            <Input
              id={id + "-delay"}
              inputMode="numeric"
              value={delay}
              disabled={busy}
              aria-invalid={invalidDelay}
              aria-describedby={invalidDelay ? id + "-delay-error" : undefined}
              onChange={(event) => setDelay(event.target.value)}
            />
            {invalidDelay && (
              <p id={id + "-delay-error"}>
                {t("workbench.ascii.invalidDelay", {
                  max: ASCII_MAX_LINE_DELAY_MS,
                })}
              </p>
            )}
          </div>
        </div>
      </div>
      {file && !tooLarge && !disabled && (
        <div className="grid gap-1 text-sm tabular-nums">
          <p>{t("workbench.ascii.sourceSize", { bytes: file.length })}</p>
          {invalidOffset >= 0 ? (
            <p role="alert" className="text-destructive">
              {t("workbench.ascii.badSample", { offset: invalidOffset })}
            </p>
          ) : checking ? (
            <p role="status">
              {t("workbench.tools.browserFile.samplePending")}
            </p>
          ) : sample === null || fileSize === undefined ? (
            <p role="status">{t("workbench.ascii.unchecked")}</p>
          ) : fileSize > sampleLimit ? (
            <p>
              {t("workbench.ascii.partial", { bytes: String(sampleLimit) })}
            </p>
          ) : null}
        </div>
      )}
      <p className="text-muted-foreground">{t("workbench.ascii.hint")}</p>
    </ModemTransferForm>
  );
}
