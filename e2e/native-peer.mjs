import assert from "node:assert/strict";
import { isAbsolute } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { spawnOwned, stopOwned, waitOwned } from "./process.mjs";

export async function withNativePeer(
  helper,
  args,
  logPath,
  work,
  timeoutMs = 8000,
) {
  assert.ok(isAbsolute(helper), "Expected an absolute native helper path");
  const owned = spawnOwned(helper, args, {
    logPath,
    privateStdout: true,
    pipeStdin: true,
  });
  // 写入失败由回调交给当前请求，避免异步 EPIPE 漏出测试生命周期。
  owned.child.stdin.on("error", () => {});
  const reader = createInterface({ input: owned.child.stdout });
  const lines = reader[Symbol.asyncIterator]();
  async function reply() {
    const timeout = new AbortController();
    try {
      const result = await Promise.race([
        lines.next(),
        delay(timeoutMs, null, { signal: timeout.signal, ref: false }).then(
          () => {
            throw new Error("Timed out waiting for the native helper");
          },
        ),
      ]);
      assert.equal(result.done, false, "The native helper exited");
      return JSON.parse(result.value);
    } finally {
      timeout.abort();
    }
  }
  let failure;
  try {
    await work({
      pid: owned.child.pid,
      reply,
      request: async (command) => {
        await new Promise((complete, reject) => {
          owned.child.stdin.write(command + "\n", (error) =>
            error ? reject(error) : complete(),
          );
        });
        return reply();
      },
    });
  } catch (error) {
    failure = { error };
  }
  try {
    owned.child.stdin.end();
    try {
      await waitOwned(owned, AbortSignal.timeout(3000));
    } finally {
      reader.close();
      await stopOwned(owned);
    }
  } catch (error) {
    if (!failure) throw error;
    console.warn("Native helper cleanup failed", error);
  }
  if (failure) throw failure.error;
}
