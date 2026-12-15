import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createConnection } from "node:net";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

export async function startPeer(t, peer, args) {
  const processHandle = spawn(process.execPath, [peer, ...args], {
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const exited = once(processHandle, "exit");
  let errorText = "";
  processHandle.stderr.setEncoding("utf8").on("data", (chunk) => {
    errorText += chunk;
  });
  t.after(async () => {
    if (processHandle.exitCode === null && processHandle.signalCode === null)
      processHandle.kill();
    await exited;
  });
  const output = createInterface({ input: processHandle.stdout });
  const [description] = await Promise.race([
    once(output, "line"),
    exited.then(([exitCode]) => {
      throw new Error(
        `Peer exited before listening (${exitCode}): ${errorText}`,
      );
    }),
  ]);
  const match = /^127\.0\.0\.1:(\d+)$/.exec(description);
  assert.ok(match, description);
  return Number(match[1]);
}

export async function transact(t, port, firstChunk, lastChunk) {
  const connection = createConnection({ host: "127.0.0.1", port });
  t.after(() => connection.destroy());
  const closed = once(connection, "close");
  const parts = [];
  connection.on("data", (chunk) => parts.push(chunk));
  await once(connection, "connect");
  connection.write(firstChunk);
  await delay(30);
  assert.equal(parts.length, 0, "partial and unrelated input is silent");
  connection.end(lastChunk);
  await closed;
  return Buffer.concat(parts);
}
