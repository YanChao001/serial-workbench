import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { xmodemExample } from "./xmodem-peer.mjs";
import { receiveZmodem, sendZmodem, zmodemRequest } from "./zmodem-peer.mjs";

const ready = "**\x18B010004002142d2\r\n\x11";
const check = "**\x18B0d000200004f1a\r\n\x11";
const resume = "**\x18B0900020000c61c\r\n\x11";
const restart = "**\x18B0900000000a87c\r\n\x11";
const ack = "**\x18B030104000044a6\r\n";
const ackFirst = "**\x18B03000400003212\r\n";
const finish = "**\x18B0800000000022d\r\n";

function fixture(t, mode, publish = true) {
  const dir = mkdtempSync(join(tmpdir(), "zmodem-peer-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, "selected.bin");
  const replies = [
    ready,
    ...(mode === "auto" ? [] : [check]),
    ...(mode === "resume" ? [resume] : [restart, ackFirst]),
    ack,
    ready,
    finish,
  ];
  const frames = [];
  const peer = {
    received: () => 0,
    read() {
      return Buffer.from(replies.shift());
    },
    write(bytes) {
      frames.push(bytes);
      if (publish && bytes.toString().startsWith("**\x18B0b"))
        writeFileSync(target, xmodemExample, { flag: "wx" });
    },
  };
  return { frames, run: () => sendZmodem(peer, target, mode) };
}

test("ZMODEM verifies both directions of resume including the 512-byte prefix check", async (t) => {
  const { frames, run } = fixture(t, "resume");
  await run();
  const wire = Buffer.concat([zmodemRequest, ...frames]);
  assert.equal(wire.length, 803);
  assert.equal(
    createHash("sha256").update(wire).digest("hex"),
    "1a651e0bbf095324716130440077c62149b4797301740ff115dc453c7a4186ac",
  );
  const replies = [];
  let pos = 0;
  await receiveZmodem({
    read: (n) => wire.subarray(pos, (pos += n)),
    write: (b) => replies.push(b),
  });
  assert.equal(pos, wire.length);
  assert.deepEqual(
    Buffer.concat(replies),
    Buffer.from(ready + check + resume + ack + ready + finish),
  );
});

test("a bad prefix check restarts at zero, and automatic mode splits the verified request", async (t) => {
  const repaired = fixture(t, "restart");
  await repaired.run();
  const automatic = fixture(t, "auto");
  await automatic.run();
  const [bad, first, last, ...rest] = automatic.frames;
  assert.notDeepEqual(bad, zmodemRequest);
  assert.equal(first.length, 9);
  assert.deepEqual(
    Buffer.concat([first, last]),
    Buffer.concat([zmodemRequest, repaired.frames[0]]),
  );
  assert.deepEqual(rest, repaired.frames.slice(2));
});

test("ZMODEM requires the published file on the first ready frame after EOF", async (t) => {
  await assert.rejects(fixture(t, "resume", false).run(), { code: "ENOENT" });
});
