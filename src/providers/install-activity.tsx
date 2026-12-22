import { useContext, useLayoutEffect, useMemo, useState } from "react";
import {
  operationName,
  operationText,
} from "@/features/workbench/operation-text";
import {
  reconnectPending,
  reconnectStatusLabels,
} from "@/features/workbench/reconnect-status";
import { isOperationActive } from "@/lib/operation-state";
import { HostContext } from "./host-context";
import { useI18n } from "./i18n";

export type InstallActivity = {
  id: number;
  available: boolean;
  generation: string | undefined;
  sessions: ReadonlySet<string>;
  tasks: ReadonlySet<string>;
};

// 只在安装确认期间读取本机 Host。确认依据是活动身份，展开的清单另读实时状态。
function useInstallRows() {
  const host = useContext(HostContext);
  const state = host?.state;
  const available =
    state?.status === "ready" &&
    !state.error &&
    state.operationSummariesReady &&
    !host?.connection?.lanRoute;
  const sessions = useMemo(
    () =>
      new Map(
        state?.sessions
          .filter(
            ({ state, reconnect }) =>
              state === "open" ||
              state === "opening" ||
              state === "closing" ||
              (state === "disconnected" && reconnectPending(reconnect)),
          )
          .map((session) => [
            JSON.stringify([
              session.sessionId,
              session.sessionEpoch,
              session.deviceId,
            ]),
            session,
          ]),
      ),
    [state?.sessions],
  );
  const tasks = useMemo(() => {
    // 接纳可能先于摘要。按修订选择同一任务的最新状态，避免旧进度覆盖终态。
    const latest = new Map(
      state?.operationSummaries.map((op) => [op.operationId, op]),
    );
    for (const op of state?.operations ?? []) {
      const known = latest.get(op.operationId);
      if (!known || BigInt(op.revision) > BigInt(known.revision))
        latest.set(op.operationId, op);
    }
    for (const [id, op] of latest)
      if (
        op.actionId === "client.updater.install" ||
        !isOperationActive(op.state)
      )
        latest.delete(id);
    return latest;
  }, [state?.operationSummaries, state?.operations]);
  return { host, available, sessions, tasks };
}

export function ObserveInstallActivity({
  id,
  report,
}: {
  id: number;
  report: (activity: InstallActivity) => void;
}) {
  const { host, available, sessions, tasks } = useInstallRows();
  const generation = host?.connection?.generation;
  useLayoutEffect(() => {
    report({
      id,
      available,
      generation,
      sessions: new Set(sessions.keys()),
      tasks: new Set(tasks.keys()),
    });
  }, [id, available, generation, sessions, tasks, report]);
  return null;
}

function ActivityList({ review }: { review: InstallActivity }) {
  const { t } = useI18n();
  const { host, available, sessions, tasks } = useInstallRows();
  const text = useMemo(() => operationText(t, () => ""), [t]);
  if (!host || !available || review.generation !== host.connection?.generation)
    return null;
  const hostId = host.connection?.attachment.hostId;
  const devices = new Map(
    (host.state.devicesStale ? [] : host.state.devices)
      .filter((d) => hostId && d.hostId === hostId)
      .map((d) => [d.deviceId, d]),
  );
  const owners = new Map<string, string>();
  const reconnect = reconnectStatusLabels(t);
  const sessionRows = [...review.sessions].map((key, index) => {
    const session = sessions.get(key);
    if (!session) return null;
    const name = t("lifecycle.installSession", { number: index + 1 });
    owners.set(JSON.stringify([session.sessionId, session.sessionEpoch]), name);
    const device = devices.get(session.deviceId);
    const transport = device?.fingerprint.transport;
    const port =
      transport === "serial"
        ? device?.systemName
        : transport
          ? t(`workbench.transport.${transport}`)
          : undefined;
    const state =
      session.state === "disconnected" && session.reconnect
        ? reconnect[session.reconnect.state]
        : session.state === "opening"
          ? t("workbench.opening")
          : session.state === "closing"
            ? t("workbench.closing")
            : t("workbench.connected");
    return (
      <li key={key}>
        <span className="font-medium">{name}</span>
        {port && (
          <>
            {" "}
            · <bdi>{port}</bdi>
          </>
        )}{" "}
        · {state}
      </li>
    );
  });
  return (
    <>
      {review.sessions.size > 0 && (
        <ul aria-label={t("workbench.sessions")} className="space-y-1">
          {sessionRows}
        </ul>
      )}
      {review.tasks.size > 0 && (
        <ol
          aria-label={t("workbench.tasks")}
          className="list-decimal space-y-1 pl-7 marker:text-muted-foreground"
        >
          {[...review.tasks].map((id) => {
            const task = tasks.get(id);
            if (!task) return null;
            const { target } = task;
            const owner =
              hostId &&
              target.hostId === hostId &&
              (target.kind !== "session" || target.id === target.sessionId) &&
              target.sessionId &&
              target.sessionEpoch
                ? owners.get(
                    JSON.stringify([target.sessionId, target.sessionEpoch]),
                  )
                : undefined;
            return (
              <li key={id}>
                <span className="font-medium">
                  {operationName(task.actionId, text)}
                </span>{" "}
                · {text.states[task.state]}
                {owner && <> · {owner}</>}
              </li>
            );
          })}
        </ol>
      )}
    </>
  );
}

export function InstallActivityDetails({
  review,
}: {
  review: InstallActivity;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(false);
  const empty = !review.sessions.size && !review.tasks.size;
  return (
    <details
      className="mt-2 rounded-md border px-3 py-2"
      onToggle={(event) => setExpanded(event.currentTarget.open)}
    >
      <summary className="cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-ring">
        {t("lifecycle.installDetails")}
      </summary>
      {expanded && (
        <div
          className="mt-2 grid max-h-[30dvh] gap-2 overflow-y-auto text-left wrap-anywhere rounded-sm focus-visible:ring-2 focus-visible:ring-ring"
          role="region"
          aria-label={t("lifecycle.installDetails")}
          tabIndex={0}
        >
          {empty ? (
            <p>{t("lifecycle.installIdle")}</p>
          ) : (
            <ActivityList review={review} />
          )}
        </div>
      )}
    </details>
  );
}
