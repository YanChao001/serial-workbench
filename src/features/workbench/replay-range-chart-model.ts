import type { CaptureRecord } from "@serial-workbench/contracts";
import { parseU64, U64_MAX } from "@/lib/u64";
import {
  compileProtocolFieldDocument,
  type FieldDefinitionFormat,
} from "../../../packages/plugin-sdk/examples/reference-framing/protocol-field-document";
import { compileChartSampler } from "./field-chart-model";
import { collectColumnTrace } from "./field-chart-trace";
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
  firstMissing?: number;
  completeFrames: number;
  checksumFailures: number;
  decodeFailures: number;
  valid: number;
  boundary: boolean;
};

export function replayChartFrameCapacity(width: number, anchor = 0n) {
  if (!Number.isInteger(width) || width < 1 || width > 4096) return 0;
  if (anchor < 0n || anchor > U64_MAX) return 0;
  return Math.min(
    Number((U64_MAX - anchor) / BigInt(width)),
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
    count > replayChartFrameCapacity(width, anchor)
  )
    throw new Error("Invalid replay chart range");
  const document = compileProtocolFieldDocument(input.definition, input.format);
  if (document.codec.byteLength !== width)
    throw new Error("Replay chart frame width differs from field definition");

  const sample = compileChartSampler(document, [input.field]);
  const reading = new Float64Array(1);
  const values = new Float64Array(count).fill(NaN);
  const firstRecords = new BigUint64Array(count);
  const lastRecords = new BigUint64Array(count);
  const breaks = new Uint8Array(count);
  const span = BigInt(width);
  let completeFrames = 0;
  let checksumFailures = 0;
  let decodeFailures = 0;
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

      completeFrames++;
      const failure = sample(frame.bytes, reading);
      if (failure === "checksum") checksumFailures++;
      else if (failure === "decode") decodeFailures++;
      const value = reading[0]!;
      values[index] = value;
      if (Number.isFinite(value)) valid++;
    },
  );

  function status() {
    const current = scanner.state();
    return {
      // 仅统计已扫描至完整边界的帧位。跳过的整帧占位，末尾残帧和未扫描区间不占位。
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
        completeFrames,
        // 有完整来源的帧记录号从 1 开始。只查实际覆盖区间，校验失败仍保留来源。
        firstMissing:
          length > completeFrames
            ? firstRecords.subarray(0, length).indexOf(0n)
            : undefined,
        checksumFailures,
        decodeFailures,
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
  return collectColumnTrace(columns.values, columns.breaks, start, end);
}
