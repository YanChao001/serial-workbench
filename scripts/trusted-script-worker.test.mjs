import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { on, once } from "node:events";
import test from "node:test";
import { Worker } from "node:worker_threads";

import {
  frameCodecSource,
  sessionFrameSource,
} from "../src/features/workbench/script-frame-codec.ts";

const entry = new URL(
  "../crates/host/src/node_backend/script-worker.mjs",
  import.meta.url,
);

function approve(language, source) {
  return createHash("sha256")
    .update("serial-workbench-script-v1\0")
    .update(language)
    .update("\0")
    .update(source, "utf8")
    .digest("hex");
}

test("a confirmed TypeScript file waits and returns a log and result", async (t) => {
  const source = `
    export default async function run({ delay, log }: {
      delay(ms: number): Promise<void>;
      log(message: string): void;
    }) {
      await delay(1);
      log("script ready");
      return { bytes: [0, 255] };
    }
  `;
  const worker = new Worker(entry, {
    workerData: { language: "ts", source, sourceSha256: approve("ts", source) },
  });
  t.after(() => worker.terminate());
  const exited = once(worker, "exit");
  const [result] = await once(worker, "message");
  assert.deepEqual(result, {
    kind: "completed",
    logs: ["script ready"],
    value: { bytes: [0, 255] },
  });
  assert.deepEqual(await exited, [0]);
});

test("a script changed after confirmation fails before its module is loaded", async (t) => {
  const confirmed = "export default () => null;";
  const source =
    "throw new Error('must never execute'); export default () => null;";
  const worker = new Worker(entry, {
    workerData: {
      language: "js",
      source,
      sourceSha256: approve("js", confirmed),
    },
  });
  t.after(() => worker.terminate());
  const exited = once(worker, "exit");
  const [result] = await once(worker, "message");
  assert.deepEqual(result, {
    kind: "failed",
    code: "SCRIPT_SOURCE_CHANGED",
    message: "Script source differs from the confirmed snapshot",
  });
  assert.deepEqual(await exited, [0]);
});

test("script sends exact bytes and reads the bound session through the task bridge", async (t) => {
  const source = `
    export default async function run({ serial, log }) {
      const rx = await serial.read("17");
      const tx = await serial.send(new Uint8Array([0, 255]));
      log(rx.nextEventSeq);
      return tx.operationId;
    }
  `;
  const worker = new Worker(entry, {
    workerData: { language: "js", source, sourceSha256: approve("js", source) },
  });
  t.after(() => worker.terminate());
  const exited = once(worker, "exit");
  const [read] = await once(worker, "message");
  assert.deepEqual(read, { kind: "serial-read", id: 1, startEventSeq: "17" });
  const writing = once(worker, "message");
  worker.postMessage({
    kind: "serial-result",
    id: 1,
    ok: true,
    value: { events: [], nextEventSeq: "18" },
  });
  assert.deepEqual(await writing, [
    { kind: "serial-send", id: 2, bytesBase64: "AP8=" },
  ]);
  const completed = once(worker, "message");
  worker.postMessage({
    kind: "serial-result",
    id: 2,
    ok: true,
    value: { operationId: "tx-1", outcome: "accepted" },
  });
  assert.deepEqual(await completed, [
    { kind: "completed", logs: ["18"], value: "tx-1" },
  ]);
  assert.deepEqual(await exited, [0]);
});

test("a failed serial operation reaches the script with the bridge error", async (t) => {
  const source =
    "export default ({ serial, log }) => { log('before read'); return serial.read('19'); };";
  const worker = new Worker(entry, {
    workerData: { language: "js", source, sourceSha256: approve("js", source) },
  });
  t.after(() => worker.terminate());
  const exited = once(worker, "exit");
  assert.deepEqual(await once(worker, "message"), [
    { kind: "serial-read", id: 1, startEventSeq: "19" },
  ]);
  const completed = once(worker, "message");
  worker.postMessage({
    kind: "serial-result",
    id: 1,
    ok: false,
    message: "Session epoch changed",
  });
  assert.deepEqual(await completed, [
    {
      kind: "failed",
      logs: ["before read"],
      code: "SCRIPT_SERIAL_FAILED",
      message: "Session epoch changed",
    },
  ]);
  assert.deepEqual(await exited, [0]);
});

