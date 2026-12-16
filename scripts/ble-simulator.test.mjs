import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-ble-simulator/main.ts";
import { simulatedCatalog } from "../packages/plugin-sdk/examples/reference-ble-simulator/catalog.ts";

test("BLE discovery and opens agree with the manifest and reject stale or mismatched bindings", async (t) => {
  assert.ok(
    validateNodePackageManifest(manifest),
    JSON.stringify(validateNodePackageManifest.errors),
  );
  const [query] = manifest.contributes.queries;
  const [transport] = manifest.contributes.transports;
  const ajv = new Ajv();
  let discover, open;
  const stop = register({
    queries: {
      register(id, handler) {
        assert.equal(id, query.actionId);
        discover = handler;
      },
    },
    transports: {
      register(id, handler) {
        assert.equal(id, transport.actionId);
        open = handler;
      },
    },
  });
  t.after(stop);
  const catalog = await discover({ params: {}, signal: t.signal });
  assert.deepEqual(catalog, simulatedCatalog());
  assert.ok(ajv.validate(query.outputSchema, catalog));
  const [a, b] = catalog.services;
  const params = {
    revision: catalog.revision,
    service: a.uuid,
    notify: a.characteristics[0].uuid,
    write: a.characteristics[2].uuid,
    mode: "request",
  };
  assert.ok(ajv.validate(transport.inputSchema, params));
  const connect = async (change = {}, signal = t.signal) =>
    open({ params: { ...params, ...change }, signal });
  for (const change of [
    { revision: "stale" },
    { service: b.uuid },
    { notify: b.characteristics[0].uuid },
    { notify: params.write },
    { write: a.characteristics[3].uuid },
    { mode: "invalid" },
    { extra: true },
  ]) {
    await assert.rejects(connect(change), /Invalid BLE simulator binding/);
  }
  await assert.rejects(connect({}, AbortSignal.abort()), {
    name: "AbortError",
  });
  for (const service of catalog.services) {
    const connection = await connect({
      service: service.uuid,
      notify: service.characteristics[0].uuid,
      write: service.characteristics.at(-1).uuid,
      mode: "command",
    });
    const bytes = Uint8Array.from(
      { length: service.payloadBytes + 1 },
      (_, i) => i,
    );
    const io = { signal: t.signal, waitMs: 0, maxBytes: 128 };
    assert.equal(await connection.write({ ...io, bytes }), bytes.length);
    assert.deepEqual(await connection.read(io), bytes.slice(0, -1));
    assert.deepEqual(await connection.read(io), bytes.slice(-1));
    await connection.close();
  }
  const connection = await connect();
  const waiting = connection.read({
    maxBytes: 1,
    waitMs: 5000,
    signal: t.signal,
  });
  await stop();
  assert.equal(await waiting, null);
  await assert.rejects(connect(), { name: "AbortError" });
});
