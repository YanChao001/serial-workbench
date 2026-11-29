import {
  CHECKSUM_WIDTHS,
  checksumBytes,
  type ChecksumAlgorithm,
  type ChecksumOrder,
} from "../../src/wire-checksum.ts";
import { ProtocolFieldError } from "../reference-framing/protocol-fields.ts";
import { protocolDrafts } from "./protocol-draft.ts";

export const maxLearningSamples = 16;
export const maxLearningFrameBytes = 4096;
const maxLearningPrefixBytes = 32;
const maxLearningTrailingBytes = 4;

type Sample = { index: number; bytes: Uint8Array };
type Location = { anchor: "start" | "end"; offset: number; width: number };
type Clue = Location &
  (
    | { kind: "constant" | "text" | "counter" }
    | { kind: "length"; order: ChecksumOrder; adjustment: number }
    | { kind: "enum"; values: number[] }
    | {
        kind: "checksum";
        order: ChecksumOrder;
        algorithm: ChecksumAlgorithm;
        coverageStart: number;
      }
  );

export type ProtocolCandidate = Clue & {
  evidence: { sample: number; start: number; end: number; hex: string }[];
};

function fieldStart(field: Location, byteLength: number) {
  return field.anchor === "start"
    ? field.offset
    : byteLength - field.offset - field.width;
}

function hex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}

function terminalConstant(
  samples: readonly Sample[],
  limit: number,
  anchor: Location["anchor"],
) {
  let size = 0;
  while (size < limit) {
    const valueAt = ({ bytes }: Sample) =>
      bytes[anchor === "start" ? size : bytes.length - 1 - size];
    const value = valueAt(samples[0]!);
    if (!samples.every((sample) => valueAt(sample) === value)) break;
    size++;
  }
  return size;
}

function readInteger(
  bytes: Uint8Array,
  start: number,
  width: number,
  order: ChecksumOrder,
) {
  let result = 0;
  for (let index = 0; index < width; index++) {
    const offset = order === "little" ? width - 1 - index : index;
    result = result * 256 + bytes[start + offset]!;
  }
  return result;
}

function lengths(
  samples: readonly Sample[],
  prefix: number,
  signal: AbortSignal,
) {
  const candidates: Clue[] = [];
  if (new Set(samples.map(({ bytes }) => bytes.length)).size < 3)
    return candidates;
  for (const width of [1, 2, 4]) {
    const orders =
      width === 1 ? (["big"] as const) : (["big", "little"] as const);
    for (let offset = 0; offset + width <= prefix; offset++) {
      signal.throwIfAborted();
      for (const order of orders) {
        const differences = samples.map(
          ({ bytes }) =>
            bytes.length - readInteger(bytes, offset, width, order),
        );
        const adjustment = differences[0]!;
        if (
          adjustment >= 0 &&
          differences.every((value) => value === adjustment)
        )
          candidates.push({
            kind: "length",
            anchor: "start",
            offset,
            width,
            order,
            adjustment,
          });
      }
    }
  }
  return candidates;
}

function checksums(
  samples: readonly Sample[],
  shortest: number,
  header: number,
  trailer: number,
  signal: AbortSignal,
) {
  const candidates: Clue[] = [];
  const algorithms = ["sum", "xor", "modbus", "ccitt", "crc32"] as const;
  for (let offset = 0; offset <= trailer; offset++) {
    for (const algorithm of algorithms) {
      const width = CHECKSUM_WIDTHS[algorithm];
      const position = { anchor: "end" as const, offset, width };
      const orders =
        width === 1 ? (["big"] as const) : (["big", "little"] as const);
      for (const coverageStart of header === 0 ? [0] : [0, header]) {
        if (coverageStart >= fieldStart(position, shortest)) continue;
        const parts = samples.map(({ bytes }) => {
          const start = fieldStart(position, bytes.length);
          return {
            data: bytes.subarray(coverageStart, start),
            observed: bytes.subarray(start, start + width),
          };
        });
        const matchingOrders = orders.filter((order) => {
          signal.throwIfAborted();
          return parts.every(({ data, observed }) =>
            checksumBytes(data, algorithm, order).every(
              (byte, index) => byte === observed[index],
            ),
          );
        });
        if (
          !matchingOrders.length ||
          new Set(parts.map(({ observed }) => hex(observed))).size < 2 ||
          new Set(parts.map(({ data }) => hex(data))).size < 3
        )
          continue;
        for (const order of matchingOrders)
          candidates.push({
            ...position,
            kind: "checksum",
            algorithm,
            order,
            coverageStart,
          });
      }
    }
  }
  return candidates;
}

