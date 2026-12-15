import { formatHex, parseHex } from "../../src/hex.ts";
import { simulateResponseFault, type ResponseFault } from "./response-fault.ts";

export const responseFaultFileMaxBytes = 16_384;

type Sample = {
  suite: string;
  case: string;
  round: number;
  step: number;
  source?: { kind: "csv" | "table"; row: number } | undefined;
  expectedHex: string;
  timeoutMs: number;
  fault: ResponseFault;
};

export type ResponseFaultFile = Sample & {
  version: 1;
  kind: "offline-response-fault";
  frames: { atMs: number; hex: string }[];
  outcome: ReturnType<typeof simulateResponseFault>["outcome"];
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function name(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 1 &&
    value.length <= 96 &&
    value.trim() === value
  );
}

function index(value: unknown, max: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= max
  );
}

function readFault(value: unknown): ResponseFault {
  if (record(value)) {
    const { kind, byte, bit, milliseconds } = value;
    if (kind === "drop" || kind === "duplicate") return { kind };
    if (kind === "delay" && typeof milliseconds === "number")
      return { kind, milliseconds };
    if (typeof byte === "number") {
      if (kind === "checksum") return { kind, byte };
      if (kind === "flip" && typeof bit === "number")
        return { kind, byte, bit };
    }
  }
  throw new Error("Invalid response fault");
}

export function createResponseFaultFile(input: Sample): ResponseFaultFile {
  return build(input);
}

function build(input: unknown): ResponseFaultFile {
  if (!record(input)) throw new Error("Invalid response sample");
  const {
    suite,
    case: caseName,
    round,
    step,
    source,
    expectedHex,
    timeoutMs,
  } = input;
  if (
    !name(suite) ||
    !name(caseName) ||
    !index(round, 16) ||
    !index(step, 64) ||
    typeof expectedHex !== "string" ||
    typeof timeoutMs !== "number"
  )
    throw new Error("Invalid response sample");
  let origin: Sample["source"];
  if (source !== undefined) {
    // 表格按本用例的轮次计数。CSV 有表头且单元格可以跨行，行号受套件字节上限约束。
    if (
      !record(source) ||
      (source.kind !== "csv" && source.kind !== "table") ||
      !index(source.row, source.kind === "table" ? round : 32_768) ||
      (source.kind === "csv" && source.row === 1)
    )
      throw new Error("Invalid response sample source");
    origin = { kind: source.kind, row: source.row };
  }
  const fault = readFault(input.fault);
  const expected = parseHex(expectedHex);
  const { frames, outcome } = simulateResponseFault(expected, timeoutMs, fault);
  return {
    version: 1,
    kind: "offline-response-fault",
    suite,
    case: caseName,
    round,
    step,
    ...(origin && { source: origin }),
    expectedHex: formatHex(expected),
    timeoutMs,
    fault,
    frames: frames.map(({ atMs, bytes }) => ({ atMs, hex: formatHex(bytes) })),
    outcome,
  };
}

// 只按重算出的固定结构向下比较，忽略对象字段顺序，保留帧顺序。
function matches(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected))
    return (
      Array.isArray(actual) &&
      expected.length === actual.length &&
      expected.every((item: unknown, i) => matches(actual[i], item))
    );
  if (record(expected))
    return (
      record(actual) &&
      Object.keys(expected).length === Object.keys(actual).length &&
      Object.entries(expected).every(([key, value]) =>
        matches(actual[key], value),
      )
    );
  return actual === expected;
}

export function parseResponseFaultFile(text: string): ResponseFaultFile {
  if (
    text.length > responseFaultFileMaxBytes ||
    new TextEncoder().encode(text).length > responseFaultFileMaxBytes
  )
    throw new RangeError("Response sample too large");
  const value: unknown = JSON.parse(text);
  const file = build(value);
  if (!matches(value, file)) throw new Error("Inconsistent response sample");
  return file;
}
