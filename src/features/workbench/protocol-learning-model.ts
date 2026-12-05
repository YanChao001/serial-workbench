import {
  ContractValidationError,
  type ActionSpec,
  type RawEvent,
  type StreamItem,
  type Target,
} from "@serial-workbench/contracts";
import { formatHex, parseHex } from "@serial-workbench/host-client";
import { bytesToBase64 } from "@/lib/base64";
import { readVerifiedFile } from "@/lib/host-reader";
import { isRecord } from "@/lib/settings-model";
import { parseU64 } from "@/lib/u64";
import type { HostContextValue } from "@/providers/host-context";
import { compileProtocolFields } from "../../../packages/plugin-sdk/examples/reference-framing/protocol-fields";
import {
  builtinProtocolLearningAction,
  marketProtocolLearningAction,
  protocolLearningAction,
} from "../../../packages/plugin-sdk/examples/reference-protocol-learning/action-id";
import type { ProtocolCandidate } from "../../../packages/plugin-sdk/examples/reference-protocol-learning/infer-protocol";
import { fieldChartSelection, retainedSource } from "./field-chart-model";
import type { FramingInspection } from "./framing-anomalies-model";
import type { FramingFrame } from "./framing-model";
import { retainedChartSelection } from "./stream-chart-selection";

export type ProtocolLearningAccess = Pick<
  HostContextValue,
  "invoke" | "readFile" | "waitForOperation"
> & { actionId: string; target: Target };

export type ReplayProtocolLearningAccess = ProtocolLearningAccess &
  Pick<HostContextValue, "checkAction" | "watchActions">;

export function protocolLearningActionFor(catalog: readonly ActionSpec[]) {
  return [
    marketProtocolLearningAction,
    builtinProtocolLearningAction,
    protocolLearningAction,
  ].find((id) =>
    catalog.some(
      (spec) => spec.actionId === id && spec.targetKinds.includes("session"),
    ),
  );
}

function invalid(): never {
  throw new ContractValidationError("Invalid protocol learning result");
}

function integer(value: unknown, minimum: number, maximum: number) {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < minimum ||
    value > maximum
  )
    invalid();
  return value;
}

const kinds = [
  "constant",
  "length",
  "enum",
  "counter",
  "text",
  "checksum",
] as const;
const algorithms = ["sum", "xor", "modbus", "ccitt", "crc32"] as const;

function parseCandidate(
  value: unknown,
  sampleBytes: ReadonlyMap<number, Uint8Array>,
): ProtocolCandidate {
  if (!isRecord(value)) invalid();
  const { anchor } = value;
  const kind = kinds.find((option) => option === value.kind);
  if (
    !kind ||
    (anchor !== "start" && anchor !== "end") ||
    !Array.isArray(value.evidence) ||
    value.evidence.length !== sampleBytes.size
  )
    invalid();
  const offset = integer(value.offset, 0, 31);
  const width = integer(value.width, 1, 32);
  const sampleNumbers = [...sampleBytes.keys()];
  const evidence = value.evidence.map((raw: unknown, index: number) => {
    const sample = sampleNumbers[index]!;
    const bytes = sampleBytes.get(sample)!;
    const start = anchor === "start" ? offset : bytes.length - offset - width;
    const end = start + width;
    if (
      !isRecord(raw) ||
      raw.sample !== sample ||
      raw.start !== start ||
      raw.end !== end ||
      start < 0 ||
      end > bytes.length ||
      typeof raw.hex !== "string" ||
      raw.hex !==
        formatHex(bytes.subarray(start, end)).replaceAll(" ", "").toLowerCase()
    )
      invalid();
    return { sample, start, end, hex: raw.hex };
  });
  const common: Pick<
    ProtocolCandidate,
    "anchor" | "offset" | "width" | "evidence"
  > = { anchor, offset, width, evidence };
  if (kind === "length" || kind === "checksum") {
    const { order } = value;
    if (order !== "big" && order !== "little") invalid();
    if (kind === "length")
      return {
        ...common,
        kind,
        order,
        adjustment: integer(value.adjustment, 0, 4096),
      };
    const algorithm = algorithms.find((option) => option === value.algorithm);
    if (!algorithm) invalid();
    const coverageStart = integer(value.coverageStart, 0, 32);
    if (evidence.some(({ start }) => start <= coverageStart)) invalid();
    return { ...common, kind, order, algorithm, coverageStart };
  }
  if (kind === "enum") {
    if (
      !Array.isArray(value.values) ||
      value.values.length < 2 ||
      value.values.length > 8
    )
      invalid();
    return {
      ...common,
      kind,
      values: value.values.map((entry: unknown) => integer(entry, 0, 255)),
    };
  }
  return { ...common, kind };
}

