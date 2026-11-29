import { deepEqual, equal, rejects } from "node:assert/strict";
import { test } from "node:test";
import {
  receiveYmodem,
  sendYmodem,
} from "../packages/plugin-sdk/examples/reference-file-protocol/ymodem.ts";

const C = 0x43;
const ACK = 0x06;
const NAK = 0x15;
const CAN = 0x18;
const EOT = 0x04;
const settings = (signal = new AbortController().signal) => ({
  signal,
  timing: { handshakeMs: 100, frameIdleMs: 100, replyMs: 100 },
  maximumFiles: 4,
  maximumFileBytes: 4096,
  maximumBatchBytes: 8192,
});

function frame(number, size, bytes, padding = 0x1a, sumOnly = false) {
  const payload = Buffer.alloc(size, padding);
  Buffer.from(bytes).copy(payload);
  let crc = 0;
  for (const byte of payload) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++)
      crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  const suffix = sumOnly
    ? [payload.reduce((sum, byte) => sum + byte, 0) & 0xff]
    : [crc >> 8, crc & 0xff];
  return Buffer.concat([
    Buffer.of(size === 128 ? 1 : 2, number, number ^ 0xff),
    payload,
    Buffer.from(suffix),
  ]);
}

function header(text, size = 128) {
  return frame(0, size, text, 0);
}

function scriptedPeer(inbound, timeline = []) {
  let next = 0;
  const written = [];
  return {
    written,
    channel: {
      async read() {
        const item = inbound[next++];
        return typeof item === "number" ? Buffer.of(item) : item;
      },
      async write(bytes) {
        written.push(Buffer.from(bytes));
        timeline.push([...bytes]);
      },
    },
    remaining: () => inbound.length - next,
  };
}

function localFile(name, bytes) {
  return {
    name,
    async open() {
      return {
        size: bytes.length,
        async read(offset, length) {
          return bytes.subarray(offset, offset + length);
        },
      };
    },
  };
}

test("sends two named files, retries the original header and data, and ends with an empty header", async () => {
  const first = Buffer.alloc(1025).map((_, index) => (index * 73) & 0xff);
  const name = "long-" + "a".repeat(125) + ".bin";
  const remote = scriptedPeer([
    C,
    NAK,
    Buffer.of(ACK, C),
    NAK,
    ACK,
    ACK,
    NAK,
    Buffer.of(ACK, C),
    Buffer.of(ACK, C),
    NAK,
    Buffer.of(ACK, C),
    ACK,
  ]);
  const progress = [];
  const report = await sendYmodem(
    remote.channel,
    [localFile(name, first), localFile("empty.bin", Buffer.alloc(0))],
    {
      ...settings(),
      blockSize: 1024,
      onProgress: (bytes) => progress.push(bytes),
    },
  );
  const metadata = header(name + "\0" + first.length + "\0", 1024);
  const firstData = frame(1, 1024, first.subarray(0, 1024));
  const lastData = frame(2, 128, first.subarray(1024));
  deepEqual(remote.written, [
    metadata,
    metadata,
    firstData,
    firstData,
    lastData,
    Buffer.of(EOT),
    Buffer.of(EOT),
    header("empty.bin\0" + "0\0"),
    Buffer.of(EOT),
    Buffer.of(EOT),
    header(""),
  ]);
  deepEqual(progress, [1024, 1025]);
  deepEqual(
    report.files.map(({ name: file, dataBytes }) => [file, dataBytes]),
    [
      [name, 1025],
      ["empty.bin", 0],
    ],
  );
  equal(remote.remaining(), 0);
  equal(report.dataBytes, 1025);
});

test("receives a fragmented batch with duplicate headers, data and EOT and publishes once per file", async () => {
  const bytes = Buffer.alloc(1025).map((_, index) => (index * 19) & 0xff);
  const metadata = header("one.bin\0" + "1025 0 100644\0");
  const bad = Buffer.from(metadata);
  bad[bad.length - 1] ^= 1;
  const first = frame(1, 1024, bytes.subarray(0, 1024));
  const last = frame(2, 128, bytes.subarray(1024));
  const events = [];
  const remote = scriptedPeer(
    [
      bad,
      metadata.subarray(0, 20),
      metadata.subarray(20),
      metadata,
      first,
      first,
      last,
      EOT,
      EOT,
      EOT,
      header("empty.bin\0" + "0\0"),
      EOT,
      EOT,
      header(""),
    ],
    events,
  );
  const saved = new Map();
  const report = await receiveYmodem(
    remote.channel,
    async ({ name, size }) => {
      events.push(["open", name, size]);
      const chunks = [];
      return {
        async append(chunk) {
          chunks.push(Buffer.from(chunk));
        },
        async finish() {
          events.push(["publish", name]);
          saved.set(name, Buffer.concat(chunks));
        },
      };
    },
    settings(),
  );
  deepEqual(events, [
    [C],
    [NAK],
    ["open", "one.bin", 1025],
    [ACK, C],
    [ACK, C],
    [ACK],
    [ACK],
    [ACK],
    [NAK],
    ["publish", "one.bin"],
    [ACK, C],
    [ACK, C],
    ["open", "empty.bin", 0],
    [ACK, C],
    [NAK],
    ["publish", "empty.bin"],
    [ACK, C],
    [ACK],
  ]);
  deepEqual(saved.get("one.bin"), bytes);
  deepEqual(saved.get("empty.bin"), Buffer.alloc(0));
  equal(report.dataBytes, 1025);
  equal(report.files[0].paddingBytes, 127);
});

