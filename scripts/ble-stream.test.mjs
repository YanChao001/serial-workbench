import assert from "node:assert/strict";
import { test } from "node:test";
import { simulatedStream } from "../packages/plugin-sdk/examples/reference-ble-simulator/stream.ts";

const poll = { waitMs: 0, signal: new AbortController().signal };
const read = { ...poll, maxBytes: 512 };
const open = (mode = "command", onClose = () => {}) =>
  simulatedStream(3, mode, onClose);

test("BLE requests and commands return the whole write across multiple notifications", async () => {
  const bytes = Buffer.from([1, 2, 3, 4, 5]);
  const request = open("request");
  assert.equal(await request.write({ ...poll, bytes }), 5);
  const command = open();
  assert.equal(await command.write({ ...poll, bytes }), 5);
  bytes.fill(0);
  for (const stream of [request, command]) {
    const head = await stream.read({ ...read, maxBytes: 1 });
    assert.deepEqual(head, Uint8Array.of(1));
    new Uint8Array(head.buffer).fill(0);
    assert.deepEqual(await stream.read(read), Uint8Array.of(2, 3));
    assert.deepEqual(await stream.read(read), Uint8Array.of(4, 5));
    assert.deepEqual(
      await stream.read({ ...read, waitMs: 1 }),
      new Uint8Array(),
    );
    await stream.close();
  }
});

test("BLE cancellation between responses preserves only the confirmed prefix", async () => {
  const stream = open("request");
  const controller = new AbortController();
  const pending = stream.write({
    ...poll,
    signal: controller.signal,
    bytes: Uint8Array.of(1, 2, 3, 4),
  });
  controller.abort();
  assert.equal(await pending, 3);
  assert.deepEqual(await stream.read(read), Uint8Array.of(1, 2, 3));
  assert.deepEqual(await stream.read(read), new Uint8Array());
  await stream.close();
});

test("BLE backpressure accepts only a contiguous prefix and resumes after a full notification drains", async () => {
  const stream = open();
  const bytes = Uint8Array.from({ length: 389 }, (_, i) => i);
  const accepted = await stream.write({ ...poll, bytes });
  assert.equal(accepted, 384);
  const tail = { ...poll, bytes: bytes.subarray(accepted) };
  assert.equal(await stream.write(tail), 0);
  assert.equal(await stream.write({ ...tail, waitMs: 1 }), 0);
  const controller = new AbortController();
  const cancelled = stream.write({
    ...tail,
    signal: controller.signal,
    waitMs: 5000,
  });
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });

  const pending = stream.write({ ...tail, waitMs: 5000 });
  const output = [...(await stream.read({ ...read, maxBytes: 1 }))];
  output.push(...(await stream.read(read)));
  assert.equal(await pending, 3);
  for (let i = 0; i < 128; i++) output.push(...(await stream.read(read)));
  assert.deepEqual(output, [...bytes.subarray(0, 387)]);
  await stream.close();
});

test("BLE cancellation after wake leaves the notification for the next read", async () => {
  const stream = open();
  const controller = new AbortController();
  const pending = stream.read({
    ...read,
    waitMs: 5000,
    signal: controller.signal,
  });
  const sent = stream.write({ ...poll, bytes: Uint8Array.of(42) });
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.equal(await sent, 1);
  assert.deepEqual(await stream.read(read), Uint8Array.of(42));
  await stream.close();
});

test("BLE close releases waiting operations once and isolates reconnects", async () => {
  let closed = 0;
  const stream = open("command", () => closed++);
  await stream.write({ ...poll, bytes: new Uint8Array(384) });
  const pending = stream.write({
    ...poll,
    bytes: Uint8Array.of(1),
    waitMs: 5000,
  });
  await stream.close();
  await stream.close();
  assert.equal(closed, 1);
  assert.equal(await pending, 0);
  assert.equal(await stream.read(read), null);
  const fresh = open();
  assert.deepEqual(await fresh.read(read), new Uint8Array());
  const waiting = fresh.read({ ...read, waitMs: 5000 });
  await fresh.close();
  assert.equal(await waiting, null);
});
