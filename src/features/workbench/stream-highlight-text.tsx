import type { ReactNode } from "react";
import type { StreamItem, TextEncoding } from "@serial-workbench/contracts";
import { createTextDecoder } from "@/lib/text-encoding";
import type { HighlightRange, StreamHighlightRule } from "./stream-highlight";
import { sliceRawBytes, type StreamMatch } from "./stream-model";

type TextRange = { start: number; end: number };

// 只读取当前可见行或分页到命中末尾的字节。用原始字节解码，避免反向编码引入歧义。
export function streamTextMatch(
  text: string,
  encoding: TextEncoding,
  offset: bigint,
  end: bigint,
  match: StreamMatch,
  items: readonly StreamItem[],
  indexes: readonly number[],
): TextRange | undefined {
  const from = Math.max(0, Number(BigInt(match.offset) - offset));
  const to = Math.min(Number(end - offset), Number(BigInt(match.end) - offset));
  if (from >= to) return;
  const bytes = new Uint8Array(to);
  let written = 0;
  for (const index of indexes) {
    const item = items[index];
    if (item?.kind !== "source") return;
    const { event } = item;
    if (
      event.kind !== "rx" &&
      event.kind !== "tx" &&
      event.kind !== "tx_intent"
    )
      return;
    const { byteStart, byteEnd, bytesBase64 } = event.payload;
    const start = BigInt(byteStart);
    const length = BigInt(byteEnd) - start;
    const skip = offset + BigInt(written) - start;
    if (skip < 0n) return;
    if (skip >= length) continue;
    const part = sliceRawBytes(
      bytesBase64,
      length,
      Number(skip),
      Math.min(Number(length), Number(skip) + to - written),
    );
    if (!part) return;
    bytes.set(part, written);
    written += part.length;
    if (written === to) break;
  }
  if (written !== to) return;
  try {
    const decoder = createTextDecoder(encoding, { fatal: true });
    const prefix = decoder.decode(bytes.subarray(0, from), { stream: true });
    const hit = decoder.decode(bytes.subarray(from));
    if (hit && text.startsWith(prefix + hit))
      return { start: prefix.length, end: prefix.length + hit.length };
  } catch {
    // 跨页残字等无法精确定位时保留行标记。
    return;
  }
}

export function renderStreamHighlights(
  text: string,
  ranges: readonly HighlightRange[] | undefined,
  rules: readonly StreamHighlightRule[],
  current?: TextRange,
): ReactNode {
  if (!ranges?.length && !current) return text;
  const parts: ReactNode[] = [];
  let offset = 0;
  function append(start: number, end: number, rule: number) {
    if (start >= end) return;
    const style = rules[rule]!;
    parts.push(
      text.slice(offset, start),
      <span
        key={start}
        data-stream-highlight={style.id}
        style={{
          color: style.foreground,
          backgroundColor: style.background,
          fontWeight: style.bold ? 700 : undefined,
        }}
      >
        {text.slice(start, end)}
      </span>,
    );
    offset = end;
  }
  function mark({ start, end }: TextRange) {
    parts.push(
      text.slice(offset, start),
      <mark key="match">{text.slice(start, end)}</mark>,
    );
    offset = end;
  }
  for (const { start, end, rule } of ranges ?? []) {
    if (current && end > current.start) {
      append(start, current.start, rule);
      mark(current);
      current = undefined;
    }
    append(Math.max(start, offset), end, rule);
  }
  if (current) mark(current);
  parts.push(text.slice(offset));
  return parts;
}
