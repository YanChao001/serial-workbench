import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { TextEncoding, TxReceipt } from "@serial-workbench/contracts";
import { ArrowLeft, ArrowRight, ChevronRight } from "lucide-react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { Button } from "@/components/ui/button";
import type { WorkbenchLabels } from "./labels";
import { formatStreamHex, type HexFormat } from "./stream-hex";
import {
  LONG_RECORD_PAGE_BYTES,
  presentLongRecordPage,
  type LongStreamRecord,
  type LongRecordMode,
} from "./stream-long-record";
import { workbenchStatus } from "./stream-presentation";

export type LongRecordReading = {
  opened: boolean;
  page: number;
  request?: object;
};

type LongRecordHighlight = {
  track?: (id: string, text?: string) => void;
  render: (text: string, offset: bigint, end: bigint) => ReactNode;
};

export function LongStreamRecordView({
  record,
  remembered,
  revealRequest,
  initialOffset,
  labels,
  mode,
  encoding,
  hexFormat,
  receipt,
  hexSource,
  highlight,
}: {
  record: LongStreamRecord;
  remembered: Map<string, LongRecordReading>;
  revealRequest?: object;
  labels: WorkbenchLabels;
  mode: LongRecordMode;
  encoding: TextEncoding;
  hexFormat: HexFormat;
  initialOffset?: bigint;
  receipt?: TxReceipt;
  hexSource?: string;
  highlight?: LongRecordHighlight;
}) {
  const initialPage =
    initialOffset !== undefined &&
    initialOffset >= record.offset &&
    initialOffset < record.end
      ? Number((initialOffset - record.offset) / BigInt(LONG_RECORD_PAGE_BYTES))
      : undefined;
  const request = initialPage === undefined ? undefined : revealRequest;
  const [reading, setReading] = useState<LongRecordReading>(() => {
    const saved = remembered.get(record.key);
    if (saved && (request === undefined || saved.request === request))
      return saved;
    return {
      opened: initialPage !== undefined,
      page: initialPage ?? 0,
      request,
    };
  });
  if (initialPage !== undefined && request !== reading.request)
    setReading({ opened: true, page: initialPage, request });
  useLayoutEffect(() => {
    if (reading.opened || remembered.has(record.key))
      remembered.set(record.key, reading);
  }, [reading, record.key, remembered]);
  function updateReading(next: LongRecordReading) {
    const value = { ...next, request: reading.request };
    remembered.set(record.key, value);
    setReading(value);
  }
  const length = record.end - record.offset;
  const messageType = record.message?.messageType;
  const messageLabel =
    messageType === "text" || messageType === "binary"
      ? labels[messageType]
      : messageType;
  const declared = record.message
    ? BigInt(record.message.messageLength)
    : undefined;
  const partial =
    record.message &&
    (record.message.fragmentOffset !== "0" || declared !== length);
  return (
    <LongRecordDisclosure
      opened={reading.opened}
      onToggle={() => updateReading({ ...reading, opened: !reading.opened })}
      summary={
        <>
          {labels.longRecord} · {length.toString()}
          {partial ? "/" + declared?.toString() : ""} B
          {messageLabel ? " · " + messageLabel : ""}
          {partial ? " · " + labels.longRecordPartial : ""}
          {receipt ? " · " + workbenchStatus(receipt.outcome, labels) : ""}
          {receipt?.backendError ? " · " + receipt.backendError.code : ""}
        </>
      }
    >
      <LongRecordPage
        record={record}
        requested={reading.page}
        setRequested={(page) => updateReading({ opened: true, page })}
        labels={labels}
        mode={mode}
        encoding={encoding}
        hexFormat={hexFormat}
        hexSource={hexSource}
        highlight={highlight}
      />
    </LongRecordDisclosure>
  );
}

