import type {
  LanPeer,
  LanRoute,
  LanPairingVersion,
  LanSessionClient,
} from "@serial-workbench/contracts";
import { validTcpHost } from "../workbench/tcp-port";
import { isRecord } from "@/lib/settings-model";

export function samePairingVersion(
  left?: LanPairingVersion,
  right?: LanPairingVersion,
) {
  return (
    left?.pairingId === right?.pairingId && left?.revision === right?.revision
  );
}

export function matchingClient(
  clients: readonly LanSessionClient[],
  selected: LanSessionClient,
) {
  return clients.find(
    (client) =>
      client.actorId === selected.actorId &&
      client.canOperate === selected.canOperate &&
      client.restrictionRevision === selected.restrictionRevision,
  );
}

function parseObject(text: string) {
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function hostId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);
}

// 与 Host 的 parse_lan_socket_address 和 LanRoute::socket_address 对齐。
// 通配地址与动态端口只用于本机监听，连接前必须给出具体目标。
export function lanAddressIssue(text: string, role: "listen" | "connect") {
  if (!text) return;
  if (text.length > 128) return "lanAccess.addressTooLong";
  const parts =
    /^(?:\[([\da-f:.]+)(?:%(\d{1,10}))?\]|([\d.]+)):(\d{1,5})$/i.exec(
      text.trim(),
    );
  if (!parts) return "lanAccess.invalidAddress";
  const [, v6, scope, v4, port] = parts;
  const host = v6 ?? v4;
  if (
    !host ||
    (v6 && !v6.includes(":")) ||
    !validTcpHost(host, "server") ||
    Number(port) > 65535 ||
    (scope && Number(scope) > 4294967295)
  )
    return "lanAccess.invalidAddress";
  if (v6 && /^fe[89ab][a-f0-9]:/i.test(v6) && !Number(scope))
    return "lanAccess.scopeRequired";
  if (role === "connect" && (!Number(port) || /^[0:.]+$/.test(host)))
    return "lanConnection.unreachableAddress";
}

export const invitationLimit = 768;

export function readLanInvitation(text: string):
  | {
      peer: LanPeer;
      address?: string;
    }
  | undefined {
  if (text.length > invitationLimit) return;
  const value = parseObject(text);
  if (
    !value ||
    !hostId(value.hostId) ||
    typeof value.fingerprint !== "string" ||
    !/^[a-f0-9]{64}$/.test(value.fingerprint)
  )
    return;
  return {
    peer: { hostId: value.hostId, fingerprint: value.fingerprint },
    address:
      typeof value.address === "string"
        ? value.address.replace(/\r\n?|\n/g, " ")
        : undefined,
  };
}

const lastConnectionKey = "serial-workbench:last-lan-connection";

export function lastLanConnection(): LanRoute | undefined {
  try {
    const value = parseObject(localStorage.getItem(lastConnectionKey) ?? "");
    if (
      value &&
      hostId(value.hostId) &&
      typeof value.address === "string" &&
      value.address.length > 0 &&
      value.address.length <= 128
    )
      return { hostId: value.hostId, address: value.address };
  } catch {
    // This hint is optional. The Host owns trust and authorization.
  }
}

export function rememberLanConnection(route: LanRoute) {
  try {
    localStorage.setItem(lastConnectionKey, JSON.stringify(route));
  } catch {
    // Connection success is independent of whether the address is remembered.
  }
}
