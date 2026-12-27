import { selectPlotFrame } from "@/lib/chart-selection";
import { ChartFrameCursor } from "./chart-frame-cursor";
import { useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { SessionSnapshot } from "@serial-workbench/contracts";
import { OptionsSelect } from "@/components/options-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useFormKeys } from "./use-form-keys";
import { SingleTokenInput } from "./single-token-input";
import { saveTextExport } from "@/lib/tauri";
import { parseU64 } from "@/lib/u64";
import { useI18n } from "@/providers/i18n";
import { FieldGapMarkers, FieldTraceCaption } from "./field-trace-caption";
import {
  chartGapPath,
  chartFrameX,
  fieldAxis,
  fieldChartNumbers,
} from "./field-chart-scale";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import type { FramingInspection } from "./framing-anomalies-model";
import type { FramingFrame } from "./framing-model";
import {
  chartValue,
  fieldChartSelection,
  fieldChartFrames,
  fieldChartSpans,
  isChartField,
  locateChartSelection,
  missingFrameSlotsBetween,
  type FieldChartFrame,
} from "./field-chart-model";
import type { ChartSourceSelection } from "./stream-chart-selection";
import { fieldChartCsv, type FieldChartMode } from "./field-chart-csv";
import { FieldChartMdf4 } from "./field-chart-mdf4-button";
import { FieldChartXyCapture } from "./field-chart-xy-capture";
import { FieldXyPlot } from "./field-xy-plot";
import { collectFieldTrace, sampleFieldTrace } from "./field-chart-trace";

const emptyEntries: readonly FieldChartFrame[] = [];
const statisticMetrics = [
  "minimum",
  "maximum",
  "average",
  "deviation",
  "p50",
  "p95",
  "p99",
] as const;
type Plot = {
  source: FramingInspection;
  definition: string;
  format: FieldDefinitionFormat;
  entries?: FieldChartFrame[];
  error?: string;
  selectionUnavailable?: boolean;
};

export function FieldChart({
  inspection,
  definition,
  format,
  frame,
  field,
  selectionLocked = false,
  replaySession,
  sourceSelection,
  onRevealSource,
  onSelect,
}: {
  inspection: FramingInspection;
  definition: string;
  format: FieldDefinitionFormat;
  frame?: FramingFrame;
  field?: string;
  selectionLocked?: boolean;
  replaySession?: Pick<SessionSnapshot, "sessionId" | "sessionEpoch">;
  sourceSelection?: ChartSourceSelection;
  onRevealSource?: (source: ChartSourceSelection) => void;
  onSelect: (entry: FieldChartFrame, field: string, unit?: string) => void;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const formKeys = useFormKeys();
  const [plot, setPlot] = useState<Plot>();
  const [compact, setCompact] = useState(false);
  const [mode, setMode] = useState<FieldChartMode>("trace");
  const [yField, setYField] = useState("");
  const [recent, setRecent] = useState(false);
  const [lookup, setLookup] = useState({ event: "", byte: "" });
  const [lookupMissed, setLookupMissed] = useState<{
    plot: Plot;
    field: string;
  }>();
  const badEvent = lookup.event !== "" && parseU64(lookup.event) === undefined;
  const badByte = lookup.byte !== "" && parseU64(lookup.byte) === undefined;
  const savingCsv = useRef(false);
  const [csvPending, setCsvPending] = useState(false);
  const [csvResult, setCsvResult] = useState<{
    plot: Plot;
    start: number;
    mode: FieldChartMode;
    primary: string;
    paired?: string;
    status: "saved" | "error";
  }>();
  const current =
    plot?.source === inspection &&
    plot.definition === definition &&
    plot.format === format
      ? plot
      : undefined;
  const entries = current?.entries ?? emptyEntries;
  const fields =
    entries.find((entry) => entry.readings)?.readings?.filter(isChartField) ??
    [];
  const channel = fields.find((reading) => reading.id === field) ?? fields[0];
  const yOptions = fields.filter((reading) => reading.id !== channel?.id);
  const yChannel =
    yOptions.find((reading) => reading.id === yField) ?? yOptions[0];
  const paired = mode !== "trace" ? yChannel : undefined;
  const selected = Math.max(
    0,
    entries.findIndex((entry) => entry.frame === frame),
  );
  const recentStart = Math.max(0, entries.length - 32);
  const showRecent = recent && selected >= recentStart;
  const start = showRecent ? recentStart : 0;
  const active = entries[selected];
  const chartMode = paired ? mode : "trace";
  const visibleCsvResult =
    csvResult?.plot === current &&
    csvResult?.start === start &&
    csvResult.mode === chartMode &&
    csvResult.primary === channel?.id &&
    csvResult.paired === paired?.id
      ? csvResult.status
      : undefined;

  async function handleSaveCsv() {
    if (!current || !channel || savingCsv.current) return;
    savingCsv.current = true;
    setCsvPending(true);
    setCsvResult(undefined);
    const scope = {
      plot: current,
      start,
      mode: chartMode,
      primary: channel.id,
      paired: paired?.id,
    };
    try {
      const content = fieldChartCsv({
        inspection,
        entries,
        start,
        mode: chartMode,
        primary: channel,
        paired,
      });
      const saved = await saveTextExport(
        "serial-workbench-field-chart.csv",
        content,
      );
      if (saved !== null) setCsvResult({ ...scope, status: "saved" });
    } catch {
      setCsvResult({ ...scope, status: "error" });
    } finally {
      savingCsv.current = false;
      setCsvPending(false);
    }
  }

  const traceField = paired ? undefined : channel?.id;
  const width = inspection.fixedFrameWidth;
  const { segments, statistics } = useMemo(
    () => collectFieldTrace(entries, start, traceField, width),
    [entries, start, traceField, width],
  );
  const minimum = statistics.metrics?.minimum ?? 0;
  const maximum = statistics.metrics?.maximum ?? 0;
  const scale = Math.max(Math.abs(minimum), Math.abs(maximum)) || 1;
  const end = entries.length;
  const markers = useMemo(
    () =>
      !paired && width && statistics.missingPositions > 0n
        ? chartGapPath(start, end, (i) =>
            i > start &&
            missingFrameSlotsBetween(entries[i - 1]!, entries[i]!, width)
              ? i - 0.5
              : undefined,
          )
        : "",
    [paired, width, statistics.missingPositions, start, end, entries],
  );
  const { x, y, traces, drawnCount } = useMemo(() => {
    const x = (index: number) => chartFrameX(index, start, end);
    const y = fieldAxis(minimum, maximum, 144, 16);
    const sampled = sampleFieldTrace(segments, compact ? 32 : 640, scale);
    let drawnCount = 0;
    const traces = sampled.map((segment) => {
      drawnCount += segment.length;
      const points = segment.map(({ index, value }) => ({
        index,
        x: x(index),
        y: y(value),
      }));
      return (
        <g key={points[0]!.index}>
          <polyline
            points={points.map(({ x, y }) => `${x},${y}`).join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          />
          {points.map(({ index, x, y }) => (
            <circle key={index} cx={x} cy={y} r="3" fill="currentColor" />
          ))}
        </g>
      );
    });
    return { x, y, traces, drawnCount };
  }, [compact, end, maximum, minimum, scale, segments, start]);
  const {
    count: number,
    reading,
    detail,
  } = useMemo(() => fieldChartNumbers(language), [language]);
  const percent = new Intl.NumberFormat(language, {
    style: "percent",
    maximumFractionDigits: 2,
  });
  const activeReading = active?.readings?.find(
    (reading) => reading.id === channel?.id,
  );
  const activeValue =
    active && channel ? chartValue(active, channel.id) : undefined;
  const displayedValue =
    activeValue === undefined
      ? t("workbench.fieldChart.gap")
      : `${activeReading!.value}${channel?.unit ? " " + channel.unit : ""}`;
  const spans =
    active && activeReading ? fieldChartSpans(active, activeReading) : [];
  const reveal =
    active && activeReading && onRevealSource
      ? fieldChartSelection(active, activeReading)
      : undefined;
  const yReading = active?.readings?.find(
    (reading) => reading.id === paired?.id,
  );
  const yValue = active && paired ? chartValue(active, paired.id) : undefined;
  const cursorValues = [
    t("workbench.fieldChart.frame", { value: selected + 1 }),
  ];
  if (paired) {
    cursorValues.push(
      t("workbench.fieldChart.xValue", { value: displayedValue }),
      t("workbench.fieldChart.yValue", {
        value:
          yValue === undefined
            ? t("workbench.fieldChart.gap")
            : `${yReading!.value}${paired.unit ? " " + paired.unit : ""}`,
      }),
    );
  } else cursorValues.push(displayedValue);
  if (activeReading?.calibration && activeReading.rawValue !== undefined) {
    cursorValues.push(
      t("workbench.fields.calibrationOrigin", {
        revision: activeReading.calibration.revision,
        raw: activeReading.rawValue,
      }),
    );
  }
  const yReveal =
    active && yReading && onRevealSource
      ? fieldChartSelection(active, yReading)
      : undefined;
  function select(index: number, channelId = channel?.id) {
    const entry = entries[index];
    if (entry && channelId && !selectionLocked)
      onSelect(
        entry,
        channelId,
        fields.find(({ id }) => id === channelId)?.unit,
      );
  }

  function build() {
    const snapshot = { source: inspection, definition, format };
    try {
      const { codec } = compileProtocolFieldDocument(definition, format);
      const nextEntries = fieldChartFrames(inspection, codec);
      const source =
        sourceSelection &&
        locateChartSelection(nextEntries, sourceSelection, field);
      setPlot({
        ...snapshot,
        entries: nextEntries,
        selectionUnavailable: Boolean(sourceSelection && !source),
      });
      const initial =
        source?.entry ??
        nextEntries.find((entry) => entry.frame === frame) ??
        nextEntries[0];
      const nextFields = nextEntries
        .find((entry) => entry.readings)
        ?.readings?.filter(isChartField);
      const channel =
        nextFields?.find(({ id }) => id === (source?.field ?? field)) ??
        nextFields?.[0];
      if (initial && channel && !selectionLocked)
        onSelect(initial, channel.id, channel.unit);
    } catch (reason) {
      if (!(reason instanceof ProtocolFieldError)) throw reason;
      setPlot({ ...snapshot, error: reason.path });
    }
  }

  function locateSource(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !channel || selectionLocked) return;
    const byte = parseU64(lookup.byte);
    const sequence = parseU64(lookup.event);
    if (byte === undefined || sequence === undefined) return;
    const index = entries.findIndex((entry) => {
      const reading = entry.readings?.find(({ id }) => id === channel.id);
      return (
        reading &&
        fieldChartSpans(entry, reading).some(
          (span) =>
            span.event === String(sequence) &&
            byte >= BigInt(span.start) &&
            byte < BigInt(span.end),
        )
      );
    });
    setLookupMissed(
      index < 0 ? { plot: current, field: channel.id } : undefined,
    );
    if (index >= 0) {
      if (index < recentStart) setRecent(false);
      select(index);
    }
  }

  return (
    <details className="rounded-md border px-3 py-2 text-sm">
      <summary className="cursor-pointer font-medium">
        {t("workbench.fieldChart.title")}
      </summary>
      <section
        aria-label={t("workbench.fieldChart.title")}
        className="mt-3 space-y-3"
      >
        <Button
          type="button"
          variant="outline"
          onClick={build}
          disabled={!definition.trim()}
        >
          {t("workbench.fieldChart.plot")}
        </Button>
        {current?.error ? (
          <p role="alert" className="text-destructive">
            {t("workbench.fields.invalidDefinition", { path: current.error })}
          </p>
        ) : null}
        {current?.selectionUnavailable ? (
          <p className="text-muted-foreground">
            {t("workbench.fieldChart.selectionOutsideFields")}
          </p>
        ) : null}
        {current?.entries && !channel ? (
          <p role="status">{t("workbench.fieldChart.noNumericField")}</p>
        ) : null}
        {channel && active ? (
          <>
            <div className="flex flex-wrap items-end gap-3">
              {yChannel ? (
                <div className="grid gap-1">
                  <label htmlFor={id + "-mode"}>
                    {t("workbench.fieldChart.mode")}
                  </label>
                  <OptionsSelect
                    id={id + "-mode"}
                    value={mode}
                    onValueChange={(value) => {
                      if (
                        value === "trace" ||
                        value === "xy" ||
                        value === "scatter"
                      )
                        setMode(value);
                    }}
                    options={[
                      {
                        value: "trace",
                        label: t("workbench.fieldChart.trace"),
                      },
                      { value: "xy", label: t("workbench.fieldChart.xy") },
                      {
                        value: "scatter",
                        label: t("workbench.fieldChart.scatter"),
                      },
                    ]}
                  />
                </div>
              ) : null}
              <div className="grid gap-1">
                <label htmlFor={id + "-channel"}>
                  {t(
                    paired
                      ? "workbench.fieldChart.xField"
                      : "workbench.fields.name",
                  )}
                </label>
                <OptionsSelect
                  id={id + "-channel"}
                  value={channel.id}
                  disabled={selectionLocked}
                  onValueChange={(value) => select(selected, value)}
                  options={fields.map((reading) => ({
                    value: reading.id,
                    label: reading.unit
                      ? `${reading.id} (${reading.unit})`
                      : reading.id,
                  }))}
                />
              </div>
              {paired ? (
                <div className="grid gap-1">
                  <label htmlFor={id + "-y-channel"}>
                    {t("workbench.fieldChart.yField")}
                  </label>
                  <OptionsSelect
                    id={id + "-y-channel"}
                    value={paired.id}
                    onValueChange={setYField}
                    options={yOptions.map((reading) => ({
                      value: reading.id,
                      label: reading.unit
                        ? `${reading.id} (${reading.unit})`
                        : reading.id,
                    }))}
                  />
                </div>
              ) : null}
              {recentStart > 0 && (
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={showRecent}
                    disabled={selectionLocked}
                    onCheckedChange={(value) => {
                      const enabled = value === true;
                      setRecent(enabled);
                      if (enabled && selected < recentStart)
                        select(recentStart);
                    }}
                  />
                  {t("workbench.fieldChart.recent")}
                </label>
              )}
              {!paired && statistics.validCount > 32 ? (
                <label className="flex items-center gap-2">
                  <Checkbox
                    checked={compact}
                    onCheckedChange={(value) => setCompact(value === true)}
                  />
                  {t("workbench.fieldChart.compact")}
                </label>
              ) : null}
            </div>
            {paired ? (
              <FieldXyPlot
                entries={entries}
                start={start}
                selected={selected}
                xField={channel.id}
                xUnit={channel.unit}
                yField={paired.id}
                yUnit={paired.unit}
                connect={mode === "xy"}
                onSelect={select}
              />
            ) : (
              <div className="grid min-w-0 gap-1">
                <FieldTraceCaption
                  id={id + "-caption"}
                  field={channel.id}
                  unit={channel.unit}
                  minimum={statistics.metrics?.minimum}
                  maximum={statistics.metrics?.maximum}
                  first={start + 1}
                  last={end}
                />
                {markers && (
                  <span className="sr-only" id={id + "-missing"}>
                    {t("workbench.fieldChart.statistics.missingPositions")} ·{" "}
                    {number.format(statistics.missingPositions)}
                  </span>
                )}
                <svg
                  aria-describedby={
                    markers
                      ? id + "-caption " + id + "-missing"
                      : id + "-caption"
                  }
                  role="img"
                  aria-label={t("workbench.fieldChart.plotLabel")}
                  viewBox="0 0 640 160"
                  data-surface="artwork"
                  className="w-full rounded border text-primary"
                  cursor={selectionLocked ? undefined : "crosshair"}
                  onClick={(event) =>
                    selectPlotFrame(event, start, end, select)
                  }
                >
                  <line
                    x1={x(selected)}
                    x2={x(selected)}
                    y1="4"
                    y2="156"
                    stroke="currentColor"
                    strokeDasharray="3 4"
                    opacity="0.65"
                  />
                  {traces}
                  <FieldGapMarkers path={markers} />
                  {activeValue !== undefined ? (
                    <circle
                      cx={x(selected)}
                      cy={y(activeValue)}
                      r="6"
                      fill="currentColor"
                    />
                  ) : null}
                </svg>
              </div>
            )}
            <ChartFrameCursor
              mode="field"
              min={start + 1}
              max={entries.length}
              value={selected + 1}
              readout={cursorValues.join(" · ")}
              locked={selectionLocked}
              onSelect={(position) => select(position - 1)}
            />
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="text-xs text-muted-foreground tabular-nums"
                id={id + "-export"}
              >
                {start + 1 === end
                  ? t("workbench.fieldChart.exportOne", {
                      frame: number.format(end),
                    })
                  : t("workbench.fieldChart.exportExtent", {
                      first: number.format(start + 1),
                      last: number.format(end),
                    })}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-describedby={id + "-export"}
                onClick={handleSaveCsv}
                disabled={csvPending}
              >
                {t("workbench.fieldChart.exportCsv")}
              </Button>
              <FieldChartMdf4
                scopeId={id + "-export"}
                inspection={inspection}
                entries={entries}
                start={start}
                primary={channel}
                paired={paired}
                replaySession={replaySession}
              />
            </div>
            <div aria-live="polite">
              {visibleCsvResult === "saved" ? (
                <p className="text-muted-foreground">
                  {t("workbench.fieldChart.csvSaved")}
                </p>
              ) : null}
            </div>
            {visibleCsvResult === "error" ? (
              <p role="alert" className="text-destructive">
                {t("workbench.fieldChart.csvFailed")}
              </p>
            ) : null}
            {!paired ? (
              <details>
                <summary className="cursor-pointer">
                  {t("workbench.fieldChart.statistics.title")}
                </summary>
                <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
                  {statisticMetrics.map((metric) => {
                    const value = statistics.metrics?.[metric];
                    return (
                      <div key={metric}>
                        <dt>
                          {t(`workbench.fieldChart.statistics.${metric}`)}
                        </dt>
                        <dd className="font-medium">
                          {value === undefined
                            ? "—"
                            : metric === "minimum" || metric === "maximum"
                              ? reading(value)
                              : detail(value)}
                        </dd>
                      </div>
                    );
                  })}
                  <div>
                    <dt>{t("workbench.fieldChart.statistics.valid")}</dt>
                    <dd className="font-medium">
                      {number.format(statistics.validCount)}
                    </dd>
                  </div>
                  {drawnCount < statistics.validCount && (
                    <div>
                      <dt>{t("workbench.fieldChart.statistics.drawn")}</dt>
                      <dd className="font-medium">
                        {number.format(drawnCount)} /{" "}
                        {number.format(statistics.validCount)}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt>{t("workbench.fieldChart.statistics.missing")}</dt>
                    <dd className="font-medium">
                      {statistics.missingCount.toLocaleString(language)}
                      {" / "}
                      {statistics.expectedCount.toLocaleString(language)}
                      {statistics.missingRate === undefined
                        ? ""
                        : ` (${percent.format(statistics.missingRate)})`}
                    </dd>
                  </div>
                  {(["unavailable", "missingPositions"] as const).map((key) =>
                    statistics[key] > 0n ? (
                      <div key={key}>
                        <dt>{t(`workbench.fieldChart.statistics.${key}`)}</dt>
                        <dd className="font-medium">
                          {number.format(statistics[key])}
                        </dd>
                      </div>
                    ) : null,
                  )}
                </dl>
                <p className="mt-1 text-muted-foreground">
                  {t(
                    width === undefined
                      ? "workbench.fieldChart.statistics.observedScope"
                      : "workbench.fieldChart.statistics.replayScope",
                  )}
                </p>
              </details>
            ) : null}
            {spans.length ? (
              <ul
                aria-label={t("workbench.fields.source")}
                className="space-y-1"
              >
                {spans.map((span) => (
                  <li
                    key={span.event}
                    className="wrap-anywhere rounded border p-2 text-xs"
                  >
                    {t("workbench.fieldChart.event", { event: span.event })}
                    {" · "}
                    {t("workbench.fields.byteRange", span)}
                    {inspection.recordOrdinals?.has(span.event) ? (
                      <>
                        {" · "}
                        {t("workbench.fieldChart.record", {
                          record: inspection.recordOrdinals.get(span.event)!,
                        })}
                      </>
                    ) : null}{" "}
                    <code className="ml-2 select-all">{span.hex}</code>
                  </li>
                ))}
              </ul>
            ) : null}
            {reveal ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onRevealSource?.(reveal)}
              >
                {t("workbench.fieldChart.showReceiveBytes")}
              </Button>
            ) : null}
            {yReveal ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => onRevealSource?.(yReveal)}
              >
                {t("workbench.fieldChart.showYBytes")}
              </Button>
            ) : null}
            <details>
              <summary className="cursor-pointer">
                {t("workbench.fieldChart.locateByByte")}
              </summary>
              <form
                {...formKeys}
                className="mt-2 flex flex-wrap items-end gap-2"
                onSubmit={locateSource}
              >
                <label className="grid gap-1">
                  {t("workbench.fieldChart.sourceEvent")}
                  <SingleTokenInput
                    value={lookup.event}
                    aria-invalid={badEvent}
                    aria-describedby={
                      badEvent ? id + "-lookup-error" : undefined
                    }
                    inputMode="numeric"
                    onValueChange={(nextText) => {
                      setLookup({
                        ...lookup,
                        event: nextText,
                      });
                      setLookupMissed(undefined);
                    }}
                  />
                </label>
                <label className="grid gap-1">
                  {t("workbench.fieldChart.sourceByte")}
                  <SingleTokenInput
                    value={lookup.byte}
                    aria-invalid={badByte}
                    aria-describedby={
                      badByte ? id + "-lookup-error" : undefined
                    }
                    inputMode="numeric"
                    onValueChange={(nextText) => {
                      setLookup({ ...lookup, byte: nextText });
                      setLookupMissed(undefined);
                    }}
                  />
                </label>
                <Button
                  type="submit"
                  variant="outline"
                  disabled={
                    selectionLocked ||
                    parseU64(lookup.event) === undefined ||
                    parseU64(lookup.byte) === undefined
                  }
                >
                  {t("workbench.fieldChart.locate")}
                </Button>
              </form>
              {(badEvent || badByte) && (
                <p
                  id={id + "-lookup-error"}
                  className="mt-1 text-destructive wrap-anywhere"
                >
                  {t("workbench.fieldChart.invalidOffset")}
                </p>
              )}
              {lookupMissed &&
              lookupMissed.plot === current &&
              lookupMissed.field === channel.id ? (
                <p role="status">
                  {t("workbench.fieldChart.sourceUnavailable")}
                </p>
              ) : null}
            </details>
            <FieldChartXyCapture
              inspection={inspection}
              entries={entries}
              start={start}
              field={channel}
              replaySession={replaySession}
            />
          </>
        ) : null}
      </section>
    </details>
  );
}
