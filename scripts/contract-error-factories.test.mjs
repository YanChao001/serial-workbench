import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import { shareHostValidationErrors } from "./contract-error-factories.mjs";

function load(source) {
  return import(
    "data:text/javascript;base64," + Buffer.from(source).toString("base64")
  );
}

test("Host factories preserve Ajv error order, escaped paths and unshared keywords", async () => {
  const ajv = new Ajv({
    allErrors: true,
    messages: false,
    inlineRefs: false,
    ownProperties: true,
    code: { source: true, esm: true },
  });
  const key = "a/~b";
  const label = '名称"\\\n';
  const schema = {
    type: "object",
    properties: {
      kind: { const: label },
      [key]: {
        type: "object",
        properties: {
          count: { type: "integer", minimum: 1 },
          [label]: { type: "boolean" },
        },
        required: ["count", label],
        additionalProperties: false,
      },
    },
    required: ["kind", key],
    additionalProperties: false,
  };
  ajv.addSchema(schema, "sample");
  const original = ajv.getSchema("sample");
  const source = standaloneCode(ajv, { validateSample: "sample" });
  const output = shareHostValidationErrors(source);
  for (const name of ["type", "required", "const", "additionalProperties"])
    assert.ok(output.includes(`function __swbError_${name}(`), name);
  const { validateSample } = await load(output);
  for (const value of [
    null,
    {},
    { kind: "other", [key]: { count: 0, extra: true }, unexpected: 2 },
    { kind: label, [key]: { count: false, [label]: 0 } },
    { kind: label, [key]: { count: 1, [label]: true } },
  ]) {
    assert.equal(validateSample(value), original(value));
    assert.deepEqual(validateSample.errors, original.errors);
  }
  assert.equal(validateSample({ kind: label, [key]: { count: 0 } }), false);
  const [missing, below] = validateSample.errors;
  assert.equal(missing.instancePath, "/a~1~0b");
  assert.equal(missing.params.missingProperty, label);
  assert.equal(below.keyword, "minimum");
  assert.equal(
    below.schemaPath,
    "#/properties/a~1~0b/properties/count/minimum",
  );
});

test("Host error expressions run once in source order and create fresh diagnostics", async () => {
  const source = `export function read(next) {
    const err2 = { instancePath: next("path"), schemaPath: "#/properties/a/type",
      keyword: "type", params: { type: next("value") } };
    return err2;
  }`;
  const output = shareHostValidationErrors(source);
  assert.notEqual(output, source);
  const { read } = await load(output);
  const seen = [];
  const first = read((key) => {
    seen.push(key);
    return key;
  });
  assert.deepEqual(seen, ["path", "value"]);
  const second = read((key) => key);
  assert.deepEqual(first, second);
  assert.notEqual(first.params, second.params);
});

test("unknown diagnostics, literal data and conflicting helper names stay byte-identical", () => {
  const value = `{ instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object" } }`;
  for (const source of [
    `const schema = ${value};`,
    `const err0 = { ...${value}, message: "other" };`,
    `const err0 = { instancePath, schemaPath: "#/type", keyword: "type", params: { type: "object", extra: 0 } };`,
    `const err0 = { instancePath, schemaPath: "#/enum", keyword: "enum", params: { allowedValues: [] } };`,
    `const err0 = { instancePath, schemaPath: "#/other", keyword: "type", params: { type: "object" } };`,
    `const err0 = ${value}; const __swbError_type = 0;`,
    `function example(__swbError_type) { const err0 = ${value}; }`,
  ])
    assert.equal(shareHostValidationErrors(source), source);
});
