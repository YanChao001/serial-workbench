import { useLayoutEffect, useRef, useState } from "react";
import type { StreamItem, TextEncoding } from "@serial-workbench/contracts";
import { createStreamRowTextDecoder } from "./stream-long-record";

export type PlaybackCursor = { first: string; next: string };
type Projection = readonly { item: StreamItem; itemIndex: number }[];
type Decoder = ReturnType<typeof createStreamRowTextDecoder>;
type Row = ReturnType<Decoder["present"]>;

export function resetsStreamText(item: StreamItem) {
  return (
    item.kind === "reader_gap" ||
    item.event.kind === "configuration_boundary" ||
    item.event.kind === "lifecycle" ||
    item.event.kind === "gap"
  );
}

/** 仅在提交连续的回放页后推进解码器。重新排版、切换 HEX 或刷新播放状态不重复喂入字节。 */
export function usePlaybackRowText(
  cursor: PlaybackCursor | undefined,
  projection: Projection,
  current: boolean,
  direction: "rx" | "tx",
  encoding: TextEncoding,
) {
  const first = cursor?.first;
  const next = cursor?.next;
  const projected = cursor ? projection : undefined;
  const last = useRef<{
    next: string;
    encoding: TextEncoding;
    decoder: Decoder;
    projected: Projection;
  } | null>(null);
  const [page, setPage] = useState<{
    projected: Projection;
    encoding: TextEncoding;
    rows: Map<number, Row>;
  }>();
  useLayoutEffect(() => {
    const previous = last.current;
    if (!projected || first === undefined || next === undefined) {
      if (previous) {
        last.current = null;
        setPage(undefined);
      }
      return;
    }
    if (!current) return;
    if (previous?.projected === projected && previous.encoding === encoding)
      return;
    const decoder =
      previous?.next === first && previous.encoding === encoding
        ? previous.decoder
        : createStreamRowTextDecoder(encoding);
    const rows = new Map<number, Row>();
    for (const { item, itemIndex } of projected) {
      if (resetsStreamText(item)) decoder.reset();
      if (item.kind !== "source") continue;
      const { event } = item;
      if (
        (direction === "rx" && event.kind === "rx") ||
        (direction === "tx" &&
          (event.kind === "tx" || event.kind === "tx_intent"))
      )
        rows.set(itemIndex, decoder.present(event, false));
    }
    last.current = { next, encoding, decoder, projected };
    setPage({ projected, encoding, rows });
  }, [current, direction, encoding, first, next, projected]);
  return page?.projected === projection && page.encoding === encoding
    ? page.rows
    : undefined;
}
