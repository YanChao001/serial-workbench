import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { copyFile, writeFile } from "node:fs/promises";
import { loopbackCaDer, loopbackTls } from "./test-fixtures/loopback-tls.mjs";
import { packLocalPlugin } from "./pack-local-plugin.mjs";
import { build } from "esbuild";

assert.ok(
  process.env.SWB_NODE_RUNTIME_TEST_ROOT,
  "Prepare the fixed Node runtime first",
);

const source = "packages/plugin-sdk/examples/reference-http-push";
const output = ".cache/plugin-sdk/examples/reference-http-push";
const stage = output + "/stage";
await build({
  entryPoints: [source + "/main.ts"],
  platform: "node",
  target: "node26",
  format: "esm",
  bundle: true,
  outfile: stage + "/dist/main.mjs",
});
await copyFile(source + "/manifest.json", stage + "/manifest.json");
for (const name of ["LICENSE", "NOTICE"])
  await copyFile(name, stage + "/" + name);
await writeFile(output + "/http-push.zip", await packLocalPlugin(stage));

async function runHost(url, { authenticated = false, tls = false }) {
  const env = {
    ...process.env,
    SWB_HTTP_PUSH_URL: url,
    SWB_TEST_HTTP_PUSH_URL: url,
    SWB_TEST_HTTP_PUSH_AUTH: authenticated ? "1" : "0",
  };
  if (authenticated) env.SWB_HTTP_PUSH_AUTH_REF = "example-test";
  else delete env.SWB_HTTP_PUSH_AUTH_REF;
  if (tls) env.SWB_HTTP_PUSH_CA_DER_BASE64 = loopbackCaDer;
  else delete env.SWB_HTTP_PUSH_CA_DER_BASE64;
  const child = spawn(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--test",
      "client_parity",
      "node_plugins::http_push::host_http_push_virtual_rx",
      "--",
      "--ignored",
      "--exact",
      "--nocapture",
    ],
    { env, stdio: "inherit", windowsHide: true },
  );
  const [code, signal] = await once(child, "close");
  assert.equal(code, 0, `HTTP push Host test failed (${signal ?? code})`);
}

for (const tls of [false, true]) {
  const requests = [];
  const receive = async (request, response) => {
    const chunks = [];
    try {
      for await (const chunk of request) chunks.push(chunk);
      requests.push({
        anonymous: request.headers.authorization === undefined,
        method: request.method,
        path: request.url,
        key: request.headers["idempotency-key"],
        body: Buffer.concat(chunks),
      });
      if (requests.length >= 4)
        response.writeHead(429, { "Retry-After": "60" }).end();
      else response.writeHead(requests.length === 2 ? 503 : 204).end();
    } catch {
      requests.push(null);
      response.destroy();
    }
  };
  const server = tls
    ? createHttpsServer(loopbackTls(), receive)
    : createServer(receive);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const scheme = tls ? "https" : "http";
    await runHost(`${scheme}://127.0.0.1:${server.address().port}/rx`, { tls });
  } finally {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  }

  assert.equal(requests.length, 4);
  const [empty, first, retry, limited] = requests;
  for (const request of [empty, first]) {
    assert.ok(request);
    assert.ok(request.anonymous);
    assert.equal(request.method, "POST");
    assert.equal(request.path, "/rx");
    assert.equal(
      request.key,
      createHash("sha256").update(request.body).digest("hex"),
    );
  }
  const packets = JSON.parse(empty.body.toString("utf8")).events;
  assert.equal(packets.length, 2);
  assert.equal(BigInt(packets[1].eventSeq), BigInt(packets[0].eventSeq) + 1n);
  for (const packet of packets) {
    assert.equal(packet.byteStart, "0");
    assert.equal(packet.byteEnd, "0");
    assert.equal(packet.bytesBase64, "");
  }
  assert.deepEqual(retry, first);
  assert.deepEqual(limited, first);

  const { events, instanceEpoch } = JSON.parse(first.body.toString("utf8"));
  assert.equal(typeof instanceEpoch, "string");
  assert.match(instanceEpoch, /^[0-9]+$/);
  const received = Buffer.concat(
    events.map(({ bytesBase64 }) => Buffer.from(bytesBase64, "base64")),
  );
  assert.deepEqual(received, Buffer.from("SWB-HTTP-test"));
  if (tls) {
    console.log("HTTP push verified HTTPS with private CA");
  } else {
    console.log("HTTP push verified two empty RX messages at byte offset zero");
    console.log(
      "HTTP push verified 503 → 204 with identical body and idempotency key, then 429 and no further POST",
    );
  }
}

await runHost("https://receiver.invalid/rx", { authenticated: true });
console.log(
  "HTTP push verified Host bearer preflight and stale batch rejection without sending",
);
