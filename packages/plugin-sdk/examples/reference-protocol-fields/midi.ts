export const midiLimits = { bytes: 16384, messages: 256 } as const;

export type MidiMessage = {
  start: number;
  end: number;
  status: number;
  running: boolean;
  data: Uint8Array;
};

type Issue =
  | "empty"
  | "bytes"
  | "messages"
  | "status"
  | "reserved"
  | "truncated"
  | "interrupted";

export class MidiError extends Error {
  readonly code: Issue;
  readonly offset: number;

  constructor(code: Issue, offset: number) {
    super(`${code} at byte ${offset}`);
    this.code = code;
    this.offset = offset;
  }
}

function dataLength(status: number) {
  if (status < 0xf0) return status >= 0xc0 && status < 0xe0 ? 1 : 2;
  if (status === 0xf0) return undefined;
  if (status === 0xf6) return 0;
  return status === 0xf2 ? 2 : 1;
}

// Wire order by completion. A real-time message has its own range inside
// the surrounding message's span and never contributes to its data.
export function decodeMidi(bytes: Uint8Array): MidiMessage[] {
  if (!bytes.length) throw new MidiError("empty", 0);
  if (bytes.length > midiLimits.bytes)
    throw new MidiError("bytes", midiLimits.bytes);

  const messages: MidiMessage[] = [];
  let runningStatus: number | undefined;
  let pending:
    | {
        start: number;
        status: number;
        running: boolean;
        length: number | undefined;
        data: number[];
      }
    | undefined;

  function emit(
    start: number,
    end: number,
    status: number,
    running: boolean,
    data: number[],
  ) {
    if (messages.length >= midiLimits.messages)
      throw new MidiError("messages", start);
    messages.push({ start, end, status, running, data: Uint8Array.from(data) });
  }

  for (const [offset, byte] of bytes.entries()) {
    if (byte === 0xf4 || byte === 0xf5 || byte === 0xf9 || byte === 0xfd)
      throw new MidiError("reserved", offset);
    if (byte >= 0xf8) {
      emit(offset, offset + 1, byte, false, []);
      continue;
    }
    if (byte === 0xf7 && pending?.status === 0xf0) {
      emit(pending.start, offset + 1, pending.status, false, pending.data);
      pending = undefined;
      continue;
    }
    if (byte >= 0x80) {
      if (pending) throw new MidiError("interrupted", offset);
      if (byte === 0xf7) throw new MidiError("status", offset);
      runningStatus = byte < 0xf0 ? byte : undefined;
      pending = {
        start: offset,
        status: byte,
        running: false,
        length: dataLength(byte),
        data: [],
      };
    } else {
      if (!pending) {
        if (runningStatus === undefined) throw new MidiError("status", offset);
        pending = {
          start: offset,
          status: runningStatus,
          running: true,
          length: dataLength(runningStatus),
          data: [],
        };
      }
      pending.data.push(byte);
    }
    if (pending.data.length === pending.length) {
      emit(
        pending.start,
        offset + 1,
        pending.status,
        pending.running,
        pending.data,
      );
      pending = undefined;
    }
  }
  if (pending) throw new MidiError("truncated", bytes.length);
  return messages;
}
