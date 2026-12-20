import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { loopbackCaDer, loopbackTls } from "./test-fixtures/loopback-tls.mjs";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-http-push/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-http-push/main.ts";

const actionId = "swb.market.http-push.post";
const previewId = "swb.market.http-push.preview";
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

const validPreview = new Ajv({ strict: false }).compile(
  manifest.contributes.actions.find((entry) => entry.actionId === previewId)
    .outputSchema,
);

async function receiver(t, respond, tls = false) {
  const requests = [];
  const receive = async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({
      method: request.method,
      path: request.url,
      key: request.headers["idempotency-key"],
      body: Buffer.concat(chunks).toString("utf8"),
    });
    respond(response, requests.length);
  };
  const server = tls
    ? createHttpsServer(loopbackTls(), receive)
    : createServer(receive);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
  });
  return {
    url: `${tls ? "https" : "http"}://127.0.0.1:${server.address().port}/rx`,
    requests,
  };
}

function adapter(t, endpoint, authenticated = false, ca) {
  const previousCa = process.env.SWB_HTTP_PUSH_CA_DER_BASE64;
  const previousRef = process.env.SWB_HTTP_PUSH_AUTH_REF;
  const previous = process.env.SWB_HTTP_PUSH_URL;
  const actions = new Map();
  try {
    if (ca === undefined) delete process.env.SWB_HTTP_PUSH_CA_DER_BASE64;
    else process.env.SWB_HTTP_PUSH_CA_DER_BASE64 = ca;
    if (endpoint === undefined) delete process.env.SWB_HTTP_PUSH_URL;
    else process.env.SWB_HTTP_PUSH_URL = endpoint;
    if (authenticated) process.env.SWB_HTTP_PUSH_AUTH_REF = "test-reference";
    else delete process.env.SWB_HTTP_PUSH_AUTH_REF;
    const stop = register({
      actions: { register: (id, handler) => actions.set(id, handler) },
    });
    t.after(stop);
  } finally {
    if (previousCa === undefined)
      delete process.env.SWB_HTTP_PUSH_CA_DER_BASE64;
    else process.env.SWB_HTTP_PUSH_CA_DER_BASE64 = previousCa;
    if (previousRef === undefined) delete process.env.SWB_HTTP_PUSH_AUTH_REF;
    else process.env.SWB_HTTP_PUSH_AUTH_REF = previousRef;
    if (previous === undefined) delete process.env.SWB_HTTP_PUSH_URL;
    else process.env.SWB_HTTP_PUSH_URL = previous;
  }
  const post = actions.get(actionId);
  const previewPage = actions.get(previewId);
  assert.equal(typeof previewPage, "function");
  assert.equal(typeof post, "function");
  return async ({
    url = endpoint,
    authMode,
    httpPush,
    read = async () => page,
    signal = t.signal,
    retries = 1,
    instanceEpoch = host.instanceEpoch,
    session = target,
    preview = false,
    stopBefore,
    batch,
  } = {}) => {
    const params = { url, startEventSeq: "1" };
    if (stopBefore !== undefined) params.stopBefore = stopBefore;
    if (!preview) params.retries = retries;
    if (batch !== undefined) params.batch = batch;
    if (authMode !== undefined) params.authMode = authMode;
    const result = await (preview ? previewPage : post)(
      { ...host, instanceEpoch, target: session, params },
      { streams: { read }, signal, httpPush },
    );
    const validate = preview ? validPreview : validOutput;
    assert.equal(validate(result), true, JSON.stringify(validate.errors));
    return result;
  };
}

const secureUrl = "https://receiver.invalid/rx";
const authMode = "host_bearer";

test("HTTP push accepts a single canonical CA only for an approved HTTPS receiver", (t) => {
  const leaf = new X509Certificate(loopbackTls().cert).raw.toString("base64");
  const two = Buffer.concat([
    Buffer.from(loopbackCaDer, "base64"),
    Buffer.from(loopbackCaDer, "base64"),
  ]).toString("base64");
  for (const authenticated of [false, true]) {
    for (const ca of [
      "",
      "invalid",
      leaf,
      two,
      loopbackCaDer + "!",
      "A".repeat(44 * 1024 + 1),
    ])
      assert.throws(
        () => adapter(t, secureUrl, authenticated, ca),
        /Invalid HTTP push CA/,
      );
    assert.throws(
      () =>
        adapter(t, "http://127.0.0.1:8080/rx", authenticated, loopbackCaDer),
      /Invalid HTTP push CA/,
    );
  }
});

