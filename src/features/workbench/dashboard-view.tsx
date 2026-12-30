import { useState, type CSSProperties } from "react";
import type { DashboardPage } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import { LiveChartCursor } from "./live-chart-cursor";
import type { LiveChartPreview } from "./live-field-chart-model";

export function DashboardView({
  pages,
  preview,
  channels,
  reading,
}: {
  pages: readonly DashboardPage[];
  preview?: LiveChartPreview;
  channels: readonly { id: string; unit?: string }[];
  reading: (value: number) => string;
}) {
  const { t } = useI18n();
  const [selected, setSelected] = useState(0);
  const current = pages[selected] ? selected : 0;
  const page = pages[current];
  if (!page) return null;
  return (
    <section
      className="@container mt-3 grid min-w-0 gap-2"
      aria-label={t("workbench.dashboard.liveTitle")}
    >
      <div className="flex flex-wrap items-center gap-1">
        <h4 className="me-2 text-sm font-medium">
          {t("workbench.dashboard.liveTitle")}
        </h4>
        {pages.map(({ name }, index) => (
          <Button
            key={index}
            type="button"
            size="sm"
            variant={index === current ? "secondary" : "ghost"}
            className="min-w-0 max-w-full"
            aria-pressed={index === current}
            onClick={() => setSelected(index)}
          >
            <span className="truncate">
              {pages.some((other, i) => i !== index && other.name === name)
                ? `${index + 1} · ${name}`
                : name}
            </span>
          </Button>
        ))}
      </div>
      {page.widgets.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("workbench.dashboard.liveEmpty")}
        </p>
      ) : (
        <div className="grid auto-rows-[minmax(7rem,auto)] grid-cols-1 gap-2 @[19rem]:grid-cols-2 @[38rem]:grid-cols-4">
          {page.widgets.map(({ field, kind, slot }) => {
            // 通道可临时增删、重排，只按当前快照的字段 ID 找读数和路径。
            const index =
              preview?.traces.findIndex((trace) => trace.id === field) ?? -1;
            const value = preview?.sample?.values[index];
            const trace = preview?.traces[index];
            const unit = channels.find(({ id }) => id === field)?.unit;
            const label = unit ? field + " (" + unit + ")" : field;
            const display =
              value !== undefined && Number.isFinite(value)
                ? reading(value)
                : "—";
            return (
              <div
                key={slot}
                data-dashboard-slot={slot}
                className="flex min-w-0 flex-col gap-1 rounded-md border bg-muted/30 p-2 wrap-anywhere @[38rem]:col-start-(--slot-column) @[38rem]:row-start-(--slot-row)"
                // 窄窗按格号紧排，宽窗还原已保存的四列坐标。
                style={
                  {
                    order: slot,
                    "--slot-column": (slot % 4) + 1,
                    "--slot-row": Math.floor(slot / 4) + 1,
                  } as CSSProperties
                }
              >
                <span className="text-xs text-muted-foreground" title={label}>
                  {label}
                </span>
                <output
                  data-surface="transparent"
                  style={{ padding: 0 }}
                  aria-label={label}
                  aria-live="off"
                  title={display}
                  className={
                    kind === "value"
                      ? "my-auto font-mono text-base font-semibold"
                      : "font-mono text-sm"
                  }
                >
                  {display}
                </output>
                {kind === "trend" && preview && trace?.path && (
                  <svg
                    role="img"
                    aria-label={t("workbench.dashboard.liveTrend", { field })}
                    viewBox="0 0 640 96"
                    data-surface="artwork"
                    className="min-h-8 w-full flex-1 text-primary"
                    preserveAspectRatio="none"
                  >
                    <LiveChartCursor preview={preview} />
                    <path
                      d={trace.path}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
