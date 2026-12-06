import assert from "node:assert/strict";
import { once } from "node:events";
import { createConnection } from "node:net";
import test from "node:test";
import {
  createMicroPythonFile,
  deleteMicroPythonFile,
  listMicroPythonDirectory,
  readMicroPythonFile,
} from "../packages/plugin-sdk/examples/reference-device-files/micropython.ts";
import { withDeviceFilesPeer } from "./device-files-peer.mjs";

test("the TCP device peer tracks bytes created, read and removed by the signed action implementation", async () => {
  await withDeviceFilesPeer(async (peer) => {
    const socket = createConnection({ host: "127.0.0.1", port: peer.port });
    try {
      await once(socket, "connect");
      await peer.connected();
      const stream = socket[Symbol.asyncIterator]();
      const channel = {
        read: async () => (await stream.next()).value,
        write: (bytes) =>
          new Promise((resolve, reject) => {
            socket.write(bytes, (error) => (error ? reject(error) : resolve()));
          }),
      };
      const signal = AbortSignal.timeout(10_000);
      const bytes = Buffer.from("ab00fe07", "hex");
      const file = "/flash/new.bin";
      const directory = "/flash";
      const transfer = async (action, path, expected, run) => {
        const [result] = await Promise.all([
          run(),
          peer.exchange(action, path, expected),
        ]);
        assert.equal(result.outcome, "completed");
        assert.equal(result.console, "restored");
        return result;
      };
      const list = () =>
        transfer("list", directory, undefined, () =>
          listMicroPythonDirectory(channel, signal, directory, 0, 64),
        );
      const before = await list();
      assert.deepEqual(
        before.entries.map(({ name }) => name),
        ["wave.bin"],
      );
      const created = await transfer("create", file, bytes, () =>
        createMicroPythonFile(channel, signal, file, bytes.toString("base64")),
      );
      assert.equal(created.status, "created");
      const result = await transfer(
        "read",
        file,
        { offset: 1, length: 2 },
        () => readMicroPythonFile(channel, signal, file, 1, 2),
      );
      assert.equal(result.bytesBase64, bytes.subarray(1, 3).toString("base64"));
      assert.equal(result.hasMore, true);
      const deleted = await transfer("delete", file, undefined, () =>
        deleteMicroPythonFile(channel, signal, file),
      );
      assert.equal(deleted.status, "deleted");
      assert.deepEqual((await list()).entries, before.entries);
      assert.deepEqual(
        peer.commands.map(({ action }) => action),
        ["list", "create", "read", "delete", "list"],
      );
    } finally {
      socket.destroy();
    }
  });
});
