import { deepEqual, equal, rejects } from "node:assert/strict";
import { test } from "node:test";
import { sendAscii } from "../packages/plugin-sdk/examples/reference-file-protocol/ascii.ts";

function fixture(input) {
  const sourceBytes = Buffer.from(input);
  const reads = [];
  const writes = [];
  return {
    reads,
    writes,
    source: {
      size: sourceBytes.length,
      async read(offset, length) {
        reads.push([offset, length]);
        return sourceBytes.subarray(offset, offset + length);
      },
    },
    channel: {
      async write(bytes) {
        writes.push(Buffer.from(bytes));
      },
    },
  };
}

function options(overrides = {}) {
  return {
    lineEnding: "preserve",
    bytesPerSecond: 65536,
    interLineMs: 0,
    signal: new AbortController().signal,
    ...overrides,
  };
}

test("preserves selected endings and normalizes mixed CR/LF across fixed-file reads", async () => {
  const prefix = "A".repeat(4095);
  const body = prefix + "\r\nB\rC\n\nD";
  for (const [lineEnding, output] of [
    ["preserve", body],
    ["lf", prefix + "\nB\nC\n\nD"],
    ["cr", prefix + "\rB\rC\r\rD"],
    ["crlf", prefix + "\r\nB\r\nC\r\n\r\nD"],
  ]) {
    const { channel, source, reads, writes } = fixture(body);
    const report = await sendAscii(
      channel,
      source,
      options({ lineEnding }),
      async () => {},
    );
    deepEqual(reads, [
      [0, 4096],
      [4096, body.length - 4096],
    ]);
    equal(Buffer.concat(writes).toString("ascii"), output);
    equal(report.outcome, "completed");
    equal(report.dataBytes, String(output.length));
    equal(report.peerAcknowledged, false);
    equal(
      writes.every((chunk) => chunk.length <= 257),
      true,
    );
  }
});

test("paces normalized wire bytes and waits only before another line or chunk", async () => {
  const { channel, source, writes } = fixture("A\nB\r\nC\r");
  const pauses = [];
  const progress = [];
  const result = await sendAscii(
    channel,
    source,
    options({
      lineEnding: "crlf",
      bytesPerSecond: 100,
      interLineMs: 50,
      onProgress: (bytes) => progress.push(bytes),
    }),
    async (ms) => pauses.push(ms),
  );
  deepEqual(
    writes.map((bytes) => bytes.toString("ascii")),
    ["A\r\n", "B\r\n", "C\r\n"],
  );
  deepEqual(pauses, [80, 80]);
  deepEqual(progress, [3, 6, 9]);
  deepEqual(result, {
    outcome: "completed",
    dataBytes: "9",
    peerAcknowledged: false,
  });
});

test("retains an exact source offset and confirmed prefix after a non-ASCII byte", async () => {
  const { channel, source, writes } = fixture([0x41, 0x0a, 0x42, 0x80, 0x43]);
  const report = await sendAscii(
    channel,
    source,
    options({ lineEnding: "crlf", interLineMs: 1 }),
    async () => {},
  );
  deepEqual(writes, [Buffer.from("A\r\n")]);
  deepEqual(report, {
    outcome: "failed",
    errorCode: "ASCII_NON_ASCII",
    sourceOffset: "3",
    dataBytes: "3",
    peerAcknowledged: false,
  });
});

test("cancels during pacing without a later write and handles a zero-byte file", async () => {
  const { channel, source, writes } = fixture("A\nB");
  const controller = new AbortController();
  await rejects(
    sendAscii(
      channel,
      source,
      options({ signal: controller.signal, interLineMs: 5_000 }),
      async () => {
        controller.abort();
      },
    ),
    { name: "AbortError" },
  );
  deepEqual(writes, [Buffer.from("A\n")]);
  const empty = fixture("");
  const report = await sendAscii(empty.channel, empty.source, options());
  deepEqual(empty.writes, []);
  equal(report.dataBytes, "0");
});
