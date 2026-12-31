import type { ReplayPeerAccess } from "./replay-peer-panel";
import type { StreamHighlightRule } from "./stream-highlight";
import type { CharacterRemapRules } from "./character-remap";
import type { SendPreprocessQuery } from "./send-preprocess";
import type { TestSuiteWorkspace } from "./test-suite-tool";
import { TestSuiteSessionsContext } from "./test-suite-sessions";
import {
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { defaults } from "@serial-workbench/contracts";
import type {
  ActivitySummary,
  DeviceDescriptor,
  VirtualSerialPair,
  ObjectRef,
  SerialConfiguration,
  Operation,
  OpenParams,
  RebindParams,
  WorkspaceDocument,
  SessionSnapshot,
  TerminalSettings,
  Target,
  TextEncoding,
} from "@serial-workbench/contracts";
import { isOperationActive } from "@/lib/operation-state";
import type {
  HostActionCheckInput,
  HostContextValue,
} from "@/providers/host-context";
import { deviceNames, operationDeviceLabel } from "./device-names";
import { ActivityNavigationContext } from "@/providers/commands-context";
import { isEditableTarget } from "@/commands/shortcuts";
import { nativeErrorCode } from "@/lib/native-error";
import type { UserLogInput, UserLogModule } from "@/lib/user-log";
import type { ConnectionConfigurations } from "@/lib/client-connection-defaults";
import type { WriteWaitMode } from "@/lib/generated/bindings";
import { sendWaitMs } from "./send-wait";
import { connectionKey } from "@/lib/client-connection-defaults";
import type { WorkbenchFailure } from "./workbench-failure";
import type { DiagnosticPanelProps } from "./diagnostic-panel";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  HistoryIcon,
  InfoIcon,
  KeyRoundIcon,
  LockKeyholeIcon,
} from "lucide-react";
import type { WorkbenchLabels } from "./labels";
import { useRs485 } from "./rs485-settings";
import type {
  SendSourceMetadata,
  SendTurnaround,
} from "@/providers/host-context";
import {
  WorkbenchDialog,
  WorkbenchPanels,
  type WorkbenchDialogSize,
} from "./workbench-dialog";
import { WorkbenchConnection } from "./workbench-connection";
import {
  connectionPresets,
  currentConnectionPreset,
  type ConnectionPreset,
} from "./connection-presets";
import { useRecentConnections } from "./use-recent-connections";
import {
  reconnectBlocksOpen,
  reconnectPending,
  reconnectStatusLabels,
  supportsAutomaticReconnect,
} from "./reconnect-status";
import { isScheduledTool, type ScheduleAccess } from "./use-schedule-admission";
import { useFileHandoff } from "./use-file-handoff";
import { LanWorkbenchContext } from "@/features/lan/lan-workbench-context";
import { LanRecordingsDialog } from "@/features/lan/lan-recordings-dialog";
import { useLanRecordingOperations } from "./use-lan-recording-operations";
import { supportsSessionTemplates } from "./session-templates";
import type { ConnectionSequenceDevice } from "./connection-sequence-tool";
import {
  deviceFileActivity,
  deviceFilesList,
  deviceFilesRead,
} from "./device-files-model";
import { builtinConnectionSequenceAction } from "../../../packages/plugin-sdk/examples/reference-automation/connection-sequence-model";
import { TemplateReturn } from "./template-return";
import type { SessionTemplateConnection } from "./session-template-tool";
import type { BroadcastMemory } from "./broadcast-send-tool";
import { getPlatform, hostPlatforms } from "@/lib/platform";
import {
  rfc2217OpenDiagnostic,
  rfc2217OpenDiagnosticText,
  type Rfc2217OpenDiagnostic,
} from "./rfc2217-open-diagnostic";
import type { Rfc2217SerialConfiguration } from "./rfc2217-connection-parameters";
import { builtinRfc2217ProviderId } from "../../../packages/plugin-sdk/examples/reference-rfc2217/builtin-endpoint";
import { builtinTcpProviderId } from "../../../packages/plugin-sdk/examples/reference-transport/tcp-endpoint";
import {
  connectionDeviceNames,
  transportFormFor,
  virtualEndpoint,
  connectedTcpAddress,
  reopenTarget,
  reopenPrompt,
  matchesReopen,
  type ReopenTarget,
} from "./connection-transport";
import { useSessionWindow } from "./session-window";
import { WorkspacePageContext } from "@/layouts/workspace-page-context";
import { useI18n } from "@/providers/i18n";
import { nativeErrorText } from "@/lib/native-error";
import { WorkbenchWait } from "./workbench-wait";
import { operationFailureEventKey, WorkbenchNotice } from "./workbench-notice";
import { deviceSelector, PaneFocus } from "./pane-focus";
import { guardControlActivation } from "@/commands/guard-action-enter";
import { PanelDockHandle } from "./panel-dock-handle";
import { WorkbenchIconButton } from "./workbench-icon-button";
import { useRuleTaskObservations } from "./rule-task-observations";
import { sessionToolKey, toolAttachmentKey } from "./use-workbench-tool-access";
import { RuleShortcuts, getRuleShortcuts } from "./rule-shortcuts";
import { Button } from "@/components/ui/button";
import { useFramingScanner, supportsModbusSlave } from "./framing-action";
import {
  useParserSummary,
  type FramingSummary,
  type SlaveSummary,
} from "./parser-summary";
import type { CommandLibrarySource } from "./command-library";
import { WorkbenchCommands } from "./workbench-commands";
import type { CaptureTailReader } from "./capture-tail-panel";
import {
  appendCaptureTabs,
  captureTab,
  snapshotCaptures,
  workspaceTabs,
} from "./capture-tabs";
import {
  useCaptureOperations,
  type CaptureTracker,
} from "./use-capture-operations";
import {
  SessionTabs,
  visibleTabOrder,
  type SessionTab,
  type SessionTabStatus,
} from "./session-tabs";
import {
  connectSessionTabs,
  enrichWorkspacePorts,
  matchesRebind,
  reconcileWorkspaceTabs,
  restorePanelHeight,
  sameJsonValue,
  sameOpenDevice,
  sameWorkspace,
  type PanelLayout,
  withPanelHeight,
  workspaceViewNames,
} from "./workspace-model";
import { PreviousRxExport } from "./previous-rx-export";
import { canWriteSession } from "./session-write";
import { CONFIG_FIELDS, sameSerialConfiguration } from "./serial-configuration";
import {
  StreamView,
  type StreamReadings,
  type StreamViewProps,
  type InspectHex,
} from "./stream-view";
import type { StreamBookmark } from "./stream-location";
import type {
  ChartSourceReveal,
  ChartSourceSelection,
} from "./stream-chart-selection";
import { pairedPtyControl, terminalSizeAction } from "./ansi-pty";
import { ansiPasteParams, type PastePacing } from "./ansi-paste";
import { receiveEncodingFor } from "@/lib/text-encoding";
import { streamSourceKey } from "@/lib/stream-source";
import {
  historyAfter,
  historyPosition,
  historyTrimmedAfter,
  type HistoryPosition,
  type HistoryStreamItem,
} from "@/lib/receive-history";
import {
  WorkspaceDraftRegistration,
  CheckedSendPanel,
  createSendAccess,
} from "./workspace-send-panel";
import {
  useManualSendRecording,
  type ObserveFileTransfer,
} from "./use-manual-send-recording";
import {
  ManualRecordingControls,
  type ManualRecordingLabels,
} from "./manual-recording-controls";
import type { ClientDraftStore } from "./client-drafts";
import type { ModbusTool, OpenModbus } from "./modbus-navigation";
import { FrameDraftContext, useFrameDraft } from "./frame-draft";
import { createDraftStore } from "./draft-store";
import { useViewSend } from "./view-send";
import {
  sameActionInput,
  useObservedActions,
} from "./use-tool-action-availability";
import { restoreViewDraftIdentity, viewDraftKey } from "./draft-identity";
import { resolveViewDevice } from "./view-device";
import type { ReceiptReader } from "./transfer-receipts";
import type { MetricsReader } from "./metrics-panel";
import {
  CaptureStorageAlerts,
  type CaptureStatusReader,
  type CaptureStopper,
} from "./capture-status";
import type { ReplayPanelProps } from "./replay-panel";
import { useReplayComparison } from "./use-replay-comparison";
import type { StreamPresentationLabels } from "./stream-presentation";
import { sameTarget, sessionWriteProbe } from "@/lib/host-target";
import { sharedSendHistory } from "./send-history-model";
import type { OperationInputReader } from "./operation-input";
import {
  snapshotWindowLayout,
  type WindowViewModes,
} from "./window-layout-template";
import "./workbench.css";

const CredentialSendControl = lazy(async () => ({
  default: (await import("./credential-send-control")).CredentialSendControl,
}));
const ActivityPanel = lazy(async () => ({
  default: (await import("./activity-panel")).ActivityPanel,
}));
const WorkbenchLogPanel = lazy(async () => ({
  default: (await import("./workbench-log-panel")).WorkbenchLogPanel,
}));
const SendHistoryTool = lazy(async () => ({
  default: (await import("./send-history-tool")).SendHistoryTool,
}));
const CaptureTailPanel = lazy(async () => ({
  default: (await import("./capture-tail-panel")).CaptureTailPanel,
}));
const ModbusPage = lazy(() => import("./modbus-page"));
const ReplayPanel = lazy(async () => ({
  default: (await import("./replay-panel")).ReplayPanel,
}));
const ReplayComparisonDialog = lazy(() => import("./replay-comparison-dialog"));
const ReplayPeerPanel = lazy(async () => ({
  default: (await import("./replay-peer-panel")).ReplayPeerPanel,
}));
const LiveSessionComparison = lazy(() => import("./live-session-comparison"));

const PluginTransportParameters = lazy(async () => ({
  default: (await import("./plugin-transport-parameters"))
    .PluginTransportParameters,
}));
type TabNameSource = { sourceKey?: string; sessionKey?: string; name?: string };
type FriendlyTabName = { sourceKey: string; sessionKey: string; name: string };
function retainedTabName(
  retained: FriendlyTabName | undefined,
  source: TabNameSource | undefined,
  retired: boolean,
) {
  return retained &&
    (source?.sourceKey === retained.sourceKey ||
      (retired &&
        (!source?.sessionKey || source.sessionKey === retained.sessionKey)))
    ? retained.name
    : undefined;
}

export type WorkbenchHost = Pick<
  HostContextValue,
  | "state"
  | "refresh"
  | "open"
  | "send"
  | "credential"
  | "waitForOperation"
  | "watchOperation"
  | "readOperationSummary"
  | "connectionSequenceIntent"
  | "manageSerialBridge"
  | "takeover"
  | "watchSession"
  | "setReceiveIdleMs"
  | "watchActions"
  | "checkAction"
  | "connection"
> & {
  sessionAnnotations?: HostContextValue["sessionAnnotations"];
  annotateSession?: HostContextValue["annotateSession"];
  trustedConnect?: HostContextValue["open"];
  invoke?: HostContextValue["invoke"];
  pickFile?: HostContextValue["pickFile"];
  recentConnections?: HostContextValue["recentConnections"];
};
export type WorkbenchTool =
  | "workspace"
  | "sessionTemplates"
  | "connectionSequence"
  | "serialBridge"
  | "parameters"
  | "controls"
  | "devices"
  | "transfer"
  | "captureTools"
  | "replayTransmit"
  | "offlineFixture"
  | "framing"
  | "uartWaveform"
  | "liveComparison"
  | "repeatSend"
  | "broadcastSend"
  | "calendarSchedule"
  | "commandSequence"
  | "testSuite"
  | "ruleTrigger"
  | "loopback"
  | "trustedScript"
  | "characterRemap"
  | "diagnostics";
type WorkbenchPanel =
  | WorkbenchTool
  | "capture"
  | "activity"
  | "tasks"
  | "metrics"
  | "logs"
  | "sendHistory"
  | "previousEpoch";
type WorkbenchEntry =
  | WorkbenchPanel
  | "workspaceFiles"
  | "inspectLoss"
  | "inspectRecovery"
  | "resumeModbus";
const workbenchDialogSizes: Partial<
  Record<WorkbenchPanel, WorkbenchDialogSize>
> = {
  workspace: "workspace",
  parameters: "workspace",
  controls: "large",
  serialBridge: "compact",
  capture: "large",
  activity: "large",
  tasks: "large",
  metrics: "large",
  logs: "large",
  sendHistory: "large",
  broadcastSend: "large",
  commandSequence: "large",
  trustedScript: "comparison",
  testSuite: "large",
  ruleTrigger: "large",
  previousEpoch: "large",
  diagnostics: "compact",
  framing: "large",
  offlineFixture: "large",
  liveComparison: "comparison",
};
type RevealedOperation = {
  id: string;
  sessionTarget?: Target;
  requiresWritable?: boolean;
  monitorPosition?: string;
};
type ActivityLocation = Pick<
  ActivitySummary,
  "operationId" | "target" | "revealTarget" | "actionId" | "actorId"
>;

function activityPanel(
  page: string,
  panel?: string,
): WorkbenchPanel | undefined {
  if (page !== "workbench") return;
  switch (panel) {
    case "deviceFiles":
      return "transfer";
    case "workspace":
    case "sessionTemplates":
    case "connectionSequence":
    case "parameters":
    case "controls":
    case "devices":
    case "transfer":
    case "captureTools":
    case "replayTransmit":
    case "framing":
    case "uartWaveform":
    case "liveComparison":
    case "repeatSend":
    case "broadcastSend":
    case "calendarSchedule":
    case "commandSequence":
    case "ruleTrigger":
    case "loopback":
    case "trustedScript":
    case "characterRemap":
    case "diagnostics":
    case "capture":
    case "activity":
    case "tasks":
    case "sendHistory":
    case "metrics":
    case "logs":
      return panel;
  }
}

type StartupConnection = {
  viewId: string;
  configuration: SerialConfiguration;
  scope: string;
  signal: AbortSignal;
};

export type WorkbenchToolContext = {
  openWorkspaceFiles?: boolean;
  trackCapture: CaptureTracker;
  recentConnections: ReturnType<typeof useRecentConnections>;
  reviewDeviceBindingId?: string;
  onChooseVirtualEndpoint?: (pair: VirtualSerialPair, side: number) => boolean;
  onDeviceRebound?: (selection: RebindParams) => void;
  selectedViewId?: string;
  workspaceChart?: WorkspaceDocument["views"][number]["chart"];
  session?: SessionSnapshot;
  configuration: SerialConfiguration;
  connectionDevice?: DeviceDescriptor;
  configurationKey: string;
  configurationDisabled?: boolean;
  templateConnection?: SessionTemplateConnection;
  connectionSequence?: {
    device?: ConnectionSequenceDevice;
    canOpen: boolean;
    inspectSession(target: Target, snapshot?: SessionSnapshot): void;
  };
  openConnectionSequence?: () => void;
  returnToActivity?: () => void;
  broadcastMemory?: BroadcastMemory;
  broadcastReadDenied?: boolean;
  pendingRepeat?: {
    operation?: Operation;
    remember: (operation: Operation) => void;
    forget: (id: string) => void;
  };
  revealedOperationId?: string;
  monitorPosition?: string;
  onConfigurationChange: (value: SerialConfiguration) => void;
  writeWaitMode: WriteWaitMode;
  draftBytes?: Uint8Array;
  schedulePermission?: ScheduleAccess["permission"];
  characterRemap?: {
    items: readonly import("@serial-workbench/contracts").StreamItem[];
    receiveEncoding: TextEncoding | null;
    sendText?: string;
    appliedReceive?: CharacterRemapRules;
    onApplyReceive?: (rules: CharacterRemapRules) => void;
    appliedSend?: CharacterRemapRules;
    onApplySend?: (rules: CharacterRemapRules) => void;
  };
  sequenceRecording?: {
    revision: number;
    definition: string;
    onRegistered: () => void;
  };
  observeFileTransfer?: ObserveFileTransfer;
  testSuiteWorkspace?: TestSuiteWorkspace;
  onWriteWaitModeChange: (value: WriteWaitMode) => void;
  openPlayback?: boolean;
  diagnostic?: Pick<
    DiagnosticPanelProps,
    | "openTarget"
    | "receiveEncoding"
    | "onApplyEncoding"
    | "onReviewBinding"
    | "onLocateGap"
    | "platform"
    | "initialMode"
  >;
  onInspectMetrics: () => void;
  onReconnect?: () => void;
  startupConnections?: {
    busy: boolean;
    blockedReason(deviceId: string, viewId: string): string | undefined;
    connect(
      viewId: string,
      deviceId: string,
      configuration: SerialConfiguration,
    ): void;
    sessions: ReadonlyMap<string, SessionSnapshot>;
  };
  beforeReplace: () => Promise<boolean>;
  onOpenModbus?: OpenModbus;
  snapshotWorkspace?: (
    preservePresets?: boolean,
  ) => WorkspaceDocument | undefined;
  newViewDefaults?: { terminal: TerminalSettings; color: string };
  target?: Target;
  isReplay: boolean;
  items: readonly import("@serial-workbench/contracts").StreamItem[];
  sourceItems?: readonly import("@serial-workbench/contracts").StreamItem[];
  rawSourceKey?: string;
  framingScanner?: ReturnType<typeof useFramingScanner>;
  framingSummary?: ReturnType<typeof useParserSummary<FramingSummary>>;
  slaveSummary?: ReturnType<typeof useParserSummary<SlaveSummary>>;
  openError?: WorkbenchFailure;
  onInspectBytes?: () => void;
  chartSelection?: ChartSourceSelection;
  onRevealChartSource?: ChartSourceReveal;
};
type WorkbenchActionFailure = Omit<WorkbenchFailure, "message"> & {
  failedDevice?: DeviceDescriptor;
  targetLabel?: string;
  rfc2217?: Rfc2217OpenDiagnostic;
};

type ClearMarker = { source: string; position: HistoryPosition };
function historyKey(item?: HistoryStreamItem) {
  return item
    ? streamSourceKey(item.kind === "source" ? item.event : item.gap)
    : "";
}

