/// <reference lib="dom" />
import type { DerivedReadResult } from "@serial-workbench/contracts";
import { windowStatistics } from "./window-statistics.ts";

const limit = 128;
type Point = { position: string; voltage: number };

export class VoltageWindow {
  readonly samples: Point[] = [];
  firstPosition = 1n;
  lastPosition = 0n;

  get expectedCount() {
    return this.lastPosition - this.firstPosition + 1n;
  }

  statistics() {
    const values = this.samples.map(({ voltage }) => voltage);
    return windowStatistics(values, this.expectedCount);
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
    if (!incoming.length) return false;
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
    return true;
  }
}
