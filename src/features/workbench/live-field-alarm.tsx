import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { NotificationTestButton } from "@/components/notification-test-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { nativeErrorText } from "@/lib/native-error";
import {
  isTauri,
  presentBackgroundRuleAlert,
  type BackgroundAlertResult,
  saveTextExport,
} from "@/lib/tauri";
import { SettingsContext } from "@/providers/settings-context";
import { useI18n } from "@/providers/i18n";
import { thresholdMessage } from "./live-field-threshold";
import { useThresholdFields } from "./threshold-fields";
import type { AlarmSnapshot, AlarmEvent } from "./live-field-chart-model";

import { AlarmTonePreview } from "./alarm-tone-preview";
import { createAlarmTone } from "./alarm-tone";

type TrayOutcome =
  | { trayNotification: "requesting" | "submitted" | "unavailable" }
  | {
      trayNotification: "skipped";
      traySkipReason?: Exclude<BackgroundAlertResult, "submitted" | "skipped">;
    }
  | { traySuppression: "coalesced" | "pending" | "cooldown" };

export function useLiveFieldAlarm(
  fields: readonly string[],
  running: boolean,
  channels: readonly { id: string; unit?: string }[],
  live: "off" | "polite",
) {
  const { t } = useI18n();
  const id = useId();
  const enableControl = useRef<HTMLButtonElement>(null);
  const [enabled, setEnabled] = useState(false);
  const {
    rule,
    invalid,
    controls: fieldsForm,
    selectDefault,
  } = useThresholdFields(fields, channels, running, enabled);
  const [tray, setTray] = useState(false);
  const [sound, setSound] = useState(false);
  const [silent, setSilent] = useState(false);
  const tone = useRef<ReturnType<typeof createAlarmTone> | undefined>(
    undefined,
  );
  function mute() {
    tone.current?.close();
    tone.current = undefined;
  }
  function enableTone() {
    mute();
    setSilent(false);
    const fail = () => {
      setSilent(true);
      setSound(false);
    };
    try {
      tone.current = createAlarmTone(fail);
    } catch {
      fail();
    }
  }
  const background = useContext(SettingsContext)?.settings.runInBackground;
  const trayEnabled = !!background && tray;
  // 采样不重启，已注册的观察器读取最近提交的提醒开关。
  const notify = useRef(trayEnabled);
  useLayoutEffect(() => {
    notify.current = trayEnabled;
  }, [trayEnabled]);
  const [history, setHistory] = useState<{
    field: string;
    alarm: AlarmSnapshot;
    signal: AbortSignal;
    stopped?: boolean;
    threshold: NonNullable<typeof rule>;
    unit?: string;
  }>();
  // 自检入口属于本轮监测，触发它的事件可能已滚出列表。
  const [needsPermission, setNeedsPermission] = useState(false);
  const [alerts, setAlerts] = useState<ReadonlyMap<number, TrayOutcome>>(
    () => new Map(),
  );
  function label(name: string, event: AlarmEvent, raised?: AlarmEvent) {
    const unit = channels.find((c) => c.id === name)?.unit;
    return thresholdMessage(
      t,
      name,
      { ...event, unit },
      raised && { ...raised, unit },
    );
  }
  const expiryId = history?.stopped ? id + "-expires" : undefined;
  const dropped = history
    ? history.alarm.total - history.alarm.events.length
    : 0;
  const [saving, setSaving] = useState(false);
  const [lastExport, setLastExport] = useState<{
    count: number;
    through: number;
    pendingIndex: number | undefined;
  }>();
  const added =
    history && lastExport ? history.alarm.total - lastExport.through : 0;
  const expired = lastExport ? Math.max(0, dropped - lastExport.through) : 0;
  function receiptChange() {
    const index = lastExport?.pendingIndex;
    if (index === undefined || !history) return;
    const frame = index + 1;
    if (!history.alarm.events.some((event) => event.index === index))
      return t("workbench.alarm.receiptExpired", { frame });
    const outcome = alerts.get(index);
    if (
      outcome &&
      "trayNotification" in outcome &&
      outcome.trayNotification !== "requesting"
    )
      return t("workbench.alarm.receiptChanged", { frame });
  }
  const [saveError, setSaveError] = useState("");
  async function exportEvents() {
    if (!history || history.signal.aborted || saving) return;
    const { alarm, signal, field, unit, threshold } = history;
    // 每轮最多一个通知在途。只记下快照中等待回执的帧，不额外留存事件。
    const pendingIndex = alarm.events.find(({ index }) => {
      const outcome = alerts.get(index);
      return (
        outcome &&
        "trayNotification" in outcome &&
        outcome.trayNotification === "requesting"
      );
    })?.index;
    setSaving(true);
    setSaveError("");
    try {
      const saved = await saveTextExport(
        "alarm-events.json",
        JSON.stringify(
          {
            field,
            unit,
            threshold,
            total: alarm.total,
            dropped,
            events: [...alarm.events].reverse().map((event) => ({
              ...event,
              ...alerts.get(event.index),
            })),
          },
          null,
          2,
        ),
      );
      // The save dialog can stay open while new transitions arrive.
      if (saved && !signal.aborted)
        setLastExport({
          count: alarm.events.length,
          through: alarm.total,
          pendingIndex,
        });
    } catch (error) {
      if (!signal.aborted) setSaveError(nativeErrorText(error, t));
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  // 主动停止或读到来源边界后，只保留可导出的有限事件列表。
  const retained = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => retained.current?.abort(), []);
  function resetExport() {
    setSaving(false);
    setSaveError("");
    setLastExport(undefined);
  }
  function retainOnStop() {
    const controller = new AbortController();
    retained.current = controller;
    resetExport();
    setHistory(
      (previous) =>
        previous && {
          ...previous,
          signal: controller.signal,
          stopped: true,
        },
    );
  }
  function clear() {
    retained.current?.abort();
    retained.current = null;
    resetExport();
    setHistory(undefined);
    setAlerts(new Map());
    setNeedsPermission(false);
  }

  // 通知与图表共用同一次状态变化。后台只合并提醒，不合并事件计数。
  function observe(signal: AbortSignal) {
    if (!rule) return;
    if (signal.aborted) return;
    if (sound) enableTone();
    signal.addEventListener("abort", mute, { once: true });
    let nextTone = 0;
    let nextNotice = 0;
    let pending = false;
    let last = 0;
    return (alarm: AlarmSnapshot) => {
      if (signal.aborted || alarm.total <= last) return;
      const count = alarm.total - last;
      last = alarm.total;
      setHistory({
        field: rule.field,
        alarm,
        signal,
        threshold: rule,
        unit: channels.find((c) => c.id === rule.field)?.unit,
      });
      const triggers = alarm.events
        .slice(0, count)
        .filter((event) => event.active);
      const raised = triggers[0];
      if (!raised) return;
      if (tone.current && !document.hidden && performance.now() >= nextTone) {
        nextTone = performance.now() + 5000;
        tone.current.play();
      }
      if (!notify.current) return;
      const now = performance.now();
      const reason = pending
        ? "pending"
        : now < nextNotice
          ? "cooldown"
          : undefined;
      setAlerts((previous) => {
        const next = new Map<number, TrayOutcome>();
        for (const event of alarm.events) {
          const prior = previous.get(event.index);
          if (prior) next.set(event.index, prior);
        }
        for (const event of triggers) {
          if (event !== raised)
            next.set(event.index, { traySuppression: "coalesced" });
        }
        next.set(
          raised.index,
          reason
            ? { traySuppression: reason }
            : { trayNotification: "requesting" },
        );
        return next;
      });
      if (reason) return;
      pending = true;
      nextNotice = now + 5000;
      const update = (result: BackgroundAlertResult | "unavailable") => {
        if (signal.aborted) return;
        if (result === "permissionRequired" || result === "submitted")
          setNeedsPermission(result === "permissionRequired");
        const outcome: TrayOutcome =
          result === "submitted" ||
          result === "unavailable" ||
          result === "skipped"
            ? { trayNotification: result }
            : { trayNotification: "skipped", traySkipReason: result };
        // 在途期间可能已记录新的报警，只更新仍留存的原帧。
        setAlerts((previous) =>
          previous.has(raised.index)
            ? new Map(previous).set(raised.index, outcome)
            : previous,
        );
      };
      void presentBackgroundRuleAlert(
        label(rule.field, alarm.events[0]!, raised),
      )
        .then(update, () => update("unavailable"))
        .finally(() => {
          pending = false;
        });
    };
  }

  const configuration = (
    <fieldset disabled={running} className="mt-2 grid min-w-0 gap-2 text-sm">
      <label className="flex w-fit items-center gap-2">
        <Checkbox
          ref={enableControl}
          aria-describedby={expiryId}
          checked={enabled}
          disabled={running}
          onCheckedChange={(checked) => {
            if (checked === true) selectDefault();
            setEnabled(checked === true);
            setSilent(false);
            setSound(false);
            clear();
          }}
        />
        {t("workbench.alarm.enable")}
      </label>
      {fieldsForm}
    </fieldset>
  );

  const controls = (
    <>
      {configuration}
      {rule && (
        <div className="mt-2 grid gap-1 text-sm">
          {isTauri() && (
            <label className="flex w-fit items-center gap-2">
              <Checkbox
                disabled={!background}
                checked={trayEnabled}
                onCheckedChange={(value) => setTray(value === true)}
              />
              {t(
                background
                  ? "workbench.alarm.tray"
                  : "ruleTrigger.backgroundAlertEnable",
              )}
            </label>
          )}
          <label className="flex w-fit items-center gap-2">
            <Checkbox
              checked={sound}
              onCheckedChange={(value) => {
                setSilent(false);
                setSound(value === true);
                if (value !== true) mute();
                else if (running) enableTone();
              }}
            />
            {t("workbench.alarm.sound")}
          </label>
          {!running && <AlarmTonePreview />}
          {running && silent && (
            <p role="status" aria-live={live} className="text-muted-foreground">
              {t("workbench.alarm.soundUnavailable")}
            </p>
          )}
        </div>
      )}
    </>
  );
  function notificationResult(index: number) {
    const outcome = alerts.get(index);
    if (!outcome) return null;
    if ("traySuppression" in outcome)
      return <p>{t(`workbench.alarm.${outcome.traySuppression}`)}</p>;
    if (!running && outcome.trayNotification === "requesting")
      return <p>{t("workbench.alarm.unconfirmed")}</p>;
    const status =
      outcome.trayNotification === "skipped" && outcome.traySkipReason
        ? outcome.traySkipReason
        : outcome.trayNotification;
    return <p>{t(`ruleTrigger.backgroundAlert.${status}`)}</p>;
  }
  function log(
    oldest: number,
    total: number,
    locate: (index: number, trigger: HTMLButtonElement) => void,
  ) {
    const events = history && (
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <p>
            {t("workbench.alarm.events")} · {history.alarm.events.length} /{" "}
            {history.alarm.total}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-describedby={id + "-export-scope"}
            disabled={saving || (!running && !history.stopped)}
            onClick={exportEvents}
          >
            {t("workbench.alarm.export")}
          </Button>
          {history.stopped && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                clear();
                enableControl.current?.focus();
              }}
            >
              {t("workbench.alarm.clear")}
            </Button>
          )}
        </div>
        <p id={id + "-export-scope"} className="text-muted-foreground">
          {dropped > 0
            ? t("workbench.alarm.exportPartial", {
                retained: history.alarm.events.length,
                dropped,
              })
            : t("workbench.alarm.exportAll")}
          {history.stopped && (
            <span id={expiryId} className="block">
              {t("workbench.alarm.expires")}
            </span>
          )}
          <span aria-live={live} className="block">
            {lastExport &&
              t(
                isTauri()
                  ? "workbench.alarm.saved"
                  : "workbench.alarm.downloadRequested",
                { count: lastExport.count, through: lastExport.through },
              )}
            <span className="block">{receiptChange()}</span>
          </span>
          {added > 0 && (
            <span className="block">
              {t("workbench.alarm.sinceExport", { count: added })}
            </span>
          )}
          {expired > 0 && (
            <span className="block text-destructive">
              {t("workbench.alarm.expiredSinceExport", { count: expired })}
            </span>
          )}
        </p>
        {saveError && <p role="alert">{saveError}</p>}
        <ol className="max-h-40 overflow-auto wrap-anywhere" tabIndex={0}>
          {history.alarm.events.map((event) => (
            <li key={event.index}>
              <Button
                type="button"
                size="sm"
                variant="link"
                className="h-auto max-w-full px-0 text-left whitespace-normal disabled:text-foreground disabled:opacity-100"
                disabled={
                  !running || event.index < oldest || event.index >= total
                }
                onClick={(click) => locate(event.index, click.currentTarget)}
              >
                {label(history.field, event)} ·{" "}
                {t("workbench.fieldChart.frame", { value: event.index + 1 })}
              </Button>{" "}
              · RX [{event.byteStart}, {event.byteEnd}) B ·{" "}
              {t("workbench.alarm.source")} [{event.eventStart},{" "}
              {event.eventEnd})
              <span className="block text-muted-foreground">
                {t("workbench.captureProvenance.received")}{" "}
                <time dateTime={event.source.time.receivedWallTime}>
                  {event.source.time.receivedWallTime}
                </time>
              </span>
              {notificationResult(event.index)}
            </li>
          ))}
        </ol>
      </div>
    );
    // 首次触发时更新已有状态区，采样期间只替换摘要，不逐条播报历史。
    return (
      (rule || history) && (
        <section
          aria-label={history ? t("workbench.alarm.events") : undefined}
          className={
            history
              ? "mt-3 grid min-w-0 gap-1 border-t pt-2 text-sm tabular-nums wrap-anywhere"
              : "sr-only"
          }
        >
          <div
            role="status"
            aria-label={t("workbench.alarm.events")}
            aria-live={live}
            aria-atomic="true"
            className={
              running && history?.alarm.active
                ? "font-medium text-destructive"
                : "font-medium"
            }
          >
            {history?.stopped && (
              <span className="block">{t("workbench.alarm.stopped")}</span>
            )}
            {history && label(history.field, history.alarm.events[0]!)}
            {history?.stopped && (
              <span className="block font-normal text-muted-foreground">
                {t(
                  "low" in history.threshold
                    ? "workbench.alarm.low"
                    : "workbench.alarm.high",
                )}{" "}
                {"low" in history.threshold
                  ? history.threshold.low
                  : history.threshold.high}{" "}
                {history.unit} · {t("workbench.alarm.hysteresis")}{" "}
                {history.threshold.hysteresis} {history.unit} ·{" "}
                {t("workbench.alarm.consecutive")}{" "}
                {history.threshold.consecutive}
              </span>
            )}
          </div>
          {needsPermission && (
            <div>
              <NotificationTestButton />
            </div>
          )}
          {events}
        </section>
      )
    );
  }
  return {
    rule,
    invalid,
    sound,
    trayEnabled,
    controls,
    log,
    observe,
    retainOnStop,
    expiryId,
    clear,
    history,
    activeField: history?.alarm.active ? history.field : undefined,
  };
}
