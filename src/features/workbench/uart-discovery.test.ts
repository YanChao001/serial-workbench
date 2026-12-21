import { describe, expect, it } from "vitest";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { validateNodePackageManifest } from "../../../packages/contracts/src/generated/validators.mjs";
import template from "../../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json";
import { simulatedCatalog } from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { session } from "./test-fixtures";
import { isUartCatalog, uartDiscoveryFor } from "./uart-discovery";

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
  it("pairs a plugin device with its own published host query", () => {
    expect(uartDiscoveryFor(device, [query])).toBe(query.actionId);
    expect(uartDiscoveryFor(device, [])).toBeUndefined();
    expect(
      uartDiscoveryFor({ ...device, driver: "lab.other" }, [query]),
    ).toBeUndefined();
    expect(
      uartDiscoveryFor({ ...device, systemName: "lab.demo.uart.other" }, [
        query,
      ]),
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
        uartDiscoveryFor(device, [{ ...query, ...changed }]),
      ).toBeUndefined();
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
