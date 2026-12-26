import {
  ContractValidationError,
  type ObjectRef,
  type Target,
} from "@serial-workbench/contracts";
import type { MessageKey } from "@/i18n/zh-CN";
import { bytesToBase64 } from "@/lib/base64";
import { readVerifiedFile } from "@/lib/host-reader";
import { readPluginResult } from "./plugin-result";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import type {
  HostContextValue,
  HostInvocation,
} from "@/providers/host-context";
import { maxCaptureBytes } from "../../../packages/plugin-sdk/examples/reference-uart-waveform/capture";

export type WaveformActions = { inspect: string; decode: string };
export const waveformActions: readonly WaveformActions[] = [
  "builtin",
  "reference",
].map((origin) => ({
  inspect: `swb.${origin}.uart-waveform.inspect`,
  decode: `swb.${origin}.uart-waveform.decode`,
}));

export type WaveformAccess = Pick<
  HostContextValue,
  "pickFile" | "fileMetadata" | "readFile" | "waitForOperation" | "invoke"
>;
export type WaveformInput = {
  name: string;
  sha256: string;
  format: "vcd" | "csv";
  sourceRef: ObjectRef;
  captureBase64: string;
};
export class WaveformInputError extends Error {
  constructor(readonly key: MessageKey) {
    super(key);
  }
}

export async function pickWaveform(
  access: WaveformAccess,
  signal: AbortSignal,
) {
  const file = await access.pickFile("source", signal);
  signal.throwIfAborted();
  if (!file) return;
  const format = /\.(vcd|csv)$/i.exec(file.name)?.[1]?.toLowerCase();
  if (format !== "vcd" && format !== "csv")
    throw new WaveformInputError("workbench.uart.fileType");
  const size = parseU64(file.length);
  if (!size || size > BigInt(maxCaptureBytes))
    throw new WaveformInputError("workbench.uart.fileSize");
  const { bytes, sourceRef, sha256 } = await readWaveformSource(
    access,
    file,
    signal,
  );
  return {
    name: file.name,
    format,
    sourceRef,
    sha256,
    captureBase64: bytesToBase64(bytes),
  } satisfies WaveformInput;
}

export async function readWaveformSource(
  access: WaveformAccess,
  file: NonNullable<Awaited<ReturnType<WaveformAccess["pickFile"]>>>,
  signal: AbortSignal,
) {
  const metadata = await access.fileMetadata(file.reference, signal);
  const sourceRef = metadata.fileRef;
  if (
    metadata.purpose !== "read_file" ||
    metadata.length !== file.length ||
    sourceRef.kind !== "file" ||
    sourceRef.hostId !== file.reference.hostId ||
    sourceRef.id !== file.reference.id ||
    !sourceRef.revision ||
    (file.reference.revision && sourceRef.revision !== file.reference.revision)
  )
    throw new WaveformInputError("workbench.uart.fileChanged");
  try {
    const bytes = await readVerifiedFile(sourceRef, access.readFile, signal, {
      totalBytes: metadata.length,
      fingerprint: metadata.fingerprint,
    });
    signal.throwIfAborted();
    return { bytes, sourceRef, sha256: metadata.fingerprint };
  } catch (error) {
    if (error instanceof ContractValidationError)
      throw new WaveformInputError("workbench.uart.fileChanged");
    throw error;
  }
}

export async function callWaveform(
  access: WaveformAccess,
  host: Target,
  sourceRef: ObjectRef,
  actionId: string,
  params: HostInvocation["params"],
  signal: AbortSignal,
): Promise<unknown> {
  if (sourceRef.hostId !== host.hostId || sourceRef.kind !== "file")
    throw new ContractValidationError("UART input belongs to another Host");
  const target: Target = {
    hostId: sourceRef.hostId,
    id: sourceRef.id,
    kind: sourceRef.kind,
  };
  const operation = await access.invoke(
    {
      actionId,
      target,
      params: { ...params, sourceRef },
      executionMode: "independent",
    },
    signal,
  );
  return readPluginResult(access, operation, target, actionId, signal);
}

function invalid(): never {
  throw new ContractValidationError("Invalid UART waveform result");
}

export function isWaveformTick(value: unknown): value is string {
  return typeof value === "string" && /^-?\d{1,36}$/.test(value);
}

function tick(value: unknown) {
  if (!isWaveformTick(value)) invalid();
  return value;
}

export function waveformClock(value: unknown) {
  if (!isRecord(value) || !Array.isArray(value.channels)) invalid();
  const startTick = tick(value.startTick);
  const endTick = tick(value.endTick);
  const tickFs = tick(value.tickFs);
  const tickDivisor = tick(value.tickDivisor);
  const channels = value.channels.map((name: unknown) => {
    if (typeof name !== "string" || !name || name.length > 160) invalid();
    return name;
  });
  if (
    !channels.length ||
    channels.length > 64 ||
    new Set(channels).size !== channels.length ||
    BigInt(endTick) <= BigInt(startTick) ||
    BigInt(tickFs) <= 0n ||
    BigInt(tickDivisor) <= 0n
  )
    invalid();
  return { startTick, endTick, tickFs, tickDivisor, channels };
}

