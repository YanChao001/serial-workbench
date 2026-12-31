import { useId, useRef, useState, type FormEvent } from "react";
import { LocateFixed } from "lucide-react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { SingleTokenInput } from "./single-token-input";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { isRecord } from "@/lib/settings-model";
import { useI18n } from "@/providers/i18n";
import type { Translate } from "@/i18n/translate";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import {
  inspectFraming,
  type FramingFinding,
  type FramingInspection,
} from "./framing-anomalies-model";
import type { ChartSourceReveal } from "./stream-chart-selection";
import { timingMilliseconds } from "./modbus-timeline-model";

function describe(finding: FramingFinding, t: Translate) {
  switch (finding.kind) {
    case "length":
      return t("workbench.anomalies.length", {
        length: finding.length,
        expected: finding.expected,
      });
    case "checksum":
      return t("workbench.anomalies.checksum", {
        field: finding.field,
        actual: finding.actual,
        expected: finding.expected,
      });
    case "decode":
      return t("workbench.anomalies.decode", { path: finding.path });
    case "duplicate":
      return finding.sequence === undefined
        ? t("workbench.anomalies.duplicateBytes")
        : t("workbench.anomalies.duplicateSequence", {
            sequence: finding.sequence,
          });
    case "missing":
      return t("workbench.anomalies.missing", {
        expected: finding.expected,
        actual: finding.actual,
        count: finding.count,
      });
    case "sequence_jump":
      return t("workbench.anomalies.sequenceJump", {
        expected: finding.expected,
        actual: finding.actual,
      });
    case "timeout":
      return t(
        finding.tail
          ? "workbench.anomalies.tailTimeout"
          : "workbench.anomalies.timeout",
        {
          elapsed: timingMilliseconds(finding.elapsedNs),
          clock: finding.clock,
          event: String(finding.lastEvent),
        },
      );
  }
}

// 32 个字节，每字节两位 HEX，字节之间留一个空格。
const previewLength = 32 * 3 - 1;

type Result = {
  source: FramingInspection;
  definition: string;
  format: FieldDefinitionFormat;
  report?: ReturnType<typeof inspectFraming>;
  error?: string;
};

function boundedInteger(input: string, min: number, max: number) {
  if (!/^\d+$/.test(input)) return undefined;
  const value = Number(input);
  return value >= min && value <= max ? value : undefined;
}

