import { selectPlotPoint } from "@/lib/chart-selection";
import { useId, useMemo, useState } from "react";
import { ChartWindowInput } from "@/features/workbench/chart-window-input";
import {
  xyAxis,
  fieldChartNumbers,
} from "@/features/workbench/field-chart-scale";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useI18n } from "@/providers/i18n";
import type { CapturedXyChannel, CapturedXyPair } from "@/lib/xy-capture";
import type { XyPair, XyReport } from "./xy-analysis-model";

const low = 28;
const high = 342;

function coordinates(pairs: XyReport["pairs"]) {
  const points = pairs.flatMap(({ x, y, breakBefore }) => {
    if (x.value === null || y.status === "missing") return [];
    return [
      {
        index: x.index,
        x: Number(x.value),
        y: Number(y.status === "exact" ? y.sample.value : y.value),
        interpolated: y.status === "interpolated",
        breakBefore,
      },
    ];
  });
  if (!points.length) return undefined;
  const horizontal = xyAxis(
    points.map((point) => point.x),
    low,
    high,
  );
  const vertical = xyAxis(
    points.map((point) => point.y),
    high,
    low,
  );
  const placed = points.map((point) => ({
    ...point,
    x: horizontal.position(point.x),
    y: vertical.position(point.y),
  }));
  const trace = placed
    .map(({ index, x, y, breakBefore }, i) => {
      const previous = placed[i - 1];
      const command =
        previous && previous.index === index - 1 && !breakBefore ? "L" : "M";
      return command + x.toFixed(2) + " " + y.toFixed(2);
    })
    .join(" ");
  return { points: placed, trace, horizontal, vertical };
}

function Plot({
  report,
  captured,
  graph,
  selected,
  onSelect,
}: {
  report: XyReport;
  captured?: CapturedXyPair;
  graph: NonNullable<ReturnType<typeof coordinates>>;
  selected: number;
  onSelect(index: number): void;
}) {
  const { t, language } = useI18n();
  const [connect, setConnect] = useState(true);
  const { reading } = useMemo(() => fieldChartNumbers(language), [language]);
  const caption = useId();
  const axes = [
    { name: report.x.sourceId, unit: captured?.x.unit, ...graph.horizontal },
    { name: report.y.sourceId, unit: captured?.y.unit, ...graph.vertical },
  ];
  const active = graph.points.find((p) => p.index === selected);
  const overlap = active
    ? graph.points.filter((p) => p.x === active.x && p.y === active.y).length
    : 0;
  return (
    <figure className="grid min-w-0 content-start gap-2">
      <ToggleGroup
        type="single"
        aria-label={t("plugins.xy.plotStyle")}
        value={connect ? "connected" : "scatter"}
        onValueChange={(value) => {
          if (value) setConnect(value === "connected");
        }}
      >
        <ToggleGroupItem value="connected">
          {t("plugins.xy.trace")}
        </ToggleGroupItem>
        <ToggleGroupItem value="scatter">
          {t("plugins.xy.scatter")}
        </ToggleGroupItem>
      </ToggleGroup>
      <svg
        role="img"
        aria-label={t(
          connect
            ? "workbench.fieldChart.xyLabel"
            : "workbench.fieldChart.scatterLabel",
          { x: report.x.sourceId, y: report.y.sourceId },
        )}
        aria-describedby={caption}
        cursor="crosshair"
        viewBox="0 0 370 370"
        data-surface="artwork"
        className="w-full max-w-56 justify-self-center rounded-md border bg-background text-primary @min-[42rem]/analysis:max-w-[clamp(14rem,38vh,24rem)]"
        onClick={(event) =>
          selectPlotPoint(event, graph.points, onSelect, active)
        }
      >
        <path
          d="M 28 28 H 342 V 342 H 28 Z M 28 106.5 H 342 M 28 185 H 342 M 28 263.5 H 342 M 106.5 28 V 342 M 185 28 V 342 M 263.5 28 V 342"
          fill="none"
          stroke="currentColor"
          opacity="0.18"
        />
        {connect ? (
          <path
            data-xy-trace=""
            d={graph.trace}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
        ) : null}
        {graph.points.map(({ index, x, y, interpolated }) => (
          <circle
            key={index}
            cx={x}
            cy={y}
            r={index === selected ? 6 : 3}
            fill={interpolated ? "var(--background)" : "currentColor"}
            stroke="currentColor"
            strokeWidth={index === selected ? 2.5 : 1.4}
          />
        ))}
      </svg>
      <figcaption
        id={caption}
        className="grid gap-1 wrap-anywhere text-xs tabular-nums"
      >
        {axes.map(({ name, unit, min, max }, index) => (
          <div className="flex flex-wrap justify-between gap-x-2" key={index}>
            <span className="font-medium">
              {index === 0 ? "X" : "Y"} · {name}
              {unit ? " (" + unit + ")" : ""}
            </span>
            <span>
              {reading(min)}
              {min === max ? "" : " – " + reading(max)}
            </span>
          </div>
        ))}
        {graph.points.some((point) => point.interpolated) && (
          <span className="text-muted-foreground">
            {t("plugins.xy.legend")}
          </span>
        )}
        {overlap > 1 && (
          <span>{t("plugins.xy.overlap", { count: overlap })}</span>
        )}
      </figcaption>
    </figure>
  );
}

