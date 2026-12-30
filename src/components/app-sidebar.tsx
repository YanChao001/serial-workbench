import { useCallback, useId, useLayoutEffect, useRef, useState } from "react";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { isInitialShortcutPress } from "@/commands/shortcuts";
import { SidebarActionHint, SidebarDockHandle } from "./sidebar-dock-handle";
import { NavLink, useLocation } from "react-router-dom";
import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_DEFAULT_WIDTH,
} from "@/lib/settings-model";
import { useCommands } from "@/providers/commands";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import type { AppNavigationItem } from "@/routes";

function labelOverflows(label: HTMLElement) {
  if (label.scrollWidth > label.clientWidth) return true;
  // 小数像素也可能触发省略号，scrollWidth 和 clientWidth 会取整。
  const text = label.firstElementChild;
  return (
    !!text &&
    text.getBoundingClientRect().width > label.getBoundingClientRect().width
  );
}

export function AppSidebar({
  routes,
  dockRight = false,
  onDock,
  onWidthPreview,
  workspaceWidth,
  maxWidth = SIDEBAR_MAX_WIDTH,
  onWorkspaceWidthChange,
}: {
  routes: readonly AppNavigationItem[];
  dockRight?: boolean;
  onDock?: () => void;
  /** 拖动期间同步内容区留白，最终宽度仍由设置持久化。 */
  onWidthPreview?: (width: number | null) => void;
  workspaceWidth?: number;
  maxWidth?: number;
  onWorkspaceWidthChange?: (width: number) => void;
}) {
  const { t } = useI18n();
  const { settings, update } = useSettings();
  const { execute } = useCommands();
  const { pathname } = useLocation();
  const navigationId = useId();
  const toggleLabel = t(
    settings.sidebarCollapsed
      ? "layout.expandSidebar"
      : "layout.collapseSidebar",
  );
  const direction = dockRight ? -1 : 1;
  const ToggleIcon = settings.sidebarCollapsed
    ? PanelLeftOpenIcon
    : PanelLeftCloseIcon;
  const drag = useRef<{
    id: number;
    handle: HTMLDivElement;
    x: number;
    width: number;
    preview: number;
  } | null>(null);
  const resizeFrame = useRef<number | null>(null);
  const cancelResizeFrame = useCallback(() => {
    if (resizeFrame.current !== null) cancelAnimationFrame(resizeFrame.current);
    resizeFrame.current = null;
  }, []);
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const [tooltip, setTooltip] = useState<string | null>(null);
  const tooltipIntent = useRef<string | null>(null);
  const tooltipTarget = useRef<{ id: string; element: HTMLElement } | null>(
    null,
  );
  const preloadTimer = useRef<number | null>(null);
  const cancelPreload = useCallback(() => {
    if (preloadTimer.current !== null)
      window.clearTimeout(preloadTimer.current);
    preloadTimer.current = null;
  }, []);
  function schedulePreload(preload: (() => void) | undefined) {
    cancelPreload();
    if (preload)
      preloadTimer.current = window.setTimeout(() => {
        preloadTimer.current = null;
        preload();
      }, 150);
  }
  const toggle = useRef<HTMLButtonElement>(null);
  const returnFocusOnRemoval = useCallback((handle: HTMLElement | null) => {
    if (!handle) return;
    return () => {
      const doc = handle.ownerDocument;
      if (doc.activeElement !== handle) return;
      // 提示层更新也可能解绑 ref。等本次提交结束，只接回随控件一起消失的焦点。
      queueMicrotask(() => {
        if (!handle.isConnected && doc.activeElement === doc.body)
          toggle.current?.focus({ preventScroll: true });
      });
    };
  }, []);
  const resizeHandle = useCallback(
    (node: HTMLDivElement | null) => {
      if (!node) return;
      const restore = returnFocusOnRemoval(node);
      return () => {
        restore?.();
        drag.current = null;
        cancelResizeFrame();
        setPreviewWidth(null);
        onWidthPreview?.(null);
      };
    },
    [cancelResizeFrame, onWidthPreview, returnFocusOnRemoval],
  );
  const collapsed = settings.sidebarCollapsed;
  const preferredWidth = workspaceWidth ?? settings.sidebarWidth;
  const restingWidth = Math.min(preferredWidth, maxWidth);
  const endDrag = useCallback(() => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    cancelResizeFrame();
    setPreviewWidth(null);
    if (state.handle.hasPointerCapture(state.id))
      state.handle.releasePointerCapture(state.id);
    return state;
  }, [cancelResizeFrame]);
  useLayoutEffect(() => {
    // 窗口缩放即使没改变宽度上限，也可能移动停靠边，旧指针坐标随即失效。
    endDrag();
    window.addEventListener("blur", endDrag);
    window.addEventListener("resize", endDrag);
    return () => {
      window.removeEventListener("blur", endDrag);
      window.removeEventListener("resize", endDrag);
    };
  }, [endDrag, maxWidth, dockRight, pathname]);
  const width = previewWidth ?? restingWidth;
  useLayoutEffect(() => {
    onWidthPreview?.(previewWidth);
  }, [onWidthPreview, previewWidth]);
  // 折叠、切页和调宽先清空提示，新的悬停或聚焦再判断标签是否截断。
  useLayoutEffect(() => {
    tooltipIntent.current = null;
    tooltipTarget.current = null;
    setTooltip(null);
    return cancelPreload;
  }, [collapsed, pathname, width, dockRight, cancelPreload]);
  const tooltipChanged = (id: string, open: boolean) => {
    if (open && tooltipIntent.current !== id) return;
    setTooltip((current) => (open ? id : current === id ? null : current));
  };
  const trackTooltip = (id: string, target: HTMLElement) => {
    // 同一轮指针移动只读取一次布局，完整名称也缓存为无需提示。
    if (tooltipTarget.current?.id === id) return;
    tooltipTarget.current = { id, element: target };
    const label = target.querySelector<HTMLElement>(".app-sidebar-label");
    tooltipIntent.current =
      collapsed || !label || labelOverflows(label) ? id : null;
  };
  const leaveTooltip = (id: string) => {
    if (tooltipIntent.current === id) tooltipIntent.current = null;
    if (tooltipTarget.current?.id === id) tooltipTarget.current = null;
  };
  const boundedWidth = (value: number) =>
    Math.round(Math.max(SIDEBAR_MIN_WIDTH, Math.min(maxWidth, value)));
  const commitWidth = (next: number) => {
    if (next === preferredWidth) return;
    if (onWorkspaceWidthChange) onWorkspaceWidthChange(next);
    else update({ sidebarWidth: next });
  };
  const resize = (value: number) => {
    const next = boundedWidth(value);
    if (next !== restingWidth) commitWidth(next);
  };
  const preview = (value: number) => {
    const next = boundedWidth(value);
    setPreviewWidth(next);
    return next;
  };
  const workspaceRoutes = routes.filter(
    (route) => route.navigationPlacement !== "footer",
  );
  const footerRoutes = routes.filter(
    (route) => route.navigationPlacement === "footer",
  );
  function renderRoute({
    path,
    labelKey,
    label,
    icon: Icon,
    exact,
    preload,
    navigationPlacement,
  }: AppNavigationItem) {
    const title = label ?? t(labelKey);
    const footer = navigationPlacement === "footer";
    const leave = () => {
      cancelPreload();
      leaveTooltip(path);
    };
    return (
      <Tooltip
        key={path}
        disableHoverableContent
        open={tooltip === path}
        onOpenChange={(open) => tooltipChanged(path, open)}
      >
        <TooltipTrigger asChild>
          <NavLink
            to={path}
            end={exact}
            aria-label={footer ? title : undefined}
            className={`app-sidebar-link flex items-center gap-(--app-toolbar-inset) overflow-hidden rounded-lg text-sm${footer ? " min-w-0 flex-1" : ""}`}
            onPointerEnter={() => schedulePreload(preload)}
            onPointerMove={(event) => trackTooltip(path, event.currentTarget)}
            onFocus={(event) => {
              trackTooltip(path, event.currentTarget);
              cancelPreload();
              preload?.();
            }}
            onPointerLeave={leave}
            onBlur={leave}
          >
            <Icon className="size-4 shrink-0" aria-hidden="true" />
            <span className="app-sidebar-label min-w-0 flex-1 truncate">
              <span>{title}</span>
            </span>
          </NavLink>
        </TooltipTrigger>
        {tooltip === path && (
          <TooltipContent side={dockRight ? "left" : "right"}>
            {title}
          </TooltipContent>
        )}
      </Tooltip>
    );
  }

  return (
    <aside
      id="app-sidebar"
      data-dock={dockRight ? "right" : "left"}
      aria-label={t("layout.sidebar")}
      data-collapsed={collapsed}
      data-resizing={previewWidth !== null}
      data-motion={settings.motion}
      style={{
        width: collapsed ? "var(--app-sidebar-collapsed-width)" : width,
      }}
      className={`app-sidebar flex shrink-0 flex-col border-sidebar-border text-sidebar-foreground ${dockRight ? "border-l" : "border-r"}`}
      onTransitionEnd={(event) => {
        if (
          event.target !== event.currentTarget ||
          event.propertyName !== "width" ||
          collapsed
        )
          return;
        const target = tooltipTarget.current;
        if (!target) return;
        // 展开期间的临时截断不应在宽度稳定后继续保留提示。
        tooltipTarget.current = null;
        trackTooltip(target.id, target.element);
        if (tooltipIntent.current !== target.id) setTooltip(null);
      }}
    >
      <div className="app-sidebar-top relative flex shrink-0 items-center">
        {workspaceRoutes.length > 0 ? (
          <p
            id={navigationId}
            className="app-sidebar-top-heading min-w-0 flex-1"
          >
            <span className="app-sidebar-label min-w-0 truncate">
              {onDock && !collapsed ? (
                <SidebarDockHandle
                  key={pathname}
                  ref={returnFocusOnRemoval}
                  right={dockRight}
                  move={onDock}
                >
                  {t("navGroup.experience")}
                </SidebarDockHandle>
              ) : (
                t("navGroup.experience")
              )}
            </span>
          </p>
        ) : null}
        <SidebarActionHint right={dockRight} label={toggleLabel}>
          <Button
            ref={toggle}
            className="absolute"
            variant="ghost"
            size="icon-sm"
            aria-label={toggleLabel}
            aria-controls="app-sidebar-navigation"
            aria-expanded={!collapsed}
            onKeyDown={guardActionEnter}
            onClick={() => void execute("toggle-sidebar")}
          >
            <ToggleIcon className={dockRight ? "-scale-x-100" : undefined} />
          </Button>
        </SidebarActionHint>
      </div>
      <nav
        id="app-sidebar-navigation"
        aria-label={onDock && !collapsed ? t("navGroup.experience") : undefined}
        aria-labelledby={
          workspaceRoutes.length && (!onDock || collapsed)
            ? navigationId
            : undefined
        }
        className="app-sidebar-navigation app-scroll-region min-h-0 flex-1 overflow-y-auto"
        onWheel={() => {
          tooltipIntent.current = null;
          tooltipTarget.current = null;
          setTooltip(null);
        }}
        onScroll={() => {
          tooltipIntent.current = null;
          tooltipTarget.current = null;
          setTooltip(null);
        }}
      >
        <div className="space-y-0.5">{workspaceRoutes.map(renderRoute)}</div>
      </nav>
      {footerRoutes.length > 0 ? (
        <div className="app-sidebar-tools flex shrink-0 items-center gap-1">
          {footerRoutes.map(renderRoute)}
        </div>
      ) : null}
      {!collapsed ? (
        <div
          ref={resizeHandle}
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label={t("layout.resizeSidebar")}
          aria-controls="app-sidebar"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={maxWidth}
          aria-valuenow={width}
          aria-valuetext={`${width}px`}
          title={t("layout.resetSidebarWidth")}
          className={`absolute top-0 z-10 h-full w-2 cursor-col-resize touch-none outline-none focus-visible:bg-primary/30 ${dockRight ? "-left-1" : "-right-1"}`}
          onDoubleClick={() => commitWidth(SIDEBAR_DEFAULT_WIDTH)}
          onKeyDown={(event) => {
            if (drag.current) {
              if (
                event.key === "Escape" &&
                isInitialShortcutPress(event.nativeEvent)
              ) {
                event.preventDefault();
                event.stopPropagation();
                endDrag();
              }
              return;
            }
            if (event.altKey || event.ctrlKey || event.metaKey) return;
            if (event.key === "Enter") {
              event.preventDefault();
              if (isInitialShortcutPress(event.nativeEvent))
                commitWidth(SIDEBAR_DEFAULT_WIDTH);
              return;
            }
            const step = direction * (event.shiftKey ? 32 : 8);
            const next =
              event.key === "ArrowLeft"
                ? width - step
                : event.key === "ArrowRight"
                  ? width + step
                  : event.key === "Home"
                    ? SIDEBAR_MIN_WIDTH
                    : event.key === "End"
                      ? maxWidth
                      : null;
            if (next === null) return;
            event.preventDefault();
            resize(next);
          }}
          onPointerDown={(event) => {
            if (event.button !== 0 || drag.current) return;
            event.preventDefault();
            event.currentTarget.focus({ preventScroll: true });
            const renderedWidth =
              event.currentTarget.parentElement?.getBoundingClientRect().width;
            const startingWidth =
              renderedWidth && renderedWidth >= SIDEBAR_MIN_WIDTH
                ? renderedWidth
                : width;
            drag.current = {
              id: event.pointerId,
              handle: event.currentTarget,
              x: event.clientX,
              width: startingWidth,
              preview: preview(startingWidth),
            };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const state = drag.current;
            if (!state || state.id !== event.pointerId) return;
            const next = boundedWidth(
              state.width + direction * (event.clientX - state.x),
            );
            if (next === state.preview) return;
            state.preview = next;
            // A high-rate mouse can report several positions for one paint.
            if (resizeFrame.current === null)
              resizeFrame.current = requestAnimationFrame(() => {
                resizeFrame.current = null;
                if (drag.current === state) preview(state.preview);
              });
          }}
          onPointerUp={(event) => {
            if (drag.current?.id !== event.pointerId) return;
            const state = endDrag();
            if (state && state.preview !== boundedWidth(state.width))
              resize(state.preview);
          }}
          onLostPointerCapture={(event) => {
            if (drag.current?.id === event.pointerId) endDrag();
          }}
          onPointerCancel={(event) => {
            if (drag.current?.id === event.pointerId) endDrag();
          }}
          onBlur={endDrag}
        />
      ) : null}
    </aside>
  );
}
