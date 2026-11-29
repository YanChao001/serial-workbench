import { deepEqual, equal, rejects } from "node:assert/strict";
import { test } from "node:test";
import {
  receiveXmodem,
  sendXmodem,
} from "../packages/plugin-sdk/examples/reference-file-protocol/xmodem.ts";

const CHR = 0x43;
const ACK = 6;
const NAK = 21;
const EOT = 4;
const CAN = 24;
const PAD = 26;
const options = () => ({
  signal: new AbortController().signal,
  timing: { handshakeMs: 100, replyMs: 100, frameIdleMs: 100 },
});

function referenceCheck(bytes, mode) {
  if (mode === "sum") {
    return [bytes.reduce((sum, byte) => sum + byte, 0) % 256];
  }
  let remainder = 0;
  for (const byte of bytes) {
    for (let position = 7; position >= 0; position--) {
      const quotient = ((byte >> position) & 1) ^ ((remainder >> 15) & 1);
      remainder = (remainder * 2) % 65536;
      if (quotient) remainder ^= 4129;
    }
  }
  return [Math.floor(remainder / 256), remainder % 256];
}

function referenceFrame(sequence, size, bytes, mode = "crc") {
  const payload = Buffer.alloc(size, PAD);
  Buffer.from(bytes).copy(payload);
  return Buffer.concat([
    Buffer.from([size === 1024 ? 2 : 1, sequence, 255 - sequence]),
    payload,
    Buffer.from(referenceCheck(payload, mode)),
  ]);
}

function peer(inbound, record = []) {
  const replies = [...inbound];
  const sent = [];
  return {
    sent,
    channel: {
      async read() {
        const next = replies.shift();
        return typeof next === "number" ? Buffer.of(next) : next;
      },
      async write(bytes) {
        sent.push(Buffer.from(bytes));
        record.push(bytes.length === 1 ? bytes[0] : [...bytes]);
      },
    },
  };
}

function source(bytes, reads) {
  return {
    size: bytes.length,
    async read(offset, length) {
      reads?.push([offset, length]);
      return bytes.subarray(offset, offset + length);
    },
  };
}

function destination(expectedBytes, maximumBytes = 4096, record = []) {
  const chunks = [];
  return {
    expectedBytes,
    maximumBytes,
    chunks,
    async append(bytes) {
      chunks.push(Buffer.from(bytes));
      record.push("append " + bytes.length);
    },
    async finish() {
      record.push("finish");
    },
  };
}

test("sends unchanged 1K retries and a 128-byte tail before EOT acknowledgement", async () => {
  const bytes = Buffer.alloc(1025).map((_, i) => i % 256);
  const remote = peer([CHR, NAK, ACK, ACK, NAK, ACK]);
  const reads = [];
  const progress = [];
  const report = await sendXmodem(remote.channel, source(bytes, reads), {
    ...options(),
    blockSize: 1024,
    onProgress: (count) => progress.push(count),
  });
  const first = referenceFrame(1, 1024, bytes.subarray(0, 1024));
  const last = referenceFrame(2, 128, bytes.subarray(1024));
  deepEqual(remote.sent, [first, first, last, Buffer.of(EOT), Buffer.of(EOT)]);
  deepEqual(reads, [
    [0, 1024],
    [1024, 1],
  ]);
  deepEqual(progress, [1024, 1025]);
  deepEqual(report, {
    check: "crc16",
    dataBytes: 1025,
    paddingBytes: 127,
    blocks: 2,
  });
});

test("honors checksum negotiation and keeps an isolated CAN byte as link noise", async () => {
  const bytes = Buffer.alloc(129, 0xff);
  const remote = peer([Buffer.of(CAN, NAK), ACK, ACK, ACK]);
  const report = await sendXmodem(remote.channel, source(bytes), {
    ...options(),
    blockSize: 1024,
  });
  deepEqual(remote.sent, [
    referenceFrame(1, 128, bytes.subarray(0, 128), "sum"),
    referenceFrame(2, 128, bytes.subarray(128), "sum"),
    Buffer.of(EOT),
  ]);
  equal(report.check, "checksum");
});

