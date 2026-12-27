import { expect, it } from "vitest";
import { lanAddressIssue, readLanInvitation } from "./lan-pairing";

it("checks the entire invitation before accepting the peer", () => {
  const peer = { hostId: "host", fingerprint: "a".repeat(64) };
  const input = JSON.stringify(peer).padEnd(768);
  expect(readLanInvitation(input)?.peer).toEqual(peer);
  expect(readLanInvitation(input + " ")).toBeUndefined();
  expect(readLanInvitation(input + "!")).toBeUndefined();
  expect(
    readLanInvitation(JSON.stringify({ ...peer, address: "127.0.0.1:80\n22" }))
      ?.address,
  ).toBe("127.0.0.1:80 22");
});

it.each([
  "127.0.0.1:8022",
  "[::1]:8022",
  "[fd00::1]:8022",
  "[fe80::1%12]:8022",
  "[febf::2%12]:8022",
  "[::ffff:192.168.1.2]:65535",
])("allows numeric LAN endpoints %s", (address) => {
  expect(lanAddressIssue(address, "connect")).toBeUndefined();
  expect(lanAddressIssue(address, "listen")).toBeUndefined();
});

it.each(["0.0.0.0:80", "[::]:0", "127.0.0.1:0", "[0:0:0:0:0:0:0:0]:80"])(
  "keeps %s local to the listener",
  (address) => {
    expect(lanAddressIssue(address, "connect")).toBe(
      "lanConnection.unreachableAddress",
    );
    expect(lanAddressIssue(address, "listen")).toBeUndefined();
  },
);

it.each(["[fe80::1]:8022", "[fe80::1%0]:8022", "[febf::2]:8022"])(
  "requires a numeric scope for %s",
  (address) => {
    expect(lanAddressIssue(address, "listen")).toBe("lanAccess.scopeRequired");
    expect(lanAddressIssue(address, "connect")).toBe("lanAccess.scopeRequired");
  },
);

it.each([
  "localhost:80",
  "127.0.0.1:80 22",
  "[fe80::1%4294967296]:8022",
  "[fe80::1%]:80",
  "[1.2.3.4]:80",
  "1.2.3.4:65536",
  "::1:80",
  "300.0.0.1:4",
  "[fe80:::1]:80",
])("rejects incomplete or malformed %s", (address) => {
  expect(lanAddressIssue(address, "connect")).toBe("lanAccess.invalidAddress");
  expect(lanAddressIssue(address, "listen")).toBe("lanAccess.invalidAddress");
});
