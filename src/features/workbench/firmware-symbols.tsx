import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

import { useI18n } from "@/providers/i18n";
import type { DecodeResult } from "../../../packages/plugin-sdk/examples/reference-symbols/decode";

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
    <div className="flex min-w-0 items-center gap-2">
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
        size="sm"
        variant="outline"
        aria-description={file?.name}
        onClick={() => input.current?.click()}
      >
        {label}
      </Button>
      <span className="truncate font-mono text-xs" title={file?.name}>
        {file?.name}
      </span>
    </div>
  );
}

export function FirmwareSymbols({ record }: { record?: string }) {
  const { t } = useI18n();
  const [image, setImage] = useState<File>();
  const [report, setReport] = useState<File | undefined>(() =>
    record
      ? new File([record], "crash.txt", { type: "text/plain" })
      : undefined,
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DecodeResult>();
  const active = useRef<Worker | null>(null);
  const action = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (result) action.current?.scrollIntoView({ block: "start" });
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
    if (!image || !report || active.current) return;
    setResult(undefined);
    setBusy(true);
    try {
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
    <div className="min-w-0 text-sm wrap-anywhere">
      <p>{t(record ? "symbols.inlineHelp" : "symbols.help")}</p>
      <FileChoice
        label={t("symbols.elf")}
        file={image}
        accept=".elf,.axf"
        onSelect={(file) => {
          reset();
          setImage(file);
        }}
      />
      {!record && (
        <FileChoice
          label={t("symbols.record")}
          file={report}
          accept=".txt,.log,text/plain"
          onSelect={(file) => {
            reset();
            setReport(file);
          }}
        />
      )}
      <Button
        size="sm"
        ref={action}
        disabled={!image || !report}
        onClick={busy ? reset : run}
      >
        {busy ? t("common.cancel") : t("symbols.decode")}
      </Button>
      {result &&
        ("error" in result ? (
          <div role="alert" className="text-destructive">
            {t(`symbols.${result.error}`)}
            {result.error === "mismatch" && (
              <div className="font-mono text-xs">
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
            <code className="text-xs">ELF SHA-256 {result.actual}</code>
            {result.lines !== "ok" && <p>{t(`symbols.${result.lines}`)}</p>}
            <table
              aria-label={t("symbols.decode")}
              className="w-full table-fixed text-start text-xs"
            >
              <thead>
                <tr>
                  {(["address", "function", "location"] as const).map((key) => (
                    <th className="py-1 text-start" scope="col" key={key}>
                      {t(`symbols.${key}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="font-mono">
                {result.rows.map(({ address, symbol, source }, index) => (
                  <tr key={index} className="border-t align-top">
                    <td className="py-1">{address}</td>
                    <td className="py-1 pe-2">
                      {symbol
                        ? symbol.name + " +0x" + symbol.offset.toString(16)
                        : unknown}
                    </td>
                    <td className="py-1">
                      {source ? source.file + ":" + source.line : unknown}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ))}
    </div>
  );
}
