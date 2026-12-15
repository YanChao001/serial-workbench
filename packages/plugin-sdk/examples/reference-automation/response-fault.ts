import {
  repeatSendFrameBytes,
  repeatSendLimits,
} from "./repeat-send-settings.ts";

export type ResponseFault =
  | { kind: "flip"; byte: number; bit: number }
  | { kind: "checksum"; byte: number }
  | { kind: "drop" }
  | { kind: "delay"; milliseconds: number }
  | { kind: "duplicate" };

export const responseFaultMaxDelayMs = 120_000;

function checkRange(value: number, min: number, max: number) {
  if (!Number.isInteger(value) || value < min || value > max)
    throw new RangeError("Invalid response fault parameter");
}

// 只模拟一轮期望应答，时间相对本次写入。重复和迟到描述夹具输出，不代表设备状态。
export function simulateResponseFault(
  expected: Uint8Array,
  timeoutMs: number,
  fault: ResponseFault,
): {
  frames: { atMs: number; bytes: Uint8Array }[];
  outcome: "matched" | "mismatch" | "timeout" | "duplicate" | "late";
} {
  checkRange(expected.length, 1, repeatSendFrameBytes);
  checkRange(timeoutMs, ...repeatSendLimits.responseTimeoutMs);
  const frame = (atMs = 0) => ({ atMs, bytes: new Uint8Array(expected) });
  switch (fault.kind) {
    case "drop":
      return { frames: [], outcome: "timeout" };
    case "duplicate":
      return { frames: [frame(), frame()], outcome: "duplicate" };
    case "delay":
      checkRange(fault.milliseconds, 0, responseFaultMaxDelayMs);
      return {
        frames: [frame(fault.milliseconds)],
        outcome: fault.milliseconds <= timeoutMs ? "matched" : "late",
      };
    case "flip":
    case "checksum": {
      checkRange(fault.byte, 0, expected.length - 1);
      if (fault.kind === "flip") checkRange(fault.bit, 0, 7);
      const changed = frame();
      const mask = fault.kind === "flip" ? 1 << fault.bit : 0xff;
      changed.bytes[fault.byte] = expected[fault.byte]! ^ mask;
      return { frames: [changed], outcome: "mismatch" };
    }
  }
}
