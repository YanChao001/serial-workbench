import {
  projectRows,
  type ClockAlignment,
  type MetricsReader,
} from "./timeline-clock";
import type { HostState } from "@/providers/host-context";
import type { StreamItem } from "@serial-workbench/contracts";
import { breaksReceiveTiming } from "@/lib/stream-source";
import {
  liveReceiveRows,
  type ReceiveComparisonRow,
} from "./live-session-comparison-model";

type Sample = Extract<ReceiveComparisonRow, { kind: "rx" }>;
type Axis = { start: bigint; end: bigint };

export function timelineSegment(rows: ReceiveComparisonRow[]) {
  const samples: Sample[] = [];
  let start = 0;
  const gapStarts: number[] = [];
  let waitingAfterGap = false;
  for (const [index, row] of rows.entries()) {
    if (row.kind === "gap") waitingAfterGap = true;
    if (row.kind !== "rx") continue;
    const previous = samples.at(-1);
    if (
      previous &&
      (previous.clock !== row.clock ||
        breaksReceiveTiming(previous.event.time, row.event.time, undefined))
    ) {
      samples.length = 0;
      gapStarts.length = 0;
      waitingAfterGap = false;
      start = index;
    }
    // 连续缺口只定位一次，尾部缺口等待实际 RX，不使用缺口前的样本。
    if (waitingAfterGap) {
      gapStarts.push(samples.length);
      waitingAfterGap = false;
    }
    samples.push(row);
  }
  return {
    rows: rows.slice(start),
    samples,
    gapStarts,
    waitingAfterGap,
    restarted: start > 0,
  };
}

export type TimelineLane = {
  local?: boolean;
  metrics?: MetricsReader;
  identity: string;
  label: string;
  source: Parameters<typeof liveReceiveRows>[1] | undefined;
  items: Parameters<typeof liveReceiveRows>[0];
  trimmed: boolean;
  unavailable: boolean;
};

const windowSize = 2048;
export function timelineTracks(
  lanes: TimelineLane[],
  alignment?: ClockAlignment,
) {
  const axes = new Map<string, Axis>();
  const tracks = lanes.map((lane) => {
    const original = timelineSegment(
      lane.source
        ? liveReceiveRows(lane.items.slice(-windowSize), lane.source)
        : [],
    );
    const projected = alignment && projectRows(original.rows, alignment);
    const segment = projected ? timelineSegment(projected) : original;
    const first = segment.samples[0];
    const last = segment.samples.at(-1);
    const axis =
      first && last
        ? (axes.get(first.clock) ?? { start: first.time, end: last.time })
        : undefined;
    if (first && last && axis) {
      if (first.time < axis.start) axis.start = first.time;
      if (last.time > axis.end) axis.end = last.time;
      axes.set(first.clock, axis);
    }
    return {
      ...lane,
      ...segment,
      calibrated: Boolean(projected),
      axis,
      trimmed:
        lane.trimmed ||
        lane.items.length > windowSize ||
        original.restarted ||
        segment.samples.length < original.samples.length,
    };
  });
  return tracks.map((track) => ({
    ...track,
    independent: axes.size > 1,
    plot: track.axis && activityPlot(track.rows, track.axis),
  }));
}

// 只用能精确表示当前差值的单位，保留大整数和纳秒余数。
export function formatTimelineDuration(ns: bigint) {
  if (ns === 0n) return "0 ns";
  if (ns % 1_000_000_000n === 0n) return String(ns / 1_000_000_000n) + " s";
  if (ns % 1_000_000n === 0n) return String(ns / 1_000_000n) + " ms";
  if (ns % 1_000n === 0n) return String(ns / 1_000n) + " µs";
  return String(ns) + " ns";
}

const columns = 256;
export function column(time: bigint, axis: Axis) {
  const span = axis.end - axis.start;
  return span === 0n
    ? 0
    : Number(((time - axis.start) * BigInt(columns - 1)) / span);
}

// 每列只标记接收活动。边界落在下一条 RX 处，末尾缺口由文字提示。
function activityPlot(rows: ReceiveComparisonRow[], axis: Axis) {
  const active = new Set<number>();
  const boundaries = new Set<number>();
  let boundary = false;
  for (const row of rows) {
    if (row.kind !== "rx") {
      boundary = true;
      continue;
    }
    const x = column(row.time, axis);
    active.add(x);
    if (boundary) boundaries.add(x);
    boundary = false;
  }
  const path = (points: Set<number>) =>
    Array.from(points, (x) => "M" + (x + 0.5) + " 0v20").join("");
  return { active: path(active), boundaries: path(boundaries) };
}

const emptyStream: readonly StreamItem[] = [];
export function sessionSource(
  state: HostState,
  attachment: { hostId: string; instanceEpoch: string } | undefined,
  session: HostState["sessions"][number] | undefined,
) {
  const view = session && state.streams.get(session.sessionId);
  const subscriptionId = view?.error ? undefined : view?.sourceSubscriptionId;
  const source =
    attachment && session
      ? {
          hostId: attachment.hostId,
          instanceEpoch: attachment.instanceEpoch,
          sessionId: session.sessionId,
          sessionEpoch: session.sessionEpoch,
        }
      : undefined;
  return {
    identity: JSON.stringify([source, subscriptionId]),
    source,
    items: subscriptionId ? (view?.sourceItems ?? emptyStream) : emptyStream,
    unavailable: !subscriptionId,
    trimmed: Boolean(subscriptionId && view?.trimmed),
  };
}
