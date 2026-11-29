import { crcValue } from "../../src/crc.ts";
import { checksumBytes } from "../../src/wire-checksum.ts";

const SOH = 0x01;
const STX = 0x02;
export const EOT = 0x04;
export const ACK = 0x06;
export const NAK = 0x15;
const CAN = 0x18;
export const CRC = 0x43;
const PAD = 0x1a;
export const shortBlock = 128;
export const longBlock = 1024;
export const headers = [SOH, STX, EOT];
const crcParameters = {
  width: 16,
  polynomial: 0x1021,
  initial: 0,
  reflectInput: false,
  reflectOutput: false,
  finalXor: 0,
} as const;

export type Check = "crc16" | "checksum";

export interface XmodemChannel {
  /** 返回有内容的下一个原始 RX 块。等待超时返回 undefined。 */
  read(waitMs: number, signal: AbortSignal): Promise<Uint8Array | undefined>;
  /** 成功须对应本次原始 TX 的全部字节实际接纳。 */
  write(bytes: Uint8Array, signal: AbortSignal): Promise<void>;
}

export interface XmodemSource {
  size: number;
  read(
    offset: number,
    length: number,
    signal: AbortSignal,
  ): Promise<Uint8Array>;
}

export interface XmodemDestination {
  maximumBytes: number;
  expectedBytes?: number;
  append(bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  /** 在最终 ACK 之前验证接收文件完整并提交。 */
  finish(signal: AbortSignal): Promise<void>;
}

export interface XmodemReport {
  check: Check;
  dataBytes: number;
  paddingBytes: number;
  blocks: number;
}

type Timing = {
  handshakeMs: number;
  replyMs: number;
  frameIdleMs: number;
  attempts: number;
};

export type Options = {
  signal: AbortSignal;
  timing?: Partial<Timing>;
  onProgress?: (dataBytes: number) => void;
};

const defaultTiming: Timing = {
  handshakeMs: 3000,
  replyMs: 10000,
  frameIdleMs: 1000,
  attempts: 10,
};

type ErrorCode =
  | "XMODEM_RETRY_LIMIT"
  | "XMODEM_PEER_CANCELLED"
  | "XMODEM_FRAME_SEQUENCE"
  | "XMODEM_LENGTH_MISMATCH"
  | "XMODEM_DESTINATION_LIMIT"
  | "YMODEM_FILE_NAME"
  | "YMODEM_HEADER"
  | "YMODEM_BATCH_LIMIT";

export class XmodemError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

export class Wire {
  private chunk: Uint8Array = new Uint8Array();
  private offset = 0;
  private readonly channel: XmodemChannel;
  private readonly signal: AbortSignal;
  readonly timing: Timing;

  constructor(channel: XmodemChannel, signal: AbortSignal, timing: Timing) {
    this.channel = channel;
    this.signal = signal;
    this.timing = timing;
  }

  write(bytes: Uint8Array) {
    this.signal.throwIfAborted();
    return this.channel.write(bytes, this.signal);
  }

  control(byte: number) {
    return this.write(Uint8Array.of(byte));
  }

  private async available(waitMs: number) {
    this.signal.throwIfAborted();
    if (this.offset < this.chunk.length) return true;
    const next = await this.channel.read(waitMs, this.signal);
    this.signal.throwIfAborted();
    if (!next?.length) return false;
    this.chunk = next;
    this.offset = 0;
    return true;
  }

  async scan(choices: readonly number[], waitMs: number) {
    const deadline = performance.now() + waitMs;
    let previousWasCan = false;
    while (true) {
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0 || !(await this.available(remaining)))
        return undefined;
      const next = this.chunk[this.offset++];
      if (next === CAN && previousWasCan) {
        throw new XmodemError("XMODEM_PEER_CANCELLED");
      }
      previousWasCan = next === CAN;
      if (next !== undefined && choices.includes(next)) return next;
    }
  }

  async readFrameBody(length: number) {
    const bytes = new Uint8Array(length);
    let copied = 0;
    while (copied < bytes.length) {
      if (!(await this.available(this.timing.frameIdleMs))) return undefined;
      const size = Math.min(
        bytes.length - copied,
        this.chunk.length - this.offset,
      );
      bytes.set(this.chunk.subarray(this.offset, this.offset + size), copied);
      copied += size;
      this.offset += size;
    }
    return bytes;
  }

  async discardIncompleteFrame() {
    const deadline = performance.now() + this.timing.replyMs;
    while (true) {
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0) throw new XmodemError("XMODEM_RETRY_LIMIT");
      this.offset = this.chunk.length;
      if (!(await this.available(Math.min(remaining, this.timing.frameIdleMs))))
        return;
    }
  }
}

