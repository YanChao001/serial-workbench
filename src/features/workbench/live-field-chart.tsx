import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { parseHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { HostConnection } from "@/lib/host-client";
import { nativeErrorCode } from "@/lib/native-error";
import { useI18n } from "@/providers/i18n";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import type { LiveFieldInput } from "./live-field-table";
import { verifyLiveFieldAnchor } from "./live-field-source";
import { isChartField } from "./field-chart-model";
import {
  liveChartChannelLimit,
  liveChartWindow,
  type LiveChartPreview,
  type LiveChartView,
} from "./live-field-chart-model";
import { readLiveChart } from "./live-field-chart-reader";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function LiveFieldChart({
  source,
  connection,
  definition,
  format,
}: {
  source: LiveFieldInput;
  connection: HostConnection;
  definition: string;
  format: FieldDefinitionFormat;
}) {
  const { t, language } = useI18n();
  const id = useId();
  const rawAnchor = source.anchor?.frame;
  const channels = useMemo(() => {
    if (!rawAnchor || !definition.trim()) return [];
    try {
      const { codec } = compileProtocolFieldDocument(definition, format);
      const bytes = parseHex(rawAnchor.hex);
      return bytes.length === codec.byteLength
        ? codec.decode(bytes).filter(isChartField)
        : [];
    } catch (error) {
      if (error instanceof ProtocolFieldError) return [];
      throw error;
    }
  }, [rawAnchor, definition, format]);
  const [fields, setFields] = useState(() =>
    channels.slice(0, 2).map(({ id }) => id),
  );
  const [running, setRunning] = useState(false);
  const [following, setFollowing] = useState(true);
  const [preview, setPreview] = useState<LiveChartPreview>();
  const [notice, setNotice] = useState<"boundary" | "source" | "error">();
  const owner = useRef<AbortController | null>(null);
  const pendingPaint = useRef<number>(0);
  const view = useRef<LiveChartView>({ version: 0 });
  const [viewChanges] = useState(() => new EventTarget());
  const number = useMemo(
    () => new Intl.NumberFormat(language, { maximumSignificantDigits: 8 }),
    [language],
  );

  useEffect(
    () => () => {
      owner.current?.abort();
      if (pendingPaint.current)
        window.cancelAnimationFrame(pendingPaint.current);
    },
    [connection],
  );

  const frame = preview?.sample;
  const latest = preview
    ? Math.max(preview.oldest, preview.total - liveChartWindow)
    : 0;
  const retained = preview ? preview.total - preview.oldest : 0;

  function show(start?: number, cursor?: number) {
    setFollowing(start === undefined);
    view.current = { start, cursor, version: view.current.version + 1 };
    viewChanges.dispatchEvent(new Event("change"));
  }

  function stop() {
    owner.current?.abort();
    owner.current = null;
    if (pendingPaint.current) window.cancelAnimationFrame(pendingPaint.current);
    pendingPaint.current = 0;
    setRunning(false);
    setPreview(undefined);
    setNotice(undefined);
  }

  async function start() {
    if (owner.current || !rawAnchor || !fields.length) return;
    const verified = verifyLiveFieldAnchor(
      source.items,
      source.target,
      rawAnchor,
    );
    if (!verified) {
      setNotice("source");
      return;
    }
    const controller = new AbortController();
    owner.current = controller;
    setNotice(undefined);
    setPreview(undefined);
    show();
    setRunning(true);

    const { signal } = controller;
    try {
      await readLiveChart(
        connection,
        source.target,
        rawAnchor.eventStart,
        {
          sourceKey: verified.source.key,
          configurationRevision: verified.source.revision,
          clockId: verified.source.clock,
          anchor: rawAnchor.byteStart,
          width: verified.width,
          fields,
          definition,
          format,
        },
        signal,
        () => view.current,
        viewChanges,
        (next, version) => {
          if (pendingPaint.current)
            window.cancelAnimationFrame(pendingPaint.current);
          pendingPaint.current = window.requestAnimationFrame(() => {
            pendingPaint.current = 0;
            if (!signal.aborted && view.current.version === version)
              setPreview(next);
          });
        },
      );
      if (!signal.aborted) setNotice("boundary");
    } catch (error) {
      if (!signal.aborted) {
        const code = nativeErrorCode(error);
        if (code === "PERMISSION_DENIED" || code === "EPOCH_MISMATCH") {
          if (pendingPaint.current)
            window.cancelAnimationFrame(pendingPaint.current);
          pendingPaint.current = 0;
          setPreview(undefined);
        }
        setNotice(code === "CURSOR_EXPIRED" ? "source" : "error");
      }
    } finally {
      if (owner.current === controller) {
        owner.current = null;
        setRunning(false);
      }
    }
  }

  if (!channels.length) return null;

  return (
    <details
      className="rounded-md border p-3"
      onToggle={(event) => {
        if (!event.currentTarget.open) stop();
      }}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {t("workbench.fieldChart.liveTitle")}
      </summary>
      <fieldset className="mt-3 min-w-0" disabled={running}>
        <legend className="sr-only">
          {t("workbench.fieldChart.liveChannels")}
        </legend>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {channels.map((channel) => (
            <label
              key={channel.id}
              className="flex min-w-0 items-center gap-1.5 text-sm"
            >
              <Checkbox
                checked={fields.includes(channel.id)}
                disabled={
                  fields.length >= liveChartChannelLimit &&
                  !fields.includes(channel.id)
                }
                onCheckedChange={(checked) => {
                  setFields((current) =>
                    checked === true
                      ? [...current, channel.id]
                      : current.filter((field) => field !== channel.id),
                  );
                }}
              />
              <span className="break-all">
                {channel.id}
                {channel.unit ? ` (${channel.unit})` : ""}
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!running && !fields.length}
          onClick={() => (running ? stop() : void start())}
        >
          {t(
            running
              ? "workbench.fieldChart.liveStop"
              : "workbench.fieldChart.liveStart",
          )}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!running || !frame}
          onClick={() =>
            following ? show(preview?.start, frame?.index) : show()
          }
        >
          {t(
            following
              ? "workbench.fieldChart.livePause"
              : "workbench.fieldChart.liveResume",
          )}
        </Button>
        <span
          role="status"
          className="min-h-5 text-sm text-muted-foreground tabular-nums"
        >
          {notice
            ? t(`workbench.fieldChart.liveNotice.${notice}`)
            : preview && retained
              ? t("workbench.fieldChart.liveCount", {
                  retained: number.format(retained),
                  total: number.format(preview.total),
                })
              : running
                ? t("workbench.fieldChart.liveWaiting")
                : null}
        </span>
      </div>
      {preview && frame && (
        <div className="mt-3 grid gap-2 text-sm">
          <div className="flex flex-wrap items-center gap-1">
            <WorkbenchIconButton
              label={t("workbench.fieldChart.rangePrevious")}
              disabled={!running || preview.start <= preview.oldest}
              onClick={() =>
                show(Math.max(preview.oldest, preview.start - liveChartWindow))
              }
            >
              <ChevronLeft aria-hidden="true" />
            </WorkbenchIconButton>
            <WorkbenchIconButton
              label={t("workbench.fieldChart.rangeNext")}
              disabled={!running || preview.start === latest}
              onClick={() =>
                show(Math.min(latest, preview.start + liveChartWindow))
              }
            >
              <ChevronRight aria-hidden="true" />
            </WorkbenchIconButton>
            <label className="ml-1 flex items-center gap-2">
              {t("workbench.fieldChart.liveWindowStart")}
              <Input
                className="w-30 tabular-nums"
                type="number"
                min={preview.oldest + 1}
                max={latest + 1}
                value={preview.start + 1}
                disabled={!running || following}
                onChange={(event) => {
                  const start = event.currentTarget.valueAsNumber - 1;
                  if (
                    Number.isInteger(start) &&
                    start >= preview.oldest &&
                    start <= latest
                  )
                    show(start);
                }}
              />
            </label>
            <span className="ml-auto tabular-nums">
              {number.format(preview.start + 1)}–{number.format(preview.end)}
            </span>
          </div>
          <div className="grid min-w-0 gap-2 @[540px]:grid-cols-2">
            {preview.traces.map((trace, index) => {
              const cursorX =
                16 +
                ((frame.index - preview.start) * 608) /
                  Math.max(preview.end - preview.start - 1, 1);
              const value = frame.values[index]!;
              const unit = channels.find(
                (channel) => channel.id === trace.id,
              )?.unit;
              return (
                <figure key={trace.id} className="grid min-w-0 gap-1">
                  <figcaption className="flex flex-wrap justify-between gap-x-2 tabular-nums">
                    <span>
                      {trace.id}
                      {unit ? ` (${unit})` : ""}
                    </span>
                    <span>
                      {Number.isFinite(value) ? number.format(value) : "—"}
                    </span>
                  </figcaption>
                  <svg
                    role="img"
                    aria-label={t("workbench.fieldChart.livePlot", {
                      field: trace.id,
                    })}
                    viewBox="0 0 640 96"
                    data-surface="artwork"
                    className="h-24 w-full rounded border text-primary"
                    preserveAspectRatio="none"
                  >
                    <line
                      x1={cursorX}
                      x2={cursorX}
                      y1="4"
                      y2="92"
                      stroke="currentColor"
                      strokeDasharray="4 4"
                      opacity="0.65"
                    />
                    <path
                      d={trace.path}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  </svg>
                  {trace.minimum !== undefined &&
                    trace.maximum !== undefined && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {number.format(trace.minimum)}–
                        {number.format(trace.maximum)}
                      </span>
                    )}
                </figure>
              );
            })}
          </div>
          <label className="grid gap-1" htmlFor={id + "-cursor"}>
            {t("workbench.fieldChart.cursor")}
            <input
              id={id + "-cursor"}
              type="range"
              min={preview.start}
              max={preview.end - 1}
              value={frame.index}
              disabled={!running}
              aria-valuetext={t("workbench.fieldChart.frame", {
                value: frame.index + 1,
              })}
              onChange={(event) =>
                show(preview.start, event.currentTarget.valueAsNumber)
              }
            />
          </label>
          <span className="break-words text-muted-foreground tabular-nums">
            {t("workbench.fieldChart.liveOrigin", {
              first: frame.eventStart,
              after: frame.eventEnd,
              start: frame.byteStart,
              end: frame.byteEnd,
            })}
          </span>
        </div>
      )}
    </details>
  );
}
