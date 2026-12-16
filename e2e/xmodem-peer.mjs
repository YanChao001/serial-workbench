import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

export const xmodemExample = Buffer.from(
  Array.from({ length: 1025 }, (_, i) => i & 0xff),
);
const crcRequest = Buffer.from("C");
const ack = Buffer.from([0x06]);
const nak = Buffer.from([0x15]);
const eot = Buffer.from([0x04]);

// Independent of the plugin codec. CRC-16/XMODEM covers the padded payload only.
export function frame(sequence, size, data) {
  const bytes = Buffer.alloc(size + 5, 0x1a);
  bytes[0] = size === 1024 ? 0x02 : 0x01;
  bytes[1] = sequence;
  bytes[2] = sequence ^ 0xff;
  data.copy(bytes, 3);
  let crc = 0;
  for (const byte of bytes.subarray(3, -2)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  bytes.writeUInt16BE(crc, size + 3);
  return bytes;
}

const first = frame(1, 1024, xmodemExample.subarray(0, 1024));
const last = frame(2, 128, xmodemExample.subarray(1024));

export async function receiveXmodem(peer) {
  await peer.write(crcRequest);
  assert.deepEqual(await peer.read(first.length), first);
  await peer.write(nak);
  assert.deepEqual(await peer.read(first.length), first);
  await peer.write(ack);
  assert.deepEqual(await peer.read(last.length), last);
  await peer.write(ack);
  assert.deepEqual(await peer.read(1), eot);
  await peer.write(ack);
}

export async function sendXmodem(peer, target) {
  assert.deepEqual(await peer.read(1), crcRequest);
  const damaged = Buffer.from(first);
  damaged[damaged.length - 1] ^= 1;
  await peer.write(damaged);
  assert.deepEqual(await peer.read(1), nak);
  await peer.write(first.subarray(0, 33));
  await peer.write(first.subarray(33));
  assert.deepEqual(await peer.read(1), ack);
  assert.equal(existsSync(target), false);
  await peer.write(first);
  assert.deepEqual(await peer.read(1), ack);
  await peer.write(last);
  assert.deepEqual(await peer.read(1), ack);
  assert.equal(existsSync(target), false);
  await peer.write(eot);
  assert.deepEqual(await peer.read(1), ack);
  // No polling: publication must already be visible when the final ACK arrives.
  assert.deepEqual(readFileSync(target), xmodemExample);
}