function trailer(payload: Uint8Array, check: Check) {
  if (check === "checksum") return checksumBytes(payload, "sum", "big");
  const crc = crcValue(payload, crcParameters);
  return Uint8Array.of(crc >>> 8, crc & 0xff);
}

export function encodeFrame(
  sequence: number,
  size: number,
  data: Uint8Array,
  check: Check,
  padding = PAD,
) {
  const frame = new Uint8Array(3 + size + (check === "crc16" ? 2 : 1));
  frame.set([size === longBlock ? STX : SOH, sequence, sequence ^ 0xff]);
  const payload = frame.subarray(3, 3 + size);
  payload.fill(padding);
  payload.set(data);
  frame.set(trailer(payload, check), 3 + size);
  return frame;
}

export async function exchange<Report>(
  channel: XmodemChannel,
  options: Options,
  run: (wire: Wire) => Promise<Report>,
  cancelOnIoError = false,
) {
  const wire = new Wire(channel, options.signal, {
    ...defaultTiming,
    ...options.timing,
  });
  try {
    return await run(wire);
  } catch (error) {
    if (
      (error instanceof XmodemError
        ? error.code !== "XMODEM_PEER_CANCELLED"
        : cancelOnIoError) &&
      !options.signal.aborted
    ) {
      try {
        await wire.write(Uint8Array.of(CAN, CAN));
      } catch {
        // 保留造成收尾失败的协议原因。
      }
    }
    throw error;
  }
}

export async function waitForStart(wire: Wire): Promise<Check> {
  for (let attempt = 0; attempt < wire.timing.attempts; attempt++) {
    const reply = await wire.scan([CRC, NAK], wire.timing.handshakeMs);
    if (reply !== undefined) return reply === CRC ? "crc16" : "checksum";
  }
  throw new XmodemError("XMODEM_RETRY_LIMIT");
}

export async function writeUntilAcknowledged(
  wire: Wire,
  frame: Uint8Array,
  firstCrcBlock: boolean,
) {
  const replies = firstCrcBlock ? [ACK, NAK, CRC] : [ACK, NAK];
  for (let attempt = 0; attempt < wire.timing.attempts; attempt++) {
    await wire.write(frame);
    if ((await wire.scan(replies, wire.timing.replyMs)) === ACK) return;
  }
  throw new XmodemError("XMODEM_RETRY_LIMIT");
}

export async function sendXmodem(
  channel: XmodemChannel,
  source: XmodemSource,
  options: Options & { blockSize: 128 | 1024 },
): Promise<XmodemReport> {
  if (!Number.isSafeInteger(source.size) || source.size < 0) {
    throw new XmodemError("XMODEM_LENGTH_MISMATCH");
  }
  return exchange(channel, options, async (wire) => {
    const check = await waitForStart(wire);
    const report = await sendBlocks(wire, source, options, check);
    await writeUntilAcknowledged(wire, Uint8Array.of(EOT), false);
    return report;
  });
}

export async function sendBlocks(
  wire: Wire,
  source: XmodemSource,
  options: Options & { blockSize: 128 | 1024 },
  check: Check,
): Promise<XmodemReport> {
  const sourceBytes = source.size;
  let dataBytes = 0;
  let paddingBytes = 0;
  let blocks = 0;
  while (dataBytes < sourceBytes) {
    const remaining = sourceBytes - dataBytes;
    const size =
      options.blockSize === longBlock &&
      check === "crc16" &&
      remaining > shortBlock
        ? longBlock
        : shortBlock;
    const length = Math.min(size, remaining);
    const data = await source.read(dataBytes, length, options.signal);
    if (data.length !== length) throw new XmodemError("XMODEM_LENGTH_MISMATCH");
    const frame = encodeFrame((blocks + 1) & 0xff, size, data, check);
    await writeUntilAcknowledged(
      wire,
      frame,
      blocks === 0 && check === "crc16",
    );
    dataBytes += length;
    paddingBytes += size - length;
    blocks++;
    options.onProgress?.(dataBytes);
  }
  return { check, dataBytes, paddingBytes, blocks };
}

async function requestStart(wire: Wire) {
  for (let attempt = 0; attempt < wire.timing.attempts; attempt++) {
    const check = attempt < 3 ? "crc16" : "checksum";
    await wire.control(check === "crc16" ? CRC : NAK);
    const header = await wire.scan(headers, wire.timing.handshakeMs);
    if (header !== undefined) return { header, check } as const;
  }
  throw new XmodemError("XMODEM_RETRY_LIMIT");
}

