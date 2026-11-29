import {
  change,
  digitalLevel,
  fsPerSecond,
  requireLaneName,
  unsignedTick,
  type Capture,
} from "./capture.ts";

function csvFields(line: string): string[] {
  const fields = [];
  let position = 0;
  while (position <= line.length) {
    if (line[position] !== '"') {
      const separator = line.indexOf(",", position);
      const end = separator < 0 ? line.length : separator;
      const value = line.slice(position, end);
      if (value.includes('"')) throw new Error("Invalid CSV quote");
      fields.push(value.trim());
      position = end + 1;
      continue;
    }
    position++;
    let value = "";
    while (true) {
      const quote = line.indexOf('"', position);
      if (quote < 0) throw new Error("Unclosed CSV field");
      value += line.slice(position, quote);
      position = quote + 1;
      if (line[position] !== '"') break;
      value += '"';
      position++;
    }
    if (position < line.length && line[position] !== ",")
      throw new Error("Unexpected content after CSV field");
    fields.push(value.trim());
    position++;
  }
  return fields;
}

function secondsToFs(text: string) {
  const match = /^(-?)(\d{1,19})(?:\.(\d{1,15}))?$/.exec(text);
  if (!match || !match[2]) throw new Error("Invalid decimal CSV timestamp");
  const magnitude =
    BigInt(match[2]) * fsPerSecond + BigInt((match[3] ?? "").padEnd(15, "0"));
  return match[1] === "-" ? -magnitude : magnitude;
}

export function parseDigitalCsv(
  text: string,
  rate: bigint,
  signal: AbortSignal,
): Capture {
  if (rate <= 0n || rate > 1_000_000_000_000n)
    throw new Error("Invalid CSV sample rate");
  const lines = text.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  const header = csvFields(lines[0] ?? "");
  const index = header[0]?.toLowerCase();
  const timestamped = index === "time [s]";
  if (
    (!timestamped &&
      !["sample", "sample number", "sample index"].includes(index ?? "")) ||
    header.length < 2 ||
    header.length > 65
  )
    throw new Error("Invalid digital CSV header");
  const names = header.slice(1).map(requireLaneName);
  if (new Set(names).size !== names.length)
    throw new Error("Duplicate channel name");
  const lanes: Capture["lanes"] = names.map((name) => ({ name, changes: [] }));
  let start: bigint | undefined;
  let previous: bigint | undefined;
  for (const line of lines.slice(1)) {
    signal.throwIfAborted();
    if (!line.trim()) continue;
    const [position, ...levels] = csvFields(line);
    if (position === undefined || levels.length !== lanes.length)
      throw new Error("Invalid digital CSV row");
    const tick = timestamped ? secondsToFs(position) : unsignedTick(position);
    if (previous !== undefined && tick <= previous)
      throw new Error("Digital CSV source ticks must increase");
    start ??= tick;
    for (const [column, lane] of lanes.entries()) {
      if (!timestamped && previous !== undefined && tick > previous + 1n)
        change(lane.changes, previous + 1n, "x");
      change(lane.changes, tick, digitalLevel(levels[column] ?? ""));
    }
    previous = tick;
  }
  if (start === undefined || previous === undefined)
    throw new Error("Digital CSV is empty");
  return {
    kind: timestamped ? "timeCsv" : "sampleCsv",
    start,
    end: previous + (timestamped ? fsPerSecond / rate : 1n),
    tickFs: timestamped ? 1n : fsPerSecond,
    tickDivisor: timestamped ? 1n : rate,
    sampleRateHz: rate,
    lanes,
  };
}
