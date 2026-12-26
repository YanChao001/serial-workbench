import type {
  CaptureStatusResult,
  CaptureStorageStatus,
  ObjectRef,
  Operation,
} from "@serial-workbench/contracts";
import { ContractValidationError } from "@serial-workbench/contracts";
import {
  recordingKey,
  recordingReference,
  matchesRecording,
} from "./capture-receipt";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { RotateCw } from "lucide-react";
import { isOperationActive } from "@/lib/operation-state";
import { Button } from "@/components/ui/button";
import { nativeErrorCode } from "@/lib/native-error";
import type { WorkbenchLabels } from "./labels";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { formatByteSize } from "./metric-format";
import {
  notifyWorkbenchMessage,
  operationFailureEventKey,
  WorkbenchNotice,
} from "./workbench-notice";
import { useToolActionAvailability } from "./use-tool-action-availability";

function captureKey(reference: ObjectRef): string {
  return JSON.stringify([
    reference.hostId,
    reference.kind,
    reference.id,
    reference.revision,
  ]);
}
function captureInput(
  actionId: string,
  reference: ObjectRef,
): HostActionCheckInput {
  return {
    actionId,
    target: {
      hostId: reference.hostId,
      kind: reference.kind,
      id: reference.id,
    },
    params: { captureRef: reference },
  };
}
export type CaptureStatusReader = (
  reference: ObjectRef,
  signal?: AbortSignal,
) => Promise<CaptureStatusResult>;
/** 等待本次停止操作的真实终态；录制最终状态仍以独立状态快照为准。 */
export type CaptureStopper = (
  reference: ObjectRef,
  signal?: AbortSignal,
) => Promise<void>;
type Failure = {
  code?: string;
  eventKey?: string;
};
function captureFailure(reason: unknown): Failure {
  return {
    code: nativeErrorCode(reason),
    eventKey: operationFailureEventKey(reason),
  };
}
function CaptureFailureNotice({
  failure,
  labels,
  context,
}: {
  failure: Failure | undefined;
  labels: WorkbenchLabels;
  context: string;
}) {
  const message = failure
    ? labels.operationText.failure(failure.code)
    : undefined;
  return (
    <WorkbenchNotice
      noticeKey={`${context}:${failure?.code ?? "unknown"}`}
      eventKey={failure?.eventKey}
      log={{
        module: "capture",
        level: "error",
        code: failure?.code,
        message: message ?? "",
      }}
    >
      {message ? <span role="alert">{message}</span> : null}
    </WorkbenchNotice>
  );
}
type LiveCaptureStatusProps = {
  noticeOnly?: boolean;
  reference: ObjectRef;
  read: CaptureStatusReader;
  onStop?: CaptureStopper;
  disabled: boolean;
  labels: WorkbenchLabels;
  watchActions: HostContextValue["watchActions"];
};
export function LiveCaptureStatus(props: LiveCaptureStatusProps) {
  return <LiveCaptureStatusView key={captureKey(props.reference)} {...props} />;
}
function LiveCaptureStatusView({
  reference,
  read,
  ...props
}: LiveCaptureStatusProps) {
  const [value, setValue] = useState<CaptureStatusResult>();
  const [failure, setFailure] = useState<Failure>();
  const [attempt, setAttempt] = useState(0);
  const failedAttempt = useRef<
    | {
        read: CaptureStatusReader;
        attempt: number;
      }
    | undefined
  >(undefined);
  const { hostId, kind, id, revision } = reference;
  const stableReference = useMemo(
    () => ({
      hostId,
      kind,
      id,
      ...(revision === undefined ? {} : { revision }),
    }),
    [hostId, kind, id, revision],
  );
  const inputs = useMemo(
    () => [captureInput("capture.status", stableReference)],
    [stableReference],
  );
  const allowed = useToolActionAvailability(inputs, props.watchActions);
  const canRead = !props.disabled && allowed(inputs[0]);
  useEffect(() => {
    if (
      !canRead ||
      value ||
      (failedAttempt.current?.read === read &&
        failedAttempt.current.attempt === attempt)
    )
      return;
    const controller = new AbortController();
    setFailure(undefined);
    void read(stableReference, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setValue(next);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          failedAttempt.current = { read, attempt };
          setFailure(captureFailure(reason));
        }
      });
    return () => controller.abort();
  }, [stableReference, read, attempt, canRead, value]);
  return value ? (
    <CaptureStatusView
      key={captureKey(value.captureRef)}
      {...props}
      value={value}
      read={read}
      fresh
    />
  ) : props.noticeOnly ? null : (
    <div aria-busy={canRead && !failure} className="workbench-toolbar">
      <span role="status">
        {failure || !canRead
          ? props.labels.captureStatusUnavailable
          : props.labels.loading}
      </span>
      <WorkbenchIconButton
        label={props.labels.retry}
        className={failure ? undefined : "invisible"}
        disabled={!failure || !canRead}
        onClick={() => setAttempt((current) => current + 1)}
      >
        <RotateCw aria-hidden="true" />
      </WorkbenchIconButton>
      <CaptureFailureNotice
        failure={failure}
        labels={props.labels}
        context={`read:${captureKey(stableReference)}`}
      />
    </div>
  );
}
function CaptureStorageValues({
  storage,
  labels,
  exact,
}: {
  storage: CaptureStorageStatus;
  labels: WorkbenchLabels["captureStorage"];
  exact: boolean;
}) {
  const size = (bytes: string) =>
    exact ? `${bytes} B` : formatByteSize(bytes);
  return (
    <>
      <div>
        <dt>{labels.volumes}</dt>
        <dd>{new Intl.NumberFormat().format(BigInt(storage.volumeCount))}</dd>
      </div>
      <div>
        <dt>{labels.capacity}</dt>
        <dd title={storage.capacityBytes}>{size(storage.capacityBytes)}</dd>
      </div>
      <div>
        <dt>{labels.reserve}</dt>
        <dd title={storage.reserveBytes}>{size(storage.reserveBytes)}</dd>
      </div>
      {storage.availableBytes !== undefined && (
        <div>
          <dt>{labels.available}</dt>
          <dd title={storage.availableBytes}>{size(storage.availableBytes)}</dd>
        </div>
      )}
      {storage.stopReason && (
        <div>
          <dt>{labels.stopped}</dt>
          <dd>{labels.stopReasons[storage.stopReason]}</dd>
        </div>
      )}
    </>
  );
}

