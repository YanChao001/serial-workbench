import { parseU64 } from "@/lib/u64";
import { isWaveformTick, type WaveformClock } from "./uart-waveform-model";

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
  return {
    clockId,
    deltaNs: String(ns - nominalNs),
    estimate(tick: string) {
      const offset = BigInt(tick) - start;
      if (offset < 0n || offset > ticks) return;
      return String(a + (offset * ns + ticks / 2n) / ticks);
    },
  };
}
