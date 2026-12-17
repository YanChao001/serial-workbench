import { expect, it } from "vitest";
import { alignWaveform } from "./uart-waveform-alignment";

const clock = {
  startTick: "-10",
  endTick: "20",
  tickFs: "1000000",
  tickDivisor: "3",
  channels: ["RX"],
};
const pair = {
  clockId: "host",
  tickA: "-5",
  tickB: "5",
  nsA: "18446744073709551610",
  nsB: "18446744073709551615",
};
it("interpolates signed capture ticks without rounding u64 anchors or extrapolating", () => {
  const result = alignWaveform(clock, pair);
  expect(result?.deltaNs).toBe("2");
  expect(result?.estimate("-6")).toBeUndefined();
  expect(result?.estimate("-5")).toBe(pair.nsA);
  expect(result?.estimate("0")).toBe("18446744073709551613");
  expect(result?.estimate("5")).toBe(pair.nsB);
  expect(result?.estimate("6")).toBeUndefined();
});
it("distinguishes incomplete markers from invalid capture or clock ranges", () => {
  expect(alignWaveform(clock, { ...pair, clockId: " " })).toBeUndefined();
  for (const changes of [
    { tickA: "-11" },
    { tickB: "21" },
    { tickB: "-5" },
    { tickA: "6" },
    { tickA: "1.0" },
    { nsA: "-1" },
    { nsB: pair.nsA },
    { nsB: "18446744073709551616" },
  ]) {
    expect(alignWaveform(clock, { ...pair, ...changes })).toBeNull();
  }
});
