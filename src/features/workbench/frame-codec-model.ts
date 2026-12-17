import { ContractValidationError } from "@serial-workbench/contracts";
import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import type { HostConnection } from "@/lib/host-client";
import { isRecord } from "@/lib/settings-model";
import { readAnalysisReport } from "../plugins/analysis-report";
import { queryNode } from "../plugins/node-management";

import type { FrameCodecSpec } from "./framing-action";
export type Direction = "encode" | "decode";
export type CodecAccess = {
  codec: FrameCodecSpec;
  connection: HostConnection;
  host: Parameters<typeof readAnalysisReport>[0];
  readSource: () => Uint8Array | undefined;
};

export function codecOutput(value: unknown) {
  if (isRecord(value)) {
    if (
      value.status === "scriptError" ||
      value.status === "timeout" ||
      value.status === "invalid"
    )
      return value.status;
    if (
      value.status === "ok" &&
      typeof value.bytesBase64 === "string" &&
      value.bytesBase64.length <= 21848
    ) {
      const bytes = base64ToBytes(value.bytesBase64);
      if (bytes.length <= 16384 && bytesToBase64(bytes) === value.bytesBase64)
        return bytes;
    }
  }
  throw new ContractValidationError("Invalid frame codec response");
}

async function runtime(
  connection: HostConnection,
  packageId: string,
  signal: AbortSignal,
) {
  const result = await queryNode(
    connection,
    "node.packages.runtime",
    { id: packageId },
    signal,
  );
  signal.throwIfAborted();
  if (
    result.kind === "node_package_runtime" &&
    result.value.id === packageId &&
    result.value.phase === "active"
  )
    return result.value;
}

export async function convertFrame(
  { host, connection, readSource, codec: { packageId } }: CodecAccess,
  direction: Direction,
  signal: AbortSignal,
) {
  const active = await runtime(connection, packageId, signal);
  if (!active?.archiveSha256) return "unavailable" as const;
  const bytes = readSource();
  if (!bytes) return "expired" as const;
  const report = await readAnalysisReport(
    host,
    connection.hostTarget,
    active.archiveSha256,
    packageId + ".convert",
    { direction, bytesBase64: bytesToBase64(bytes) },
    signal,
    packageId,
  );
  const current = await runtime(connection, packageId, signal);
  if (
    current?.generation !== active.generation ||
    current.archiveSha256 !== active.archiveSha256
  )
    return "unavailable" as const;
  if (!readSource()) return "expired" as const;
  return codecOutput(report);
}
