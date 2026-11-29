import { deepEqual, equal, rejects, throws } from "node:assert/strict";
import { test } from "node:test";
import { crc32 } from "node:zlib";
import {
  receiveZmodem,
  sendZmodem,
  zmodemPrefixCrc,
} from "../packages/plugin-sdk/examples/reference-file-protocol/zmodem.ts";
import {
  encodeZHeader,
  encodeZPacket,
  zEnd,
  zFrame,
  ZmodemWire,
} from "../packages/plugin-sdk/examples/reference-file-protocol/zmodem-wire.ts";

const timeout = 150;

function wireFrom(chunks, signal = new AbortController().signal) {
  let index = 0;
  const written = [];
  const channel = {
    async read() {
      return chunks[index++];
    },
    async write(bytes) {
      written.push(Buffer.from(bytes));
    },
  };
  return { wire: new ZmodemWire(channel, signal), written, channel };
}

function crc16(bytes) {
  let division = 0;
  for (const byte of bytes) {
    for (let mask = 128; mask; mask >>= 1) {
      const subtract = Boolean(byte & mask) !== Boolean(division & 32768);
      division = ((division << 1) ^ (subtract ? 4129 : 0)) & 65535;
    }
  }
  return [division >> 8, division & 255];
}

function quote(bytes) {
  const wire = [];
  for (const byte of bytes) {
    if ([0x10, 0x11, 0x13, 0x18, 0x90, 0x91, 0x93].includes(byte))
      wire.push(0x18, byte ^ 0x40);
    else wire.push(byte);
  }
  return Buffer.from(wire);
}

function referenceChecksum(data, mode) {
  if (mode === "crc16") return Buffer.from(crc16(data));
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32LE(crc32(data));
  return bytes;
}

function referenceBinaryHeader(type, value, mode) {
  const data = Buffer.of(type, 0, 0, 0, 0);
  data.writeUInt32LE(value, 1);
  return Buffer.concat([
    Buffer.of(42, 24, mode === "crc16" ? 65 : 67),
    quote(Buffer.concat([data, referenceChecksum(data, mode)])),
  ]);
}

function referenceHexHeader(type, value = 0) {
  const data = Buffer.of(type, 0, 0, 0, 0);
  data.writeUInt32LE(value, 1);
  return Buffer.concat([
    Buffer.from("**\x18B"),
    Buffer.from(
      data.toString("hex") + Buffer.from(crc16(data)).toString("hex"),
    ),
    Buffer.of(13, 0x8a),
  ]);
}

function referencePacket(bytes, end, mode) {
  const covered = Buffer.concat([bytes, Buffer.of(end)]);
  const result = [
    quote(bytes),
    Buffer.of(24, end),
    quote(referenceChecksum(covered, mode)),
  ];
  if (end === zEnd.ZCRCW) result.push(Buffer.of(0x11));
  return Buffer.concat(result);
}

test("encodes the exact hex resume request and accepts its parity-marked line ending", async () => {
  const value = 0x02030401;
  const header = Buffer.from(encodeZHeader(zFrame.ZRPOS, value, "hex"));
  const data = Buffer.of(9, 1, 4, 3, 2);
  const text =
    "**\x18B" + data.toString("hex") + Buffer.from(crc16(data)).toString("hex");
  deepEqual(header, Buffer.from(text + "\r\n\x11"));
  const altered = Buffer.concat([Buffer.from(text), Buffer.of(13, 0x8a, 0x11)]);
  const { wire } = wireFrom([
    Buffer.of(0xff, 0x78),
    altered.subarray(0, 7),
    altered.subarray(7),
  ]);
  deepEqual(await wire.readHeader(timeout), {
    type: zFrame.ZRPOS,
    value,
    encoding: "hex",
  });
  equal(await wire.readHeader(timeout), undefined);
});

test("reads both binary check formats from an independent byte encoder", async () => {
  const value = 0x98111300;
  for (const encoding of ["crc16", "crc32"]) {
    const frame = referenceBinaryHeader(zFrame.ZDATA, value, encoding);
    const { wire } = wireFrom([...frame].map((byte) => Buffer.of(byte)));
    deepEqual(await wire.readHeader(timeout), {
      type: zFrame.ZDATA,
      value,
      encoding,
    });
  }
});

