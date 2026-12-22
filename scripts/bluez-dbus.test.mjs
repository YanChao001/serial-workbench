import assert from "node:assert/strict";
import { dbus, peripheral, uart, tx, rx } from "./test-fixtures/bluez.mjs";
import net from "node:net";
import JSZip from "jszip";
import { packBluez } from "./build-bluez-uart.mjs";
import test from "node:test";
import { promisify } from "node:util";
import Ajv from "ajv";
import { validateNodePackageManifest } from "../packages/contracts/src/generated/validators.mjs";
import { bluezPlugin } from "../packages/plugin-sdk/examples/reference-bluez/backend.ts";
import manifest from "../packages/plugin-sdk/examples/reference-bluez/manifest.json" with { type: "json" };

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
    selected.setConnected(false);
    assert.equal(await waiting, null);
    await reopened.close();
    const remaining = await discover({ params: {}, signal });
    assert.deepEqual(
      remaining.peripherals.map((p) => p.id),
      ["hci0/AA:BB:CC:DD:EE:01"],
    );
    // 同一对象路径、特征和地址恢复后，必须重新选择，旧连接不得写入或接收。
    selected.setConnected(true);
    let returned;
    while (!returned) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      signal.throwIfAborted();
      returned = (await discover({ params: {}, signal })).peripherals.find(
        (p) => p.id === target.id,
      );
    }
    assert.notEqual(returned.revision, next.revision);
    await assert.rejects(
      open({ params: { ...params, revision: next.revision }, signal }),
      /Refresh BLE peripherals/,
    );
    const back = await open({
      params: { ...params, revision: returned.revision },
      signal,
    });
    assert.equal(await reopened.write({ ...io, bytes }), 0);
    const response = back.read(io);
    selected.send([37, 13]);
    assert.deepEqual([...(await response)], [37, 13]);
    assert.equal(await reopened.read(io), null);
    assert.equal(await back.write({ ...io, bytes: Uint8Array.of(42) }), 1);
    assert.deepEqual(selected.calls.slice(-2), [
      "start",
      { bytes: [42], type: "request" },
    ]);
    await back.close();
    const finalDirectory = await discover({ params: {}, signal });
    // 模拟查询后身份已变、信号尚未送达。打开时必须重新读取，不能开始订阅。
    other.changeAddress();
    const old = finalDirectory.peripherals.find((p) => p.id !== target.id);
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
