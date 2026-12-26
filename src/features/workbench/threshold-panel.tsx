import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { WorkspaceChartBinding } from "@serial-workbench/contracts";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { NotificationTestButton } from "@/components/notification-test-button";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { nativeErrorText } from "@/lib/native-error";
import { isTauri } from "@/lib/tauri";
import { useI18n } from "@/providers/i18n";
import { useSettings } from "@/providers/settings";
import { workspaceChartSource } from "./workspace-chart-model";
import { thresholdMessage } from "./live-field-threshold";
import type { createRuleTaskObservations } from "./rule-task-observations";
import { useThresholdFields } from "./threshold-fields";
import {
  startThresholdTask,
  type ThresholdAccess,
  type ThresholdTask,
} from "./threshold-task";

type Props = {
  access: ThresholdAccess;
  observations: ReturnType<typeof createRuleTaskObservations>;
  chart?: WorkspaceChartBinding;
};

function MonitorForm({
  access,
  chart,
  backgroundEnabled,
  onStart,
}: Omit<Props, "observations" | "chart"> & {
  chart: WorkspaceChartBinding;
  backgroundEnabled: () => boolean;
  onStart: (task: ThresholdTask) => void;
}) {
  const { t } = useI18n();
  const { settings } = useSettings();
  const [confirmed, confirm] = useState(false);
  const [sound, setSound] = useState(false);
  const [tray, setTray] = useState(false);
  const source = useMemo(
    () => workspaceChartSource(chart.definition, chart.format),
    [chart.definition, chart.format],
  );
  const { rule, invalid, controls } = useThresholdFields(
    chart.fields,
    source?.channels ?? [],
    false,
    true,
    { onEdit: () => confirm(false) },
  );
  if (
    !source ||
    !rule ||
    !chart.fields.length ||
    chart.fields.some((id) => !source.channels.some((c) => c.id === id))
  )
    return <p role="alert">{t("ruleTrigger.chartInvalid")}</p>;
  const definition = JSON.stringify({ protocol: source.definition, ...rule });
  const over = definition.length > 32768;
  const disabled = invalid || over || !confirmed;
  return (
    <div className="grid min-w-0 gap-2 text-sm">
      <p className="text-muted-foreground">
        {t("monitor.hint", { bytes: source.byteLength })}
      </p>
      <fieldset className="grid min-w-0 gap-2 text-sm">{controls}</fieldset>
      {over && <p role="alert">{t("ruleTrigger.chartTooLong")}</p>}
      <label className="flex items-center gap-2">
        <Checkbox
          checked={sound}
          onCheckedChange={(v) => setSound(v === true)}
        />
        {t("workbench.alarm.sound")}
      </label>
      {isTauri() && (
        <label className="flex items-center gap-2">
          <Checkbox
            checked={settings.runInBackground && tray}
            disabled={!settings.runInBackground}
            onCheckedChange={(v) => setTray(v === true)}
          />
          {t(
            settings.runInBackground
              ? "workbench.alarm.tray"
              : "ruleTrigger.backgroundAlertEnable",
          )}
        </label>
      )}
      <label className="flex items-center gap-2 font-medium">
        <Checkbox
          checked={confirmed}
          onCheckedChange={(v) => confirm(v === true)}
        />
        {t("monitor.boundary")}
      </label>
      <Button
        size="sm"
        disabled={disabled}
        onKeyDown={guardActionEnter}
        onClick={() => {
          if (disabled) return;
          const port = access.port;
          onStart(
            startThresholdTask(access, {
              rule,
              definition,
              sound,
              tray: tray && settings.runInBackground,
              backgroundEnabled,
              label: (latest, raised) =>
                port + " " + thresholdMessage(t, rule.field, latest, raised),
            }),
          );
        }}
      >
        {t("monitor.start")}
      </Button>
    </div>
  );
}

