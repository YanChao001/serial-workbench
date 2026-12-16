import { useEffect, useRef, useState } from "react";
import type { CaptureTailResult } from "@serial-workbench/contracts";
import { FileSearch } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { isRecord } from "@/lib/settings-model";
import { useI18n } from "@/providers/i18n";
import { WorkbenchIconButton } from "./workbench-icon-button";
import type { CaptureTailReader } from "./capture-tail-panel";
import { DiagnosisText, diagnosisFields, rawSample } from "./log-diagnoses";
import { sameJsonValue } from "./workspace-model";

type Props = {
  tail: CaptureTailResult;
  read: CaptureTailReader;
  label: string;
};

function sample(tail: CaptureTailResult, ordinal: string) {
  const row = tail.records.find(
    (item) => item.kind === "inline" && item.record.recordOrdinal === ordinal,
  );
  if (row?.kind !== "inline") return;
  const { entry } = row.record;
  if (tail.mode === "redacted") {
    if (entry.kind === "redacted" && entry.value.result.kind === "text")
      return entry.value.result.text;
  } else if (entry.kind === "event") return rawSample(entry.value);
}

export function matchCaptureDiagnosis(text: string, tail: CaptureTailResult) {
  if (text.length > 4096) return;
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    return;
  }
  if (
    !isRecord(input) ||
    Object.keys(input).length !== 6 ||
    typeof input.recordOrdinal !== "string" ||
    !sameJsonValue(tail.captureRef, input.captureRef) ||
    input.mode !== (tail.mode ?? "raw") ||
    input.sourceFingerprint !== tail.sourceFingerprint
  )
    return;
  const diagnosis = diagnosisFields({ cause: input.cause, steps: input.steps });
  const evidence = sample(tail, input.recordOrdinal);
  if (diagnosis && evidence)
    return { diagnosis, evidence, ordinal: input.recordOrdinal };
}

export function CaptureDiagnosis({ label, ...props }: Props) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <WorkbenchIconButton label={label}>
          <FileSearch aria-hidden="true" />
        </WorkbenchIconButton>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DiagnosisForm label={label} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function DiagnosisForm({ tail, read, label }: Props) {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<
    "diagnosisMismatch" | "diagnosisReadError"
  >();
  const [verified, setVerified] =
    useState<ReturnType<typeof matchCaptureDiagnosis>>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function verify() {
    setIssue(undefined);
    setVerified(undefined);
    const expected = matchCaptureDiagnosis(text, tail);
    if (!expected) {
      setIssue("diagnosisMismatch");
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    try {
      const latest = await read(tail.captureRef, controller.signal);
      if (controller.signal.aborted) return;
      const current = matchCaptureDiagnosis(text, latest);
      if (!current || current.evidence !== expected.evidence)
        setIssue("diagnosisMismatch");
      else setVerified(current);
    } catch {
      if (!controller.signal.aborted) setIssue("diagnosisReadError");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <>
      <DialogHeader>
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription>
          {t("workbench.diagnosisImportHint")}
        </DialogDescription>
      </DialogHeader>
      <label className="grid min-w-0 gap-1 text-sm">
        {t("workbench.diagnosisJson")}
        <Textarea
          className="max-h-40 font-mono"
          rows={4}
          value={text}
          readOnly={pending}
          onChange={(event) => {
            setText(event.target.value);
            setVerified(undefined);
            setIssue(undefined);
          }}
        />
      </label>
      <Button
        type="button"
        disabled={!text.trim() || pending}
        onClick={() => void verify()}
      >
        {t("workbench.diagnosisVerify")}
      </Button>
      {issue && (
        <p role="alert" className="text-sm text-destructive">
          {t(`workbench.${issue}`)}
        </p>
      )}
      {verified && (
        <section
          role="status"
          className="grid min-w-0 gap-2 text-sm wrap-anywhere"
        >
          <span>
            #{verified.ordinal} · <bdi>{tail.captureRef.id}</bdi> ·{" "}
            {tail.mode === "redacted" ? t("workbench.captureRedacted") : "RAW"}
          </span>
          {(!tail.sourceContinuous || !tail.containerComplete) && (
            <p>{t("workbench.diagnosisPartial")}</p>
          )}
          <pre className="max-h-36 overflow-auto rounded-md bg-muted p-2 whitespace-pre-wrap">
            {verified.evidence}
          </pre>
          <DiagnosisText diagnosis={verified.diagnosis} />
        </section>
      )}
    </>
  );
}
