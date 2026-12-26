import { useEffect, useMemo, useRef, useState } from "react";
import type { SelectedFileResource } from "@/lib/tauri";
import type { LanTransferSource } from "@/lib/generated/bindings";
import type { HostContextValue } from "@/providers/host-context";
import { decodeBytes } from "./stream-model";

export type TransferSource = SelectedFileResource | LanTransferSource;

// 只读调用方限定的样本。undefined 表示尚无结果，null 表示不能核对。
export function useTransferSample(
  source: File | TransferSource | undefined,
  offset: bigint | undefined,
  maxBytes: bigint | undefined,
  readSource: HostContextValue["readFile"] | undefined,
  readLanSample?: NonNullable<
    HostContextValue["lanFileTransfer"]
  >["readSample"],
) {
  const request = useMemo(
    () => ({ source, offset, maxBytes, readSource, readLanSample }),
    [source, offset, maxBytes, readSource, readLanSample],
  );
  const [sample, setSample] = useState<{
    request: typeof request;
    bytes: Uint8Array | null;
  }>();
  const pending = useRef(Promise.resolve());
  useEffect(() => {
    const { source, offset, maxBytes, readSource, readLanSample } = request;
    if (!source || offset === undefined || !maxBytes) return;
    let current = true;
    const read = async () => {
      if (!current) return;
      let sampleBytes: Uint8Array | null = null;
      try {
        if (source instanceof File) {
          const start = Number(offset);
          const bytes = await source
            .slice(start, start + Number(maxBytes))
            .arrayBuffer();
          if (bytes.byteLength === Number(maxBytes))
            sampleBytes = new Uint8Array(bytes);
        } else if ("ticket" in source) {
          const encoded = await readLanSample?.(
            source.ticket,
            String(offset),
            String(maxBytes),
          );
          if (encoded?.length === 4 * Math.ceil(Number(maxBytes) / 3)) {
            const bytes = decodeBytes(encoded);
            if (bytes.length === Number(maxBytes)) sampleBytes = bytes;
          }
        } else if (readSource) {
          const reference = source.reference;
          const page = await readSource({
            fileRef: reference,
            offset: String(offset),
            maxBytes: String(maxBytes),
          });
          const nextOffset = String(offset + maxBytes);
          if (
            page.fileRef.hostId === reference.hostId &&
            page.fileRef.kind === reference.kind &&
            page.fileRef.id === reference.id &&
            page.fileRef.revision === reference.revision &&
            page.offset === String(offset) &&
            page.nextOffset === nextOffset &&
            page.totalBytes === source.length &&
            page.atEnd === (nextOffset === source.length) &&
            page.bytesBase64.length === 4 * Math.ceil(Number(maxBytes) / 3)
          ) {
            const bytes = decodeBytes(page.bytesBase64);
            if (bytes.length === Number(maxBytes)) sampleBytes = bytes;
          }
        }
      } catch {
        // 样本读取失败时保留已选范围，发送仍由 Host 核对授权。
      }
      if (current) setSample({ request, bytes: sampleBytes });
    };
    // Host 读请求串行。浏览器直接读选区，不等过期的本地样本。
    if (source instanceof File) void read();
    else pending.current = pending.current.then(read);
    return () => {
      current = false;
    };
  }, [request]);
  return sample?.request === request ? sample.bytes : undefined;
}
