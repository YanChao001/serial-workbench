import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/providers/i18n";
import { WorkbenchIconButton } from "./workbench-icon-button";
import {
  replayChartFrameCapacity,
  replayChartSegments,
  replayChartWindow,
  type ReplayChartColumns,
  type ReplayChartInput,
} from "./replay-range-chart-model";
import {
  loadReplayChart,
  type ReplayChartAccess,
} from "./replay-range-chart-reader";
import { sampleFieldTrace } from "./field-chart-trace";

type RangeInput = Omit<ReplayChartInput, "count">;
type LoadState =
  | { kind: "loading"; length: number }
  | { kind: "loaded"; columns: ReplayChartColumns }
  | { kind: "error" };

export function ReplayRangeChart({
  access,
  input,
}: {
  access: ReplayChartAccess;
  input: RangeInput;
}) {
  const { t, language } = useI18n();
  const limit = replayChartFrameCapacity(input.width);
  const [count, setCount] = useState(() => String(Math.min(limit, 32_768)));
  const [load, setLoad] = useState<LoadState>();
  const pending = useRef<AbortController | null>(null);
  const requested = /^[1-9]\d{0,6}$/.test(count) ? Number(count) : 0;
  const loading = load?.kind === "loading";
  const format = new Intl.NumberFormat(language);

  useEffect(() => () => pending.current?.abort(), [access]);

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setLoad(undefined);
  }

  async function scan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || !requested || requested > limit) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoad({ kind: "loading", length: 0 });
    const { signal } = controller;
    try {
      const columns = await loadReplayChart(
        access,
        { ...input, count: requested },
        signal,
        (length) => {
          if (!signal.aborted) setLoad({ kind: "loading", length });
        },
      );
      if (!signal.aborted) setLoad({ kind: "loaded", columns });
    } catch {
      if (!signal.aborted) setLoad({ kind: "error" });
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  const result = load?.kind === "loaded" ? load.columns : undefined;
  // 整段扫描的累计值与绘制窗口无关，校验或解码失败的帧不重复计入无效读数。
  const issues = result
    ? (
        [
          [
            "workbench.fieldChart.rangeMissingSlots",
            result.length - result.completeFrames,
          ],
          ["workbench.fieldChart.checksumFailures", result.checksumFailures],
          ["workbench.fieldChart.decodeFailures", result.decodeFailures],
          [
            "workbench.fieldChart.liveInvalid",
            result.completeFrames -
              result.checksumFailures -
              result.decodeFailures -
              result.valid,
          ],
        ] as const
      ).filter(([, count]) => count > 0)
    : [];
  return (
    <details
      className="rounded-md border p-3"
      onToggle={(event) => {
        if (!event.currentTarget.open && pending.current) cancel();
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.fieldChart.archiveRange")}
      </summary>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={scan}>
        <label className="grid gap-1 text-sm">
          {t("workbench.fieldChart.rangeCount", { max: format.format(limit) })}
          <Input
            className="w-40"
            inputMode="numeric"
            maxLength={7}
            value={count}
            disabled={loading}
            onChange={(event) => setCount(event.currentTarget.value)}
          />
        </label>
        <Button
          type="submit"
          variant="outline"
          disabled={loading || requested < 1 || requested > limit}
        >
          {t("workbench.fieldChart.plotRange")}
        </Button>
        {loading && (
          <Button type="button" variant="ghost" onClick={cancel}>
            {t("common.cancel")}
          </Button>
        )}
      </form>
      <div
        className="mt-2 min-h-5 text-sm text-muted-foreground tabular-nums"
        role="status"
      >
        {loading &&
          t("workbench.fieldChart.rangeLoading", {
            count: format.format(load.length),
          })}
        {result &&
          (result.length
            ? t("workbench.fieldChart.rangeResult", {
                count: format.format(result.length),
                valid: format.format(result.valid),
              })
            : t("workbench.fieldChart.replayAbsent"))}
        {result?.boundary && (
          <span> · {t("workbench.fieldChart.replayGap")}</span>
        )}
        {load?.kind === "error" && (
          <span className="text-destructive">
            {t("workbench.fieldChart.rangeError")}
          </span>
        )}
      </div>
      {issues.length > 0 && (
        <ul className="flex flex-wrap gap-x-3 text-sm tabular-nums">
          {issues.map(([key, count]) => (
            <li key={key}>{t(key, { count: format.format(count) })}</li>
          ))}
        </ul>
      )}
      {result && result.length > 0 && (
        <RangePlot columns={result} input={input} />
      )}
    </details>
  );
}

function RangePlot({
  columns,
  input,
}: {
  columns: ReplayChartColumns;
  input: RangeInput;
}) {
  const { t, language } = useI18n();
  const [windowStart, setWindowStart] = useState(0);
  const [cursor, setCursor] = useState(0);
  const { end, x, plot } = useMemo(() => {
    const { segments, min, max, scale, end } = replayChartSegments(
      columns,
      windowStart,
    );
    const first = min / scale;
    const range = max / scale - first;
    const x = (index: number) =>
      16 + ((index - windowStart) * 608) / Math.max(end - windowStart - 1, 1);
    const y = (value: number) =>
      range === 0 ? 80 : 144 - ((value / scale - first) * 128) / range;
    const plot = sampleFieldTrace(segments, 640, scale).map((segment) => (
      <g key={segment[0]!.index}>
        {segment.length === 1 ? (
          <circle
            cx={x(segment[0]!.index)}
            cy={y(segment[0]!.value)}
            r="2"
            fill="currentColor"
          />
        ) : (
          <polyline
            points={segment
              .map(({ index, value }) => `${x(index)},${y(value)}`)
              .join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        )}
      </g>
    ));
    return { end, x, plot };
  }, [columns, windowStart]);
  const value = columns.values[cursor]!;
  const begin = BigInt(input.anchor) + BigInt(cursor * input.width);
  const last = columns.lastRecords[cursor]!;
  const first = columns.firstRecords[cursor]!;
  const format = new Intl.NumberFormat(language, {
    maximumSignificantDigits: 8,
  });

  function shift(nextWindow: number) {
    setWindowStart(nextWindow);
    setCursor(nextWindow);
  }

  return (
    <div className="mt-3 grid gap-2 text-sm">
      <div className="flex flex-wrap items-center gap-1">
        <WorkbenchIconButton
          label={t("workbench.fieldChart.rangePrevious")}
          disabled={windowStart === 0}
          onClick={() => shift(windowStart - replayChartWindow)}
        >
          <ChevronLeft aria-hidden="true" />
        </WorkbenchIconButton>
        <WorkbenchIconButton
          label={t("workbench.fieldChart.rangeNext")}
          disabled={end === columns.length}
          onClick={() => shift(end)}
        >
          <ChevronRight aria-hidden="true" />
        </WorkbenchIconButton>
        <label className="ml-1 flex items-center gap-2">
          {t("workbench.fieldChart.rangeWindow")}
          <Input
            className="w-25 tabular-nums"
            type="number"
            min={1}
            max={Math.ceil(columns.length / replayChartWindow)}
            value={Math.floor(windowStart / replayChartWindow) + 1}
            onChange={(event) => {
              const next =
                (event.currentTarget.valueAsNumber - 1) * replayChartWindow;
              if (Number.isInteger(next) && next >= 0 && next < columns.length)
                shift(next);
            }}
          />
        </label>
        <span className="ml-auto tabular-nums">
          {format.format(windowStart + 1)}–{format.format(end)}
        </span>
      </div>
      <svg
        role="img"
        aria-label={t("workbench.fieldChart.plotLabel")}
        viewBox="0 0 640 160"
        data-surface="artwork"
        className="w-full rounded border text-primary"
        onPointerDown={(event) => {
          const { left, width } = event.currentTarget.getBoundingClientRect();
          if (!width) return;
          const ratio = Math.max(
            0,
            Math.min(1, (((event.clientX - left) * 640) / width - 16) / 608),
          );
          setCursor(windowStart + Math.round(ratio * (end - windowStart - 1)));
        }}
      >
        <line
          x1={x(cursor)}
          x2={x(cursor)}
          y1="4"
          y2="156"
          stroke="currentColor"
          strokeDasharray="3 4"
          opacity="0.65"
        />
        {plot}
      </svg>
      <label className="grid gap-1">
        {t("workbench.fieldChart.cursor")}
        <input
          type="range"
          min={windowStart}
          max={end - 1}
          value={cursor}
          aria-valuetext={t("workbench.fieldChart.frame", {
            value: cursor + 1,
          })}
          onChange={(event) => setCursor(event.currentTarget.valueAsNumber)}
        />
      </label>
      <div className="grid gap-1 break-words tabular-nums" aria-live="polite">
        <span>
          {t("workbench.fieldChart.frame", {
            value: format.format(cursor + 1),
          })}{" "}
          · {input.field} ·{" "}
          {Number.isFinite(value)
            ? format.format(value)
            : t("workbench.fieldChart.gap")}
        </span>
        {first > 0n && (
          <span className="text-muted-foreground">
            {t("workbench.fieldChart.rangeOrigin", {
              records: first === last ? String(first) : `${first}–${last}`,
              start: String(begin),
              end: String(begin + BigInt(input.width)),
            })}
          </span>
        )}
      </div>
    </div>
  );
}
