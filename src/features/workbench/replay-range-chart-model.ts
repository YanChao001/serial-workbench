import type { CaptureRecord } from "@serial-workbench/contracts";
import { parseU64, U64_MAX } from "@/lib/u64";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { ProtocolFieldError } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { chartReadingValue } from "./field-chart-model";
import { createFixedReceiveScan } from "./fixed-receive-frame-scan";

export const replayChartMaxFrames = 1_000_000;
const replayChartMaxBytes = 64 * 1024 * 1024;
export const replayChartWindow = 4096;

export type ReplayChartInput = {
  sourceKey: string;
  anchor: string;
  width: number;
  count: number;
  definition: string;
  format: FieldDefinitionFormat;
  field: string;
};

export type ReplayChartColumns = {
  values: Float64Array;
  firstRecords: BigUint64Array;
  lastRecords: BigUint64Array;
  breaks: Uint8Array;
  length: number;
  valid: number;
  boundary: boolean;
};

export function replayChartFrameCapacity(width: number) {
  if (!Number.isInteger(width) || width < 1 || width > 4096) return 0;
  return Math.min(
    replayChartMaxFrames,
    Math.floor(replayChartMaxBytes / width),
  );
}

export function createReplayChartScan(input: ReplayChartInput) {
  const anchor = parseU64(input.anchor);
  const { width, count } = input;
  if (
    anchor === undefined ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > replayChartFrameCapacity(width) ||
    anchor + BigInt(width * count) > U64_MAX
  )
    throw new Error("Invalid replay chart range");
  const { codec } = compileProtocolFieldDocument(
    input.definition,
    input.format,
  );
  if (codec.byteLength !== width)
    throw new Error("Replay chart frame width differs from field definition");

  const values = new Float64Array(count).fill(NaN);
  const firstRecords = new BigUint64Array(count);
  const lastRecords = new BigUint64Array(count);
  const breaks = new Uint8Array(count);
  const span = BigInt(width);
  let valid = 0;
  const scanner = createFixedReceiveScan(
    {
      sourceKey: input.sourceKey,
      anchor,
      width,
      frameLimit: count,
      byteLimit: width * count,
      endByte: anchor + BigInt(width * count),
    },
    (frame) => {
      const index = Number((frame.byteStart - anchor) / span);
      const firstRecord = parseU64(frame.firstRecord);
      const lastRecord = parseU64(frame.lastRecord);
      if (
        index >= count ||
        !firstRecord ||
        !lastRecord ||
        lastRecord < firstRecord
      )
        throw new Error("Replay chart frame has no record provenance");
      firstRecords[index] = firstRecord;
      lastRecords[index] = lastRecord;
      breaks[index] = Number(frame.breakBefore);

      try {
        const value = chartReadingValue(codec.decode(frame.bytes), input.field);
        if (value !== undefined) {
          values[index] = value;
          valid++;
        }
      } catch (error) {
        if (!(error instanceof ProtocolFieldError)) throw error;
      }
    },
  );

  function status() {
    const current = scanner.state();
    return {
      length: Number((current.coveredByte - anchor!) / span),
      stopped: current.stop !== undefined,
      boundary: current.stop === "boundary",
    };
  }

  return {
    push(records: readonly CaptureRecord[]) {
      for (const record of records) {
        const { entry, recordOrdinal } = record;
        if (entry.kind === "event")
          scanner.push({ kind: "source", event: entry.value }, recordOrdinal);
        if (entry.kind === "reader_gap")
          scanner.push({ kind: "reader_gap", gap: entry.value });
        if (scanner.state().stop) break;
      }
      return status();
    },
    result(): ReplayChartColumns {
      const { length, boundary } = status();
      return {
        values,
        firstRecords,
        lastRecords,
        breaks,
        length,
        valid,
        boundary,
      };
    },
  };
}

export function replayChartSegments(
  columns: ReplayChartColumns,
  start: number,
) {
  const end = Math.min(columns.length, start + replayChartWindow);
  const segments: { index: number; value: number }[][] = [];
  let current: (typeof segments)[number] | undefined;
  let scale = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let index = start; index < end; index++) {
    const value = columns.values[index]!;
    if (!Number.isFinite(value)) {
      current = undefined;
      continue;
    }
    if (!current || columns.breaks[index]) {
      current = [];
      segments.push(current);
    }
    current.push({ index, value });
    min = Math.min(min, value);
    max = Math.max(max, value);
    scale = Math.max(scale, Math.abs(value));
  }
  return { segments, min, max, scale: scale || 1, end };
}
