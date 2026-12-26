import {
  tcpHostPattern,
  type TcpRole,
} from "../../../packages/plugin-sdk/examples/reference-transport/tcp-endpoint";

// 地址和端口分栏。只允许 IPv6 使用冒号，防止把粘贴的 host:port 当作主机名。
export function validTcpHost(host: string, role: TcpRole) {
  if (!tcpHostPattern.test(host)) return false;
  if (!host.includes(":")) {
    if (role === "client") return !host.includes("%");
    const parts = host.split(".");
    return (
      parts.length === 4 &&
      parts.every(
        (part) => /^(?:0|[1-9]\d{0,2})$/.test(part) && Number(part) <= 255,
      )
    );
  }
  const [ip, scope, ...extra] = host.split("%");
  if (scope === "" || extra.length > 0 || scope?.includes(":")) return false;
  try {
    new URL("http://[" + ip + "]/");
    return true;
  } catch {
    return false;
  }
}

export function formatTcpAddress(host: string, port: number) {
  return (host.includes(":") ? "[" + host + "]" : host) + ":" + port;
}

export function parseTcpPort(value: string) {
  if (!/^\d{1,5}$/.test(value)) return undefined;
  const port = Number(value);
  return port > 0 && port <= 65_535 ? port : undefined;
}
