import { describe, expect, it } from "vitest";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { validateNodePackageManifest } from "../../../packages/contracts/src/generated/validators.mjs";
import template from "../../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json";
import bluez from "../../../packages/plugin-sdk/examples/reference-bluez/manifest.json";
import { simulatedCatalog } from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { session } from "./test-fixtures";
import { wirelessRoutes } from "./connection-transport";
import {
  isUartCatalog,
  readUartDirectory,
  uartDiscoveryFor,
} from "./uart-discovery";

const manifest: unknown = template;
if (!validateNodePackageManifest(manifest))
  throw new Error("Invalid BLE template");
const device: DeviceDescriptor = {
  deviceId: "dev",
  hostId: "host",
  systemName: "lab.demo.uart.transport",
  driver: "lab.demo.uart",
  fingerprint: { transport: "plugin", evidence: "unreliable" },
  capabilities: session().capabilities,
};
const query = {
  ...manifest.contributes.queries[0]!,
  actionId: "lab.demo.uart.discover",
};

describe("UART picker", () => {
  it("offers only a compatible UART query from the current host in the wireless menu", () => {
    const other = { ...device, hostId: "other" };
    const matches = wirelessRoutes([device, other], [query], device.hostId);
    expect(matches.adapters).toEqual([
      { device, title: "workbench.wireless.uart" },
    ]);
    expect(wirelessRoutes([device], [query], undefined).adapters).toEqual([]);
    expect(wirelessRoutes([device], [], device.hostId).adapters).toEqual([]);
    expect(
      wirelessRoutes(
        [device],
        [{ ...query, actionId: "lab.other.discover" }],
        device.hostId,
      ).adapters,
    ).toEqual([]);
  });

  it("pairs a plugin device with its own published host query", () => {
    expect(uartDiscoveryFor(device, [query], device.hostId)).toEqual({
      actionId: query.actionId,
      directory: "services",
    });
    expect(uartDiscoveryFor(device, [], device.hostId)).toBeUndefined();
    expect(
      uartDiscoveryFor(
        { ...device, driver: "lab.other" },
        [query],
        device.hostId,
      ),
    ).toBeUndefined();
    expect(
      uartDiscoveryFor(
        { ...device, systemName: "lab.demo.uart.other" },
        [query],
        device.hostId,
      ),
    ).toBeUndefined();
    for (const changed of [
      { actionId: "lab.other.discover" },
      { permissions: ["device.modify"] },
      { targetKinds: [] },
      { revealTarget: { pageId: "settings" } },
      { inputSchema: {} },
      { outputSchema: {} },
    ])
      expect(
        uartDiscoveryFor(device, [{ ...query, ...changed }], device.hostId),
      ).toBeUndefined();
  });

  it("recognizes the peripheral schema only on a matching Host query", () => {
    const manifest: unknown = bluez;
    if (!validateNodePackageManifest(manifest))
      throw new Error("Invalid BlueZ template");
    const discover = {
      ...manifest.contributes.queries[0]!,
      actionId: query.actionId,
    };
    expect(uartDiscoveryFor(device, [discover], device.hostId)).toEqual({
      actionId: query.actionId,
      directory: "peripherals",
    });
    expect(
      uartDiscoveryFor(
        device,
        [{ ...discover, permissions: ["device.modify"] }],
        device.hostId,
      ),
    ).toBeUndefined();
    expect(uartDiscoveryFor(device, [discover], "other")).toBeUndefined();
  });

  it("keeps each peripheral's revision and services, even for identical names and UUIDs", () => {
    const catalog = simulatedCatalog();
    const peripherals = ["left", "right"].map((id) => ({
      ...catalog,
      name: "Bench",
      id,
      revision: id + "-revision",
    }));
    expect(readUartDirectory("peripherals", { peripherals })).toEqual({
      peripherals,
    });
    expect(readUartDirectory("peripherals", { peripherals: [] })).toEqual({
      peripherals: [],
    });
    expect(readUartDirectory("services", { peripherals })).toBeUndefined();
    expect(readUartDirectory("peripherals", catalog)).toBeUndefined();
    expect(readUartDirectory("services", catalog)).toEqual({ catalog });
  });

  it("rejects the whole peripheral directory on ambiguous or unusable entries", () => {
    const a = { ...simulatedCatalog(), id: "left", name: "Bench" };
    const b = { ...a, id: "right" };
    for (const peripherals of [
      [a, { ...b, id: a.id }],
      [a, { ...b, id: " " }],
      [a, { ...b, id: "x".repeat(65) }],
      [a, { ...b, name: "" }],
      [a, { ...b, revision: "" }],
      [a, { ...b, services: [] }],
      Array.from({ length: 17 }, (_, i) => ({ ...a, id: String(i) })),
    ])
      expect(readUartDirectory("peripherals", { peripherals })).toBeUndefined();
  });

  it("accepts a custom revision and same-name services with distinct IDs", () => {
    const catalog = simulatedCatalog();
    catalog.revision = "custom";
    for (const service of catalog.services) service.name = "Sensor";
    expect(isUartCatalog(catalog)).toBe(true);
  });

  it("rejects ambiguous IDs, missing channels and invalid payloads", () => {
    const catalog = simulatedCatalog();
    const service = catalog.services[1]!;
    const [rx, tx] = service.characteristics;
    for (const services of [
      [],
      [service, service],
      ...[[], [rx], [tx], [rx, rx, tx], [rx, { ...tx, command: 1 }]].map(
        (characteristics) => [{ ...service, characteristics }],
      ),
      ...[0, 1.5, 513].map((payloadBytes) => [{ ...service, payloadBytes }]),
    ])
      expect(isUartCatalog({ ...catalog, services })).toBe(false);
  });
});
