import { useContext, useId, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { nativeErrorText } from "@/lib/native-error";
import {
  isTauri,
  presentBackgroundRuleAlert,
  saveTextExport,
} from "@/lib/tauri";
import { SettingsContext } from "@/providers/settings-context";
import { useI18n } from "@/providers/i18n";
import { validLiveThreshold } from "./live-field-threshold";
import type { AlarmSnapshot, AlarmEvent } from "./live-field-chart-model";

import { createAlarmTone } from "./alarm-tone";

type AlertStatus = "requesting" | "submitted" | "skipped" | "unavailable";

export function useLiveFieldAlarm(
  fields: readonly string[],
  running: boolean,
  channels: readonly { id: string; unit?: string }[],
) {
  const { t } = useI18n();
  const id = useId();
  const [enabled, setEnabled] = useState(false);
  const [field, setField] = useState("");
  const [below, setBelow] = useState(false);
  const [draft, setDraft] = useState({
    limit: "",
    hysteresis: "0",
    consecutive: "2",
  });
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
  // 监测跨设置变更持续运行，每次提醒读取最新已提交的后台偏好。
  const backgroundEnabled = useRef(background);
  useLayoutEffect(() => {
    backgroundEnabled.current = background;
  }, [background]);
  const [history, setHistory] = useState<{
    field: string;
    alarm: AlarmSnapshot;
    signal: AbortSignal;
    threshold: NonNullable<typeof rule>;
    unit?: string;
  }>();
  const [alerts, setAlerts] = useState<ReadonlyMap<number, AlertStatus>>(
    () => new Map(),
  );
  const rule = enabled
    ? {
        field: fields.includes(field) ? field : "",
        ...(below
          ? { low: Number(draft.limit) }
          : { high: Number(draft.limit) }),
        hysteresis: Number(draft.hysteresis),
        consecutive: Number(draft.consecutive),
      }
    : undefined;
  const invalid =
    !!rule &&
    (!validLiveThreshold(rule) ||
      Object.values(draft).some((value) => !value.trim()));
  const title = (active: boolean) =>
    t(active ? "workbench.alarm.active" : "workbench.alarm.recovered");
  function label(name: string, event: AlarmEvent) {
    const unit = channels.find((c) => c.id === name)?.unit;
    return (
      title(event.active) +
      " · " +
      name +
      " " +
      String(event.value) +
      (unit ? " " + unit : "")
    );
  }
  const dropped = history
    ? history.alarm.total - history.alarm.events.length
    : 0;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  async function exportEvents() {
    if (!history || history.signal.aborted || saving) return;
    const { alarm, signal, field, unit, threshold } = history;
    setSaving(true);
    setSaveError("");
    try {
      await saveTextExport(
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
              trayNotification: alerts.get(event.index),
            })),
          },
          null,
          2,
        ),
      );
    } catch (error) {
      if (!signal.aborted) setSaveError(nativeErrorText(error, t));
    } finally {
      if (!signal.aborted) setSaving(false);
    }
  }
  function clear() {
    setSaving(false);
    setSaveError("");
    setHistory(undefined);
    setAlerts(new Map());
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
      const raised = alarm.events.slice(0, count).find((event) => event.active);
      if (!raised) return;
      if (tone.current && !document.hidden && performance.now() >= nextTone) {
        nextTone = performance.now() + 5000;
        tone.current.play();
      }
      if (
        !tray ||
        !backgroundEnabled.current ||
        pending ||
        performance.now() < nextNotice
      )
        return;
      pending = true;
      nextNotice = performance.now() + 5000;
      const update = (status: AlertStatus) => {
        if (signal.aborted) return;
        // 同一时刻只允许一条在途请求，下一次请求仅继承仍在事件窗口内的回执。
        setAlerts((previous) => {
          const next = new Map<number, AlertStatus>();
          for (const event of alarm.events) {
            const prior = previous.get(event.index);
            if (prior) next.set(event.index, prior);
          }
          next.set(raised.index, status);
          return next;
        });
      };
      update("requesting");
      void presentBackgroundRuleAlert(label(rule.field, raised))
        .then(
          (submitted) => {
            update(submitted ? "submitted" : "skipped");
          },
          () => {
            update("unavailable");
          },
        )
        .finally(() => {
          pending = false;
        });
    };
  }

  const unit = channels.find((channel) => channel.id === rule?.field)?.unit;
  const configuration = (
    <fieldset disabled={running} className="mt-2 grid min-w-0 gap-2 text-sm">
      <label className="flex w-fit items-center gap-2">
        <Checkbox
          checked={enabled}
          disabled={running}
          onCheckedChange={(checked) => {
            if (checked === true && !field) setField(fields[0] ?? "");
            setEnabled(checked === true);
            setSilent(false);
            setSound(false);
            clear();
          }}
        />
        {t("workbench.alarm.enable")}
      </label>
      {rule && (
        <>
          <label className="flex w-fit items-center gap-2">
            <Checkbox
              checked={below}
              disabled={running}
              onCheckedChange={(value) => setBelow(value === true)}
            />
            {t("workbench.alarm.below")}
          </label>
          <div className="grid min-w-0 gap-2 @sm:grid-cols-2 @2xl:grid-cols-4">
            <div className="grid min-w-0 gap-1">
              <label htmlFor={id}>{t("workbench.alarm.field")}</label>
              <Select
                value={rule.field}
                onValueChange={(value) => {
                  if (!value || value === field) return;
                  setField(value);
                  setDraft({
                    limit: "",
                    hysteresis: "0",
                    consecutive: draft.consecutive,
                  });
                }}
                disabled={running || !fields.length}
              >
                <SelectTrigger
                  id={id}
                  className="w-full"
                  aria-invalid={!rule.field}
                  aria-describedby={!rule.field ? id + "-error" : undefined}
                >
                  <SelectValue placeholder="—" />
                </SelectTrigger>
                <SelectContent>
                  {fields.map((name) => (
                    <SelectItem key={name} value={name}>
                      {name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {(["limit", "hysteresis", "consecutive"] as const).map((key) => (
              <label className="grid min-w-0 gap-1" key={key}>
                {key === "limit"
                  ? t(below ? "workbench.alarm.low" : "workbench.alarm.high")
                  : t(`workbench.alarm.${key}`)}
                {key !== "consecutive" && unit ? ` (${unit})` : null}
                <Input
                  type="number"
                  step={key === "consecutive" ? 1 : "any"}
                  min={
                    key === "limit" ? undefined : key === "hysteresis" ? 0 : 1
                  }
                  max={key === "consecutive" ? 10000 : undefined}
                  value={draft[key]}
                  onChange={(event) =>
                    setDraft({ ...draft, [key]: event.currentTarget.value })
                  }
                />
              </label>
            ))}
          </div>
          <p className="text-muted-foreground">
            {t(below ? "workbench.alarm.lowHint" : "workbench.alarm.hint")}
          </p>
          {invalid && (
            <p id={id + "-error"} role="alert" className="text-destructive">
              {field && !rule.field
                ? t("workbench.alarm.missingField", { field })
                : t("workbench.alarm.invalid")}
            </p>
          )}
          {isTauri() && (
            <label className="flex items-center gap-2">
              <Checkbox
                disabled={running || !background}
                checked={!!background && tray}
                onCheckedChange={(value) => setTray(value === true)}
              />
              {t(
                background
                  ? "workbench.alarm.tray"
                  : "ruleTrigger.backgroundAlertEnable",
              )}
            </label>
          )}
        </>
      )}
    </fieldset>
  );

  const controls = (
    <>
      {configuration}
      {rule && (
        <div className="mt-2 grid gap-1 text-sm">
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
          {silent && (
            <p role="status" className="text-muted-foreground">
              {t("workbench.alarm.soundUnavailable")}
            </p>
          )}
        </div>
      )}
    </>
  );
  function notificationResult(index: number) {
    const status = alerts.get(index);
    if (!status || (!running && status === "requesting")) return null;
    return <p>{t(`ruleTrigger.backgroundAlert.${status}`)}</p>;
  }
  const log = (
    oldest: number,
    total: number,
    locate: (index: number, trigger: HTMLButtonElement) => void,
  ) =>
    history && (
      <section
        aria-label={t("workbench.alarm.events")}
        className="mt-2 grid gap-1 text-sm tabular-nums"
      >
        <div
          aria-live="polite"
          className={
            history.alarm.active
              ? "font-medium text-destructive"
              : "font-medium"
          }
        >
          {label(history.field, history.alarm.events[0]!)}
        </div>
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
              disabled={saving || !running}
              onClick={exportEvents}
            >
              {t("workbench.alarm.export")}
            </Button>
          </div>
          <p id={id + "-export-scope"} className="text-muted-foreground">
            {dropped > 0
              ? t("workbench.alarm.exportPartial", {
                  retained: history.alarm.events.length,
                  dropped,
                })
              : t("workbench.alarm.exportAll")}
          </p>
          {saveError && <p role="alert">{saveError}</p>}
          <ol className="max-h-40 overflow-auto wrap-anywhere" tabIndex={0}>
            {history.alarm.events.map((event) => (
              <li key={event.index}>
                <Button
                  type="button"
                  size="sm"
                  variant="link"
                  className="h-auto max-w-full px-0 text-left whitespace-normal"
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
      </section>
    );
  return {
    rule,
    invalid,
    controls,
    log,
    observe,
    clear,
    history,
    activeField: history?.alarm.active ? history.field : undefined,
  };
}