test("private trust is scoped to one HTTPS receiver and never overrides hostname verification", async (t) => {
  const { url, requests } = await receiver(
    t,
    (response) => response.writeHead(204).end(),
    true,
  );
  async function untrusted(push) {
    const result = await push({ retries: 0 });
    assert.equal(result.outcome, "failed");
    assert.equal(result.status, 0);
    assert.equal(result.nextEventSeq, "1");
  }
  await untrusted(adapter(t, url));
  await untrusted(
    adapter(t, url.replace("127.0.0.1", "localhost"), false, loopbackCaDer),
  );
  assert.equal(requests.length, 0);
  const push = adapter(t, url, false, loopbackCaDer);
  const { batch } = await push({ preview: true });
  assert.equal(requests.length, 0);
  const receipt = await push({ batch });
  assert.equal(receipt.outcome, "delivered");
  assert.equal(receipt.nextEventSeq, "3");
  await untrusted(adapter(t, url));
  assert.equal(requests.length, 1);
  assert.equal(requests[0].key, batch.sha256);
});

test(
  "private HTTPS retries the same preview, ignores response bodies and never follows redirects",
  { timeout: 10000 },
  async (t) => {
    const { url, requests } = await receiver(
      t,
      (response, count) => {
        if (count === 1) response.writeHead(503, { "Retry-After": "0" }).end();
        else if (count === 2)
          response.writeHead(307, { Location: "/redirect" }).end();
        else response.writeHead(200).write("unfinished");
      },
      true,
    );
    const push = adapter(t, url, false, loopbackCaDer);
    const { batch } = await push({ preview: true });
    const result = await push({ batch, retries: 3 });
    assert.equal(result.outcome, "failed");
    assert.equal(result.status, 307);
    assert.equal(result.attempts, 2);
    assert.equal(result.nextEventSeq, "1");
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0], requests[1]);
    assert.equal(requests[0].key, batch.sha256);
    assert.equal(requests[0].path, "/rx");
    assert.equal(
      createHash("sha256").update(requests[0].body).digest("hex"),
      batch.sha256,
    );
    assert.equal((await push({ batch })).outcome, "delivered");
    assert.equal(requests.length, 3);
  },
);

test("Host bearer confirmation binds the original preview and sends only its digest and bounds", async (t) => {
  const push = adapter(t, secureUrl, true, loopbackCaDer);
  const attempts = [];
  const httpPush = {
    async post(request) {
      attempts.push(request);
      return { status: attempts.length === 1 ? 0 : 204 };
    },
  };
  const preview = await push({ preview: true, httpPush });
  assert.equal(preview.authMode, authMode);
  assert.equal(attempts.length, 0);
  const { batch } = preview;
  const validate = new Ajv({ strict: false }).compile(descriptor.inputSchema);
  const input = { url: secureUrl, startEventSeq: "1", batch, authMode };
  assert.equal(validate(input), true);
  assert.equal(validate({ ...input, authMode: "plain" }), false);
  const gap = await push({
    batch: { ...batch, byteCount: 0 },
    authMode,
    httpPush,
  });
  assert.equal(gap.outcome, "gap");
  assert.equal(attempts.length, 0);
  const receipt = await push({ batch, authMode, httpPush });
  assert.equal(receipt.outcome, "delivered");
  assert.equal(receipt.attempts, 2);
  assert.deepEqual(attempts, [batch, batch]);
  assert.equal("authMode" in receipt, false);
});

test("authenticated posts never fall back to fetch or retry Host errors", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("unexpected fetch");
  });
  const push = adapter(t, secureUrl, true);
  let posts = 0;
  const httpPush = {
    async post() {
      posts++;
      throw new Error("fake private detail");
    },
  };
  const { batch } = await push({ preview: true, httpPush });
  for (const options of [
    { batch, httpPush },
    { authMode, httpPush },
    { authMode, batch },
    { preview: true },
    { preview: true, httpPush: {} },
    { authMode: "other", batch, httpPush },
  ])
    await assert.rejects(push(options), /authentication/);
  await assert.rejects(
    adapter(t, secureUrl)({ authMode, batch, httpPush }),
    /authentication/,
  );
  await assert.rejects(
    adapter(t, "http://127.0.0.1:8080/rx", true)({ preview: true, httpPush }),
    /destination/,
  );
  assert.equal(posts, 0);
  await assert.rejects(push({ authMode, batch, httpPush, retries: 3 }), {
    message: "Host HTTP push failed",
  });
  assert.equal(posts, 1);
  assert.equal(fetch.mock.callCount(), 0);
});

