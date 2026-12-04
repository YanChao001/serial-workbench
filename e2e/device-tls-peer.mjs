import { createPrivateKey, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:https";
import { WebSocketServer } from "ws";
import serverCertificates from "../scripts/test-fixtures/device-websocket-certificates.json" with { type: "json" };
import clientCertificates from "../scripts/test-fixtures/device-websocket-windows-client.json" with { type: "json" };

const loopback = "127.0.0.1";
const path = "/device";
const key = createPrivateKey({
  // Shared synthetic fixture key for the two server leaves.
  key: Buffer.concat([
    Buffer.from("302e020100300506032b657004220420", "hex"),
    Buffer.alloc(32, 0x37),
  ]),
  format: "der",
  type: "pkcs8",
}).export({ format: "pem", type: "pkcs8" });

function fingerprint(pemOrDer) {
  return new X509Certificate(pemOrDer).fingerprint256
    .replaceAll(":", "")
    .toLowerCase();
}

function context(certificate) {
  return {
    key,
    cert: serverCertificates[certificate],
    ca: clientCertificates.root,
    minVersion: "TLSv1.3",
    maxVersion: "TLSv1.3",
  };
}

export async function startDeviceTlsPeer() {
  const server = createServer({
    ...context("current"),
    requestCert: true,
    rejectUnauthorized: true,
  });
  const websocket = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const connections = [];
  const listenerSockets = new Set();

  server.on("connection", (socket) => {
    listenerSockets.add(socket);
    socket.once("close", () => listenerSockets.delete(socket));
  });

  server.on("upgrade", (request, socket, head) => {
    if (request.url !== path || !socket.authorized) {
      socket.destroy();
      return;
    }
    const leaf = socket.getPeerCertificate().raw;
    websocket.handleUpgrade(request, socket, head, (peer) => {
      const received = [];
      const connection = {
        fingerprint: fingerprint(leaf),
        received,
        closeCode: null,
      };
      connections.push(connection);
      peer.on("error", () => peer.terminate());
      peer.on("close", (code) => {
        connection.closeCode = code;
      });
      peer.on("message", (data, binary) => {
        received.push({ hex: Buffer.from(data).toString("hex"), binary });
        peer.send(data, { binary });
      });
    });
  });

  const listening = once(server, "listening");
  server.listen(0, loopback);
  await listening;
  return {
    url: "wss://" + loopback + ":" + server.address().port + path,
    ca: serverCertificates.ca,
    serverPins: {
      current: fingerprint(serverCertificates.current),
      replacement: fingerprint(serverCertificates.replacement),
    },
    identityPins: {
      p256: clientCertificates.identities.p256.sha256,
      p384: clientCertificates.identities.p384.sha256,
    },
    connections,
    useServerCertificate(certificate) {
      server.setSecureContext(context(certificate));
    },
    async close() {
      for (const peer of websocket.clients) peer.terminate();
      for (const socket of listenerSockets) socket.destroy();
      await Promise.all([
        new Promise((resolve) => websocket.close(resolve)),
        new Promise((resolve) => server.close(resolve)),
      ]);
    },
  };
}
