import { useMemo, useState } from "react";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import type { connectionPresets } from "./connection-presets";
import { sameOpenDevice } from "./workspace-model";

function deviceId(device: DeviceDescriptor) {
  return device.deviceId;
}

// 在列表展开期间，同一个 ID 可被另一块板复用。新出现的选项也从首次展示起核对。
export function useDeviceChoices(
  devices: readonly DeviceDescriptor[],
  {
    presets,
    keyOf = deviceId,
  }: {
    presets?: ReturnType<typeof connectionPresets>;
    keyOf?: (device: DeviceDescriptor) => string;
  } = {},
) {
  const [initial, setInitial] =
    useState<ReadonlyMap<string, DeviceDescriptor>>();
  const changed = useMemo(() => {
    if (!initial) return;
    const keys = new Set<string>();
    let extended: Map<string, DeviceDescriptor> | undefined;
    function check(key: string, device: DeviceDescriptor) {
      const previous = initial?.get(key);
      if (!previous) {
        (extended ??= new Map(initial)).set(key, device);
      } else if (!sameOpenDevice(previous, device)) keys.add(key);
    }
    for (const device of devices) check(keyOf(device), device);
    if (presets)
      for (const preset of [...presets.favorites, ...presets.history])
        check(preset.key, preset.device);
    return { keys, extended };
  }, [initial, devices, presets, keyOf]);
  if (changed?.extended) setInitial(changed.extended);
  function toggle(open: boolean) {
    if (!open) return setInitial(undefined);
    const entries = new Map(devices.map((device) => [keyOf(device), device]));
    if (presets)
      for (const preset of [...presets.favorites, ...presets.history])
        entries.set(preset.key, preset.device);
    setInitial(entries);
  }
  return { changed: changed?.keys, open: !!initial, toggle };
}
