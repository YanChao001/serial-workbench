import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mock } from "node:test";
import { register } from "../packages/plugin-sdk/examples/reference-mqtt/main.ts";
import { startBroker } from "./mqtt-broker.mjs";
import { loopbackCaDer } from "./test-fixtures/loopback-tls.mjs";

const { broker, url, close } = await startBroker({ tls: true });
const username = "fixture-user";
const params = {
  url,
  hostAuth: true,
  subscribeTopic: "swb/rx",
  publishTopic: "swb/tx",
  qos: 2,
  willTopic: "swb/will",
  willMessage: "offline",
};

let attempts = 0;
function authenticate() {
  broker.authenticate = (_client, user, password, done) => {
    attempts++;
    done(
      null,
      attempts === 1 &&
        user === username &&
        Buffer.isBuffer(password) &&
        password.equals(Buffer.from("fixture-pass")),
    );
  };
}

async function exchange(open, hostRelay, signal) {
  assert.equal(attempts, 0, "Revoked handshake must not authenticate");
  const will = mock.method(broker, "publishWill");
  const messages = [];
  const [[topics, client], connection] = await Promise.all([
    once(broker, "subscribe", { signal }),
    open({ params: { ...params, hostRelay }, signal }),
  ]);
  assert.deepEqual(
    topics.map(({ topic, qos }) => ({ topic, qos })),
    [{ topic: params.subscribeTopic, qos: 2 }],
  );
  assert.equal(client.will?.topic, params.willTopic);
  assert.equal(client.will.payload.toString(), params.willMessage);
  broker.on("publish", (packet, source) => {
    if (source === client)
      messages.push({
        topic: packet.topic,
        bytes: Buffer.from(packet.payload),
      });
  });

  const bytes = Buffer.from([0, 255, 128, 10]);
  assert.equal(
    await connection.write({ bytes, waitMs: 3000, signal }),
    bytes.length,
  );
  const reply = Buffer.from([65, 0, 254, 66]);
  await new Promise((resolve, reject) =>
    broker.publish(
      {
        cmd: "publish",
        topic: params.subscribeTopic,
        payload: reply,
        qos: 2,
        retain: false,
        dup: false,
      },
      (error) => (error ? reject(error) : resolve()),
    ),
  );
  const received = await connection.readMessage({
    maxBytes: reply.length,
    waitMs: 3000,
    signal,
  });
  assert.equal(received?.messageType, "binary");
  assert.deepEqual(Buffer.from(received.bytes), reply);
  assert.deepEqual(messages, [{ topic: params.publishTopic, bytes }]);
  const [[released]] = await Promise.all([
    once(broker, "clientDisconnect", { signal }),
    connection.close(),
  ]);
  assert.ok(released === client);
  assert.equal(attempts, 1);
  assert.equal(will.mock.callCount(), 0);
}

async function run(open) {
  const child = spawn(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--lib",
      "node_backend::mqtt::tests::authenticated_loopback",
      "--",
      "--ignored",
      "--exact",
      "--nocapture",
    ],
    {
      env: {
        ...process.env,
        SWB_MQTT_CA_DER_BASE64: loopbackCaDer,
        SWB_MQTT_USERNAME: username,
      },
      stdio: ["ignore", "pipe", "ignore"],
      windowsHide: true,
      timeout: 900_000,
    },
  );
  // Keep the one-use ticket and any Rust failure diagnostics out of CI logs.
  const lines = createInterface({ input: child.stdout });
  const closed = once(child, "close");
  let passed = false;
  const ready = new Promise((resolve) => {
    lines.on("line", (line) => {
      const match = /\bSWB_RELAY (\d+) ([A-Za-z0-9_-]{43})$/.exec(line);
      if (match) resolve({ port: Number(match[1]), ticket: match[2] });
      if (line.includes("test result: ok. 1 passed; 0 failed;")) passed = true;
    });
  });
  try {
    const relay = await Promise.race([ready, closed.then(() => null)]);
    assert.ok(relay, "Rust test exited before MQTT relay startup");
    const signal = AbortSignal.timeout(20_000);
    const [[code]] = await Promise.race([
      Promise.all([closed, exchange(open, relay, signal)]),
      once(signal, "abort").then(() => {
        throw new Error("MQTTS relay exchange timed out");
      }),
    ]);
    assert.equal(code, 0, "MQTTS Host test failed");
    assert.ok(passed, "Expected exactly one passing Rust test");
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await closed;
  }
}

let stop;
try {
  process.env.SWB_MQTT_URL = url;
  process.env.SWB_MQTT_AUTH_REF = "fixture";
  let open;
  stop = register({
    transports: {
      register(id, handler) {
        assert.equal(id, "swb.market.mqtt.connect");
        open = handler;
      },
    },
  });
  authenticate();
  await run(open);
} finally {
  try {
    await stop?.();
  } finally {
    mock.restoreAll();
    await close();
  }
}
console.log("MQTTS authenticated relay verified");
