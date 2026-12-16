import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import { register } from "../packages/plugin-sdk/examples/reference-esp-backtrace/main.ts";
import manifest from "../packages/plugin-sdk/examples/reference-esp-backtrace/manifest.json" with { type: "json" };
import { decodeFirmware } from "../packages/plugin-sdk/examples/reference-symbols/decode.ts";
const elfSha256 =
  "96f195b0cb3d0ac9200d054246571787d4ccd2f6e21ce86647904dbfb798bda5";
const frame = "0x00001014:0x3ffb5030";
const trace = "Backtrace: " + frame + " 0x00001040:0x3ffb5050 " + frame;
const action = manifest.contributes.actions[0];
const ajv = new Ajv();
const input = ajv.compile(action.inputSchema);
const output = ajv.compile(action.outputSchema);
const handlers = new Map();
register({ actions: { register: (id, handler) => handlers.set(id, handler) } });
const convert = (params, signal = new AbortController().signal) =>
  handlers.get(action.actionId)({ params }, { signal });

test("ESP-IDF frame conversion preserves order and maps only PCs in the matching example build", async () => {
  assert.ok(validateNodePackageManifest(manifest));
  assert.deepEqual([...handlers.keys()], [action.actionId]);
  assert.deepEqual(action.targetKinds, ["host"]);
  assert.deepEqual(manifest.permissions.externalTools, []);
  assert.ok(input({ elfSha256, trace }));
  const result = await convert({ elfSha256, trace });
  assert.ok(output(result));
  assert.equal(result.elfSha256, elfSha256);
  assert.deepEqual(
    result.frames.map(({ sp }) => sp),
    ["0x3ffb5030", "0x3ffb5050", "0x3ffb5030"],
  );
  const bytes = Uint8Array.from(
    Buffer.from(
      readFileSync(
        new URL("./fixtures/symbol-demo.base64", import.meta.url),
        "utf8",
      ),
      "base64",
    ),
  );
  const report = [result.elfSha256, ...result.frames.map((f) => f.pc)].join(
    "\n",
  );
  const decoded = await decodeFirmware(bytes.buffer, report);
  assert.deepEqual(
    decoded.rows.map(({ source }) => source.line),
    [2, 6, 2],
  );
});
test("ESP conversion rejects incomplete traces, combined tasks, partial digests and trailing annotations", async () => {
  for (const bad of [
    "Backtrace:",
    "0x00001014:0x3ffb5030",
    trace + " |<-CORRUPTED",
    trace + "\n" + trace,
    trace + " 0x00001012",
    "Backtrace: " + (frame + " ").repeat(257),
  ]) {
    const result = await convert({ elfSha256, trace: bad });
    assert.ok(output(result));
    assert.deepEqual(result, { status: "invalid" });
  }
  assert.deepEqual(
    await convert({ elfSha256: elfSha256.slice(0, 16), trace }),
    { status: "invalid" },
  );
  assert.equal(input({ elfSha256, trace, extra: true }), false);
});
test("ESP conversion accepts 256 complete frames and observes cancellation before parsing", async () => {
  const line = "Backtrace: " + Array(256).fill(frame.toUpperCase()).join("\t");
  const result = await convert({ elfSha256, trace: line });
  assert.ok(output(result));
  assert.equal(result.frames.length, 256);
  assert.equal(result.frames[0].pc, "0x00001014");
  assert.throws(() => convert({ elfSha256, trace }, AbortSignal.abort()), {
    name: "AbortError",
  });
});
