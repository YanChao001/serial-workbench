import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import { build } from "esbuild";
import standaloneCode from "ajv/dist/standalone/index.js";
import { shareHostValidationErrors } from "./contract-error-factories.mjs";

test("Host child validators retain cumulative errors and reset between calls", async () => {
  const ajv = new Ajv({
    allErrors: true,
    messages: false,
    inlineRefs: false,
    ownProperties: true,
    code: { source: true, esm: true },
  });
  ajv.addSchema({ type: "integer", minimum: 0 }, "count");
  ajv.addSchema(
    {
      type: "object",
      properties: {
        a: { $ref: "count" },
        b: { $ref: "count" },
        "c/d": { $ref: "count" },
      },
      required: ["a", "b"],
      additionalProperties: false,
    },
    "pair",
  );
  const source = standaloneCode(ajv, { validatePair: "pair" });
  const { outputFiles } = await build({
    stdin: { contents: source, resolveDir: process.cwd() },
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    write: false,
  });
  const bundled = outputFiles[0].text;
  const output = shareHostValidationErrors(bundled);
  for (const helper of ["__swbAppend", "__swbMerge", "__swbChild"])
    assert.ok(output.includes("function " + helper + "("), helper);
  const before = (await load(bundled)).validatePair;
  const after = (await load(output)).validatePair;
  const context = { instancePath: "/envelope", rootData: {} };
  for (const value of [
    {},
    { a: -1, b: -2, "c/d": false, extra: 1 },
    { a: -1, b: "x" },
    { a: 0, b: 1 },
  ]) {
    assert.equal(after(value, context), before(value, context));
    assert.deepEqual(after.errors, before.errors);
  }
  assert.equal(after.errors, null);
  const invalid = { a: -1, b: false };
  assert.equal(before(invalid, context), false);
  assert.equal(after(invalid, context), false);
  const retained = after.errors;
  assert.equal(after(invalid, context), false);
  assert.notEqual(after.errors, retained);
  assert.equal(after({ a: 1, b: 2 }, context), true);
  assert.deepEqual(retained, before.errors);
});

test("Host field helpers preserve parent, root and field identity", async () => {
  const source = `export function inspect(data, instancePath, rootData, validate7) {
    return validate7(data.child, {
      instancePath: instancePath + "/child",
      parentData: data,
      parentDataProperty: "child",
      rootData
    });
  }`;
  const output = shareHostValidationErrors(source);
  assert.notEqual(output, source);
  const { inspect } = await load(output);
  const data = { child: [] };
  const root = { data };
  const context = inspect(data, "/data", root, (child, context) => {
    assert.equal(child, data.child);
    return context;
  });
  assert.equal(context.instancePath, "/data/child");
  assert.equal(context.parentData, data);
  assert.equal(context.parentDataProperty, "child");
  assert.equal(context.rootData, root);
  for (const changed of [
    source.replace("parentData: data", "...data"),
    source.replace("rootData\n", "rootData, extra: true\n"),
    source + "const __swbChild = 1;",
    "const text = " + JSON.stringify(source),
    "if (vErrors === null) { vErrors = [err0]; } else { vErrors.push(err1); }",
    "vErrors = vErrors === null ? validate3.errors : vErrors.concat(validate2.errors);",
  ])
    assert.equal(shareHostValidationErrors(changed), changed);
});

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