export function parseProtocolLearningReport(
  input: unknown,
  samples: readonly Uint8Array[],
) {
  const sampleBytes = new Map<number, Uint8Array>();
  const seen = new Set<string>();
  for (const [index, bytes] of samples.entries()) {
    const key = bytesToBase64(bytes);
    if (seen.has(key)) continue;
    seen.add(key);
    sampleBytes.set(index + 1, bytes);
  }
  const duplicateSamples = samples.length - sampleBytes.size;
  const insufficient = sampleBytes.size < 3;
  if (
    !isRecord(input) ||
    input.status !== (insufficient ? "insufficient" : "analyzed") ||
    input.distinctSamples !== sampleBytes.size ||
    input.duplicateSamples !== duplicateSamples ||
    !Array.isArray(input.candidates) ||
    !Array.isArray(input.samples) ||
    !Array.isArray(input.drafts) ||
    input.candidates.length > (insufficient ? 0 : 265) ||
    input.samples.length !== sampleBytes.size
  )
    invalid();
  const sizes = new Map<number, number[]>();
  let position = 0;
  for (const [index, bytes] of sampleBytes) {
    const raw: unknown = input.samples[position++];
    if (
      !isRecord(raw) ||
      raw.index !== index ||
      raw.byteLength !== bytes.length
    )
      invalid();
    const group = sizes.get(bytes.length) ?? [];
    group.push(index);
    sizes.set(bytes.length, group);
  }
  if (input.drafts.length !== (insufficient ? 0 : sizes.size)) invalid();
  const drafts = input.drafts.map((raw: unknown) => {
    if (
      !isRecord(raw) ||
      !Array.isArray(raw.samples) ||
      !isRecord(raw.definition)
    )
      invalid();
    const indices: readonly unknown[] = raw.samples;
    const byteLength = compileProtocolFields(raw.definition).byteLength;
    const group = sizes.get(byteLength);
    if (
      !group ||
      group.length !== indices.length ||
      !group.every((index, position) => index === indices[position])
    )
      invalid();
    sizes.delete(byteLength);
    return { byteLength, text: JSON.stringify(raw.definition, null, 2) };
  });
  const candidates = input.candidates.map((candidate: unknown) =>
    parseCandidate(candidate, sampleBytes),
  );
  return {
    insufficient,
    duplicateSamples,
    distinctSamples: sampleBytes.size,
    candidates,
    drafts,
  };
}

export type ProtocolLearningReport = ReturnType<
  typeof parseProtocolLearningReport
>;

export async function runProtocolLearning(
  access: ProtocolLearningAccess,
  samples: readonly Uint8Array[],
  signal: AbortSignal,
) {
  const { actionId, target } = access;
  const operation = await access.invoke(
    {
      actionId,
      target,
      params: { samples: samples.map(bytesToBase64) },
      executionMode: "independent",
    },
    signal,
  );
  const completed = await access.waitForOperation(operation, signal);
  const reference =
    completed.result?.kind === "reference" && completed.result.value.resultRef;
  if (
    !reference ||
    completed.actionId !== actionId ||
    completed.operationId !== operation.operationId ||
    completed.executionHostId !== target.hostId ||
    completed.target.hostId !== target.hostId ||
    completed.target.kind !== target.kind ||
    completed.target.id !== target.id ||
    completed.target.sessionId !== target.sessionId ||
    completed.target.sessionEpoch !== target.sessionEpoch ||
    reference.hostId !== target.hostId ||
    reference.kind !== "plugin_result" ||
    reference.id !== operation.operationId
  )
    invalid();
  const bytes = await readVerifiedFile(reference, access.readFile, signal);
  signal.throwIfAborted();
  const payload: unknown = JSON.parse(
    new TextDecoder("utf-8", { fatal: true }).decode(bytes),
  );
  return parseProtocolLearningReport(payload, samples);
}

export function learningSources(
  target: FramingInspection["target"],
  items: readonly StreamItem[],
) {
  const events = new Map<bigint, RawEvent>();
  for (const item of items) {
    if (item.kind !== "source") continue;
    const { event } = item;
    const sequence = parseU64(event.eventSeq);
    if (
      sequence !== undefined &&
      event.hostId === target.hostId &&
      event.sessionId === target.sessionId &&
      event.sessionEpoch === target.sessionEpoch
    )
      events.set(sequence, event);
  }

  return (
    frame: FramingFrame,
    span?: { start: number; end: number; hex: string },
  ) => {
    const bytes = parseHex(frame.hex);
    const entry = { frame, source: retainedSource(frame, bytes, events) };
    const reading = span
      ? { bytes: { start: span.start, end: span.end }, rawHex: span.hex }
      : { bytes: { start: 0, end: bytes.length }, rawHex: frame.hex };
    const source = fieldChartSelection(entry, reading);
    if (
      !source ||
      retainedChartSelection(items, source.range)?.hex !== source.hex
    )
      return;
    return { bytes, source };
  };
}
