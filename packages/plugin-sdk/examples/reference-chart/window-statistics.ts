import { sampleStatistics } from "./sample-statistics.ts";

// Neumaier 补偿求和保留正负大值抵消后的小信号。只有可能溢出时才按二的幂缩小，
// 避免除以峰值使另一数量级的样本提前下溢。
function compensatedMean(values: readonly number[], peak: number) {
  const divisor =
    peak > Number.MAX_VALUE / values.length
      ? 2 ** Math.ceil(Math.log2(values.length))
      : 1;
  let sum = 0;
  let correction = 0;
  for (const value of values) {
    const term = value / divisor;
    const next = sum + term;
    correction +=
      Math.abs(sum) >= Math.abs(term) ? sum - next + term : term - next + sum;
    sum = next;
  }
  return (sum + correction) / (values.length / divisor);
}

// 先减去直流偏置再按量程缩放，避免极小波动在平方时下溢。
// 在 [0, 1] 内按 Welford 公式累计，避免均值舍入到相邻读数后夸大微小波动。
function centeredMoments(
  values: readonly number[],
  minimum: number,
  span: number,
) {
  let mean = 0;
  let squaredDifferences = 0;
  for (const [index, value] of values.entries()) {
    const relative = (value - minimum) / span;
    const delta = relative - mean;
    mean += delta / (index + 1);
    squaredDifferences += delta * (relative - mean);
  }
  return {
    average: minimum + mean * span,
    deviation: Math.sqrt(squaredDifferences / values.length) * span,
  };
}

export function windowStatistics(
  values: readonly number[],
  expectedCount: bigint,
) {
  const result = sampleStatistics(values, expectedCount);
  const { metrics } = result;
  if (!metrics) return result;
  // 保留 0.1.3 依赖的原统计模块。当前窗口分别处理异号抵消与直流上的小幅波动。
  const { minimum, maximum } = metrics;
  const peak = Math.max(-minimum, maximum);
  const span = maximum - minimum;
  if (minimum < 0 && maximum > 0) {
    metrics.average = compensatedMean(values, peak);
  } else if (span > 0 && span <= peak * Math.sqrt(Number.EPSILON)) {
    // 量程比峰值小到只剩约一半有效位时，按峰值归一化已影响八位统计读数。
    Object.assign(metrics, centeredMoments(values, minimum, span));
  }
  return result;
}
