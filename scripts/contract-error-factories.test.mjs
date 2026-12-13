import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import Ajv from "ajv";
import { build } from "esbuild";
import standaloneCode from "ajv/dist/standalone/index.js";
import { shareHostValidationErrors } from "./contract-error-factories.mjs";
import { hostValidatorCompiler } from "./generate-host-contracts.mjs";

test("all generated Host validators agree with Ajv on complete diagnostics", async (t) => {
  const directory = new URL(
    "../packages/contracts/src/generated/",
    import.meta.url,
  );
  const read = async (file) =>
    JSON.parse(await readFile(new URL(file, directory), "utf8"));
  const { schemas } = await read("schemas.json");
  const fixtures = await read("fixtures.json");
  const defaults = await read("defaults.json");
  const validators = await import(new URL("validators.mjs", directory));
  const { ajv, entry, names } = hostValidatorCompiler(schemas);
  assert.deepEqual(
    Object.keys(validators).sort(),
    names.map((name) => "validate" + name),
  );
  let checked = 0;
  let errors = 0;
  function compare(schema, value, description) {
    const compiled = ajv.getSchema(entry(schema));
    const generated = validators["validate" + schema];
    const label = schema + " (" + description + ")";
    assert.equal(generated(value), compiled(value), label);
    assert.deepEqual(generated.errors, compiled.errors, label);
    checked++;
    errors += generated.errors?.length ?? 0;
  }

  // 全部入口都覆盖边界值、嵌套容器、缺字段、额外属性与继承属性。
  const probes = [
    undefined,
    null,
    true,
    false,
    0,
    -1,
    1,
    1.5,
    NaN,
    Infinity,
    Number.MAX_SAFE_INTEGER,
    Number.MAX_SAFE_INTEGER + 1,
    "",
    "a",
    "Ω",
    "🐱",
    "0",
    "1",
    "2",
    "-1",
    "18446744073709551615",
    "18446744073709551616",
    "0".repeat(64),
    [],
    [1],
    [{}],
    [null],
    [[1]],
    {},
    Object.create(null),
    Object.create({ kind: "session", id: "a" }),
    { id: "a" },
    { kind: "session" },
    { kind: "session", id: "a", hostId: "host" },
    { state: "open" },
    { ok: true },
    { ok: false },
    { type: "hello" },
    { invalid: true },
    { value: null },
    { params: {} },
    { items: [1, 2] },
    { name: "a", id: "b" },
    { hostId: "a" },
    { sessionId: "s", sessionEpoch: "2" },
    { value: 1.5 },
    { value: 1 },
    { value: [] },
    { value: [null, {}] },
    { params: { a: 0.1 } },
    { oneOf: [1, 2] },
  ];
  for (const name of names) {
    for (const [index, value] of probes.entries())
      compare(name, value, "probe " + index);
  }
  const startup = {
    SharedSettings: defaults.settings,
    WorkspaceDocument: defaults.workspace,
    SerialConfiguration: defaults.serialConfiguration,
    TerminalTypography: defaults.terminalTypography,
    CaptureStorageLimits: defaults.captureStorageLimits,
  };
  for (const { schema, value, name } of [
    ...fixtures.valid,
    ...fixtures.invalid,
    ...Object.entries(startup).map(([schema, value]) => ({
      schema,
      value,
      name: "startup",
    })),
  ]) {
    compare(schema, value, name);
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    compare(schema, { ...value, unexpected: true }, name + " extra");
    for (const field of Object.keys(value).slice(0, 6)) {
      const missing = { ...value };
      delete missing[field];
      compare(schema, missing, name + " missing " + field);
      compare(schema, { ...value, [field]: null }, name + " null " + field);
    }
  }
  t.diagnostic(
    `${names.length} exports, ${checked} cases, ${errors} diagnostics`,
  );
});

async function bundleValidators(source) {
  const { outputFiles } = await build({
    stdin: { contents: source, resolveDir: process.cwd() },
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    write: false,
  });
  return outputFiles[0].text;
}

