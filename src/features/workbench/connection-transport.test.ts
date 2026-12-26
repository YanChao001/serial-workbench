import { expect, it } from "vitest";
import type { DeviceDescriptor } from "@serial-workbench/contracts";
import { validTcpHost } from "./tcp-port";
import { formatSocketAddress } from "./socket-address";
import { en } from "@/i18n/en";
import { createTranslator } from "@/i18n/translate";
import {
  simulatedCatalog,
  blePackageId,
  bleProviderId,
} from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";
import { session } from "./test-fixtures";
import {
  connectionSummary,
  connectedTcpAddress,
  matchesReopen,
  reopenPrompt,
  reopenTarget,
  wirelessRoutes,
  virtualEndpoint,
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
it("keeps TCP hosts separate from pasted ports and preserves IPv6 scopes", () => {
  for (const role of ["client", "server"] as const) {
    for (const host of ["127.0.0.1", "::1", "fe80::1%en0", "::ffff:127.0.0.1"])
      expect(validTcpHost(host, role)).toBe(true);
    for (const host of [
      "radio.example:443",
      "127.0.0.1:80",
      "fe80::1%",
      "::1%en0:80",
      "::1%a%b",
      "[::1]:80",
      "a:b:c",
      "a%b",
    ])
      expect(validTcpHost(host, role)).toBe(false);
  }
  expect(validTcpHost("localhost", "server")).toBe(false);
  expect(validTcpHost("localhost", "client")).toBe(true);
  expect(validTcpHost("256.0.0.1", "server")).toBe(false);
});

it("formats TCP and UDP endpoints with an explicit port or the automatic binding label", () => {
  expect(formatSocketAddress("0.0.0.0", "自动")).toBe("0.0.0.0:自动");
  expect(formatSocketAddress("::", "auto")).toBe("[::]:auto");
  expect(formatSocketAddress("fe80::1%en0", 23)).toBe("[fe80::1%en0]:23");
});

it("prepares only the disconnected TCP client belonging to the same target, workspace and session epoch", () => {
  const tcp = {
    ...device,
    driver: "swb.builtin.tcp",
    systemName: "swb.builtin.tcp.transport",
  };
  const params = { role: "client", host: "radio.example", port: 43210 };
  const gone = { ...live, state: "disconnected" as const };
  const target = reopenTarget("a", tcp, live, {
    ...params,
    other: "ignored",
  })!;
  expect(target.client).toEqual({ host: params.host, port: params.port });
  expect(target).not.toHaveProperty("other");
  expect(connectedTcpAddress(target, "a", tcp, live)).toBe(
    "radio.example:43210",
  );
  expect(connectedTcpAddress(target, "a", tcp, gone)).toBeUndefined();
  expect(connectedTcpAddress(target, "b", tcp, live)).toBeUndefined();
  expect(
    connectedTcpAddress(target, "a", tcp, { ...live, sessionEpoch: "22" }),
  ).toBeUndefined();
  expect(
    connectedTcpAddress(target, "a", tcp, { ...live, sessionId: "other" }),
  ).toBeUndefined();
  const ipv6 = reopenTarget("a", tcp, live, { ...params, host: "::1" });
  expect(connectedTcpAddress(ipv6, "a", tcp, live)).toBe("[::1]:43210");
  expect(matchesReopen(target, "a", tcp, gone)).toBe(true);
  expect(matchesReopen(target, "b", tcp, gone)).toBe(false);
  for (const changed of [
    { hostId: "other" },
    { driver: "vendor" },
    { systemName: "changed" },
    { deviceId: "new" },
  ]) {
    expect(
      connectedTcpAddress(target, "a", { ...tcp, ...changed }, live),
    ).toBeUndefined();
    expect(matchesReopen(target, "a", { ...tcp, ...changed }, gone)).toBe(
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
    expect(matchesReopen(target, "a", tcp, current)).toBe(false);
  }
  expect(
    reopenTarget("a", tcp, live, { ...params, role: "server" }),
  ).toBeUndefined();
  expect(reopenTarget("a", device, live, params)).toBeUndefined();
  expect(reopenTarget("a", tcp, gone, params)).toBeUndefined();
});

it("binds a manual retry to the current disconnection without inheriting stale parameters", () => {
  const tcp = {
    ...device,
    driver: "swb.builtin.tcp",
    systemName: "swb.builtin.tcp.transport",
  };
  const last = reopenTarget("a", tcp, live, {
    role: "client",
    host: "previous.example",
    port: 9000,
  })!;
  const gone = { ...live, state: "disconnected" as const };
  expect(reopenPrompt("a", tcp, gone, last)).toBe(last);
  expect(reopenPrompt("a", tcp, live, last)).toBeUndefined();
  expect(
    reopenPrompt("a", tcp, { ...gone, deviceId: "other" }, last),
  ).toBeUndefined();
  const replacement = { ...gone, sessionEpoch: "12" };
  for (const previous of [last, undefined]) {
    const manual = reopenPrompt("a", tcp, replacement, previous)!;
    expect(manual).toEqual({
      scope: "a",
      device: tcp,
      sessionId: live.sessionId,
      sessionEpoch: "12",
    });
    expect(
      matchesReopen(manual, "a", tcp, { ...replacement, revision: "9" }),
    ).toBe(true);
    expect(
      matchesReopen(manual, "a", tcp, { ...replacement, sessionId: "new" }),
    ).toBe(false);
    expect(
      matchesReopen(manual, "a", tcp, { ...replacement, sessionEpoch: "13" }),
    ).toBe(false);
    expect(
      matchesReopen(manual, "a", tcp, { ...replacement, state: "open" }),
    ).toBe(false);
  }
});

it("restores only a valid BLE binding from the same disconnected session", () => {
  const ble = { ...device, driver: blePackageId, systemName: bleProviderId };
  const catalog = simulatedCatalog();
  const uart = catalog.services[0]!;
  const params = {
    revision: catalog.revision,
    service: uart.uuid,
    notify: uart.characteristics[1]!.uuid,
    write: uart.characteristics[3]!.uuid,
    mode: "command",
  };
  const target = reopenTarget("a", ble, live, params)!;
  expect(target.binding).toEqual(params);
  expect(
    reopenTarget("a", ble, live, { ...params, extra: "secret" }),
  ).toBeUndefined();
  const gone = { ...live, state: "disconnected" as const };
  expect(matchesReopen(target, "a", ble, gone)).toBe(true);
  expect(matchesReopen(target, "b", ble, gone)).toBe(false);
  expect(matchesReopen(target, "a", { ...ble, driver: "other" }, gone)).toBe(
    false,
  );
  expect(
    matchesReopen(target, "a", ble, { ...gone, sessionEpoch: "new" }),
  ).toBe(false);
  for (const changed of [
    { revision: "stale" },
    { notify: params.write },
    { mode: "request" },
    { service: catalog.services[1]!.uuid },
  ])
    expect(
      reopenTarget("a", ble, live, { ...params, ...changed }),
    ).toBeUndefined();
});

it("requires one managed PTY with the correct Host, pair, side and path", () => {
  const pair = {
    pairId: "original",
    endpoints: ["/dev/pts/7", "/dev/pts/8"] as [string, string],
    active: true,
  };
  const second: DeviceDescriptor = {
    ...device,
    driver: "PTY",
    systemName: pair.endpoints[1],
    fingerprint: {
      transport: "pty",
      evidence: "topology",
      topologyPath: "swb-pty:original:1",
    },
  };
  const choose = (...devices: DeviceDescriptor[]) =>
    virtualEndpoint(devices, "host", pair, 1);
  expect(choose(device, second)).toBe(second);
  expect(choose(second, { ...second, deviceId: "also" })).toBeUndefined();
  expect(
    virtualEndpoint([second], "host", { ...pair, active: false }, 1),
  ).toBeUndefined();
  for (const other of [
    { ...second, hostId: "elsewhere" },
    { ...second, systemName: pair.endpoints[0] },
    {
      ...second,
      fingerprint: {
        ...second.fingerprint,
        topologyPath: "swb-pty:replacement:1",
      },
    },
    {
      ...second,
      fingerprint: {
        ...second.fingerprint,
        topologyPath: "swb-pty:original:0",
      },
    },
    {
      ...second,
      fingerprint: { ...second.fingerprint, transport: "serial" as const },
    },
  ])
    expect(choose(other)).toBeUndefined();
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
    wirelessRoutes(
      [serial, device, tcp, { ...ble, driver: "other" }, ble],
      [],
      device.hostId,
    ),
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
