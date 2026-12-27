import { createContext, useContext, useEffect, useRef } from "react";
import type { SessionSnapshot } from "@serial-workbench/contracts";
import { isEditableTarget } from "@/commands/shortcuts";
import { notifyMessage } from "@/lib/notifications";
import { openSessionWindow, type SessionWindowRequest } from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import type { SessionTab } from "./session-tabs";

type Host = Pick<HostContextValue, "connection" | "state">;
export type RuleWindowVisit = {
  operationId: string;
  monitorPosition?: string;
  current: (connection: Host["connection"]) => boolean;
};
type Visit = {
  request: SessionWindowRequest;
  rule?: RuleWindowVisit;
  finish: (accepted: boolean) => void;
};
export const SessionWindowContext = createContext<Visit | null | undefined>(
  undefined,
);

function localSession({ state, connection }: Host, id?: string) {
  if (
    !id ||
    state.status !== "ready" ||
    !connection ||
    connection.browser ||
    connection.lanRoute
  )
    return;
  const snapshot = state.sessions.find((s) => s.sessionId === id);
  if (
    snapshot?.state !== "open" ||
    state.replaySessionEpochs?.get(id) === snapshot.sessionEpoch
  )
    return;
  return snapshot;
}
export function resolveWindowTarget(
  host: Host,
  { target }: SessionWindowRequest,
) {
  const attachment = host.connection?.attachment;
  if (
    !attachment ||
    attachment.hostId !== target.hostId ||
    attachment.instanceEpoch !== target.instanceEpoch
  )
    return;
  // 本机 Host 可先就绪，再通过状态订阅填入会话。已知的旧代或关闭会话仍立即拒绝。
  if (
    !host.connection?.browser &&
    !host.connection?.lanRoute &&
    host.state.status === "ready" &&
    !host.state.sessions.some(
      (session) => session.sessionId === target.sessionId,
    )
  )
    return "missing" as const;
  const session = localSession(host, target.sessionId);
  return session?.sessionEpoch === target.sessionEpoch ? session : undefined;
}

export function sessionWindowBlocked() {
  // 焦点移到弹层内的按钮时，切页仍会打断编辑。
  if (isEditableTarget(document.activeElement)) return true;
  return !!document.querySelector(
    ':is([role="dialog"][aria-modal="true"], [data-slot="popover-content"], [role="alertdialog"], [role="menu"], [role="listbox"]):not([data-state="closed"])',
  );
}

export function useSessionWindow(
  host: Host,
  selected: SessionTab | undefined,
  selectedTabId: string | undefined,
  show: (s: SessionSnapshot) => void,
  ready: boolean,
  blocked: boolean,
  isClosing: (session: SessionSnapshot) => boolean,
  openRule: (trigger: HTMLElement, rule: RuleWindowVisit) => void,
) {
  const visit = useContext(SessionWindowContext);
  const { t } = useI18n();
  const attempted = useRef<string | null>(null);
  useEffect(() => {
    if (!visit || !ready) return;
    const { request, finish, rule } = visit;
    const session = resolveWindowTarget(host, request);
    // 本窗口请求关闭后，Host 快照可能仍为 open。切换前和聚焦时都要核对。
    if (
      !session ||
      session === "missing" ||
      isClosing(session) ||
      blocked ||
      sessionWindowBlocked()
    )
      return finish(false);
    if (rule && (session.readOnly || !rule.current(host.connection)))
      return finish(false);
    if (!selected?.captureRef && selected?.sessionId === session.sessionId) {
      // 切换会话后，原焦点可能仍在操作新会话的关闭按钮上。
      const tab = selectedTabId && document.getElementById(selectedTabId);
      if (!tab) return finish(false);
      tab.focus();
      if (document.activeElement !== tab) return finish(false);
      if (rule) openRule(tab, rule);
      return finish(true);
    }
    if (attempted.current === request.requestId) return finish(false);
    attempted.current = request.requestId;
    show(session);
  }, [
    visit,
    ready,
    blocked,
    isClosing,
    host,
    selected,
    selectedTabId,
    show,
    openRule,
  ]);

  const { connection } = host;
  if (
    visit === undefined ||
    !connection ||
    connection.browser ||
    connection.lanRoute
  )
    return;
  const { hostId, instanceEpoch } = connection.attachment;
  function destination(tab: SessionTab) {
    const session = !tab.captureRef && localSession(host, tab.sessionId);
    // 设备身份仅用于作废旧手势或菜单，跨窗契约仍使用原会话目标。
    if (session && !isClosing(session))
      return {
        deviceId: session.deviceId,
        target: {
          hostId,
          instanceEpoch,
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
        },
      };
  }
  return {
    label: t("workbench.openSessionWindow"),
    canOpen: (tab: SessionTab) => !!destination(tab),
    scope: (tab: SessionTab) =>
      JSON.stringify([connection.generation, destination(tab)]),
    open(tab: SessionTab) {
      const value = destination(tab)?.target;
      if (value)
        void openSessionWindow(value).catch(() =>
          notifyMessage("error", t("workbench.sessionWindowFailed")),
        );
    },
  };
}