test("preserves the binary tail when an older sender omits the optional length", async () => {
  const remote = scriptedPeer([
    header("unknown.bin"),
    frame(1, 128, [0, 26, 255]),
    EOT,
    EOT,
    header(""),
  ]);
  const chunks = [];
  const report = await receiveYmodem(
    remote.channel,
    async ({ size }) => {
      equal(size, undefined);
      return {
        async append(bytes) {
          chunks.push(Buffer.from(bytes));
        },
        async finish() {},
      };
    },
    settings(),
  );
  const expected = Buffer.alloc(128, 0x1a);
  expected.set([0, 26, 255]);
  deepEqual(Buffer.concat(chunks), expected);
  equal(report.dataBytes, 128);
});

test("sends an empty batch and honors a peer's checksum selection for its terminating header", async () => {
  const remote = scriptedPeer([NAK, ACK]);
  const report = await sendYmodem(remote.channel, [], {
    ...settings(),
    blockSize: 128,
  });
  deepEqual(remote.written, [frame(0, 128, [], 0, true)]);
  deepEqual(report, { files: [], dataBytes: 0 });
});

test("accepts a checksum-only 1K filename header before negotiating CRC for file data", async () => {
  const name = "long-" + "b".repeat(125) + ".bin";
  const remote = scriptedPeer([
    undefined,
    undefined,
    undefined,
    frame(0, 1024, name + "\0" + "0\0", 0, true),
    EOT,
    EOT,
    header(""),
  ]);
  const report = await receiveYmodem(
    remote.channel,
    async (received) => {
      deepEqual(received, { name, size: 0 });
      return {
        async append() {
          throw new Error("Unexpected data for an empty file");
        },
        async finish() {},
      };
    },
    settings(),
  );
  deepEqual(remote.written.slice(0, 5), [
    Buffer.of(C),
    Buffer.of(C),
    Buffer.of(C),
    Buffer.of(NAK),
    Buffer.of(ACK, C),
  ]);
  equal(report.files[0].check, "crc16");
});

test("rejects path names, malformed length and excess size before creating a destination", async () => {
  const cases = [
    ["../outside.bin\0" + "1", "YMODEM_FILE_NAME"],
    ["subdir/file.bin\0" + "1", "YMODEM_FILE_NAME"],
    ["COM1.bin\0" + "1", "YMODEM_FILE_NAME"],
    ["a.bin:stream\0" + "1", "YMODEM_FILE_NAME"],
    ["firmware.bin\0x", "YMODEM_HEADER"],
    ["oversize.bin\0" + "4097", "YMODEM_BATCH_LIMIT"],
  ];
  for (const [text, code] of cases) {
    const remote = scriptedPeer([header(text)]);
    let opened = 0;
    await rejects(
      receiveYmodem(
        remote.channel,
        async () => {
          opened++;
        },
        settings(),
      ),
      { code },
    );
    equal(opened, 0);
    deepEqual(remote.written, [Buffer.of(C), Buffer.of(CAN, CAN)]);
  }
});

test("cancelling a second file preserves the first publication and stops the active file before ACK", async () => {
  const controller = new AbortController();
  const reason = new Error("stop second");
  const remote = scriptedPeer([
    header("first.bin\0" + "0"),
    EOT,
    EOT,
    header("second.bin\0" + "3"),
    frame(1, 128, [0, 1, 2]),
  ]);
  const saved = [];
  await rejects(
    receiveYmodem(
      remote.channel,
      async ({ name }) => ({
        async append() {
          if (name === "second.bin") controller.abort(reason);
        },
        async finish() {
          saved.push(name);
        },
      }),
      settings(controller.signal),
    ),
    reason,
  );
  deepEqual(saved, ["first.bin"]);
  deepEqual(
    remote.written.map((item) => [...item]),
    [[C], [ACK, C], [NAK], [ACK, C], [ACK, C]],
  );
});
