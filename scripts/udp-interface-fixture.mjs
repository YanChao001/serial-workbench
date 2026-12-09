import { networkInterfaces } from "node:os";

// Run on an isolated VM or name its test interface explicitly.
const requested = process.argv[2];
if (
  process.argv.length > 3 ||
  (!requested && process.env.RUNNER_ENVIRONMENT !== "github-hosted")
)
  throw new Error("Specify the interface on an isolated network");

for (const [name, addresses] of Object.entries(networkInterfaces())) {
  if (requested && name !== requested) continue;
  const ipv4 = addresses?.find((entry) => {
    const prefix = Number(entry.cidr?.split("/")[1]);
    return (
      !entry.internal && entry.family === "IPv4" && prefix > 0 && prefix < 31
    );
  });
  const ipv6 = addresses?.find(
    (entry) =>
      !entry.internal &&
      entry.family === "IPv6" &&
      /^fe[89ab][0-9a-f]:/i.test(entry.address) &&
      entry.scopeid > 0,
  );
  if (!ipv4 || !ipv6) continue;
  const ip = (address) =>
    address.split(".").reduce((value, part) => value * 256 + Number(part), 0);
  const broadcast = (ip(ipv4.address) | ~ip(ipv4.netmask)) >>> 0;
  const literal = ipv6.address.split("%", 1)[0];
  process.stdout.write(
    JSON.stringify({
      ipv4: ipv4.address,
      broadcast: [24, 16, 8, 0]
        .map((shift) => (broadcast >>> shift) & 255)
        .join("."),
      ipv6: literal,
      index: ipv6.scopeid,
      scoped: `${literal}%${ipv6.scopeid}`,
      duplicateLimitedBroadcast:
        process.env.SWB_UDP_DUPLICATE_LIMITED_BROADCAST === "1",
    }),
  );
  process.exitCode = 0;
  break;
}
if (process.exitCode === undefined)
  throw new Error("Expected an isolated interface with IPv4 and scoped IPv6");
