import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import net from "node:net";
import JSZip from "jszip";
import { packBluez } from "./build-bluez-uart.mjs";
import { createRequire } from "node:module";
import test from "node:test";
import { promisify } from "node:util";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import { bluezPlugin } from "../packages/plugin-sdk/examples/reference-bluez/backend.ts";
import manifest from "../packages/plugin-sdk/examples/reference-bluez/manifest.json" with { type: "json" };

const dbus = createRequire(
  new URL("../packages/plugin-sdk/package.json", import.meta.url),
)("dbus-native");
const adapter = "/org/bluez/hci0";
const characteristic = "org.bluez.GattCharacteristic1";
const uart = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const tx = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const rx = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

function peripheral(bus, suffix) {
  const device = adapter + "/dev_AA_BB_CC_DD_EE_" + suffix;
  const service = device + "/service0001";
  const notify = service + "/char0002";
  const calls = [];
  const info = Object.assign(new EventEmitter(), {
    Adapter: adapter,
    Address: "AA:BB:CC:DD:EE:" + suffix,
    Alias: "Bench UART",
    Connected: true,
    ServicesResolved: true,
  });
  bus.exportInterface(info, device, {
    name: "org.bluez.Device1",
    properties: {
      Adapter: "o",
      Address: "s",
      Alias: "s",
      Connected: "b",
      ServicesResolved: "b",
    },
  });
  bus.exportInterface(
    Object.assign(new EventEmitter(), { Device: device, UUID: uart }),
    service,
    { name: "org.bluez.GattService1", properties: { Device: "o", UUID: "s" } },
  );
  const properties = {
    Service: "o",
    UUID: "s",
    Flags: "as",
    MTU: "q",
    Value: "ay",
  };
  const common = { Service: service, MTU: 23, Value: [] };
  bus.exportInterface(
    Object.assign(new EventEmitter(), common, {
      UUID: rx,
      Flags: ["notify"],
      StartNotify() {
        calls.push("start");
      },
      StopNotify() {
        calls.push("stop");
      },
    }),
    notify,
    {
      name: characteristic,
      properties,
      methods: { StartNotify: ["", ""], StopNotify: ["", ""] },
    },
  );
  bus.exportInterface(
    Object.assign(new EventEmitter(), common, {
      UUID: tx,
      Flags: ["write", "write-without-response"],
      WriteValue(bytes, options) {
        calls.push({ bytes: [...bytes], type: options.type });
      },
    }),
    service + "/char0003",
    {
      name: characteristic,
      properties,
      methods: { WriteValue: ["aya{sv}", ""] },
    },
  );
  return {
    calls,
    changeAddress() {
      info.Address = "00:00:00:00:00:00";
    },
    disconnect() {
      info.Connected = false;
      bus.emitPropertiesChanged(device, "org.bluez.Device1", {
        Connected: false,
      });
    },
    send(Value) {
      bus.emitPropertiesChanged(notify, characteristic, { Value });
    },
  };
}

