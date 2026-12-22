import { sha256Hex } from "./sha256";

// 路径由构建清单或前端依赖入口提供。保持子路径部署，按原始字节核对和导出。
export async function readLicenseDocument(
  path: string,
  signal: AbortSignal,
  expected: string,
) {
  const response = await fetch("./" + path, {
    signal,
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
  });
  if (!response.ok) throw new Error();
  const bytes = new Uint8Array(await response.arrayBuffer());
  const content = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(bytes);
  if (!content.trim()) throw new Error();
  const digest = await sha256Hex(bytes).catch(() => null);
  const verification = !digest
    ? "unchecked"
    : digest === expected
      ? "verified"
      : "changed";
  return { content, digest, verification } as const;
}
