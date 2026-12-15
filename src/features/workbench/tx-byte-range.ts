import type { ByteRange } from "@serial-workbench/contracts";

// 回执范围相对单次写入，发送流与源文件各有独立的起点。
export function absoluteByteRange(base: bigint, range: ByteRange) {
  return { start: base + BigInt(range.start), end: base + BigInt(range.end) };
}
