import assert from "node:assert/strict";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { createRequire } from "node:module";
import test from "node:test";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import manifest from "../packages/plugin-sdk/examples/reference-mqtt/manifest.json" with { type: "json" };
import { register } from "../packages/plugin-sdk/examples/reference-mqtt/main.ts";
import {
  mqttEndpointIssue,
  validMqttEndpoint,
} from "../packages/plugin-sdk/examples/reference-mqtt/endpoint.ts";
import { startBroker } from "./mqtt-broker.mjs";

import { loopbackCaDer, loopbackTls } from "./test-fixtures/loopback-tls.mjs";

const { connectAsync } = createRequire(
  new URL("../packages/plugin-sdk/package.json", import.meta.url),
)("mqtt");
const actionId = "swb.market.mqtt.connect";
const topics = { subscribeTopic: "devices/入", publishTopic: "devices/out" };
const will = { willTopic: "devices/status", willMessage: "意外掉线" };
const timeout = { timeout: 15000 };

function adapter(url, ca, authRef) {
  const previousRef = process.env.SWB_MQTT_AUTH_REF;
  const previousCa = process.env.SWB_MQTT_CA_DER_BASE64;
  const previous = process.env.SWB_MQTT_URL;
  let open;
  try {
    if (authRef === undefined) delete process.env.SWB_MQTT_AUTH_REF;
    else process.env.SWB_MQTT_AUTH_REF = authRef;
    if (ca === undefined) delete process.env.SWB_MQTT_CA_DER_BASE64;
    else process.env.SWB_MQTT_CA_DER_BASE64 = ca;
    if (url === undefined) delete process.env.SWB_MQTT_URL;
    else process.env.SWB_MQTT_URL = url;
    const stop = register({
      transports: {
        register(id, handler) {
          assert.equal(id, actionId);
          open = handler;
        },
      },
    });
    assert.equal(typeof open, "function");
    return { open, stop };
  } finally {
    if (previousRef === undefined) delete process.env.SWB_MQTT_AUTH_REF;
    else process.env.SWB_MQTT_AUTH_REF = previousRef;
    if (previousCa === undefined) delete process.env.SWB_MQTT_CA_DER_BASE64;
    else process.env.SWB_MQTT_CA_DER_BASE64 = previousCa;
    if (previous === undefined) delete process.env.SWB_MQTT_URL;
    else process.env.SWB_MQTT_URL = previous;
  }
}

test(
  "MQTTS limits CA trust to the approved broker and checks host identity",
  timeout,
  async (t) => {
    const { url, broker, close } = await startBroker({ tls: true });
    t.after(close);
    let sessions = 0;
    broker.on("client", () => sessions++);
    async function attempt(address, ca, expected) {
      const plugin = adapter(address, ca);
      const params = { url: address, ...topics, qos: 1 };
      const open = () => plugin.open({ params, signal: t.signal });
      try {
        if (expected) await assert.rejects(open, expected);
        else await (await open()).close();
      } finally {
        await plugin.stop();
      }
    }
    const leaf = new X509Certificate(loopbackTls().cert).raw.toString("base64");
    for (const ca of ["", "invalid", leaf, loopbackCaDer + "!"])
      await attempt(url, ca, /Invalid MQTT CA/);
    await attempt(
      url.replace("mqtts:", "mqtt:"),
      loopbackCaDer,
      /Invalid MQTT CA/,
    );
    await attempt(url, undefined, /certificate|issuer/i);
    await attempt(url.replace("127.0.0.1", "localhost"), loopbackCaDer, {
      code: "ERR_TLS_CERT_ALTNAME_INVALID",
    });
    assert.equal(sessions, 0);
    await attempt(url, loopbackCaDer);
    await attempt(url, undefined, /certificate|issuer/i);
    assert.equal(sessions, 1);
  },
);

