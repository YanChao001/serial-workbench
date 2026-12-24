import { useLayoutEffect, useRef } from "react";
import type { SessionSnapshot, Target } from "@serial-workbench/contracts";
import type { HostInvocation } from "@/providers/host-context";
import type { DictKey } from "@/providers/i18n";
import { sessionWriteConflict } from "./session-write";

export type ScheduleAccess = {
  session: SessionSnapshot;
  target: Target;
  port: string;
  permission?: "revoked" | "denied" | "checking";
};

const gateLabels = {
  configuration_pending: "workbench.configurationPending",
  control_unknown: "workbench.controlUnknown",
  closing: "workbench.closing",
  disconnected: "workbench.disconnected",
} as const;

function scheduleRestriction({
  session,
  permission,
}: ScheduleAccess): DictKey | undefined {
  if (permission === "revoked") return "workbench.accessLost";
  if (session.readOnly) return "workbench.readOnly";
  if (permission === "denied") return "workbench.writeRestricted";
  if (permission === "checking") return "calendar.preparing";
  if (session.txGate !== "ready") return gateLabels[session.txGate];
  const conflict = sessionWriteConflict(session);
  if (conflict) return `nativeError.${conflict}`;
}

// 两个工具按附着、会话和代次挂载。只撤销提交前的检查，独立任务由 Host 继续结算。
export function useScheduleAdmission(
  access: ScheduleAccess | undefined,
  actionId: string | undefined,
) {
  const restriction = access && scheduleRestriction(access);
  const pending = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      pending.current?.abort();
    },
    [
      access?.session.revision,
      access?.session.configurationRevision,
      restriction,
      actionId,
    ],
  );
  async function prepare(
    signal: AbortSignal,
    check: (waiting: AbortSignal) => Promise<HostInvocation>,
  ) {
    const controller = new AbortController();
    pending.current = controller;
    const waiting = AbortSignal.any([signal, controller.signal]);
    try {
      const input = await check(waiting);
      waiting.throwIfAborted();
      return input;
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      return undefined;
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }
  return { restriction, prepare };
}
