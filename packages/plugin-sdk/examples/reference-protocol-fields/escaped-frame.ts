export type EscapeProtocol = "slip" | "dle";
export const payloadLimit = 4096;
export const wireLimit = 16384;
export const frameLimit = 64;

type Issue =
  | "empty"
  | "payloadLimit"
  | "wireLimit"
  | "frameLimit"
  | "header"
  | "escape"
  | "truncated";

export class EscapeError extends Error {
  readonly code: Issue;
  readonly offset: number;

  constructor(code: Issue, offset: number) {
    super(`${code} at byte ${offset}`);
    this.code = code;
    this.offset = offset;
  }
}

const END = 0xc0;
const ESC = 0xdb;
const ESC_END = 0xdc;
const ESC_ESC = 0xdd;
const DLE = 0x10;
const STX = 0x02;
const ETX = 0x03;

export function encodeEscaped(protocol: EscapeProtocol, payload: Uint8Array) {
  if (!payload.length) throw new EscapeError("empty", 0);
  if (payload.length > payloadLimit)
    throw new EscapeError("payloadLimit", payloadLimit);
  const wire: number[] = [];
  if (protocol === "slip") {
    wire.push(END);
    for (const byte of payload) {
      if (byte === END) wire.push(ESC, ESC_END);
      else if (byte === ESC) wire.push(ESC, ESC_ESC);
      else wire.push(byte);
    }
    wire.push(END);
  } else {
    wire.push(DLE, STX);
    for (const byte of payload) {
      if (byte === DLE) wire.push(DLE);
      wire.push(byte);
    }
    wire.push(DLE, ETX);
  }
  return Uint8Array.from(wire);
}

type Frame = { start: number; end: number; payload: Uint8Array };

// Half-open wire ranges include framing bytes. A shared SLIP END belongs
// to the preceding packet; excess empty delimiters belong to neither.
export function decodeEscaped(protocol: EscapeProtocol, wire: Uint8Array) {
  if (wire.length > wireLimit) throw new EscapeError("wireLimit", wireLimit);
  const frames: Frame[] = [];
  let cursor = 0;
  function read() {
    if (cursor >= wire.length) throw new EscapeError("truncated", cursor);
    return wire[cursor++]!;
  }

  while (cursor < wire.length) {
    let start = cursor;
    if (protocol === "slip") {
      while (wire[cursor] === END) start = cursor++;
      if (cursor === wire.length) break;
    } else {
      if (read() !== DLE) throw new EscapeError("header", start);
      if (read() !== STX) throw new EscapeError("header", start + 1);
    }
    if (frames.length === frameLimit)
      throw new EscapeError("frameLimit", start);
    const payload: number[] = [];
    while (true) {
      const offset = cursor;
      let byte = read();
      if (protocol === "slip") {
        if (byte === END) break;
        if (byte === ESC) {
          const escaped = read();
          if (escaped === ESC_END) byte = END;
          else if (escaped === ESC_ESC) byte = ESC;
          else throw new EscapeError("escape", cursor - 1);
        }
      } else if (byte === DLE) {
        const escaped = read();
        if (escaped === ETX) break;
        if (escaped !== DLE) throw new EscapeError("escape", cursor - 1);
      }
      if (payload.length === payloadLimit)
        throw new EscapeError("payloadLimit", offset);
      payload.push(byte);
    }
    if (!payload.length) throw new EscapeError("empty", start + 2);
    frames.push({ start, end: cursor, payload: Uint8Array.from(payload) });
  }
  if (!frames.length) throw new EscapeError("empty", 0);
  return frames;
}
