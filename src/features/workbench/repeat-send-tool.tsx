import { useId, useLayoutEffect, useRef, useState } from "react";
import {
  ContractValidationError,
  type Operation,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { isOperationActive } from "@/lib/operation-state";
import {
  ScheduleDestination,
  ScheduleStartButton,
} from "./schedule-destination";
import { ScheduleStatus } from "./schedule-status";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import { NumericDraftInput } from "./numeric-draft-input";
import { useDraftFields } from "./use-draft-input";
import { AutomationHexInput } from "./automation-hex-input";
import { nativeErrorCode, nativeErrorText } from "@/lib/native-error";
import {
  useScheduleAdmission,
  type ScheduleAccess,
} from "./use-schedule-admission";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { useI18n, type DictKey } from "@/providers/i18n";
import {
  initialRepeatSendDraft,
  prepareRepeatSend,
  readRepeatResult,
  repeatSendFrameBytes,
  sameRepeatSend,
  type RepeatSendActionId,
  type RepeatSendDraft,
  type RepeatSendResult,
} from "./repeat-send-model";

type Run =
  | { phase: "idle" | "checking" | "starting" | "changed" }
  | { phase: "running"; admitted: Operation }
  | { phase: "unobserved"; admitted: Operation; code?: string }
  | { phase: "reading"; id: string }
  | { phase: "finished"; id: string; result: RepeatSendResult }
  | { phase: "failed"; id?: string; code?: string; cancelled: boolean };

type Access = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile"
> &
  ScheduleAccess & {
    startEventSeq: string;
    requireAllowed: (
      input: HostInvocation,
      signal: AbortSignal,
    ) => Promise<void>;
    cancel?: (operation: Operation, signal: AbortSignal) => Promise<void>;
  };

export function RepeatSendTool({
  access,
  actionId,
  operations,
  pending,
  draftBytes,
}: {
  access?: Access;
  actionId?: RepeatSendActionId;
  operations: readonly Operation[];
  pending?: import("./workspace-layout").WorkbenchToolContext["pendingRepeat"];
  draftBytes?: Uint8Array;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(initialRepeatSendDraft);
  const formId = useId();
  const [pressInterrupted, setPressInterrupted] = useState(false);
  const [submitted, setSubmitted] = useState<{
    id?: string;
    draft: RepeatSendDraft;
  }>({ draft: initialRepeatSendDraft });
  useUnsavedWork({
    id: formId,
    label: t("repeatSend.title"),
    dirty: JSON.stringify(draft) !== JSON.stringify(submitted.draft),
    retainAfterUnmount: false,
    discard: () => setDraft(submitted.draft),
  });
  const [run, setRun] = useState<Run>(() =>
    pending?.operation
      ? { phase: "unobserved", admitted: pending.operation }
      : { phase: "idle" },
  );
  const [stop, setStop] = useState<{ id: string; error?: string }>();
  const statusField = useRef<HTMLDivElement>(null);
  const request = useRef<AbortController | null>(null);
  const stopRequest = useRef<AbortController | null>(null);
  useLayoutEffect(
    () => () => {
      request.current?.abort();
    },
    [],
  );

  const { restriction: blocked, prepare } = useScheduleAdmission(
    access,
    actionId,
  );
  const target = access?.target;
  const settledId = "id" in run ? run.id : undefined;
  const active = target
    ? operations.reduce<Operation | undefined>(
        (last, op) =>
          op.operationId !== settledId &&
          sameRepeatSend(op, target) &&
          isOperationActive(op.state)
            ? op
            : last,
        undefined,
      )
    : undefined;
  const tracked =
    run.phase === "running" || run.phase === "unobserved"
      ? (operations.find(
          (op) =>
            op.operationId === run.admitted.operationId &&
            sameRepeatSend(op, run.admitted.target),
        ) ?? run.admitted)
      : undefined;
  const current =
    tracked && !isOperationActive(tracked.state)
      ? undefined
      : (tracked ?? active);
  const activeId = current?.operationId;
  const stopState = stop?.id === activeId ? stop : undefined;
  const cancelling =
    (stopState && !stopState.error) || current?.state === "cancel_requested";
  // 任务终态可能先于停止回执到达。只撤销旧停止请求，不打断独立的结果读取。
  useLayoutEffect(
    () => () => {
      stopRequest.current?.abort();
      stopRequest.current = null;
    },
    [activeId],
  );
  const busy =
    run.phase === "reading" ||
    run.phase === "checking" ||
    run.phase === "starting" ||
    run.phase === "running" ||
    run.phase === "unobserved" ||
    !!current;
  const prepared = prepareRepeatSend(draft, access?.startEventSeq ?? "1");
  const set = (field: keyof RepeatSendDraft, value: string) =>
    setDraft((previous) => ({ ...previous, [field]: value }));
  const { field: edit, composing, protect } = useDraftFields(draft, set);
  const numberField = (field: keyof typeof prepared.timing, label: DictKey) => {
    const { onChange, ...input } = edit(field);
    const [min, max] = prepared.limits[field];
    const error = prepared.timing[field] === undefined;
    const id = formId + "-" + field;
    return (
      <div className="grid min-w-0 content-start gap-1 text-sm">
        <label htmlFor={id}>{t(label)}</label>
        <NumericDraftInput
          id={id}

          min={min}
          max={max}
          step={1}
          {...input}
          aria-invalid={error || undefined}
          aria-describedby={error ? id + "-error" : undefined}
          disabled={busy}
          onValueChange={onChange}
        />
        {error && (
          <p
            className="text-destructive wrap-anywhere"
            id={id + "-error"}
            role="alert"
          >
            {t("workbench.integerRange", { min, max })}
          </p>
        )}
      </div>
    );
  };

  async function observe(
    scope: Access,
    operation: Operation,
    signal: AbortSignal,
  ) {
    if (signal.aborted) return;
    const id = operation.operationId;
    pending?.remember(operation);
    setRun({ phase: "running", admitted: operation });
    let completed: Operation;
    try {
      completed = await scope.waitForOperation(operation, signal, "terminal");
      if (signal.aborted) return;
      if (
        completed.operationId !== id ||
        completed.actionId !== operation.actionId ||
        !sameRepeatSend(completed, scope.target) ||
        isOperationActive(completed.state)
      )
        throw new ContractValidationError("Invalid repeat send settlement");
    } catch (error) {
      if (!signal.aborted)
        setRun({
          phase: "unobserved",
          admitted: operation,
          code: nativeErrorCode(error),
        });
      return;
    }

    // 终态已确认。此后读取结果文件失败也不能把任务当成仍在发送。
    stopRequest.current?.abort();
    pending?.forget(id);
    if (completed.state !== "succeeded") {
      setRun({
        phase: "failed",
        id,
        code: completed.error?.code,
        cancelled: completed.state === "cancelled",
      });
      return;
    }
    setRun({ phase: "reading", id });
    try {
      const result = await readRepeatResult(
        operation,
        completed,
        scope.target,
        scope.readFile,
        signal,
      );
      if (!signal.aborted) setRun({ phase: "finished", id, result });
    } catch (error) {
      if (!signal.aborted)
        setRun({
          phase: "failed",
          id,
          code: nativeErrorCode(error),
          cancelled: false,
        });
    }
  }

  async function start() {
    if (
      composing ||
      !access ||
      blocked ||
      !actionId ||
      !prepared.params ||
      busy ||
      request.current
    )
      return;
    const controller = new AbortController();
    request.current = controller;
    const { signal } = controller;
    statusField.current?.focus({ preventScroll: true });
    setPressInterrupted(false);
    setRun({ phase: "checking" });
    setStop(undefined);
    try {
      const input: HostInvocation = {
        actionId,
        target: access.target,
        params: prepared.params,
        executionMode: "independent",
      };
      const checked = await prepare(signal, async (waiting) => {
        await access.requireAllowed(input, waiting);
        return input;
      });
      signal.throwIfAborted();
      if (!checked) {
        setRun({ phase: "changed" });
        return;
      }
      setRun({ phase: "starting" });
      const accepted = await access.invoke(checked, signal);
      signal.throwIfAborted();
      if (
        accepted.actionId !== actionId ||
        !sameRepeatSend(accepted, access.target)
      )
        throw new ContractValidationError(
          "Repeat send belongs to another session",
        );
      setSubmitted({ id: accepted.operationId, draft });
      await observe(access, accepted, signal);
    } catch (error) {
      if (!signal.aborted)
        setRun({
          phase: "failed",
          code: nativeErrorCode(error),
          cancelled: false,
        });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  async function resumeObservation(scope: Access, operation: Operation) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    try {
      await observe(scope, operation, controller.signal);
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  function recheck() {
    if (
      !access ||
      !tracked ||
      run.phase !== "unobserved" ||
      !sameRepeatSend(tracked, access.target)
    )
      return;
    statusField.current?.focus({ preventScroll: true });
    void resumeObservation(access, tracked);
  }

  async function cancel() {
    if (
      !access?.cancel ||
      !current ||
      stopRequest.current ||
      cancelling ||
      !sameRepeatSend(current, access.target)
    )
      return;
    const controller = new AbortController();
    stopRequest.current = controller;
    statusField.current?.focus({ preventScroll: true });
    const id = current.operationId;
    setStop({ id });
    try {
      await access.cancel(current, controller.signal);
      if (!controller.signal.aborted) void resumeObservation(access, current);
    } catch (error) {
      if (!controller.signal.aborted)
        setStop({ id, error: nativeErrorCode(error) ?? "INTERNAL" });
    } finally {
      if (stopRequest.current === controller) stopRequest.current = null;
    }
  }

  const changed = (pressInterrupted || run.phase === "changed") && !current;
  const taskId = activeId ?? tracked?.operationId ?? settledId;
  const progress = current?.progress;
  const { timing } = prepared;
  const invalidAdvancedTiming =
    timing.startDelayMs === undefined ||
    timing.jitterMs === undefined ||
    (draft.startOn.trim() && timing.startTimeoutMs === undefined) ||
    (draft.expect.trim() && timing.responseTimeoutMs === undefined);
  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      <ScheduleDestination
        id={formId + "-destination"}
        access={access}
        restriction={blocked}
        changed={changed}
      />
      <div className="workbench-tool-page grid min-w-0 flex-1 content-start">
        {!actionId && (
          <p className="text-sm text-muted-foreground">
            {t("repeatSend.unavailable")}
          </p>
        )}
        {busy && taskId && submitted.id !== taskId && (
          <p className="text-sm text-muted-foreground">
            {t("repeatSend.localDraft")}
          </p>
        )}
        <AutomationHexInput
          label={t("repeatSend.sendHex")}
          error={prepared.errors?.send}
          {...edit("send")}
          disabled={busy}
        >
          {draftBytes &&
            draftBytes.length > 0 &&
            draftBytes.length <= repeatSendFrameBytes && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy || composing}
                {...protect}
                onClick={() => set("send", formatHex(draftBytes))}
              >
                {t("repeatSend.useDraft")}
              </Button>
            )}
        </AutomationHexInput>
        <div className="workbench-form-grid workbench-form-grid-pair">
          {numberField("periodMs", "repeatSend.period")}
          {numberField("count", "repeatSend.count")}
        </div>
        <details className="group">
          <summary
            className="cursor-pointer text-sm font-medium"
            onKeyDown={guardActionEnter}
          >
            {t("repeatSend.conditions")}
            {(prepared.errors?.startOn ||
              prepared.errors?.stopOn ||
              prepared.errors?.expect) && (
              <span className="ml-2 text-destructive group-open:hidden">
                {t("repeatSend.checkConditions")}
              </span>
            )}
            {invalidAdvancedTiming && (
              <span className="ml-2 text-destructive group-open:hidden">
                {t("repeatSend.checkTiming")}
              </span>
            )}
          </summary>
          <div className="mt-2 grid gap-3">
            <div className="workbench-form-grid workbench-form-grid-pair">
              {numberField("startDelayMs", "repeatSend.initialDelay")}
              {numberField("jitterMs", "repeatSend.jitter")}
            </div>
            <AutomationHexInput
              label={t("repeatSend.startHex")}
              error={prepared.errors?.startOn}
              {...edit("startOn")}
              disabled={busy}
            />
            {draft.startOn.trim() &&
              numberField("startTimeoutMs", "repeatSend.startTimeout")}
            <AutomationHexInput
              label={t("repeatSend.stopHex")}
              error={prepared.errors?.stopOn}
              {...edit("stopOn")}
              disabled={busy}
            />
            <AutomationHexInput
              label={t("repeatSend.expectHex")}
              error={prepared.errors?.expect}
              {...edit("expect")}
              disabled={busy}
            />
            {draft.expect.trim() &&
              numberField("responseTimeoutMs", "repeatSend.replyTimeout")}
          </div>
        </details>
        {prepared.send && (
          <div className="rounded-md border px-3 py-2">
            <p className="text-sm">
              {t("repeatSend.preview", { count: prepared.send.length })}
            </p>
            <code className="break-all">{formatHex(prepared.send)}</code>
          </div>
        )}
        {run.phase === "finished" && run.result.attempted.length > 0 && (
          <details>
            <summary
              className="cursor-pointer text-sm"
              onKeyDown={guardActionEnter}
            >
              <span>{t("repeatSend.receipts")}</span>
              {" · "}
              {t("commandSequence.lastRun")}
            </summary>
            <ul className="mt-2 max-h-40 space-y-1 overflow-auto text-sm">
              {run.result.attempted.map(
                ({ operationId, outcome, scheduledMs, startedMs }) => (
                  <li key={operationId} className="break-all">
                    {t("repeatSend.receipt", {
                      scheduled: scheduledMs,
                      started: startedMs,
                    })}{" "}
                    {t(`repeatSend.outcome.${outcome}`)} · {operationId}
                  </li>
                ),
              )}
            </ul>
          </details>
        )}
      </div>
      <div className="workbench-tool-footer">
        <ScheduleStatus
          composing={composing}
          statusRef={statusField}
          changed={changed}
        >
          {stopState?.error && (
            <p className="text-destructive" role="alert">
              {nativeErrorText({ code: stopState.error }, t)}
            </p>
          )}
          {run.phase === "checking" && <p>{t("calendar.preparing")}</p>}
          {run.phase === "starting" && <p>{t("repeatSend.submitting")}</p>}
          {run.phase === "reading" || (run.phase === "running" && !current) ? (
            <p>{t("commandSequence.readingResult")}</p>
          ) : null}
          {run.phase === "unobserved" && (
            <>
              {cancelling && <p>{t("repeatSend.cancelling")}</p>}
              <p>{t("repeatSend.unobserved")}</p>
              {run.code && <p>{nativeErrorText({ code: run.code }, t)}</p>}
            </>
          )}
          {current && run.phase !== "unobserved" && (
            <>
              <p>
                {t(
                  cancelling
                    ? "repeatSend.cancelling"
                    : current.state === "queued"
                      ? "workbench.operation.queued"
                      : "repeatSend.running",
                )}
              </p>
              {progress?.total && (
                <p>
                  {t("repeatSend.progress", {
                    completed: progress.completed,
                    total: progress.total,
                  })}
                </p>
              )}
            </>
          )}
          {settledId && !current && run.phase !== "reading" && (
            <span className="font-medium">{t("commandSequence.lastRun")}</span>
          )}
          {!current && run.phase === "failed" && (
            <p>
              {run.cancelled
                ? t("repeatSend.cancelled")
                : nativeErrorText({ code: run.code }, t)}
            </p>
          )}
          {!current && run.phase === "finished" && (
            <>
              <p>{t(`repeatSend.outcome.${run.result.outcome}`)}</p>
              <p>
                {t("repeatSend.resultSummary", {
                  completed: run.result.completed,
                  skipped: run.result.skippedSlots,
                })}
              </p>
            </>
          )}
          {taskId && (
            <p className="select-text text-xs wrap-anywhere text-muted-foreground">
              {t("repeatSend.task", { id: taskId })}
            </p>
          )}
        </ScheduleStatus>
        <div className="flex min-w-0 flex-wrap justify-end gap-2">
          <ScheduleStartButton
            inputs={[draft]}
            composing={composing}
            access={access}
            actionId={actionId}
            restriction={blocked}
            destinationId={formId + "-destination"}
            onInterrupt={() => setPressInterrupted(true)}
            onClick={() => void start()}
            disabled={!prepared.params || busy}
          >
            {t("repeatSend.start")}
          </ScheduleStartButton>
          {access &&
            run.phase === "unobserved" &&
            tracked &&
            sameRepeatSend(tracked, access.target) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={recheck}
              >
                {t("commandSequence.retryObservation")}
              </Button>
            )}
          {access?.cancel &&
            current &&
            sameRepeatSend(current, access.target) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={cancelling}
                onClick={() => void cancel()}
              >
                {t("repeatSend.cancel")}
              </Button>
            )}
        </div>
      </div>
    </section>
  );
}
