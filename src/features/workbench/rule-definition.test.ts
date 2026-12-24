import { expect, it } from "vitest";
import { compileRuleCondition } from "../../../packages/plugin-sdk/examples/reference-automation/rule-condition";
import { inspectRuleDefinition } from "./rule-definition";

// 真实规则编译器依赖 Node 的正则执行环境，只在测试中直接比对。
const integer = {
  kind: "integer",
  id: "counter",
  byteOffset: 0,
  width: 8,
  order: "big",
};
const base = {
  kind: "field",
  definition: { version: "1", byteLength: 8, fields: [integer] },
  fieldId: "counter",
  operator: "gt",
  expected: "9007199254740993",
};
const bytes = {
  ...base.definition,
  fields: [{ kind: "bytes", id: "counter", byteOffset: 0, width: 8 }],
};
const float = { ...base.definition, fields: [{ ...integer, kind: "float" }] };
const calibrated = {
  ...base.definition,
  fields: [
    {
      ...integer,
      calibration: { kind: "linear", revision: "1", scale: "0.25", bias: "-1" },
    },
  ],
};
function preview(condition: unknown) {
  return inspectRuleDefinition(
    JSON.stringify({
      version: 1,
      startAtBoundary: true,
      condition,
      effect: { kind: "notify", message: "Counter" },
    }),
  );
}

it("keeps the exact comparison and its source for the same fields the worker accepts", () => {
  for (const condition of [
    base,
    { ...base, definition: float, expected: "1.25e-3" },
    { ...base, definition: bytes, operator: "ne", expected: "AA" },
    { ...base, definition: calibrated, compare: "raw" },
  ]) {
    expect(compileRuleCondition(condition).framing).toEqual({
      kind: "fixed",
      byteLength: 8,
    });
    expect(preview(condition)?.field?.fieldId).toBe("counter");
  }
  expect(preview(base)?.field).toMatchObject({
    operator: ">",
    threshold: base.expected,
    compare: "decoded",
  });
  expect(
    preview({ ...base, definition: calibrated, compare: "raw" })?.field
      ?.compare,
  ).toBe("raw");
});

it("does not offer to arm field rules rejected by the worker", () => {
  for (const edit of [
    { extra: true },
    { operator: "toString" },
    { fieldId: "unknown" },
    { expected: "1e2" },
    { expected: "0.1234567890123456789" },
    { expected: "1e999", definition: float },
    { definition: bytes },
    { compare: "raw", definition: bytes, operator: "eq" },
    { compare: "other" },
  ]) {
    const condition = { ...base, ...edit };
    expect(() => compileRuleCondition(condition)).toThrow();
    expect(preview(condition)).toBeUndefined();
  }
});
