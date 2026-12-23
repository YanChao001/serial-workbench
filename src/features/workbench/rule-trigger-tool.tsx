import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ContractValidationError,
  type ActionSpec,
  type WorkspaceChartBinding,
  type Operation,
  type StreamItem,
} from "@serial-workbench/contracts";
import { isOperationActive } from "@/lib/operation-state";
import { NotificationTestButton } from "@/components/notification-test-button";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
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
import { MonitorStatus, ThresholdPanel } from "./threshold-panel";
import type { ThresholdAccess } from "./threshold-task";
import { ChartFieldRule } from "./chart-field-rule";
import { inspectRuleDefinition, ruleDefinitionLimit } from "./rule-definition";

import {
  useRuleTaskObservations,
  type RuleObservation,
  type RuleTaskAccess,
} from "./rule-task-observations";

type Access = RuleTaskAccess &
  Pick<HostContextValue, "invoke" | "checkAction"> & {
    port: string;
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
  const editor = useRef<HTMLTextAreaElement>(null);
  const [definition, setDraft] = useState("");
  const [backgroundAlert, setBackgroundAlert] = useState(false);
  const [saved, setSaved] = useState("");
  const [saving, setSaving] = useState(false);
  const [starting, setStarting] = useState<ArmRequest["phase"]>();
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

  function setDefinition(value: string) {
    setDraft(value);
    setBackgroundAlert(false);
  }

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
  const spec =
    effect && catalog.find((entry) => entry.actionId === effect.actionId);
  let definitionError: string | undefined;
  if (!validated && definition.trim())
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
  const finished =
    matched?.result ??
    (result?.id === watched?.operationId ? result : undefined);
  const matchSource =
    finished && "report" in finished && "source" in finished.report
      ? finished.report.source
      : undefined;
  const refreshing = watched !== undefined && !finished;
  const busy =
    starting !== undefined ||
    refreshing ||
    (shown ? isOperationActive(shown.state) && !finished?.terminal : false);
  const observedId = watched?.operationId;
  const alertStatus =
    access && watched
      ? observations?.backgroundAlert(access, watched)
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
    dirty: definition !== saved,
    retainAfterUnmount: false,
    discard: () => setDefinition(saved),
  });

  async function arm() {
    if (
      !access ||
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
    request.current = current;
    admitted.current = undefined;
    stopRequest.current?.controller.abort();
    stopRequest.current = null;
    setStarting("preparing");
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
      setStarting("submitting");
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
          setStarting(undefined);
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
    const current = request.current;
    if (current?.phase === "preparing") {
      current.controller.abort();
      request.current = null;
      setStarting(undefined);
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
    if (!validated || saving || busy) return;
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
  useEffect(() => {
    if (starting === "preparing" || starting === "submitting")
      statusRegion.current?.scrollIntoView({ block: "nearest" });
  }, [starting]);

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
    <section className="grid min-w-0 gap-3">
      <p className="text-sm font-medium wrap-anywhere">
        {destination
          ? t("repeatSend.destination", {
              port: destination.port,
              epoch: destination.target.sessionEpoch ?? "",
            })
          : t("repeatSend.selectSession")}
      </p>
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
      {chart && !definition.trim() && actionId && (
        <ChartFieldRule
          key={JSON.stringify([chart.format, chart.definition, chart.fields])}
          chart={chart}
          disabled={busy || saving}
          onCreate={(draft) => {
            setDefinition(draft);
            setNotice(undefined);
            editor.current?.focus();
          }}
        />
      )}
      <label className="grid gap-1 text-sm">
        {t("ruleTrigger.definition")}
        <Textarea
          ref={editor}
          className="min-h-40 min-w-0 font-mono"
          spellCheck={false}
          value={definition}
          maxLength={ruleDefinitionLimit}
          disabled={busy || saving}
          aria-invalid={Boolean(definitionError) || undefined}
          aria-describedby={definitionError ? id + "-invalid" : undefined}
          onChange={(event) => {
            setDefinition(event.currentTarget.value);
            setNotice(undefined);
          }}
        />
      </label>
      {definitionError && (
        <p
          id={id + "-invalid"}
          className="text-sm text-destructive wrap-anywhere"
        >
          {definitionError}
        </p>
      )}
      {validated ? (
        <p className="text-sm wrap-anywhere">
          {t("ruleTrigger.plan", {
            condition: t(`ruleTrigger.${validated.kind}`),
            effect: t(
              validated.effect === "notify"
                ? "ruleTrigger.notify"
                : validated.effect === "send"
                  ? "ruleTrigger.send"
                  : "ruleTrigger.action",
            ),
            ms: validated.observationMs,
          })}
          {effect && (
            <>
              {" "}
              · <bdi className="font-mono">{effect.actionId}</bdi>
            </>
          )}
        </p>
      ) : null}
      {offerBackgroundAlert && (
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
      {validated?.effect === "send" && (
        <dl className="grid min-w-0 grid-cols-[max-content_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
          {validated.requestHex && (
            <>
              <dt>{t("ruleTrigger.requestHex")}</dt>
              <dd className="min-w-0 font-mono wrap-anywhere">
                {validated.requestHex}
              </dd>
            </>
          )}
          <dt>{t("ruleTrigger.responseHex")}</dt>
          <dd className="min-w-0 font-mono wrap-anywhere">
            {validated.responseHex}
          </dd>
          <dt>{t("ruleTrigger.responseDelay")}</dt>
          <dd className="tabular-nums">
            {t("ruleTrigger.delayValue", { ms: validated.responseDelayMs })}
          </dd>
        </dl>
      )}
      {validated?.kind === "hex" && (
        <p className="text-xs text-muted-foreground">
          {t("ruleTrigger.hexBoundary")}
        </p>
      )}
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
      <div
        onKeyDown={guardActionEnter}
        className="flex flex-wrap items-start gap-2 [&>button]:h-auto [&>button]:min-h-(--control-height) [&>button]:max-w-full [&>button]:py-1 [&>button]:whitespace-normal"
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setDefinition(example)}
          disabled={busy || saving || Boolean(definition.trim())}
        >
          {t("commandSequence.example")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setDefinition(responseExample)}
          disabled={busy || saving || Boolean(definition.trim())}
        >
          {t("ruleTrigger.responseExample")}
        </Button>
        {registered(sqliteRuleAction) && registered(sqliteAppendAction) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setDefinition(sqliteExample)}
            disabled={busy || saving || Boolean(definition.trim())}
          >
            {t("ruleTrigger.sqliteExample")}
          </Button>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void save()}
          disabled={!validated || busy || saving}
        >
          {t(isTauri() ? "commandSequence.save" : "commandSequence.download")}
        </Button>
        <Button
          type="button"
          size="sm"
          onClick={() => void arm()}
          disabled={
            !access ||
            !actionId ||
            !observations ||
            !validated ||
            Boolean(definitionError) ||
            busy ||
            saving
          }
        >
          {t("ruleTrigger.arm")}
        </Button>
        {starting === "preparing" ||
        (access?.cancel &&
          (starting === "submitting" ||
            (shown &&
              isOperationActive(shown.state) &&
              !finished?.terminal))) ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={stop}
            disabled={
              stopQueued ||
              (!starting &&
                (shown?.state === "cancel_requested" ||
                  (shown && cancelling === shown.operationId)))
            }
          >
            {t("ruleTrigger.stop")}
          </Button>
        ) : null}
        {alertStatus === "armed" && observations && access && watched && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              observations.muteBackgroundAlert(access, watched);
              statusRegion.current?.focus();
            }}
          >
            {t("ruleTrigger.muteAlert")}
          </Button>
        )}
        {finished && "error" in finished && !finished.terminal && watched ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setResult(undefined);
              setRetry((value) => value + 1);
            }}
          >
            {t("commandSequence.retryObservation")}
          </Button>
        ) : null}
      </div>
      <div
        ref={statusRegion}
        data-workbench-initial-focus={
          matched && observedId === revealedOperationId ? "" : undefined
        }
        tabIndex={-1}
        role="status"
        data-surface="reading"
        className="grid min-w-0 scroll-mb-14 gap-1 rounded-md border p-3 text-sm wrap-anywhere empty:hidden"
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
        {watched ? (
          <p>{t("repeatSend.task", { id: watched.operationId })}</p>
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
                {t("ruleTrigger.effectId", { id: finished.report.operationId })}
              </p>
            ) : null}
          </>
        ) : null}
        {matchSource && observedId && unavailableId === observedId ? (
          <p>{t("ruleTrigger.sourceUnavailable")}</p>
        ) : null}
      </div>
      {alertStatus === "permissionRequired" && (
        <NotificationTestButton key={observedId} />
      )}
      {matchSource && access && onRevealSource ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={Boolean(starting)}
          className="mb-1"
          onClick={revealMatch}
        >
          {t("ruleTrigger.revealSource")}
        </Button>
      ) : null}
    </section>
  );
}
