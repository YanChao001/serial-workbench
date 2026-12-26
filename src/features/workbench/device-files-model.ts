import {
  ContractValidationError,
  type Operation,
  type OperationSummary,
  type Target,
} from "@serial-workbench/contracts";
import { base64ToBytes, bytesToBase64 } from "@/lib/base64";
import { sameTarget } from "@/lib/host-target";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";

export const deviceFilesList = "swb.reference.device-files.micropython.list";
export const deviceFilesRead = "swb.reference.device-files.micropython.read";
export const deviceFilesCreate =
  "swb.reference.device-files.micropython.create";
export const deviceFilesDelete =
  "swb.reference.device-files.micropython.delete";
export const deviceFileActions = {
  directory: deviceFilesList,
  read: deviceFilesRead,
  create: deviceFilesCreate,
  delete: deviceFilesDelete,
};

const fileActionIds = new Set(Object.values(deviceFileActions));
export function isDeviceFileAction(actionId: string) {
  return fileActionIds.has(actionId);
}

export function deviceFileActivity(
  id: string | undefined,
  target: Target | undefined,
  summaries: readonly OperationSummary[],
  operations: readonly Operation[],
) {
  if (!id || target?.kind !== "session") return;
  const summary = summaries.find((item) => item.operationId === id);
  const detail = operations.find((item) => item.operationId === id);
  const record =
    summary && detail
      ? (parseU64(detail.revision) ?? 0n) > (parseU64(summary.revision) ?? 0n)
        ? detail
        : summary
      : (summary ?? detail);
  if (
    record &&
    record.executionHostId === target.hostId &&
    sameTarget(record.target, target) &&
    isDeviceFileAction(record.actionId)
  )
    return record;
}

export const directoryPageLimit = 64;
export const deviceReadLimit = 4096;
export const deviceCreateLimit = 4096;
export const maximumDevicePosition = 0x7fffffff;

export type DeviceFilesRequest =
  | { kind: "directory"; path: string; ordinal: number; limit: number }
  | { kind: "read"; path: string; offset: number; length: number }
  | { kind: "create"; path: string; length: number }
  | {
      kind: "delete";
      path: string;
      confirmedPath: string;
      soleWriterConfirmed: true;
    };

export type DeviceFilesMode = Exclude<DeviceFilesRequest["kind"], "delete">;

type DirectoryEntry = {
  name: string;
  kind: "directory" | "file" | "other";
  size?: string;
};

export type DeviceFilesReport =
  | {
      kind: "directory";
      path: string;
      entries: readonly DirectoryEntry[];
      nextOrdinal?: number;
    }
  | {
      kind: "read";
      path: string;
      offset: number;
      bytes: Uint8Array<ArrayBuffer>;
      hasMore: boolean;
    }
  | ({
      kind: "create";
    } & (
      | { status: "created"; bytes: number }
      | { status: "conflict" | "unsupported" | "unverified" }
    ))
  | {
      kind: "delete";
      path: string;
      status:
        | "deleted"
        | "missing"
        | "not_file"
        | "invalid_path"
        | "unsupported"
        | "unverified";
    }
  | {
      kind: "failed";
      path: string;
      consoleRestored: boolean;
      commandStatus: "accepted" | "unconfirmed" | "not_sent";
      errorCode: string;
    };

const utf8 = new TextEncoder();
const reader = new TextDecoder("utf-8", { fatal: true });

function safeCharacters(value: string) {
  return ![...value].some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127 || character === "\\";
  });
}

export function validDevicePath(path: string) {
  const bytes = utf8.encode(path);
  return (
    path.startsWith("/") &&
    bytes.length <= 512 &&
    reader.decode(bytes) === path &&
    safeCharacters(path) &&
    (path === "/" ||
      path
        .slice(1)
        .split("/")
        .every((part) => part && part !== "." && part !== ".."))
  );
}

export function devicePosition(input: string) {
  if (!/^(0|[1-9][0-9]{0,9})$/u.test(input)) return undefined;
  const value = Number(input);
  return value <= maximumDevicePosition ? value : undefined;
}

