import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { formatHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { isInitialShortcutPress, isImeKey } from "@/commands/shortcuts";
import { useI18n } from "@/providers/i18n";
import type { FieldReading } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import type { SessionComparisonRow } from "../../../packages/plugin-sdk/examples/reference-protocol-fields/session-comparison";
import type { ReplayComparisonSample } from "./session-comparison-model";
import { dismissWorkbenchPopup } from "./workbench-dialog-exit";

const pageSize = 256;
function describePair(row: SessionComparisonRow) {
  return {
    left: String(row.left?.position ?? "—"),
    right: String(row.right?.position ?? "—"),
  };
}

function hasContentChange(row: SessionComparisonRow) {
  return (
    !row.left || !row.right || Boolean(row.bytes?.count || row.fields?.length)
  );
}

function FrameDetails({
  sample,
  entry,
  offset,
}: {
  offset: number;
  sample: ReplayComparisonSample;
  entry: SessionComparisonRow["left"];
}) {
  const { t } = useI18n();
  const frame = sample.frames.find(
    (value) => value.position === entry?.position,
  );
  if (!frame) return <p>{t("workbench.comparison.unmatched")}</p>;
  const { source, bytes } = frame;
  return (
    <div className="min-w-0 space-y-2 wrap-anywhere">
      <p>
        {t("workbench.comparison.provenance", {
          eventStart: source.eventStart,
          eventEnd: source.eventEnd,
          byteStart: source.byteStart,
          byteEnd: source.byteEnd,
        })}
      </p>
      <p>
        {t("workbench.comparison.records", {
          first: source.firstRecord ?? "—",
          last: source.lastRecord ?? "—",
        })}
      </p>
      {entry?.decodeFailure && (
        <p className="text-destructive">
          {t("workbench.anomalies.decode", { path: entry.decodeFailure })}
        </p>
      )}
      {offset >= bytes.length ? (
        <p>—</p>
      ) : (
        <pre
          key={offset}
          tabIndex={0}
          className="max-h-32 overflow-auto whitespace-pre-wrap rounded border p-2 text-xs"
          data-surface="reading"
        >
          {formatHex(bytes.subarray(offset, offset + pageSize))}
        </pre>
      )}
    </div>
  );
}

export function ComparisonReport({
  names,
  rows,
  baseline,
  candidate,
}: {
  names: { baseline: string; candidate: string };
  baseline: ReplayComparisonSample;
  candidate: ReplayComparisonSample;
  rows: SessionComparisonRow[];
}) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const selected = rows[index];
  const [offset, setOffset] = useState(0);
  const table = useRef<HTMLDivElement>(null);
  const details = useRef<HTMLElement>(null);
  let changes = 0,
    previous = -1,
    next = -1;
  rows.forEach((row, i) => {
    if (!hasContentChange(row)) return;
    changes++;
    if (i < index) previous = i;
    if (i > index && next < 0) next = i;
  });
  const length = Math.max(
    selected?.left?.bytes.length ?? 0,
    selected?.right?.bytes.length ?? 0,
  );
  const end = Math.min(length, offset + pageSize);
  function select(target: number) {
    if (!rows[target]) return;
    if (target !== index) {
      setIndex(target);
      setOffset(0);
    }
    focusRow(target);
  }
  function focusRow(target: number) {
    const button = table.current?.querySelectorAll("button")[target];
    button?.focus({ preventScroll: true });
    button?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function inspect(target: number) {
    if (target !== index) {
      setIndex(target);
      setOffset(0);
    }
    details.current?.focus({ preventScroll: true });
    details.current?.scrollIntoView({ block: "start" });
  }
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      isImeKey(event.nativeEvent)
    )
      return;
    switch (event.key) {
      case "ArrowUp":
        select(index - 1);
        break;
      case "ArrowDown":
        select(index + 1);
        break;
      case "Home":
        select(0);
        break;
      case "End":
        select(rows.length - 1);
        break;
      case "Enter":
        if (isInitialShortcutPress(event.nativeEvent)) inspect(index);
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  }
  useLayoutEffect(() => {
    table.current?.focus({ preventScroll: true });
    table.current?.scrollIntoView({ block: "center" });
  }, []);
  useLayoutEffect(() => {
    const panel = details.current;
    function dismiss(event: Event) {
      event.preventDefault();
      focusRow(index);
    }
    panel?.addEventListener(dismissWorkbenchPopup, dismiss, true);
    return () =>
      panel?.removeEventListener(dismissWorkbenchPopup, dismiss, true);
  }, [index]);
  function describeField({ value, rawHex, checksum }: FieldReading) {
    if (!checksum) return value + " [" + rawHex + "]";
    const status = checksum.valid
      ? t("workbench.fields.checksumValid")
      : t("workbench.fields.checksumExpected", { hex: checksum.expectedHex });
    return rawHex + " (" + status + ")";
  }
  return (
    <section
      className="grid min-w-0 gap-3"
      aria-label={t("workbench.comparison.results")}
    >
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span role="status" className="me-auto tabular-nums">
          {t("workbench.comparison.summary", {
            row: index + 1,
            total: rows.length,
            count: changes,
          })}
        </span>
        <div className="ms-auto flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={previous < 0}
            onClick={() => select(previous)}
          >
            {t("workbench.comparison.prev")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={next < 0}
            onClick={() => select(next)}
          >
            {t("workbench.comparison.next")}
          </Button>
        </div>
      </div>
      <div
        ref={table}
        onKeyDown={onKeyDown}
        aria-description={t("workbench.comparison.keys")}
        role="region"
        aria-label={t("workbench.comparison.frameTable")}
        className="scroll-pt-12 max-h-56 w-full min-w-0 overflow-auto rounded-md border focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        tabIndex={0}
      >
        <table className="w-full min-w-max text-start text-sm tabular-nums">
          <thead>
            <tr className="sticky z-10 top-0 bg-background text-muted-foreground">
              {(["framePair", "bytes", "fields", "time", "match"] as const).map(
                (key) => (
                  <th
                    key={key}
                    scope="col"
                    className="px-3 py-2 text-start font-medium"
                  >
                    {t(`workbench.comparison.${key}`)}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr
                key={i}
                className={i === index ? "border-t bg-primary/10" : "border-t"}
              >
                <td className="px-3 py-1">
                  <Button
                    type="button"
                    tabIndex={-1}
                    variant={i === index ? "secondary" : "ghost"}
                    size="xs"
                    aria-pressed={i === index}
                    aria-label={t(
                      "workbench.comparison.inspect",
                      describePair(row),
                    )}
                    onClick={() => inspect(i)}
                  >
                    {describePair(row).left} → {describePair(row).right}
                  </Button>
                </td>
                <td className="px-3 py-1.5 font-mono">
                  {row.bytes?.count ?? "—"}
                </td>
                <td className="px-3 py-1.5">{row.fields?.length ?? "—"}</td>
                <td className="px-3 py-1.5">
                  {String(row.elapsedDeltaNs ?? "—")}
                </td>
                <td className="px-3 py-1.5">
                  {t(
                    !row.keyAvailable
                      ? "workbench.comparison.noKey"
                      : !row.left || !row.right
                        ? "workbench.comparison.unmatched"
                        : row.repeatedKey
                          ? "workbench.comparison.repeat"
                          : "workbench.comparison.paired",
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {t("workbench.comparison.keys")}
      </p>
      {selected ? (
        <section
          ref={details}
          tabIndex={-1}
          aria-label={t("workbench.comparison.inspect", describePair(selected))}
          className="grid gap-2 min-w-0 scroll-mt-2 rounded-md focus-visible:outline-2 focus-visible:outline-ring"
        >
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <h3 className="me-auto font-medium">
              {t("workbench.comparison.inspect", describePair(selected))}
            </h3>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => select(index)}
            >
              {t("workbench.comparison.back")}
            </Button>
          </div>
          {length > pageSize && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="me-auto tabular-nums" aria-live="polite">
                {t("workbench.comparison.range", { start: offset, end })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={offset === 0}
                onClick={() => {
                  if (offset > 0) setOffset(offset - pageSize);
                }}
              >
                {t("liveCompare.previous")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-disabled={end === length}
                onClick={() => {
                  if (end < length) setOffset(end);
                }}
              >
                {t("liveCompare.next")}
              </Button>
            </div>
          )}
          <div
            key={index}
            className="workbench-form-grid workbench-form-grid-pair"
          >
            <div className="grid min-w-0 content-start gap-1.5 rounded-md border p-3">
              <h4 className="font-medium wrap-anywhere">
                {t("workbench.comparison.baseline")} · {names.baseline}
              </h4>
              <FrameDetails
                sample={baseline}
                entry={selected.left}
                offset={offset}
              />
            </div>
            <div className="grid min-w-0 content-start gap-1.5 rounded-md border p-3">
              <h4 className="font-medium wrap-anywhere">
                {t("workbench.comparison.candidate")} · {names.candidate}
              </h4>
              <FrameDetails
                sample={candidate}
                entry={selected.right}
                offset={offset}
              />
            </div>
          </div>
          <div className="text-sm">
            <h4 className="font-medium">
              {t("workbench.comparison.byteRanges")}
            </h4>
            <p
              key={index}
              className="max-h-20 overflow-auto wrap-anywhere font-mono"
            >
              {selected.bytes?.ranges
                .map(({ start, end }) => "[" + start + ", " + end + ")")
                .join(" · ") || "—"}
            </p>
          </div>
          {selected.fields?.length ? (
            <div
              key={"fields-" + index}
              className="max-h-40 overflow-auto text-sm"
            >
              <h4 className="font-medium">
                {t("workbench.comparison.fieldDetails")}
              </h4>
              <ul>
                {selected.fields.map(({ id, left, right }) => (
                  <li className="wrap-anywhere" key={id}>
                    {id} · {describeField(left)} → {describeField(right)}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}
    </section>
  );
}
