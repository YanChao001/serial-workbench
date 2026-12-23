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
  type RuleWindowVisit,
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
  const { pathname, key } = useLocation();
  const ruleNavigation = useRef<string | null>(null);
  const restoring = useRef<{
    request: SessionWindowRequest;
    rule: RuleWindowVisit;
    from?: string;
  } | null>(null);
  const [visit, setVisit] =
    useState<ContextType<typeof SessionWindowContext>>(null);
  const latest = useRef<{
    id: bigint;
    phase: "refreshing" | "settled" | "handled";
  } | null>(null);
  const receive = useEffectEvent((request: SessionWindowRequest) => {
    const { requestId } = request;
    // 原生端按窗口进程递增编号。仅未答复的同号请求可以重新核对，旧请求不能抢焦点。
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
        // 刷新只更新目录。下一次投递按最新快照核对，仍缺失就答复拒绝。
        const settle = () => {
          if (latest.current === pending)
            latest.current = { id, phase: "settled" };
        };
        void host.refresh({ projectionsOnly: true }).then(settle, settle);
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
    restoring.current = null;
    ruleNavigation.current = null;
    startTransition(() => {
      if (pathname !== "/") void navigate("/");
      setVisit({ request, finish });
    });
  });
  const restored = useEffectEvent((id: string, shown: boolean) => {
    const pending = restoring.current;
    if (!pending || pending.request.requestId !== id) return;
    restoring.current = null;
    if (!shown) {
      notifyMessage("warning", t("ruleTrigger.returnFailed"));
      return;
    }
    const { request, rule } = pending;
    const session = resolveWindowTarget(host, request);
    if (
      !rule.current(host.connection) ||
      !session ||
      session === "missing" ||
      session.readOnly
    ) {
      notifyMessage("warning", t("ruleTrigger.returnExpired"));
      return;
    }
    const finish = (accepted: boolean) => {
      setVisit((active) => (active?.request === request ? null : active));
      if (!accepted) notifyMessage("warning", t("ruleTrigger.returnBlocked"));
    };
    if (
      ruleNavigation.current !== id ||
      pending.from !== key ||
      visit ||
      sessionWindowBlocked()
    )
      return finish(false);
    startTransition(() => {
      if (pathname !== "/") void navigate("/");
      setVisit({
        request,
        finish,
        rule: {
          ...rule,
          // 挂载工作台或切到目标标签时仍可能收到新的用户操作。
          current: (owner) =>
            ruleNavigation.current === id && rule.current(owner),
        },
      });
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
    // 唤起窗口不授予切换会话的权限。等待期间若有新点击，只有最后一次能继续。
    ruleNavigation.current = id;
    restoring.current = {
      request,
      rule: { operationId, monitorPosition: match.monitorPosition, current },
      from: visit || sessionWindowBlocked() ? undefined : key,
    };
    void showRuleAlertWindow().then(
      () => restored(id, true),
      () => restored(id, false),
    );
  });
  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    // 恢复窗口期间可能已编辑后移焦，或在同一路由切换标签。用户的新操作优先。
    const interrupt = () => {
      ruleNavigation.current = null;
    };
    const events = ["pointerdown", "keydown", "input", "click"] as const;
    for (const event of events)
      document.addEventListener(event, interrupt, true);
    const activation = onRuleAlertActivated((id) => {
      if (active) activate(id);
    });
    const listener = onSessionWindow((request) => {
      if (active) receive(request);
    });
    return () => {
      active = false;
      restoring.current = null;
      ruleNavigation.current = null;
      for (const event of events)
        document.removeEventListener(event, interrupt, true);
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
