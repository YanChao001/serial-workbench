#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import Ajv from "ajv";
import standaloneCode from "ajv/dist/standalone/index.js";
import { build } from "esbuild";
import { format } from "prettier";
import { buildEnvironment, cargoMetadata } from "./build-lib.mjs";
import { guardRustDisk } from "./rust-disk.mjs";
import { shareHostValidationErrors } from "./contract-error-factories.mjs";
import {
  poolContractSchemas,
  withTaggedUnions,
} from "./contract-schema-pool.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const EXPORTED_FILES = [
  "types.ts",
  "schemas.json",
  "catalog.json",
  "defaults.json",
  "fixtures.json",
];
const GENERATED_HEADER = "// Generated from Rust core DTOs. Do not edit.\n";

const VIEW_SCHEMAS = [
  "DerivedReadResult",
  "HostError",
  "RawBatch",
  "RequestId",
  "SessionSnapshot",
];

function parseArtifact(files, name) {
  const source = files.get(name);
  if (typeof source !== "string")
    throw new Error(`Missing Rust artifact: ${name}`);
  return JSON.parse(source);
}

const draft07 = "http://json-schema.org/draft-07/schema#";

function compactJsonValue(schema, safeInteger, selfReference) {
  if (!schema || !safeInteger) return schema;
  const { anyOf, ...metadata } = schema;
  const { minimum, maximum } = safeInteger;
  const self = { $ref: selfReference };
  if (
    Object.keys(metadata).some(
      (key) =>
        !["$schema", "title", "description", "definitions"].includes(key),
    ) ||
    (metadata.$schema !== undefined && metadata.$schema !== draft07) ||
    !Number.isSafeInteger(minimum) ||
    !Number.isSafeInteger(maximum) ||
    minimum > maximum ||
    !isDeepStrictEqual(safeInteger, { type: "integer", minimum, maximum }) ||
    !isDeepStrictEqual(anyOf, [
      { type: "null" },
      { type: "boolean" },
      { $ref: "#/definitions/SafeInteger" },
      { type: "string" },
      { type: "array", items: self },
      { type: "object", additionalProperties: self },
    ])
  )
    return schema;
  // Draft-07 limits and recursive keywords apply only to their own JSON type.
  return {
    ...metadata,
    type: ["null", "boolean", "integer", "string", "array", "object"],
    minimum,
    maximum,
    items: self,
    additionalProperties: self,
  };
}

function fullValidationSchemas(schemas) {
  return Object.fromEntries(
    Object.entries(schemas).map(([name, schema]) => {
      const definitions = schema.definitions;
      if (!definitions || (schema.$schema && schema.$schema !== draft07))
        return [name, schema];
      if (name === "JsonValue")
        return [name, compactJsonValue(schema, definitions.SafeInteger, "#")];
      const original = definitions.JsonValue;
      const compact = compactJsonValue(
        original,
        definitions.SafeInteger,
        "#/definitions/JsonValue",
      );
      return [
        name,
        compact === original
          ? schema
          : { ...schema, definitions: { ...definitions, JsonValue: compact } },
      ];
    }),
  );
}

function validatorCompiler(schemas, { forHost = false } = {}) {
  // 工作台只消费布尔结果，保留错误路径和关键字供生成检查使用。签名视图保留原编译配置。
  const ajv = new Ajv({
    allErrors: true,
    messages: !forHost,
    discriminator: forHost,
    inlineRefs: false,
    allowUnionTypes: true,
    ownProperties: true,
    code: { source: true, esm: true },
  });
  const names = Object.keys(schemas).sort();
  const pooled = poolContractSchemas(schemas, { reuseRoots: forHost });
  if (pooled)
    ajv.addSchema(forHost ? withTaggedUnions(pooled.schema) : pooled.schema);
  for (const name of names) {
    if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name))
      throw new Error(`Invalid schema name: ${name}`);
    if (!pooled) ajv.addSchema(schemas[name], name);
  }
  return { ajv, names, entry: (name) => pooled?.entries[name] ?? name };
}

