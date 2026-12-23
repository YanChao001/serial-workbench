import assert from "node:assert/strict";
import { withNativePeer } from "./native-peer.mjs";

export async function withGlobalSendPeer(helper, logPath, work) {
  await withNativePeer(
    helper,
    process.platform === "win32" ? ["--global-send"] : [],
    logPath,
    async ({ pid, reply, request }) => {
      const ready = await reply();
      assert.equal(ready.ready, true);
      assert.equal(ready.pid, pid);
      assert.equal(typeof ready.canPost, "boolean");
      await work(ready, async (command) => {
        const response = await request(command);
        assert.equal(response.ok, true, response.error);
        return response;
      });
    },
  );
}
