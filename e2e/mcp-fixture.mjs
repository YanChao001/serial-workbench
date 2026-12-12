import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

// 统一按请求 ID 分发。通知和迟到的响应不会重置超时或占用下次调用。
export function createMcpChannel({ stdin, stdout }, timeoutMs = 15_000) {
  const lines = createInterface({ input: stdout, crlfDelay: Infinity });
  const pending = new Map();
  let id = 0;
  let failure;

  function close(error = new Error("MCP exited")) {
    if (failure) return;
    failure = error;
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
    lines.close();
  }

  stdin.on("error", close);
  lines.on("error", close);
  lines.once("close", () => close());
  lines.on("line", (line) => {
    try {
      const message = JSON.parse(line);
      pending.get(message.id)?.resolve(message);
    } catch (error) {
      close(error);
    }
  });

  function send(message) {
    if (failure) throw failure;
    stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  }

  async function request(method, params) {
    const current = ++id;
    let timer;
    try {
      const message = await new Promise((resolve, reject) => {
        pending.set(current, { resolve, reject });
        timer = setTimeout(
          () => reject(new Error(`MCP timed out on ${method}`)),
          timeoutMs,
        );
        send({ method, params, id: current });
      });
      if (message.error)
        throw Object.assign(
          new Error(`MCP ${method} failed: ${message.error.message}`),
          { code: message.error.code },
        );
      assert.ok(message.result, `MCP ${method} returned no result`);
      return message.result;
    } finally {
      clearTimeout(timer);
      pending.delete(current);
    }
  }

  return { close, request, send };
}

export async function startMcpFixture({
  binary,
  profile,
  clientId,
  host,
  route,
}) {
  const args = ["--profile", profile, "--client-id", clientId];
  if (route)
    args.push("--lan-peer", route.hostId, "--lan-address", route.address);
  const child = spawn(binary, args, {
    windowsHide: true,
    stdio: ["pipe", "pipe", "ignore"],
    env: { ...process.env, SWB_DEV_EXPECTED_HOST_EXECUTABLE: host },
  });
  const exit = once(child, "close");
  void exit.catch(() => {});
  const { close, request, send } = createMcpChannel(child);

  async function stop() {
    child.stdin.end();
    const stopped = await Promise.race([
      exit.then(
        () => true,
        () => true,
      ),
      delay(5000, false, { ref: false }),
    ]);
    if (!stopped) {
      child.kill();
      await exit;
    }
    close();
  }

  try {
    await request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "serial-workbench-e2e", version: "1.0.0" },
    });
    send({ method: "notifications/initialized" });
  } catch (error) {
    await stop();
    throw error;
  }

  return {
    stop,
    async call(
      name,
      target,
      params = {},
      { requestId = randomUUID(), expectedRevision } = {},
    ) {
      const reply = await request("tools/call", {
        name,
        arguments: { target, params, requestId, expectedRevision },
      });
      if (reply.isError === true) {
        const { code } = JSON.parse(reply.content?.[0]?.text ?? "{}");
        throw Object.assign(
          new Error(`MCP tool ${name} failed: ${code ?? "unknown error"}`),
          { code },
        );
      }
      return reply.structuredContent;
    },
  };
}