test(
  "MQTTS Host authentication sends only a one-use username to loopback",
  timeout,
  async (t) => {
    const { url, broker, close } = await startBroker();
    const approved = url.replace("mqtt:", "mqtts:");
    const plugin = adapter(approved, undefined, "fixture");
    const peer = await connectAsync(url, {
      reconnectPeriod: 0,
      protocolVersion: 4,
    });
    t.after(async () => {
      await plugin.stop();
      await peer.endAsync(true);
      await close();
    });
    await peer.subscribeAsync(topics.publishTopic, { qos: 1 });
    const ticket = "A".repeat(43);
    const received = [];
    broker.authenticate = (_client, username, password, done) => {
      const hasPassword = password !== null && password !== undefined;
      received.push({ username, hasPassword });
      done(null, username === ticket && !hasPassword && received.length === 1);
    };
    const input = { url: approved, ...topics, ...will, qos: 1, hostAuth: true };
    const schema = new Ajv().compile(
      manifest.contributes.transports[0].inputSchema,
    );
    assert.ok(schema(input));
    assert.ok(validMqttEndpoint(input));
    const params = {
      ...input,
      hostRelay: { port: Number(new URL(url).port), ticket },
    };
    assert.equal(schema(params), false);
    const connection = await plugin.open({ params, signal: t.signal });
    assert.deepEqual(received, [{ username: ticket, hasPassword: false }]);
    const bytes = Buffer.from([0, 255, 42]);
    const message = once(peer, "message", { signal: t.signal });
    assert.equal(
      await connection.write({ bytes, waitMs: 3000, signal: t.signal }),
      bytes.length,
    );
    assert.deepEqual((await message)[1], bytes);
    await peer.publishAsync(topics.subscribeTopic, bytes, { qos: 1 });
    const reply = await connection.readMessage({
      maxBytes: 128,
      waitMs: 3000,
      signal: t.signal,
    });
    assert.deepEqual(Buffer.from(reply.bytes), bytes);
    await connection.close();
    assert.equal(received.length, 1);
  },
);

test(
  "MQTT rejects plaintext authentication, unapproved brokers, missing tickets and anonymous fallback",
  timeout,
  async (t) => {
    const { url, broker, close } = await startBroker();
    t.after(close);
    const approved = url.replace("mqtt:", "mqtts:");
    const relay = {
      port: Number(new URL(url).port),
      ticket: "B".repeat(42) + "A",
    };
    const base = { url: approved, ...topics, qos: 1 };
    const authenticated = { ...base, hostAuth: true, hostRelay: relay };
    let connections = 0;
    broker.on("client", () => connections++);
    assert.equal(
      mqttEndpointIssue({ ...base, url, hostAuth: true }),
      "hostAuth",
    );
    assert.equal(mqttEndpointIssue({ ...base, hostAuth: "true" }), "hostAuth");
    assert.ok(validMqttEndpoint({ ...base, url, hostAuth: false }));
    async function reject(address, ref, params) {
      const plugin = adapter(address, undefined, ref);
      try {
        await assert.rejects(
          plugin.open({ params, signal: t.signal }),
          /Invalid MQTT|authentication mismatch/,
        );
      } finally {
        await plugin.stop();
      }
    }
    await reject(url, "fixture", { ...authenticated, url });
    await reject(
      approved.replace("127.0.0.1", "[::1]"),
      "fixture",
      authenticated,
    );
    await reject(approved, undefined, authenticated);
    await reject(approved, undefined, { ...base, hostRelay: relay });
    await reject(approved, "", base);
    await reject(approved, "fixture", { ...base, hostAuth: false });
    await reject(approved, "fixture", { ...base, hostAuth: true });
    for (const bad of [
      null,
      { ...relay, port: 0 },
      { ...relay, port: 65536 },
      { ...relay, port: 1.5 },
      { ...relay, ticket: "" },
      { ...relay, ticket: "bad".repeat(14) + "!" },
      { ...relay, password: "forbidden" },
    ])
      await reject(approved, "fixture", { ...authenticated, hostRelay: bad });
    assert.equal(connections, 0);
  },
);

async function fixture(t, qos, extra = {}, retained) {
  const { broker, url, close } = await startBroker();
  const cleanup = [close];
  t.after(async () => {
    for (const release of cleanup.reverse()) await release();
  });
  const plugin = adapter(url);
  cleanup.push(() => plugin.stop());
  const peer = await connectAsync(url, {
    reconnectPeriod: 0,
    protocolVersion: 4,
  });
  cleanup.push(() => peer.endAsync(true));
  await peer.subscribeAsync([topics.publishTopic, will.willTopic], { qos: 2 });
  if (retained)
    await peer.publishAsync(topics.subscribeTopic, retained, {
      qos: 1,
      retain: true,
    });
  const connected = once(broker, "client", { signal: t.signal });
  const params = { ...topics, url, qos, ...extra };
  const connection = await plugin.open({ params, signal: t.signal });
  const [client] = await connected;
  const read = (maxBytes = 16384) =>
    connection.readMessage({ maxBytes, waitMs: 3000, signal: t.signal });
  return { connection, client, peer, broker, read };
}

