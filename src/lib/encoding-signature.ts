import type {
  EncodingCandidate,
  EncodingDetection,
} from "./encoding-detection";

export function pendingEncoding(sampleBytes: number): EncodingDetection {
  return {
    encoding: "utf-8",
    reason: "pending",
    confidence: 0,
    sampleBytes,
    candidates: [],
  };
}

// 空样本与字节序标记不需要统计识别库。样本中的每个字符代表一个字节。
export function encodingSignature(
  sample: string,
): EncodingDetection | undefined {
  if (!sample) return pendingEncoding(0);
  const encoding = sample.startsWith("\xff\xfe")
    ? "utf-16le"
    : sample.startsWith("\xfe\xff")
      ? "utf-16be"
      : sample.startsWith("\xef\xbb\xbf")
        ? "utf-8"
        : undefined;
  if (!encoding) return;
  const candidate: EncodingCandidate = {
    encoding,
    reason: "bom",
    confidence: 100,
  };
  return { ...candidate, sampleBytes: sample.length, candidates: [candidate] };
}
