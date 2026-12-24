import { useCallback, useEffect, useRef, useState } from "react";
import {
  isTauri,
  isWindowMaximized,
  onWindowResized,
  toggleMaximizeWindow,
} from "@/lib/tauri";

export function useWindowMaximize() {
  const [maximized, setMaximized] = useState(false);
  const request = useRef<symbol | null>(null);
  // 标题栏、快速操作和系统缩放共用状态。切换可能没有 resize，旧查询也可能晚于切换返回。
  const sync = useCallback(async (read: () => Promise<boolean>) => {
    const ticket = Symbol();
    request.current = ticket;
    const value = await read();
    if (ticket === request.current) setMaximized(value);
  }, []);
  const toggleMaximize = useCallback(() => sync(toggleMaximizeWindow), [sync]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    function refresh() {
      if (cancelled) return;
      void sync(isWindowMaximized).catch((error: unknown) => {
        if (!cancelled) console.warn("读取窗口状态失败", error);
      });
    }

    void onWindowResized(refresh)
      .then((stop) => {
        if (cancelled) stop();
        else {
          unlisten = stop;
          refresh();
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.warn("监听窗口状态失败", error);
          refresh();
        }
      });

    return () => {
      cancelled = true;
      request.current = null;
      unlisten?.();
    };
  }, [sync]);
  return { maximized, toggleMaximize };
}
