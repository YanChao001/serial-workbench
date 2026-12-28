import { guardControlActivation } from "@/commands/guard-action-enter";
import { isContextMenuShortcut } from "@/commands/shortcuts";
import {
  useEffect,
  useId,
  useRef,
  useState,
  type ReactElement,
  type RefObject,
} from "react";
import { ChevronRight } from "lucide-react";
import type {
  Operation,
  RawEvent,
  Target,
  TextEncoding,
} from "@serial-workbench/contracts";
import { formatHex } from "@serial-workbench/host-client";
import { notifyMessage } from "@/lib/notifications";
import { Button } from "@/components/ui/button";
import { CodeFrame } from "@/components/code-frame";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { copyText } from "@/lib/clipboard";
import type { HostContextValue } from "@/providers/host-context";
import type { WorkbenchLabels } from "./labels";
import {
  formatStreamCopy,
  STREAM_COPY_FORMATS,
  type StreamCopyFormat,
  type LocatedStreamCopySample,
} from "./stream-copy";
import type { StreamHexSelection } from "./stream-hex-selection";
import type { StreamBookmark } from "./stream-location";
import {
  SessionAnnotationDialog,
  type AnnotationSource,
} from "./session-annotations";
import { SourceClockFacts } from "./capture-provenance";
import { SessionIdentity } from "./session-identity";
import { type StreamRowTime, workbenchStatus } from "./stream-presentation";
import { TxReceiptFacts } from "./tx-receipt-facts";

export type StreamContextSend = {
  scope: string;
  destination: Target;
  port: string;
  send: (bytes: Uint8Array, signal: AbortSignal) => Promise<Operation>;
  wait: HostContextValue["waitForOperation"];
};

export type StreamContextPoint = {
  rowTime?: StreamRowTime;
  anchor?: StreamBookmark;
  message?: Extract<RawEvent, { kind: "rx" }>;
  bytes?: { range: StreamHexSelection; sample: LocatedStreamCopySample };
  text?: string;
};

type ScopedContext = StreamContextPoint & { sendScope?: string };
type Preview = {
  target: StreamContextSend;
  point: NonNullable<StreamContextPoint["bytes"]>;
};

