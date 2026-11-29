import { crcValue } from "../../src/crc.ts";
import type { XmodemChannel } from "./xmodem.ts";

export const zFrame = {
  ZRQINIT: 0,
  ZRINIT: 1,
  ZSINIT: 2,
  ZACK: 3,
  ZFILE: 4,
  ZSKIP: 5,
  ZNAK: 6,
  ZABORT: 7,
  ZFIN: 8,
  ZRPOS: 9,
  ZDATA: 10,
  ZEOF: 11,
  ZFERR: 12,
  ZCRC: 13,
  ZCHALLENGE: 14,
  ZCOMPL: 15,
  ZCAN: 16,
  ZFREECNT: 17,
  ZCOMMAND: 18,
  ZSTDERR: 19,
} as const;

export const zEnd = {
  ZCRCE: 0x68,
  ZCRCG: 0x69,
  ZCRCQ: 0x6a,
  ZCRCW: 0x6b,
} as const;

export type ZPacketEnd = (typeof zEnd)[keyof typeof zEnd];
export type ZCheck = "crc16" | "crc32";
export type ZHeaderEncoding = "hex" | ZCheck;

export type ZHeader = {
  type: number;
  value: number;
  encoding: ZHeaderEncoding;
};

type ErrorCode =
  | "ZMODEM_TIMEOUT"
  | "ZMODEM_PEER_CANCELLED"
  | "ZMODEM_BAD_FRAME"
  | "ZMODEM_BAD_CHECK"
  | "ZMODEM_PACKET_LIMIT";

export class ZmodemWireError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

const PAD = 0x2a;
const DLE = 0x18;
const BIN = 0x41;
const HEX = 0x42;
const BIN32 = 0x43;
const XON = 0x11;
const CR = 0x0d;
const LF = 0x0a;
const O = 0x4f;
const endMarker = 0x100;
const maxPacketBytes = 8192;
const hex = "0123456789abcdef";

const crc16Parameters = {
  width: 16,
  polynomial: 0x1021,
  initial: 0,
  reflectInput: false,
  reflectOutput: false,
  finalXor: 0,
};
const crc32Parameters = {
  width: 32,
  polynomial: 0x04c11db7,
  initial: 0xffffffff,
  reflectInput: true,
  reflectOutput: true,
  finalXor: 0xffffffff,
};

function checkBytes(bytes: Uint8Array, mode: ZCheck) {
  const result = new Uint8Array(mode === "crc16" ? 2 : 4);
  const view = new DataView(result.buffer);
  if (mode === "crc16") {
    view.setUint16(0, crcValue(bytes, crc16Parameters));
  } else {
    view.setUint32(0, crcValue(bytes, crc32Parameters), true);
  }
  return result;
}

function withTerminator(bytes: Uint8Array, end: ZPacketEnd) {
  const covered = new Uint8Array(bytes.length + 1);
  covered.set(bytes);
  covered[bytes.length] = end;
  return covered;
}

function quote(output: number[], bytes: Uint8Array) {
  for (const byte of bytes) {
    if (byte === 0x7f || byte === 0xff) {
      output.push(DLE, byte === 0x7f ? 0x6c : 0x6d);
    } else if ((byte & 0x60) === 0) {
      output.push(DLE, byte ^ 0x40);
    } else {
      output.push(byte);
    }
  }
}

function checkMode(encoding: ZHeaderEncoding): ZCheck {
  return encoding === "crc32" ? "crc32" : "crc16";
}

function isPacketEnd(value: number): value is ZPacketEnd {
  return (
    value === zEnd.ZCRCE ||
    value === zEnd.ZCRCG ||
    value === zEnd.ZCRCQ ||
    value === zEnd.ZCRCW
  );
}

function validByte(value: number, maximum: number) {
  return Number.isInteger(value) && value >= 0 && value <= maximum;
}

