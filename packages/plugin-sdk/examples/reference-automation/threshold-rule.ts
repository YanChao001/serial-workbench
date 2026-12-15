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

// 数值上限受限于安全整数范围，只有很小的小数会使用科学记数法。
export function thresholdDecimal(high: number): string {
  const [coefficient, exponent] = String(Math.abs(high)).split("e-");
  const fraction = coefficient!.split(".")[1] ?? "";
  if (Number(exponent ?? 0) + fraction.length > 18)
    throw new Error("Threshold requires at most 18 decimal places");
  if (!exponent) return String(high);
  const digits = coefficient!.replace(".", "");
  return (
    (high < 0 ? "-" : "") + "0." + "0".repeat(Number(exponent) - 1) + digits
  );
}

export function parseThresholdCondition(input: Record<string, unknown>) {
  const { kind, fieldId, high, consecutive } = input;
  if (
    kind !== "threshold" ||
    Object.keys(input).some(
      (key) =>
        !["kind", "definition", "fieldId", "high", "consecutive"].includes(key),
    ) ||
    input.definition === undefined ||
    typeof fieldId !== "string" ||
    typeof high !== "number" ||
    Math.abs(high) > Number.MAX_SAFE_INTEGER ||
    typeof consecutive !== "number" ||
    !validThreshold({ field: fieldId, high, hysteresis: 0, consecutive })
  )
    throw new Error("Invalid threshold condition");
  thresholdDecimal(high);
  return { fieldId, high, consecutive };
}

export function createConsecutiveMatch(required: number) {
  let count = 0;
  return (matches: boolean, discontinuity = false) => {
    if (discontinuity || !matches) count = 0;
    if (!matches || ++count < required) return false;
    count = 0;
    return true;
  };
}

// 有效样本计数与绘图频率无关。缺样打断连续性，不能作为恢复依据。
export function createThresholdMonitor(rule: ThresholdRule) {
  if (!validThreshold(rule)) throw new Error("Invalid threshold rule");
  const low = rule.high - rule.hysteresis;
  let active = false;
  const confirm = createConsecutiveMatch(rule.consecutive);
  return (value: number, discontinuity: boolean): boolean | undefined => {
    const matches =
      Number.isFinite(value) &&
      (active ? value < rule.high && value <= low : value >= rule.high);
    if (!confirm(matches, discontinuity)) return;
    active = !active;
    return active;
  };
}
