import type { ActionSpec, DeviceDescriptor } from "@serial-workbench/contracts";
import { isRecord } from "@/lib/settings-model";
import manifest from "../../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json";
import bluez from "../../../packages/plugin-sdk/examples/reference-bluez/manifest.json";
import type { simulatedCatalog } from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { sameJsonValue } from "./workspace-model";

type Catalog = ReturnType<typeof simulatedCatalog>;
export type UartDiscovery = {
  actionId: string;
  directory: "services" | "peripherals";
};
type UartPeripheral = Catalog & { id: string; name: string };

// 传输由 Host 列为设备，不在动作目录中。查询仅用于提供可选编辑器，不代表已获连接权限。
export function uartDiscoveryFor(
  device: DeviceDescriptor,
  actions: readonly ActionSpec[],
  hostId: string | undefined,
): UartDiscovery | undefined {
  if (
    device.hostId !== hostId ||
    !device.driver ||
    device.fingerprint.transport !== "plugin" ||
    device.systemName !== device.driver + ".transport"
  )
    return;
  const spec = actions.find(
    (item) => item.actionId === device.driver + ".discover",
  );
  const template = manifest.contributes.queries[0]!;
  if (
    spec &&
    spec.kind === template.kind &&
    spec.executionLocation === template.executionLocation &&
    sameJsonValue(spec.revealTarget, template.revealTarget) &&
    sameJsonValue(spec.permissions, template.permissions) &&
    sameJsonValue(spec.targetKinds, template.targetKinds) &&
    sameJsonValue(spec.inputSchema, template.inputSchema)
  ) {
    if (sameJsonValue(spec.outputSchema, template.outputSchema))
      return { actionId: spec.actionId, directory: "services" };
    if (
      sameJsonValue(
        spec.outputSchema,
        bluez.contributes.queries[0]!.outputSchema,
      )
    )
      return { actionId: spec.actionId, directory: "peripherals" };
  }
}

function validText(value: unknown, length: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= length
  );
}

function uniqueEntries(value: unknown): value is Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.length || value.length > 16) return false;
  const seen = new Set<string>();
  return value.every((item: unknown) => {
    if (!isRecord(item) || !validText(item.uuid, 36) || seen.has(item.uuid))
      return false;
    seen.add(item.uuid);
    return true;
  });
}

// 不允许重复标识或缺少收发通道的服务在选择时静默落到另一条特征。
export function isUartCatalog(value: unknown): value is Catalog {
  if (
    !isRecord(value) ||
    !validText(value.revision, 32) ||
    !uniqueEntries(value.services)
  )
    return false;
  return value.services.every(
    ({ name, payloadBytes, characteristics }) =>
      validText(name, 32) &&
      typeof payloadBytes === "number" &&
      Number.isInteger(payloadBytes) &&
      payloadBytes >= 1 &&
      payloadBytes <= 512 &&
      uniqueEntries(characteristics) &&
      characteristics.every(
        (c) =>
          typeof c.notify === "boolean" &&
          typeof c.request === "boolean" &&
          typeof c.command === "boolean",
      ) &&
      characteristics.some((c) => c.notify) &&
      characteristics.some((c) => c.command || c.request),
  );
}

// 不同外设可以发布同一组 UUID。服务和版本必须取自明确选中的同一项。
export function readUartDirectory(
  directory: UartDiscovery["directory"],
  value: unknown,
) {
  if (!isRecord(value)) return;
  if (directory === "services")
    return !("peripherals" in value) && isUartCatalog(value)
      ? { catalog: value }
      : undefined;
  const { peripherals } = value;
  if (
    Object.keys(value).length !== 1 ||
    !Array.isArray(peripherals) ||
    peripherals.length > 16
  )
    return;
  const seen = new Set<string>();
  if (
    peripherals.every((item: unknown): item is UartPeripheral => {
      if (!isRecord(item)) return false;
      const { id, name } = item;
      if (
        !validText(id, 64) ||
        seen.has(id) ||
        !validText(name, 64) ||
        !isUartCatalog(item)
      )
        return false;
      seen.add(id);
      return true;
    })
  )
    return { peripherals };
}