for (const deferredSeconds of [0, 60]) {
  test(`Host deferral of ${deferredSeconds}s never counts as a dispatch or erases an earlier failure`, async (t) => {
    for (const status of [undefined, 503, 0]) {
      const push = adapter(t, secureUrl, true);
      let calls = 0;
      const httpPush = {
        async post() {
          calls++;
          return calls === 1 && status !== undefined
            ? { status }
            : { deferredSeconds };
        },
      };
      const { batch } = await push({ preview: true, httpPush });
      const input = { batch, authMode, httpPush, retries: 3 };
      const receipt = await push(input);
      const sent = status !== undefined;
      assert.deepEqual(receipt, {
        outcome: sent ? "failed" : deferredSeconds ? "cooldown" : "busy",
        status: status ?? 0,
        attempts: sent ? 1 : 0,
        rxCount: sent ? 1 : 0,
        nextEventSeq: "1",
        hasMore: true,
        ...(deferredSeconds ? { retryAfterSeconds: deferredSeconds } : {}),
      });
      if (deferredSeconds) {
        assert.equal((await push(input)).outcome, "cooldown");
        assert.ok(
          (await push({ preview: true, httpPush })).retryAfterSeconds > 0,
        );
      }
      assert.equal(calls, sent ? 2 : 1);
    }
  });
}

test("Host retry hints pause authenticated submissions without contacting the receiver for previews", async (t) => {
  const push = adapter(t, secureUrl, true);
  let posts = 0;
  const httpPush = {
    async post() {
      posts++;
      return { status: 429, retryAfter: "60" };
    },
  };
  const { batch } = await push({ preview: true, httpPush });
  const failed = await push({ batch, authMode, httpPush });
  assert.equal(failed.status, 429);
  assert.equal(failed.retryAfterSeconds, 60);
  assert.equal(failed.nextEventSeq, "1");
  const next = await push({ preview: true, httpPush });
  assert.equal(next.authMode, authMode);
  assert.ok(next.retryAfterSeconds > 0);
  assert.equal((await push({ batch, authMode, httpPush })).outcome, "cooldown");
  assert.equal(posts, 1);
});

test("another Host instance cannot reuse confirmation even when all RX bytes and session IDs repeat", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(204).end(),
  );
  const push = adapter(t, url);
  const { batch } = await push({ preview: true });
  const instanceEpoch = "9007199254740993";
  const restarted = {
    instanceEpoch,
    read: async () => ({
      ...page,
      events: page.events.map((event) => ({ ...event, instanceEpoch })),
    }),
  };
  const stale = await push({ ...restarted, batch });
  assert.equal(stale.outcome, "gap");
  assert.equal(stale.nextEventSeq, "1");
  assert.equal(stale.attempts, 0);
  const fresh = await push({ ...restarted, preview: true });
  assert.notEqual(fresh.batch.sha256, batch.sha256);
  assert.equal(requests.length, 0);
  assert.equal(
    (await push({ ...restarted, batch: fresh.batch })).outcome,
    "delivered",
  );
  assert.equal(requests.length, 1);
  assert.equal(requests[0].key, fresh.batch.sha256);
  assert.equal(JSON.parse(requests[0].body).instanceEpoch, instanceEpoch);
});

test("a changed cursor on a retry cannot silently consume the original page", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(503).end(),
  );
  const push = adapter(t, url);
  let reads = 0;
  const result = await push({
    read: async () => (++reads === 1 ? page : { ...page, nextEventSeq: "4" }),
  });
  assert.equal(result.outcome, "gap");
  assert.equal(result.attempts, 1);
  assert.equal(result.nextEventSeq, "1");
  assert.equal(requests.length, 1);
});

