import { expect, it } from "vitest";
import { ContractValidationError } from "@serial-workbench/contracts";
import { checkedFrames } from "./esp-trace-report";

const digest = "a".repeat(64);
const first = { pc: "0x400010ac", sp: "0x3ff00014" };
const second = { pc: "0x40000114", sp: "0x3ff00028" };
const trace = "Backtrace: 0x400010AC:0x3ff00014\t0x40000114:0x3ff00028";
const result = { status: "ok", elfSha256: digest, frames: [first, second] };
it("verifies the exact frame sequence before offering the crash record", () => {
  expect(checkedFrames(result, digest, trace)).toEqual(result.frames);
  expect(checkedFrames({ status: "invalid" }, digest, trace)).toBeUndefined();
  for (const frames of [
    [second, first],
    [first],
    [first, second, second],
    [{ ...first, pc: first.sp }, second],
    [first, { ...second, sp: first.sp }],
  ])
    expect(() => checkedFrames({ ...result, frames }, digest, trace)).toThrow(
      ContractValidationError,
    );
});
