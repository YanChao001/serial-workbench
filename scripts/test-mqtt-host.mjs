import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { startBroker } from "./mqtt-broker.mjs";
import { buildMqttTransport } from "./build-mqtt-transport.mjs";

await buildMqttTransport();
const { broker, url, close } = await startBroker();
const received = [];
const errors = [];
broker.on("publish", (packet, client) => {
  if (!client || packet.topic !== "swb/tx") return;
  received.push([...packet.payload]);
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
      env: { ...process.env, SWB_MQTT_URL: url },
      stdio: "inherit",
      windowsHide: true,
    },
  );
  const [code] = await once(child, "close");
  assert.equal(code, 0);
} finally {
  await close();
}
assert.deepEqual(errors, []);
assert.deepEqual(received, [
  [0, 255, 128],
  [65, 0, 66, 10],
]);
