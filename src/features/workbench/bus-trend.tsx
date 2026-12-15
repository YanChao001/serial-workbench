import { useId, useState } from "react";
import { OptionsSelect } from "@/components/options-select";
import { useI18n } from "@/providers/i18n";
import type { busRates } from "./bus-load-model";

const metrics = ["received", "accepted", "frames", "errors"] as const;
type Metric = (typeof metrics)[number];

type TrendRow = { range: string; rates: ReturnType<typeof busRates> };
export function BusTrend({
  rows,
  number,
  percent,
}: {
  rows: TrendRow[];
  number: Intl.NumberFormat;
  percent: Intl.NumberFormat;
}) {
  const { t } = useI18n();
  const id = useId();
  const [metric, setMetric] = useState<Metric>("received");
  const [selected, setSelected] = useState(0);
  const values = rows.map((row) => row.rates[metric]);
  const peak =
    metric === "errors"
      ? 1
      : Math.max(...values.map((value) => Number(value ?? 0)));
  const label = t(`workbench.busLoad.${metric}`);
  const describe = (index: number) => {
    const value = values[index];
    const reading =
      value === undefined
        ? t("workbench.busLoad.noRate")
        : metric === "errors"
          ? percent.format(value)
          : number.format(value);
    return rows[index]!.range + " ms · " + label + " · " + reading;
  };
  const active = Math.min(selected, rows.length - 1);
  return (
    <div className="grid min-w-0 gap-2 rounded-md border bg-muted/20 p-2 text-xs tabular-nums">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={id}>{t("workbench.busLoad.metric")}</label>
        <OptionsSelect
          id={id}
          value={metric}
          options={metrics.map((value) => ({
            value,
            label: t(`workbench.busLoad.${value}`),
          }))}
          onValueChange={(value) => {
            const next = metrics.find((key) => key === value);
            if (next) setMetric(next);
          }}
        />
        <span className="font-medium">{describe(active)}</span>
      </div>
      <div
        className="flex h-16 items-stretch border-b"
        role="group"
        aria-label={t("workbench.busLoad.trend")}
      >
        {values.map((value, index) => (
          <button
            type="button"
            data-slot="bus-window"
            key={rows[index]!.range}
            aria-label={describe(index)}
            aria-pressed={index === active}
            tabIndex={index === active ? 0 : -1}
            className="relative flex min-w-0 flex-1 cursor-pointer items-end justify-center hover:bg-primary/10 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary/15"
            onFocus={() => setSelected(index)}
            onClick={() => setSelected(index)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowLeft"
                  ? index - 1
                  : event.key === "ArrowRight"
                    ? index + 1
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? rows.length - 1
                        : undefined;
              if (next === undefined) return;
              event.preventDefault();
              const target = event.currentTarget.parentElement?.children[next];
              if (target instanceof HTMLButtonElement) target.focus();
            }}
          >
            {value === undefined ? (
              <span
                aria-hidden="true"
                className="my-auto h-px w-4/5 max-w-3 bg-muted-foreground"
              />
            ) : (
              <span
                aria-hidden="true"
                className="w-4/5 max-w-24 min-h-px bg-primary"
                style={{
                  height: (peak ? (100 * Number(value)) / peak : 0) + "%",
                }}
              />
            )}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
        <span>{rows[0]!.range} ms</span>
        <span>{t("workbench.busLoad.legend")}</span>
        {rows.length > 1 && <span>{rows.at(-1)!.range} ms</span>}
      </div>
    </div>
  );
}
