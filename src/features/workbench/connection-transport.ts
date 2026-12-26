import { lazy } from "react";
import type {
  ActionSpec,
  DeviceDescriptor,
  VirtualSerialPair,
  OpenParams,
  SessionSnapshot,
  SerialConfiguration,
} from "@serial-workbench/contracts";
import type { Translate } from "@/i18n/translate";
import { formatSocketAddress } from "./socket-address";
import { deviceNames } from "./device-names";
import { uartDiscoveryFor } from "./uart-discovery";
import { sameOpenDevice } from "./workspace-model";
import { formatSerialLine } from "./serial-configuration";
import {
  builtinRfc2217PackageId,
  builtinRfc2217ProviderId,
} from "../../../packages/plugin-sdk/examples/reference-rfc2217/builtin-endpoint";
import {
  builtinTcpPackageId,
  builtinTcpProviderId,
} from "../../../packages/plugin-sdk/examples/reference-transport/tcp-endpoint";
import {
  builtinUdpPackageId,
  builtinUdpProviderId,
} from "../../../packages/plugin-sdk/examples/reference-udp/endpoint";
import {
  builtinWebsocketPackageId,
  builtinWebsocketProviderId,
} from "../../../packages/plugin-sdk/examples/reference-websocket/endpoint";
import {
  pipePackageId,
  pipeProviderId,
} from "../../../packages/plugin-sdk/examples/reference-pipe/endpoint";
import {
  blePackageId,
  bleProviderId,
  simulatedCatalog,
  resolveBinding,
} from "../../../packages/plugin-sdk/examples/reference-ble-simulator/catalog";

import {
  mqttPackageId,
  mqttProviderId,
} from "../../../packages/plugin-sdk/examples/reference-mqtt/endpoint";

const transportForms = [
  {
    provider: mqttProviderId,
    packageId: mqttPackageId,
    title: "mqttConnection.title",
    form: lazy(async () => ({
      default: (await import("./mqtt-connection-parameters"))
        .MqttConnectionParameters,
    })),
  },
  {
    provider: bleProviderId,
    packageId: blePackageId,
    title: "bleSim.title",
    form: lazy(async () => ({
      default: (await import("./ble-connection-parameters"))
        .BleConnectionParameters,
    })),
  },
  {
    provider: pipeProviderId,
    packageId: pipePackageId,
    form: lazy(async () => ({
      default: (await import("./pipe-connection-parameters"))
        .PipeConnectionParameters,
    })),
    title: "pipeConnection.title",
  },
  {
    provider: builtinTcpProviderId,
    packageId: builtinTcpPackageId,
    form: lazy(async () => ({
      default: (await import("./tcp-connection-parameters"))
        .TcpConnectionParameters,
    })),
    title: "tcpConnection.title",
  },
  {
    provider: builtinRfc2217ProviderId,
    packageId: builtinRfc2217PackageId,
    form: lazy(async () => ({
      default: (await import("./rfc2217-connection-parameters"))
        .Rfc2217ConnectionParameters,
    })),
    title: "rfc2217Connection.title",
  },
  {
    provider: builtinUdpProviderId,
    packageId: builtinUdpPackageId,
    form: lazy(async () => ({
      default: (await import("./udp-connection-parameters"))
        .UdpConnectionParameters,
    })),
    title: "udpConnection.title",
  },
  {
    provider: builtinWebsocketProviderId,
    packageId: builtinWebsocketPackageId,
    form: lazy(async () => ({
      default: (await import("./websocket-connection-parameters"))
        .WebsocketConnectionParameters,
    })),
    title: "websocketConnection.title",
  },
] as const;

export function transportFormFor(device?: DeviceDescriptor) {
  if (device?.fingerprint.transport !== "plugin") return;
  return transportForms.find(
    ({ provider, packageId }) =>
      device.systemName === provider && device.driver === packageId,
  );
}

export type BleBinding = {
  revision: string;
  service: string;
  notify: string;
  write: string;
  mode: string;
};

function isBleBinding(
  params: NonNullable<OpenParams["transportParams"]>,
): params is BleBinding {
  return !!resolveBinding(simulatedCatalog(), params);
}

export type ReopenTarget = {
  scope: string;
  device: DeviceDescriptor;
  sessionId: string;
  sessionEpoch: string;
} & (
  | { client: { host: string; port: number }; binding?: never }
  | { binding: BleBinding; client?: never }
  | { client?: never; binding?: never }
);

function reopenIdentity(
  scope: string,
  device: DeviceDescriptor,
  session: SessionSnapshot,
) {
  return {
    scope,
    device,
    sessionId: session.sessionId,
    sessionEpoch: session.sessionEpoch,
  };
}

// 手填参数也只归属于打开窗口时的断线会话，不能跨代提交。
export function reopenPrompt(
  scope: string,
  device: DeviceDescriptor,
  session: SessionSnapshot | undefined,
  last?: ReopenTarget,
): ReopenTarget | undefined {
  if (session?.state !== "disconnected" || session.deviceId !== device.deviceId)
    return;
  return last && matchesReopen(last, scope, device, session)
    ? last
    : reopenIdentity(scope, device, session);
}

