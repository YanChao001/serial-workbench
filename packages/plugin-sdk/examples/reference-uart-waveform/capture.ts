export type Level = "0" | "1" | "x";
export type Transition = { tick: bigint; level: Level };
export type Lane = { name: string; changes: Transition[] };
export type Capture = {
  kind: "vcd" | "sampleCsv" | "timeCsv";
  start: bigint;
  end: bigint;
  tickFs: bigint;
  tickDivisor: bigint;
  sampleRateHz?: bigint;
  lanes: Lane[];
};

export const fsPerSecond = 1_000_000_000_000_000n;
export const maxCaptureBytes = 384 * 1024;
const maxU64 = (1n << 64n) - 1n;

export function unsignedTick(text: string) {
  if (!/^\d{1,20}$/.test(text)) throw new Error("Invalid source tick");
  const tick = BigInt(text);
  if (tick > maxU64) throw new Error("Source tick exceeds u64");
  return tick;
}

export function digitalLevel(text: string): Level {
  if (text === "0" || text === "1") return text;
  if (/^[xz]$/i.test(text)) return "x";
  throw new Error("Invalid digital level");
}

export function change(changes: Transition[], tick: bigint, level: Level) {
  if (changes.at(-1)?.tick === tick) changes.pop();
  if ((changes.at(-1)?.level ?? "x") !== level) changes.push({ tick, level });
}

export function requireLaneName(name: string) {
  if (!name || name.length > 160) throw new Error("Invalid channel name");
  return name;
}
