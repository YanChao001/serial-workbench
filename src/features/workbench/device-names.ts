import type { DeviceDescriptor } from "@serial-workbench/contracts";

// 按完整目录区分同名目标。筛选、排序和暂时不可写都不应改变用户看到的来源。
export function deviceNames(
  devices: readonly DeviceDescriptor[],
  name: (device: DeviceDescriptor) => string = (device) => device.systemName,
) {
  const hosts = new Map<string, Map<string, number>>();
  for (const device of devices) {
    const label = name(device);
    const group = hosts.get(label) ?? new Map<string, number>();
    group.set(device.hostId, (group.get(device.hostId) ?? 0) + 1);
    hosts.set(label, group);
  }
  function source(device: DeviceDescriptor) {
    const group = hosts.get(name(device));
    if (!group) return;
    const { hostId, deviceId } = device;
    if ((group.get(hostId) ?? 0) > 1)
      return group.size > 1 ? hostId + " · " + deviceId : deviceId;
    return group.size > 1 ? hostId : undefined;
  }
  function label(device: DeviceDescriptor, title = name(device)) {
    const suffix = source(device);
    return suffix ? title + " · " + suffix : title;
  }
  return { name, source, label };
}

// 会话和设备来自同一 Host 的当前目录。
export function deviceLabelsById(devices: readonly DeviceDescriptor[]) {
  const names = deviceNames(devices);
  return new Map(
    devices.map((device) => [device.deviceId, names.label(device)]),
  );
}
