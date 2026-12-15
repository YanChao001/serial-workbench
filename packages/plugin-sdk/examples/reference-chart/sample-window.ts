/// <reference lib="dom" />
import type { DerivedReadResult } from "@serial-workbench/contracts";
import { windowStatistics } from "./window-statistics.ts";

const limit = 128;
type Point = { position: string; voltage: number; bytes?: string };

export class VoltageWindow {
  readonly #points: Point[] = [];
  #metrics: ReturnType<typeof windowStatistics>["metrics"];

  get samples(): readonly Readonly<Point>[] {
    return this.#points;
  }
  firstPosition = 1n;
  lastPosition = 0n;

  get expectedCount() {
    return this.lastPosition - this.firstPosition + 1n;
  }

  statistics() {
    const expectedCount = this.expectedCount;
    if (!this.#metrics) {
      const values = this.samples.map(({ voltage }) => voltage);
      const result = windowStatistics(values, expectedCount);
      if (result.metrics) this.#metrics = Object.freeze(result.metrics);
      return result;
    }
    // 无效页只推进派生序号。保留有效点的统计，逐页更新缺点数与比例。
    const validCount = this.samples.length;
    const missingCount = expectedCount - BigInt(validCount);
    return {
      expectedCount,
      validCount,
      missingCount,
      missingRate: Number(missingCount) / Number(expectedCount),
      metrics: this.#metrics,
    };
  }

  append(
    page: Pick<DerivedReadResult, "samples" | "nextPosition">,
    table: HTMLTableSectionElement,
    formatVoltage: (value: number) => string,
    formatPosition?: (position: string) => string,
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
      const { sources } = sample.provenance;
      const source = sources.length === 1 ? sources[0] : undefined;
      incoming.push({
        position: sample.position,
        voltage: sample.value,
        bytes: source
          ? "[" + source.byteStart + ", " + source.byteEnd + ")"
          : undefined,
      });
    }
    if (!incoming.length) return false;
    incoming.reverse();

    const document = table.ownerDocument;
    const rows = document.createDocumentFragment();
    for (const sample of incoming) {
      const row = document.createElement("tr");
      row.insertCell().textContent =
        formatPosition?.(sample.position) ?? sample.position;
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
    this.#metrics = undefined;
    this.#points.splice(0, removed);
    this.#points.push(...incoming);
    if (removed || truncated)
      this.firstPosition = BigInt(this.samples[0]!.position);
    return true;
  }
}
