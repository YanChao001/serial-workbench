import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import JSZip from "jszip";
import manifest from "../packages/plugin-sdk/examples/reference-bluez/manifest.json" with { type: "json" };

test("BlueZ local ZIP registers offline from its single licensed ESM entry", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "swb-bluez-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const out = join(dir, "bluez.zip");
  const pack = () =>
    spawnSync(process.execPath, ["scripts/build-bluez-uart.mjs", out], {
      encoding: "utf8",
      windowsHide: true,
    });
  const result = pack();
  assert.equal(result.status, 0, result.stderr);
  const bytes = await readFile(out);
  assert.ok(
    result.stdout.includes(createHash("sha256").update(bytes).digest("hex")),
  );
  assert.match(pack().stderr, /EEXIST/);
  assert.deepEqual(await readFile(out), bytes);

  const zip = await JSZip.loadAsync(bytes);
  const json = async (path) => JSON.parse(await zip.file(path).async("string"));
  const integrity = await json("integrity.json");
  assert.equal(integrity.source, "local");
  assert.equal(integrity.keyId, "local-unverified");
  assert.equal(integrity.id, "swb.market.bluez-uart");
  assert.deepEqual(await json("manifest.json"), manifest);
  assert.deepEqual(Object.keys(zip.files).sort(), [
    "LICENSE",
    "NOTICE",
    "dist/main.mjs",
    "integrity.json",
    "manifest.json",
  ]);
  for (const path of manifest.notices)
    assert.deepEqual(
      await zip.file(path).async("nodebuffer"),
      await readFile(path),
    );

  const code = await zip.file(manifest.main).async("nodebuffer");
  const entry = integrity.files.find(({ path }) => path === manifest.main);
  assert.equal(entry.sha256, createHash("sha256").update(code).digest("hex"));
  const source = code.toString();
  assert.match(source, /^\/\/ dbus-native 0\.16\.3$/m);
  assert.match(
    source,
    /^\/\/ This software is released under the MIT license:/m,
  );
  assert.doesNotMatch(
    source,
    /Dynamic require of|\b(?:require|createRequire)\s*\(/,
  );

  const path = join(dir, "main.mjs");
  await writeFile(path, code);
  const connect = t.mock.method(Socket.prototype, "connect", () =>
    assert.fail("Plugin registration must not open a system bus connection"),
  );
  const { register } = await import(pathToFileURL(path).href);
  const registered = [];
  const capture = (id, handler) => {
    assert.equal(typeof handler, "function");
    registered.push(id);
  };
  const dispose = await register({
    queries: { register: capture },
    transports: { register: capture },
  });
  await dispose();
  assert.deepEqual(registered.sort(), [
    "swb.market.bluez-uart.discover",
    "swb.market.bluez-uart.transport",
  ]);
  assert.equal(connect.mock.callCount(), 0);
});