test("a bounded preview and its POST exclude RX at the exclusive end", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(204).end(),
  );
  const push = adapter(t, url);
  const events = [
    rx,
    {
      ...rx,
      eventSeq: "2",
      payload: { byteStart: "3", byteEnd: "6", bytesBase64: "YWJj" },
    },
  ];
  const read = async ({ maxEvents }) => {
    assert.equal(maxEvents, "1");
    return {
      events: events.slice(0, Number(maxEvents)),
      nextEventSeq: "2",
      hasMore: true,
    };
  };
  for (const stopBefore of ["1", "0", "02", "18446744073709551616", 2])
    await assert.rejects(
      push({ preview: true, stopBefore, read }),
      /Invalid HTTP push range/,
    );
  const result = await push({ preview: true, stopBefore: "2", read });
  assert.equal(result.hasMore, false);
  assert.equal(result.batch.endEventSeq, "2");
  assert.equal(requests.length, 0);
  const sent = await push({ batch: result.batch, read });
  assert.equal(sent.outcome, "delivered");
  assert.equal(requests.length, 1);
  assert.deepEqual(JSON.parse(requests[0].body).events, [
    { eventSeq: "1", ...rx.payload },
  ]);
});

test("preview does not send and manual retries exclude newly arrived RX", async (t) => {
  const { url, requests } = await receiver(t, (res, count) =>
    res.writeHead(count === 1 ? 503 : 204).end(),
  );
  const push = adapter(t, url);
  const events = [...page.events];
  const limits = [];
  const read = async ({ startEventSeq, maxEvents }) => {
    assert.equal(startEventSeq, "1");
    limits.push(maxEvents);
    const items = events.slice(0, Number(maxEvents));
    return {
      events: items,
      nextEventSeq: String(items.length + 1),
      hasMore: events.length > items.length,
    };
  };
  const body = JSON.stringify({
    ...host,
    ...scope,
    events: [{ eventSeq: "1", ...rx.payload }],
  });
  const sha256 = createHash("sha256").update(body).digest("hex");
  const preview = await push({ preview: true, read });
  assert.deepEqual(preview, {
    outcome: "preview",
    attempts: 0,
    status: 0,
    rxCount: 1,
    nextEventSeq: "1",
    hasMore: false,
    batch: { endEventSeq: "3", sha256, byteCount: 3 },
  });
  assert.deepEqual(requests, []);
  const confirmed = { batch: preview.batch, retries: 0, read };
  const failed = await push(confirmed);
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.status, 503);
  assert.equal(failed.nextEventSeq, "1");
  events.push({
    ...rx,
    eventSeq: "3",
    payload: { byteStart: "3", byteEnd: "6", bytesBase64: "YWJj" },
  });
  const delivered = await push(confirmed);
  assert.equal(delivered.outcome, "delivered");
  assert.equal(delivered.nextEventSeq, "3");
  assert.equal(delivered.hasMore, true);
  assert.deepEqual(limits, ["16", "2", "2"]);
  const expected = { method: "POST", path: "/rx", key: sha256, body };
  assert.deepEqual(requests, [expected, expected]);
});

test("a confirmed page cannot be shortened, replaced or redirected", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(204).end(),
  );
  const push = adapter(t, url);
  const { batch, hasMore } = await push({ preview: true });
  assert.equal(hasMore, true);
  const changed = { ...rx, payload: { ...rx.payload, bytesBase64: "YWJj" } };
  for (const input of [
    { batch, read: async () => ({ ...page, events: [changed, tx] }) },
    {
      batch,
      read: async () => ({
        ...page,
        events: [{ ...rx, sessionEpoch: "3" }, tx],
      }),
    },
    { batch, read: async () => ({ ...page, events: [rx], nextEventSeq: "2" }) },
    {
      batch,
      read: async () => ({ events: [], nextEventSeq: "1", hasMore: false }),
    },
    { batch: { ...batch, sha256: "0".repeat(64) } },
    { batch: { ...batch, byteCount: 4 } },
  ]) {
    const result = await push(input);
    assert.equal(result.outcome, "gap");
    assert.equal(result.attempts, 0);
    assert.equal(result.nextEventSeq, "1");
  }
  await assert.rejects(
    push({ url: url + "/other", batch, read: denyRead }),
    /destination not approved/i,
  );
  await assert.rejects(
    push({ preview: true, url: url + "/other", read: denyRead }),
    /destination not approved/i,
  );
  for (const invalid of [
    null,
    { ...batch, endEventSeq: "1" },
    { ...batch, endEventSeq: "03" },
    { ...batch, endEventSeq: "18" },
    { ...batch, endEventSeq: "18446744073709551616" },
    { ...batch, sha256: batch.sha256.toUpperCase() },
    { ...batch, byteCount: "3" },
    { ...batch, byteCount: 65537 },
  ]) {
    await assert.rejects(
      push({ batch: invalid, read: denyRead }),
      /invalid HTTP push batch/i,
    );
  }
  assert.deepEqual(requests, []);
});

