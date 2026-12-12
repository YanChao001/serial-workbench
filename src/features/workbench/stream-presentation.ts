import type { CSSProperties } from "react";
import {
  defaults,
  type EventTime,
  type TerminalTypography,
  type SessionState,
  type OperationState,
  type TxGate,
  type TxOutcome,
} from "@serial-workbench/contracts";
import type { HistoryStreamItem } from "@/lib/receive-history";
import type { WorkbenchLabels } from "./labels";

export function streamTimeTitle(
  item: HistoryStreamItem,
  labels: WorkbenchLabels,
): string | undefined {
  if (item.kind !== "source") return;
  const time = item.displayTime ?? item.event.time;
  const {
    source,
    resolutionNs,
    syncMethod,
    offsetEstimateNs,
    offsetErrorNs,
    rttNs,
  } = time.precision;
  const idleMs = item.event.kind === "rx" ? item.receiveIdleMs : undefined;
  const hasSync =
    syncMethod !== "none" ||
    offsetEstimateNs !== undefined ||
    offsetErrorNs !== undefined ||
    rttNs !== undefined;
  if (!hasSync && source === "host_read" && idleMs === undefined) return;
  const sourceLabel = {
    host_read: labels.receiveTimeHostRead,
    device: labels.receiveTimeDevice,
    line_capture: labels.receiveTimeLineCapture,
    sample_clock: labels.receiveTimeSampleClock,
  }[source];
  const gap =
    idleMs === undefined ? "" : `${labels.receiveIdleGap} ${idleMs} ms · `;
  const summary = `${gap}${sourceLabel} · ${resolutionNs} ns`;
  if (!hasSync && source === "host_read") return summary;
  const details = labels.captureProvenance;
  const lines = [
    summary,
    `${details.clockId} · ${time.clockId}`,
    `${details.sync} · ${syncMethod}`,
  ];
  if (time.sourceWallTime)
    lines.push(`${details.sourceWall} · ${time.sourceWallTime}`);
  lines.push(`${details.received} · ${time.receivedWallTime}`);
  if (offsetEstimateNs !== undefined)
    lines.push(`${details.offset} · ${offsetEstimateNs} ns`);
  if (offsetErrorNs !== undefined || offsetEstimateNs !== undefined)
    lines.push(
      `${details.uncertainty} · ${offsetErrorNs === undefined ? details.unknown : offsetErrorNs + " ns"}`,
    );
  if (rttNs !== undefined) lines.push(`${details.roundTrip} · ${rttNs} ns`);
  return lines.join("\n");
}

export function workbenchStatus(
  status: SessionState | OperationState | TxGate | TxOutcome,
  labels: WorkbenchLabels,
): string {
  return {
    open: labels.connected,
    opening: labels.opening,
    closed: labels.closed,
    closing: labels.closing,
    disconnected: labels.disconnected,
    ready: labels.ready,
    configuration_pending: labels.configurationPending,
    control_unknown: labels.controlUnknown,
    queued: labels.queued,
    running: labels.running,
    cancel_requested: labels.cancelRequested,
    succeeded: labels.succeeded,
    failed: labels.failed,
    cancelled: labels.cancelled,
    interrupted: labels.interrupted,
    unknown: labels.unknown,
    accepted: labels.accepted,
    partial: labels.partial,
    rejected: labels.rejected,
  }[status];
}

const timeOptions = {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  fractionalSecondDigits: 3,
  hourCycle: "h23",
} satisfies Intl.DateTimeFormatOptions;
const localTime = new Intl.DateTimeFormat("en-GB", timeOptions);
const dateOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
} satisfies Intl.DateTimeFormatOptions;
const localDate = new Intl.DateTimeFormat("sv-SE", dateOptions);
export function compactStreamTime(absolute: string, timeZone?: string): string {
  const value = new Date(absolute);
  if (!Number.isFinite(value.getTime())) return absolute;
  // 仅转换展示时区；原始 UTC、源时钟和纳秒数据保持不变。
  const date = (
    timeZone
      ? new Intl.DateTimeFormat("sv-SE", { ...dateOptions, timeZone })
      : localDate
  ).format(value);
  return (
    date +
    " " +
    (timeZone
      ? new Intl.DateTimeFormat("en-GB", { ...timeOptions, timeZone })
      : localTime
    ).format(value)
  );
}

export function terminalTypographyStyle(
  typography: TerminalTypography = defaults.terminalTypography,
): CSSProperties {
  return {
    // Windows WebView 不保证识别独立的 ui-monospace；共享栈提供系统等宽回退。
    fontFamily:
      typography.fontFamily === "ui-monospace"
        ? "var(--font-mono)"
        : typography.fontFamily,
    fontSize: typography.fontSize,
    lineHeight: typography.lineHeightPercent / 100,
    fontVariantLigatures: typography.ligatures ? "normal" : "none",
  };
}

export type StreamTimePresentation = {
  absolute: string | null;
  absoluteSource: "source" | "received" | null;
  relativeNs: string | null;
  intervalNs: string | null;
  time?: EventTime;
};

export type StreamPresentationLabels = {
  timeMode: string;
  absoluteTime: string;
  relativeTime: string;
  intervalTime: string;
  missingTime: string;
  replay: string;
};

export function presentStreamTimes(
  items: readonly HistoryStreamItem[],
  rowEnds?: ReadonlySet<number>,
): StreamTimePresentation[] {
  type Clock = { origin: bigint; last: bigint };
  const clocks = new Map<string, Clock>();
  let previous: { clock: Clock; ns: bigint } | undefined;
  return items.map((item, index) => {
    if (item.kind === "reader_gap") {
      previous = undefined;
      return {
        absolute: null,
        absoluteSource: null,
        relativeNs: null,
        intervalNs: null,
      };
    }
    const { event } = item;
    const time = item.displayTime ?? event.time;
    const key = JSON.stringify([
      event.hostId,
      event.instanceEpoch,
      event.sessionId,
      event.sessionEpoch,
      time.clockId,
    ]);
    const ns = BigInt(time.sourceMonoNs);
    // 每一块都参与时钟回退检测和相对时间计算，包括合并行的内部块。
    let clock = clocks.get(key);
    if (!clock || ns < clock.last) {
      clock = { origin: ns, last: ns };
      clocks.set(key, clock);
    }
    clock.last = ns;
    // 行间隔只比较连续显示的两个行尾。过滤掉的块也可能跨时钟或缺口。
    if (event.kind === "gap" || previous?.clock !== clock) previous = undefined;
    const rowEnd = !rowEnds || rowEnds.has(index);
    const interval = rowEnd && previous ? (ns - previous.ns).toString() : null;
    if (rowEnd && event.kind !== "gap") previous = { clock, ns };
    return {
      absolute: time.sourceWallTime ?? time.receivedWallTime,
      absoluteSource: time.sourceWallTime ? "source" : "received",
      relativeNs: (ns - clock.origin).toString(),
      intervalNs: interval,
      time,
    };
  });
}
