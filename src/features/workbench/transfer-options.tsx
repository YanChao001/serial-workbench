import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { formatHex } from "@serial-workbench/host-client";
import {
  matchesOperationUpdate,
  matchesSessionOperation,
} from "@/lib/host-target";
import { isOperationActive } from "@/lib/operation-state";
import {
  BROWSER_FILE_LIMIT,
  type BrowserFileProgress,
} from "@/lib/browser-file-transfer";
import type {
  FileTransferParams,
  Operation,
  Target,
} from "@serial-workbench/contracts";
import type { SelectedFileResource } from "@/lib/tauri";
import type { LanTransferSource } from "@/lib/generated/bindings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatByteSize } from "./metric-format";
import { nativeErrorCode } from "@/lib/native-error";
import { parseU64, U64_MAX } from "@/lib/u64";
import { decodeBytes } from "./stream-model";
import { WorkbenchNotice } from "./workbench-notice";
import { WorkbenchFileField } from "./workbench-file-field";
import type { OperationText } from "./operation-text";
import { OperationActions } from "./operation-actions";
import {
  TransferProgress,
  type TransferReadProgressReader,
} from "./transfer-progress";
import { useToolAction, useToolDraft } from "./transfer-capture-actions";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

import { useToolActionAvailability } from "./use-tool-action-availability";
import { useFileHandoff } from "./use-file-handoff";
import { transferPacing } from "./transfer-pacing";
import { useTransferFileDrop } from "./use-transfer-file-drop";
import type { ObserveFileTransfer } from "./use-manual-send-recording";
import { useBrowserFileDrop } from "./use-browser-file-drop";

const TRANSFER_SAMPLE_BYTES = 16n;
type TransferSource = SelectedFileResource | LanTransferSource;

export type TransferOptionsLabels = Record<
  | "transferOptions"
  | "selectSource"
  | "dropSource"
  | "source"
  | "offset"
  | "length"
  | "chunkBytes"
  | "bytesPerSecond"
  | "interChunkMs"
  | "writeWaitMs"
  | "preview"
  | "sendFile"
  | "invalidRange"
  | "invalidTransferOptions"
  | "transferEvidence"
  | "unavailable"
  | "draft"
  | "saveUnavailable"
  | "cancel"
  | "cancelRequested",
  string
> & {
  basic: string;
  advanced: string;
  fileSize: string;
  writeRestricted: string;
  pacing: (chunks: string, delayMs: string) => string;
  operationText: OperationText;
  browserFile: {
    unavailable: string;
    invalidFile: string;
    sample: string;
    samplePending: string;
    sampleUnavailable: string;
    upload: string;
    submitting: string;
    cancelUpload: string;
    uploadCancelled: string;
    stopSending: string;
    receiptPending: string;
    checkReceipt: string;
    noReceipt: string;
  };
};
export type TransferDraft = Pick<
  FileTransferParams,
  | "offset"
  | "length"
  | "chunkBytes"
  | "bytesPerSecond"
  | "interChunkMs"
  | "writeWaitMs"
