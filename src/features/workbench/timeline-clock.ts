import type { HostContextValue } from "@/providers/host-context";
import {
  receiveComparisonToleranceMs,
  type ReceiveComparisonRow,
} from "./live-session-comparison-model";
import type { TimelineLane } from "./device-timeline-model";

export type MetricsReader = HostContextValue["sessionMetrics"];
export type ClockAlignment = {
  reference: string;
  remote: string;
  offset: bigint;
  error: bigint;
  center: bigint;
};
export const validityMs = 30_000;
const windowNs = BigInt(validityMs) * 1_000_000n;
const resolution = 1_000_000n;
const tolerance = BigInt(receiveComparisonToleranceMs) * resolution;

export function hostClock(lane: TimelineLane) {
  const source = lane.source;
  if (!source || lane.unavailable) return;
  return JSON.stringify([
    source.hostId,
    source.instanceEpoch,
    "clock-" + source.instanceEpoch,
  ]);
}

async function observe(lane: TimelineLane, signal: AbortSignal) {
  signal.throwIfAborted();
  const { source, metrics } = lane;
  if (!source || !metrics) throw Error("No session metrics");
  const { hostId, sessionId, sessionEpoch, instanceEpoch } = source;
  const result = await metrics(
    { hostId, kind: "session", id: sessionId, sessionId, sessionEpoch },
    signal,
  );
  signal.throwIfAborted();
  if (
    result.sessionEpoch !== sessionEpoch ||
    result.instanceEpoch !== instanceEpoch ||
    result.sessionId !== sessionId
  )
    throw Error("Session changed");
  return BigInt(result.observedMonoNs);
}

export async function calibrate(
  local: TimelineLane,
  peer: TimelineLane,
  signal: AbortSignal,
): Promise<ClockAlignment> {
  const reference = hostClock(local);
  const remote = hostClock(peer);
  if (!reference || !remote || local.source?.hostId === peer.source?.hostId)
    throw Error("Missing clock pair");
  const before = await observe(local, signal);
  const other = await observe(peer, signal);
  const after = await observe(local, signal);
  const span = after - before;
  // 两个源分别向下量化到毫秒，差值的量化误差小于一毫秒。
  const error = (span + 1n) / 2n + resolution;
  if (span < 0n || error >= tolerance) throw Error("Uncertain clock interval");
  const center = before + span / 2n;
  return { reference, remote, center, error, offset: center - other };
}

export function projectRows(
  rows: ReceiveComparisonRow[],
  alignment: ClockAlignment,
) {
  const projected: ReceiveComparisonRow[] = [];
  for (const row of rows) {
    if (row.kind !== "rx") {
      projected.push(row);
      continue;
    }
    const precision = row.event.time.precision;
    if (
      precision.source !== "host_read" ||
      precision.syncMethod !== "host_suspend_inclusive_quantized" ||
      precision.resolutionNs !== "1000000" ||
      (row.clock !== alignment.remote && row.clock !== alignment.reference)
    )
      return;
    const time =
      row.clock === alignment.remote ? row.time + alignment.offset : row.time;
    if (time < alignment.center - windowNs) continue;
    if (time > alignment.center + windowNs) return;
    projected.push({ ...row, time, clock: "aligned:" + alignment.reference });
  }
  return projected.some((row) => row.kind === "rx") ? projected : undefined;
}

export function withinClockBudget(delta: bigint, error: bigint) {
  return (delta < 0n ? -delta : delta) + error <= tolerance;
}