export function CaptureStorageAlerts({
  operations,
  read,
  watchActions,
  labels,
}: {
  operations: readonly Operation[];
  read: CaptureStatusReader;
  watchActions: HostContextValue["watchActions"];
  labels: WorkbenchLabels;
}) {
  return operations.map((operation) => {
    if (
      (operation.actionId !== "capture.start" &&
        operation.actionId !== "lan.recording.start") ||
      !isOperationActive(operation.state)
    )
      return null;
    return (
      <RecordingStatus
        key={recordingKey(operation)}
        operation={operation}
        read={read}
        watchActions={watchActions}
        labels={labels}
        disabled={false}
        noticeOnly
      />
    );
  });
}

type CaptureStatusProps = {
  noticeOnly?: boolean;
  value: CaptureStatusResult;
  read?: CaptureStatusReader;
  onStop?: CaptureStopper;
  disabled: boolean;
  labels: WorkbenchLabels;
  watchActions: HostContextValue["watchActions"];
  open?: {
    label: string;
    run: (reference: ObjectRef) => void;
    replay?: { label: string; run: (reference: ObjectRef) => void };
  };
};
export function RecordingStatus({
  operation,
  read,
  ...props
}: Omit<CaptureStatusProps, "value"> & { operation: Operation }) {
  const { operationId, result } = operation;
  const checkedRead = useMemo<CaptureStatusReader | undefined>(
    () =>
      read &&
      (async (reference, signal) => {
        const status = await read(reference, signal);
        if (!matchesRecording(status, operationId))
          throw new ContractValidationError();
        return status;
      }),
    [read, operationId],
  );
  const reference = recordingReference(operation);
  if (!reference) return null;
  if (result?.kind === "capture_status")
    return <CaptureStatus {...props} value={result.value} read={checkedRead} />;
  return checkedRead ? (
    <LiveCaptureStatus {...props} reference={reference} read={checkedRead} />
  ) : null;
}
export function CaptureStatus(props: CaptureStatusProps) {
  return (
    <CaptureStatusView key={captureKey(props.value.captureRef)} {...props} />
  );
}
function CaptureStatusView({
  value,
  read,
  onStop,
  disabled,
  labels,
  watchActions,
  fresh = false,
  noticeOnly = false,
  open,
}: CaptureStatusProps & { fresh?: boolean }) {
  const [snapshot, setSnapshot] = useState({ value, status: value });
  const status = snapshot.value === value ? snapshot.status : value;
  const [conflict, setConflict] = useState(false);
  const [readFailure, setReadFailure] = useState<Failure>();
  const [stopFailure, setStopFailure] = useState<Failure>();
  const [retrying, setRetrying] = useState(false);
  const statusRef = useRef<HTMLSpanElement>(null);
  const lastKnownId = useId();
  const [busy, setBusy] = useState(false);
  const [stopRequested, setStopRequested] = useState(false);
  const [exactBytes, setExactBytes] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const observed = useRef(fresh);
  const { hostId, kind, id, revision } = status.captureRef;
  const reference = useMemo(
    () => ({
      hostId,
      kind,
      id,
      ...(revision === undefined ? {} : { revision }),
    }),
    [hostId, kind, id, revision],
  );
  const inputs = useMemo(
    () => [
      captureInput("capture.status", reference),
      captureInput("capture.stop", reference),
    ],
    [reference],
  );
  const allowed = useToolActionAvailability(inputs, watchActions);
  const canRead = !disabled && !!read && allowed(inputs[0]);
  const summary = status.summary;
  const active =
    summary.state === "recording" || summary.state === "finalizing";
  const stale = !!readFailure || (active && !!read && !canRead);
  const storage = !disabled && allowed(inputs[0]) ? summary.storage : undefined;
  const lowSpace = active && storage?.lowSpace === true;
  const warning = labels.captureStorage.lowSpace;
  useEffect(() => {
    if (lowSpace)
      notifyWorkbenchMessage(
        `capture-storage:${captureKey(reference)}`,
        warning,
        "warning",
      );
  }, [lowSpace, reference, warning]);
  useEffect(() => {
    if (
      !canRead ||
      !read ||
      (!active && observed.current) ||
      (readFailure && !retrying)
    )
      return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let reading = false;
    let failed = false;
    let finished = false;
    async function poll() {
      if (
        controller.signal.aborted ||
        reading ||
        document.hidden ||
        failed ||
        finished
      )
        return;
      reading = true;
      try {
        const next = await read!(reference, controller.signal);
        if (!controller.signal.aborted) {
          setReadFailure(undefined);
          setRetrying(false);
          setConflict(false);
          observed.current = true;
          finished =
            next.summary.state !== "recording" &&
            next.summary.state !== "finalizing";
          setSnapshot({ value, status: next });
        }
      } catch (reason: unknown) {
        if (!controller.signal.aborted) {
          failed = true;
          setRetrying(false);
          if (reason instanceof ContractValidationError) setConflict(true);
          setReadFailure(captureFailure(reason));
        }
      } finally {
        reading = false;
        if (
          !controller.signal.aborted &&
          !document.hidden &&
          !failed &&
          !finished
        )
          timer = setTimeout(() => void poll(), 1000);
      }
    }
    function visible() {
      clearTimeout(timer);
      if (!document.hidden) void poll();
    }
    document.addEventListener("visibilitychange", visible);
    // 已有真实状态时先保留该快照，之后仅在可见期间顺序采样。
    if (retrying) void poll();
    else timer = setTimeout(() => void poll(), 1000);
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [canRead, read, active, reference, value, retrying, readFailure]);
  useEffect(
    () => () => {
      pending.current?.abort();
    },
    [],
  );
  async function stop() {
    if (
      conflict ||
      pending.current ||
      disabled ||
      !onStop ||
      stopRequested ||
      summary.state !== "recording" ||
      !allowed(inputs[1])
    )
      return;
    const controller = new AbortController();
    statusRef.current?.focus();
    pending.current = controller;
    setBusy(true);
    setStopFailure(undefined);
    try {
      await onStop(reference, controller.signal);
      if (!controller.signal.aborted) setStopRequested(true);
    } catch (reason: unknown) {
      if (!controller.signal.aborted) setStopFailure(captureFailure(reason));
    } finally {
      if (pending.current === controller) pending.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  if (noticeOnly) return null;
  return (
    <section aria-label={labels.capture} className="grid gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {stale ? (
          <span
            id={lastKnownId}
            className="text-muted-foreground"
            role="status"
          >
            {labels.captureLastKnown}
          </span>
        ) : null}
        <span
          ref={statusRef}
          aria-describedby={stale ? lastKnownId : undefined}
          tabIndex={-1}
          role="status"
          className="font-medium"
        >
          {labels.captureStates[summary.state]}
        </span>
        {summary.mode === "redacted" && <span>{labels.captureRedacted}</span>}
        {storage && (
          <Button
            type="button"
            size="sm"
            variant={exactBytes ? "secondary" : "outline"}
            aria-pressed={exactBytes}
            onClick={() => setExactBytes((current) => !current)}
          >
            {labels.captureStorage.exact}
          </Button>
        )}
      </div>
      {lowSpace && <p role="status">{warning}</p>}
      <dl className="workbench-capture-values">
        {(["written", "flushed", "synced", "verified"] as const).map((key) => (
          <div key={key}>
            <dt>{labels[key]}</dt>
            <dd aria-label={labels[key]} title={summary.watermarks[key]}>
              {new Intl.NumberFormat().format(BigInt(summary.watermarks[key]))}{" "}
              {labels.operationText.records}
            </dd>
          </div>
        ))}
        {storage && (
          <CaptureStorageValues
            storage={storage}
            exact={exactBytes}
            labels={labels.captureStorage}
          />
        )}
        <div>
          <dt>{labels.containerComplete}</dt>
          <dd>
            {summary.containerComplete ? labels.captureYes : labels.captureNo}
          </dd>
        </div>
        <div>
          <dt>{labels.sourceContinuous}</dt>
          <dd>
            {summary.sourceContinuous ? labels.captureYes : labels.captureNo}
          </dd>
        </div>
      </dl>
      {summary.state === "failed" && (
        <p className="text-muted-foreground">
          {BigInt(summary.watermarks.written) >
          BigInt(summary.watermarks.synced)
            ? `${labels.captureUnsyncedTail} `
            : null}
          {labels.captureVerifyRecovery}
        </p>
      )}
      <div className="workbench-toolbar">
        {open && reference.revision && !active ? (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={disabled || !canRead}
              onClick={() => open.run(reference)}
            >
              {open.label}
            </Button>
            {open.replay ? (
              <Button
                size="sm"
                variant="outline"
                disabled={disabled || !canRead}
                onClick={() => open.replay?.run(reference)}
              >
                {open.replay.label}
              </Button>
            ) : null}
          </>
        ) : (
          <Button
            size="sm"
            variant="outline"
            aria-busy={busy}
            disabled={
              disabled ||
              conflict ||
              busy ||
              stopRequested ||
              !onStop ||
              summary.state !== "recording" ||
              !allowed(inputs[1])
            }
            onClick={() => void stop()}
          >
            {labels.stopCapture}
          </Button>
        )}
        <WorkbenchIconButton
          label={labels.retry}
          className={readFailure ? undefined : "invisible"}
          disabled={!readFailure || !canRead || retrying}
          aria-busy={retrying}
          onClick={() => {
            statusRef.current?.focus();
            setRetrying(true);
          }}
        >
          <RotateCw aria-hidden="true" />
        </WorkbenchIconButton>
      </div>
      {(busy || stopRequested) && active ? (
        <p role="status" className="text-muted-foreground">
          {labels.stopRequested}
        </p>
      ) : null}
      <CaptureFailureNotice
        failure={retrying ? undefined : readFailure}
        labels={labels}
        context={`read:${captureKey(reference)}`}
      />
      <CaptureFailureNotice
        failure={
          summary.state === "complete" && summary.containerComplete
            ? undefined
            : stopFailure
        }
        labels={labels}
        context={`stop:${captureKey(reference)}`}
      />
    </section>
  );
}
