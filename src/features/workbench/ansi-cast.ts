import type { TextEncoding } from "@serial-workbench/contracts";
import { createAnsiBatchDecoder, type AnsiReceive } from "./ansi-receive";

type Geometry = { cols: number; rows: number };
type Point = Geometry & { end: number; time: number };
const maxPoints = 16384;
const maxBytes = 8 * 1024 * 1024;

// 只保留当前连续投影的批次边界和局部单调时间。导出时才从原有 RX 解码。
export function createAnsiCast() {
  const points: Point[] = [];
  let start = 0;
  let overflow = false;
  function observe({ cols, rows }: Geometry, end: number) {
    if (overflow || end === 0) return;
    const last = points.at(-1);
    if (last && last.end === end && last.cols === cols && last.rows === rows)
      return;
    if (points.length === maxPoints) {
      overflow = true;
      return;
    }
    const now = performance.now();
    if (!last) start = now;
    points.push({ cols, rows, end, time: Math.round(now - start) / 1000 });
  }
  // https://docs.asciinema.org/manual/asciicast/v2/
  function serialize(packets: readonly AnsiReceive[], encoding: TextEncoding) {
    const initial = points[0];
    if (!initial || overflow) return;
    const decode = createAnsiBatchDecoder(encoding);
    const lines = [
      JSON.stringify({ version: 2, width: initial.cols, height: initial.rows }),
    ];
    const encoder = new TextEncoder();
    let size = lines[0]!.length + 1;
    let offset = 0;
    let previous = initial;
    for (const point of points) {
      const resize =
        point.cols !== previous.cols || point.rows !== previous.rows;
      if (resize) {
        const line = JSON.stringify([
          point.time,
          "r",
          point.cols + "x" + point.rows,
        ]);
        size += line.length + 1;
        lines.push(line);
      }
      if (point.end > offset) {
        const batch = decode(packets, offset, point.end);
        if (batch.offset !== point.end)
          throw new Error("ANSI receive batch changed");
        offset = batch.offset;
        if (batch.text) {
          const line = JSON.stringify([point.time, "o", batch.text]);
          size += encoder.encode(line).length + 1;
          lines.push(line);
        }
      }
      if (size > maxBytes) return;
      previous = point;
    }
    return lines.join("\n") + "\n";
  }
  return { observe, serialize };
}
