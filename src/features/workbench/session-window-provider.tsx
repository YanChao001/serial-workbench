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
import { parseU64 } from "@/lib/u64";
import { useHost } from "@/providers/host-context";
import {
  SessionWindowContext,
  resolveWindowTarget,
  sessionWindowBlocked,
} from "./session-window";

export function SessionWindowProvider({ children }: { children: ReactNode }) {
  const host = useHost();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [visit, setVisit] =
    useState<ContextType<typeof SessionWindowContext>>(null);
  const latest = useRef<{
    id: bigint;
    phase: "refreshing" | "failed" | "handled";
  } | null>(null);
  const receive = useEffectEvent((request: SessionWindowRequest) => {
    const { requestId } = request;
    // 原生端按窗口进程递增编号。仅刷新中的同号重投可以重新核对，旧请求不能抢焦点。
    const id = parseU64(requestId);
    const previous = latest.current;
    if (
      id === undefined ||
      host.state.status !== "ready" ||
      (previous &&
        (id < previous.id ||
          (id === previous.id && previous.phase === "handled")))
    )
      return;
    const target = resolveWindowTarget(host, request);
    const blocked = sessionWindowBlocked();
    if (target === "missing" && !blocked) {
      if (previous?.id !== id) {
        const pending = { id, phase: "refreshing" } as const;
        latest.current = pending;
        void host.refresh().catch(() => {
          if (latest.current === pending)
            latest.current = { id, phase: "failed" };
        });
        return;
      }
      if (previous.phase === "refreshing") return;
    }
    latest.current = { id, phase: "handled" };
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
