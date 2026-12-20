import { useId, useRef, useState } from "react";
import { nativeErrorText } from "@/lib/native-error";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useToolAction } from "./transfer-capture-actions";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { OptionsSelect } from "@/components/options-select";
import {
  alignWaveform,
  emptyMarkers,
  sessionMarkers,
  type MarkerSource,
} from "./uart-waveform-alignment";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/providers/i18n";
import type { MessageKey } from "@/i18n/zh-CN";
import type {
  WaveformClock,
  WaveformEvent,
  WaveformPage,
  WaveformInput,
} from "./uart-waveform-model";

const points = ["A", "B", "C"] as const;
type MarkerPoint = (typeof points)[number];
const emptyTimes = { nsA: "", nsB: "", nsC: "" };
const markerFields = [
  "clockId",
  "tickA",
  "nsA",
  "tickB",
  "nsB",
  "tickC",
  "nsC",
] as const;

const frameErrors: Record<string, MessageKey> = {
  parity: "workbench.uart.error.parity",
  framing: "workbench.uart.error.framing",
  unknown: "workbench.uart.error.unknown",
  truncated: "workbench.uart.error.truncated",
};

function position(tick: string, first: bigint, span: bigint) {
  return Number(((BigInt(tick) - first) * 10_000n) / span) / 100;
}

function isAnomaly(event: WaveformEvent) {
  return event.kind !== "frame" || event.errors.length > 0;
}

function eventColor(event: WaveformEvent) {
  if (event.kind === "break") return "bg-destructive";
  if (isAnomaly(event)) return "bg-muted-foreground";
  return "bg-primary";
}

type AlignmentWaveform = Pick<WaveformInput, "format" | "sha256"> &
  Omit<WaveformClock, "channels"> & {
    sampleRateHz?: string;
    rx?: string;
    tx?: string;
    uart: {
      baud: string;
      dataBits: number;
      parity: string;
      stopBits: string;
      inverted: boolean;
    };
  };

function AlignmentExport({ content }: { content?: string }) {
  const { t } = useI18n();
  const action = useToolAction((error) => nativeErrorText(error, t));
  const [saved, setSaved] = useState(false);
  const hint = useId();
  function save() {
    if (!content) return;
    void action.run(async (signal) => {
      setSaved(false);
      const path = await saveTextExport("uart-alignment.json", content);
      if (path && !signal.aborted) setSaved(true);
    });
  }
  return (
    <div className="space-y-1">
      <p id={hint} className="text-xs text-muted-foreground">
        {t(
          content
            ? "workbench.uart.exportScope"
            : "workbench.uart.completeCheck",
        )}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-describedby={hint}
          disabled={!content || action.busy}
          onClick={save}
        >
          {t("workbench.uart.exportAlignment")}
        </Button>
        {saved && (
          <span role="status" className="text-xs">
            {t(
              isTauri()
                ? "workbench.uart.alignmentSaved"
                : "workbench.uart.alignmentRequested",
            )}
          </span>
        )}
        {action.error && (
          <span role="alert" className="break-all text-xs text-destructive">
            {action.error}
          </span>
        )}
      </div>
    </div>
  );
}