export type WaveformClock = ReturnType<typeof waveformClock>;
// 与离线解码器的时钟约束一致。时间戳 CSV 的刻度可以细于实际采样间隔。
export const maxCsvSampleRate = 1_000_000_000_000n;
export function maxWaveformBaud(clock: WaveformClock, sampleRate?: bigint) {
  const ticksPerSecond =
    (1_000_000_000_000_000n * BigInt(clock.tickDivisor)) / BigInt(clock.tickFs);
  return (
    (sampleRate !== undefined && sampleRate < ticksPerSecond
      ? sampleRate
      : ticksPerSecond) / 4n
  );
}

export const baudSyncAction = "swb.market.baud-sync.measure";
export function baudMeasurement(value: unknown, clock: WaveformClock) {
  if (!isRecord(value)) invalid();
  const { status, baud, frames } = value;
  if (status === "insufficient" || status === "ambiguous")
    return { status } as const;
  if (
    status !== "detected" ||
    typeof baud !== "string" ||
    !parseU64(baud) ||
    typeof frames !== "number" ||
    !Number.isSafeInteger(frames) ||
    frames < 2 ||
    frames > 40000
  )
    invalid();
  const startTick = tick(value.startTick),
    endTick = tick(value.endTick);
  if (
    BigInt(startTick) < BigInt(clock.startTick) ||
    BigInt(endTick) > BigInt(clock.endTick) ||
    BigInt(startTick) >= BigInt(endTick)
  )
    invalid();
  return { status, baud, frames, startTick, endTick } as const;
}

const frameIssues = new Set(["unknown", "truncated", "framing", "parity"]);

function waveformEvent(value: unknown, clock: WaveformClock) {
  if (!isRecord(value)) invalid();
  const startTick = tick(value.startTick);
  const endTick = tick(value.endTick);
  if (
    BigInt(startTick) < BigInt(clock.startTick) ||
    BigInt(endTick) > BigInt(clock.endTick) ||
    BigInt(endTick) <= BigInt(startTick)
  )
    invalid();
  const range = { startTick, endTick };
  if (value.kind === "break") {
    const { startObserved, endObserved } = value;
    if (typeof startObserved !== "boolean" || typeof endObserved !== "boolean")
      invalid();
    return { kind: "break" as const, ...range, startObserved, endObserved };
  }
  if (value.kind === "glitch") return { kind: "glitch" as const, ...range };
  if (
    value.kind !== "frame" ||
    !Array.isArray(value.bits) ||
    !Array.isArray(value.errors)
  )
    invalid();
  if (
    value.bits.length < 7 ||
    value.bits.length > 12 ||
    value.errors.length > 4
  )
    invalid();
  const bits = value.bits.map((bit: unknown) => {
    if (
      !isRecord(bit) ||
      (bit.level !== "0" && bit.level !== "1" && bit.level !== "x")
    )
      invalid();
    return { tick: tick(bit.tick), level: bit.level };
  });
  const errors = value.errors.map((error: unknown) => {
    if (typeof error !== "string" || !frameIssues.has(error)) invalid();
    return error;
  });
  const byte = value.value;
  if (
    byte !== undefined &&
    (typeof byte !== "number" ||
      !Number.isInteger(byte) ||
      byte < 0 ||
      byte > 255)
  )
    invalid();
  return { kind: "frame" as const, ...range, bits, errors, byte };
}

export type WaveformEvent = ReturnType<typeof waveformEvent>;

function waveformLane(value: unknown, clock: WaveformClock) {
  if (value === undefined) return;
  if (
    !isRecord(value) ||
    !Array.isArray(value.events) ||
    value.events.length > 48
  )
    invalid();
  const events = value.events.map((event: unknown) =>
    waveformEvent(event, clock),
  );
  const nextTick =
    value.nextTick === undefined ? undefined : tick(value.nextTick);
  if (
    nextTick !== undefined &&
    (BigInt(nextTick) <= BigInt(events.at(-1)?.startTick ?? clock.startTick) ||
      BigInt(nextTick) >= BigInt(clock.endTick))
  )
    invalid();
  return { events, nextTick };
}

export type WaveformChannels = {
  rx?: string;
  tx?: string;
  rxAfter?: string;
  txAfter?: string;
};

export function waveformPage(
  value: unknown,
  expected: WaveformClock,
  requested: WaveformChannels,
) {
  if (!isRecord(value)) invalid();
  const clock = waveformClock(value.clock);
  if (JSON.stringify(clock) !== JSON.stringify(expected)) invalid();
  const rx = waveformLane(value.rx, clock);
  const tx = waveformLane(value.tx, clock);
  // nextTick 指向下一段的首个事件。通道错配或重复旧页时保留原段。
  if (
    (!rx && !tx) ||
    Boolean(rx) !== Boolean(requested.rx) ||
    Boolean(tx) !== Boolean(requested.tx) ||
    (requested.rxAfter !== undefined &&
      rx?.events[0]?.startTick !== requested.rxAfter) ||
    (requested.txAfter !== undefined &&
      tx?.events[0]?.startTick !== requested.txAfter)
  )
    invalid();
  return { rx, tx };
}

export type WaveformPage = ReturnType<typeof waveformPage>;
