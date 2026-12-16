import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { receiveXmodem, sendXmodem, xmodemExample } from "./xmodem-peer.mjs";

// Fixed CRC reference values computed with binascii.crc_hqx(payload, 0).
const payload = Buffer.from(Array.from({ length: 1024 }, (_, i) => i % 256));
const first = Buffer.concat([
  Buffer.from("0201fe", "hex"),
  payload,
  Buffer.from("c2e0", "hex"),
]);
const last = Buffer.concat([
  Buffer.from("0102fd00", "hex"),
  Buffer.alloc(127, 26),
  Buffer.from("a1ee", "hex"),
]);

function scriptedPeer(incoming, onWrite) {
  const writes = [];
  return {
    writes,
    read(length) {
      const next = incoming.shift();
      assert.equal(next.length, length);
      return next;
    },
    write(bytes) {
      writes.push(Buffer.from(bytes));
      onWrite?.(bytes);
    },
  };
}

test("XMODEM checks both frame sizes, retry and EOT", async () => {
  const peer = scriptedPeer([first, first, last, Buffer.of(4)]);
  await receiveXmodem(peer);
  assert.deepEqual(Buffer.concat(peer.writes), Buffer.of(0x43, 0x15, 6, 6, 6));
  const changed = Buffer.from(first);
  changed[3] ^= 1;
  await assert.rejects(
    receiveXmodem(scriptedPeer([first, changed])),
    assert.AssertionError,
  );
});

test("XMODEM injects a bad CRC and a duplicate, and requires publication at the final ACK", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "xmodem-peer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, "received.bin");
  const replies = () => [0x43, 0x15, 6, 6, 6, 6].map((byte) => Buffer.of(byte));
  await assert.rejects(sendXmodem(scriptedPeer(replies()), target), {
    code: "ENOENT",
  });
  const peer = scriptedPeer(replies(), (bytes) => {
    if (bytes.equals(Buffer.of(4)))
      writeFileSync(target, Buffer.concat([payload, Buffer.of(0)]));
  });
  await sendXmodem(peer, target);
  assert.equal(xmodemExample.length, 1025);
  const damaged = Buffer.from(first);
  damaged[damaged.length - 1] = 0xe1;
  assert.deepEqual(
    Buffer.concat(peer.writes),
    Buffer.concat([damaged, first, first, last, Buffer.of(4)]),
  );
});
