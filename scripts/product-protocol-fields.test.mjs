import test from "node:test";
import {
  assertEsbuildDigest,
  readShippedPackage,
} from "./test-fixtures/product-package.mjs";

const source = "packages/plugin-sdk/examples/reference-protocol-fields/";

test("the shipped field archive matches the locked SDK bundle and manifest", () => {
  const { descriptor } = readShippedPackage(
    "protocol-fields",
    source + "manifest.json",
  );
  assertEsbuildDigest(
    source + "main.ts",
    { platform: "browser", format: "esm", target: "node26" },
    descriptor.compiledModuleSha256,
  );
});
