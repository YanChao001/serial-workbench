import type {
  ByteRange,
  DirectionalRange,
  ReaderGap,
  SourceGap,
} from "@serial-workbench/contracts";
import type { CaptureProvenanceLabels } from "./capture-provenance-labels";

export function interval({ start, end }: ByteRange) {
  return `[${start}, ${end})`;
}

export function directionalRange(range: DirectionalRange) {
  return range.direction.toUpperCase() + " " + interval(range);
}

// 回看录制或历史快照时，事件序号和字节偏移属于不同的坐标。
export function historicalGapText(
  gap: ReaderGap | SourceGap,
  labels: CaptureProvenanceLabels,
) {
  const parts: string[] = [labels.gapReasons[gap.reason]];
  if (gap.missingEventRange)
    parts.push(labels.missingEvents + " " + interval(gap.missingEventRange));
  if ("knownExtent" in gap) {
    const bytes = gap.missingByteRange;
    const direction = gap.direction ? gap.direction.toUpperCase() + " " : "";
    parts.push(
      labels.bytes +
        " " +
        (bytes ? directionalRange(bytes) : direction + labels.unknown),
    );
  } else {
    const ranges = gap.missingByteRanges;
    // 正文行最多预览两段，录制来源详情保留完整列表。
    const bytes =
      ranges === undefined
        ? labels.unknown
        : ranges.length === 0
          ? "0 B"
          : ranges.slice(0, 2).map(directionalRange).join(" · ") +
            (ranges.length > 2 ? " +" + (ranges.length - 2) : "");
    parts.push(labels.bytes + " " + bytes);
  }
  return parts.join(" · ");
}
