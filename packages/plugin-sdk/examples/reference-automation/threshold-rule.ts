export type ThresholdRule = {
  field: string;
  high: number;
  hysteresis: number;
  consecutive: number;
};

export function validThreshold(rule: ThresholdRule) {
  return (
    rule.field.length > 0 &&
    Number.isFinite(rule.high) &&
    Number.isFinite(rule.hysteresis) &&
    rule.hysteresis >= 0 &&
    Number.isFinite(rule.high - rule.hysteresis) &&
    Number.isInteger(rule.consecutive) &&
    rule.consecutive >= 1 &&
    rule.consecutive <= 10000
  );
}

// 有效样本计数与绘图频率无关。缺样打断连续性，不能作为恢复依据。
export function createThresholdMonitor(rule: ThresholdRule) {
  if (!validThreshold(rule)) throw new Error("Invalid threshold rule");
  const low = rule.high - rule.hysteresis;
  let active = false;
  let count = 0;
  return (value: number, discontinuity: boolean): boolean | undefined => {
    if (discontinuity) count = 0;
    if (
      !Number.isFinite(value) ||
      !(active ? value < rule.high && value <= low : value >= rule.high)
    ) {
      count = 0;
      return;
    }
    if (++count < rule.consecutive) return;
    count = 0;
    active = !active;
    return active;
  };
}
