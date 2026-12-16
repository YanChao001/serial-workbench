import { ContractValidationError } from "@serial-workbench/contracts";

export const espTracePackage = "swb.market.esp-backtrace";
export const espTraceAction = espTracePackage + ".convert";
type Frame = { pc: string; sp: string };

function isFrame(frame: unknown): frame is Frame {
  return (
    !!frame &&
    typeof frame === "object" &&
    "pc" in frame &&
    "sp" in frame &&
    typeof frame.pc === "string" &&
    typeof frame.sp === "string" &&
    /^0x[0-9a-f]{8}$/.test(frame.pc) &&
    /^0x[0-9a-f]{8}$/.test(frame.sp)
  );
}

export function checkedFrames(
  value: unknown,
  elfSha256: string,
  trace: string,
): Frame[] | undefined {
  if (!value || typeof value !== "object" || !("status" in value))
    throw new ContractValidationError();
  if (value.status === "invalid") return;
  if (
    value.status !== "ok" ||
    !("elfSha256" in value) ||
    value.elfSha256 !== elfSha256 ||
    !("frames" in value) ||
    !Array.isArray(value.frames)
  )
    throw new ContractValidationError();
  const frames: unknown[] = value.frames;
  // 除归档与操作归属外，逐帧核对导出地址确实来自本次提交的记录。
  if (
    !frames.length ||
    frames.length > 256 ||
    !frames.every(isFrame) ||
    frames.map(({ pc, sp }) => pc + ":" + sp).join(" ") !==
      trace
        .slice("Backtrace:".length)
        .trim()
        .toLowerCase()
        .replace(/[ \t]+/g, " ")
  )
    throw new ContractValidationError();
  return frames;
}
