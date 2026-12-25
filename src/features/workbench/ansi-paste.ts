import {
  TX_MAX_BYTES,
  type Operation,
  type PasteTransferParams,
  type SerialConfiguration,
  type TextEncoding,
} from "@serial-workbench/contracts";
import { bytesToBase64 } from "@/lib/base64";
import type { WriteWaitMode } from "@/lib/generated/bindings";
import { encodeText } from "@/lib/text-encoding";
import { sendWaitMs, serialHalfBitsPerByte } from "./send-wait";

const protocolEncoder = new TextEncoder();
const bracketStart = protocolEncoder.encode("\x1b[200~");
const bracketEndSequence = "\x1b[201~";
const bracketEnd = protocolEncoder.encode(bracketEndSequence);
const MAX_PASTE_CHUNK_BYTES = 256;
const MAX_PASTE_BYTES_PER_SECOND = 4096;
const PASTE_INTERVAL_MS = 20;

export const PASTE_INTERVALS = [
  "1",
  "5",
  "10",
  "20",
  "50",
  "100",
  "250",
  "500",
  "1000",
] as const;
export type PasteInterval = (typeof PASTE_INTERVALS)[number];
export type PastePacing = {
  characterMs?: PasteInterval;
  lineMs?: PasteInterval;
};

export type AnsiPasteTarget = {
  destination: string;
  start(bytes: Uint8Array, pacing?: PastePacing): Promise<Operation>;
  wait(
    operation: Operation,
    signal: AbortSignal,
    until: "terminal",
  ): Promise<Operation>;
  cancel(operation: Operation): Promise<void>;
};

// 仅统计归一化后的正文，避免把括号粘贴的 ESC 和多字节编码中的零字节当成控制输入。
const special = /[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu;

function describePaste(text: string) {
  const trailingCR = text.endsWith("\r");
  let returns = 0;
  let controls = 0;
  for (const [char] of text.matchAll(special)) {
    if (char === "\r") returns++;
    else controls++;
  }
  return {
    text,
    trailingCR,
    lines: trailingCR ? returns : returns + 1,
    controls,
  };
}

export function visiblePaste(text: string) {
  return text.replaceAll("\\", "\\\\").replace(special, (char) => {
    if (char === "\r") return "\\r\n";
    if (char === "\t") return "\\t";
    const hex = char.charCodeAt(0).toString(16).toUpperCase();
    return hex.length > 2
      ? "\\u" + hex.padStart(4, "0")
      : "\\x" + hex.padStart(2, "0");
  });
}

export type PasteEncoding =
  | { bytes: Uint8Array; review: ReturnType<typeof describePaste> }
  | { error: "encoding" | "overflow" | "bracket" };

export function encodeAnsiPaste(
  text: string,
  encoding: TextEncoding,
  bracketed: boolean,
): PasteEncoding {
  // CRLF normalization can at most halve the input. Bound conversion work as well.
  if (text.length > TX_MAX_BYTES * 2) return { error: "overflow" };
  if (
    bracketed &&
    (text.includes(bracketEndSequence) || text.includes("\u009b201~"))
  )
    return { error: "bracket" };
  const normalized = text.replace(/\r?\n/g, "\r");
  let body: Uint8Array;
  try {
    body = encodeText(normalized, encoding);
  } catch {
    return { error: "encoding" };
  }
  const length =
    body.length + (bracketed ? bracketStart.length + bracketEnd.length : 0);
  if (length > TX_MAX_BYTES) return { error: "overflow" };
  const review = describePaste(normalized);
  if (!bracketed) return { bytes: body, review };
  const bytes = new Uint8Array(length);
  bytes.set(bracketStart);
  bytes.set(body, bracketStart.length);
  bytes.set(bracketEnd, bracketStart.length + body.length);
  return { bytes, review };
}

export function ansiPasteParams(
  bytes: Uint8Array,
  configuration: SerialConfiguration,
  writeWait: WriteWaitMode,
  { characterMs, lineMs }: PastePacing = {},
): PasteTransferParams {
  const lineBytesPerSecond = Math.floor(
    (Number(configuration.baudRate) * 2) / serialHalfBitsPerByte(configuration),
  );
  const bytesPerSecond = Math.max(
    1,
    Math.min(lineBytesPerSecond, MAX_PASTE_BYTES_PER_SECOND),
  );
  const automaticChunk = Math.min(
    MAX_PASTE_CHUNK_BYTES,
    Math.max(1, Math.floor(bytesPerSecond / 10)),
    bytes.length,
  );
  // Line boundaries can fall between full chunks. Leave room for a UTF-8 scalar.
  const chunkBytes = characterMs ? 4 : Math.max(lineMs ? 4 : 1, automaticChunk);
  return {
    bytesBase64: bytesToBase64(bytes),
    chunkBytes: String(chunkBytes),
    bytesPerSecond: String(bytesPerSecond),
    ...(characterMs && { utf8Characters: true }),
    ...(lineMs && { interLineMs: lineMs }),
    interChunkMs: characterMs ?? String(PASTE_INTERVAL_MS),
    writeWaitMs: sendWaitMs(configuration, chunkBytes, writeWait),
  };
}
