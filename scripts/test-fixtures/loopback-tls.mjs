import { createPrivateKey, X509Certificate } from "node:crypto";
import certificates from "./device-websocket-certificates.json" with { type: "json" };
export const loopbackCaDer = new X509Certificate(certificates.ca).raw.toString(
  "base64",
);
export function loopbackTls() {
  // The public test seed matches both fixture leaves and is never used outside loopback.
  const key = createPrivateKey({
    key: Buffer.concat([
      Buffer.from("302e020100300506032b657004220420", "hex"),
      Buffer.alloc(32, 0x37),
    ]),
    format: "der",
    type: "pkcs8",
  }).export({ format: "pem", type: "pkcs8" });
  return { key, cert: certificates.current };
}
