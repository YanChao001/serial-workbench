export type ChannelProtocol = "dmx" | "sbus";

type ChannelFrame = {
  channels: { value: number; max: number; start: number; end: number }[];
  lost?: boolean;
  failsafe?: boolean;
};

type Issue =
  "dmxLength" | "startCode" | "sbusLength" | "header" | "footer" | "flags";

export class ChannelFrameError extends Error {
  readonly code: Issue;
  readonly offset: number;

  constructor(code: Issue, offset: number) {
    super(`${code} at byte ${offset}`);
    this.code = code;
    this.offset = offset;
  }
}

// The caller supplies one complete frame. A zero slot is not evidence of a DMX break.
export function decodeChannels(
  protocol: ChannelProtocol,
  bytes: Uint8Array,
): ChannelFrame {
  if (protocol === "dmx") {
    if (bytes.length < 2 || bytes.length > 513)
      throw new ChannelFrameError("dmxLength", Math.min(bytes.length, 513));
    if (bytes[0] !== 0) throw new ChannelFrameError("startCode", 0);
    return {
      channels: Array.from(bytes.subarray(1), (value, index) => ({
        value,
        max: 255,
        start: index + 1,
        end: index + 2,
      })),
    };
  }

  if (bytes.length !== 25)
    throw new ChannelFrameError("sbusLength", Math.min(bytes.length, 25));
  if (bytes[0] !== 0x0f) throw new ChannelFrameError("header", 0);
  const flags = bytes[23]!;
  if (flags & 0xf0) throw new ChannelFrameError("flags", 23);
  if (bytes[24] !== 0) throw new ChannelFrameError("footer", 24);

  // Sixteen contiguous little-endian 11-bit fields occupy bytes [1, 23).
  const channels = Array.from({ length: 16 }, (_, index) => {
    const bit = index * 11;
    const start = 1 + Math.floor(bit / 8);
    const end = 1 + Math.ceil((bit + 11) / 8);
    let word = 0;
    for (let i = end - 1; i >= start; i--) word = (word << 8) | bytes[i]!;
    return { value: (word >>> (bit % 8)) & 0x7ff, max: 2047, start, end };
  });
  for (let bit = 0; bit < 2; bit++)
    channels.push({ value: (flags >>> bit) & 1, max: 1, start: 23, end: 24 });
  return { channels, lost: !!(flags & 4), failsafe: !!(flags & 8) };
}
