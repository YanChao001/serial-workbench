import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { Slider } from "@/components/ui/slider";
import { useTimelineClock } from "./use-timeline-clock";
import { withinClockBudget, validityMs } from "./timeline-clock";
import { useI18n } from "@/providers/i18n";
import { matchLiveReceiveRow } from "./live-session-comparison-model";
import {
  column,
  formatTimelineDuration,
  timelineTracks,
  type TimelineLane,
} from "./device-timeline-model";

type Cursor = { identity: string; key: string };

// RX 到达会改变当前记录和缺口操作。只保留按下时的记录键，整条轨道换代由外层 identity 撤销。
function PinButton({
  pin,
  target,
  onPin,
  ...props
}: Pick<
  ComponentProps<typeof Button>,
  "aria-pressed" | "className" | "variant" | "children"
> & {
  pin: Cursor | undefined;
  target: Cursor | undefined;
  onPin: (next: Cursor | undefined) => void;
}) {
  type Press = { pin: Cursor | undefined; target: Cursor | undefined };
  const pointer = useRef<Press | null>(null);
  const space = useRef<Press | null>(null);
  return (
    <Button
      {...props}
      size="sm"
      onPointerDown={(event) => {
        if (event.button === 0 && event.isPrimary)
          pointer.current = { pin, target };
      }}
      onPointerCancel={() => {
        pointer.current = null;
      }}
      onKeyDown={(event) => {
        if (event.key === " " && !event.repeat) space.current = { pin, target };
        if (event.key === "Enter") space.current = null;
      }}
      onBlur={() => {
        space.current = null;
      }}
      onClick={(event) => {
        const held = event.detail === 0 ? space : pointer;
        const press = held.current;
        held.current = null;
        // 期间已另行移动游标时，旧按压不得覆盖新选择。目标移出窗口沿用过期提示。
        if (!press) onPin(target);
        else if (press.pin === pin) onPin(press.target);
      }}
    />
  );
}

export function DeviceTimeline({
  lanes,
  followId,
  children,
}: {
  lanes: TimelineLane[];
  followId: string;
  children?: ReactNode;
}) {
  const { t } = useI18n();
  const [pin, setPin] = useState<Cursor>();
  const returnToFollow = useCallback(
    (element: HTMLElement | null) => {
      if (!element) return;
      return () => {
        const doc = element.ownerDocument;
        if (element.contains(doc.activeElement))
          doc.getElementById(followId)?.focus();
      };
    },
    [followId],
  );
  const [hidden, setHidden] = useState<string[]>([]);
  const visibleLanes = useMemo(
    () => lanes.filter((lane) => !hidden.includes(lane.identity)),
    [lanes, hidden],
  );
  // 最后一条本机轨道移除后，仍保留一条可见的工作台轨道。
  if (lanes.length && !visibleLanes.length)
    setHidden(hidden.filter((id) => id !== lanes[0]!.identity));
  if (pin && !visibleLanes.some((lane) => lane.identity === pin.identity))
    setPin(undefined);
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
          id={followId}
          aria-disabled={!pin && !tracks.some((track) => track.samples.length)}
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
            aria-disabled={status === "loading"}
            onClick={
              status === "loading" ? undefined : alignment ? clear : measure
            }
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
                ref={returnToFollow}
                title={label}
                size="sm"
                className="min-w-0 max-w-full"
                variant={visible ? "secondary" : "outline"}
                aria-pressed={visible}
                disabled={visible && tracks.length === 1}
                onClick={() => {
                  if (pin?.identity === identity) setPin(undefined);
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
        {children}
      </div>
      <p className="text-muted-foreground">
        {lanes.length ? t("timeline.help") : t("liveCompare.needSessions")}
      </p>
      {available &&
        (alignment || status === "failed" || status === "expired") && (
          <p role="status" className="text-muted-foreground">
            {alignment
              ? t("timeline.result", {
                  offset: formatTimelineDuration(alignment.offset),
                  error: formatTimelineDuration(alignment.error),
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
          gapStarts,
          waitingAfterGap,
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
          const pinned = Boolean(sample && pin?.identity === identity);
          const afterGap =
            gapStarts.find((position) => position > index) ?? gapStarts[0];
          const next = afterGap !== undefined ? samples[afterGap] : undefined;
          const atOnlyGap =
            pinned && gapStarts.length === 1 && index === afterGap;
          const time = (sample ?? last)?.event.time;
          const precision = time?.precision;
          const mark = sample && axis ? column(sample.time, axis) : undefined;
          return (
            <div
              key={identity}
              ref={returnToFollow}
              role="group"
              aria-label={label}
              data-pinned={pinned || undefined}
              className="grid min-w-0 gap-2 rounded-md border p-3 tabular-nums [overflow-wrap:anywhere] data-pinned:border-primary"
            >
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong className="min-w-0">{label}</strong>
                {last && (
                  <PinButton
                    variant={pinned ? "secondary" : "outline"}
                    aria-pressed={pinned}
                    pin={pin}
                    target={
                      pinned
                        ? undefined
                        : { identity, key: (sample ?? last).key }
                    }
                    onPin={setPin}
                  >
                    {t(
                      pinned
                        ? "timeline.pinned"
                        : sample
                          ? "timeline.pin"
                          : "timeline.pinLatest",
                    )}
                  </PinButton>
                )}
                {source && (
                  <span className="ms-auto min-w-0 font-mono text-muted-foreground">
                    {source.hostId}/{source.instanceEpoch} · {source.sessionId}/
                    {source.sessionEpoch}
                  </span>
                )}
              </div>
              {trimmed && <span>{t("liveCompare.trimmed")}</span>}
              {next && (
                <div className="flex flex-wrap items-center gap-x-2">
                  <span>{t("liveCompare.gap")}</span>
                  <PinButton
                    variant="outline"
                    className="h-auto max-w-full whitespace-normal"
                    pin={pin}
                    target={atOnlyGap ? undefined : { identity, key: next.key }}
                    onPin={setPin}
                  >
                    {t(
                      atOnlyGap
                        ? "timeline.unpinGap"
                        : gapStarts.length > 1
                          ? "timeline.nextGap"
                          : "timeline.afterGap",
                      { event: next.event.eventSeq },
                    )}
                  </PinButton>
                </div>
              )}
              {waitingAfterGap && (
                <span role="status">{t("timeline.waitAfterGap")}</span>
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
                        : precision.syncMethod === "none"
                          ? t("timeline.unsynced")
                          : precision.syncMethod}
                    </span>
                    <span>
                      {!calibrated &&
                        t("timeline.offset", {
                          estimate:
                            precision.offsetEstimateNs === undefined
                              ? t("timeline.unknown")
                              : formatTimelineDuration(
                                  BigInt(precision.offsetEstimateNs),
                                ),
                          error:
                            precision.offsetErrorNs === undefined
                              ? t("timeline.unknown")
                              : formatTimelineDuration(
                                  BigInt(precision.offsetErrorNs),
                                ),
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
                    <span>
                      +{formatTimelineDuration(axis.end - axis.start)}
                    </span>
                  </div>
                  <Slider
                    className={
                      sample ? undefined : "workbench-timeline-unmatched"
                    }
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
                          " · Δ " +
                            formatTimelineDuration(sample.time - anchor.time)}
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
