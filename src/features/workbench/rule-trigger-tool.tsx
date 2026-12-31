import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ContractValidationError,
  type ActionSpec,
  type WorkspaceChartBinding,
  type Operation,
  type StreamItem,
} from "@serial-workbench/contracts";
import { isOperationActive } from "@/lib/operation-state";
import { NotificationTestButton } from "@/components/notification-test-button";
import {
  keepComposition,
  useDraftInput,
  useDraftPreedit,
} from "./use-draft-input";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { JsonTextarea } from "./json-textarea";
import { nativeErrorText } from "@/lib/native-error";
import { rpcJsonObject } from "@/lib/rpc-json";
import { isTauri, saveTextExport } from "@/lib/tauri";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { useUnsavedWork } from "@/providers/unsaved-work";
import {
  ruleActionIds,
  sameRule,
  type RuleActionId,
} from "./rule-trigger-model";
import {
  sqliteAppendAction,
  sqliteRuleAction,
} from "../../../packages/plugin-sdk/examples/reference-rule-sqlite/actions.ts";
import {
  selectRetainedRx,
  type ChartSourceReveal,
} from "./stream-chart-selection";
import { GuardedActionButton } from "./guarded-action-button";
import { MonitorStatus, ThresholdPanel } from "./threshold-panel";
import type { ThresholdAccess } from "./threshold-task";
import {
  ScheduleDestination,
  ScheduleStartButton,
} from "./schedule-destination";
import { ScheduleStatus } from "./schedule-status";
import {
  useScheduleGuard,
  type ScheduleAccess,
} from "./use-schedule-admission";
import { RulePreview } from "./rule-preview";
import { ChartFieldRule } from "./chart-field-rule";
import {
  inspectRuleDefinition,
  ruleDefinitionLimit,
  submittedRule,
} from "./rule-definition";

import {
  useRuleTaskObservations,
  type RuleObservation,
  type RuleTaskAccess,
} from "./rule-task-observations";

type Access = RuleTaskAccess &
  ScheduleAccess &
  Pick<HostContextValue, "invoke" | "checkAction"> & {
    sourceKey: string;
    prepare: (
      definition: string,
      signal: AbortSignal,
      actionId: RuleActionId,
    ) => Promise<HostInvocation>;
    cancel?: (operation: Operation, signal: AbortSignal) => Promise<void>;
  };

type ArmRequest = {
  controller: AbortController;
  phase: "preparing" | "submitting";
  stopRequested: boolean;
};

const example = JSON.stringify(
  {
    version: 1,
    observationMs: 30_000,
    condition: { kind: "regex", pattern: "^ALARM$" },
    effect: { kind: "notify", message: "ALARM" },
  },
  null,
  2,
);

const sqliteExample = JSON.stringify(
  {
    version: 1,
    observationMs: 30_000,
    condition: { kind: "regex", pattern: "^ALARM$" },
    effect: {
      kind: "action",
      actionId: sqliteAppendAction,
      params: { label: "ALARM", value: 72 },
    },
  },
  null,
  2,
);

const responseExample = JSON.stringify(
  {
    version: 1,
    observationMs: 30_000,
    startAtBoundary: true,
    condition: { kind: "hex", hex: "50 49 4E 47" },
    effect: { kind: "send", bytesBase64: "UE9ORw==", responseDelayMs: 250 },
  },
  null,
  2,
);

const reservedRuleActions = new Set<string>([
  ...ruleActionIds,
  "session.tx",
  "lease.acquire",
  "lease.release",
]);

