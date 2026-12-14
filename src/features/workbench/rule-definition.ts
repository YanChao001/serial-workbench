import { formatHex } from "@serial-workbench/host-client";
import {
  parseRuleRequestHex,
  parseRuleResponseDelay,
} from "../../../packages/plugin-sdk/examples/reference-automation/rule-response.ts";
import { isRecord } from "@/lib/settings-model";

export const ruleDefinitionLimit = 32_768;

export function inspectRuleDefinition(definition: string) {
  if (!definition.trim() || definition.length > ruleDefinitionLimit) return;
  try {
    const value: unknown = JSON.parse(definition);
    if (
      !isRecord(value) ||
      value.version !== 1 ||
      !isRecord(value.condition) ||
      !isRecord(value.effect)
    )
      return;
    const { kind } = value.condition;
    if (kind !== "regex" && kind !== "field" && kind !== "hex") return;
    if (
      kind === "hex" &&
      (value.startAtBoundary !== true ||
        Object.keys(value.condition).some(
          (key) => key !== "kind" && key !== "hex",
        ))
    )
      return;
    const requestHex =
      kind === "hex"
        ? formatHex(parseRuleRequestHex(value.condition.hex))
        : undefined;
    const effect = value.effect.kind;
    if (effect !== "notify" && effect !== "send" && effect !== "action") return;
    const observationMs = value.observationMs ?? 30_000;
    if (
      typeof observationMs !== "number" ||
      !Number.isInteger(observationMs) ||
      observationMs < 50 ||
      observationMs > 120_000
    )
      return;
    if (effect === "send") {
      const { bytesBase64, responseDelayMs } = value.effect;
      if (
        Object.keys(value.effect).some(
          (key) => !["kind", "bytesBase64", "responseDelayMs"].includes(key),
        ) ||
        typeof bytesBase64 !== "string" ||
        bytesBase64.length > 344
      )
        return;
      const response = atob(bytesBase64);
      if (
        response.length < 1 ||
        response.length > 256 ||
        btoa(response) !== bytesBase64
      )
        return;
      return {
        kind,
        effect,
        observationMs,
        requestHex,
        responseHex: formatHex(
          Uint8Array.from(response, (char) => char.charCodeAt(0)),
        ),
        responseDelayMs: parseRuleResponseDelay(responseDelayMs),
      } as const;
    }
    if (effect === "notify") return { kind, effect, observationMs } as const;
    const { actionId, params } = value.effect;
    if (
      typeof actionId !== "string" ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(actionId) ||
      !isRecord(params)
    )
      return;
    return {
      kind,
      effect,
      observationMs,
      action: { actionId, params },
    } as const;
  } catch {
    return;
  }
}
