import { useId, useLayoutEffect, useRef, useState } from "react";
import { nativeErrorText } from "@/lib/native-error";
import { isTauri, saveTextExport } from "@/lib/tauri";
import { useToolAction } from "./transfer-capture-actions";
import { Input } from "@/components/ui/input";
import { SingleTokenInput } from "./single-token-input";
import { Button } from "@/components/ui/button";
import { OptionsSelect } from "@/components/options-select";
import {
  alignWaveform,
  emptyMarkers,
  sessionMarkers,
  matchingMarkers,
  type MarkerFilter,
  type MarkerSource,
} from "./uart-waveform-alignment";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/providers/i18n";
import type { MessageKey } from "@/i18n/zh-CN";
import {
  pickAlignment,
  type AlignmentWaveform,
  type AlignmentPreview,
} from "./uart-waveform-record";
import {
  WaveformInputError,
  type WaveformAccess,
  type WaveformClock,
  type WaveformEvent,
  type WaveformPage,
} from "./uart-waveform-model";

const points = ["A", "B", "C"] as const;
type MarkerPoint = (typeof points)[number];
const emptyTimes = { nsA: "", nsB: "", nsC: "" };
const markerDirections = [
  { value: "both", label: "RX + TX" },
  { value: "RX", label: "RX" },
  { value: "TX", label: "TX" },
] as const;

function markerOption(point: ReturnType<typeof sessionMarkers>[number]) {
  return {
    value: point.seq,
    label: `${point.direction} #${point.seq} · ${point.preview} · ${point.ns} ns`,
  };
}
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
  return Number(((BigInt(tick) - first) * 1_000_000n) / span) / 10_000;
}

function isAnomaly(event: WaveformEvent) {
  return event.kind !== "frame" || event.errors.length > 0;
}

function eventColor(event: WaveformEvent) {
  if (event.kind === "break") return "bg-destructive";
  if (isAnomaly(event)) return "bg-muted-foreground";
  return "bg-primary";
}

const zoomOptions = ["1", "2", "4", "8", "16"].map((value) => ({
  value,
  label: value + "×",
}));

function tickDuration({ tickFs, tickDivisor }: WaveformClock) {
  const tick = BigInt(tickFs);
  const divisor = BigInt(tickDivisor);
  for (const [unit, fs] of [
    ["ms", 1_000_000_000_000n],
    ["µs", 1_000_000_000n],
    ["ns", 1_000_000n],
    ["ps", 1_000n],
    ["fs", 1n],
  ] as const) {
    const scale = divisor * fs;
    if (tick % scale === 0n) return `${tick / scale} ${unit}`;
  }
  return `${tick} / ${divisor} fs`;
}