export function LongRecordDisclosure({
  opened,
  onToggle,
  summary,
  children,
}: {
  opened: boolean;
  onToggle: () => void;
  summary: ReactNode;
  children: ReactNode;
}) {
  const pageRegion = useId();
  return (
    <div className="workbench-long-record" data-slot="disclosure">
      <button
        type="button"
        className="workbench-long-record-trigger"
        data-slot="disclosure-trigger"
        aria-expanded={opened}
        aria-controls={pageRegion}
        onKeyDownCapture={guardControlActivation}
        onClick={onToggle}
      >
        <ChevronRight
          aria-hidden="true"
          className={opened ? "size-3.5 rotate-90" : "size-3.5"}
        />
        <span>{summary}</span>
      </button>
      <div id={pageRegion} hidden={!opened}>
        {opened && children}
      </div>
    </div>
  );
}

function LongRecordPage({
  record,
  requested,
  setRequested,
  labels,
  mode,
  encoding,
  hexFormat,
  hexSource,
  highlight,
}: {
  record: LongStreamRecord;
  labels: WorkbenchLabels;
  mode: LongRecordMode;
  encoding: TextEncoding;
  hexFormat: HexFormat;
  hexSource?: string;
  highlight?: LongRecordHighlight;
  requested: number;
  setRequested: (page: number) => void;
}) {
  const pageCount = Math.max(
    1,
    Math.ceil(Number(record.end - record.offset) / LONG_RECORD_PAGE_BYTES),
  );
  const page = Math.min(requested, pageCount - 1);
  const content = useMemo(
    () => presentLongRecordPage(record, page, mode, encoding),
    [record, page, mode, encoding],
  );
  const id = useId();
  const track = highlight?.track;
  useEffect(() => {
    if (mode === "hex" || !track) return;
    track(id, content.text);
    return () => track(id);
  }, [track, id, content.text, mode]);
  const hex = useMemo(
    () =>
      mode === "text"
        ? ""
        : formatStreamHex(content.hex, content.offset.toString(), hexFormat),
    [content, mode, hexFormat],
  );

  return (
    <div className="workbench-long-record-page">
      <LongRecordNavigation
        labels={labels}
        offset={content.offset}
        end={content.end}
        page={page}
        pageCount={pageCount}
        onPageChange={setRequested}
      />
      {mode !== "hex" && (
        <pre
          key={`text-${page}`}
          className="workbench-payload"
          aria-label={labels.text}
          tabIndex={0}
        >
          {highlight
            ? highlight.render(content.text, content.offset, content.end)
            : content.text}
        </pre>
      )}
      {mode !== "text" && (
        <pre
          key={`hex-${page}`}
          className="workbench-payload"
          dir="ltr"
          data-long-record-page={page}
          data-hex-source={hexSource}
          data-hex-byte-start={content.offset.toString()}
          data-hex-byte-count={Number(content.end - content.offset)}
          data-hex-grouped={hexFormat.columns !== "0" || undefined}
          aria-label={labels.hex}
          tabIndex={0}
        >
          {hex}
        </pre>
      )}
    </div>
  );
}

export function LongRecordNavigation({
  labels,
  offset,
  end,
  page,
  pageCount,
  onPageChange,
}: {
  labels: Pick<
    WorkbenchLabels,
    "offset" | "longRecordPrevious" | "longRecordNext"
  >;
  offset: bigint;
  end: bigint;
  page: number;
  pageCount: number;
  onPageChange: (page: number) => void;
}) {
  return (
    <div
      className="workbench-long-record-navigation"
      onKeyDownCapture={guardControlActivation}
    >
      <span role="status">
        {labels.offset} [{offset.toString()}, {end.toString()}){" "}
        <span className="whitespace-nowrap">
          · {page + 1}/{pageCount}
        </span>
      </span>
      {pageCount > 1 && (
        <span className="flex gap-1">
          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            aria-label={labels.longRecordPrevious}
            aria-disabled={page === 0}
            onClick={() => {
              if (page > 0) onPageChange(page - 1);
            }}
          >
            <ArrowLeft aria-hidden="true" />
          </Button>
          <Button
            type="button"
            size="icon-xs"
            variant="outline"
            aria-label={labels.longRecordNext}
            aria-disabled={page + 1 >= pageCount}
            onClick={() => {
              if (page + 1 < pageCount) onPageChange(page + 1);
            }}
          >
            <ArrowRight aria-hidden="true" />
          </Button>
        </span>
      )}
    </div>
  );
}
