import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { formatHex } from "@serial-workbench/host-client";
import { matchesSessionOperation } from "@/lib/host-target";
import { followTransfer, transferAmounts } from "./transfer-operation";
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
import { Button } from "@/components/ui/button";
import { GuardedActionButton } from "./guarded-action-button";
import { SingleTokenInput } from "./single-token-input";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatByteSize, formatSampleTime } from "./metric-format";
import { nativeErrorCode } from "@/lib/native-error";
import { parseU64, U64_MAX } from "@/lib/u64";
import { useTransferSample, type TransferSource } from "./use-transfer-sample";
import { WorkbenchNotice } from "./workbench-notice";
import { WorkbenchWait } from "./workbench-wait";
import { useTransferSelection } from "./use-transfer-selection";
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

// 上限对齐 Host 的 validate_pacing 和 DurationMs，校验与提示共用。
const pacingLimits = {
  chunkBytes: [1n, 16_384n],
  bytesPerSecond: [1n, 16_777_216n],
  interChunkMs: [0n, 2_147_483_647n],
  writeWaitMs: [1n, 2_147_483_647n],
} as const;

function within(
  value: bigint | undefined,
  [min, max]: readonly [bigint, bigint],
): value is bigint {
  return value !== undefined && value >= min && value <= max;
}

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
  | "sendPressInterrupted"
  | "invalidRange"
  | "transferEvidence"
  | "unavailable"
  | "draft"
  | "saveUnavailable"
  | "cancel"
  | "cancelRequested",
  string
