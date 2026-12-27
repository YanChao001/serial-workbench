import {
  ContractValidationError,
  type SessionSnapshot,
  type Operation,
  type Target,
} from "@serial-workbench/contracts";
import {
  delayWithSignal,
  HostRequestError,
} from "@serial-workbench/host-client";
import type { HostConnection } from "@/lib/host-client";
import { readVerifiedFile } from "@/lib/host-reader";
import { readNextEventSeq } from "@/lib/host-stream-cursor";
import {
  matchesOperationUpdate,
  matchesSessionOperation,
} from "@/lib/host-target";
import { dismissNotification, notifyMessage } from "@/lib/notifications";
import { isOperationActive } from "@/lib/operation-state";
import { isRecord } from "@/lib/settings-model";
import {
  presentBackgroundRuleAlert,
  type BackgroundAlertResult,
} from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { createAlarmTone } from "./alarm-tone";
import type { LiveThreshold } from "./live-field-threshold";
import { readThresholdPage, type ThresholdEvent } from "./threshold-reader";

export type ThresholdAccess = Pick<
  HostContextValue,
  "invoke" | "watchActions" | "refreshOperation" | "readFile"
> & {
  scope: string;
  actionId?: string;
  connection: HostConnection;
  target: Target;
  port: string;
  configurationRevision: string;
  readDenied?: boolean;
  check(input: HostInvocation, signal: AbortSignal): Promise<void>;
  cancel(operation: Operation, signal: AbortSignal): Promise<void>;
};
type Phase =
  | "checking"
  | "submitting"
  | "queued"
  | "running"
  | "stopping"
  | "stopped"
  | "failed"
  | "already_armed"
  | "source_changed"
  | "disconnected"
  | "interrupted";
type Snapshot = {
  phase: Phase;
  events: ThresholdEvent[];
  gap: boolean;
  error?: unknown;
  soundFailed?: boolean;
  trayResult?: BackgroundAlertResult | "unavailable" | "requesting";
  muted?: boolean;
  revoked?: boolean;
  operationId?: string;
};

async function readOutcome(
  access: ThresholdAccess,
  operation: Operation,
  signal: AbortSignal,
): Promise<{
  phase: "source_changed" | "already_armed" | "disconnected";
  lastPosition: string;
}> {
  const ref =
    operation.result?.kind === "reference"
      ? operation.result.value.resultRef
      : undefined;
  if (
    ref?.kind !== "plugin_result" ||
    ref.id !== operation.operationId ||
    ref.hostId !== access.target.hostId
  )
    throw new ContractValidationError();
  const bytes = await readVerifiedFile(ref, access.readFile, signal);
  const value: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  if (
    !isRecord(value) ||
    (value.outcome !== "source_changed" &&
      value.outcome !== "already_armed" &&
      value.outcome !== "disconnected") ||
    typeof value.lastPosition !== "string" ||
    parseU64(value.lastPosition) === undefined
  )
    throw new ContractValidationError();
  return {
    phase: value.outcome,
    lastPosition: value.lastPosition,
  };
}

export function monitorParameters(
  definition: string,
  configurationRevision: string,
  startEventSeq: string,
) {
  return {
    definition,
    configurationRevision,
    startEventSeq,
    startAtBoundary: true,
  };
}

