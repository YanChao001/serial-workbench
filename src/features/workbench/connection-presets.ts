import type {
  DeviceDescriptor,
  RecentConnection,
  RecentList,
  SerialConfiguration,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import { sameSerialConfiguration } from "./serial-configuration";
import { resolvePresetDevice } from "./view-device";
import { sameJsonValue } from "./workspace-model";

export type ConnectionPreset = {
  key: string;
  device: DeviceDescriptor;
  configuration: SerialConfiguration;
  bindingId?: string;
  name?: string;
};

export function findConnectionPreset(
  presets: ReturnType<typeof connectionPresets>,
  key: string,
) {
  return (
    presets.favorites.find((item) => item.key === key) ??
    presets.history.find((item) => item.key === key)
  );
}

export function currentConnectionPreset(
  presets: ReturnType<typeof connectionPresets>,
  selected: ConnectionPreset,
) {
  // 对比选择时的预设和最新目录，不把用户临时修改的线路草稿当作预设变化。
  const current = findConnectionPreset(presets, selected.key);
  if (
    current?.device.hostId === selected.device.hostId &&
    current.device.deviceId === selected.device.deviceId &&
    sameJsonValue(current.device.fingerprint, selected.device.fingerprint) &&
    sameSerialConfiguration(current.configuration, selected.configuration)
  )
    return current;
}

export function resolveRecentDevice(
  entry: RecentConnection,
  hostId: string,
  devices: readonly DeviceDescriptor[],
) {
  // A historical port name alone is not evidence that it is the same device.
  const portName =
    entry.fingerprint.evidence === "topology" &&
    entry.fingerprint.topologyPath &&
    /[^\p{White_Space}]/u.test(entry.fingerprint.topologyPath)
      ? entry.portName
      : undefined;
  return resolvePresetDevice({ ...entry, hostId, portName }, devices);
}

export function presetDevices(
  devices: readonly DeviceDescriptor[],
  hostId: string,
) {
  return devices.filter(
    (device) =>
      device.hostId === hostId &&
      device.fingerprint.transport !== "plugin" &&
      device.fingerprint.transport !== "replay",
  );
}

export function connectionPresets(
  workspace: WorkspaceDocument | undefined,
  recent: RecentList | undefined,
  devices: readonly DeviceDescriptor[],
  hostId: string | undefined,
) {
  const favorites: ConnectionPreset[] = [];
  const history: ConnectionPreset[] = [];
  if (!hostId) return { favorites, history };

  const eligible = presetDevices(devices, hostId);
  const bindings = new Map(
    workspace?.bindings.map((item) => [item.bindingId, item]),
  );
  const names = new Map<string, string>();
  for (const view of workspace?.views ?? []) {
    if (!names.has(view.bindingId)) names.set(view.bindingId, view.name);
  }
  for (const id of workspace?.favoriteBindingIds ?? []) {
    const binding = bindings.get(id);
    if (!binding) continue;
    const name = names.get(id);
    const device = resolvePresetDevice(binding, eligible, name);
    if (device)
      favorites.push({
        key: `preset/favorite/${id}`,
        device,
        configuration: binding.configuration,
        bindingId: id,
        name,
      });
  }

  const seen = new Set<string>();
  for (const entry of recent?.entries ?? []) {
    const device = resolveRecentDevice(entry, hostId, eligible);
    if (!device || seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    history.push({
      key: `preset/recent/${device.deviceId}`,
      device,
      configuration: entry.configuration,
    });
  }
  return { favorites, history };
}
