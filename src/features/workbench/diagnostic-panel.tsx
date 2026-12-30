import { useUnsavedWork } from "@/providers/unsaved-work";
import type { DeviceLibraryLabels } from "./device-library";
import { DeviceIdentity } from "./device-identity";
import { FirmwareSymbols } from "./firmware-symbols";
import type {
  ReaderGap,
  SourceGap,
  SourceGapReason,
  ReaderGapReason,
  SessionSnapshot,
  StreamItem,
  DeviceDescriptor,
  TextEncoding,
} from "@serial-workbench/contracts";
import {
  useCallback,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { FramingSummary, SlaveSummary } from "./parser-summary";
import {
  guardActionEnter,
  guardControlActivation,
} from "@/commands/guard-action-enter";
import { OptionsSelect } from "@/components/options-select";
import { useEncodingDetection } from "@/hooks/use-encoding-detection";
import { ENCODING_NAMES } from "@/lib/text-encoding";
import { sameOpenDevice } from "./workspace-model";
import { retainedGapBytes, type GapBytes } from "./gap-bytes";
import type { RxEvent } from "./stream-chart-selection";
import { streamSourceKey } from "@/lib/stream-source";
import { receiveEncodingSample } from "./encoding-sample";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import type { Platform } from "@/lib/platform";
import { nativeErrorCode } from "@/lib/native-error";
import type { WorkbenchFailure } from "./workbench-failure";
import {
  reconnectBlocksOpen,
  reconnectPending,
  type reconnectStatusLabels,
} from "./reconnect-status";

function sourceGapExtent(gap: SourceGap, labels: DiagnosticLabels) {
  const range = gap.missingByteRange;
  if (!gap.knownExtent || !range || BigInt(range.end) < BigInt(range.start))
    return labels.unknownGapBytes;
  return `${range.direction.toUpperCase()} ${BigInt(range.end) - BigInt(range.start)} B [${range.start}, ${range.end})`;
}
function describeBytes(value: GapBytes, labels: DiagnosticLabels) {
  if (!value.known) return labels.unknownGapBytes;
  const bytes = `RX ${value.rx} B · TX ${value.tx} B`;
  return value.unknown ? bytes + " · " + labels.partialGapBytes : bytes;
}

type DiagnosticMode =
  "overview" | "open" | "encoding" | "loss" | "disconnect" | "symbols";

export type DiagnosticLabels = Record<
  | "diagnostics"
  | "cannotOpen"
  | "inspectGaps"
  | "inspectDisconnect"
  | "metrics"
  | "hex"
  | "open"
  | "restoreAccess"
  | "details"
  | "noIssues"
  | "portBusy"
  | "toolExitUnconfirmed"
  | "accessDenied"
  | "driverBlocked"
  | "permissionDenied"
  | "reconnectPermissionDenied"
  | "missingDevice"
  | "configurationConflict"
  | "staleSession"
  | "unknownFailure"
  | "streamFailed"
  | "gapDetected"
  | "disconnectHelp"
  | "reconnectPendingHelp"
  | "reconnectExhausted"
  | "windowsDeviceManager"
  | "windowsFindOwner"
  | "windowsRelease"
  | "windowsDriver"
  | "macosHardware"
  | "macosAccessory"
  | "macosRelease"
  | "macosDriver"
  | "linuxPermissions"
  | "linuxGroup"
  | "linuxMissing"
  | "unixFindOwner"
  | "systemCheck"
  | "retryOpen"
  | "reviewBinding"
  | "reviewBindingHelp"
  | "check"
  | "overview"
  | "connectionProblem"
  | "encodingProblem"
  | "lossProblem"
  | "disconnectProblem"
  | "symbolsProblem"
  | "noOpenFailure"
  | "currentEncoding"
  | "detectedEncoding"
  | "sampleBytes"
  | "insufficient"
  | "encodingLoading"
  | "encodingLoadFailed"
  | "automatic"
  | "bom"
  | "utf8"
  | "distribution"
  | "applyEncoding"
  | "latestReaderGap"
  | "latestSourceGap"
  | "nextEvent"
  | "afterSourceGap"
  | "locateNext"
  | "readerGapDetected"
  | "readerGapBytes"
  | "sourceGapBytes"
  | "unknownGapBytes"
  | "partialGapBytes"
  | "readerGapRecords"
  | "sourceGapRecords"
  | "noGap"
  | "gapHelp"
  | "reconnectStatus"
  | "attemptCount"
  | "noDisconnect"
  | "noSession"
  | "sessionOpening"
  | "sessionClosing"
  | "sessionClosed",
  string
> &
  Partial<
    Record<
      | "capacity"
      | "port"
      | "driver"
      | "connectionState"
      | "connected"
      | "disconnected",
      string
    >
  > & {
    gapReasons: Record<ReaderGapReason | SourceGapReason, string>;
    reconnectStates: ReturnType<typeof reconnectStatusLabels>;
    parser: {
      framingPage: string;
      slaveTask: string;
      counts: (summary: FramingSummary) => string;
      range: (summary: FramingSummary) => string;
      discards: (summary: SlaveSummary) => string;
    };
  };
export type DiagnosticPanelProps = {
  catalog?: {
    hostId: string;
    devices: readonly DeviceDescriptor[];
    labels: DeviceLibraryLabels;
    stale: boolean;
  };
  children?: ReactNode;
  initialMode?: DiagnosticMode;
  labels: DiagnosticLabels;
  items: readonly StreamItem[];
  session?: SessionSnapshot;
  openError?: WorkbenchFailure;
  streamError?: Error | null;
  platform?: Platform;
  device?: DeviceDescriptor;
  openTarget?: {
    device?: DeviceDescriptor;
    session?: SessionSnapshot;
    retry?: () => void;
  };
  receiveEncoding?: TextEncoding | null;
  sourceHostId?: string;
  sourceInstanceEpoch?: string;
  latestReaderGap?: ReaderGap;
  latestSourceGap?: import("@/providers/host-context").HostStreamView["latestSourceGap"];
  framing?: FramingSummary;
  slave?: SlaveSummary;
  onApplyEncoding?: (value: TextEncoding) => void;
  onInspectBytes?: () => void;
  onLocateGap?: (event: RxEvent) => void;
  onInspectMetrics?: () => void;
  onReconnect?: () => void;
  onReviewBinding?: () => void;
};

function connectionCause(code: string | undefined) {
  switch (code) {
    case "DEVICE_BUSY":
    case "PORT_BUSY":
    case "RESOURCE_BUSY":
      return "portBusy";
    case "TOOL_EXIT_UNCONFIRMED":
      return "toolExitUnconfirmed";
    case "ACCESS_DENIED":
      return "accessDenied";
    case "SERIAL_DRIVER_BLOCKED":
      return "driverBlocked";
    case "PERMISSION_DENIED":
      return "permissionDenied";
    case "DEVICE_NOT_FOUND":
    case "NOT_FOUND":
    case "BACKEND_DISCONNECTED":
      return "missingDevice";
    case "CONFIGURATION_CONFLICT":
      return "configurationConflict";
    case "LIMIT_EXCEEDED":
      return "capacity";
    case "EPOCH_MISMATCH":
    case "HOST_RESTARTED":
    case "STALE_ATTACHMENT":
      return "staleSession";
    default:
      return "unknownFailure";
  }
}

function portPlatform(
  device: DeviceDescriptor | undefined,
): Platform | undefined {
  if (device?.fingerprint.transport !== "serial") return;
  if (/^COM\d+$/i.test(device.systemName)) return "windows";
  if (device.systemName.startsWith("/dev/cu.")) return "macos";
  if (
    /^\/dev\/tty(?:USB|ACM)\d+$/.test(device.systemName) ||
    (device.driver === "tty0tty" && /^\/dev\/tnt\d+$/.test(device.systemName))
  )
    return "linux";
}

function connectionSteps(
  cause: ReturnType<typeof connectionCause>,
  platform: Platform | undefined,
  labels: DiagnosticLabels,
) {
  if (cause === "driverBlocked")
    return [labels.windowsDeviceManager, labels.windowsDriver];
  if (cause === "portBusy") {
    if (platform === "windows") return [labels.windowsFindOwner];
    if (platform === "macos" || platform === "linux")
      return [labels.unixFindOwner];
    return [labels.systemCheck];
  }
  if (cause === "accessDenied") {
    switch (platform) {
      case "windows":
        return [labels.windowsRelease, labels.windowsDeviceManager];
      case "macos":
        return [labels.macosRelease, labels.macosAccessory];
      case "linux":
        return [labels.linuxPermissions, labels.linuxGroup];
      default:
        return [labels.systemCheck];
    }
  }
  if (cause === "missingDevice") {
    switch (platform) {
      case "windows":
        return [labels.windowsDeviceManager, labels.windowsDriver];
      case "macos":
        return [labels.macosHardware, labels.macosDriver];
      case "linux":
        return [labels.linuxMissing];
    }
  }
  return [];
}

export function DiagnosticPanel({
  catalog,
  initialMode,
  children,
  labels,
  items,
  session,
  openError,
  streamError,
  platform,
  device,
  openTarget,
  receiveEncoding,
  sourceHostId,
  sourceInstanceEpoch,
  latestReaderGap,
  latestSourceGap,
  framing,
  slave,
  onApplyEncoding,
  onInspectBytes,
  onLocateGap,
  onInspectMetrics,
  onReconnect,
  onReviewBinding,
}: DiagnosticPanelProps) {
  const id = useId();
  const check = useRef<HTMLButtonElement>(null);
  // 设备变化或正在重试时，原操作可能消失。仅在焦点仍属于该按钮时退回检查项。
  const actionRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button) return;
    return () => {
      if (button === document.activeElement) check.current?.focus();
    };
  }, []);
  const [recordDraft, setRecordDraft] = useState("");
  useUnsavedWork({
    id,
    label: labels.symbolsProblem,
    dirty: recordDraft.trim().length > 0,
    retainAfterUnmount: false,
    discard: () => setRecordDraft(""),
  });
  const [mode, setMode] = useState<DiagnosticMode>(
    initialMode ?? (openError ? "open" : "overview"),
  );
  // 目录刷新可改变当前选择，不能让诊断窗口里的打开按钮转向另一台设备。
  const [initialOpenDevice] = useState(openTarget?.device);
  const sessionId = session?.sessionId;
  const sessionEpoch = session?.sessionEpoch;
  const configurationRevision = session?.configurationRevision;
  const streamCode = nativeErrorCode(streamError);
  const streamPermissionDenied = streamCode === "PERMISSION_DENIED";
  function currentGap<
    T extends Pick<
      ReaderGap,
      "hostId" | "instanceEpoch" | "sessionId" | "sessionEpoch"
    >,
  >(gap?: T) {
    return !streamPermissionDenied &&
      gap &&
      gap.hostId === sourceHostId &&
      gap.instanceEpoch === sourceInstanceEpoch &&
      gap.sessionId === sessionId &&
      gap.sessionEpoch === sessionEpoch
      ? gap
      : undefined;
  }
  const latest = currentGap(latestReaderGap);
  const source = currentGap(latestSourceGap);
  const scopedItems = useMemo(() => {
    if (streamPermissionDenied || !sessionId || !sessionEpoch) return [];
    return items.filter((item) => {
      const identity = item.kind === "reader_gap" ? item.gap : item.event;
      return (
        identity.sessionId === sessionId &&
        identity.sessionEpoch === sessionEpoch &&
        (sourceHostId === undefined || identity.hostId === sourceHostId) &&
        (sourceInstanceEpoch === undefined ||
          identity.instanceEpoch === sourceInstanceEpoch)
      );
    });
  }, [
    items,
    sessionId,
    sessionEpoch,
    sourceHostId,
    sourceInstanceEpoch,
    streamPermissionDenied,
  ]);
  const gaps = useMemo(
    () =>
      scopedItems.filter(
        (item) => item.kind === "reader_gap" || item.event.kind === "gap",
      ),
    [scopedItems],
  );
  const readerGaps = useMemo(
    () =>
      gaps.reduce(
        (count, item) => count + Number(item.kind === "reader_gap"),
        0,
      ),
    [gaps],
  );
  const bytes = useMemo(
    () => (mode === "loss" ? retainedGapBytes(gaps) : undefined),
    [mode, gaps],
  );
  const hasGap = gaps.length > 0 || !!latest || !!source;
  function nextRecord(seq: string, kind: "source" | "reader") {
    // 读取缺口的右端点是接续序号；来源缺口自身占用一个序号。
    // 查不到原事件时不能用裁剪后第一条代替。
    const item = scopedItems.find(
      (item) => item.kind === "source" && item.event.eventSeq === seq,
    );
    const event =
      item?.kind === "source" &&
      item.event.kind === "rx" &&
      item.event.payload.byteStart !== item.event.payload.byteEnd
        ? item.event
        : undefined;
    if (kind === "source" && (!event || !onLocateGap)) return null;
    return (
      <div className="col-span-full flex-wrap items-center">
        <dt>{kind === "source" ? labels.afterSourceGap : labels.nextEvent}</dt>
        <dd className="flex flex-wrap items-center justify-end gap-2">
          <span>{seq}</span>
          {event && onLocateGap && (
            <Button
              key={streamSourceKey(event) + seq}
              type="button"
              size="sm"
              variant="outline"
              aria-label={labels.locateNext + " · " + seq}
              onKeyDown={guardActionEnter}
              onClick={() => onLocateGap(event)}
            >
              {labels.locateNext}
            </Button>
          )}
        </dd>
      </div>
    );
  }
  const showReports =
    session?.state === "open" && !streamError && !!(framing || slave);
  const parserIssue =
    showReports &&
    !!(framing?.bytes || slave?.discarded || slave?.pendingFrame);
  const sample = useMemo(() => {
    if (mode !== "encoding") return;
    const current = scopedItems.filter(
      (item) =>
        item.kind === "reader_gap" ||
        item.event.kind !== "rx" ||
        item.event.configurationRevision === configurationRevision,
    );
    return receiveEncodingSample(current);
  }, [mode, scopedItems, configurationRevision]);
  const { detection, loading, failed } = useEncodingDetection(sample);
  const reconnect = session?.reconnect;
  const overview = mode === "overview";
  const retryingOpen = mode === "open" || (overview && !!openError);
  const focusedSession =
    retryingOpen && openTarget ? openTarget.session : session;
  const candidate = retryingOpen && openTarget ? openTarget.device : device;
  const focusedDevice =
    !catalog || candidate?.hostId === catalog.hostId ? candidate : undefined;
  const connectionState = focusedSession
    ? {
        open: labels.connected,
        opening: labels.sessionOpening,
        disconnected: labels.disconnected,
        closing: labels.sessionClosing,
        closed: labels.sessionClosed,
      }[focusedSession.state]
    : labels.disconnected;
  const disconnected = session?.state === "disconnected";
  const canRestoreStreamAccess =
    streamPermissionDenied && session?.state === "open" && !session.readOnly;
  const cause = connectionCause(openError?.code);
  const platformSteps = openError
    ? connectionSteps(cause, portPlatform(focusedDevice) ?? platform, labels)
    : [];
  const reconnectCode = reconnect?.lastError?.code;
  // 会话仍可收发时，后台重连也可能因撤权停止。手动停止没有错误。
  const onlineReconnectError =
    session?.state === "open" && reconnect?.state === "stopped"
      ? reconnectCode
      : undefined;
  function disconnectAdvice() {
    if (!disconnected) return session ? labels.noDisconnect : labels.noSession;
    if (reconnect?.state === "requires_rebind") return labels.reviewBindingHelp;
    if (reconnectPending(reconnect)) return labels.reconnectPendingHelp;
    if (
      reconnect?.state === "stopped" &&
      reconnectCode === "RECONNECT_EXHAUSTED"
    )
      return labels.reconnectExhausted;
    return labels.disconnectHelp;
  }
  const connectionCode = openError?.code;
  const codes = {
    overview: [
      connectionCode,
      streamCode,
      disconnected && !retryingOpen ? reconnectCode : onlineReconnectError,
    ],
    open: [connectionCode],
    encoding: [],
    loss: [streamCode],
    disconnect: [reconnectCode],
    symbols: [],
  }[mode].filter((code): code is string => Boolean(code));
  const technical = [...new Set(codes)].join("\n");
  const retry =
    retryingOpen && openTarget
      ? openTarget.retry
      : reconnectBlocksOpen(reconnect)
        ? undefined
        : onReconnect;
  const [reviewTarget] = useState({
    sourceHostId,
    sessionId,
    sessionEpoch,
    deviceId: session?.deviceId,
  });
  const review =
    !retryingOpen &&
    (overview || mode === "disconnect") &&
    disconnected &&
    reconnect?.state === "requires_rebind" &&
    reviewTarget.sourceHostId === sourceHostId &&
    reviewTarget.sessionId === sessionId &&
    reviewTarget.sessionEpoch === sessionEpoch &&
    reviewTarget.deviceId === session.deviceId
      ? onReviewBinding
      : undefined;
  const sameOpenTarget =
    (!catalog ||
      (!catalog.stale && openTarget?.device?.hostId === catalog.hostId)) &&
    sameOpenDevice(initialOpenDevice, openTarget?.device);
  const showRetry = retryingOpen
    ? sameOpenTarget && (!!openError || focusedSession?.state !== "open")
    : (mode === "disconnect" && disconnected) ||
      (mode === "loss" && canRestoreStreamAccess) ||
      (overview && (disconnected || canRestoreStreamAccess));
  const restoreAccess = retryingOpen
    ? connectionCode === "PERMISSION_DENIED"
    : canRestoreStreamAccess;
  return (
    <section aria-label={labels.diagnostics} className="workbench-diagnostics">
      <div
        className="workbench-diagnostic-mode"
        onKeyDownCapture={guardControlActivation}
      >
        <label htmlFor={id}>{labels.check}</label>
        <OptionsSelect<DiagnosticMode>
          id={id}
          triggerRef={check}
          value={mode}
          onValueChange={setMode}
          options={[
            { value: "overview", label: labels.overview },
            { value: "open", label: labels.connectionProblem },
            { value: "encoding", label: labels.encodingProblem },
            { value: "loss", label: labels.lossProblem },
            { value: "disconnect", label: labels.disconnectProblem },
            { value: "symbols", label: labels.symbolsProblem },
          ]}
        />
      </div>
      {mode === "symbols" && (
        <FirmwareSymbols draft={recordDraft} onDraftChange={setRecordDraft} />
      )}
      {mode !== "symbols" && (focusedDevice || labels.connectionState) && (
        <dl className="workbench-diagnostic-facts">
          {focusedDevice && (
            <>
              <div>
                <dt>{labels.port ?? labels.diagnostics}</dt>
                <dd>
                  <span className="inline-flex max-w-full items-center gap-1">
                    <span className="min-w-0 wrap-anywhere">
                      {focusedDevice.systemName}
                      {focusedDevice.description
                        ? ` · ${focusedDevice.description}`
                        : ""}
                    </span>
                    {catalog && !catalog.stale && (
                      <DeviceIdentity
                        key={JSON.stringify([
                          focusedDevice.hostId,
                          focusedDevice.deviceId,
                          focusedDevice.systemName,
                          focusedDevice.fingerprint,
                        ])}
                        device={focusedDevice}
                        labels={catalog.labels}
                        catalog={catalog.devices}
                      />
                    )}
                  </span>
                </dd>
              </div>
              {focusedDevice.driver && (
                <div>
                  <dt>{labels.driver ?? labels.details}</dt>
                  <dd>{focusedDevice.driver}</dd>
                </div>
              )}
            </>
          )}
          {labels.connectionState && (
            <div>
              <dt>{labels.connectionState}</dt>
              <dd>{connectionState}</dd>
            </div>
          )}
        </dl>
      )}
      {overview &&
        !openError &&
        !streamError &&
        !hasGap &&
        !parserIssue &&
        !onlineReconnectError &&
        !disconnected && <p>{labels.noIssues}</p>}
      {(overview || mode === "open") && openError && (
        <div className="workbench-diagnostic-remedy">
          <h3>
            {labels.cannotOpen}
            {!focusedDevice && openError.context
              ? ` · ${openError.context}`
              : ""}
          </h3>
          <p>{labels[cause] ?? labels.unknownFailure}</p>
          {platformSteps.length > 0 && (
            <ol>
              {platformSteps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
        </div>
      )}
      {mode === "open" && !openError && <p>{labels.noOpenFailure}</p>}
      {mode === "encoding" && (!session || streamPermissionDenied) && (
        <p role="status">
          {streamPermissionDenied ? labels.permissionDenied : labels.noSession}
        </p>
      )}
      {sample !== undefined && session && !streamPermissionDenied && (
        <div className="grid min-w-0 gap-2">
          <dl className="workbench-diagnostic-facts">
            {receiveEncoding !== undefined && (
              <div>
                <dt>{labels.currentEncoding}</dt>
                <dd>
                  {receiveEncoding === null
                    ? labels.automatic
                    : ENCODING_NAMES[receiveEncoding]}
                </dd>
              </div>
            )}
            <div>
              <dt>{labels.sampleBytes}</dt>
              <dd>{sample.length}</dd>
            </div>
            <div>
              <dt className="shrink-0">{labels.detectedEncoding}</dt>
              <dd>
                {loading ? (
                  <span role="status">{labels.encodingLoading}</span>
                ) : failed ? (
                  <span role="alert">{labels.encodingLoadFailed}</span>
                ) : !detection || detection.reason === "pending" ? (
                  labels.insufficient
                ) : (
                  <>
                    <span>{ENCODING_NAMES[detection.encoding]}</span>
                    {" · "}
                    <span>
                      {
                        {
                          bom: labels.bom,
                          utf8: labels.utf8,
                          guess:
                            labels.distribution +
                            " " +
                            detection.confidence +
                            "/100",
                        }[detection.reason]
                      }
                    </span>
                  </>
                )}
              </dd>
            </div>
          </dl>
          <div className="workbench-toolbar flex-wrap">
            {onInspectBytes && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onKeyDown={guardActionEnter}
                onClick={onInspectBytes}
              >
                {labels.hex}
              </Button>
            )}
            {detection && detection.reason !== "pending" && onApplyEncoding && (
              <Button
                type="button"
                size="sm"
                className="h-auto min-h-6 max-w-full whitespace-normal wrap-anywhere"
                onKeyDown={guardActionEnter}
                onClick={() => onApplyEncoding(detection.encoding)}
              >
                {labels.applyEncoding}
              </Button>
            )}
          </div>
        </div>
      )}
      {(mode === "loss" ||
        (overview && (streamError || hasGap || parserIssue))) && (
        <div data-gap-report={mode === "loss" ? "" : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3>{labels.inspectGaps}</h3>
            <div className="workbench-toolbar flex-wrap">
              {onInspectBytes && (
                <Button
                  size="sm"
                  variant="outline"
                  onKeyDown={guardActionEnter}
                  onClick={onInspectBytes}
                >
                  {labels.hex}
                </Button>
              )}
              {onInspectMetrics && (
                <Button
                  size="sm"
                  variant="outline"
                  onKeyDown={guardActionEnter}
                  onClick={onInspectMetrics}
                >
                  {labels.metrics}
                </Button>
              )}
            </div>
          </div>
          <p>
            {streamPermissionDenied
              ? labels.permissionDenied
              : streamError
                ? labels.streamFailed
                : hasGap
                  ? !source && readerGaps === gaps.length
                    ? labels.readerGapDetected
                    : labels.gapDetected
                  : session
                    ? labels.noGap
                    : labels.noSession}
          </p>
          {mode === "loss" && session && !streamPermissionDenied && (
            <>
              <dl className="workbench-diagnostic-facts">
                <div>
                  <dt>{labels.readerGapRecords}</dt>
                  <dd>{readerGaps}</dd>
                </div>
                <div>
                  <dt>{labels.sourceGapRecords}</dt>
                  <dd>{gaps.length - readerGaps}</dd>
                </div>
                {bytes && readerGaps > 0 && (
                  <div>
                    <dt>{labels.readerGapBytes}</dt>
                    <dd>{describeBytes(bytes.reader, labels)}</dd>
                  </div>
                )}
                {bytes && gaps.length > readerGaps && (
                  <div>
                    <dt>{labels.sourceGapBytes}</dt>
                    <dd>{describeBytes(bytes.source, labels)}</dd>
                  </div>
                )}
                {source && (
                  <div className="col-span-full">
                    <dt>{labels.latestSourceGap}</dt>
                    <dd>
                      {source.eventSeq} ·{" "}
                      {labels.gapReasons[source.payload.reason]} ·{" "}
                      {sourceGapExtent(source.payload, labels)}
                    </dd>
                  </div>
                )}
                {source &&
                  nextRecord(String(BigInt(source.eventSeq) + 1n), "source")}
                {latest && (
                  <>
                    <div className="col-span-full">
                      <dt>{labels.latestReaderGap}</dt>
                      <dd>{`${labels.gapReasons[latest.reason]} [${latest.missingEventRange.start}, ${latest.missingEventRange.end})`}</dd>
                    </div>
                    {nextRecord(latest.missingEventRange.end, "reader")}
                  </>
                )}
              </dl>
              {hasGap && <p>{labels.gapHelp}</p>}
            </>
          )}
          {showReports && (mode === "loss" || parserIssue) && (
            <dl className="space-y-2 wrap-anywhere">
              {framing && (
                <div>
                  <dt className="text-muted-foreground">
                    {labels.parser.framingPage}
                  </dt>
                  <dd>
                    {labels.parser.counts(framing)}
                    <span className="block">
                      {labels.parser.range(framing)}
                    </span>
                  </dd>
                </div>
              )}
              {slave && (
                <div>
                  <dt className="text-muted-foreground">
                    {labels.parser.slaveTask}
                  </dt>
                  <dd>{labels.parser.discards(slave)}</dd>
                </div>
              )}
            </dl>
          )}
        </div>
      )}
      {(mode === "disconnect" ||
        (overview && (disconnected || onlineReconnectError))) && (
        <div>
          {!onlineReconnectError && (
            <>
              <h3>{labels.inspectDisconnect}</h3>
              <p>{disconnectAdvice()}</p>
            </>
          )}
          {reconnect && (
            <dl className="workbench-diagnostic-facts">
              <div>
                <dt>{labels.reconnectStatus}</dt>
                <dd>{labels.reconnectStates[reconnect.state]}</dd>
              </div>
              <div>
                <dt>{labels.attemptCount}</dt>
                <dd>{reconnect.attempts}</dd>
              </div>
            </dl>
          )}
          {onlineReconnectError === "PERMISSION_DENIED" && (
            <p>{labels.reconnectPermissionDenied}</p>
          )}
        </div>
      )}
      {((retry && showRetry) || review || technical) && (
        <div
          className="workbench-toolbar workbench-diagnostic-actions"
          onKeyDownCapture={guardControlActivation}
        >
          {review && (
            <Button
              ref={actionRef}
              type="button"
              size="sm"
              onClick={() => review()}
            >
              {labels.reviewBinding}
            </Button>
          )}
          {retry && showRetry && (
            <Button ref={actionRef} type="button" size="sm" onClick={retry}>
              {restoreAccess
                ? labels.restoreAccess
                : retryingOpen && openError
                  ? labels.retryOpen
                  : labels.open}
            </Button>
          )}
          {technical && (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  ref={actionRef}
                  type="button"
                  size="sm"
                  variant="outline"
                >
                  {labels.details}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                className="workbench-detail-popover workbench-form-popover"
                align="start"
              >
                <Textarea
                  aria-label={labels.details}
                  value={technical}
                  readOnly
                  onFocus={(event) => event.currentTarget.select()}
                  rows={technical.split("\n").length}
                  className="min-h-0 max-h-[30dvh] resize-none font-mono text-sm [field-sizing:content]"
                />
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
      {mode !== "symbols" && children}
    </section>
  );
}
