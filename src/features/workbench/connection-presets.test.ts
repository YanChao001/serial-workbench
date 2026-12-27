import { expect, test } from "vitest";
import { defaults, type DeviceDescriptor } from "@serial-workbench/contracts";
import {
  connectionPresets,
  currentConnectionPreset,
  resolveRecentDevice,
} from "./connection-presets";
import { session } from "./test-fixtures";

const port = {
  deviceId: "current",
  hostId: "local",
  systemName: "COM7",
  capabilities: session().capabilities,
  fingerprint: {
    transport: "serial",
    evidence: "topology",
    vid: 6790,
    pid: 29987,
    topologyPath: "usb-root/2",
  },
} satisfies DeviceDescriptor;
const entry = {
  deviceId: "previous",
  portName: port.systemName,
  fingerprint: port.fingerprint,
  configuration: defaults.serialConfiguration,
  openedAt: "2026-11-10T06:15:00Z",
};

test("a recent connection survives a directory rebuild using the original location, without using a same-named replacement", () => {
  expect(resolveRecentDevice(entry, "local", [port])).toEqual(port);
  expect(
    resolveRecentDevice(
      {
        ...entry,
        fingerprint: { transport: "serial", evidence: "unreliable" },
      },
      "local",
      [port],
    ),
  ).toBeUndefined();
  expect(
    resolveRecentDevice(entry, "local", [
      {
        ...port,
        fingerprint: { ...port.fingerprint, topologyPath: "usb-root/3" },
      },
    ]),
  ).toBeUndefined();
  expect(resolveRecentDevice(entry, "remote", [port])).toBeUndefined();
  expect(
    resolveRecentDevice({ ...entry, deviceId: port.deviceId }, "local", [
      {
        ...port,
        fingerprint: { transport: "virtual", evidence: "unreliable" },
      },
    ]),
  ).toBeUndefined();
});

test("a weak favorite may locate a compatible port but cannot carry settings to a conflicting model", () => {
  const saved = {
    ...entry,
    hostId: port.hostId,
    bindingId: "old",
    fingerprint: {
      ...port.fingerprint,
      evidence: "unreliable" as const,
      topologyPath: undefined,
    },
    reconnect: { enabled: false, maxDelayMs: "1000", maxAttempts: "3" },
  };
  const workspace = {
    ...defaults.workspace,
    bindings: [saved],
    favoriteBindingIds: [saved.bindingId],
  };
  const favorites = (current: DeviceDescriptor) =>
    connectionPresets(workspace, undefined, [current], port.hostId).favorites;
  expect(favorites(port)[0]?.device).toBe(port);
  for (const deviceId of [saved.deviceId, port.deviceId]) {
    expect(
      favorites({
        ...port,
        deviceId,
        fingerprint: { ...port.fingerprint, vid: 0x1234 },
      }),
    ).toEqual([]);
  }
});

test("a reused ID cannot inherit a conflicting identity, and ambiguous serials stay unmatched", () => {
  const strong: DeviceDescriptor = {
    ...port,
    fingerprint: {
      ...port.fingerprint,
      evidence: "serialNumber",
      serialNumber: "A",
    },
  };
  const saved = {
    ...entry,
    deviceId: port.deviceId,
    fingerprint: strong.fingerprint,
  };
  const changed = {
    ...strong,
    fingerprint: { ...strong.fingerprint, serialNumber: "B" },
  };
  expect(resolveRecentDevice(saved, "local", [changed])).toBeUndefined();
  expect(
    resolveRecentDevice(saved, "local", [
      strong,
      { ...strong, deviceId: "other" },
    ]),
  ).toBeUndefined();
  expect(
    resolveRecentDevice(saved, "local", [
      strong,
      { ...strong, hostId: "other" },
    ]),
  ).toBe(strong);
  const moved = { ...strong, deviceId: "fresh", systemName: "COM9" };
  expect(resolveRecentDevice(saved, "local", [moved, changed])).toBe(moved);
  const byLocation = { ...entry, deviceId: port.deviceId };
  expect(
    resolveRecentDevice(byLocation, "local", [
      {
        ...port,
        fingerprint: { ...port.fingerprint, topologyPath: "usb-root/3" },
      },
    ]),
  ).toBeUndefined();
  expect(
    resolveRecentDevice(byLocation, "local", [
      { ...port, fingerprint: { ...port.fingerprint, pid: 52 } },
    ]),
  ).toBeUndefined();
});

test("a selected history entry follows its Host and device, without silently switching to newer parameters", () => {
  const list = { revision: "1", entries: [entry] };
  const selected = connectionPresets(undefined, list, [port], "local")
    .history[0]!;
  const refreshed = (
    device: DeviceDescriptor,
    configuration = entry.configuration,
  ) =>
    connectionPresets(
      undefined,
      {
        revision: "2",
        entries: [{ ...entry, deviceId: device.deviceId, configuration }],
      },
      [device],
      device.hostId,
    );
  const replacement = {
    ...port,
    fingerprint: { ...port.fingerprint, serialNumber: "other" },
  };
  const changed = refreshed(replacement);
  expect(changed.history).toHaveLength(1);
  expect(currentConnectionPreset(changed, selected)).toBeUndefined();
  const renamed = { ...port, systemName: "COM12" };
  expect(currentConnectionPreset(refreshed(renamed), selected)?.device).toEqual(
    renamed,
  );
  expect(
    currentConnectionPreset(refreshed({ ...port, hostId: "remote" }), selected),
  ).toBeUndefined();
  expect(
    currentConnectionPreset(
      refreshed({ ...port, deviceId: "replacement" }),
      selected,
    ),
  ).toBeUndefined();
  expect(
    currentConnectionPreset(
      refreshed(port, {
        ...entry.configuration,
        readWaitMs: "4321",
      }),
      selected,
    ),
  ).toBeUndefined();
  expect(
    currentConnectionPreset({ favorites: [], history: [] }, selected),
  ).toBeUndefined();
});

test("the latest historical configuration wins when two records resolve to the same current port", () => {
  const latest = { ...entry, deviceId: port.deviceId, portName: undefined };
  const older = {
    ...entry,
    configuration: { ...entry.configuration, baudRate: "57600" },
  };
  const presets = connectionPresets(
    undefined,
    { revision: "1", entries: [latest, older] },
    [port],
    "local",
  );
  expect(presets.history).toEqual([
    expect.objectContaining({
      device: port,
      configuration: latest.configuration,
    }),
  ]);
});