test("preserves all byte values, tolerates unquoted flow control and chains subpackets", async () => {
  const first = Uint8Array.from({ length: 256 }, (_, index) => index);
  const second = Uint8Array.of(0x18, 0x11, 0x13, 0x7f, 0xff);
  for (const encoding of ["crc16", "crc32"]) {
    const header = encodeZHeader(zFrame.ZDATA, 0, encoding);
    const a = encodeZPacket(first, zEnd.ZCRCG, encoding);
    const b = encodeZPacket(second, zEnd.ZCRCW, encoding);
    const next = encodeZHeader(
      zFrame.ZEOF,
      first.length + second.length,
      "hex",
    );
    const chunks = [
      header,
      a.subarray(0, 1),
      Uint8Array.of(0x11, 0x93),
      a.subarray(1, a.length - 1),
      a.subarray(a.length - 1),
      Uint8Array.of(0x91),
      b,
      next,
    ];
    const { wire } = wireFrom(chunks);
    deepEqual(await wire.readHeader(timeout), {
      type: zFrame.ZDATA,
      value: 0,
      encoding,
    });
    deepEqual(await wire.readPacket(encoding, timeout), {
      bytes: first,
      end: zEnd.ZCRCG,
    });
    deepEqual(await wire.readPacket(encoding, timeout), {
      bytes: second,
      end: zEnd.ZCRCW,
    });
    deepEqual(await wire.readHeader(timeout), {
      type: zFrame.ZEOF,
      value: first.length + second.length,
      encoding: "hex",
    });
  }
});

test("validates CRC-32 in the independent little-endian checksum order", async () => {
  const payload = Buffer.from("123456789");
  for (const mode of ["crc16", "crc32"]) {
    const frame = referencePacket(payload, zEnd.ZCRCQ, mode);
    const { wire } = wireFrom([frame]);
    deepEqual(await wire.readPacket(mode, timeout), {
      bytes: Uint8Array.from(payload),
      end: zEnd.ZCRCQ,
    });
  }
});

test("rejects damaged headers and packets while resynchronizing to the next valid header", async () => {
  const badHeader = referenceBinaryHeader(zFrame.ZDATA, 0, "crc16");
  badHeader[badHeader.length - 1] ^= 1;
  const badPacket = referencePacket(
    Buffer.from("payload"),
    zEnd.ZCRCE,
    "crc32",
  );
  badPacket[0] ^= 1;
  const valid = encodeZHeader(zFrame.ZRPOS, 1024, "hex");
  const headers = wireFrom([badHeader, valid]).wire;
  await rejects(headers.readHeader(timeout), { code: "ZMODEM_BAD_CHECK" });
  deepEqual(await headers.readHeader(timeout), {
    type: zFrame.ZRPOS,
    value: 1024,
    encoding: "hex",
  });
  const packets = wireFrom([badPacket, valid]).wire;
  await rejects(packets.readPacket("crc32", timeout), {
    code: "ZMODEM_BAD_CHECK",
  });
  deepEqual(await packets.readHeader(timeout), {
    type: zFrame.ZRPOS,
    value: 1024,
    encoding: "hex",
  });
});

test("observes five raw consecutive CAN characters across chunks and honours local abort", async () => {
  const leading = [
    Buffer.of(24, 24, 24, 24, 0x11),
    Buffer.of(24, 24),
    Buffer.of(24, 24),
    Buffer.of(24),
  ];
  await rejects(wireFrom(leading).wire.readHeader(timeout), {
    code: "ZMODEM_PEER_CANCELLED",
  });
  const controller = new AbortController();
  const { wire, written } = wireFrom([], controller.signal);
  const reason = new Error("cancelled");
  controller.abort(reason);
  throws(() => wire.write(Buffer.of(24)), reason);
  equal(written.length, 0);
  await rejects(wire.readHeader(timeout), reason);
});

test("bounds packets, rejects incomplete frames and recognizes over-and-out across records", async () => {
  const packet = encodeZPacket(Uint8Array.of(0x30, 0x31), zEnd.ZCRCE, "crc16");
  await rejects(wireFrom([packet]).wire.readPacket("crc16", timeout, 1), {
    code: "ZMODEM_PACKET_LIMIT",
  });
  const incomplete = encodeZHeader(zFrame.ZACK, 3, "hex").subarray(0, 6);
  await rejects(wireFrom([incomplete]).wire.readHeader(timeout), {
    code: "ZMODEM_TIMEOUT",
  });
  equal(
    await wireFrom([
      Buffer.of(0x4f),
      Buffer.of(0x11, 0x4f),
    ]).wire.readOverAndOut(timeout),
    true,
  );
});

