import { createHash } from "node:crypto";
import { crc32 } from "node:zlib";
import type { TransferDigestAlgorithm } from "@serial-workbench/contracts";
import type { XmodemSource } from "./xmodem.ts";

const blockBytes = 4096;

export async function digestReadback(
  source: XmodemSource,
  algorithm: TransferDigestAlgorithm,
  signal: AbortSignal,
  onProgress?: (bytes: number) => void,
) {
  const hash = algorithm === "crc32" ? undefined : createHash(algorithm);
  let crc = 0;
  for (let offset = 0; offset < source.size;) {
    signal.throwIfAborted();
    const length = Math.min(source.size - offset, blockBytes);
    const bytes = await source.read(offset, length, signal);
    signal.throwIfAborted();
    if (bytes.length !== length)
      throw new Error("Incomplete readback digest read");
    if (hash) hash.update(bytes);
    else crc = crc32(bytes, crc);
    offset += length;
    onProgress?.(offset);
  }
  return {
    digest: hash ? hash.digest("hex") : crc.toString(16).padStart(8, "0"),
    bytes: String(source.size),
  };
}
