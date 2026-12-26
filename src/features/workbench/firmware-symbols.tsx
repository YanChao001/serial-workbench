import { useEffect, useRef, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";

import { useI18n } from "@/providers/i18n";
import type { DecodeResult } from "@serial-workbench/plugin-sdk/firmware-symbols";

function FileChoice({
  label,
  file,
  accept,
  onSelect,
}: {
  label: string;
  file?: File;
  accept: string;
  onSelect: (file: File) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="grid min-w-0 grid-cols-[7rem_minmax(0,1fr)] items-center gap-2">
      <input
        ref={input}
        hidden
        type="file"
        aria-label={label}
        accept={accept}
        onChange={(event) => {
          const selected = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (selected) onSelect(selected);
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        aria-description={file?.name}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      <span
        className="truncate font-mono text-xs select-text"
        title={file?.name}
      >
        {file?.name}
      </span>
    </div>
  );
}

function SourceLocation({ file, line }: { file: string; line: number }) {
  const split = Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1;
  return (
    <>
      <span className="text-muted-foreground">{file.slice(0, split)}</span>
      <span className="inline-block max-w-full font-medium">
        {file.slice(split)}:{line}
      </span>
    </>
  );
}

type FirmwareSymbolsProps =
  | { record: string; draft?: never; onDraftChange?: never }
  | { record?: never; draft: string; onDraftChange: (value: string) => void };

export function FirmwareSymbols({
  record,
  draft,
  onDraftChange,
}: FirmwareSymbolsProps) {
  const { t } = useI18n();
  const [image, setImage] = useState<File>();
  const [file, setFile] = useState<File>();
  const [paste, setPaste] = useState(!!draft);
  const text = record ?? (paste ? draft : undefined);
  const hasRecord = text === undefined ? !!file : text.trim().length > 0;
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DecodeResult>();
  const active = useRef<Worker | null>(null);
  const action = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const region = feedback.current;
    if (!result || !region || document.activeElement !== action.current) return;
    const first = region.querySelector("tbody tr") ?? region;
    first.scrollIntoView({ block: "nearest" });
  }, [result]);
  useEffect(
    () => () => {
      active.current?.terminate();
      active.current = null;
    },
    [],
  );
  function reset() {
    active.current?.terminate();
    active.current = null;
    setBusy(false);
    setResult(undefined);
  }
  function run() {
    if (!image || !hasRecord || active.current) return;
    setResult(undefined);
    setBusy(true);
    try {
      const report =
        text === undefined
          ? file
          : new File([text], "crash.txt", { type: "text/plain" });
      const worker = new Worker(
        new URL("./firmware-symbols.worker.ts", import.meta.url),
        { type: "module" },
      );
      active.current = worker;
      const finish = (reply: DecodeResult) => {
        if (active.current !== worker) return;
        reset();
        setResult(reply);
      };
      worker.onmessage = ({ data }: MessageEvent<DecodeResult>) => finish(data);
      worker.onerror = worker.onmessageerror = () => finish({ error: "read" });
      worker.postMessage({ image, report });
    } catch {
      reset();
      setResult({ error: "read" });
    }
  }
  const unknown = t("symbols.unknown");
  return (
    <div
      className="grid min-w-0 gap-2 text-sm wrap-anywhere"
      data-firmware-symbols=""
      onKeyDownCapture={guardControlActivation}
    >
      <p className="text-xs text-muted-foreground">
        {t(record !== undefined ? "symbols.inlineHelp" : "symbols.help")}
      </p>
      <FileChoice
        label={t("symbols.elf")}
        file={image}
        accept=".elf,.axf"
        onSelect={(file) => {
          reset();
          setImage(file);
        }}
      />
      {record === undefined &&
        (paste ? (
          <Textarea
            aria-label={t("symbols.text")}
            placeholder={t("symbols.text")}
            className="w-full min-w-0 font-mono text-xs"
            rows={4}
            spellCheck={false}
            autoCapitalize="off"
            value={draft}
            onChange={(event) => {
              reset();
              onDraftChange(event.currentTarget.value);
            }}
          />
        ) : (
          <FileChoice
            label={t("symbols.record")}
            file={file}
            accept=".txt,.log,text/plain"
            onSelect={(selected) => {
              reset();
              setFile(selected);
            }}
          />
        ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          ref={action}
          disabled={!image || !hasRecord}
          onClick={busy ? reset : run}
        >
          {busy ? t("common.cancel") : t("symbols.decode")}
        </Button>
        {record === undefined && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              reset();
              setPaste(!paste);
            }}
          >
            {t(paste ? "symbols.useFile" : "symbols.paste")}
          </Button>
        )}
      </div>
      <div
        ref={feedback}
        className="grid min-w-0 gap-1 select-text empty:hidden"
      >
        {result &&
          ("error" in result ? (
            <div role="alert" className="grid min-w-0 gap-1 text-destructive">
              {t(`symbols.${result.error}`)}
              {result.error === "mismatch" && (
                <div className="font-mono text-xs text-foreground">
                  {t("symbols.expected")} {result.expected}
                  <br />
                  ELF SHA-256 {result.actual}
                </div>
              )}
            </div>
          ) : (
            <>
              <p role="status">
                {result.version} ·{" "}
                {t("symbols.count", { count: result.rows.length })}
              </p>
              <code className="block min-w-0 text-xs">
                ELF SHA-256 {result.actual}
              </code>
              {result.lines !== "ok" && <p>{t(`symbols.${result.lines}`)}</p>}
              <table
                aria-label={t("symbols.decode")}
                className="w-full table-fixed text-start text-xs"
              >
                <colgroup>
                  <col className="w-[5.5rem]" />
                  <col className="w-[35%]" />
                  <col />
                </colgroup>
                <thead>
                  <tr>
                    {(["address", "function", "location"] as const).map(
                      (key) => (
                        <th className="py-1 text-start" scope="col" key={key}>
                          {t(`symbols.${key}`)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody className="font-mono">
                  {result.rows.map(({ address, symbol, source }, index) => (
                    <tr key={index} className="border-t align-top">
                      <td className="py-1 pe-1">{address}</td>
                      <td className="py-1 pe-2">
                        {symbol
                          ? symbol.name + " +0x" + symbol.offset.toString(16)
                          : unknown}
                      </td>
                      <td className="py-1">
                        {source ? (
                          <SourceLocation
                            file={source.file}
                            line={source.line}
                          />
                        ) : (
                          unknown
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ))}
      </div>
    </div>
  );
}
