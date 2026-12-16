// Test-only peer. Both the SDK provider and the Host transport lane run unchanged.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rmdir } from "node:fs/promises";
import { createServer } from "node:net";
import { createPluginTransportLane } from "../crates/host/src/node_backend/transport.mjs";
import { register } from "../packages/plugin-sdk/examples/reference-pipe/main.ts";

let input = "";
for await (const chunk of process.stdin) input += chunk;
const { address, credential } = JSON.parse(input);
let open;
const dispose = await register({
  transports: {
    register(id, handler) {
      assert.equal(id, "reference.pipe.transport");
      open = handler;
    },
  },
});
const windows = process.platform === "win32";
const directory = windows ? null : await mkdtemp("/tmp/swb-session-");
const endpoint = windows ? "swb-session-" + randomUUID() : directory + "/peer";
const received = [];
let peer;
const server = createServer((socket) => {
  peer = socket;
  socket.on("data", (chunk) => {
    received.push(...chunk);
    if (received.length === 2) socket.write(Buffer.from([0x81]));
  });
});
try {
  server.listen(windows ? "\\\\.\\pipe\\" + endpoint : endpoint);
  await once(server, "listening");
  const accepted = once(server, "connection");
  const lane = createPluginTransportLane({
    address,
    credential,
    params: { endpoint },
    open,
  });
  const [socket] = await accepted;
  const closed = once(socket, "close");
  await Promise.all([lane.finished, closed]);
  assert.deepEqual(received, [0, 255]);
} finally {
  peer?.destroy();
  await dispose();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
  if (directory) await rmdir(directory);
}
