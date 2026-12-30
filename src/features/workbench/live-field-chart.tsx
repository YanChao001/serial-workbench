import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { DashboardPage } from "@serial-workbench/contracts";
import { DashboardView } from "./dashboard-view";
import { ChevronLeft, ChevronRight, Pause } from "lucide-react";
import { LiveChartCursor } from "./live-chart-cursor";
import { guardActionEnter } from "@/commands/guard-action-enter";
import { GuardedActionButton } from "./guarded-action-button";
import { isImeKey } from "@/commands/shortcuts";
import { selectPlotFrame } from "@/lib/chart-selection";
import { notifyMessage } from "@/lib/notifications";
import { parseHex } from "@serial-workbench/host-client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Slider } from "@/components/ui/slider";
import { ChartFrameJump, ChartWindowInput } from "./chart-window-input";
import type { HostConnection } from "@/lib/host-client";
import { nativeErrorCode } from "@/lib/native-error";
import { getPlatform } from "@/lib/platform";
import { isTauri } from "@/lib/tauri";
import { useSessionAnnouncement } from "./use-session-announcement";
import { useI18n } from "@/providers/i18n";
import { fieldChartNumbers, fieldAxis, chartFrameX } from "./field-chart-scale";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import type { LiveFieldInput } from "./live-field-table";
import {
  selectRetainedLiveFrame,
  verifyLiveFieldAnchor,
  type LiveFrameSource,
} from "./live-field-source";
import { isChartField } from "./field-chart-model";
import {
  liveChartChannelLimit,
  liveChartWindow,
  type LiveChartPreview,
  type LiveChartView,
} from "./live-field-chart-model";
import { useLiveFieldAlarm } from "./live-field-alarm";
import { readLiveChart } from "./live-field-chart-reader";
import type { ChartSourceReveal } from "./stream-chart-selection";
import { WorkbenchIconButton } from "./workbench-icon-button";

