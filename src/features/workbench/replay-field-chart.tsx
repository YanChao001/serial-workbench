import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import type {
  CaptureRecord,
  SessionSnapshot,
} from "@serial-workbench/contracts";
import { guardSummaryEnter } from "@/commands/guard-action-enter";
import { CompactLabel } from "@/components/compact-label";
import { HelpTooltip } from "@/components/help-tooltip";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { useFormKeys } from "./use-form-keys";
import { keepComposition, useSingleLinePreedit } from "./use-draft-input";
import { SingleTokenInput } from "./single-token-input";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";
import { replaySourceOptions, sourceIdentity } from "./replay-source-labels";
import { streamSourceKey } from "@/lib/stream-source";
import { maxLearningSamples } from "../../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import ProtocolFieldPreview from "./protocol-field-preview";
import type { ReplayChartAccess } from "./replay-range-chart-reader";
import { frameSources } from "./field-chart-model";
import type { FramingInspection } from "./framing-anomalies-model";
import ProtocolLearningTool from "./protocol-learning-tool";
import type { ProtocolLearningAccess } from "./protocol-learning-model";
import { replayFieldPage, replayFieldSources } from "./replay-field-source";
import {
  projectReplayComparison,
  type ComparisonSide,
  type ReplayComparisonSample,
} from "./session-comparison-model";
import {
  streamHexEventSource,
  type ChartSourceSelection,
  type ChartSourceReveal,
} from "./stream-chart-selection";

