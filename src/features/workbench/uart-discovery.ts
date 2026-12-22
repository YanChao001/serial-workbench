import type { ActionSpec, DeviceDescriptor } from "@serial-workbench/contracts";
import { isRecord } from "@/lib/settings-model";
import manifest from "../../../packages/plugin-sdk/examples/reference-ble-simulator/manifest.json";
import type { simulatedCatalog } from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { sameJsonValue } from "./workspace-model";

type Catalog = ReturnType<typeof simulatedCatalog>;

// 传输由 Host 列为设备，不在动作目录中。查询仅用于提供可选编辑器，不代表已获连接权限。
export function uartDiscoveryFor(
  device: DeviceDescriptor,
  actions: readonly ActionSpec[],
  hostId: string | undefined,
) {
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
    sameJsonValue(spec.inputSchema, template.inputSchema) &&
    sameJsonValue(spec.outputSchema, template.outputSchema)
  )
    return spec.actionId;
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
