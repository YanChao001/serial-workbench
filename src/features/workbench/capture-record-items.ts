import type { CaptureRecord } from "@serial-workbench/contracts";
import type { HistoryStreamItem } from "@/lib/receive-history";
/** 原始 TX 事件与独立结算都携带回执。发送意图本身不能证明接纳。 */
export function captureReceipt({ entry }: CaptureRecord) {
  if (entry.kind === "tx_settlement") return entry.value.receipt;
  if (entry.kind === "event" && entry.value.kind === "tx")
    return entry.value.payload;
}

export function captureRecordItems(
  records: readonly CaptureRecord[],
  preserveRecordBoundaries = false,
): HistoryStreamItem[] {
  return records.flatMap<HistoryStreamItem>((record) =>
    record.entry.kind === "event"
      ? [
          {
            kind: "source",
            event: record.entry.value,
            ...(preserveRecordBoundaries && {
              displayRecord: record.recordOrdinal,
            }),
          },
        ]
      : record.entry.kind === "reader_gap"
        ? [{ kind: "reader_gap", gap: record.entry.value }]
        : [],
  );
}
