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
  onRuleAlertActivated,
  showRuleAlertWindow,
  type SessionWindowRequest,
} from "@/lib/tauri";
import { notifyMessage } from "@/lib/notifications";
import { useI18n } from "@/providers/i18n";
import type { createRuleTaskObservations } from "./rule-task-observations";
import { sessionToolKey, toolAttachmentKey } from "./use-workbench-tool-access";
import { parseU64 } from "@/lib/u64";
import { useHost } from "@/providers/host-context";
import {
  SessionWindowContext,
  resolveWindowTarget,
  sessionWindowBlocked,
} from "./session-window";

export function SessionWindowProvider({
  children,
  ruleTasks,
}: {
  children: ReactNode;
  ruleTasks: ReturnType<typeof createRuleTaskObservations>;
}) {
  const { t } = useI18n();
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
  const activate = useEffectEvent((id: string) => {
    const match = ruleTasks.takeActivation(id);
    const { connection } = host;
    if (!match || !connection) return;
    const { target, operationId } = match.operation;
    if (target.kind !== "session" || !target.sessionId || !target.sessionEpoch)
      return;
    const request: SessionWindowRequest = {
      requestId: id,
      target: {
        hostId: target.hostId,
        instanceEpoch: connection.attachment.instanceEpoch,
        sessionId: target.sessionId,
        sessionEpoch: target.sessionEpoch,
      },
    };
    const current = (owner: typeof connection | undefined) =>
      match.current() &&
      sessionToolKey(toolAttachmentKey(owner), target) === match.scope;
    const session = resolveWindowTarget(host, request);
    if (
      !current(connection) ||
      !session ||
      session === "missing" ||
      session.readOnly
    )
      return;
    const failed = () =>
      notifyMessage("warning", t("ruleTrigger.returnBlocked"));
    void showRuleAlertWindow().catch(failed);
    if (visit || sessionWindowBlocked()) {
      failed();
      return;
    }
    // 本窗口已有命中，沿用会话切换和草稿保护，不能回执为另一窗口的请求。
    const finish = (accepted: boolean) => {
      setVisit((active) => (active?.request === request ? null : active));
      if (!accepted) failed();
    };
    startTransition(() => {
      if (pathname !== "/") void navigate("/");
      setVisit({ request, finish, rule: { operationId, current } });
    });
  });
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const activation = onRuleAlertActivated((id) => {
      if (active) activate(id);
    });
    const listener = onSessionWindow((request) => {
      if (active) receive(request);
    });
    return () => {
      active = false;
      void listener.then((stop) => stop());
      void activation.then((stop) => stop());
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