export default function ReplayFieldChart({
  records,
  replaySession,
  rangeAccess,
  sourceSelection,
  learning,
  onRevealSource,
  onStageComparison,
}: {
  records: readonly CaptureRecord[];
  replaySession: Pick<SessionSnapshot, "sessionId" | "sessionEpoch">;
  rangeAccess?: ReplayChartAccess;
  sourceSelection?: ChartSourceSelection;
  learning?: ProtocolLearningAccess;
  onRevealSource?: ChartSourceReveal;
  onStageComparison?: (
    side: ComparisonSide,
    sample: ReplayComparisonSample,
  ) => void;
}) {
  const { t } = useI18n();
  const id = useId();
  const formKeys = useFormKeys();
  const sources = useMemo(() => replayFieldSources(records), [records]);
  const options = useMemo(() => replaySourceOptions(t, sources), [sources, t]);
  const chosen = useMemo(
    () =>
      sourceSelection &&
      records.find(
        ({ entry }) =>
          entry.kind === "event" &&
          streamHexEventSource(entry.value) ===
            sourceSelection.range.start.source,
      )?.entry,
    [records, sourceSelection],
  );
  const [sourceKey, setSourceKey] = useState("");
  const selection = sourceSelection?.range;
  const [offset, setOffset] = useState(
    () => selection?.start.offset.toString() ?? "",
  );
  const [width, setWidth] = useState(() =>
    selection ? (selection.end.offset - selection.start.offset).toString() : "",
  );
  const [samples, setSamples] = useState<{
    records: readonly CaptureRecord[];
    sourceKey: string;
    inspection: FramingInspection;
  }>();
  const offsetInput = useRef<HTMLInputElement>(null);
  const [sampleError, setSampleError] = useState(false);
  const offsetDraft = useSingleLinePreedit(offset, (text) => {
    setOffset(text);
    setSampleError(false);
  });
  const widthDraft = useSingleLinePreedit(width, (text) => {
    setWidth(text);
    setSampleError(false);
  });
  const composing = offsetDraft.composing || widthDraft.composing;
  const protect = composing && keepComposition;
  const [learningOpen, setLearningOpen] = useState(false);
  const [localDraft, setLocalDraft] = useState(false);
  const [attempt, setAttempt] = useState<{
    records: readonly CaptureRecord[];
    sourceKey: string;
    offset: string;
    width: string;
    result: ReturnType<typeof replayFieldPage>;
  }>();
  const key = sources.has(sourceKey)
    ? sourceKey
    : chosen?.kind === "event"
      ? streamSourceKey(chosen.value)
      : (sources.keys().next().value ?? "");
  const source = sources.get(key);
  const at = parseU64(offset);
  const length = /^\d{1,4}$/.test(width) ? Number(width) : 0;
  const invalidOffset = offset !== "" && at === undefined;
  const invalidWidth = width !== "" && (!length || length > 4096);
  const valid =
    !composing && source && at !== undefined && length >= 1 && length <= 4096;
  const current =
    attempt?.records === records &&
    attempt.sourceKey === key &&
    attempt.offset === offset &&
    attempt.width === width
      ? attempt
      : undefined;
  const outcome = current?.result;
  const retained =
    learning && samples?.records === records && samples.sourceKey === key
      ? samples.inspection
      : undefined;
  if (samples && !retained) setSamples(undefined);
  const learningInspection = retained ?? outcome?.inspection;
  const sampleCount = retained?.frames.length ?? 0;

  const existing = valid
    ? retained?.frames.find((frame) => frame.byteStart === String(at))
    : undefined;
  // 同一起点只保留一条。完全相同的区间不重建分析，修正长度也不占新名额。
  const previousLength = existing
    ? Number(BigInt(existing.byteEnd) - BigInt(existing.byteStart))
    : undefined;
  const duplicate = previousLength === length;
  const full = !existing && sampleCount >= maxLearningSamples;
  const sampleAction = duplicate
    ? t("workbench.learning.sampleAdded")
    : previousLength !== undefined
      ? t("workbench.learning.replaceReplaySample", {
          previous: previousLength,
          bytes: length,
        })
      : full
        ? t("workbench.learning.samplesFull", { limit: maxLearningSamples })
        : t("workbench.learning.addReplaySample");

  function addSample() {
    if (!valid || duplicate || full) return;
    const next = replayFieldPage(records, source, at, length, 1)?.inspection;
    const frame = next?.frames[0];
    if (
      !next ||
      !frame ||
      frame.byteStart !== String(at) ||
      !frameSources(next.target, next.items)(frame)
    ) {
      setSampleError(true);
      return;
    }
    const frames =
      retained?.frames.filter(
        (sample) => sample.byteStart !== frame.byteStart,
      ) ?? [];
    frames.push(frame);
    frames.sort((left, right) =>
      BigInt(left.byteStart) < BigInt(right.byteStart) ? -1 : 1,
    );
    setSamples({ records, sourceKey: key, inspection: { ...next, frames } });
    setSampleError(false);
    setLearningOpen(true);
  }

  function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid) return;
    setAttempt({
      records,
      sourceKey: key,
      offset,
      width,
      result: replayFieldPage(records, source, at, length),
    });
  }

  function stage(side: ComparisonSide) {
    if (composing || !outcome || at === undefined || !onStageComparison) return;
    const sample = projectReplayComparison(outcome, at, length);
    if (sample.frames.length) onStageComparison(side, sample);
  }

  return (
    <div className="@container space-y-2" onKeyDownCapture={guardSummaryEnter}>
      <form
        {...formKeys}
        onSubmit={analyze}
        className="grid min-w-0 grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] items-end gap-2 @[620px]:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_auto]"
      >
        <div
          className="col-span-full grid min-w-0 gap-1 @[620px]:col-span-1"
          {...protect}
        >
          {options.length > 1 ? (
            <label htmlFor={id + "-source"}>
              {t("workbench.fieldChart.rxSource")}
            </label>
          ) : (
            <span>{t("workbench.fieldChart.rxSource")}</span>
          )}
          <div className="flex min-w-0 items-center gap-1">
            {options.length > 1 ? (
              <OptionsSelect
                id={id + "-source"}
                disabled={composing}
                value={key}
                multiline
                className="min-w-0 flex-1"
                onValueChange={(value) => {
                  setSourceKey(value);
                  setSampleError(false);
                }}
                options={options}
              />
            ) : (
              <span className="flex min-h-7 min-w-0 flex-1 items-center font-medium select-text">
                <CompactLabel name={source?.sessionId ?? "—"} />
              </span>
            )}
            {source && (
              <HelpTooltip
                label={t("workbench.fieldChart.sourceDetails")}
                disabled={composing}
              >
                {sourceIdentity(t, source)}
              </HelpTooltip>
            )}
          </div>
        </div>
        <label className="grid min-w-0 gap-1">
          {t("workbench.fieldChart.replayOffset")}
          <SingleTokenInput
            {...offsetDraft.input}
            ref={offsetInput}
            inputMode="numeric"
            aria-invalid={invalidOffset}
            aria-describedby={invalidOffset ? id + "-offset-error" : undefined}
          />
        </label>
        <label className="grid min-w-0 gap-1">
          {t("workbench.framing.fixedLength")}
          <SingleTokenInput
            {...widthDraft.input}
            inputMode="numeric"
            aria-invalid={invalidWidth}
            aria-describedby={invalidWidth ? id + "-width-error" : undefined}
          />
        </label>
        <Button
          type="submit"
          disabled={!valid}
          {...protect}
          className="col-span-full justify-self-start @[620px]:col-span-1"
        >
          {t("workbench.framing.scan")}
        </Button>
        {invalidOffset && (
          <p
            id={id + "-offset-error"}
            className="col-span-full text-sm text-destructive wrap-anywhere"
          >
            {t("workbench.fieldChart.invalidOffset")}
          </p>
        )}
        {invalidWidth && (
          <p
            id={id + "-width-error"}
            className="col-span-full text-sm text-destructive"
          >
            {t("workbench.fieldChart.invalidWidth")}
          </p>
        )}
        {learning && (
          <div className="col-span-full flex flex-wrap gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={!valid}
              aria-disabled={duplicate || full || undefined}
              {...protect}
              onClick={addSample}
            >
              {sampleAction}
            </Button>
            {!!sampleCount && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={composing}
                {...protect}
                onClick={() => {
                  setSamples(undefined);
                  setSampleError(false);
                  offsetInput.current?.focus();
                }}
              >
                {t("workbench.learning.clearReplaySamples")}
              </Button>
            )}
          </div>
        )}
        {learning && sampleError && (
          <p
            role="alert"
            className="col-span-full break-words text-sm text-destructive"
          >
            {t("workbench.learning.invalidReplaySample")}
          </p>
        )}
      </form>
      {current && !outcome ? (
        <p role="alert" className="text-destructive">
          {t("workbench.fieldChart.replayAbsent")}
        </p>
      ) : null}
      {outcome ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="min-w-0 flex-auto text-sm">
            {t(
              outcome.inspection.frames.length === 1
                ? "workbench.fieldChart.replaySingleFrame"
                : "workbench.fieldChart.replayFrames",
              {
                count: outcome.inspection.frames.length,
              },
            )}
            {outcome.gap ? ` · ${t("workbench.fieldChart.replayGap")}` : ""}
            {outcome.limited
              ? ` · ${t("workbench.fieldChart.replayLimit")}`
              : ""}
          </p>
          {onStageComparison && outcome.inspection.frames.length ? (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={composing}
                {...protect}
                onClick={() => stage("baseline")}
              >
                {t("workbench.comparison.stageBaseline")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={composing}
                {...protect}
                onClick={() => stage("candidate")}
              >
                {t("workbench.comparison.stageCandidate")}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      {(learning || localDraft) && (
        <details
          className="min-w-0 rounded-md border p-3"
          open={learningOpen}
          onToggle={(event) => setLearningOpen(event.currentTarget.open)}
        >
          <summary className="cursor-pointer text-sm font-medium">
            {t("workbench.learning.title")}
          </summary>
          <ProtocolLearningTool
            inspection={learningInspection}
            items={learningInspection?.items ?? []}
            access={learning}
            onLocalDraftChange={setLocalDraft}
            onRevealSource={onRevealSource}
          />
        </details>
      )}
      {attempt ? (
        <ProtocolFieldPreview
          frames={outcome?.inspection.frames ?? []}
          inspection={outcome?.inspection}
          replaySession={replaySession}
          replayRange={
            rangeAccess && outcome && at !== undefined
              ? {
                  access: rangeAccess,
                  sourceKey: key,
                  anchor: String(at),
                  width: length,
                }
              : undefined
          }
          sourceSelection={sourceSelection}
          onRevealSource={onRevealSource}
          readOnly
        />
      ) : null}
    </div>
  );
}
