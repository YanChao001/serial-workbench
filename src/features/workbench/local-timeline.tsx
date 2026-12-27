import { useEffect, useId, useState } from "react";
import { GuardedActionButton } from "./guarded-action-button";
import { useI18n } from "@/providers/i18n";
import type { LocalTimelineSource } from "@/providers/host-context";
import type { MetricsReader } from "./timeline-clock";
import { DeviceTimeline } from "./device-timeline";
import { sessionSource, type TimelineLane } from "./device-timeline-model";
import { distinctLabels } from "@/lib/distinct-labels";

export function LocalTimeline({
  remoteMetrics,
  lanes,
  local,
}: {
  lanes: TimelineLane[];
  local?: LocalTimelineSource;
  remoteMetrics?: MetricsReader;
}) {
  const { t } = useI18n();
  const followId = useId();
  const ready = local?.state.status === "ready" ? local : undefined;
  const sessions =
    ready?.state.sessions.filter((session) => session.state === "open") ?? [];
  // 远端仅重建读流时保留本机选择。游标与校准仍由各自完整的订阅身份约束。
  const scope = ready
    ? JSON.stringify([
        ready.attachment.hostId,
        ready.attachment.instanceEpoch,
        ready.generation,
        lanes.map((lane) => lane.source ?? lane.identity),
      ])
    : "";
  const [selection, setSelection] = useState<{
    scope?: string;
    keys: string[];
  }>({ scope, keys: [] });
  const choices = distinctLabels(
    sessions.map((session) => ({
      value: JSON.stringify([session.sessionId, session.sessionEpoch]),
      label: t("timeline.local", {
        name:
          ready?.state.devices.find(
            (device) => device.deviceId === session.deviceId,
          )?.systemName ?? session.deviceId,
      }),
    })),
  );
  const selected =
    selection.scope === scope
      ? selection.keys.filter((key) =>
          choices.some((choice) => choice.value === key),
        )
      : [];
  if (selected.length !== selection.keys.length)
    setSelection({ scope, keys: selected });
  const active = sessions.flatMap((session, index) => {
    const choice = choices[index]!;
    return selected.includes(choice.value) ? [{ session, choice }] : [];
  });
  const combined = ready
    ? [
        ...lanes.map((lane) => ({ ...lane, metrics: remoteMetrics })),
        ...active.map(({ session, choice }) => ({
          ...sessionSource(ready.state, ready.attachment, session),
          label: choice.label,
          local: true,
          metrics: ready.sessionMetrics,
        })),
      ]
    : lanes;
  return (
    <>
      <DeviceTimeline lanes={combined} followId={followId}>
        {choices.map(({ value, label }) => {
          const checked = selected.includes(value);
          return (
            <GuardedActionButton
              scope={scope}
              focusTargetId={followId}
              size="sm"
              variant={checked ? "secondary" : "outline"}
              className="min-w-0 max-w-full"
              aria-pressed={checked}
              key={value}
              title={label}
              onClick={() =>
                setSelection({
                  scope,
                  keys: checked
                    ? selected.filter((key) => key !== value)
                    : [...selected, value],
                })
              }
            >
              <span className="truncate">{label}</span>
            </GuardedActionButton>
          );
        })}
      </DeviceTimeline>
      {ready &&
        active.map(({ session, choice }) => (
          <LocalWatch
            key={choice.value}
            id={session.sessionId}
            epoch={session.sessionEpoch}
            watch={ready.watchSession}
          />
        ))}
    </>
  );
}

function LocalWatch({
  watch,
  id,
  epoch,
}: {
  epoch: string;
  watch: LocalTimelineSource["watchSession"];
  id: string;
}) {
  useEffect(() => watch(id, () => {}, epoch), [watch, id, epoch]);
  return null;
}
