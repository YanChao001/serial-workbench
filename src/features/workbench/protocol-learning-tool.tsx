import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { StreamItem } from "@serial-workbench/contracts";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { LocateFixed } from "lucide-react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { JsonTextarea } from "./json-textarea";
import {
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
import {
  readDraftPosition,
  restoreDraftPosition,
  type DraftPosition,
} from "./draft-position";
import { nativeErrorText } from "@/lib/native-error";
import { saveTextExport } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  ProtocolDefinitionError,
  compileProtocolFieldDocument,
  maxDefinitionLength,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import {
  marketProtocolLearningAction,
  builtinProtocolLearningAction,
  maxLearningSamples,
} from "../../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import { frameSources } from "./field-chart-model";
import type { FramingInspection } from "./framing-anomalies-model";
import type { FramingFrame } from "./framing-model";
import {
  runProtocolLearning,
  type ProtocolLearningAccess,
  type ProtocolLearningReport,
} from "./protocol-learning-model";
import type { ChartSourceReveal } from "./stream-chart-selection";
import { useToolAction } from "./transfer-capture-actions";

type LearningProps = {
  inspection?: FramingInspection;
  items: readonly StreamItem[];
  access?: ProtocolLearningAccess;
  onRevealSource?: ChartSourceReveal;
  onLocalDraftChange?: (keep: boolean) => void;
};
type Draft = {
  text: string;
  byteLength: number;
  manual?: boolean;
  source: {
    version: number;
    numbers: string;
    origin: "market" | "builtin" | "reference";
  };
};
const start: DraftPosition = {
  selection: { start: 0, end: 0, direction: "none" },
  top: 0,
  left: 0,
};
class LearningError extends Error {}

export default function ProtocolLearningTool({
  inspection,
  items,
  access,
  onRevealSource,
  onLocalDraftChange,
}: LearningProps) {
  const { t } = useI18n();
  const id = useId();
  const [page, setPage] = useState({ inspection, version: 0 });
  if (page.inspection !== inspection)
    setPage({ inspection, version: page.version + 1 });
  const [draft, setDraft] = useState<Draft>();
  const { composing, input, reset } = useDraftPreedit(
    draft?.text ?? "",
    (text) => {
      if (draft) changeDraft({ ...draft, manual: true, text });
    },
  );
  const [saved, setSaved] = useState<Draft>();
  const [discarded, setDiscarded] = useState<{
    draft: Draft;
    position: DraftPosition;
  }>();
  const [notice, setNotice] = useState<string>();
  const [attempt, setAttempt] = useState<Draft>();
  const editor = useDraftInput(!!draft);
  const pendingPosition = useRef<DraftPosition | undefined>(undefined);
  const undo = useRef<HTMLButtonElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const localDraft = !!(draft?.manual || discarded?.draft.manual);
  useLayoutEffect(() => {
    onLocalDraftChange?.(localDraft);
  }, [localDraft, onLocalDraftChange]);
  useLayoutEffect(() => {
    if (discarded) undo.current?.focus();
  }, [discarded]);
  const saving = useRef(false);
  const request = useToolAction((error) =>
    error instanceof LearningError ? error.message : nativeErrorText(error, t),
  );
  useLayoutEffect(() => {
    const message = feedback.current;
    if (
      message?.closest(".workbench-learning")?.contains(document.activeElement)
    )
      message.scrollIntoView?.({ block: "nearest" });
  }, [notice, request.error]);
  const dirty = !!draft && draft.text !== saved?.text;
  const validation = useMemo(() => {
    if (!draft) return;
    if (draft.text.length > maxDefinitionLength)
      return t("workbench.learning.tooLong", { limit: maxDefinitionLength });
    if (!draft.text.trim()) return t("workbench.learning.empty");
    try {
      compileProtocolFieldDocument(draft.text, "json");
    } catch (error) {
      return error instanceof ProtocolDefinitionError
        ? t("workbench.fields.invalidDefinitionAt", {
            path: error.path,
            ...error.position,
          })
        : t("workbench.learning.invalidDraft");
    }
  }, [draft, t]);
  useLayoutEffect(() => {
    const position = pendingPosition.current;
    pendingPosition.current = undefined;
    const field = editor.current;
    if (!field || !position) return;
    field.focus();
    restoreDraftPosition(field, position);
  }, [draft, editor]);

  function changeDraft(next: Draft | undefined, position?: DraftPosition) {
    reset();
    pendingPosition.current = position;
    setDraft(next);
    setNotice(undefined);
    setAttempt(undefined);
    setDiscarded(undefined);
  }
  async function saveDraft(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!draft || composing || validation || saving.current)
      throw new LearningError(t("workbench.learning.invalidDraft"));
    saving.current = true;
    setAttempt(draft);
    setNotice(undefined);
    try {
      const result = await saveTextExport("protocol-draft.json", draft.text);
      signal?.throwIfAborted();
      if (!result) return false;
      setSaved(draft);
      setNotice(t("workbench.learning.saved"));
      return true;
    } finally {
      saving.current = false;
    }
  }
  useUnsavedWork({
    id,
    label: t("workbench.learning.title"),
    dirty: dirty || composing,
    retainAfterUnmount: false,
    save:
      draft && !composing && !validation && !request.busy
        ? async (signal) => {
            if (!(await saveDraft(signal)))
              throw new LearningError(t("workbench.learning.saveCancelled"));
          }
        : undefined,
    discard: () => changeDraft(saved),
  });
  return (
    <div
      className="workbench-learning min-w-0 space-y-3 pt-2"
      onKeyDownCapture={guardControlActivation}
    >
      {!access ? (
        <p className="text-sm text-muted-foreground">
          {t(
            localDraft
              ? "workbench.learning.localOnly"
              : "workbench.learning.unavailable",
          )}
        </p>
      ) : !inspection?.frames.length ? (
        <p className="text-sm text-muted-foreground">
          {t("workbench.learning.noFrames")}
        </p>
      ) : (
        <LearningSamples
          key={JSON.stringify([page.version, access.actionId, access.target])}
          inspection={inspection}
          items={items}
          access={access}
          onRevealSource={onRevealSource}
          locked={dirty || composing || request.busy}
          edit={(candidate, numbers, origin) => {
            if (!dirty && !composing && !saving.current)
              changeDraft(
                {
                  text: candidate.text,
                  byteLength: candidate.byteLength,
                  source: { version: page.version, numbers, origin },
                },
                start,
              );
          }}
        />
      )}
      {draft && (
        <div className="grid min-w-0 gap-2 border-t pt-2">
          {access && (
            <p
              id={id + "-source"}
              className="text-xs text-muted-foreground wrap-anywhere"
            >
              {t(
                draft.source.version === page.version
                  ? "workbench.learning.draftSource"
                  : "workbench.learning.pastDraftSource",
                { numbers: draft.source.numbers },
              )}{" "}
              · {t(`workbench.learning.origin.${draft.source.origin}`)}
            </p>
          )}
          <div className="grid min-w-0 gap-1 text-sm">
            <label htmlFor={id + "-draft"}>
              {t("workbench.learning.editor")}
            </label>
            <JsonTextarea
              id={id + "-draft"}
              ref={editor}
              rows={9}
              {...input}
              readOnly={request.busy}
              aria-invalid={!!validation}
              aria-describedby={
                validation
                  ? id + "-validation"
                  : access
                    ? id + "-source"
                    : undefined
              }
              className="max-h-64 min-w-0 overflow-y-auto"
            />
          </div>
          {validation && (
            <p
              id={id + "-validation"}
              role="alert"
              className="text-sm wrap-anywhere text-destructive"
            >
              {validation}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              type="button"
              {...(composing && keepComposition)}
              disabled={composing || !!validation}
              aria-disabled={request.busy}
              onClick={() =>
                void request.run(async (signal) => {
                  if (!(await saveDraft(signal)))
                    setNotice(t("workbench.learning.saveCancelled"));
                })
              }
            >
              {t("workbench.learning.save")}
            </Button>
            {dirty && (
              <Button
                size="sm"
                type="button"
                variant="outline"
                {...(composing && keepComposition)}
                disabled={composing || request.busy}
                onClick={() => {
                  const position = editor.current
                    ? readDraftPosition(editor.current)
                    : start;
                  changeDraft(saved);
                  setDiscarded({ draft, position });
                }}
              >
                {t("workbench.learning.discard")}
              </Button>
            )}
            <span className="text-xs text-muted-foreground">
              {t("workbench.learning.editing", {
                bytes: draft.byteLength,
                count: draft.text.length,
                limit: maxDefinitionLength,
              })}
            </span>
          </div>
        </div>
      )}
      {discarded && (
        <Button
          ref={undo}
          type="button"
          size="sm"
          variant="outline"
          {...(composing && keepComposition)}
          disabled={composing || request.busy}
          onClick={() => changeDraft(discarded.draft, discarded.position)}
        >
          {t("workbench.learning.undoDiscard")}
        </Button>
      )}
      {attempt && attempt === draft && request.error && (
        <p
          ref={feedback}
          role="alert"
          className="text-sm wrap-anywhere text-destructive"
        >
          {request.error}
        </p>
      )}
      {notice && (
        <p
          ref={feedback}
          role="status"
          className="scroll-mb-4 text-sm wrap-anywhere"
        >
          {notice}
        </p>
      )}
    </div>
  );
}

type LearningSample = { frame: FramingFrame; number: number };
type FieldCandidate = ProtocolLearningReport["candidates"][number];

function LearningEvidence({
  candidate,
  order,
  samples,
  draftSamples,
  onReveal,
}: {
  candidate: FieldCandidate;
  order: string;
  samples: readonly LearningSample[];
  draftSamples?: readonly number[];
  onReveal?: (item: FieldCandidate["evidence"][number]) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  return (
    <section className="min-w-0 space-y-1" aria-labelledby={`${id}-evidence`}>
      <h4 id={`${id}-evidence`} className="text-sm font-medium">
        {t("workbench.learning.evidence")}
      </h4>
      {candidate.kind === "length" && (
        <p className="text-xs text-muted-foreground">
          {t("workbench.learning.lengthRule", {
            adjustment: candidate.adjustment,
            order,
          })}
        </p>
      )}
      {candidate.kind === "checksum" && (
        <p className="text-xs text-muted-foreground">
          {t("workbench.learning.checksumRule", {
            from: candidate.coverageStart,
            order,
          })}
        </p>
      )}
      {candidate.kind === "enum" && (
        <p className="break-words font-mono text-xs">
          {candidate.values.join(", ")}
        </p>
      )}
      <Table
        aria-labelledby={`${id}-evidence`}
        containerProps={{
          className: "max-h-52 overflow-auto scroll-pt-9 rounded-md border",
        }}
        className="table-fixed text-xs tabular-nums [&_:is(th,td)]:px-1 [&_:is(th,td)]:py-0.5 [&_:is(th,td)]:whitespace-normal [&_:is(th,td)]:wrap-anywhere"
      >
        <TableHeader className="sticky top-0 z-10 bg-card">
          <TableRow>
            <TableHead scope="col" className="w-[18%]">
              {t("workbench.learning.frame")}
            </TableHead>
            <TableHead scope="col" className="w-[19%]">
              {t("workbench.learning.size")}
            </TableHead>
            <TableHead scope="col" className="w-[27%]">
              {t("workbench.learning.range")}
            </TableHead>
            <TableHead scope="col">HEX</TableHead>
            {onReveal && (
              <TableHead scope="col" className="w-9">
                <span className="sr-only">
                  {t("workbench.learning.reveal")}
                </span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody>
          {candidate.evidence.map((item) => {
            const { frame, number } = samples[item.sample - 1]!;
            const selectedDraft = draftSamples?.includes(item.sample);
            const frameLabel = t("workbench.learning.frameNumber", {
              number,
            });
            const sampleId = id + "-sample-" + item.sample;
            return (
              <TableRow
                key={item.sample}
                className={selectedDraft ? "bg-accent" : undefined}
              >
                <th scope="row" aria-label={frameLabel}>
                  {number}
                </th>
                <TableCell>
                  {String(BigInt(frame.byteEnd) - BigInt(frame.byteStart))} B
                </TableCell>
                <TableCell>
                  [{item.start}, {item.end})
                </TableCell>
                <TableCell>
                  <code className="break-all">{item.hex.toUpperCase()}</code>
                </TableCell>
                {onReveal && (
                  <TableCell>
                    <span id={sampleId} className="sr-only">
                      {frameLabel} ·{" "}
                      {t("workbench.learning.evidenceRange", {
                        index: item.sample,
                        start: item.start,
                        end: item.end,
                      })}
                    </span>
                    <WorkbenchIconButton
                      label={t("workbench.learning.reveal")}
                      aria-describedby={sampleId}
                      onClick={() => onReveal(item)}
                    >
                      <LocateFixed aria-hidden="true" />
                    </WorkbenchIconButton>
                  </TableCell>
                )}
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

function LearningSamples({
  inspection,
  items,
  access,
  onRevealSource,
  locked,
  edit,
}: Required<Pick<LearningProps, "inspection" | "access" | "items">> &
  Pick<LearningProps, "onRevealSource"> & {
    locked: boolean;
    edit: (
      candidate: ProtocolLearningReport["drafts"][number],
      numbers: string,
      origin: Draft["source"]["origin"],
    ) => void;
  }) {
  const { t } = useI18n();
  const frames = inspection.frames;
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [completed, setCompleted] = useState<{
    samples: LearningSample[];
    report: ProtocolLearningReport;
  }>();
  const [candidateId, setCandidateId] = useState("0");
  const [draftId, setDraftId] = useState("0");
  const [attempted, setAttempted] = useState(false);
  const [missing, setMissing] = useState(false);
  const request = useToolAction((error) =>
    error instanceof LearningError ? error.message : nativeErrorText(error, t),
  );
  const latest = useRef<{
    items: readonly StreamItem[];
    completed: typeof completed;
  } | null>(null);
  useLayoutEffect(() => {
    latest.current = { items, completed };
    return () => {
      latest.current = null;
    };
  }, [items, completed]);
  const report = completed?.report;
  const candidate = report?.candidates[Number(candidateId)];
  const draft = report?.drafts[Number(draftId)];
  const draftFrames =
    completed &&
    draft?.samples
      .map((sample) => completed.samples[sample - 1]!.number)
      .join(", ");
  const distinct = useMemo(() => {
    const keys = new Map<string, number>();
    for (const [i, frame] of frames.entries()) {
      if (!keys.has(frame.hex)) keys.set(frame.hex, i);
      if (keys.size === maxLearningSamples) break;
    }
    return new Set(keys.values());
  }, [frames]);
  function choose(next: ReadonlySet<number>) {
    setSelected(next);
    setCompleted(undefined);
    setAttempted(false);
    setMissing(false);
  }
  function toggleSample(index: number, checked: boolean) {
    const next = new Set(selected);
    if (checked && next.size < maxLearningSamples) next.add(index);
    if (!checked) next.delete(index);
    choose(next);
  }
  function analyze() {
    if (!selected.size || request.busy) return;
    const samples = frames.flatMap((frame, index) =>
      selected.has(index) ? [{ frame, number: index + 1 }] : [],
    );
    setCompleted(undefined);
    setAttempted(true);
    setMissing(false);
    void request.run(async (signal) => {
      const check = frameSources(inspection.target, items);
      const inputs = samples.map(({ frame }) => {
        const retained = check(frame);
        if (!retained)
          throw new LearningError(t("workbench.learning.sourceChanged"));
        return retained.bytes;
      });
      const result = await runProtocolLearning(access, inputs, signal);
      signal.throwIfAborted();
      if (!latest.current) return;
      const verify = frameSources(inspection.target, latest.current.items);
      if (!samples.every(({ frame }) => verify(frame)))
        throw new LearningError(t("workbench.learning.sourceChanged"));
      setCandidateId("0");
      setDraftId("0");
      setCompleted({ samples, report: result });
    });
  }
  function reveal(span: FieldCandidate["evidence"][number]) {
    const frame = completed?.samples[span.sample - 1]?.frame;
    if (!frame) return;
    const found = frameSources(inspection.target, items)(frame, span);
    if (!found) {
      setMissing(true);
      return;
    }
    onRevealSource?.(found.source, () => {
      const active = latest.current;
      return (
        !!active &&
        active.completed === completed &&
        (active.items === items ||
          frameSources(inspection.target, active.items)(frame, span)?.source
            .range.start.source === found.source.range.start.source)
      );
    });
  }

  function orderLabel(field: FieldCandidate) {
    return field.width > 1 &&
      (field.kind === "length" || field.kind === "checksum")
      ? " · " + t(`workbench.learning.order.${field.order}`)
      : "";
  }
  const origin =
    access.actionId === marketProtocolLearningAction
      ? "market"
      : access.actionId === builtinProtocolLearningAction
        ? "builtin"
        : "reference";
  return (
    <>
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-medium">
          {t("workbench.learning.samples")}
        </legend>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className="mr-auto text-xs text-muted-foreground"
            title={access.actionId}
          >
            {t(`workbench.learning.origin.${origin}`)}
          </span>
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={request.busy}
            onClick={() => choose(distinct)}
          >
            {t("workbench.learning.pick", { count: distinct.size })}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            type="button"
            aria-disabled={!selected.size || request.busy}
            onClick={() => {
              if (selected.size && !request.busy) choose(new Set());
            }}
          >
            {t("workbench.learning.clear")}
          </Button>
        </div>
        <div className="grid max-h-52 gap-1 overflow-y-auto [grid-template-columns:repeat(auto-fit,minmax(min(16rem,100%),1fr))]">
          {frames.map((frame, index) => {
            const checked = selected.has(index);
            const preview =
              frame.hex.length > 35 ? frame.hex.slice(0, 35) + "…" : frame.hex;
            return (
              <label
                key={frame.byteStart}
                className="flex min-w-0 items-start gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted has-checked:bg-accent"
              >
                <input
                  type="checkbox"
                  className="mt-1"
                  checked={checked}
                  disabled={
                    request.busy ||
                    (!checked && selected.size >= maxLearningSamples)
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
            disabled={!selected.size}
            aria-disabled={request.busy}
            onClick={analyze}
          >
            {t("workbench.learning.analyze")}
          </Button>
          <span className="text-xs text-muted-foreground">
            {t("workbench.learning.selected", {
              count: selected.size,
              limit: maxLearningSamples,
            })}
          </span>
        </div>
      </fieldset>
      {request.busy && (
        <p role="status" className="text-sm">
          {t("workbench.learning.analyzing")}
        </p>
      )}
      {attempted && request.error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {request.error}
        </p>
      )}
      {missing && (
        <p role="alert" className="text-sm text-destructive">
          {t("workbench.learning.sourceChanged")}
        </p>
      )}
      {report?.insufficient && (
        <p role="status" className="text-sm">
          {t("workbench.learning.insufficient", {
            count: report.distinctSamples,
          })}
        </p>
      )}
      {completed && report && !report.insufficient && (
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
                        ? ` · ${field.algorithm} [${field.coverageStart}, …)`
                        : "") +
                      orderLabel(field),
                  }))}
                  onValueChange={(value) => {
                    setCandidateId(value);
                    setMissing(false);
                  }}
                />
              </label>
            ) : (
              <p className="text-sm">{t("workbench.learning.noCandidates")}</p>
            )}
          </div>
          {candidate && (
            <LearningEvidence
              candidate={candidate}
              order={orderLabel(candidate)}
              samples={completed.samples}
              draftSamples={
                report.drafts.length > 1 ? draft?.samples : undefined
              }
              onReveal={onRevealSource ? reveal : undefined}
            />
          )}
          {draft && draftFrames && (
            <div className="col-span-full flex min-w-0 flex-wrap items-end gap-2">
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
                disabled={locked}
                onClick={() => edit(draft, draftFrames, origin)}
              >
                {t("workbench.learning.edit")}
              </Button>
              <span className="self-end pb-1 text-xs text-muted-foreground wrap-anywhere">
                {t("workbench.learning.draftFrames", { numbers: draftFrames })}
              </span>
              {locked && (
                <p className="w-full text-xs text-muted-foreground">
                  {t("workbench.learning.locked")}
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