test(
  "MQTT requires distinct concrete topics and the configured broker",
  timeout,
  async (t) => {
    assert.ok(validateNodePackageManifest(manifest));
    const [action] = manifest.contributes.transports;
    assert.equal(action.actionId, actionId);
    const schema = new Ajv().compile(action.inputSchema);
    const { url, close, broker } = await startBroker();
    t.after(close);
    const params = { url, ...topics, qos: 1, ...will };
    assert.ok(schema(params));
    assert.ok(schema({ ...params, originTag: true }));
    assert.equal(schema({ ...params, originTag: "true" }), false);
    for (const ignoreRetained of [true, false]) {
      const input = { ...params, ignoreRetained };
      assert.ok(schema(input));
      assert.ok(validMqttEndpoint(input));
    }
    for (const ignoreRetained of ["false", 1, null])
      assert.equal(schema({ ...params, ignoreRetained }), false);
    assert.ok(validMqttEndpoint(params));
    assert.ok(
      validMqttEndpoint({ ...params, url: "mqtts://example.test:8883" }),
    );
    let connections = 0;
    broker.on("client", () => connections++);
    for (const configured of [
      undefined,
      url.replace("127.0.0.1", "[::1]"),
      url,
    ]) {
      const { open, stop } = adapter(configured);
      try {
        for (const change of configured !== url
          ? [{}]
          : [
              { url: "mqtt://example.test:1883" },
              { url: "mqtts://user:pass@example.test:8883" },
              { subscribeTopic: topics.publishTopic },
              { subscribeTopic: "a/+" },
              { publishTopic: "a/#" },
              { willTopic: topics.subscribeTopic },
              { willTopic: topics.publishTopic },
              { willMessage: "" },
              { qos: 3 },
              { ignoreRetained: "false" },
              { ignoreRetained: 1 },
              { ignoreRetained: null },
              { originTag: 1 },
            ]) {
          const input = { ...params, ...change };
          if (configured === url) assert.equal(validMqttEndpoint(input), false);
          await assert.rejects(async () =>
            open({ params: input, signal: t.signal }),
          );
        }
      } finally {
        await stop();
      }
    }
    assert.equal(connections, 0);
  },
);

for (const options of [{}, { ignoreRetained: false }, { ignoreRetained: true }])
  test(
    "MQTT filters only the retained snapshot with ignoreRetained=" +
      (options.ignoreRetained ?? "default"),
    timeout,
    async (t) => {
      const snapshot = Buffer.from([0, 254]);
      const repeated = Buffer.from([0, 255, 1]);
      const next = Buffer.from([2, 0]);
      const { connection, peer, read } = await fixture(t, 1, options, snapshot);
      if (!options.ignoreRetained)
        assert.deepEqual(Buffer.from((await read()).bytes), snapshot);

      // A retained update published after subscription is delivered live.
      await peer.publishAsync(topics.subscribeTopic, repeated, {
        qos: 1,
        retain: true,
      });
      await peer.publishAsync(topics.subscribeTopic, repeated, { qos: 1 });
      await peer.publishAsync(topics.subscribeTopic, next, { qos: 1 });
      for (const expected of [repeated, repeated, next])
        assert.deepEqual(Buffer.from((await read()).bytes), expected);
      await connection.close();
    },
  );

test(
  "MQTT rejects an oversized retained snapshot by default",
  timeout,
  async (t) => {
    const oversized = Buffer.alloc(128 * 1024 + 1, 0x41);
    await assert.rejects(async () => {
      const { read } = await fixture(t, 1, {}, oversized);
      await read(oversized.length);
    }, /MQTT input outside session limits/);
  },
);

test(
  "MQTT ignores an oversized retained snapshot but still bounds live updates",
  timeout,
  async (t) => {
    const max = 128 * 1024;
    const oversized = Buffer.alloc(max + 1, 0x41);
    const { peer, read } = await fixture(
      t,
      1,
      { ignoreRetained: true },
      oversized,
    );
    const live = Buffer.from([7, 0, 8]);
    await peer.publishAsync(topics.subscribeTopic, live, { qos: 1 });
    assert.deepEqual(Buffer.from((await read()).bytes), live);
    await peer.publishAsync(topics.subscribeTopic, oversized, {
      qos: 1,
      retain: true,
    });
    await assert.rejects(read(max + 1), /limits/);
  },
);