function flowControl(byte: number) {
  return (byte & 0x7f) === XON || (byte & 0x7f) === 0x13;
}

export function encodeZHeader(
  type: number,
  value: number,
  encoding: ZHeaderEncoding,
) {
  if (!validByte(type, 0x7f) || !validByte(value, 0xffffffff))
    throw new ZmodemWireError("ZMODEM_BAD_FRAME");
  const bytes = new Uint8Array(5);
  bytes[0] = type;
  new DataView(bytes.buffer).setUint32(1, value, true);
  const checksum = checkBytes(bytes, checkMode(encoding));
  if (encoding === "hex") {
    const output = [PAD, PAD, DLE, HEX];
    for (const byte of [...bytes, ...checksum])
      output.push(hex.charCodeAt(byte >>> 4), hex.charCodeAt(byte & 0x0f));
    output.push(CR, LF);
    if (type !== zFrame.ZACK && type !== zFrame.ZFIN) output.push(XON);
    return Uint8Array.from(output);
  }
  const output = [PAD, DLE, encoding === "crc16" ? BIN : BIN32];
  quote(output, bytes);
  quote(output, checksum);
  return Uint8Array.from(output);
}

export function encodeZPacket(
  bytes: Uint8Array,
  end: ZPacketEnd,
  encoding: ZHeaderEncoding,
) {
  if (bytes.length > maxPacketBytes)
    throw new ZmodemWireError("ZMODEM_PACKET_LIMIT");
  const output: number[] = [];
  quote(output, bytes);
  output.push(DLE, end);
  quote(output, checkBytes(withTerminator(bytes, end), checkMode(encoding)));
  if (end === zEnd.ZCRCW) output.push(XON);
  return Uint8Array.from(output);
}

export class ZmodemWire {
  private chunk: Uint8Array = new Uint8Array();
  private offset = 0;
  private cancelBytes = 0;
  private readonly channel: XmodemChannel;
  private readonly signal: AbortSignal;

  constructor(channel: XmodemChannel, signal: AbortSignal) {
    this.channel = channel;
    this.signal = signal;
  }

  write(bytes: Uint8Array) {
    this.signal.throwIfAborted();
    return this.channel.write(bytes, this.signal);
  }

  async readHeader(waitMs: number): Promise<ZHeader | undefined> {
    const deadline = performance.now() + waitMs;
    let padded = false;
    while (true) {
      const byte = await this.raw(deadline);
      if (byte === undefined) return undefined;
      if (padded && byte === DLE) {
        const token = (await this.required(deadline)) & 0x7f;
        if (token === HEX) return this.header(deadline, "hex");
        if (token === BIN) return this.header(deadline, "crc16");
        if (token === BIN32) return this.header(deadline, "crc32");
        padded = token === PAD;
      } else if (!flowControl(byte)) {
        padded = (byte & 0x7f) === PAD;
      }
    }
  }

  async readPacket(
    encoding: ZHeaderEncoding,
    waitMs: number,
    maximumBytes = maxPacketBytes,
  ) {
    if (!validByte(maximumBytes, maxPacketBytes))
      throw new ZmodemWireError("ZMODEM_PACKET_LIMIT");
    const deadline = performance.now() + waitMs;
    const payload = new Uint8Array(maximumBytes);
    let length = 0;
    while (true) {
      const byte = await this.escaped(deadline);
      if (byte >= endMarker) {
        const end = byte - endMarker;
        if (!isPacketEnd(end)) throw new ZmodemWireError("ZMODEM_BAD_FRAME");
        const bytes = payload.slice(0, length);
        const mode = checkMode(encoding);
        await this.verifyCheck(withTerminator(bytes, end), mode, () =>
          this.escaped(deadline),
        );
        return { bytes, end };
      }
      if (length >= maximumBytes)
        throw new ZmodemWireError("ZMODEM_PACKET_LIMIT");
      payload[length++] = byte;
    }
  }

