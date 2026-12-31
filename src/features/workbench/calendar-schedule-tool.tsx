import {
  useLayoutEffect,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ContractValidationError,
  type Operation,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import {
  ScheduleDestination,
  ScheduleStartButton,
} from "./schedule-destination";
import { ScheduleStatus } from "./schedule-status";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { isOperationActive } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Input } from "@/components/ui/input";
import { NumericDraftInput } from "./numeric-draft-input";
import { useDraftFields } from "./use-draft-input";
import { AutomationHexInput } from "./automation-hex-input";
import { pasteSeparatedLines } from "./single-line-paste";
import { isRecord } from "@/lib/settings-model";
import { nativeErrorText } from "@/lib/native-error";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useUnsavedWork } from "@/providers/unsaved-work";
import { calendarMaxRuns } from "../../../packages/plugin-sdk/examples/reference-automation/calendar-settings";
import {
  prepareCalendar,
  readCalendarResult,
  sameCalendar,
  type CalendarActionId,
  type CalendarDraft,
  type CalendarField,
  type CalendarInput,
  type CalendarPreview,
  type CalendarReport,
} from "./calendar-tool-model";
import {
  useScheduleAdmission,
  type ScheduleAccess,
} from "./use-schedule-admission";
import { repeatSendFrameBytes } from "./repeat-send-model";

type Access = Pick<
  HostContextValue,
  "invoke" | "waitForOperation" | "readFile"
> &
  ScheduleAccess & {
    prepare: (
      params: CalendarInput,
      signal: AbortSignal,
    ) => Promise<HostInvocation>;
    cancel?: (operation: Operation, signal?: AbortSignal) => Promise<void>;
  };
type ScheduledRequest = {
  controller: AbortController;
  submitted: boolean;
  stopRequested: boolean;
};
type Settlement = { id: string } & (
  | { report: CalendarReport }
  | { error: unknown; cancelled: boolean; terminal: boolean }
);

function iso(ms: number) {
  return new Date(ms).toISOString();
}

