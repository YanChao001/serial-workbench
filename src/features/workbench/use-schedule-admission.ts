import { useCallback, useLayoutEffect, useRef } from "react";
import type { SessionSnapshot, Target } from "@serial-workbench/contracts";
import { useBeforeWorkbenchLeave } from "./workbench-dialog-exit";
import type { DictKey } from "@/providers/i18n";
import { sessionWriteRestriction } from "./session-write";

// 共用会话写入检查的工具在只读时仍要保留已接纳任务的观察和停止入口。
export function isScheduledTool(tool: string | null | undefined) {
  return (
    tool === "repeatSend" ||
    tool === "calendarSchedule" ||
    tool === "commandSequence" ||
    tool === "testSuite" ||
    tool === "ruleTrigger"
  );
}

export type ScheduleAccess = {
  session: SessionSnapshot;
  target: Target;
  port: string;
  permission?: "revoked" | "denied" | "checking";
};

function scheduleRestriction({
  session,
  permission,
}: ScheduleAccess): DictKey | undefined {
  if (permission === "revoked") return "workbench.accessLost";
  if (session.readOnly) return "workbench.readOnly";
  if (permission === "denied") return "workbench.writeRestricted";
  if (permission === "checking") return "calendar.preparing";
  return sessionWriteRestriction(session);
}

// 自动化工具按附着、会话和代次挂载。只撤销提交前的检查，独立任务由 Host 继续结算。
export function useScheduleGuard(
  access: ScheduleAccess | undefined,
  actionId: string | undefined,
  invalidate: () => void,
) {
  const restriction = access && scheduleRestriction(access);
  useBeforeWorkbenchLeave(invalidate);
  useLayoutEffect(
    () => invalidate,
    [
      access?.session.revision,
      access?.session.configurationRevision,
      restriction,
      actionId,
      invalidate,
    ],
  );
  return restriction;
}

export function useScheduleAdmission(
  access: ScheduleAccess | undefined,
  actionId: string | undefined,
) {
  const pending = useRef<AbortController | null>(null);
  const invalidate = useCallback(() => pending.current?.abort(), []);
  const restriction = useScheduleGuard(access, actionId, invalidate);
  async function prepare<T>(
    signal: AbortSignal,
    check: (waiting: AbortSignal, handoff: () => void) => Promise<T>,
  ) {
    const controller = new AbortController();
    pending.current = controller;
    const waiting = AbortSignal.any([signal, controller.signal]);
    // 浏览器文件上传使用同一次调用完成暂存和提交，交接后不再因权限更新撤销等待。
    function handoff() {
      if (pending.current === controller) pending.current = null;
    }
    try {
      const input = await check(waiting, handoff);
      waiting.throwIfAborted();
      return input;
    } catch (error) {
      if (!controller.signal.aborted) throw error;
      return undefined;
    } finally {
      handoff();
    }
  }
  return { restriction, prepare };
}
