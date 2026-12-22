import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
export const dbus = createRequire(
  new URL("../../packages/plugin-sdk/package.json", import.meta.url),
)("dbus-native");
const adapter = "/org/bluez/hci0";
const characteristic = "org.bluez.GattCharacteristic1";
const uart = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const tx = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
const rx = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

export function peripheral(bus, suffix, echo = false) {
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
        if (echo)
          bus.emitPropertiesChanged(notify, characteristic, {
            Value: [...bytes],
          });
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
    setConnected(Connected) {
      info.Connected = Connected;
      bus.emitPropertiesChanged(device, "org.bluez.Device1", { Connected });
    },
    send(Value) {
      bus.emitPropertiesChanged(notify, characteristic, { Value });
    },
  };
}

export { uart, tx, rx };
