import type { CapturedXyAxes } from "@/lib/xy-capture";
import { useI18n } from "@/providers/i18n";

export function XyCaptureSummary({ axes }: { axes: CapturedXyAxes }) {
  const { t } = useI18n();
  return (
    <div
      aria-live="polite"
      className="grid min-w-0 gap-1 text-xs tabular-nums wrap-anywhere empty:hidden"
    >
      {(["x", "y"] as const).map((axis) => {
        const channel = axes[axis];
        if (!channel) return null;
        const { owner, unit, samples } = channel;
        const first = samples[0]?.origin.frame;
        const last = samples.at(-1)?.origin.frame;
        return (
          <div
            key={axis}
            className="flex min-w-0 flex-wrap items-baseline gap-x-2"
          >
            <span className="font-medium">
              {t(
                samples.length === 1
                  ? "workbench.fieldChart.xySingle"
                  : "workbench.fieldChart.xyStaged",
                {
                  axis: axis.toUpperCase(),
                  field: unit
                    ? channel.field + " (" + unit + ")"
                    : channel.field,
                  count: samples.length,
                },
              )}
            </span>

            {first !== undefined && last !== undefined && (
              <span>
                {first === last
                  ? t("workbench.fieldChart.frame", { value: first })
                  : t("workbench.fieldChart.plotExtent", { first, last })}
              </span>
            )}
            <span className="text-muted-foreground">
              {t(
                owner.kind === "replay"
                  ? "plugins.xy.replayOwner"
                  : "plugins.xy.liveOwner",
                { session: owner.id + " @ " + owner.epoch },
              )}
            </span>
            <span className="text-muted-foreground">
              {t("plugins.xy.captureClock", {
                host: channel.host + " @ " + channel.instance,
                session: channel.session ?? "—",
                clock: channel.clock,
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}
