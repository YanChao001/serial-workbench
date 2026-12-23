import type { Translate } from "@/i18n/translate";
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

type Reading = { active: boolean; value: number; unit?: string };

// Keep the latest state first on a short banner, without losing a transient alarm.
export function thresholdMessage(
  t: Translate,
  field: string,
  latest: Reading,
  raised?: Reading,
) {
  const reading = (event: Reading) =>
    String(event.value) + (event.unit ? " " + event.unit : "");
  const state = t(
    latest.active ? "workbench.alarm.active" : "workbench.alarm.recovered",
  );
  const text = state + " · " + field + " " + reading(latest);
  return !latest.active && raised
    ? text + " (" + t("workbench.alarm.active") + " " + reading(raised) + ")"
    : text;
}

export function liveRecoveryBoundary(rule: LiveThreshold) {
  const { high, hysteresis } = upperRule(rule);
  const boundary = recoveryBoundary(high, hysteresis);
  const strict = boundary === high;
  return "low" in rule
    ? { value: -boundary, comparison: strict ? ">" : "≥" }
    : { value: boundary, comparison: strict ? "<" : "≤" };
}
