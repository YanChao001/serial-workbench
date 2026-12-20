import { expect, it } from "vitest";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import { session } from "./test-fixtures";
import {
  connectionSummary,
  matchesTcpReopen,
  tcpClientTarget,
  wirelessRoutes,
  transportFormFor,
  hasSerialSettings,
} from "./connection-transport";

const t = createTranslator(en);
const live = session();
const device: DeviceDescriptor = {
  deviceId: live.deviceId,
  hostId: "host",
  systemName: "vendor.network",
  driver: "vendor",
  fingerprint: { transport: "plugin", evidence: "unreliable" },
  capabilities: live.capabilities,
};
const pending = "Plugin transport · Capabilities available after opening";

it("does not report placeholder capabilities or reuse another target's session", () => {
  expect(hasSerialSettings(device)).toBe(false);
  for (const other of [
    undefined,
    { ...live, deviceId: "other" },
    { ...live, state: "closed" as const },
  ]) {
    expect(connectionSummary(device, other, live.configuration, t)).toBe(
      pending,
    );
  }
});
it("prepares only the disconnected TCP client belonging to the same target, workspace and session epoch", () => {
  const tcp = {
    ...device,
    driver: "swb.builtin.tcp",
    systemName: "swb.builtin.tcp.transport",
  };
  const params = { role: "client", host: "radio.example", port: 43210 };
  const gone = { ...live, state: "disconnected" as const };
  const target = tcpClientTarget("a", tcp, live, {
    ...params,
    other: "ignored",
  })!;
  expect(target).toMatchObject({ host: params.host, port: params.port });
  expect(target).not.toHaveProperty("other");
  expect(matchesTcpReopen(target, "a", tcp, gone)).toBe(true);
  expect(matchesTcpReopen(target, "b", tcp, gone)).toBe(false);
  for (const changed of [
    { hostId: "other" },
    { driver: "vendor" },
    { systemName: "changed" },
    { deviceId: "new" },
  ]) {
    expect(matchesTcpReopen(target, "a", { ...tcp, ...changed }, gone)).toBe(
      false,
    );
  }
  for (const current of [
    undefined,
    live,
    { ...gone, state: "closed" as const },
    { ...gone, sessionId: "different" },
    { ...gone, sessionEpoch: "22" },
  ]) {
    expect(matchesTcpReopen(target, "a", tcp, current)).toBe(false);
  }
  expect(
    tcpClientTarget("a", tcp, live, { ...params, role: "server" }),
  ).toBeUndefined();
  expect(tcpClientTarget("a", device, live, params)).toBeUndefined();
  expect(tcpClientTarget("a", tcp, gone, params)).toBeUndefined();
});

it("keeps mapped ports distinct from verified wireless transport forms", () => {
  const serial: DeviceDescriptor = {
    ...device,
    systemName: "COM11",
    fingerprint: { transport: "serial", evidence: "unreliable" },
  };
  const tcp = {
    ...device,
    driver: "swb.builtin.tcp",
    systemName: "swb.builtin.tcp.transport",
  };
  const ble = {
    ...device,
    driver: "swb.market.ble-simulator",
    systemName: "swb.market.ble-simulator.transport",
  };
  expect(
    wirelessRoutes([serial, device, tcp, { ...ble, driver: "other" }, ble]),
  ).toEqual({
    ports: [serial],
    adapters: [
      { device: tcp, title: "workbench.wireless.tcp" },
      { device: ble, title: "bleSim.title" },
    ],
  });
});

it("offers MQTT only for its exact plugin identity without serial settings", () => {
  const mqtt = {
    ...device,
    driver: "swb.market.mqtt",
    systemName: "swb.market.mqtt.connect",
  };
  expect(transportFormFor(mqtt)?.title).toBe("mqttConnection.title");
  expect(hasSerialSettings(mqtt)).toBe(false);
  expect(transportFormFor({ ...mqtt, driver: "other" })).toBeUndefined();
  expect(transportFormFor({ ...mqtt, systemName: "other" })).toBeUndefined();
});

it("offers a pipe form only for the declared transport and package", () => {
  const pipe = {
    ...device,
    driver: "reference.pipe",
    systemName: "reference.pipe.transport",
  };
  expect(transportFormFor(pipe)?.title).toBe("pipeConnection.title");
  expect(hasSerialSettings(pipe)).toBe(false);
  expect(transportFormFor({ ...pipe, driver: "other" })).toBeUndefined();
  expect(transportFormFor({ ...pipe, systemName: "other" })).toBeUndefined();
});

it("keeps the initial RFC 2217 parameters only for the matching provider and package", () => {
  const rfc = {
    ...device,
    systemName: "swb.builtin.rfc2217.transport",
    driver: "swb.builtin.rfc2217",
  };
  expect(hasSerialSettings(rfc)).toBe(true);
  expect(connectionSummary(rfc, undefined, live.configuration, t)).toMatch(
    /^115200 \/ 8N1/,
  );
  expect(transportFormFor({ ...rfc, driver: "other" })).toBeUndefined();
  const current = {
    ...live,
    capabilities: {
      ...live.capabilities,
      configuration: false,
      rts: false,
      finiteBreak: false,
      queueStatus: false,
      purgeRx: false,
      purgeTx: false,
      drain: false,
    },
  };
  expect(connectionSummary(rfc, current, live.configuration, t)).toBe(
    en["rfc2217Connection.title"] + " · Byte stream · DTR",
  );
});
it("distinguishes PTY capabilities from read-only playback", () => {
  const pty = {
    ...device,
    fingerprint: { ...device.fingerprint, transport: "pty" as const },
  };
  const opened = {
    ...live,
    capabilities: {
      ...live.capabilities,
      dtr: false,
      rts: false,
      finiteBreak: false,
    },
  };
  expect(hasSerialSettings(pty)).toBe(true);
  const summary = connectionSummary(
    pty,
    opened,
    { ...live.configuration, baudRate: "9600" },
    t,
  );
  expect(summary).toContain("115200 / 8N1 · PTY · Byte stream");
  expect(summary).toContain("Clear RX · Clear TX · Queue status");
  expect(summary).not.toMatch(/DTR|RTS|BREAK/);
  const replay = {
    ...device,
    fingerprint: { ...device.fingerprint, transport: "replay" as const },
  };
  expect(hasSerialSettings(replay)).toBe(false);
  expect(
    connectionSummary(
      replay,
      {
        ...live,
        readOnly: true,
        capabilities: { ...live.capabilities, queueStatus: false },
      },
      live.configuration,
      t,
    ),
  ).toBe("Replay · Byte stream · Read only");
});
