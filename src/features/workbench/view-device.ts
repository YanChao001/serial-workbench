import type { DeviceDescriptor } from "@serial-workbench/contracts";

type SavedDevice = Pick<
  DeviceDescriptor,
  "hostId" | "deviceId" | "fingerprint"
> & { portName?: string; systemName?: string };

/** 只恢复视图的端口选择，不授予权限或打开设备；Host 继续负责实际身份核验。 */
export function resolveViewDevice(
  saved: SavedDevice | undefined,
  devices: readonly DeviceDescriptor[],
  stale = false,
  legacyPortName?: string,
): DeviceDescriptor | undefined {
  if (!saved) return;
  const exact = devices.find(
    (device) =>
      device.hostId === saved.hostId && device.deviceId === saved.deviceId,
  );
  if (stale) return exact;
  const { fingerprint } = saved;
  if (exact) {
    const found = exact.fingerprint;
    // 目录沿用同一 ID 时，不能把已知冲突的设备当作原绑定。
    if (
      fingerprint.evidence === "serialNumber" &&
      nonempty(fingerprint.serialNumber)
    ) {
      return sameSerialIdentity(fingerprint, found)
        ? exact
        : resolveByEvidence(saved, devices);
    }
    if (!compatibleModel(fingerprint, found)) return;
    if (
      fingerprint.evidence === "topology" &&
      nonempty(fingerprint.topologyPath) &&
      fingerprint.topologyPath !== found.topologyPath
    )
      return;
    return exact;
  }
  return resolveByEvidence(saved, devices, legacyPortName);
}

// 应用收藏或历史参数时，序列号证据必须唯一。仅用于显示的视图仍可按同一 ID 定位。
export function resolvePresetDevice(
  saved: SavedDevice,
  devices: readonly DeviceDescriptor[],
  legacyPortName?: string,
) {
  if (saved.fingerprint.evidence === "serialNumber") {
    if (!nonempty(saved.fingerprint.serialNumber)) return;
    return resolveByEvidence(saved, devices);
  }
  const candidate = resolveViewDevice(saved, devices, false, legacyPortName);
  if (candidate && compatibleModel(saved.fingerprint, candidate.fingerprint))
    return candidate;
}

function resolveByEvidence(
  saved: SavedDevice,
  devices: readonly DeviceDescriptor[],
  legacyPortName?: string,
) {
  const fingerprint = saved.fingerprint;
  const serial = nonempty(fingerprint.serialNumber);
  if (fingerprint.evidence === "serialNumber" && serial !== undefined) {
    // 有明确身份的视图跟随硬件。原端口即使出现其他设备，也不代替已保存的板子。
    const plausible = devices.filter((device) => {
      const found = device.fingerprint;
      return (
        device.hostId === saved.hostId &&
        compatibleModel(fingerprint, found) &&
        compatible(serial, nonempty(found.serialNumber))
      );
    });
    const [candidate] = plausible;
    if (
      plausible.length === 1 &&
      candidate &&
      sameSerialIdentity(fingerprint, candidate.fingerprint)
    )
      return candidate;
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
      !compatibleModel(fingerprint, found))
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

function sameSerialIdentity(
  saved: SavedDevice["fingerprint"],
  found: SavedDevice["fingerprint"],
) {
  return (
    found.evidence === "serialNumber" &&
    saved.transport === found.transport &&
    saved.serialNumber === found.serialNumber &&
    (saved.vid === undefined || saved.vid === found.vid) &&
    (saved.pid === undefined || saved.pid === found.pid) &&
    nonempty(saved.topologyPath) === nonempty(found.topologyPath)
  );
}

function compatibleModel(
  saved: SavedDevice["fingerprint"],
  found: SavedDevice["fingerprint"],
) {
  return (
    saved.transport === found.transport &&
    compatible(saved.vid, found.vid) &&
    compatible(saved.pid, found.pid)
  );
}

function compatible<T>(saved: T | undefined, found: T | undefined): boolean {
  return saved === undefined || found === undefined || saved === found;
}