export function StreamContextMenu({
  children,
  viewport,
  labels,
  receiveEncoding,
  sendEncoding,
  sender,
  sourceAvailable,
  read,
  retained,
  readMessage,
  annotations,
  onLocateAnnotation,
  onBookmark,
  onSplit,
}: {
  children: ReactElement;
  viewport: RefObject<HTMLDivElement | null>;
  labels: WorkbenchLabels;
  receiveEncoding: TextEncoding;
  sendEncoding: TextEncoding;
  sender?: StreamContextSend;
  sourceAvailable: boolean;
  read: (target: EventTarget | null) => StreamContextPoint;
  retained: (range: StreamHexSelection) => LocatedStreamCopySample | undefined;
  readMessage?: (
    anchor: NonNullable<StreamContextPoint["message"]>,
  ) => Uint8Array | undefined;
  annotations?: AnnotationSource;
  onLocateAnnotation?: (seq: string, reference?: string) => boolean;
  onBookmark: (anchor: StreamBookmark) => void;
  onSplit: (anchor: StreamBookmark) => void;
}) {
  const [context, setContext] = useState<ScopedContext>();
  const [menu, setMenu] = useState<"actions" | "copy">();
  const copyTrigger = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sourceAvailable) setMenu(undefined);
  }, [sourceAvailable]);
  const [annotation, setAnnotation] = useState<{
    anchor: StreamBookmark;
    source: Pick<AnnotationSource, "instanceEpoch" | "target">;
  }>();
  const [clock, setClock] = useState<
    StreamRowTime & {
      origin: HTMLElement | null;
    }
  >();
  const [preview, setPreview] = useState<Preview>();
  const hintId = useId();
  const openingPreview = useRef(false);
  const returnTarget = useRef<HTMLElement | null>(null);
  const copyGeneration = useRef(0);
  const [copyFeedback, setCopyFeedback] = useState<string>();
  useEffect(() => {
    if (!copyFeedback) return;
    const timer = window.setTimeout(() => setCopyFeedback(undefined), 3000);
    return () => window.clearTimeout(timer);
  }, [copyFeedback]);
  const sameSession =
    annotation &&
    annotations &&
    sourceAvailable &&
    annotation.source.instanceEpoch === annotations.instanceEpoch &&
    annotation.source.target.hostId === annotations.target.hostId &&
    annotation.source.target.id === annotations.target.id &&
    annotation.source.target.sessionEpoch === annotations.target.sessionEpoch;
  useEffect(() => {
    if (annotation && !sameSession) setAnnotation(undefined);
    if (!sourceAvailable) {
      copyGeneration.current++;
      setCopyFeedback(undefined);
      setClock(undefined);
      setContext(undefined);
    } else if (context?.sendScope && context.sendScope !== sender?.scope) {
      setContext({ ...context, sendScope: undefined });
    }
  }, [context, sender?.scope, sourceAvailable, annotation, sameSession]);

  const sendSelection =
    sourceAvailable &&
    sender &&
    context?.bytes &&
    context.sendScope === sender.scope
      ? { point: context.bytes, target: sender }
      : undefined;
  const sendHint = !sourceAvailable
    ? labels.selectionUnavailable
    : !sender
      ? labels.contextWritableHint
      : !context?.bytes
        ? labels.contextHexHint
        : labels.contextSendUnavailable;
  const describedBy = sendSelection ? undefined : hintId;

  const formats = {
    text: labels.copyFormatText,
    hex: "HEX",
    timed: labels.copyFormatTimed,
    c: labels.copyFormatC,
    python: "Python bytes",
    base64: "Base64",
  };

  function exact(point: Preview["point"] | undefined) {
    if (!sourceAvailable || !point) return;
    const sample = retained(point.range);
    if (
      sample &&
      sample.anchor.reference === point.sample.anchor.reference &&
      sample.direction === point.sample.direction &&
      sample.offset === point.sample.offset &&
      sample.bytes.length === point.sample.bytes.length &&
      sample.bytes.every((byte, index) => byte === point.sample.bytes[index])
    )
      return sample;
  }

  function copy(format: StreamCopyFormat) {
    const bytes = exact(context?.bytes);
    const output = bytes
      ? formatStreamCopy(
          bytes,
          format,
          bytes.direction === "RX" ? receiveEncoding : sendEncoding,
          "source",
        )
      : sourceAvailable && !context?.bytes && format === "text"
        ? context?.text
        : undefined;
    return writeClipboard(output);
  }
  async function writeClipboard(
    output: string | undefined,
    unavailable = labels.selectionUnavailable,
  ) {
    const generation = ++copyGeneration.current;
    if (output === undefined) {
      setCopyFeedback(unavailable);
      return;
    }
    try {
      await copyText(output);
      if (copyGeneration.current === generation)
        setCopyFeedback(labels.copyDone);
    } catch {
      if (copyGeneration.current === generation)
        setCopyFeedback(labels.copyFailed);
    }
  }

  return (
    <>
      {/* 在接收记录所在的网格行内反馈，给底部的回看操作留足空间。 */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="pointer-events-none absolute inset-x-1 bottom-1 z-10 row-start-1 row-end-2 flex justify-end"
      >
        {sourceAvailable && copyFeedback && (
          <span className="max-w-full rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-sm wrap-anywhere">
            {copyFeedback}
          </span>
        )}
      </div>
      <ContextMenu
        open={menu !== undefined}
        onOpenChange={(open) => {
          setMenu(open ? "actions" : undefined);
          if (open) {
            copyGeneration.current++;
            setCopyFeedback(undefined);
          } else setContext(undefined);
        }}
      >
        <ContextMenuTrigger
          asChild
          onContextMenuCapture={(event) => {
            setContext({ ...read(event.target), sendScope: sender?.scope });
          }}
          onKeyDownCapture={(event) => {
            if (
              event.defaultPrevented ||
              !isContextMenuShortcut(event.nativeEvent)
            )
              return;
            event.preventDefault();
            if (event.repeat) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            const selection = event.currentTarget.ownerDocument.getSelection();
            const selected =
              selection && !selection.isCollapsed
                ? selection.anchorNode?.parentElement
                : null;
            returnTarget.current =
              event.target instanceof HTMLElement &&
              event.target.matches(
                "[data-stream-row-index], .workbench-payload[tabindex]",
              )
                ? event.target
                : null;
            const target =
              selected && event.currentTarget.contains(selected)
                ? selected
                : event.target;
            if (!(target instanceof HTMLElement)) return;
            // 键盘菜单跟随可见选区或焦点行，折叠的旧光标不参与定位。
            const range =
              target === selected && selection?.rangeCount
                ? selection.getRangeAt(0).getBoundingClientRect()
                : undefined;
            const anchor =
              range ?? returnTarget.current?.getBoundingClientRect();
            const visible =
              anchor &&
              anchor.height > 0 &&
              anchor.bottom > bounds.top &&
              anchor.top < bounds.bottom;
            target.dispatchEvent(
              new MouseEvent("contextmenu", {
                bubbles: true,
                cancelable: true,
                clientX:
                  visible && range
                    ? Math.max(bounds.left, Math.min(range.left, bounds.right))
                    : bounds.left + Math.min(20, bounds.width / 2),
                clientY: visible
                  ? Math.min(bounds.bottom, anchor.bottom + 4)
                  : bounds.top + Math.min(20, bounds.height / 2),
              }),
            );
          }}
        >
          {children}
        </ContextMenuTrigger>
        <ContextMenuContent
          onKeyDownCapture={guardControlActivation}
          aria-label={labels.receiveContext}
          aria-describedby={describedBy}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const origin = returnTarget.current;
            returnTarget.current = null;
            if (!openingPreview.current) {
              const target =
                origin && viewport.current?.contains(origin)
                  ? origin
                  : viewport.current;
              target?.focus({ preventScroll: true });
            }
            openingPreview.current = false;
          }}
        >
          <ContextMenuSub
            open={menu === "copy"}
            onOpenChange={(open) =>
              setMenu((current) => current && (open ? "copy" : "actions"))
            }
          >
            <ContextMenuSubTrigger
              ref={copyTrigger}
              disabled={!sourceAvailable || (!context?.bytes && !context?.text)}
            >
              {labels.contextCopyAs}{" "}
              <ChevronRight size={14} aria-hidden="true" />
            </ContextMenuSubTrigger>
            <ContextMenuSubContent
              onKeyDownCapture={guardControlActivation}
              onEscapeKeyDown={(event) => {
                event.preventDefault();
                setMenu("actions");
                copyTrigger.current?.focus({ preventScroll: true });
              }}
            >
              {STREAM_COPY_FORMATS.map((format) => (
                <ContextMenuItem
                  key={format}
                  disabled={!context?.bytes && format !== "text"}
                  onSelect={() => void copy(format)}
                >
                  {formats[format]}
                </ContextMenuItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          {sourceAvailable && context?.message && readMessage && (
            <ContextMenuItem
              onSelect={() => {
                const bytes = context.message && readMessage(context.message);
                void writeClipboard(
                  bytes ? formatHex(bytes) : undefined,
                  labels.messageCopyUnavailable,
                );
              }}
            >
              {labels.contextCopyMessage}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            disabled={!sendSelection}
            aria-describedby={describedBy}
            onSelect={() => {
              if (!sendSelection) return;
              if (!exact(sendSelection.point)) {
                notifyMessage("info", labels.selectionUnavailable);
                return;
              }
              openingPreview.current = true;
              setPreview(sendSelection);
            }}
          >
            {labels.contextSend}
          </ContextMenuItem>
          {sourceAvailable && context?.rowTime && (
            <ContextMenuItem
              onSelect={() => {
                if (!context.rowTime) return;
                openingPreview.current = true;
                setClock({
                  ...context.rowTime,
                  origin: returnTarget.current,
                });
              }}
            >
              {labels.contextRowTime}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            disabled={!context?.anchor}
            onSelect={() => context?.anchor && onBookmark(context.anchor)}
          >
            {labels.contextBookmark}
          </ContextMenuItem>
          {annotations && (
            <ContextMenuItem
              disabled={!context?.anchor}
              onSelect={() => {
                const anchor = context?.anchor;
                if (
                  !anchor ||
                  !sourceAvailable ||
                  !onLocateAnnotation?.(anchor.event, anchor.reference)
                ) {
                  notifyMessage("info", labels.locationUnavailable);
                  return;
                }
                openingPreview.current = true;
                setAnnotation({
                  anchor,
                  source: {
                    target: annotations.target,
                    instanceEpoch: annotations.instanceEpoch,
                  },
                });
              }}
            >
              {annotations.label}
            </ContextMenuItem>
          )}
          <ContextMenuItem
            disabled={!context?.anchor}
            onSelect={() => context?.anchor && onSplit(context.anchor)}
          >
            {labels.contextSplit}
          </ContextMenuItem>
          {!sendSelection && (
            <p
              id={hintId}
              className="max-w-52 px-2 py-1 text-xs text-muted-foreground"
            >
              {sendHint}
            </p>
          )}
        </ContextMenuContent>
      </ContextMenu>
      {clock && sourceAvailable && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setClock(undefined);
          }}
        >
          <DialogContent
            className="sm:max-w-lg"
            onKeyDownCapture={guardControlActivation}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const target =
                clock.origin && viewport.current?.contains(clock.origin)
                  ? clock.origin
                  : viewport.current;
              target?.focus({ preventScroll: true });
            }}
          >
            <DialogHeader>
              <DialogTitle>{labels.contextRowTime}</DialogTitle>
              <DialogDescription>
                {labels.captureProvenance.clock} ·{" "}
                {
                  labels.captureProvenance.timeSources[
                    clock.time.precision.source
                  ]
                }
                {clock.idleMs !== undefined && (
                  <span className="block">
                    {labels.receiveIdleGap} {clock.idleMs} ms
                  </span>
                )}
              </DialogDescription>
            </DialogHeader>
            <SourceClockFacts
              time={clock.time}
              labels={labels.captureProvenance}
            />
          </DialogContent>
        </Dialog>
      )}
      {annotation && sameSession && annotations && onLocateAnnotation && (
        <SessionAnnotationDialog
          source={annotations}
          anchor={annotation.anchor}
          returnFocusRef={viewport}
          onLocate={onLocateAnnotation}
          onClose={() => setAnnotation(undefined)}
        />
      )}
      {preview && (
        <SelectionSendDialog
          spec={preview}
          sender={sourceAvailable ? sender : undefined}
          labels={labels}
          confirmSource={() => exact(preview.point)}
          onClose={() => setPreview(undefined)}
          restoreFocus={() => viewport.current?.focus({ preventScroll: true })}
        />
      )}
    </>
  );
}

