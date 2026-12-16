import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-http-push/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-http-push/main.ts";

const actionId = "swb.market.http-push.post";
const scope = { hostId: "test-host", sessionId: "echo", sessionEpoch: "2" };
const host = { hostId: scope.hostId, instanceEpoch: "1" };
const target = { kind: "session", id: scope.sessionId, ...scope };
const time = {
  clockId: "clock",
  sourceMonoNs: "1000",
  precision: { source: "host_read", resolutionNs: "100" },
};
const rx = {
  ...scope,
  ...host,
  eventSeq: "1",
  time,
  kind: "rx",
  payload: { byteStart: "0", byteEnd: "3", bytesBase64: "AP8K" },
};
const tx = {
  ...scope,
  ...host,
  eventSeq: "2",
  time,
  kind: "tx_intent",
  payload: {
    operationId: "send-1",
    byteStart: "0",
    byteEnd: "2",
    bytesBase64: "VFg=",
  },
};
const page = { events: [rx, tx], nextEventSeq: "3", hasMore: true };
const descriptor = manifest.contributes.actions.find(
  (entry) => entry.actionId === actionId,
);
const validOutput = new Ajv({ strict: false }).compile(descriptor.outputSchema);

async function receiver(t, respond) {
  const requests = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({
      method: request.method,
      path: request.url,
      key: request.headers["idempotency-key"],
      body: Buffer.concat(chunks).toString("utf8"),
    });
    respond(response, requests.length);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return { url: `http://127.0.0.1:${server.address().port}/rx`, requests };
}

function adapter(t, endpoint) {
  const previous = process.env.SWB_HTTP_PUSH_URL;
  const actions = new Map();
  try {
    if (endpoint === undefined) delete process.env.SWB_HTTP_PUSH_URL;
    else process.env.SWB_HTTP_PUSH_URL = endpoint;
    const stop = register({
      actions: { register: (id, handler) => actions.set(id, handler) },
    });
    t.after(stop);
  } finally {
    if (previous === undefined) delete process.env.SWB_HTTP_PUSH_URL;
    else process.env.SWB_HTTP_PUSH_URL = previous;
  }
  const post = actions.get(actionId);
  assert.equal(typeof post, "function");
  return async ({
    url = endpoint,
    read = async () => page,
    signal = t.signal,
    retries = 1,
  } = {}) => {
    const result = await post(
      { ...host, target, params: { url, startEventSeq: "1", retries } },
      { streams: { read }, signal },
    );
    assert.equal(validOutput(result), true, JSON.stringify(validOutput.errors));
    return result;
  };
}

test("HTTP push retries the same RX-only batch and key after a 503", async (t) => {
  assert.equal(validateNodePackageManifest(manifest), true);
  assert.deepEqual(descriptor.permissions, ["content.read"]);
  assert.deepEqual(descriptor.targetKinds, ["session"]);
  const { url, requests } = await receiver(t, (response, count) => {
    response.writeHead(count === 1 ? 503 : 204).end();
  });
  const push = adapter(t, url);
  let reads = 0;
  const result = await push({
    async read(query) {
      assert.deepEqual(query, {
        sessionId: target.sessionId,
        sessionEpoch: target.sessionEpoch,
        startEventSeq: "1",
        maxEvents: reads ? "2" : "16",
        maxBytes: "65536",
      });
      reads++;
      return page;
    },
  });
  assert.equal(reads, 2);
  assert.deepEqual(result, {
    outcome: "delivered",
    attempts: 2,
    status: 204,
    rxCount: 1,
    nextEventSeq: "3",
    hasMore: true,
  });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].method, "POST");
  assert.equal(requests[0].path, "/rx");
  assert.ok(requests[0].key);
  assert.deepEqual(requests[1], requests[0]);
  assert.deepEqual(JSON.parse(requests[0].body), {
    ...scope,
    events: [{ eventSeq: "1", ...rx.payload }],
  });
  assert.equal(validOutput({ ...result, attempts: -1 }), false);
});

