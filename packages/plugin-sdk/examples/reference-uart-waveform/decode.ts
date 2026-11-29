import { fsPerSecond, type Capture, type Lane, type Level } from "./capture.ts";

export type Parity = "none" | "even" | "odd" | "mark" | "space";
export type Uart = {
  baud: bigint;
  dataBits: 5 | 6 | 7 | 8;
  parity: Parity;
  stopBits: "1" | "1.5" | "2";
  inverted: boolean;
};
type Bit = { tick: string; level: Level };
type ErrorKind = "unknown" | "truncated" | "parity" | "framing";
type Interval = { startTick: string; endTick: string };
type Event = Interval &
  (
    | { kind: "break"; startObserved: boolean; endObserved: boolean }
    | { kind: "glitch" }
    | { kind: "frame"; bits: Bit[]; value?: number; errors: ErrorKind[] }
  );
const stopQuarters = { "1": 4, "1.5": 6, "2": 8 };

function levelAt(lane: Lane, tick: bigint): Level {
  let first = 0;
  let after = lane.changes.length;
  while (first < after) {
    const middle = first + Math.floor((after - first) / 2);
    const value = lane.changes[middle];
    if (!value || value.tick > tick) after = middle;
    else first = middle + 1;
  }
  return lane.changes[first - 1]?.level ?? "x";
}

function parityBit(value: number, parity: Exclude<Parity, "none">) {
  if (parity === "mark") return "1";
  if (parity === "space") return "0";
  let odd = false;
  for (let bits = value; bits !== 0; bits >>>= 1) if (bits & 1) odd = !odd;
  return odd === (parity === "even") ? "1" : "0";
}

export function decodeLane(
  capture: Capture,
  lane: Lane,
  uart: Uart,
  signal: AbortSignal,
  after?: bigint,
): { events: Event[]; nextTick?: string } {
  const bitNumerator = fsPerSecond * capture.tickDivisor;
  const bitDenominator = uart.baud * capture.tickFs;
  if (
    uart.baud <= 0n ||
    bitNumerator < 4n * bitDenominator ||
    (capture.sampleRateHz !== undefined &&
      capture.sampleRateHz < uart.baud * 4n)
  )
    throw new Error("UART needs at least four source ticks per bit");
  const denominator = bitDenominator * 4n;
  const stopsAt = (1 + uart.dataBits + Number(uart.parity !== "none")) * 4;
  const stopLength = stopQuarters[uart.stopBits];
  const duration = bitNumerator * BigInt(stopsAt + stopLength);
  const sampleCenters = Array.from(
    { length: stopsAt / 4 + 1 },
    (_, bit) => bit * 4 + 2,
  );
  if (stopLength > 4) sampleCenters.push(stopsAt + (stopLength === 6 ? 5 : 6));
  const low = uart.inverted ? "1" : "0";
  const high = uart.inverted ? "0" : "1";
  const normalized = (level: Level): Level =>
    level === low ? "0" : level === high ? "1" : "x";

  const events: Event[] = [];
  let resume = capture.start;
  for (const [index, current] of lane.changes.entries()) {
    signal.throwIfAborted();
    const start = current.tick;
    if (start >= capture.end || current.level !== low) continue;
    const prior = lane.changes[index - 1]?.level;
    const next = lane.changes[index + 1];
    const end = next?.tick ?? capture.end;
    const window = { startTick: String(start), endTick: String(end) };
    let event: Event;
    if ((end - start) * denominator >= duration) {
      event = {
        ...window,
        kind: "break",
        startObserved: prior === high,
        endObserved: next?.level === high,
      };
      resume = end;
    } else {
      if (prior !== high || start < resume) continue;
      const points = sampleCenters.map(
        (center) => start + (bitNumerator * BigInt(center)) / denominator,
      );
      const first = points[0] ?? start;
      const last = points.at(-1) ?? first;
      const bits = points.map((point) => ({
        tick: String(point),
        level: point >= capture.end ? "x" : normalized(levelAt(lane, point)),
      }));
      if (bits[0]?.level === "1") {
        event = { ...window, kind: "glitch" };
        resume = end;
      } else {
        const nominalEnd = start + (duration + denominator - 1n) / denominator;
        const frameEnd = nominalEnd < capture.end ? nominalEnd : capture.end;
        const errors: ErrorKind[] = [];
        if (nominalEnd > capture.end) errors.push("truncated");
        for (
          let nextIndex = index + 1;
          nextIndex < lane.changes.length;
          nextIndex++
        ) {
          const nextChange = lane.changes[nextIndex];
          if (!nextChange || nextChange.tick >= frameEnd) break;
          if (nextChange.level === "x") {
            errors.push("unknown");
            break;
          }
        }
        let value = 0;
        for (let bit = 0; bit < uart.dataBits; bit++)
          if (bits[bit + 1]?.level === "1") value |= 1 << bit;
        if (
          !errors.length &&
          uart.parity !== "none" &&
          bits[uart.dataBits + 1]?.level !== parityBit(value, uart.parity)
        )
          errors.push("parity");
        if (bits.slice(stopsAt / 4).some((bit) => bit.level === "0"))
          errors.push("framing");
        event = {
          kind: "frame",
          startTick: String(start),
          endTick: String(frameEnd),
          bits,
          errors,
          ...(!errors.includes("unknown") && !errors.includes("truncated")
            ? { value }
            : {}),
        };
        resume = last + 1n;
      }
    }
    if (after !== undefined && start < after) continue;
    if (events.length === 48) return { events, nextTick: String(start) };
    events.push(event);
  }
  return { events };
}
