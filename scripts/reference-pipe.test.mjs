import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, rmdir } from "node:fs/promises";
import { createServer } from "node:net";
import test from "node:test";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-pipe/manifest.json" with { type: "json" };
import { validPipeEndpoint } from "../packages/plugin-sdk/examples/reference-pipe/endpoint.ts";

// 隔离加载单文件入口，防止相邻的 TypeScript 编译产物掩盖遗漏的依赖。
async function loadBundle() {
  const entry = new URL(
    "../.cache/plugin-sdk/examples/reference-pipe/main.mjs",
    import.meta.url,
  );
  const source = await readFile(entry, "base64");
  return import(`data:text/javascript;base64,${source}`);
}

const { register } = process.argv.includes("--bundle")
  ? await loadBundle()
  : await import("../packages/plugin-sdk/examples/reference-pipe/main.ts");

const windows = process.platform === "win32";

test("endpoint validation uses Host platform limits including UTF-8 byte lengths", () => {
  const path = "/" + "界".repeat(34);
  assert.ok(validPipeEndpoint(path, "darwin"));
  assert.equal(validPipeEndpoint(path + "a", "darwin"), false);
  assert.ok(validPipeEndpoint(path + "abcd", "linux"));
  assert.equal(validPipeEndpoint(path + "abcde", "linux"), false);
  assert.ok(validPipeEndpoint(path + "abcd"));
  assert.equal(validPipeEndpoint(path, "win32"), false);
  assert.ok(validPipeEndpoint("swb-demo", "win32"));
  assert.ok(validPipeEndpoint("a".repeat(128), "win32"));
  assert.equal(validPipeEndpoint("a".repeat(129)), false);
  assert.equal(validPipeEndpoint("/tmp/a\0b"), false);
  assert.equal(validPipeEndpoint(".demo"), false);
  assert.equal(validPipeEndpoint("/" + "😀".repeat(27)), false);
  assert.equal(validPipeEndpoint("swb-demo", "linux"), false);
  assert.equal(validPipeEndpoint("../peer"), false);
});

test("pipe transport declares the local endpoint and device permission", () => {
  assert.ok(validateNodePackageManifest(manifest));
  assert.equal(manifest.main, "dist/main.mjs");
  const [transport] = manifest.contributes.transports;
  assert.deepEqual(transport.inputSchema.required, ["endpoint"]);
  assert.equal(transport.inputSchema.additionalProperties, false);
  assert.deepEqual(transport.permissions, ["device.modify"]);
});

function harness(t) {
  let open;
  const stop = register({
    transports: {
      register(action, handler) {
        assert.equal(action, manifest.contributes.transports[0].actionId);
        open = handler;
      },
    },
  });
  t.after(stop);
  return {
    stop,
    connect: (params, signal = t.signal) => open({ params, signal }),
  };
}

async function pair(t) {
  const { connect, stop } = harness(t);
  const directory = windows ? null : await mkdtemp("/tmp/swb-pipe-");
  const endpoint = windows ? `swb-test-${randomUUID()}` : `${directory}/peer`;
  let peer;
  const server = createServer((socket) => {
    peer = socket;
  });
  t.after(async () => {
    peer?.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    if (directory) await rmdir(directory);
  });
  const ready = once(server, "listening");
  server.listen(windows ? "\\\\.\\pipe\\" + endpoint : endpoint);
  await ready;
  const [, transport] = await Promise.all([
    once(server, "connection", { signal: t.signal }),
    connect({ endpoint }),
  ]);
  return { transport, peer, stop, connect, endpoint };
}

test(
  "local pipe preserves binary writes and drains short reads before EOF",
  { timeout: 5_000 },
  async (t) => {
    const { transport, peer } = await pair(t);
    const options = { signal: t.signal, waitMs: 500 };
    const read = () => transport.read({ ...options, maxBytes: 2 });
    const bytes = Buffer.from([0, 255, 13, 10, 128]);
    const received = [];
    peer.on("data", (chunk) => {
      received.push(...chunk);
      if (received.length >= bytes.length) peer.end(Buffer.from(received));
    });
    assert.equal(await transport.write({ ...options, bytes }), bytes.length);
    const echo = [];
    for (let chunk = await read(); chunk !== null; chunk = await read()) {
      assert.ok(chunk.length <= 2);
      echo.push(...chunk);
    }
    assert.deepEqual(echo, [...bytes]);
    await transport.close();
    await transport.close();
  },
);

test(
  "cancelled reads leave the pipe usable and plugin stop closes the peer",
  { timeout: 5_000 },
  async (t) => {
    const { transport, peer, stop, connect, endpoint } = await pair(t);
    const read = (signal = t.signal) =>
      transport.read({ maxBytes: 1, waitMs: 2_000, signal });
    const controller = new AbortController();
    const cancelled = assert.rejects(read(controller.signal), {
      name: "AbortError",
    });
    controller.abort();
    await cancelled;
    peer.write(Buffer.from([0xfe]));
    assert.deepEqual([...(await read())], [0xfe]);
    peer.resume();
    const closed = once(peer, "close", { signal: t.signal });
    const waiting = read();
    await stop();
    assert.equal(await waiting, null);
    await closed;
    await assert.rejects(connect({ endpoint }));
  },
);

test("local pipe rejects invalid endpoints and extra fields", async (t) => {
  const { connect } = harness(t);
  const name = `swb-test-${randomUUID()}`;
  const endpoint = windows ? name : `/tmp/${name}/peer`;
  for (const params of [
    {},
    { endpoint: 42 },
    { endpoint: "" },
    { endpoint: "a".repeat(129) },
    { endpoint: windows ? "bad/name" : "/" + "界".repeat(40) },
    { endpoint: "bad\0name" },
    { endpoint: windows ? "\\\\remote\\pipe\\peer" : "relative/peer" },
    { endpoint, port: 80 },
  ]) {
    await assert.rejects(connect(params), /expected .*local (pipe|socket)/i);
  }
  await assert.rejects(connect({ endpoint }, AbortSignal.abort()), {
    name: "AbortError",
  });
});
