import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { startBroker } from "./mqtt-broker.mjs";
import { buildMqttTransport } from "./build-mqtt-transport.mjs";
import { loopbackCaDer } from "./test-fixtures/loopback-tls.mjs";

await buildMqttTransport();
for (const mode of ["MQTT", "MQTTS", "MQTTS tagged"]) {
  const tls = mode !== "MQTT";
  const tagged = mode === "MQTTS tagged";
  console.log(mode + " loopback");
  const { broker, url, close } = await startBroker({ tls });
  const connections = new Map();
  const active = new Set();
  const origins = new Set();
  broker.on("client", (client) => {
    connections.set(client, []);
    active.add(client);
  });
  broker.on("clientDisconnect", (client) => active.delete(client));
  function publish(payload, retain = false) {
    return new Promise((resolve, reject) =>
      broker.publish(
        {
          cmd: "publish",
          topic: "swb/rx",
          payload,
          qos: 1,
          dup: false,
          retain,
        },
        (error) => (error ? reject(error) : resolve()),
      ),
    );
  }
  const errors = [];
  let pending = Promise.resolve();
  broker.on("publish", (packet, client) => {
    if (!client || packet.topic !== "swb/tx") return;
    const messages = connections.get(client);
    const wire = Buffer.from(packet.payload);
    messages.push(wire);
    const index = messages.length;
    pending = pending
      .then(async () => {
        await publish(wire);
        if (!tagged) return;
        const origin = wire.subarray(0, 20);
        assert.equal(origin.length, 20);
        assert.equal(origin.subarray(0, 4).toString("hex"), "53574201");
        assert.deepEqual(origin, messages[0].subarray(0, 20));
        origins.add(origin.toString("hex"));
        // Reflect the original before returning independent messages from a peer.
        const peer = Buffer.from(origin);
        peer[4] ^= 1;
        const reply = Buffer.concat([peer, wire.subarray(20)]);
        if (index === 1) {
          await publish(reply);
          await publish(reply);
          await publish(Buffer.concat([peer, Buffer.alloc(20001, 0xa7)]));
        } else if (index === 3) {
          assert.deepEqual(wire.subarray(20), Buffer.from([0x5c]));
          await publish(Buffer.concat([peer, Buffer.from([0x33])]));
        } else await publish(reply);
      })
      .catch((error) => errors.push(error));
  });
  try {
    if (tls) await publish(Buffer.from("stale"), true);
    const env = { ...process.env, SWB_MQTT_URL: url };
    env.SWB_TEST_MQTT_ORIGIN_TAG = tagged ? "1" : "0";
    if (tls) env.SWB_MQTT_CA_DER_BASE64 = loopbackCaDer;
    else delete env.SWB_MQTT_CA_DER_BASE64;
    const child = spawn(
      "cargo",
      [
        "test",
        "--locked",
        "-p",
        "serial-workbench-host",
        "--test",
        "client_parity",
        "node_transport::mqtt_loopback_transport",
        "--",
        "--ignored",
        "--exact",
        "--nocapture",
      ],
      {
        env,
        stdio: "inherit",
        windowsHide: true,
      },
    );
    const [code] = await once(child, "close");
    assert.equal(code, 0);

    // Observe peer shutdown before broker cleanup can destroy leftover sockets.
    const signal = AbortSignal.timeout(5000);
    while (active.size) await once(broker, "clientDisconnect", { signal });
    const expected = [
      [0, 255, 128],
      [65, 0, 66, 10],
      ...(tagged ? [[0x5c], [0x6d]] : []),
    ];
    await pending;
    assert.deepEqual(errors, []);
    assert.equal(connections.size, tls ? 2 : 1);
    assert.equal(origins.size, tagged ? connections.size : 0);
    for (const messages of connections.values())
      assert.deepEqual(
        messages.map((bytes) => [...bytes.subarray(tagged ? 20 : 0)]),
        expected,
      );
    console.log(
      mode +
        " verified connections=" +
        connections.size +
        " distinct_origins=" +
        origins.size,
    );
  } finally {
    await close();
  }
}