export function LiveFieldChart({
  source,
  connection,
  definition,
  initialFields,
  pages,
  format,
  onRevealSource,
}: {
  source: LiveFieldInput;
  connection: HostConnection;
  definition: string;
  initialFields?: string[];
  pages?: readonly DashboardPage[];
  format: FieldDefinitionFormat;
  onRevealSource?: ChartSourceReveal;
}) {
  const { t, language } = useI18n();
  const live = useSessionAnnouncement();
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
  const [fields, setFields] = useState(
    () => initialFields ?? channels.slice(0, 2).map(({ id }) => id),
  );
  const [running, setRunning] = useState(false);
  const alarm = useLiveFieldAlarm(fields, running, channels, live);
  const [following, setFollowing] = useState(true);
  const [snapshot, setSnapshot] = useState<{
    preview: LiveChartPreview;
    version: number;
    source: LiveFrameSource;
    windowExpired: boolean;
  }>();
  const [notice, setNotice] = useState<
    "boundary" | "source" | "error" | "changed"
  >();
  const owner = useRef<{
    controller: AbortController;
    ended: boolean;
    oldest: number;
  } | null>(null);
  const slider = useRef<HTMLSpanElement>(null);
  const thumb = () =>
    slider.current?.querySelector<HTMLElement>('[role="slider"]');
  const backgroundThumb = useRef<HTMLElement | null>(null);
  const restoringThumb = useRef(false);
  useEffect(() => {
    if (!running || !isTauri() || getPlatform() !== "linux") return;
    const node = thumb();
    if (live === "off") {
      backgroundThumb.current =
        document.activeElement === node ? (node ?? null) : null;
      return;
    }
    // WebKitGTK 切回窗口时可能只恢复窗口焦点，Orca 仍未跟随留在原处的滑块。
    const previous = backgroundThumb.current;
    backgroundThumb.current = null;
    if (!previous || previous !== node) return;
    const frame = requestAnimationFrame(() => {
      if (!document.hasFocus() || document.activeElement !== previous) return;
      restoringThumb.current = true;
      try {
        previous.blur();
        if (document.activeElement === document.body)
          previous.focus({ preventScroll: true });
      } finally {
        restoringThumb.current = false;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [live, running]);
  const revealButton = useRef<HTMLButtonElement>(null);
  const selectionVersion = useRef(0);
  const expired = useRef<HTMLSpanElement>(null);
  const focusFrom = useRef<HTMLElement | null>(null);
  const view = useRef<LiveChartView>({ version: 0 });
  const [viewChanges] = useState(() => new EventTarget());
  const { count: number, reading } = useMemo(
    () => fieldChartNumbers(language),
    [language],
  );

  useEffect(
    () => () => {
      owner.current?.controller.abort();
    },
    [connection],
  );

  const preview = snapshot?.preview;
  const frame = preview?.sample;
  const latest = preview
    ? Math.max(preview.oldest, preview.total - liveChartWindow)
    : 0;
  const retained = preview ? preview.total - preview.oldest : 0;

  function unitFor(field: string) {
    return channels.find((channel) => channel.id === field)?.unit;
  }

  function cursorText() {
    if (!preview || !frame) return;
    const label = t("workbench.fieldChart.frame", { value: frame.index + 1 });
    const values = preview.traces.map((trace, index) => {
      const value = frame.values[index]!;
      if (!Number.isFinite(value))
        return `${trace.id} ${t("workbench.metricUnavailable")}`;
      const unit = unitFor(trace.id);
      return `${trace.id} ${reading(value)}${unit ? " " + unit : ""}`;
    });
    return [label, ...values].join(" · ");
  }

  function requestView(start?: number, cursor?: number, trigger?: HTMLElement) {
    focusFrom.current = trigger ?? null;
    view.current = { start, cursor, version: view.current.version + 1 };
    viewChanges.dispatchEvent(new Event("change"));
  }

  function show(start?: number, cursor?: number, trigger?: HTMLElement) {
    setFollowing(start === undefined);
    requestView(start, cursor, trigger);
    selectionVersion.current = view.current.version;
  }

  function jumpToFrame(index: number, trigger?: HTMLElement) {
    if (!preview || index < preview.oldest || index >= preview.total) return;
    show(
      Math.max(
        preview.oldest,
        Math.min(latest, index - Math.floor(liveChartWindow / 2)),
      ),
      index,
      trigger,
    );
  }

  function holdCursor() {
    // 从任一方向进入游标或原字节按钮时，临时固定同一帧。
    if (preview && frame && (view.current.cursor ?? -1) < preview.oldest)
      requestView(preview.start, frame.index);
  }

  function leaveCursor(next: EventTarget | null) {
    // 切换应用时 relatedTarget 为空，但文档内焦点仍可能留在游标或原字节按钮上。
    const target = next ?? document.activeElement;
    if (
      restoringThumb.current ||
      (target && (target === thumb() || target === revealButton.current))
    )
      return;
    if (following && view.current.cursor !== undefined) requestView();
  }

  function stop(reason: "manual" | "collapse") {
    focusFrom.current = null;
    const run = owner.current;
    if (
      reason === "manual" &&
      run &&
      !run.ended &&
      !run.controller.signal.aborted
    )
      alarm.retainOnStop();
    else alarm.clear();
    if (run) {
      run.ended = true;
      run.controller.abort();
    }
    owner.current = null;
    setRunning(false);
    setSnapshot(undefined);
    setNotice(undefined);
  }

  function revealFrame() {
    const active = owner.current;
    if (
      !snapshot ||
      !frame ||
      !active ||
      active.controller.signal.aborted ||
      !onRevealSource
    )
      return;
    // 临时固定或恢复跟随只刷新预览。确认期间仍要拒绝手动换帧和已淘汰的数据。
    const stillCurrent = () =>
      !active.ended &&
      frame.index >= active.oldest &&
      selectionVersion.current <= snapshot.version;
    if (!stillCurrent()) return;
    const selection = selectRetainedLiveFrame(
      source.items,
      snapshot.source,
      frame,
    );
    if (selection) onRevealSource(selection, stillCurrent);
    else notifyMessage("info", t("workbench.fieldChart.receiveUnavailable"));
  }

  async function start() {
    if (owner.current || !rawAnchor || !fields.length || alarm.invalid) return;
    const verified = verifyLiveFieldAnchor(
      source.items,
      source.target,
      rawAnchor,
    );
    if (!verified) {
      setNotice("source");
      return;
    }
    // 起始帧被淘汰时新一轮无法开始，上一轮报警仍可导出。
    alarm.clear();
    const controller = new AbortController();
    const run = { controller, ended: false, oldest: 0 };
    owner.current = run;
    setNotice(undefined);
    setSnapshot(undefined);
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
          alarm: alarm.rule,
          definition,
          format,
        },
        signal,
        () => view.current,
        viewChanges,
        (next, version) => {
          if (signal.aborted || view.current.version !== version) return;
          run.oldest = next.oldest;
          const requestedStart = view.current.start;
          const cursorExpired =
            view.current.cursor !== undefined &&
            view.current.cursor < next.oldest &&
            (document.activeElement === thumb() ||
              document.activeElement === revealButton.current);
          const trigger = focusFrom.current;
          focusFrom.current = null;
          // 读取器已限频。直接提交当前 Worker 预览，减少等待常规调度的时间。
          flushSync(() => {
            // 过期后保留暂停和提示，避免失焦恢复跟随时移除焦点目标。
            if (cursorExpired) setFollowing(false);
            setSnapshot({
              preview: next,
              version,
              source: verified.source,
              windowExpired:
                requestedStart !== undefined && requestedStart < next.oldest,
            });
          });
          if (cursorExpired) expired.current?.focus();
          // 等待期间用户已移走焦点或目标帧被淘汰时，不抢回焦点。
          if (
            trigger &&
            document.activeElement === trigger &&
            (!(trigger instanceof HTMLInputElement) || !trigger.value) &&
            !signal.aborted &&
            view.current.version === version &&
            next.sample?.index === view.current.cursor
          )
            thumb()?.focus();
        },
        alarm.observe(signal),
      );
      if (!signal.aborted) {
        run.ended = true;
        alarm.retainOnStop();
        setNotice("boundary");
      }
    } catch (error) {
      if (!signal.aborted) {
        run.ended = true;
        alarm.clear();
        const code = nativeErrorCode(error);
        if (code === "PERMISSION_DENIED" || code === "EPOCH_MISMATCH")
          setSnapshot(undefined);
        setNotice(code === "CURSOR_EXPIRED" ? "source" : "error");
      }
    } finally {
      controller.abort();
      if (owner.current === run) {
        focusFrom.current = null;
        owner.current = null;
        setRunning(false);
      }
    }
  }

  if (!channels.length) return null;
  const channelHint =
    !fields.length ||
    (channels.length > liveChartChannelLimit &&
      fields.length === liveChartChannelLimit);
  const paused = running && !following;
  const channelsChanged =
    !running &&
    preview &&
    frame &&
    (preview.traces.length !== fields.length ||
      preview.traces.some((trace, index) => trace.id !== fields[index]));
  const lastAlarm = running && alarm.history?.alarm.events[0];

  return (
    <details
      className="rounded-md border p-3"
      onToggle={(event) => {
        if (!event.currentTarget.open) stop("collapse");
      }}
    >
      <summary
        className="cursor-pointer text-sm font-medium"
        aria-describedby={alarm.expiryId}
      >
        {t("workbench.fieldChart.liveTitle")}
      </summary>
      <fieldset
        className="mt-3 min-w-0"
        disabled={running}
        aria-describedby={channelHint ? id + "-channels" : undefined}
      >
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
        {channelHint && (
          <p
            id={id + "-channels"}
            className="mt-1 text-xs text-muted-foreground"
          >
            {t("workbench.fieldChart.chooseChannels", {
              limit: Math.min(channels.length, liveChartChannelLimit),
            })}
          </p>
        )}
      </fieldset>
      {alarm.controls}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <GuardedActionButton
          scope={
            running
              ? "stop"
              : JSON.stringify([
                  fields,
                  alarm.rule,
                  alarm.invalid,
                  alarm.sound,
                  alarm.trayEnabled,
                ])
          }
          onKeyDown={guardActionEnter}
          onInterrupt={() => {
            if (!running) setNotice((current) => current ?? "changed");
          }}
          size="sm"
          variant="outline"
          disabled={!running && (!fields.length || alarm.invalid)}
          aria-describedby={
            !running
              ? !fields.length
                ? id + "-channels"
                : alarm.expiryId
              : undefined
          }
          onClick={() => (running ? stop("manual") : void start())}
        >
          {t(
            running
              ? "workbench.fieldChart.liveStop"
              : "workbench.fieldChart.liveStart",
          )}
        </GuardedActionButton>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={!running || !frame}
          aria-describedby={paused && frame ? id + "-paused" : undefined}
          onClick={() =>
            following ? show(preview?.start, frame?.index) : show()
          }
        >
          {t(
            paused
              ? "workbench.fieldChart.liveResume"
              : "workbench.fieldChart.livePause",
          )}
        </Button>
        {paused && frame && (
          <span id={id + "-paused"} className="text-xs text-muted-foreground">
            {t("workbench.fieldChart.pausedSampling")}
          </span>
        )}
        <span
          role="status"
          aria-live={notice || !retained ? live : "off"}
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
      {running && alarm.rule && (
        <div className="mt-1 flex min-w-0 gap-2 text-xs tabular-nums">
          <span className="min-w-0 truncate text-muted-foreground">
            {alarm.rule.field}
          </span>
          <span
            className={
              lastAlarm && lastAlarm.active
                ? "font-medium text-(color:--surface-destructive-foreground)"
                : "text-muted-foreground"
            }
          >
            {lastAlarm
              ? t("workbench.fieldChart.latestAlarm", {
                  state: t(
                    lastAlarm.active
                      ? "workbench.alarm.active"
                      : "workbench.alarm.recovered",
                  ),
                  frame: number.format(lastAlarm.index + 1),
                })
              : t("workbench.fieldChart.monitoring")}
          </span>
        </div>
      )}
      {channelsChanged && (
        <p
          role="status"
          aria-live={live}
          className="mt-1 text-xs text-muted-foreground"
        >
          {t("workbench.fieldChart.liveSnapshot")}
        </p>
      )}
      {pages && pages.length > 0 && (
        <DashboardView
          pages={pages}
          preview={preview}
          channels={channels}
          reading={reading}
        />
      )}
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
              <ChartWindowInput
                className="w-30 tabular-nums"
                min={preview.oldest + 1}
                max={latest + 1}
                value={preview.start + 1}
                disabled={!running || following}
                onSelect={(start) => show(start - 1)}
              />
            </label>
            {preview.checksumFailures > 0 && (
              <span className="tabular-nums">
                {t("workbench.fieldChart.checksumFailures", {
                  count: number.format(preview.checksumFailures),
                })}
              </span>
            )}
            {preview.decodeFailures > 0 && (
              <span className="tabular-nums">
                {t("workbench.fieldChart.decodeFailures", {
                  count: number.format(preview.decodeFailures),
                })}
              </span>
            )}
            {preview.gaps && (
              <span
                id={id + "-gap"}
                className="border-l-2 border-dotted border-destructive pl-1.5 text-xs font-medium text-foreground tabular-nums"
              >
                <span>
                  {t("workbench.fieldChart.liveMissingSlots", {
                    count: preview.missingFrameSlots.toLocaleString(language),
                  })}
                </span>
                {" · "}
                {t("workbench.fieldChart.firstGap", {
                  frame: number.format(preview.gaps.firstAfter),
                })}
              </span>
            )}
            {snapshot?.windowExpired && (
              <span
                ref={expired}
                tabIndex={-1}
                className="text-muted-foreground"
                aria-live={live}
              >
                {t("workbench.fieldChart.liveWindowExpired")}
              </span>
            )}
            <span className="ml-auto tabular-nums">
              {number.format(preview.start + 1)}–{number.format(preview.end)}
            </span>
          </div>
          <div className="grid min-w-0 gap-2 @[540px]:grid-cols-2">
            {preview.traces.map((trace, index) => {
              const x = (position: number) =>
                chartFrameX(position, preview.start, preview.end);
              const marks =
                alarm.history?.field === trace.id &&
                trace.minimum !== undefined &&
                trace.maximum !== undefined
                  ? alarm.history.alarm.events.filter(
                      (event) =>
                        event.index >= preview.start &&
                        event.index < preview.end,
                    )
                  : [];
              const y = fieldAxis(
                trace.minimum ?? 0,
                trace.maximum ?? 0,
                88,
                8,
              );
              const value = frame.values[index]!;
              const invalid =
                preview.end -
                preview.start -
                trace.validCount -
                preview.checksumFailures -
                preview.decodeFailures;
              const unit = unitFor(trace.id);
              return (
                <figure
                  key={trace.id}
                  className="grid min-w-0 gap-1 wrap-anywhere"
                >
                  <figcaption className="flex flex-wrap justify-between gap-x-2 tabular-nums">
                    <span>
                      {trace.id}
                      {unit ? ` (${unit})` : ""}
                    </span>
                    <span>{Number.isFinite(value) ? reading(value) : "—"}</span>
                  </figcaption>
                  <svg
                    role="img"
                    aria-label={t("workbench.fieldChart.livePlot", {
                      field: trace.id,
                    })}
                    aria-describedby={preview.gaps ? id + "-gap" : undefined}
                    viewBox="0 0 640 96"
                    data-surface="artwork"
                    className={
                      alarm.activeField === trace.id &&
                      preview.end === preview.total &&
                      lastAlarm &&
                      lastAlarm.index < preview.end
                        ? "h-24 w-full rounded border border-destructive text-destructive"
                        : "h-24 w-full rounded border text-primary"
                    }
                    preserveAspectRatio="none"
                    onClick={
                      running
                        ? (event) =>
                            selectPlotFrame(
                              event,
                              preview.start,
                              preview.end,
                              (index) => show(preview.start, index),
                            )
                        : undefined
                    }
                    cursor={running ? "crosshair" : undefined}
                  >
                    {preview.gaps && (
                      <path
                        data-chart-gaps=""
                        d={preview.gaps.path}
                        fill="none"
                        className="stroke-destructive"
                        strokeWidth="2"
                        strokeDasharray="2 4"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    <LiveChartCursor preview={preview} />
                    <path
                      d={trace.path}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {trace.markers && (
                      <path
                        data-chart-samples=""
                        d={trace.markers}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="5"
                        strokeLinecap="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                    {marks.map((event) => (
                      <circle
                        key={event.index}
                        cx={x(event.index)}
                        cy={y(event.value)}
                        r="4"
                        className={
                          event.active ? "fill-destructive" : "fill-primary"
                        }
                        stroke="var(--background)"
                        strokeWidth="1.5"
                      >
                        <title>
                          {t(
                            event.active
                              ? "workbench.alarm.active"
                              : "workbench.alarm.recovered",
                          )}{" "}
                          · {event.value}
                        </title>
                      </circle>
                    ))}
                  </svg>
                  <div className="flex flex-wrap justify-between gap-x-2 text-xs text-muted-foreground tabular-nums">
                    {trace.minimum !== undefined &&
                      trace.maximum !== undefined && (
                        <span>
                          {reading(trace.minimum)}–{reading(trace.maximum)}
                        </span>
                      )}
                    {invalid > 0 && (
                      <span>
                        {t("workbench.fieldChart.liveInvalid", {
                          count: number.format(invalid),
                        })}
                      </span>
                    )}
                    {trace.selectedCount < trace.validCount && (
                      <span>
                        {t("workbench.fieldChart.liveSelected", {
                          selected: number.format(trace.selectedCount),
                          valid: number.format(trace.validCount),
                        })}
                      </span>
                    )}
                  </div>
                </figure>
              );
            })}
          </div>
          {/* 原生 range 还会为默认值单独发出读屏事件。共享滑块在同一滑块柄上提交位置和读数。 */}
          <div className="grid gap-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span id={id + "-cursor-label"}>
                {t("workbench.fieldChart.cursor")}
              </span>
              {paused && (
                <span
                  title={t("workbench.fieldChart.pausedSampling")}
                  className="self-center"
                >
                  <Pause className="size-3.5" aria-hidden="true" />
                </span>
              )}
              <span className="font-medium tabular-nums">
                {t("workbench.fieldChart.frame", {
                  value: number.format(frame.index + 1),
                })}
              </span>
            </div>
            <Slider
              ref={slider}
              id={id + "-cursor"}
              aria-labelledby={id + "-cursor-label"}
              aria-describedby={paused ? id + "-paused" : undefined}
              min={preview.start}
              max={preview.end - 1}
              value={[frame.index]}
              className="h-5 rounded-sm focus-within:outline-2 focus-within:outline-(--ui-focus-color) [&_[data-slot=slider-track]]:bg-muted-foreground [&_[data-slot=slider-track]]:forced-colors:outline"
              disabled={!running}
              aria-valuetext={cursorText()}
              onFocus={holdCursor}
              onBlur={(event) => leaveCursor(event.relatedTarget)}
              onKeyDownCapture={(event) => {
                if (isImeKey(event.nativeEvent)) event.stopPropagation();
              }}
              onKeyDown={(event) => {
                if (
                  event.defaultPrevented ||
                  event.altKey ||
                  event.ctrlKey ||
                  event.metaKey ||
                  event.shiftKey
                )
                  return;
                // 连按时从已请求的位置继续，避免在预览到达前丢掉步数。
                const current = view.current.cursor ?? frame.index;
                const first = Math.max(
                  preview.oldest,
                  view.current.start ?? preview.start,
                );
                const last =
                  Math.min(preview.total, first + liveChartWindow) - 1;
                let next: number;
                switch (event.key) {
                  case "Home":
                    next = first;
                    break;
                  case "End":
                    next = last;
                    break;
                  case "ArrowRight":
                  case "ArrowUp":
                    next = Math.min(preview.total - 1, current + 1);
                    break;
                  case "ArrowLeft":
                  case "ArrowDown":
                    next = Math.max(preview.oldest, current - 1);
                    break;
                  default:
                    return;
                }
                event.preventDefault();
                if (next === current) return;
                if (next < first || next > last) jumpToFrame(next);
                else show(first, next);
              }}
              onValueChange={([index]) => {
                if (index !== undefined) show(preview.start, index);
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              data-chart-origin=""
              className="min-w-0 wrap-anywhere text-muted-foreground tabular-nums"
            >
              {t("workbench.fieldChart.liveOrigin", {
                first: frame.eventStart,
                after: frame.eventEnd,
                start: frame.byteStart,
                end: frame.byteEnd,
              })}
            </span>
            {onRevealSource && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!running}
                ref={revealButton}
                onFocus={holdCursor}
                onBlur={(event) => leaveCursor(event.relatedTarget)}
                onClick={revealFrame}
              >
                {t("workbench.fieldChart.showReceiveBytes")}
              </Button>
            )}
            {running && (
              <ChartFrameJump
                first={preview.oldest + 1}
                last={preview.total}
                onJump={jumpToFrame}
              />
            )}
          </div>
        </div>
      )}
      {alarm.log(preview?.oldest ?? 0, preview?.total ?? 0, jumpToFrame)}
    </details>
  );
}