function options(signal = new AbortController().signal) {
  return { signal, waitMs: timeout, attempts: 5 };
}

function source(bytes, reads = []) {
  return {
    name: "payload.bin",
    size: bytes.length,
    async read(offset, length) {
      reads.push([offset, length]);
      return bytes.subarray(offset, offset + length);
    },
  };
}

function offered(name, size, encoding = "crc32") {
  return [
    referenceBinaryHeader(zFrame.ZFILE, 0x01000000, encoding),
    referencePacket(
      Buffer.from(name + "\0" + size + "\0"),
      zEnd.ZCRCW,
      encoding,
    ),
  ];
}

async function expectNext(wire, type, value, encoding = "hex") {
  deepEqual(await wire.readHeader(timeout), { type, value, encoding });
}

test("sends a bounded binary window, answers prefix CRC and restarts at the peer's exact position", async () => {
  const bytes = Buffer.alloc(140).map((_, index) => (index * 97) & 0xff);
  const remote = wireFrom([
    referenceHexHeader(zFrame.ZRINIT, 0x21000080),
    referenceHexHeader(zFrame.ZCRC, 4),
    referenceHexHeader(zFrame.ZRPOS, 4),
    referenceHexHeader(zFrame.ZRPOS, 4),
    referenceHexHeader(zFrame.ZACK, 132),
    referenceHexHeader(zFrame.ZACK, 140),
    referenceHexHeader(zFrame.ZRINIT, 0x21000080),
    referenceHexHeader(zFrame.ZFIN),
  ]);
  const reads = [];
  const progress = [];
  const report = await sendZmodem(remote.channel, source(bytes, reads), {
    ...options(),
    onProgress: (value) => progress.push(value),
  });
  deepEqual(report, { name: "payload.bin", dataBytes: 140, resumedFrom: 4 });
  deepEqual(reads, [
    [0, 4],
    [4, 128],
    [4, 128],
    [132, 8],
  ]);
  deepEqual(progress, [4, 132, 140]);
  const actual = wireFrom(remote.written).wire;
  await expectNext(actual, zFrame.ZRQINIT, 0);
  await expectNext(actual, zFrame.ZFILE, 0x01000000, "crc32");
  const metadata = await actual.readPacket("crc32", timeout);
  equal(Buffer.from(metadata.bytes).toString(), "payload.bin\0" + "140\0");
  await expectNext(actual, zFrame.ZCRC, crc32(bytes.subarray(0, 4)));
  for (const offset of [4, 4, 132]) {
    await expectNext(actual, zFrame.ZDATA, offset, "crc32");
    const packet = await actual.readPacket("crc32", timeout);
    equal(packet.end, zEnd.ZCRCW);
    deepEqual(
      Buffer.from(packet.bytes),
      bytes.subarray(offset, Math.min(140, offset + 128)),
    );
  }
  await expectNext(actual, zFrame.ZEOF, 140);
  await expectNext(actual, zFrame.ZFIN, 0);
  equal(await actual.readOverAndOut(timeout), true);
});

test("computes the full prefix CRC incrementally across Host-sized read ranges", async () => {
  const bytes = Buffer.alloc(3051).map((_, index) => (index * 13) & 0xff);
  const reads = [];
  equal(
    await zmodemPrefixCrc(source(bytes, reads), 2777, options().signal),
    crc32(bytes.subarray(0, 2777)),
  );
  deepEqual(reads, [
    [0, 1024],
    [1024, 1024],
    [2048, 729],
  ]);
});

