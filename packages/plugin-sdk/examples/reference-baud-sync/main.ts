import type { NodeRegister } from "@serial-workbench/plugin-sdk/node";
import { observe } from "./observe.ts";
import { captureFrom } from "../reference-uart-waveform/main.ts";
import {
  fsPerSecond,
  type Capture,
  type Lane,
} from "../reference-uart-waveform/capture.ts";

function abs(n: bigint) {
  return n < 0n ? -n : n;
}

// Two contiguous 8N1 0x55 frames have 20 alternating edges, spanning 19 bit periods.
function measure(
  capture: Capture,
  lane: Lane,
  inverted: boolean,
  signal: AbortSignal,
) {
  const idle = inverted ? "0" : "1";
  const changes = lane.changes;
  const scale = fsPerSecond * capture.tickDivisor;
  let best:
    | { baud: bigint; frames: number; startTick: string; endTick: string }
    | undefined;
  for (let i = 1; i + 19 < changes.length; i++) {
    signal.throwIfAborted();
    const first = changes[i]!;
    if (changes[i - 1]!.level !== idle || first.level === "x") continue;
    const span = changes[i + 19]!.tick - first.tick;
    const denominator = span * capture.tickFs;
    const baud = (19n * scale + denominator / 2n) / denominator;
    if (
      baud === 0n ||
      span < 19n * 8n ||
      (capture.sampleRateHz !== undefined && 8n * baud > capture.sampleRateHz)
    )
      continue;
    // Allow one sample of quantization plus 2% clock jitter; never bridge unknown levels.
    const resolution = capture.sampleRateHz
      ? scale / (capture.tickFs * capture.sampleRateHz)
      : 1n;
    const tolerance = 19n * resolution + span / 50n;
    // Intersect the feasible bit periods instead of extrapolating the rounded
    // first 19 periods across a long train. Keep both bounds as exact ratios.
    let lower = span - tolerance;
    let upper = span + tolerance;
    let lowerCount = 19n;
    let upperCount = 19n;
    let edges = 1;
    while (i + edges < changes.length) {
      const edge = changes[i + edges]!;
      if (edge.level === "x") break;
      const elapsed = (edge.tick - first.tick) * 19n;
      const count = BigInt(edges) * 19n;
      const min = elapsed - tolerance;
      const max = elapsed + tolerance;
      if (min * upperCount > upper * count || max * lowerCount < lower * count)
        break;
      if (min * lowerCount > lower * count) {
        lower = min;
        lowerCount = count;
      }
      if (max * upperCount < upper * count) {
        upper = max;
        upperCount = count;
      }
      edges++;
    }
    let frames = Math.floor(edges / 10);
    if (frames < 2) continue;
    const last = changes[i + frames * 10 - 1]!;
    const stopEnd = changes[i + frames * 10]?.tick ?? capture.end;
    if (stopEnd - last.tick < span / 19n) frames--;
    if (frames < 2) continue;
    const periods = BigInt(frames * 10 - 1);
    const end = changes[i + frames * 10 - 1]!.tick;
    const duration = (end - first.tick) * capture.tickFs;
    const rate = (periods * scale + duration / 2n) / duration;
    if (best && abs(best.baud - rate) * 100n > best.baud * 2n)
      return { status: "ambiguous" };
    if (!best || frames > best.frames)
      best = {
        baud: rate,
        frames,
        startTick: String(first.tick),
        endTick: String(end),
      };
    i += frames * 10 - 1;
  }
  return best
    ? { status: "detected", ...best, baud: String(best.baud) }
    : { status: "insufficient" };
}

export const register: NodeRegister = (context) => {
  context.actions.register("swb.market.baud-sync.observe", observe);
  context.actions.register(
    "swb.market.baud-sync.measure",
    ({ params }, task) => {
      task.signal.throwIfAborted();
      const capture = captureFrom(params, task.signal);
      const lane = capture.lanes.find((item) => item.name === params.channel);
      if (!lane || typeof params.inverted !== "boolean")
        throw new Error("Invalid synchronization channel");
      return measure(capture, lane, params.inverted, task.signal);
    },
  );
  return () => {};
};