// 只投影消息方向。字段、嵌套约束和 clientEffect 均使用 Rust 导出的原定义。
const hostMessages = new Set([
  "clientEffect",
  "hostHello",
  "authenticated",
  "lanRouted",
  "rawAttached",
  "reply",
  "error",
  "rawBatch",
  "delta",
  "subscriptionEnded",
  "catalogChanged",
]);

function withHostToClientFrame(schemas) {
  const frame = schemas.WireFrame;
  if (!frame) return schemas;
  const message = frame.definitions.IpcMessage;
  const tags = new Set();
  const oneOf = message.oneOf.filter(({ properties }) => {
    const tag = properties.type.const;
    if (!hostMessages.has(tag)) return false;
    tags.add(tag);
    return true;
  });
  if (
    frame.properties.body.$ref !== "#/definitions/IpcMessage" ||
    schemas.HostToClientFrame ||
    frame.definitions.HostToClientMessage ||
    tags.size !== hostMessages.size ||
    oneOf.length !== tags.size
  )
    throw new Error(
      "Review Host-to-client message types against Rust WireFrame",
    );
  return {
    ...schemas,
    HostToClientFrame: {
      ...frame,
      title: "HostToClientFrame",
      properties: {
        ...frame.properties,
        body: { $ref: "#/definitions/HostToClientMessage" },
      },
      definitions: {
        ...frame.definitions,
        HostToClientMessage: { ...message, oneOf },
      },
    },
  };
}

export function hostValidatorCompiler(schemas) {
  return validatorCompiler(
    fullValidationSchemas(withHostToClientFrame(schemas)),
    { forHost: true },
  );
}

async function writeValidators(artifacts, basename, { ajv, names, entry }) {
  const standalone = standaloneCode(
    ajv,
    Object.fromEntries(names.map((name) => [`validate${name}`, entry(name)])),
  );
  const bundled = await build({
    stdin: {
      contents: standalone,
      resolveDir: ROOT,
      sourcefile: `host-${basename}.mjs`,
    },
    bundle: true,
    platform: "browser",
    format: "esm",
    target: "es2022",
    write: false,
    metafile: true,
    logLevel: "silent",
  });
  if (
    Object.values(bundled.metafile.outputs).some(
      (output) => output.imports.length > 0,
    )
  )
    throw new Error(
      "Generated validators must not import runtime dependencies",
    );
  const source = bundled.outputFiles[0].text;
  const output =
    basename === "validators" ? shareHostValidationErrors(source) : source;
  artifacts.set(
    `${basename}.mjs`,
    await format(GENERATED_HEADER + output, {
      parser: "babel",
    }),
  );
  const imports = names.filter((name) => name !== "HostToClientFrame");
  const declarations =
    GENERATED_HEADER +
    `import type { ${imports.join(", ")} } from "./types.ts";\n` +
    (imports.length === names.length
      ? ""
      : `export type HostToClientFrame = WireFrame & { body: Extract<WireFrame["body"], { type: ${[...hostMessages].map((tag) => JSON.stringify(tag)).join(" | ")} }> };\n`) +
    names
      .map(
        (name) =>
          `export declare function validate${name}(value: unknown): value is ${name};`,
      )
      .join("\n");
  artifacts.set(
    `${basename}.d.mts`,
    await format(declarations, { parser: "typescript" }),
  );
}

/** Rust 导出 schema，Ajv 只在生成时编译；浏览器消费无外部依赖的 ESM。 */
export async function buildArtifacts(files) {
  const schemas = parseArtifact(files, "schemas.json");
  const fixtures = parseArtifact(files, "fixtures.json");
  const catalog = parseArtifact(files, "catalog.json");
  if (
    schemas.schemaVersion !== 1 ||
    typeof schemas.protocolVersion !== "string" ||
    !schemas.protocolVersion ||
    catalog.schemaVersion !== 1 ||
    catalog.protocolVersion !== schemas.protocolVersion ||
    fixtures.schemaVersion !== 1
  )
    throw new Error("Unsupported Rust contract artifact version");
  const full = hostValidatorCompiler(schemas.schemas);
  const { ajv, names, entry } = full;
  if (!names.includes("RpcReply")) throw new Error("Missing RpcReply schema");
  // Ajv 按首次编译顺序分配引用和函数编号。先按导出名编译，增删或重排样本不改变绑定。
  for (const name of names) ajv.getSchema(entry(name));
  for (const [group, expected] of [
    ["valid", true],
    ["invalid", false],
  ]) {
    for (const fixture of fixtures[group]) {
      const validate = ajv.getSchema(entry(fixture.schema));
      if (!validate)
        throw new Error(`Unknown fixture schema: ${fixture.schema}`);
      if (validate(fixture.value) !== expected) {
        throw new Error(
          `Rust fixture ${fixture.name} (${fixture.schema}) failed ${group} validation: ${JSON.stringify(validate.errors)}`,
        );
      }
    }
  }
  const artifacts = new Map();
  for (const name of EXPORTED_FILES) {
    const source = files.get(name);
    if (typeof source !== "string")
      throw new Error(`Missing Rust artifact: ${name}`);
    artifacts.set(name, await format(source, { filepath: join(ROOT, name) }));
  }
  await writeValidators(artifacts, "validators", full);

  await writeViewValidators(artifacts, schemas);
  return artifacts;
}

