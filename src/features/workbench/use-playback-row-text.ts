import { useLayoutEffect, useRef, useState } from "react";
import type { StreamItem, TextEncoding } from "@serial-workbench/contracts";
import { createStreamRowTextDecoder } from "./stream-long-record";

export type PlaybackCursor = { first: string; next: string };
type Projection = readonly { item: StreamItem; itemIndex: number }[];
type Decoder = ReturnType<typeof createStreamRowTextDecoder>;
type TextPage = {
  source: readonly StreamItem[];
  encoding: TextEncoding;
  rows: Map<number, ReturnType<Decoder["present"]>>;
};

export function resetsStreamText(item: StreamItem) {
  return (
    item.kind === "reader_gap" ||
    item.event.kind === "configuration_boundary" ||
    item.event.kind === "lifecycle" ||
    item.event.kind === "gap"
  );
}

/** 冻结只保留当页正文。后台按连续游标推进解码，恢复时直接显示最新一页。 */
export function usePlaybackRowText(
  playback:
    | (PlaybackCursor & {
        source: readonly StreamItem[];
        projection: Projection;
      })
    | undefined,
  frozen: readonly StreamItem[] | null,
  direction: "rx" | "tx",
  encoding: TextEncoding,
) {
  const { first, next, source, projection } = playback ?? {};
  const last = useRef<{
    next: string;
    decoder: Decoder;
    page: TextPage;
  } | null>(null);
  const [visible, setVisible] = useState<TextPage>();
  useLayoutEffect(() => {
    const previous = last.current;
    if (!source || !projection || first === undefined || next === undefined) {
      last.current = null;
      if (!frozen) setVisible(undefined);
      return;
    }
    if (
      previous?.page.source === source &&
      previous.page.encoding === encoding
    ) {
      if (!frozen) setVisible(previous.page);
      return;
    }
    const decoder =
      previous?.next === first && previous.page.encoding === encoding
        ? previous.decoder
        : createStreamRowTextDecoder(encoding);
    const rows: TextPage["rows"] = new Map();
    for (const { item, itemIndex } of projection) {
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
    const page = { source, encoding, rows };
    last.current = { next, decoder, page };
    if (!frozen) setVisible(page);
  }, [source, projection, frozen, direction, encoding, first, next]);
  return visible &&
    visible.source === (frozen ?? source) &&
    visible.encoding === encoding
    ? visible.rows
    : undefined;
}