test("validates a selected prefix, requests only missing bytes and acknowledges after publication", async () => {
  const prefix = Buffer.of(0x18, 0x93, 0xff);
  const bytes = Buffer.concat([prefix, Buffer.of(2, 3, 4, 5)]);
  const faulty = referencePacket(bytes.subarray(5), zEnd.ZCRCW, "crc32");
  faulty[0] ^= 1;
  const remote = wireFrom([
    ...offered("payload.bin", bytes.length),
    referenceHexHeader(zFrame.ZCRC, crc32(prefix)),
    referenceBinaryHeader(zFrame.ZDATA, 3, "crc32"),
    referencePacket(bytes.subarray(3, 5), zEnd.ZCRCG, "crc32"),
    faulty,
    referenceBinaryHeader(zFrame.ZDATA, 5, "crc32"),
    referencePacket(bytes.subarray(5), zEnd.ZCRCW, "crc32"),
    referenceHexHeader(zFrame.ZEOF, bytes.length),
    referenceHexHeader(zFrame.ZFIN),
    Buffer.from("O"),
    Buffer.from("O"),
  ]);
  const saved = [];
  const progress = [];
  const report = await receiveZmodem(
    remote.channel,
    {
      maximumBytes: 1024,
      async prepare(file) {
        deepEqual(file, { name: "payload.bin", size: 7 });
        return {
          prefix: { length: 3, crc: crc32(prefix) },
          async open(position) {
            equal(position, 3);
            saved.push(prefix);
            return {
              async append(bytes) {
                saved.push(Buffer.from(bytes));
              },
              async finish() {
                equal(remote.written.length, 5);
              },
            };
          },
        };
      },
    },
    { ...options(), onProgress: (value) => progress.push(value) },
  );
  deepEqual(report, { name: "payload.bin", dataBytes: 7, resumedFrom: 3 });
  deepEqual(Buffer.concat(saved), bytes);
  deepEqual(progress, [3, 5, 7]);
  const actual = wireFrom(remote.written).wire;
  await expectNext(actual, zFrame.ZRINIT, 0x21000400);
  await expectNext(actual, zFrame.ZCRC, 3);
  await expectNext(actual, zFrame.ZRPOS, 3);
  await expectNext(actual, zFrame.ZRPOS, 5);
  await expectNext(actual, zFrame.ZACK, 7);
  await expectNext(actual, zFrame.ZRINIT, 0x21000400);
  await expectNext(actual, zFrame.ZFIN, 0);
});

test("falls back to offset zero on a wrong prefix CRC and publishes only once after a duplicate EOF", async () => {
  const bytes = Buffer.of(0x18, 0x42, 0x43);
  const remote = wireFrom([
    ...offered("payload.bin", bytes.length, "crc16"),
    referenceHexHeader(zFrame.ZCRC, 1),
    referenceBinaryHeader(zFrame.ZDATA, 0, "crc16"),
    referencePacket(bytes, zEnd.ZCRCE, "crc16"),
    referenceHexHeader(zFrame.ZEOF, bytes.length),
    referenceHexHeader(zFrame.ZEOF, bytes.length),
    referenceHexHeader(zFrame.ZFIN),
    Buffer.from("OO"),
  ]);
  let publications = 0;
  const report = await receiveZmodem(
    remote.channel,
    {
      maximumBytes: 10,
      async prepare() {
        return {
          prefix: { length: 2, crc: 2 },
          async open(position) {
            equal(position, 0);
            return {
              async append(received) {
                deepEqual(Buffer.from(received), bytes);
              },
              async finish() {
                publications++;
              },
            };
          },
        };
      },
    },
    options(),
  );
  equal(report.resumedFrom, 0);
  equal(publications, 1);
  const actual = wireFrom(remote.written).wire;
  await expectNext(actual, zFrame.ZRINIT, 0x21000400);
  await expectNext(actual, zFrame.ZCRC, 2);
  await expectNext(actual, zFrame.ZRPOS, 0);
  await expectNext(actual, zFrame.ZRINIT, 0x21000400);
  await expectNext(actual, zFrame.ZRINIT, 0x21000400);
  await expectNext(actual, zFrame.ZFIN, 0);
});

test("rejects a command frame before opening any file", async () => {
  const remote = wireFrom([referenceBinaryHeader(zFrame.ZCOMMAND, 0, "crc32")]);
  let opened = 0;
  await rejects(
    receiveZmodem(
      remote.channel,
      {
        maximumBytes: 100,
        async prepare() {
          opened++;
        },
      },
      options(),
    ),
    { code: "ZMODEM_UNSUPPORTED_FRAME" },
  );
  equal(opened, 0);
  const actual = wireFrom(remote.written).wire;
  await expectNext(actual, zFrame.ZRINIT, 0x21000400);
  await expectNext(actual, zFrame.ZFERR, 0);
});
