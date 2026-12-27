import {
  useCallback,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { isTauri } from "@/lib/tauri";

const compactTitleBarQuery = "(max-width: 720px)";
function isCompactTitleBar() {
  return window.matchMedia(compactTitleBarQuery).matches;
}

function subscribeCompactTitleBar(notify: () => void) {
  const query = window.matchMedia(compactTitleBarQuery);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
}

// 窄屏浏览器改用顶部导航。沉浸模式仍可从边缘展开侧栏，桌面端始终保留侧栏。
export function useCompactBrowserNavigation(fullscreen: boolean) {
  const compact = useSyncExternalStore(
    subscribeCompactTitleBar,
    isCompactTitleBar,
  );
  return compact && !fullscreen && !isTauri();
}

type Transfer = { source: Element; target: "menu" | "page" };

// 在媒体查询通知时记住即将卸载的控件。菜单和页面选择器的内容在 Portal 中。
export function useTitleLayout() {
  const bar = useRef<HTMLDivElement>(null);
  const pending = useRef<Transfer | null>(null);
  const group = useRef("file");
  const subscribe = useCallback((notify: () => void) => {
    const query = window.matchMedia(compactTitleBarQuery);
    const changed = () => {
      const source = document.activeElement;
      const shell = bar.current?.closest(
        ".app-shell-browser:not(.app-shell-immersive)",
      );
      pending.current = null;
      if (source) {
        const menu =
          source.closest<HTMLElement>("[data-title-menu]")?.dataset.titleMenu;
        if (menu) {
          if (menu !== "compact") group.current = menu;
          pending.current = { source, target: "menu" };
        } else if (
          shell &&
          (query.matches
            ? shell.querySelector("#app-sidebar")?.contains(source)
            : source.closest("[data-page-picker]"))
        ) {
          pending.current = { source, target: "page" };
        }
      }
      notify();
    };
    query.addEventListener("change", changed);
    return () => query.removeEventListener("change", changed);
  }, []);
  const compact = useSyncExternalStore(subscribe, isCompactTitleBar);
  useLayoutEffect(() => {
    const transfer = pending.current;
    pending.current = null;
    if (!transfer || !bar.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && active !== transfer.source)
      return;
    const destination =
      transfer.target === "menu"
        ? bar.current.querySelector<HTMLElement>(
            `button[data-title-menu="${compact ? "compact" : group.current}"]`,
          )
        : compact
          ? bar.current.querySelector<HTMLElement>("[data-page-picker]")
          : bar.current
              .closest(".app-shell")
              ?.querySelector<HTMLElement>(
                '#app-sidebar a[aria-current="page"]',
              );
    destination?.focus({ preventScroll: true });
  }, [compact]);
  return { bar, compact };
}
