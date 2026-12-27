import { useContext } from "react";
import { useSettingSlider } from "@/hooks/use-setting-slider";
import { WallpaperPreviewContext } from "@/providers/settings-context";
import { CheckIcon } from "lucide-react";
import { PatternArtwork } from "@/components/window-background";
import { CustomBackgroundPicker } from "@/components/custom-background-picker";
import { WallpaperThumbnail } from "@/components/wallpaper-thumbnail";
import { SettingRow } from "@/components/setting-row";
import { BUNDLED_WALLPAPERS } from "@/lib/bundled-wallpapers";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  BUILTIN_BACKGROUNDS,
  BACKGROUND_METADATA,
  BACKGROUND_INTENSITIES,
  DEFAULT_BACKGROUND_INTENSITY,
  normalizeBackgroundIntensity,
} from "@/lib/backgrounds";
import { cn } from "@/lib/utils";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";

/** 随包图片和矢量皮肤共用选择入口，缩略图与窗口使用同一资源。 */
export function SkinPicker() {
  const { t } = useI18n();
  const { settings, update, sharedBlock } = useSettings();
  const plain =
    settings.background.kind === "preset" &&
    settings.background.value === "plain";
  const { intensity, setIntensity } = useContext(WallpaperPreviewContext);
  const visibleIntensity = intensity ?? settings.backgroundIntensity;
  const slider = useSettingSlider({
    value: settings.backgroundIntensity,
    preview: setIntensity,
    commit: (value) =>
      update({ backgroundIntensity: normalizeBackgroundIntensity(value) }),
    disabled: plain || !!sharedBlock,
    scope: settings.background,
  });

  return (
    <fieldset
      disabled={!!sharedBlock}
      data-surface="panel"
      className="min-w-0 space-y-3"
    >
      <legend id="skin-gallery-heading" className="text-sm font-medium">
        <h2>
          {t("settings.skinGallery")}
          {sharedBlock && (
            <span className="ms-2 text-xs font-normal text-muted-foreground">
              {t(
                sharedBlock === "settings.sharedReadOnly"
                  ? "workbench.readOnly"
                  : sharedBlock,
              )}
            </span>
          )}
        </h2>
      </legend>
      <div className="space-y-3">
        <TooltipProvider>
          <div className="skin-gallery">
            {BUNDLED_WALLPAPERS.map((wallpaper) => {
              const active =
                settings.background.kind === "bundled" &&
                settings.background.id === wallpaper.id;
              return (
                <label
                  key={wallpaper.id}
                  data-surface="control"
                  data-bundled-wallpaper-id={wallpaper.id}
                  data-selected={active}
                  className={cn(
                    "skin-gallery-card group relative cursor-pointer rounded-xl border p-2 transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
                    active
                      ? "border-primary bg-(--surface-state-selected)"
                      : "border-border/70 hover:border-foreground/30 hover:bg-(--surface-state-hover)",
                  )}
                >
                  <input
                    type="radio"
                    name="background-skin"
                    className="sr-only"
                    value={wallpaper.id}
                    checked={active}
                    aria-label={t("settings.chooseWallpaper", {
                      name: wallpaper.name,
                    })}
                    onChange={() =>
                      update({
                        background: { kind: "bundled", id: wallpaper.id },
                      })
                    }
                  />
                  <span
                    data-surface="artwork"
                    className="relative block aspect-[1.6] overflow-hidden rounded-lg border border-foreground/8 bg-background"
                  >
                    <WallpaperThumbnail
                      dataUrl={wallpaper.url}
                      className="size-full object-cover"
                    />
                    {active ? (
                      <span className="custom-skin-check">
                        <CheckIcon className="size-3" aria-hidden="true" />
                        <span className="sr-only">
                          {t("settings.activeSkin")}
                        </span>
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-2 block px-0.5 text-xs font-medium break-words">
                    {wallpaper.name}
                  </span>
                </label>
              );
            })}
            {BUILTIN_BACKGROUNDS.map((kind) => {
              const metadata = BACKGROUND_METADATA[kind];
              const active =
                settings.background.kind === "preset" &&
                settings.background.value === kind;
              const descriptionId = `skin-${kind}-description`;
              return (
                <Tooltip key={kind}>
                  <TooltipTrigger asChild>
                    <label
                      data-surface="control"
                      data-selected={active}
                      className={cn(
                        "skin-gallery-card group relative cursor-pointer rounded-xl border p-2 transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background",
                        active
                          ? "border-primary bg-(--surface-state-selected)"
                          : "border-border/70 hover:border-foreground/30 hover:bg-(--surface-state-hover)",
                      )}
                    >
                      <input
                        type="radio"
                        name="background-skin"
                        className="sr-only"
                        value={kind}
                        checked={active}
                        aria-label={t(metadata.labelKey)}
                        aria-describedby={descriptionId}
                        onChange={() =>
                          update({
                            background: { kind: "preset", value: kind },
                          })
                        }
                      />
                      <span
                        data-surface="artwork"
                        className="relative block aspect-[1.6] overflow-hidden rounded-lg border border-foreground/8 bg-background"
                      >
                        <PatternArtwork
                          kind={kind}
                          preview
                          className="absolute inset-0 size-full"
                        />
                        <span
                          className="absolute left-2 top-2 flex gap-1"
                          aria-hidden="true"
                        >
                          <span className="size-1 rounded-full bg-foreground/20" />
                          <span className="size-1 rounded-full bg-foreground/15" />
                          <span className="size-1 rounded-full bg-foreground/10" />
                        </span>
                        {active ? (
                          <span className="absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm">
                            <CheckIcon className="size-3" aria-hidden="true" />
                            <span className="sr-only">
                              {t("settings.activeSkin")}
                            </span>
                          </span>
                        ) : null}
                      </span>
                      <span className="mt-2 block px-0.5 text-xs font-medium">
                        {t(metadata.labelKey)}
                      </span>
                      <span id={descriptionId} className="sr-only">
                        {t(metadata.descriptionKey)}
                      </span>
                    </label>
                  </TooltipTrigger>
                  <TooltipContent side="bottom" className="max-w-64">
                    {t(metadata.descriptionKey)}
                  </TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </TooltipProvider>

        <CustomBackgroundPicker />

        <div className="border-t pt-3">
          <SettingRow
            id="settings-backgroundIntensity"
            label={
              <Label id="skin-intensity-heading">
                {t("settings.backgroundIntensity")}
              </Label>
            }
          >
            <div className="w-80 max-w-full space-y-1">
              <div
                className="flex items-center justify-between gap-2 text-xs text-muted-foreground"
                aria-hidden="true"
              >
                <span>{t("settings.intensityHidden")}</span>
                <output
                  data-surface="transparent"
                  className="inline overflow-visible p-0 text-foreground tabular-nums"
                >
                  {visibleIntensity}%
                </output>
                <span>{t("settings.intensityVisible")}</span>
              </div>
              <Slider
                min={0}
                max={100}
                step={10}
                value={[visibleIntensity]}
                {...slider}
                aria-describedby={plain ? "skin-intensity-plain" : undefined}
                aria-labelledby="skin-intensity-heading"
                aria-valuetext={t("settings.intensityValue", {
                  value: visibleIntensity,
                  level: visibleIntensity / 10 + 1,
                })}
                className="min-h-5"
              />
              <div className="flex justify-between px-1.5" aria-hidden="true">
                {BACKGROUND_INTENSITIES.map((intensity) => (
                  <span
                    key={intensity}
                    className={cn(
                      "h-1 w-px bg-muted-foreground/40",
                      intensity === DEFAULT_BACKGROUND_INTENSITY &&
                        "h-2 bg-primary",
                    )}
                  />
                ))}
              </div>
              {plain && (
                <p
                  id="skin-intensity-plain"
                  className="text-xs text-muted-foreground"
                >
                  {t("settings.intensityPlain")}
                </p>
              )}
            </div>
          </SettingRow>
        </div>
      </div>
    </fieldset>
  );
}
