import { useEffect, useMemo, useRef, useState } from "react";
import { formatHex } from "@serial-workbench/host-client";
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
import { FolderOpen } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatByteSize } from "./metric-format";
import { nativeErrorCode } from "@/lib/native-error";
import { parseU64, U64_MAX } from "@/lib/u64";
import { decodeBytes } from "./stream-model";
import { WorkbenchNotice } from "./workbench-notice";
import { WorkbenchIconButton } from "./workbench-icon-button";
import type { OperationText } from "./operation-text";
import { OperationActions } from "./operation-actions";
import {
  isTransferActive,
  TransferProgress,
  type TransferReadProgressReader,
} from "./transfer-progress";
import { useToolAction, useToolDraft } from "./transfer-capture-actions";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";

import { useToolActionAvailability } from "./use-tool-action-availability";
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
  watchActions: HostContextValue["watchActions"];
  labels: TransferOptionsLabels;
  writeWaitMs: string;
  disabled?: boolean;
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
  labels,
  writeWaitMs,
  disabled,
  initialDraft,
  pickSource,
  pickDroppedSource,
  readSource,
  onTransfer,
  onSaveDraft,
  onCancel,
  target,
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
  const [submitted, setSubmitted] = useState<Operation>();
  const candidates =
    operations?.filter(
      (value) =>
        value.actionId === "transfer.file" &&
        value.target.hostId === target?.hostId &&
        value.target.id === target?.id &&
        value.target.sessionEpoch === target?.sessionEpoch,
    ) ?? [];
  const current = submitted
    ? (candidates.find(
        (value) =>
          value.operationId === submitted.operationId &&
          value.executionHostId === submitted.executionHostId,
      ) ?? submitted)
    : (candidates.find((value) => isTransferActive(value.state)) ??
      (browserSource ? undefined : candidates[0]));
  const active = !!current && isTransferActive(current.state);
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
    (!isHandoff || length > 0n) &&
    offset + length <= total &&
    offset + length <= U64_MAX;
  const validOptions =
    chunk !== undefined &&
    chunk > 0n &&
    rate !== undefined &&
    rate > 0n &&
    interval !== undefined &&
    wait !== undefined &&
    wait > 0n;
  const desktopSample = useDesktopTransferSample(
    source,
    validRange ? offset : undefined,
    validRange ? length : undefined,
    readSource,
    lanFileTransfer?.readSample,
  );
  const desktopSampleLoading = Boolean(
    (nativeSource ? lanFileTransfer : localSource && readSource) &&
    validRange &&
    length > 0n &&
    desktopSample === undefined,
  );
  const locked = Boolean(disabled || action.busy || active);
  const needsReceipt = browserFile?.hasPending() ?? false;
  const handoffInputs = useMemo<HostActionCheckInput[]>(
    () =>
      target && canCheckHandoff
        ? [
            {
              actionId: "session.tx",
              target,
              params: { bytesBase64: "AA==", writeWaitMs: "1000" },
            },
          ]
        : [],
    [target, canCheckHandoff],
  );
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
  const inputs = isHandoff ? handoffInputs : desktopInputs;
  const allowed = useToolActionAvailability(inputs, watchActions)(inputs[0]);
  const canPickBrowser = isBrowser && allowed && !locked && !needsReceipt;
  const canSend =
    !locked &&
    allowed &&
    validRange &&
    validOptions &&
    (isBrowser
      ? Boolean(browserSource && target && !needsReceipt)
      : !desktopSampleLoading &&
        Boolean(
          (nativeSource && lanFileTransfer) ||
          (onTransfer &&
            localSource?.reference.kind === "file" &&
            localSource.reference.revision),
        ));
  const dropZone = useRef<HTMLDivElement>(null);
  function acceptSource(selected: TransferSource | null, signal: AbortSignal) {
    if (!selected || signal.aborted) return;
    setSource(selected);
    setSubmitted(undefined);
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
    setSubmitted(undefined);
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
  function showOperation(operation: Operation | null, signal: AbortSignal) {
    if (signal.aborted) return;
    if (
      operation &&
      target &&
      operation.target.id === target.id &&
      operation.target.hostId === target.hostId &&
      operation.target.sessionEpoch === target.sessionEpoch
    ) {
      setSubmitted(operation);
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
  function fields(keys: readonly (keyof TransferDraft)[], inline = false) {
    return keys.map((field) => (
      <label
        key={field}
        className={
          inline ? "grid min-w-0 content-end gap-1 text-sm" : undefined
        }
      >
        <span>{labels[field]}</span>
        <Input
          inputMode="numeric"
          value={draft[field] ?? ""}
          onChange={(event) =>
            setDraft((current) => ({ ...current, [field]: event.target.value }))
          }
        />
      </label>
    ));
  }
  const range = validRange ? (
    <output
      aria-label={labels.preview}
      data-surface={isBrowser ? "transparent" : undefined}
      className={
        isBrowser
          ? "min-h-0 p-0 text-sm tabular-nums text-muted-foreground"
          : undefined
      }
    >
      [{draft.offset}, {(offset + length).toString()}) / {sourceLength}
    </output>
  ) : (
    sourceName && <p role="status">{labels.invalidRange}</p>
  );
  const desktopPreview = source && (
    <div className="mt-2 grid min-w-0 gap-2">
      {range}
      {desktopSampleLoading && (
        <p role="status">{browserLabels.samplePending}</p>
      )}
      {validRange && desktopSample !== undefined && (
        <TransferSample
          hex={desktopSample}
          offset={String(offset)}
          truncated={length > TRANSFER_SAMPLE_BYTES}
          labels={browserLabels}
        />
      )}
    </div>
  );
  return (
    <section
      aria-label={labels.transferOptions}
      aria-busy={action.busy}
      className="workbench-tool-form"
    >
      <h3 className="sr-only">{labels.transferOptions}</h3>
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
            <div
              className={
                isBrowser ? "grid min-w-0 gap-1.5" : "workbench-form-row"
              }
            >
              {isBrowser ? (
                <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 text-sm">
                  <span>{labels.source}</span>
                  <span
                    className="text-muted-foreground tabular-nums"
                    title={sourceLength}
                  >
                    {labels.fileSize}{" "}
                    {sourceLength ? formatByteSize(sourceLength) : "—"}
                  </span>
                </div>
              ) : (
                <span>{labels.source}</span>
              )}
              <div
                className={
                  dragging
                    ? "workbench-file-selection ring-1 ring-ring"
                    : "workbench-file-selection"
                }
                ref={dropZone}
              >
                {isBrowser && sourceName ? (
                  <Input
                    aria-label={labels.source}
                    title={sourceName}
                    value={sourceName}
                    readOnly
                  />
                ) : (
                  <output
                    aria-label={labels.source}
                    title={sourceName}
                    data-surface="control"
                  >
                    {sourceName ??
                      (isBrowser || pickDroppedSource
                        ? labels.dropSource
                        : labels.selectSource)}
                  </output>
                )}
                <WorkbenchIconButton
                  label={labels.selectSource}
                  variant="outline"
                  disabled={
                    isBrowser
                      ? !canPickBrowser
                      : locked ||
                        (lanFileTransfer ? !allowed || !target : !pickSource)
                  }
                  onClick={() => {
                    if (isBrowser) fileInput.current?.click();
                    else if (lanFileTransfer && target)
                      void action.run(async (signal) => {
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
                      });
                    else if (pickSource)
                      void action.run(async (signal) => {
                        acceptSource(await pickSource(signal), signal);
                      });
                  }}
                >
                  <FolderOpen aria-hidden="true" />
                </WorkbenchIconButton>
              </div>
            </div>
            {!isBrowser && (
              <div className="workbench-form-row">
                <span>{labels.fileSize}</span>
                <output title={sourceLength}>
                  {sourceLength ? formatByteSize(sourceLength) : "—"}
                </output>
              </div>
            )}
          </div>
          {isBrowser ? (
            <>
              {selectionError && (
                <p role="alert">{browserLabels.invalidFile}</p>
              )}
              {(!allowed || disabled) && (
                <p className="text-sm text-muted-foreground">
                  {browserLabels.unavailable}
                </p>
              )}
              <fieldset disabled={locked || !allowed || needsReceipt}>
                <legend className="sr-only">{labels.transferOptions}</legend>
                <div className="grid grid-cols-2 gap-2">
                  {fields(["offset", "length"], true)}
                </div>
              </fieldset>
              {range}
              {browserSource && validRange && (
                <BrowserTransferPreview
                  file={browserSource}
                  offset={Number(offset)}
                  length={Number(length)}
                  labels={browserLabels}
                />
              )}
            </>
          ) : (
            desktopPreview
          )}
        </TabsContent>
        <TabsContent value="advanced" className="workbench-tool-page">
          <fieldset
            disabled={locked || (isBrowser && (!allowed || needsReceipt))}
          >
            <legend className="sr-only">{labels.transferOptions}</legend>
            <div className="workbench-form-fields">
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
          {sourceName && !validOptions && (
            <p role="status">{labels.invalidTransferOptions}</p>
          )}
          {!isBrowser && desktopPreview}
        </TabsContent>
      </Tabs>
      {current && (
        <>
          <output role="status">
            {labels.operationText.states[current.state]}
          </output>
          <TransferProgress
            operation={current}
            labels={labels.operationText.transfer}
            readProgress={readTransferProgress}
          />
          {active && onCancel && (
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
          )}
        </>
      )}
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
      {feedback && <p role="status">{feedback}</p>}
      {needsReceipt && !action.busy && (
        <p role="status">{browserLabels.receiptPending}</p>
      )}
      <div className="workbench-tool-footer">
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
        ) : needsReceipt && browserFile ? (
          <Button
            type="button"
            size="sm"
            disabled={action.busy}
            onClick={() =>
              void action.run(async (wait) => {
                setFeedback(undefined);
                const operation = await browserFile.recover(wait);
                showOperation(operation, wait);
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

function useDesktopTransferSample(
  source: TransferSource | undefined,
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
    // 旧请求可能仍在 Host 核对文件，等它结束再读取新选区。
    pending.current = pending.current.then(async () => {
      if (!current) return;
      let hex: string | null = null;
      try {
        const maxBytes =
          length < TRANSFER_SAMPLE_BYTES ? length : TRANSFER_SAMPLE_BYTES;
        if ("ticket" in source) {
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
    });
    return () => {
      current = false;
    };
  }, [request]);
  return sample?.request === request ? sample.hex : undefined;
}

function BrowserTransferPreview({
  file,
  offset,
  length,
  labels,
}: {
  file: File;
  offset: number;
  length: number;
  labels: TransferOptionsLabels["browserFile"];
}) {
  const [sample, setSample] = useState<{
    file: File;
    offset: number;
    length: number;
    hex: string | null;
  }>();
  useEffect(() => {
    let active = true;
    void file
      .slice(offset, offset + Math.min(length, Number(TRANSFER_SAMPLE_BYTES)))
      .arrayBuffer()
      .then(
        (bytes) => {
          if (active)
            setSample({
              file,
              offset,
              length,
              hex: formatHex(new Uint8Array(bytes)),
            });
        },
        () => {
          if (active) setSample({ file, offset, length, hex: null });
        },
      );
    return () => {
      active = false;
    };
  }, [file, offset, length]);
  if (
    sample?.file !== file ||
    sample.offset !== offset ||
    sample.length !== length
  )
    return null;
  return (
    <TransferSample
      hex={sample.hex}
      offset={String(offset)}
      truncated={length > Number(TRANSFER_SAMPLE_BYTES)}
      labels={labels}
    />
  );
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
    <div className="grid min-w-0 gap-1 text-sm">
      <span>{labels.sample}</span>
      <output
        aria-label={labels.sample}
        data-surface="reading"
        className="min-w-0 rounded-md border px-2 py-1.5 font-mono wrap-anywhere"
      >
        {offset}: {hex}
        {truncated ? " …" : ""}
      </output>
    </div>
  );
}
