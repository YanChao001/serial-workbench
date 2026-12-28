import { Activity, Suspense, useState, type ReactNode } from "react";
import { useLocation, useOutlet } from "react-router-dom";
import { PageLoading } from "@/components/page-loading";
import { RouteErrorBoundary } from "@/components/route-error-boundary";
import { WorkspacePageContext } from "./workspace-page-context";
import { APP_ROUTES, type AppRoute } from "@/routes";

/** 仅保留访问过的已注册页面；持续接收页面的任务归当前窗口所有。 */
export function CachedOutlet() {
  const { pathname } = useLocation();
  const outlet = useOutlet();
  const route = APP_ROUTES.find((route) =>
    route.exact
      ? pathname === route.path
      : pathname === route.path || pathname.startsWith(`${route.path}/`),
  );
  // 路由各自可直达，缓存只保留一个工作区实例。离开时冻结最后访问的工具页。
  const key = route?.workspacePage ? "/" : route?.path;
  const [pages, setPages] = useState(
    () => new Map<string, { outlet: ReactNode; route: AppRoute }>(),
  );
  if (key && route && pages.get(key)?.route !== route)
    setPages(new Map(pages).set(key, { outlet, route }));
  return (
    <>
      {[...pages].map(([path, cached]) => {
        const content = (
          <Suspense fallback={<PageLoading />}>
            <RouteErrorBoundary>
              <WorkspacePageContext.Provider
                value={{
                  page: cached.route.workspacePage,
                  visible: path === key,
                }}
              >
                {path === key ? outlet : cached.outlet}
              </WorkspacePageContext.Provider>
            </RouteErrorBoundary>
          </Suspense>
        );
        return cached.route.keepRunning ? (
          <div
            key={path}
            style={{ display: path === key ? "contents" : "none" }}
            inert={path !== key}
            aria-hidden={path !== key || undefined}
          >
            {content}
          </div>
        ) : (
          <Activity key={path} mode={path === key ? "visible" : "hidden"}>
            {content}
          </Activity>
        );
      })}
      {!key && (
        <Suspense fallback={<PageLoading />}>
          <RouteErrorBoundary>{outlet}</RouteErrorBoundary>
        </Suspense>
      )}
    </>
  );
}