function emptyMessage(eventSeq, byteOffset) {
  return {
    ...rx,
    eventSeq,
    payload: {
      byteStart: byteOffset,
      byteEnd: byteOffset,
      bytesBase64: "",
      message: {
        messageId: "msg-" + eventSeq,
        fragmentOffset: "0",
        messageLength: "0",
        messageType: "binary",
      },
    },
  };
}

test("empty RX messages at the same offset keep their sequence and retry key", async (t) => {
  const { url, requests } = await receiver(t, (response, count) => {
    response.writeHead(count === 1 ? 503 : 204).end();
  });
  const push = adapter(t, url);
  const read = async () => ({
    events: [emptyMessage("1", "0"), emptyMessage("2", "0")],
    nextEventSeq: "3",
    hasMore: false,
  });
  const result = await push({ preview: true, read });
  assert.equal(result.outcome, "preview");
  assert.equal(result.rxCount, 2);
  assert.equal(result.batch.byteCount, 0);
  assert.equal(result.nextEventSeq, "1");
  assert.equal(requests.length, 0);
  const { batch } = result;
  const validate = new Ajv({ strict: false }).compile(descriptor.inputSchema);
  assert.ok(
    validate({ url, startEventSeq: "1", retries: 1, batch }),
    JSON.stringify(validate.errors),
  );
  const delivered = await push({ batch, read });
  assert.equal(delivered.outcome, "delivered");
  assert.equal(delivered.nextEventSeq, "3");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0], requests[1]);
  assert.equal(requests[0].key, batch.sha256);
  assert.deepEqual(
    JSON.parse(requests[0].body).events,
    ["1", "2"].map((eventSeq) => ({
      eventSeq,
      byteStart: "0",
      byteEnd: "0",
      bytesBase64: "",
    })),
  );
});

test("empty RX messages preserve subsequent bytes but incomplete empty fragments block POST", async (t) => {
  const { url, requests } = await receiver(t, (response) =>
    response.writeHead(204).end(),
  );
  const push = adapter(t, url);
  const middle = emptyMessage("2", "3");
  const last = {
    ...rx,
    eventSeq: "3",
    payload: { byteStart: "3", byteEnd: "4", bytesBase64: "/w==" },
  };
  const read = async () => ({
    events: [rx, middle, last],
    nextEventSeq: "4",
    hasMore: false,
  });
  const { batch, rxCount } = await push({ preview: true, read });
  assert.equal(rxCount, 3);
  assert.equal(batch.byteCount, 4);
  const original = middle.payload.message;
  for (const message of [
    undefined,
    { ...original, fragmentOffset: "1" },
    { ...original, messageLength: "1" },
  ]) {
    middle.payload.message = message;
    assert.equal((await push({ read, batch })).outcome, "gap");
  }
  assert.equal(requests.length, 0);
  middle.payload.message = original;
  assert.equal((await push({ read, batch })).nextEventSeq, "4");
  assert.deepEqual(
    JSON.parse(requests[0].body).events.map((event) => event.bytesBase64),
    ["AP8K", "", "/w=="],
  );
});

test("preview returns no confirmation for empty or TX-only pages", async (t) => {
  const { url, requests } = await receiver(t, (res) =>
    res.writeHead(204).end(),
  );
  const push = adapter(t, url);
  for (const events of [[], [{ ...tx, eventSeq: "1" }]]) {
    const nextEventSeq = String(events.length + 1);
    const result = await push({
      preview: true,
      read: async () => ({ events, nextEventSeq, hasMore: false }),
    });
    assert.deepEqual(result, {
      outcome: "empty",
      attempts: 0,
      status: 0,
      rxCount: 0,
      nextEventSeq,
      hasMore: false,
    });
  }
  assert.deepEqual(requests, []);
});

test("a receiver can commit once when the first acknowledgement is lost", async (t) => {
  const stored = new Map();
  const { url, requests } = await receiver(t, (response, count) => {
    const { key, body } = requests[count - 1];
    if (!stored.has(key)) {
      stored.set(key, body);
      response.destroy();
      return;
    }
    response.writeHead(stored.get(key) === body ? 204 : 409).end();
  });
  const push = adapter(t, url);
  const { batch } = await push({ preview: true });
  assert.equal(requests.length, 0);
  const result = await push({ batch, retries: 1 });
  assert.equal(result.outcome, "delivered");
  assert.equal(result.attempts, 2);
  assert.equal(result.nextEventSeq, batch.endEventSeq);
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(stored.size, 1);
  assert.equal(stored.get(batch.sha256), requests[0].body);
});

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
    ...host,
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