function checkedPayload(body: Uint8Array, size: number, check: Check) {
  const sequence = body[0];
  if (sequence === undefined || body[1] !== (sequence ^ 0xff)) return undefined;
  const payload = body.subarray(2, size + 2);
  if (
    !trailer(payload, check).every(
      (byte, offset) => body[size + 2 + offset] === byte,
    )
  ) {
    return undefined;
  }
  return payload;
}

export async function readBlock(wire: Wire, header: number, check: Check) {
  const size = header === STX ? longBlock : shortBlock;
  const body = await wire.readFrameBody(2 + size + (check === "crc16" ? 2 : 1));
  if (!body) {
    await wire.discardIncompleteFrame();
    return undefined;
  }
  const payload = checkedPayload(body, size, check);
  return payload && { body, payload, sequence: body[0] };
}

function sameBlock(left: Uint8Array, right: Uint8Array | undefined) {
  return (
    left.length === right?.length &&
    left.every((byte, index) => right[index] === byte)
  );
}

export async function receiveXmodem(
  channel: XmodemChannel,
  destination: XmodemDestination,
  options: Options,
): Promise<XmodemReport> {
  const { maximumBytes, expectedBytes } = destination;
  if (
    !Number.isSafeInteger(maximumBytes) ||
    maximumBytes < 0 ||
    (expectedBytes !== undefined &&
      (!Number.isSafeInteger(expectedBytes) ||
        expectedBytes < 0 ||
        expectedBytes > maximumBytes))
  ) {
    throw new XmodemError("XMODEM_DESTINATION_LIMIT");
  }
  return exchange(channel, options, async (wire) => {
    const start = await requestStart(wire);
    const report = await receiveBlocks(wire, destination, options, start);
    await destination.finish(options.signal);
    await wire.control(ACK);
    return report;
  });
}

export async function receiveBlocks(
  wire: Wire,
  destination: XmodemDestination,
  options: Options,
  start: {
    header: number | undefined;
    check: Check;
    batchHeader?: Uint8Array;
  },
): Promise<XmodemReport> {
  const { maximumBytes, expectedBytes } = destination;
  const { check } = start;
  let header: number | undefined = start.header;
  let dataBytes = 0;
  let paddingBytes = 0;
  let blocks = 0;
  let failures = 0;
  let previous: Uint8Array | undefined;
  while (header !== EOT) {
    if (header === STX && check === "checksum")
      throw new XmodemError("XMODEM_FRAME_SEQUENCE");
    const frame =
      header === undefined ? undefined : await readBlock(wire, header, check);
    if (!frame) {
      if (++failures >= wire.timing.attempts)
        throw new XmodemError("XMODEM_RETRY_LIMIT");
      await wire.control(
        header === undefined && blocks === 0 && start.batchHeader ? CRC : NAK,
      );
    } else if (frame.sequence === ((blocks + 1) & 0xff)) {
      const size = frame.payload.length;
      const length =
        expectedBytes === undefined
          ? size
          : Math.min(size, expectedBytes - dataBytes);
      if (length <= 0) throw new XmodemError("XMODEM_LENGTH_MISMATCH");
      if (length > maximumBytes - dataBytes)
        throw new XmodemError("XMODEM_DESTINATION_LIMIT");
      await destination.append(frame.payload.slice(0, length), options.signal);
      dataBytes += length;
      paddingBytes += size - length;
      blocks++;
      failures = 0;
      previous = frame.body;
      await wire.control(ACK);
      options.onProgress?.(dataBytes);
    } else if (sameBlock(frame.body, previous)) {
      if (++failures >= wire.timing.attempts)
        throw new XmodemError("XMODEM_RETRY_LIMIT");
      await wire.control(ACK);
    } else if (blocks === 0 && sameBlock(frame.body, start.batchHeader)) {
      if (++failures >= wire.timing.attempts)
        throw new XmodemError("XMODEM_RETRY_LIMIT");
      await wire.write(Uint8Array.of(ACK, CRC));
    } else {
      throw new XmodemError("XMODEM_FRAME_SEQUENCE");
    }
    header = await wire.scan(headers, wire.timing.replyMs);
  }
  if (expectedBytes !== undefined && dataBytes !== expectedBytes) {
    throw new XmodemError("XMODEM_LENGTH_MISMATCH");
  }
  return { check, dataBytes, paddingBytes, blocks };
}
