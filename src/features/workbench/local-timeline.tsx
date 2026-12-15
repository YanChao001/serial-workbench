import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/providers/i18n";
import type { LocalTimelineSource } from "@/providers/host-context";
import type { MetricsReader } from "./timeline-clock";
import { DeviceTimeline } from "./device-timeline";
import { sessionSource, type TimelineLane } from "./device-timeline-model";
import { distinctWorkspaceLabels } from "./workspace-model";

export function LocalTimeline({
  remoteMetrics,
  lanes,
  local,
}: {
  lanes: TimelineLane[];
  local?: LocalTimelineSource;
  remoteMetrics?: MetricsReader;
}) {
  if (!local || local.state.status !== "ready")
    return <DeviceTimeline lanes={lanes} />;
  const sessions = local.state.sessions.filter(
    (session) => session.state === "open",
  );
  const owner = JSON.stringify([
    local.attachment.hostId,
    local.attachment.instanceEpoch,
    local.generation,
  ]);
  return (
    <LocalSelection
      key={owner}
      lanes={lanes.map((lane) => ({ ...lane, metrics: remoteMetrics }))}
      local={local}
      sessions={sessions}
    />
  );
}

function LocalSelection({
  lanes,
  local,
  sessions,
}: {
  lanes: TimelineLane[];
  local: LocalTimelineSource;
  sessions: LocalTimelineSource["state"]["sessions"];
}) {
  const { t } = useI18n();
  const [selection, setSelection] = useState<string[]>([]);
  const { state, attachment, watchSession } = local;
  const choices = distinctWorkspaceLabels(
    sessions.map((session) => ({
      value: JSON.stringify([session.sessionId, session.sessionEpoch]),
      label: t("timeline.local", {
        name:
          state.devices.find((device) => device.deviceId === session.deviceId)
            ?.systemName ?? session.deviceId,
      }),
    })),
  );
  const selected = selection.filter((value) =>
    choices.some((choice) => choice.value === value),
  );
  if (selected.length !== selection.length) setSelection(selected);
  const active = sessions.flatMap((session, index) => {
    const choice = choices[index]!;
    return selected.includes(choice.value) ? [{ session, choice }] : [];
  });
  const combined = [
    ...lanes,
    ...active.map(({ session, choice }) => ({
      ...sessionSource(state, attachment, session),
      label: choice.label,
      local: true,
      metrics: local.sessionMetrics,
    })),
  ];
  return (
    <>
      {choices.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {choices.map(({ value, label }) => {
            const checked = selected.includes(value);
            return (
              <Button
                size="sm"
                variant={checked ? "secondary" : "outline"}
                className="min-w-0 max-w-full"
                aria-pressed={checked}
                key={value}
                onClick={() =>
                  setSelection(
                    checked
                      ? selected.filter((key) => key !== value)
                      : [...selected, value],
                  )
                }
              >
                <span className="truncate">{label}</span>
              </Button>
            );
          })}
        </div>
      )}
      {active.map(({ session, choice }) => (
        <LocalWatch
          key={choice.value}
          id={session.sessionId}
          epoch={session.sessionEpoch}
          watch={watchSession}
        />
      ))}
      <DeviceTimeline
        key={JSON.stringify(
          combined.map((lane) => [lane.identity, Boolean(lane.metrics)]),
        )}
        lanes={combined}
      />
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
