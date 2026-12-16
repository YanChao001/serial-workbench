import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { frame, xmodemExample } from "./xmodem-peer.mjs";

const crc = Buffer.of(0x43);
const ack = Buffer.of(6);
const ackAndCrc = Buffer.concat([ack, crc]);
const nak = Buffer.of(0x15);
const eot = Buffer.of(4);

function header(metadata) {
  const payload = Buffer.alloc(128);
  payload.write(metadata);
  return frame(0, 128, payload);
}

const batch = [
  {
    name: "FIRST.BIN",
    bytes: xmodemExample,
    blocks: [
      frame(1, 1024, xmodemExample.subarray(0, 1024)),
      frame(2, 128, xmodemExample.subarray(1024)),
    ],
  },
  { name: "EMPTY.BIN", bytes: Buffer.alloc(0), blocks: [] },
];

async function expectBytes(peer, bytes) {
  assert.deepEqual(await peer.read(bytes.length), bytes);
}

export async function receiveYmodem(peer) {
  await peer.write(crc);
  for (const { name, bytes, blocks } of batch) {
    await expectBytes(peer, header(name + "\0" + bytes.length));
    await peer.write(ackAndCrc);
    for (const block of blocks) {
      await expectBytes(peer, block);
      await peer.write(ack);
    }
    await expectBytes(peer, eot);
    await peer.write(nak);
    await expectBytes(peer, eot);
    await peer.write(ackAndCrc);
  }
  await expectBytes(peer, header(""));
  await peer.write(ack);
}

async function sendHeader(peer, name, size) {
  await peer.write(header(name + "\0" + size));
  await expectBytes(peer, ackAndCrc);
}

async function sendFile(peer, directory, { name, bytes, blocks }) {
  const target = join(directory, name);
  await sendHeader(peer, name, bytes.length);
  for (const block of blocks) {
    await peer.write(block);
    await expectBytes(peer, ack);
  }
  await peer.write(eot);
  await expectBytes(peer, nak);
  assert.equal(existsSync(target), false);
  await peer.write(eot);
  await expectBytes(peer, ack);
  // Check publication before waiting for the next header request.
  assert.deepEqual(readFileSync(target), bytes);
  await expectBytes(peer, crc);
}

export async function sendYmodem(peer, directory) {
  await expectBytes(peer, crc);
  for (const file of batch) await sendFile(peer, directory, file);
  await peer.write(header(""));
  await expectBytes(peer, ack);
}

export async function startPartialYmodem(peer, directory) {
  await expectBytes(peer, crc);
  const [first] = batch;
  await sendFile(peer, directory, { ...first, name: "KEEP.BIN" });
  await sendHeader(peer, "STOP.BIN", first.bytes.length);
  await peer.write(first.blocks[0]);
  await expectBytes(peer, ack);
  assert.equal(existsSync(join(directory, "STOP.BIN")), false);
}
