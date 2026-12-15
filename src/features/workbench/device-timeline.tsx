import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { useTimelineClock } from "./use-timeline-clock";
import { withinClockBudget, validityMs } from "./timeline-clock";
import { useI18n } from "@/providers/i18n";
import { matchLiveReceiveRow } from "./live-session-comparison-model";
import {
  column,
  timelineTracks,
  type TimelineLane,
} from "./device-timeline-model";

type Cursor = { identity: string; key: string };

export function DeviceTimeline({ lanes }: { lanes: TimelineLane[] }) {
  const { t } = useI18n();
  const [pin, setPin] = useState<Cursor>();
  const [hidden, setHidden] = useState<string[]>([]);
  const visibleLanes = useMemo(
    () => lanes.filter((lane) => !hidden.includes(lane.identity)),
    [lanes, hidden],
  );
  const { available, alignment, status, measure, clear } =
    useTimelineClock(visibleLanes);
  const tracks = useMemo(
    () => timelineTracks(visibleLanes, alignment),
    [visibleLanes, alignment],
  );
  const anchor =
    pin &&
    tracks
      .find((track) => track.identity === pin.identity)
      ?.samples.find((sample) => sample.key === pin.key);
  return (
    <section
      aria-label={t("liveCompare.timeline")}
      className="grid min-w-0 gap-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant={!pin ? "secondary" : "outline"}
          aria-pressed={!pin}
          onClick={() => setPin(undefined)}
        >
          {t("timeline.follow")}
        </Button>
        {available && (
          <Button
            size="sm"
            variant="outline"
            disabled={status === "loading"}
            onClick={alignment ? clear : measure}
          >
            {t(
              alignment
                ? "timeline.clear"
                : status === "loading"
                  ? "timeline.measuring"
                  : "timeline.calibrate",
            )}
          </Button>
        )}
        {lanes
          .filter((lane) => !lane.local)
          .map(({ identity, label }) => {
            const visible = !hidden.includes(identity);
            return (
              <Button
                key={identity}
                size="sm"
                className="min-w-0 max-w-full"
                variant={visible ? "secondary" : "outline"}
                aria-pressed={visible}
                disabled={visible && tracks.length === 1}
                onClick={() => {
                  if (pin?.identity === identity) setPin(undefined);
                  clear();
                  setHidden(
                    visible
                      ? [...hidden, identity]
                      : hidden.filter((item) => item !== identity),
                  );
                }}
              >
                <span className="truncate">{label}</span>
              </Button>
            );
          })}
      </div>
      <p className="text-muted-foreground">
        {lanes.length ? t("timeline.help") : t("liveCompare.needSessions")}
      </p>
      {available &&
        (alignment || status === "failed" || status === "expired") && (
          <p role="status" className="text-muted-foreground">
            {alignment
              ? t("timeline.result", {
                  offset: String(alignment.offset),
                  error: String(alignment.error),
                  seconds: validityMs / 1000,
                })
              : t(
                  status === "failed" ? "timeline.failure" : "timeline.timeout",
                )}
          </p>
        )}
      {pin && !anchor && <p role="status">{t("timeline.expired")}</p>}
      {tracks.map(
        ({
          identity,
          label,
          source,
          samples,
          rows,
          axis,
          plot,
          independent,
          calibrated,
          trimmed,
          unavailable,
        }) => {
          const last = samples.at(-1);
          const key = !pin
            ? last?.key
            : pin.identity === identity
              ? anchor?.key
              : anchor && matchLiveReceiveRow(anchor, rows, "time")?.key;
          const index =
            key === last?.key
              ? samples.length - 1
              : samples.findIndex((sample) => sample.key === key);
          const candidate = samples[index];
          const sample =
            alignment &&
            anchor &&
            candidate &&
            anchor.event.hostId !== candidate.event.hostId &&
            !withinClockBudget(candidate.time - anchor.time, alignment.error)
              ? undefined
              : candidate;
          const time = (sample ?? last)?.event.time;
          const precision = time?.precision;
          const mark = sample && axis ? column(sample.time, axis) : undefined;
          return (
            <div
              key={identity}
              role="group"
              aria-label={label}
              className="grid min-w-0 gap-2 rounded-md border p-3 tabular-nums [overflow-wrap:anywhere]"
            >
              <div className="flex flex-wrap justify-between gap-1">
                <strong>{label}</strong>
                {source && (
                  <span className="font-mono text-muted-foreground">
                    {source.hostId}/{source.instanceEpoch} · {source.sessionId}/
                    {source.sessionEpoch}
                  </span>
                )}
              </div>
              {trimmed && <span>{t("liveCompare.trimmed")}</span>}
              {rows.some((row) => row.kind === "gap") && (
                <span>{t("liveCompare.gap")}</span>
              )}
              {rows.some((row) => row.kind === "configuration") && (
                <span>{t("liveCompare.configuration")}</span>
              )}
              {time && precision && axis && plot ? (
                <>
                  <div className="flex flex-wrap justify-between gap-1 text-muted-foreground">
                    <span>
                      {independent && t("timeline.separate") + " · "}
                      {time.clockId} ·{" "}
                      {calibrated
                        ? t("timeline.adjusted")
                        : precision.syncMethod}
                    </span>
                    <span>
                      {!calibrated &&
                        t("timeline.offset", {
                          estimate:
                            precision.offsetEstimateNs === undefined
                              ? t("timeline.unknown")
                              : precision.offsetEstimateNs + " ns",
                          error:
                            precision.offsetErrorNs === undefined
                              ? t("timeline.unknown")
                              : precision.offsetErrorNs + " ns",
                        })}
                    </span>
                  </div>
                  <svg
                    className="h-7 w-full rounded-sm bg-muted"
                    viewBox="0 0 256 20"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <path d={plot.active} className="stroke-primary/60" />
                    <path
                      d={plot.boundaries}
                      className="stroke-destructive"
                      strokeWidth={2}
                    />
                    {mark !== undefined && (
                      <path
                        d={"M" + (mark + 0.5) + " 0v20"}
                        className="stroke-foreground"
                        strokeWidth={2}
                      />
                    )}
                  </svg>
                  <div className="flex flex-wrap justify-between gap-1 font-mono">
                    <span>{String(axis.start)} ns</span>
                    <span>+{String(axis.end - axis.start)} ns</span>
                  </div>
                  <Slider
                    aria-label={t("timeline.cursor")}
                    aria-valuetext={
                      sample
                        ? t("liveCompare.event", {
                            value: sample.event.eventSeq,
                          })
                        : t("timeline.noMatch")
                    }
                    value={[index < 0 ? samples.length - 1 : index]}
                    min={0}
                    max={Math.max(1, samples.length - 1)}
                    disabled={samples.length < 2}
                    onValueChange={([value]) => {
                      const next =
                        value === undefined ? undefined : samples[value];
                      if (next) setPin({ identity, key: next.key });
                    }}
                  />
                  {sample ? (
                    <div className="flex flex-wrap justify-between gap-1 font-mono">
                      <span>
                        {t("liveCompare.event", {
                          value: sample.event.eventSeq,
                        })}{" "}
                        ·{" "}
                        {t("liveCompare.detail", {
                          start: String(sample.start),
                          end: String(sample.end),
                        })}
                      </span>
                      <span>
                        {sample.event.time.sourceMonoNs} ns{" "}
                        {anchor &&
                          " · Δ " + String(sample.time - anchor.time) + " ns"}
                      </span>
                    </div>
                  ) : (
                    <span>{t("timeline.noMatch")}</span>
                  )}
                </>
              ) : (
                <span>
                  {t(
                    unavailable
                      ? "liveCompare.unavailable"
                      : "liveCompare.empty",
                  )}
                </span>
              )}
            </div>
          );
        },
      )}
    </section>
  );
}