function invalidReport(): never {
  throw new ContractValidationError("Invalid device file report");
}

function parseEntry(entry: unknown): DirectoryEntry {
  if (
    !isRecord(entry) ||
    typeof entry.name !== "string" ||
    !entry.name ||
    entry.name === "." ||
    entry.name === ".." ||
    entry.name.includes("/") ||
    utf8.encode(entry.name).length > 255 ||
    !safeCharacters(entry.name) ||
    (entry.kind !== "directory" &&
      entry.kind !== "file" &&
      entry.kind !== "other") ||
    (entry.size !== undefined &&
      (entry.kind !== "file" ||
        typeof entry.size !== "string" ||
        parseU64(entry.size) === undefined))
  )
    invalidReport();
  return {
    name: entry.name,
    kind: entry.kind,
    size: typeof entry.size === "string" ? entry.size : undefined,
  };
}

export function parseDeviceFilesReport(
  value: unknown,
  request: DeviceFilesRequest,
): DeviceFilesReport {
  if (!isRecord(value)) invalidReport();
  if (value.outcome === "failed") {
    if (
      (value.console !== "restored" && value.console !== "unconfirmed") ||
      (value.commandStatus !== "accepted" &&
        value.commandStatus !== "unconfirmed" &&
        value.commandStatus !== "not_sent") ||
      (value.errorCode !== "MICROPYTHON_REPL_TIMEOUT" &&
        value.errorCode !== "MICROPYTHON_REPL_INVALID" &&
        value.errorCode !== "MICROPYTHON_REPL_LIMIT" &&
        value.errorCode !== "MICROPYTHON_FILE_ERROR")
    )
      invalidReport();
    return {
      kind: "failed",
      path: request.path,
      consoleRestored: value.console === "restored",
      commandStatus: value.commandStatus,
      errorCode: value.errorCode,
    };
  }
  if (
    value.outcome !== "completed" ||
    value.console !== "restored" ||
    value.path !== request.path
  )
    invalidReport();
  if (request.kind === "directory") {
    if (
      !Array.isArray(value.entries) ||
      value.entries.length > request.limit ||
      (value.nextOrdinal !== undefined &&
        (value.entries.length !== request.limit ||
          value.nextOrdinal !== request.ordinal + request.limit))
    )
      invalidReport();
    return {
      kind: "directory",
      path: request.path,
      entries: value.entries.map(parseEntry),
      nextOrdinal:
        value.nextOrdinal === undefined
          ? undefined
          : request.ordinal + request.limit,
    };
  }
  if (request.kind === "create") {
    if (value.status === "created" && value.bytes === request.length)
      return { kind: "create", status: value.status, bytes: request.length };
    if (
      value.bytes === undefined &&
      (value.status === "conflict" ||
        value.status === "unsupported" ||
        value.status === "unverified")
    )
      return { kind: "create", status: value.status };
    return invalidReport();
  }
  if (request.kind === "delete") {
    const { status } = value;
    if (
      status !== "deleted" &&
      status !== "missing" &&
      status !== "not_file" &&
      status !== "invalid_path" &&
      status !== "unsupported" &&
      status !== "unverified"
    )
      return invalidReport();
    return { kind: "delete", path: request.path, status };
  }
  if (
    value.offset !== request.offset ||
    typeof value.bytesBase64 !== "string" ||
    value.bytesBase64.length > 4 * Math.ceil(request.length / 3) ||
    typeof value.hasMore !== "boolean"
  )
    invalidReport();
  const bytes = base64ToBytes(value.bytesBase64);
  if (
    bytesToBase64(bytes) !== value.bytesBase64 ||
    bytes.length > request.length ||
    (value.hasMore && bytes.length !== request.length)
  )
    invalidReport();
  return {
    kind: "read",
    path: request.path,
    offset: request.offset,
    bytes,
    hasMore: value.hasMore,
  };
}
