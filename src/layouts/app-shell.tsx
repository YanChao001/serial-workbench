import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from "react";
import { useLocation } from "react-router-dom";
import { AppSidebar } from "@/components/app-sidebar";
import { TitleBar } from "@/components/title-bar";
import { WindowBackground } from "@/components/window-background";
import { SIDEBAR_MIN_WIDTH, SIDEBAR_MAX_WIDTH } from "@/lib/settings-model";
import { useSettings } from "@/providers/settings";
import { useCommands } from "@/providers/commands";
import { ImmersiveNavigation } from "@/components/immersive-navigation";
import { APP_ROUTES, matchRoute } from "@/routes";
import { isTauri } from "@/lib/tauri";
import { cn } from "@/lib/utils";
import { useAppChrome } from "@/hooks/use-app-chrome";
import "@/styles/app-navigation.css";
import { CachedOutlet } from "./cached-outlet";
import {
  WorkspaceSidebarContext,
  type SidebarDock,
} from "./workspace-sidebar-context";

// 420px 窗口使用默认侧栏时，工作台仍能容纳草稿、行号和发送按钮。
const WORKBENCH_MIN_WIDTH = 276;
// 文档页也要给设置控件和滚动条留出操作空间。
const DOCUMENT_MIN_WIDTH = 240;

function subscribeViewport(listener: () => void) {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

function sidebarWidthLimit(contentWidth: number) {
  return Math.max(
    SIDEBAR_MIN_WIDTH,
    Math.min(SIDEBAR_MAX_WIDTH, window.innerWidth - contentWidth),
  );
}

/** 感知路由的应用布局；页面失败时保留导航能力 */
export function AppShell() {
  const { pathname } = useLocation();
  const contentLayout = matchRoute(pathname).contentLayout ?? "document";
  const { settings } = useSettings();
  const shell = useRef<HTMLDivElement>(null);
  const previewSidebarWidth = useCallback((width: number | null) => {
    const style = shell.current?.style;
    if (!style) return;
    if (width === null) style.removeProperty("--app-sidebar-preview-width");
    else style.setProperty("--app-sidebar-preview-width", `${width}px`);
  }, []);
  const [workspaceSidebar, setWorkspaceSidebar] = useState<number>();
  const [dock, setDock] = useState<SidebarDock>();
  const workspaceDock = contentLayout === "workspace" ? dock : undefined;
  const dockRight = workspaceDock?.right ?? false;
  const { fullscreen } = useCommands();
  const sidebarLimit = useSyncExternalStore(subscribeViewport, () => {
    if (settings.sidebarCollapsed) return SIDEBAR_MAX_WIDTH;
    return sidebarWidthLimit(
      contentLayout === "workspace" ? WORKBENCH_MIN_WIDTH : DOCUMENT_MIN_WIDTH,
    );
  });
  const sidebar = useMemo(
    () => ({
      width: workspaceSidebar,
      limit: sidebarLimit,
      setWidth: setWorkspaceSidebar,
      setDock,
    }),
    [workspaceSidebar, sidebarLimit],
  );
  const workspaceWidth =
    contentLayout === "workspace" ? workspaceSidebar : undefined;
  const sidebarWidth = Math.min(
    workspaceWidth ?? settings.sidebarWidth,
    sidebarLimit,
  );
  const routes = APP_ROUTES.filter((route) => !route.hidden);
  const chrome = useAppChrome();
  const content = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    // 仅切换页面时重置滚动；设置搜索可能在当前路径内主动聚焦字段
    // 导航更新不应覆盖该焦点
    if (content.current) {
      content.current.scrollTop = 0;
      content.current.scrollLeft = 0;
    }
  }, [pathname]);

  return (
    <div
      ref={shell}
      data-sidebar-dock={dockRight ? "right" : "left"}
      className={cn(
        "app-shell text-foreground",
        !isTauri() && "app-shell-browser",
        fullscreen && "app-shell-immersive",
      )}
      style={
        {
          "--app-sidebar-width": settings.sidebarCollapsed
            ? "var(--app-sidebar-collapsed-width)"
            : `var(--app-sidebar-preview-width, ${sidebarWidth}px)`,
        } as CSSProperties
      }
    >
      <WindowBackground>
        {fullscreen ? <ImmersiveNavigation dockRight={dockRight} /> : null}
        <div ref={chrome} id="app-chrome" className="app-chrome">
          <TitleBar />
        </div>
        <AppSidebar
          routes={routes}
          dockRight={dockRight}
          onDock={fullscreen ? undefined : workspaceDock?.move}
          onWidthPreview={previewSidebarWidth}
          workspaceWidth={workspaceWidth}
          maxWidth={sidebarLimit}
          onWorkspaceWidthChange={
            workspaceWidth === undefined ? undefined : setWorkspaceSidebar
          }
        />
        <main
          ref={content}
          data-content-layout={contentLayout}
          className={cn(
            "app-main outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
            contentLayout !== "workspace" && "app-scroll-region",
          )}
          tabIndex={0}
        >
          <div className="app-page-content" data-content-layout={contentLayout}>
            <WorkspaceSidebarContext.Provider value={sidebar}>
              <CachedOutlet />
            </WorkspaceSidebarContext.Provider>
          </div>
        </main>
      </WindowBackground>
    </div>
  );
}
