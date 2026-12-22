import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { packBluez } from "./build-bluez-uart.mjs";
import { dbus, peripheral } from "./test-fixtures/bluez.mjs";

assert.ok(
  process.env.SWB_NODE_RUNTIME_TEST_ROOT,
  "Prepare the fixed Node runtime first",
);
const authMethods = ["EXTERNAL"];
const broker = dbus.createBroker({ authMethods });
const busAddress = await promisify(broker.listen.bind(broker))({
  host: "127.0.0.1",
  port: 0,
});
const server = dbus.createClient({
  busAddress,
  authMethods,
  plainValues: true,
});
const dir = await mkdtemp(join(tmpdir(), "swb-bluez-host-"));
try {
  server.exportObjectManager("/");
  const other = peripheral(server, "01");
  const selected = peripheral(server, "02", true);
  assert.equal(await server.requestName("org.bluez", 0), 1);
  // 测试专用入口只认识本轮回环地址。交付的 Linux 插件不提供替换总线的开关。
  const bytes = await packBluez({
    contents: `import { createClient } from "dbus-native";
    import { bluezPlugin } from "./backend.ts";
    export const register = bluezPlugin(() => createClient({ busAddress:${JSON.stringify(busAddress)},authMethods:["EXTERNAL"],plainValues:true,timeout:3000 }));`,
    sourcefile: "private-bus.ts",
    loader: "ts",
  });
  const archive = join(dir, "bluez.zip");
  await writeFile(archive, bytes, { flag: "wx" });
  const child = spawn(
    "cargo",
    [
      "test",
      "--locked",
      "-p",
      "serial-workbench-host",
      "--test",
      "client_parity",
      "node_plugins::bluez::private_bus_round_trip",
      "--",
      "--ignored",
      "--exact",
      "--nocapture",
    ],
    {
      env: {
        ...process.env,
        SWB_TEST_BLUEZ_ZIP: archive,
        SWB_TEST_BLUEZ_SHA256: createHash("sha256").update(bytes).digest("hex"),
      },
      windowsHide: true,
      stdio: "inherit",
    },
  );
  const [code] = await once(child, "exit");
  assert.equal(code, 0);
  assert.deepEqual(other.calls, []);
  assert.deepEqual(
    selected.calls.map((c) =>
      typeof c === "string" ? c : [c.type, c.bytes.length],
    ),
    ["request", "command"].flatMap((type) => [
      "start",
      [type, 20],
      [type, 20],
      [type, 1],
      "stop",
    ]),
  );
} finally {
  await server.close();
  await new Promise((resolve) => broker.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