export function RuleTriggerTool({
  revealedOperationId,
  monitorPosition,
  sourceItems,
  onRevealSource,
  chart,
  monitor,
  access,
  operations,
  catalog,
}: {
  revealedOperationId?: string;
  monitorPosition?: string;
  sourceItems?: readonly StreamItem[];
  onRevealSource?: ChartSourceReveal;
  chart?: WorkspaceChartBinding;
  monitor?: ThresholdAccess;
  access?: Access;
  operations: readonly Operation[];
  catalog: readonly ActionSpec[];
}) {
  const { t } = useI18n();
  const { settings } = useSettings();
  const observations = useRuleTaskObservations();
  const id = useId();
  const [definition, setDraft] = useState("");
  const [draftFor, setDraftFor] = useState<string>();
  const [backgroundAlert, setBackgroundAlert] = useState(false);
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [arming, setArming] = useState<{
    phase: ArmRequest["phase"];
    previousId?: string;
  }>();
  const starting = arming?.phase;
  const [stopQueued, setStopQueued] = useState(false);
  const admitted = useRef<string | undefined>(undefined);
  const [selected, setSelected] = useState<Operation | undefined>(() => {
    if (!access || !revealedOperationId || monitorPosition !== undefined)
      return;
    const tasks = observations?.tasks(access, operations);
    return (
      tasks?.matches.get(revealedOperationId)?.operation ??
      tasks?.interrupted.get(revealedOperationId) ??
      tasks?.active.find((task) => task.operationId === revealedOperationId)
    );
  });
  const [result, setResult] = useState<RuleObservation>();
  const [unavailableId, setUnavailableId] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [cancelling, setCancelling] = useState<string>();
  const [retry, setRetry] = useState(0);
  const request = useRef<ArmRequest | null>(null);
  const mounted = useRef(false);
  const stopRequest = useRef<{
    operationId: string;
    controller: AbortController;
  } | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      request.current?.controller.abort();
    };
  }, []);

  const [interrupted, setInterrupted] = useState(false);
  const abortPreparation = useCallback(() => {
    const current = request.current;
    if (current?.phase !== "preparing") return false;
    request.current = null;
    current.controller.abort();
    setArming(undefined);
    return true;
  }, []);
  const interrupt = useCallback(() => {
    if (abortPreparation()) setInterrupted(true);
  }, [abortPreparation]);

  function setDefinition(value: string) {
    setDraft(value);
    setBackgroundAlert(false);
  }
  const {
    composing,
    input: definitionInput,
    reset: resetPreedit,
  } = useDraftPreedit(definition, (text) => {
    setDefinition(text);
    setNotice(undefined);
  });

  const validated = useMemo(
    () => inspectRuleDefinition(definition),
    [definition],
  );
  const offerBackgroundAlert = isTauri() && validated?.effect === "notify";
  const enableBackgroundAlert =
    offerBackgroundAlert && settings.runInBackground;
  const effect = validated?.effect === "action" ? validated.action : undefined;
  const registered = (id: string) =>
    catalog.some(
      (entry) =>
        entry.actionId === id &&
        entry.kind === "action" &&
        entry.executionLocation === "resource_host" &&
        entry.targetKinds.includes("session"),
    );
  const sqlite = effect?.actionId === sqliteAppendAction;
  const actionId = ruleActionIds.find(
    (id) => (id === sqliteRuleAction) === sqlite && registered(id),
  );
  const restriction = useScheduleGuard(access, actionId, interrupt);
  const spec =
    effect && catalog.find((entry) => entry.actionId === effect.actionId);
  const hasDefinition =
    definition.length > ruleDefinitionLimit || !!definition.trim();
  let definitionError: string | undefined;
  if (definition.length > ruleDefinitionLimit)
    definitionError = t("ruleTrigger.tooLong", { limit: ruleDefinitionLimit });
  else if (!validated && hasDefinition)
    definitionError = t("ruleTrigger.invalid");
  if (effect && actionId) {
    if (reservedRuleActions.has(effect.actionId))
      definitionError = t("ruleTrigger.actionReserved", {
        action: effect.actionId,
      });
    else if (!spec)
      definitionError = t("ruleTrigger.actionUnavailable", {
        action: effect.actionId,
      });
    else if (
      spec.kind !== "action" ||
      spec.executionLocation !== "resource_host" ||
      !spec.targetKinds.includes("session")
    )
      definitionError = t("ruleTrigger.actionTarget", {
        action: effect.actionId,
      });
  }
  const target = access?.target;
  const tasks = access && observations?.tasks(access, operations);
  // 定向回看在面板加载前可能已过期。不能替用户选中或重查另一项任务。
  const watched =
    selected ??
    (revealedOperationId ? undefined : (tasks?.recent ?? tasks?.active.at(-1)));
  const matches = tasks ? [...tasks.matches.values()].reverse() : [];
  const alternatives = [
    ...(tasks?.active ?? []),
    ...(tasks?.interrupted.values() ?? []),
    ...matches.map(({ operation }) => operation),
  ].filter((item) => item.operationId !== watched?.operationId);
  const shown =
    watched && target
      ? (operations.find(
          (item) =>
            item.operationId === watched.operationId && sameRule(item, target),
        ) ?? watched)
      : undefined;
  const matched = watched && tasks?.matches.get(watched.operationId);
  // 准备时不混入上次回执。提交后任务流可能先于请求答复到达，保留新任务的进度与终态。
  const receipt =
    !arming ||
    (arming.phase === "submitting" &&
      watched?.operationId !== arming.previousId)
      ? watched
      : undefined;
  const finished = receipt
    ? (matched?.result ??
      (result?.id === receipt.operationId ? result : undefined))
    : undefined;
  const matchSource =
    finished && "report" in finished && "source" in finished.report
      ? finished.report.source
      : undefined;
  const refreshing = receipt !== undefined && !finished;
  const busy =
    starting !== undefined ||
    refreshing ||
    (shown ? isOperationActive(shown.state) && !finished?.terminal : false);
  const tracking = !!receipt && busy && !starting;
  const submitted =
    receipt && access ? observations?.submission(access, receipt) : undefined;
  const draftOpen = tracking && draftFor === receipt.operationId;
  const following = tracking && !draftOpen;
  const draftLocked =
    !!starting || saving || (tracking && (!submitted || !!restriction));
  const focusDraft = useRef(false);
  const editorVisible =
    !following &&
    monitorPosition === undefined &&
    (!revealedOperationId || !!watched);
  const editor = useDraftInput(editorVisible);
  if (!editorVisible && composing) resetPreedit();
  useLayoutEffect(() => {
    if (draftOpen && focusDraft.current) {
      focusDraft.current = false;
      editor.current?.focus();
    }
  }, [draftOpen, editor]);
  function loadExample(value: string) {
    if (hasDefinition || composing || busy || saving) return;
    setDefinition(value);
    setInterrupted(false);
    setNotice(undefined);
    editor.current?.focus();
  }
  const observedId = watched?.operationId;
  // 选择任务后原地复用按钮会把未松开的按压交给新任务。进度变化不改变操作对象。
  const taskScope = JSON.stringify([
    access?.scope,
    starting ? null : observedId,
  ]);
  const alertStatus =
    access && receipt
      ? observations?.backgroundAlert(access, receipt)
      : undefined;
  const latest = useRef({ access, watched });
  latest.current = { access, watched };

  function revealMatch() {
    if (!matchSource || !access || !onRevealSource || !observedId) return;
    const selection = selectRetainedRx(
      sourceItems ?? [],
      access.sourceKey,
      matchSource,
    );
    if (!selection) {
      setUnavailableId(observedId);
      return;
    }
    setUnavailableId(undefined);
    onRevealSource(
      selection,
      () =>
        mounted.current &&
        latest.current.access?.scope === access.scope &&
        latest.current.watched?.operationId === observedId,
    );
  }

  useEffect(() => {
    const { access: observer, watched: operation } = latest.current;
    if (!observer || !operation || !observedId || !observations) return;
    let current = true;
    void observations.observe(observer, operation).then((outcome) => {
      if (current) setResult(outcome);
    });
    return () => {
      current = false;
    };
  }, [observedId, observations, retry]);

  useUnsavedWork({
    id,
    label: t("ruleTrigger.definition"),
    dirty: composing || definition !== saved,
    retainAfterUnmount: false,
    discard: () => {
      resetPreedit();
      setDefinition(saved);
    },
  });

  async function arm() {
    if (
      composing ||
      !access ||
      restriction ||
      !actionId ||
      !observations ||
      !validated ||
      definitionError ||
      busy ||
      saving ||
      request.current
    )
      return;
    const current: ArmRequest = {
      controller: new AbortController(),
      phase: "preparing",
      stopRequested: false,
    };
    const { signal } = current.controller;
    setDraftFor(undefined);
    request.current = current;
    admitted.current = undefined;
    stopRequest.current?.controller.abort();
    stopRequest.current = null;
    setInterrupted(false);
    focusStatus.current = true;
    const previousId = watched?.operationId;
    setArming({ phase: "preparing", previousId });
    setStopQueued(false);
    setNotice(undefined);
    setCancelling(undefined);
    try {
      if (effect) {
        const check = await access.checkAction(
          {
            actionId: effect.actionId,
            target: access.target,
            params: rpcJsonObject(effect.params),
          },
          signal,
        );
        signal.throwIfAborted();
        if (!check.allowed) {
          setNotice(t("ruleTrigger.actionDenied", { action: effect.actionId }));
          return;
        }
      }
      const input = await access.prepare(definition, signal, actionId);
      signal.throwIfAborted();
      current.phase = "submitting";
      setArming({ phase: "submitting", previousId });
      const operation = await access.invoke(input);
      if (
        operation.actionId !== actionId ||
        !sameRule(operation, access.target)
      )
        throw new ContractValidationError(
          "Rule acceptance belongs to another session",
        );
      void observations.observe(
        access,
        operation,
        enableBackgroundAlert && backgroundAlert,
        submittedRule(validated),
      );
      if (!signal.aborted) {
        setBackgroundAlert(false);
        admitted.current = operation.operationId;
        setSelected(operation);
      }
      if (
        current.stopRequested &&
        isOperationActive(operation.state) &&
        access.cancel
      ) {
        if (signal.aborted)
          await access.cancel(operation, new AbortController().signal);
        else void stopOperation(operation, access.cancel);
      }
    } catch (error) {
      if (!signal.aborted) setNotice(nativeErrorText(error, t));
    } finally {
      if (request.current === current) {
        request.current = null;
        if (!signal.aborted) {
          setArming(undefined);
          setStopQueued(false);
        }
      }
    }
  }

  async function stopOperation(
    operation: Operation,
    cancel: NonNullable<Access["cancel"]>,
  ) {
    if (
      !isOperationActive(operation.state) ||
      stopRequest.current?.operationId === operation.operationId ||
      cancelling === operation.operationId
    )
      return;
    const controller = new AbortController();
    stopRequest.current?.controller.abort();
    const stopping = { operationId: operation.operationId, controller };
    stopRequest.current = stopping;
    const ownsStop = () =>
      mounted.current &&
      !controller.signal.aborted &&
      stopRequest.current === stopping &&
      (latest.current.watched?.operationId === stopping.operationId ||
        admitted.current === stopping.operationId);
    setCancelling(operation.operationId);
    setNotice(undefined);
    try {
      await cancel(operation, controller.signal);
      if (finished && "error" in finished && ownsStop()) {
        setResult(undefined);
        setRetry((value) => value + 1);
      }
    } catch (error) {
      if (ownsStop()) {
        setCancelling(undefined);
        setNotice(nativeErrorText(error, t));
      }
    } finally {
      if (stopRequest.current === stopping) stopRequest.current = null;
    }
  }

  function stop() {
    statusRegion.current?.focus();
    const current = request.current;
    if (abortPreparation()) {
      setNotice(t("ruleTrigger.preflightStopped"));
      return;
    }
    if (current?.phase === "submitting") {
      if (access?.cancel) {
        current.stopRequested = true;
        setStopQueued(true);
      }
      return;
    }
    if (access?.cancel && shown) void stopOperation(shown, access.cancel);
  }

  async function save() {
    if (composing || !validated || saving || starting || following) return;
    setNotice(undefined);
    setSaving(true);
    try {
      if (await saveTextExport("serial-rule.json", definition))
        setSaved(definition);
    } catch (error) {
      setNotice(nativeErrorText(error, t));
    } finally {
      setSaving(false);
    }
  }

  const destination = access ?? (monitor?.actionId ? monitor : undefined);
  const statusRegion = useRef<HTMLDivElement>(null);
  const focusStatus = useRef(false);
  const destinationId = id + "-destination";
  useLayoutEffect(() => {
    if (!focusStatus.current) return;
    focusStatus.current = false;
    statusRegion.current?.focus();
  }, [starting, watched, notice]);

  if (monitorPosition !== undefined) {
    const task = monitor && observations?.monitors.get(monitor.scope);
    if (
      !task ||
      !revealedOperationId ||
      task.snapshot().operationId !== revealedOperationId
    )
      return <p role="status">{t("ruleTrigger.returnExpired")}</p>;
    return (
      <section className="grid min-w-0 gap-2 text-sm wrap-anywhere">
        <h3 className="font-medium">
          {t("monitor.title")} ·{" "}
          {t("repeatSend.destination", {
            port: monitor.port,
            epoch: monitor.target.sessionEpoch ?? "",
          })}
        </h3>
        <MonitorStatus task={task} position={monitorPosition} />
      </section>
    );
  }

  if (revealedOperationId && !watched)
    return <p role="status">{t("ruleTrigger.returnExpired")}</p>;

  return (
    <section
      className="workbench-tool-form workbench-tool-form-fixed min-w-0"
      onKeyDownCapture={guardControlActivation}
    >
      <ScheduleDestination
        id={destinationId}
        access={destination}
        restriction={restriction}
        changed={interrupted}
      />
      <div className="workbench-tool-page grid min-w-0 flex-1 content-start">
        {monitor &&
          observations &&
          (monitor.actionId || observations.monitors.has(monitor.scope)) && (
            <ThresholdPanel
              key={monitor.scope}
              access={monitor}
              chart={chart}
              observations={observations}
            />
          )}
        {!actionId ? (
          <p className="text-sm">{t("ruleTrigger.unavailable")}</p>
        ) : null}
        {watched && alternatives.length > 0 ? (
          <Select
            value={watched.operationId}
            disabled={
              Boolean(starting) || (cancelling === observedId && !finished)
            }
            onValueChange={(value) => {
              const next = alternatives.find(
                (item) => item.operationId === value,
              );
              if (!next) return;
              setUnavailableId(undefined);
              setNotice(undefined);
              admitted.current = undefined;
              setInterrupted(false);
              setDraftFor(undefined);
              setSelected(next);
            }}
          >
            <SelectTrigger
              className="w-full min-w-0"
              aria-label={t("ruleTrigger.task")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {[watched, ...alternatives].map((task) => (
                <SelectItem key={task.operationId} value={task.operationId}>
                  <span className="whitespace-normal wrap-anywhere">
                    {t(
                      tasks?.matches.has(task.operationId)
                        ? "ruleTrigger.matchedTask"
                        : tasks?.interrupted.has(task.operationId)
                          ? "ruleTrigger.interruptedTask"
                          : "repeatSend.task",
                      { id: task.operationId },
                    )}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
        {tracking && (
          <>
            <RulePreview submitted rule={submitted} invalid={false} />
            {(hasDefinition || draftOpen || definition !== saved) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="justify-self-start"
                aria-expanded={draftOpen}
                {...(composing && keepComposition)}
                disabled={composing}
                onClick={() => {
                  focusDraft.current = !draftOpen;
                  setDraftFor(draftOpen ? undefined : receipt.operationId);
                }}
              >
                {t(
                  draftOpen
                    ? "ruleTrigger.hideDraft"
                    : draftLocked
                      ? "ruleTrigger.viewDraft"
                      : "ruleTrigger.editDraft",
                )}
              </Button>
            )}
          </>
        )}
        {!following && chart && !hasDefinition && actionId && (
          <ChartFieldRule
            key={JSON.stringify([chart.format, chart.definition, chart.fields])}
            chart={chart}
            disabled={busy || saving || composing}
            onCreate={loadExample}
          />
        )}
        {watched && !following && (
          <p id={id + "-draft"} className="text-sm text-muted-foreground">
            {t("ruleTrigger.localDraft")}
          </p>
        )}
        {!following && (
          <div className="workbench-form-grid workbench-sequence-form">
            <div className="grid min-w-0 content-start gap-1">
              <div className="grid min-w-0 gap-2 text-sm">
                <label htmlFor={id + "-definition"}>
                  {t("ruleTrigger.definition")}
                </label>
                <JsonTextarea
                  id={id + "-definition"}
                  ref={editor}
                  className="workbench-sequence-source"
                  {...definitionInput}
                  readOnly={draftLocked}
                  aria-invalid={Boolean(definitionError) || undefined}
                  aria-describedby={
                    definitionError
                      ? id + "-invalid"
                      : watched
                        ? id + "-draft"
                        : undefined
                  }
                />
              </div>
              {definitionError && (
                <p
                  id={id + "-invalid"}
                  className="text-sm text-destructive wrap-anywhere"
                >
                  {definitionError}
                </p>
              )}
            </div>
            <RulePreview rule={validated} invalid={!!definitionError} />
          </div>
        )}
        {offerBackgroundAlert && !tracking && (
          <div className="grid gap-1 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Switch
                id={id + "-background-alert"}
                aria-describedby={id + "-background-alert-hint"}
                checked={
                  enableBackgroundAlert &&
                  (backgroundAlert || alertStatus === "armed")
                }
                disabled={!enableBackgroundAlert || busy || saving}
                onCheckedChange={setBackgroundAlert}
              />
              <label htmlFor={id + "-background-alert"}>
                {t("ruleTrigger.backgroundAlert")}
              </label>
            </div>
            <p
              id={id + "-background-alert-hint"}
              className="text-muted-foreground wrap-anywhere"
            >
              {t(
                enableBackgroundAlert
                  ? "ruleTrigger.backgroundAlertHint"
                  : "ruleTrigger.backgroundAlertEnable",
              )}
            </p>
          </div>
        )}
        {!following && !hasDefinition && (
          <div className="flex flex-wrap items-start gap-2 [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => loadExample(example)}
              {...(composing && keepComposition)}
              disabled={busy || saving || composing}
            >
              {t("commandSequence.example")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => loadExample(responseExample)}
              {...(composing && keepComposition)}
              disabled={busy || saving || composing}
            >
              {t("ruleTrigger.responseExample")}
            </Button>
            {registered(sqliteRuleAction) && registered(sqliteAppendAction) && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => loadExample(sqliteExample)}
                {...(composing && keepComposition)}
                disabled={busy || saving || composing}
              >
                {t("ruleTrigger.sqliteExample")}
              </Button>
            )}
          </div>
        )}
      </div>
      <div className="workbench-tool-footer">
        <ScheduleStatus
          statusRef={statusRegion}
          changed={interrupted}
          initialFocus={!!matched && observedId === revealedOperationId}
        >
          {starting ? (
            <p>
              {t(
                starting === "preparing"
                  ? "ruleTrigger.preparing"
                  : stopQueued
                    ? "ruleTrigger.stopQueued"
                    : "ruleTrigger.submitting",
              )}
            </p>
          ) : null}
          {refreshing && !starting ? (
            <p>
              {t(
                cancelling === observedId || shown?.state === "cancel_requested"
                  ? "repeatSend.cancelling"
                  : shown?.progress?.unit === "matches"
                    ? shown.progress.completed === "1"
                      ? "ruleTrigger.matched"
                      : "ruleTrigger.armed"
                    : "ruleTrigger.preparing",
              )}
            </p>
          ) : null}
          {alertStatus ? (
            <p>
              {t(
                alertStatus === "armed" &&
                  finished &&
                  "error" in finished &&
                  !finished.terminal
                  ? "ruleTrigger.interruptedAlert"
                  : `ruleTrigger.backgroundAlert.${alertStatus}`,
              )}
            </p>
          ) : null}
          {receipt ? (
            <p id={id + "-task"}>
              {t("repeatSend.task", { id: receipt.operationId })}
            </p>
          ) : null}
          {finished && "stopped" in finished ? (
            <p>{t("repeatSend.cancelled")}</p>
          ) : null}
          {finished && "error" in finished ? (
            <p>{nativeErrorText(finished.error, t)}</p>
          ) : null}
          {notice ? <p>{notice}</p> : null}
          {finished && "report" in finished ? (
            <>
              <p>{t(`ruleTrigger.outcome.${finished.report.outcome}`)}</p>
              {"message" in finished.report ? (
                <p>{finished.report.message}</p>
              ) : null}
              {matchSource ? (
                <p>
                  {t("commandSequence.rxRange", {
                    start: matchSource.byteStart,
                    end: matchSource.byteEnd,
                  })}
                </p>
              ) : null}
              {"operationId" in finished.report ? (
                <p>
                  {t("ruleTrigger.effectId", {
                    id: finished.report.operationId,
                  })}
                </p>
              ) : null}
            </>
          ) : null}
          {matchSource && observedId && unavailableId === observedId ? (
            <p>{t("ruleTrigger.sourceUnavailable")}</p>
          ) : null}
        </ScheduleStatus>
        <div className="flex min-w-0 flex-wrap justify-end gap-2 empty:hidden">
          {!following && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void save()}
                {...(composing && keepComposition)}
                disabled={composing || !validated || !!starting}
                aria-disabled={saving || undefined}
              >
                {t(
                  isTauri()
                    ? "commandSequence.save"
                    : "commandSequence.download",
                )}
              </Button>
              <ScheduleStartButton
                composing={composing}
                inputs={[definition, enableBackgroundAlert && backgroundAlert]}
                access={access}
                actionId={actionId}
                restriction={restriction}
                destinationId={destinationId}
                onInterrupt={() => setInterrupted(true)}
                onClick={() => void arm()}
                disabled={
                  !observations ||
                  !validated ||
                  Boolean(definitionError) ||
                  busy ||
                  saving
                }
              >
                {t("ruleTrigger.arm")}
              </ScheduleStartButton>
            </>
          )}
          {starting === "preparing" ||
          (access?.cancel &&
            (starting === "submitting" ||
              (shown &&
                isOperationActive(shown.state) &&
                !finished?.terminal))) ? (
            <GuardedActionButton
              scope={taskScope}
              size="sm"
              variant="outline"
              onInterrupt={() => setNotice(t("ruleTrigger.stopInterrupted"))}
              onClick={stop}
              aria-describedby={watched && !starting ? id + "-task" : undefined}
              disabled={
                stopQueued ||
                (!starting &&
                  (shown?.state === "cancel_requested" ||
                    (shown && cancelling === shown.operationId)))
              }
            >
              {t("ruleTrigger.stop")}
            </GuardedActionButton>
          ) : null}
          {alertStatus === "armed" && observations && access && watched && (
            <GuardedActionButton
              scope={taskScope}
              size="sm"
              variant="outline"
              onClick={() => {
                observations.muteBackgroundAlert(access, watched);
                statusRegion.current?.focus();
              }}
            >
              {t("ruleTrigger.muteAlert")}
            </GuardedActionButton>
          )}
          {finished && "error" in finished && !finished.terminal && watched ? (
            <GuardedActionButton
              scope={taskScope}
              size="sm"
              variant="outline"
              onClick={() => {
                statusRegion.current?.focus();
                setResult(undefined);
                setRetry((value) => value + 1);
              }}
            >
              {t("commandSequence.retryObservation")}
            </GuardedActionButton>
          ) : null}
          {alertStatus === "permissionRequired" && (
            <NotificationTestButton key={observedId} />
          )}
          {matchSource && access && onRevealSource ? (
            <GuardedActionButton
              scope={taskScope}
              size="sm"
              variant="outline"
              disabled={Boolean(starting)}
              onClick={revealMatch}
            >
              {t("ruleTrigger.revealSource")}
            </GuardedActionButton>
          ) : null}
        </div>
      </div>
    </section>
  );
}
