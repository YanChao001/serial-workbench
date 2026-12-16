import { useEffect, useId, useRef, useState } from "react";
import type { Target } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useHost } from "@/providers/host-context";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { FirmwareSymbols } from "../workbench/firmware-symbols";
import { readAnalysisReport } from "./analysis-report";
import {
  espTraceAction,
  espTracePackage,
  checkedFrames,
} from "./esp-trace-report";

type Props = { target: Target; archiveSha256: string };
export default function EspTrace(props: Props) {
  const { state } = useHost();
  return state.catalog.some(
    (a) => a.actionId === espTraceAction && a.targetKinds.includes("host"),
  ) ? (
    <TraceForm {...props} />
  ) : null;
}

function TraceForm({ target, archiveSha256 }: Props) {
  const { t } = useI18n();
  const host = useHost();
  const id = useId();
  const pending = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [digest, setDigest] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<"invalid" | "failed" | "saveFailed">();
  const [frames, setFrames] = useState<ReturnType<typeof checkedFrames>>();
  const [saved, setSaved] = useState(false);
  const elfSha256 = digest.trim().toLowerCase();
  const trace = text.trim();
  const record =
    frames && [elfSha256, ...frames.map(({ pc }) => pc), ""].join("\n");
  function reset() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false);
    setSaved(false);
    setError(undefined);
    setFrames(undefined);
  }
  useEffect(() => () => pending.current?.abort(), []);
  useUnsavedWork({
    id,
    label: t("espTrace.title"),
    dirty: !saved && !!(digest || text),
    discard: () => {
      reset();
      setText("");
      setDigest("");
    },
  });
  async function submit(save: boolean) {
    if (pending.current) return;
    setError(undefined);
    if (!save) {
      setFrames(undefined);
      setSaved(false);
    }
    if (
      !/^[0-9a-f]{64}$/.test(elfSha256) ||
      !trace.startsWith("Backtrace:") ||
      /[\r\n]/.test(trace) ||
      trace.length > 8192
    ) {
      setError("invalid");
      return;
    }
    const owner = new AbortController();
    pending.current = owner;
    setBusy(true);
    try {
      if (save && record) {
        const file = await saveTextExport("esp-backtrace.txt", record);
        if (file && !owner.signal.aborted) setSaved(true);
      } else {
        const report = await readAnalysisReport(
          host,
          target,
          archiveSha256,
          espTraceAction,
          { elfSha256, trace },
          owner.signal,
          espTracePackage,
        );
        if (owner.signal.aborted) return;
        const result = checkedFrames(report, elfSha256, trace);
        if (result) setFrames(result);
        else setError("invalid");
      }
    } catch {
      if (!owner.signal.aborted) setError(save ? "saveFailed" : "failed");
    } finally {
      if (pending.current === owner) {
        pending.current = null;
        setBusy(false);
      }
    }
  }
  return (
    <section className="grid min-w-0 gap-2 text-sm" aria-labelledby={id}>
      <h3 id={id} className="font-medium">
        {t("espTrace.title")}
      </h3>
      <p className="text-xs text-muted-foreground">{t("espTrace.help")}</p>
      <label className="grid min-w-0 gap-1">
        {t("espTrace.digest")}
        <Textarea
          rows={2}
          className="min-h-0 font-mono wrap-anywhere"
          value={digest}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            reset();
            setDigest(e.target.value);
          }}
        />
      </label>
      <label className="grid min-w-0 gap-1">
        {t("espTrace.trace")}
        <Textarea
          className="font-mono"
          rows={3}
          value={text}
          spellCheck={false}
          placeholder="Backtrace: 0x400e14ed:0x3ffb5030"
          onChange={(e) => {
            reset();
            setText(e.target.value);
          }}
        />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy || !trace || !elfSha256}
          onClick={() => void submit(false)}
        >
          {t("espTrace.convert")}
        </Button>
        {frames && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void submit(true)}
          >
            {t("espTrace.save")}
          </Button>
        )}
      </div>
      {error && (
        <div role="alert" className="text-destructive">
          {t(`espTrace.${error}`)}
        </div>
      )}
      {saved && <p role="status">{t("espTrace.saved")}</p>}
      {frames && (
        <div className="max-h-64 overflow-auto">
          <table
            aria-label={t("espTrace.trace")}
            className="w-full text-start font-mono text-xs"
          >
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">PC</th>
                <th scope="col">SP</th>
              </tr>
            </thead>
            <tbody>
              {frames.map(({ pc, sp }, index) => (
                <tr key={index} className="border-t text-center">
                  <td>{index + 1}</td>
                  <td>{pc}</td>
                  <td>{sp}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {record && <FirmwareSymbols key={record} record={record} />}
    </section>
  );
}
