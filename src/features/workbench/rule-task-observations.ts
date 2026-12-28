import { createContext, useContext, useSyncExternalStore } from "react";
import {
  ContractValidationError,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import type { SubmittedRule } from "./rule-definition";
import type { ThresholdTask } from "./threshold-task";
import { isOperationActive } from "@/lib/operation-state";
import { notifyMessage } from "@/lib/notifications";
import { isRecord } from "@/lib/settings-model";
import {
  presentBackgroundRuleAlert,
  type BackgroundAlertResult,
} from "@/lib/tauri";
import type { HostContextValue } from "@/providers/host-context";
import {
  readRuleResult,
  sameRule,
  type RuleResult,
} from "./rule-trigger-model";

export type RuleTaskAccess = Pick<
  HostContextValue,
  "waitForOperation" | "readFile"
> & {
  scope: string;
  target: Target;
};

type BackgroundAlert =
  "armed" | "muted" | "requesting" | BackgroundAlertResult | "unavailable";

type RuleObservation =
  | { id: string; report: RuleResult; terminal: true }
  | { id: string; stopped: true; terminal: true }
  | { id: string; error: unknown; terminal: boolean };

type Entry = {
  scope: string;
  operation: Operation;
  controller: AbortController;
  pending: boolean;
  submitted?: SubmittedRule;
  alert?: BackgroundAlert;
  activationId?: string;
  outcome?: Promise<RuleObservation>;
  notification?: RuleObservation;
  matchOrder?: number;
};

async function observeRule(
  access: RuleTaskAccess,
  operation: Operation,
  signal: AbortSignal,
): Promise<RuleObservation> {
  const id = operation.operationId;
  try {
    const terminal = await access.waitForOperation(operation, signal);
    signal.throwIfAborted();
    if (
      terminal.operationId !== id ||
      terminal.actionId !== operation.actionId ||
      !sameRule(terminal, access.target)
    )
      throw new ContractValidationError(
        "Rule terminal belongs to another operation",
      );
    if (terminal.state === "cancelled")
      return { id, stopped: true, terminal: true };
    if (terminal.state !== "succeeded")
      return { id, error: terminal.error, terminal: true };
    const report = await readRuleResult(
      operation,
      terminal,
      access.target,
      access.readFile,
      signal,
    );
    return { id, report, terminal: true };
  } catch (error) {
    const terminal =
      isRecord(error) &&
      error.operationId === id &&
      error.executionHostId === operation.executionHostId &&
      typeof error.operationState === "string";
    if (terminal && error.operationState === "cancelled")
      return { id, stopped: true, terminal: true };
    return { id, error, terminal };
  }
}

export function createRuleTaskObservations() {
  const monitors = new Map<string, ThresholdTask>();
  let backgroundEnabled = false;
  const entries = new Map<string, Entry>();
  let revision = 0;
  const alertListeners = new Set<() => void>();
  function taskEntry(access: RuleTaskAccess, operation: Operation) {
    const entry = entries.get(
      JSON.stringify([access.scope, operation.operationId]),
    );
    return entry &&
      entry.operation.actionId === operation.actionId &&
      sameRule(entry.operation, access.target) &&
      sameRule(operation, access.target)
      ? entry
      : undefined;
  }
  function announceChange() {
    revision++;
    for (const listener of alertListeners) listener();
  }
  function setAlert(entry: Entry, alert?: BackgroundAlert) {
    if (entry.controller.signal.aborted) return;
    entry.alert = alert;
    announceChange();
  }
  function requestAlert(entry: Entry, result: RuleObservation) {
    if (
      entry.alert !== "armed" ||
      entry.controller.signal.aborted ||
      !result.terminal
    )
      return;
    if (!("report" in result) || result.report.outcome !== "notification") {
      setAlert(entry);
      return;
    }
    // 任务可在规则面板关闭后结束，提交系统提醒前再核对后台偏好。
    if (!backgroundEnabled) {
      setAlert(entry, "backgroundDisabled");
      return;
    }
    setAlert(entry, "requesting");
    entry.activationId = crypto.randomUUID();
    void presentBackgroundRuleAlert(
      result.report.message,
      entry.activationId,
    ).then(
      (result) => setAlert(entry, result),
      () => setAlert(entry, "unavailable"),
    );
  }
  const trim = () => {
    for (const [key, entry] of entries) {
      if (entries.size <= 64) break;
      if (!entry.pending) {
        entries.delete(key);
        if (entry.notification || entry.alert === "armed") announceChange();
      }
    }
  };
  return {
    monitors: monitors as ReadonlyMap<string, ThresholdTask>,
    setMonitor(scope: string, task?: ThresholdTask) {
      const prior = monitors.get(scope);
      if (prior === task) return;
      prior?.dispose();
      monitors.delete(scope);
      if (task) {
        monitors.set(scope, task);
        // 只在入口出现或失效时刷新标签。实际报警位置由用户打开时读取。
        let available = !!task.latestAlarm();
        task.subscribe(() => {
          const next = !!task.latestAlarm();
          if (next === available) return;
          available = next;
          announceChange();
        });
      }
      announceChange();
    },
    backgroundEnabled: () => backgroundEnabled,
    revision: () => revision,
    setBackgroundEnabled(enabled: boolean) {
      if (enabled === backgroundEnabled) return;
      backgroundEnabled = enabled;
      announceChange();
    },
    takeActivation(id: string) {
      if (!id) return;
      for (const [key, entry] of entries) {
        if (entry.activationId !== id) continue;
        delete entry.activationId;
        // 点击可能先于提交回执到达，只回看本窗口已核验且仍保留的命中。
        if (
          !entry.notification ||
          (entry.alert !== "submitted" && entry.alert !== "requesting")
        )
          return;
        return {
          scope: entry.scope,
          operation: entry.operation,
          monitorPosition: undefined,
          current: () =>
            entries.get(key) === entry &&
            (entry.alert === "submitted" || entry.alert === "requesting"),
        };
      }
      for (const [scope, monitor] of monitors) {
        const match = monitor.takeActivation(id);
        if (match)
          return {
            ...match,
            scope,
            current: () => monitors.get(scope) === monitor && match.current(),
          };
      }
    },
    latestMatch(scope: string, target: Target) {
      // 重新打开面板会调整缓存顺序。按结果通过校验的先后选取，不按最近查看排序。
      let latest: Entry | undefined;
      for (const entry of entries.values()) {
        if (
          entry.scope === scope &&
          entry.notification &&
          (entry.matchOrder ?? 0) > (latest?.matchOrder ?? 0) &&
          sameRule(entry.operation, target)
        )
          latest = entry;
      }
      const result = latest?.notification;
      if (
        result &&
        "report" in result &&
        result.report.outcome === "notification"
      )
        return { id: result.id, source: result.report.source };
    },
    armedOperation(
      scope: string,
      target: Target,
      state: "waiting" | "interrupted" = "waiting",
    ) {
      if (!backgroundEnabled) return;
      let armed: string | undefined;
      for (const entry of entries.values()) {
        if (
          entry.scope === scope &&
          entry.alert === "armed" &&
          (state === "waiting"
            ? entry.pending
            : !entry.pending && !entry.outcome) &&
          sameRule(entry.operation, target)
        )
          armed = entry.operation.operationId;
      }
      return armed;
    },
    observe(
      access: RuleTaskAccess,
      operation: Operation,
      backgroundAlert = false,
      submitted?: SubmittedRule,
    ) {
      const key = JSON.stringify([access.scope, operation.operationId]);
      const entry: Entry = entries.get(key) ?? {
        scope: access.scope,
        operation,
        controller: new AbortController(),
        pending: true,
      };
      // Reopening a previously observed task changes the selection, not its observer.
      entries.delete(key);
      entries.set(key, entry);
      // 事件流可先于提交答复出现。只由已核验的提交补全一次，切换查看不改版本。
      if (
        submitted &&
        !entry.submitted &&
        taskEntry(access, operation) === entry
      ) {
        entry.submitted = submitted;
        announceChange();
      }
      if (!entry.outcome) {
        entry.pending = true;
        entry.outcome = observeRule(
          access,
          operation,
          entry.controller.signal,
        ).then((result) => {
          entry.pending = false;
          if (entry.controller.signal.aborted) return result;
          if (!result.terminal) {
            entry.outcome = undefined;
            if (entry.alert === "armed") announceChange();
          }
          if ("report" in result && result.report.outcome === "notification") {
            entry.notification = result;
            entry.matchOrder = revision + 1;
            announceChange();
            notifyMessage("info", result.report.message, { id: key });
          }
          trim();
          return result;
        });
        trim();
      }
      if (backgroundAlert && !entry.alert) setAlert(entry, "armed");
      else if (entry.alert === "armed") announceChange();
      if (entry.alert === "armed")
        void entry.outcome.then((outcome) => requestAlert(entry, outcome));
      return entry.outcome;
    },
    submission(access: RuleTaskAccess, operation: Operation) {
      return taskEntry(access, operation)?.submitted;
    },
    backgroundAlert(access: RuleTaskAccess, operation: Operation) {
      return taskEntry(access, operation)?.alert;
    },
    muteBackgroundAlert(access: RuleTaskAccess, operation: Operation) {
      const entry = taskEntry(access, operation);
      if (entry?.alert === "armed") setAlert(entry, "muted");
    },
    subscribeBackgroundAlerts(listener: () => void) {
      alertListeners.add(listener);
      return () => {
        alertListeners.delete(listener);
      };
    },
    tasks(access: RuleTaskAccess, operations: readonly Operation[]) {
      // A local admission can precede the operation stream or outlive its retained window.
      const tasks = new Map<string, Operation>();
      const interrupted = new Map<string, Operation>();
      const matches = new Map<
        string,
        { operation: Operation; result: RuleObservation }
      >();
      let recent: Operation | undefined;
      for (const entry of entries.values()) {
        if (
          entry.scope !== access.scope ||
          !sameRule(entry.operation, access.target)
        )
          continue;
        recent = entry.operation;
        if (entry.notification)
          matches.set(recent.operationId, {
            operation: recent,
            result: entry.notification,
          });
        // Host 已结束也可能尚未读到规则报告。保留原任务供用户重查。
        else if (entry.alert === "armed" && !entry.pending && !entry.outcome)
          interrupted.set(recent.operationId, recent);
        else if (entry.pending || !entry.outcome)
          tasks.set(recent.operationId, recent);
      }
      for (const operation of operations) {
        // A verified result takes precedence over a delayed running snapshot.
        if (
          matches.has(operation.operationId) ||
          interrupted.has(operation.operationId) ||
          !sameRule(operation, access.target)
        )
          continue;
        if (isOperationActive(operation.state))
          tasks.set(operation.operationId, operation);
        else tasks.delete(operation.operationId);
      }
      return { recent, matches, interrupted, active: [...tasks.values()] };
    },
    dispose() {
      for (const monitor of monitors.values()) monitor.dispose();
      monitors.clear();
      for (const entry of entries.values()) entry.controller.abort();
      entries.clear();
    },
  };
}

export const RuleTaskObservationsContext = createContext<ReturnType<
  typeof createRuleTaskObservations
> | null>(null);
export type { RuleObservation };

const noAlerts = () => () => {};
export function useRuleTaskObservations() {
  const observations = useContext(RuleTaskObservationsContext);
  useSyncExternalStore(
    observations?.subscribeBackgroundAlerts ?? noAlerts,
    () => observations?.revision() ?? 0,
  );
  return observations;
}