> & {
  stopWaiting: string;
  sourceSelection: Record<
    "choose" | "drop" | "stopped" | "dropStopped",
    string
  >;
  basic: string;
  advanced: string;
  fileSize: string;
  writeRestricted: string;
  integerRange: (min: string, max: string) => string;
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
  actorId?: string;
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
  actorId,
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
  // 文件名与长度可能相同。以每次选取区分文件，避免将本地路径或交接凭据用作控件标识。
  const [sourceVersion, setSourceVersion] = useState(0);
  const [pressInterrupted, setPressInterrupted] = useState(false);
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
  const { operation: current, changed } = followTransfer(
    previous,
    candidates,
    browserSource || source ? undefined : candidates[0],
  );
  const active = !!current && isOperationActive(current.state);
  const fromDraft =
    !!tracked?.fromDraft && current?.operationId === previous?.operationId;
  if (current && changed && (previous || active))
    setTracked({ operation: current, fromDraft });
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
  const issueId = useId();
  const validChunk = within(chunk, pacingLimits.chunkBytes);
  const validRate = within(rate, pacingLimits.bytesPerSecond);
  const validInterval = within(interval, pacingLimits.interChunkMs);
  const validWait = within(wait, pacingLimits.writeWaitMs);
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
    validRange
      ? length < TRANSFER_SAMPLE_BYTES
        ? length
        : TRANSFER_SAMPLE_BYTES
      : undefined,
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
  const restriction =
    writeNotice ??
    (lanFileTransfer && handoff.denied && !accessLost
      ? labels.writeRestricted
      : undefined);
  const selection = useTransferSelection(
    action,
    Boolean(disabled || active || handoff.denied),
    sessionRevision,
  );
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
    setSourceVersion((version) => version + 1);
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
    selection.select("drop", async (signal) => {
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
    setSourceVersion((version) => version + 1);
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
    setPressInterrupted(false);
    selection.clear();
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
        <SingleTokenInput
          inputMode="numeric"
          aria-invalid={invalidFields[field]}
          aria-describedby={
            invalidFields[field]
              ? issueId +
                "-" +
                (field === "offset" || field === "length" ? "range" : field)
              : undefined
          }
          value={draft[field] ?? ""}
          onValueChange={(value) => {
            selection.clear();
            setDraft((current) => ({ ...current, [field]: value }));
          }}
        />
      </label>
    ));
  }
  const preview = sourceName && (
    <div className="grid min-w-0 gap-1 text-sm tabular-nums wrap-anywhere">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <span
          id={issueId + "-source"}
          role="status"
          title={sourceName}
          className="font-medium"
        >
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
        <p id={issueId + "-range"} className="text-destructive" role="status">
          {labels.invalidRange}
        </p>
      ) : sampleLoading ? (
        <p role="status">{browserLabels.samplePending}</p>
      ) : (
        sample !== undefined && (
          <TransferSample
            hex={sample && formatHex(sample)}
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
      aria-busy={action.busy && !selection.waiting}
      onKeyDownCapture={guardControlActivation}
      className="workbench-tool-form workbench-raw-transfer"
    >
      <h3 className="sr-only">{labels.transferOptions}</h3>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
        {current && !browserProgress && (
          <TransferProgressDetails
            key={JSON.stringify([
              current.executionHostId,
              current.operationId,
              current.target.sessionEpoch,
            ])}
            summaryId={issueId + "-progress"}
            actorId={actorId}
            operation={current}
            labels={labels.operationText}
            readProgress={readTransferProgress}
          />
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
                  key={JSON.stringify([sessionRevision, canPickBrowser])}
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
                  buttonRef={selection.trigger}
                  ariaDisabled={selection.waiting}
                  selectionRef={dropZone}
                  dragging={dragging}
                  disabled={
                    isBrowser
                      ? !canPickBrowser
                      : (locked && !selection.waiting) ||
                        (lanFileTransfer ? !allowed || !target : !pickSource)
                  }
                  onChoose={() => {
                    if (isBrowser) fileInput.current?.click();
                    else if (lanFileTransfer && target)
                      selection.select("choose", (wait) =>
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
                      selection.select("choose", async (signal) => {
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
        {feedback && <p role="status">{feedback}</p>}
        {needsReceipt && !action.busy && (
          <p role="status">{browserLabels.receiptPending}</p>
        )}
      </div>
      {(!active || fromDraft) && preview}
      {!active &&
        !browserProgress &&
        selection.phase &&
        !restriction &&
        (selection.waiting ? (
          <WorkbenchWait
            trigger={selection.trigger}
            stopLabel={labels.stopWaiting}
            message={labels.sourceSelection[selection.phase]}
            id={issueId + "-selection"}
            onStop={selection.stop}
          />
        ) : (
          <p
            role="status"
            id={issueId + "-selection"}
            className="text-sm wrap-anywhere"
          >
            {labels.sourceSelection[selection.phase]}
          </p>
        ))}
      {!active &&
        !browserProgress &&
        (!validOptions ? (
          <div role="status" className="text-sm text-destructive wrap-anywhere">
            {(
              [
                "chunkBytes",
                "bytesPerSecond",
                "interChunkMs",
                "writeWaitMs",
              ] as const
            ).map((field) => {
              if (!invalidFields[field]) return null;
              const [min, max] = pacingLimits[field];
              return (
                <p key={field} id={issueId + "-" + field}>
                  {labels.advanced} · {labels[field]} ·{" "}
                  {labels.integerRange(String(min), String(max))}
                </p>
              );
            })}
          </div>
        ) : pacing && !restriction && !selection.phase ? (
          <p
            role="status"
            className="text-sm tabular-nums text-muted-foreground wrap-anywhere"
          >
            {labels.pacing(String(pacing.chunks), String(pacing.delayMs))}
          </p>
        ) : null)}
      {restriction && (
        <p
          role="status"
          id={issueId + "-write"}
          className="text-sm wrap-anywhere"
        >
          {restriction}
        </p>
      )}
      {canSend && pressInterrupted && (
        <p
          role="status"
          id={issueId + "-interrupted"}
          className="text-sm wrap-anywhere"
        >
          {labels.sendPressInterrupted}
        </p>
      )}
      <div className="workbench-tool-footer">
        {destination && (
          <p
            id={issueId + "-destination"}
            className="min-w-0 flex-1 text-sm font-medium text-balance break-keep wrap-anywhere"
          >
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
            describedBy={[
              issueId + "-progress",
              fromDraft && sourceName && issueId + "-source",
              destination && issueId + "-destination",
            ]
              .filter(Boolean)
              .join(" ")}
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
          <GuardedActionButton
            scope={
              canSend
                ? JSON.stringify([sourceVersion, sessionRevision, draft])
                : "disabled"
            }
            size="sm"
            disabled={!canSend}
            onInterrupt={() => {
              if (!action.busy || selection.waiting) setPressInterrupted(true);
            }}
            aria-describedby={
              restriction
                ? issueId + "-write"
                : selection.phase
                  ? issueId + "-selection"
                  : canSend && pressInterrupted
                    ? issueId + "-interrupted"
                    : undefined
            }
            onClick={send}
          >
            {labels.sendFile}
          </GuardedActionButton>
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

function TransferProgressDetails({
  summaryId,
  actorId,
  operation,
  labels,
  readProgress,
}: {
  summaryId: string;
  actorId?: string;
  operation: Operation;
  labels: OperationText;
  readProgress?: TransferReadProgressReader;
}) {
  const { result, requested, accepted, unknown } = transferAmounts(operation);
  const settled =
    operation.state === "succeeded" || operation.state === "cancelled";
  const compact =
    settled &&
    unknown === 0n &&
    accepted !== undefined &&
    requested !== undefined &&
    accepted <= requested;
  // 进入明确终态才收回明细。用户主动展开后，后续回执刷新不改变阅读位置。
  const phase = isOperationActive(operation.state)
    ? "active"
    : compact
      ? "summary"
      : "review";
  const [choice, setChoice] = useState<{
    phase: typeof phase;
    open: boolean;
  }>();
  const expanded = choice?.phase === phase ? choice.open : !compact;
  const bytes = (value: bigint) => formatByteSize(String(value));
  return (
    <details
      open={expanded}
      onToggle={(event) => {
        const open = event.currentTarget.open;
        if (open !== expanded) setChoice({ phase, open });
      }}
      className="min-w-0 shrink-0 text-sm"
    >
      <summary
        id={summaryId}
        data-surface="transparent"
        className="cursor-pointer wrap-anywhere"
      >
        <span role="status" className="font-medium">
          {labels.states[operation.state]}
        </span>
        {accepted !== undefined && (
          <span className="ml-2 tabular-nums">
            <span className="sr-only">{labels.transfer.acceptedBytes} </span>
            {bytes(accepted)}
            {requested !== undefined && " / " + bytes(requested)}
          </span>
        )}
        {actorId && (
          <span className="ml-2 text-xs text-muted-foreground">
            {operation.actorId === actorId
              ? labels.thisClient
              : labels.otherClient}
          </span>
        )}
        <time
          dateTime={operation.acceptedAt}
          title={operation.acceptedAt}
          className="ml-2 text-xs text-muted-foreground tabular-nums"
        >
          {formatSampleTime(operation.acceptedAt)}
        </time>
        {!expanded && unknown !== undefined && unknown > 0n && (
          <span className="block font-medium">
            {labels.transfer.unknownBytes} {bytes(unknown)}
          </span>
        )}
        {!expanded && result && settled && (
          <span className="block text-xs text-muted-foreground">
            {result.peerAcknowledged
              ? labels.transfer.peerConfirmed
              : labels.transfer.peerUnconfirmed}
          </span>
        )}
        {!expanded && operation.state === "unknown" && (
          <span className="block">{labels.transfer.unknownHint}</span>
        )}
      </summary>
      {expanded && (
        <div className="mt-2">
          <TransferProgress
            operation={operation}
            labels={labels.transfer}
            readProgress={readProgress}
          />
        </div>
      )}
    </details>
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