// 独立编译视图输入，使无关 RPC DTO 不改变签名视图的编译产物。
export async function writeViewValidators(artifacts, schemas) {
  const viewSchemas = Object.fromEntries(
    VIEW_SCHEMAS.map((name) => {
      if (!Object.hasOwn(schemas.schemas, name))
        throw new Error(`Missing view input schema: ${name}`);
      return [name, schemas.schemas[name]];
    }),
  );
  await writeValidators(
    artifacts,
    "view-validators",
    validatorCompiler(viewSchemas),
  );
}

export function exportRustContracts(
  directory,
  root,
  { metadata = cargoMetadata, run = spawnSync, statfs } = {},
) {
  const env = buildEnvironment();
  guardRustDisk(() => metadata(root, env).target_directory, statfs);
  const result = run(
    "cargo",
    [
      "run",
      "--locked",
      "-p",
      "serial-workbench-core",
      "--bin",
      "export-contracts",
      "--",
      "--out",
      directory,
    ],
    { cwd: root, env, stdio: "inherit", windowsHide: true },
  );
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      `Rust contract export failed (${result.status ?? "signal"})`,
    );
}

async function entriesOrEmpty(directory) {
  try {
    return await readdir(directory);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

/** check 模式仅在系统临时目录导出和编译，不创建或更新工作树文件。 */
export async function generateHostContracts({
  root = ROOT,
  check = false,
  exporter = exportRustContracts,
} = {}) {
  const temporaryRoot = resolve(tmpdir());
  const temporary = await mkdtemp(join(temporaryRoot, "host-contracts-"));
  if (dirname(temporary) !== temporaryRoot) {
    throw new Error("Invalid contracts temporary directory");
  }
  try {
    await exporter(temporary, root);
    const exported = new Map(
      await Promise.all(
        EXPORTED_FILES.map(async (name) => [
          name,
          await readFile(join(temporary, name), "utf8"),
        ]),
      ),
    );
    const artifacts = await buildArtifacts(exported);
    const target = join(root, "packages/contracts/src/generated");
    const existing = await entriesOrEmpty(target);
    const changed = [];
    for (const [name, contents] of artifacts) {
      if (
        !existing.includes(name) ||
        (await readFile(join(target, name), "utf8")) !== contents
      )
        changed.push(name);
    }
    const obsolete = existing.filter((name) => !artifacts.has(name));
    if (check) return [...changed, ...obsolete].sort();
    await mkdir(target, { recursive: true });
    for (const [name, contents] of artifacts)
      await writeFile(join(target, name), contents, "utf8");
    for (const name of obsolete) await rm(join(target, name));
    return [];
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some((arg) => arg !== "--check")) {
    throw new Error(
      "Usage: node scripts/generate-host-contracts.mjs [--check]",
    );
  }
  const changed = await generateHostContracts({
    check: args.includes("--check"),
  });
  if (changed.length > 0) {
    console.error(
      `Host contracts changed: ${changed.join(", ")}. Run pnpm contracts:generate and commit the result.`,
    );
    process.exitCode = 1;
  } else
    console.log(
      args.includes("--check")
        ? "Host contracts are current."
        : "Generated Host contracts from Rust core DTOs.",
    );
}
