import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { xmodemExample } from "./xmodem-peer.mjs";
import {
  receiveYmodem,
  sendYmodem,
  startPartialYmodem,
} from "./ymodem-peer.mjs";

const replies = Buffer.from("4306430606150643064315064306", "hex");

function fixture(t, names, incoming = replies) {
  const dir = mkdtempSync(join(tmpdir(), "ymodem-peer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const frames = [];
  let offset = 0;
  let endings = 0;
  const peer = {
    read(length) {
      const bytes = incoming.subarray(offset, offset + length);
      offset += length;
      return bytes;
    },
    write(frame) {
      frames.push(frame);
      if (frame.equals(Buffer.of(4)) && ++endings % 2 === 0) {
        const name = names.shift();
        if (name)
          writeFileSync(
            join(dir, name),
            endings === 2 ? xmodemExample : Buffer.alloc(0),
            { flag: "wx" },
          );
      }
    },
  };
  return { dir, peer, frames, consumed: () => offset };
}

test("YMODEM exchanges the exact binary and empty file batch with two EOTs per file", async (t) => {
  const { dir, peer, frames, consumed } = fixture(t, [
    "FIRST.BIN",
    "EMPTY.BIN",
  ]);
  await sendYmodem(peer, dir);
  assert.equal(consumed(), replies.length);
  const wire = Buffer.concat(frames);
  assert.equal(wire.length, 1565);
  // Independent reference using binascii.crc_hqx(payload, 0) per block.
  assert.equal(
    createHash("sha256").update(wire).digest("hex"),
    "b51d579ab0c90ebfb3f316076c138d5fd9379668b762569b03a0193063858cbf",
  );
  const repliesSeen = [];
  await receiveYmodem({
    read: () => frames.shift(),
    write: (bytes) => repliesSeen.push(bytes),
  });
  assert.equal(frames.length, 0);
  assert.deepEqual(Buffer.concat(repliesSeen), replies);
});

test("YMODEM requires publication at each EOT ACK, including the empty file", async (t) => {
  const { dir, peer } = fixture(t, ["FIRST.BIN"]);
  await assert.rejects(sendYmodem(peer, dir), { code: "ENOENT" });
});

test("YMODEM pauses after the second file's first block for desktop cancellation", async (t) => {
  const { dir, peer, frames, consumed } = fixture(
    t,
    ["KEEP.BIN"],
    Buffer.from("4306430606150643064306", "hex"),
  );
  await startPartialYmodem(peer, dir);
  assert.deepEqual(readdirSync(dir), ["KEEP.BIN"]);
  assert.equal(consumed(), 11);
  assert.deepEqual(frames.at(-1), frames[1]);
  assert.equal(frames.at(-1).length, 1029);
});
