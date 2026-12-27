import { selectPlotFrame } from "@/lib/chart-selection";
import { ChartFrameCursor } from "./chart-frame-cursor";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useFormKeys } from "./use-form-keys";
import { SingleTokenInput } from "./single-token-input";
import { ChartFrameJump, ChartWindowInput } from "./chart-window-input";
import { useI18n } from "@/providers/i18n";
import { FieldGapMarkers, FieldTraceCaption } from "./field-trace-caption";
import {
  chartGapPath,
  chartFrameX,
  fieldAxis,
  fieldChartNumbers,
} from "./field-chart-scale";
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
  | { kind: "loaded"; columns: ReplayChartColumns; requested: number }
  | { kind: "error" };

export function ReplayRangeChart({
  access,
  unit,
  input,
}: {
  access: ReplayChartAccess;
  unit?: string;
  input: RangeInput;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const formKeys = useFormKeys();
  const limit = replayChartFrameCapacity(input.width, BigInt(input.anchor));
  const [count, setCount] = useState(() => String(Math.min(limit, 32_768)));
  const [load, setLoad] = useState<LoadState>();
  const pending = useRef<AbortController | null>(null);
  const requested = /^[1-9]\d{0,6}$/.test(count) ? Number(count) : 0;
  const loading = load?.kind === "loading";
  const invalid = count !== "" && (!requested || requested > limit);
  const previous =
    load?.kind === "loaded" && load.requested !== requested
      ? load.requested
      : undefined;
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
      if (!signal.aborted) setLoad({ kind: "loaded", columns, requested });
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
      <form
        {...formKeys}
        className="mt-3 flex flex-wrap items-end gap-2"
        onSubmit={scan}
      >
        <label className="grid gap-1 text-sm">
          {t("workbench.fieldChart.rangeCount", { max: format.format(limit) })}
          <SingleTokenInput
            className="w-40"
            inputMode="numeric"
            aria-invalid={invalid}
            aria-describedby={
              invalid ? id + "-error" : previous ? id + "-previous" : undefined
            }
            value={count}
            disabled={loading}
            onValueChange={setCount}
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
      {invalid && (
        <p id={id + "-error"} className="mt-1 text-sm text-destructive">
          {t("workbench.fieldChart.invalidCount", {
            max: format.format(limit),
          })}
        </p>
      )}
      {previous && (
        <p id={id + "-previous"} className="mt-1 text-sm font-medium">
          {t("workbench.fieldChart.previousScan", {
            count: format.format(previous),
          })}
        </p>
      )}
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
      {result && result.length > 0 && (
        <RangePlot
          columns={result}
          input={input}
          unit={unit}
          issues={issues.map(([key, count]) =>
            t(key, { count: format.format(count) }),
          )}
        />
      )}
    </details>
  );
}

function RangePlot({
  columns,
  issues,
  unit,
  input,
}: {
  columns: ReplayChartColumns;
  issues: string[];
  unit?: string;
  input: RangeInput;
}) {
  const { t, language } = useI18n();
  const caption = useId();
  const [cursor, setCursor] = useState(0);
  const thumb = useRef<HTMLInputElement>(null);
  const focusFrom = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (focusFrom.current && focusFrom.current === document.activeElement)
      thumb.current?.focus();
    focusFrom.current = null;
  }, [cursor]);

  const page = Math.floor(cursor / replayChartWindow);
  const windowStart = page * replayChartWindow;
  const { end, x, plot, min, max, markers } = useMemo(() => {
    const { segments, min, max, scale, end } = replayChartSegments(
      columns,
      windowStart,
    );
    const x = (index: number) => chartFrameX(index, windowStart, end);
    // 只标窗口内缺失帧位的起点。完整帧即使校验失败，也不当作没有接收到。
    const markers =
      columns.firstMissing === undefined
        ? ""
        : chartGapPath(windowStart, end, (i) =>
            columns.firstRecords[i] === 0n &&
            (i === windowStart || columns.firstRecords[i - 1] !== 0n)
              ? i
              : undefined,
          );
    const y = fieldAxis(min, max, 144, 16);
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
    return { end, x, plot, min, max, markers };
  }, [columns, windowStart]);
  const value = columns.values[cursor]!;
  const begin = BigInt(input.anchor) + BigInt(cursor * input.width);
  const last = columns.lastRecords[cursor]!;
  const first = columns.firstRecords[cursor]!;
  const { count: format, reading } = useMemo(
    () => fieldChartNumbers(language),
    [language],
  );

  function jumpToFrame(index: number, trigger: HTMLElement) {
    if (index === cursor) thumb.current?.focus();
    else {
      // 先更新滑块范围和读数，避免读屏报出上一窗口的帧号。
      focusFrom.current = trigger;
      setCursor(index);
    }
  }

  return (
    <div className="mt-2 grid min-w-0 gap-2 text-sm">
      {issues.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
          {issues.map((issue) => (
            <span key={issue}>{issue}</span>
          ))}
          {columns.firstMissing !== undefined && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={(event) =>
                jumpToFrame(columns.firstMissing!, event.currentTarget)
              }
            >
              {t("workbench.fieldChart.firstMissing", {
                frame: format.format(columns.firstMissing + 1),
              })}
            </Button>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1">
        <WorkbenchIconButton
          label={t("workbench.fieldChart.rangePrevious")}
          disabled={windowStart === 0}
          onClick={() => setCursor(windowStart - replayChartWindow)}
        >
          <ChevronLeft aria-hidden="true" />
        </WorkbenchIconButton>
        <WorkbenchIconButton
          label={t("workbench.fieldChart.rangeNext")}
          disabled={end === columns.length}
          onClick={() => setCursor(end)}
        >
          <ChevronRight aria-hidden="true" />
        </WorkbenchIconButton>
        <label className="ml-1 flex items-center gap-2">
          {t("workbench.fieldChart.rangeWindow")}
          <ChartWindowInput
            className="w-25 tabular-nums"
            min={1}
            max={Math.ceil(columns.length / replayChartWindow)}
            value={page + 1}
            onSelect={(next) => setCursor((next - 1) * replayChartWindow)}
          />
        </label>
        <ChartFrameJump first={1} last={columns.length} onJump={jumpToFrame} />
      </div>
      <FieldTraceCaption
        id={caption}
        field={input.field}
        unit={unit}
        minimum={min}
        maximum={max}
        first={windowStart + 1}
        last={end}
      />
      <svg
        role="img"
        aria-describedby={caption}
        cursor="crosshair"
        aria-label={t("workbench.fieldChart.plotLabel")}
        viewBox="0 0 640 160"
        data-surface="artwork"
        className="w-full rounded border text-primary"
        onClick={(event) => selectPlotFrame(event, windowStart, end, setCursor)}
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
        <FieldGapMarkers path={markers} />
      </svg>
      <ChartFrameCursor
        mode="range"
        inputRef={thumb}
        total={columns.length}
        min={windowStart}
        max={end - 1}
        value={cursor}
        onSelect={setCursor}
        readout={[
          t("workbench.fieldChart.frame", { value: format.format(cursor + 1) }),
          input.field,
          Number.isFinite(value)
            ? `${reading(value)}${unit ? " " + unit : ""}`
            : t(
                first === 0n
                  ? "workbench.fieldChart.missingHere"
                  : "workbench.fieldChart.gap",
              ),
        ].join(" · ")}
        origin={
          first > 0n
            ? t("workbench.fieldChart.rangeOrigin", {
                records: first === last ? String(first) : `${first}–${last}`,
                start: String(begin),
                end: String(begin + BigInt(input.width)),
              })
            : undefined
        }
      />
    </div>
  );
}
