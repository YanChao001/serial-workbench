import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import {
  readShippedPackage,
  sha256,
} from "./test-fixtures/product-package.mjs";

const root = new URL("../", import.meta.url);
const example = "packages/plugin-sdk/examples/reference-framing/";

test("the shipped framing archive matches the locked sources", () => {
  const { descriptor } = readShippedPackage(
    "framing",
    example + "manifest.json",
  );

  const config = new URL(
    "../packages/plugin-sdk/tsconfig.fixture.json",
    import.meta.url,
  );
  const parsedConfig = ts.getParsedCommandLineOfConfigFile(
    fileURLToPath(config),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(diagnostic) {
        assert.fail(
          ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
        );
      },
    },
  );
  assert.ok(parsedConfig);
  assert.deepEqual(parsedConfig.errors, []);
  const source = readFileSync(new URL(example + "main.ts", root), "utf8");
  const generated = ts.transpileModule(source, {
    fileName: "main.ts",
    compilerOptions: parsedConfig.options,
  });
  assert.equal(
    descriptor.compiledModuleSha256,
    sha256(generated.outputText.replaceAll("\r\n", "\n")),
  );
});
