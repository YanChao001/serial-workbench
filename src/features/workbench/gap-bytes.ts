import type { DirectionalRange, StreamItem } from "@serial-workbench/contracts";

export type GapBytes = {
  rx: bigint;
  tx: bigint;
  known: boolean;
  unknown: boolean;
};
type Range = { start: bigint; end: bigint };

// 同一来源、同一方向的区间取并集。即使单个区间很短，绝对位置也可能超出安全整数。
function covered(ranges: Range[]) {
  ranges.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  let total = 0n,
    end = 0n;
  for (const range of ranges) {
    if (range.end <= end) continue;
    total += range.end - (range.start > end ? range.start : end);
    end = range.end;
  }
  return total;
}

function accumulator() {
  const rx: Range[] = [],
    tx: Range[] = [];
  let known = false,
    unknown = false;
  return {
    add(ranges?: readonly DirectionalRange[]) {
      // 明确的空数组表示只缺事件，未提供范围则无法推断字节数。
      if (!ranges) {
        unknown = true;
        return;
      }
      if (!ranges.length) known = true;
      for (const range of ranges) {
        const start = BigInt(range.start),
          end = BigInt(range.end);
        if (end < start) {
          unknown = true;
          continue;
        }
        known = true;
        (range.direction === "rx" ? rx : tx).push({ start, end });
      }
    },
    result(): GapBytes {
      return { rx: covered(rx), tx: covered(tx), known, unknown };
    },
  };
}

export function retainedGapBytes(items: readonly StreamItem[]) {
  const reader = accumulator(),
    source = accumulator();
  for (const item of items) {
    if (item.kind === "reader_gap") reader.add(item.gap.missingByteRanges);
    else if (item.event.kind === "gap") {
      const gap = item.event.payload;
      source.add(
        gap.knownExtent && gap.missingByteRange
          ? [gap.missingByteRange]
          : undefined,
      );
    }
  }
  return { reader: reader.result(), source: source.result() };
}
