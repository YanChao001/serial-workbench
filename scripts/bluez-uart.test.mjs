import assert from "node:assert/strict";
import test from "node:test";
import { directory } from "../packages/plugin-sdk/examples/reference-bluez/catalog.ts";
import { notificationQueue } from "../packages/plugin-sdk/examples/reference-bluez/notifications.ts";

test("BlueZ requires resolved and unambiguous routes with usable flags", () => {
  const device = "/org/bluez/hci0/dev_AA_BB_CC_DD_EE_01";
  const path = device + "/service1";
  const service = {
    Device: device,
    UUID: "6e400001-b5a3-f393-e0a9-e50e24dcca9e",
  };
  const characteristic = {
    Service: path,
    UUID: "6e400002-b5a3-f393-e0a9-e50e24dcca9e",
    Flags: ["indicate", "write"],
    MTU: 247,
  };
  const info = { Connected: true, ServicesResolved: false };
  const tree = {
    [device]: { "org.bluez.Device1": info },
    [path]: { "org.bluez.GattService1": service },
    [path + "/char1"]: { "org.bluez.GattCharacteristic1": characteristic },
  };
  assert.deepEqual(directory(tree), []);
  info.ServicesResolved = true;
  const [first] = directory(tree);
  assert.equal(first.services[0].payloadBytes, 244);
  assert.equal(first.services[0].characteristics[0].notify, true);
  assert.deepEqual(
    directory({ ...tree, [device + "/service2"]: tree[path] }),
    [],
  );
  assert.deepEqual(
    directory({ ...tree, [path + "/char2"]: tree[path + "/char1"] }),
    [],
  );
  characteristic.MTU = 0;
  const [changed] = directory(tree);
  assert.equal(changed.services[0].payloadBytes, 20);
  assert.notEqual(first.identity, changed.identity);
  characteristic.Flags = ["read", "write"];
  assert.deepEqual(directory(tree), []);
});

test("BlueZ reads preserve fragments, cancel pending waits and stop on overflow", async (t) => {
  const queue = notificationQueue(() => queue.close());
  const io = { signal: t.signal, waitMs: 0, maxBytes: 2 };
  const abort = new AbortController();
  const pending = queue.read({ ...io, waitMs: 5000, signal: abort.signal });
  abort.abort();
  await assert.rejects(pending, { name: "AbortError" });
  const bytes = Uint8Array.of(1, 2, 3);
  queue.push(bytes);
  bytes.fill(0);
  assert.deepEqual(await queue.read(io), Uint8Array.of(1, 2));
  assert.deepEqual(await queue.read(io), Uint8Array.of(3));
  assert.deepEqual(await queue.read(io), new Uint8Array());
  for (let i = 0; i < 129; i++) queue.push(bytes);
  await assert.rejects(queue.read(io), /notification overflow/);
});
