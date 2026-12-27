import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SurfaceState } from "@/components/native-page";
import { ContractValidationError } from "@serial-workbench/contracts";
import { Button } from "@/components/ui/button";
import { guardActionEnter } from "@/commands/guard-action-enter";
import type {
  CaptureTailResult,
  ObjectRef,
  TerminalMode,
  TerminalSettings,
} from "@serial-workbench/contracts";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { ToolbarStatus } from "@/components/toolbar-status";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { nativeErrorCode } from "@/lib/native-error";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { StreamView } from "./stream-view";
import { CaptureDiagnosis } from "./capture-diagnosis";
import { CaptureRedactedRecords } from "./capture-redacted-records";
import { captureReceipt, captureRecordItems } from "./capture-record-items";
import { CaptureProvenance } from "./capture-provenance";
import type { WorkbenchLabels } from "./labels";
import {
  type StreamPresentationLabels,
  workbenchStatus,
} from "./stream-presentation";
import { operationFailureEventKey, WorkbenchNotice } from "./workbench-notice";
export type CaptureTailReader = HostContextValue["readCaptureTail"];
type TailPermission = { key: string; allowed: boolean };
export function CaptureTailPanel({
  reference,
  scopeKey,
  ready,
  read,
  watchActions,
  labels,
  terminalSettings,
  presentationLabels,
}: {
  reference: ObjectRef;
  scopeKey: string;
  ready: boolean;
  read?: CaptureTailReader;
  watchActions: HostContextValue["watchActions"];
  labels: WorkbenchLabels;
  terminalSettings?: TerminalSettings;
  presentationLabels?: StreamPresentationLabels;
}) {
  const { hostId, kind, id, revision } = reference;
  const provenance = labels.captureProvenance;
  const region = useRef<HTMLElement>(null);
  const [attempt, retry] = useState(0);
  const stableRef = useMemo(
    () => ({
      hostId,
      kind,
      id,
      ...(revision === undefined ? {} : { revision }),
    }),
    [hostId, kind, id, revision],
  );
  const inputs = useMemo<HostActionCheckInput[]>(
    () => [
      {
        actionId: "capture.tail",
        target: { hostId, kind, id },
        params: {
          captureRef: stableRef,
          maxRecords: "100",
          maxBytes: "262144",
        },
      },
    ],
    [stableRef, hostId, kind, id],
  );
  const key = JSON.stringify([scopeKey, stableRef]);
  // 授权未知时卸载已读内容。显示选择归当前录制，重新读回后还原。
  const [display, setDisplay] = useState<{
    key: string;
    mode?: TerminalMode;
    ansiSelected?: boolean;
  }>();
  const currentDisplay = display?.key === key ? display : undefined;
  const changeMode = useCallback(
    (mode: TerminalMode) =>
      setDisplay((current) => ({
        ...(current?.key === key ? current : { key }),
        mode,
      })),
    [key],
  );
  const changeAnsi = useCallback(
    (ansiSelected: boolean) =>
      setDisplay((current) => ({
        ...(current?.key === key ? current : { key }),
        ansiSelected,
      })),
    [key],
  );
  const [permission, setPermission] = useState<TailPermission>();
  const [loaded, setLoaded] = useState<{
    permission: TailPermission;
    value?: CaptureTailResult;
    code?: string;
    invalidReply?: boolean;
    eventKey?: string;
  }>();
  useEffect(() => {
    if (!ready) {
      setPermission(undefined);
      setLoaded(undefined);
      return;
    }
    let active = true;
    const stop = watchActions(inputs, (values) => {
      if (!active) return;
      const allowed = values.some(
        (value) =>
          JSON.stringify(value.input) === JSON.stringify(inputs[0]) &&
          value.result?.allowed === true &&
          value.error === null,
      );
      if (!allowed) setLoaded(undefined);
      setPermission((old) =>
        old?.key === key && old.allowed === allowed ? old : { key, allowed },
      );
    });
    return () => {
      active = false;
      stop();
    };
  }, [ready, watchActions, inputs, key]);
  const authority =
    ready && permission?.key === key && permission.allowed
      ? permission
      : undefined;
  useEffect(() => {
    if (!authority || !read) return;
    const controller = new AbortController();
    setLoaded(undefined);
    void read(stableRef, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted)
          setLoaded({ permission: authority, value });
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({
          permission: authority,
          code: nativeErrorCode(reason) ?? "",
          invalidReply: reason instanceof ContractValidationError,
          eventKey: operationFailureEventKey(reason),
        });
      });
    return () => controller.abort();
  }, [authority, read, stableRef, attempt]);
  // 撤权和重新授权可能在同一批次送达。只采用当前授权期间读取的结果。
  const result = loaded?.permission === authority ? loaded : undefined;
  const value = result?.value;
  const records =
    value?.records.flatMap((record) =>
      record.kind === "inline" ? [record.record] : [],
    ) ?? [];
  const unknownTx = records.some(
    (record) => captureReceipt(record)?.outcome === "unknown",
  )
    ? `TX · ${labels.unknown}`
    : undefined;
  const errors: Record<string, string> = {
    HOST_BUSY: labels.captureBusy,
    SOURCE_CHANGED: labels.captureChanged,
    REVISION_CONFLICT: labels.captureRevision,
  };
  const statusMessage =
    result?.code === "CAPTURE_ACTIVE"
      ? labels.captureActive
      : result?.code === "PERMISSION_DENIED"
        ? labels.captureDenied
        : undefined;
  const failureMessage =
    result?.code !== undefined && !statusMessage
      ? result.invalidReply
        ? provenance.invalidReply
        : (errors[result.code] ??
          labels.operationText.failure(result.code || undefined))
      : undefined;
  const incomplete =
    value?.state === "incomplete" ? labels.captureStates.incomplete : undefined;
  const toolbarStatus = value ? (
    <ToolbarStatus>
      {value.mode === "redacted" && <span>{labels.captureRedacted}</span>}
      {!value.containerComplete && (
        <span role="status" aria-label={labels.capturePartial}>
          {labels.containerComplete}: {labels.captureNo}
        </span>
      )}
      {value.containerComplete && incomplete ? (
        <span role="status">{incomplete}</span>
      ) : null}
      {unknownTx && (
        <span role="status" aria-label={unknownTx}>
          {unknownTx}
        </span>
      )}
      {read && (
        <CaptureDiagnosis
          key={key}
          label={labels.captureDiagnosis}
          read={read}
          tail={value}
        />
      )}
      <Popover>
        <PopoverTrigger asChild>
          <WorkbenchIconButton
            label={labels.captureTail + " · " + labels.expand}
            aria-description={incomplete}
            tooltip={incomplete && incomplete + " · " + labels.expand}
          >
            {incomplete ? (
              <TriangleAlert aria-hidden="true" />
            ) : (
              <ChevronDown aria-hidden="true" />
            )}
          </WorkbenchIconButton>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={labels.captureTail}
          className="desktop-toolbar-details"
        >
          <PopoverTitle>{labels.captureTail}</PopoverTitle>
          <dl className="workbench-capture-values px-3 text-xs">
            <div>
              <dt>{provenance.storageHost}</dt>
              <dd>
                <bdi>{value.captureRef.hostId}</bdi>
              </dd>
            </div>
            <div>
              <dt>
                {value.captureRef.kind === "file"
                  ? provenance.fileId
                  : provenance.recordingId}
              </dt>
              <dd>
                <bdi>{value.captureRef.id}</bdi>
                {value.captureRef.revision && (
                  <span className="block">
                    {provenance.version(value.captureRef.revision)}
                  </span>
                )}
              </dd>
            </div>
            <div>
              <dt>{labels.status}</dt>
              <dd>{labels.captureStates[value.state]}</dd>
            </div>
            <div>
              <dt>{labels.verified}</dt>
              <dd>{value.verifiedPrefix}</dd>
            </div>
            {(["containerComplete", "sourceContinuous"] as const).map(
              (field) => (
                <div key={field}>
                  <dt>{labels[field]}</dt>
                  <dd>{value[field] ? labels.captureYes : labels.captureNo}</dd>
                </div>
              ),
            )}
          </dl>
          <p className="px-3 text-xs">
            {labels.captureFirstRecord}: {value.firstRecord}
          </p>
          <CaptureProvenance records={value.records} labels={labels} />
          {!value.containerComplete || value.state === "incomplete" ? (
            <p role="status">{labels.capturePartial}</p>
          ) : null}
          {value.records.map((record) =>
            record.kind === "reference" ? (
              <p key={record.recordOrdinal} className="px-3 text-xs break-all">
                {labels.captureLargeRecord} #{record.recordOrdinal} ·{" "}
                {record.jsonBytes} {labels.bytes}
              </p>
            ) : null,
          )}
          {records.map((record) =>
            record.entry.kind === "tx_settlement" ? (
              <p key={record.recordOrdinal}>
                #{record.recordOrdinal} · {labels.receipt}:{" "}
                {workbenchStatus(record.entry.value.receipt.outcome, labels)} [
                {record.entry.value.receipt.byteStart},{" "}
                {record.entry.value.receipt.byteEnd})
              </p>
            ) : null,
          )}
        </PopoverContent>
      </Popover>
    </ToolbarStatus>
  ) : null;
  const contentStatus =
    !ready || !read
      ? labels.unavailable
      : !authority
        ? labels.captureDenied
        : !result
          ? labels.captureLoading
          : (statusMessage ??
            (value?.records.length === 0 ? labels.captureEmpty : undefined));
  return (
    <section
      ref={region}
      tabIndex={-1}
      aria-label={labels.captureTail}
      className="workbench-capture-tail"
    >
      <WorkbenchNotice
        inline
        noticeKey={`capture-tail:${key}:${result?.code ?? ""}`}
        eventKey={result?.eventKey}
        log={
          failureMessage
            ? {
                module: "capture",
                level: "error",
                code: result?.code || undefined,
                message: failureMessage,
              }
            : undefined
        }
      >
        {failureMessage}
      </WorkbenchNotice>
      {(!value || value.mode === "redacted") && (
        <div
          className="workbench-toolbar workbench-receive-toolbar"
          data-surface="transparent"
        >
          {toolbarStatus}
        </div>
      )}
      {value && (
        <>
          {value.mode === "redacted" ? (
            <CaptureRedactedRecords
              key={key}
              records={records}
              labels={labels}
            />
          ) : (
            <StreamView
              key={key}
              historyOnly
              items={captureRecordItems(records)}
              toolbarStatus={toolbarStatus}
              labels={labels}
              mode={currentDisplay?.mode}
              onReceiveModeChange={changeMode}
              ansiSelected={currentDisplay?.ansiSelected ?? false}
              onAnsiSelectedChange={changeAnsi}
              terminalSettings={terminalSettings}
              presentationLabels={presentationLabels}
            />
          )}
        </>
      )}
      {failureMessage && authority && (
        <div className="workbench-capture-failure">
          <SurfaceState
            failed
            action={
              <Button
                variant="outline"
                size="sm"
                onKeyDown={guardActionEnter}
                onClick={() => {
                  region.current?.focus({ preventScroll: true });
                  setLoaded(undefined);
                  retry((current) => current + 1);
                }}
              >
                {labels.retry}
              </Button>
            }
          >
            {provenance.readFailed}
            {revision && " · " + provenance.version(revision)}
            <span className="block text-muted-foreground text-xs">
              {failureMessage}
            </span>
          </SurfaceState>
        </div>
      )}
      {contentStatus ? (
        <div className="workbench-capture-empty">
          <p role="status">{contentStatus}</p>
        </div>
      ) : null}
    </section>
  );
}
