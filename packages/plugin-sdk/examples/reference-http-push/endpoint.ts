export const httpPushPackage = "swb.market.http-push";
export const httpPushAction = httpPushPackage + ".post";
export const httpPreviewAction = httpPushPackage + ".preview";
export const maxEvents = 16;
export const maxBytes = 65_536;

export type PushBatch = {
  endEventSeq: string;
  sha256: string;
  byteCount: number;
};

export function validBatch(value: unknown, start: string): value is PushBatch {
  if (
    !value ||
    typeof value !== "object" ||
    !("endEventSeq" in value) ||
    !("sha256" in value) ||
    !("byteCount" in value)
  )
    return false;
  const { endEventSeq, sha256, byteCount } = value;
  if (
    typeof endEventSeq !== "string" ||
    !/^[1-9][0-9]{0,19}$/.test(endEventSeq) ||
    typeof sha256 !== "string" ||
    !/^[0-9a-f]{64}$/.test(sha256) ||
    typeof byteCount !== "number" ||
    !Number.isInteger(byteCount) ||
    byteCount < 1 ||
    byteCount > maxBytes
  )
    return false;
  const end = BigInt(endEventSeq);
  const count = end - BigInt(start);
  return (
    end <= 18446744073709551615n && count > 0n && count <= BigInt(maxEvents)
  );
}

export function validEndpoint(url: unknown): url is string {
  if (
    typeof url !== "string" ||
    !url ||
    url.length > 2048 ||
    /[\s?#\\]/u.test(url)
  )
    return false;
  try {
    const parsed = new URL(url);
    return (
      !parsed.username &&
      !parsed.password &&
      parsed.href === url &&
      (parsed.protocol === "https:" ||
        (parsed.protocol === "http:" &&
          ["127.0.0.1", "[::1]"].includes(parsed.hostname)))
    );
  } catch {
    return false;
  }
}
