// 表格保留可往返的数值。统计和刻度控制有效位数，避免微小量被固定小数位舍入为零。
function formatter(locale: string, digits: number, threshold: number) {
  const options = { maximumSignificantDigits: digits };
  const decimal = new Intl.NumberFormat(locale, options);
  const scientific = new Intl.NumberFormat(locale, {
    ...options,
    notation: "scientific",
  });
  return (value: number) => {
    const magnitude = Math.abs(value);
    if (magnitude === 0) return "0";
    // 向上舍入的最大浮点数再读回时会变成 Infinity。
    if (magnitude >= 1e308) return value.toExponential();
    return (
      magnitude < threshold || magnitude >= 1e9 ? scientific : decimal
    ).format(value);
  };
}

export function voltageFormats(locale: string) {
  return {
    reading: formatter(locale, 17, 1e-6),
    detail: formatter(locale, 8, 1e-6),
    tick: formatter(locale, 5, 1e-3),
  };
}

export function voltageScale(
  low: number,
  high: number,
  { reading, tick }: ReturnType<typeof voltageFormats>,
) {
  if (low === high) {
    return {
      labels: [reading(low)],
      position: (_value: number) => 0.5,
    };
  }

  // 异号极值之差可能溢出。仅在这时减半，保留其余量程的细微变化。
  const divisor = Number.isFinite(high - low) ? 1 : 2;
  const start = low / divisor;
  const span = high / divisor - start;
  const position = (value: number) => (value / divisor - start) / span;
  const values = [
    low,
    ...[0.25, 0.5, 0.75].map((fraction) => (start + span * fraction) * divisor),
    high,
  ];
  // 相邻浮点数之间不一定有可表示的刻度。优先增加精度，仍重复时只标两端。
  let labels = values.map(tick);
  if (new Set(labels).size !== labels.length) labels = values.map(reading);
  if (new Set(labels).size !== labels.length)
    labels = [reading(low), reading(high)];
  return { labels, position };
}
