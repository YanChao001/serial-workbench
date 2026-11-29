import { crcValue } from "../../src/crc.ts";
import type { XmodemChannel, XmodemSource } from "./xmodem.ts";
import { isYmodemFileName } from "./ymodem.ts";
import {
  encodeZHeader,
  encodeZPacket,
  zEnd,
  zFrame,
  ZmodemWire,
  ZmodemWireError,
  type ZHeader,
  type ZHeaderEncoding,
} from "./zmodem-wire.ts";

type ZFile = { name: string; size?: number };
type Options = {
  signal: AbortSignal;
  attempts?: number;
  waitMs?: number;
  onProgress?: (bytes: number) => void;
};

export type ZmodemSource = XmodemSource & { name: string };

type Writer = {
  append(bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  finish(signal: AbortSignal): Promise<void>;
};

export type ZmodemDestination = {
  maximumBytes: number;
  prepare(
    file: ZFile,
    signal: AbortSignal,
  ): Promise<{
    prefix?: { length: number; crc: number };
    open(resumedFrom: number, signal: AbortSignal): Promise<Writer>;
  }>;
};

export type ZmodemReport = {
  name: string;
  dataBytes: number;
  resumedFrom: number;
};

type TransferErrorCode =
  | "ZMODEM_RETRY_LIMIT"
  | "ZMODEM_BAD_POSITION"
  | "ZMODEM_FILE_NAME"
  | "ZMODEM_FILE_LENGTH"
  | "ZMODEM_UNSUPPORTED_FRAME"
  | "ZMODEM_PEER_ABORTED"
  | "ZMODEM_PEER_SKIPPED";

export class ZmodemTransferError extends Error {
  readonly code: TransferErrorCode;

  constructor(code: TransferErrorCode) {
    super(code);
    this.code = code;
  }
}

const frameBytes = 1024;
const maxPosition = 0xffffffff;
const crc32Flag = 0x20;
const fullDuplexFlag = 0x01;
const receiverFlags = ((crc32Flag | fullDuplexFlag) << 24) | frameBytes;
const binaryConversion = 0x01 << 24;
const crcModel = {
  width: 32,
  polynomial: 0x04c11db7,
  reflectInput: true,
} as const;

type Context = {
  wire: ZmodemWire;
  options: Options;
  attempts: number;
  waitMs: number;
};

function validPosition(value: number, maximum = maxPosition) {
  return Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

async function transfer(
  channel: XmodemChannel,
  options: Options,
  run: (context: Context) => Promise<ZmodemReport>,
) {
  const wire = new ZmodemWire(channel, options.signal);
  try {
    return await run({
      wire,
      options,
      attempts: options.attempts ?? 10,
      waitMs: options.waitMs ?? 10000,
    });
  } catch (error) {
    if (
      !options.signal.aborted &&
      !(
        error instanceof ZmodemWireError &&
        error.code === "ZMODEM_PEER_CANCELLED"
      ) &&
      !(
        error instanceof ZmodemTransferError &&
        ["ZMODEM_PEER_ABORTED", "ZMODEM_PEER_SKIPPED"].includes(error.code)
      )
    ) {
      try {
        await wire.write(new Uint8Array(8).fill(0x18));
      } catch {
        // Keep the transfer failure that caused the abort.
      }
    }
    throw error;
  }
}

function control(context: Context, type: number, value = 0) {
  return context.wire.write(encodeZHeader(type, value, "hex"));
}

function recoveredWireError(error: unknown) {
  return (
    error instanceof ZmodemWireError &&
    (error.code === "ZMODEM_TIMEOUT" ||
      error.code === "ZMODEM_BAD_FRAME" ||
      error.code === "ZMODEM_BAD_CHECK")
  );
}

async function nextHeader(context: Context) {
  let header: ZHeader | undefined;
  try {
    header = await context.wire.readHeader(context.waitMs);
  } catch (error) {
    if (!recoveredWireError(error)) throw error;
  }
  const type = header?.type;
  if (type === zFrame.ZABORT || type === zFrame.ZCAN || type === zFrame.ZFERR)
    throw new ZmodemTransferError("ZMODEM_PEER_ABORTED");
  if (type === zFrame.ZCOMMAND) {
    await control(context, zFrame.ZFERR);
    throw new ZmodemTransferError("ZMODEM_UNSUPPORTED_FRAME");
  }
  return header;
}

function retriesExhausted() {
  return new ZmodemTransferError("ZMODEM_RETRY_LIMIT");
}

function checkPosition(value: number, maximum: number) {
  if (!validPosition(value, maximum))
    throw new ZmodemTransferError("ZMODEM_BAD_POSITION");
  return value;
}

async function readSource(
  source: XmodemSource,
  offset: number,
  length: number,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const bytes = await source.read(offset, length, signal);
  signal.throwIfAborted();
  if (bytes.length !== length)
    throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
  return bytes;
}

export async function zmodemPrefixCrc(
  source: XmodemSource,
  length: number,
  signal: AbortSignal,
) {
  checkPosition(length, source.size);
  let crc = 0xffffffff;
  for (let offset = 0; offset < length; offset += frameBytes) {
    const bytes = await readSource(
      source,
      offset,
      Math.min(frameBytes, length - offset),
      signal,
    );
    crc = crcValue(bytes, {
      ...crcModel,
      initial: crc,
      reflectOutput: false,
      finalXor: 0,
    });
  }
  return crcValue(new Uint8Array(), {
    ...crcModel,
    initial: crc,
    reflectOutput: true,
    finalXor: 0xffffffff,
  });
}

async function findReceiver(context: Context) {
  let type: number = zFrame.ZRQINIT;
  let value = 0;
  for (let attempt = 0; attempt < context.attempts; attempt++) {
    await control(context, type, value);
    const reply = await nextHeader(context);
    if (reply?.type === zFrame.ZRINIT) return reply;
    type = reply?.type === zFrame.ZCHALLENGE ? zFrame.ZACK : zFrame.ZRQINIT;
    value = type === zFrame.ZACK ? (reply?.value ?? 0) : 0;
  }
  throw retriesExhausted();
}

async function sendOffer(
  context: Context,
  source: ZmodemSource,
  encoding: ZHeaderEncoding,
) {
  const metadata = new TextEncoder().encode(
    source.name + "\0" + String(source.size) + "\0",
  );
  let offer = true;
  for (let attempt = 0; attempt < context.attempts; attempt++) {
    if (offer) {
      await context.wire.write(
        encodeZHeader(zFrame.ZFILE, binaryConversion, encoding),
      );
      await context.wire.write(encodeZPacket(metadata, zEnd.ZCRCW, encoding));
    }
    const reply = await nextHeader(context);
    if (reply?.type === zFrame.ZRPOS)
      return checkPosition(reply.value, source.size);
    if (reply?.type === zFrame.ZSKIP) {
      await finishSending(context);
      throw new ZmodemTransferError("ZMODEM_PEER_SKIPPED");
    }
    offer = reply?.type !== zFrame.ZCRC;
    if (!offer && reply) {
      const crc = await zmodemPrefixCrc(
        source,
        reply.value || source.size,
        context.options.signal,
      );
      await control(context, zFrame.ZCRC, crc);
    }
  }
  throw retriesExhausted();
}

async function sendContents(
  context: Context,
  source: ZmodemSource,
  position: number,
  blockBytes: number,
  encoding: ZHeaderEncoding,
) {
  let confirmed = position;
  let failures = 0;
  let rewinds = 0;
  while (failures < context.attempts) {
    const end = Math.min(source.size, position + blockBytes);
    const atEnd = position === source.size;
    if (atEnd) {
      await control(context, zFrame.ZEOF, position);
    } else {
      const bytes = await readSource(
        source,
        position,
        end - position,
        context.options.signal,
      );
      await context.wire.write(encodeZHeader(zFrame.ZDATA, position, encoding));
      await context.wire.write(encodeZPacket(bytes, zEnd.ZCRCW, encoding));
    }
    const reply = await nextHeader(context);
    if (atEnd && reply?.type === zFrame.ZRINIT) return;
    if (!atEnd && reply?.type === zFrame.ZACK && reply.value === end) {
      position = end;
      if (end > confirmed) {
        confirmed = end;
        context.options.onProgress?.(confirmed);
      }
      failures = 0;
    } else {
      if (reply?.type === zFrame.ZRPOS) {
        const requested = checkPosition(reply.value, source.size);
        if (requested < position && ++rewinds >= context.attempts)
          throw retriesExhausted();
        position = requested;
      }
      failures++;
    }
  }
  throw retriesExhausted();
}

async function finishSending(context: Context) {
  for (let attempt = 0; attempt < context.attempts; attempt++) {
    await control(context, zFrame.ZFIN);
    if ((await nextHeader(context))?.type === zFrame.ZFIN) {
      await context.wire.write(Uint8Array.of(0x4f, 0x4f));
      return;
    }
  }
  throw retriesExhausted();
}

export async function sendZmodem(
  channel: XmodemChannel,
  source: ZmodemSource,
  options: Options,
) {
  if (!isYmodemFileName(source.name))
    throw new ZmodemTransferError("ZMODEM_FILE_NAME");
  if (!validPosition(source.size))
    throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
  return transfer(channel, options, async (context) => {
    const ready = await findReceiver(context);
    const encoding =
      ((ready.value >>> 24) & crc32Flag) !== 0 ? "crc32" : "crc16";
    const blockBytes = Math.min(ready.value & 0xffff || frameBytes, frameBytes);
    const resumedFrom = await sendOffer(context, source, encoding);
    if (resumedFrom) options.onProgress?.(resumedFrom);
    await sendContents(context, source, resumedFrom, blockBytes, encoding);
    await finishSending(context);
    return { name: source.name, dataBytes: source.size, resumedFrom };
  });
}

function decodeOffer(bytes: Uint8Array): ZFile {
  const delimiter = bytes.indexOf(0);
  if (delimiter < 1 || delimiter > 255)
    throw new ZmodemTransferError("ZMODEM_FILE_NAME");
  const name = String.fromCharCode(...bytes.subarray(0, delimiter));
  if (!isYmodemFileName(name))
    throw new ZmodemTransferError("ZMODEM_FILE_NAME");
  const tail = bytes.subarray(delimiter + 1);
  const nullByte = tail.indexOf(0);
  const metadata = String.fromCharCode(
    ...(nullByte < 0 ? tail : tail.subarray(0, nullByte)),
  );
  if (!metadata) return { name };
  const field = metadata.split(" ", 1)[0]!;
  const size = Number(field);
  if (!/^\d+$/.test(field) || !validPosition(size))
    throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
  return { name, size };
}

async function readOffer(context: Context, header: ZHeader) {
  const conversion = header.value >>> 24;
  const transport = (header.value >>> 8) & 0xff;
  const extended = header.value & 0xff;
  if (
    (conversion !== 0 && conversion !== 1 && conversion !== 3) ||
    transport ||
    extended
  )
    throw new ZmodemTransferError("ZMODEM_UNSUPPORTED_FRAME");
  const packet = await context.wire.readPacket(
    header.encoding,
    context.waitMs,
    frameBytes,
  );
  if (packet.end !== zEnd.ZCRCW) throw new ZmodemWireError("ZMODEM_BAD_FRAME");
  return decodeOffer(packet.bytes);
}

async function announceReceiver(context: Context) {
  let response: number = zFrame.ZRINIT;
  for (let attempt = 0; attempt < context.attempts; attempt++) {
    await control(
      context,
      response,
      response === zFrame.ZRINIT ? receiverFlags : 0,
    );
    const header = await nextHeader(context);
    response = zFrame.ZRINIT;
    try {
      if (header?.type === zFrame.ZFILE)
        return await readOffer(context, header);
      if (header?.type === zFrame.ZSINIT) {
        const packet = await context.wire.readPacket(
          header.encoding,
          context.waitMs,
          32,
        );
        response = packet.end === zEnd.ZCRCW ? zFrame.ZACK : zFrame.ZNAK;
      }
      if (header?.type === zFrame.ZFIN) {
        await finishReceiving(context);
        throw new ZmodemTransferError("ZMODEM_PEER_SKIPPED");
      }
    } catch (error) {
      if (!recoveredWireError(error)) throw error;
      response = zFrame.ZNAK;
    }
  }
  throw retriesExhausted();
}

async function verifyPrefix(
  context: Context,
  prefix: { length: number; crc: number } | undefined,
  maximum: number,
) {
  if (
    !prefix ||
    prefix.length === 0 ||
    !validPosition(prefix.length, maximum) ||
    !validPosition(prefix.crc)
  )
    return 0;
  for (let attempt = 0; attempt < Math.min(context.attempts, 2); attempt++) {
    await control(context, zFrame.ZCRC, prefix.length);
    const reply = await nextHeader(context);
    if (reply?.type === zFrame.ZCRC)
      return reply.value === prefix.crc ? prefix.length : 0;
  }
  return 0;
}

async function receiveFrame(
  context: Context,
  header: ZHeader,
  writer: Writer,
  cursor: { position: number },
  maximum: number,
) {
  let idle = 0;
  while (true) {
    const packet = await context.wire.readPacket(
      header.encoding,
      context.waitMs,
      frameBytes,
    );
    if (packet.bytes.length > maximum - cursor.position)
      throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
    if (packet.bytes.length !== 0) {
      await writer.append(packet.bytes, context.options.signal);
      context.options.signal.throwIfAborted();
      cursor.position += packet.bytes.length;
      idle = 0;
      context.options.onProgress?.(cursor.position);
    } else if (++idle >= context.attempts) {
      throw retriesExhausted();
    }
    if (packet.end === zEnd.ZCRCQ || packet.end === zEnd.ZCRCW) {
      await control(context, zFrame.ZACK, cursor.position);
    }
    if (packet.end === zEnd.ZCRCE || packet.end === zEnd.ZCRCW) return;
  }
}

async function receiveContents(
  context: Context,
  offer: ZFile,
  writer: Writer,
  start: number,
  maximum: number,
) {
  const cursor = { position: start };
  await control(context, zFrame.ZRPOS, start);
  let failures = 0;
  while (failures < context.attempts) {
    const before = cursor.position;
    const header = await nextHeader(context);
    let correct = false;
    if (header?.type === zFrame.ZDATA && header.value === before) {
      try {
        await receiveFrame(context, header, writer, cursor, maximum);
        correct = true;
      } catch (error) {
        if (!recoveredWireError(error)) throw error;
      }
    } else if (header?.type === zFrame.ZEOF && header.value === before) {
      if (offer.size !== undefined && offer.size !== before)
        throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
      await writer.finish(context.options.signal);
      return before;
    } else if (header?.type === zFrame.ZFILE) {
      try {
        const repeated = await readOffer(context, header);
        if (repeated.name !== offer.name || repeated.size !== offer.size)
          throw new ZmodemTransferError("ZMODEM_BAD_POSITION");
      } catch (error) {
        if (!recoveredWireError(error)) throw error;
      }
    }
    failures = cursor.position > before ? 0 : failures + 1;
    if (!correct) await control(context, zFrame.ZRPOS, cursor.position);
  }
  throw retriesExhausted();
}

async function endAfterPublication(context: Context, length: number) {
  let response: number = zFrame.ZRINIT;
  for (let attempt = 0; attempt < context.attempts; attempt++) {
    await control(
      context,
      response,
      response === zFrame.ZRINIT ? receiverFlags : 0,
    );
    const header = await nextHeader(context);
    if (header?.type === zFrame.ZFIN) return finishReceiving(context);
    response = zFrame.ZRINIT;
    if (header?.type === zFrame.ZEOF && header.value !== length)
      throw new ZmodemTransferError("ZMODEM_BAD_POSITION");
    if (header?.type === zFrame.ZFILE) {
      await context.wire.readPacket(
        header.encoding,
        context.waitMs,
        frameBytes,
      );
      response = zFrame.ZSKIP;
    }
  }
  throw retriesExhausted();
}

async function finishReceiving(context: Context) {
  for (let attempt = 0; attempt < context.attempts; attempt++) {
    await control(context, zFrame.ZFIN);
    if (await context.wire.readOverAndOut(context.waitMs)) return;
  }
  throw retriesExhausted();
}

export async function receiveZmodem(
  channel: XmodemChannel,
  destination: ZmodemDestination,
  options: Options,
) {
  if (!validPosition(destination.maximumBytes))
    throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
  return transfer(channel, options, async (context) => {
    const offer = await announceReceiver(context);
    const maximum = offer.size ?? destination.maximumBytes;
    if (maximum > destination.maximumBytes)
      throw new ZmodemTransferError("ZMODEM_FILE_LENGTH");
    const prepared = await destination.prepare(offer, options.signal);
    const resumedFrom = await verifyPrefix(context, prepared.prefix, maximum);
    const writer = await prepared.open(resumedFrom, options.signal);
    if (resumedFrom) options.onProgress?.(resumedFrom);
    const dataBytes = await receiveContents(
      context,
      offer,
      writer,
      resumedFrom,
      maximum,
    );
    await endAfterPublication(context, dataBytes);
    return { name: offer.name, dataBytes, resumedFrom };
  });
}