>;
export type TransferOptionsProps = {
  /** Include attachment generation and session epoch. Changes discard selected references. */
  contextKey: string;
  target?: Target;
  destination?: string;
  watchActions: HostContextValue["watchActions"];
  labels: TransferOptionsLabels;
  writeWaitMs: string;
  disabled?: boolean;
  writeNotice?: string;
  accessLost?: boolean;
  operations?: readonly Operation[];
  readTransferProgress?: TransferReadProgressReader;
  initialDraft?: TransferDraft;
  browserFile?: HostContextValue["browserFile"];
  lanFileTransfer?: HostContextValue["lanFileTransfer"];
  browserTransferAvailable?: boolean;
  observeTransfer?: ObserveFileTransfer;
  sessionRevision?: string;
  pickSource?: (signal?: AbortSignal) => Promise<SelectedFileResource | null>;
  pickDroppedSource?: HostContextValue["pickDroppedFile"];
  readSource?: HostContextValue["readFile"];
  onTransfer?: (
    params: FileTransferParams,
    signal?: AbortSignal,
    expectedRevision?: string,
  ) => Promise<Operation>;
  onSaveDraft?: (draft: TransferDraft, signal?: AbortSignal) => Promise<void>;
  onCancel?: (operation: Operation, signal?: AbortSignal) => Promise<void>;
};
export function TransferOptions(props: TransferOptionsProps) {
  return <TransferOptionsForm key={props.contextKey} {...props} />;
}
function TransferOptionsForm({
  contextKey,
  accessLost,
  labels,
  writeWaitMs,
  disabled,
  writeNotice,
  initialDraft,
  pickSource,
  pickDroppedSource,
  readSource,
  onTransfer,
  onSaveDraft,
  onCancel,
  target,
  destination,
  watchActions,
  operations,
  readTransferProgress,
  browserFile,
  lanFileTransfer,
  browserTransferAvailable,
  observeTransfer,
  sessionRevision,
}: TransferOptionsProps) {
  const [source, setSource] = useState<TransferSource>();
  const [browserSource, setBrowserSource] = useState<File>();
  const [selectionError, setSelectionError] = useState(false);
  const [browserProgress, setBrowserProgress] = useState<BrowserFileProgress>();
  const [feedback, setFeedback] = useState<string>();
  const [cancellingUpload, setCancellingUpload] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const upload = useRef<AbortController | null>(null);
  const isBrowser = Boolean(browserFile);
  const isHandoff = isBrowser || Boolean(lanFileTransfer);
  // A native LAN ticket is uploaded by the bridge; the peer's action catalog
  // can omit direct file-reference sends to which the client has no access.
  const canCheckHandoff =
    Boolean(lanFileTransfer) || (isBrowser && browserTransferAvailable);
  const nativeSource = source && "ticket" in source ? source : undefined;
  const localSource = source && "reference" in source ? source : undefined;
  useEffect(() => {
    if (!lanFileTransfer || !nativeSource) return;
    return () => {
      void lanFileTransfer.release(nativeSource.ticket).catch(() => {});
    };
  }, [lanFileTransfer, nativeSource]);
  const browserLabels = labels.browserFile;
  const [draft, setDraft] = useState<TransferDraft>(
    initialDraft ?? {
      offset: "0",
      length: "0",
      chunkBytes: "4096",
      bytesPerSecond: "1048576",
      interChunkMs: "0",
      writeWaitMs,
    },
  );
  const action = useToolAction((reason) =>
    labels.operationText.failure(nativeErrorCode(reason)),
  );
  const [tracked, setTracked] = useState<{
    operation: Operation;
    fromDraft: boolean;
  }>();
  const previous = tracked?.operation;
  const candidates =
    operations?.filter(
      (value) =>
        value.actionId === "transfer.file" &&
        matchesSessionOperation(value, target),
    ) ?? [];
  // 上次的终态不能遮住同会话后来开始的任务，也不能把草稿样本当作另一任务的来源。
  const updated =
    previous &&
    candidates.find(
      (value) =>
        matchesOperationUpdate(value, previous) &&
        (isOperationActive(previous.state) || !isOperationActive(value.state)),
    );
  const latest = updated ?? previous;
  const running = candidates.find(
    (value) =>
      value.operationId !== latest?.operationId &&
      isOperationActive(value.state),
  );
  const current =
    latest && isOperationActive(latest.state)
      ? latest
      : (running ??
        latest ??
        (browserSource || source ? undefined : candidates[0]));
  const active = !!current && isOperationActive(current.state);
  const fromDraft = current === latest && !!tracked?.fromDraft;
  if (
    current &&
    (current === running ||
      (updated &&
        (updated.revision !== previous?.revision ||
          updated.state !== previous?.state)))
  ) {
    setTracked({ operation: current, fromDraft });
  }
  useToolDraft(
    draft,
    labels.draft,
    labels.saveUnavailable,
    setDraft,
    onSaveDraft,
  );
  const offset = parseU64(draft.offset),
    length = parseU64(draft.length);
  const chunk = parseU64(draft.chunkBytes ?? ""),
    rate = parseU64(draft.bytesPerSecond);
  const interval = parseU64(draft.interChunkMs),
    wait = parseU64(draft.writeWaitMs);
  const sourceName = browserSource?.name ?? source?.name;
  const sourceLength = browserSource
    ? String(browserSource.size)
    : source?.length;
  const total = sourceLength ? parseU64(sourceLength) : undefined;
  const validRange =
    offset !== undefined &&
    length !== undefined &&
    total !== undefined &&
    length > 0n &&
    offset + length <= total &&
    offset + length <= U64_MAX;
  // 与 Host validate_pacing 和 DurationMs 保持一致，在上传或提交前提示越界参数。
  const validChunk = chunk !== undefined && chunk > 0n && chunk <= 16_384n;
  const validRate = rate !== undefined && rate > 0n && rate <= 16_777_216n;
  const validInterval = interval !== undefined && interval <= 2_147_483_647n;
  const validWait = wait !== undefined && wait > 0n && wait <= 2_147_483_647n;
  const validOptions = validChunk && validRate && validInterval && validWait;
  const invalidFields: Partial<Record<keyof TransferDraft, boolean>> = {
    offset: total !== undefined && (offset === undefined || offset >= total),
    length:
      total !== undefined &&
      (!length ||
        (offset !== undefined && offset < total && offset + length > total)),
    chunkBytes: !validChunk,
    bytesPerSecond: !validRate,
    interChunkMs: !validInterval,
    writeWaitMs: !validWait,
  };
  const pacing =
    validRange && validOptions
      ? transferPacing(length, chunk, rate, interval)
      : undefined;
  const sample = useTransferSample(
    browserSource ?? source,
    validRange ? offset : undefined,
    validRange ? length : undefined,
    readSource,
    lanFileTransfer?.readSample,
  );
  const sampleLoading = Boolean(
    (browserSource ||
      (nativeSource ? lanFileTransfer : localSource && readSource)) &&
    validRange &&
    sample === undefined,
  );
  const locked = Boolean(disabled || action.busy || active);
  const needsReceipt = target && browserFile?.hasPending(target);
  const handoff = useFileHandoff(
    canCheckHandoff ? target : undefined,
    watchActions,
    contextKey,
    accessLost,
  );
  useLayoutEffect(() => {
    if (nativeSource && handoff.denied) setSource(undefined);
  }, [nativeSource, handoff.denied]);
  const desktopInputs = useMemo<HostActionCheckInput[]>(
    () =>
      target && localSource && validRange && validOptions
        ? [
            {
              actionId: "transfer.file",
              target,
              params: { ...draft, sourceRef: localSource.reference },
            },
          ]
        : [],
    [target, localSource, validRange, validOptions, draft],
  );
  const desktopAllowed = useToolActionAvailability(
    desktopInputs,
    watchActions,
  )(desktopInputs[0]);
  const allowed = isHandoff ? handoff.allowed : desktopAllowed;
  const canPickBrowser = isBrowser && allowed && !locked && !needsReceipt;
  const canSend =
    !locked &&
    allowed &&
    validRange &&
    validOptions &&
    !sampleLoading &&
    (isBrowser
      ? Boolean(browserSource && target && !needsReceipt)
      : Boolean(
          (nativeSource && lanFileTransfer) ||
          (onTransfer &&
            localSource?.reference.kind === "file" &&
            localSource.reference.revision),
        ));
  const dropZone = useRef<HTMLDivElement>(null);
  function acceptSource(selected: TransferSource | null, signal: AbortSignal) {
    if (!selected || signal.aborted) return;
    setSource(selected);
    setTracked(undefined);
    setDraft((current) => ({
      ...current,
      offset: "0",
      length: selected.length,
    }));
  }
  useTransferFileDrop(dropZone, !!pickDroppedSource, (drop) => {
    if (locked || !pickDroppedSource) return;
    void action.run(async (signal) => {
      acceptSource(await pickDroppedSource(drop, signal), signal);
    });
  });
  function acceptBrowserSource(files: FileList | null) {
    if (!canPickBrowser || !files?.length) return;
    const candidate = files.item(0);
    const selected =
      files.length === 1 &&
      candidate &&
      candidate.size > 0 &&
      candidate.size <= BROWSER_FILE_LIMIT
        ? candidate
        : undefined;
    setSelectionError(!selected);
    setFeedback(undefined);
    setTracked(undefined);
    setBrowserSource(selected);
    setDraft((current) => ({
      ...current,
      offset: "0",
      length: String(selected?.size ?? 0),
    }));
  }
  const dragging = useBrowserFileDrop(
    dropZone,
    isBrowser,
    canPickBrowser,
    acceptBrowserSource,
  );
  function showOperation(
    operation: Operation | null,
    signal: AbortSignal,
    fromDraft = true,
  ) {
    if (signal.aborted) return;
    if (
      operation?.actionId === "transfer.file" &&
      matchesSessionOperation(operation, target)
    ) {
      setTracked({ operation, fromDraft });
    }
  }
  function send() {
    if (!canSend) return;
    void action.run(async (wait) => {
      setFeedback(undefined);
      if (browserFile && browserSource && target) {
        const owner = new AbortController();
        upload.current = owner;
        try {
          const signal = AbortSignal.any([wait, owner.signal]);
          const submit = (guarded: boolean) =>
            browserFile.send(
              target,
              browserSource,
              draft,
              (progress) => {
                if (!wait.aborted) setBrowserProgress(progress);
              },
              signal,
              guarded ? sessionRevision : undefined,
            );
          const operation = await (observeTransfer
            ? observeTransfer(draft, submit)
            : submit(false));
          showOperation(operation, wait);
          if (!operation && !wait.aborted)
            setFeedback(browserLabels.uploadCancelled);
        } finally {
          upload.current = null;
          if (!wait.aborted) {
            setBrowserProgress(undefined);
            setCancellingUpload(false);
          }
        }
      } else if (lanFileTransfer && nativeSource) {
        const options = { ...draft, chunkBytes: draft.chunkBytes ?? "4096" };
        const submit = (guarded: boolean) =>
          lanFileTransfer.send(
            nativeSource.ticket,
            options,
            wait,
            guarded ? sessionRevision : undefined,
          );
        try {
          const operation = await (observeTransfer
            ? observeTransfer(draft, submit)
            : submit(false));
          showOperation(operation, wait);
        } finally {
          if (!wait.aborted) setSource(undefined);
        }
      } else if (onTransfer && localSource) {
        const params = { ...draft, sourceRef: localSource.reference };
        const operation = await (observeTransfer
          ? observeTransfer(draft, (guarded) =>
              onTransfer(params, wait, guarded ? sessionRevision : undefined),
            )
          : onTransfer(params, wait));
        showOperation(operation, wait);
      }
    });
  }
  function fields(keys: readonly (keyof TransferDraft)[]) {
    return keys.map((field) => (
      <label key={field} className="grid min-w-0 content-end gap-1 text-sm">
        <span>{labels[field]}</span>
        <Input
          inputMode="numeric"
          aria-invalid={invalidFields[field]}
          value={draft[field] ?? ""}
          onChange={(event) =>
            setDraft((current) => ({ ...current, [field]: event.target.value }))
          }
        />
      </label>
    ));
  }
  const preview = sourceName && (
    <div className="grid min-w-0 gap-1 text-sm tabular-nums wrap-anywhere">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <span role="status" title={sourceName} className="font-medium">
          {sourceName}
        </span>
        {validRange && (
          <output
            aria-label={labels.preview}
            data-surface="transparent"
            className="min-w-0 p-0 text-muted-foreground"
          >
            [{draft.offset}, {(offset + length).toString()}) / {sourceLength}
          </output>
        )}
      </div>
      {!validRange ? (
        <p className="text-destructive" role="status">
          {labels.invalidRange}
        </p>
      ) : sampleLoading ? (
        <p role="status">{browserLabels.samplePending}</p>
      ) : (
        sample !== undefined && (
          <TransferSample
            hex={sample}
            offset={String(offset)}
            truncated={length > TRANSFER_SAMPLE_BYTES}
            labels={browserLabels}
          />
        )
      )}
    </div>
  );
  return (
    <section
      aria-label={labels.transferOptions}
      aria-busy={action.busy}
      onKeyDownCapture={guardControlActivation}
      className="workbench-tool-form"
    >
      <h3 className="sr-only">{labels.transferOptions}</h3>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {current && !browserProgress && (
          <details
            key={current.operationId}
            open
            className="min-w-0 shrink-0 text-sm"
          >
            <summary
              data-surface="transparent"
              className="cursor-pointer wrap-anywhere"
            >
              <span role="status" className="font-medium">
                {labels.operationText.states[current.state]}
              </span>
              <span className="ml-2 text-xs text-muted-foreground">
                {current.operationId}
              </span>
            </summary>
            <div className="mt-2">
              <TransferProgress
                operation={current}
                labels={labels.operationText.transfer}
                readProgress={readTransferProgress}
              />
            </div>
          </details>
        )}
        <div hidden={active || !!browserProgress} className="min-h-32 flex-1">
          <Tabs defaultValue="basic" className="workbench-tool-pages">
            <TabsList aria-label={labels.transferOptions}>
              <TabsTrigger value="basic">{labels.basic}</TabsTrigger>
              <TabsTrigger value="advanced">{labels.advanced}</TabsTrigger>
            </TabsList>
            <TabsContent value="basic" className="workbench-tool-page">
              {isBrowser && (
                <input
                  className="hidden"
                  type="file"
                  ref={fileInput}
                  disabled={!canPickBrowser}
                  onChange={(event) => {
                    acceptBrowserSource(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
              )}
              <div className="workbench-form-fields">
                <WorkbenchFileField
                  label={labels.source}
                  actionLabel={labels.selectSource}
                  filename={sourceName}
                  placeholder={
                    isBrowser || pickDroppedSource
                      ? labels.dropSource
                      : labels.selectSource
                  }
                  selectionRef={dropZone}
                  dragging={dragging}
                  disabled={
                    isBrowser
                      ? !canPickBrowser
                      : locked ||
                        (lanFileTransfer ? !allowed || !target : !pickSource)
                  }
                  onChoose={() => {
                    if (isBrowser) fileInput.current?.click();
                    else if (lanFileTransfer && target)
                      void action.run((wait) =>
                        handoff.select(wait, async (signal) => {
                          const selected = await lanFileTransfer.choose(
                            target,
                            signal,
                          );
                          if (selected && signal.aborted) {
                            void lanFileTransfer
                              .release(selected.ticket)
                              .catch(() => {});
                            return;
                          }
                          acceptSource(selected, signal);
                        }),
                      );
                    else if (pickSource)
                      void action.run(async (signal) => {
                        acceptSource(await pickSource(signal), signal);
                      });
                  }}
                />
                <div className="workbench-form-row">
                  <span>{labels.fileSize}</span>
                  <output title={sourceLength} className="tabular-nums">
                    {sourceLength ? formatByteSize(sourceLength) : "—"}
                  </output>
                </div>
              </div>
              {isBrowser && (
                <>
                  {selectionError && (
                    <p role="alert">{browserLabels.invalidFile}</p>
                  )}
                  {!writeNotice && (!allowed || disabled) && (
                    <p className="text-sm text-muted-foreground">
                      {browserLabels.unavailable}
                    </p>
                  )}
                  <fieldset disabled={locked || !allowed || needsReceipt}>
                    <legend className="sr-only">
                      {labels.transferOptions}
                    </legend>
                    <div className="grid grid-cols-2 gap-2">
                      {fields(["offset", "length"])}
                    </div>
                  </fieldset>
                </>
              )}
            </TabsContent>
            <TabsContent value="advanced" className="workbench-tool-page">
              <fieldset
                disabled={locked || (isBrowser && (!allowed || needsReceipt))}
              >
                <legend className="sr-only">{labels.transferOptions}</legend>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-2">
                  {fields(
                    isBrowser
                      ? [
                          "bytesPerSecond",
                          "chunkBytes",
                          "interChunkMs",
                          "writeWaitMs",
                        ]
                      : [
                          "offset",
                          "length",
                          "chunkBytes",
                          "bytesPerSecond",
                          "interChunkMs",
                          "writeWaitMs",
                        ],
                  )}
                </div>
              </fieldset>
            </TabsContent>
          </Tabs>
        </div>
        {browserProgress?.kind === "upload" && (
          <div className="grid min-w-0 gap-1 text-sm">
            <span>{browserLabels.upload}</span>
            <Progress
              className="h-1.5 bg-muted [&>[data-slot=progress-indicator]]:bg-primary"
              aria-label={browserLabels.upload}
              aria-valuetext={`${formatByteSize(String(browserProgress.received))} / ${formatByteSize(String(browserProgress.total))}`}
              max={browserProgress.total}
              value={browserProgress.received}
            />
          </div>
        )}
        {browserProgress?.kind === "submitting" && (
          <p role="status">{browserLabels.submitting}</p>
        )}
        {writeNotice ? (
          <p role="status">{writeNotice}</p>
        ) : (
          lanFileTransfer &&
          handoff.denied &&
          !accessLost && <p role="status">{labels.writeRestricted}</p>
        )}
        {feedback && <p role="status">{feedback}</p>}
        {needsReceipt && !action.busy && (
          <p role="status">{browserLabels.receiptPending}</p>
        )}
      </div>
      {(!active || fromDraft) && preview}
      {!active &&
        !browserProgress &&
        (!validOptions ? (
          <p role="status" className="text-sm text-destructive">
            {labels.invalidTransferOptions}
          </p>
        ) : pacing ? (
          <p
            role="status"
            className="text-sm tabular-nums text-muted-foreground wrap-anywhere"
          >
            {labels.pacing(String(pacing.chunks), String(pacing.delayMs))}
          </p>
        ) : null)}
      <div className="workbench-tool-footer">
        {destination && (
          <p className="min-w-0 flex-1 text-sm font-medium text-balance wrap-anywhere">
            {destination}
          </p>
        )}
        {!isHandoff && !onTransfer && (
          <span className="sr-only">{labels.unavailable}</span>
        )}
        {browserProgress ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={cancellingUpload}
            onClick={() => {
              setCancellingUpload(true);
              upload.current?.abort();
            }}
          >
            {cancellingUpload
              ? labels.cancelRequested
              : browserLabels.cancelUpload}
          </Button>
        ) : active && onCancel ? (
          <OperationActions
            operation={current}
            watchActions={watchActions}
            labels={{
              operation: labels.sendFile,
              cancel: isBrowser ? browserLabels.stopSending : labels.cancel,
              cancelRequested: labels.cancelRequested,
            }}
            formatError={labels.operationText.failure}
            onCancel={(_id, signal) => onCancel(current, signal)}
          />
        ) : needsReceipt && browserFile && target ? (
          <Button
            type="button"
            size="sm"
            disabled={action.busy}
            onClick={() =>
              void action.run(async (wait) => {
                setFeedback(undefined);
                const operation = await browserFile.recover(target, wait);
                showOperation(operation, wait, false);
                if (!operation && !wait.aborted)
                  setFeedback(browserLabels.noReceipt);
              })
            }
          >
            {browserLabels.checkReceipt}
          </Button>
        ) : (
          <Button type="button" size="sm" disabled={!canSend} onClick={send}>
            {labels.sendFile}
          </Button>
        )}
      </div>
      <WorkbenchNotice
        eventKey={action.eventKey}
        noticeKey={`transfer:${action.failureIndex}`}
        log={
          action.error
            ? {
                module: "transfer",
                level: "error",
                message: action.error,
                code: action.errorCode,
              }
            : undefined
        }
      >
        {action.error && <p role="alert">{action.error}</p>}
      </WorkbenchNotice>
    </section>
  );
}

function useTransferSample(
  source: File | TransferSource | undefined,
  offset: bigint | undefined,
  length: bigint | undefined,
  readSource: TransferOptionsProps["readSource"],
  readLanSample:
    | NonNullable<TransferOptionsProps["lanFileTransfer"]>["readSample"]
    | undefined,
) {
  const request = useMemo(
    () => ({ source, offset, length, readSource, readLanSample }),
    [source, offset, length, readSource, readLanSample],
  );
  const [sample, setSample] = useState<{
    request: typeof request;
    hex: string | null;
  }>();
  const pending = useRef(Promise.resolve());
  useEffect(() => {
    const { source, offset, length, readSource, readLanSample } = request;
    if (!source || offset === undefined || !length) return;
    let current = true;
    const read = async () => {
      if (!current) return;
      let hex: string | null = null;
      try {
        const maxBytes =
          length < TRANSFER_SAMPLE_BYTES ? length : TRANSFER_SAMPLE_BYTES;
        if (source instanceof File) {
          const start = Number(offset);
          const bytes = await source
            .slice(start, start + Number(maxBytes))
            .arrayBuffer();
          if (bytes.byteLength === Number(maxBytes))
            hex = formatHex(new Uint8Array(bytes));
        } else if ("ticket" in source) {
          const encoded = await readLanSample?.(
            source.ticket,
            String(offset),
            String(maxBytes),
          );
          if (encoded?.length === 4 * Math.ceil(Number(maxBytes) / 3)) {
            const bytes = decodeBytes(encoded);
            if (bytes.length === Number(maxBytes)) hex = formatHex(bytes);
          }
        } else if (readSource) {
          const reference = source.reference;
          const page = await readSource({
            fileRef: reference,
            offset: String(offset),
            maxBytes: String(maxBytes),
          });
          const nextOffset = String(offset + maxBytes);
          if (
            page.fileRef.hostId === reference.hostId &&
            page.fileRef.kind === reference.kind &&
            page.fileRef.id === reference.id &&
            page.fileRef.revision === reference.revision &&
            page.offset === String(offset) &&
            page.nextOffset === nextOffset &&
            page.totalBytes === source.length &&
            page.atEnd === (nextOffset === source.length) &&
            page.bytesBase64.length === 4 * Math.ceil(Number(maxBytes) / 3)
          ) {
            const bytes = decodeBytes(page.bytesBase64);
            if (bytes.length === Number(maxBytes)) hex = formatHex(bytes);
          }
        }
      } catch {
        // 样本读取失败时保留已选范围，发送仍由 Host 核对授权。
      }
      if (current) setSample({ request, hex });
    };
    // Host 读请求串行。浏览器直接读选区，不等过期的本地样本。
    if (source instanceof File) void read();
    else pending.current = pending.current.then(read);
    return () => {
      current = false;
    };
  }, [request]);
  return sample?.request === request ? sample.hex : undefined;
}

function TransferSample({
  hex,
  offset,
  truncated,
  labels,
}: {
  hex: string | null;
  offset: string;
  truncated: boolean;
  labels: TransferOptionsLabels["browserFile"];
}) {
  if (hex === null) return <p role="status">{labels.sampleUnavailable}</p>;
  return (
    <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 text-sm">
      <span aria-hidden="true" className="text-xs text-muted-foreground">
        HEX
      </span>
      <output
        aria-label={labels.sample}
        data-surface="reading"
        className="min-w-0 rounded-md border px-2 py-1 font-mono text-xs wrap-anywhere"
      >
        {offset}: {hex}
        {truncated ? " …" : ""}
      </output>
    </div>
  );
}
