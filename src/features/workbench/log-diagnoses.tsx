import { useId, useLayoutEffect, useMemo, useState } from "react";
import type { RawEvent, StreamItem, Target } from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { sliceRawBytes } from "./stream-model";
import { useSessionAnnotations } from "./use-session-annotations";
import type { AnnotationSource } from "./session-annotations";

const prefix = "SWB-DIAG/1 ";
function nonblank(value: unknown): value is string {
  return typeof value === "string" && !!value.trim() && !/\p{Cc}/u.test(value);
}
export function parseDiagnosis(text: string) {
  if (!text.startsWith(prefix)) return;
  try {
    const value: unknown = JSON.parse(text.slice(prefix.length));
    return diagnosisFields(value);
  } catch {
    // Unrecognized annotations remain plain text.
  }
}
export function diagnosisFields(value: unknown) {
  if (
    value &&
    typeof value === "object" &&
    Object.keys(value).length === 2 &&
    "cause" in value &&
    nonblank(value.cause) &&
    "steps" in value &&
    Array.isArray(value.steps) &&
    value.steps.length > 0 &&
    value.steps.length <= 5 &&
    value.steps.every(nonblank)
  )
    return { cause: value.cause, steps: value.steps };
}

export function AnnotationText({ text }: { text: string }) {
  const diagnosis = parseDiagnosis(text);
  if (!diagnosis) return <bdi>{text}</bdi>;
  return <DiagnosisText diagnosis={diagnosis} />;
}
export function DiagnosisText({
  diagnosis,
}: {
  diagnosis: NonNullable<ReturnType<typeof diagnosisFields>>;
}) {
  const { t } = useI18n();
  return (
    <span className="grid min-w-0 gap-1 wrap-anywhere">
      <span>
        <strong>{t("workbench.diagnosisCause")}</strong> ·{" "}
        <bdi>{diagnosis.cause}</bdi>
      </span>
      <DiagnosisSteps steps={diagnosis.steps} />
    </span>
  );
}

function DiagnosisSteps({ steps }: { steps: readonly string[] }) {
  const { t } = useI18n();
  return (
    <span className="grid min-w-0 gap-1 wrap-anywhere">
      <span className="text-muted-foreground">
        {t("workbench.diagnosisSteps")}
      </span>
      {steps.map((step, i) => (
        <span key={i}>
          {i + 1}. <bdi>{step}</bdi>
        </span>
      ))}
    </span>
  );
}

export function LogDiagnoses({
  read,
  target,
  instanceEpoch,
  items,
}: {
  read: AnnotationSource["read"];
  target: Target;
  instanceEpoch: string;
  items: readonly StreamItem[];
}) {
  const { t } = useI18n();
  const { reading, refresh, result } = useSessionAnnotations(
    read,
    target,
    "manual",
  );
  const notes = useMemo(
    () =>
      result?.items.flatMap((note) => {
        const diagnosis = parseDiagnosis(note.text);
        return diagnosis
          ? [{ eventSeq: note.eventSeq, actorId: note.actorId, diagnosis }]
          : [];
      }),
    [result],
  );
  const statusId = useId();
  return (
    <section className="grid min-w-0 gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-busy={reading}
          aria-disabled={reading || undefined}
          aria-describedby={statusId}
          className="aria-busy:cursor-wait aria-busy:opacity-100"
          onKeyDown={guardActionEnter}
          onClick={refresh}
        >
          {t("workbench.diagnosisLoad")}
        </Button>
        <span
          id={statusId}
          role="status"
          className="text-xs text-muted-foreground empty:hidden"
        >
          {reading
            ? t("common.loading")
            : result?.issue
              ? t(`workbench.${result.issue}`)
              : notes
                ? notes.length
                  ? t("workbench.diagnosisCount", { count: notes.length })
                  : t("workbench.diagnosisEmpty")
                : null}
        </span>
      </div>
      {notes?.map(({ actorId, eventSeq, diagnosis }, i) => (
        <details key={i} className="min-w-0 wrap-anywhere">
          <summary
            className="cursor-pointer text-xs"
            onKeyDown={guardActionEnter}
          >
            {t("workbench.locationEvent")} {eventSeq} · <bdi>{actorId}</bdi>
            <span className="block text-sm font-medium">
              <bdi>{diagnosis.cause}</bdi>
            </span>
          </summary>
          <div className="grid min-w-0 gap-2 p-2">
            <Evidence
              items={items}
              target={target}
              instanceEpoch={instanceEpoch}
              seq={eventSeq}
            />
            <DiagnosisSteps steps={diagnosis.steps} />
          </div>
        </details>
      ))}
    </section>
  );
}

function Evidence({
  items,
  target,
  instanceEpoch,
  seq,
}: {
  items: readonly StreamItem[];
  target: Target;
  instanceEpoch: string;
  seq: string;
}) {
  const { t } = useI18n();
  const sampleId = useId();
  const [index, setIndex] = useState<number>();
  const { hostId, sessionId, sessionEpoch } = target;
  const matches = useMemo(
    () => (entry: StreamItem | undefined) =>
      entry?.kind === "source" &&
      entry.event.eventSeq === seq &&
      entry.event.hostId === hostId &&
      entry.event.instanceEpoch === instanceEpoch &&
      entry.event.sessionId === sessionId &&
      entry.event.sessionEpoch === sessionEpoch,
    [hostId, sessionId, sessionEpoch, instanceEpoch, seq],
  );
  const item = index === undefined ? undefined : items[index];
  // 仅点开时查找。历史窗口前移后按完整来源重新定位，已淘汰的样本不再跟随新数据扫描。
  useLayoutEffect(() => {
    if (index !== undefined && index >= 0 && !matches(item))
      setIndex(items.findIndex(matches));
  }, [index, item, items, matches]);
  const preview = useMemo(
    () =>
      item?.kind === "source" && matches(item)
        ? rawSample(item.event)
        : undefined,
    [item, matches],
  );
  return (
    <div className="grid min-w-0 gap-1">
      <Button
        type="button"
        variant="link"
        size="sm"
        aria-controls={sampleId}
        aria-expanded={!!preview}
        onKeyDown={guardActionEnter}
        onClick={() => setIndex(preview ? undefined : items.findIndex(matches))}
      >
        {t(
          preview
            ? "workbench.diagnosisHideSample"
            : "workbench.diagnosisSample",
        )}
      </Button>
      <div id={sampleId} className="min-w-0 empty:hidden">
        {preview ? (
          <code className="block select-text wrap-anywhere">{preview}</code>
        ) : index !== undefined ? (
          <p role="status">{t("workbench.locationUnavailable")}</p>
        ) : null}
      </div>
    </div>
  );
}
export function rawSample(event: RawEvent) {
  if (event.kind === "rx" || event.kind === "tx") {
    const { byteStart, byteEnd, bytesBase64 } = event.payload;
    const length = BigInt(byteEnd) - BigInt(byteStart);
    const bytes = sliceRawBytes(
      bytesBase64,
      length,
      0,
      Math.min(64, Number(length)),
    );
    if (bytes?.length)
      return `${event.kind.toUpperCase()} [${byteStart}, ${byteEnd}) · ${formatHex(bytes)}${length > 64n ? " …" : ""}`;
  }
}
