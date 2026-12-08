import type {
  DeviceDescriptor,
  RecentConnection,
  RecentList,
  SerialConfiguration,
  WorkspaceDocument,
} from "@serial-workbench/contracts";
import { resolveViewDevice } from "./view-device";

export type ConnectionPreset = {
  key: string;
  device: DeviceDescriptor;
  configuration: SerialConfiguration;
  bindingId?: string;
  name?: string;
};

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
  return resolveViewDevice(
    { ...entry, hostId, portName },
    devices.filter(
      (device) => device.fingerprint.transport === entry.fingerprint.transport,
    ),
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

  const eligible = devices.filter(
    (device) =>
      device.hostId === hostId &&
      device.fingerprint.transport !== "plugin" &&
      device.fingerprint.transport !== "replay",
  );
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
    const device = resolveViewDevice(binding, eligible, false, name);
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