export function MonitorStatus({
  task,
  reset,
  position,
}: {
  task: ThresholdTask;
  reset?: () => void;
  position?: string;
}) {
  const { t } = useI18n();
  const state = useSyncExternalStore(task.subscribe, task.snapshot);
  const status = useRef<HTMLParagraphElement>(null);
  // 操作会移除或禁用当前按钮。把焦点移到持续存在的状态行，不落到停止按钮。
  function act(action: () => void) {
    status.current?.focus();
    action();
  }
  const { rule } = task;
  const { phase, events } = state;
  useEffect(() => {
    if (position !== undefined) task.dismissNotice();
  }, [task, position]);
  if (
    position !== undefined &&
    !events.some((event) => event.active && event.position === position)
  )
    return <p role="status">{t("ruleTrigger.returnExpired")}</p>;
  const active = [
    "checking",
    "submitting",
    "queued",
    "running",
    "stopping",
    "interrupted",
  ].includes(phase);
  return (
    <>
      <p className="font-mono tabular-nums">
        {rule.field} {"low" in rule ? "≤ " + rule.low : "≥ " + rule.high} ·{" "}
        {t("workbench.alarm.hysteresis")} {rule.hysteresis} ·{" "}
        {t("workbench.alarm.consecutive")} {rule.consecutive}
      </p>
      <p
        role="status"
        tabIndex={-1}
        ref={status}
        className="rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
      >
        {t(`monitor.${phase}`)}
      </p>
      {state.operationId && (
        <code className="text-xs text-muted-foreground">
          {state.operationId}
        </code>
      )}
      {!!state.error && (
        <p role="alert" className="text-destructive">
          {nativeErrorText(state.error, t)}
        </p>
      )}
      {task.alerts && state.muted && !state.revoked && (
        <p role="status" className="text-muted-foreground">
          {t("monitor.muted")}
        </p>
      )}
      {!state.muted && state.soundFailed && (
        <p>{t("workbench.alarm.soundUnavailable")}</p>
      )}
      {!state.muted && state.trayResult && (
        <p>{t(`ruleTrigger.backgroundAlert.${state.trayResult}`)}</p>
      )}
      <div onKeyDown={guardActionEnter} className="flex flex-wrap gap-2">
        {!state.muted && state.trayResult === "permissionRequired" && (
          <NotificationTestButton key={state.operationId} />
        )}
        {active ? (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => act(task.stop)}
              disabled={phase === "stopping" || task.stopping()}
            >
              {t("monitor.stop")}
            </Button>
            {phase === "interrupted" && (
              <Button size="sm" onClick={() => act(task.retry)}>
                {t("monitor.retry")}
              </Button>
            )}
            {task.alerts && !state.muted && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => act(task.mute)}
              >
                {t("monitor.mute")}
              </Button>
            )}
          </>
        ) : reset ? (
          <Button size="sm" variant="outline" onClick={reset}>
            {t("monitor.reset")}
          </Button>
        ) : null}
      </div>
      {state.gap && (
        <p role="alert">
          {t(state.revoked ? "monitor.revoked" : "monitor.gap")}
        </p>
      )}
      {events.length > 0 && (
        <>
          <p className="text-muted-foreground">{t("monitor.events")}</p>
          <ol
            aria-label={t("workbench.alarm.events")}
            className="max-h-48 scroll-py-1 divide-y overflow-auto py-1 tabular-nums"
          >
            {events.map((event) => (
              <li
                key={event.position}
                tabIndex={event.position === position ? -1 : undefined}
                data-workbench-initial-focus={
                  event.position === position ? "" : undefined
                }
                className="grid gap-0.5 rounded-sm px-1.5 py-1 focus:outline-2 focus:-outline-offset-2 focus:outline-ring"
              >
                <span
                  className={
                    event.active
                      ? "font-medium text-destructive"
                      : "font-medium"
                  }
                >
                  {t(
                    event.active
                      ? "workbench.alarm.active"
                      : "workbench.alarm.recovered",
                  )}{" "}
                  · {rule.field} {event.value} {event.unit}
                </span>
                <span className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                  <time dateTime={event.receivedWallTime}>
                    {event.receivedWallTime}
                  </time>
                  <code>
                    RX [{event.byteStart}, {event.byteEnd})
                  </code>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
    </>
  );
}

export function ThresholdPanel({ access, chart, observations }: Props) {
  const { t } = useI18n();
  const task = observations.monitors.get(access.scope);
  if (!task && !chart) return null;
  return (
    <details
      open={!!task}
      className="min-w-0 rounded-md border p-2 text-sm wrap-anywhere"
    >
      <summary className="cursor-pointer font-medium">
        {t("monitor.title")}
      </summary>
      <div className="mt-2 grid min-w-0 gap-2">
        {task ? (
          <MonitorStatus
            task={task}
            reset={() => observations.setMonitor(access.scope)}
          />
        ) : (
          chart &&
          access.actionId && (
            <MonitorForm
              key={JSON.stringify([
                chart.definition,
                chart.format,
                chart.fields,
                access.configurationRevision,
              ])}
              chart={chart}
              access={access}
              backgroundEnabled={observations.backgroundEnabled}
              onStart={(next) => observations.setMonitor(access.scope, next)}
            />
          )
        )}
      </div>
    </details>
  );
}
