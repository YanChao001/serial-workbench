/// <reference lib="dom" />
import type { DerivedReadResult } from "@serial-workbench/contracts";
import { sampleStatistics } from "./sample-statistics.ts";

const limit = 128;
type Point = { position: string; voltage: number };

// Neumaier 补偿求和保留正负大值抵消后的小信号。只有可能溢出时才按二的幂缩小，
// 避免除以峰值使另一数量级的样本提前下溢。
function compensatedMean(values: readonly number[], peak: number) {
  const divisor =
    peak > Number.MAX_VALUE / values.length
      ? 2 ** Math.ceil(Math.log2(values.length))
      : 1;
  let sum = 0;
  let correction = 0;
  for (const value of values) {
    const term = value / divisor;
    const next = sum + term;
    correction +=
      Math.abs(sum) >= Math.abs(term) ? sum - next + term : term - next + sum;
    sum = next;
  }
  return (sum + correction) / (values.length / divisor);
}

export class VoltageWindow {
  readonly samples: Point[] = [];
  firstPosition = 1n;
  lastPosition = 0n;

  get expectedCount() {
    return this.lastPosition - this.firstPosition + 1n;
  }

  statistics() {
    const values = this.samples.map(({ voltage }) => voltage);
    const result = sampleStatistics(values, this.expectedCount);
    const { metrics } = result;
    // 0.1.3 仍依赖原统计模块。仅在当前视图修正可能相消的均值。
    if (metrics && metrics.minimum < 0 && metrics.maximum > 0) {
      metrics.average = compensatedMean(
        values,
        Math.max(-metrics.minimum, metrics.maximum),
      );
    }
    return result;
  }

  append(
    page: Pick<DerivedReadResult, "samples" | "nextPosition">,
    table: HTMLTableSectionElement,
    formatVoltage: (value: number) => string,
  ) {
    // 无效点也占据派生序号。只有实际淘汰过有效点时才移动统计起点。
    this.lastPosition = BigInt(page.nextPosition);
    const incoming: Point[] = [];
    let truncated = false;
    for (let index = page.samples.length - 1; index >= 0; index--) {
      const sample = page.samples[index]!;
      if (
        typeof sample.value !== "number" ||
        !Number.isFinite(sample.value) ||
        sample.provenance.unit !== "V"
      )
        continue;
      if (incoming.length === limit) {
        truncated = true;
        break;
      }
      incoming.push({ position: sample.position, voltage: sample.value });
    }
    if (!incoming.length) return;
    incoming.reverse();

    const document = table.ownerDocument;
    const rows = document.createDocumentFragment();
    for (const sample of incoming) {
      const row = document.createElement("tr");
      row.insertCell().textContent = sample.position;
      row.insertCell().textContent = formatVoltage(sample.voltage);
      rows.append(row);
    }

    const removed = Math.max(0, this.samples.length + incoming.length - limit);
    if (removed === this.samples.length) {
      table.replaceChildren(rows);
    } else {
      // 仅移除过期前缀，保留已有行及其文本选择。
      if (removed) {
        const range = document.createRange();
        range.setStartBefore(table.rows[0]!);
        range.setEndAfter(table.rows[removed - 1]!);
        range.deleteContents();
      }
      table.append(rows);
    }
    this.samples.splice(0, removed);
    this.samples.push(...incoming);
    if (removed || truncated)
      this.firstPosition = BigInt(this.samples[0]!.position);
  }
}
