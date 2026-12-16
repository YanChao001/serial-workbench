import { useEffect, useState } from "react";
import type {
  RawEvent,
  SessionAnnotation,
  StreamItem,
  Target,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { nativeErrorCode } from "@/lib/native-error";
import { sliceRawBytes } from "./stream-model";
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
      <span className="text-muted-foreground">
        {t("workbench.diagnosisSteps")}
      </span>
      {diagnosis.steps.map((step, i) => (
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
  const [revision, setRevision] = useState(0);
  const [notes, setNotes] = useState<SessionAnnotation[]>([]);
  const [issue, setIssue] = useState<"annotationFailed" | "annotationDenied">();
  const [loading, setLoading] = useState(false);
  const { hostId, id, sessionId, sessionEpoch, kind } = target;
  useEffect(() => {
    if (!revision) return;
    const controller = new AbortController();
    const { signal } = controller;
    void read({ hostId, id, kind, sessionId, sessionEpoch }, signal).then(
      (result) => {
        if (signal.aborted) return;
        setNotes(result.filter((note) => parseDiagnosis(note.text)).reverse());
        setLoading(false);
      },
      (error) => {
        if (signal.aborted) return;
        setIssue(
          nativeErrorCode(error) === "PERMISSION_DENIED"
            ? "annotationDenied"
            : "annotationFailed",
        );
        setLoading(false);
      },
    );
    return () => controller.abort();
  }, [read, hostId, id, kind, sessionId, sessionEpoch, revision]);
  return (
    <section className="grid min-w-0 gap-2 text-sm">
      <Button
        type="button"
        variant="outline"
        disabled={loading}
        onClick={() => {
          setNotes([]);
          setIssue(undefined);
          setLoading(true);
          setRevision((r) => r + 1);
        }}
      >
        {t("workbench.diagnosisLoad")}
      </Button>
      <span
        role="status"
        className="text-xs text-muted-foreground empty:hidden"
      >
        {issue
          ? t(`workbench.${issue}`)
          : revision && !loading && !notes.length
            ? t("workbench.diagnosisEmpty")
            : null}
      </span>
      {notes.map(({ actorId, eventSeq, text }, i) => (
        <details
          key={i}
          className="min-w-0 rounded-md border p-2 wrap-anywhere"
        >
          <summary className="cursor-pointer">
            {t("workbench.locationEvent")} {eventSeq} · <bdi>{actorId}</bdi>
          </summary>
          <Evidence
            items={items}
            target={target}
            instanceEpoch={instanceEpoch}
            seq={eventSeq}
          />
          <AnnotationText text={text} />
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
  // Only search on request. Recheck the slot when the history window moves.
  const [index, setIndex] = useState<number>();
  const matches = (entry: StreamItem) =>
    entry.kind === "source" &&
    entry.event.eventSeq === seq &&
    entry.event.hostId === target.hostId &&
    entry.event.instanceEpoch === instanceEpoch &&
    entry.event.sessionId === target.sessionId &&
    entry.event.sessionEpoch === target.sessionEpoch;
  const item = index === undefined ? undefined : items[index];
  const preview =
    item?.kind === "source" && matches(item) && rawSample(item.event);
  if (preview) return <code className="block py-2">{preview}</code>;
  return (
    <div>
      <Button
        type="button"
        variant="link"
        onClick={() => setIndex(items.findIndex(matches))}
      >
        {t("workbench.diagnosisSample")}
      </Button>
      {index !== undefined && (
        <p role="status">{t("workbench.locationUnavailable")}</p>
      )}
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