test("receives fragmented mixed blocks, rejects bad CRC and acknowledges a duplicate once", async () => {
  const bytes = Buffer.alloc(1027).map((_, i) => (i * 31) % 256);
  bytes.set([0, CAN, CAN, 0x0a, 0xff]);
  const first = referenceFrame(1, 1024, bytes.subarray(0, 1024));
  const wrong = Buffer.from(first);
  wrong[wrong.length - 1] ^= 1;
  const second = referenceFrame(2, 128, bytes.subarray(1024));
  const record = [];
  const remote = peer(
    [
      wrong.subarray(0, 2),
      wrong.subarray(2),
      first.subarray(0, 1),
      first.subarray(1, 961),
      first.subarray(961),
      first,
      Buffer.concat([second, Buffer.of(EOT)]),
    ],
    record,
  );
  const file = destination(bytes.length, 4096, record);
  const report = await receiveXmodem(remote.channel, file, options());
  deepEqual(Buffer.concat(file.chunks), bytes);
  deepEqual(record, [
    CHR,
    NAK,
    "append 1024",
    ACK,
    ACK,
    "append 3",
    ACK,
    "finish",
    ACK,
  ]);
  deepEqual(report, {
    check: "crc16",
    dataBytes: 1027,
    paddingBytes: 125,
    blocks: 2,
  });
});

test("receives a checksum-only peer and preserves the final binary padding when size is unknown", async () => {
  const bytes = Buffer.of(0, 10, PAD);
  const record = [];
  const remote = peer(
    [
      undefined,
      undefined,
      undefined,
      referenceFrame(1, 128, bytes, "sum"),
      EOT,
    ],
    record,
  );
  const file = destination(undefined, 128, record);
  const report = await receiveXmodem(remote.channel, file, options());
  deepEqual(file.chunks[0], Buffer.concat([bytes, Buffer.alloc(125, PAD)]));
  deepEqual(record, [CHR, CHR, CHR, NAK, "append 128", ACK, "finish", ACK]);
  deepEqual(report, {
    check: "checksum",
    dataBytes: 128,
    paddingBytes: 0,
    blocks: 1,
  });
});

test("accepts block-number wrap 255 to 0 and does not append a replayed block", async () => {
  const blocks = Array.from({ length: 257 }, (_, i) =>
    referenceFrame((i + 1) & 255, 128, Buffer.alloc(128, i & 255)),
  );
  const remote = peer([...blocks.slice(0, 256), blocks[255], blocks[256], EOT]);
  const file = destination(257 * 128, 257 * 128);
  const report = await receiveXmodem(remote.channel, file, options());
  equal(file.chunks.length, 257);
  equal(file.chunks[255][0], 255);
  equal(file.chunks[256][0], 0);
  equal(report.blocks, 257);
  equal(remote.sent.filter((entry) => entry[0] === ACK).length, 259);
});

test("local cancellation stops after the actual first write and peer cancel needs two controls", async () => {
  const controller = new AbortController();
  const reason = new Error("operator cancelled");
  const remote = peer([CHR]);
  const originalWrite = remote.channel.write;
  remote.channel.write = async (bytes) => {
    await originalWrite(bytes);
    controller.abort(reason);
  };
  await rejects(
    sendXmodem(remote.channel, source(Buffer.of(255)), {
      ...options(),
      signal: controller.signal,
      blockSize: 128,
    }),
    (error) => error === reason,
  );
  equal(remote.sent.length, 1);

  const stopping = peer([CHR, CAN, CAN]);
  await rejects(
    sendXmodem(stopping.channel, source(Buffer.of(255)), {
      ...options(),
      blockSize: 128,
    }),
    { code: "XMODEM_PEER_CANCELLED" },
  );
  equal(stopping.sent.length, 1);
});

test("ends a short or oversized receive without committing its file", async () => {
  const tooLarge = peer([referenceFrame(1, 128, Buffer.of(240))]);
  const file = destination(undefined, 127);
  await rejects(receiveXmodem(tooLarge.channel, file, options()), {
    code: "XMODEM_DESTINATION_LIMIT",
  });
  deepEqual(file.chunks, []);
  deepEqual(tooLarge.sent, [Buffer.of(CHR), Buffer.of(CAN, CAN)]);

  const record = [];
  const tooShort = peer([referenceFrame(1, 128, Buffer.of(42)), EOT], record);
  await rejects(
    receiveXmodem(tooShort.channel, destination(129, 256, record), options()),
    { code: "XMODEM_LENGTH_MISMATCH" },
  );
  deepEqual(record, [CHR, "append 128", ACK, [CAN, CAN]]);
});