export function CalendarScheduleTool({
  access,
  actionId,
  operations,
  draftBytes,
  remembered,
  remember,
}: {
  access?: Access;
  actionId?: CalendarActionId;
  operations: readonly Operation[];
  draftBytes?: Uint8Array;
  remembered?: Operation;
  remember: (operation: Operation) => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<CalendarDraft>(() => ({
    mode: "once",
    at: "",
    endAt: "",
    expression: "",
    timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC",
    count: "1",
    hex: "",
  }));
  const workId = useId();
  const [saved, setSaved] = useState<{ id?: string; draft: CalendarDraft }>({
    draft,
  });
  const [admitted, setAdmitted] = useState(remembered);
  const [phase, setPhase] = useState<
    "preparing" | "submitting" | "stopQueued"
  >();
  const [settlement, setSettlement] = useState<Settlement>();
  const [changed, setChanged] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [stopRequest, setStopRequest] = useState<{
    id: string;
    error?: string;
  }>();
  const [finishedId, setFinishedId] = useState<string>();
  const [retry, setRetry] = useState(0);
  const mounted = useRef(false);
  const request = useRef<ScheduledRequest | null>(null);
  const requestedStop = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.controller.abort();
    };
  }, []);

  const { restriction, prepare } = useScheduleAdmission(access, actionId);
  const target = access?.target;
  const task = target
    ? operations.reduce<Operation | undefined>((latest, next) => {
        if (!sameCalendar(next, target)) return latest;
        if (
          latest &&
          isOperationActive(latest.state) &&
          !isOperationActive(next.state)
        )
          return latest;
        return next;
      }, undefined)
    : undefined;
  const watched = admitted ?? task;
  const id = watched?.operationId;
  const projected =
    target && watched
      ? (operations.find(
          (item) => item.operationId === id && sameCalendar(item, target),
        ) ?? watched)
      : undefined;
  const result = settlement?.id === id ? settlement : undefined;
  const waiting = !!watched && !result;
  const active =
    projected &&
    finishedId !== id &&
    isOperationActive(projected.state) &&
    (!result || ("terminal" in result && !result.terminal))
      ? projected
      : undefined;
  const busy = !!phase || waiting || !!active;
  const prepared = useMemo(() => prepareCalendar(draft), [draft]);
  const [preview, setPreview] = useState<CalendarPreview>();
  const latest = useRef({ access, watched });
  latest.current = { access, watched };

  useEffect(() => {
    const { access: observer, watched: operation } = latest.current;
    if (!observer || !operation || !id) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function observe(scope: Access, owned: Operation) {
      try {
        const finished = await scope.waitForOperation(
          owned,
          signal,
          "succeeded",
          1_000,
        );
        signal.throwIfAborted();
        if (
          finished.state === "succeeded" &&
          finished.operationId === owned.operationId &&
          finished.actionId === owned.actionId &&
          sameCalendar(finished, scope.target)
        ) {
          setFinishedId(owned.operationId);
        }
        const report = await readCalendarResult(
          owned,
          finished,
          scope.target,
          scope.readFile,
          signal,
        );
        if (!signal.aborted) setSettlement({ id: owned.operationId, report });
      } catch (error) {
        if (!signal.aborted) {
          const terminal =
            isRecord(error) &&
            error.executionHostId === owned.executionHostId &&
            error.operationId === owned.operationId &&
            typeof error.operationState === "string";
          const cancelled = terminal && error.operationState === "cancelled";
          setSettlement({ id: owned.operationId, error, cancelled, terminal });
        }
      }
    }
    void observe(observer, operation);
    return () => controller.abort();
  }, [id, retry]);

  useUnsavedWork({
    id: workId,
    label: t("calendar.title"),
    dirty: JSON.stringify(draft) !== JSON.stringify(saved.draft),
    retainAfterUnmount: false,
    discard: () => {
      setPreview(undefined);
      setDraft(saved.draft);
    },
  });

  function update<Key extends keyof CalendarDraft>(
    key: Key,
    value: CalendarDraft[Key],
  ) {
    setPreview(undefined);
    setDraft((old) => ({ ...old, [key]: value }));
  }

  const {
    field: edit,
    composing,
    protect,
  } = useDraftFields<CalendarField | "hex">(draft, update);
  function scheduleField(
    field: CalendarField,
    label: string,
    placeholder?: string,
  ) {
    const id = workId + "-" + field;
    const invalid =
      prepared.problem === "schedule" &&
      prepared.invalid.includes(field) &&
      (field === "count" || !!draft[field] || !!draft.hex);
    const message =
      field === "count"
        ? t("calendar.invalidCount", { max: calendarMaxRuns })
        : field === "expression"
          ? t("calendar.invalidCron")
          : field === "timeZone"
            ? t("calendar.invalidZone")
            : t("calendar.invalidTime");
    const { onChange, ...input } = edit(field);
    const props = {
      ...input,
      id,
      className: "min-w-0 font-mono",
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? id + "-error" : undefined,
    };
    return (
      <div className="grid min-w-0 content-start gap-1.5 text-sm">
        <label htmlFor={id}>{label}</label>
        {field === "count" ? (
          <NumericDraftInput
            {...props}
            min={1}
            max={calendarMaxRuns}
            onValueChange={onChange}
          />
        ) : (
          <Input
            {...props}
            placeholder={placeholder}
            spellCheck={false}
            onChange={(event) => onChange(event.currentTarget.value)}
            onPaste={(event) => pasteSeparatedLines(event, onChange)}
          />
        )}
        {invalid && (
          <p
            id={id + "-error"}
            role="alert"
            className="text-destructive wrap-anywhere"
          >
            {message}
          </p>
        )}
      </div>
    );
  }

  async function stopOperation(
    operation: Operation,
    cancel: NonNullable<Access["cancel"]>,
  ) {
    if (
      !isOperationActive(operation.state) ||
      requestedStop.current === operation.operationId
    )
      return;
    requestedStop.current = operation.operationId;
    if (mounted.current) {
      setStopRequest({ id: operation.operationId });
      setProblem(undefined);
    }
    try {
      await cancel(operation);
    } catch (error) {
      if (requestedStop.current !== operation.operationId) return;
      requestedStop.current = undefined;
      if (mounted.current)
        setStopRequest({
          id: operation.operationId,
          error: nativeErrorText(error, t),
        });
    }
  }

  async function start() {
    const params = prepared.params;
    if (
      composing ||
      !access ||
      restriction ||
      !actionId ||
      !params ||
      busy ||
      request.current
    )
      return;
    const current = {
      controller: new AbortController(),
      submitted: false,
      stopRequested: false,
    };
    statusRegion.current?.focus({ preventScroll: true });
    request.current = current;
    const { signal } = current.controller;
    setProblem(undefined);
    setChanged(false);
    requestedStop.current = undefined;
    setStopRequest(undefined);
    setPreview(undefined);
    setPhase("preparing");
    setAdmitted(undefined);
    try {
      const input = await prepare(signal, (waiting) =>
        access.prepare(params, waiting),
      );
      signal.throwIfAborted();
      if (!input) {
        setChanged(true);
        return;
      }
      current.submitted = true;
      setPhase("submitting");
      const operation = await access.invoke(input);
      if (
        operation.actionId !== actionId ||
        !sameCalendar(operation, access.target)
      )
        throw new ContractValidationError(
          "Calendar acceptance belongs to another session",
        );
      if (current.stopRequested && access.cancel)
        void stopOperation(operation, access.cancel);
      remember(operation);
      if (!signal.aborted) {
        setSaved({ id: operation.operationId, draft });
        setAdmitted(operation);
      }
    } catch (error) {
      if (!signal.aborted) setProblem(nativeErrorText(error, t));
    } finally {
      if (request.current === current) {
        request.current = null;
        if (!signal.aborted) setPhase(undefined);
      }
    }
  }

  function stop() {
    statusRegion.current?.focus({ preventScroll: true });
    const current = request.current;
    if (current && !current.submitted) {
      current.controller.abort();
      request.current = null;
      setPhase(undefined);
      setProblem(t("calendar.stoppedBeforeDispatch"));
    } else if (current) {
      current.stopRequested = true;
      setPhase("stopQueued");
    } else if (active && access?.cancel) {
      void stopOperation(active, access.cancel);
    }
  }

  const statusRegion = useRef<HTMLDivElement>(null);
  const stopState =
    active && stopRequest?.id === active.operationId ? stopRequest : undefined;
  const stopping =
    active?.state === "cancel_requested" || !!(stopState && !stopState.error);
  const report = result && "report" in result ? result.report : undefined;
  const observationFailed = result && "error" in result && !result.cancelled;
  const unobserved =
    observationFailed && !result.terminal && finishedId !== id && !!active;
  const progress = !unobserved && !phase ? active?.progress : undefined;
  const canStop = access?.cancel && (phase || active);
  const reusableDraft =
    !!draftBytes?.length && draftBytes.length <= repeatSendFrameBytes;

  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      <ScheduleDestination
        id={workId + "-destination"}
        access={access}
        restriction={restriction}
        changed={changed}
      />
      <div className="workbench-tool-page @container/calendar-form grid min-w-0 flex-1 content-start">
        {active && !phase && saved.id !== id && (
          <p className="text-sm text-muted-foreground">
            {t("repeatSend.localDraft")}
          </p>
        )}
        {!actionId ? (
          <p className="text-sm">{t("calendar.unavailable")}</p>
        ) : null}
        <fieldset className="grid min-w-0 gap-3" disabled={busy}>
          <ToggleGroup
            type="single"
            aria-label={t("calendar.mode")}
            value={draft.mode}
            disabled={busy || composing}
            {...protect}
            onValueChange={(value) => {
              if (value === "once" || value === "cron") update("mode", value);
            }}
          >
            <ToggleGroupItem value="once">{t("calendar.once")}</ToggleGroupItem>
            <ToggleGroupItem value="cron">{t("calendar.cron")}</ToggleGroupItem>
          </ToggleGroup>
          {draft.mode === "cron" ? (
            <div className="grid min-w-0 gap-3 @min-[32rem]/calendar-form:grid-cols-2">
              {scheduleField(
                "expression",
                t("calendar.expression"),
                "15 8 * * MON-FRI",
              )}
              {scheduleField("timeZone", t("calendar.zone"), "Asia/Shanghai")}
              {scheduleField(
                "endAt",
                t("calendar.end"),
                "2026-12-31T23:59:00+08:00",
              )}
              {scheduleField("count", t("calendar.count"))}
            </div>
          ) : (
            scheduleField("at", t("calendar.at"), "2026-12-31T08:30:00+08:00")
          )}
          <AutomationHexInput
            label={t("repeatSend.sendHex")}
            {...edit("hex")}
            error={prepared.problem ? prepared.error : undefined}
            disabled={busy}
          >
            {reusableDraft ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="justify-self-start"
                {...protect}
                disabled={busy || composing}
                onClick={() => {
                  if (draftBytes) update("hex", formatHex(draftBytes));
                }}
              >
                {t("repeatSend.useDraft")}
              </Button>
            ) : null}
          </AutomationHexInput>
        </fieldset>
        <p className="text-sm text-muted-foreground">{t("calendar.policy")}</p>
        {prepared.params ? (
          <p className="wrap-anywhere text-sm">
            {t(
              draft.mode === "cron"
                ? "calendar.previewEnd"
                : "calendar.previewAt",
              { at: prepared.previewAt, bytes: String(prepared.size) },
            )}
          </p>
        ) : null}
        {draft.mode === "cron" && (
          <div className="grid min-w-0 justify-items-start gap-1 text-sm">
            {typeof Temporal === "undefined" ? (
              <p className="text-muted-foreground">
                {t("calendar.previewUnavailable")}
              </p>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!prepared.params || busy || composing}
                {...protect}
                onClick={() => {
                  if (prepared.params)
                    setPreview(prepared.preview?.(Date.now()));
                }}
              >
                {t("calendar.previewTimes")}
              </Button>
            )}
            <div
              aria-live="polite"
              className="min-w-0 wrap-anywhere tabular-nums"
            >
              {preview && (
                <>
                  <p className="text-muted-foreground">
                    {t("calendar.previewClock", { at: preview.asOf })}
                  </p>
                  {preview.slots === "beyondWindow" ? (
                    <p>{t("calendar.beyondWindow")}</p>
                  ) : preview.slots.length === 0 ? (
                    <p>{t("calendar.noSlots")}</p>
                  ) : (
                    <ol
                      aria-label={t("calendar.upcoming")}
                      className="list-inside list-decimal"
                    >
                      {preview.slots.map((at) => (
                        <li key={at}>
                          <time dateTime={at}>{at}</time>
                        </li>
                      ))}
                    </ol>
                  )}
                </>
              )}
            </div>
          </div>
        )}
        {report && (report.runs.length > 0 || report.skipped.length > 0) ? (
          <details className="grid gap-1 text-sm">
            <summary
              className="cursor-pointer rounded-sm py-1.5 font-medium"
              onKeyDown={guardActionEnter}
            >
              <span>{t("calendar.receipts")}</span>
              {" · "}
              {t("commandSequence.lastRun")}
            </summary>
            <ul
              tabIndex={0}
              className="grid max-h-52 min-w-0 gap-1 overflow-auto rounded-md border p-3 wrap-anywhere tabular-nums focus-visible:outline-2 focus-visible:outline-ring"
            >
              {report.runs.map((run) => (
                <li key={run.operationId}>
                  {t("calendar.receipt", {
                    id: run.operationId,
                    planned: iso(run.scheduledMs),
                    observed: iso(run.observedMs),
                    outcome: t(`calendar.slot.${run.outcome}`),
                  })}
                </li>
              ))}
              {report.skipped.map((range) => (
                <li key={`${range.firstMs}:${range.throughMs}`}>
                  {t("calendar.skipped", {
                    from: iso(range.firstMs),
                    through: iso(range.throughMs),
                  })}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>
      <div className="workbench-tool-footer">
        <ScheduleStatus
          composing={composing}
          statusRef={statusRegion}
          changed={changed}
        >
          {problem && (
            <p role="alert" className="text-destructive">
              {problem}
            </p>
          )}
          {phase ? (
            <p>{t(`calendar.${phase}`)}</p>
          ) : (
            watched && (
              <>
                {result && !active && (
                  <span className="font-medium">
                    {t("commandSequence.lastRun")}
                  </span>
                )}
                {stopState?.error && (
                  <p role="alert" className="text-destructive">
                    {stopState.error}
                  </p>
                )}
                {stopping && <p>{t("repeatSend.cancelling")}</p>}
                {unobserved && <p>{t("commandSequence.unobserved")}</p>}
                {waiting && !stopping && (
                  <p>
                    {t(
                      active
                        ? progress?.unit === "slots"
                          ? "calendar.armed"
                          : "calendar.accepted"
                        : "calendar.reading",
                    )}
                  </p>
                )}
                {progress?.total && (
                  <p>
                    {t("calendar.progress", {
                      completed: progress.completed,
                      total: progress.total,
                    })}
                  </p>
                )}
                {observationFailed && <p>{nativeErrorText(result.error, t)}</p>}
                {result && "cancelled" in result && result.cancelled && (
                  <p>{t("repeatSend.cancelled")}</p>
                )}
                {report && <p>{t(`calendar.outcome.${report.outcome}`)}</p>}
                <p className="select-text text-xs text-muted-foreground">
                  {t("repeatSend.task", { id: watched.operationId })}
                </p>
              </>
            )
          )}
        </ScheduleStatus>
        <div className="flex min-w-0 flex-wrap items-start justify-end gap-2 [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal">
          <ScheduleStartButton
            inputs={[draft]}
            composing={composing}
            access={access}
            actionId={actionId}
            restriction={restriction}
            destinationId={workId + "-destination"}
            onInterrupt={() => setChanged(true)}
            onClick={() => void start()}
            disabled={!prepared.params || busy}
          >
            {t("calendar.arm")}
          </ScheduleStartButton>
          {canStop ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={phase === "stopQueued" || (!phase && stopping)}
              onClick={stop}
            >
              {t("calendar.stop")}
            </Button>
          ) : null}
          {!phase && observationFailed ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                statusRegion.current?.focus({ preventScroll: true });
                setSettlement(undefined);
                setRetry((value) => value + 1);
              }}
            >
              {t("calendar.checkAgain")}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