test(
  "BlueZ routes writes and notifications to the selected peripheral on a private D-Bus",
  { timeout: 15000 },
  async (t) => {
    assert.ok(
      validateNodePackageManifest(manifest),
      JSON.stringify(validateNodePackageManifest.errors),
    );
    const authMethods = ["EXTERNAL"];
    const broker = dbus.createBroker({ authMethods });
    const linux = process.platform === "linux";
    const busAddress = await promisify(broker.listen.bind(broker))(
      linux ? undefined : { host: "127.0.0.1", port: 0 },
    );
    const connect = () =>
      dbus.createClient({ busAddress, authMethods, plainValues: true });
    const server = connect();
    const cleanup = {};
    t.after(async () => {
      try {
        await cleanup.stop?.();
      } finally {
        await server.close();
        await new Promise((resolve) => broker.close(resolve));
      }
    });
    server.exportObjectManager("/");
    const other = peripheral(server, "01");
    const selected = peripheral(server, "02");
    assert.equal(await server.requestName("org.bluez", 0), 1);

    const [query] = manifest.contributes.queries;
    const [transport] = manifest.contributes.transports;
    const ajv = new Ajv();
    let discover, open;
    let register = bluezPlugin(connect);
    if (linux) {
      // Linux 加载实际 ZIP 入口，仅把目标重定向到本测试创建的私有 Unix 套接字。
      const socket = /^unix:path=([^,]+)/.exec(busAddress)?.[1];
      assert.ok(socket);
      const dial = net.createConnection;
      t.mock.method(net, "createConnection", (address) => {
        assert.equal(address, "/run/dbus/system_bus_socket");
        return dial(socket);
      });
      const zip = await JSZip.loadAsync(await packBluez());
      const source = await zip.file(manifest.main).async("base64");
      ({ register } = await import("data:text/javascript;base64," + source));
    }
    cleanup.stop = register({
      queries: {
        register(id, handler) {
          assert.equal(id, query.actionId);
          discover = handler;
        },
      },
      transports: {
        register(id, handler) {
          assert.equal(id, transport.actionId);
          open = handler;
        },
      },
    });
    const { signal } = t;
    const catalog = await discover({ params: {}, signal });
    assert.ok(ajv.validate(query.outputSchema, catalog));
    assert.equal(catalog.peripherals.length, 2);
    const target = catalog.peripherals.find(
      (p) => p.id === "hci0/AA:BB:CC:DD:EE:02",
    );
    assert.equal(target.name, "Bench UART");
    assert.equal(target.services[0].uuid, uart);
    assert.equal(target.services[0].payloadBytes, 20);

    // 两台外设的名称和服务相同，不能混用目录修订或串收通知。
    const params = {
      peripheralId: target.id,
      revision: target.revision,
      service: uart,
      notify: rx,
      write: tx,
      mode: "request",
    };
    assert.ok(ajv.validate(transport.inputSchema, params));
    await assert.rejects(
      open({
        params: { ...params, peripheralId: "hci0/AA:BB:CC:DD:EE:01" },
        signal,
      }),
      /Refresh BLE peripherals/,
    );
    assert.deepEqual(selected.calls, []);
    const connection = await open({ params, signal });
    const io = { signal, waitMs: 2000, maxBytes: 128 };
    const bytes = Uint8Array.from({ length: 21 }, (_, i) => i * 37);
    assert.equal(await connection.write({ ...io, bytes, waitMs: 0 }), 0);
    assert.equal(await connection.write({ ...io, bytes }), bytes.length);
    assert.deepEqual(selected.calls, [
      "start",
      { bytes: [...bytes.slice(0, 20)], type: "request" },
      { bytes: [...bytes.slice(20)], type: "request" },
    ]);
    const pending = connection.read(io);
    other.send([13, 37]);
    selected.send([255, 0, 42]);
    assert.deepEqual([...(await pending)], [255, 0, 42]);
    await connection.close();
    assert.equal(selected.calls.length, 4);
    assert.equal(selected.calls.at(-1), "stop");
    assert.deepEqual(other.calls, []);
    await assert.rejects(open({ params, signal }), /Refresh BLE peripherals/);

    const refreshed = await discover({ params: {}, signal });
    const next = refreshed.peripherals.find((p) => p.id === target.id);
    assert.notEqual(next.revision, target.revision);
    const reopened = await open({
      params: { ...params, revision: next.revision, mode: "command" },
      signal,
    });
    assert.equal(await reopened.write({ ...io, bytes: Uint8Array.of(255) }), 1);
    assert.deepEqual(selected.calls.at(-1), { bytes: [255], type: "command" });
    const waiting = reopened.read(io);
    selected.disconnect();
    assert.equal(await waiting, null);
    await reopened.close();
    const remaining = await discover({ params: {}, signal });
    assert.deepEqual(
      remaining.peripherals.map((p) => p.id),
      ["hci0/AA:BB:CC:DD:EE:01"],
    );
    // 模拟查询后身份已变、信号尚未送达。打开时必须重新读取，不能开始订阅。
    other.changeAddress();
    const [old] = remaining.peripherals;
    await assert.rejects(
      open({
        params: { ...params, peripheralId: old.id, revision: old.revision },
        signal,
      }),
      /Refresh BLE peripherals/,
    );
    assert.deepEqual(other.calls, []);
  },
);