function Origin({
  point,
  side,
  channel,
}: {
  point: XyPair["x"];
  side: "X" | "Y";
  channel?: CapturedXyChannel;
}) {
  const { t } = useI18n();
  const captured = channel?.samples[point.index];
  const origin =
    captured?.monoNs === point.time && captured.value === point.value
      ? captured.origin
      : undefined;
  return (
    <div className="grid gap-0.5 wrap-anywhere font-mono tabular-nums">
      <p>
        {side} #{point.index + 1} · {point.time} ns ·{" "}
        {point.value ?? t("plugins.xy.missingValue")}
        {origin && point.value !== null && channel?.unit
          ? " " + channel.unit
          : ""}
      </p>
      {origin ? (
        <p className="text-xs text-muted-foreground">
          {t("plugins.xy.captureOrigin", {
            frame: origin.frame,
            event: origin.event,
            start: origin.firstByte,
            end: origin.afterByte,
          })}
          {origin.record !== undefined
            ? " · " + t("plugins.xy.captureRecord", { record: origin.record })
            : null}
        </p>
      ) : null}
    </div>
  );
}

function Evidence({
  pair,
  captured,
}: {
  pair: XyPair;
  captured?: CapturedXyPair;
}) {
  const { t } = useI18n();
  const { y } = pair;
  return (
    <div className="grid gap-1" aria-live="polite">
      <p className="font-medium">
        {t(
          y.status === "missing"
            ? `plugins.xy.reason.${y.reason}`
            : `plugins.xy.status.${y.status}`,
        )}
      </p>
      <Origin point={pair.x} side="X" channel={captured?.x} />
      {y.status === "exact" ? (
        <Origin point={y.sample} side="Y" channel={captured?.y} />
      ) : null}
      {y.status !== "exact" && y.before ? (
        <Origin point={y.before} side="Y" channel={captured?.y} />
      ) : null}
      {y.status !== "exact" && y.after ? (
        <Origin point={y.after} side="Y" channel={captured?.y} />
      ) : null}
      {y.status === "interpolated" ? (
        <p className="wrap-anywhere font-mono tabular-nums">
          {t("plugins.xy.weight", {
            value: y.value,
            numerator: y.fraction.numerator,
            denominator: y.fraction.denominator,
          })}
        </p>
      ) : null}
      {pair.breakBefore ? (
        <p className="text-muted-foreground">{t("plugins.xy.break")}</p>
      ) : null}
    </div>
  );
}

export function XyAnalysisResult({
  report,
  captured,
}: {
  report: XyReport;
  captured?: CapturedXyPair;
}) {
  const { t } = useI18n();
  const id = useId();
  const [selected, setSelected] = useState(0);
  const graph = useMemo(() => coordinates(report.pairs), [report]);
  const pair = report.pairs[selected];
  return (
    <section
      aria-labelledby={id + "-results"}
      className="@container/analysis grid min-w-0 gap-2 border-t pt-3 pb-2"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h4 id={id + "-results"} className="font-semibold">
          {t("plugins.xy.result")}
        </h4>
        <p role="status" className="text-xs text-muted-foreground tabular-nums">
          {t("plugins.xy.counts", {
            total: report.pairs.length,
            valid: graph?.points.length ?? 0,
          })}
        </p>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-2 @min-[42rem]/analysis:gap-5 @min-[42rem]/analysis:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {graph ? (
          <Plot
            report={report}
            captured={captured}
            graph={graph}
            selected={selected}
            onSelect={setSelected}
          />
        ) : (
          <p>{t("workbench.fieldChart.noPairs")}</p>
        )}
        <div className="grid min-w-0 content-start gap-3 border-t pt-3 @min-[42rem]/analysis:border-s @min-[42rem]/analysis:border-t-0 @min-[42rem]/analysis:ps-4 @min-[42rem]/analysis:pt-0">
          {pair && (
            <div className="grid min-w-0 gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Label htmlFor={id + "-pair"}>{t("plugins.xy.point")}</Label>
                <ChartWindowInput
                  id={id + "-pair"}
                  className="w-20 tabular-nums"
                  min={1}
                  max={report.pairs.length}
                  value={selected + 1}
                  onSelect={(n) => setSelected(n - 1)}
                />
                <span className="text-xs text-muted-foreground tabular-nums">
                  / {report.pairs.length}
                </span>
              </div>
              <Evidence pair={pair} captured={captured} />
            </div>
          )}
          <dl className="grid min-w-0 gap-2 border-t pt-2">
            <div>
              <dt className="text-muted-foreground">
                {t("plugins.xy.clocks")}
              </dt>
              <dd className="wrap-anywhere font-mono">
                X {report.x.clockId} / Y {report.y.clockId}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("plugins.xy.rate")}</dt>
              <dd className="wrap-anywhere font-mono tabular-nums">
                {report.clockRate.numerator} / {report.clockRate.denominator}
              </dd>
            </div>
            {report.anchors.length ? (
              <div>
                <dt className="text-muted-foreground">
                  {t("plugins.xy.anchors")}
                </dt>
                {report.anchors.map(({ x, y }) => (
                  <dd key={x} className="wrap-anywhere font-mono">
                    X {x} ns / Y {y} ns
                  </dd>
                ))}
              </div>
            ) : null}
          </dl>
          {captured
            ? (
                [
                  ["X", captured.x],
                  ["Y", captured.y],
                ] as const
              ).map(([axis, channel]) => (
                <p key={axis} className="wrap-anywhere text-muted-foreground">
                  {axis}{" "}
                  {t("plugins.xy.captureClock", {
                    host: channel.host,
                    session: channel.session ?? "—",
                    clock: channel.clock,
                  })}
                </p>
              ))
            : null}
        </div>
      </div>
    </section>
  );
}
