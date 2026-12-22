import type { ManagedObjectTree } from "dbus-native";
import { resolveBinding } from "../reference-ble-simulator/catalog.ts";

export const deviceInterface = "org.bluez.Device1";
export const serviceInterface = "org.bluez.GattService1";
export const characteristicInterface = "org.bluez.GattCharacteristic1";

function uuid(value: unknown) {
  if (
    typeof value === "string" &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
  )
    return value.toLowerCase();
}

function serviceAt(
  tree: ManagedObjectTree,
  keys: string[],
  path: string,
  id: string,
) {
  const paths = new Map<string, string>();
  const characteristics = [];
  let payloadBytes = 512;
  for (const key of keys) {
    const c = tree[key]?.[characteristicInterface];
    if (!key.startsWith(path + "/") || c?.Service !== path) continue;
    const characteristic = uuid(c.UUID);
    if (!characteristic || paths.has(characteristic) || !Array.isArray(c.Flags))
      return;
    paths.set(characteristic, key);
    const notify = c.Flags.includes("notify") || c.Flags.includes("indicate");
    const request = c.Flags.includes("write");
    const command = c.Flags.includes("write-without-response");
    if (!notify && !request && !command) continue;
    if (request || command) {
      const mtu =
        typeof c.MTU === "number" && Number.isInteger(c.MTU) && c.MTU >= 23
          ? c.MTU
          : 23;
      payloadBytes = Math.min(payloadBytes, mtu - 3);
    }
    characteristics.push({ uuid: characteristic, notify, request, command });
  }
  if (
    characteristics.length > 16 ||
    !characteristics.some((c) => c.notify) ||
    !characteristics.some((c) => c.request || c.command)
  )
    return;
  return {
    paths,
    service: {
      uuid: id,
      name: id.replaceAll("-", ""),
      payloadBytes,
      characteristics,
    },
  };
}

// Device1 与 GATT 对象分层绑定。相同 UUID 在另一台外设上不产生歧义。
export function directory(tree: ManagedObjectTree) {
  const devices = [];
  const paths = Object.keys(tree).sort();
  for (const path of paths) {
    const d = tree[path]?.[deviceInterface];
    const parts =
      /^\/org\/bluez\/(hci\d+)\/dev_([a-fA-F0-9]{2}(?:_[a-fA-F0-9]{2}){5})$/.exec(
        path,
      );
    if (!parts || d?.Connected !== true || d.ServicesResolved !== true)
      continue;
    const id = parts[1] + "/" + parts[2]!.replaceAll("_", ":");
    const alias = typeof d.Alias === "string" ? d.Alias : d.Name;
    const name =
      typeof alias === "string"
        ? Array.from(alias.trim()).slice(0, 32).join("") || id
        : id;
    const services = [];
    const seen = new Set<string>();
    const routes = new Map<string, Map<string, string>>();
    for (const key of paths) {
      const service = tree[key]?.[serviceInterface];
      if (!key.startsWith(path + "/") || service?.Device !== path) continue;
      const serviceId = uuid(service.UUID);
      if (!serviceId) continue;
      if (seen.has(serviceId)) {
        routes.delete(serviceId);
        continue;
      }
      seen.add(serviceId);
      const result = serviceAt(tree, paths, key, serviceId);
      if (result) {
        services.push(result.service);
        routes.set(serviceId, result.paths);
      }
    }
    const usable = services.filter((s) => routes.has(s.uuid));
    if (!usable.length || usable.length > 16) continue;
    const identity = JSON.stringify([
      path,
      d.Address,
      d.AddressType,
      usable,
      Array.from(routes, ([key, values]) => [key, [...values]]),
    ]);
    devices.push({ id, path, name, services: usable, routes, identity });
  }
  if (devices.length > 16)
    throw new Error("Too many connected BLE peripherals");
  return devices;
}

export type Peripheral = ReturnType<typeof directory>[number] & {
  revision: string;
};

export function select(
  peripheral: Peripheral,
  params: Readonly<Record<string, unknown>>,
) {
  const { peripheralId, ...selection } = params;
  const binding = resolveBinding(peripheral, selection);
  if (
    !binding ||
    peripheralId !== peripheral.id ||
    typeof params.service !== "string" ||
    typeof params.notify !== "string" ||
    typeof params.write !== "string"
  )
    return;
  const paths = peripheral.routes.get(params.service);
  const notify = paths?.get(params.notify);
  const write = paths?.get(params.write);
  if (notify && write) return { ...binding, notify, write };
}
