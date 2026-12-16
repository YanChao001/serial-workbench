import { expect, test } from "vitest";
import {
  decodeMidi,
  MidiError,
  midiLimits,
} from "../../../packages/plugin-sdk/examples/reference-protocol-fields/midi";

function issue(
  bytes: number[] | Uint8Array,
  code: MidiError["code"],
  offset: number,
) {
  try {
    decodeMidi(Uint8Array.from(bytes));
  } catch (error) {
    expect(error).toBeInstanceOf(MidiError);
    expect(error).toMatchObject({ code, offset });
    return;
  }
  throw new Error("Expected MIDI failure");
}

test("real-time bytes complete immediately without consuming channel data or running status", () => {
  expect(decodeMidi(Uint8Array.of(0x91, 60, 0xf8, 100, 61, 0xfe, 0))).toEqual([
    { start: 2, end: 3, status: 0xf8, running: false, data: Uint8Array.of() },
    {
      start: 0,
      end: 4,
      status: 0x91,
      running: false,
      data: Uint8Array.of(60, 100),
    },
    { start: 5, end: 6, status: 0xfe, running: false, data: Uint8Array.of() },
    {
      start: 4,
      end: 7,
      status: 0x91,
      running: true,
      data: Uint8Array.of(61, 0),
    },
  ]);
});

test("channel messages use the current channel and length after a status change", () => {
  for (const status of [0x80, 0x9f, 0xa1, 0xb2, 0xe3]) {
    const messages = decodeMidi(
      Uint8Array.of(status, 0, 127, 0xc4, 1, 2, 0xdf, 3, 4),
    );
    expect(
      messages.map(({ status, running, data }) => [status, running, ...data]),
    ).toEqual([
      [status, false, 0, 127],
      [0xc4, false, 1],
      [0xc4, true, 2],
      [0xdf, false, 3],
      [0xdf, true, 4],
    ]);
  }
});

test("system common messages cancel running status and use their own data lengths", () => {
  for (const message of [
    [0xf1, 1],
    [0xf2, 2, 3],
    [0xf3, 4],
    [0xf6],
    [0xf0, 0x7d, 0xf7],
  ]) {
    const bytes = [0xc0, 1, ...message];
    expect(decodeMidi(Uint8Array.from(bytes))).toHaveLength(2);
    issue([...bytes, 2], "status", bytes.length);
  }
});

test("SysEx excludes the terminator and interleaved clock messages", () => {
  const messages = decodeMidi(Uint8Array.of(0xf0, 0x7d, 0xf8, 1, 0xf7, 0xfa));
  expect(messages.map((message) => message.status)).toEqual([0xf8, 0xf0, 0xfa]);
  expect(messages[1]).toEqual({
    start: 0,
    end: 5,
    status: 0xf0,
    running: false,
    data: Uint8Array.of(0x7d, 1),
  });
});

test("malformed input points to the offending byte or the missing end", () => {
  issue([], "empty", 0);
  issue([60], "status", 0);
  issue([0xf7], "status", 0);
  issue([0x90, 60, 0xc0], "interrupted", 2);
  issue([0xf0, 0x7d, 0xf1], "interrupted", 2);
  issue([0xf0, 0x7d, 0xf8], "truncated", 3);
  issue([0x90, 60, 127, 61], "truncated", 4);
  for (const status of [0xf4, 0xf5, 0xf9, 0xfd])
    issue([0xf8, status], "reserved", 1);
});

test("byte and completed-message limits apply independently", () => {
  const wire = new Uint8Array(midiLimits.bytes);
  wire[0] = 0xf0;
  wire[wire.length - 1] = 0xf7;
  expect(decodeMidi(wire)[0]?.data).toHaveLength(wire.length - 2);
  issue(new Uint8Array(wire.length + 1), "bytes", wire.length);
  const clocks = new Uint8Array(midiLimits.messages + 1).fill(0xf8);
  expect(decodeMidi(clocks.subarray(1))).toHaveLength(midiLimits.messages);
  issue(clocks, "messages", midiLimits.messages);
});
