import { useEffect, useId, useRef, useState } from "react";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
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
import { trackOverflowTabStop } from "@/lib/overflow-tab-stop";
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

const inputLimit = 4096;

function matchCaptureDiagnosis(input: unknown, tail: CaptureTailResult) {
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
        <WorkbenchIconButton label={label} onKeyDown={guardActionEnter}>
          <FileSearch aria-hidden="true" />
        </WorkbenchIconButton>
      </DialogTrigger>
      <DialogContent
        onKeyDownCapture={guardControlActivation}
        className="grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] overflow-hidden sm:max-w-xl"
      >
        <DiagnosisForm label={label} {...props} />
      </DialogContent>
    </Dialog>
  );
}

function DiagnosisForm({ tail, read, label }: Props) {
  const { t } = useI18n();
  const inputId = useId();
  const issueId = useId();
  const [text, setText] = useState("");
  const tooLong = text.length > inputLimit;
  const disabled = tooLong || !text.trim();
  const { id, hostId, revision } = tail.captureRef;
  const [pending, setPending] = useState(false);
  const [issue, setIssue] = useState<
    | "diagnosisInvalidJson"
    | "diagnosisMismatch"
    | "diagnosisReadError"
    | "diagnosisChanged"
  >();
  const message = tooLong
    ? t("workbench.diagnosisTooLong", { max: inputLimit })
    : issue
      ? t(`workbench.${issue}`)
      : undefined;
  const invalid =
    tooLong ||
    issue === "diagnosisMismatch" ||
    issue === "diagnosisInvalidJson";
  const [verified, setVerified] =
    useState<ReturnType<typeof matchCaptureDiagnosis>>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function verify() {
    if (pending || disabled) return;
    setIssue(undefined);
    setVerified(undefined);
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      setIssue("diagnosisInvalidJson");
      return;
    }
    const expected = matchCaptureDiagnosis(input, tail);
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
      const current = matchCaptureDiagnosis(input, latest);
      if (!current || current.evidence !== expected.evidence)
        setIssue("diagnosisChanged");
      else setVerified(current);
    } catch {
      if (!controller.signal.aborted) setIssue("diagnosisReadError");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }
  return (
    <>
      <DialogHeader
        className="max-h-[32dvh] overflow-y-auto"
        ref={trackOverflowTabStop}
      >
        <DialogTitle>{label}</DialogTitle>
        <DialogDescription className="text-xs">
          {t("workbench.diagnosisImportHint")}
        </DialogDescription>
      </DialogHeader>
      <div
        ref={trackOverflowTabStop}
        className="app-scroll-dialog-body px-0.5 py-0.5"
      >
        <div className="grid min-w-0 gap-2">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs wrap-anywhere">
            <span className="font-medium">
              {tail.mode === "redacted"
                ? t("workbench.captureRedacted")
                : "RAW"}
            </span>
            {revision && (
              <span>{t("lanRecording.version", { version: revision })}</span>
            )}
            <span className="min-w-0 text-muted-foreground">
              <bdi>{hostId}</bdi> · <bdi>{id}</bdi>
            </span>
          </div>
          <div className="grid min-w-0 gap-1">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <label htmlFor={inputId}>{t("workbench.diagnosisJson")}</label>
              <span
                aria-hidden="true"
                className="text-xs tabular-nums text-muted-foreground"
              >
                {text.length} / {inputLimit}
              </span>
            </div>
            <Textarea
              id={inputId}
              spellCheck={false}
              className="max-h-40 font-mono"
              rows={4}
              value={text}
              readOnly={pending}
              aria-invalid={invalid || undefined}
              aria-describedby={invalid ? issueId : undefined}
              onChange={(event) => {
                setText(event.target.value);
                setVerified(undefined);
                setIssue(undefined);
              }}
            />
          </div>
          {message && (
            <p id={issueId} role="alert" className="text-sm text-destructive">
              {message}
            </p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span
              role="status"
              className="me-auto text-xs text-muted-foreground empty:hidden"
            >
              {pending ? t("workbench.captureLoading") : null}
            </span>
            <Button
              type="button"
              disabled={disabled}
              aria-disabled={pending || undefined}
              aria-busy={pending}
              aria-describedby={message && !invalid ? issueId : undefined}
              className="aria-busy:cursor-wait aria-busy:opacity-100"
              onClick={() => void verify()}
            >
              {t("workbench.diagnosisVerify")}
            </Button>
          </div>
          {verified && (
            <section
              role="status"
              className="grid min-w-0 gap-2 border-t pt-2 text-sm wrap-anywhere"
            >
              <span className="font-medium">
                {t("workbench.captureProvenance.record")} #{verified.ordinal}
              </span>
              {(!tail.sourceContinuous || !tail.containerComplete) && (
                <p>{t("workbench.diagnosisPartial")}</p>
              )}
              <pre
                ref={trackOverflowTabStop}
                className="max-h-36 overflow-auto rounded-md bg-muted p-2 whitespace-pre-wrap"
              >
                {verified.evidence}
              </pre>
              <DiagnosisText diagnosis={verified.diagnosis} />
            </section>
          )}
        </div>
      </div>
    </>
  );
}
