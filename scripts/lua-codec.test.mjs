import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { test } from "node:test";
import { Worker } from "node:worker_threads";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-lua-codec/manifest.json" with { type: "json" };
import JSZip from "jszip";
import { packagePythonCodec } from "./build-python-codec.mjs";
import { packageLuaCodec } from "./build-lua-codec.mjs";

const action = manifest.contributes.actions[0];
const ajv = new Ajv();
const input = ajv.compile(action.inputSchema);
const output = ajv.compile(action.outputSchema);

test("local archive is repeatable and includes the codec licenses", async () => {
  const bytes = await packageLuaCodec();
  assert.deepEqual(await packageLuaCodec(), bytes);
  const archive = await JSZip.loadAsync(bytes, { checkCRC32: true });
  const entry = await archive.file(manifest.main).async("string");
  assert.doesNotMatch(entry, /event:\s*["']paused["']|Atomics\.wait\(/);
  assert.match(entry, /Giannangeli/);
  assert.match(entry, /Alexandru/);
  const integrity = JSON.parse(
    await archive.file("integrity.json").async("string"),
  );
  assert.equal(integrity.source, "local");
  assert.deepEqual(
    integrity.files.map((file) => file.path),
    ["LICENSE", "NOTICE", manifest.main, "manifest.json"],
  );
});
test("malformed source fails during packaging", async (t) => {
  await assert.rejects(fixture(t, "function encode("), SyntaxError);
  await assert.rejects(fixture(t, "x".repeat(65537)), /65536/);
});
async function fixture(t, source, pack = packageLuaCodec) {
  const dir = await mkdtemp(join(tmpdir(), "swb-lua-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, "sample.lua");
  if (source !== undefined) await writeFile(path, source);
  const archive = await JSZip.loadAsync(
    await pack(source === undefined ? undefined : path),
    { checkCRC32: true },
  );
  const info = JSON.parse(await archive.file("manifest.json").async("string"));
  assert.ok(validateNodePackageManifest(info));
  const action = info.contributes.actions[0];
  assert.deepEqual(
    action.inputSchema,
    manifest.contributes.actions[0].inputSchema,
  );
  assert.deepEqual(
    action.outputSchema,
    manifest.contributes.actions[0].outputSchema,
  );
  const bundle = await archive.file(info.main).async("nodebuffer");
  assert.doesNotMatch(
    bundle.toString("utf8"),
    /_swb_pause|_swb_line|@lezer\/python/,
  );
  if (pack === packagePythonCodec) {
    assert.match(bundle.toString(), /Damien P\. George/);
    await writeFile(
      join(dir, "micropython.wasm"),
      await archive.file("dist/micropython.wasm").async("nodebuffer"),
    );
  }
  const entry = join(dir, "main.mjs");
  await writeFile(entry, bundle);
  const { register } = await import(pathToFileURL(entry).href);
  let live = 0,
    handler;
  register({
    actions: {
      register(id, run) {
        assert.equal(id, action.actionId);
        handler = run;
      },
    },
    workers: {
      start(name, port) {
        assert.equal(name, manifest.main);
        const worker = new Worker(entry, {
          workerData: { port },
          transferList: [port],
        });
        live++;
        const finished = once(worker, "exit").then(([exitCode]) => {
          live--;
          return { exitCode };
        });
        return {
          finished,
          async terminate() {
            await worker.terminate();
            return finished;
          },
        };
      },
    },
  });
  return async (
    direction,
    bytesBase64,
    signal = new AbortController().signal,
  ) => {
    try {
      const result = await handler(
        { params: { direction, bytesBase64 } },
        { signal },
      );
      assert.ok(output(result), JSON.stringify(output.errors));
      return result;
    } finally {
      assert.equal(live, 0);
    }
  };
}

for (const pack of [packageLuaCodec, packagePythonCodec])
  test(
    pack.name + " only package code runs and all binary values round trip",
    async (t) => {
      assert.ok(validateNodePackageManifest(manifest));
      assert.ok(input({ direction: "encode", bytesBase64: "" }));
      assert.ok(
        !input({ direction: "encode", bytesBase64: "", source: "return 0" }),
      );
      const run = await fixture(t, undefined, pack);
      const bytes = Buffer.from(
        Array.from({ length: 256 }, (_, i) => i),
      ).toString("base64");
      const frame = await run("encode", bytes);
      assert.equal(frame.status, "ok");
      assert.deepEqual(await run("decode", frame.bytesBase64), {
        status: "ok",
        bytesBase64: bytes,
      });
      assert.deepEqual(await run("decode", "qg=="), {
        status: "ok",
        bytesBase64: "",
      });
      const full = Buffer.alloc(16384, 0xff);
      full[0] = 0xaa;
      const payload = full.subarray(1).toString("base64");
      const wire = full.toString("base64");
      const encoded = await run("encode", payload);
      assert.equal(encoded.status, "ok");
      assert.equal(encoded.bytesBase64, wire);
      const decoded = await run("decode", wire);
      assert.equal(decoded.status, "ok");
      assert.equal(decoded.bytesBase64, payload);
      assert.deepEqual(await run("encode", "/x=="), { status: "invalid" });
      assert.deepEqual(
        await run("encode", Buffer.alloc(16385).toString("base64")),
        { status: "invalid" },
      );
      assert.deepEqual(
        await run("encode", Buffer.alloc(16384).toString("base64")),
        { status: "scriptError" },
      );
    },
  );

for (const [lang, ext, pack] of [
  ["lua", "lua", packageLuaCodec],
  ["python", "py", packagePythonCodec],
]) {
  test(
    lang + " sensor script converts signed readings and rejects damaged frames",
    async (t) => {
      const source = await readFile(
        `packages/plugin-sdk/examples/reference-${lang}-codec/sensor.${ext}`,
        "utf8",
      );
      const run = await fixture(t, source, pack);
      for (const [text, hex] of [
        ["-1250,3300", "a5011efbe40ca9"],
        ["0,0", "a50100000000a4"],
        ["-32768,65535", "a5010080ffff24"],
        ["32767,0", "a501ff7f000024"],
      ]) {
        const csv = Buffer.from(text).toString("base64");
        const wire = Buffer.from(hex, "hex").toString("base64");
        assert.deepEqual(await run("encode", csv), {
          status: "ok",
          bytesBase64: wire,
        });
        assert.deepEqual(await run("decode", wire), {
          status: "ok",
          bytesBase64: csv,
        });
      }
      for (const hex of ["a5011efbe40ca8", "a50200000000a7", "a50100"]) {
        assert.deepEqual(
          await run("decode", Buffer.from(hex, "hex").toString("base64")),
          { status: "scriptError" },
        );
      }
      for (const text of [
        "32768,0",
        "0,65536",
        "0,-1",
        "01,2",
        "4294967296,0",
      ]) {
        assert.deepEqual(
          await run("encode", Buffer.from(text).toString("base64")),
          { status: "scriptError" },
        );
      }
    },
  );
}

test("custom Lua uses a fresh VM, binary strings and selected libraries only", async (t) => {
  const run = await fixture(
    t,
    `
 function encode(s)
   assert(not previous and not io and not package and not os and not debug and not loadfile and not load)
   previous=true
   return s:reverse()
 end
 function decode() return 3 end`,
  );
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await run("encode", "AP8="), {
      status: "ok",
      bytesBase64: "/wA=",
    });
  assert.deepEqual(await run("decode", ""), { status: "scriptError" });
});
for (const pack of [packageLuaCodec, packagePythonCodec])
  test(
    pack.name + " cancel and timeout reclaim a looping codec before settling",
    async (t) => {
      const run = await fixture(
        t,
        pack === packageLuaCodec
          ? "function encode() while true do end end\nfunction decode(s) return s end"
          : "def encode(s):\n    while True: pass\ndef decode(s): return s",
        pack,
      );
      const controller = new AbortController();
      const pending = run("encode", "", controller.signal);
      controller.abort();
      await assert.rejects(pending, { name: "AbortError" });
      assert.deepEqual(await run("encode", ""), { status: "timeout" });
      assert.deepEqual(await run("decode", "/w=="), {
        status: "ok",
        bytesBase64: "/w==",
      });
    },
  );

test("MicroPython validates source without executing it and resets globals", async (t) => {
  await assert.rejects(
    fixture(t, "def encode(", packagePythonCodec),
    /SyntaxError/,
  );
  await assert.rejects(
    fixture(t, "x".repeat(65537), packagePythonCodec),
    /65536/,
  );
  const run = await fixture(
    t,
    `
count=0
def encode(s):
    global count
    count += 1
    return bytearray([count]) + s
def decode(s):
    return "text"
`,
    packagePythonCodec,
  );
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await run("encode", "AP8="), {
      status: "ok",
      bytesBase64: "AQD/",
    });
  assert.deepEqual(await run("decode", ""), { status: "scriptError" });
  const broken = await fixture(
    t,
    'raise ValueError("bad script")',
    packagePythonCodec,
  );
  assert.deepEqual(await broken("encode", ""), { status: "scriptError" });
});