// 仅保留明确支持的目标字段，不缓存通用插件参数或凭据。
export function reopenTarget(
  scope: string,
  device: DeviceDescriptor | undefined,
  session: SessionSnapshot,
  params: OpenParams["transportParams"],
): ReopenTarget | undefined {
  if (
    !device ||
    session.deviceId !== device.deviceId ||
    session.state !== "open" ||
    !params
  )
    return;
  const identity = reopenIdentity(scope, device, session);
  const provider = transportFormFor(device)?.provider;
  if (
    provider === builtinTcpProviderId &&
    params.role === "client" &&
    typeof params.host === "string" &&
    typeof params.port === "number"
  )
    return { ...identity, client: { host: params.host, port: params.port } };
  if (provider === bleProviderId && isBleBinding(params))
    return { ...identity, binding: { ...params } };
}

function matchesTarget(
  target: ReopenTarget,
  scope: string,
  device: DeviceDescriptor,
  session: SessionSnapshot | undefined,
) {
  return (
    target.scope === scope &&
    sameOpenDevice(target.device, device) &&
    session?.deviceId === device.deviceId &&
    target.sessionId === session.sessionId &&
    target.sessionEpoch === session.sessionEpoch
  );
}

export function matchesReopen(
  target: ReopenTarget,
  scope: string,
  device: DeviceDescriptor,
  session: SessionSnapshot | undefined,
) {
  return (
    session?.state === "disconnected" &&
    matchesTarget(target, scope, device, session)
  );
}

export function connectedTcpAddress(
  target: ReopenTarget | undefined,
  scope: string,
  device: DeviceDescriptor | undefined,
  session: SessionSnapshot | undefined,
) {
  if (
    !target?.client ||
    !device ||
    session?.state !== "open" ||
    !matchesTarget(target, scope, device, session)
  )
    return;
  const { host, port } = target.client;
  return formatSocketAddress(host, port);
}

// 托管 PTY 的路径可复用。拓扑格式与 Host 的 pty_pair::topology 一致。
export function virtualEndpoint(
  devices: readonly DeviceDescriptor[],
  hostId: string,
  pair: VirtualSerialPair,
  side: number,
) {
  if (!pair.active) return;
  const matches = devices.filter(
    (device) =>
      device.hostId === hostId &&
      device.systemName === pair.endpoints[side] &&
      device.fingerprint.transport === "pty" &&
      device.fingerprint.evidence === "topology" &&
      device.fingerprint.topologyPath === `swb-pty:${pair.pairId}:${side}`,
  );
  return matches.length === 1 ? matches[0] : undefined;
}

// A mapped SPP port is a normal system serial port. Only the user knows its pairing.
export function wirelessRoutes(
  devices: readonly DeviceDescriptor[],
  catalog: readonly ActionSpec[],
  hostId: string | undefined,
) {
  const ports: DeviceDescriptor[] = [];
  const adapters: {
    device: DeviceDescriptor;
    title:
      "workbench.wireless.tcp" | "bleSim.title" | "workbench.wireless.uart";
  }[] = [];
  for (const device of devices) {
    if (device.fingerprint.transport === "serial") ports.push(device);
    const provider = transportFormFor(device)?.provider;
    if (provider === builtinTcpProviderId)
      adapters.push({ device, title: "workbench.wireless.tcp" });
    else if (provider === bleProviderId)
      adapters.push({ device, title: "bleSim.title" });
    else if (!provider && uartDiscoveryFor(device, catalog, hostId))
      adapters.push({ device, title: "workbench.wireless.uart" });
  }
  return { ports, adapters };
}

export function hasSerialSettings(device?: DeviceDescriptor) {
  if (!device) return true;
  const kind = device.fingerprint.transport;
  if (kind === "plugin")
    return transportFormFor(device)?.provider === builtinRfc2217ProviderId;
  return kind !== "replay" && device.capabilities.configuration;
}

export function connectionDeviceNames(
  devices: readonly DeviceDescriptor[],
  t: Translate,
) {
  return deviceNames(devices, (item) => {
    const form = transportFormFor(item);
    return form ? t(form.title) : item.systemName;
  });
}

export function transportName(device: DeviceDescriptor, t: Translate) {
  const form = transportFormFor(device);
  return form
    ? t(form.title)
    : t(`workbench.transport.${device.fingerprint.transport}`);
}

export function connectionSummary(
  device: DeviceDescriptor | undefined,
  session: SessionSnapshot | undefined,
  configuration: SerialConfiguration,
  t: Translate,
) {
  const current =
    session?.state === "open" && session.deviceId === device?.deviceId
      ? session
      : undefined;
  if (!device && !current) return formatSerialLine(configuration);
  const parts: string[] = [];
  const capabilities = current?.capabilities;
  if (
    current
      ? capabilities?.configuration && !current.readOnly
      : hasSerialSettings(device)
  )
    parts.push(formatSerialLine(current?.configuration ?? configuration));
  if (device) parts.push(transportName(device, t));
  if (!current || !capabilities) {
    if (device?.fingerprint.transport === "plugin")
      parts.push(t("workbench.transport.pending"));
    else if (device?.fingerprint.transport === "replay")
      parts.push(t("workbench.readOnly"));
  } else {
    parts.push(t(`workbench.transport.${capabilities.semantics}`));
    if (current.readOnly) parts.push(t("workbench.readOnly"));
    else {
      if (capabilities.dtr) parts.push("DTR");
      if (capabilities.rts) parts.push("RTS");
      if (capabilities.finiteBreak) parts.push("BREAK");
      if (capabilities.drain) parts.push(t("workbench.tools.drain"));
      if (capabilities.purgeRx) parts.push(t("workbench.transport.purgeRx"));
      if (capabilities.purgeTx) parts.push(t("workbench.transport.purgeTx"));
    }
    if (capabilities.queueStatus)
      parts.push(t("workbench.transport.queueStatus"));
  }
  return parts.join(" · ");
}
