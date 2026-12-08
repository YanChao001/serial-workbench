import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  assertEsbuildDigest,
  readShippedPackage,
} from "./test-fixtures/product-package.mjs";

const root = new URL("../", import.meta.url);
const examples = "packages/plugin-sdk/examples/";

function shippedPackage(name) {
  const source = `${examples}reference-${name}/`;
  const { manifest, descriptor } = readShippedPackage(
    name,
    source + "manifest.json",
  );
  assertEsbuildDigest(
    source + "main.ts",
    { platform: "node", format: "esm", target: "node26" },
    descriptor.compiledModuleSha256,
  );
  return manifest;
}

test("the shipped Modbus action matches its locked bundle and the reference contract", () => {
  const manifest = shippedPackage("modbus");
  const reference = JSON.parse(
    readFileSync(
      new URL(examples + "reference-automation/manifest.json", root),
      "utf8",
    ),
  );
  const referenceAction = reference.contributes.actions.find(
    (action) => action.actionId === "swb.reference.automation.modbus",
  );
  assert.ok(referenceAction);
  assert.deepEqual(manifest.permissions, reference.permissions);
  assert.deepEqual(manifest.contributes.actions, [
    { ...referenceAction, actionId: "swb.reference.modbus.transaction" },
  ]);
});

test("the shipped Modbus slave uses the same model and a separate action identity", () => {
  const manifest = shippedPackage("modbus-slave");
  const reference = JSON.parse(
    readFileSync(
      new URL(examples + "reference-protocol-fields/manifest.json", root),
      "utf8",
    ),
  );
  const offline = reference.contributes.parsers.find(
    (action) => action.actionId === "swb.reference.fields.modbusServer",
  );
  assert.ok(offline);
  assert.equal(manifest.id, "swb.reference.modbus.slave");
  assert.equal(manifest.contributes.actions.length, 1);
  const [slave] = manifest.contributes.actions;
  assert.equal(slave.actionId, "swb.reference.modbus.slave.serve");
  assert.deepEqual(
    slave.inputSchema.properties.model,
    offline.inputSchema.properties.model,
  );
  assert.deepEqual(slave.targetKinds, ["session"]);
  assert.deepEqual(slave.permissions, [
    "metadata.read",
    "content.read",
    "device.modify",
  ]);
});
