import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { startBroker } from "./mqtt-broker.mjs";
import { buildMqttTransport } from "./build-mqtt-transport.mjs";
import { loopbackCaDer } from "./test-fixtures/loopback-tls.mjs";

await buildMqttTransport();
for (const tls of [false, true]) {
  console.log(tls ? "MQTTS loopback" : "MQTT loopback");
  const { broker, url, close } = await startBroker({ tls });
  const connections = new Map();
  const active = new Set();
  broker.on("client", (client) => {
    connections.set(client, []);
    active.add(client);
  });
  broker.on("clientDisconnect", (client) => active.delete(client));
  const errors = [];
  broker.on("publish", (packet, client) => {
    if (!client || packet.topic !== "swb/tx") return;
    connections.get(client).push([...packet.payload]);
    broker.publish(
      {
        cmd: "publish",
        topic: "swb/rx",
        payload: packet.payload,
        qos: 1,
        dup: false,
        retain: false,
      },
      (error) => {
        if (error) errors.push(error);
      },
    );
  });
  try {
    if (tls) {
      await new Promise((resolve, reject) => {
        broker.publish(
          {
            cmd: "publish",
            topic: "swb/rx",
            payload: Buffer.from("stale"),
            qos: 1,
            dup: false,
            retain: true,
          },
          (error) => (error ? reject(error) : resolve()),
        );
      });
    }
    const env = { ...process.env, SWB_MQTT_URL: url };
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
    ];
    assert.equal(connections.size, tls ? 2 : 1);
    for (const messages of connections.values())
      assert.deepEqual(messages, expected);
  } finally {
    await close();
  }
  assert.deepEqual(errors, []);
}
