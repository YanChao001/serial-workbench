import {
  ContractValidationError,
  type CaptureRecord,
  type ReplayArchiveRange,
  type ReplayReadParams,
  type ReplayReadResult,
  type ReplayRecord,
} from "@serial-workbench/contracts";
import { parseU64 } from "@/lib/u64";

export const ARCHIVE_PAGE_RECORDS = 100;

export type ReplayReader = (
  params: ReplayReadParams,
  signal?: AbortSignal,
) => Promise<ReplayReadResult>;

export type ReplayRecordReader = (
  record: Extract<ReplayRecord, { kind: "reference" }>,
  signal?: AbortSignal,
) => Promise<CaptureRecord>;

export type ArchivePage = {
  result: ReplayReadResult;
  first: bigint;
  total: bigint;
  request: number;
  range: ReplayArchiveRange;
};

export function checkedArchivePage(
  range: ReplayArchiveRange,
  result: ReplayReadResult,
  request: number,
): ArchivePage {
  const total = parseU64(result.archiveTotalRecords);
  const next = parseU64(result.nextRecord);
  const pivot = parseU64(range.record);
  const count = result.records.length;
  const first = (next ?? 0n) - BigInt(count);
  if (
    total === undefined ||
    next === undefined ||
    pivot === undefined ||
    first < 1n ||
    next > total + 1n ||
    count > ARCHIVE_PAGE_RECORDS ||
    result.records.filter(({ kind }) => kind === "reference").length > 1 ||
    result.playback ||
    result.atEnd !== (next === total + 1n) ||
    (range.kind === "from"
      ? first !== pivot || (count === 0 && !result.atEnd)
      : next !== pivot || (count === 0 && pivot !== 1n)) ||
    result.records.some(
      (entry, index) =>
        parseU64(
          entry.kind === "inline"
            ? entry.record.recordOrdinal
            : entry.recordOrdinal,
        ) !==
        first + BigInt(index),
    )
  )
    throw new ContractValidationError("Replay archive page changed");
  return { result, first, total, request, range };
}
