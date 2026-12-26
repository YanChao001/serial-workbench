import { selectPlotPoint } from "@/lib/chart-selection";
import { useId, useMemo } from "react";
import { useI18n } from "@/providers/i18n";
import { xyAxis, fieldChartNumbers } from "./field-chart-scale";
import { fieldChartPairs, type FieldChartFrame } from "./field-chart-model";

const left = 24;
const right = 620;
const top = 16;
const bottom = 150;

export function FieldXyPlot({
  entries,
  start,
  selected,
  xField,
  xUnit,
  yField,
  yUnit,
  connect,
  onSelect,
}: {
  entries: readonly FieldChartFrame[];
  start: number;
  selected: number;
  xField: string;
  xUnit?: string;
  yField: string;
  yUnit?: string;
  connect: boolean;
  onSelect: (frameIndex: number) => void;
}) {
  const { t, language } = useI18n();
  const { reading } = useMemo(() => fieldChartNumbers(language), [language]);
  const caption = useId();
  const graph = useMemo(() => {
    const segments = fieldChartPairs(entries, start, xField, yField);
    const points = segments.flat();
    if (!points.length) return;
    const x = xyAxis(
      points.map((point) => point.x),
      left,
      right,
    );
    const y = xyAxis(
      points.map((point) => point.y),
      bottom,
      top,
    );
    const positioned = segments.map((segment) =>
      segment.map((point) => ({
        index: point.index,
        x: x.position(point.x),
        y: y.position(point.y),
      })),
    );
    return { positioned, plotPoints: positioned.flat(), x, y };
  }, [entries, start, xField, yField]);
  if (!graph) return <p>{t("workbench.fieldChart.noPairs")}</p>;
  const { positioned, plotPoints, x, y } = graph;
  const active = plotPoints.find((point) => point.index === selected);
  const extent = (min: number, max: number, unit?: string) =>
    `${min === max ? reading(min) : reading(min) + " – " + reading(max)}${unit ? " " + unit : ""}`;

  return (
    <>
      <svg
        role="img"
        aria-label={t(
          connect
            ? "workbench.fieldChart.xyLabel"
            : "workbench.fieldChart.scatterLabel",
          { x: xField, y: yField },
        )}
        aria-describedby={caption}
        cursor="crosshair"
        viewBox="0 0 640 166"
        data-surface="artwork"
        className="w-full rounded border text-primary"
        onClick={(event) =>
          selectPlotPoint(event, plotPoints, onSelect, active)
        }
      >
        <path
          d={`M ${left} ${top} V ${bottom} H ${right}`}
          fill="none"
          stroke="currentColor"
          opacity="0.45"
        />
        {connect
          ? positioned
              .filter((segment) => segment.length > 1)
              .map((segment) => (
                <polyline
                  key={segment[0]!.index}
                  points={segment
                    .map((point) => `${point.x},${point.y}`)
                    .join(" ")}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                />
              ))
          : null}
        {plotPoints.map((point) => (
          <circle
            key={point.index}
            cx={point.x}
            cy={point.y}
            r={point === active ? "6" : "3"}
            fill="currentColor"
          />
        ))}
      </svg>
      <p
        id={caption}
        className="wrap-anywhere text-xs text-muted-foreground tabular-nums"
      >
        {t("workbench.fieldChart.pairExtents", {
          x: extent(x.min, x.max, xUnit),
          y: extent(y.min, y.max, yUnit),
          count: plotPoints.length,
        })}
      </p>
    </>
  );
}
