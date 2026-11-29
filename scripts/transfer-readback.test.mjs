import { deepEqual, equal, rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { digestReadback } from "../packages/plugin-sdk/examples/reference-file-protocol/readback-digest.ts";

function source(bytes) {
  const input = Buffer.from(bytes);
  return {
    size: input.length,
    async read(offset, length) {
      return input.subarray(offset, offset + length);
    },
  };
}

test("digests the same bytes with the selected standard MD5, SHA-256 or CRC-32", async () => {
  const signal = new AbortController().signal;
  const input = source("123456789");
  for (const [algorithm, digest] of [
    ["md5", "25f9e794323b453885f5181f1b624d0b"],
    [
      "sha256",
      "15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225",
    ],
    ["crc32", "cbf43926"],
  ]) {
    deepEqual(await digestReadback(input, algorithm, signal), {
      bytes: "9",
      digest,
    });
  }
  deepEqual(await digestReadback(source(""), "crc32", signal), {
    bytes: "0",
    digest: "00000000",
  });
});

test("reads the full fixed range in bounded blocks and keeps exact progress", async () => {
  const bytes = Buffer.alloc(9000, 255);
  bytes[4096] = 0;
  const progress = [];
  const reads = [];
  const result = await digestReadback(
    {
      size: bytes.length,
      async read(offset, length) {
        reads.push([offset, length]);
        return bytes.subarray(offset, offset + length);
      },
    },
    "sha256",
    new AbortController().signal,
    (offset) => progress.push(offset),
  );
  deepEqual(reads, [
    [0, 4096],
    [4096, 4096],
    [8192, 808],
  ]);
  deepEqual(progress, [4096, 8192, 9000]);
  equal(result.digest, createHash("sha256").update(bytes).digest("hex"));
});

test("produces no digest after a short read or cancellation", async () => {
  const signal = new AbortController().signal;
  await rejects(
    digestReadback(
      {
        size: 4,
        async read() {
          return Buffer.alloc(3);
        },
      },
      "crc32",
      signal,
    ),
    /Incomplete/,
  );
  const cancelled = new AbortController();
  await rejects(
    digestReadback(
      {
        size: 4097,
        async read(_offset, length) {
          cancelled.abort();
          return Buffer.alloc(length);
        },
      },
      "md5",
      cancelled.signal,
    ),
    { name: "AbortError" },
  );
});
