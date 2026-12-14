import { voltageFormats } from "../../../packages/plugin-sdk/examples/reference-chart/voltage-scale";

export function fieldChartNumbers(language: string) {
  const { reading, detail } = voltageFormats(language);
  return { reading, detail, count: new Intl.NumberFormat(language) };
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
