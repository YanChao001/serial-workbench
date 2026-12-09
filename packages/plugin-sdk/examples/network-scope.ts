import { isIPv6 } from "node:net";
import { networkInterfaces } from "node:os";

export function nodeSocketHost(host: string): string {
  if (process.platform === "win32") return host;
  const [, address, index] = /^(.*)%([1-9]\d*)$/u.exec(host) ?? [];
  if (!address || !isIPv6(address)) return host;
  const scopeId = Number(index);

  // On Unix libuv resolves a zone as an interface name.
  const entry = Object.entries(networkInterfaces()).find(([, addresses]) =>
    addresses?.some(
      (address) => address.family === "IPv6" && address.scopeid === scopeId,
    ),
  );
  if (!entry) throw new Error("IPv6 interface index is unavailable");
  return address + "%" + entry[0];
}
