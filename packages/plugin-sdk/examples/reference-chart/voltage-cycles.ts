import type { VoltageWindow } from "./sample-window.ts";
import { windowStatistics } from "./window-statistics.ts";

type Sample = VoltageWindow["samples"][number];
type Cycle = { position: bigint; readings: (Sample | undefined)[] };

// 缺口和裁窗都不改变通道相位。只为有读数的轮次分配空间。
export function voltageCycles(
  samples: VoltageWindow["samples"],
  count: number,
) {
  const width = BigInt(count);
  const cycles: Cycle[] = [];
  for (const sample of samples) {
    const index = BigInt(sample.position) - 1n;
    const position = index / width + 1n;
    let cycle = cycles.at(-1);
    if (cycle?.position !== position) {
      cycle = {
        position,
        readings: Array<Sample | undefined>(count).fill(undefined),
      };
      cycles.push(cycle);
    }
    cycle.readings[Number(index % width)] = sample;
  }
  return cycles;
}

export function channelStatistics(
  cycles: ReturnType<typeof voltageCycles>,
  count: number,
  channel: number,
  first: bigint,
  last: bigint,
) {
  const values: number[] = [];
  for (const cycle of cycles) {
    const sample = cycle.readings[channel];
    if (sample) values.push(sample.voltage);
  }
  // 对窗口两端的不完整轮次，只计入已到达且未过期的槽位。
  const through = (position: bigint) =>
    (position + BigInt(count - channel - 1)) / BigInt(count);
  return windowStatistics(values, through(last) - through(first - 1n));
}