test("shared tagged branches retain repeated reads, exact paths and child errors", async () => {
  const ajv = new Ajv({
    allErrors: true,
    messages: false,
    discriminator: true,
    inlineRefs: false,
    ownProperties: true,
    code: { source: true, esm: true },
  });
  ajv.addSchema({ type: "integer", minimum: 1 }, "count");
  ajv.addSchema(
    {
      type: "object",
      discriminator: { propertyName: "kind" },
      oneOf: ["window", "limit"].map((kind) => ({
        type: "object",
        required: ["kind", "value"],
        additionalProperties: false,
        properties: {
          kind: { type: "string", const: kind },
          value: { $ref: "count" },
        },
      })),
    },
    "envelope",
  );
  const bundled = await bundleValidators(
    standaloneCode(ajv, { validateEnvelope: "envelope" }),
  );
  const output = shareHostValidationErrors(bundled);
  const calls = (text) => text.match(/= __swbTagged\(/g)?.length ?? 0;
  assert.equal(calls(output), 2);
  // 不同的分支号、字段或子校验器不能借用其他分支的规则。
  for (const changed of [
    bundled.replace("#/oneOf/0/required", "#/oneOf/7/required"),
    bundled.replace("data.kind === void 0", "data.other === void 0"),
    bundled.replace(
      /(vErrors === null \? )validate\d+\.errors/,
      "$1other.errors",
    ),
  ]) {
    assert.notEqual(bundled, changed);
    assert.equal(calls(shareHostValidationErrors(changed)), 1);
  }
  const child = /!(validate\d+)\(data\.value,/.exec(bundled)[1];
  for (const changed of [
    bundled + "\n" + child + " = other;",
    bundled + "\nfor (" + child + " of replacements) {}",
    bundled + "\nconst __swbTagged = 0;",
    bundled.replace(
      "const tag0 = data.kind;",
      "const tag0 = data.kind; errors++;",
    ),
  ]) {
    assert.notEqual(bundled, changed);
    assert.equal(calls(shareHostValidationErrors(changed)), 0);
  }
  const before = (await load(bundled)).validateEnvelope;
  const after = (await load(output)).validateEnvelope;
  const observe = (validate) => {
    const read = [];
    const kinds = ["window", "window", "window", false];
    const input = {
      get kind() {
        read.push("kind");
        return kinds.shift();
      },
      get value() {
        read.push("value");
        return -2;
      },
      extra: "x",
    };
    const valid = validate(input, { instancePath: "/nested" });
    return { read, valid, errors: validate.errors };
  };
  const expected = observe(before);
  assert.deepEqual(observe(after), expected);
  assert.deepEqual(
    expected.errors.map(({ keyword }) => keyword),
    ["additionalProperties", "type", "const", "minimum"],
  );
  for (const data of [
    { kind: "limit" },
    { kind: "window", value: false },
    { kind: "limit", value: 1 },
    Object.create({ kind: "limit", value: 1 }),
    { kind: "unknown" },
    { kind: "window", value: 3 },
  ]) {
    assert.equal(after(data), before(data));
    assert.deepEqual(after.errors, before.errors);
  }
  assert.equal(after.errors, null);
});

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
  const bundled = await bundleValidators(source);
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

function typeDiagnostic(path, prefix, value) {
  return `{
    const err2 = { instancePath: ${path}, schemaPath: "${prefix}/type", keyword: "type", params: { type: ${value} } };
    if (vErrors === null) {
      vErrors = [err2];
    } else {
      vErrors.push(err2);
    }
    errors++;
  }`;
}

test("merged Host diagnostics keep escaped paths, parent contexts and prior errors", async () => {
  const source = `export function read(instancePath) {
    let errors = 0, vErrors = null;
    ${typeDiagnostic("instancePath", "#", '"object"')}
    ${typeDiagnostic('instancePath + "/a~1b"', "#/properties/a~1b", '"number"')}
    ${typeDiagnostic('instancePath + "/a~0b"', "#/properties/different", '"string"')}
    return [errors, vErrors];
  }`;
  const output = shareHostValidationErrors(source);
  assert.match(output, /__swbAdd_type\(vErrors,/);
  assert.match(output, /__swbProperty_type\(vErrors,/);
  const before = (await load(source)).read;
  const after = (await load(output)).read;
  assert.deepEqual(after("/outer"), before("/outer"));
  assert.notEqual(after("/outer")[1], after("/outer")[1]);
  // 参数求值可以改写 vErrors。保留先构造再追加的次序。
  const dynamic = source.replace(
    '"object"',
    '(vErrors = [{ old: true }], "object")',
  );
  assert.deepEqual(
    (await load(shareHostValidationErrors(dynamic))).read(""),
    (await load(dynamic)).read(""),
  );
  const collision = source + " const __swbAdd_type = 0;";
  assert.equal(shareHostValidationErrors(collision), collision);
});

test("Host diagnostics share only exact oneOf prefixes and matching suffixes", async () => {
  const keep = [
    "#/oneOf/01",
    "#/oneOf/+1",
    "#/oneOf/-0",
    "#/oneOf/-1",
    "#/oneOf/1e2",
    "#/oneOf/9007199254740992",
    "#/oneOf/9007199254740993",
    "#/anyOf/0",
    "#/oneOf/1/items",
    "#/oneOf/2/properties/different",
    "#/oneOf/03/properties/a~1b",
  ];
  const field = 'instancePath + "/a~1b"';
  const source = `export function read(instancePath) {
    let errors = 0, vErrors = null;
    ${typeDiagnostic("instancePath", "#", '"object"')}
    ${typeDiagnostic("instancePath", "#/oneOf/0", '"string"')}
    ${typeDiagnostic("instancePath", "#/oneOf/9007199254740991", '"array"')}
    ${typeDiagnostic(field, "#/properties/a~1b", '"number"')}
    ${typeDiagnostic(field, "#/oneOf/0/properties/a~1b", '"integer"')}
    ${typeDiagnostic(field, "#/oneOf/12/properties/a~1b", '"boolean"')}
    ${keep.map((path) => typeDiagnostic(field, path, '"null"')).join("\n")}
    return [errors, vErrors];
  }`;
  const output = shareHostValidationErrors(source);
  assert.match(output, /__swbAdd_type\(vErrors, instancePath, "string", 0\)/);
  assert.match(
    output,
    /__swbAdd_type\(vErrors, instancePath, "array", 9007199254740991\)/,
  );
  assert.match(
    output,
    /__swbProperty_type\(vErrors, instancePath, "integer", "\/a~1b", 0\)/,
  );
  assert.match(
    output,
    /__swbProperty_type\(vErrors, instancePath, "boolean", "\/a~1b", 12\)/,
  );
  for (const path of keep)
    assert.ok(output.includes(JSON.stringify(path)), path);
  const before = (await load(source)).read;
  const after = (await load(output)).read;
  assert.deepEqual(after("/outer"), before("/outer"));
  const collision = source + "const __swbPrefix = 0;";
  assert.equal(shareHostValidationErrors(collision), collision);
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
    `const err0 = { instancePath, schemaPath: "#/enum", keyword: "enum", params: { other: [] } };`,
    `const err0 = { instancePath, schemaPath: "#/multipleOf", keyword: "multipleOf", params: { multipleOf: 2 } };`,
    `const err0 = { instancePath, schemaPath: "#/other", keyword: "type", params: { type: "object" } };`,
    `const err0 = ${value}; const __swbError_type = 0;`,
    `function example(__swbError_type) { const err0 = ${value}; }`,
  ])
    assert.equal(shareHostValidationErrors(source), source);
});

test("Host object checks skip arrays and keep shadowed Array lookups intact", async () => {
  const source = `var func0 = Object.prototype.hasOwnProperty;
    export function validate7(data) {
      if (data && typeof data == "object" && !Array.isArray(data)) return true;
      return false;
    }`;
  const output = shareHostValidationErrors(source);
  assert.match(output, /if \(__swbObject\(data\)\)/);
  const { validate7 } = await load(output);
  for (const value of [0, null, "x", () => {}, [], new Proxy([], {})])
    assert.equal(validate7(value), false);
  assert.equal(validate7(Object.create(null)), true);
  const { proxy, revoke } = Proxy.revocable([], {});
  revoke();
  assert.throws(() => validate7(proxy), TypeError);
  for (const changed of [
    source.replace("(data)", "(data, Array)"),
    source.replace("!Array", "Array"),
    source.replace("isArray(data)", "isArray(other)"),
    source + "const __swbObject = 0;",
  ])
    assert.equal(shareHostValidationErrors(changed), changed);
});

test("Host diagnostics keep enum references and exact pattern and length limits", async () => {
  const source = `export function read(instancePath, values) {
    const err0 = { instancePath, schemaPath: "#/enum", keyword: "enum", params: { allowedValues: values } };
    const err1 = { instancePath, schemaPath: "#/pattern", keyword: "pattern", params: { pattern: "^a/b$" } };
    const err2 = { instancePath, schemaPath: "#/minLength", keyword: "minLength", params: { limit: 1 } };
    const err3 = { instancePath, schemaPath: "#/maxLength", keyword: "maxLength", params: { limit: 10 } };
    const err4 = { instancePath, schemaPath: "#/minItems", keyword: "minItems", params: { limit: 0 } };
    const err5 = { instancePath, schemaPath: "#/maxItems", keyword: "maxItems", params: { limit: 2 } };
    return [err0,err1,err2,err3,err4,err5];
  }`;
  const output = shareHostValidationErrors(source);
  const values = ["a", "b"];
  const before = (await load(source)).read("/field", values);
  const after = (await load(output)).read("/field", values);
  assert.deepEqual(after, before);
  assert.equal(after[0].params.allowedValues, values);
  for (const { keyword } of before)
    assert.ok(output.includes("function __swbError_" + keyword + "("));
});

test("Host presence checks preserve getter order and short-circuit own lookups", async () => {
  const source = `var func0 = Object.prototype.hasOwnProperty;
    export function validate7(data, { rootData = data, first = data.id } = {}) {
      const seen = [first, rootData === data];
      if (data.id === void 0 || !func0.call(data, "id")) seen.push("missing");
      if (data.id !== void 0 && func0.call(data, "id")) seen.push("present");
      return seen;
    }`;
  const output = shareHostValidationErrors(source);
  assert.match(output, /if \(!__swbPresent\(data\.id, data, "id"\)\)/);
  assert.match(output, /if \(__swbPresent\(data\.id, data, "id"\)\)/);
  const before = (await load(source)).validate7;
  const after = (await load(output)).validate7;
  function observe(validate, own, values) {
    const log = [];
    let index = 0;
    const data = new Proxy(own ? { id: 0 } : Object.create({ id: 0 }), {
      get(_, key) {
        log.push("read " + key);
        return values[index++];
      },
      getOwnPropertyDescriptor(target, key) {
        log.push("own " + key);
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    return { result: validate(data), log };
  }
  for (const own of [true, false]) {
    for (const values of [
      [1, undefined, 0],
      [2, false, undefined],
      [3, null, ""],
    ])
      assert.deepEqual(
        observe(after, own, values),
        observe(before, own, values),
      );
  }
  const failure = new Error("getter failed");
  const throwing = {
    get id() {
      throw failure;
    },
  };
  assert.throws(
    () => after(throwing, { first: 1 }),
    (error) => error === failure,
  );
});

test("presence sharing leaves other bindings and conditions unchanged", () => {
  const source = `var func0 = Object.prototype.hasOwnProperty;
    function validate7(data) {
      if (data.id !== void 0 && func0.call(data, "id")) return true;
    }`;
  for (const changed of [
    source.replace("validate7(data)", "other(data)"),
    source.replace("validate7(data)", "validate7(data = {})"),
    source.replace("validate7(data)", "validate7(data, func0)"),
    source.replace("hasOwnProperty", "propertyIsEnumerable"),
    source.replace("data.id", "data[key]"),
    source.replace("data.id", "data?.id"),
    source.replace("call(data", "call(other"),
    source.replace('"id"', '"other"'),
    source.replace("&&", "||"),
    source.replace("if (", "return () => { if (") + "}",
    source + "func0 = other;",
    source + "const __swbPresent = 0;",
  ])
    assert.equal(shareHostValidationErrors(changed), changed);
});

test("Host additionalProperties tables only need their own keys", async () => {
  const source = `var func0 = Object.prototype.hasOwnProperty;
    var schema7 = {
      type: "object", required: ["id"],
      properties: {
        id: { type: "integer", minimum: -1 },
        "a/b~c": { enum: [true, false, null] },
        constructor: { type: "string" }
      }
    };
    export function has(key0) { return func0.call(schema7.properties, key0); }
    export function again(key1) { return func0.call(schema7.properties, key1); }`;
  const output = shareHostValidationErrors(source);
  assert.doesNotMatch(output, /integer|minimum|required|enum/);
  const before = await load(source);
  const after = await load(output);
  for (const key of [
    "id",
    "a/b~c",
    "constructor",
    "toString",
    "__proto__",
    "extra",
  ]) {
    assert.equal(after.has(key), before.has(key), key);
    assert.equal(after.again(key), before.again(key), key);
  }
});

test("other schema reads, shadowed lookups and nonliteral initializers stay intact", () => {
  const source = `var func0 = Object.prototype.hasOwnProperty;
    var schema7 = { properties: { id: { type: "integer" } } };
    function has(key0) { return func0.call(schema7.properties, key0); }`;
  for (const changed of [
    source + "export { schema7 };",
    source + "const alias = schema7;",
    source + "schema7.properties.id.type;",
    source + "schema7 = {};",
    source.replace("var schema7", "export var schema7"),
    source.replace("hasOwnProperty", "propertyIsEnumerable"),
    source.replace("has(key0)", "has(key0, func0)"),
    "const Object = anotherObject;" + source,
    source.replace('type: "integer"', "type: read()"),
    source.replace("id:", "[key]:"),
    source.replace("id:", "__proto__:"),
    source.replace("id:", "...extra, id:"),
    source.replace("id:", "get id() { return null; }, other:"),
  ])
    assert.equal(shareHostValidationErrors(changed), changed);
});
