const nsPerMs = 1_000_000n;

function ceilDiv(value: bigint, divisor: bigint) {
  return (value + divisor - 1n) / divisor;
}

// 与 Host ChunkPacer 一致，首块已有足额信用。仅估算节流，不计实际写入耗时。
export function transferPacing(
  length: bigint,
  chunk: bigint,
  rate: bigint,
  intervalMs: bigint,
) {
  const chunks = ceilDiv(length, chunk);
  if (chunks <= 1n) return { chunks, delayMs: 0n };

  const intervalNs = intervalMs * nsPerMs;
  function waitNs(bytes: bigint) {
    const refillNs = ceilDiv(bytes * 1_000_000_000n, rate);
    return refillNs > intervalNs ? refillNs : intervalNs;
  }

  const lastBytes = length - (chunks - 1n) * chunk;
  const delayNs = (chunks - 2n) * waitNs(chunk) + waitNs(lastBytes);
  return { chunks, delayMs: ceilDiv(delayNs, nsPerMs) };
}
