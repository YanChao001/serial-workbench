import { useMemo, useState } from "react";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import type { ConnectionPreset, connectionPresets } from "./connection-presets";
import { sameSerialConfiguration } from "./serial-configuration";
import { sameOpenDevice } from "./workspace-model";

function deviceId(device: DeviceDescriptor) {
  return device.deviceId;
}

type Choice = { device: DeviceDescriptor; preset?: ConnectionPreset };
// 已失效的预设留空，关掉菜单才重置。即使恢复原值，也不能沿用旧焦点确认。
type Snapshot = Map<string, Choice | null>;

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
  const [initial, setInitial] = useState<Snapshot>();
  const changed = useMemo(() => {
    if (!initial) return;
    const keys = new Set<string>();
    let extended: Snapshot | undefined;
    let presetChanged = false;
    function check(
      key: string,
      device: DeviceDescriptor,
      preset?: ConnectionPreset,
    ) {
      const previous = initial?.get(key);
      if (previous === undefined) {
        (extended ??= new Map(initial)).set(key, { device, preset });
        return;
      }
      const untouched =
        !preset ||
        (previous?.preset &&
          previous.preset.name === preset.name &&
          sameSerialConfiguration(
            previous.preset.configuration,
            preset.configuration,
          ));
      if (untouched && sameOpenDevice(previous?.device, device)) return;
      keys.add(key);
      if (preset) {
        presetChanged = true;
        if (previous) (extended ??= new Map(initial)).set(key, null);
      }
    }
    for (const device of devices) check(keyOf(device), device);
    if (presets)
      for (const preset of [...presets.favorites, ...presets.history])
        check(preset.key, preset.device, preset);
    return { keys, extended, presetChanged };
  }, [initial, devices, presets, keyOf]);
  if (changed?.extended) setInitial(changed.extended);
  function toggle(open: boolean) {
    if (!open) return setInitial(undefined);
    const entries: Snapshot = new Map(
      devices.map((device) => [keyOf(device), { device }]),
    );
    if (presets)
      for (const preset of [...presets.favorites, ...presets.history])
        entries.set(preset.key, { device: preset.device, preset });
    setInitial(entries);
  }
  return {
    changed: changed?.keys,
    presetChanged: changed?.presetChanged,
    open: !!initial,
    toggle,
  };
}
