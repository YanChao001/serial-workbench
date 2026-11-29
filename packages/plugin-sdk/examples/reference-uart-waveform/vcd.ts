import {
  change,
  digitalLevel,
  requireLaneName,
  unsignedTick,
  type Capture,
  type Transition,
} from "./capture.ts";

const scales = new Map([
  ["s", 1_000_000_000_000_000n],
  ["ms", 1_000_000_000_000n],
  ["us", 1_000_000_000n],
  ["ns", 1_000_000n],
  ["ps", 1_000n],
  ["fs", 1n],
]);

export function parseVcd(text: string, signal: AbortSignal): Capture {
  const tokens = text.replace(/^\uFEFF/, "").match(/\S+/g) ?? [];
  let cursor = 0;
  function next() {
    return tokens[cursor++];
  }
  function block() {
    const parts = [];
    for (let token = next(); token !== "$end"; token = next()) {
      signal.throwIfAborted();
      if (!token) throw new Error("Unclosed VCD declaration");
      parts.push(token);
    }
    return parts;
  }
  const scopes: string[] = [];
  const lanes: Capture["lanes"] = [];
  const signals = new Map<string, Transition[]>();
  const names = new Set<string>();
  let tickFs: bigint | undefined;
  while (true) {
    signal.throwIfAborted();
    const token = next();
    if (!token) throw new Error("Missing VCD enddefinitions");
    const fields = block();
    if (token === "$enddefinitions") {
      if (fields.length || scopes.length)
        throw new Error("Invalid VCD enddefinitions");
      break;
    }
    switch (token) {
      case "$date":
      case "$version":
      case "$comment":
        break;
      case "$timescale": {
        const scale = /^(1|10|100)(s|ms|us|ns|ps|fs)$/.exec(fields.join(""));
        const unit = scales.get(scale?.[2] ?? "");
        if (!scale?.[1] || !unit || tickFs)
          throw new Error("Invalid VCD timescale");
        tickFs = BigInt(scale[1]) * unit;
        break;
      }
      case "$scope":
        if (fields.length !== 2 || !fields[1] || scopes.length >= 64)
          throw new Error("Invalid VCD scope");
        scopes.push(fields[1]);
        break;
      case "$upscope":
        if (fields.length || scopes.pop() === undefined)
          throw new Error("Invalid VCD upscope");
        break;
      case "$var": {
        const [type, width, code, name, ...indexTokens] = fields;
        if (!type || !width || !code || !name || !/^[1-9]\d*$/.test(width))
          throw new Error("Invalid VCD variable");
        if (
          width !== "1" ||
          ["real", "realtime", "string", "event"].includes(type)
        )
          break;
        const index = indexTokens.join(" ");
        if (index && !/^\[\s*-?\d+\s*(?::\s*-?\d+\s*)?\]$/.test(index))
          throw new Error("Invalid VCD variable index");
        const reference = name + index.replace(/\s+/g, "");
        const fullName = requireLaneName([...scopes, reference].join("."));
        if (names.has(fullName) || names.size >= 64)
          throw new Error("Invalid VCD channel list");
        names.add(fullName);
        const changes = signals.get(code) ?? [];
        signals.set(code, changes);
        lanes.push({ name: fullName, changes });
        break;
      }
      default:
        throw new Error("Unsupported VCD declaration");
    }
  }
  if (!tickFs || !lanes.length)
    throw new Error("VCD timescale or digital channels missing");
  let tick = 0n;
  let start: bigint | undefined;
  let enabled = true;
  let dumping = false;
  for (let token = next(); token; token = next()) {
    signal.throwIfAborted();
    if (token.startsWith("#")) {
      const time = unsignedTick(token.slice(1));
      if (dumping || time < tick) throw new Error("Invalid VCD time marker");
      tick = time;
      start ??= tick;
      continue;
    }
    if (token === "$comment") {
      block();
      continue;
    }
    if (token === "$end") {
      if (!dumping) throw new Error("Unexpected VCD end");
      dumping = false;
      continue;
    }
    if (["$dumpvars", "$dumpall", "$dumpoff", "$dumpon"].includes(token)) {
      if (dumping) throw new Error("Nested VCD dump command");
      dumping = true;
      if (token === "$dumpoff") {
        enabled = false;
        for (const changes of signals.values()) change(changes, tick, "x");
      } else if (token === "$dumpon") enabled = true;
      continue;
    }
    let level: string;
    let code: string | undefined;
    if (/^[01xz]/i.test(token)) {
      level = token[0] ?? "";
      code = token.slice(1);
    } else if (/^[brs]/i.test(token)) {
      level = token.slice(1);
      code = next();
    } else {
      throw new Error("Invalid VCD value change");
    }
    if (!code || !level) throw new Error("Incomplete VCD value change");
    start ??= tick;
    const changes = signals.get(code);
    if (enabled && changes) change(changes, tick, digitalLevel(level));
  }
  if (dumping || start === undefined || tick <= start)
    throw new Error("VCD has no complete time interval");
  return { kind: "vcd", start, end: tick, tickFs, tickDivisor: 1n, lanes };
}
