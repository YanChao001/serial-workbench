import { isIPv6 } from "node:net";
import { networkInterfaces } from "node:os";

export function nodeSocketHost(host: string): string {
  if (process.platform === "win32") return host;
  const zone = /^(.*)%([1-9]\d*)$/u.exec(host);
  if (!zone || !isIPv6(zone[1])) return host;
  const scopeId = Number(zone[2]);

  // On Unix libuv resolves a zone as an interface name.
  const entry = Object.entries(networkInterfaces()).find(([, addresses]) =>
    addresses?.some(
      (address) => address.family === "IPv6" && address.scopeid === scopeId,
    ),
  );
  if (!entry) throw new Error("IPv6 interface index is unavailable");
  return zone[1] + "%" + entry[0];
}
