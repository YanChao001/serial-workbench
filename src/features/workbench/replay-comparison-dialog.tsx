import {
  useId,
  useState,
  useLayoutEffect,
  useRef,
  type FormEvent,
} from "react";
import {
  guardControlActivation,
  guardActionEnter,
} from "@/commands/guard-action-enter";
import { isRecord } from "@/lib/settings-model";
import { streamSourceKey } from "@/lib/stream-source";
import { HelpTooltip } from "@/components/help-tooltip";
import { replaySourceOptions, sourceIdentity } from "./replay-source-labels";
import { SingleTokenInput } from "./single-token-input";
import { JsonTextarea } from "./json-textarea";
import {
  keepComposition,
  useDraftInput,
  useDraftPreedit,
  useSingleLinePreedit,
} from "./use-draft-input";
import { ComparisonReport } from "./replay-comparison-report";
import { Button } from "@/components/ui/button";
import { OptionsSelect } from "@/components/options-select";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  compileProtocolFieldDocument,
  maxDefinitionLength,
  ProtocolDefinitionError,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import {
  compareSessionFrames,
  type FrameAlignment,
  type SessionComparisonRow,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/session-comparison";
import type { ReplayComparisonSample } from "./session-comparison-model";
import type { useReplayComparison } from "./use-replay-comparison";
import { WorkbenchDialog } from "./workbench-dialog";

type Sources = {
  baseline: ReplayComparisonSample;
  candidate: ReplayComparisonSample;
};

function Overview({ sample }: { sample: ReplayComparisonSample }) {
  const { t } = useI18n();
  return (
    <div className="min-w-0 wrap-anywhere">
      <p>
        {t("workbench.comparison.source", {
          offset: sample.anchor,
          width: sample.width,
          count: sample.frames.length,
        })}
      </p>
      <p className="text-muted-foreground">
        {sample.gap ? t("workbench.comparison.gap") : ""}
        {sample.gap && sample.limited ? " · " : ""}
        {sample.limited ? t("workbench.comparison.limit") : ""}
      </p>
    </div>
  );
}

function ComparisonForm({
  baseline,
  candidate,
  names,
  checking,
  onClear,
}: Partial<Sources> & {
  names: Record<keyof Sources, string>;
  checking: boolean;
  onClear: () => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const [mode, setMode] = useState<FrameAlignment["kind"]>("ordinal");
  const [prefix, setPrefix] = useState("1");
  const [fields, setFields] = useState("");
  const [format, setFormat] = useState<FieldDefinitionFormat>("json");
  const [definition, setDefinition] = useState("");
  const [error, setError] = useState<{
    target: "key" | "definition";
    message: string;
  }>();
  const [report, setReport] = useState<{
    serial: number;
    rows: SessionComparisonRow[];
  }>();
  useUnsavedWork({
    id,
    label: t("workbench.comparison.definition"),
    dirty: Boolean(definition.trim()),
    retainAfterUnmount: false,
    discard: () => {
      setDefinition("");
      setReport(undefined);
      setError(undefined);
    },
  });
  function clearReport() {
    setReport(undefined);
    setError(undefined);
  }

  const available = Boolean(baseline && candidate);
  const [showDraft, setShowDraft] = useState(false);
  const keyDraft = useSingleLinePreedit(
    mode === "prefix" ? prefix : fields,
    changeKey,
  );
  const definitionDraft = useDraftPreedit(definition, (text) => {
    if (available || text) setShowDraft(Boolean(text));
    setDefinition(text);
    clearReport();
  });
  const composing = keyDraft.composing || definitionDraft.composing;
  const protect = composing && keepComposition;
  const showEditor = available || showDraft || definitionDraft.composing;
  const editor = useDraftInput(showEditor);
  const keyInput = useRef<HTMLInputElement>(null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const missing = useRef<HTMLParagraphElement>(null);
  const hasDraft = Boolean(definition.trim());
  const prefixLimit = Math.min(
    32,
    baseline?.width ?? 32,
    candidate?.width ?? 32,
  );
  const ids =
    mode === "fields" ? fields.split(",", 5).map((value) => value.trim()) : [];
  const keyIssue =
    mode === "prefix" &&
    (!/^[0-9]{1,2}$/.test(prefix) ||
      Number(prefix) < 1 ||
      Number(prefix) > prefixLimit)
      ? t("workbench.comparison.prefixHint", { max: prefixLimit })
      : mode === "fields" &&
          (ids.length > 4 ||
            new Set(ids).size !== ids.length ||
            ids.some(
              (value) => !value || value.length > 64 || /\s/.test(value),
            ))
        ? t("workbench.comparison.keysHint")
        : error?.target === "key"
          ? error.message
          : undefined;
  const definitionIssue =
    definition.length > maxDefinitionLength
      ? t("workbench.comparison.long", { max: maxDefinitionLength })
      : mode === "fields" && !hasDraft
        ? t("workbench.comparison.required")
        : error?.target === "definition"
          ? error.message
          : undefined;
  function changeKey(value: string) {
    if (mode === "prefix") setPrefix(value);
    else setFields(value);
    clearReport();
  }
  const resetKey = keyDraft.reset;
  useLayoutEffect(() => {
    if (available) return;
    resetKey();
    if (!report) return;
    setReport(undefined);
    if (!disclosure.current?.contains(document.activeElement))
      missing.current?.focus();
  }, [available, report, resetKey]);
  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing || !baseline || !candidate || keyIssue || definitionIssue)
      return;
    try {
      const compiled = hasDraft
        ? compileProtocolFieldDocument(definition, format)
        : undefined;
      if (mode === "fields") {
        const doc = compiled?.definition;
        const entries: unknown[] =
          isRecord(doc) && Array.isArray(doc.fields) ? doc.fields : [];
        const unknownId = ids.find(
          (id) => !entries.some((entry) => isRecord(entry) && entry.id === id),
        );
        if (unknownId) {
          setError({
            target: "key",
            message: t("workbench.comparison.unknown", { id: unknownId }),
          });
          keyInput.current?.focus();
          return;
        }
      }
      const alignment: FrameAlignment =
        mode === "prefix"
          ? { kind: mode, length: Number(prefix) }
          : mode === "fields"
            ? { kind: mode, ids }
            : { kind: mode };
      const rows = compareSessionFrames(
        baseline.frames,
        candidate.frames,
        alignment,
        compiled?.codec,
      );
      setReport((previous) => ({ serial: (previous?.serial ?? 0) + 1, rows }));
    } catch (reason) {
      setReport(undefined);
      setError({
        target: "definition",
        message:
          reason instanceof ProtocolDefinitionError
            ? t("workbench.fields.invalidDefinitionAt", {
                path: reason.path,
                ...reason.position,
              })
            : t("workbench.comparison.invalid"),
      });
      if (disclosure.current) disclosure.current.open = true;
      editor.current?.focus();
    }
  }
  useLayoutEffect(() => {
    if (
      disclosure.current &&
      (mode === "fields" || !available || definitionIssue)
    )
      disclosure.current.open = true;
  }, [mode, available, definitionIssue]);
  return (
    <div className="grid min-w-0 gap-3">
      <form className="grid min-w-0 gap-3" onSubmit={compare}>
        {!available && (
          <p ref={missing} tabIndex={-1} role="status">
            {t(
              checking
                ? "workbench.comparison.checking"
                : showEditor
                  ? "workbench.comparison.draft"
                  : "workbench.comparison.selectBoth",
            )}
          </p>
        )}
        {available && (
          <div className="workbench-form-grid workbench-form-grid-pair">
            <div className="grid gap-1" {...protect}>
              <label htmlFor={id + "-mode"}>
                {t("workbench.comparison.alignment")}
              </label>
              <OptionsSelect
                id={id + "-mode"}
                disabled={composing}
                value={mode}
                options={(
                  [
                    ["ordinal", t("workbench.comparison.ordinal")],
                    ["prefix", t("workbench.comparison.prefix")],
                    ["fields", t("workbench.comparison.fieldsKey")],
                  ] as const
                ).map(([value, label]) => ({ value, label }))}
                onValueChange={(value) => {
                  if (
                    value === "ordinal" ||
                    value === "prefix" ||
                    value === "fields"
                  ) {
                    setMode(value);
                    clearReport();
                  }
                }}
              />
            </div>
            {mode !== "ordinal" && (
              <div className="grid min-w-0 gap-1">
                <label htmlFor={id + "-key"}>
                  {t(
                    mode === "prefix"
                      ? "workbench.comparison.prefixLength"
                      : "workbench.comparison.fieldIds",
                  )}
                </label>
                <SingleTokenInput
                  ref={keyInput}
                  id={id + "-key"}
                  {...keyDraft.input}
                  inputMode={mode === "prefix" ? "numeric" : "text"}
                  onKeyDown={guardActionEnter}
                  aria-invalid={Boolean(keyIssue)}
                  aria-describedby={keyIssue ? id + "-key-error" : undefined}
                />
              </div>
            )}
          </div>
        )}
        {available && keyIssue && (
          <p
            className="text-sm text-destructive wrap-anywhere"
            role="alert"
            id={id + "-key-error"}
          >
            {keyIssue}
          </p>
        )}
        {showEditor && (
          <details ref={disclosure}>
            <summary className="cursor-pointer">
              {t("workbench.comparison.definition")}
            </summary>
            <div className="mt-2 grid gap-2">
              <div className="grid gap-1" {...protect}>
                <label htmlFor={id + "-format"}>
                  {t("workbench.comparison.format")}
                </label>
                <OptionsSelect
                  id={id + "-format"}
                  disabled={composing}
                  value={format}
                  options={[
                    { value: "json", label: "JSON" },
                    { value: "yaml", label: "YAML" },
                  ]}
                  onValueChange={(value) => {
                    if (value === "json" || value === "yaml") {
                      setFormat(value);
                      clearReport();
                    }
                  }}
                />
              </div>
              <JsonTextarea
                aria-label={t("workbench.comparison.definition")}
                {...definitionDraft.input}
                highlight={format === "json"}
                ref={editor}
                aria-invalid={Boolean(definitionIssue)}
                aria-describedby={
                  definitionIssue ? id + "-definition-error" : undefined
                }
                className="min-h-24"
              />
            </div>
          </details>
        )}
        {showEditor && definitionIssue && (
          <p
            role="alert"
            id={id + "-definition-error"}
            className="text-sm text-destructive wrap-anywhere"
          >
            {definitionIssue}
          </p>
        )}
        <div className="workbench-tool-footer">
          <Button
            type="button"
            className="mr-auto"
            variant="outline"
            onClick={onClear}
            disabled={composing}
            {...protect}
          >
            {t("workbench.comparison.clear")}
          </Button>
          {available && (
            <Button
              type="submit"
              disabled={composing || Boolean(keyIssue || definitionIssue)}
              {...protect}
            >
              {t("workbench.comparison.run")}
            </Button>
          )}
        </div>
      </form>
      {baseline && candidate && report ? (
        <ComparisonReport
          key={report.serial}
          names={names}
          rows={report.rows}
          baseline={baseline}
          candidate={candidate}
        />
      ) : null}
    </div>
  );
}

export default function ReplayComparisonDialog({
  scope,
  closeLabel,
  comparison,
}: {
  scope: string;
  closeLabel: string;
  comparison: ReturnType<typeof useReplayComparison>;
}) {
  const { t } = useI18n();
  const { baseline, candidate, checking } = comparison;
  const sources = new Map<string, ReplayComparisonSample["source"]>();
  for (const sample of [baseline, candidate]) {
    if (sample) sources.set(streamSourceKey(sample.source), sample.source);
  }
  const labels = new Map(
    replaySourceOptions(t, sources).map(({ value, label }) => [value, label]),
  );
  const name = (sample?: ReplayComparisonSample) =>
    sample ? labels.get(streamSourceKey(sample.source))! : "";
  const names = { baseline: name(baseline), candidate: name(candidate) };
  return (
    <WorkbenchDialog
      open={comparison.open}
      size="large"
      title={t("workbench.comparison.title")}
      scopeKey={scope}
      closeLabel={closeLabel}
      returnFocus={comparison.trigger}
      onRequestClose={comparison.close}
    >
      {(beforeReplace) => (
        <div
          className="grid min-w-0 gap-4"
          onKeyDownCapture={guardControlActivation}
        >
          <div className="workbench-form-grid workbench-form-grid-pair">
            {(["baseline", "candidate"] as const).map((side) => {
              const sample = comparison[side];
              return (
                <div
                  key={side}
                  role="group"
                  aria-label={t(`workbench.comparison.${side}`)}
                  className="grid min-w-0 content-start gap-1 rounded-md border px-3 py-2"
                  aria-busy={checking[side]}
                >
                  <div className="flex items-center gap-2">
                    <h3 className="shrink-0 font-medium">
                      {t(`workbench.comparison.${side}`)}
                    </h3>
                    {sample && (
                      <>
                        <span className="min-w-0 select-text wrap-anywhere font-mono text-xs">
                          {names[side]}
                        </span>
                        <HelpTooltip
                          label={t("workbench.fieldChart.sourceDetails")}
                        >
                          {sourceIdentity(t, sample.source)}
                        </HelpTooltip>
                      </>
                    )}
                  </div>
                  {sample ? (
                    <Overview sample={sample} />
                  ) : checking[side] ? (
                    <p>…</p>
                  ) : (
                    <p>{t("workbench.comparison.noSample")}</p>
                  )}
                </div>
              );
            })}
          </div>
          <ComparisonForm
            names={names}
            baseline={baseline}
            candidate={candidate}
            checking={checking.baseline || checking.candidate}
            onClear={() => {
              void beforeReplace().then((allowed) => {
                if (allowed) comparison.clear();
              });
            }}
          />
        </div>
      )}
    </WorkbenchDialog>
  );
}
