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
import type { HistoryStreamItem, ReceiveIdleMs } from "@/lib/receive-history";
import type { WorkbenchLabels } from "./labels";

export type StreamRowTime = { time: EventTime; idleMs?: ReceiveIdleMs };

export function streamRowTime(
  item?: HistoryStreamItem,
): StreamRowTime | undefined {
  if (item?.kind !== "source") return;
  return {
    time: item.displayTime ?? item.event.time,
    idleMs: item.event.kind === "rx" ? item.receiveIdleMs : undefined,
  };
}

export function streamTimeTitle(
  item: HistoryStreamItem,
  labels: WorkbenchLabels,
): string | undefined {
  const row = streamRowTime(item);
  if (!row) return;
  const { time, idleMs } = row;
  const {
    source,
    resolutionNs,
    syncMethod,
    offsetEstimateNs,
    offsetErrorNs,
    rttNs,
  } = time.precision;
  const hasSync =
    syncMethod !== "none" ||
    offsetEstimateNs !== undefined ||
    offsetErrorNs !== undefined ||
    rttNs !== undefined;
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
    `${details.sync} · ${syncMethod === "none" ? details.unsynced : syncMethod}`,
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
  hourCycle: "h23",
} satisfies Intl.DateTimeFormatOptions;
const localTime = new Intl.DateTimeFormat("en-GB", timeOptions);
const dateOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
} satisfies Intl.DateTimeFormatOptions;
const localDate = new Intl.DateTimeFormat("sv-SE", dateOptions);
export const timeFormats = [
  "localDateTime",
  "localTimeOnly",
  "utcDateTime",
  "customLocal",
  "customUtc",
] as const;
export type StreamTimeFormat = (typeof timeFormats)[number];
export const timeUnits = ["s", "ms", "µs", "ns"] as const;
export type StreamTimeUnit = (typeof timeUnits)[number];
const fractionalDigits = { s: 0, ms: 3, µs: 6, ns: 9 };

export const MAX_TIME_PATTERN_LENGTH = 32;
export const defaultTimePattern = "YYYY-MM-DD HH:mm:ss";
export type TimePattern = (text: string) => string;

// 仅在模板改变时解析。输入是已转换时区并限制精度的日期时间，秒包含可用的小数。
export function compileTimePattern(pattern: string): TimePattern | undefined {
  if (pattern.length > MAX_TIME_PATTERN_LENGTH) return;
  const parts = pattern.split(/(YYYY|MM|DD|HH|mm|ss)/u);
  const fields = new Set<string>();
  for (const [index, part] of parts.entries()) {
    if (index % 2 === 0) {
      if (!/^[ .:/-]*$/u.test(part)) return;
    } else {
      if (fields.has(part)) return;
      fields.add(part);
    }
  }
  if (!fields.size || parts[0] || parts.at(-1)) return;
  return (text) => {
    const start = text.indexOf(" ");
    const values: Record<string, string> = {
      YYYY: text.slice(0, start - 6),
      MM: text.slice(start - 5, start - 3),
      DD: text.slice(start - 2, start),
      HH: text.slice(start + 1, start + 3),
      mm: text.slice(start + 4, start + 6),
      ss: text.slice(start + 7),
    };
    let result = "";
    for (const part of parts) result += values[part] ?? part;
    return result;
  };
}

export function compactStreamTime(
  absolute: string,
  timeZone?: string,
  options?: {
    format: StreamTimeFormat;
    pattern?: TimePattern;
    unit: StreamTimeUnit;
    resolutionNs: string;
  },
): string {
  const value = new Date(absolute);
  if (!Number.isFinite(value.getTime())) return absolute;
  const utc =
    options?.format === "utcDateTime" || options?.format === "customUtc";
  let text: string;
  if (utc) text = value.toISOString().slice(0, -5).replace("T", " ");
  else {
    text = (
      timeZone
        ? new Intl.DateTimeFormat("en-GB", { ...timeOptions, timeZone })
        : localTime
    ).format(value);
    if (options?.format !== "localTimeOnly") {
      const date = (
        timeZone
          ? new Intl.DateTimeFormat("sv-SE", { ...dateOptions, timeZone })
          : localDate
      ).format(value);
      text = date + " " + text;
    }
  }
  // Date 会补足毫秒，秒的小数只取原始墙钟，并受记录分辨率限制。
  const resolution = options?.resolutionNs ?? "0";
  const digits = Math.min(
    fractionalDigits[options?.unit ?? "ms"],
    resolution === "0" ? 3 : Math.max(0, 10 - resolution.length),
  );
  const fraction =
    digits &&
    /\.(\d+)(?:Z|[+-]\d{2}:\d{2})$/iu.exec(absolute)?.[1]?.slice(0, digits);
  if (fraction) text += "." + fraction;
  if (
    options?.pattern &&
    (options.format === "customUtc" || options.format === "customLocal")
  )
    text = options.pattern(text);
  return text + (utc ? "Z" : "");
}

/** 仅移动小数点。U64 纳秒差值不经过浮点数，也不把非零间隔抹成零。 */
export function streamDuration(ns: string, unit: StreamTimeUnit) {
  const places = 9 - fractionalDigits[unit];
  if (!places) return ns + " ns";
  const digits = ns.padStart(places + 1, "0");
  const fraction = digits.slice(-places).replace(/0+$/u, "");
  return (
    digits.slice(0, -places) + (fraction ? "." + fraction : "") + " " + unit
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
  timeFormat: string;
  localDateTime: string;
  localTimeOnly: string;
  utcDateTime: string;
  customLocal: string;
  customUtc: string;
  timePattern: string;
  timePatternHelp: string;
  invalidTimePattern: string;
  timePrecision: string;
  durationUnit: string;
  timePrecisionHelp: string;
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
    // 压实段的首块决定起点与回退边界，显示时间和行间隔仍取段尾。
    const start = item.receiveStart
      ? BigInt(item.receiveStart.sourceMonoNs)
      : ns;
    let clock = clocks.get(key);
    if (!clock || start < clock.last) {
      clock = { origin: start, last: ns };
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
