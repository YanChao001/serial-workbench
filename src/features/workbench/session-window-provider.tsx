import {
  startTransition,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
  type ContextType,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
  confirmSessionWindow,
  isTauri,
  onSessionWindow,
  type SessionWindowRequest,
} from "@/lib/tauri";
import { useHost } from "@/providers/host-context";
import { SessionWindowContext, resolveWindowTarget } from "./session-window";

export function SessionWindowProvider({ children }: { children: ReactNode }) {
  const host = useHost();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [visit, setVisit] =
    useState<ContextType<typeof SessionWindowContext>>(null);
  const last = useRef<string | null>(null);
  const refresh = useRef<{ requestId: string; failed: boolean } | null>(null);
  const receive = useEffectEvent((request: SessionWindowRequest) => {
    const { requestId } = request;
    // 新窗初始化期间由原生端重试，已处理过的请求不能再次抢焦点。
    if (last.current === requestId || host.state.status !== "ready") return;
    const target = resolveWindowTarget(host, request);
    const blocked = document.querySelector(
      '[role="dialog"][aria-modal="true"]:not([data-state="closed"]),[role="alertdialog"]:not([data-state="closed"])',
    );
    if (target === "missing" && !blocked) {
      // 只刷新一次。由原生端同号重投重新读取当前状态，超时后的异步结果不能切换页面。
      if (refresh.current?.requestId !== requestId) {
        const pending = { requestId, failed: false };
        refresh.current = pending;
        void host.refresh().catch(() => {
          pending.failed = true;
        });
      }
      if (!refresh.current.failed) return;
    }
    refresh.current = null;
    last.current = requestId;
    let done = false;
    function finish(accepted: boolean) {
      if (done) return;
      done = true;
      setVisit((current) =>
        current?.request.requestId === requestId ? null : current,
      );
      void confirmSessionWindow(requestId, accepted).catch(() => {
        /* 来源窗口已关闭或请求超时。 */
      });
    }
    if (!target || target === "missing" || blocked) return finish(false);
    startTransition(() => {
      if (pathname !== "/") void navigate("/");
      setVisit({ request, finish });
    });
  });
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const listener = onSessionWindow((request) => {
      if (active) receive(request);
    });
    return () => {
      active = false;
      void listener.then((stop) => stop());
    };
  }, []);
  useEffect(() => {
    if (!visit) return;
    if (pathname !== "/") return visit.finish(false);
    const timer = window.setTimeout(() => visit.finish(false), 5000);
    return () => window.clearTimeout(timer);
  }, [visit, pathname]);
  return (
    <SessionWindowContext.Provider
      value={isTauri() && pathname === "/" ? visit : undefined}
    >
      {children}
    </SessionWindowContext.Provider>
  );
}