function Timeline({
  label,
  first,
  span,
  cursor,
  lanes,
  clock,
}: {
  label: string;
  first: bigint;
  span: bigint;
  cursor?: bigint;
  lanes: { direction: string; lane: WaveformPage["rx"] }[];
  clock: WaveformClock;
}) {
  const { t } = useI18n();
  const viewport = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState("1");
  const zoom = Number(scale);
  const anchor = useRef(0);
  const [bounds, setBounds] = useState([first, first + span]);
  const marker =
    cursor === undefined ? undefined : position(String(cursor), first, span);
  useLayoutEffect(() => {
    const view = viewport.current;
    if (!view) return;
    function sync() {
      if (!view?.scrollWidth) return;
      const left = Math.max(
        0,
        Math.min(
          Math.round(view.scrollLeft),
          view.scrollWidth - view.clientWidth,
        ),
      );
      const tick = (x: number) =>
        first + (span * BigInt(x)) / BigInt(view.scrollWidth);
      const start = tick(left);
      const end = tick(left + view.clientWidth);
      setBounds((previous) =>
        previous[0] === start && previous[1] === end ? previous : [start, end],
      );
      anchor.current = (left + view.clientWidth / 2) / view.scrollWidth;
    }
    function center() {
      if (!view) return;
      const middle = marker === undefined ? anchor.current : marker / 100;
      view.scrollLeft = middle * view.scrollWidth - view.clientWidth / 2;
      sync();
    }
    center();
    if (zoom === 1) return;
    const observer = new ResizeObserver(center);
    observer.observe(view);
    view.addEventListener("scroll", sync);
    return () => {
      observer.disconnect();
      view.removeEventListener("scroll", sync);
    };
  }, [marker, zoom, first, span]);
  const visible = lanes.filter(({ lane }) => lane);
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h3 id={label} className="text-sm font-semibold">
          {t("workbench.uart.timeline")}
        </h3>
        <div className="w-20">
          <OptionsSelect
            label={t("workbench.uart.zoom")}
            value={scale}
            options={zoomOptions}
            onValueChange={setScale}
          />
        </div>
        <p className="ml-auto break-all font-mono text-xs text-muted-foreground">
          {t("workbench.uart.clock", { duration: tickDuration(clock) })}
        </p>
      </div>
      <div className="grid grid-cols-[2rem_minmax(0,1fr)] rounded-md border p-2 font-mono text-xs">
        <div
          id={label + "-ticks"}
          className="col-start-2 flex flex-wrap justify-between gap-x-2 break-all text-muted-foreground"
        >
          <span>{String(bounds[0])}</span>
          <span>{String(bounds[1])}</span>
        </div>
        <div aria-hidden="true" className="space-y-1">
          {visible.map(({ direction }) => (
            <div key={direction} className="flex h-5 items-center">
              {direction}
            </div>
          ))}
        </div>
        <div
          ref={viewport}
          role="group"
          aria-label={t("workbench.uart.pan")}
          aria-describedby={label + "-ticks"}
          tabIndex={zoom > 1 ? 0 : undefined}
          className="overflow-x-auto rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          <div
            className="space-y-1"
            style={{ width: zoom * 100 + "%" }}
            aria-hidden="true"
          >
            {visible.map(({ direction, lane }) => (
              <div
                key={direction}
                className="relative h-5 overflow-hidden rounded-sm bg-muted"
              >
                {lane?.events.map((event) => {
                  const left = position(event.startTick, first, span);
                  const right = position(event.endTick, first, span);
                  return (
                    <div
                      key={event.startTick}
                      className={`absolute top-1 h-3 min-w-px rounded-sm ${eventColor(event)}`}
                      style={{ left: left + "%", width: right - left + "%" }}
                    />
                  );
                })}
                {marker !== undefined && (
                  <span
                    className="absolute inset-y-0 w-0.5 bg-foreground ring-1 ring-background"
                    style={{ left: `min(${marker}%, 100% - 2px)` }}
                  />
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function AlignmentImport({
  access,
  waveform,
  clock,
  markerSource,
  onApply,
}: {
  access: WaveformAccess;
  waveform: AlignmentWaveform;
  clock: WaveformClock;
  markerSource?: MarkerSource;
  onApply: (preview: AlignmentPreview) => void;
}) {
  const { t } = useI18n();
  const button = useRef<HTMLButtonElement>(null);
  const [preview, setPreview] = useState<AlignmentPreview>();
  const action = useToolAction((error) =>
    error instanceof WaveformInputError
      ? t(error.key)
      : nativeErrorText(error, t),
  );
  function choose() {
    void action.run(async (signal) => {
      setPreview(undefined);
      const next = await pickAlignment(
        access,
        waveform,
        clock,
        signal,
        markerSource,
      );
      if (next && !signal.aborted) setPreview(next);
    });
  }
  function close() {
    setPreview(undefined);
    button.current?.focus();
  }
  return (
    <>
      <Button
        ref={button}
        type="button"
        size="sm"
        variant="outline"
        aria-disabled={action.busy}
        aria-busy={action.busy}
        onClick={choose}
      >
        {t("workbench.uart.importAlignment")}
      </Button>
      {action.error && (
        <p role="alert" className="break-all text-xs text-destructive">
          {action.error}
        </p>
      )}
      {preview && !action.busy && !action.error && (
        <div className="min-w-0 basis-full space-y-2 rounded-md border p-2">
          <div role="status" className="space-y-1 text-xs wrap-anywhere">
            <p>
              {t("workbench.uart.alignmentPreview", {
                clock: preview.markers.clockId,
              })}
            </p>
            {points.map((key) => {
              const tick = preview.markers[`tick${key}`];
              return (
                tick && (
                  <p key={key} className="font-mono">
                    {key} · {tick} → {preview.markers[`ns${key}`]} ns
                  </p>
                )
              );
            })}
            {preview.mode !== "manual" && (
              <p>
                {t(
                  preview.mode === "session"
                    ? "workbench.uart.alignmentMatched"
                    : "workbench.uart.alignmentDetached",
                )}
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => {
                onApply(preview);
                close();
              }}
            >
              {t(
                preview.mode === "detached"
                  ? "workbench.uart.applyManual"
                  : "workbench.uart.applyAlignment",
              )}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={close}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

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
    <>
      <p id={hint} className="basis-full text-xs text-muted-foreground">
        {t(
          content
            ? "workbench.uart.exportScope"
            : "workbench.uart.completeCheck",
        )}
      </p>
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
        <span role="status" className="order-last text-xs">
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
    </>
  );
}

export function SnapshotButtons({
  source,
  disabled,
  clearLabel,
  onChange,
}: {
  source: MarkerSource;
  disabled?: boolean;
  clearLabel?: string;
  onChange: (points: ReturnType<typeof sessionMarkers> | undefined) => void;
}) {
  const { t } = useI18n();
  const first = useRef<HTMLButtonElement>(null);
  const [missing, setMissing] = useState(false);
  function capture(focus?: "match") {
    const points = sessionMarkers(source, focus);
    const unavailable = focus === "match" && !points.length;
    setMissing(unavailable);
    if (!unavailable) onChange(points);
  }
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        ref={first}
        disabled={disabled}
        onClick={() => capture()}
      >
        {t("workbench.uart.snapshot")}
      </Button>
      {source.readMatch && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={disabled}
          onClick={() => capture("match")}
        >
          {t("workbench.uart.matchSnapshot")}
        </Button>
      )}
      {clearLabel && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={disabled}
          onClick={() => {
            setMissing(false);
            onChange(undefined);
            first.current?.focus();
          }}
        >
          {clearLabel}
        </Button>
      )}
      {missing && (
        <p role="alert" className="w-full text-xs text-destructive">
          {t("workbench.uart.matchMissing")}
        </p>
      )}
    </>
  );
}

export function UartWaveformResult({
  snapshot,
  onSnapshot,
  access,
  markerSource,
  clock,
  page,
  waveform,
}: {
  access: WaveformAccess;
  markerSource?: MarkerSource;
  clock: WaveformClock;
  page: WaveformPage;
  waveform: AlignmentWaveform;
  snapshot?: ReturnType<typeof sessionMarkers>;
  onSnapshot: (points: ReturnType<typeof sessionMarkers> | undefined) => void;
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
  const [selected, setSelected] = useState(emptyTimes);
  const [lookup, setLookup] = useState("");
  const [filter, setFilter] = useState<MarkerFilter>("both");
  const [prefix, setPrefix] = useState("");
  function replaceSnapshot(next: typeof snapshot) {
    onSnapshot(next);
    setFilter("both");
    setPrefix("");
    setLookup("");
  }
  const eventOptions = snapshot?.map(markerOption);
  const matches = snapshot && matchingMarkers(snapshot, filter, prefix);
  const choices = matches?.map(markerOption) ?? [];
  function markerOptions(value: string) {
    // 筛选只用于寻找候选，保留先前选好的其他方向或不同前缀的锚点。
    const current = eventOptions?.find((item) => item.value === value);
    return current && !choices.some((item) => item.value === value)
      ? [{ ...current, disabled: true }, ...choices]
      : choices;
  }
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
    const field =
      snapshot && snapshot.length < 2
        ? tickField
        : snapshot && !choices.length
          ? "prefix"
          : timeField;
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
      <Timeline
        key={String(first)}
        label={label}
        lanes={lanes}
        first={first}
        span={span}
        clock={clock}
        cursor={onPage ? located : undefined}
      />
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
              multiline
              value={lookup}
              options={eventOptions}
              placeholder={t("workbench.uart.pickEvent")}
              onValueChange={setLookup}
            />
          ) : (
            <SingleTokenInput
              id={label + "lookup"}
              value={lookup}
              aria-invalid={(!!lookup && located === undefined) || undefined}
              aria-describedby={lookup ? label + "lookup-status" : undefined}
              inputMode="numeric"
              onValueChange={setLookup}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.preventDefault();
              }}
            />
          )}
          {lookup && (
            <p
              id={label + "lookup-status"}
              role="status"
              className="break-all font-mono text-xs"
            >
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
            <SnapshotButtons
              source={markerSource}
              clearLabel={snapshot && t("workbench.uart.manual")}
              onChange={(points) => {
                replaceSnapshot(points);
                setSelected(emptyTimes);
              }}
            />
          </div>
        )}
        {snapshot && (
          <p role="status" className="break-all text-xs">
            {snapshot.length < 2
              ? t("workbench.uart.noPair")
              : t("workbench.uart.frozen", {
                  clock: snapshot[0]!.clockId,
                  first: snapshot[0]!.seq,
                  last: snapshot.at(-1)!.seq,
                })}
          </p>
        )}
        {snapshot && snapshot.length >= 2 && (
          <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-end gap-x-2 gap-y-1">
            <div>
              <label htmlFor={label + "direction"}>
                {t("workbench.uart.markerDirection")}
              </label>
              <OptionsSelect<MarkerFilter>
                id={label + "direction"}
                value={filter}
                options={
                  snapshot.some((event) => event.matched)
                    ? [
                        ...markerDirections,
                        {
                          value: "matched",
                          label: t("workbench.uart.markerMatch"),
                        },
                      ]
                    : markerDirections
                }
                onValueChange={setFilter}
              />
            </div>
            <label className="min-w-0">
              {t("workbench.uart.markerPrefix")}
              <Input
                id={label + "prefix"}
                value={prefix}
                className="font-mono"
                spellCheck={false}
                autoComplete="off"
                placeholder="AA 55"
                aria-invalid={matches === null}
                aria-describedby={label + "matchCount"}
                onChange={(event) => setPrefix(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.preventDefault();
                }}
              />
            </label>
            <p
              role="status"
              id={label + "matchCount"}
              className="col-span-2 text-xs"
            >
              {matches === null ? (
                <span className="text-destructive">
                  {t("workbench.uart.invalidPrefix")}
                </span>
              ) : (
                t("workbench.uart.markerCount", {
                  count: String(choices.length),
                  total: String(snapshot.length),
                })
              )}
              {filter === "matched" && matches !== null && (
                <span className="block">
                  {t("workbench.uart.markerMatchHint")}
                </span>
              )}
            </p>
          </div>
        )}
        <div
          className={
            snapshot
              ? "grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-x-2 gap-y-1"
              : "grid grid-cols-2 gap-x-2 gap-y-1"
          }
        >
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
                    multiline
                    value={selected[field]}
                    disabled={snapshot.length < 2 || !choices.length}
                    placeholder={t("workbench.uart.pickEvent")}
                    options={markerOptions(selected[field])}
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
                <SingleTokenInput
                  id={label + field}
                  value={markers[field]}
                  inputMode={field === "clockId" ? "text" : "numeric"}
                  onFocus={() => {
                    // 用户也可以先填时间，再逐字输入首个时钟 ID。
                    enteringFirstClock.current =
                      field === "clockId" && !markers.clockId.trim();
                  }}
                  onValueChange={(value) => {
                    if (field === "clockId") {
                      setLookup("");
                      const previous = markers.clockId.trim();
                      const next = value.trim();
                      const appending =
                        enteringFirstClock.current && next.startsWith(previous);
                      if (previous && previous !== next && !appending) {
                        enteringFirstClock.current = false;
                        setMarkers({
                          ...markers,
                          ...emptyTimes,
                          clockId: value,
                        });
                        return;
                      }
                    }
                    if (
                      field === "tickA" ||
                      field === "tickB" ||
                      field === "tickC"
                    )
                      changeTick(field, value);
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
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {alignment && <AlignmentExport key={report} content={report} />}
          <AlignmentImport
            access={access}
            waveform={waveform}
            clock={clock}
            markerSource={markerSource}
            onApply={(preview) => {
              enteringFirstClock.current = false;
              const linked = preview.mode === "session";
              setMarkers(
                linked
                  ? { ...preview.markers, ...emptyTimes, clockId: "" }
                  : preview.markers,
              );
              replaceSnapshot(linked ? preview.snapshot : undefined);
              setSelected(linked ? preview.selected : emptyTimes);
            }}
          />
        </div>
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
