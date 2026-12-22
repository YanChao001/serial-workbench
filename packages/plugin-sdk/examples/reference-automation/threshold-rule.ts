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

// 对齐阈值与滞回的十进制位后再相减，避免 0.3 - 0.1 略小于 0.2。
// 仅在配置时计算，逐帧比较仍使用图表样本的数值精度。
export function recoveryBoundary(high: number, hysteresis: number) {
  if (!hysteresis) return high;
  function decimal(value: number) {
    const [coefficient, exponent = "0"] = String(value).split("e");
    const fraction = coefficient!.split(".")[1] ?? "";
    return {
      digits: BigInt(coefficient!.replace(".", "")),
      power: Number(exponent) - fraction.length,
    };
  }
  const a = decimal(high);
  const b = decimal(hysteresis);
  const power = Math.min(a.power, b.power);
  const aligned = (part: typeof a) =>
    part.digits * 10n ** BigInt(part.power - power);
  return Number(`${aligned(a) - aligned(b)}e${power}`);
}

// 有效样本计数与绘图频率无关。缺样打断连续性，不能作为恢复依据。
export function createThresholdMonitor(rule: ThresholdRule) {
  if (!validThreshold(rule)) throw new Error("Invalid threshold rule");
  const low = recoveryBoundary(rule.high, rule.hysteresis);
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

export type LiveThreshold =
  ThresholdRule | (Omit<ThresholdRule, "high"> & { low: number });

// 仅在比较时翻转下限与样本，图点、报警记录和通知始终使用原始字段值。
export function upperRule(rule: LiveThreshold): ThresholdRule {
  return "low" in rule ? { ...rule, high: -rule.low } : rule;
}

export function validLiveThreshold(rule: LiveThreshold) {
  return validThreshold(upperRule(rule));
}

export function createLiveMonitor(rule: LiveThreshold) {
  const monitor = createThresholdMonitor(upperRule(rule));
  return "low" in rule
    ? (value: number, gap: boolean) => monitor(-value, gap)
    : monitor;
}
