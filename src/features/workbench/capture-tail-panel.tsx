import { useCallback, useEffect, useMemo, useState } from "react";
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
import { ChevronDown } from "lucide-react";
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
import { CaptureRedactedRecords } from "./capture-redacted-records";
import {
  captureRecordItems,
  captureRecordSources,
} from "./capture-record-items";
import type { WorkbenchLabels } from "./labels";
import type { StreamPresentationLabels } from "./stream-presentation";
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
          eventKey: operationFailureEventKey(reason),
        });
      });
    return () => controller.abort();
  }, [authority, read, stableRef]);
  // 撤权和重新授权可能在同一批次送达。只采用当前授权期间读取的结果。
  const result = loaded?.permission === authority ? loaded : undefined;
  const value = result?.value;
  const records =
    value?.records.flatMap((record) =>
      record.kind === "inline" ? [record.record] : [],
    ) ?? [];
  const unknownTx = records.flatMap((record) =>
    record.entry.kind === "tx_settlement" &&
    record.entry.value.receipt.outcome === "unknown"
      ? [record.entry.value.receipt.outcome]
      : [],
  )[0];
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
      ? (errors[result.code] ??
        labels.operationText.failure(result.code || undefined))
      : undefined;
  const toolbarStatus = value ? (
    <ToolbarStatus>
      {value.mode === "redacted" && <span>{labels.captureRedacted}</span>}
      {!value.containerComplete && (
        <span role="status" aria-label={labels.capturePartial}>
          {labels.containerComplete}: {labels.captureNo}
        </span>
      )}
      {value.containerComplete && value.state === "incomplete" ? (
        <span role="status">{labels.captureStates.incomplete}</span>
      ) : null}
      {unknownTx && (
        <span role="status" aria-label={labels.txUnknownBytes}>
          TX · {labels.unknown}
        </span>
      )}
      <Popover>
        <PopoverTrigger asChild>
          <WorkbenchIconButton
            label={labels.captureTail + " · " + labels.expand}
          >
            <ChevronDown aria-hidden="true" />
          </WorkbenchIconButton>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={labels.captureTail}
          className="desktop-toolbar-details"
        >
          <PopoverTitle>{labels.captureTail}</PopoverTitle>
          <dl className="px-3 text-xs space-y-1">
            <div>
              <dt>{labels.captureFingerprint}</dt>
              <dd className="break-all">{value.sourceFingerprint}</dd>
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
          <details className="px-3 text-xs">
            <summary>{labels.captureSource}</summary>
            <ul>
              {captureRecordSources(records).map((source) => (
                <li key={source}>{source}</li>
              ))}
            </ul>
          </details>
          {!value.containerComplete || value.state === "incomplete" ? (
            <p role="status">{labels.capturePartial}</p>
          ) : null}
          {value.records.map((record) =>
            record.kind === "reference" ? (
              <p key={record.recordOrdinal} className="px-3 text-xs break-all">
                {labels.captureLargeRecord} #{record.recordOrdinal} ·{" "}
                {record.jsonBytes} {labels.bytes} · SHA-256 {record.jsonSha256}
              </p>
            ) : null,
          )}
          {records.map((record) =>
            record.entry.kind === "tx_settlement" ? (
              <p key={record.recordOrdinal}>
                {labels.receipt}: {record.entry.value.receipt.operationId} ·{" "}
                {record.entry.value.receipt.outcome} [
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
    <section aria-label={labels.captureTail} className="workbench-capture-tail">
      <WorkbenchNotice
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
        {failureMessage ? <span role="alert">{failureMessage}</span> : null}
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
      {contentStatus ? (
        <div className="workbench-capture-empty">
          <p role="status">{contentStatus}</p>
        </div>
      ) : null}
    </section>
  );
}
