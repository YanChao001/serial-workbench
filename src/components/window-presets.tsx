import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/providers/i18n";
import type { WindowGeometry } from "@/lib/tauri";
import { cn } from "@/lib/utils";

export function WindowPresets({
  geometry,
  disabled,
  busy,
  onApply,
}: {
  geometry: WindowGeometry | null;
  disabled: boolean;
  busy: boolean;
  onApply: (width: number, height: number) => Promise<void>;
}) {
  const { t } = useI18n();
  const standardWidth = geometry
    ? Math.max(
        geometry.minWidth,
        Math.min(geometry.maxWidth, geometry.defaultWidth),
      )
    : null;
  const standardHeight = geometry
    ? Math.max(
        geometry.minHeight,
        Math.min(geometry.maxHeight, geometry.defaultHeight),
      )
    : null;
  const fittedDefault =
    geometry !== null &&
    (standardWidth !== geometry.defaultWidth ||
      standardHeight !== geometry.defaultHeight);
  const windowPresets = [
    { id: "compact", label: "settings.windowCompact", width: 960, height: 640 },
    {
      id: "standard",
      label: "settings.windowStandard",
      width: standardWidth,
      height: standardHeight,
    },
    {
      id: "comfortable",
      label: "settings.windowComfortable",
      width: 1280,
      height: 800,
    },
    {
      id: "spacious",
      label: "settings.windowSpacious",
      width: 1440,
      height: 900,
    },
  ] as const;
  // 品牌默认尺寸与固定预设相同时，只保留标准选项。
  const visiblePresets = windowPresets.filter(
    (preset) =>
      preset.id === "standard" ||
      preset.width !== standardWidth ||
      preset.height !== standardHeight,
  );

  return (
    <div
      role="group"
      aria-label={t("settings.windowSize")}
      aria-busy={busy}
      aria-describedby="window-size-hint"
      className="window-preset-grid"
    >
      {visiblePresets.map((preset) => {
        const unavailable =
          geometry !== null &&
          preset.width !== null &&
          preset.height !== null &&
          (preset.width < geometry.minWidth ||
            preset.width > geometry.maxWidth ||
            preset.height < geometry.minHeight ||
            preset.height > geometry.maxHeight);
        const active =
          geometry !== null &&
          preset.width === geometry.width &&
          preset.height === geometry.height;
        const reasonId = `window-${preset.id}-unavailable`;
        const control = (
          <button
            key={preset.id}
            data-surface="control"
            data-window-preset={preset.id}
            type="button"
            aria-pressed={active}
            aria-disabled={busy || undefined}
            aria-describedby={unavailable ? reasonId : undefined}
            disabled={disabled || !geometry || unavailable}
            onClick={() => {
              if (!busy && preset.width !== null && preset.height !== null)
                void onApply(preset.width, preset.height);
            }}
            className={cn(
              "flex min-w-0 flex-col items-start gap-1 rounded-lg border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-wait aria-disabled:opacity-50",
              active
                ? "border-primary bg-(--surface-state-selected)"
                : "hover:bg-(--surface-state-hover)",
              unavailable && "pointer-events-none h-full w-full",
            )}
          >
            <span className="text-sm">{t(preset.label)}</span>{" "}
            <span className="text-xs text-muted-foreground">
              {preset.width !== null && preset.height !== null
                ? `${preset.width} × ${preset.height}`
                : t("settings.windowDefaultSize")}
            </span>{" "}
            {preset.id === "standard" && fittedDefault ? (
              <span className="text-xs text-muted-foreground">
                {t("settings.windowSizeFitted")}
              </span>
            ) : null}
            {unavailable ? (
              <span id={reasonId} className="sr-only">
                {t("settings.windowPresetUnavailable")}
              </span>
            ) : null}
          </button>
        );
        return unavailable ? (
          <TooltipProvider key={preset.id}>
            <Tooltip>
              <TooltipTrigger asChild>
                <span
                  role="group"
                  aria-label={t(preset.label)}
                  aria-describedby={reasonId}
                  tabIndex={0}
                  className="block min-w-0 cursor-not-allowed rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {control}
                </span>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                {t("settings.windowPresetUnavailable")}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          control
        );
      })}
    </div>
  );
}
