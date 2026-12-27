import { useContext, useState } from "react";
import { useSettingSlider } from "@/hooks/use-setting-slider";
import { Slider } from "@/components/ui/slider";
import { WorkspaceSidebarContext } from "@/layouts/workspace-sidebar-context";
import { SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from "@/lib/settings-model";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";

export function SidebarWidthControl({ compact }: { compact: boolean }) {
  const { t } = useI18n();
  const {
    settings: { sidebarCollapsed, sidebarWidth },
    update,
  } = useSettings();
  const limit = useContext(WorkspaceSidebarContext)?.limit;
  // 拖动中只预览读数，避免重排工作区导致滑轨从指针下滑走。
  const [preview, setPreview] = useState<number>();
  const slider = useSettingSlider({
    value: sidebarWidth,
    preview: setPreview,
    commit: (width) => update({ sidebarWidth: width }),
    scope: compact ? "compact" : sidebarCollapsed ? "collapsed" : "expanded",
  });
  const width = preview ?? sidebarWidth;
  const hint = compact
    ? t("settings.sidebarCompact")
    : sidebarCollapsed
      ? t("settings.sidebarExpand")
      : limit !== undefined && limit < width
        ? t("settings.sidebarLimited", { width: limit })
        : null;

  return (
    <div className="grid w-56 min-w-0 gap-1">
      <div className="flex items-center gap-2">
        <Slider
          className="min-h-5 min-w-0 flex-1"
          min={SIDEBAR_MIN_WIDTH}
          max={SIDEBAR_MAX_WIDTH}
          step={1}
          value={[width]}
          aria-label={t("settings.sidebarWidth")}
          aria-valuetext={`${width} px`}
          aria-describedby={hint ? "sidebar-width-hint" : undefined}
          {...slider}
        />
        <span
          aria-hidden="true"
          className="text-sm tabular-nums whitespace-nowrap"
        >
          {width} px
        </span>
      </div>
      {hint && (
        <div id="sidebar-width-hint" className="text-xs text-muted-foreground">
          {hint}
        </div>
      )}
    </div>
  );
}
