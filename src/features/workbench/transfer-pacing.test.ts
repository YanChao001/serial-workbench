import { expect, it } from "vitest";
import { transferPacing } from "./transfer-pacing";

it("never delays the first chunk or adds a wait after the last write", () => {
  expect(transferPacing(0n, 4n, 1n, 500n)).toEqual({ chunks: 0n, delayMs: 0n });
  for (const length of [1n, 4n]) {
    expect(transferPacing(length, 4n, 1n, 500n)).toEqual({
      chunks: 1n,
      delayMs: 0n,
    });
  }
});

it("uses the larger of the refill and interval for each complete chunk", () => {
  expect(transferPacing(12n, 4n, 8n, 100n)).toEqual({
    chunks: 3n,
    delayMs: 1000n,
  });
  expect(transferPacing(12n, 4n, 8n, 600n)).toEqual({
    chunks: 3n,
    delayMs: 1200n,
  });
});

it("charges only the tail bytes, subject to the same minimum interval", () => {
  expect(transferPacing(9n, 4n, 8n, 0n)).toEqual({
    chunks: 3n,
    delayMs: 625n,
  });
  expect(transferPacing(9n, 4n, 8n, 250n)).toEqual({
    chunks: 3n,
    delayMs: 750n,
  });
});

it("rounds each refill up to nanoseconds but rounds milliseconds only once", () => {
  expect(transferPacing(4n, 1n, 3n, 0n).delayMs).toBe(1001n);
  expect(transferPacing(4n, 1n, 10_000n, 0n).delayMs).toBe(1n);
});

it("keeps the full u64 file length exact even with one-byte chunks", () => {
  const length = (1n << 64n) - 1n;
  expect(transferPacing(length, 1n, 1n, 2_147_483_647n)).toEqual({
    chunks: length,
    delayMs: 39_614_081_238_685_424_718_767_456_258n,
  });
});
