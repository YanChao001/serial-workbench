import type {
  FileTransferReceipt,
  FileTransferReceiptsParams,
  FileTransferReceiptsResult,
  ObjectRef,
} from "@serial-workbench/contracts";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { ChevronDown, ChevronRight, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { absoluteByteRange } from "./tx-byte-range";
import { nativeErrorCode } from "@/lib/native-error";
import type { WorkbenchLabels } from "./labels";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { operationFailureEventKey, WorkbenchNotice } from "./workbench-notice";
export type ReceiptReader = (
  params: FileTransferReceiptsParams,
  signal?: AbortSignal,
) => Promise<FileTransferReceiptsResult>;
export type TransferReceiptsProps = {
  receiptsRef: ObjectRef;
  read: ReceiptReader;
  labels: WorkbenchLabels;
};
export function TransferReceipts(props: TransferReceiptsProps) {
  const reference = props.receiptsRef;
  return (
    <TransferReceiptsView
      key={JSON.stringify([
        reference.hostId,
        reference.kind,
        reference.id,
        reference.revision,
      ])}
      {...props}
    />
  );
}
function TransferReceiptsView({
  receiptsRef,
  read,
  labels,
}: TransferReceiptsProps) {
  const [snapshot, setSnapshot] = useState<{
    read: ReceiptReader;
    result: FileTransferReceiptsResult;
    start: string;
    history: string[];
  }>();
  const [busy, setBusy] = useState(false);
  // 跨页等待和重试时保留列表空间，单页不撑高对话框。
  const [paged, setPaged] = useState(false);
  const page = snapshot?.read === read ? snapshot : undefined;
  const [failed, setFailed] = useState<{
    read: ReceiptReader;
    code?: string;
    eventKey?: string;
  }>();
  const failure = failed?.read === read ? failed : undefined;
  const expanded = !!(busy || page || failure);
  const pending = useRef<AbortController | null>(null);
  const section = useRef<HTMLElement>(null);
  const origin = useRef<HTMLButtonElement | null>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const previous = useRef<HTMLButtonElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const text = labels.operationText;
  const request = useRef({ start: "0", history: [] as string[] });
  const { hostId, kind, id, revision } = receiptsRef;
  const reference = useMemo(
    () => ({
      hostId,
      kind,
      id,
      ...(revision === undefined ? {} : { revision }),
    }),
    [hostId, kind, id, revision],
  );
  function reset() {
    origin.current = null;
    pending.current?.abort();
    pending.current = null;
    setSnapshot(undefined);
    setFailed(undefined);
    setBusy(false);
    setPaged(false);
    request.current = { start: "0", history: [] };
  }
  useEffect(() => {
    reset();
    return () => {
      origin.current = null;
      pending.current?.abort();
      pending.current = null;
    };
  }, [reference, read]);
  // 读取时按钮暂停接收输入。用户已移焦时不抢回，翻到边界时接续到可用的相邻按钮。
  useLayoutEffect(() => {
    if (busy || !origin.current) return;
    const button = origin.current;
    origin.current = null;
    if (section.current?.ownerDocument.activeElement !== section.current)
      return;
    const adjacent = button === next.current ? previous.current : next.current;
    const target = failure
      ? primary.current
      : !button.disabled
        ? button
        : adjacent && !adjacent.disabled
          ? adjacent
          : primary.current;
    target?.focus();
  }, [busy, page, failure]);
  async function load(
    button: HTMLButtonElement,
    start: string,
    history: string[],
  ) {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    if (button.ownerDocument.activeElement === button) {
      origin.current = button;
      section.current?.focus({ preventScroll: true });
    }
    setBusy(true);
    setFailed(undefined);
    setSnapshot(undefined);
    request.current = { start, history };
    try {
      const result = await read(
        {
          receiptsRef: reference,
          startOrdinal: start,
          maxReceipts: "32",
          maxBytes: "65536",
        },
        controller.signal,
      );
      if (!controller.signal.aborted) {
        setPaged(result.hasMore || history.length > 0);
        setSnapshot({ read, result, start, history });
      }
    } catch (reason: unknown) {
      if (!controller.signal.aborted)
        setFailed({
          read,
          code: nativeErrorCode(reason),
          eventKey: operationFailureEventKey(reason),
        });
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <section
      aria-label={labels.receipt}
      aria-busy={busy}
      tabIndex={-1}
      className="workbench-transfer-receipts min-w-0 space-y-1"
      ref={section}
      data-paged={paged ? "" : undefined}
      onKeyDownCapture={guardControlActivation}
    >
      <div className="workbench-toolbar flex-wrap">
        <Button
          size="sm"
          variant="ghost"
          aria-expanded={expanded}
          onClick={(event) =>
            expanded ? reset() : void load(event.currentTarget, "0", [])
          }
        >
          {expanded ? (
            <ChevronDown aria-hidden="true" />
          ) : (
            <ChevronRight aria-hidden="true" />
          )}
          {labels.receipt}
        </Button>
        {expanded && (
          <>
            <Button
              size="sm"
              variant="ghost"
              ref={primary}
              disabled={busy}
              onClick={(event) =>
                void load(
                  event.currentTarget,
                  request.current.start,
                  request.current.history,
                )
              }
            >
              {failure ? labels.retry : labels.refresh}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              ref={previous}
              disabled={busy || !page?.history.length}
              onClick={(event) =>
                page &&
                void load(
                  event.currentTarget,
                  page.history.at(-1)!,
                  page.history.slice(0, -1),
                )
              }
            >
              {labels.previousPage}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              ref={next}
              disabled={busy || !page?.result.hasMore}
              onClick={(event) =>
                page &&
                void load(event.currentTarget, page.result.nextOrdinal, [
                  ...page.history,
                  page.start,
                ])
              }
            >
              {labels.nextPage}
            </Button>
          </>
        )}
      </div>
      {busy && (
        <p role="status" className="text-xs text-muted-foreground">
          {labels.loading}
        </p>
      )}
      {page && (
        <p
          role="status"
          className="text-xs text-muted-foreground tabular-nums wrap-anywhere"
        >
          {page.result.receipts.length
            ? text.receiptPage(
                page.history.length + 1,
                (BigInt(page.start) + 1n).toString(),
                page.result.nextOrdinal,
                page.result.count,
              )
            : labels.noReceipt}
          {" · "}
          {page.result.sealed ? text.receiptsSealed : text.receiptsLive}
        </p>
      )}
      {failure && (
        <p className="text-xs text-destructive wrap-anywhere" role="alert">
          {text.failure(failure.code)}
        </p>
      )}
      <WorkbenchNotice
        inline
        noticeKey={`receipts:${failure?.code ?? "unknown"}`}
        eventKey={failure?.eventKey}
        log={
          failure
            ? {
                module: "transfer",
                level: "error",
                code: failure.code,
                context: labels.receipt,
                message: labels.operationText.failure(failure.code),
              }
            : undefined
        }
      >
        {failure ? text.failure(failure.code) : null}
      </WorkbenchNotice>
      {page && page.result.receipts.length > 0 && (
        <ul key={page.start}>
          {page.result.receipts.map((item) => (
            <ReceiptRow
              key={
                item.sourceOffset +
                ":" +
                item.receipt.operationId +
                ":" +
                item.receipt.byteStart
              }
              item={item}
              labels={labels}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ReceiptRow({
  item,
  labels,
}: {
  item: FileTransferReceipt;
  labels: WorkbenchLabels;
}) {
  const { sourceOffset, receipt } = item;
  const id = useId();
  return (
    <li className="text-xs tabular-nums">
      <div className="flex items-center gap-2">
        <div
          className="flex min-w-0 flex-1 flex-wrap justify-between gap-x-2"
          id={id}
        >
          <span>
            {labels.offset} {sourceOffset}
          </span>
          <span>
            {labels[receipt.outcome]} [{receipt.byteStart}, {receipt.byteEnd})
          </span>
        </div>
        <Popover>
          <PopoverTrigger asChild>
            <WorkbenchIconButton
              label={labels.operationText.details}
              aria-describedby={id}
            >
              <Info aria-hidden="true" />
            </WorkbenchIconButton>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            aria-label={labels.operationText.details}
            className="workbench-detail-popover"
          >
            <ReceiptDetails item={item} label={labels.operationText.details} />
          </PopoverContent>
        </Popover>
      </div>
      {receipt.unknownRanges.map((range) => {
        const tx = absoluteByteRange(BigInt(receipt.byteStart), range);
        const source = absoluteByteRange(BigInt(sourceOffset), range);
        return (
          <p key={range.start}>
            {labels.unknownBytes}: TX [{tx.start.toString()},{" "}
            {tx.end.toString()}) · {labels.operationText.transfer.sourceRange} [
            {source.start.toString()}, {source.end.toString()})
          </p>
        );
      })}
      {receipt.backendError && (
        <p>
          {labels.operationText.failure(nativeErrorCode(receipt.backendError))}
        </p>
      )}
    </li>
  );
}

// 仅打开详情时序列化这一块数据，保留可复制的精确区间并剔除驱动私有错误文本。
function ReceiptDetails({
  item: { sourceOffset, receipt },
  label,
}: {
  item: FileTransferReceipt;
  label: string;
}) {
  return (
    <Textarea
      aria-label={label}
      readOnly
      value={JSON.stringify(
        {
          sourceOffset,
          receipt: {
            ...receipt,
            backendError: receipt.backendError
              ? {
                  code: nativeErrorCode(receipt.backendError),
                  retryable: receipt.backendError.retryable,
                }
              : undefined,
          },
        },
        null,
        2,
      )}
      onFocus={(event) => event.currentTarget.select()}
      className="workbench-log-details"
    />
  );
}
