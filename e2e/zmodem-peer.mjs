import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { crc32 } from "node:zlib";
import { xmodemExample as sample } from "./xmodem-peer.mjs";

const offset = 512;
const prefixCrc = crc32(sample.subarray(0, offset));
const waitForAck = 0x6b;

function hex(type, value = 0) {
  const bytes = Buffer.alloc(7);
  bytes[0] = type;
  bytes.writeUInt32LE(value, 1);
  let crc = 0;
  for (const byte of bytes.subarray(0, 5)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
  }
  bytes.writeUInt16BE(crc, 5);
  const tail = type === 3 || type === 8 ? "" : "\x11";
  return Buffer.from("**\x18B" + bytes.toString("hex") + "\r\n" + tail);
}

function quoted(bytes) {
  const output = [];
  for (const byte of bytes) {
    if ((byte & 127) === 127) output.push(24, byte === 127 ? 108 : 109);
    else if ((byte & 127) < 32) output.push(24, byte ^ 64);
    else output.push(byte);
  }
  return Buffer.from(output);
}

function checksum(bytes) {
  const result = Buffer.alloc(4);
  result.writeUInt32LE(crc32(bytes));
  return quoted(result);
}

function binary(type, value, payload) {
  const header = Buffer.alloc(5);
  header[0] = type;
  header.writeUInt32LE(value, 1);
  return Buffer.concat([
    Buffer.of(42, 24, 67),
    quoted(header),
    checksum(header),
    quoted(payload),
    Buffer.of(24, waitForAck),
    checksum(Buffer.concat([payload, Buffer.of(waitForAck)])),
    Buffer.of(17),
  ]);
}

export const zmodemRequest = hex(0);
const ready = hex(1, 0x21000400);
const offer = binary(
  4,
  0x01000000,
  Buffer.from("payload.bin\0" + sample.length + "\0"),
);
const eof = hex(11, sample.length);
const finish = hex(8);

async function expectBytes(peer, bytes) {
  assert.deepEqual(await peer.read(bytes.length), bytes);
}

export async function receiveZmodem(peer) {
  await expectBytes(peer, zmodemRequest);
  await peer.write(ready);
  await expectBytes(peer, offer);
  await peer.write(hex(13, offset));
  await expectBytes(peer, hex(13, prefixCrc));
  await peer.write(hex(9, offset));
  await expectBytes(peer, binary(10, offset, sample.subarray(offset)));
  await peer.write(hex(3, sample.length));
  await expectBytes(peer, eof);
  await peer.write(ready);
  await expectBytes(peer, finish);
  await peer.write(finish);
  await expectBytes(peer, Buffer.from("OO"));
}

export async function sendZmodem(peer, target, mode) {
  assert.ok(["auto", "resume", "restart"].includes(mode));
  if (mode === "auto") {
    const before = peer.received();
    const bad = Buffer.from(zmodemRequest);
    bad[17] ^= 1;
    await peer.write(bad);
    await peer.write(zmodemRequest.subarray(0, 9));
    await delay(100);
    assert.equal(peer.received(), before);
    assert.equal(existsSync(target), false);
    await peer.write(Buffer.concat([zmodemRequest.subarray(9), offer]));
  }
  await expectBytes(peer, ready);
  if (mode !== "auto") {
    await peer.write(offer);
    await expectBytes(peer, hex(13, offset));
    await peer.write(
      hex(13, mode === "resume" ? prefixCrc : (prefixCrc ^ 1) >>> 0),
    );
  }
  const start = mode === "resume" ? offset : 0;
  await expectBytes(peer, hex(9, start));
  for (let pos = start; pos < sample.length; pos += 1024) {
    const data = sample.subarray(pos, pos + 1024);
    await peer.write(binary(10, pos, data));
    await expectBytes(peer, hex(3, pos + data.length));
  }
  assert.equal(existsSync(target), false);
  await peer.write(eof);
  await expectBytes(peer, ready);
  assert.deepEqual(readFileSync(target), sample);
  await peer.write(finish);
  await expectBytes(peer, finish);
  await peer.write(Buffer.from("OO"));
}
