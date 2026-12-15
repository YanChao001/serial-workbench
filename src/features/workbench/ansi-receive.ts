import type { StreamItem, TextEncoding } from "@serial-workbench/contracts";
import { createStreamRowTextDecoder } from "./stream-long-record";
import { streamSourceKey } from "./stream-model";

const WRITE_BATCH_BYTES = 64 * 1024;

type SourceEvent = Extract<StreamItem, { kind: "source" }>["event"];
export type AnsiReceive = Extract<SourceEvent, { kind: "rx" }>;

/** 报文只结束字节解码。保留已写入的屏幕和终端控制序列状态。 */
export function createAnsiBatchDecoder(encoding: TextEncoding) {
  const decoder = createStreamRowTextDecoder(encoding);
  return (
    packets: readonly AnsiReceive[],
    offset: number,
    end = packets.length,
  ) => {
    const chunks: string[] = [];
    let size = 0;
    while (offset < end && size < WRITE_BATCH_BYTES) {
      const { text, bytes } = decoder.present(packets[offset]!, false);
      chunks.push(text);
      size += bytes!.length;
      offset += 1;
    }
    return { text: chunks.join(""), offset };
  };
}

/** Work with the latest continuous receive segment of this retained snapshot. */
export function ansiReceiveTail(
  items: readonly StreamItem[],
  sourceItems?: readonly StreamItem[],
): AnsiReceive[] {
  const displayed = receiveTail(items);
  if (!sourceItems || items === sourceItems || !displayed.length)
    return displayed;
  // 合并显示会替换最后一块。原始事件覆盖同一范围时，用它保持解析器与尺寸时间线。
  const source = receiveTail(sourceItems);
  const first = source[0],
    start = displayed[0]!;
  if (
    !first ||
    streamSourceKey(first) !== streamSourceKey(start) ||
    first.configurationRevision !== start.configurationRevision ||
    first.payload.byteStart !== start.payload.byteStart ||
    source.at(-1)!.payload.byteEnd !== displayed.at(-1)!.payload.byteEnd
  )
    return displayed;
  return source;
}

function receiveTail(items: readonly StreamItem[]): AnsiReceive[] {
  const packets: AnsiReceive[] = [];
  let next: AnsiReceive | undefined;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (!item || item.kind !== "source") break;
    const event = item.event;
    if (
      event.kind === "gap" ||
      event.kind === "lifecycle" ||
      event.kind === "configuration_boundary"
    )
      break;
    if (event.kind !== "rx") continue;
    if (
      next &&
      (event.payload.byteEnd !== next.payload.byteStart ||
        event.configurationRevision !== next.configurationRevision ||
        streamSourceKey(event) !== streamSourceKey(next))
    )
      break;
    packets.push(event);
    next = event;
  }
  return packets.reverse();
}
