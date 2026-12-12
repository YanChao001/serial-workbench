import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import test from "node:test";
import { createMcpChannel } from "./mcp-fixture.mjs";

function channel(t, timeoutMs) {
  const stdout = new PassThrough();
  const sent = [];
  const stdin = new PassThrough();
  stdin.on("data", (line) => sent.push(JSON.parse(line.toString())));
  const { request, close } = createMcpChannel({ stdin, stdout }, timeoutMs);
  t.after(() => close());
  return {
    request,
    sent,
    stdout,
    reply: (message) => stdout.write(JSON.stringify(message) + "\r\n"),
  };
}

test("MCP routes out-of-order replies to the right caller and skips notifications", async (t) => {
  const { request, sent, reply } = channel(t);
  const first = request("first");
  const second = request("second");
  reply({ id: sent[1].id, result: { order: 2 } });
  reply({ method: "notifications/tools/list_changed" });
  reply({ id: sent[0].id, error: { code: -1, message: "denied" } });
  await assert.rejects(first, {
    code: -1,
    message: "MCP first failed: denied",
  });
  assert.deepEqual(await second, { order: 2 });
});

test("timed-out MCP requests do not consume the next response", async (t) => {
  const { request, sent, reply } = channel(t, 10);
  await assert.rejects(request("slow"), /MCP timed out on slow/);
  const next = request("next");
  reply({ id: sent[1].id, result: { ok: true } });
  reply({ id: sent[0].id, result: { late: true } });
  assert.deepEqual(await next, { ok: true });
});

test("MCP exit settles pending calls and rejects new requests", async (t) => {
  const { request, stdout } = channel(t);
  const pending = [request("one"), request("two")];
  stdout.end();
  await Promise.all(pending.map((call) => assert.rejects(call, /MCP exited/)));
  await assert.rejects(request("after"), /MCP exited/);
});
