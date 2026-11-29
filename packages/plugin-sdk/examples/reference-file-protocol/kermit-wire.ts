import type { XmodemChannel } from "./xmodem.ts";

const mark = 0x01;
const carriageReturn = 0x0d;
const space = 0x20;
export const controlQuote = 0x23;
export const eighthBitQuote = 0x26;
export const shortMaximum = 94;
const yes = 0x59;
const no = 0x4e;

export type KermitFailure =
  | "KERMIT_RETRY_LIMIT"
  | "KERMIT_PEER_STOPPED"
  | "KERMIT_NEGOTIATION"
  | "KERMIT_BAD_PACKET"
  | "KERMIT_FILE_NAME"
  | "KERMIT_DESTINATION_LIMIT"
  | "KERMIT_UNSUPPORTED_PACKET";

export class KermitError extends Error {
  readonly code: KermitFailure;

  constructor(code: KermitFailure) {
    super(code);
    this.code = code;
  }
}

export type KermitFormat = {
  maximum: number;
  waitMs: number;
  pad: number;
  padByte: number;
  end: number;
  control: number;
  eighth?: number;
};

export type KermitPacket = {
  seq: number;
  kind: string;
  data: Buffer;
};

const defaults: KermitFormat = {
  maximum: 80,
  waitMs: 5000,
  pad: 0,
  padByte: 0,
  end: carriageReturn,
  control: controlQuote,
};

function validPrefix(value: number) {
  return (value >= 0x21 && value <= 0x3e) || (value >= 0x60 && value <= 0x7e);
}

export function initFields(eighth: number = eighthBitQuote) {
  // Keep the capability byte explicit for peers that retain their defaults.
  return Buffer.of(
    shortMaximum + space,
    5 + space,
    space,
    0x40,
    carriageReturn + space,
    controlQuote,
    eighth,
    0x31,
    space,
    space,
  );
}

export function readInit(
  data: Buffer,
  role: "send" | "receive",
): { format: KermitFormat; answer: Buffer } {
  const number = (index: number, fallback: number) => {
    const value = data[index] ?? space;
    if (value < space || value > 0x7e)
      throw new KermitError("KERMIT_NEGOTIATION");
    return value === space ? fallback : value - space;
  };
  const maximum = number(0, defaults.maximum);
  const pad = number(2, defaults.pad);
  const padByte = pad ? (data[3] ?? 0x40) ^ 0x40 : defaults.padByte;
  const end = number(4, defaults.end);
  const control = data[5] === space ? controlQuote : (data[5] ?? controlQuote);
  if (
    maximum < 13 ||
    end === mark ||
    end > 0x1f ||
    (padByte > 0x1f && padByte !== 0x7f) ||
    !validPrefix(control)
  ) {
    throw new KermitError("KERMIT_NEGOTIATION");
  }
  const offer = data[6] ?? no;
  const preferred = offer === yes ? eighthBitQuote : offer;
  const eighth =
    validPrefix(preferred) &&
    preferred !== control &&
    preferred !== controlQuote &&
    (role === "receive" || preferred === eighthBitQuote)
      ? preferred
      : undefined;
  return {
    format: {
      maximum,
      // Keep retries bounded even if the peer proposes a long timeout.
      waitMs: Math.min(number(1, 5), 10) * 1000,
      pad,
      padByte,
      end,
      control,
      eighth,
    },
    answer: initFields(eighth ?? no),
  };
}

export function quoteKermitByte(
  byte: number,
  control: number,
  eighth?: number,
) {
  const low = byte & 0x7f;
  const high = byte & 0x80;
  const bytes: number[] = [];
  if (high && eighth !== undefined) bytes.push(eighth);
  const unchangedHigh = eighth === undefined ? high : 0;
  if (low < space || low === 0x7f)
    bytes.push(control, (low ^ 0x40) | unchangedHigh);
  else if (low === control || low === eighth)
    bytes.push(control, low | unchangedHigh);
  else bytes.push(low | unchangedHigh);
  return bytes;
}

