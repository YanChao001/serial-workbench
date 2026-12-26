import { useMemo } from "react";
import { useI18n } from "@/providers/i18n";
import { fieldChartNumbers } from "./field-chart-scale";

export function FieldGapMarkers({ path }: { path: string }) {
  return path ? (
    <path
      data-chart-gaps=""
      d={path}
      className="stroke-destructive"
      strokeDasharray="2 4"
      vectorEffect="non-scaling-stroke"
      strokeWidth="2"
      fill="none"
    />
  ) : null;
}

export function FieldTraceCaption({
  id,
  field,
  unit,
  minimum,
  maximum,
  first,
  last,
}: {
  id: string;
  field: string;
  unit?: string;
  minimum?: number;
  maximum?: number;
  first: number;
  last: number;
}) {
  const { t, language } = useI18n();
  const { reading, count } = useMemo(
    () => fieldChartNumbers(language),
    [language],
  );
  return (
    <div
      id={id}
      className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-xs tabular-nums wrap-anywhere"
    >
      <span className="font-medium">
        {field}
        {unit ? ` (${unit})` : ""}
      </span>
      {minimum !== undefined &&
      maximum !== undefined &&
      Number.isFinite(minimum) &&
      Number.isFinite(maximum) ? (
        <span>
          {first === last
            ? reading(minimum)
            : t("workbench.fieldChart.extent", {
                low: reading(minimum),
                high: reading(maximum),
              })}
        </span>
      ) : (
        <span>{t("workbench.fieldChart.gap")}</span>
      )}
      <span className="text-muted-foreground">
        {first === last
          ? t("workbench.fieldChart.frame", { value: count.format(first) })
          : t("workbench.fieldChart.plotExtent", {
              first: count.format(first),
              last: count.format(last),
            })}
      </span>
    </div>
  );
}
