import { useId, useMemo, useRef, useState } from "react";
import type { StreamItem } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { nativeErrorText } from "@/lib/native-error";
import { saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  compileProtocolFieldDocument,
  maxDefinitionLength,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { maxLearningSamples } from "../../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import { frameSources } from "./field-chart-model";
import type { FramingInspection } from "./framing-anomalies-model";
import type { FramingFrame } from "./framing-model";
import {
  runProtocolLearning,
  type ProtocolLearningAccess,
  type ProtocolLearningReport,
} from "./protocol-learning-model";
import type { ChartSourceSelection } from "./stream-chart-selection";
import { useToolAction } from "./transfer-capture-actions";

const emptyFrames: readonly FramingFrame[] = [];
type SampleSelection = {
  frames: readonly FramingFrame[];
  indices: ReadonlySet<number>;
};
type CompletedLearning = {
  scope: FramingInspection;
  actionId: string;
  samples: FramingFrame[];
  report: ProtocolLearningReport;
};
class LearningError extends Error {}

function draftError(text: string) {
  if (!text) return undefined;
  try {
    compileProtocolFieldDocument(text, "json");
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

export default function ProtocolLearningTool({
  inspection,
  items,
  access,
  onRevealSource,
}: {
  inspection?: FramingInspection;
  items: readonly StreamItem[];
  access?: ProtocolLearningAccess;
  onRevealSource?: (source: ChartSourceSelection) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const frames = inspection?.frames ?? emptyFrames;
  const [selection, setSelection] = useState<SampleSelection>();
  const [completed, setCompleted] = useState<CompletedLearning>();
  const [candidateId, setCandidateId] = useState("0");
  const [draftId, setDraftId] = useState("0");
  const [editing, setEditing] = useState(false);
  const [definition, setDefinition] = useState("");
  const [saved, setSaved] = useState("");
  const [notice, setNotice] = useState<string>();
  const formatError = (error: unknown) =>
    error instanceof LearningError ? error.message : nativeErrorText(error, t);
  const request = useToolAction(formatError);
  const draftRequest = useToolAction(formatError);
  const current = useRef({ inspection, items, access });
  current.current = { inspection, items, access };
  const editor = useRef<HTMLTextAreaElement>(null);
  const saving = useRef(false);
  const selected = selection?.frames === frames ? selection.indices : undefined;
  const active =
    access &&
    completed?.scope === inspection &&
    completed?.actionId === access.actionId
      ? completed
      : undefined;
  const report = active?.report;
  const candidate = report?.candidates[Number(candidateId)];
  const draft = report?.drafts[Number(draftId)];
  const dirty = editing && definition !== saved;
  const validation = useMemo(() => draftError(definition), [definition]);
  const validDraft = !!definition && !validation;

  async function saveDraft(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!validDraft || saving.current)
      throw new LearningError(t("workbench.learning.invalidDraft"));
    saving.current = true;
    setNotice(undefined);
    try {
      const result = await saveTextExport("protocol-draft.json", definition);
      signal?.throwIfAborted();
      if (!result) return false;
      setSaved(definition);
      setNotice(t("workbench.learning.saved"));
      return true;
    } finally {
      saving.current = false;
    }
  }

  function discardDraft() {
    setDefinition(saved);
    setEditing(!!saved);
    setNotice(undefined);
  }

  useUnsavedWork({
    id,
    label: t("workbench.learning.title"),
    dirty,
    retainAfterUnmount: false,
    save:
      validDraft && !draftRequest.busy
        ? async (signal) => {
            if (!(await saveDraft(signal)))
              throw new LearningError(t("workbench.learning.saveCancelled"));
          }
        : undefined,
    discard: discardDraft,
  });

  function toggleSample(index: number, checked: boolean) {
    const next = new Set(selected);
    if (checked && next.size < maxLearningSamples) next.add(index);
    if (!checked) next.delete(index);
    setSelection({ frames, indices: next });
    setCompleted(undefined);
  }

  function analyze() {
    if (!inspection || !access || !selected?.size) return;
    const scope = inspection;
    const samples = frames.filter((_, index) => selected.has(index));
    setCompleted(undefined);
    setNotice(undefined);
    void request.run(async (signal) => {
      const check = frameSources(scope.target, items);
      const inputs = samples.map((frame) => {
        const retained = check(frame);
        if (!retained)
          throw new LearningError(t("workbench.learning.sourceChanged"));
        return retained.bytes;
      });
      const result = await runProtocolLearning(access, inputs, signal);
      signal.throwIfAborted();
      const latest = current.current;
      if (
        latest.inspection !== scope ||
        latest.access?.actionId !== access.actionId
      )
        return;
      const verify = frameSources(scope.target, latest.items);
      if (!samples.every((frame) => verify(frame)))
        throw new LearningError(t("workbench.learning.sourceChanged"));
      setCandidateId("0");
      setDraftId("0");
      setCompleted({
        scope,
        actionId: access.actionId,
        samples,
        report: result,
      });
    });
  }

  function reveal(
    sample: number,
    span: NonNullable<typeof candidate>["evidence"][number],
  ) {
    const frame = active?.samples[sample - 1];
    if (!active || !frame) return;
    const found = frameSources(active.scope.target, items)(frame, span);
    if (found) onRevealSource?.(found.source);
    else setNotice(t("workbench.learning.sourceChanged"));
  }

  return (
    <div className="min-w-0 space-y-3 pt-2">
      {!access && (
        <p className="text-sm text-muted-foreground">
          {t("workbench.learning.unavailable")}
        </p>
      )}
      {access && !frames.length && (
        <p className="text-sm text-muted-foreground">
          {t("workbench.learning.noFrames")}
        </p>
      )}
      {access && frames.length > 0 && (
        <fieldset className="min-w-0 space-y-2" disabled={request.busy}>
          <legend className="text-sm font-medium">
            {t("workbench.learning.samples")}
          </legend>
          <div className="grid max-h-56 gap-1 overflow-y-auto rounded-md border p-2 [grid-template-columns:repeat(auto-fit,minmax(min(16rem,100%),1fr))]">
            {frames.map((frame, index) => {
              const checked = selected?.has(index) ?? false;
              const preview =
                frame.hex.length > 35
                  ? frame.hex.slice(0, 35) + "…"
                  : frame.hex;
              return (
                <label
                  key={frame.byteStart}
                  className="flex min-w-0 items-start gap-2 px-1 py-1 text-sm"
                >
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={checked}
                    disabled={
                      !checked && (selected?.size ?? 0) >= maxLearningSamples
                    }
                    onChange={(event) =>
                      toggleSample(index, event.target.checked)
                    }
                  />
                  <span className="min-w-0">
                    <span className="block break-words">
                      {t("workbench.learning.sampleRange", {
                        index: index + 1,
                        start: frame.byteStart,
                        end: frame.byteEnd,
                      })}
                    </span>
                    <code className="break-all text-xs text-muted-foreground">
                      {preview}
                    </code>
                  </span>
                </label>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              type="button"
              disabled={!selected?.size}
              onClick={analyze}
            >
              {t("workbench.learning.analyze")}
            </Button>
            <span className="text-xs text-muted-foreground">
              {t("workbench.learning.selected", {
                count: selected?.size ?? 0,
                limit: maxLearningSamples,
              })}
            </span>
          </div>
        </fieldset>
      )}
      {request.busy && (
        <p role="status" className="text-sm">
          {t("workbench.learning.analyzing")}
        </p>
      )}
      {request.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {request.error}
        </p>
      )}
      {report?.insufficient && (
        <p role="status" className="text-sm">
          {t("workbench.learning.insufficient", {
            count: report.distinctSamples,
          })}
        </p>
      )}
      {report && !report.insufficient && (
        <div className="grid items-start gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(17rem,100%),1fr))]">
          <div className="min-w-0 space-y-2">
            <div className="text-sm text-muted-foreground">
              {t("workbench.learning.observed", {
                distinct: report.distinctSamples,
                duplicates: report.duplicateSamples,
              })}
            </div>
            {candidate ? (
              <label className="grid min-w-0 gap-1 text-sm">
                {t("workbench.learning.candidate")}
                <OptionsSelect
                  label={t("workbench.learning.candidate")}
                  value={candidateId}
                  options={report.candidates.map((field, index) => ({
                    value: String(index),
                    label:
                      t("workbench.learning.candidateLabel", {
                        kind: t(`workbench.learning.kind.${field.kind}`),
                        anchor: t(`workbench.learning.anchor.${field.anchor}`),
                        offset: field.offset,
                        width: field.width,
                      }) +
                      (field.kind === "checksum"
                        ? ` · ${field.algorithm}`
                        : ""),
                  }))}
                  onValueChange={setCandidateId}
                />
              </label>
            ) : (
              <p className="text-sm">{t("workbench.learning.noCandidates")}</p>
            )}
          </div>
          {candidate && (
            <section
              className="min-w-0 space-y-1"
              aria-labelledby={`${id}-evidence`}
            >
              <h4 id={`${id}-evidence`} className="text-sm font-medium">
                {t("workbench.learning.evidence")}
              </h4>
              {candidate.kind === "length" && (
                <p className="text-xs text-muted-foreground">
                  {t("workbench.learning.lengthRule", {
                    adjustment: candidate.adjustment,
                    order: t(`workbench.learning.order.${candidate.order}`),
                  })}
                </p>
              )}
              {candidate.kind === "checksum" && (
                <p className="text-xs text-muted-foreground">
                  {t("workbench.learning.checksumRule", {
                    from: candidate.coverageStart,
                    order: t(`workbench.learning.order.${candidate.order}`),
                  })}
                </p>
              )}
              {candidate.kind === "enum" && (
                <p className="break-words font-mono text-xs">
                  {candidate.values.join(", ")}
                </p>
              )}
              <ul className="max-h-52 divide-y overflow-y-auto rounded-md border text-sm">
                {candidate.evidence.map((item) => (
                  <li
                    key={item.sample}
                    className="flex flex-wrap items-center gap-1 px-2 py-1"
                  >
                    <span>
                      {t("workbench.learning.evidenceRange", {
                        index: item.sample,
                        start: item.start,
                        end: item.end,
                      })}
                    </span>
                    <code className="min-w-0 break-all text-xs">
                      {item.hex.toUpperCase()}
                    </code>
                    {onRevealSource && (
                      <Button
                        variant="outline"
                        size="sm"
                        type="button"
                        onClick={() => reveal(item.sample, item)}
                      >
                        {t("workbench.learning.reveal")}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {draft && (
            <div className="col-span-full flex flex-wrap items-end gap-2">
              <label className="grid min-w-0 gap-1 text-sm">
                {t("workbench.learning.draft")}
                <OptionsSelect
                  label={t("workbench.learning.draft")}
                  value={draftId}
                  options={report.drafts.map(({ byteLength }, index) => ({
                    value: String(index),
                    label: t("workbench.learning.draftSize", {
                      bytes: byteLength,
                    }),
                  }))}
                  onValueChange={setDraftId}
                />
              </label>
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={dirty || draftRequest.busy}
                onClick={() => {
                  setDefinition(draft.text);
                  setEditing(true);
                  setNotice(undefined);
                  requestAnimationFrame(() => editor.current?.focus());
                }}
              >
                {t("workbench.learning.edit")}
              </Button>
            </div>
          )}
        </div>
      )}
      {editing && (
        <div className="space-y-2">
          <label className="grid min-w-0 gap-1 text-sm">
            {t("workbench.learning.editor")}
            <Textarea
              ref={editor}
              rows={9}
              maxLength={maxDefinitionLength}
              value={definition}
              disabled={draftRequest.busy}
              aria-invalid={!!validation}
              aria-describedby={validation ? `${id}-validation` : undefined}
              className="min-w-0 font-mono text-xs"
              onChange={(event) => {
                setDefinition(event.target.value);
                setNotice(undefined);
              }}
            />
          </label>
          {validation && (
            <p
              id={`${id}-validation`}
              className="break-words text-sm text-destructive"
            >
              {validation}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              type="button"
              disabled={!validDraft || draftRequest.busy}
              onClick={() =>
                void draftRequest.run(async (signal) => {
                  if (!(await saveDraft(signal)))
                    setNotice(t("workbench.learning.saveCancelled"));
                })
              }
            >
              {t("workbench.learning.save")}
            </Button>
            {dirty && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={draftRequest.busy}
                onClick={discardDraft}
              >
                {t("workbench.learning.discard")}
              </Button>
            )}
          </div>
        </div>
      )}
      {draftRequest.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {draftRequest.error}
        </p>
      )}
      {notice && (
        <p role="status" className="break-words text-sm">
          {notice}
        </p>
      )}
    </div>
  );
}
