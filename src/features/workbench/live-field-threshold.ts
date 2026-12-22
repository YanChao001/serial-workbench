import {
  recoveryBoundary,
  upperRule,
  type LiveThreshold,
} from "../../../packages/plugin-sdk/examples/reference-automation/threshold-rule";
export {
  createLiveMonitor,
  validLiveThreshold,
  type LiveThreshold,
} from "../../../packages/plugin-sdk/examples/reference-automation/threshold-rule";

export function liveRecoveryBoundary(rule: LiveThreshold) {
  const { high, hysteresis } = upperRule(rule);
  const boundary = recoveryBoundary(high, hysteresis);
  const strict = boundary === high;
  return "low" in rule
    ? { value: -boundary, comparison: strict ? ">" : "≥" }
    : { value: boundary, comparison: strict ? "<" : "≤" };
}
