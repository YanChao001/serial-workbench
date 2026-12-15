import { sampleStatistics } from "../../../packages/plugin-sdk/examples/reference-chart/sample-statistics";
import {
  chartValue,
  sharesChartSegment,
  type FieldChartFrame,
} from "./field-chart-model";

type TracePoint = Readonly<{ index: number; value: number }>;

/** 实时环形缓冲和回放列共用分段规则，横坐标保留绝对样本序号。 */
export function collectColumnTrace(
  values: Float64Array,
  breaks: Uint8Array,
  start: number,
  end: number,
) {
  const segments: TracePoint[][] = [];
  let segment: TracePoint[] | undefined;
  let min = Infinity;
  let validCount = 0;
  let max = -Infinity;
  for (let index = start; index < end; index++) {
    const slot = index % values.length;
    const value = values[slot]!;
    if (!Number.isFinite(value)) {
      segment = undefined;
      continue;
    }
    if (!segment || breaks[slot]) {
      segment = [];
      segments.push(segment);
    }
    segment.push({ index, value });
    validCount++;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  const scale = segments.length ? Math.max(Math.abs(min), Math.abs(max)) : 0;
  return { segments, min, max, scale: scale || 1, end, validCount };
}

export function collectFieldTrace(
  entries: readonly FieldChartFrame[],
  start: number,
  field: string | undefined,
  frameWidth: number | undefined,
) {
  const segments: TracePoint[][] = [];
  const validValues: number[] = [];
  let segment: TracePoint[] | undefined;
  if (field !== undefined) {
    for (let index = start; index < entries.length; index++) {
      const entry = entries[index]!;
      const value = chartValue(entry, field);
      if (value === undefined) {
        segment = undefined;
        continue;
      }
      if (!segment || !sharesChartSegment(entries[index - 1]!, entry)) {
        segment = [];
        segments.push(segment);
      }
      segment.push({ index, value });
      validValues.push(value);
    }
  }

  const first = entries[start];
  const last = entries.at(-1);
  const recognizedCount = BigInt(entries.length - start);
  const expectedCount =
    frameWidth !== undefined && first && last
      ? (BigInt(last.frame.byteStart) - BigInt(first.frame.byteStart)) /
          BigInt(frameWidth) +
        1n
      : recognizedCount;
  return {
    segments,
    statistics: {
      ...sampleStatistics(validValues, expectedCount),
      unavailable: recognizedCount - BigInt(validValues.length),
      missingPositions: expectedCount - recognizedCount,
    },
  };
}

// LTTB 的首末点各占一桶。中间各桶选取与前一选点及下一桶重心形成最大面积的原始点。
function sampleSegment(
  points: readonly TracePoint[],
  interiorBudget: number,
  scale: number,
): readonly TracePoint[] {
  const interior = points.length - 2;
  if (interiorBudget >= interior) return points;
  const first = points[0]!;
  const last = points.at(-1)!;
  if (!interiorBudget) return [first, last];

  const selected = [first];
  let anchor = first;
  for (let bucket = 0; bucket < interiorBudget; bucket++) {
    const start = 1 + Math.floor((bucket * interior) / interiorBudget);
    const end = 1 + Math.floor(((bucket + 1) * interior) / interiorBudget);
    const nextEnd =
      bucket + 1 === interiorBudget
        ? points.length
        : 1 + Math.floor(((bucket + 2) * interior) / interiorBudget);
    let nextIndex = 0;
    let nextValue = 0;
    for (let index = end; index < nextEnd; index++) {
      const point = points[index]!;
      nextIndex += point.index;
      nextValue += point.value / scale;
    }
    const anchorValue = anchor.value / scale;
    const nextDx = nextIndex / (nextEnd - end) - anchor.index;
    const nextDy = nextValue / (nextEnd - end) - anchorValue;
    let best = points[start]!;
    let bestArea = -1;
    for (let index = start; index < end; index++) {
      const point = points[index]!;
      const area = Math.abs(
        (point.index - anchor.index) * nextDy -
          (point.value / scale - anchorValue) * nextDx,
      );
      if (area > bestArea) {
        best = point;
        bestArea = area;
      }
    }
    selected.push(best);
    anchor = best;
  }
  selected.push(last);
  return selected;
}

export function sampleFieldTrace(
  segments: readonly (readonly TracePoint[])[],
  budget: number,
  scale: number,
) {
  let endpoints = 0;
  let interior = 0;
  for (const segment of segments) {
    endpoints += Math.min(segment.length, 2);
    interior += Math.max(segment.length - 2, 0);
  }
  if (endpoints + interior <= budget) return segments;

  // 各连续段保留边界。其余名额按中间点数分配，缺口过多时边界优先。
  const available = Math.max(0, budget - endpoints);
  let seen = 0;
  let used = 0;
  return segments.map((segment) => {
    if (segment.length <= 2) return segment;
    seen += segment.length - 2;
    const cumulative = Math.floor((seen * available) / interior);
    const sampled = sampleSegment(segment, cumulative - used, scale);
    used = cumulative;
    return sampled;
  });
}