test(
  "MQTT tagged peers exchange raw payloads and reopen with a fresh origin",
  timeout,
  async (t) => {
    const { broker, url, close } = await startBroker();
    const plugin = adapter(url);
    t.after(async () => {
      await plugin.stop();
      await close();
    });
    const open = (reverse) =>
      plugin.open({
        params: {
          url,
          qos: 1,
          originTag: true,
          ...(reverse
            ? {
                subscribeTopic: topics.publishTopic,
                publishTopic: topics.subscribeTopic,
              }
            : topics),
        },
        signal: t.signal,
      });
    const first = await open(false);
    const second = await open(true);
    const origins = [];
    const observed = new Promise((resolve) => {
      broker.on("publish", (packet, client) => {
        if (client && packet.topic === topics.publishTopic) {
          origins.push(Buffer.from(packet.payload.subarray(4, 20)));
          if (origins.length === 2) resolve();
        }
      });
    });
    const exchange = async (sender, receiver) => {
      const bytes = Buffer.from([0, 255, 1]);
      assert.equal(
        await sender.write({ bytes, waitMs: 3000, signal: t.signal }),
        bytes.length,
      );
      const received = await receiver.readMessage({
        maxBytes: bytes.length,
        waitMs: 3000,
        signal: t.signal,
      });
      assert.deepEqual(Buffer.from(received.bytes), bytes);
    };
    await exchange(first, second);
    await exchange(second, first);
    await first.close();
    await exchange(await open(false), second);
    await observed;
    assert.equal(origins.length, 2);
    assert.notDeepEqual(origins[0], origins[1]);
  },
);

test(
  "MQTT SWB v1 suppresses a reflected packet but keeps repeated peer data",
  timeout,
  async (t) => {
    const { connection, peer, read } = await fixture(t, 1, { originTag: true });
    const bytes = Buffer.alloc(128 * 1024, 0xab);
    const write = async () => {
      const arrived = once(peer, "message", { signal: t.signal });
      assert.equal(
        await connection.write({ bytes, waitMs: 3000, signal: t.signal }),
        bytes.length,
      );
      return (await arrived)[1];
    };
    const packet = await write();
    assert.equal(packet.length, bytes.length + 20);
    assert.deepEqual([...packet.subarray(0, 4)], [83, 87, 66, 1]);
    assert.deepEqual(packet.subarray(20), bytes);
    assert.deepEqual(await write(), packet);
    const publish = (payload) =>
      peer.publishAsync(topics.subscribeTopic, payload, { qos: 1 });
    await publish(packet);
    const other = Buffer.from(packet);
    other[4] ^= 1;
    await publish(other);
    await publish(other);
    const sentinel = other.subarray(0, 20);
    await publish(sentinel);
    for (const expected of [bytes, bytes, Buffer.alloc(0)])
      assert.deepEqual(Buffer.from((await read(bytes.length)).bytes), expected);
  },
);

for (const invalid of [
  Buffer.from([1]),
  Buffer.alloc(20),
  Buffer.alloc(128 * 1024 + 21),
])
  test(
    "MQTT tagged mode rejects invalid input of length " + invalid.length,
    timeout,
    async (t) => {
      const { peer, read } = await fixture(t, 1, { originTag: true });
      await peer.publishAsync(topics.subscribeTopic, invalid, { qos: 1 });
      await assert.rejects(
        read(),
        invalid.length > 20 ? /limits/ : /origin tag/,
      );
    },
  );

for (const qos of [0, 1, 2])
  test(
    "MQTT preserves binary message boundaries and QoS " + qos,
    timeout,
    async (t) => {
      const { connection, peer, read, broker, client } = await fixture(t, qos);
      const payload = Buffer.from([0, 255, 128, 10]);
      const arrived = once(peer, "message", { signal: t.signal });
      assert.equal(
        await connection.write({
          bytes: payload,
          waitMs: 3000,
          signal: t.signal,
        }),
        payload.length,
      );
      const [topic, bytes, packet] = await arrived;
      assert.equal(topic, topics.publishTopic);
      assert.equal(packet.qos, qos);
      assert.deepEqual(bytes, payload);
      const replies = [Buffer.from([1, 0]), Buffer.from([2, 255, 128])];
      for (const reply of replies)
        await peer.publishAsync(topics.subscribeTopic, reply, { qos });
      for (const reply of replies) {
        const message = await read(reply.length);
        assert.equal(message.messageType, "binary");
        assert.deepEqual(Buffer.from(message.bytes), reply);
      }
      const disconnected = once(broker, "clientDisconnect", {
        signal: t.signal,
      });
      const pending = read();
      await connection.close();
      assert.equal(await pending, null);
      await connection.close();
      assert.equal((await disconnected)[0].id, client.id);
    },
  );

