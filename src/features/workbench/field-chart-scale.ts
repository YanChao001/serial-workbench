import { voltageFormats } from "../../../packages/plugin-sdk/examples/reference-chart/voltage-scale";

export function fieldChartNumbers(language: string) {
  const { reading, detail } = voltageFormats(language);
  return { reading, detail, count: new Intl.NumberFormat(language) };
}

// 三种帧图共用 640 单位宽的绘图区，两端各留 16，与点击选帧的反变换一致。
export function chartFrameX(index: number, start: number, end: number) {
  return 16 + ((index - start) * 608) / Math.max(end - start - 1, 1);
}

// 长录制的缺失帧占据横坐标，按已识别帧绘图时则标在相邻点之间。
export function chartGapPath(
  start: number,
  end: number,
  position: (index: number) => number | undefined,
) {
  let markers = "";
  let lastX = -1;
  for (let i = start; i < end; i++) {
    const index = position(i);
    if (index === undefined) continue;
    const at = Math.round(chartFrameX(index, start, end));
    if (at !== lastX) markers += `M${at} 4v152`;
    lastX = at;
  }
  return markers;
}

export function xyAxis(values: readonly number[], first: number, last: number) {
  const min = Math.min(...values);
  const max = Math.max(...values);
  return { min, max, position: fieldAxis(min, max, first, last) };
}

export function fieldAxis(
  low: number,
  high: number,
  first: number,
  last: number,
) {
  if (low === high) return (_value: number) => (first + last) / 2;
  // 先作差保留大偏置下的微小变化。只有异号极值相减溢出时才缩小量程。
  const divisor = Number.isFinite(high - low) ? 1 : 2;
  const start = low / divisor;
  const span = high / divisor - start;
  return (value: number) =>
    first + ((value / divisor - start) / span) * (last - first);
}