export function UartWaveformResult({
  markerSource,
  clock,
  page,
  waveform,
}: {
  markerSource?: MarkerSource;
  clock: WaveformClock;
  page: WaveformPage;
  waveform: AlignmentWaveform;
}) {
  const { rx, tx, uart } = waveform;
  const dataBits = uart.dataBits;
  const parity = uart.parity !== "none";
  const { t } = useI18n();
  const label = useId();
  const [onlyAnomalies, setOnlyAnomalies] = useState(false);
  const alignmentPanel = useRef<HTMLDetailsElement>(null);
  const [markers, setMarkers] = useState({
    ...emptyMarkers,
    tickC: "",
    nsC: "",
  });
  const enteringFirstClock = useRef(false);
  const [snapshot, setSnapshot] = useState<ReturnType<typeof sessionMarkers>>();
  const [selected, setSelected] = useState(emptyTimes);
  const [lookup, setLookup] = useState("");
  const eventOptions = snapshot?.map((point) => ({
    value: point.seq,
    label: `${point.direction} #${point.seq} · ${point.ns} ns`,
  }));
  function time(field: keyof typeof emptyTimes) {
    return snapshot
      ? (snapshot.find((point) => point.seq === selected[field])?.ns ?? "")
      : markers[field];
  }
  const alignment = alignWaveform(clock, {
    ...markers,
    clockId: snapshot ? (snapshot[0]?.clockId ?? "") : markers.clockId,
    nsA: time("nsA"),
    nsB: time("nsB"),
  });
  const showCheck = !!alignment && (!snapshot || snapshot.length >= 3);
  const residual = showCheck
    ? alignment.check(markers.tickC, time("nsC"))
    : undefined;
  function alignmentReport() {
    if (!alignment) return;
    const hasCheck = showCheck && (markers.tickC || time("nsC"));
    if (hasCheck && typeof residual !== "string") return;
    function point(key: MarkerPoint) {
      const field = `ns${key}` as const;
      const event = snapshot?.find((item) => item.seq === selected[field]);
      return {
        tick: markers[`tick${key}`],
        sourceMonoNs: time(field),
        eventSeq: event?.seq,
        direction: event?.direction,
      };
    }
    const source = snapshot && markerSource;
    return JSON.stringify(
      {
        schemaVersion: 1,
        waveform,
        clockId: alignment.clockId,
        mode: source ? "session" : "manual",
        session: source
          ? {
              hostId: source.target.hostId,
              instanceEpoch: source.instanceEpoch,
              sessionId: source.target.sessionId,
              sessionEpoch: source.target.sessionEpoch,
            }
          : undefined,
        anchors: [point("A"), point("B")],
        durationDeltaNs: alignment.deltaNs,
        check: hasCheck
          ? {
              ...point("C"),
              estimatedNs: alignment.estimate(markers.tickC),
              residualNs: residual,
            }
          : undefined,
      },
      null,
      2,
    );
  }
  const report = alignmentReport();

  function changeTick(tickField: `tick${MarkerPoint}`, tick: string) {
    const timeField =
      tickField === "tickA" ? "nsA" : tickField === "tickB" ? "nsB" : "nsC";
    if (markers[tickField] !== tick) {
      // Both modes share the tick. A previous serial time must not silently
      // pair with the new edge when switching back to manual entry.
      setMarkers({ ...markers, [tickField]: tick, [timeField]: "" });
      setSelected({ ...selected, [timeField]: "" });
    }
    return timeField;
  }

  function pickMarker(point: MarkerPoint, tick: string) {
    const tickField = `tick${point}` as const;
    const timeField = changeTick(tickField, tick);
    const panel = alignmentPanel.current;
    if (!panel) return;
    panel.open = true;
    const field = snapshot && snapshot.length < 2 ? tickField : timeField;
    panel.ownerDocument.getElementById(label + field)?.focus();
  }

  function estimate(tick: string) {
    const ns = alignment?.estimate(tick);
    if (alignment && ns !== undefined)
      return (
        <span className="block break-all font-mono text-xs">
          {t("workbench.uart.estimate", { ns, clock: alignment.clockId })}
        </span>
      );
  }
  const lanes = [
    { direction: "RX", name: rx, lane: page.rx },
    { direction: "TX", name: tx, lane: page.tx },
  ];
  const events = [...(page.rx?.events ?? []), ...(page.tx?.events ?? [])];
  const rows = lanes.map(({ direction, name, lane }) => ({
    direction,
    name,
    events: onlyAnomalies ? lane?.events.filter(isAnomaly) : lane?.events,
  }));
  let first = events.length
    ? BigInt(events[0]!.startTick)
    : BigInt(clock.startTick);
  let last = events.length ? BigInt(events[0]!.endTick) : BigInt(clock.endTick);
  for (const event of events) {
    const start = BigInt(event.startTick);
    const end = BigInt(event.endTick);
    if (start < first) first = start;
    if (end > last) last = end;
  }
  const span = last - first;
  const located = alignment?.tickAt(
    snapshot
      ? (snapshot.find((point) => point.seq === lookup)?.ns ?? "")
      : lookup,
  );
  const onPage = located !== undefined && located >= first && located <= last;
  const containsTick = (event: WaveformEvent) =>
    located !== undefined &&
    BigInt(event.startTick) <= located &&
    located < BigInt(event.endTick);

  function eventName(event: WaveformEvent) {
    if (event.kind === "break") return "BREAK";
    if (event.kind === "glitch") return t("workbench.uart.glitch");
    if (event.byte === undefined) return t("workbench.uart.frame");
    return `0x${event.byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }

  function bitName(index: number) {
    if (!index) return t("workbench.uart.startBit");
    if (index <= dataBits)
      return t("workbench.uart.dataBit", { index: index - 1 });
    if (parity && index === dataBits + 1) return t("workbench.uart.parity");
    return t("workbench.uart.stopBit", {
      index: index - dataBits - Number(parity),
    });
  }

  return (
    <section aria-labelledby={label} className="space-y-3 border-t pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={label} className="text-sm font-semibold">
          {t("workbench.uart.timeline")}
        </h3>
        <p className="break-all font-mono text-xs text-muted-foreground">
          {t("workbench.uart.clock", {
            tick: clock.tickFs,
            divisor: clock.tickDivisor,
          })}
        </p>
      </div>
      <div className="space-y-1 rounded-md border p-2" aria-hidden="true">
        <div className="ml-8 flex flex-wrap justify-between gap-x-2 break-all font-mono text-xs text-muted-foreground">
          <span>{String(first)}</span>
          <span>{String(last)}</span>
        </div>
        {lanes.map(
          ({ direction, lane }) =>
            lane && (
              <div
                key={direction}
                className="grid grid-cols-[2rem_1fr] items-center"
              >
                <span className="font-mono text-xs">{direction}</span>
                <div className="relative h-5 overflow-hidden rounded-sm bg-muted">
                  {lane.events.map((event) => {
                    const left = position(event.startTick, first, span);
                    const right = position(event.endTick, first, span);
                    return (
                      <div
                        key={event.startTick}
                        className={`absolute top-1 h-3 min-w-px rounded-sm ${eventColor(event)}`}
                        style={{ left: `${left}%`, width: `${right - left}%` }}
                      />
                    );
                  })}
                  {onPage && (
                    <span
                      className="absolute inset-y-0 w-0.5 bg-foreground ring-1 ring-background"
                      style={{
                        left: `min(${position(String(located), first, span)}%, 100% - 2px)`,
                      }}
                    />
                  )}
                </div>
              </div>
            ),
        )}
      </div>
      {alignment && (
        <div className="grid min-w-0 gap-1 text-sm">
          <label htmlFor={label + "lookup"}>
            {t(
              eventOptions
                ? "workbench.uart.locateEvent"
                : "workbench.uart.locateTime",
            )}
          </label>
          {eventOptions ? (
            <OptionsSelect
              id={label + "lookup"}
              value={lookup}
              options={eventOptions}
              placeholder={t("workbench.uart.pickEvent")}
              onValueChange={setLookup}
            />
          ) : (
            <Input
              id={label + "lookup"}
              value={lookup}
              inputMode="numeric"
              onChange={(event) => setLookup(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          )}
          {lookup && (
            <p role="status" className="break-all font-mono text-xs">
              {located === undefined ? (
                t("workbench.uart.locateRange")
              ) : (
                <>
                  {t("workbench.uart.estimatedTick", {
                    tick: String(located),
                  })}
                  {lanes.map(({ direction, lane }) => {
                    if (!lane) return null;
                    const hit = lane.events.find(containsTick);
                    return (
                      <span className="block" key={direction}>
                        {direction} ·{" "}
                        {hit
                          ? `${eventName(hit)} · ${hit.startTick}–${hit.endTick}`
                          : t("workbench.uart.noEvent")}
                      </span>
                    );
                  })}
                </>
              )}
            </p>
          )}
        </div>
      )}
      <details ref={alignmentPanel} className="space-y-1.5 text-sm">
        <summary className="cursor-pointer">
          {t("workbench.uart.align")}
        </summary>
        <p className="text-xs text-muted-foreground">
          {t("workbench.uart.alignHelp")}
        </p>
        {markerSource && (
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setLookup("");
                setSnapshot(sessionMarkers(markerSource));
                setSelected(emptyTimes);
              }}
            >
              {t("workbench.uart.snapshot")}
            </Button>
            {snapshot && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSnapshot(undefined);
                  setLookup("");
                }}
              >
                {t("workbench.uart.manual")}
              </Button>
            )}
          </div>
        )}
        {snapshot && (
          <p role="status" className="break-all text-xs">
            {snapshot.length < 2
              ? t("workbench.uart.noPair")
              : t("workbench.uart.frozen", { clock: snapshot[0]!.clockId })}
          </p>
        )}
        <div className="grid grid-cols-2 gap-x-2 gap-y-1">
          {markerFields.map((field) => {
            if (snapshot && field === "clockId") return null;
            if (!showCheck && (field === "nsC" || field === "tickC"))
              return null;
            if (
              snapshot &&
              eventOptions &&
              (field === "nsA" || field === "nsB" || field === "nsC")
            )
              return (
                <div key={field} className="min-w-0">
                  <label htmlFor={label + field}>
                    {t(`workbench.uart.${field}`)}
                  </label>
                  <OptionsSelect
                    id={label + field}
                    value={selected[field]}
                    disabled={snapshot.length < 2}
                    placeholder={t("workbench.uart.pickEvent")}
                    options={eventOptions}
                    onValueChange={(seq) =>
                      setSelected({ ...selected, [field]: seq })
                    }
                  />
                </div>
              );
            return (
              <label
                key={field}
                className={field === "clockId" ? "col-span-2" : "min-w-0"}
              >
                {t(`workbench.uart.${field}`)}
                <Input
                  id={label + field}
                  value={markers[field]}
                  onFocus={() => {
                    // 用户也可以先填时间，再逐字输入首个时钟 ID。
                    enteringFirstClock.current =
                      field === "clockId" && !markers.clockId.trim();
                  }}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (field === "clockId") setLookup("");
                    if (
                      field === "tickA" ||
                      field === "tickB" ||
                      field === "tickC"
                    )
                      changeTick(field, value);
                    else if (
                      field === "clockId" &&
                      !enteringFirstClock.current &&
                      markers.clockId.trim() &&
                      markers.clockId.trim() !== value.trim()
                    )
                      setMarkers({ ...markers, ...emptyTimes, clockId: value });
                    else setMarkers({ ...markers, [field]: value });
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") event.preventDefault();
                  }}
                />
              </label>
            );
          })}
        </div>
        <p role="status" className="break-all text-xs">
          {alignment === null ? (
            <span className="text-destructive">
              {t("workbench.uart.invalidMarkers")}
            </span>
          ) : (
            alignment && t("workbench.uart.delta", { ns: alignment.deltaNs })
          )}
          {showCheck && (
            <span
              className={residual === null ? "block text-destructive" : "block"}
            >
              {residual === null
                ? t("workbench.uart.checkInvalid")
                : residual === undefined
                  ? t("workbench.uart.checkHint")
                  : t("workbench.uart.checkResult", { ns: residual })}
            </span>
          )}
        </p>
        {alignment && <AlignmentExport key={report} content={report} />}
      </details>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <label className="flex items-center gap-2">
          <Switch
            checked={onlyAnomalies}
            onCheckedChange={setOnlyAnomalies}
            aria-describedby={label + "-count"}
          />
          {t("workbench.uart.onlyAnomalies")}
        </label>
        <span
          aria-live="polite"
          id={label + "-count"}
          className="text-muted-foreground tabular-nums"
        >
          {t("workbench.uart.anomalyCount", {
            count: events.filter(isAnomaly).length,
            total: events.length,
          })}
        </span>
      </div>
      {rows.map(
        ({ direction, name, events: visible }) =>
          visible && (
            <section
              key={direction}
              className="min-w-0 space-y-1"
              aria-label={direction}
            >
              <h4 className="break-all text-sm font-medium">
                {name && name.toUpperCase() !== direction
                  ? `${direction} · ${name}`
                  : direction}
              </h4>
              {visible.length ? (
                <ul className="divide-y rounded-md border text-sm">
                  {visible.map((event) => (
                    <li
                      key={event.startTick}
                      aria-current={containsTick(event) || undefined}
                      className="min-w-0 px-2 py-1 aria-current:bg-accent"
                    >
                      <details>
                        <summary className="cursor-pointer wrap-anywhere focus-visible:outline-ring">
                          <span className="font-mono font-medium">
                            {eventName(event)}
                          </span>{" "}
                          <span className="font-mono text-xs text-muted-foreground">
                            {event.startTick}–{event.endTick}
                          </span>
                          {estimate(event.startTick)}
                          {event.kind === "frame" &&
                            event.errors.map((error) => (
                              <span
                                key={error}
                                className="block text-xs text-destructive"
                              >
                                {t(frameErrors[error]!)}
                              </span>
                            ))}
                        </summary>
                        {(event.kind !== "break" || event.startObserved) && (
                          <div className="flex flex-wrap gap-1 py-1">
                            {points.map((point) =>
                              point === "C" && !showCheck ? null : (
                                <Button
                                  key={point}
                                  type="button"
                                  variant="outline"
                                  size="xs"
                                  aria-label={t(
                                    "workbench.uart.pickTickLabel",
                                    {
                                      direction,
                                      tick: event.startTick,
                                      point,
                                    },
                                  )}
                                  onClick={() =>
                                    pickMarker(point, event.startTick)
                                  }
                                >
                                  {t("workbench.uart.pickTick", { point })}
                                </Button>
                              ),
                            )}
                          </div>
                        )}
                        {event.kind === "frame" && (
                          <>
                            {parity && !event.errors.length && (
                              <p className="py-1 text-xs">
                                {t("workbench.uart.parityValid")}
                              </p>
                            )}
                            <ol className="flex flex-wrap gap-1 py-1">
                              {event.bits.map((bit, index) => (
                                <li
                                  key={bit.tick}
                                  className="grid max-w-full gap-px rounded-sm bg-muted px-2 py-1 text-xs"
                                >
                                  {bitName(index)}
                                  <span className="break-all font-mono">
                                    {bit.level} @ {bit.tick}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </>
                        )}
                        {event.kind === "break" && (
                          <p className="py-1 text-xs">
                            {t(
                              event.startObserved && event.endObserved
                                ? "workbench.uart.breakObserved"
                                : "workbench.uart.breakClipped",
                            )}
                          </p>
                        )}
                        {event.kind === "glitch" && (
                          <p className="py-1 text-xs">
                            {t("workbench.uart.glitchDetail")}
                          </p>
                        )}
                      </details>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {t(
                    onlyAnomalies
                      ? "workbench.uart.noAnomalies"
                      : "workbench.uart.noEvents",
                  )}
                </p>
              )}
            </section>
          ),
      )}
    </section>
  );
}
