import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import { createServer } from "node:net";

export const kermitExample = Buffer.from([0, 10, 35, 38, 128, 255]);
export const kermitQuotedExample = Buffer.from("#@#J###&&#@&#?");
export const kermitInit = Buffer.from("~% @-#&1  ");

// The isolated peer implements only the standard short-packet fixture.
export function kermitPacket(sequence, kind, data = "") {
  const payload = Buffer.from(data);
  const body = Buffer.concat([
    Buffer.from([35 + payload.length, 32 + sequence, kind.charCodeAt(0)]),
    payload,
  ]);
  const sum = body.reduce((total, byte) => total + byte, 0);
  const checksum = 32 + ((sum + ((sum & 0xc0) >> 6)) & 63);
  return Buffer.concat([Buffer.from([1]), body, Buffer.from([checksum, 13])]);
}

export async function withFileTransferPeer(work) {
  const changes = new EventEmitter();
  const server = createServer();
  const sockets = new Set();
  const arrivals = [];
  let socket;
  let failed;
  let offset = 0;
  let bytes = Buffer.alloc(0);
  server.on("connection", (connection) => {
    sockets.add(connection);
    connection.on("error", (error) => {
      failed = error;
      changes.emit("change");
    });
    connection.once("close", () => {
      sockets.delete(connection);
      changes.emit("change");
    });
    if (socket) {
      failed = new Error("Unexpected second file transfer connection");
      connection.destroy();
      changes.emit("change");
      return;
    }
    socket = connection;
    socket.setNoDelay(true);
    socket.on("data", (chunk) => {
      arrivals.push({ offset: bytes.length, milliseconds: performance.now() });
      bytes = Buffer.concat([bytes, chunk]);
      changes.emit("change");
    });
    changes.emit("change");
  });
  const listening = once(server, "listening");
  server.listen(0, "127.0.0.1");
  await listening;

  async function waitFor(predicate) {
    const signal = AbortSignal.timeout(12000);
    while (!predicate()) {
      if (failed) throw failed;
      if (socket?.destroyed)
        throw new Error(
          "File transfer socket closed before the expected bytes",
        );
      await once(changes, "change", { signal });
    }
    if (failed) throw failed;
  }

  async function read(length) {
    await waitFor(() => bytes.length >= offset + length);
    const result = bytes.subarray(offset, offset + length);
    offset += length;
    return result;
  }

  try {
    const { port } = server.address();
    return await work({
      port,
      connected: () => waitFor(() => socket !== undefined),
      received: () => bytes.length,
      receivedSince: (start) => bytes.subarray(start),
      arrivalAt: (position) =>
        arrivals.findLast(({ offset }) => offset <= position)?.milliseconds,
      read,
      async readUntil(delimiter, limit) {
        let end;
        await waitFor(() => {
          end = bytes.indexOf(delimiter, offset);
          assert.ok(
            end >= 0 ? end - offset <= limit : bytes.length - offset <= limit,
            "The peer received more bytes than the bounded command allows",
          );
          return end >= 0;
        });
        const result = bytes.subarray(offset, end);
        offset = end + 1;
        return result;
      },
      async expectPacket(sequence, kind, data = "") {
        const header = await read(2);
        assert.equal(header[0], 1);
        assert.ok(header[1] >= 35 && header[1] <= 126);
        const tail = await read(header[1] - 31);
        const packet = Buffer.concat([header, tail]);
        assert.deepEqual(packet, kermitPacket(sequence, kind, data));
      },
      async write(data) {
        await new Promise((resolve, reject) =>
          socket.write(data, (error) => (error ? reject(error) : resolve())),
        );
      },
    });
  } finally {
    for (const connection of sockets) connection.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}
