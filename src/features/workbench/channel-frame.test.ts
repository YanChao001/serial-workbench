import { expect, test } from "vitest";
import {
  ChannelFrameError,
  decodeChannels,
  type ChannelProtocol,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/channel-frame";

function issue(
  protocol: ChannelProtocol,
  bytes: Uint8Array,
  code: ChannelFrameError["code"],
  offset: number,
) {
  try {
    decodeChannels(protocol, bytes);
  } catch (error) {
    expect(error).toBeInstanceOf(ChannelFrameError);
    expect(error).toMatchObject({ code, offset });
    return;
  }
  throw new Error("Expected channel frame error");
}

test("DMX excludes the start code and keeps all 512 slots including zeroes", () => {
  expect(decodeChannels("dmx", Uint8Array.of(0, 255))).toEqual({
    channels: [{ value: 255, max: 255, start: 1, end: 2 }],
  });
  const bytes = new Uint8Array(513);
  bytes[512] = 127;
  const { channels } = decodeChannels("dmx", bytes);
  expect(channels).toHaveLength(512);
  expect(channels[510]).toEqual({ value: 0, max: 255, start: 511, end: 512 });
  expect(channels[511]).toEqual({ value: 127, max: 255, start: 512, end: 513 });
});

test("DMX rejects empty, oversized and alternate start code packets", () => {
  for (const length of [0, 1, 514, 1026])
    issue("dmx", new Uint8Array(length), "dmxLength", Math.min(length, 513));
  issue("dmx", Uint8Array.of(0xcc, 0, 1), "startCode", 0);
});

test("S.Bus resolves independently packed fields and overlapping source ranges", () => {
  const backing = new Uint8Array(29).fill(255);
  const frame = backing.subarray(2, 27);
  frame.fill(0);
  frame[0] = 15;
  const values = [
    0, 2047, 1, 1024, 35, 701, 33, 201, 255, 256, 1234, 5, 7, 511, 512, 2046,
  ];
  let cursor = 8;
  for (const value of values) {
    for (let mask = 1; mask <= 1024; mask *= 2) {
      if (value & mask)
        frame[cursor >> 3] = frame[cursor >> 3]! | (1 << (cursor & 7));
      cursor++;
    }
  }
  const analog = decodeChannels("sbus", frame).channels.slice(0, 16);
  expect(analog.map((c) => c.value)).toEqual(values);
  expect(analog.every((c) => c.max === 2047)).toBe(true);
  expect(analog.map((c) => [c.start, c.end])).toEqual([
    [1, 3],
    [2, 4],
    [3, 6],
    [5, 7],
    [6, 8],
    [7, 10],
    [9, 11],
    [10, 12],
    [12, 14],
    [13, 15],
    [14, 17],
    [16, 18],
    [17, 19],
    [18, 21],
    [20, 22],
    [21, 23],
  ]);
});

test("S.Bus digital channels and link flags are independent", () => {
  const frame = new Uint8Array(25);
  frame[0] = 15;
  for (let flags = 0; flags < 16; flags++) {
    frame[23] = flags;
    const result = decodeChannels("sbus", frame);
    expect(result.channels).toHaveLength(18);
    expect(result.channels.slice(16)).toEqual([
      { value: flags & 1, max: 1, start: 23, end: 24 },
      { value: (flags & 2) / 2, max: 1, start: 23, end: 24 },
    ]);
    expect(result.lost).toBe(Boolean(flags & 4));
    expect(result.failsafe).toBe(Boolean(flags & 8));
  }
});

test("classic S.Bus rejects partial, concatenated and unsupported frames", () => {
  for (const length of [0, 24, 26, 50])
    issue("sbus", new Uint8Array(length), "sbusLength", Math.min(length, 25));
  const bytes = new Uint8Array(25);
  issue("sbus", bytes, "header", 0);
  bytes[0] = 15;
  bytes[24] = 4;
  issue("sbus", bytes, "footer", 24);
  bytes[24] = 0;
  bytes[23] = 16;
  issue("sbus", bytes, "flags", 23);
});
