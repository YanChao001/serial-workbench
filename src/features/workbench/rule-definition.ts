import { compileProtocolFields } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import { formatHex } from "@serial-workbench/host-client";
import {
  parseRuleRequestHex,
  parseRuleResponseDelay,
} from "../../../packages/plugin-sdk/examples/reference-automation/rule-response.ts";
import { isRecord } from "@/lib/settings-model";

export const ruleDefinitionLimit = 32_768;

export function validExactThreshold(value: string) {
  return /^-?(?:0|[1-9]\d{0,140})(?:\.\d{1,18})?$/.test(value);
}

const comparisons = {
  eq: "=",
  ne: "≠",
  gt: ">",
  gte: "≥",
  lt: "<",
  lte: "≤",
} as const;

function fieldComparison(condition: Record<string, unknown>) {
  const { fieldId, operator, expected, compare = "decoded" } = condition;
  if (
    Object.keys(condition).some(
      (key) =>
        ![
          "kind",
          "definition",
          "fieldId",
          "operator",
          "expected",
          "compare",
        ].includes(key),
    ) ||
    typeof fieldId !== "string" ||
    typeof operator !== "string" ||
    !Object.hasOwn(comparisons, operator) ||
    typeof expected !== "string" ||
    expected.length > 4096 ||
    (compare !== "decoded" && compare !== "raw")
  )
    return;
  // 只解码空白样本核对字段类型与可用来源，真实匹配仍由规则任务执行。
  const codec = compileProtocolFields(condition.definition);
  const field = codec
    .decode(new Uint8Array(codec.byteLength))
    .find((item) => item.id === fieldId);
  if (
    !field ||
    field.kind === "checksum" ||
    (compare === "raw" && field.rawValue === undefined)
  )
    return;
  let threshold = expected;
  if (field.kind === "integer" || field.kind === "bits") {
    if (!validExactThreshold(expected)) return;
  } else if (field.kind === "float") {
    if (
      !/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[-+]?\d+)?$/i.test(expected) ||
      !Number.isFinite(Number(expected))
    )
      return;
  } else {
    if (operator !== "eq" && operator !== "ne") return;
    threshold = JSON.stringify(expected);
  }
  return {
    fieldId,
    compare,
    operator: comparisons[operator as keyof typeof comparisons],
    threshold,
  };
}

export function submittedRule(
  rule: NonNullable<ReturnType<typeof inspectRuleDefinition>>,
) {
  // 任务回看只保留预览用到的值，动作参数可能包含本地路径和凭据。
  return rule.effect === "action"
    ? { ...rule, action: { actionId: rule.action.actionId } }
    : rule;
}
export type SubmittedRule = ReturnType<typeof submittedRule>;
export function inspectRuleDefinition(definition: string) {
  if (definition.length > ruleDefinitionLimit || !definition.trim()) return;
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
    const field =
      kind === "field" ? fieldComparison(value.condition) : undefined;
    if (kind === "field" && !field) return;
    const preview = {
      kind,
      observationMs,
      requestHex,
      field,
      pattern:
        kind === "regex" && typeof pattern === "string" ? pattern : undefined,
      ignoreCase: ignoreCase === true,
    } as const;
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
        ...preview,
        effect,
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
      return { ...preview, effect, message } as const;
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
      ...preview,
      effect,
      action: { actionId, params },
    } as const;
  } catch {
    return;
  }
}
