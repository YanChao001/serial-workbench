import { once } from "node:events";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import { loopbackTls } from "./test-fixtures/loopback-tls.mjs";
import { pathToFileURL } from "node:url";

const require = createRequire(
  new URL("../packages/plugin-sdk/package.json", import.meta.url),
);
const { Aedes } = await import(pathToFileURL(require.resolve("aedes")).href);

export async function startBroker({ tls = false } = {}) {
  const broker = await Aedes.createBroker();
  const server = tls
    ? createTlsServer(loopbackTls(), broker.handle)
    : createServer(broker.handle);
  const sockets = new Set();
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    broker,
    url: (tls ? "mqtts" : "mqtt") + "://127.0.0.1:" + server.address().port,
    async close() {
      const closed = once(server, "close");
      server.close();
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => broker.close(resolve));
      await closed;
    },
  };
}