test("missing or different HTTP destinations are rejected before reading RX", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(204).end(),
  );
  let reads = 0;
  const read = async () => {
    reads++;
    return page;
  };
  const rejected = /destination not approved/i;
  await assert.rejects(adapter(t)({ url, read }), rejected);
  await assert.rejects(
    adapter(t, url)({ url: url + "/other", read }),
    rejected,
  );
  for (const invalid of [
    url + "?debug=true",
    url + "#fragment",
    "http://example.invalid/rx",
    "https://user@example.invalid/rx",
    "not a URL",
  ]) {
    await assert.rejects(adapter(t, invalid)({ read }), rejected);
  }
  assert.equal(reads, 0);
  assert.deepEqual(requests, []);
});

test("retry exhaustion retains the cursor and does not enqueue more work", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(503).end(),
  );
  const result = await adapter(t, url)({ retries: 1 });
  assert.equal(result.outcome, "failed");
  assert.equal(result.status, 503);
  assert.equal(result.attempts, 2);
  assert.equal(requests.length, 2);
  assert.equal(result.nextEventSeq, "1");
});

async function denyRead() {
  throw Object.assign(new Error("Access changed"), {
    code: "PERMISSION_DENIED",
  });
}

test("revoking read access after a 503 prevents another POST", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(503).end(),
  );
  const push = adapter(t, url);
  await assert.rejects(
    push({ read: async () => (requests.length ? denyRead() : page) }),
    { code: "PERMISSION_DENIED" },
  );
  assert.equal(requests.length, 1);
});

test("a changed session page after a 503 cannot be retried", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(503).end(),
  );
  const changed = { ...rx, sessionEpoch: "3" };
  const result = await adapter(
    t,
    url,
  )({
    read: async () =>
      requests.length ? { ...page, events: [changed, tx] } : page,
  });
  assert.equal(result.outcome, "gap");
  assert.equal(result.nextEventSeq, "1");
  assert.equal(requests.length, 1);
});

test("denied reads, stream gaps and pages without RX cannot post", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(204).end(),
  );
  const push = adapter(t, url);
  await assert.rejects(push({ read: denyRead }), { code: "PERMISSION_DENIED" });
  const gap = {
    ...tx,
    kind: "gap",
    payload: { reason: "reader_gap", knownExtent: false },
  };
  const broken = await push({
    read: async () => ({ ...page, events: [rx, gap] }),
  });
  assert.equal(broken.outcome, "gap");
  assert.equal(broken.attempts, 0);
  const empty = await push({
    read: async () => ({
      events: [{ ...tx, eventSeq: "1" }],
      nextEventSeq: "2",
      hasMore: false,
    }),
  });
  assert.equal(empty.outcome, "empty");
  assert.equal(empty.nextEventSeq, "2");
  assert.deepEqual(requests, []);
});

test("HTTP push does not follow a redirect or advance the failed cursor", async (t) => {
  const { url, requests } = await receiver(t, (response, count) => {
    if (count === 1) response.writeHead(307, { location: "/other" }).end();
    else response.writeHead(204).end();
  });
  const result = await adapter(t, url)();
  assert.equal(result.outcome, "failed");
  assert.equal(result.status, 307);
  assert.equal(result.nextEventSeq, "1");
  assert.equal(requests.length, 1);
  assert.equal(requests[0].path, "/rx");
});

test(
  "cancelling an in-flight HTTP push frees its slot for the next batch",
  { timeout: 5_000 },
  async (t) => {
    const controller = new AbortController();
    const arrived = Promise.withResolvers();
    const closed = Promise.withResolvers();
    const { url, requests } = await receiver(t, (response, count) => {
      if (count === 1) {
        response.once("close", closed.resolve);
        arrived.resolve();
      } else response.writeHead(204).end();
    });
    const push = adapter(t, url);
    const pending = push({ signal: controller.signal });
    try {
      await arrived.promise;
      const concurrent = await push({ read: denyRead });
      assert.equal(concurrent.outcome, "busy");
      assert.equal(concurrent.attempts, 0);
      assert.equal(concurrent.nextEventSeq, "1");
    } finally {
      controller.abort();
      await assert.rejects(pending, { name: "AbortError" });
    }
    await closed.promise;
    assert.equal(requests.length, 1);
    assert.equal((await push()).outcome, "delivered");
    assert.equal(requests.length, 2);
  },
);