function scanFields(
  samples: readonly Sample[],
  limit: number,
  structural: readonly Clue[],
  signal: AbortSignal,
) {
  const isCovered = (offset: number) =>
    structural.some((field) =>
      samples.some(({ bytes }) => {
        const start = fieldStart(field, bytes.length);
        return offset >= start && offset < start + field.width;
      }),
    );
  const valuesAt = (offset: number) =>
    samples.map(({ bytes }) => bytes[offset]!);
  const constantAt = (offset: number) => new Set(valuesAt(offset)).size === 1;
  const textAt = (offset: number) =>
    valuesAt(offset).every((value) => value >= 32 && value <= 126);
  const candidates: Clue[] = [];
  for (let offset = 0; offset < limit;) {
    signal.throwIfAborted();
    if (isCovered(offset)) {
      offset++;
      continue;
    }
    const position = { anchor: "start" as const, offset, width: 1 };
    const values = valuesAt(offset);
    const counts = new Map<number, number>();
    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
    if (counts.size === 1) {
      let end = offset + 1;
      while (end < limit && !isCovered(end) && constantAt(end)) end++;
      candidates.push({ ...position, kind: "constant", width: end - offset });
      offset = end;
      continue;
    }
    if (
      values.every(
        (value, index) =>
          index === 0 || value === ((values[index - 1]! + 1) & 255),
      )
    ) {
      candidates.push({ ...position, kind: "counter" });
    } else if (
      counts.size <= 8 &&
      [...counts.values()].every((count) => count >= 2)
    ) {
      candidates.push({
        ...position,
        kind: "enum",
        values: [...counts.keys()].sort((a, b) => a - b),
      });
    } else if (textAt(offset)) {
      let end = offset + 1;
      while (end < limit && !isCovered(end) && textAt(end)) end++;
      if (end - offset >= 3) {
        candidates.push({ ...position, kind: "text", width: end - offset });
        offset = end;
        continue;
      }
    }
    offset++;
  }
  return candidates;
}

export function inferProtocol(
  samples: readonly Uint8Array[],
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  if (samples.length === 0 || samples.length > maxLearningSamples)
    throw new ProtocolFieldError("samples", "Expected 1 to 16 complete frames");
  const distinct = new Map<string, Sample>();
  for (const [index, bytes] of samples.entries()) {
    if (bytes.length === 0 || bytes.length > maxLearningFrameBytes)
      throw new ProtocolFieldError(`samples[${index}]`, "Invalid frame size");
    const key = hex(bytes);
    if (!distinct.has(key)) distinct.set(key, { index: index + 1, bytes });
  }
  const frames = [...distinct.values()];
  const result = {
    distinctSamples: frames.length,
    duplicateSamples: samples.length - frames.length,
    samples: frames.map(({ index, bytes }) => ({
      index,
      byteLength: bytes.length,
    })),
  };
  if (frames.length < 3)
    return {
      ...result,
      status: "insufficient" as const,
      candidates: [],
      drafts: [],
    };

  const shortest = Math.min(...frames.map(({ bytes }) => bytes.length));
  const prefix = Math.min(shortest, maxLearningPrefixBytes);
  const header = terminalConstant(frames, prefix, "start");
  const trailer = terminalConstant(
    frames,
    Math.min(shortest - header, maxLearningTrailingBytes),
    "end",
  );
  const structural = [
    ...lengths(frames, prefix, signal),
    ...checksums(frames, shortest, header, trailer, signal),
  ];
  const clues = [
    ...structural,
    ...scanFields(
      frames,
      Math.min(prefix, shortest - trailer),
      structural,
      signal,
    ),
  ];
  if (
    trailer &&
    !structural.some(
      (candidate) => candidate.anchor === "end" && candidate.offset < trailer,
    )
  )
    clues.push({ kind: "constant", anchor: "end", offset: 0, width: trailer });
  const candidates: ProtocolCandidate[] = clues.map((clue) => ({
    ...clue,
    evidence: frames.map(({ index, bytes }) => {
      const start = fieldStart(clue, bytes.length);
      const end = start + clue.width;
      return {
        sample: index,
        start,
        end,
        hex: hex(bytes.subarray(start, end)),
      };
    }),
  }));
  return {
    ...result,
    status: "analyzed" as const,
    candidates,
    drafts: protocolDrafts(result.samples, candidates),
  };
}