test(
  "script failure waits for an outstanding serial receipt and preserves its error",
  { timeout: 5_000 },
  async (t) => {
    const source = `
    import { parentPort } from "node:worker_threads";
    export default ({ serial }) => {
      void serial.send(new Uint8Array([42]));
      setImmediate(() => parentPort.postMessage({ kind: "script-returned" }));
      throw new Error("Script callback failed");
    };
  `;
    const worker = new Worker(entry, {
      workerData: {
        language: "js",
        source,
        sourceSha256: approve("js", source),
      },
    });
    t.after(() => worker.terminate());
    const exited = once(worker, "exit");
    const messages = on(worker, "message", { close: ["exit"] });
    assert.deepEqual((await messages.next()).value, [
      { kind: "serial-send", id: 1, bytesBase64: "Kg==" },
    ]);
    assert.deepEqual((await messages.next()).value, [
      { kind: "script-returned" },
    ]);
    worker.postMessage({
      kind: "serial-result",
      id: 1,
      ok: false,
      message: "Serial write failed",
    });
    assert.deepEqual((await messages.next()).value, [
      {
        kind: "failed",
        code: "SCRIPT_EXECUTION_FAILED",
        message: "Script callback failed",
      },
    ]);
    assert.deepEqual(await exited, [0]);
  },
);

test("generated TypeScript codecs compile against the public SDK", async (t) => {
  // Resolve workspace imports exactly as an SDK consumer inside this checkout.
  await mkdir(".cache", { recursive: true });
  const dir = await mkdtemp(".cache/frame-codec-");
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(resolve(dir, "codec.ts"), frameCodecSource("ts"));
  await writeFile(
    resolve(dir, "selected.ts"),
    sessionFrameSource("ts", "A5 01 02 00 A6", true),
  );
  await writeFile(
    resolve(dir, "tsconfig.json"),
    JSON.stringify({
      extends: "../../tsconfig.node.json",
      include: ["codec.ts", "selected.ts"],
    }),
  );
  execFileSync(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve("typescript/bin/tsc")),
      "--project",
      dir,
      "--noEmit",
    ],
    { stdio: "inherit" },
  );
});

for (const language of ["js", "ts"]) {
  test(
    `confirmed ${language} frame codec returns signed readings without serial I/O`,
    { timeout: 5000 },
    async (t) => {
      const template = frameCodecSource(language);
      async function execute(source) {
        const worker = new Worker(entry, {
          workerData: {
            language,
            source,
            sourceSha256: approve(language, source),
          },
        });
        t.after(() => worker.terminate());
        const exited = once(worker, "exit");
        const [result] = await once(worker, "message");
        assert.equal(result.kind, "completed", JSON.stringify(result));
        assert.deepEqual(await exited, [0]);
        return result;
      }
      assert.deepEqual(await execute(template), {
        kind: "completed",
        logs: ["a5 02 d4 fe 8d"],
        value: { channel: 2, reading: -300 },
      });
      const selected = sessionFrameSource(language, "A5 01 02 00 A6", true);
      assert.deepEqual(await execute(selected), {
        kind: "completed",
        logs: ["a5 01 02 00 a6"],
        value: { length: 5, bytes: [165, 1, 2, 0, 166] },
      });
      const literal = sessionFrameSource(language, "A5 01 02 00 A6", false);
      const decoded = await execute(
        template.replace("encode(2, -300)", literal),
      );
      assert.deepEqual(decoded.value, { channel: 1, reading: 2 });
      const max = await execute(
        sessionFrameSource(language, Array(4096).fill("FF").join(" "), true),
      );
      assert.deepEqual(max.value, {
        length: 4096,
        bytes: Array(4096).fill(255),
      });
      assert.throws(
        () => sessionFrameSource(language, "AA);run()", false),
        /Invalid frame/,
      );
      const vectors = `
      export default function run() {
        const view = Uint8Array.of(0, 0xa5, 2, 0xd4, 0xfe, 0x8d, 0).subarray(1,6);
        const failures = [
          () => encode(-1, 0), () => encode(256, 0), () => encode(1, 32768),
          () => encode(1, -32769), () => encode(1, 1.5),
          () => decode(view.slice(1)), () => decode(new Uint8Array(5)),
          () => decode(Uint8Array.of(0xa5, 2, 0xd4, 0xfe, 0))
        ].map(check => {try { check(); return false; } catch (error) {return error.message;}});
        return [decode(view), decode(encode(0,-32768)), decode(encode(255,32767)), failures];
      }
    `;
      const result = await execute(
        template.slice(0, template.indexOf("export default")) + vectors,
      );
      assert.deepEqual(result.value, [
        { channel: 2, reading: -300 },
        { channel: 0, reading: -32768 },
        { channel: 255, reading: 32767 },
        [
          "Invalid channel",
          "Invalid channel",
          "Invalid reading",
          "Invalid reading",
          "Invalid reading",
          "Invalid frame",
          "Invalid frame",
          "Checksum mismatch",
        ],
      ]);
    },
  );
}
