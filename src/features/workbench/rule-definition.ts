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
      Object.keys(value).some(
        (key) =>
          ![
            "version",
            "startAtBoundary",
            "observationMs",
            "condition",
            "effect",
          ].includes(key),
      ) ||
      (value.startAtBoundary !== undefined &&
        typeof value.startAtBoundary !== "boolean") ||
      !isRecord(value.condition) ||
      !isRecord(value.effect)
    )
      return;
    const { kind, pattern, ignoreCase } = value.condition;
    if (kind !== "regex" && kind !== "field" && kind !== "hex") return;
    if (kind === "regex") {
      if (
        Object.keys(value.condition).some(
          (key) => !["kind", "pattern", "ignoreCase"].includes(key),
        ) ||
        typeof pattern !== "string" ||
        !pattern.length ||
        pattern.length > 256 ||
        (ignoreCase !== undefined && typeof ignoreCase !== "boolean")
      )
        return;
      // The worker alone matches input under its execution budget.
      new RegExp(pattern, ignoreCase ? "iu" : "u");
    } else if (value.startAtBoundary !== true) return;
    if (kind === "hex" && Object.keys(value.condition).length !== 2) return;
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
    if (effect === "notify") {
      const { message } = value.effect;
      if (
        Object.keys(value.effect).length !== 2 ||
        typeof message !== "string" ||
        !message.trim() ||
        message.length > 256
      )
        return;
      return { kind, effect, observationMs } as const;
    }
    const { actionId, params } = value.effect;
    if (
      Object.keys(value.effect).length !== 3 ||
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