export type ThresholdTask = ReturnType<typeof startThresholdTask>;
export function startThresholdTask(
  access: ThresholdAccess,
  options: {
    rule: LiveThreshold;
    definition: string;
    sound: boolean;
    tray: boolean;
    backgroundEnabled: () => boolean;
    label: (latest: ThresholdEvent, raised?: ThresholdEvent) => string;
  },
) {
  const { connection, target, configurationRevision, actionId } = access;
  const owner = new AbortController();
  const { signal } = owner;
  const listeners = new Set<() => void>();
  let snapshot: Snapshot = { phase: "checking", events: [], gap: false };
  function update(patch: Partial<Snapshot>) {
    if (signal.aborted) return;
    snapshot = { ...snapshot, ...patch };
    for (const listener of listeners) listener();
  }
  let tone: ReturnType<typeof createAlarmTone> | undefined;
  // 标识随报警记录淘汰。点击可以早于系统回执，消费后保留有效性供窗口恢复时复核。
  const activations = new WeakMap<ThresholdEvent, string | null>();
  let latestNotice = 0;
  let pendingNotice: string | undefined;
  let closeOnToneEnd = false;
  let operation: Operation | undefined;
  let after = "0";
  let stopRequested = false;
  let revoked = false;
  let unsubscribe: (() => void) | undefined;
  const toastId = "monitor-" + access.scope;
  function revoke() {
    if (revoked || signal.aborted) return;
    revoked = true;
    mute();
    clear();
    update({ gap: true, revoked: true });
  }
  function mute() {
    tone?.close();
    tone = undefined;
    update({ muted: true });
  }
  function announce(events: ThresholdEvent[], final = false) {
    const latest = events[0];
    if (!latest || stopRequested || revoked || signal.aborted) return;
    const raised = events.find((event) => event.active);
    const message = options.label(latest, latest.active ? undefined : raised);
    notifyMessage(latest.active ? "warning" : "success", message, {
      id: toastId,
    });
    if (!raised || snapshot.muted || performance.now() < latestNotice) return;
    latestNotice = performance.now() + 5000;
    if (tone && !document.hidden) {
      closeOnToneEnd = final;
      tone.play(final ? tone.close : undefined);
    }
    if (
      !options.tray ||
      !options.backgroundEnabled() ||
      pendingNotice !== undefined
    )
      return;
    const id = crypto.randomUUID();
    pendingNotice = id;
    activations.set(raised, id);
    // 新回执到达前保留正在进行的权限自检。
    if (snapshot.trayResult !== "permissionRequired")
      update({ trayResult: "requesting" });
    const settle = (trayResult: BackgroundAlertResult | "unavailable") => {
      if (pendingNotice !== id) return;
      pendingNotice = undefined;
      if (trayResult !== "submitted") activations.delete(raised);
      update({ trayResult });
    };
    void presentBackgroundRuleAlert(message, id).then(settle, () =>
      settle("unavailable"),
    );
  }
  function dispose() {
    owner.abort();
    unsubscribe?.();
    tone?.close();
    dismissNotification(toastId);
    listeners.clear();
  }
  function finish(phase: Phase, error?: unknown) {
    if (!closeOnToneEnd) tone?.close();
    update({ phase, error });
  }
  function clear() {
    dismissNotification(toastId);
    pendingNotice = undefined;
    latestNotice = 0;
    update({ events: [], trayResult: undefined });
  }
  async function cancel() {
    if (!operation) return;
    const stopping = operation;
    try {
      await access.cancel(stopping, signal);
    } catch (error) {
      if (!signal.aborted && snapshot.phase === "stopping") {
        stopRequested = false;
        update({ phase: "running", error });
      }
    }
  }
  function stop() {
    if (signal.aborted || stopRequested) return;
    if (snapshot.phase === "checking") {
      finish("stopped");
      dispose();
      return;
    }
    const resume = snapshot.phase === "interrupted";
    stopRequested = true;
    update({ phase: "stopping", error: undefined });
    if (operation) void cancel();
    if (resume) void observe();
  }
  async function drain(id: string, final: boolean) {
    // 一次轮询最多两页。先收齐再发提醒，第二页失败时下次从未提交的游标重读。
    let cursor = after;
    let gap = snapshot.gap;
    const batch: ThresholdEvent[] = [];
    for (let attempt = 0; !revoked && (final || attempt < 2); attempt++) {
      let page: Awaited<ReturnType<typeof readThresholdPage>>;
      try {
        page = await readThresholdPage(
          connection,
          target,
          id,
          options.rule.field,
          configurationRevision,
          cursor,
          signal,
          actionId,
        );
      } catch (error) {
        if (
          error instanceof HostRequestError &&
          error.code === "NOT_FOUND" &&
          cursor === "0"
        )
          return;
        throw error;
      }
      signal.throwIfAborted();
      if (revoked) return;
      cursor = page.nextPosition;
      gap ||= page.gap;
      batch.unshift(...page.events.reverse());
      if (!final && page.hasMore && attempt === 0) continue;
      if (cursor !== after) {
        after = cursor;
        update({ events: batch.concat(snapshot.events).slice(0, 64), gap });
        if (!final) announce(batch);
        batch.length = 0;
      }
      if (!page.hasMore) return;
    }
  }
  // 串行取页。接纳后，即使面板已关闭，停止也只发给本次确认的操作。
  async function observe() {
    let refreshAt = 0;
    try {
      while (operation && isOperationActive(operation.state)) {
        if (performance.now() >= refreshAt || stopRequested) {
          const next = await access.refreshOperation(operation, signal);
          signal.throwIfAborted();
          if (!matchesOperationUpdate(next, operation))
            throw new ContractValidationError();
          operation = next;
          if (!isOperationActive(next.state)) break;
          if (next.state === "running" && snapshot.phase === "queued")
            update({ phase: "running" });
          refreshAt = performance.now() + 1000;
        }
        if (operation.state !== "queued")
          await drain(operation.operationId, false);
        await delayWithSignal(250, signal);
      }
      if (!operation) return;
      if (operation.state !== "cancelled" && operation.state !== "succeeded") {
        clear();
        finish("failed", operation.error);
        return;
      }
      const result =
        operation.state === "cancelled"
          ? undefined
          : await readOutcome(access, operation, signal);
      // 已确认的终态不因末页被淘汰或撤权而丢失。
      try {
        const previous = after;
        if (result?.lastPosition !== after)
          await drain(operation.operationId, true);
        if (result && result.lastPosition !== after) update({ gap: true });
        else if (result?.phase === "source_changed" && previous !== after) {
          // 最后一次轮询可能直接看到终态。只合并本次读到、仍可回看的变化。
          const cutoff = BigInt(previous);
          announce(
            snapshot.events.filter((event) => BigInt(event.position) > cutoff),
            true,
          );
        }
      } catch (error) {
        if (signal.aborted) return;
        if (
          error instanceof HostRequestError &&
          error.code === "PERMISSION_DENIED"
        )
          revoke();
        else update({ gap: true });
      }
      finish(result?.phase ?? "stopped");
    } catch (error) {
      if (signal.aborted) return;
      if (
        error instanceof HostRequestError &&
        error.code === "PERMISSION_DENIED"
      )
        revoke();
      else if (error instanceof ContractValidationError) clear();
      if (operation && isOperationActive(operation.state)) {
        update({ phase: "interrupted", error });
        return;
      }
      finish("failed", error);
    }
  }
  async function start() {
    try {
      if (!actionId) throw new ContractValidationError();
      if (options.sound) {
        const fail = () => update({ soundFailed: true });
        try {
          tone = createAlarmTone(fail);
        } catch {
          fail();
        }
      }
      const startEventSeq = await readNextEventSeq(connection, target, signal);
      const input: HostInvocation = {
        actionId,
        target,
        executionMode: "independent",
        params: monitorParameters(
          options.definition,
          configurationRevision,
          startEventSeq,
        ),
      };
      await access.check(input, signal);
      signal.throwIfAborted();
      update({ phase: "submitting" });
      const accepted = await access.invoke(input);
      if (
        accepted.actionId !== actionId ||
        accepted.executionMode !== "independent" ||
        !matchesSessionOperation(accepted, target)
      )
        throw new ContractValidationError();
      operation = accepted;
      if (signal.aborted) return;
      update({
        operationId: accepted.operationId,
        phase: stopRequested
          ? "stopping"
          : accepted.state === "queued"
            ? "queued"
            : "running",
      });
      if (stopRequested && isOperationActive(accepted.state)) void cancel();
      unsubscribe = access.watchActions(
        [{ actionId, target, params: input.params }],
        ([check]) => {
          if (check?.result?.allowed === false) {
            revoke();
          }
        },
      );
      await observe();
    } catch (error) {
      if (!signal.aborted) finish("failed", error);
    }
  }
  void start();
  return {
    rule: options.rule,
    dismissNotice: () => dismissNotification(toastId),
    latestAlarm(expected: Target = target) {
      if (
        !operation ||
        signal.aborted ||
        revoked ||
        !matchesSessionOperation(operation, expected)
      )
        return;
      const alarm = snapshot.events.find((event) => event.active);
      if (alarm)
        return { id: operation.operationId, monitorPosition: alarm.position };
    },
    takeActivation(id: string) {
      if (!operation || signal.aborted) return;
      const event = snapshot.events.find(
        (item) => activations.get(item) === id,
      );
      if (!event) return;
      activations.set(event, null);
      return {
        operation,
        monitorPosition: event.position,
        current: () =>
          !signal.aborted &&
          activations.has(event) &&
          snapshot.events.includes(event),
      };
    },
    stopping: () => stopRequested,
    alerts: options.sound || options.tray,
    current: (client: HostConnection, sessions: SessionSnapshot[]) =>
      client === connection &&
      sessions.some(
        (s) =>
          s.sessionId === target.sessionId &&
          s.sessionEpoch === target.sessionEpoch &&
          s.state === "open",
      ),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    snapshot: () => snapshot,
    dispose,
    stop,
    mute,
    retry() {
      if (snapshot.phase !== "interrupted") return;
      update({
        phase: stopRequested ? "stopping" : "running",
        error: undefined,
      });
      void observe();
    },
  };
}
