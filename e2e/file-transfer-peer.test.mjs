import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import test from "node:test";
import { kermitPacket, withFileTransferPeer } from "./file-transfer-peer.mjs";

test("the independent TCP peer reads split and coalesced transfer bytes", async () => {
  await withFileTransferPeer(async (peer) => {
    const socket = createConnection({ host: "127.0.0.1", port: peer.port });
    try {
      await once(socket, "connect");
      await peer.connected();
      socket.write("A");
      assert.equal((await peer.read(1)).toString(), "A");
      const file = "012b2146504f52542e42494e410d";
      const ack = "01232359410d";
      assert.equal(kermitPacket(1, "F", "PORT.BIN").toString("hex"), file);
      assert.equal(kermitPacket(3, "Y").toString("hex"), ack);
      socket.write(
        Buffer.concat([Buffer.from("\r\n"), Buffer.from(file + ack, "hex")]),
      );
      assert.equal((await peer.read(2)).toString(), "\r\n");
      await peer.expectPacket(1, "F", "PORT.BIN");
      await peer.expectPacket(3, "Y");
      assert.ok(peer.arrivalAt(1) >= peer.arrivalAt(0));
      assert.equal(peer.receivedSince(3).toString("hex"), file + ack);

      const received = once(socket, "data");
      await peer.write(Buffer.from([0x01, 0xff]));
      assert.deepEqual((await received)[0], Buffer.from([0x01, 0xff]));
    } finally {
      socket.destroy();
    }
  });
});