for (const reason of ["denied", "cancelled"])
  test(
    "MQTT closes normally without a will when subscription is " + reason,
    timeout,
    async (t) => {
      const { broker, url, close } = await startBroker();
      const plugin = adapter(url);
      t.after(async () => {
        await plugin.stop();
        await close();
      });
      const published = t.mock.method(broker, "publishWill");
      const opening = new AbortController();
      const subscribe = t.mock.method(
        broker,
        "authorizeSubscribe",
        (_client, sub, done) => {
          if (reason === "cancelled") opening.abort();
          done(null, reason === "denied" ? null : sub);
        },
      );
      const params = { ...topics, url, qos: 1, ...will };
      const disconnected = once(broker, "clientDisconnect", {
        signal: t.signal,
      });
      await assert.rejects(
        plugin.open({ params, signal: opening.signal }),
        reason === "cancelled"
          ? { name: "AbortError" }
          : /subscribe|subscription/i,
      );
      await disconnected;
      assert.equal(subscribe.mock.callCount(), 1);
      assert.equal(
        subscribe.mock.calls[0].arguments[1].topic,
        topics.subscribeTopic,
      );
      assert.equal(published.mock.callCount(), 0);
      subscribe.mock.restore();
      const session = await plugin.open({ params, signal: t.signal });
      await session.close();
    },
  );

for (const willMessage of [will.willMessage, "意外掉线\n\n  line=1"])
  test(
    "MQTT broker publishes the configured will after an unexpected link loss " +
      JSON.stringify(willMessage),
    timeout,
    async (t) => {
      const { client, peer, read } = await fixture(t, 1, {
        ...will,
        willMessage,
      });
      const arrived = once(peer, "message", { signal: t.signal });
      client.conn.destroy();
      const [topic, payload] = await arrived;
      assert.equal(topic, will.willTopic);
      assert.deepEqual(payload, Buffer.from(willMessage, "utf8"));
      await assert.rejects(read());
    },
  );

test(
  "MQTT accepts 128 KiB and disconnects on an oversized incoming message",
  timeout,
  async (t) => {
    const { connection, client, broker, peer, read } = await fixture(t, 1);
    const max = 128 * 1024;
    const valid = Buffer.alloc(max, 0xab);
    const oversized = Buffer.alloc(max + 1);
    const write = (bytes) =>
      connection.write({ bytes, waitMs: 3000, signal: t.signal });
    assert.equal(await write(oversized), 0);
    const arrived = once(peer, "message", { signal: t.signal });
    assert.equal(await write(valid), max);
    assert.deepEqual((await arrived)[1], valid);
    await peer.publishAsync(topics.subscribeTopic, valid, { qos: 1 });
    assert.deepEqual(Buffer.from((await read(max)).bytes), valid);
    const disconnected = once(broker, "clientDisconnect", { signal: t.signal });
    await peer.publishAsync(topics.subscribeTopic, oversized, { qos: 1 });
    await assert.rejects(read(max + 1), /limits/);
    assert.equal((await disconnected)[0].id, client.id);
    assert.equal(await write(valid), 0);
  },
);

test(
  "MQTT read cancellation leaves the next message intact",
  timeout,
  async (t) => {
    const { connection, peer, read } = await fixture(t, 1);
    const controller = new AbortController();
    const pending = connection.readMessage({
      maxBytes: 8,
      waitMs: 3000,
      signal: controller.signal,
    });
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    await peer.publishAsync(topics.subscribeTopic, Buffer.from([1, 2, 3]), {
      qos: 1,
    });
    await assert.rejects(read(2), /receive budget/);
    await peer.publishAsync(topics.subscribeTopic, Buffer.from([4, 0]), {
      qos: 1,
    });
    assert.deepEqual(Array.from((await read()).bytes), [4, 0]);
  },
);