export function decodeKermit(
  data: Uint8Array,
  control: number,
  eighth?: number,
) {
  const result: number[] = [];
  for (let index = 0; index < data.length; index++) {
    let byte = data[index]!;
    const high = byte === eighth ? 0x80 : 0;
    if (high) {
      const next = data[++index];
      if (next === undefined || next === eighth)
        throw new KermitError("KERMIT_BAD_PACKET");
      byte = next;
    }
    const quoted = byte === control;
    if (quoted) {
      const next = data[++index];
      if (next === undefined) throw new KermitError("KERMIT_BAD_PACKET");
      byte = next;
    }
    const low = byte & 0x7f;
    if (low < space || low === 0x7f || (eighth !== undefined && byte >= 0x80)) {
      throw new KermitError("KERMIT_BAD_PACKET");
    }
    const decoded = quoted && low >= 0x3f && low <= 0x5f ? byte ^ 0x40 : byte;
    result.push(decoded | high);
  }
  return Buffer.from(result);
}

function checksum(bytes: Uint8Array) {
  const sum = bytes.reduce((total, byte) => total + byte, 0);
  return space + ((sum + ((sum & 0xc0) >> 6)) & 0x3f);
}

export function encodePacket(
  { seq, kind, data }: KermitPacket,
  format: KermitFormat = defaults,
) {
  const length = data.length + 3;
  if (length > format.maximum) throw new KermitError("KERMIT_NEGOTIATION");
  const body = Buffer.concat([
    Buffer.of(space + length, space + seq, kind.charCodeAt(0)),
    data,
  ]);
  return Buffer.concat([
    Buffer.alloc(format.pad, format.padByte),
    Buffer.of(mark),
    body,
    Buffer.of(checksum(body), format.end),
  ]);
}

export type PacketRead = KermitPacket | "damaged" | undefined;

export class KermitWire {
  readonly channel: XmodemChannel;
  readonly signal: AbortSignal;
  private pending: Buffer = Buffer.alloc(0);

  constructor(channel: XmodemChannel, signal: AbortSignal) {
    this.channel = channel;
    this.signal = signal;
  }

  private next(): PacketRead {
    const start = this.pending.indexOf(mark);
    if (start === -1) {
      this.pending = Buffer.alloc(0);
      return undefined;
    }
    this.pending = this.pending.subarray(start);
    if (this.pending.length < 2) return undefined;
    const length = this.pending[1]! - space;
    const nested = this.pending.indexOf(mark, 1);
    if (nested !== -1 && nested <= length + 2) {
      this.pending = this.pending.subarray(nested);
      return "damaged";
    }
    if (length < 3 || length > shortMaximum) {
      this.pending = this.pending.subarray(1);
      return "damaged";
    }
    const packetEnd = length + 2;
    if (this.pending.length < packetEnd + 1) return undefined;
    const frame = this.pending.subarray(0, packetEnd + 1);
    this.pending = this.pending.subarray(packetEnd + 1);
    const seq = frame[2]! - space;
    const kind = frame[3]!;
    if (
      seq < 0 ||
      seq > 63 ||
      kind < 0x41 ||
      kind > 0x5a ||
      frame[packetEnd] !== carriageReturn ||
      frame[packetEnd - 1] !== checksum(frame.subarray(1, packetEnd - 1))
    ) {
      return "damaged";
    }
    return {
      seq,
      kind: String.fromCharCode(kind),
      data: frame.subarray(4, packetEnd - 1),
    };
  }

  async read(waitMs: number): Promise<PacketRead> {
    const deadline = performance.now() + waitMs;
    while (true) {
      this.signal.throwIfAborted();
      const packet = this.next();
      if (packet) return packet;
      const remaining = deadline - performance.now();
      if (remaining <= 0) return undefined;
      const input = await this.channel.read(remaining, this.signal);
      if (input === undefined) return undefined;
      this.pending = Buffer.concat([this.pending, input]);
    }
  }

  async write(packet: KermitPacket, format?: KermitFormat) {
    this.signal.throwIfAborted();
    await this.channel.write(encodePacket(packet, format), this.signal);
  }
}
