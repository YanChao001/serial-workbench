export const httpPushPackage = "swb.market.http-push";
export const httpPushAction = httpPushPackage + ".post";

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