export type WorkspaceLayoutProps = {
  receiveHistory?: StreamViewProps["historyLimits"];
  onReceiveHistoryChange?: StreamViewProps["onHistoryLimitsChange"];
  connectionDefaults?: Readonly<ConnectionConfigurations>;
  connectionWaitModes?: Readonly<Record<string, WriteWaitMode>>;
  connectionDefaultsLoading?: boolean;
  onRememberConnection?: (
    hostId: string,
    deviceId: string,
    value: SerialConfiguration,
    writeWaitMode?: WriteWaitMode,
  ) => void;
  connectionStatus?: ReactNode;
  connectionLog?: UserLogInput;
  connectionRecovery?: {
    label: string;
    busy: boolean;
    onRetry: () => void;
  };
  formatError?: (error: { code?: string }) => string;
  unboundDraftMessage?: string;
  workspaceKey?: string;
  workspaceId?: string;
  commandLibrary?: CommandLibrarySource;
  /** 持久草稿归属，不包含连接代次。 */
  draftScopeKey?: string;
  workspaceRevision?: string;
  workspaceSelection?: number;
  readCaptureTail?: CaptureTailReader;
  viewColor?: string;
  onSaveWindowLayout?: (
    value: WorkspaceDocument,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  terminalSettings?: TerminalSettings;
  presentationLabels?: StreamPresentationLabels;
  toolLabels?: Record<
    | Exclude<
        WorkbenchTool,
        | "framing"
        | "uartWaveform"
        | "liveComparison"
        | "sessionTemplates"
        | "connectionSequence"
        | "serialBridge"
        | "repeatSend"
        | "broadcastSend"
        | "calendarSchedule"
        | "commandSequence"
        | "testSuite"
        | "ruleTrigger"
        | "loopback"
        | "trustedScript"
        | "characterRemap"
      >
    | "more"
    | "chooseDevice"
    | "displayOptions"
    | "clearView"
    | "customLineEnding"
    | "customLineEndingHex"
    | "saveCurrentLayout"
    | "deviceListStale",
    string
  > & {
    saveCurrentLayoutHint?: string;
    framing?: string;
    uartWaveform?: string;
    liveComparison?: string;
    sessionTemplates?: string;
    connectionSequence?: string;
    serialBridge?: string;
    repeatSend?: string;
    broadcastSend?: string;
    replayTransmit?: string;
    offlineFixture?: string;
    calendarSchedule?: string;
    commandSequence?: string;
    testSuite?: string;
    ruleTrigger?: string;
    loopback?: string;
    trustedScript?: string;
    characterRemap?: string;
    mappedReceive?: string;
    manualRecording?: ManualRecordingLabels;
  };
  renderTool?: (
    tool: WorkbenchTool,
    context: WorkbenchToolContext,
  ) => ReactNode;
  readFileReceipts?: ReceiptReader;
  readTransferProgress?: HostContextValue["readTransferProgress"];
  readMetrics?: MetricsReader;
  readSessionMetrics?: HostContextValue["sessionMetrics"];
  readCaptureStatus?: CaptureStatusReader;
  readOperationInput?: OperationInputReader;
  replay?: Pick<
    ReplayPanelProps,
    | "read"
    | "readRecord"
    | "control"
    | "playbackSupported"
    | "archiveAccess"
    | "search"
    | "learning"
  >;
  initialWorkspace?: WorkspaceDocument;
  onPanelLayoutChange?: (layout: PanelLayout) => void;
  savedWorkspace?: WorkspaceDocument;
  preserveWorkspacePresets?: boolean;
  initialDrafts?: Readonly<Record<string, string>>;
  /** 恢复前挂载完整界面，但不能修改或保存尚未确认的本地草稿。 */
  draftsReady?: boolean;
  draftRecovery?: { label: string; onRetry: () => void };
  host: WorkbenchHost;
  labels: WorkbenchLabels;
  onSendFile?: (sessionId: string, signal?: AbortSignal) => Promise<void>;
  onStartCapture?: (
    sessionId: string,
    signal?: AbortSignal,
  ) => Promise<Operation | undefined>;
  onOpenReplay?: (
    signal?: AbortSignal,
    onSubmitting?: () => void,
  ) => Promise<(Operation & { recordingName?: string }) | undefined>;
  onOpenLanReplay?: (
    reference: ObjectRef,
    signal?: AbortSignal,
  ) => Promise<(Operation & { recordingName?: string }) | undefined>;
  onOpenReplayPeer?: WorkspaceLayoutProps["onOpenReplay"];
  replayPeer?: ReplayPeerAccess;
  canReplayTransmit?: boolean;
  onCloseSession?: (
    sessionId: string,
    sessionEpoch: SessionSnapshot["sessionEpoch"],
    signal?: AbortSignal,
  ) => Promise<unknown>;
  onCancelOperation?: (
    operation: Operation,
    signal?: AbortSignal,
  ) => Promise<unknown>;
  onStopCapture?: CaptureStopper;
  onSaveDrafts?: ClientDraftStore["save"];
};
function sessionToolTarget(
  hostId: string | undefined,
  sessionId: string | undefined,
  sessionEpoch: string | undefined,
): Target | undefined {
  return hostId && sessionId && sessionEpoch
    ? { hostId, id: sessionId, kind: "session", sessionId, sessionEpoch }
    : undefined;
}
function initialViewState(
  workspace: WorkspaceDocument | undefined,
  unconnectedDraft: string | undefined,
  restored: SessionTab[],
) {
  if (workspace?.captures.length && unconnectedDraft) {
    let localId = "unconnected";
    while (restored.some((tab) => tab.id === localId)) localId = `_${localId}`;
    return {
      tabs: [{ id: localId }, ...restored],
      selected: localId,
      localDraftId: localId,
    };
  }
  return {
    tabs: restored,
    selected: visibleTabOrder(restored)[0]?.id,
    localDraftId: undefined,
  };
}
export function WorkspaceLayout({
  receiveHistory,
  onReceiveHistoryChange,
  host,
  labels,
  initialWorkspace,
  onPanelLayoutChange,
  savedWorkspace,
  preserveWorkspacePresets,
  initialDrafts = {},
  draftsReady = true,
  draftRecovery,
  onSendFile,
  onStartCapture,
  onStopCapture,
  onSaveDrafts,
  readFileReceipts,
  readTransferProgress,
  readMetrics,
  readSessionMetrics,
  readCaptureStatus,
  readOperationInput,
  onOpenReplay,
  onOpenLanReplay,
  onOpenReplayPeer,
  replayPeer,
  canReplayTransmit,
  onCloseSession,
  onCancelOperation,
  replay,
  terminalSettings,
  presentationLabels,
  renderTool,
  toolLabels,
  workspaceKey,
  workspaceId,
  commandLibrary,
  draftScopeKey: receivedDraftScope,
  workspaceRevision,
  workspaceSelection,
  readCaptureTail,
  onSaveWindowLayout,
  viewColor,
  connectionStatus,
  connectionLog,
  connectionRecovery,
  connectionDefaults,
  connectionWaitModes,
  connectionDefaultsLoading = false,
  onRememberConnection,
  formatError,
  unboundDraftMessage,
}: WorkspaceLayoutProps) {
  const { t } = useI18n();
  const { state, watchSession, watchActions, pickFile } = host;
  const [highlightRules, setHighlightRules] = useState<StreamHighlightRule[]>(
    [],
  );
  const revealActivityPage = useContext(ActivityNavigationContext);
  // Host 暂时离线会保留标签和本地编辑，草稿归属也必须随这些标签保留。
  const retainedDraftScope = useRef(receivedDraftScope);
  if (receivedDraftScope !== undefined)
    retainedDraftScope.current = receivedDraftScope;
  const draftScopeKey = retainedDraftScope.current;
  const workbenchRoot = useRef<HTMLElement>(null);
  const focusConnection = useCallback(() => {
    const root = workbenchRoot.current;
    const control =
      deviceSelector(root) ??
      root?.querySelector<HTMLTextAreaElement>(".workbench-draft");
    control?.focus();
  }, []);
  const catalog = state.catalog;
  const watchAvailableActions = useCallback<HostContextValue["watchActions"]>(
    (inputs, listener) =>
      watchActions(inputs, (values) =>
        listener(
          values.map((value) =>
            catalog.some(
              (spec) =>
                spec.actionId === value.input.actionId &&
                spec.targetKinds.includes(value.input.target.kind),
            )
              ? value
              : { ...value, result: null },
          ),
        ),
      ),
    [watchActions, catalog],
  );
  const nativeOwnershipKey = JSON.stringify([
    host.connection?.attachment.hostId,
    host.connection?.attachment.instanceEpoch,
    host.connection?.generation,
    host.connection?.attachment.actorId,
    host.connection?.attachment.clientId,
  ]);
  const openedHere = useRef({
    key: nativeOwnershipKey,
    sessions: new Map<string, string>(),
  });
  if (openedHere.current.key !== nativeOwnershipKey)
    openedHere.current = { key: nativeOwnershipKey, sessions: new Map() };
  const existingLocalConnection = useCallback(
    (binding: WorkspaceDocument["bindings"][number] | undefined) => {
      if (!binding) return;
      return state.sessions.find(
        (session) =>
          session.state === "open" &&
          openedHere.current.sessions.get(session.sessionId) ===
            session.sessionEpoch &&
          state.devices.some(
            (device) =>
              device.deviceId === session.deviceId &&
              device.deviceId === binding.deviceId &&
              device.hostId === binding.hostId,
          ),
      );
    },
    [state.sessions, state.devices],
  );
  const restoreWorkspaceViews = useCallback(
    (document: WorkspaceDocument | undefined) => {
      return workspaceTabs(document).map((tab) => {
        const binding = document?.bindings.find(
          (item) => item.bindingId === tab.view?.bindingId,
        );
        const active = existingLocalConnection(binding);
        return active ? { ...tab, sessionId: active.sessionId } : tab;
      });
    },
    [existingLocalConnection],
  );
  const localDraftTabId = useRef<string | undefined>(undefined);
  const [{ tabs, selected }, setViews] = useState<{
    tabs: SessionTab[];
    selected?: string;
  }>(() => {
    const restored = initialViewState(
      initialWorkspace,
      initialDrafts.unconnected,
      restoreWorkspaceViews(initialWorkspace),
    );
    localDraftTabId.current = restored.localDraftId;
    return { tabs: restored.tabs, selected: restored.selected };
  });
  const [draftStore] = useState(() =>
    createDraftStore(
      restoreViewDraftIdentity(
        { ...initialDrafts },
        initialWorkspace,
        initialDrafts.unconnected,
        draftScopeKey,
      ),
    ),
  );
  const setDrafts = draftStore.update;
  const draftsRestored = useRef(draftsReady);
  useLayoutEffect(() => {
    if (!draftsReady || draftsRestored.current) return;
    // 恢复在开放编辑前完成，正文及已保存基线一起发布，避免空稿覆盖和脏状态闪烁。
    draftStore.restoreSaved(
      restoreViewDraftIdentity(
        { ...initialDrafts },
        initialWorkspace,
        initialDrafts.unconnected,
        draftScopeKey,
      ),
    );
    if (initialWorkspace?.captures.length && initialDrafts.unconnected) {
      const restored = initialViewState(
        initialWorkspace,
        initialDrafts.unconnected,
        restoreWorkspaceViews(initialWorkspace),
      );
      localDraftTabId.current = restored.localDraftId;
      setViews({ tabs: restored.tabs, selected: restored.selected });
    }
    draftsRestored.current = true;
  }, [
    draftsReady,
    initialDrafts,
    initialWorkspace,
    draftStore,
    restoreWorkspaceViews,
    draftScopeKey,
  ]);
  const [opening, setOpening] = useState<string | null>(null);
  const closeRequests = useRef(new Set<string>());
  const [closingSessions, setClosingSessions] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [filePhase, setFilePhase] = useState<
    "pickingReplay" | "busy" | "stopped"
  >();
  const choosing = filePhase === "pickingReplay" || filePhase === "busy";
  const choosingResource = useRef<{
    controller: AbortController;
    pickingReplay: boolean;
  } | null>(null);
  const replayTrigger = useRef<HTMLButtonElement | null>(null);
  const replayWaitId = useId();
  const [error, setError] = useState<WorkbenchActionFailure>();
  const lastFailure = useRef(0);
  const failure = error
    ? {
        ...error,
        message: formatError?.({ code: error.code }) ?? labels.unavailable,
      }
    : undefined;
  const openError =
    error?.failedDevice &&
    sameOpenDevice(
      error.failedDevice,
      state.devices.find((item) => item.deviceId === error.deviceId),
    )
      ? failure
      : undefined;
  const lanConnection = host.connection?.lanRoute ? host.connection : undefined;
  const lanFollowScope =
    lanConnection &&
    JSON.stringify([
      lanConnection.attachment.hostId,
      lanConnection.attachment.instanceEpoch,
      lanConnection.attachment.actorId,
      receivedDraftScope,
    ]);
  const [following, setFollowing] = useState(true);
  const [mcpSelection, setMcpSelection] = useState<{
    actorId: string;
    name: string;
    lanScope?: string;
  }>();
  const mcpClient =
    mcpSelection?.lanScope === lanFollowScope ? mcpSelection : undefined;
  const keepLanFollow =
    mcpSelection?.lanScope !== undefined &&
    (!host.connection || mcpSelection.lanScope === lanFollowScope);
  const [lastFollowedActivity, setLastFollowedActivity] = useState<string>();
  const [takeoverReceipt, setTakeoverReceipt] = useState<
    {
      scope: string;
      owner: string;
      client: string;
      port?: string;
    } & ({ state: "pending" } | { state: "done"; affected: number })
  >();
  const takeoverInProgress = useRef<{ owner: string } | undefined>(undefined);
  const [pendingReplay, setPendingReplay] = useState<{
    operationId: string;
    focus: number;
    recordingName?: string;
    connectionKey: string;
  }>();
  const [connectionConfigurations, setConnectionConfigurations] = useState<
    Readonly<Record<string, SerialConfiguration>>
  >({});
  const configurationEdits = useRef(new Map<string, number>());
  const [writeWaitModes, setWriteWaitModes] = useState<
    Record<string, WriteWaitMode>
  >({});
  const [deviceSelection, setDeviceChoice] = useState<{
    owner: string;
    device: DeviceDescriptor;
    preset?: ConnectionPreset;
  }>();
  const choiceScope = JSON.stringify([
    nativeOwnershipKey,
    workspaceKey,
    selected,
  ]);
  const scopedChoice =
    deviceSelection?.owner === choiceScope ? deviceSelection : undefined;
  const [entry, setDialog] = useState<WorkbenchEntry | null>(null);
  const [templateReturn, setTemplateReturn] = useState<{
    key: string;
    scope: string;
  }>();
  const dialog =
    entry === "workspaceFiles"
      ? "workspace"
      : entry === "resumeModbus"
        ? "sessionTemplates"
        : entry === "inspectLoss"
          ? "diagnostics"
          : entry === "inspectRecovery"
            ? "captureTools"
            : entry;
  const [reviewDeviceBindingId, setReviewDeviceBindingId] = useState<string>();
  const [confirmedRebind, setConfirmedRebind] = useState<{
    scope: string;
    selection: RebindParams;
  }>();
  const [deviceListOpen, setDeviceListOpen] = useState(false);
  const recentConnections = useRecentConnections(
    host,
    nativeOwnershipKey,
    deviceListOpen || dialog === "devices",
  );
  const hostId = host.connection?.attachment.hostId;
  const presets = useMemo(
    () =>
      connectionPresets(
        savedWorkspace,
        recentConnections.value,
        state.devices,
        hostId,
      ),
    [savedWorkspace, recentConnections.value, state.devices, hostId],
  );
  const activePreset = scopedChoice?.preset
    ? currentConnectionPreset(presets, scopedChoice.preset)
    : undefined;
  // 端口号与设备 ID 都可能被复用。显式选择后只认当时的设备身份。
  const chosenPort =
    scopedChoice &&
    state.devices.find(
      (device) => device.deviceId === scopedChoice.device.deviceId,
    );
  const deviceChoice = scopedChoice?.preset
    ? (activePreset?.device.deviceId ?? "")
    : chosenPort && sameOpenDevice(scopedChoice?.device, chosenPort)
      ? chosenPort.deviceId
      : "";
  const [revealedOperation, setRevealedOperation] =
    useState<RevealedOperation>();
  const suiteSessions = useContext(TestSuiteSessionsContext);
  const [suiteDraft, setSuiteDraft] = useState<TestSuiteWorkspace["draft"]>({
    definition: "",
    saved: "",
  });
  const [suiteSeries, setSuiteSeries] = useState<TestSuiteWorkspace["series"]>(
    [],
  );
  const [sequenceRecording, setSequenceRecording] =
    useState<WorkbenchToolContext["sequenceRecording"]>();
  const recordingRevision = useRef(0);
  const pendingRecording = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    // 关闭动画期间工具仍可能挂载，旧预览不能接管录制稿。
    pendingRecording.current =
      dialog === "commandSequence" ? sequenceRecording?.revision : undefined;
  }, [dialog, sequenceRecording]);
  const [chartLink, setChartLink] = useState<{
    scope: string;
    selection?: ChartSourceSelection;
    reveal?: ChartSourceSelection;
  }>();
  const orderedTabs = useMemo(() => visibleTabOrder(tabs), [tabs]);
  const selectedTabIndex = orderedTabs.findIndex((tab) => tab.id === selected);
  const selectedTab = orderedTabs[selectedTabIndex];
  const sessionId = selectedTab?.sessionId;
  const session = state.sessions.find((value) => value.sessionId === sessionId);
  const workspaceScope = JSON.stringify([
    nativeOwnershipKey,
    workspaceKey,
    workspaceSelection,
  ]);
  const stopPickingReplay = useCallback((manual = false) => {
    const choice = choosingResource.current;
    if (!choice?.pickingReplay) return;
    choosingResource.current = null;
    choice.controller.abort();
    setFilePhase(manual ? "stopped" : undefined);
  }, []);
  useLayoutEffect(
    () => () => stopPickingReplay(),
    [workspaceScope, stopPickingReplay],
  );
  const [lastTargets, setLastTargets] = useState(
    () => new Map<string, ReopenTarget>(),
  );
  const [transportPrompt, setTransportPrompt] = useState<{
    examplePort?: number;
    reopen?: ReopenTarget;
    device: DeviceDescriptor;
    scope: string;
    startup?: StartupConnection;
  }>();
  const startupConnectionScope = JSON.stringify([
    nativeOwnershipKey,
    workspaceKey,
    workspaceRevision,
    workspaceSelection,
  ]);
  const startupWait = useRef<
    | {
        controller: AbortController;
        deviceId: string;
        waiting: boolean;
        scope: string;
      }
    | undefined
  >(undefined);
  const stopWorkspaceStartupConnection = useCallback(() => {
    const waiting = startupWait.current;
    if (!waiting) return;
    startupWait.current = undefined;
    waiting.controller.abort();
    if (waiting.waiting)
      setOpening((current) => (current === waiting.deviceId ? null : current));
  }, []);
  useLayoutEffect(() => {
    if (
      startupWait.current &&
      startupWait.current.scope !== startupConnectionScope
    )
      stopWorkspaceStartupConnection();
  }, [startupConnectionScope, stopWorkspaceStartupConnection]);
  const activeStartupScope = useRef(startupConnectionScope);
  activeStartupScope.current = startupConnectionScope;
  const transportScope = JSON.stringify([workspaceScope, selected]);
  const promptDevice =
    transportPrompt?.scope === transportScope &&
    (!transportPrompt.startup ||
      (!transportPrompt.startup.signal.aborted &&
        transportPrompt.startup.scope === startupConnectionScope)) &&
    state.status === "ready" &&
    !state.devicesStale
      ? state.devices.find(
          (entry) =>
            sameOpenDevice(transportPrompt.device, entry) &&
            (!transportPrompt.reopen ||
              (!openSessionForDevice(entry.deviceId) &&
                matchesReopen(
                  transportPrompt.reopen,
                  workspaceScope,
                  entry,
                  session,
                ))) &&
            (transportPrompt.examplePort === undefined ||
              (transportFormFor(entry)?.provider === builtinTcpProviderId &&
                !openSessionForDevice(entry.deviceId))) &&
            entry.fingerprint.transport === "plugin",
        )
      : undefined;
  const transportForm = transportFormFor(promptDevice);
  const promptFailure =
    promptDevice && openError?.deviceId === promptDevice.deviceId
      ? openError
      : undefined;
  const TransportParameters = transportForm?.form ?? PluginTransportParameters;
  const portPlatform = host.connection?.localHostPlatform;
  const platform = getPlatform();
  const clientIdentityPlatform =
    host.connection &&
    !host.connection.browser &&
    !host.connection.lanRoute &&
    platform !== "web"
      ? platform
      : undefined;
  useEffect(() => {
    if (!transportPrompt || promptDevice) return;
    if (
      transportPrompt.startup &&
      transportPrompt.startup.signal === startupWait.current?.controller.signal
    )
      stopWorkspaceStartupConnection();
    setTransportPrompt(undefined);
  }, [promptDevice, transportPrompt, stopWorkspaceStartupConnection]);
  const [editing, setEditing] = useState(false);
  const dialogTrigger = useRef<HTMLElement | null>(null);
  const inspectHexRef = useRef<InspectHex>(null);
  const [broadcastMemory] = useState<BroadcastMemory>(() => new Map());
  // 任务独立于工具面板。只在原 Host、原会话代次保留待确认的接纳凭据。
  const [pendingRepeats] = useState(() => new Map<string, Operation>());
  useEffect(() => {
    if (!pendingRepeats.size || state.status !== "ready") return;
    const live = new Set(
      state.sessions
        .filter((item) => item.state !== "closed")
        .map((item) =>
          JSON.stringify([
            nativeOwnershipKey,
            item.sessionId,
            item.sessionEpoch,
          ]),
        ),
    );
    for (const scope of pendingRepeats.keys())
      if (!live.has(scope)) pendingRepeats.delete(scope);
  }, [nativeOwnershipKey, pendingRepeats, state.sessions, state.status]);
  const [clearThrough, setClearThrough] = useState<
    ReadonlyMap<string, readonly ClearMarker[]>
  >(new Map());
  const [openedHistory, setOpenedHistory] = useState<string>();
  const [viewModes, setViewModes] = useState<WindowViewModes>({});
  const [receiveBookmarks, setReceiveBookmarks] = useState<
    ReadonlyMap<string, readonly StreamBookmark[]>
  >(new Map());
  const [savingLayout, setSavingLayout] = useState(false);
  const [unboundSendMode, setUnboundSendMode] = useState<"text" | "hex">();
  const [unboundSendEncoding, setUnboundSendEncoding] =
    useState<TextEncoding>();
  const unboundFormat = useRef({
    mode: unboundSendMode,
    encoding: unboundSendEncoding,
  });
  unboundFormat.current = {
    mode: unboundSendMode,
    encoding: unboundSendEncoding,
  };
  const [sendAccess] = useState(createSendAccess);
  const sendDenied = useSyncExternalStore(
    sendAccess.subscribe,
    sendAccess.denied,
  );
  const draftBytes = useSyncExternalStore(sendAccess.subscribe, () =>
    dialog === "repeatSend" ||
    dialog === "calendarSchedule" ||
    dialog === "broadcastSend"
      ? sendAccess.bytes()
      : undefined,
  );
  const focusRevision = useRef(0);
  const pending = useRef(new Set<AbortController>());
  const watched = useRef(new Map<string, () => void>());
  const submittedLayout = useRef<{
    key: string | undefined;
    selection: number | undefined;
    document: WorkspaceDocument;
    formats: WindowViewModes;
    draftHeight: string | undefined;
  } | null>(null);
  const lanRoute = useContext(LanWorkbenchContext)?.route;
  const previousWorkspace = useRef({
    lanRoute,
    draftScopeKey,
    key: workspaceKey,
    selection: workspaceSelection,
    document: initialWorkspace,
  });
  useEffect(() => {
    // A failed attachment has no replacement document. Keep local views and
    // drafts while the existing ready gates release readers and disable IPC.
    // LAN 断线时仍有本机工作区。仅在同一共享目标和工作区内保留离线编辑，
    // 主机重新挂接后仍按新连接重建视图，不沿用旧会话。
    const before = previousWorkspace.current;
    if (
      state.status !== "ready" &&
      (!initialWorkspace ||
        (!host.connection &&
          lanRoute &&
          before.lanRoute === lanRoute &&
          before.draftScopeKey === draftScopeKey))
    )
      return;
    // Use the successfully read original as the view's baseline, never the
    // mutable local composition. Existing independent view drafts take priority.
    draftStore.reidentify((current) =>
      restoreViewDraftIdentity(
        current,
        initialWorkspace,
        initialDrafts.unconnected,
        draftScopeKey,
      ),
    );
    const drafts = draftStore.snapshot();
    previousWorkspace.current = {
      lanRoute,
      draftScopeKey,
      key: workspaceKey,
      selection: workspaceSelection,
      document: initialWorkspace,
    };
    if (
      before.key !== workspaceKey ||
      before.selection !== workspaceSelection
    ) {
      submittedLayout.current = null;
      focusRevision.current++;
      // LAN 传输换代仍要重置窗口工作。跟随偏好沿用同一已确认的 LAN 归属。
      if (!keepLanFollow) setFollowing(false);
      setDeviceChoice(undefined);
      setViewModes({});
      setConnectionConfigurations({});
      setViews((current) => {
        const restored = restoreWorkspaceViews(initialWorkspace);
        if (
          !before.document &&
          initialWorkspace &&
          current.selected &&
          drafts[current.selected]
        ) {
          return {
            tabs: [
              ...current.tabs,
              ...restored.filter(
                (tab) => !current.tabs.some((local) => local.id === tab.id),
              ),
            ],
            selected: current.selected,
          };
        }
        if (
          !before.document &&
          initialWorkspace &&
          !current.selected &&
          drafts.unconnected
        ) {
          let localId = "unconnected";
          while (restored.some((tab) => tab.id === localId))
            localId = `_${localId}`;
          localDraftTabId.current = localId;
          return {
            tabs: [{ id: localId }, ...restored],
            selected: localId,
          };
        }
        return { tabs: restored, selected: visibleTabOrder(restored)[0]?.id };
      });
    } else if (initialWorkspace && before.document !== initialWorkspace) {
      const submitted = submittedLayout.current;
      const confirmsSubmission =
        submitted?.key === workspaceKey &&
        submitted?.selection === workspaceSelection &&
        sameWorkspace(initialWorkspace, submitted?.document);
      if (confirmsSubmission) submittedLayout.current = null;
      setViewModes((current) => {
        let next: Record<string, WindowViewModes[string]> | undefined;
        for (const previous of before.document?.views ?? []) {
          const view = initialWorkspace.views.find(
            (item) => item.id === previous.id,
          );
          const local = current[previous.id];
          if (!local) continue;
          const retained = { ...local };
          for (const field of [
            "receiveMode",
            "sendMode",
            "receiveEncoding",
            "sendEncoding",
          ] as const) {
            // 回执只结清提交时的覆盖；等待期间的新选择仍属于本地编辑。
            if (
              confirmsSubmission &&
              local[field] !== submitted?.formats[previous.id]?.[field]
            )
              continue;
            if (!view || previous[field] !== view[field])
              delete retained[field];
          }
          if (Object.keys(retained).length !== Object.keys(local).length) {
            next ??= { ...current };
            if (Object.keys(retained).length) next[previous.id] = retained;
            else delete next[previous.id];
          }
        }
        return next ?? current;
      });
      const previousViewIds = new Set(
        before.document?.views.map((view) => view.id),
      );
      const previousCaptureIds = new Set(
        before.document?.captures.map((reference) => captureTab(reference).id),
      );
      const nextCaptures = new Map(
        initialWorkspace.captures.map((reference) => {
          const tab = captureTab(reference);
          return [tab.id, tab] as const;
        }),
      );
      setViews((current) => {
        const updated = new Map(
          reconcileWorkspaceTabs(
            current.tabs,
            before.document,
            initialWorkspace,
          ).map((tab) => [tab.id, tab]),
        );
        const next: SessionTab[] = [];
        for (const tab of current.tabs) {
          if (tab.captureRef) {
            const replacement = nextCaptures.get(tab.id);
            if (replacement) next.push({ ...tab, ...replacement });
            else if (!previousCaptureIds.has(tab.id)) next.push(tab);
            continue;
          }
          if (!tab.view) {
            const replacement = updated.get(tab.id);
            const binding = initialWorkspace.bindings.find(
              (item) => item.bindingId === replacement?.view?.bindingId,
            );
            const active = state.sessions.find(
              (item) => item.sessionId === tab.sessionId,
            );
            const matches =
              binding &&
              active &&
              state.devices.some(
                (item) =>
                  item.deviceId === active.deviceId &&
                  item.deviceId === binding.deviceId &&
                  item.hostId === binding.hostId,
              );
            next.push(
              replacement
                ? {
                    ...replacement,
                    ...(matches ? { sessionId: tab.sessionId } : {}),
                  }
                : tab,
            );
            continue;
          }
          const replacement = updated.get(tab.id);
          if (replacement) {
            const binding = initialWorkspace.bindings.find(
              (item) => item.bindingId === replacement.view?.bindingId,
            );
            const active = replacement.sessionId
              ? undefined
              : existingLocalConnection(binding);
            next.push(
              active
                ? { ...replacement, sessionId: active.sessionId }
                : replacement,
            );
          } else if (!previousViewIds.has(tab.id)) next.push(tab);
        }
        // 新增的文档视图加入标签，已被用户关闭的既有视图保持关闭。
        const visibleIds = new Set(next.map((tab) => tab.id));
        for (const tab of updated.values()) {
          if (!previousViewIds.has(tab.id) && !visibleIds.has(tab.id)) {
            const binding = initialWorkspace.bindings.find(
              (item) => item.bindingId === tab.view?.bindingId,
            );
            const active = existingLocalConnection(binding);
            next.push(active ? { ...tab, sessionId: active.sessionId } : tab);
          }
        }
        const merged = appendCaptureTabs(
          next,
          [...nextCaptures.values()].filter(
            (tab) => !previousCaptureIds.has(tab.id),
          ),
        );
        return {
          tabs: merged,
          selected: merged.some((tab) => tab.id === current.selected)
            ? current.selected
            : visibleTabOrder(merged)[0]?.id,
        };
      });
    }
  }, [
    workspaceKey,
    workspaceSelection,
    initialWorkspace,
    state.status,
    state.sessions,
    state.devices,
    draftStore,
    setDrafts,
    initialDrafts.unconnected,
    existingLocalConnection,
    keepLanFollow,
    lanRoute,
    host.connection,
    restoreWorkspaceViews,
    draftScopeKey,
  ]);
  const captureOwnerScope = JSON.stringify([
    workspaceKey,
    workspaceSelection,
    host.connection?.attachment.hostId,
    host.connection?.attachment.instanceEpoch,
    host.connection?.generation,
    state.status,
  ]);
  // A CAS revision invalidates displayed bytes, not ownership of an ongoing capture.
  const captureScope = JSON.stringify([captureOwnerScope, workspaceRevision]);
  const [sharedRecordings, setSharedRecordings] = useState<{
    generation: string;
    returnFocus: HTMLButtonElement | null;
  }>();
  const trackCapture = useCaptureOperations(
    captureOwnerScope,
    state.operations,
    (reference) =>
      setViews((current) => {
        const tabs = appendCaptureTabs(current.tabs, [captureTab(reference)]);
        return tabs === current.tabs ? current : { ...current, tabs };
      }),
  );
  const sessionPanelId = useId();
  const selectedTabId = selectedTab
    ? `${sessionPanelId}-tab-${selectedTabIndex}`
    : undefined;
  const selectedBinding = initialWorkspace?.bindings.find(
    (binding) => binding.bindingId === selectedTab?.view?.bindingId,
  );
  const isCapture = !!selectedTab?.captureRef;
  const draftKey = isCapture
    ? "unconnected"
    : selectedTab?.id === localDraftTabId.current &&
        !selectedTab?.view &&
        !selectedTab?.sessionId
      ? "unconnected"
      : selectedTab
        ? viewDraftKey(draftScopeKey, selectedTab.id)
        : "unconnected";
  const usesUnconnectedDraft = draftKey === "unconnected";
  const preprocessDraftOwners = useMemo(
    () =>
      tabs
        .filter((tab) => !tab.captureRef && (tab.view || tab.sessionId))
        .map((tab) => viewDraftKey(draftScopeKey, tab.id)),
    [draftScopeKey, tabs],
  );
  const controlledSendMode = usesUnconnectedDraft
    ? unboundSendMode
    : (viewModes[selected ?? "unconnected"]?.sendMode ??
      selectedTab?.view?.sendMode);
  const hasUnboundDraft = tabs.some(
    (tab) => tab.id === localDraftTabId.current && !tab.view && !tab.sessionId,
  );
  const stream = sessionId ? state.streams.get(sessionId) : undefined;
  const labelHostId = host.connection?.attachment.hostId;
  const labelHost = host.connection ? nativeOwnershipKey : undefined;
  const savedViewNames = useMemo(
    () => workspaceViewNames(initialWorkspace?.views ?? []).byView,
    [initialWorkspace?.views],
  );
  const sessionNames = useMemo(
    () => deviceNames(state.devices),
    [state.devices],
  );
  const tabNameSources = useMemo(
    () =>
      new Map(
        tabs.map((tab) => {
          const current = state.sessions.find(
            (value) => value.sessionId === tab.sessionId,
          );
          const device =
            current &&
            state.devices.find(
              (value) =>
                value.deviceId === current.deviceId &&
                (labelHostId === undefined || value.hostId === labelHostId),
            );
          const sessionKey = current
            ? JSON.stringify([
                current.sessionId,
                current.sessionEpoch,
                current.deviceId,
              ])
            : undefined;
          const source: TabNameSource & { session?: SessionSnapshot } = {
            session: current,
            sessionKey,
            sourceKey:
              labelHost && sessionKey
                ? JSON.stringify([labelHost, sessionKey])
                : undefined,
            name: device?.systemName.trim()
              ? sessionNames.label(device)
              : undefined,
          };
          return [tab, source] as const;
        }),
      ),
    [tabs, state.sessions, state.devices, labelHost, labelHostId, sessionNames],
  );
  const [friendlyTabNames, setFriendlyTabNames] = useState<
    ReadonlyMap<SessionTab, FriendlyTabName>
  >(() => new Map());
  const retainRetiredNames = !host.connection && state.status !== "ready";
  useEffect(() => {
    setFriendlyTabNames((previous) => {
      // 只保留当前视图各一条已提交名称；关闭、替换视图和换代都会剪除旧记录。
      const next = new Map<SessionTab, FriendlyTabName>();
      for (const tab of tabs) {
        const source = tabNameSources.get(tab);
        const retained = previous.get(tab);
        if (source?.sourceKey && source.sessionKey && source.name) {
          next.set(
            tab,
            retained?.sourceKey === source.sourceKey &&
              retained.name === source.name
              ? retained
              : {
                  sourceKey: source.sourceKey,
                  sessionKey: source.sessionKey,
                  name: source.name,
                },
          );
        } else if (
          retained &&
          retainedTabName(retained, source, retainRetiredNames) !== undefined
        ) {
          next.set(tab, retained);
        }
      }
      return next.size === previous.size &&
        [...next].every(([tab, value]) => previous.get(tab) === value)
        ? previous
        : next;
    });
  }, [tabs, tabNameSources, retainRetiredNames]);
  const replayIds = new Set(
    state.operations.flatMap((operation) =>
      (operation.actionId === "replay.open" ||
        operation.actionId === "replay.peer.open") &&
      operation.result?.kind === "opened"
        ? [operation.result.value.sessionId]
        : [],
    ),
  );
  for (const active of state.sessions) {
    if (
      state.replaySessionEpochs?.get(active.sessionId) === active.sessionEpoch
    )
      replayIds.add(active.sessionId);
  }
  const reconnectLabels = useMemo(() => reconnectStatusLabels(t), [t]);
  const ruleTasks = useRuleTaskObservations();
  const toolAttachment = toolAttachmentKey(host.connection);
  function tabConnectionStatus(tab: SessionTab): SessionTabStatus | undefined {
    if (tab.captureRef || (tab.sessionId && replayIds.has(tab.sessionId)))
      return;
    if (!tab.view && !tab.sessionId) return;
    if (state.status !== "ready")
      return { state: "disconnected", label: t("workbench.unavailable") };
    const current = tabNameSources.get(tab)?.session;
    if (current?.state === "open") {
      if (
        lanConnection &&
        nativeErrorCode(state.streams.get(current.sessionId)?.error) ===
          "PERMISSION_DENIED"
      )
        return { state: "restricted", label: labels.accessLost };
      const connected = t("workbench.connected");
      if (current.readOnly)
        return {
          state: "connected",
          label: `${connected} · ${labels.readOnly}`,
        };
      const target = sessionToolTarget(
        labelHostId,
        current.sessionId,
        current.sessionEpoch,
      );
      if (!target || !ruleTasks)
        return { state: "connected", label: connected };
      const scope = sessionToolKey(toolAttachment, target);
      const rules = getRuleShortcuts(ruleTasks, scope, target);
      if (!rules.length) return { state: "connected", label: connected };
      return {
        state: "connected",
        rules,
        label: [connected, ...rules.map((rule) => t(rule.status))].join(" · "),
        openRule:
          !disabled &&
          !dialog &&
          !opening &&
          !editing &&
          renderTool &&
          toolLabels?.ruleTrigger &&
          !isClosing(current)
            ? (trigger, location) =>
                showDialog("ruleTrigger", trigger, location)
            : undefined,
      };
    }
    if (current?.state === "opening" || current?.state === "closing")
      return {
        state: "pending",
        label: t(
          current.state === "opening"
            ? "workbench.guide.sessionOpening"
            : "workbench.guide.sessionClosing",
        ),
      };
    if (
      current?.state === "disconnected" &&
      current.reconnect?.state &&
      current.reconnect.state !== "idle"
    )
      return {
        state: reconnectPending(current.reconnect) ? "pending" : "disconnected",
        label: reconnectLabels[current.reconnect.state],
      };
    return {
      state: "disconnected",
      label: t(
        current?.state === "disconnected"
          ? "workbench.disconnected"
          : "workbench.tabNotConnected",
      ),
    };
  }
  const viewSend = useViewSend(
    workspaceScope,
    selected,
    tabNameSources,
    host.watchOperation,
  );
  const isReplay = !!sessionId && replayIds.has(sessionId);
  const isReplayPeer = isReplay && sessionId?.startsWith("replay-peer-");
  const remoteReplay = Boolean(lanConnection && isReplay && !isReplayPeer);
  const closeActionId = isReplayPeer
    ? "replay.peer.close"
    : remoteReplay
      ? "replay.close"
      : "session.close";
  const receiveRemapOwner =
    state.status === "ready" &&
    labelHost &&
    selectedTab &&
    session?.state === "open" &&
    stream?.error === null &&
    stream.sourceSubscriptionId &&
    !isReplay &&
    !isCapture
      ? JSON.stringify([
          captureOwnerScope,
          labelHost,
          selectedTab.id,
          session.sessionId,
          session.sessionEpoch,
          stream.sourceSubscriptionId,
        ])
      : undefined;
  const [appliedReceive, setAppliedReceive] = useState<{
    owner: string;
    rules: CharacterRemapRules;
  }>();
  useEffect(() => {
    setAppliedReceive((current) =>
      current?.owner === receiveRemapOwner ? current : undefined,
    );
  }, [receiveRemapOwner]);
  const receiveRules =
    appliedReceive && appliedReceive.owner === receiveRemapOwner
      ? appliedReceive.rules
      : undefined;
  const uniqueSessionIds = [
    ...new Set(
      tabs
        .map((tab) => tab.sessionId)
        .filter(
          (id): id is string =>
            id !== undefined &&
            !replayIds.has(id) &&
            state.status === "ready" &&
            state.sessions.some(
              (session) =>
                session.sessionId === id && session.state !== "closed",
            ),
        ),
    ),
  ]
    .sort()
    .join("\0");
  useEffect(() => {
    const readers = watched.current;
    return () => {
      for (const stop of readers.values()) stop();
      readers.clear();
    };
  }, [watchSession]);
  useEffect(() => {
    const ids = uniqueSessionIds ? uniqueSessionIds.split("\0") : [];
    for (const [id, stop] of watched.current)
      if (!ids.includes(id)) {
        stop();
        watched.current.delete(id);
      }
    for (const id of ids)
      if (!watched.current.has(id))
        watched.current.set(
          id,
          watchSession(id, () => {}),
        );
  }, [uniqueSessionIds, watchSession]);
  useEffect(() => {
    const requests = pending.current;
    return () => {
      for (const controller of requests) controller.abort();
      requests.clear();
    };
  }, []);
  const selectSession = useCallback(
    (
      id: string,
      deviceId?: string,
      preferredViewId?: string,
      openedSession?: SessionSnapshot,
      fromStartup = false,
    ) => {
      setDeviceChoice(undefined);
      const device = state.devices.find(
        (value) =>
          value.deviceId ===
          (deviceId ??
            state.sessions.find((value) => value.sessionId === id)?.deviceId),
      );
      const restoredBindingIds = new Set<string>();
      if (fromStartup && savedWorkspace) {
        const preferred = savedWorkspace.views.find(
          ({ id }) => id === preferredViewId,
        );
        const binding = savedWorkspace.bindings.find(
          ({ bindingId }) => bindingId === preferred?.bindingId,
        );
        if (binding)
          for (const related of savedWorkspace.bindings)
            if (
              related.hostId === binding.hostId &&
              related.deviceId === binding.deviceId
            )
              restoredBindingIds.add(related.bindingId);
      }
      const matchesRestoredView = restoredBindingIds.size
        ? (tab: SessionTab) => {
            const view = savedWorkspace?.views.find(({ id }) => id === tab.id);
            return view !== undefined && restoredBindingIds.has(view.bindingId);
          }
        : undefined;
      const connected = connectSessionTabs(
        tabs,
        initialWorkspace,
        id,
        device,
        state.sessions,
        preferredViewId,
        openedSession,
        matchesRestoredView,
      );
      const matchingTab = tabs.find((tab) => tab.id === connected.selected);
      const draftKey = viewDraftKey(draftScopeKey, connected.selected);
      const draftOwner = { views: [{ id: connected.selected }] };
      draftStore.reidentify((current) =>
        restoreViewDraftIdentity(current, draftOwner, undefined, draftScopeKey),
      );
      if (!matchingTab) {
        const format = unboundFormat.current;
        setViewModes((current) => ({
          ...current,
          [connected.selected]: {
            ...current.unconnected,
            ...(format.mode ? { sendMode: format.mode } : {}),
            ...(format.encoding ? { sendEncoding: format.encoding } : {}),
            ...current[connected.selected],
          },
        }));
      }
      draftStore.claimUnconnected(draftKey);
      setViews((current) => {
        if (
          current.tabs.some(
            (tab) =>
              tab.id === localDraftTabId.current && !tab.view && !tab.sessionId,
          )
        )
          current = {
            ...current,
            tabs: current.tabs.filter(
              (tab) =>
                tab.id !== localDraftTabId.current ||
                !!tab.view ||
                !!tab.sessionId,
            ),
          };
        const next = connectSessionTabs(
          current.tabs,
          initialWorkspace,
          id,
          device,
          state.sessions,
          preferredViewId,
          openedSession,
          matchesRestoredView,
        );
        return next.selected === current.selected &&
          next.tabs.length === current.tabs.length &&
          next.tabs.every((tab, index) => tab === current.tabs[index])
          ? current
          : next;
      });
    },
    [
      initialWorkspace,
      savedWorkspace,
      state.devices,
      state.sessions,
      tabs,
      draftStore,
      draftScopeKey,
    ],
  );
  const scriptHistory = dialog === "trustedScript" && !!revealedOperation;
  const resolveActivity = useCallback(
    (activity: ActivityLocation) => {
      const detail = activity.operationId
        ? state.operations.find(
            (item) => item.operationId === activity.operationId,
          )
        : undefined;
      const result = detail?.result;
      const opened =
        result?.kind === "opened" || result?.kind === "session"
          ? result.value
          : undefined;
      const id =
        opened?.sessionId ??
        activity.revealTarget.sessionId ??
        activity.target.sessionId;
      const epoch = opened?.sessionEpoch ?? activity.target.sessionEpoch;
      const session = state.sessions.find(
        (session) =>
          session.sessionId === id &&
          (epoch === undefined || session.sessionEpoch === epoch),
      );
      const { pageId, panelId } = activity.revealTarget;
      const deviceFile = pageId === "workbench" && panelId === "deviceFiles";
      if (deviceFile) {
        const target =
          session &&
          sessionToolTarget(
            state.devices.find((item) => item.deviceId === session.deviceId)
              ?.hostId ?? host.connection?.attachment.hostId,
            session.sessionId,
            session.sessionEpoch,
          );
        const record = deviceFileActivity(
          activity.operationId,
          target,
          state.operationSummaries,
          state.operations,
        );
        if (
          !record ||
          record.actionId !== activity.actionId ||
          !sameTarget(record.target, activity.target) ||
          ![deviceFilesList, deviceFilesRead, record.actionId].every((id) =>
            state.catalog.some((item) => item.actionId === id),
          )
        )
          return;
      }
      const draft =
        pageId === "workbench" &&
        activity.actionId === "swb.reference.fields.decode";
      if (draft) {
        // 活动可能先于解析完成。摘要先于详情更新，按同一会话的终态决定是否定位。
        const receipt =
          state.operationSummaries.find(
            (item) => item.operationId === activity.operationId,
          ) ?? detail;
        if (
          !activity.operationId ||
          receipt?.state !== "succeeded" ||
          receipt.actionId !== activity.actionId ||
          !sameTarget(receipt.target, activity.target) ||
          !session ||
          session.readOnly ||
          activity.target.kind !== "session" ||
          activity.target.id !== session.sessionId ||
          activity.target.sessionId !== session.sessionId ||
          activity.target.sessionEpoch !== session.sessionEpoch ||
          activity.target.hostId !==
            (state.devices.find((item) => item.deviceId === session.deviceId)
              ?.hostId ?? host.connection?.attachment.hostId)
        )
          return;
      }
      const panel = draft ? "framing" : activityPanel(pageId, panelId);
      let reason: string | undefined;
      if (panel === "trustedScript") {
        const attachment = host.connection?.attachment;
        if (attachment && activity.actorId !== attachment.actorId)
          reason = t("trustedScript.otherClient");
        else if (
          !attachment ||
          activity.actionId !== "swb.builtin.automation.script" ||
          !detail ||
          detail.actorId !== activity.actorId ||
          detail.executionHostId !== attachment.hostId ||
          detail.target.hostId !== attachment.hostId ||
          detail.actionId !== activity.actionId ||
          !sameTarget(detail.target, activity.target)
        )
          reason = t("trustedScript.detailsUnavailable");
      }
      const revealedOperationId =
        draft ||
        deviceFile ||
        (panel === "replayTransmit" &&
          activity.actionId === "replay.transmit") ||
        (panel === "connectionSequence" &&
          activity.actionId === builtinConnectionSequenceAction) ||
        panel === "trustedScript"
          ? activity.operationId
          : undefined;
      if (
        !session &&
        !revealedOperationId &&
        (id ||
          activity.actionId === "device.open" ||
          activity.actionId === "replay.open" ||
          activity.actionId === "replay.peer.open")
      )
        return;
      return {
        session,
        pageId,
        panel,
        operation: revealedOperationId
          ? {
              id: revealedOperationId,
              sessionTarget: draft || deviceFile ? activity.target : undefined,
              requiresWritable: draft,
            }
          : undefined,
        canLocate: !reason && (!!session || !!panel || pageId !== "workbench"),
        reason,
      };
    },
    [
      state.operations,
      state.operationSummaries,
      state.catalog,
      state.sessions,
      state.devices,
      host.connection?.attachment,
      t,
    ],
  );
  const showObservedSession = useCallback(
    (snapshot: SessionSnapshot, recordingName?: string) => {
      const device = state.devices.find(
        (item) => item.deviceId === snapshot.deviceId,
      );
      // 跟随只改变观看位置。人工草稿仍留在原标签，包括未连接的草稿。
      setViews((current) => {
        let nextTabs = current.tabs;
        if (!nextTabs.length && draftStore.snapshot().unconnected) {
          localDraftTabId.current = "unconnected";
          nextTabs = [{ id: localDraftTabId.current }];
        }
        const currentView = nextTabs.find(
          (tab) =>
            tab.id === current.selected && tab.sessionId === snapshot.sessionId,
        );
        const connected = connectSessionTabs(
          nextTabs,
          initialWorkspace,
          snapshot.sessionId,
          device,
          state.sessions,
          currentView?.id,
          snapshot,
        );
        if (!recordingName) return connected;
        return {
          ...connected,
          tabs: connected.tabs.map((tab) =>
            tab.id === connected.selected ? { ...tab, recordingName } : tab,
          ),
        };
      });
    },
    [state.devices, state.sessions, draftStore, initialWorkspace],
  );
  const showDialog = useCallback(
    (
      next: WorkbenchEntry,
      returnPoint?: HTMLElement | null,
      operation?: RevealedOperation,
      reviewBindingId?: string,
    ) => {
      // 新工具接管焦点，较早的打开请求完成时不能切换视图或关闭编辑器。
      focusRevision.current++;
      if (returnPoint?.isConnected) dialogTrigger.current = returnPoint;
      else if (dialog === null) {
        const active = document.activeElement;
        dialogTrigger.current = active instanceof HTMLElement ? active : null;
      }
      setSequenceRecording(undefined);
      setRevealedOperation(operation);
      setReviewDeviceBindingId(reviewBindingId);
      setDialog(next);
    },
    [dialog],
  );
  const windowAction = useSessionWindow(
    host,
    selectedTab,
    selectedTabId,
    showObservedSession,
    draftsReady,
    Boolean(dialog || opening || editing),
    isClosing,
    (trigger, { operationId, monitorPosition }) => {
      setFollowing(false);
      showDialog("ruleTrigger", trigger, { id: operationId, monitorPosition });
    },
  );
  const revealActivity = useCallback(
    (location: NonNullable<ReturnType<typeof resolveActivity>>) => {
      if (location.session) showObservedSession(location.session);
      revealActivityPage?.(location.pageId);
      if (location.panel)
        showDialog(location.panel, undefined, location.operation);
      else setDialog(null);
    },
    [revealActivityPage, showDialog, showObservedSession],
  );
  useEffect(() => {
    if (
      state.status !== "ready" ||
      !mcpClient ||
      !following ||
      dialog ||
      editing ||
      !draftsReady ||
      opening
    )
      return;
    const activities = state.activities?.filter(
      (item) => item.actorId === mcpClient.actorId,
    );
    if (!activities?.length) return;
    const nextIndex =
      activities.findIndex((item) => item.activityId === lastFollowedActivity) +
      1;
    const next = activities[nextIndex];
    if (!next) return;
    const location = resolveActivity(next);
    // 目标尚不可定位时等待当前结果。若更晚活动已开始，晚到的结果只更新原活动。
    if (!location && nextIndex === activities.length - 1) return;
    setLastFollowedActivity(next.activityId);
    if (location?.canLocate) revealActivity(location);
  }, [
    state.activities,
    state.status,
    mcpClient,
    following,
    dialog,
    editing,
    draftsReady,
    opening,
    lastFollowedActivity,
    resolveActivity,
    revealActivity,
  ]);
  useEffect(() => {
    if (!pendingReplay) return;
    if (
      pendingReplay.focus !== focusRevision.current ||
      pendingReplay.connectionKey !== nativeOwnershipKey
    ) {
      setPendingReplay(undefined);
      return;
    }
    const operation = state.operations.find(
      (item) => item.operationId === pendingReplay.operationId,
    );
    if (!operation) return;
    if (operation.result?.kind === "opened") {
      const { sessionId, sessionEpoch } = operation.result.value;
      const replaySession = state.sessions.find(
        (item) =>
          item.sessionId === sessionId && item.sessionEpoch === sessionEpoch,
      );
      if (!replaySession) return;
      showObservedSession(replaySession, pendingReplay.recordingName);
      setDialog(null);
    } else if (isOperationActive(operation.state)) {
      return;
    }
    if (operation.actionId === "replay.peer.open" && operation.error) {
      setError({
        code: operation.error.code,
        occurrence: ++lastFailure.current,
        module: "connection",
        eventKey: operation.operationId,
      });
    }
    setPendingReplay(undefined);
  }, [
    pendingReplay,
    nativeOwnershipKey,
    state.operations,
    state.sessions,
    showObservedSession,
  ]);
  const saveDrafts = async (signal?: AbortSignal) => {
    if (!draftsReady || !onSaveDrafts) throw new Error(labels.unavailable);
    const issue = draftStore.saveIssue();
    if (issue) throw new Error(labels[issue]);
    await onSaveDrafts(draftStore.snapshot(), signal, draftStore.trackSave);
  };
  function configurationKeyFor(id: string) {
    const device = state.devices.find((value) => value.deviceId === id);
    return connectionKey(
      device?.hostId ?? host.connection?.attachment.hostId ?? "",
      id,
    );
  }
  function rememberConfiguration(id: string, value: SerialConfiguration) {
    const key = configurationKeyFor(id);
    configurationEdits.current.set(
      key,
      (configurationEdits.current.get(key) ?? 0) + 1,
    );
    setConnectionConfigurations((current) => ({
      ...current,
      [configurationDraftKeyFor(id)]: value,
    }));
    const device = state.devices.find((item) => item.deviceId === id);
    if (device)
      onRememberConnection?.(device.hostId, id, value, waitModeFor(id));
  }
  function waitModeFor(id: string): WriteWaitMode {
    const key = configurationKeyFor(id);
    return writeWaitModes[key] ?? connectionWaitModes?.[key] ?? "automatic";
  }
  function rememberWaitMode(id: string, mode: WriteWaitMode) {
    setWriteWaitModes((current) => ({
      ...current,
      [configurationKeyFor(id)]: mode,
    }));
    const device = state.devices.find((value) => value.deviceId === id);
    if (device)
      onRememberConnection?.(
        device.hostId,
        id,
        requestedConfiguration(id),
        mode,
      );
  }
  function bindingForDevice(id: string, choice = deviceChoice) {
    const device = state.devices.find((value) => value.deviceId === id);
    const matchedView = resolveViewDevice(
      selectedBinding,
      state.devices,
      state.devicesStale,
      selectedTab?.view?.name,
    );
    const bindings =
      initialWorkspace?.bindings.filter(
        (binding) =>
          binding.deviceId === id && binding.hostId === device?.hostId,
      ) ?? [];
    return (
      ((choice === id || matchedView?.deviceId === id) &&
      (session?.state !== "open" || session.deviceId === id)
        ? selectedBinding
        : undefined) ??
      bindings.find(
        (value) => value.bindingId === selectedTab?.view?.bindingId,
      ) ??
      bindings[0]
    );
  }
  function configurationDraftKeyFor(id: string, preset = presetFor(id)) {
    const binding = bindingForDevice(id, preset ? id : deviceChoice);
    return JSON.stringify([
      workspaceKey,
      configurationKeyFor(id),
      binding?.bindingId,
      binding && CONFIG_FIELDS.map((field) => binding.configuration[field]),
      ...(preset ? [preset.key] : []),
    ]);
  }
  function presetFor(id: string) {
    return activePreset?.device.deviceId === id ? activePreset : undefined;
  }
  function savedViewBindingId(viewId: string) {
    return savedWorkspace?.views.find((view) => view.id === viewId)?.bindingId;
  }
  function reconnectBindingForOpen(
    id: string,
    configuration: SerialConfiguration,
    startup?: StartupConnection,
  ): OpenParams["binding"] {
    if (!workspaceId || !savedWorkspace || lanConnection || state.devicesStale)
      return;
    const bindingId = startup
      ? savedViewBindingId(startup.viewId)
      : (presetFor(id)?.bindingId ?? bindingForDevice(id)?.bindingId);
    const binding = savedWorkspace.bindings.find(
      (entry) => entry.bindingId === bindingId,
    );
    const device = resolveViewDevice(binding, state.devices);
    if (
      binding?.reconnect.enabled &&
      sameSerialConfiguration(binding.configuration, configuration) &&
      device?.deviceId === id &&
      supportsAutomaticReconnect(device.fingerprint.transport)
    )
      return { workspaceId, bindingId: binding.bindingId };
  }
  function requestedConfiguration(id: string): SerialConfiguration {
    const binding = bindingForDevice(id);
    return (
      connectionConfigurations[configurationDraftKeyFor(id)] ??
      presetFor(id)?.configuration ??
      binding?.configuration ??
      connectionDefaults?.[configurationKeyFor(id)] ??
      state.sessions.find((value) => value.deviceId === id)?.configuration ??
      defaults.serialConfiguration
    );
  }
  function actionError(
    reason: unknown,
    module: UserLogModule,
    failedDevice?: DeviceDescriptor,
  ): WorkbenchActionFailure {
    return {
      code: nativeErrorCode(reason),
      rfc2217:
        module === "connection" ? rfc2217OpenDiagnostic(reason) : undefined,
      occurrence: ++lastFailure.current,
      module,
      eventKey: operationFailureEventKey(reason),
      failedDevice,
      deviceId: failedDevice?.deviceId,
      context: failedDevice?.systemName,
      // 沿用请求发起时的目录与同名标识，避免晚回执指向新选择。
      targetLabel: failedDevice
        ? connectionDeviceNames(state.devices, t).label(failedDevice)
        : undefined,
    };
  }
  async function open(
    deviceId: string,
    transportParams?: OpenParams["transportParams"],
    template?: SerialConfiguration,
    transportConfiguration?: Rfc2217SerialConfiguration,
    startup?: StartupConnection,
  ) {
    if (
      connectionDefaultsLoading ||
      connectionBlockReason(deviceId, startup?.viewId) ||
      (startup &&
        (startup.signal.aborted ||
          startup.scope !== activeStartupScope.current))
    )
      return;
    focusRevision.current++;
    setFollowing(false);
    const existing = openSessionForDevice(deviceId);
    if (!draftsReady || opening !== null || state.status !== "ready") return;
    const device = state.devices.find((entry) => entry.deviceId === deviceId);
    if (
      template &&
      (existing ||
        state.devicesStale ||
        !supportsSessionTemplates(device?.fingerprint.transport))
    )
      return;
    if (
      device?.fingerprint.transport === "plugin" &&
      transportParams === undefined
    ) {
      if (state.devicesStale) return;
      const active = document.activeElement;
      if (dialog === null && active instanceof HTMLElement)
        dialogTrigger.current = active;
      setDialog(null);
      const reopen =
        !startup && !existing
          ? reopenPrompt(
              workspaceScope,
              device,
              session,
              lastTargets.get(device.systemName),
            )
          : undefined;
      setTransportPrompt({ device, scope: transportScope, startup, reopen });
      return;
    }
    const revision = focusRevision.current;
    const controller = new AbortController();
    const signal = startup
      ? AbortSignal.any([controller.signal, startup.signal])
      : controller.signal;
    const startupAttempt =
      startup && startupWait.current?.controller.signal === startup.signal
        ? startupWait.current
        : undefined;
    if (startupAttempt) startupAttempt.waiting = true;
    pending.current.add(controller);
    setOpening(deviceId);
    setError(undefined);
    const configurationKey = configurationKeyFor(deviceId);
    const configurationEdit =
      configurationEdits.current.get(configurationKey) ?? 0;
    try {
      const connect = host.trustedConnect ?? host.open;
      const configuration = existing?.configuration ??
        template ?? {
          ...(startup?.configuration ?? requestedConfiguration(deviceId)),
          ...transportConfiguration,
        };
      const binding =
        !existing && transportParams === undefined
          ? reconnectBindingForOpen(deviceId, configuration, startup)
          : undefined;
      const opened = binding
        ? await connect(deviceId, signal, configuration, undefined, binding)
        : transportParams === undefined
          ? await connect(deviceId, signal, configuration)
          : await connect(deviceId, signal, configuration, transportParams);
      // 只沿用本窗口明确打开且实例/会话代次一致的连接，不为其他会话补授权。
      if (
        signal.aborted ||
        openedHere.current.key !== nativeOwnershipKey ||
        (startup &&
          (startup.signal.aborted ||
            startup.scope !== activeStartupScope.current))
      )
        return;
      openedHere.current.sessions.set(opened.sessionId, opened.sessionEpoch);
      if (
        !existing &&
        device &&
        activeStartupScope.current === startupConnectionScope
      ) {
        const target = reopenTarget(
          workspaceScope,
          device,
          opened,
          transportParams,
        );
        setLastTargets((current) => {
          if (!target && !current.has(device.systemName)) return current;
          const next = new Map(current);
          if (target) next.set(device.systemName, target);
          else next.delete(device.systemName);
          return next;
        });
      }
      if (startupAttempt && startupWait.current === startupAttempt)
        startupWait.current = undefined;
      if (transportParams !== undefined)
        setTransportPrompt((prompt) =>
          prompt?.device.deviceId === deviceId &&
          prompt.scope === transportScope
            ? undefined
            : prompt,
        );
      if (
        !signal.aborted &&
        !opened.readOnly &&
        opened.txGate === "ready" &&
        configurationEdit ===
          (configurationEdits.current.get(configurationKey) ?? 0)
      ) {
        rememberConfiguration(deviceId, opened.configuration);
      }
      if (!signal.aborted && revision === focusRevision.current) {
        const selectOpened = () =>
          selectSession(
            opened.sessionId,
            opened.deviceId,
            startup?.viewId ??
              (session?.state !== "open" || session.deviceId === opened.deviceId
                ? selected
                : undefined),
            opened,
            startup !== undefined,
          );
        // 未连接草稿转交给首个会话时，同步替换编辑器，避免新输入仍写回旧草稿。
        if (usesUnconnectedDraft) flushSync(selectOpened);
        else selectOpened();
      }
    } catch (reason) {
      if (
        !signal.aborted &&
        (!startup || startup.scope === activeStartupScope.current)
      ) {
        setError(actionError(reason, "connection", device));
      }
    } finally {
      pending.current.delete(controller);
      if (startupAttempt) startupAttempt.waiting = false;
      if (!signal.aborted) setOpening(null);
    }
  }
  async function act(
    action: (signal: AbortSignal) => Promise<unknown>,
    module: UserLogModule = "application",
    ownsFeedback?: () => boolean,
    controller = new AbortController(),
  ) {
    pending.current.add(controller);
    try {
      await action(controller.signal);
    } catch (reason) {
      if (!controller.signal.aborted && (ownsFeedback?.() ?? true)) {
        setError(actionError(reason, module));
      }
    } finally {
      pending.current.delete(controller);
    }
    return controller.signal.aborted;
  }
  async function choose(
    action: (signal: AbortSignal, submitting: () => void) => Promise<void>,
    pickingReplay = false,
  ) {
    if (choosingResource.current) return;
    const choice = { controller: new AbortController(), pickingReplay };
    choosingResource.current = choice;
    setFilePhase(pickingReplay ? "pickingReplay" : "busy");
    // 选择文件可以放弃，提交给 Host 之后由真实操作决定终态。
    function submitting() {
      if (choosingResource.current !== choice) return;
      choice.pickingReplay = false;
      setFilePhase("busy");
    }
    const aborted = await act(
      (signal) => action(signal, submitting),
      "application",
      undefined,
      choice.controller,
    );
    if (choosingResource.current !== choice) return;
    choosingResource.current = null;
    if (!aborted) setFilePhase(undefined);
  }
  function openReplay(
    opener = onOpenReplay,
    returnFocus?: HTMLButtonElement | null,
  ) {
    if (lanConnection && opener === onOpenReplay) {
      const trigger = returnFocus ?? dialogTrigger.current;
      setDialog(null);
      setSharedRecordings({
        generation: lanConnection.generation,
        returnFocus: trigger instanceof HTMLButtonElement ? trigger : null,
      });
      return;
    }
    if (!opener || choosingResource.current) return;
    const picking = opener === onOpenReplay || opener === onOpenReplayPeer;
    replayTrigger.current =
      returnFocus ??
      (dialogTrigger.current instanceof HTMLButtonElement
        ? dialogTrigger.current
        : null);
    const focus = ++focusRevision.current;
    setFollowing(false);
    void choose(async (signal, submitting) => {
      const operation = await opener(signal, submitting);
      if (operation && !signal.aborted && focus === focusRevision.current)
        setPendingReplay({
          operationId: operation.operationId,
          focus,
          recordingName: operation.recordingName,
          connectionKey: nativeOwnershipKey,
        });
    }, picking);
  }
  function locate(activity: ActivityLocation) {
    const location = resolveActivity(activity);
    if (!location?.canLocate) return;
    focusRevision.current++;
    setFollowing(false);
    revealActivity(location);
  }
  const disabled =
    !draftsReady || state.status !== "ready" || connectionDefaultsLoading;
  const deviceRefreshFailed =
    state.status === "ready" && state.errorSource === "deviceRefresh";
  const directoryNotice = state.devicesStale
    ? (toolLabels?.deviceListStale ?? t("workbench.tools.deviceListStale"))
    : deviceRefreshFailed
      ? t("workbench.deviceRefreshFailed")
      : !state.devices.length && state.status === "ready"
        ? labels.noDevices
        : undefined;
  const sharedGeneration = lanConnection?.generation;
  const openSharedRecordings = useCallback(
    (returnFocus: HTMLButtonElement | null) => {
      if (sharedGeneration !== undefined)
        setSharedRecordings({ generation: sharedGeneration, returnFocus });
    },
    [sharedGeneration],
  );
  // 连接选择器可以指向另一个标签下的端口，重绑确认跟随目标及保存的绑定。
  function rebindForDevice(
    id: string,
    startupBinding?: WorkspaceDocument["bindings"][number],
  ) {
    if (!id || !savedWorkspace) return;
    const disconnected = state.sessions.find(
      (value) =>
        value.deviceId === id &&
        value.state === "disconnected" &&
        value.reconnect?.state === "requires_rebind",
    );
    if (!disconnected || openSessionForDevice(id)) return;
    const hostId =
      state.devices.find((item) => item.deviceId === id)?.hostId ??
      host.connection?.attachment.hostId ??
      startupBinding?.hostId ??
      selectedTab?.source?.device.hostId;
    const viewBinding =
      session === disconnected
        ? selectedBinding?.bindingId
        : tabs.find(
            (tab) => tab.sessionId === disconnected.sessionId && tab.view,
          )?.view?.bindingId;
    const preferred =
      startupBinding?.bindingId ?? presetFor(id)?.bindingId ?? viewBinding;
    const matches = savedWorkspace.bindings.filter(
      (entry) =>
        entry.hostId === hostId &&
        (entry.deviceId === id || entry.bindingId === viewBinding),
    );
    const binding =
      matches.find((entry) => entry.bindingId === preferred) ??
      (startupBinding ? undefined : matches[0]);
    if (!binding) return;
    const scope = JSON.stringify([
      captureOwnerScope,
      disconnected.sessionId,
      disconnected.sessionEpoch,
      disconnected.revision,
      binding.bindingId,
    ]);
    const candidate =
      !state.devicesStale &&
      state.devices.find(
        (item) =>
          item.hostId === binding.hostId && item.deviceId === binding.deviceId,
      );
    // 保存后设备 ID 可能不变，仍须核对本次确认的端口和完整指纹。
    const reboundDevice =
      candidate &&
      binding.portName === candidate.systemName &&
      sameJsonValue(binding.fingerprint, candidate.fingerprint) &&
      (candidate.deviceId !== id ||
        (confirmedRebind?.scope === scope &&
          matchesRebind(binding, confirmedRebind.selection)))
        ? candidate
        : undefined;
    return { disconnected, binding, scope, reboundDevice };
  }
  const viewDevice = selectedTab?.source?.device ?? selectedBinding;
  // 自定义视图名可能完全不含端口。原绑定仅用于辨认，匹配仍只由 resolveViewDevice 决定。
  const viewName = selectedTab?.view?.name;
  const savedPort = selectedBinding?.portName;
  const bindingLabel =
    savedPort && !viewName?.split(/\s+/).includes(savedPort)
      ? [savedPort, viewName].filter(Boolean).join(" · ")
      : viewName;
  const boundDevice = resolveViewDevice(
    viewDevice,
    state.devices,
    state.devicesStale,
    selectedTab?.view?.name,
  );
  const fallbackId = viewDevice
    ? (boundDevice?.deviceId ?? "")
    : (state.devices[0]?.deviceId ?? "");
  const returnToView =
    !chosenPort && !scopedChoice?.preset && !!(session || viewDevice);
  useEffect(() => {
    if (deviceSelection && (!scopedChoice || returnToView))
      setDeviceChoice(undefined);
  }, [deviceSelection, scopedChoice, returnToView]);
  const requestedId =
    deviceChoice ||
    scopedChoice?.device.deviceId ||
    session?.deviceId ||
    fallbackId;
  const rebind = rebindForDevice(requestedId);
  const deviceId =
    scopedChoice && !returnToView
      ? deviceChoice
      : rebind?.reboundDevice?.deviceId ||
        state.devices.find((device) => device.deviceId === session?.deviceId)
          ?.deviceId ||
        fallbackId;
  const device = state.devices.find((value) => value.deviceId === deviceId);
  const selectedOpenFailure =
    openError?.deviceId === deviceId ? openError : undefined;
  function openSessionForDevice(id: string) {
    return state.sessions.find(
      (value) => value.deviceId === id && value.state === "open",
    );
  }
  const connectionSession = openSessionForDevice(deviceId);
  const selectedRebind =
    !deviceId || requestedId === deviceId ? rebind : rebindForDevice(deviceId);
  function reconnectForSelection() {
    if (isReplay || isCapture || connectionSession) return;
    const pending = state.sessions.find(
      (value) =>
        value.deviceId === deviceId &&
        value.state === "disconnected" &&
        reconnectPending(value.reconnect),
    );
    if (pending) return pending;
    if (selectedRebind)
      return selectedRebind.reboundDevice?.deviceId === deviceId
        ? undefined
        : selectedRebind.disconnected;
    if (rebind?.reboundDevice) return;
    if (
      session?.state === "disconnected" &&
      session.reconnect &&
      (!deviceChoice || deviceChoice === session.deviceId)
    )
      return session;
  }
  const reconnectSession = reconnectForSelection();
  const openBlockedByReconnect = reconnectBlocksOpen(
    reconnectSession?.reconnect,
  );
  function connectionBlockReason(id: string, viewId?: string) {
    if (
      state.sessions.some((value) => value.deviceId === id && isClosing(value))
    )
      return labels.closing;
    if (
      !viewId &&
      openBlockedByReconnect &&
      reconnectSession?.deviceId === id &&
      reconnectSession.reconnect
    )
      return reconnectLabels[reconnectSession.reconnect.state];

    // 恢复选择可能匹配到新 ID。按视图追溯原会话和保存绑定，不用端口名关联会话。
    const bindingId = viewId && savedViewBindingId(viewId);
    const binding = bindingId
      ? savedWorkspace?.bindings.find((entry) => entry.bindingId === bindingId)
      : undefined;
    const previous = viewId && tabs.find((tab) => tab.id === viewId)?.sessionId;
    for (const current of state.sessions) {
      if (
        current.state !== "disconnected" ||
        !current.reconnect ||
        (current.deviceId !== id &&
          current.deviceId !== binding?.deviceId &&
          current.sessionId !== previous)
      )
        continue;
      if (reconnectPending(current.reconnect))
        return reconnectLabels[current.reconnect.state];
      if (current.reconnect.state === "requires_rebind") {
        const identity = rebindForDevice(current.deviceId, binding);
        // 启动视图只能使用本绑定的确认，不能借用同设备下另一绑定的结果。
        if (
          identity
            ? identity.reboundDevice?.deviceId !== id
            : viewId && !openSessionForDevice(current.deviceId)
        )
          return reconnectLabels.requires_rebind;
      }
    }
  }
  const exampleTcp =
    dialog === "sessionTemplates" &&
    !disabled &&
    !state.devicesStale &&
    opening === null
      ? state.devices.find(
          (entry) => transportFormFor(entry)?.provider === builtinTcpProviderId,
        )
      : undefined;
  const connectionSessionForFeedback =
    connectionSession ??
    state.sessions.find(
      (value) => value.deviceId === deviceId && value.state === "closing",
    );
  const closeFeedbackScope = JSON.stringify([
    nativeOwnershipKey,
    workspaceKey,
    selected,
    deviceId,
    session?.sessionId,
    session?.sessionEpoch,
    connectionSessionForFeedback?.sessionId,
    connectionSessionForFeedback?.sessionEpoch,
    reconnectSession?.sessionId,
    reconnectSession?.sessionEpoch,
  ]);
  const activeCloseFeedbackScope = useRef(closeFeedbackScope);
  activeCloseFeedbackScope.current = closeFeedbackScope;
  const connectionConfiguration =
    connectionSession?.configuration ?? requestedConfiguration(deviceId);
  const canConnectionSequence =
    !disabled &&
    !state.devicesStale &&
    supportsSessionTemplates(device?.fingerprint.transport) &&
    (host.connectionSequenceIntent !== undefined ||
      state.catalog.some(
        (action) =>
          action.actionId === builtinConnectionSequenceAction &&
          action.targetKinds.includes("device"),
      ));
  const connectionHostId = device?.hostId;
  const connectionSessionId = connectionSession?.sessionId;
  const connectionEpoch = connectionSession?.sessionEpoch;
  const connectionTarget = useMemo<Target | undefined>(
    () =>
      connectionHostId && connectionSessionId && connectionEpoch
        ? {
            hostId: connectionHostId,
            kind: "session",
            id: connectionSessionId,
            sessionId: connectionSessionId,
            sessionEpoch: connectionEpoch,
          }
        : undefined,
    [connectionHostId, connectionSessionId, connectionEpoch],
  );
  const connectionCloseInput = useMemo<HostActionCheckInput | undefined>(
    () =>
      connectionTarget
        ? { actionId: "session.close", target: connectionTarget, params: {} }
        : undefined,
    [connectionTarget],
  );
  const sessionDevice = state.devices.find(
    (value) => value.deviceId === session?.deviceId,
  );
  const sessionDeviceName = sessionDevice && sessionNames.label(sessionDevice);
  const targetHostId =
    sessionDevice?.hostId ?? host.connection?.attachment.hostId;
  const targetSessionId = session?.sessionId;
  const targetSessionEpoch = session?.sessionEpoch;
  const writeWaitMode = session ? waitModeFor(session.deviceId) : "automatic";
  const target = useMemo(
    () => sessionToolTarget(targetHostId, targetSessionId, targetSessionEpoch),
    [targetHostId, targetSessionId, targetSessionEpoch],
  );
  const reconnectId = reconnectPending(reconnectSession?.reconnect)
    ? reconnectSession?.sessionId
    : undefined;
  const reconnectEpoch = reconnectSession?.sessionEpoch;
  const reconnectDevice =
    reconnectSession &&
    state.devices.find((value) => value.deviceId === reconnectSession.deviceId);
  const reconnectHost =
    reconnectDevice?.hostId ??
    host.connection?.attachment.hostId ??
    (reconnectSession === session
      ? selectedTab?.source?.device.hostId
      : undefined);
  function findReconnectBinding() {
    if (!reconnectSession?.reconnect) return;
    const matches = savedWorkspace?.bindings.filter(
      (item) =>
        item.deviceId === reconnectSession?.deviceId &&
        item.hostId === reconnectHost,
    );
    return (
      matches?.find(
        (item) => item.bindingId === selectedRebind?.binding.bindingId,
      ) ?? matches?.[0]
    );
  }
  const reconnectBinding = findReconnectBinding();
  function reconnectTarget() {
    if (!reconnectSession?.reconnect) return;
    const { deviceId, sessionId, sessionEpoch, reconnect } = reconnectSession;
    // 选择器可跟随换号后的设备，停止仍针对原会话，复核则打开已保存的绑定。
    const source = tabs.find(
      ({ source }) =>
        source?.session.sessionId === sessionId &&
        source.session.sessionEpoch === sessionEpoch &&
        source.device.deviceId === deviceId &&
        source.device.hostId === reconnectHost,
    )?.source?.device;
    const port =
      (reconnect.state === "requires_rebind"
        ? reconnectBinding?.portName
        : undefined) ??
      source?.systemName ??
      reconnectBinding?.portName ??
      reconnectDevice?.systemName;
    if (!port) return { deviceId };
    const label =
      reconnectDevice?.systemName === port
        ? sessionNames.label(reconnectDevice)
        : port;
    return { deviceId, label };
  }
  function reviewReconnectBinding(trigger?: HTMLElement) {
    showDialog("devices", trigger, undefined, reconnectBinding?.bindingId);
  }
  const reconnectCloseInput = useMemo<HostActionCheckInput | undefined>(
    () =>
      reconnectId && reconnectEpoch && reconnectHost
        ? {
            actionId: "session.close",
            target: {
              hostId: reconnectHost,
              kind: "session",
              id: reconnectId,
              sessionId: reconnectId,
              sessionEpoch: reconnectEpoch,
            },
            params: {},
          }
        : undefined,
    [reconnectId, reconnectEpoch, reconnectHost],
  );
  const preprocessConnection = host.connection;
  const preprocessQuery = useMemo<SendPreprocessQuery | undefined>(() => {
    if (
      !target ||
      !preprocessConnection ||
      preprocessConnection.attachment.hostId !== target.hostId
    )
      return undefined;
    return async (actionId, params, signal) => {
      const spec = catalog.find(
        (entry) =>
          entry.actionId === actionId &&
          entry.kind === "query" &&
          entry.executionLocation === "resource_host" &&
          entry.targetKinds.includes("session") &&
          entry.permissions.every(
            (permission) =>
              permission === "metadata.read" || permission === "content.read",
          ),
      );
      if (!spec) throw new Error("Invalid preprocessing query");
      const query = preprocessConnection.buildQuery(actionId, target, params);
      const reply = await preprocessConnection.client.query(
        { ...query, revealTarget: spec.revealTarget },
        signal,
      );
      if (reply.kind !== "extension")
        throw new Error("Invalid preprocessing result");
      return reply.value;
    };
  }, [catalog, preprocessConnection, target]);
  const acceptedLanRecording = state.operations
    .filter((operation) => operation.actionId === "lan.recording.start")
    .at(-1);
  const remoteCapture = useLanRecordingOperations(
    state.status === "ready" &&
      catalog.some(({ actionId }) => actionId === "lan.recording.operations")
      ? lanConnection
      : undefined,
    dialog === "capture",
    acceptedLanRecording?.operationId,
  );
  const replayLanRecording =
    lanConnection &&
    onOpenLanReplay &&
    catalog.some(({ actionId }) => actionId === "replay.open")
      ? (reference: ObjectRef) => {
          setSharedRecordings(undefined);
          openReplay((signal) => onOpenLanReplay(reference, signal));
        }
      : undefined;

  function openLanCapture(reference: ObjectRef) {
    if (
      !lanConnection ||
      reference.hostId !== lanConnection.attachment.hostId ||
      reference.kind !== "capture" ||
      !reference.revision
    )
      return;
    const tab = { ...captureTab(reference), transientCapture: true as const };
    focusRevision.current++;
    setFollowing(false);
    setViews((current) => ({
      tabs: appendCaptureTabs(current.tabs, [tab]),
      selected: tab.id,
    }));
  }

  // 改稿立即撤下旧字节的授权。关闭连接的观察只随目标和归属变化。
  const closeInputs = useMemo(() => {
    const values: HostActionCheckInput[] = [];
    if (target) values.push({ actionId: closeActionId, target, params: {} });
    for (const input of [connectionCloseInput, reconnectCloseInput]) {
      if (input && !values.some((value) => sameActionInput(value, input)))
        values.push(input);
    }
    return values;
  }, [target, closeActionId, connectionCloseInput, reconnectCloseInput]);
  const availability = useObservedActions(
    closeInputs,
    watchActions,
    nativeOwnershipKey,
  );
  function allowed(actionId: string, checkedInput?: HostActionCheckInput) {
    const input =
      checkedInput ?? closeInputs.find((value) => value.actionId === actionId);
    return (
      !disabled &&
      !!input &&
      state.catalog.some(
        (spec) =>
          spec.actionId === actionId &&
          spec.targetKinds.includes(input.target.kind),
      ) &&
      availability.some(
        (value) =>
          sameActionInput(value.input, input) &&
          value.result?.allowed === true &&
          value.error === null,
      )
    );
  }
  function mayAttempt(actionId: string, checkedInput?: HostActionCheckInput) {
    const input =
      checkedInput ?? closeInputs.find((value) => value.actionId === actionId);
    const actionTarget =
      input?.target ??
      (actionId === "session.tx" || actionId === "transfer.paste"
        ? target
        : undefined);
    if (
      disabled ||
      !actionTarget ||
      !state.catalog.some(
        (spec) =>
          spec.actionId === actionId &&
          spec.targetKinds.includes(actionTarget.kind),
      )
    )
      return false;
    const current =
      input &&
      availability.find((value) => sameActionInput(value.input, input));
    // 未知只允许用户发起真实验权，不是授权票据；明确拒绝仍立即禁用。
    return (
      current?.result?.allowed !== false &&
      nativeErrorCode(current?.error) !== "PERMISSION_DENIED"
    );
  }
  const connectionReadError = connectionSession
    ? nativeErrorCode(state.streams.get(connectionSession.sessionId)?.error)
    : undefined;
  const canRestoreAccess =
    !disabled &&
    !isCapture &&
    !!connectionSession &&
    !isClosing(connectionSession) &&
    !connectionSession.readOnly &&
    !replayIds.has(connectionSession.sessionId) &&
    connectionReadError !== "SOURCE_ENDED" &&
    (connectionReadError === "PERMISSION_DENIED" ||
      (!!connectionCloseInput &&
        availability.some(
          (value) =>
            sameActionInput(value.input, connectionCloseInput) &&
            (value.result?.allowed === false ||
              nativeErrorCode(value.error) === "PERMISSION_DENIED"),
        )));
  function closingKey(value: SessionSnapshot) {
    return JSON.stringify([
      nativeOwnershipKey,
      value.sessionId,
      value.sessionEpoch,
    ]);
  }
  function isClosing(value: SessionSnapshot | undefined) {
    return (
      !!value &&
      value.state !== "closed" &&
      (value.state === "closing" || closingSessions.has(closingKey(value)))
    );
  }
  const readDenied = nativeErrorCode(stream?.error) === "PERMISSION_DENIED";
  const sharedAccessLost = !!lanConnection && readDenied;
  const scheduling = isScheduledTool(dialog);
  const comparisonReadDenied = readDenied && dialog === "liveComparison";
  const dialogReadDenied =
    comparisonReadDenied ||
    (sharedAccessLost &&
      (dialog === "transfer" ||
        dialog === "sendHistory" ||
        scheduling ||
        dialog === "broadcastSend"));
  const historyReadDenied = sharedAccessLost && dialog === "sendHistory";
  const accessWarning = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    if (historyReadDenied) accessWarning.current?.focus();
  }, [historyReadDenied]);
  const lanWrite = useFileHandoff(
    lanConnection &&
      (onSendFile ||
        dialog === "sendHistory" ||
        dialog === "framing" ||
        scheduling) &&
      !isReplay &&
      !isCapture &&
      session?.state === "open"
      ? target
      : undefined,
    watchActions,
    JSON.stringify([nativeOwnershipKey, selected]),
    sharedAccessLost || session?.readOnly,
  );
  const sendAllowed =
    !isReplay &&
    !!target &&
    !sharedAccessLost &&
    !session?.readOnly &&
    !sendDenied &&
    mayAttempt("session.tx");
  const remapText = useSyncExternalStore(draftStore.subscribe, () => {
    if (dialog !== "characterRemap" || !draftsReady) return;
    const mode =
      draftStore.getCommand(draftKey)?.mode ??
      controlledSendMode ??
      terminalSettings?.sendMode ??
      selectedTab?.view?.sendMode ??
      "text";
    return mode === "text" ? draftStore.get(draftKey) : undefined;
  });
  const writableViewScope =
    state.status === "ready" &&
    draftsReady &&
    selectedTab &&
    !isCapture &&
    sendAllowed &&
    session?.state === "open" &&
    !session.readOnly
      ? JSON.stringify([
          captureOwnerScope,
          selectedTab.id,
          target,
          session.sessionEpoch,
        ])
      : undefined;
  const [appliedSend, setAppliedSend] = useState<{
    owner: string;
    rules: CharacterRemapRules;
  }>();
  useEffect(() => {
    setAppliedSend((current) =>
      current?.owner === writableViewScope ? current : undefined,
    );
  }, [writableViewScope]);
  const sendRules =
    appliedSend?.owner === writableViewScope ? appliedSend?.rules : undefined;
  const historyHostId = host.connection?.attachment.hostId;
  const historyReady = !disabled && !!historyHostId && !!readOperationInput;
  useLayoutEffect(() => {
    if (dialog === "sendHistory" && !historyReady) setDialog(null);
  }, [dialog, historyReady]);
  const historyDestination =
    sendAllowed &&
    !isCapture &&
    target &&
    session &&
    canWriteSession(session) &&
    !isClosing(session)
      ? {
          target,
          revision: session.revision,
          port: sessionDeviceName || session.deviceId,
          send: submitManualBytes,
          wait: host.waitForOperation,
        }
      : undefined;
  const resendDestination =
    !lanConnection || !historyDestination
      ? historyDestination
      : lanWrite.allowed
        ? {
            ...historyDestination,
            async send(bytes: Uint8Array, signal: AbortSignal) {
              // 重读历史字节期间可能撤权，逐条复核后才交给原会话。
              const permission = await host.checkAction(
                sessionWriteProbe(historyDestination.target),
                signal,
              );
              signal.throwIfAborted();
              if (!permission.allowed) throw new Error(labels.writeRestricted);
              return historyDestination.send(bytes, signal);
            },
          }
        : undefined;
  const bookmarkScope = JSON.stringify([captureOwnerScope, target]);
  const credential = host.credential;
  const disabledCredential = (
    <WorkbenchIconButton label={t("credential.title")} disabled>
      <KeyRoundIcon aria-hidden="true" />
    </WorkbenchIconButton>
  );
  const credentialDestination =
    historyDestination &&
    session &&
    session.deviceId !== "virtual:echo" &&
    state.devices.find(({ deviceId }) => deviceId === session.deviceId)
      ?.fingerprint.transport !== "plugin"
      ? {
          target: historyDestination.target,
          port: historyDestination.port,
          revision: session.revision,
          configurationRevision: session.configurationRevision,
        }
      : undefined;
  // 协议临时独占只限制新写入。录制仍归原会话与配置，按真实回执判定交错。
  const recordingTarget =
    writableViewScope && session?.txGate === "ready" ? target : undefined;
  const recordingScope =
    renderTool &&
    toolLabels?.manualRecording &&
    draftsReady &&
    state.status === "ready" &&
    host.connection &&
    recordingTarget
      ? JSON.stringify([
          nativeOwnershipKey,
          recordingTarget.hostId,
          recordingTarget.sessionId,
          recordingTarget.sessionEpoch,
          session?.configurationRevision,
        ])
      : undefined;
  const recording = useManualSendRecording(
    recordingScope,
    recordingTarget,
    host.waitForOperation,
    readFileReceipts,
    toolLabels?.manualRecording?.title ?? "",
  );
  const turnaround = useRs485(
    session,
    nativeOwnershipKey,
    !!writableViewScope &&
      !isClosing(session) &&
      recording.snapshot?.phase !== "recording",
  );
  const invoke = host.invoke;
  const pty =
    invoke &&
    historyDestination &&
    target &&
    session &&
    !state.devicesStale &&
    sessionDevice?.fingerprint.transport === "pty" &&
    sessionDevice.fingerprint.topologyPath?.startsWith("swb-pty:") &&
    host.connection &&
    !host.connection.browser &&
    !host.connection.lanRoute &&
    target.hostId === host.connection.attachment.hostId &&
    mayAttempt(terminalSizeAction, {
      actionId: terminalSizeAction,
      target,
      params: { kind: "probe" },
    })
      ? pairedPtyControl(
          { invoke, waitForOperation: host.waitForOperation },
          target,
          session.revision,
        )
      : undefined;
  const cancelOperation = onCancelOperation;
  const paste =
    sendAllowed &&
    session &&
    target &&
    invoke &&
    cancelOperation &&
    mayAttempt("transfer.paste")
      ? {
          destination: sessionDeviceName || session.deviceId,
          start: (bytes: Uint8Array, pacing?: PastePacing) =>
            invoke({
              actionId: "transfer.paste",
              target,
              params: ansiPasteParams(
                bytes,
                session.configuration,
                writeWaitMode,
                pacing,
              ),
              executionMode: "independent",
              expectedRevision: session.revision,
            }),
          wait: host.waitForOperation,
          cancel: async (operation: Operation) => {
            await cancelOperation(operation);
          },
        }
      : undefined;
  async function submitBytes(
    bytes: Uint8Array,
    signal?: AbortSignal,
    expectedRevision?: string,
    recordedWriteWaitMs?: string,
    source?: SendSourceMetadata,
    rs485?: SendTurnaround,
  ) {
    if (isCapture || !session || !target) throw new Error(labels.unavailable);
    const writeWaitMs =
      recordedWriteWaitMs ??
      sendWaitMs(session.configuration, bytes.length, writeWaitMode);
    // Host admission remains authoritative for the session epoch selected here.
    if (rs485)
      return host.send(
        target,
        bytes,
        signal,
        writeWaitMs,
        expectedRevision,
        source,
        rs485,
      );
    if (source)
      return host.send(
        target,
        bytes,
        signal,
        writeWaitMs,
        expectedRevision,
        source,
      );
    if (expectedRevision === undefined)
      return host.send(target, bytes, signal, writeWaitMs);
    return host.send(target, bytes, signal, writeWaitMs, expectedRevision);
  }
  function submitManualBytes(
    bytes: Uint8Array,
    signal?: AbortSignal,
    expectedRevision?: string,
    source?: SendSourceMetadata,
  ) {
    if (turnaround.issue) return Promise.reject(new Error(turnaround.issue));
    if (turnaround.params)
      return submitBytes(
        bytes,
        signal,
        expectedRevision ?? session?.revision,
        undefined,
        source,
        turnaround.params,
      );
    if (!session) return submitBytes(bytes, signal, expectedRevision);
    const writeWaitMs = sendWaitMs(
      session.configuration,
      bytes.length,
      writeWaitMode,
    );
    return recording.observe(bytes, writeWaitMs, (guardRevision) =>
      submitBytes(
        bytes,
        signal,
        expectedRevision ?? (guardRevision ? session.revision : undefined),
        writeWaitMs,
        source,
      ),
    );
  }
  const cleared = clearThrough.get(selected ?? "");
  const historySource = historyKey(stream?.items[0]);
  const marker = cleared?.find(
    (item) => item.source === historySource,
  )?.position;
  const revision = session?.configurationRevision;
  const rawSourceKey = useMemo(
    () =>
      receiveRemapOwner && revision !== undefined
        ? JSON.stringify([receiveRemapOwner, revision])
        : undefined,
    [receiveRemapOwner, revision],
  );
  const parserOwner = useMemo(
    () =>
      rawSourceKey && !disabled
        ? JSON.stringify([rawSourceKey, marker])
        : undefined,
    [disabled, rawSourceKey, marker],
  );
  const framingScanner = useFramingScanner(catalog, parserOwner);
  const framingAvailable = framingScanner.ids.length > 0;
  const slaveAvailable = useMemo(() => supportsModbusSlave(catalog), [catalog]);
  const framingSummary = useParserSummary<FramingSummary>(
    parserOwner && framingScanner.id
      ? JSON.stringify([parserOwner, framingScanner.id])
      : undefined,
  );
  const slaveSummary = useParserSummary<SlaveSummary>(
    !session?.readOnly && slaveAvailable ? parserOwner : undefined,
  );
  const previous =
    !isReplay && !isCapture && !stream?.error
      ? stream?.previousEpoch
      : undefined;
  const previousSource = historyKey(previous?.items[0]);
  const previousClear = cleared?.find((item) => item.source === previousSource);
  const previousItems = useMemo(
    () => historyAfter(previous?.items ?? [], previousClear?.position),
    [previous?.items, previousClear],
  );
  const previousTrimmed = previous?.removed
    ? historyTrimmedAfter(previous.removed, previousClear?.position)
    : !!previous?.trimmed && !previousClear;
  const historyScope = previousItems.length
    ? JSON.stringify([captureOwnerScope, selected, previousSource])
    : undefined;
  useEffect(() => {
    if (dialog === "previousEpoch" && openedHistory !== historyScope)
      setDialog(null);
  }, [dialog, openedHistory, historyScope]);
  const sourceItems = useMemo(
    () => stream?.sourceItems && historyAfter(stream.sourceItems, marker),
    [stream?.sourceItems, marker],
  );
  const firstRetainedSource = sourceItems?.[0];
  const items = useMemo(
    () => historyAfter(stream?.items ?? [], marker, firstRetainedSource),
    [stream?.items, marker, firstRetainedSource],
  );
  const changeViewFormat = (patch: WindowViewModes[string]) =>
    setViewModes((current) => ({
      ...current,
      [selected ?? "unconnected"]: {
        ...current[selected ?? "unconnected"],
        ...patch,
      },
    }));
  const receiveEncoding = receiveEncodingFor(
    viewModes[selected ?? "unconnected"]?.receiveEncoding,
    selectedTab?.view?.receiveEncoding,
    terminalSettings?.receiveEncoding,
  );
  const sendEncoding =
    (usesUnconnectedDraft
      ? unboundSendEncoding
      : (viewModes[selected ?? "unconnected"]?.sendEncoding ??
        selectedTab?.view?.sendEncoding)) ??
    terminalSettings?.sendEncoding ??
    "utf-8";
  function snapshotWorkspace(preservePresets = preserveWorkspacePresets) {
    if (
      !initialWorkspace ||
      previousWorkspace.current.key !== workspaceKey ||
      previousWorkspace.current.selection !== workspaceSelection
    )
      return;
    return snapshotWindowLayout(
      {
        ...initialWorkspace,
        captures: snapshotCaptures(initialWorkspace.captures, tabs),
      },
      tabs.filter(
        (tab) =>
          !tab.captureRef &&
          !(lanConnection && tab.sessionId && replayIds.has(tab.sessionId)) &&
          (tab.view ||
            tab.source ||
            initialWorkspace.views.some((view) => view.id === tab.id) ||
            state.sessions.some(
              (session) =>
                session.sessionId === tab.sessionId &&
                state.devices.some(
                  (device) => device.deviceId === session.deviceId,
                ),
            )),
      ),
      state.sessions,
      state.devices,
      terminalSettings ?? defaults.settings.terminal,
      viewModes,
      viewColor,
      preservePresets,
    );
  }
  async function saveWindowLayout() {
    if (
      !draftsReady ||
      !initialWorkspace ||
      !onSaveWindowLayout ||
      savingLayout
    )
      return;
    setSavingLayout(true);
    const savedLayout = snapshotWorkspace() ?? initialWorkspace;
    const frame = workbenchRoot.current?.querySelector<HTMLElement>(
      ".workbench-draft-frame",
    );
    const resizedHeight =
      frame?.style.height &&
      !getComputedStyle(frame).getPropertyValue("--workbench-draft-stretched")
        ? frame.closest(".workbench-send")?.getBoundingClientRect().height
        : undefined;
    const value =
      resizedHeight && resizedHeight > 0
        ? {
            ...savedLayout,
            layout: withPanelHeight(savedLayout.layout, resizedHeight),
          }
        : savedLayout;
    const submission = {
      key: workspaceKey,
      selection: workspaceSelection,
      document: enrichWorkspacePorts(
        value,
        state.devices,
        state.devicesStale,
        savedWorkspace ?? initialWorkspace,
      ),
      formats: viewModes,
      draftHeight: frame?.style.height,
    };
    submittedLayout.current = submission;
    const aborted = await act(async (signal) => {
      try {
        await onSaveWindowLayout(submission.document, signal);
      } catch (reason: unknown) {
        if (submittedLayout.current === submission)
          submittedLayout.current = null;
        throw reason;
      }
    });
    if (!aborted) setSavingLayout(false);
  }
  function closeSession(value: SessionSnapshot | undefined) {
    if (!draftsReady || !value || !onCloseSession || isClosing(value)) return;
    const key = closingKey(value);
    const requests = closeRequests.current;
    if (requests.has(key)) return;
    requests.add(key);
    setClosingSessions(new Set(requests));
    void act(
      async (signal) => {
        try {
          await onCloseSession(value.sessionId, value.sessionEpoch, signal);
        } finally {
          requests.delete(key);
          if (!signal.aborted) setClosingSessions(new Set(requests));
        }
      },
      "connection",
      () => activeCloseFeedbackScope.current === closeFeedbackScope,
    );
  }
  const closeCommandAvailable =
    draftsReady &&
    allowed(closeActionId) &&
    !!onCloseSession &&
    !!session &&
    session.state !== "closed" &&
    !isClosing(session);
  const closeCommandLabel = labels.closeSession;
  const closeCommandScope = JSON.stringify([
    closeFeedbackScope,
    closeActionId,
    target?.hostId,
  ]);
  const closeCommand = useRef<{ scope: string; run: () => void } | undefined>(
    undefined,
  );
  useLayoutEffect(() => {
    // The palette may still have its previous registration during this commit.
    closeCommand.current = closeCommandAvailable
      ? { scope: closeCommandScope, run: () => closeSession(session) }
      : undefined;
    return () => {
      closeCommand.current = undefined;
    };
  });
  const commandBindings = useMemo(
    () => [
      {
        actionId: closeActionId,
        label: closeCommandLabel,
        target,
        available: closeCommandAvailable,
        run: () => {
          const current = closeCommand.current;
          if (current?.scope === closeCommandScope) current.run();
        },
      },
    ],
    [
      closeActionId,
      closeCommandLabel,
      target,
      closeCommandAvailable,
      closeCommandScope,
    ],
  );
  const takeoverScope = JSON.stringify([
    nativeOwnershipKey,
    target,
    mcpClient?.actorId,
  ]);
  const activeTakeoverScope = useRef(takeoverScope);
  activeTakeoverScope.current = takeoverScope;
  const receipt =
    takeoverReceipt?.scope === takeoverScope ? takeoverReceipt : undefined;
  // 切换客户端或会话时，旧请求仍在原连接结算。保留入口并说明正在等谁。
  const waitingForOther =
    !receipt &&
    takeoverReceipt?.state === "pending" &&
    takeoverReceipt.owner === nativeOwnershipKey
      ? takeoverReceipt
      : undefined;
  const describeTarget = useMemo(
    () =>
      dialog === "activity"
        ? operationDeviceLabel(state.devices, state.sessions)
        : undefined,
    [dialog, state.devices, state.sessions],
  );
  const takeoverPort = target
    ? (describeTarget?.(target) ?? sessionDeviceName)
    : undefined;
  const browserTakeover = Boolean(host.connection?.browser);
  const canTakeover =
    !disabled &&
    !!target &&
    !!mcpClient &&
    !isReplay &&
    !isCapture &&
    (!browserTakeover ||
      (takeoverPort !== undefined && allowed("session.close"))) &&
    session?.state === "open";
  const takeover = () => {
    if (
      !canTakeover ||
      !target ||
      !mcpClient ||
      !host.takeover ||
      takeoverInProgress.current?.owner === nativeOwnershipKey
    )
      return;
    const request = {
      scope: takeoverScope,
      owner: nativeOwnershipKey,
      client: mcpClient.name,
      port: takeoverPort,
    };
    takeoverInProgress.current = request;
    setFollowing(false);
    setTakeoverReceipt({ ...request, state: "pending" });
    const takeControl = host.takeover;
    const actorId = mcpClient.actorId;
    void act(
      async (signal) => {
        try {
          const settled = await takeControl(target, actorId, signal);
          if (
            settled.state !== "succeeded" ||
            settled.result?.kind !== "takeover"
          )
            throw settled.error ?? new Error("Missing takeover receipt");
          if (!signal.aborted && takeoverInProgress.current === request)
            setTakeoverReceipt({
              ...request,
              state: "done",
              affected: settled.result.value.affectedOperationIds.length,
            });
        } catch (error) {
          if (!signal.aborted && takeoverInProgress.current === request)
            setTakeoverReceipt(undefined);
          throw error;
        } finally {
          if (takeoverInProgress.current === request)
            takeoverInProgress.current = undefined;
        }
      },
      "connection",
      () => activeTakeoverScope.current === takeoverScope,
    );
  };
  function closeView(id: string, neighbor?: string) {
    focusRevision.current++;
    setFollowing(false);
    setViews((current) => {
      const next = current.tabs.filter((tab) => tab.id !== id);
      return {
        tabs: next,
        selected:
          current.selected === id
            ? next.some((tab) => tab.id === neighbor)
              ? neighbor
              : visibleTabOrder(next)[0]?.id
            : current.selected,
      };
    });
  }
  const viewCommandScope = useMemo(
    () =>
      JSON.stringify([
        workspaceKey,
        workspaceSelection,
        workspaceRevision,
        nativeOwnershipKey,
        target,
        selected,
        tabs.map((tab) => tab.id),
      ]),
    [
      workspaceKey,
      workspaceSelection,
      workspaceRevision,
      nativeOwnershipKey,
      target,
      selected,
      tabs,
    ],
  );
  const comparisonScope = JSON.stringify([
    captureOwnerScope,
    host.connection?.attachment.actorId,
  ]);
  const comparison = useReplayComparison({
    scope: comparisonScope,
    hostId: labelHostId,
    sessions: state.sessions,
    ready: !disabled && state.status === "ready",
    watchActions: watchAvailableActions,
  });
  // 空视图在 Host 就绪前后保持挂载。切换接收来源后再创建新的视图。
  const readingKey = useCallback(
    (tab: string | undefined, id: string, epoch?: string) =>
      JSON.stringify([
        nativeOwnershipKey,
        workspaceKey,
        workspaceSelection,
        tab,
        id,
        epoch,
      ]),
    [nativeOwnershipKey, workspaceKey, workspaceSelection],
  );
  const receiveViewKey = sessionId
    ? readingKey(selected, sessionId, session?.sessionEpoch)
    : JSON.stringify([selected ?? "unconnected"]);
  const receiveScope = readDenied ? undefined : receiveViewKey;
  const [readingPositions] = useState<StreamReadings>(() => new Map());
  // 关闭视图、切换工作区或会话换代时释放旧分界。流追加不重建标签索引。
  useLayoutEffect(() => {
    if (!readingPositions.size) return;
    const live = new Set<string>();
    for (const tab of tabs) {
      const source = state.sessions.find((s) => s.sessionId === tab.sessionId);
      if (source?.state === "open")
        live.add(readingKey(tab.id, source.sessionId, source.sessionEpoch));
    }
    for (const scope of readingPositions.keys())
      if (!live.has(scope)) readingPositions.delete(scope);
  }, [tabs, state.sessions, readingKey, readingPositions]);
  useLayoutEffect(() => {
    for (const [scope, entry] of readingPositions) {
      if (
        nativeErrorCode(state.streams.get(entry.sessionId)?.error) ===
        "PERMISSION_DENIED"
      )
        readingPositions.delete(scope);
    }
  }, [state.streams, readingPositions]);
  const activeReceiveScope = useRef(receiveScope);
  activeReceiveScope.current = receiveScope;
  const currentChartLink =
    chartLink?.scope === receiveScope ? chartLink : undefined;
  useLayoutEffect(() => {
    if (!receiveScope && chartLink?.scope === receiveViewKey)
      setChartLink(undefined);
  }, [chartLink, receiveScope, receiveViewKey]);
  const panelHeight =
    savedWorkspace && restorePanelHeight(savedWorkspace.layout);
  useLayoutEffect(() => {
    const frame = workbenchRoot.current?.querySelector<HTMLElement>(
      ".workbench-draft-frame",
    );
    const submitted = submittedLayout.current;
    // 同一工作区等待保存期间的下一次拖动仍归用户，旧回执不能清除。
    if (
      submitted &&
      submitted.key === workspaceKey &&
      submitted.selection === workspaceSelection &&
      frame?.style.height !== submitted.draftHeight
    )
      return;
    frame?.style.removeProperty("height");
  }, [panelHeight, workspaceKey, workspaceSelection]);
  const repeatScope =
    dialog === "repeatSend" && session
      ? JSON.stringify([
          nativeOwnershipKey,
          session.sessionId,
          session.sessionEpoch,
        ])
      : undefined;
  const related: [WorkbenchEntry, string][] = [];
  if (!disabled && (dialog === "metrics" || dialog === "capture")) {
    if (
      renderTool &&
      session &&
      !isReplay &&
      !isCapture &&
      target &&
      target.hostId === host.connection?.attachment.hostId &&
      target.sessionEpoch === session.sessionEpoch &&
      receiveScope
    )
      related.push(["inspectLoss", t("workbench.tools.inspectGaps")]);
    if (dialog === "metrics") {
      const action = lanConnection
        ? "lan.recording.operations"
        : "capture.start";
      if (catalog.some(({ actionId }) => actionId === action))
        related.push(["capture", labels.capture]);
    } else {
      if (
        readMetrics &&
        catalog.some(({ actionId }) => actionId === "host.metrics")
      )
        related.push(["metrics", labels.metrics]);
      // 未封存的引用可能被追加复用。只打开选源页，不代选文件或启动校验。
      if (
        !lanConnection &&
        renderTool &&
        catalog.some(({ actionId }) => actionId === "capture.verify")
      )
        related.push(["inspectRecovery", t("workbench.tools.playback")]);
    }
  }
  function chooseDevice(target: DeviceDescriptor, preset?: ConnectionPreset) {
    focusRevision.current++;
    setFollowing(false);
    if (preset) {
      const key = configurationDraftKeyFor(target.deviceId, preset);
      setConnectionConfigurations((current) => {
        if (!(key in current)) return current;
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
    setDeviceChoice({
      owner: choiceScope,
      device: target,
      preset,
    });
  }
  // 串口对目录和设备目录分别更新，复核返回时只使用当前视图的在线设备。
  const endpointDirectory = useRef<
    | { scope: string; hostId: string; devices: readonly DeviceDescriptor[] }
    | undefined
  >(undefined);
  const canChooseEndpoint =
    dialog === "devices" &&
    !disabled &&
    !state.devicesStale &&
    !isReplay &&
    !isCapture &&
    !isReplayPeer &&
    opening === null &&
    !!hostId;
  endpointDirectory.current = canChooseEndpoint
    ? { scope: choiceScope, hostId, devices: state.devices }
    : undefined;
  function chooseVirtualEndpoint(pair: VirtualSerialPair, side: number) {
    const directory = endpointDirectory.current;
    if (directory?.scope !== choiceScope) return false;
    const target = virtualEndpoint(
      directory.devices,
      directory.hostId,
      pair,
      side,
    );
    const selector = deviceSelector(workbenchRoot.current);
    if (!target || !selector) return false;
    chooseDevice(target);
    dialogTrigger.current = selector;
    setDialog(null);
    return true;
  }
  async function inspectRelated(
    next: WorkbenchEntry,
    beforeReplace: () => Promise<boolean>,
  ) {
    if (
      !(await beforeReplace()) ||
      (next === "inspectLoss" && activeReceiveScope.current !== receiveScope)
    )
      return;
    showDialog(next);
  }
  const changePanels =
    !isCapture && !isReplay && !isReplayPeer ? onPanelLayoutChange : undefined;
  const dock = changePanels
    ? (initialWorkspace?.layout.sendDock ?? "bottom")
    : "bottom";
  const collapsed = changePanels
    ? (initialWorkspace?.layout.collapsedPanel ?? "none")
    : "none";
  const frameDraft = useFrameDraft({
    scope:
      dialog === "framing"
        ? JSON.stringify([
            captureOwnerScope,
            nativeOwnershipKey,
            draftKey,
            selectedTab?.id,
            sessionId,
            session?.sessionEpoch,
            session?.deviceId,
          ])
        : undefined,
    name: usesUnconnectedDraft
      ? labels.unconnectedDraft
      : [selectedTab?.view?.name, sessionDeviceName]
          .filter(Boolean)
          .join(" · ") ||
        sessionId ||
        labels.sessionLabel,
    drafts: draftStore,
    draftKey,
    encoding: draftStore.getCommand(draftKey)?.encoding ?? sendEncoding,
    allowed:
      draftsReady &&
      !isReplay &&
      !isCapture &&
      !readDenied &&
      !isClosing(session) &&
      (!lanConnection || lanWrite.allowed) &&
      (!sessionId || !!writableViewScope),
  });
  const panelHandle = (panel: "receive" | "send") =>
    changePanels && (
      <PanelDockHandle
        panel={panel}
        dock={dock}
        collapsed={collapsed}
        scope={receiveViewKey}
        onChange={(dock, collapsed) => {
          changePanels({ dock, collapsed });
          if (collapsed === panel)
            requestAnimationFrame(() =>
              workbenchRoot.current
                ?.querySelector<HTMLButtonElement>(".workbench-panel-restore")
                ?.focus(),
            );
        }}
      />
    );
  const replayPicker =
    filePhase === "pickingReplay"
      ? {
          id: replayWaitId,
          message: t("workbench.replayTransmit.picking"),
          stopLabel: t("workbench.stopWaiting"),
          stop: () => stopPickingReplay(true),
        }
      : undefined;
  const { page: workspacePage, visible: workspaceVisible } =
    useContext(WorkspacePageContext);
  const modbusPage =
    workspacePage === "master" || workspacePage === "slave"
      ? workspacePage
      : undefined;
  // 首次访问后保留表单和任务观察者，在同一会话内切页不会丢掉编辑或停止入口。
  const [openedModbus, setOpenedModbus] = useState<Array<"master" | "slave">>(
    [],
  );
  if (modbusPage && !openedModbus.includes(modbusPage))
    setOpenedModbus([...openedModbus, modbusPage]);
  const pendingModbus = useRef<ModbusTool | undefined>(undefined);
  const modbusNavigationRevision = useRef(0);
  useLayoutEffect(
    () => () => {
      modbusNavigationRevision.current++;
    },
    [
      dialog,
      workspacePage,
      workspaceVisible,
      receiveViewKey,
      choiceScope,
      deviceId,
      connectionSessionId,
      connectionEpoch,
      readDenied,
    ],
  );
  // 目标页和具体工具可能分别懒加载。只有此次跳转可在工具就绪时移交一次焦点。
  useLayoutEffect(
    () => () => {
      pendingModbus.current = undefined;
    },
    [receiveViewKey, deviceId, choiceScope, workspaceVisible],
  );
  const focusModbusTool = useCallback(
    (root: HTMLDivElement | null) => {
      const tool = pendingModbus.current;
      if (!root || !tool || !modbusPage || dialog || !workspaceVisible) return;
      pendingModbus.current = undefined;
      if ((tool === "server") !== (modbusPage === "slave")) return;
      const panel = root.querySelector<HTMLElement>(
        `[data-protocol-tool="${tool}"]`,
      );
      if (panel instanceof HTMLDetailsElement) panel.open = true;
      const destination =
        panel?.querySelector<HTMLElement>("[data-modbus-toggle],summary") ??
        root;
      if (destination.getAttribute("aria-expanded") === "false")
        destination.click();
      dialogTrigger.current = destination;
      destination.focus();
    },
    [dialog, modbusPage, workspaceVisible],
  );
  const terminalPage = workspacePage === "terminal";
  const canInspectHex =
    session && receiveScope && !isReplay && !isCapture && !isReplayPeer;
  const pendingHexFocus = useRef<{
    scope: string;
    from: typeof workspacePage;
  } | null>(null);
  useLayoutEffect(() => {
    const pending = pendingHexFocus.current;
    if (!pending) return;
    if (!dialog && workspaceVisible && receiveScope === pending.scope) {
      if (workspacePage === pending.from) return;
      if (workspacePage === "traffic") {
        const log = workbenchRoot.current?.querySelector<HTMLElement>(
          ".workbench-stream-log:not([hidden])",
        );
        if (log) {
          dialogTrigger.current = log;
          log.focus({ preventScroll: true });
        }
      }
    }
    pendingHexFocus.current = null;
  }, [workspacePage, workspaceVisible, receiveScope, dialog]);
  function inspectHex(event?: Parameters<InspectHex>[0]) {
    if (!canInspectHex || activeReceiveScope.current !== receiveScope) return;
    const destination = inspectHexRef.current?.(event);
    if (!destination) return;
    if (collapsed === "receive") changePanels?.({ dock, collapsed: "none" });
    if (event) setChartLink(undefined);
    if ((terminalPage || modbusPage) && revealActivityPage) {
      pendingHexFocus.current = { scope: receiveScope, from: workspacePage };
      revealActivityPage("workbench", "push");
    }
    dialogTrigger.current = destination;
    setDialog(null);
  }
  const liveTerminal = terminalPage && !isCapture && !isReplay && !isReplayPeer;
  const pageTitle = terminalPage
    ? t("nav.terminal")
    : modbusPage
      ? t(modbusPage === "master" ? "nav.modbusMaster" : "nav.modbusSlave")
      : labels.title;
  const panelFallback = <p role="status">{t("common.loading")}</p>;
  const panelStyle =
    panelHeight !== undefined
      ? ({
          "--workbench-panel-height": `${panelHeight}px`,
        } as CSSProperties)
      : undefined;
  return (
    <section
      className="workbench"
      ref={workbenchRoot}
      style={panelStyle}
      onFocusCapture={(event) => setEditing(isEditableTarget(event.target))}
      onBlurCapture={(event) => {
        if (
          !(event.relatedTarget instanceof Node) ||
          !event.currentTarget.contains(event.relatedTarget)
        )
          setEditing(false);
      }}
      data-surface="panel"
      aria-label={pageTitle}
      data-workspace-page={workspacePage}
    >
      <h1 className="sr-only">{pageTitle}</h1>
      {!modbusPage &&
        !terminalPage &&
        !isCapture &&
        !isReplay &&
        !isReplayPeer && (
          <PaneFocus
            key={receiveViewKey}
            deviceEnabled={!disabled}
            root={workbenchRoot}
            dock={dock}
            collapsed={collapsed}
            onChange={changePanels}
          />
        )}
      {!disabled && readCaptureStatus && dialog !== "capture" && (
        <CaptureStorageAlerts
          key={host.connection?.generation}
          operations={
            lanConnection ? remoteCapture.operations : state.operations
          }
          read={readCaptureStatus}
          watchActions={watchAvailableActions}
          labels={labels}
        />
      )}
      {comparison.open ? (
        <Suspense>
          <ReplayComparisonDialog
            scope={comparisonScope}
            closeLabel={labels.closeView}
            comparison={comparison}
          />
        </Suspense>
      ) : null}
      {templateReturn && (
        <TemplateReturn
          entryKey={templateReturn.key}
          onFinish={(returned) => {
            setTemplateReturn(undefined);
            if (returned && !dialog && templateReturn.scope === choiceScope)
              showDialog("resumeModbus");
          }}
        />
      )}
      <WorkbenchCommands catalog={state.catalog} bindings={commandBindings} />
      <WorkbenchConnection
        viewCommandScope={viewCommandScope}
        connectionScope={closeFeedbackScope}
        recovery={connectionRecovery}
        notice={{
          key: `connection:${state.status}:${state.errorSource ?? ""}:${connectionLog?.code ?? state.error?.name ?? ""}`,
          log: connectionLog,
          forDevices: deviceRefreshFailed,
          inDeviceLibrary:
            deviceRefreshFailed && dialog === "devices" && state.devicesStale,
          content:
            connectionStatus ?? (state.error && <p>{labels.unavailable}</p>),
        }}
        draftRecovery={draftRecovery}
        labels={labels}
        toolLabels={toolLabels}
        workspaceName={initialWorkspace?.name ?? ""}
        hasWorkspace={!!initialWorkspace}
        onCloseOtherViews={
          tabs.length > 1
            ? () => {
                focusRevision.current++;
                setFollowing(false);
                setViews((current) => ({
                  tabs: current.tabs.filter(
                    (tab) => tab.id === current.selected,
                  ),
                  selected: current.selected,
                }));
              }
            : undefined
        }
        onCloseAllViews={
          tabs.length
            ? () => {
                focusRevision.current++;
                setFollowing(false);
                setViews({ tabs: [], selected: undefined });
                focusConnection();
              }
            : undefined
        }
        devices={state.devices}
        catalog={catalog}
        hostId={host.connection?.hostTarget.hostId}
        deviceId={deviceId}
        deviceListOpen={deviceListOpen}
        onDeviceListOpenChange={(open) => {
          // 重选默认项不会触发值变更，展开时先保留本视图的目标，避免刷新重排后指向另一台设备。
          if (open && device && !scopedChoice && !session && !viewDevice)
            setDeviceChoice({ owner: choiceScope, device });
          setDeviceListOpen(open);
        }}
        presets={presets}
        activePreset={activePreset}
        presetUnavailable={(preset) =>
          state.devicesStale ||
          state.sessions.some(
            (session) =>
              session.deviceId === preset.device.deviceId &&
              session.state === "open",
          )
        }
        unmatchedDeviceName={
          !deviceId
            ? (scopedChoice?.device.systemName ??
              (viewDevice
                ? (selectedTab?.source?.device.systemName ??
                  bindingLabel ??
                  labels.devices)
                : undefined))
            : undefined
        }
        device={device}
        session={connectionSession}
        tcpAddress={connectedTcpAddress(
          lastTargets.get(builtinTcpProviderId),
          workspaceScope,
          device,
          connectionSession,
        )}
        viewSessionId={
          isCapture
            ? tabs.find((tab) => tab.sessionId === connectionSession?.sessionId)
                ?.sessionId
            : session?.sessionId
        }
        viewTabs={
          <SessionTabs
            commandScope={viewCommandScope}
            windowAction={windowAction}
            onEmptyFocus={focusConnection}
            tabs={orderedTabs}
            selected={selected}
            panelId={sessionPanelId}
            canDuplicate={!disabled && !isCapture && !isReplayPeer && !!session}
            labels={labels}
            status={tabConnectionStatus}
            onClose={closeView}
            name={(tab) => {
              if (tab.captureRef)
                return `${labels.captureTail} ${tab.captureNumber} · ${labels.readOnly}`;
              if (
                tab.id === localDraftTabId.current &&
                !tab.view &&
                !tab.sessionId
              )
                return labels.draft;
              if (
                tab.sessionId?.startsWith("replay-peer-") &&
                replayIds.has(tab.sessionId)
              ) {
                const name = t("workbench.replayPeer.title");
                return tab.recordingName
                  ? `${name} · ${tab.recordingName}`
                  : name;
              }
              if (
                lanConnection &&
                tab.sessionId &&
                replayIds.has(tab.sessionId)
              )
                return tab.recordingName
                  ? `${labels.replay} · ${tab.recordingName}`
                  : labels.replay;
              if (tab.view?.name.trim())
                return savedViewNames.get(tab.view.id) ?? tab.view.name;
              const source = tabNameSources.get(tab);
              return (
                source?.name ??
                retainedTabName(
                  friendlyTabNames.get(tab),
                  source,
                  retainRetiredNames,
                ) ??
                labels.sessionLabel
              );
            }}
            onSelect={(id) => {
              focusRevision.current++;
              setFollowing(false);
              setViews((current) => ({ ...current, selected: id }));
              setDeviceChoice(undefined);
            }}
            onDuplicate={() => {
              if (!disabled && session && sessionId) {
                const device = state.devices.find(
                  (value) => value.deviceId === session.deviceId,
                );
                const tab = {
                  id: `view-${crypto.randomUUID()}`,
                  sessionId,
                  source: device ? { device, session } : selectedTab?.source,
                };
                focusRevision.current++;
                setFollowing(false);
                setDeviceChoice(undefined);
                setViews({ tabs: [...tabs, tab], selected: tab.id });
                return tab.id;
              }
            }}
          />
        }
        configuration={connectionConfiguration}
        opening={opening}
        closing={isClosing(
          isReplayPeer ? session : connectionSessionForFeedback,
        )}
        reconnect={reconnectSession?.reconnect}
        reconnectTarget={reconnectTarget()}
        stoppingReconnect={isClosing(reconnectSession)}
        canStopReconnect={
          draftsReady &&
          !!onCloseSession &&
          !!reconnectCloseInput &&
          mayAttempt("session.close", reconnectCloseInput)
        }
        recordedPeer={isReplayPeer}
        readOnly={isCapture}
        disabled={disabled || isCapture}
        devicesStale={state.devicesStale}
        canClose={
          draftsReady &&
          !!onCloseSession &&
          (isReplayPeer || remoteReplay
            ? !!session && session.state === "open" && mayAttempt(closeActionId)
            : !isCapture &&
              !!connectionCloseInput &&
              mayAttempt("session.close", connectionCloseInput) &&
              connectionSession?.state !== "closed")
        }
        canRestoreAccess={draftsReady && canRestoreAccess}
        canControl={
          !disabled &&
          !isCapture &&
          !!connectionTarget &&
          connectionSession?.state === "open" &&
          !replayIds.has(connectionSession.sessionId)
        }
        canSave={
          !disabled &&
          !hasUnboundDraft &&
          !!onSaveWindowLayout &&
          !!initialWorkspace &&
          !savingLayout
        }
        canReplay={
          !disabled &&
          !choosing &&
          !!(lanConnection ? replayLanRecording : onOpenReplay)
        }
        canReplayTransmit={!disabled && canReplayTransmit}
        canConnectionSequence={canConnectionSequence}
        canSerialBridge={Boolean(
          host.manageSerialBridge &&
          connectionTarget &&
          !disabled &&
          !isCapture &&
          connectionSession?.state === "open",
        )}
        historyUnavailable={historyReady ? undefined : labels.unavailable}
        toolsAvailable={draftsReady && !!renderTool}
        onDeviceChange={chooseDevice}
        onTool={showDialog}
        onOpen={() => void open(deviceId)}
        openFailed={!!selectedOpenFailure}
        onStopReconnect={() => closeSession(reconnectSession)}
        onReviewReconnectBinding={reviewReconnectBinding}
        onClose={() =>
          closeSession(
            isReplayPeer || remoteReplay ? session : connectionSession,
          )
        }
        onSave={() => void saveWindowLayout()}
        onRefresh={async () => {
          try {
            await host.refresh({ enumerateDevices: true });
          } catch {
            // 刷新失败由 Host 状态统一提示并记入连接日志，避免同一错误再产生一条操作故障。
          }
        }}
        onUnavailableFocus={focusConnection}
        onReplay={(returnFocus) => openReplay(onOpenReplay, returnFocus)}
        onSharedRecordings={
          lanConnection && !disabled ? openSharedRecordings : undefined
        }
        onReplayPeer={
          !disabled && !choosing && onOpenReplayPeer
            ? (trigger) => openReplay(onOpenReplayPeer, trigger)
            : undefined
        }
      />
      {lanConnection &&
      sharedRecordings?.generation === lanConnection.generation ? (
        <LanRecordingsDialog
          key={lanConnection.generation}
          connection={lanConnection}
          returnFocus={sharedRecordings.returnFocus}
          onClose={() => setSharedRecordings(undefined)}
          onReplay={replayLanRecording}
          onOpen={(reference) => {
            openLanCapture(reference);
            setSharedRecordings(undefined);
          }}
        />
      ) : null}

      {replayPicker && dialog !== "capture" && (
        <div className="shrink-0 border-b px-2 py-1 text-sm">
          <WorkbenchWait
            id={replayPicker.id}
            trigger={replayTrigger}
            stopLabel={replayPicker.stopLabel}
            message={replayPicker.message}
            onStop={replayPicker.stop}
          />
        </div>
      )}
      <WorkbenchNotice noticeKey="replay-picker-stopped">
        {filePhase === "stopped" && (
          <p role="status">{t("workbench.fileWaitStopped")}</p>
        )}
      </WorkbenchNotice>
      <WorkbenchNotice
        noticeKey={`binding:${unboundDraftMessage ?? labels.bindingUnavailable}`}
      >
        {hasUnboundDraft && !isCapture && (
          <p role="status">
            {unboundDraftMessage ?? labels.bindingUnavailable}
          </p>
        )}
      </WorkbenchNotice>
      <WorkbenchNotice
        noticeKey={`action:${failure?.occurrence ?? ""}`}
        eventKey={failure?.eventKey}
        inline={
          !!promptFailure || (dialog === "diagnostics" && !!selectedOpenFailure)
        }
        log={
          failure
            ? {
                module: failure.module,
                level: "error",
                message:
                  formatError?.({ code: failure.code }) ?? labels.unavailable,
                code: failure.code,
                context: failure.context,
              }
            : undefined
        }
      >
        {failure && (
          <p role="alert">
            {failure.targetLabel && (
              <bdi className="block font-medium wrap-anywhere">
                {failure.targetLabel}
              </bdi>
            )}
            <span>{failure.message}</span>
          </p>
        )}
      </WorkbenchNotice>

      {openedModbus.map((page) => (
        <div
          key={page}
          hidden={modbusPage !== page}
          id={modbusPage === page ? sessionPanelId : undefined}
          role={modbusPage === page && selectedTab ? "tabpanel" : undefined}
          aria-labelledby={modbusPage === page ? selectedTabId : undefined}
          className="min-h-0 flex-1"
          data-modbus-pane={page}
        >
          <Suspense fallback={panelFallback}>
            <ModbusPage
              page={page}
              onReady={page === modbusPage ? focusModbusTool : undefined}
              cancel={
                onCancelOperation
                  ? async (op, signal) => {
                      await onCancelOperation(op, signal);
                    }
                  : undefined
              }
              context={{
                target: disabled || isCapture ? undefined : target,
                session,
                items,
                sourceItems,
                rawSourceKey,
                slaveSummary,
                isReplay: isCapture || isReplay || isReplayPeer,
              }}
            />
          </Suspense>
        </div>
      ))}
      {terminalPage && !liveTerminal && (
        <p role="status" className="p-3 text-sm">
          {t("workbench.terminal.live")}
        </p>
      )}
      <div
        className="workbench-panels"
        style={
          modbusPage || (terminalPage && !liveTerminal)
            ? { display: "none" }
            : undefined
        }
        data-send-dock={liveTerminal ? "bottom" : dock}
        data-collapsed-panel={liveTerminal ? "send" : collapsed}
      >
        {!terminalPage && collapsed !== "none" && (
          <Button
            variant="ghost"
            size="sm"
            className="workbench-panel-restore"
            onKeyDownCapture={guardControlActivation}
            onClick={() => {
              changePanels?.({ dock, collapsed: "none" });
              requestAnimationFrame(() =>
                workbenchRoot.current
                  ?.querySelector<HTMLButtonElement>(
                    '[data-dock-handle="' + collapsed + '"]',
                  )
                  ?.focus(),
              );
            }}
          >
            {t(
              collapsed === "send"
                ? "workbench.panels.expandSend"
                : "workbench.panels.expandReceive",
            )}
          </Button>
        )}
        <div
          className="workbench-editor"
          data-surface="transparent"
          id={modbusPage ? undefined : sessionPanelId}
          role={!modbusPage && selectedTab ? "tabpanel" : undefined}
          aria-labelledby={modbusPage ? undefined : selectedTabId}
        >
          {selectedTab?.captureRef ? (
            <Suspense
              key={captureScope + selectedTab.id}
              fallback={panelFallback}
            >
              <CaptureTailPanel
                reference={selectedTab.captureRef}
                scopeKey={captureScope}
                ready={!disabled}
                read={readCaptureTail}
                watchActions={watchAvailableActions}
                labels={labels}
                terminalSettings={terminalSettings}
                presentationLabels={presentationLabels}
              />
            </Suspense>
          ) : isReplayPeer && replayPeer && target ? (
            <Suspense
              fallback={panelFallback}
              key={JSON.stringify([
                workspaceScope,
                selected,
                target.id,
                target.sessionEpoch,
              ])}
            >
              <ReplayPeerPanel
                target={target}
                recordingName={selectedTab?.recordingName ?? labels.replay}
                closed={session?.state === "closed"}
                access={replayPeer}
                draft={viewSend?.peerDraft}
              />
            </Suspense>
          ) : isReplay && replay && session ? (
            <Suspense
              key={`${session.sessionId}:${session.sessionEpoch}`}
              fallback={panelFallback}
            >
              <ReplayPanel
                {...replay}
                recordingName={
                  selectedTab?.recordingName ||
                  selectedTab?.view?.name ||
                  labels.replay
                }
                searchEncoding={receiveEncoding ?? undefined}
                highlightRules={highlightRules}
                onHighlightRulesChange={setHighlightRules}
                terminalSettings={terminalSettings}
                presentationLabels={presentationLabels}
                session={session}
                labels={labels}
                disabled={disabled || session.state !== "open"}
                remoteAccess={
                  lanConnection && {
                    hostId: lanConnection.attachment.hostId,
                    watchActions: watchAvailableActions,
                  }
                }
                comparison={
                  labels.replayComparison
                    ? {
                        label: labels.replayComparison(comparison.count),
                        count: comparison.count,
                        stage: (side, sample) =>
                          comparison.stage(session, side, sample),
                        open: comparison.show,
                      }
                    : undefined
                }
              />
            </Suspense>
          ) : (
            <StreamView
              terminalPage={liveTerminal}
              inspectHexRef={inspectHexRef}
              allowTerminalLinks={!isReplay && !isCapture}
              collapseRs485Echo={
                !isReplay && !isCapture && turnaround.collapseEcho
                  ? t("rs485.echoCollapsed")
                  : undefined
              }
              panelHandle={panelHandle("receive")}
              onRevealSearch={() => {
                if (collapsed === "receive")
                  changePanels?.({ dock, collapsed: "none" });
              }}
              toolbarStatus={
                <>
                  {!disabled &&
                    !isReplay &&
                    !isCapture &&
                    renderTool &&
                    toolLabels?.ruleTrigger &&
                    session?.state === "open" &&
                    !session.readOnly &&
                    !isClosing(session) &&
                    target && (
                      <RuleShortcuts
                        connection={host.connection}
                        target={target}
                        onOpen={(trigger, location) =>
                          showDialog("ruleTrigger", trigger, location)
                        }
                      />
                    )}
                  {historyScope && (
                    <WorkbenchIconButton
                      label={t("workbench.reconnect.history")}
                      onClick={(event) => {
                        setOpenedHistory(historyScope);
                        showDialog("previousEpoch", event.currentTarget);
                      }}
                    >
                      <HistoryIcon aria-hidden="true" />
                    </WorkbenchIconButton>
                  )}
                </>
              }
              mappedReceive={
                receiveRules && toolLabels?.mappedReceive
                  ? { rules: receiveRules, label: toolLabels.mappedReceive }
                  : undefined
              }
              key={receiveViewKey}
              reading={
                session?.state === "open" && !isCapture && !isReplay
                  ? {
                      positions: readingPositions,
                      scope: receiveViewKey,
                      sessionId: session.sessionId,
                    }
                  : undefined
              }
              items={items}
              chartSourceItems={sourceItems}
              sourceTrimmed={historyTrimmedAfter(stream?.sourceRemoved, marker)}
              chartReveal={currentChartLink?.reveal}
              annotations={
                !isCapture &&
                !isReplay &&
                !disabled &&
                receiveScope &&
                host.sessionAnnotations &&
                session?.state === "open" &&
                target &&
                target.hostId === host.connection?.attachment.hostId
                  ? {
                      label: t("workbench.annotations"),
                      target,
                      instanceEpoch: host.connection.attachment.instanceEpoch,
                      read: host.sessionAnnotations,
                      add: session.readOnly ? undefined : host.annotateSession,
                    }
                  : undefined
              }
              bookmarks={receiveBookmarks.get(bookmarkScope) ?? []}
              onBookmarksChange={(value) =>
                setReceiveBookmarks((current) => {
                  const next = new Map(current);
                  next.delete(bookmarkScope);
                  if (value.length) next.set(bookmarkScope, value);
                  const oldest = next.keys().next().value;
                  if (next.size > 24 && oldest !== undefined)
                    next.delete(oldest);
                  return next;
                })
              }
              contextSender={
                historyDestination && session && !disabled && !turnaround.issue
                  ? {
                      scope: JSON.stringify([
                        bookmarkScope,
                        session.revision,
                        turnaround.params,
                      ]),
                      destination: historyDestination.target,
                      port: historyDestination.port,
                      send: (bytes, signal) =>
                        submitManualBytes(bytes, signal, session.revision),
                      wait: host.waitForOperation,
                    }
                  : undefined
              }
              onChartSelection={
                renderTool &&
                toolLabels?.framing &&
                receiveScope &&
                session?.state === "open" &&
                !disabled
                  ? (selection, trigger) => {
                      setChartLink({ scope: receiveScope, selection });
                      showDialog("framing", trigger);
                    }
                  : undefined
              }
              mode={
                viewModes[selected ?? "unconnected"]?.receiveMode ??
                selectedTab?.view?.receiveMode
              }
              onReceiveModeChange={(mode) =>
                changeViewFormat({ receiveMode: mode })
              }
              encoding={receiveEncoding}
              sendEncoding={sendEncoding}
              keyboard={
                workspaceVisible &&
                !modbusPage &&
                historyDestination &&
                host.connection &&
                session
                  ? {
                      destination: historyDestination.port,
                      scope: JSON.stringify([
                        captureOwnerScope,
                        target,
                        session.deviceId,
                        session.configurationRevision,
                        writeWaitMode,
                      ]),
                      send: async (bytes, signal) => {
                        const admitted = await submitBytes(bytes, signal);
                        return host.waitForOperation(admitted, signal);
                      },
                      paste,
                      pty,
                    }
                  : undefined
              }
              onEncodingChange={(value) =>
                changeViewFormat({ receiveEncoding: value })
              }
              initialMode={selectedTab?.view?.receiveMode}
              terminalSettings={terminalSettings}
              presentationLabels={presentationLabels}
              labels={labels}
              error={stream?.error}
              readDenialInline={dialogReadDenied}
              trimmed={
                stream?.removed
                  ? historyTrimmedAfter(stream.removed, marker)
                  : !!stream?.trimmed && !marker
              }
              historyUsage={
                isCapture || isReplay ? undefined : stream?.historyUsage
              }
              historyLimits={receiveHistory}
              otherHistoryUsage={() =>
                Array.from(state.streams).flatMap(([id, view]) =>
                  id !== sessionId && view.historyUsage
                    ? [view.historyUsage]
                    : [],
                )
              }
              onHistoryLimitsChange={
                isCapture || isReplay ? undefined : onReceiveHistoryChange
              }
              receiveIdleMs={stream?.receiveIdleMs}
              highlightRules={highlightRules}
              onHighlightRulesChange={setHighlightRules}
              onReceiveIdleMsChange={
                session?.state === "open" && host.setReceiveIdleMs
                  ? (value) =>
                      host.setReceiveIdleMs?.(
                        session.sessionId,
                        session.sessionEpoch,
                        value,
                      )
                  : undefined
              }
              onOpenCapture={(trigger) => showDialog("capture", trigger)}
              onOpenActivity={() => showDialog("activity")}
              onInspectMetrics={
                state.status === "ready" &&
                !isReplay &&
                !isCapture &&
                session?.state === "open" &&
                !isClosing(session) &&
                target &&
                target.hostId === host.connection?.attachment.hostId &&
                readMetrics &&
                readSessionMetrics &&
                catalog.some((spec) => spec.actionId === "host.metrics") &&
                catalog.some((spec) => spec.actionId === "session.metrics")
                  ? (trigger) => showDialog("metrics", trigger)
                  : undefined
              }
              onClearView={() =>
                setClearThrough((current) =>
                  new Map(current).set(selected ?? "", [
                    {
                      source: historySource,
                      position: historyPosition(
                        stream?.items ?? [],
                        stream?.removed,
                      ),
                    },
                    ...(previousClear ? [previousClear] : []),
                  ]),
                )
              }
              captureActive={
                lanConnection
                  ? remoteCapture.operations.some((operation) =>
                      isOperationActive(operation.state),
                    )
                  : state.operations.some(
                      (value) =>
                        value.actionId === "capture.start" &&
                        value.state === "running",
                    )
              }
              displayLabels={
                toolLabels
                  ? {
                      displayOptions: toolLabels.displayOptions,
                      clearView: toolLabels.clearView,
                    }
                  : undefined
              }
            />
          )}
        </div>
        <WorkspaceDraftRegistration
          drafts={draftStore}
          labels={labels}
          save={saveDrafts}
        />
        {!isReplayPeer && (
          <CheckedSendPanel
            onFrameDraftGuard={frameDraft.observe}
            draftReadOnly={!draftsReady}
            formatError={formatError}
            deviceName={sessionDeviceName}
            readOnly={isCapture || sharedAccessLost}
            accessStatus={
              sharedAccessLost
                ? labels.accessLost
                : session?.readOnly
                  ? labels.readOnly
                  : sendDenied
                    ? labels.writeRestricted
                    : undefined
            }
            disconnectedReason={
              selectedTab?.view && !session && !boundDevice
                ? labels.bindingUnavailable
                : undefined
            }
            onSaveDrafts={
              onSaveDrafts
                ? () =>
                    void act(async (signal) => {
                      try {
                        await saveDrafts(signal);
                      } catch (error) {
                        // 容量不足在发送区持续提示并提供修复入口，避免通用通知遮住操作。
                        if (
                          nativeErrorCode(error) !== "INPUT_TOO_LONG" ||
                          !draftStore.capacityFailure()
                        )
                          throw error;
                      }
                    })
                : undefined
            }
            key={draftKey}
            draftCaption={isCapture ? labels.unconnectedDraft : undefined}
            commandLibrary={commandLibrary}
            turnaround={turnaround}
            draftActions={
              <>
                {turnaround.trigger}
                {panelHandle("send")}
                {credential &&
                  (target && session ? (
                    <Suspense fallback={disabledCredential}>
                      <CredentialSendControl
                        key={JSON.stringify([
                          nativeOwnershipKey,
                          target?.id,
                          target?.sessionEpoch,
                        ])}
                        destination={
                          turnaround.enabled ? undefined : credentialDestination
                        }
                        receiptTarget={{
                          target,
                          port: sessionDeviceName || session.deviceId,
                        }}
                        recording={recording.snapshot?.phase === "recording"}
                        credential={{
                          ...credential,
                          send: (intent, signal) =>
                            recording.observeCredential(
                              intent.params.writeWaitMs,
                              () => credential.send(intent, signal),
                            ),
                        }}
                      />
                    </Suspense>
                  ) : (
                    disabledCredential
                  ))}
                {renderTool && toolLabels?.manualRecording && (
                  <ManualRecordingControls
                    labels={toolLabels.manualRecording}
                    recording={recording}
                    available={
                      !turnaround.enabled &&
                      !!recordingScope &&
                      !!historyDestination
                    }
                    onReview={(definition, trigger) => {
                      showDialog("commandSequence", trigger);
                      const revision = ++recordingRevision.current;
                      setSequenceRecording({
                        revision,
                        definition,
                        onRegistered() {
                          if (pendingRecording.current !== revision) return;
                          pendingRecording.current = undefined;
                          recording.discard();
                        },
                      });
                    }}
                  />
                )}
                {isCapture && (
                  <>
                    {(hasUnboundDraft || directoryNotice) && (
                      <Popover>
                        <PopoverTrigger asChild>
                          <WorkbenchIconButton
                            label={
                              hasUnboundDraft
                                ? `${labels.unconnectedDraft} · ${toolLabels?.saveCurrentLayout ?? labels.saveDrafts} · ${labels.expand}`
                                : `${labels.unconnectedDraft} · ${labels.expand}`
                            }
                            tooltip={
                              hasUnboundDraft
                                ? (unboundDraftMessage ??
                                  labels.bindingUnavailable)
                                : undefined
                            }
                          >
                            {hasUnboundDraft ? (
                              <LockKeyholeIcon aria-hidden="true" />
                            ) : (
                              <InfoIcon aria-hidden="true" />
                            )}
                          </WorkbenchIconButton>
                        </PopoverTrigger>
                        <PopoverContent
                          align="end"
                          aria-label={labels.unconnectedDraft}
                          className="max-h-[min(24rem,var(--radix-popover-content-available-height))] w-96 max-w-[calc(100vw-2rem)] overflow-auto"
                        >
                          <PopoverTitle>{labels.unconnectedDraft}</PopoverTitle>
                          {hasUnboundDraft && (
                            <p role="status">
                              {unboundDraftMessage ?? labels.bindingUnavailable}
                            </p>
                          )}
                          {directoryNotice && (
                            <p role="status">{directoryNotice}</p>
                          )}
                        </PopoverContent>
                      </Popover>
                    )}
                  </>
                )}
              </>
            }
            initialMode={selectedTab?.view?.sendMode}
            mode={controlledSendMode}
            onSendModeChange={(mode) =>
              usesUnconnectedDraft
                ? setUnboundSendMode(mode)
                : changeViewFormat({ sendMode: mode })
            }
            encoding={sendEncoding}
            onEncodingChange={(value) =>
              usesUnconnectedDraft
                ? setUnboundSendEncoding(value)
                : changeViewFormat({ sendEncoding: value })
            }
            terminalSettings={terminalSettings}
            presentationLabels={
              toolLabels
                ? {
                    customLineEnding: toolLabels.customLineEnding,
                    customLineEndingHex: toolLabels.customLineEndingHex,
                  }
                : undefined
            }
            session={session}
            closing={isClosing(session)}
            permissionAllowed={sendAllowed}
            access={sendAccess}
            target={target}
            writeWaitMode={writeWaitMode}
            watchActions={watchActions}
            allowShortcut={collapsed !== "send" && !dialog && !promptDevice}
            drafts={draftStore}
            draftKey={draftKey}
            draftName={
              usesUnconnectedDraft
                ? labels.unconnectedDraft
                : selectedTab && !lanConnection
                  ? [
                      initialWorkspace?.name,
                      selectedTab.view?.name ||
                        tabNameSources.get(selectedTab)?.name,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : undefined
            }
            labels={labels}
            operations={state.operations}
            preprocessDraftOwners={preprocessDraftOwners}
            preprocessScope={nativeOwnershipKey}
            preprocessQuery={preprocessQuery}
            viewSend={viewSend}
            waitForSend={host.waitForOperation}
            holdSend={
              collapsed !== "send" && writableViewScope && target
                ? {
                    scope: JSON.stringify([
                      writableViewScope,
                      session?.deviceId,
                      writeWaitMode,
                    ]),
                    target,
                  }
                : undefined
            }
            sendRemap={sendRules}
            onClearSendRemap={() => setAppliedSend(undefined)}
            onSend={(bytes, signal, source, expectedRevision) =>
              submitManualBytes(
                bytes,
                signal,
                expectedRevision ?? (source ? session?.revision : undefined),
                source,
              )
            }
            onSendFile={
              onSendFile &&
              !disabled &&
              !isReplay &&
              !isCapture &&
              (!lanConnection || lanWrite.allowed) &&
              session?.state === "open"
                ? () =>
                    void choose((signal) =>
                      lanConnection
                        ? lanWrite.select(signal, (waiting) =>
                            onSendFile(session.sessionId, waiting),
                          )
                        : onSendFile(session.sessionId, signal),
                    )
                : undefined
            }
            fileBusy={choosing}
            onOpenTransfer={
              renderTool ? () => showDialog("transfer") : undefined
            }
            transferLabel={toolLabels?.transfer}
          />
        )}
      </div>
      <WorkbenchDialog
        open={!!promptDevice}
        scopeKey={transportScope}
        title={
          transportForm
            ? t(transportForm.title)
            : labels.pluginTransportParameters
        }
        closeLabel={labels.closeView}
        returnFocus={dialogTrigger}
        onRequestClose={() => {
          if (transportPrompt?.startup) stopWorkspaceStartupConnection();
          // 连接等待会替换按钮以取消旧按压。失败后只回到同一设备的打开操作。
          const trigger = dialogTrigger.current;
          if (trigger?.dataset.openRevision && !trigger.isConnected) {
            const current =
              workbenchRoot.current?.querySelector<HTMLButtonElement>(
                "button[data-open-revision]:enabled",
              );
            dialogTrigger.current =
              promptDevice?.deviceId === deviceId &&
              current?.dataset.openRevision === trigger.dataset.openRevision
                ? current
                : (deviceSelector(workbenchRoot.current) ?? null);
          }
          setTransportPrompt(undefined);
        }}
      >
        {promptDevice && (
          <TransportParameters
            key={promptDevice.deviceId}
            initialPort={transportPrompt?.examplePort}
            initialClient={transportPrompt?.reopen?.client}
            descriptor={promptDevice}
            initialBinding={transportPrompt?.reopen?.binding}
            requireServiceSelection={
              session?.state === "disconnected" &&
              session.deviceId === promptDevice.deviceId &&
              !transportPrompt?.reopen?.binding
            }
            initialConfiguration={transportPrompt?.startup?.configuration}
            device={promptDevice.systemName}
            labels={labels}
            opening={opening === promptDevice.deviceId}
            clientIdentityPlatform={clientIdentityPlatform}
            localHostPlatform={host.connection?.localHostPlatform}
            pickCaCertificate={
              pickFile &&
              host.connection &&
              !host.connection.browser &&
              !host.connection.lanRoute
                ? (signal: AbortSignal) => pickFile("certificateSource", signal)
                : undefined
            }
            error={
              transportForm?.provider === builtinRfc2217ProviderId &&
              promptFailure?.rfc2217
                ? rfc2217OpenDiagnosticText(promptFailure.rfc2217, t)
                : promptFailure?.message
            }
            onSubmit={(
              params: NonNullable<OpenParams["transportParams"]>,
              lineConfiguration?: Rfc2217SerialConfiguration,
            ) => {
              void open(
                promptDevice.deviceId,
                params,
                undefined,
                lineConfiguration,
                transportPrompt?.startup,
              );
            }}
          />
        )}
      </WorkbenchDialog>
      <WorkbenchDialog
        open={dialog !== null}
        size={
          scriptHistory
            ? "workspace"
            : dialog
              ? workbenchDialogSizes[dialog]
              : undefined
        }
        scopeKey={JSON.stringify(
          // 放弃工作区视图草稿可能移除当前标签，切换协商仍属于原工作区。
          dialog === "workspace"
            ? [workspaceKey, host.connection?.generation, dialog]
            : dialog === "offlineFixture"
              ? [workspaceKey, dialog]
              : [
                  workspaceKey,
                  sessionId,
                  session?.sessionEpoch,
                  host.connection?.generation,
                  dialog,
                  dialog === "parameters" || dialog === "sessionTemplates"
                    ? configurationKeyFor(deviceId)
                    : undefined,
                ],
        )}
        title={
          scriptHistory
            ? t("trustedScript.history")
            : dialog === "previousEpoch"
              ? `${t("workbench.reconnect.history")} · ${labels.readOnly}`
              : dialog
                ? (toolLabels?.[dialog as WorkbenchTool] ??
                  (dialog === "serialBridge"
                    ? t("serialBridge.title")
                    : undefined) ??
                  labels[
                    dialog as
                      | "capture"
                      | "activity"
                      | "tasks"
                      | "metrics"
                      | "logs"
                      | "sendHistory"
                  ])
                : ""
        }
        closeLabel={labels.closeView}
        returnFocus={dialogTrigger}
        onRequestClose={() => {
          if (dialog === "workspace") stopWorkspaceStartupConnection();
          if (
            dialog === "devices" &&
            dialogTrigger.current?.matches(".workbench-device-action") &&
            !dialogTrigger.current.isConnected
          )
            dialogTrigger.current =
              deviceSelector(workbenchRoot.current) ?? null;
          if (frameDraft.destination?.status === "loaded") {
            if (collapsed === "send")
              changePanels?.({ dock, collapsed: "none" });
            dialogTrigger.current =
              workbenchRoot.current?.querySelector<HTMLElement>(
                ".workbench-draft",
              ) ?? dialogTrigger.current;
          }
          setSequenceRecording(undefined);
          setDialog(null);
        }}
      >
        {(beforeReplace) => (
          <FrameDraftContext value={frameDraft.destination}>
            {dialogReadDenied && (
              <p
                ref={accessWarning}
                role="alert"
                tabIndex={-1}
                data-history-revoked={historyReadDenied || undefined}
                className="workbench-access-warning mb-2 text-sm"
              >
                {comparisonReadDenied && session && (
                  <>
                    <bdi className="wrap-anywhere">
                      {sessionDeviceName || session.deviceId}
                    </bdi>
                    {" · "}
                  </>
                )}
                <strong>{labels.streamDenied}</strong>{" "}
                {labels.streamPermissionHelp}
              </p>
            )}
            {related.length > 0 && (
              <div
                className="workbench-toolbar mb-2 flex-wrap border-b pb-2"
                data-workbench-related=""
              >
                {related.map(([next, label]) => (
                  <Button
                    key={next}
                    size="sm"
                    variant="outline"
                    onClick={() => void inspectRelated(next, beforeReplace)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
            )}
            <WorkbenchPanels
              kind={dialog}
              state={state}
              labels={labels}
              disabled={disabled}
              readMetrics={readMetrics}
              readSessionMetrics={readSessionMetrics}
              metricsTarget={target}
              metricsSession={session}
              frameInspector={
                dialog === "metrics" &&
                renderTool &&
                toolLabels?.framing &&
                !disabled &&
                !isReplay &&
                !isCapture &&
                receiveScope &&
                session?.state === "open" &&
                !isClosing(session) &&
                framingAvailable ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="link"
                    className="h-auto max-w-full px-0 text-left whitespace-normal"
                    onClick={() =>
                      void beforeReplace().then((allowed) => {
                        if (
                          !allowed ||
                          activeReceiveScope.current !== receiveScope
                        )
                          return;
                        setChartLink(undefined);
                        showDialog("framing");
                      })
                    }
                  >
                    {toolLabels.framing}
                  </Button>
                ) : undefined
              }
              observationKey={JSON.stringify([
                host.connection?.attachment.hostId,
                host.connection?.attachment.instanceEpoch,
                host.connection?.generation,
              ])}
              readFileReceipts={readFileReceipts}
              readTransferProgress={readTransferProgress}
              watchActions={watchAvailableActions}
              onCancelOperation={onCancelOperation}
              capture={{
                watchActions: watchAvailableActions,
                startDisabled:
                  disabled ||
                  choosing ||
                  !session ||
                  session.state !== "open" ||
                  isReplay ||
                  isCapture,
                replayDisabled: disabled || choosing,
                replayPicker,
                onOpenReplay: onOpenReplay ? () => openReplay() : undefined,
                onStart:
                  onStartCapture && sessionId
                    ? () =>
                        void choose(async (signal) => {
                          if (lanConnection)
                            await onStartCapture(sessionId, signal);
                          else
                            await trackCapture(
                              (waiting) => onStartCapture(sessionId, waiting),
                              signal,
                            );
                        })
                    : undefined,
                onStop: onStopCapture,
                readStatus: readCaptureStatus,
                remote: lanConnection && {
                  target:
                    session?.state === "open" && !isReplay && !isCapture
                      ? target
                      : undefined,
                  operations: remoteCapture.operations,
                  pending: remoteCapture.pending,
                  saveLabel: t("lanRecording.savedOnPeer"),
                  openLabel: t("lanRecording.open"),
                  replayLabel: t("lanRecording.replay"),
                  onReplay: replayLanRecording,
                  error: remoteCapture.error
                    ? nativeErrorText(remoteCapture.error, t)
                    : undefined,
                  onOpen: (reference) => {
                    openLanCapture(reference);
                    setDialog(null);
                  },
                },
              }}
            />
            {dialog === "activity" && (
              <ActivityPanel
                operations={state.operationSummaries}
                observedOperations={state.operations}
                activities={state.activities}
                includeUnlistedOperations={Boolean(host.connection?.lanRoute)}
                mcpClient={mcpClient}
                onMcpChange={(client) => {
                  // 选择客户端时定位当前最后一次活动。之后按 Host 的开始顺序处理新增活动。
                  setLastFollowedActivity(
                    client
                      ? state.activities
                          ?.filter((item) => item.actorId === client.actorId)
                          .at(-2)?.activityId
                      : undefined,
                  );
                  setMcpSelection(
                    client
                      ? { ...client, lanScope: lanFollowScope }
                      : undefined,
                  );
                  setFollowing(true);
                }}
                canLocateQuery={(activity) =>
                  !!resolveActivity(activity)?.canLocate
                }
                onLocateQuery={locate}
                currentActorId={host.connection?.attachment.actorId}
                describeTarget={describeTarget}
                labels={labels}
                following={following}
                takeover={
                  canTakeover && host.takeover
                    ? {
                        label: takeoverPort
                          ? (browserTakeover
                              ? labels.requestTakeoverPort
                              : labels.takeoverPort)(takeoverPort)
                          : labels.takeover,
                        effect: (browserTakeover
                          ? labels.browserTakeoverEffect
                          : labels.takeoverEffect)(mcpClient.name),
                        pendingLabel: waitingForOther
                          ? t("workbench.takeoverWaitingFor", {
                              client: waitingForOther.client,
                              port: waitingForOther.port ?? labels.sessionLabel,
                            })
                          : browserTakeover
                            ? labels.browserTakeoverPending
                            : labels.takeoverPending,
                        start: takeover,
                        state: waitingForOther ? "pending" : receipt?.state,
                        detail:
                          receipt?.state === "done"
                            ? labels.takeoverDetail(
                                receipt.client,
                                receipt.port ?? labels.sessionLabel,
                                receipt.affected,
                              )
                            : undefined,
                      }
                    : undefined
                }
                readInput={readOperationInput}
                resolveLocation={resolveActivity}
                onLocate={locate}
                onFollowChange={setFollowing}
              />
            )}
            {dialog === "logs" && <WorkbenchLogPanel />}
            {dialog === "previousEpoch" &&
              previous &&
              openedHistory === historyScope && (
                <div className="flex h-full min-h-0 flex-col gap-2">
                  <PreviousRxExport
                    key={JSON.stringify([
                      historyScope,
                      previous.removed,
                      previousClear?.position,
                    ])}
                    items={previousItems}
                    sessionEpoch={previous.sessionEpoch}
                    trimmed={previousTrimmed || !!previousClear}
                  />
                  <div className="flex min-h-0 flex-1">
                    <StreamView
                      historyOnly
                      items={previousItems}
                      trimmed={previousTrimmed}
                      encoding={receiveEncoding}
                      sendEncoding={sendEncoding}
                      initialMode={selectedTab?.view?.receiveMode}
                      terminalSettings={terminalSettings}
                      presentationLabels={presentationLabels}
                      labels={labels}
                    />
                  </div>
                </div>
              )}
            {dialog === "liveComparison" && (
              <Suspense fallback={null}>
                <LiveSessionComparison
                  remoteMetrics={
                    catalog.some((spec) => spec.actionId === "session.metrics")
                      ? readSessionMetrics
                      : undefined
                  }
                  state={state}
                  watchIds={uniqueSessionIds}
                  selectedSession={sessionId}
                  attachment={
                    disabled ? undefined : host.connection?.attachment
                  }
                />
              </Suspense>
            )}
            {dialog === "sendHistory" && historyReady && (
              <SendHistoryTool
                key={JSON.stringify([
                  workspaceKey,
                  workspaceId,
                  historyHostId,
                  host.connection?.attachment.instanceEpoch,
                  host.connection?.generation,
                  target?.id,
                  target?.sessionEpoch,
                  session?.deviceId,
                  session?.configurationRevision,
                  writeWaitMode,
                  turnaround.enabled,
                  turnaround.params,
                ])}
                hostId={historyHostId}
                turnaround={turnaround}
                workspaceId={sharedAccessLost ? undefined : workspaceId}
                shared={
                  lanConnection
                    ? sharedAccessLost
                      ? "revoked"
                      : "session"
                    : undefined
                }
                summaries={
                  lanConnection
                    ? sharedSendHistory(
                        state.operations,
                        lanConnection.attachment.actorId,
                        sharedAccessLost ? undefined : target,
                      )
                    : state.operationSummaries
                }
                sessions={state.sessions}
                devices={state.devices}
                readSummary={host.readOperationSummary}
                destination={resendDestination}
                writeNotice={
                  lanConnection && (sendDenied || lanWrite.denied)
                    ? session?.readOnly
                      ? labels.readOnly
                      : labels.writeRestricted
                    : undefined
                }
                read={readOperationInput}
                watchActions={watchAvailableActions}
                labels={labels}
              />
            )}
            {dialog &&
              ![
                "capture",
                "tasks",
                "metrics",
                "activity",
                "logs",
                "sendHistory",
                "previousEpoch",
                "liveComparison",
              ].includes(dialog) &&
              renderTool?.(dialog as WorkbenchTool, {
                trackCapture,
                openWorkspaceFiles: entry === "workspaceFiles",
                openPlayback: entry === "inspectRecovery",
                recentConnections,
                reviewDeviceBindingId,
                onChooseVirtualEndpoint: canChooseEndpoint
                  ? chooseVirtualEndpoint
                  : undefined,
                onDeviceRebound: selectedRebind
                  ? (selection) => {
                      if (
                        selection.bindingId !== selectedRebind.binding.bindingId
                      )
                        return;
                      setConfirmedRebind({
                        scope: selectedRebind.scope,
                        selection,
                      });
                      const expected = selection.expectedDevice;
                      if (
                        scopedChoice &&
                        expected &&
                        scopedChoice.device.deviceId ===
                          selectedRebind.disconnected.deviceId
                      ) {
                        setDeviceChoice((current) =>
                          current === scopedChoice
                            ? {
                                owner: current.owner,
                                device: {
                                  ...current.device,
                                  ...expected,
                                  deviceId: selection.deviceId,
                                },
                              }
                            : current,
                        );
                      }
                    }
                  : undefined,
                selectedViewId: isCapture ? undefined : selectedTab?.id,
                workspaceChart:
                  (dialog === "framing" || dialog === "ruleTrigger") &&
                  !isCapture &&
                  selectedTab
                    ? savedWorkspace?.views.find(
                        (view) => view.id === selectedTab.id,
                      )?.chart
                    : undefined,
                session: isCapture
                  ? undefined
                  : dialog === "parameters" ||
                      dialog === "controls" ||
                      dialog === "serialBridge" ||
                      dialog === "sessionTemplates"
                    ? connectionSession
                    : session,
                beforeReplace,
                onOpenModbus:
                  revealActivityPage &&
                  (dialog === "framing" ||
                    (dialog === "sessionTemplates" &&
                      connectionSession?.sessionId === session?.sessionId &&
                      connectionSession?.sessionEpoch ===
                        session?.sessionEpoch))
                    ? (tool) => {
                        const revision = modbusNavigationRevision.current;
                        void beforeReplace().then((allowed) => {
                          if (
                            !allowed ||
                            revision !== modbusNavigationRevision.current
                          )
                            return;
                          pendingModbus.current = tool;
                          setDialog(null);
                          revealActivityPage(
                            tool === "server"
                              ? "modbus/slave"
                              : "modbus/master",
                            "push",
                          );
                        });
                      }
                    : undefined,
                snapshotWorkspace,
                monitorPosition: revealedOperation?.monitorPosition,
                revealedOperationId:
                  !revealedOperation?.sessionTarget ||
                  ((!revealedOperation.requiresWritable ||
                    !session?.readOnly) &&
                    target &&
                    sameTarget(target, revealedOperation.sessionTarget))
                    ? revealedOperation?.id
                    : undefined,
                sequenceRecording:
                  dialog === "commandSequence" ? sequenceRecording : undefined,
                observeFileTransfer:
                  dialog === "transfer" ? recording.observeFile : undefined,
                testSuiteWorkspace:
                  dialog === "testSuite" && suiteSessions
                    ? {
                        ...suiteSessions,
                        draft: suiteDraft,
                        onDraftChange: setSuiteDraft,
                        series: suiteSeries,
                        onSeriesChange: setSuiteSeries,
                      }
                    : undefined,
                newViewDefaults: {
                  terminal: terminalSettings ?? defaults.settings.terminal,
                  color: viewColor ?? defaults.settings.customAccent,
                },
                configuration: connectionConfiguration,
                connectionDevice: device,
                configurationKey: configurationKeyFor(deviceId),
                configurationDisabled: !device || disabled,
                returnToActivity: () => showDialog("activity"),
                openConnectionSequence: canConnectionSequence
                  ? () => showDialog("connectionSequence")
                  : undefined,
                connectionSequence:
                  dialog === "connectionSequence"
                    ? {
                        device,
                        canOpen:
                          canConnectionSequence &&
                          !openBlockedByReconnect &&
                          opening === null &&
                          !connectionSession,
                        inspectSession: (target, snapshot) => {
                          const opened =
                            snapshot ??
                            state.sessions.find(
                              (item) =>
                                item.sessionId === target.sessionId &&
                                item.sessionEpoch === target.sessionEpoch,
                            );
                          if (
                            !opened ||
                            target.hostId !== host.connection?.attachment.hostId
                          )
                            return;
                          focusRevision.current++;
                          setFollowing(false);
                          showObservedSession(opened);
                          setDialog(null);
                        },
                      }
                    : undefined,
                templateConnection:
                  dialog === "sessionTemplates"
                    ? {
                        device,
                        eligible: supportsSessionTemplates(
                          device?.fingerprint.transport,
                        ),
                        canOpen:
                          !disabled &&
                          !state.devicesStale &&
                          !openBlockedByReconnect &&
                          opening === null &&
                          !connectionSession &&
                          supportsSessionTemplates(
                            device?.fingerprint.transport,
                          ),
                        opening: opening === deviceId,
                        open: (configuration) =>
                          void open(deviceId, undefined, configuration),
                        exampleTcp:
                          exampleTcp &&
                          !connectionBlockReason(exampleTcp.deviceId) &&
                          !openSessionForDevice(exampleTcp.deviceId)
                            ? {
                                key: JSON.stringify([
                                  transportScope,
                                  exampleTcp.deviceId,
                                  exampleTcp.fingerprint,
                                ]),
                                prepare: (examplePort) => {
                                  setDialog(null);
                                  setTransportPrompt({
                                    scope: transportScope,
                                    device: exampleTcp,
                                    examplePort,
                                  });
                                },
                              }
                            : undefined,
                        resumeModbus: entry === "resumeModbus",
                        close: (key) => {
                          setTemplateReturn({ key, scope: choiceScope });
                          setDialog(null);
                        },
                      }
                    : undefined,
                onConfigurationChange: (value) =>
                  rememberConfiguration(deviceId, value),
                writeWaitMode: waitModeFor(deviceId),
                pendingRepeat: repeatScope
                  ? {
                      operation: pendingRepeats.get(repeatScope),
                      remember: (operation) =>
                        pendingRepeats.set(repeatScope, operation),
                      forget: (id) => {
                        if (pendingRepeats.get(repeatScope)?.operationId === id)
                          pendingRepeats.delete(repeatScope);
                      },
                    }
                  : undefined,
                broadcastReadDenied:
                  dialog === "broadcastSend" && sharedAccessLost,
                broadcastMemory:
                  dialog === "broadcastSend" ? broadcastMemory : undefined,
                draftBytes,
                schedulePermission:
                  scheduling && lanConnection && !lanWrite.allowed
                    ? sharedAccessLost
                      ? "revoked"
                      : lanWrite.denied
                        ? "denied"
                        : "checking"
                    : undefined,
                characterRemap:
                  dialog === "characterRemap"
                    ? {
                        items:
                          receiveRemapOwner || (isReplay && !stream?.error)
                            ? (sourceItems ?? items)
                            : [],
                        receiveEncoding,
                        appliedReceive: receiveRules,
                        onApplyReceive: receiveRemapOwner
                          ? (rules) =>
                              setAppliedReceive({
                                owner: receiveRemapOwner,
                                rules,
                              })
                          : undefined,
                        appliedSend: sendRules,
                        onApplySend:
                          writableViewScope && remapText !== undefined
                            ? (rules) =>
                                setAppliedSend({
                                  owner: writableViewScope,
                                  rules,
                                })
                            : undefined,
                        sendText: remapText,
                      }
                    : undefined,
                onWriteWaitModeChange: (mode) =>
                  rememberWaitMode(deviceId, mode),
                diagnostic:
                  dialog === "diagnostics"
                    ? {
                        initialMode:
                          entry === "inspectLoss" ? "loss" : undefined,
                        onLocateGap: canInspectHex ? inspectHex : undefined,
                        onReviewBinding:
                          !disabled &&
                          !state.devicesStale &&
                          opening === null &&
                          session &&
                          session === reconnectSession &&
                          selectedRebind?.disconnected === session &&
                          selectedRebind.binding.hostId === targetHostId &&
                          selectedRebind.binding.deviceId === session.deviceId
                            ? () => reviewReconnectBinding()
                            : undefined,
                        platform:
                          portPlatform &&
                          (device?.fingerprint.transport === "serial" ||
                            device?.fingerprint.transport === "pty")
                            ? hostPlatforms[portPlatform]
                            : undefined,
                        openTarget: {
                          device,
                          session: connectionSession,
                          retry:
                            !isReplay &&
                            !isCapture &&
                            !disabled &&
                            !state.devicesStale &&
                            !openBlockedByReconnect &&
                            opening === null &&
                            device
                              ? () => void open(deviceId)
                              : undefined,
                        },
                        receiveEncoding,
                        onApplyEncoding:
                          session && !isReplay && !isCapture
                            ? (value) => {
                                changeViewFormat({
                                  receiveMode: "text",
                                  receiveEncoding: value,
                                });
                                setDialog(null);
                              }
                            : undefined,
                      }
                    : undefined,
                onInspectMetrics: () =>
                  void inspectRelated("metrics", beforeReplace),
                startupConnections:
                  dialog === "workspace"
                    ? {
                        busy: disabled || opening !== null,
                        blockedReason: connectionBlockReason,
                        connect: (viewId, id, configuration) => {
                          stopWorkspaceStartupConnection();
                          const controller = new AbortController();
                          startupWait.current = {
                            controller,
                            deviceId: id,
                            waiting: false,
                            scope: startupConnectionScope,
                          };
                          void open(id, undefined, undefined, undefined, {
                            viewId,
                            configuration,
                            scope: startupConnectionScope,
                            signal: controller.signal,
                          });
                        },
                        sessions: new Map(
                          tabs.flatMap(({ id, sessionId, captureRef }) => {
                            if (captureRef || !sessionId) return [];
                            const current = state.sessions.find(
                              (session) =>
                                session.sessionId === sessionId &&
                                session.state === "open" &&
                                openedHere.current.sessions.get(sessionId) ===
                                  session.sessionEpoch,
                            );
                            return current ? [[id, current] as const] : [];
                          }),
                        ),
                      }
                    : undefined,
                onReconnect:
                  !isReplay &&
                  !isCapture &&
                  !disabled &&
                  !state.devicesStale &&
                  opening === null &&
                  session &&
                  !reconnectBlocksOpen(session.reconnect) &&
                  state.devices.some(
                    (entry) => entry.deviceId === session.deviceId,
                  )
                    ? () => void open(session.deviceId)
                    : undefined,
                target: isCapture
                  ? undefined
                  : dialog === "parameters" ||
                      dialog === "controls" ||
                      dialog === "serialBridge"
                    ? connectionTarget
                    : dialog === "sessionTemplates"
                      ? connectionSession?.sessionId === sessionId
                        ? connectionTarget
                        : undefined
                      : target,
                isReplay:
                  isCapture ||
                  (dialog === "parameters" || dialog === "controls"
                    ? !!connectionSession &&
                      replayIds.has(connectionSession.sessionId)
                    : isReplay),
                items,
                sourceItems,
                rawSourceKey,
                framingScanner,
                framingSummary,
                slaveSummary:
                  dialog !== "sessionTemplates" ||
                  (connectionSession?.sessionId === sessionId &&
                    connectionSession?.sessionEpoch === session?.sessionEpoch)
                    ? slaveSummary
                    : undefined,
                chartSelection: currentChartLink?.selection,
                onRevealChartSource: (source, stillCurrent) =>
                  void beforeReplace().then((allowed) => {
                    if (
                      !allowed ||
                      !receiveScope ||
                      activeReceiveScope.current !== receiveScope ||
                      stillCurrent?.() === false
                    )
                      return;
                    setChartLink({ scope: receiveScope, reveal: source });
                    setDialog(null);
                  }),
                openError:
                  dialog === "diagnostics" ? selectedOpenFailure : openError,
                onInspectBytes: canInspectHex ? () => inspectHex() : undefined,
              })}
          </FrameDraftContext>
        )}
      </WorkbenchDialog>
    </section>
  );
}