for (const status of [429, 503]) {
  test(`HTTP ${status} pauses posts across sessions while previews remain available`, async (t) => {
    const { url, requests } = await receiver(t, (res) => {
      const wait =
        status === 429 ? "60" : new Date(Date.now() + 60000).toUTCString();
      res.writeHead(status, { "Retry-After": wait }).end();
    });
    const push = adapter(t, url);
    const { batch } = await push({ preview: true });
    const failed = await push({ batch, retries: 3 });
    assert.equal(failed.outcome, "failed");
    assert.equal(failed.attempts, 1);
    assert.equal(failed.status, status);
    assert.equal(failed.nextEventSeq, "1");
    assert.ok(failed.retryAfterSeconds > 0 && failed.retryAfterSeconds <= 60);
    if (status === 429) assert.equal(failed.retryAfterSeconds, 60);
    const session = { ...target, id: "other", sessionId: "other" };
    const read = async () => ({
      ...page,
      events: page.events.map((event) => ({
        ...event,
        sessionId: session.sessionId,
      })),
    });
    const preview = await push({ preview: true, session, read });
    assert.equal(preview.outcome, "preview");
    assert.notEqual(preview.batch.sha256, batch.sha256);
    assert.ok(
      preview.retryAfterSeconds > 0 &&
        preview.retryAfterSeconds <= failed.retryAfterSeconds,
    );
    for (const input of [{ batch }, { session, read, batch: preview.batch }]) {
      const blocked = await push({ ...input, retries: 0 });
      assert.equal(blocked.outcome, "cooldown");
      assert.equal(blocked.status, 0);
      assert.equal(blocked.attempts, 0);
      assert.equal(blocked.rxCount, 0);
      assert.equal(blocked.nextEventSeq, "1");
      assert.ok(
        blocked.retryAfterSeconds > 0 &&
          blocked.retryAfterSeconds <= preview.retryAfterSeconds,
      );
    }
    assert.equal(requests.length, 1);
  });
}

test("expiry does not enqueue a POST and allows an explicit retry of the same batch", async (t) => {
  const { url, requests } = await receiver(t, (res, count) => {
    if (count === 1) res.writeHead(429, { "Retry-After": "1" }).end();
    else res.writeHead(204).end();
  });
  const push = adapter(t, url);
  const { batch } = await push({ preview: true });
  assert.equal((await push({ batch, retries: 0 })).retryAfterSeconds, 1);
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const preview = await push({ preview: true });
  assert.equal(preview.retryAfterSeconds, undefined);
  assert.deepEqual(preview.batch, batch);
  assert.equal(requests.length, 1);
  const delivered = await push({ batch });
  assert.equal(delivered.outcome, "delivered");
  assert.equal(delivered.nextEventSeq, "3");
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[1], requests[0]);
});

test("invalid Retry-After stops automatic retries but zero permits normal backoff", async (t) => {
  const { url, requests } = await receiver(t, (res, count) => {
    if (count === 1) res.writeHead(503, { "Retry-After": "invalid" }).end();
    else if (count === 2) res.writeHead(503, { "Retry-After": "0" }).end();
    else res.writeHead(204).end();
  });
  const push = adapter(t, url);
  const { batch } = await push({ preview: true });
  const failed = await push({ batch, retries: 3 });
  assert.equal(failed.outcome, "failed");
  assert.equal(failed.attempts, 1);
  assert.equal(failed.retryAfterSeconds, undefined);
  const result = await push({ batch, retries: 1 });
  assert.equal(result.outcome, "delivered");
  assert.equal(result.attempts, 2);
  assert.equal(requests.length, 3);
  for (const request of requests) assert.deepEqual(request, requests[0]);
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

for (const tls of [false, true])
  test(
    `cancelling an in-flight HTTP push frees its slot for the next batch (private CA=${tls})`,
    { timeout: 5_000 },
    async (t) => {
      const controller = new AbortController();
      const arrived = Promise.withResolvers();
      const closed = Promise.withResolvers();
      const { url, requests } = await receiver(
        t,
        (response, count) => {
          if (count === 1) {
            response.once("close", closed.resolve);
            arrived.resolve();
          } else response.writeHead(204).end();
        },
        tls,
      );
      const push = adapter(t, url, false, tls ? loopbackCaDer : undefined);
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
