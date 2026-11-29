import type {
  XmodemChannel,
  XmodemDestination,
  XmodemSource,
} from "./xmodem.ts";
import {
  KermitError,
  KermitWire,
  controlQuote,
  decodeKermit,
  initFields,
  quoteKermitByte,
  readInit,
  type KermitFormat,
  type KermitPacket,
} from "./kermit-wire.ts";

const empty: Buffer = Buffer.alloc(0);
const readBytes = 4096;
const sequenceAfter = (seq: number) => (seq + 1) & 63;

type Options = {
  signal: AbortSignal;
  onProgress?: (bytes: number) => void;
  attempts?: number;
  waitMs?: number;
};

function asName(bytes: Buffer) {
  if (!bytes.length || bytes.some((byte) => byte < 0x20 || byte > 0x7e)) {
    throw new KermitError("KERMIT_FILE_NAME");
  }
  return bytes.toString("ascii");
}

async function* sourceChunks(source: XmodemSource, options: Options) {
  for (let offset = 0; offset < source.size;) {
    options.signal.throwIfAborted();
    const length = Math.min(source.size - offset, readBytes);
    const data = await source.read(offset, length, options.signal);
    if (data.length !== length)
      throw new Error("Incomplete Kermit source read");
    yield data;
    offset += length;
  }
}

export async function sendKermit(
  channel: XmodemChannel,
  source: XmodemSource,
  peerFileName: string,
  options: Options,
) {
  if (!/^[!-~]{1,64}$/u.test(peerFileName))
    throw new KermitError("KERMIT_FILE_NAME");
  const wire = new KermitWire(channel, options.signal);
  const attempts = options.attempts ?? 6;
  let seq = 0;
  let dataBytes = 0;
  async function exchange(kind: string, data: Buffer, format?: KermitFormat) {
    const packet = { seq, kind, data };
    const wait = options.waitMs ?? format?.waitMs ?? 5_000;
    for (let attempt = 0; attempt < attempts; attempt++) {
      await wire.write(packet, format);
      const deadline = performance.now() + wait;
      while (performance.now() < deadline) {
        const reply = await wire.read(deadline - performance.now());
        if (!reply || reply === "damaged") break;
        if (reply.kind === "E") throw new KermitError("KERMIT_PEER_STOPPED");
        if (reply.kind === "N" && reply.seq === seq) break;
        const ack =
          (reply.kind === "Y" && reply.seq === seq) ||
          (kind !== "S" &&
            reply.kind === "N" &&
            reply.seq === sequenceAfter(seq));
        if (!ack) continue;
        if (
          kind === "D" &&
          reply.data.length === 1 &&
          (reply.data[0] === 0x58 || reply.data[0] === 0x5a)
        ) {
          throw new KermitError("KERMIT_PEER_STOPPED");
        }
        seq = sequenceAfter(seq);
        return reply.data;
      }
    }
    throw new KermitError("KERMIT_RETRY_LIMIT");
  }

  const remote = readInit(await exchange("S", initFields()), "send").format;
  const encode = (byte: number) =>
    quoteKermitByte(byte, controlQuote, remote.eighth);
  const filename = Buffer.from(
    Array.from(Buffer.from(peerFileName), encode).flat(),
  );
  const maxData = remote.maximum - 3;
  if (filename.length > maxData) throw new KermitError("KERMIT_FILE_NAME");
  await exchange("F", filename, remote);
  let buffer: number[] = [];
  let sourceBytes = 0;
  async function sendData() {
    await exchange("D", Buffer.from(buffer), remote);
    dataBytes += sourceBytes;
    options.onProgress?.(dataBytes);
    buffer = [];
    sourceBytes = 0;
  }
  for await (const data of sourceChunks(source, options)) {
    for (const byte of data) {
      const quoted = encode(byte);
      if (buffer.length + quoted.length > maxData) await sendData();
      buffer.push(...quoted);
      sourceBytes++;
    }
  }
  if (sourceBytes) await sendData();
  await exchange("Z", empty, remote);
  await exchange("B", empty, remote);
  return { dataBytes };
}

export async function receiveKermit(
  channel: XmodemChannel,
  target: XmodemDestination,
  options: Options,
) {
  const wire = new KermitWire(channel, options.signal);
  const attempts = options.attempts ?? 6;
  let remote: KermitFormat | undefined;
  let seq = 0;
  let failures = 0;
  let last: { packet: KermitPacket; ack: Buffer } | undefined;
  let stage: "initial" | "header" | "data" | "close" = "initial";
  let name = "";
  let dataBytes = 0;
  async function reply(kind: string, replySeq: number, data = empty) {
    await wire.write({ kind, seq: replySeq, data }, remote);
  }
  try {
    while (failures < attempts) {
      const packet = await wire.read(options.waitMs ?? remote?.waitMs ?? 5_000);
      if (packet && packet !== "damaged" && packet.kind === "E")
        throw new KermitError("KERMIT_PEER_STOPPED");
      if (!packet || packet === "damaged" || packet.seq !== seq) {
        failures++;
        if (
          packet &&
          packet !== "damaged" &&
          last &&
          last.packet.seq === packet.seq &&
          last.packet.kind === packet.kind &&
          last.packet.data.equals(packet.data)
        ) {
          await reply("Y", packet.seq, last.ack);
        } else {
          await reply("N", seq);
        }
        continue;
      }
      let ack = empty;
      if (stage === "initial" && packet.kind === "S") {
        const init = readInit(packet.data, "receive");
        remote = init.format;
        ack = init.answer;
        stage = "header";
      } else if (remote && stage === "header" && packet.kind === "F") {
        name = asName(decodeKermit(packet.data, remote.control, remote.eighth));
        stage = "data";
      } else if (remote && stage === "data" && packet.kind === "D") {
        const data = decodeKermit(packet.data, remote.control, remote.eighth);
        if (dataBytes + data.length > target.maximumBytes)
          throw new KermitError("KERMIT_DESTINATION_LIMIT");
        if (data.length) await target.append(data, options.signal);
        dataBytes += data.length;
        options.onProgress?.(dataBytes);
      } else if (stage === "data" && packet.kind === "Z") {
        if (packet.data.length) {
          throw new KermitError(
            packet.data.equals(Buffer.of(0x44))
              ? "KERMIT_PEER_STOPPED"
              : "KERMIT_BAD_PACKET",
          );
        }
        await target.finish(options.signal);
        stage = "close";
      } else if (
        stage === "close" &&
        packet.kind === "B" &&
        !packet.data.length
      ) {
        await reply("Y", seq);
        return { name, dataBytes };
      } else {
        throw new KermitError("KERMIT_UNSUPPORTED_PACKET");
      }
      await reply("Y", seq, ack);
      seq = sequenceAfter(seq);
      last = { packet, ack };
      failures = 0;
    }
    throw new KermitError("KERMIT_RETRY_LIMIT");
  } catch (cause) {
    options.signal.throwIfAborted();
    if (
      !(cause instanceof KermitError) ||
      cause.code !== "KERMIT_PEER_STOPPED"
    ) {
      await reply("E", seq).catch(() => undefined);
    }
    throw cause;
  }
}