export function FramingAnomaliesTool({
  inspection,
  definition,
  format,
  onRevealSource,
}: {
  onRevealSource?: ChartSourceReveal;
  inspection: FramingInspection;
  definition: string;
  format: FieldDefinitionFormat;
}) {
  const { t } = useI18n();
  const id = useId();
  const sequenceInput = useRef<HTMLInputElement>(null);
  const [sequenceField, setSequenceField] = useState("");
  const [missingLimit, setMissingLimit] = useState("16");
  const [timeout, setTimeoutMs] = useState("");
  const [repeatBytes, setRepeatBytes] = useState(false);
  const [result, setResult] = useState<Result>();
  function editRule(change: (value: string) => void) {
    return (value: string) => {
      change(value);
      setResult(undefined);
    };
  }
  const sequenceDraft = useSingleLinePreedit(
    sequenceField,
    editRule(setSequenceField),
  );
  const missingDraft = useSingleLinePreedit(
    missingLimit,
    editRule(setMissingLimit),
  );
  const timeoutDraft = useSingleLinePreedit(timeout, editRule(setTimeoutMs));
  const composing =
    sequenceDraft.composing || missingDraft.composing || timeoutDraft.composing;
  const protect = composing && keepComposition;
  const current =
    result?.source === inspection &&
    result.definition === definition &&
    result.format === format
      ? result
      : undefined;
  const timeoutMs = boundedInteger(timeout, 1, 60_000);
  const missing = boundedInteger(missingLimit, 0, 65_535);
  const field = sequenceField.trim();
  const sequenceIssue =
    field.length > 64
      ? t("workbench.anomalies.longSequence")
      : (field && !definition.trim()) || current?.error === "sequenceField"
        ? t("workbench.anomalies.invalidSequence")
        : undefined;
  const missingIssue =
    field && missing === undefined
      ? t("workbench.integerRange", { min: 0, max: 65535 })
      : undefined;
  const timeoutIssue =
    timeout && timeoutMs === undefined
      ? t("workbench.integerRange", { min: 1, max: 60000 })
      : undefined;
  const valid = !sequenceIssue && !missingIssue && !timeoutIssue;
  const enabled = Boolean(definition.trim() || timeout || repeatBytes);

  function ruleInput(
    name: "sequence" | "missingLimit" | "timeoutLimit",
    draft: ReturnType<typeof useSingleLinePreedit>,
    issue?: string,
  ) {
    const inputId = id + "-" + name;
    const sequence = name === "sequence";
    return (
      <div
        className={
          sequence
            ? "col-span-full row-span-3 grid min-w-0 grid-rows-subgrid gap-1 @2xl:col-span-1"
            : "row-span-3 grid min-w-0 grid-rows-subgrid gap-1"
        }
      >
        <label className="self-end" htmlFor={inputId}>
          {t(`workbench.anomalies.${name}`)}
        </label>
        <SingleTokenInput
          {...draft.input}
          ref={sequence ? sequenceInput : undefined}
          id={inputId}
          className="font-mono"
          inputMode={sequence ? "text" : "numeric"}
          disabled={name === "missingLimit" && !field}
          aria-invalid={!!issue}
          aria-describedby={issue ? inputId + "-error" : undefined}
          onKeyDown={guardActionEnter}
        />
        {issue && (
          <p
            role="alert"
            className="text-xs text-destructive wrap-anywhere"
            id={inputId + "-error"}
          >
            {issue}
          </p>
        )}
      </div>
    );
  }

  function run(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing || !valid || !enabled) return;
    const snapshot = { source: inspection, definition, format };
    try {
      const compiled = definition.trim()
        ? compileProtocolFieldDocument(definition, format)
        : undefined;
      if (field) {
        const document = compiled?.definition;
        const fields: readonly unknown[] =
          isRecord(document) && Array.isArray(document.fields)
            ? document.fields
            : [];
        if (
          !fields.some(
            (entry) =>
              isRecord(entry) &&
              entry.id === field &&
              (entry.kind === "integer" || entry.kind === "bits"),
          )
        ) {
          setResult({ ...snapshot, error: "sequenceField" });
          sequenceInput.current?.focus();
          return;
        }
      }
      const report = inspectFraming(inspection, compiled?.codec, {
        sequenceField: field || undefined,
        missingLimit: BigInt(missing ?? 0),
        timeoutNs:
          timeoutMs === undefined ? undefined : BigInt(timeoutMs) * 1_000_000n,
        repeatBytes,
      });
      setResult({ ...snapshot, report });
    } catch (reason) {
      if (!(reason instanceof ProtocolFieldError)) throw reason;
      setResult({ ...snapshot, error: reason.path });
    }
  }

  return (
    <details className="@container min-w-0 rounded-md border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("workbench.anomalies.title")}
      </summary>
      <form className="mt-2 grid min-w-0 gap-2" onSubmit={run}>
        <p className="text-xs text-muted-foreground">
          {t("workbench.anomalies.evidence")}
        </p>
        <div className="grid grid-cols-1 gap-x-2 gap-y-1 @2xs:grid-cols-2 @2xl:grid-cols-3">
          {ruleInput("sequence", sequenceDraft, sequenceIssue)}
          {ruleInput("missingLimit", missingDraft, missingIssue)}
          {ruleInput("timeoutLimit", timeoutDraft, timeoutIssue)}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-2" {...protect}>
            <Checkbox
              disabled={composing}
              checked={repeatBytes}
              onCheckedChange={(checked) => {
                setRepeatBytes(checked === true);
                setResult(undefined);
              }}
            />
            {t("workbench.anomalies.repeat")}
          </label>
          <Button
            type="submit"
            variant="outline"
            disabled={composing || !valid || !enabled}
            {...protect}
          >
            {t("workbench.anomalies.inspect")}
          </Button>
        </div>
      </form>
      {current?.error && current.error !== "sequenceField" ? (
        <p className="mt-2 text-destructive wrap-anywhere" role="alert">
          {t("workbench.fields.invalidDefinition", { path: current.error })}
        </p>
      ) : null}
      {current?.report ? (
        <div className="mt-2 space-y-2">
          <div role="status" className="grid gap-1">
            <p className="font-medium tabular-nums">
              {t("workbench.anomalies.summary", {
                frames: current.report.frames,
                findings: current.report.findings.length,
              })}
            </p>
            {current.report.unverifiedFrames ? (
              <p>
                {t("workbench.anomalies.unverified", {
                  count: current.report.unverifiedFrames,
                })}
              </p>
            ) : null}
            {current.report.unavailableTransitions ? (
              <p>
                {t("workbench.anomalies.gaps", {
                  count: current.report.unavailableTransitions,
                })}
              </p>
            ) : null}
          </div>
          {current.report.findings.length ? (
            <ol className="max-h-64 divide-y overflow-auto text-xs">
              {current.report.findings.slice(0, 128).map((finding, index) => (
                <li
                  key={index}
                  className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1 py-1.5 wrap-anywhere"
                >
                  <span className="font-medium" id={id + "-finding-" + index}>
                    {describe(finding, t)}
                  </span>
                  <div className="col-start-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-muted-foreground tabular-nums">
                      {t("workbench.comparison.provenance", {
                        ...finding.frame,
                      })}
                    </span>
                    <code className="min-w-0 break-all">
                      {finding.frame.hex.length > previewLength
                        ? finding.frame.hex.slice(0, previewLength) + "…"
                        : finding.frame.hex}
                    </code>
                  </div>
                  {onRevealSource ? (
                    <WorkbenchIconButton
                      variant="outline"
                      className="col-start-2 row-span-2 row-start-1"
                      tooltip={t("workbench.learning.reveal")}
                      label={
                        t("workbench.learning.reveal") +
                        " · " +
                        t("workbench.framing.range", { ...finding.frame })
                      }
                      aria-describedby={id + "-finding-" + index}
                      disabled={composing}
                      {...protect}
                      onClick={() => {
                        const selection = current.report?.sourceFor(
                          finding.frame,
                        );
                        if (selection) onRevealSource(selection);
                      }}
                    >
                      <LocateFixed aria-hidden="true" />
                    </WorkbenchIconButton>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : null}
          {current.report.findings.length > 128 ? (
            <p>{t("workbench.anomalies.limited")}</p>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
