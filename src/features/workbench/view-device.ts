import type { DeviceDescriptor } from "@serial-workbench/contracts";

/** 只恢复视图的端口选择，不授予权限或打开设备；Host 继续负责实际身份核验。 */
export function resolveViewDevice(
  saved:
    | (Pick<DeviceDescriptor, "hostId" | "deviceId" | "fingerprint"> & {
        portName?: string;
        systemName?: string;
      })
    | undefined,
  devices: readonly DeviceDescriptor[],
  stale = false,
  legacyPortName?: string,
): DeviceDescriptor | undefined {
  if (!saved) return;
  const exact = devices.find(
    (device) =>
      device.hostId === saved.hostId && device.deviceId === saved.deviceId,
  );
  if (exact || stale) return exact;

  const fingerprint = saved.fingerprint;
  const serial = nonempty(fingerprint.serialNumber);
  if (fingerprint.evidence === "serialNumber" && serial !== undefined) {
    // 有明确身份的视图跟随硬件。原端口即使出现其他设备，也不代替已保存的板子。
    const plausible = devices.filter((device) => {
      const found = device.fingerprint;
      return (
        device.hostId === saved.hostId &&
        found.transport === fingerprint.transport &&
        compatible(fingerprint.vid, found.vid) &&
        compatible(fingerprint.pid, found.pid) &&
        compatible(serial, nonempty(found.serialNumber))
      );
    });
    const [candidate] = plausible;
    if (plausible.length === 1 && candidate) {
      const found = candidate.fingerprint;
      if (
        found.evidence === "serialNumber" &&
        serial === nonempty(found.serialNumber) &&
        (fingerprint.vid === undefined || fingerprint.vid === found.vid) &&
        (fingerprint.pid === undefined || fingerprint.pid === found.pid) &&
        nonempty(fingerprint.topologyPath) === nonempty(found.topologyPath)
      )
        return candidate;
    }
    return undefined;
  }

  // 旧文档缺少端口字段时才使用视图名。这个回退只提供位置提示，重名保持未匹配。
  const portName = saved.portName ?? saved.systemName ?? legacyPortName;
  if (portName === undefined) return;
  const name = portNameKey(portName);
  const ports = devices.filter(
    (device) =>
      device.hostId === saved.hostId &&
      device.fingerprint.transport === fingerprint.transport &&
      portNameKey(device.systemName) === name,
  );
  const [candidate] = ports;
  if (ports.length !== 1 || !candidate) return;
  const topology = nonempty(fingerprint.topologyPath);
  const found = candidate.fingerprint;
  if (
    fingerprint.evidence === "topology" &&
    topology !== undefined &&
    (topology !== nonempty(found.topologyPath) ||
      !compatible(fingerprint.vid, found.vid) ||
      !compatible(fingerprint.pid, found.pid))
  )
    return;
  return candidate;
}

function portNameKey(name: string): string {
  return /^COM\d+$/i.test(name) ? name.toUpperCase() : name;
}

function nonempty(value: string | undefined): string | undefined {
  // Rust trim 按 Unicode White_Space 判空，与 JS trim 的 NEL/BOM 集合不同。
  return value !== undefined && /[^\p{White_Space}]/u.test(value)
    ? value
    : undefined;
}

function compatible<T>(saved: T | undefined, found: T | undefined): boolean {
  return saved === undefined || found === undefined || saved === found;
}
