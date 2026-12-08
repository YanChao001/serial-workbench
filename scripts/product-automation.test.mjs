import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  assertEsbuildDigest,
  readShippedPackage,
} from "./test-fixtures/product-package.mjs";

const root = new URL("../", import.meta.url);
const source = "packages/plugin-sdk/examples/reference-automation/";

test("the built-in automation matches the locked archive and the reference actions", () => {
  const { manifest, descriptor } = readShippedPackage(
    "automation",
    source + "builtin-manifest.json",
  );
  const reference = JSON.parse(
    readFileSync(new URL(source + "manifest.json", root), "utf8"),
  );
  assertEsbuildDigest(
    source + "builtin.ts",
    { platform: "node", format: "esm", target: "node26" },
    descriptor.compiledModuleSha256,
  );
  assert.deepEqual(manifest.permissions, {
    ...reference.permissions,
    hostApi: [
      ...reference.permissions.hostApi,
      {
        permissions: ["metadata.read", "device.modify"],
        targetKinds: ["device"],
      },
    ],
  });
  assert.deepEqual(manifest.dependencies, []);
  assert.deepEqual(manifest.platformResources, []);
  assert.equal(manifest.runtimeRef, reference.runtimeRef);
  const actions = ["repeat", "sequence", "rule", "calendar"].map((name) => {
    const action = reference.contributes.actions.find(
      ({ actionId }) => actionId === "swb.reference.automation." + name,
    );
    assert.ok(action);
    return { ...action, actionId: "swb.builtin.automation." + name };
  });
  const [loopback, connection, script] = manifest.contributes.actions.slice(-3);
  assert.equal(loopback.actionId, "swb.builtin.automation.loopback");
  assert.deepEqual(loopback.targetKinds, ["session"]);
  assert.deepEqual(
    loopback.permissions,
    manifest.permissions.hostApi[0].permissions,
  );
  assert.equal(connection.actionId, "swb.builtin.automation.connect");
  assert.deepEqual(connection.targetKinds, ["device"]);
  assert.deepEqual(
    connection.permissions,
    manifest.permissions.hostApi[1].permissions,
  );
  assert.equal(script.actionId, "swb.builtin.automation.script");
  assert.deepEqual(script.targetKinds, ["session"]);
  assert.deepEqual(
    script.permissions,
    manifest.permissions.hostApi[0].permissions,
  );
  const sequence = manifest.contributes.actions.find(
    ({ actionId }) => actionId === "swb.builtin.automation.sequence",
  );
  assert.equal(sequence.inputSchema.properties.fileBindings.type, "array");
  assert.equal(sequence.inputSchema.properties.fileBindings.maxItems, 32);
  assert.equal(
    sequence.inputSchema.properties.credentialBindingDigest.pattern,
    "^[0-9a-f]{64}$",
  );
  const productActions = manifest.contributes.actions.map((entry) => {
    if (entry !== sequence) return entry;
    const {
      fileBindings: _fileBindings,
      credentialBindingDigest: _credentialBindingDigest,
      sessionRevision: _sessionRevision,
      configurationRevision: _configurationRevision,
      ...properties
    } = entry.inputSchema.properties;
    return { ...entry, inputSchema: { ...entry.inputSchema, properties } };
  });
  assert.deepEqual(productActions, [...actions, loopback, connection, script]);
});
