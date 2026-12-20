import { X509Certificate } from "node:crypto";

export function serviceCa(
  der: string | undefined,
  tls: boolean,
  error: string,
) {
  if (der === undefined) return;
  if (tls && der.length <= 44 * 1024) {
    try {
      const certificate = new X509Certificate(Buffer.from(der, "base64"));
      if (
        certificate.ca &&
        certificate.raw.length <= 32 * 1024 &&
        certificate.raw.toString("base64") === der
      )
        return certificate.toString();
    } catch {
      // Do not expose the certificate or native parser diagnostics.
    }
  }
  throw new Error(error);
}