function SelectionSendDialog({
  spec,
  sender,
  labels,
  confirmSource,
  onClose,
  restoreFocus,
}: {
  spec: Preview;
  sender?: StreamContextSend;
  labels: WorkbenchLabels;
  confirmSource: () => LocatedStreamCopySample | undefined;
  onClose: () => void;
  restoreFocus: () => void;
}) {
  const close = useRef<HTMLButtonElement>(null);
  const sample = spec.point.sample;
  const [result, setResult] = useState<Operation>();
  const [error, setError] = useState<"selection" | "write">();
  const [busy, setBusy] = useState(false);
  const work = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => work.current?.abort(), []);
  const [invalidated, setInvalidated] = useState(false);
  const matches = sender?.scope === spec.target.scope;
  useEffect(() => {
    if (!matches) setInvalidated(true);
  }, [matches]);
  const available = matches && !invalidated;
  const receipt =
    result?.result?.kind === "tx" ? result.result.value : undefined;

  async function send() {
    if (!sender || !available || work.current) return;
    // 确认后原按钮禁用，键盘焦点留在同一操作栏。
    close.current?.focus({ preventScroll: true });
    const selected = confirmSource();
    if (!selected) {
      setError("selection");
      return;
    }
    const controller = new AbortController();
    work.current = controller;
    setBusy(true);
    try {
      const accepted = await sender.send(selected.bytes, controller.signal);
      if (controller.signal.aborted) return;
      setResult(accepted);
      const settled = await sender.wait(
        accepted,
        controller.signal,
        "terminal",
      );
      if (!controller.signal.aborted) setResult(settled);
    } catch {
      if (!controller.signal.aborted) setError("write");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        className="min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-lg"
        onKeyDownCapture={guardControlActivation}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          restoreFocus();
        }}
      >
        <DialogHeader className="max-h-[40dvh] min-w-0 overflow-y-auto">
          <DialogTitle>{labels.contextSend}</DialogTitle>
          <DialogDescription asChild>
            <div className="grid min-w-0 gap-1 wrap-anywhere">
              <p className="font-medium text-foreground select-text">
                {spec.target.port} · {sample.bytes.length} B ·{" "}
                {labels.locationEvent} {sample.anchor.event}
                {" · "}
                {sample.direction} [{String(sample.offset)},{" "}
                {String(sample.offset + BigInt(sample.bytes.length))})
              </p>
              <SessionIdentity target={spec.target.destination} />
            </div>
          </DialogDescription>
        </DialogHeader>
        <div className="-m-1 grid min-w-0 gap-2 overflow-y-auto p-1">
          {!available && !busy && !result && !error && (
            <p role="alert">{labels.contextSendUnavailable}</p>
          )}
          {busy && <p role="status">{labels.contextSending}</p>}
          {result && (
            <div role="status" className="grid min-w-0 gap-1 wrap-anywhere">
              {!error && (!receipt || result.state !== "succeeded") && (
                <p>{workbenchStatus(result.state, labels)}</p>
              )}
              {receipt && receipt.outcome !== result.state && (
                <p>{workbenchStatus(receipt.outcome, labels)}</p>
              )}
              <code className="text-xs">{result.operationId}</code>
              {receipt && <TxReceiptFacts receipt={receipt} labels={labels} />}
            </div>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error === "selection"
                ? labels.selectionUnavailable
                : labels.contextSendError}
            </p>
          )}
          {available && error !== "selection" && (
            <CodeFrame
              language="text"
              className="max-h-44 rounded-md border p-2 whitespace-pre-wrap wrap-anywhere"
            >
              {formatHex(sample.bytes)}
            </CodeFrame>
          )}
        </div>
        <DialogFooter className="flex-row flex-wrap justify-end">
          <DialogCancel ref={close}>{labels.closeView}</DialogCancel>
          <Button
            disabled={!available || busy || !!result || error !== undefined}
            onClick={() => void send()}
          >
            {labels.contextSendConfirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
