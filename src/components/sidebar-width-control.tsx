import { useContext, useLayoutEffect, useRef, useState } from "react";
import { isImeKey, isInitialShortcutPress } from "@/commands/shortcuts";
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
  const drag = useRef<{ id: number; value: number } | null>(null);
  const [preview, setPreview] = useState<number>();
  function cancel() {
    drag.current = null;
    setPreview(undefined);
  }
  useLayoutEffect(() => {
    if (drag.current) cancel();
    window.addEventListener("blur", cancel);
    return () => window.removeEventListener("blur", cancel);
  }, [sidebarWidth, sidebarCollapsed, compact]);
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
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary || drag.current) {
              event.preventDefault();
              return;
            }
            drag.current = { id: event.pointerId, value: sidebarWidth };
          }}
          onPointerMove={(event) => {
            if (drag.current?.id !== event.pointerId) event.preventDefault();
          }}
          onPointerUp={(event) => {
            const active = drag.current;
            if (active?.id !== event.pointerId) return;
            cancel();
            if (active.value !== sidebarWidth)
              update({ sidebarWidth: active.value });
          }}
          onPointerCancel={(event) => {
            if (drag.current?.id === event.pointerId) cancel();
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.id === event.pointerId) cancel();
          }}
          onBlur={cancel}
          onKeyDown={(event) => {
            if (isImeKey(event.nativeEvent)) {
              event.preventDefault();
              return;
            }
            if (!drag.current || event.key === "Tab") return;
            event.preventDefault();
            event.stopPropagation();
            if (
              event.key === "Escape" &&
              isInitialShortcutPress(event.nativeEvent)
            )
              cancel();
          }}
          onValueChange={([value]) => {
            if (value === undefined) return;
            if (drag.current) {
              drag.current.value = value;
              setPreview(value);
            } else if (value !== sidebarWidth) update({ sidebarWidth: value });
          }}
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
