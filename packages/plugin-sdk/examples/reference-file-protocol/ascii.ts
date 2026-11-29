import { setTimeout as sleep } from "node:timers/promises";
import type { AsciiLineEnding } from "@serial-workbench/contracts";
import type { XmodemChannel, XmodemSource } from "./xmodem.ts";

const readBytes = 4096;
const cr = 0x0d;
const lf = 0x0a;
const endings = {
  lf: Buffer.of(lf),
  cr: Buffer.of(cr),
  crlf: Buffer.of(cr, lf),
};

type Options = {
  lineEnding: AsciiLineEnding;
  bytesPerSecond: number;
  interLineMs: number;
  signal: AbortSignal;
  onProgress?: (bytes: number) => void;
};

type Receipt = {
  dataBytes: string;
  peerAcknowledged: false;
} & (
  | { outcome: "completed" }
  | { outcome: "failed"; errorCode: "ASCII_NON_ASCII"; sourceOffset: string }
);

class NonAsciiByte extends Error {
  readonly offset: number;

  constructor(offset: number) {
    super("The source contains a byte outside 7-bit ASCII");
    this.offset = offset;
  }
}

async function* inputChunks(source: XmodemSource, signal: AbortSignal) {
  let pendingCr = false;
  for (let offset = 0; offset < source.size;) {
    signal.throwIfAborted();
    const length = Math.min(readBytes, source.size - offset);
    const bytes = await source.read(offset, length, signal);
    signal.throwIfAborted();
    if (bytes.length !== length)
      throw new Error("Incomplete ASCII source read");
    const data: Uint8Array = pendingCr
      ? Buffer.concat([endings.cr, bytes])
      : bytes;
    const start = offset - Number(pendingCr);
    pendingCr = data[data.length - 1] === cr;
    yield { bytes: data.subarray(0, data.length - Number(pendingCr)), start };
    offset += length;
  }
  if (pendingCr) yield { bytes: endings.cr, start: source.size - 1 };
}

async function* outputBlocks(source: XmodemSource, options: Options) {
  const limit = Math.max(
    1,
    Math.min(256, Math.floor(options.bytesPerSecond / 20)),
  );
  // A CRLF pair is written together even when it reaches the block boundary.
  const output = Buffer.alloc(limit + 1);
  let used = 0;
  for await (const { bytes, start } of inputChunks(source, options.signal)) {
    for (let index = 0; index < bytes.length; index++) {
      const byte = bytes[index]!;
      if (byte > 0x7f) throw new NonAsciiByte(start + index);
      const lineEnd = byte === cr || byte === lf;
      if (lineEnd) {
        const width = byte === cr && bytes[index + 1] === lf ? 2 : 1;
        const ending =
          options.lineEnding === "preserve"
            ? bytes.subarray(index, index + width)
            : endings[options.lineEnding];
        output.set(ending, used);
        used += ending.length;
        index += width - 1;
      } else {
        output[used++] = byte;
      }
      if (used >= limit || (lineEnd && options.interLineMs > 0)) {
        yield { bytes: output.subarray(0, used), lineEnd };
        used = 0;
      }
    }
  }
  if (used) yield { bytes: output.subarray(0, used), lineEnd: false };
}

export async function sendAscii(
  channel: Pick<XmodemChannel, "write">,
  source: XmodemSource,
  options: Options,
  wait = (ms: number, signal: AbortSignal) => sleep(ms, undefined, { signal }),
): Promise<Receipt> {
  const { signal } = options;
  let dataBytes = 0;
  let nextWriteDelay = 0;
  try {
    for await (const { bytes, lineEnd } of outputBlocks(source, options)) {
      if (nextWriteDelay > 0) await wait(nextWriteDelay, signal);
      signal.throwIfAborted();
      await channel.write(bytes, signal);
      dataBytes += bytes.length;
      options.onProgress?.(dataBytes);
      nextWriteDelay =
        Math.ceil((bytes.length * 1_000) / options.bytesPerSecond) +
        (lineEnd ? options.interLineMs : 0);
    }
  } catch (error) {
    signal.throwIfAborted();
    if (!(error instanceof NonAsciiByte)) throw error;
    return {
      outcome: "failed",
      errorCode: "ASCII_NON_ASCII",
      sourceOffset: String(error.offset),
      dataBytes: String(dataBytes),
      peerAcknowledged: false,
    };
  }
  return {
    outcome: "completed",
    dataBytes: String(dataBytes),
    peerAcknowledged: false,
  };
}
