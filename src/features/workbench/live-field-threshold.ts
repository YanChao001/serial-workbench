import {
  createThresholdMonitor,
  recoveryBoundary,
  validThreshold,
  type ThresholdRule,
} from "../../../packages/plugin-sdk/examples/reference-automation/threshold-rule";

export type LiveThreshold =
  ThresholdRule | (Omit<ThresholdRule, "high"> & { low: number });

// 仅在比较时翻转下限与样本，图点、报警记录和通知始终使用原始字段值。
function upperRule(rule: LiveThreshold): ThresholdRule {
  return "low" in rule ? { ...rule, high: -rule.low } : rule;
}

export function validLiveThreshold(rule: LiveThreshold) {
  return validThreshold(upperRule(rule));
}

export function liveRecoveryBoundary(rule: LiveThreshold) {
  const { high, hysteresis } = upperRule(rule);
  const boundary = recoveryBoundary(high, hysteresis);
  const strict = boundary === high;
  return "low" in rule
    ? { value: -boundary, comparison: strict ? ">" : "≥" }
    : { value: boundary, comparison: strict ? "<" : "≤" };
}

export function createLiveMonitor(rule: LiveThreshold) {
  const monitor = createThresholdMonitor(upperRule(rule));
  return "low" in rule
    ? (value: number, gap: boolean) => monitor(-value, gap)
    : monitor;
}