  async readOverAndOut(waitMs: number) {
    const deadline = performance.now() + waitMs;
    let first = false;
    while (true) {
      const byte = await this.raw(deadline);
      if (byte === undefined) return false;
      if (byte === O && first) return true;
      if (!flowControl(byte)) first = byte === O;
    }
  }

  private async raw(deadline: number) {
    this.signal.throwIfAborted();
    const remaining = Math.ceil(deadline - performance.now());
    if (remaining <= 0) return undefined;
    if (this.offset >= this.chunk.length) {
      const received = await this.channel.read(remaining, this.signal);
      this.signal.throwIfAborted();
      if (!received?.length) return undefined;
      this.chunk = received;
      this.offset = 0;
    }
    const byte = this.chunk[this.offset++]!;
    this.cancelBytes = byte === DLE ? this.cancelBytes + 1 : 0;
    if (this.cancelBytes >= 5)
      throw new ZmodemWireError("ZMODEM_PEER_CANCELLED");
    return byte;
  }

  private async required(deadline: number) {
    while (true) {
      const byte = await this.raw(deadline);
      if (byte === undefined) throw new ZmodemWireError("ZMODEM_TIMEOUT");
      if (!flowControl(byte)) return byte;
    }
  }

  private async escaped(deadline: number) {
    const byte = await this.required(deadline);
    if (byte !== DLE) return byte;
    let quoted = await this.required(deadline);
    if (quoted === DLE) {
      // Continue consuming consecutive CANs so cancellation survives split reads.
      do {
        quoted = await this.required(deadline);
      } while (quoted === DLE);
      throw new ZmodemWireError("ZMODEM_BAD_FRAME");
    }
    if (isPacketEnd(quoted)) return endMarker + quoted;
    if (quoted === 0x6c || quoted === 0x6d)
      return quoted === 0x6c ? 0x7f : 0xff;
    if ((quoted & 0x60) === 0x40) return quoted ^ 0x40;
    throw new ZmodemWireError("ZMODEM_BAD_FRAME");
  }

  private async hexByte(deadline: number) {
    const leading = hex.indexOf(
      String.fromCharCode((await this.required(deadline)) & 0x7f),
    );
    const trailing = hex.indexOf(
      String.fromCharCode((await this.required(deadline)) & 0x7f),
    );
    if (leading < 0 || trailing < 0)
      throw new ZmodemWireError("ZMODEM_BAD_FRAME");
    return (leading << 4) | trailing;
  }

  private async verifyCheck(
    bytes: Uint8Array,
    mode: ZCheck,
    read: () => Promise<number>,
  ) {
    const expected = checkBytes(bytes, mode);
    let matches = true;
    for (const byte of expected) {
      if ((await read()) !== byte) matches = false;
    }
    if (!matches) throw new ZmodemWireError("ZMODEM_BAD_CHECK");
  }

  private async header(
    deadline: number,
    encoding: ZHeaderEncoding,
  ): Promise<ZHeader> {
    const read =
      encoding === "hex"
        ? () => this.hexByte(deadline)
        : () => this.escaped(deadline);
    const bytes = new Uint8Array(5);
    for (let index = 0; index < bytes.length; index++) {
      const byte = await read();
      if (byte >= endMarker) throw new ZmodemWireError("ZMODEM_BAD_FRAME");
      bytes[index] = byte;
    }
    await this.verifyCheck(bytes, checkMode(encoding), read);
    if (encoding === "hex") {
      const line = (await this.required(deadline)) & 0x7f;
      if (line === CR) {
        if (((await this.required(deadline)) & 0x7f) !== LF)
          throw new ZmodemWireError("ZMODEM_BAD_FRAME");
      } else if (line !== LF) {
        throw new ZmodemWireError("ZMODEM_BAD_FRAME");
      }
    }
    const value = new DataView(bytes.buffer).getUint32(1, true);
    return { type: bytes[0]!, value, encoding };
  }
}
