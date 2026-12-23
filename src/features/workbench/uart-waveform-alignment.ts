import type { StreamItem, Target } from "@serial-workbench/contracts";
import { formatHex, parseHex } from "@serial-workbench/host-client";
import { base64ToBytes } from "@/lib/base64";
import { sameSessionIdentity } from "@/lib/host-target";
import { streamSourceKey } from "@/lib/stream-source";
import { selectRetainedRx, type RxSourceSpan } from "./stream-chart-selection";
import { parseU64 } from "@/lib/u64";
import { isWaveformTick, type WaveformClock } from "./uart-waveform-model";

export type MarkerSource = {
  target: Target;
  instanceEpoch: string;
  items: readonly StreamItem[];
  readMatch?: () => RxSourceSpan | undefined;
};

// 只解码完整的 Base64 分组，不让冻结的快照持有整条报文。
const prefixBytes = 12;
const prefixChars = (prefixBytes / 3) * 4;

type SessionMarker = {
  seq: string;
  ns: string;
  clockId: string;
  direction: "RX" | "TX";
  preview: string;
  matched?: true;
};

export function sessionMarkers({
  target,
  instanceEpoch,
  items,
  readMatch,
}: MarkerSource) {
  const points: SessionMarker[] = [];
  let next: Extract<StreamItem, { kind: "source" }>["event"] | undefined;
  let i = items.length - 1;
  for (; i >= 0 && points.length < 64; i--) {
    const item = items[i];
    if (item?.kind !== "source") break;
    const event = item.event;
    if (
      !sameSessionIdentity(event, target) ||
      event.instanceEpoch !== instanceEpoch ||
      event.kind === "gap" ||
      event.kind === "configuration_boundary" ||
      event.kind === "lifecycle"
    )
      break;
    if (
      next &&
      (event.time.clockId !== next.time.clockId ||
        BigInt(event.time.sourceMonoNs) > BigInt(next.time.sourceMonoNs) ||
        BigInt(event.eventSeq) + 1n !== BigInt(next.eventSeq) ||
        event.configurationRevision !== next.configurationRevision)
    )
      break;
    next = event;
    if (
      event.kind === "rx" ||
      (event.kind === "tx" && event.payload.outcome === "accepted")
    ) {
      const encoded = event.payload.bytesBase64;
      const hex = formatHex(base64ToBytes(encoded.slice(0, prefixChars)));
      points.push({
        preview: encoded.length > prefixChars ? hex + " …" : hex,
        seq: event.eventSeq,
        ns: event.time.sourceMonoNs,
        clockId: event.time.clockId,
        direction: event.kind === "rx" ? "RX" : "TX",
      });
    }
  }
  // 只在提取快照时读取一次。跨块命中须在同一段快照中完整保留。
  const match = readMatch?.();
  if (
    match &&
    next &&
    selectRetainedRx(items.slice(i + 1), streamSourceKey(next), match)
  ) {
    const first = BigInt(match.eventStart);
    const after = BigInt(match.eventEnd);
    for (const point of points) {
      if (
        point.direction === "RX" &&
        BigInt(point.seq) >= first &&
        BigInt(point.seq) < after
      )
        point.matched = true;
    }
  }
  return points.reverse();
}

export type MarkerFilter = "both" | "RX" | "TX" | "matched";

export function matchingMarkers(
  points: readonly SessionMarker[],
  filter: MarkerFilter,
  input: string,
) {
  let prefix: Uint8Array;
  try {
    prefix = parseHex(input);
  } catch {
    return null;
  }
  if (prefix.length > prefixBytes) return null;
  const hex = formatHex(prefix);
  return points.filter(
    (point) =>
      (filter === "both" ||
        point.direction === filter ||
        (filter === "matched" && point.matched)) &&
      point.preview.startsWith(hex),
  );
}

export const emptyMarkers = {
  clockId: "",
  tickA: "",
  nsA: "",
  tickB: "",
  nsB: "",
};

export function alignWaveform(
  clock: WaveformClock,
  markers: typeof emptyMarkers,
) {
  const { tickA, tickB, nsA, nsB } = markers;
  const clockId = markers.clockId.trim();
  if (!clockId || !tickA || !tickB || !nsA || !nsB) return;
  const a = parseU64(nsA),
    b = parseU64(nsB);
  if (
    a === undefined ||
    b === undefined ||
    b <= a ||
    !isWaveformTick(tickA) ||
    !isWaveformTick(tickB)
  )
    return null;
  const start = BigInt(tickA),
    end = BigInt(tickB);
  if (
    start < BigInt(clock.startTick) ||
    end > BigInt(clock.endTick) ||
    end <= start
  )
    return null;
  const ticks = end - start,
    ns = b - a;
  const divisor = BigInt(clock.tickDivisor) * 1_000_000n;
  const nominalNs = (ticks * BigInt(clock.tickFs) + divisor / 2n) / divisor;
  const interpolate = (offset: bigint) =>
    a + (offset * ns + ticks / 2n) / ticks;
  return {
    clockId,
    deltaNs: String(ns - nominalNs),
    tickAt(serialNs: string) {
      const value = parseU64(serialNs);
      if (value === undefined || value < a || value > b) return;
      return start + ((value - a) * ticks + ns / 2n) / ns;
    },
    estimate(tick: string) {
      const offset = BigInt(tick) - start;
      if (offset < 0n || offset > ticks) return;
      return String(interpolate(offset));
    },
    check(tick: string, actualNs: string): string | null | undefined {
      if (!tick || !actualNs) return;
      const actual = parseU64(actualNs);
      if (
        actual === undefined ||
        actual <= a ||
        actual >= b ||
        !isWaveformTick(tick)
      )
        return null;
      const offset = BigInt(tick) - start;
      if (offset <= 0n || offset >= ticks) return null;
      const difference = actual - interpolate(offset);
      return difference > 0n ? `+${difference}` : String(difference);
    },
  };
}
