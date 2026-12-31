/// <reference lib="dom" />
import { expect, type Page } from "@playwright/test";
import { catalog, clientDefaults, defaults } from "./json-fixtures";
import { desktopStatusFixture } from "./desktop-status.fixture";
import { TX_MAX_BYTES } from "../../packages/contracts/src/generated/types";
import type {
  ActionSpec,
  ActivitySummary,
  VerificationReport,
  BrowserAccessState,
  BrowserTakeoverRequest,
  LanAccessParams,
  LanAccessResult,
  LanRoute,
  QueryResult,
  RecentList,
  RpcRequest,
  SharedSettings,
  WorkspaceDocument,
  ObjectRef,
  SettingsDocumentResult,
  SessionAnnotation,
  SessionInputs,
  QueueStatus,
  SessionMetrics,
  HostMetrics,
  HostError,
  Query,
  Call,
  CaptureRedactionPreviewResult,
  FileMetadata,
  FileReadResult,
  NodeMarketSearchParams,
  NodeMarketSearchResult,
  NodePackageInstallation,
  NodePackageSourceKey,
  NodePackageSummary,
  CaptureTailResult,
  Cursor,
  WorkspaceDocumentResult,
  WorkspaceStartupScript,
  SessionSnapshot,
  ReplayReadResult,
  ReplaySearchPage,
  ExperimentInspection,
  ScriptDebugCommand,
  ScriptDebugIntent,
  ScriptDebugSnapshot,
} from "@serial-workbench/contracts";
import type {
  ClientStateSnapshot,
  ClientWindowState,
  DesktopAttachment,
  DiagnosticsReport,
  HostSettingsEffectsReceipt,
  LocalNodeIntent,
  LocalDocumentIntent,
  LocalBrowserAccess,
  WindowGeometry,
  SelectedFileResource,
  CaptureNameHint,
} from "../../src/lib/generated/bindings";

import { session, operation } from "../../src/features/workbench/test-fixtures";
import { validateActionSpec } from "../../packages/contracts/src/generated/validators.mjs";
import type {
  CaptureStatusResult,
  DeviceDescriptor,
  DerivedSample,
  Operation,
  OperationInput,
} from "@serial-workbench/contracts";

export type FixtureMediaResource = {
  reference: ObjectRef;
  name: string;
  mime: string;
  length: string;
  url: string;
};
export type ObservationFixture = {
  inputs: SessionInputs | "unsupported";
  metrics: SessionMetrics;
  hostMetrics: HostMetrics;
};
// Controlled UI replies, deliberately distinct from real Host or hardware evidence.
export const observations: ObservationFixture = {
  inputs: {
    sessionId: "session",
    sessionEpoch: "1",
    sampledAt: "2026-11-08T12:00:01Z",
    sampledMonoNs: "123456789",
    cts: true,
    dsr: false,
    ri: true,
    cd: false,
  },
  metrics: {
    sessionId: "session",
    sessionEpoch: "1",
    instanceEpoch: "1",
    observedAt: "2026-11-08T12:00:02Z",
    observedMonoNs: "223456789",
    connectionDurationMs: "90001",
    rxBytes: "9007199254741999",
    txAcceptedBytes: "9007199254742000",
    txUnknownBytes: "111",
    rxReadErrors: "7",
    txWriteErrors: "8",
    rxBytesPerSecond: "222",
    txAcceptedBytesPerSecond: "333",
    rateWindowMs: "1000",
    rateResolutionMs: "10",
    frameCountsAvailable: false,
  },
  hostMetrics: {
    hostId: "workbench-gui-host",
    instanceEpoch: "1",
    processId: "42",
    observedAt: "2026-11-08T12:00:02Z",
    rssBytes: "104857600",
    rssPeakBytes: "125829120",
    source: { usedBytes: "13", peakBytes: "20", limitBytes: "40" },
    reader: { usedBytes: "3", peakBytes: "5", limitBytes: "10" },
    captureQueue: { usedBytes: "7", peakBytes: "8", limitBytes: "16" },
  },
};

export type CaptureTailFixture = {
  results: Record<string, CaptureTailResult>;
  deferred?: string[];
  workspaces?: Record<string, WorkspaceDocument>;
};
/** 仅供无头渲染验收：明确的已附着回放和可校验记录，不代表实际 Host/录制文件。 */
export type ReplayLayoutFixture = {
  session: SessionSnapshot;
  page: ReplayReadResult;
  archivePages?: Record<string, ReplayReadResult>;
  searchPages?: ReplaySearchPage[];
  files: Record<
    string,
    { reference: ObjectRef; bytesBase64: string; fingerprint: string }
  >;
};
type FixtureExtensionReply =
  | Extract<
      QueryResult,
      {
        kind:
          | "extension"
          | "workspace_import_preview"
          | "experiment_inspection"
          | "lan_recordings"
          | "node_packages"
          | "node_package_runtime"
          | "node_package_sources";
      }
    >
  | { error: HostError };

export type WorkbenchFixture = {
  savedDiagnostics: string[];
  readonly watchingSession: boolean;
  readonly watchingOperations: boolean;
  exposeSessionScope: () => string;
  publishSession: (snapshot: SessionSnapshot) => number;
  holdOpenSessionClose?: boolean;
  finishSessionClose?: () => void;
  holdRecentList?: boolean;
  resumeRecentList?: (updated: RecentList) => void;
  publishDeviceDirectory: (
    devices: DeviceDescriptor[],
    stale?: boolean,
  ) => number;
  setExtensionQueryReply: (
    actionId: string,
    reply: FixtureExtensionReply,
  ) => void;
  setExperimentRecordingReadable: (readable: boolean, notify: boolean) => void;
  setNodeThemes: (themes: FixtureNodeThemes, failOnce?: boolean) => void;
  offerSessionWindow: (payload: unknown) => number;
  dropTransferFile: (x: number, y: number, generation?: string) => number;
  transferDropClaims: string[];
  holdFile?: () => Promise<SelectedFileResource>;
  releaseFile?: () => void;
  sourceReadCount: number;
  rejectSourceRead?: boolean;
  receiptStarts: string[];
  denyReceiptPage?: boolean;
  setTransferProgress: (
    accepted: string,
    unknown: string,
    state: "running" | "cancel_requested" | "cancelled" | "succeeded",
    read?: string,
  ) => number;
  browserTakeoverDecisions: { takeoverId: string; approve: boolean }[];
  lanCommands: LanAccessParams[];
  sharedDirectory: { devices: DeviceDescriptor[]; stale: boolean };
  lanTakeovers: { target: Query["target"]; actorId: string }[];
  nextLanControlResult?: LanAccessResult;
  lanStatus: () => LanAccessResult;
  setLanStatus: (status?: LanAccessResult) => void;
  changeBrowserAccess: (mode: "readOnly" | "operate" | null) => void;
  browserAccessRevision: () => string;
  removeLanPeer: (hostId: string) => void;
  setLanRecordingAllowed: (allowed: boolean) => void;
  failLanRecording: (reason?: "queue" | "manifest") => void;
  finishLanRecording: () => void;
  captureVerification?: VerificationReport;
  captureSources?: SelectedFileResource[];
  exportJsonlDestination?: SelectedFileResource;
  failLanStatusRead?: boolean;
  failDeviceFileRead?: "operation" | "report";
  setLanCaptureStorage: (
    storage: CaptureStatusResult["summary"]["storage"],
  ) => void;
  terminalActions?: string[];
  clipboardGate?: Promise<void>;
  lanStatusGate?: Promise<void>;
  lanChangeGate?: Promise<void>;
  lanDirectoryGate?: Promise<void>;
  copiedLanInfo: string[];
  emitSharedActivity: (items: unknown[]) => number;
  sharedFileGate?: Promise<void>;
  sharedFileCalls: string[];
  sharedWriteAllowed: boolean;
  sharedTxChecks: number;
  sharedWriteGate?: Promise<void>;
  sharedAttachmentCalls: number;
  sharedRetryGate?: Promise<void>;
  setSharedConnectionAvailable: (available: boolean) => number;
  emitFileProtocolCompletion: (
    id: string,
    actionId: string,
    acceptedAt: string,
  ) => number;
  lanSwitches: { generation: string | null; route: LanRoute | null }[];
  rawSubscriptions: string[];
  emitRaw: (
    items: unknown[],
    sessionId?: string,
    readerId?: string,
    hold?: boolean,
  ) => number;
  releaseRawBatch?: () => void;
  endRaw: (error: HostError, sessionId?: string, readerId?: string) => number;
  unexpectedCommands: string[];
  otherWindowRequests: Record<string, unknown>[];
  recoverMainRequests: Record<string, unknown>[];
  hostQueries: string[];
  pluginIntents: LocalNodeIntent[];
  replaceSourcesExternally: (keys: NodePackageSourceKey[]) => void;
  revokePluginExternally: () => void;
  reinstallPluginExternally: () => void;
  marketReads: NodeMarketSearchParams[];
  marketCancels: string[];
  finishMarketPage?: () => void;
  finishMarketCancellation: () => void;
  holdPluginInstall?: boolean;
  finishPluginInstall?: () => void;
  holdPluginFile?: boolean;
  finishPluginFile?: (picked: boolean) => void;
  pluginInstallFailure: boolean;
  pluginEnableFailure: boolean | "terminal";
  limitPluginReads: boolean;
  beforePluginList?: () => Promise<void>;
  resumePluginList?: () => void;
  queryInputs: Query[];
  controlReadback?: boolean;
  queueSample?: QueueStatus | "busy";
  purgeGate?: Promise<void>;
  releasePurge?: () => void;
  configurationReply?: Promise<void>;
  releaseConfigurationReply?: () => void;
  holdConfigureCheck?: () => Promise<void>;
  releaseConfigureCheck?: () => void;
  configureCheckDelayMs: number;
  configureAllowed: boolean;
  deniedReplayReads: string[];
  broadcastGate?: {
    all: boolean;
    entered: number;
    waiting: Promise<void>;
    release: () => void;
    denied: boolean;
  };
  replayReadCheckGate?: {
    sessionId: string;
    entered: boolean;
    waiting: Promise<void>;
    release: () => void;
  };
  sessionInputSample?: SessionInputs;
  controlOperation?: Operation;
  sessionMetricsSample?: SessionMetrics | "denied";
  sessionMetricsGate?: Promise<void>;
  resumeSessionMetrics?: () => void;
  hostMetricsSample?: HostMetrics;
  deniedRawSessions: string[];
  expireRawThrough?: string;
  rawCursorGate?: Promise<void>;
  releaseRawCursor?: () => void;
  sendHistoryReadable: boolean;
  holdReplayStep?: boolean;
  releaseReplayStep?: () => void;
  holdHistoryRead?: boolean;
  releaseHistoryRead?: () => void;
  manualSendRevision: string;
  manualSendAcceptedBytes?: number;
  manualSendUnknownBytes?: number;
  manualSendState?: "queued" | "running" | "cancelled";
  invocations: Call[];
  openedNodeViews: { id: string; presentation: unknown }[];
  queuedView?: Operation;
  sessionAnnotations: SessionAnnotation[];
  annotationGate?: Promise<void>;
  confirmedScripts: import("../../src/lib/tauri").LocalScriptIntent[];
  credentialSaves: { name: string; hostId: string; bytes: number }[];
  credentialSends: import("../../src/lib/tauri").LocalCredentialIntent[];
  credentialWrites: string[];
  credentialSequences: import("../../src/lib/tauri").LocalCredentialSequenceIntent[];
  credentialSequenceWrites: string[];
  holdCredentialReply?: boolean;
  releaseCredentialReply?: () => void;
  credentialReceipt: "missing" | "available" | "unrelated" | "before";
  sequenceReceipt: "missing" | "available" | "unrelated";
  debugCommands: ScriptDebugCommand[];
  debugStepVariables?: Extract<
    ScriptDebugSnapshot,
    { phase: "paused" }
  >["variables"];
  debugDenied: boolean;
  deviceRefreshGate?: Promise<void>;
  nextDeviceRefresh?: DeviceDescriptor[];
  deviceRefreshError?: HostError;
  releaseDeviceRefresh?: () => void;
  debugAck?: Promise<void>;
  releaseDebugAck?: () => void;
  holdNextDebugRead: boolean;
  debugReadHeld: boolean;
  releaseDebugRead: () => void;
  clientStateReads: number;
  sentBytes: string[];
  pasteOutcome?: {
    state: "cancelled" | "unknown";
    accepted: string;
    unknown: string;
  };
  textExportGate?: Promise<void>;
  releaseTextExport?: () => void;
  savedTextExports: { name: string; content: string }[];
  sampleProjectExports: ("peer" | "arduinoSketch")[];
  holdNextSampleProjectExport: boolean;
  cancelSampleProjectExport?: () => void;
  holdNextProtocolTarget: boolean;
  releaseProtocolTarget?: () => void;
  chartArtifactSaves: { generation: string; operationId: string }[];
  chartArtifactSaveResult: boolean;
  openedExternalLinks: string[];
  connectCalls: string[];
  connectGate?: Promise<void>;
  clearConnectFailure: () => void;
  reopenResponses?: (HostError | "open")[];
  reopenGate?: Promise<void>;
  releaseReopen?: () => void;
  connectRequests: { deviceId: string; params: unknown }[];
  maximized: boolean;
  fullscreenChanges: boolean[];
  maximizeCalls: number;
  windowWorkNames: string[];
  requestLifecycle: (
    id: number,
    action: "close" | "quit" | "restart",
    windows?: string[],
  ) => void;
  lifecycleReplies: { id: number; approved: boolean }[];
  mediaQueue: FixtureMediaResource[];
  mediaResources: Record<string, FixtureMediaResource>;
  selectedMedia: ObjectRef[];
  resolvedMedia: ObjectRef[];
  releasedMedia: string[];
  settingsWrites: SharedSettings[];
  holdSettingsSave?: boolean;
  resumeSettingsSave?: () => void;
  nextMediaId: number;
  attachmentCalls: number;
  clientStateWrites: ClientWindowState[];
  holdNextClientSave?: boolean;
  clientStateMaxBytes?: number;
  releaseClientSave?: () => void;
  workspaceWrites: WorkspaceDocument[];
  importWorkspace: (
    document: WorkspaceDocumentResult,
    scripts: WorkspaceStartupScript[],
  ) => void;
  filePickerCalls: {
    role: string;
    generation: string;
    captureNameHint: CaptureNameHint | null;
  }[];
  backgroundRuleAlerts: string[];
  activateRuleAlert: () => void;
  ruleWindowFocus: number;
  restoreRuleFocus?: () => Promise<void>;
  releaseRuleFocus?: () => void;
  backgroundRuleAlertResult: import("../../src/lib/tauri").BackgroundAlertResult;
  autostartReads: number;
  autostartWrites: boolean[];
  readAutostart?: () => Promise<boolean>;
  writeAutostart?: (value: boolean) => Promise<boolean>;
  releaseAutostart?: () => void;
  windowSizeRequests: [number, number][];
  writeWindowGeometry?: (requested: WindowGeometry) => Promise<WindowGeometry>;
  releaseWindowGeometry?: () => void;
  readWindowGeometry?: (geometry: WindowGeometry) => Promise<WindowGeometry>;
  holdBackgroundRuleAlert: boolean;
  releaseBackgroundRuleAlert: () => void;
  automationCursorPosition: string;
  monitorSamples?: DerivedSample[];
  suiteConfigurationRevision?: string;
  calendarSessionRevision?: string;
  automationProtocolLease?: "active" | "revoking";
  automationCursorScope?: string;
  automationObserveFailures: number;
  automationReadFailures: number;
  holdAutomationRead?: boolean;
  releaseAutomationRead?: () => void;
  denyAutomationObservation?: boolean;
  finishAutomationCancellation: () => void;
  automationRuleReplyHeld: "preflight" | "admission" | "cancelCheck" | null;
  publishScript: (nextId?: string) => number;
  emitRuleOperation: (markMatched?: boolean) => number;
  emitRulePeer: () => number;
  emitCalendarPeer: () => number;
  denyAutomationCheck?: boolean;
  automationCheckHeld: boolean;
  releaseAutomationCheck: () => void;
  releaseAutomationRuleReply: () => void;
  finishRuleNotification: () => void;
  finishMatchedSuiteCase: () => void;
  automationCancelReplyHeld: boolean;
  releaseAutomationCancelReply: () => void;
  releaseDefinitionRead: () => void;
  denyNextFraming?: boolean;
  holdNextFraming: () => void;
  setFramingResult: (
    page: FileReadResult,
    ...following: FileReadResult[]
  ) => void;
  setPasteAvailable(available: boolean): void;
  setFramingAvailable(available: boolean): void;
  lastFramingOperation: () => Operation | undefined;
  emitPeerOperations: (
    operations: Operation[],
    page?: FileReadResult,
  ) => number;
  settleFramingCancellation: () => void;
  captureTailRequests: { transport: "raw" | "control"; query: Query }[];
  captureTailResponses: string[];
  captureTailResults: Record<string, CaptureTailResult>;
  capturePermissionChecks: {
    id: string;
    decision: "allow" | "deny" | "unknown";
  }[];
  holdCaptureTail: (id: string) => void;
  releaseCaptureTail: (id: string) => void;
  setCapturePermission: (value: "allow" | "deny" | "unknown") => void;
  releaseHost: () => void;
  releaseDrafts: () => void;
  failRefresh: () => void;
  failHost: () => number;
};
type FixtureNodeThemes = Extract<
  QueryResult,
  { kind: "node_themes" }
>["value"]["themes"];
type DefinitionFileFixture = {
  selected: SelectedFileResource;
  metadata?: FileMetadata;
  page?: FileReadResult;
  holdRead?: boolean;
};
declare global {
  interface Window {
    workbenchFixture: WorkbenchFixture;
    confirmedFrameCodec?: (
      intent: import("../../src/lib/tauri").LocalScriptIntent,
    ) => Promise<unknown>;
    sessionWindowCommand: (
      command: string,
      args: Record<string, unknown>,
    ) => Promise<void>;
  }
}
const fixtureSession = session();
export const fixtureDevice: DeviceDescriptor = {
  deviceId: "device",
  hostId: "workbench-gui-host",
  systemName: "Virtual serial",
  fingerprint: { transport: "virtual", evidence: "unreliable" },
  capabilities: fixtureSession.capabilities,
};
const catalogItems = catalog.actions.map((item: unknown) => {
  if (!validateActionSpec(item)) throw new Error("Invalid Rust action fixture");
  return item;
});
const fixtureOperation: Operation = {
  ...operation("ui-send"),
  requestId: "00000000-0000-0000-0000-000000000001",
  actorId: "workbench-gui-actor",
  executionHostId: "workbench-gui-host",
  actionId: "session.tx",
  target: {
    hostId: "workbench-gui-host",
    kind: "session",
    id: "session",
    sessionId: "session",
    sessionEpoch: "1",
  },
  result: {
    kind: "tx",
    value: {
      operationId: "ui-send",
      sessionId: "session",
      sessionEpoch: "1",
      outcome: "accepted",
      bytesBase64: "U1RBVFVTPw==",
      byteStart: "0",
      byteEnd: "7",
      acceptedRanges: [{ start: "0", end: "7" }],
      unknownRanges: [],
      peerAcknowledged: false,
    },
  },
};
// 点击后界面会先进入等待状态。确认对应任务的请求已送达，再让夹具发出终态。
export async function waitForAutomationCancellation(
  page: Page,
  operationId: string,
) {
  await expect
    .poll(() =>
      page.evaluate(
        (id) =>
          window.workbenchFixture.invocations.some(
            (call) =>
              call.actionId === "operation.cancel" && call.target.id === id,
          ),
        operationId,
      ),
    )
    .toBe(true);
}

export async function holdSessionClose(page: Page) {
  const pending = () =>
    page.evaluate(() => !!window.workbenchFixture.finishSessionClose);
  await page.evaluate(() => {
    window.workbenchFixture.holdOpenSessionClose = true;
  });
  await page
    .getByRole("button", { name: "Close session", exact: true })
    .click();
  await expect.poll(pending).toBe(true);
  return async () => {
    await page.evaluate(() => window.workbenchFixture.finishSessionClose!());
    await expect.poll(pending).toBe(false);
  };
}

export async function holdNextFile(page: Page, file: SelectedFileResource) {
  await page.evaluate((selected) => {
    const fixture = window.workbenchFixture;
    fixture.holdFile = () =>
      new Promise((resolve) => {
        delete fixture.holdFile;
        fixture.releaseFile = () => {
          delete fixture.releaseFile;
          resolve(selected);
        };
      });
  }, file);
  return {
    started: () =>
      expect
        .poll(() => page.evaluate(() => !!window.workbenchFixture.releaseFile))
        .toBe(true),
    release: () => page.evaluate(() => window.workbenchFixture.releaseFile?.()),
  };
}

export async function publishSessionChange(
  page: Page,
  revision: number,
  change: Partial<SessionSnapshot> = {},
  inputs?: SessionInputs,
) {
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.watchingSession))
    .toBe(true);
  expect(
    await page.evaluate(
      ({ value, inputs }) => {
        if (inputs) window.workbenchFixture.sessionInputSample = inputs;
        return window.workbenchFixture.publishSession(
          JSON.parse(value) as SessionSnapshot,
        );
      },
      {
        value: JSON.stringify({
          ...session(),
          revision: String(revision),
          ...change,
        }),
        inputs,
      },
    ),
  ).toBe(1);
}

export async function delayClipboardWrite(page: Page) {
  const gate = await page.evaluateHandle(() => {
    let finish!: (fail: boolean) => void;
    window.workbenchFixture.clipboardGate = new Promise<void>(
      (resolve, reject) => {
        finish = (fail) =>
          fail ? reject({ code: "CLIPBOARD_WRITE_FAILED" }) : resolve();
      },
    );
    return { finish };
  });
  return (fail = false) =>
    gate.evaluate((pending, failed) => pending.finish(failed), fail);
}

export async function seedWorkbenchFixture(
  page: Page,
  {
    sidebarCollapsed = false,
    shortcutOverrides,
    backgroundIntensity = 90,
    motion = "reduced",
    currentPage = "workbench",
    language = "en",
    theme = "light",
    sharedSettings = {},
    maximized = false,
    trayAvailable = true,
    autostartSupported = true,
    observations,
    readOnly = false,
    captureTarget,
    captureSource,
    captureRedactionPreview,
    certificateSource,
    transferSource,
    transferSourceContent,
    batchSources,
    batchDirectory,
    fileMetadata,
    hostStart = "ready",
    hostIdentity,
    hostFailure,
    draftAccess = "ready",
    drafts = {},
    workspace,
    captureTails,
    replay,
    replayPeer,
    connectFailure,
    localHostPlatform,
    openedConfiguration,
    openedCapabilities,
    connectionDefaults,
    recentConnections,
    device,
    secondDevice,
    watchDeviceDirectory = false,
    existingSessionEpoch,
    watchSessionChanges = existingSessionEpoch !== undefined,
    watchOperations = false,
    cancelPublished = false,
    plugin,
    pendingTakeover,
    activities,
    lanOwner,
    nodeThemes = [],
    framing,
    definitionFiles,
    peerReceipt,
    sendHistory = false,
    manualSendReceipts = false,
    loseFirstCredentialReply = false,
    credentialOutcomeUnknown = false,
    automation,
    diagnosticLogs,
    experiment,
    experimentExport,
    extraActions = [],
    extensionQueryResults = {},
    deviceFilesReports = {},
  }: {
    sidebarCollapsed?: boolean;
    shortcutOverrides?: ClientWindowState["preferences"]["shortcutOverrides"];
    backgroundIntensity?: number;
    diagnosticLogs?: string;
    experiment?: ExperimentInspection;
    experimentExport?: ExperimentInspection["experiment"];
    motion?: "full" | "reduced";
    currentPage?: "workbench" | "settings";
    language?: "en" | "zh";
    theme?: "light" | "dark";
    sharedSettings?: Partial<SharedSettings>;
    maximized?: boolean;
    trayAvailable?: boolean;
    autostartSupported?: boolean;
    observations?: ObservationFixture;
    peerReceipt?: { operation: Operation; input: OperationInput };
    sendHistory?: boolean;
    manualSendReceipts?: boolean;
    loseFirstCredentialReply?: boolean;
    credentialOutcomeUnknown?: boolean;
    readOnly?: boolean;
    captureTarget?: SelectedFileResource;
    captureSource?: SelectedFileResource;
    captureRedactionPreview?: CaptureRedactionPreviewResult;
    certificateSource?: SelectedFileResource;
    transferSource?: SelectedFileResource;
    transferSourceContent?: Pick<FileReadResult, "bytesBase64" | "fingerprint">;
    batchSources?: SelectedFileResource[];
    batchDirectory?: SelectedFileResource;
    fileMetadata?: FileMetadata;
    hostStart?: "ready" | "failed" | "pending";
    hostIdentity?: Pick<
      DesktopAttachment["attachment"],
      "hostId" | "instanceEpoch"
    >;
    hostFailure?: HostError;
    draftAccess?: "ready" | "failed" | "pending";
    drafts?: Record<string, string>;
    workspace?: WorkspaceDocument;
    captureTails?: CaptureTailFixture;
    replay?: ReplayLayoutFixture;
    replayPeer?: ReplayLayoutFixture;
    connectFailure?: HostError;
    localHostPlatform?: DesktopAttachment["localHostPlatform"];
    openedConfiguration?: SessionSnapshot["configuration"];
    openedCapabilities?: SessionSnapshot["capabilities"];
    connectionDefaults?: ClientWindowState["connectionDefaults"];
    recentConnections?: RecentList;
    device?: DeviceDescriptor;
    secondDevice?: DeviceDescriptor;
    watchDeviceDirectory?: boolean;
    existingSessionEpoch?: string;
    watchSessionChanges?: boolean;
    watchOperations?: boolean;
    cancelPublished?: boolean;
    pendingTakeover?: BrowserTakeoverRequest;
    activities?: ActivitySummary[];
    lanOwner?: { hostId: string; address: string; observedMonoNs?: string };
    nodeThemes?: FixtureNodeThemes;
    framing?: {
      action: ActionSpec;
      additionalActions?: ActionSpec[];
      page: FileReadResult;
      dependencies?: Operation["dependencies"];
    };
    definitionFiles?: DefinitionFileFixture[];
    automation?: {
      action: ActionSpec;
      state: "ready" | "held" | "denied";
      delayRuleReply?: "preflight" | "admission" | "cancelCheck";
      delayFirstCancellationReply?: boolean;
      calendarInitiallyQueued?: boolean;
      firstScriptCompletes?: boolean;
      delayAutomationCheck?: number;
      shortLoopbackRound?: number;
      bitErrorRound?: number;
      sequenceRetry?: boolean;
      sequenceWriteUnconfirmed?: boolean;
      connectionReport?: { steps: unknown[]; [key: string]: unknown };
      sequenceSuiteOutcomes?: ("passed" | "failed" | "written")[];
    };
    extraActions?: ActionSpec[];
    extensionQueryResults?: Record<string, FixtureExtensionReply>;
    deviceFilesReports?: Record<
      string,
      Pick<FileReadResult, "bytesBase64" | "totalBytes" | "fingerprint">
    >;
    plugin?: {
      archive: SelectedFileResource;
      installation: NodePackageInstallation;
      source?: NodePackageSourceKey;
      initiallyInstalled?: boolean;
      replacement?: NodePackageInstallation;
      queueView?: boolean;
      uninstallBusy?: "busy" | "loaded";
      sessionAction?: string;
      additionalInstalled?: NodePackageSummary[];
      market?: {
        first: NodeMarketSearchResult;
        next: NodeMarketSearchResult;
        searchFailure?: { onRead: number; error: HostError };
        holdNextPage?: boolean;
        holdInstall?: boolean;
      };
    };
  },
) {
  const desktopStatus = {
    ...desktopStatusFixture(),
    trayAvailable,
    autostartSupported,
    runInBackground: sharedSettings.runInBackground ?? false,
  };
  const viewport = page.viewportSize();
  const geometry: WindowGeometry = {
    width: viewport?.width ?? 1120,
    height: viewport?.height ?? 740,
    minWidth: 880,
    minHeight: 600,
    maxWidth: 1920,
    maxHeight: 1040,
    defaultWidth: 1120,
    defaultHeight: 740,
  };
  const attachment: DesktopAttachment = {
    localHostPlatform,
    generation: "1",
    attachment: {
      hostId: hostIdentity?.hostId ?? "workbench-gui-host",
      instanceEpoch: hostIdentity?.instanceEpoch ?? "1",
      protocolVersion: "1.0",
      catalogVersion: "1",
      actorId: "workbench-gui-actor",
      clientId: "workbench-gui-client",
      requestContext: "fixture-context",
      requestContextAcceptUntil: "2099-01-01T00:00:00Z",
      limits: {
        maxRequestBytes: "1048576",
        maxPageItems: "100",
        maxBatchBytes: "1048576",
        maxReaderQueueBytes: "1048576",
        resultRetentionMs: "60000",
        maxLeaseTtlMs: "60000",
      },
    },
  };
  const hostId = attachment.attachment.hostId;
  const settingsScope = {
    scopeId: "settings.shared",
    target: { hostId, kind: "settings", id: "shared" },
  };
  const workspaceScope = {
    scopeId: "workspace.default",
    target: { hostId, kind: "workspace", id: "default" },
  };
  const replayCatalog = catalogItems.filter(
    (item) => item.actionId !== "replay.search" || replay?.searchPages,
  );
  const workbenchCatalog = replayCatalog.map((item) => {
    const properties = item.inputSchema.properties;
    if (
      (item.actionId !== "replay.read" && item.actionId !== "replay.control") ||
      !properties ||
      typeof properties !== "object" ||
      Array.isArray(properties)
    )
      return item;
    const fields = { ...properties };
    if (!replay?.page.playback) {
      delete fields.singleStep;
      delete fields.reportPlayback;
      delete fields.inspectPlayback;
      delete fields.playback;
    }
    if (!replay?.archivePages) delete fields.archive;
    return {
      ...item,
      inputSchema: { ...item.inputSchema, properties: fields },
    };
  });
  const replayScope = replay
    ? {
        scopeId: "session.replay-layout",
        target: {
          hostId: lanOwner?.hostId ?? hostId,
          kind: "session",
          id: replay.session.sessionId,
          sessionId: replay.session.sessionId,
          sessionEpoch: replay.session.sessionEpoch,
        },
      }
    : null;
  const replayOperation: Operation | null = replay
    ? {
        ...fixtureOperation,
        operationId: "fixture-attached-replay",
        rootOperationId: "fixture-attached-replay",
        actionId: "replay.open",
        target: { hostId, kind: "capture", id: "explicit-replay-layout" },
        revealTarget: {
          pageId: "workbench",
          sessionId: replay.session.sessionId,
          panelId: "replay",
        },
        result: {
          kind: "opened",
          value: {
            sessionId: replay.session.sessionId,
            sessionEpoch: replay.session.sessionEpoch,
            revision: replay.session.revision,
            reused: false,
          },
        },
      }
    : null;
  const replaySummary =
    replayOperation && !lanOwner
      ? {
          operationId: replayOperation.operationId,
          executionHostId: replayOperation.executionHostId,
          actorId: replayOperation.actorId,
          actionId: replayOperation.actionId,
          target: replayOperation.target,
          executionMode: replayOperation.executionMode,
          state: replayOperation.state,
          revision: replayOperation.revision,
          revealTarget: replayOperation.revealTarget,
          acceptedAt: replayOperation.acceptedAt,
        }
      : null;
  const peerScope = replayPeer
    ? {
        scopeId: "session.replay-layout-peer",
        target: {
          hostId,
          kind: "session",
          id: replayPeer.session.sessionId,
          sessionId: replayPeer.session.sessionId,
          sessionEpoch: replayPeer.session.sessionEpoch,
        },
      }
    : null;
  const peerOperation: Operation | null =
    replayPeer && replayOperation
      ? {
          ...replayOperation,
          operationId: "fixture-attached-replay-peer",
          rootOperationId: "fixture-attached-replay-peer",
          target: {
            hostId,
            kind: "capture",
            id: "explicit-replay-layout-peer",
          },
          revealTarget: {
            pageId: "workbench",
            sessionId: replayPeer.session.sessionId,
            panelId: "replay",
          },
          result: {
            kind: "opened",
            value: {
              sessionId: replayPeer.session.sessionId,
              sessionEpoch: replayPeer.session.sessionEpoch,
              revision: replayPeer.session.revision,
              reused: false,
            },
          },
        }
      : null;
  const peerSummary =
    peerOperation && replaySummary
      ? {
          ...replaySummary,
          operationId: peerOperation.operationId,
          target: peerOperation.target,
          revealTarget: peerOperation.revealTarget,
        }
      : null;
  const settingsDocument: SettingsDocumentResult = {
    scope: settingsScope,
    document: {
      revision: "1",
      value: {
        ...(defaults.settings as SharedSettings),
        language,
        theme,
        background: { kind: "bundled" as const, id: "bundled:001" },
        backgroundIntensity,
        motion,
        ...sharedSettings,
      },
    },
  };
  const workspaceDocument = {
    scope: workspaceScope,
    document: {
      revision: "1",
      value: workspace ?? (defaults.workspace as WorkspaceDocument),
    },
  };
  const queryResults = {
    "state.scopes": {
      kind: "scopes",
      value: {
        scopes: [
          settingsScope,
          workspaceScope,
          ...(watchDeviceDirectory
            ? [
                {
                  scopeId: "host.devices",
                  target: { hostId, kind: "host", id: hostId },
                },
              ]
            : []),
          ...(pendingTakeover || activities
            ? [
                {
                  scopeId: "host.activity",
                  target: { hostId, kind: "host", id: hostId },
                },
              ]
            : []),
          ...(replayScope ||
          peerReceipt ||
          watchOperations ||
          sendHistory ||
          transferSource ||
          plugin ||
          (automation?.connectionReport && automation.state === "held")
            ? [
                {
                  scopeId: "host.operations",
                  target: { hostId, kind: "host", id: hostId },
                },
              ]
            : []),
          ...(replayScope && !lanOwner ? [replayScope] : []),
          ...(peerScope ? [peerScope] : []),
        ],
      },
    },
    "catalog.list": {
      kind: "catalog",
      value: {
        catalogVersion: "1",
        items: [
          ...workbenchCatalog,
          ...(framing ? [framing.action] : []),
          ...(framing?.additionalActions ?? []),
          ...(automation ? [automation.action] : []),
          ...extraActions,
        ],
      },
    },
    "device.list": {
      kind: "devices",
      value: {
        devices: [
          device ?? fixtureDevice,
          ...(secondDevice ? [secondDevice] : []),
        ],
        stale: false as boolean,
      },
    },
    "recent.list": {
      kind: "recent",
      value: recentConnections ?? {
        revision: "1",
        entries: [
          {
            deviceId: fixtureDevice.deviceId,
            fingerprint: fixtureDevice.fingerprint,
            configuration: fixtureSession.configuration,
            openedAt: "2026-11-10T06:15:00Z",
          },
        ],
      },
    },
    "settings.read": { kind: "settings", value: settingsDocument },
    "workspace.read": { kind: "workspace", value: workspaceDocument },
    ...(experiment
      ? {
          "workspace.experiment.export": {
            kind: "experiment_package",
            value: experimentExport ?? experiment.experiment,
          },
          "workspace.experiment.inspect": {
            kind: "experiment_inspection",
            value: experiment,
          },
        }
      : {}),
    "node.packages.list": {
      kind: "node_packages",
      value: {
        revision: experiment ? "1" : "0",
        packages:
          experiment?.experiment.parsers.map((item) => ({
            id: item.id,
            version: item.version,
            archiveSha256: item.archiveSha256,
            enabled: true,
            sourceVerified: true,
            executionApproved: true,
          })) ?? [],
      },
    },
  } satisfies Record<string, QueryResult>;
  const clientState = {
    formatVersion: "0.1",
    revision: "1",
    state: {
      ...(clientDefaults as ClientWindowState),
      currentPage,
      drafts,
      ...(connectionDefaults ? { connectionDefaults } : {}),
      preferences: {
        ...(clientDefaults as ClientWindowState).preferences,
        sidebarCollapsed,
        ...(shortcutOverrides ? { shortcutOverrides } : {}),
      },
    },
  } satisfies ClientStateSnapshot;
  const effects: HostSettingsEffectsReceipt = {
    hostId,
    instanceEpoch: attachment.attachment.instanceEpoch,
    revision: settingsDocument.document.revision,
    effects: { trayLanguage: true, networkMode: true, runInBackground: true },
  };
  // Exercise the production browser UI with controlled IPC, not native behavior.
  const fixturePayload = {
    hostAttachment: attachment,
    hostQueryResults: queryResults,
    extensionQueryResults,
    settingsState: settingsDocument,
    workspaceState: workspaceDocument,
    initialClientState: clientState,
    settingsEffects: effects,
    appVersion: "0.1.0",
    desktop: desktopStatus,
    initialMaximized: maximized,
    windowGeometry: geometry,
    existingSessionEpoch,
    watchSessionChanges,
    watchOperations,
    cancelPublished,
    openedSession: {
      ...fixtureSession,
      sessionEpoch: existingSessionEpoch ?? fixtureSession.sessionEpoch,
      deviceId: device?.deviceId ?? fixtureSession.deviceId,
      readOnly,
      configuration: openedConfiguration ?? fixtureSession.configuration,
      capabilities: openedCapabilities ?? fixtureSession.capabilities,
    },
    secondSession: secondDevice
      ? {
          ...fixtureSession,
          sessionId: "second-session",
          deviceId: secondDevice.deviceId,
        }
      : undefined,
    observationProfile: observations ?? null,
    captureTarget: captureTarget ?? null,
    captureSource,
    captureRedactionPreview,
    certificateSource,
    transferSource,
    transferSourceContent,
    batchSources,
    batchDirectory,
    fileMetadata: fileMetadata ?? null,
    peerReceipt,
    sentOperation: fixtureOperation,
    sendHistory,
    manualSendReceipts,
    loseFirstCredentialReply,
    credentialOutcomeUnknown,
    txMaxBytes: TX_MAX_BYTES,
    hostStart,
    hostFailure,
    draftAccess,
    captureProfile: captureTails ?? null,
    replayProfile: replay ?? null,
    replayScope,
    replayOperation,
    replaySummary,
    replayPeer,
    peerScope,
    peerOperation,
    peerSummary,
    connectFailure: connectFailure ?? null,
    plugin,
    pendingTakeover,
    activities,
    lanOwner,
    nodeThemes,
    framing,
    definitionFiles,
    automation,
    diagnosticLogs,
    deviceFilesReports,
  };
  await page.addInitScript((raw: string) => {
    const {
      hostAttachment,
      hostQueryResults,
      extensionQueryResults,
      settingsState,
      workspaceState,
      initialClientState,
      settingsEffects,
      appVersion,
      desktop,
      initialMaximized,
      windowGeometry,
      existingSessionEpoch,
      watchSessionChanges,
      watchOperations,
      cancelPublished,
      openedSession,
      secondSession,
      observationProfile,
      captureTarget,
      captureSource,
      captureRedactionPreview,
      certificateSource,
      transferSource,
      transferSourceContent,
      batchSources,
      batchDirectory,
      fileMetadata,
      peerReceipt,
      sentOperation,
      sendHistory,
      manualSendReceipts,
      loseFirstCredentialReply,
      credentialOutcomeUnknown,
      txMaxBytes,
      hostStart,
      hostFailure,
      draftAccess,
      captureProfile,
      replayProfile,
      replayScope,
      replayOperation,
      replaySummary,
      replayPeer,
      peerScope,
      peerOperation,
      peerSummary,
      connectFailure,
      plugin,
      pendingTakeover,
      activities,
      lanOwner,
      nodeThemes,
      framing,
      definitionFiles,
      automation,
      diagnosticLogs,
      deviceFilesReports,
    } = JSON.parse(raw) as typeof fixturePayload;
    let automationOperation: Operation | undefined;
    let rulePeer: Operation | undefined;
    let connectionOpen: Operation | undefined;
    let manualTxEnd = 0;
    const sharedWrites = new Map<string, Operation>();
    const sharedHistoryReadable = () =>
      fixture.sendHistoryReadable &&
      !fixture.deniedRawSessions.includes("shared-session");
    async function waitForHistoryRead() {
      if (!fixture.holdHistoryRead) return;
      fixture.holdHistoryRead = false;
      await new Promise<void>((resolve) => {
        fixture.releaseHistoryRead = resolve;
      });
      fixture.releaseHistoryRead = undefined;
    }
    let deferredManualSend: Operation | undefined;
    function manualSendSnapshot(operation: Operation): Operation {
      const state = fixture.manualSendState;
      if (state === "cancelled") return { ...operation, state };
      return state
        ? {
            ...operation,
            state,
            revision: state === "queued" ? "1" : "2",
            result: undefined,
          }
        : operation;
    }
    const directReceipts = new Map<string, Operation>();
    const credentialRanges = new Map<string, { start: string; end: string }>();
    let scriptDebugSnapshot: ScriptDebugSnapshot | undefined;
    let releaseDebugRead: (() => void) | undefined;
    let operationPosition = 0;
    let transferOperation: Operation | undefined;
    let transferCall: Call | undefined;
    let droppedSource: SelectedFileResource | undefined;
    let sourceRead = "0";
    const deviceFileResults = new Map<
      string,
      { operation: Operation; file: FileReadResult }
    >();
    let delayedCancellationReply = automation?.delayFirstCancellationReply;
    let releaseCancellationReply: (() => void) | undefined;
    let delayedRuleReply = automation?.delayRuleReply;
    let releaseRuleReply: (() => void) | undefined;
    let releaseBackgroundAlert: (() => void) | undefined;
    async function holdRuleReply(
      phase: "preflight" | "admission" | "cancelCheck",
    ) {
      if (delayedRuleReply !== phase) return;
      delayedRuleReply = undefined;
      fixture.automationRuleReplyHeld = phase;
      await new Promise<void>((resolve) => {
        releaseRuleReply = resolve;
      });
      releaseRuleReply = undefined;
      fixture.automationRuleReplyHeld = null;
    }
    let ruleRuns = 0;
    const sqliteWatch = "swb.market.rule-sqlite.watch";
    let loopbackRuns = 0;
    let calendarRuns = 0;
    let automationChecks = 0;
    let releaseAutomationCheck: (() => void) | undefined;
    let suiteCase = 0;
    let automationFile = "";
    let framingOperation: Operation | undefined;
    let holdFraming = false;
    let nextFramingResult = framing?.page;
    let followingFramingResults: FileReadResult[] = [];
    const framingResults = new Map<string, FileReadResult>();
    let chosenDefinition: DefinitionFileFixture | undefined;
    let releaseDefinitionRead: (() => void) | undefined;
    let replayPlayback = replayProfile?.page.playback;
    let replayReadIndex = 0;
    let replayReaderGeneration = replayProfile?.page.readerGeneration ?? "1";
    let replaySearchId: string | undefined;
    const replayControls = new Map<string, Operation>();
    const replayOrdinal = (record: ReplayReadResult["records"][number]) =>
      record.kind === "inline"
        ? record.record.recordOrdinal
        : record.recordOrdinal;
    const replayPosition = (records: ReplayReadResult["records"] = []) => {
      if (!replayProfile) throw new Error("Missing explicit replay profile");
      const next = replayProfile.page.records[replayReadIndex];
      return {
        records,
        readerGeneration: replayReaderGeneration,
        nextRecord: next ? replayOrdinal(next) : replayProfile.page.nextRecord,
        atEnd: next === undefined,
      };
    };
    const playbackPage = (
      records: ReplayReadResult["records"] = [],
    ): ReplayReadResult => {
      if (!replayPlayback) throw new Error("Missing explicit replay playback");
      return {
        ...replayPosition(records),
        playback: {
          ...replayPlayback,
          breakpointHit: replayPlayback.paused && replayPlayback.breakpointHit,
        },
      };
    };
    const validReplayTarget = (target: Query["target"]) =>
      target.kind === "session" &&
      target.hostId === replayScope?.target.hostId &&
      target.id === replayScope?.target.id &&
      target.sessionId === replayScope?.target.sessionId &&
      target.sessionEpoch === replayScope?.target.sessionEpoch;
    let remoteAttachment: DesktopAttachment | undefined;
    let remoteGeneration = 1;
    let remoteReachable = true;
    let lanReplayOperation: Operation | undefined;
    const replayRequestGeneration = () =>
      lanOwner ? remoteAttachment?.generation : hostAttachment.generation;
    function lanReplayQuery(query: Query) {
      return (
        replayProfile &&
        ((query.actionId === "operation.get" &&
          typeof query.params.operationId === "string" &&
          (query.params.operationId === lanReplayOperation?.operationId ||
            replayControls.has(query.params.operationId))) ||
          (validReplayTarget(query.target) &&
            [
              "session.get",
              "replay.read",
              "replay.search",
              "action.check",
            ].includes(query.actionId)))
      );
    }
    const sharedDevice = {
      ...hostQueryResults["device.list"].value.devices[0]!,
      deviceId: "shared-serial",
      hostId: lanOwner?.hostId ?? "",
      systemName: "Shared UART",
    };
    const sharedSession = {
      ...openedSession,
      sessionId: "shared-session",
      deviceId: sharedDevice.deviceId,
    };
    const sharedScope = {
      scopeId: "session.shared-session",
      target: {
        hostId: sharedDevice.hostId,
        kind: "session",
        id: sharedSession.sessionId,
        sessionId: sharedSession.sessionId,
        sessionEpoch: sharedSession.sessionEpoch,
      },
    };
    let lanRecordingAllowed = false;
    let lanRecordingOperation: Operation | undefined;
    let lanStopRequested = false;
    let lanCaptureStorage: CaptureStatusResult["summary"]["storage"];
    function lanRecordingStatus(complete: boolean): CaptureStatusResult {
      const failed = lanRecordingOperation?.state === "failed";
      const written =
        failed && !lanRecordingOperation?.error?.details ? "6" : "3";
      return {
        captureRef: {
          hostId: sharedDevice.hostId,
          kind: "capture",
          id: "owner-recording",
          ...(complete ? { revision: "1" } : {}),
        },
        ownerOperationId: lanRecordingOperation?.operationId,
        summary: {
          captureId: "owner-recording",
          state: complete ? "complete" : failed ? "failed" : "recording",
          containerComplete: complete,
          sourceContinuous: true,
          ...(!complete && lanCaptureStorage
            ? { storage: lanCaptureStorage }
            : {}),
          watermarks: {
            written,
            flushed: written,
            synced: "3",
            verified: complete ? "3" : "0",
          },
        },
      };
    }
    const sharedActivityScope = {
      ...sharedScope,
      scopeId: "session-activity:shared-session",
    };
    let sharedActivityRevision = 0n;
    let sharedActivity: { items: unknown[] } = { items: [] };
    function summarizePlugin({
      manifest,
      archiveSha256,
      enabled,
      executionTrust,
      verifiedSource,
    }: NodePackageInstallation): NodePackageSummary {
      return {
        id: manifest.id,
        displayName: manifest.displayName,
        version: manifest.version,
        archiveSha256,
        enabled,
        executionApproved: Boolean(executionTrust),
        sourceVerified: Boolean(verifiedSource),
      };
    }
    let pluginRevision = plugin?.initiallyInstalled ? 1 : 0;
    let sourceRevision = 1;
    let pluginSources = plugin?.source ? [plugin.source] : [];
    let activePluginReads = 0;
    let marketOperation: Operation | undefined;
    let failedPluginOperation: Operation | undefined;
    let pluginSummary = plugin?.initiallyInstalled
      ? summarizePlugin(plugin.installation)
      : undefined;
    const retained = JSON.parse(
      sessionStorage.getItem("workbench-native-fixture") ?? "null",
    ) as {
      client: ClientStateSnapshot;
      settings: SettingsDocumentResult;
      resources: Record<string, FixtureMediaResource>;
      workspace?: WorkspaceDocumentResult;
      workspaces?: WorkspaceDocumentResult[];
      startupScripts?: WorkspaceStartupScript[];
    } | null;
    let clientSnapshot: ClientStateSnapshot =
      retained?.client ?? initialClientState;
    let currentSettings: SettingsDocumentResult =
      retained?.settings ?? settingsState;
    let currentWorkspace: WorkspaceDocumentResult =
      retained?.workspace ?? workspaceState;
    let startupScripts = retained?.startupScripts ?? [];
    const workspaceDocuments = new Map<string, WorkspaceDocumentResult>([
      [workspaceState.scope.target.id, workspaceState],
      [currentWorkspace.scope.target.id, currentWorkspace],
      ...Object.entries(captureProfile?.workspaces ?? {}).map(
        ([id, value]): [string, WorkspaceDocumentResult] => [
          id,
          {
            scope: {
              scopeId: "workspace." + id,
              target: { ...workspaceState.scope.target, id },
            },
            document: { revision: "1", value },
          },
        ],
      ),
    ]);
    for (const document of retained?.workspaces ?? [])
      workspaceDocuments.set(document.scope.target.id, document);
    for (const document of workspaceDocuments.values()) {
      const scopes = hostQueryResults["state.scopes"].value.scopes;
      if (!scopes.some((scope) => scope.scopeId === document.scope.scopeId))
        scopes.push(document.scope);
    }
    let hostAvailability = hostStart;
    let draftAvailability = draftAccess;
    let refreshUnavailable = false;
    const hostWaiters: (() => void)[] = [];
    const draftWaiters: (() => void)[] = [];
    const deferredTails = new Set(captureProfile?.deferred ?? []);
    const tailWaiters = new Map<string, (() => void)[]>();
    let tailPermission: "allow" | "deny" | "unknown" = "allow";
    const startupFailure = hostFailure ?? {
      code: "HOST_START_FAILED",
      message:
        "cargo run --secret=EXPLICIT_FIXTURE_SECRET C:/private/fixture-user",
      retryable: true,
    };
    let nextSubscription = 1;
    const callbacks = new Map<number, (value: unknown) => void>();
    const rawChannels = new Map<
      string,
      {
        callback: number;
        lifecycle: number;
        requestId: string;
        index: number;
        lifecycleIndex: number;
        sessionId?: string;
        cursor: Cursor;
        sentBytes: bigint;
      }
    >();
    const stateChannels = new Map<
      string,
      {
        callback: number;
        index: number;
        requestId: string;
        scopeId: string;
        workspace: boolean;
      }
    >();
    let nextCallback = 1;
    const catalogListeners = new Set<number>();
    let themes = nodeThemes;
    let failNextThemeQuery = false;
    let browserAccess: BrowserAccessState = { kind: "disabled", revision: "0" };
    function changeBrowserAccess(mode: "readOnly" | "operate" | null) {
      const revision = (BigInt(browserAccess.revision) + 1n).toString();
      browserAccess =
        mode === null
          ? { kind: "disabled", revision }
          : { kind: "enabled", revision, mode, url: "http://127.0.0.1:9240" };
      return revision;
    }
    let lanStatusFailed = false;
    let pairingSequence = 0;
    let lanAccess: LanAccessResult = {
      localPeer: { hostId: "workbench-gui-host", fingerprint: "a".repeat(64) },
      listener: { kind: "disabled" },
      peers: [],
    };
    async function delayLanChange() {
      const gate = fixture.lanChangeGate;
      delete fixture.lanChangeGate;
      await gate;
    }
    function applyLanControlResult() {
      if (!fixture.nextLanControlResult)
        throw { code: "HOST_BUSY", message: "Busy", retryable: true };
      lanAccess = fixture.nextLanControlResult;
      delete fixture.nextLanControlResult;
    }
    const publishedOperations = new Map<string, Operation>();
    function operationSummary(operation: Operation) {
      const {
        operationId,
        executionHostId,
        actorId,
        actionId,
        target,
        executionMode,
        state,
        revision,
        revealTarget,
        acceptedAt,
      } = operation;
      return {
        operationId,
        executionHostId,
        actorId,
        actionId,
        target,
        executionMode,
        state,
        revision,
        revealTarget,
        acceptedAt,
        // Host 的 JSON 状态帧省略没有错误的可选字段。
        ...(operation.error ? { errorCode: operation.error.code } : {}),
      };
    }
    function broadcastOperation(...operations: Operation[]) {
      const first = operations[0];
      if (!first) return 0;
      const items = operations.map(operationSummary);
      const { executionHostId } = first;
      const scopeId = "host.operations";
      const previousCursor = {
        hostId: executionHostId,
        instanceEpoch: hostAttachment.attachment.instanceEpoch,
        scopeId,
        position: String(operationPosition++),
      };
      let delivered = 0;
      for (const [subscriptionId, entry] of stateChannels) {
        if (entry.scopeId !== scopeId) continue;
        const callback = callbacks.get(entry.callback);
        if (!callback) continue;
        delivered++;
        callback({
          message: {
            channel: "state",
            requestId: entry.requestId,
            body: {
              type: "delta",
              subscriptionId,
              delta: {
                previousCursor,
                cursor: {
                  ...previousCursor,
                  position: String(operationPosition),
                },
                revision: String(operationPosition + 1),
                eventType: "operations.changed",
                payload: {
                  items,
                },
              },
            },
          },
          index: entry.index++,
        });
      }
      return delivered;
    }
    const pasteAction = hostQueryResults["catalog.list"].value.items.find(
      (item) => item.actionId === "transfer.paste",
    );
    function setCatalogAction(action: ActionSpec, available: boolean) {
      const catalog = hostQueryResults["catalog.list"].value;
      const index = catalog.items.findIndex(
        (item) => item.actionId === action.actionId,
      );
      if (available === index >= 0) return;
      if (available) catalog.items.push(action);
      else catalog.items.splice(index, 1);
      catalog.catalogVersion = String(Number(catalog.catalogVersion) + 1);
      catalogChanged();
    }
    function notifyPluginChange() {
      pluginRevision++;
      notifyCatalogChange();
    }
    function notifyCatalogChange() {
      const catalog = hostQueryResults["catalog.list"].value;
      catalog.catalogVersion = String(Number(catalog.catalogVersion) + 1);
      catalogChanged();
    }
    function catalogChanged() {
      for (const id of catalogListeners)
        callbacks.get(id)?.({
          event: "app://host-catalog-changed",
          id,
          payload: hostAttachment.generation,
        });
    }
    const sessionWindowListeners = new Set<number>();
    const lifecycleListeners = new Set<number>();
    const ruleListeners = new Set<number>();
    let ruleActivation: string | undefined;
    const dropListeners = new Set<number>();
    let experimentRecordingReadable = true;
    let devicePosition = 0;
    let currentConnectFailure = connectFailure;
    let currentSession: SessionSnapshot = openedSession;
    const sessionScope = {
      scopeId: "session:" + openedSession.sessionId,
      target: {
        hostId: hostAttachment.attachment.hostId,
        kind: "session" as const,
        id: openedSession.sessionId,
        sessionId: openedSession.sessionId,
        sessionEpoch: openedSession.sessionEpoch,
      },
    };
    function exposeSessionScope() {
      const scopes = hostQueryResults["state.scopes"].value.scopes;
      if (!scopes.some((scope) => scope.scopeId === sessionScope.scopeId))
        scopes.push(sessionScope);
      return openedSession.sessionEpoch;
    }
    if (existingSessionEpoch !== undefined) exposeSessionScope();
    function stateCursor(scopeId: string, position: number | string): Cursor {
      const { hostId, instanceEpoch } = hostAttachment.attachment;
      return { hostId, instanceEpoch, scopeId, position: String(position) };
    }
    function publishState(
      previousCursor: Cursor,
      cursor: Cursor,
      revision: string,
      eventType: string,
      payload: unknown,
      replaced = false,
    ) {
      let delivered = 0;
      for (const [subscriptionId, entry] of [...stateChannels]) {
        if (entry.scopeId !== cursor.scopeId) continue;
        const callback = callbacks.get(entry.callback);
        if (!callback) continue;
        // Host 的 commit_for_target 结束旧代订阅，换代边界只能从新快照读取。
        if (replaced) {
          stateChannels.delete(subscriptionId);
          callbacks.delete(entry.callback);
        }
        callback({
          index: entry.index++,
          message: {
            channel: "state",
            requestId: entry.requestId,
            body: replaced
              ? {
                  type: "subscriptionEnded",
                  subscriptionId,
                  error: {
                    code: "EPOCH_MISMATCH",
                    message: "Session epoch changed",
                    retryable: false,
                  },
                }
              : {
                  type: "delta",
                  subscriptionId,
                  delta: {
                    previousCursor,
                    cursor,
                    revision,
                    eventType,
                    payload,
                  },
                },
          },
        });
        delivered++;
      }
      return delivered;
    }
    function successfulAutomation(operation: Operation): Operation {
      return {
        ...operation,
        revision: String(BigInt(operation.revision) + 1n),
        state: "succeeded",
        result: {
          kind: "reference",
          value: {
            resultRef: {
              kind: "plugin_result",
              id: operation.operationId,
              hostId: operation.executionHostId,
              revision: "1",
            },
          },
        },
      };
    }
    const fixture: WorkbenchFixture = {
      exposeSessionScope,
      savedDiagnostics: [],
      get watchingOperations() {
        return [...stateChannels.values()].some(
          (entry) =>
            entry.scopeId === "host.operations" &&
            callbacks.has(entry.callback),
        );
      },
      get watchingSession() {
        return [...stateChannels.values()].some(
          (entry) => entry.scopeId === sessionScope.scopeId,
        );
      },
      publishSession(snapshot) {
        if (
          !watchSessionChanges ||
          snapshot.sessionId !== currentSession.sessionId
        )
          throw new Error("Unknown session fixture");
        const replaced = snapshot.sessionEpoch !== currentSession.sessionEpoch;
        const previousCursor = stateCursor(
          sessionScope.scopeId,
          currentSession.revision,
        );
        if (replaced) {
          manualTxEnd = 0;
          sessionScope.target = {
            ...sessionScope.target,
            sessionEpoch: snapshot.sessionEpoch,
          };
        }
        currentSession = snapshot;
        fixture.manualSendRevision = snapshot.revision;
        return publishState(
          previousCursor,
          stateCursor(sessionScope.scopeId, snapshot.revision),
          snapshot.revision,
          "session.changed",
          snapshot,
          replaced,
        );
      },
      publishDeviceDirectory(devices, stale = false) {
        const payload = { devices, stale };
        hostQueryResults["device.list"].value = payload;
        const previousCursor = stateCursor("host.devices", devicePosition++);
        return publishState(
          previousCursor,
          stateCursor("host.devices", devicePosition),
          String(devicePosition + 1),
          "devices.changed",
          payload,
        );
      },
      setExperimentRecordingReadable(readable, notify) {
        experimentRecordingReadable = readable;
        if (notify) catalogChanged();
      },
      offerSessionWindow(payload) {
        for (const id of sessionWindowListeners)
          callbacks.get(id)?.({ event: "app://session-window", id, payload });
        return sessionWindowListeners.size;
      },
      transferDropClaims: [],
      dropTransferFile(x, y, generation = hostAttachment.generation) {
        for (const id of dropListeners)
          callbacks.get(id)?.({
            event: "app://transfer-file-drop",
            id,
            payload: { ticket: "91", generation, x, y },
          });
        return dropListeners.size;
      },
      sourceReadCount: 0,
      receiptStarts: [],
      setTransferProgress(accepted, unknown, state, read) {
        if (
          !transferOperation ||
          transferOperation.result?.kind !== "file_transfer"
        )
          return 0;
        if (read !== undefined) sourceRead = read;
        transferOperation = {
          ...transferOperation,
          state,
          revision: String(BigInt(transferOperation.revision) + 1n),
          settledAt:
            state === "cancelled" || state === "succeeded"
              ? sentOperation.settledAt
              : undefined,
          result: {
            kind: "file_transfer",
            value: {
              ...transferOperation.result.value,
              accepted,
              unknown,
              receiptsRef: {
                ...transferOperation.result.value.receiptsRef,
                ...(state === "cancelled" || state === "succeeded"
                  ? { revision: "1" }
                  : {}),
              },
            },
          },
        };
        return broadcastOperation(transferOperation);
      },
      setNodeThemes(next, failOnce = false) {
        themes = next;
        failNextThemeQuery = failOnce;
        catalogChanged();
      },
      browserTakeoverDecisions: [],
      lanCommands: [],
      sharedDirectory: { devices: [sharedDevice], stale: false },
      lanTakeovers: [],
      lanStatus: () => lanAccess,
      setLanStatus(status) {
        lanStatusFailed = !status;
        if (status) lanAccess = status;
      },
      changeBrowserAccess,
      browserAccessRevision: () => browserAccess.revision,
      removeLanPeer(hostId) {
        lanAccess = {
          ...lanAccess,
          peers: lanAccess.peers.filter(({ peer }) => peer.hostId !== hostId),
        };
      },
      copiedLanInfo: [],
      sharedFileCalls: [],
      sharedWriteAllowed: !openedSession.readOnly,
      sharedTxChecks: 0,
      sharedAttachmentCalls: 0,
      lanSwitches: [],
      rawSubscriptions: [],
      emitFileProtocolCompletion(operationId, actionId, acceptedAt) {
        const { hostId, actorId } = hostAttachment.attachment;
        const { sessionId, sessionEpoch } = openedSession;
        const completed: Operation = {
          ...sentOperation,
          operationId,
          rootOperationId: operationId,
          executionHostId: hostId,
          actorId,
          target: {
            kind: "session",
            hostId,
            id: sessionId,
            sessionId,
            sessionEpoch,
          },
          actionId,
          state: "succeeded",
          result: undefined,
          acceptedAt,
          settledAt: acceptedAt,
        };
        publishedOperations.set(operationId, completed);
        return broadcastOperation(completed);
      },
      setSharedConnectionAvailable(available) {
        if (!remoteAttachment || available === remoteReachable) return 0;
        remoteReachable = available;
        if (available) {
          remoteAttachment = {
            ...remoteAttachment,
            generation: String(++remoteGeneration),
          };
          return 0;
        }
        let delivered = 0;
        for (const entry of stateChannels.values()) {
          if (entry.scopeId !== sharedActivityScope.scopeId) continue;
          const callback = callbacks.get(entry.callback);
          if (!callback) continue;
          callback({
            message: {
              channel: "state",
              requestId: entry.requestId,
              body: {
                type: "error",
                error: {
                  code: "UNAUTHENTICATED",
                  message: "Local Host connection is closed",
                  retryable: false,
                },
              },
            },
            index: entry.index++,
          });
          delivered++;
        }
        return delivered;
      },
      emitSharedActivity(items) {
        if (!remoteAttachment) return 0;
        const { hostId, instanceEpoch } = remoteAttachment.attachment;
        const scopeId = sharedActivityScope.scopeId;
        const previousCursor = {
          hostId,
          instanceEpoch,
          scopeId,
          position: String(sharedActivityRevision),
        };
        const revision = String(++sharedActivityRevision);
        const cursor = { ...previousCursor, position: revision };
        sharedActivity = { items };
        let delivered = 0;
        for (const [subscriptionId, entry] of stateChannels) {
          if (entry.scopeId !== scopeId) continue;
          const callback = callbacks.get(entry.callback);
          if (!callback) continue;
          delivered++;
          callback({
            message: {
              channel: "state",
              requestId: entry.requestId,
              body: {
                type: "delta",
                subscriptionId,
                delta: {
                  previousCursor,
                  cursor,
                  revision,
                  eventType: "activity.changed",
                  payload: sharedActivity,
                },
              },
            },
            index: entry.index++,
          });
        }
        return delivered;
      },
      emitRaw(items, sessionId, readerId, hold = false) {
        const bytes = items.reduce<bigint>(
          (total, item) =>
            total +
            BigInt(new TextEncoder().encode(JSON.stringify(item)).byteLength),
          0n,
        );
        let delivered = 0;
        for (const [subscriptionId, entry] of rawChannels) {
          if (sessionId && sessionId !== entry.sessionId) continue;
          if (readerId && readerId !== subscriptionId) continue;
          delivered++;
          entry.sentBytes += bytes;
          const previousCursor = entry.cursor;
          entry.cursor = {
            ...previousCursor,
            position: String(
              BigInt(previousCursor.position) + BigInt(items.length),
            ),
          };
          const batch = {
            subscriptionId,
            previousCursor,
            cursor: entry.cursor,
            items,
          };
          const receive = callbacks.get(entry.callback);
          const frame = { message: batch, index: entry.index++ };
          if (!hold) receive?.(frame);
          else {
            if (!receive || fixture.releaseRawBatch)
              throw new Error("Expected one pending Raw batch");
            fixture.releaseRawBatch = () => {
              fixture.releaseRawBatch = undefined;
              receive(frame);
            };
          }
        }
        return delivered;
      },
      endRaw(error, sessionId, readerId) {
        let delivered = 0;
        for (const [subscriptionId, entry] of [...rawChannels]) {
          if (sessionId && sessionId !== entry.sessionId) continue;
          if (readerId && readerId !== subscriptionId) continue;
          const callback = callbacks.get(entry.lifecycle);
          if (!callback) continue;
          delivered++;
          callback({
            message: {
              channel: "raw",
              requestId: entry.requestId,
              body: { type: "subscriptionEnded", subscriptionId, error },
            },
            index: entry.lifecycleIndex++,
          });
        }
        return delivered;
      },
      unexpectedCommands: [],
      autostartReads: 0,
      autostartWrites: [],
      windowSizeRequests: [],
      otherWindowRequests: [],
      recoverMainRequests: [],
      hostQueries: [],
      pluginIntents: [],
      reinstallPluginExternally() {
        if (!plugin || pluginSummary)
          throw new Error("Expected an uninstalled package");
        pluginSummary = summarizePlugin(plugin.installation);
        notifyPluginChange();
      },
      replaceSourcesExternally(keys) {
        pluginSources = keys;
        sourceRevision++;
        notifyCatalogChange();
      },
      revokePluginExternally() {
        if (!pluginSummary?.enabled)
          throw new Error("Expected an enabled plugin");
        pluginSummary.enabled = false;
        pluginSummary.executionApproved = false;
        notifyPluginChange();
      },
      setExtensionQueryReply: (actionId, reply) => {
        extensionQueryResults[actionId] = reply;
      },
      marketReads: [],
      marketCancels: [],
      finishMarketCancellation: () => {
        if (!marketOperation || marketOperation.state !== "running")
          throw new Error("No running market installation");
        marketOperation = {
          ...marketOperation,
          revision: "2",
          state: "cancelled",
          error: {
            code: "CANCELLED",
            message: "Download canceled",
            retryable: false,
          },
        };
      },
      pluginInstallFailure: false,
      pluginEnableFailure: false,
      limitPluginReads: false,
      queryInputs: [],
      configureCheckDelayMs: 0,
      configureAllowed: true,
      deniedReplayReads: [],
      deniedRawSessions: [],
      sendHistoryReadable: true,
      manualSendRevision: openedSession.revision,
      invocations: [],
      openedNodeViews: [],
      sessionAnnotations: [],
      confirmedScripts: [],
      credentialSaves: [],
      credentialSends: [],
      credentialSequences: [],
      credentialSequenceWrites: [],
      credentialReceipt: "available",
      sequenceReceipt: "missing",
      credentialWrites: [],
      debugCommands: [],
      debugDenied: false,
      holdNextDebugRead: false,
      debugReadHeld: false,
      releaseDebugRead() {
        releaseDebugRead?.();
      },
      clientStateReads: 0,
      sentBytes: [],
      savedTextExports: [],
      sampleProjectExports: [],
      holdNextSampleProjectExport: false,
      holdNextProtocolTarget: false,
      chartArtifactSaves: [],
      chartArtifactSaveResult: true,
      openedExternalLinks: [],
      connectCalls: [],
      clearConnectFailure() {
        currentConnectFailure = null;
      },
      connectRequests: [],
      maximized: initialMaximized,
      fullscreenChanges: [],
      maximizeCalls: 0,
      windowWorkNames: [],
      lifecycleReplies: [],
      requestLifecycle(id, action, windows = ["main"]) {
        for (const listener of lifecycleListeners)
          callbacks.get(listener)?.({
            event: "app://lifecycle-request",
            id: listener,
            payload: { id, action, windows },
          });
      },
      mediaQueue: [],
      mediaResources: retained?.resources ?? {},
      selectedMedia: [],
      resolvedMedia: [],
      releasedMedia: [],
      settingsWrites: [],
      nextMediaId: Object.keys(retained?.resources ?? {}).length + 1,
      attachmentCalls: 0,
      clientStateWrites: [],
      workspaceWrites: [],
      importWorkspace(document, scripts) {
        currentWorkspace = document;
        workspaceDocuments.set(document.scope.target.id, document);
        startupScripts = scripts;
        persist();
      },
      filePickerCalls: [],
      backgroundRuleAlerts: [],
      ruleWindowFocus: 0,
      activateRuleAlert() {
        if (!ruleActivation || !ruleListeners.size)
          throw new Error("No clickable rule alert");
        for (const id of ruleListeners)
          callbacks.get(id)?.({
            event: "app://rule-alert-activated",
            id,
            payload: ruleActivation,
          });
      },
      backgroundRuleAlertResult: "windowVisible",
      holdBackgroundRuleAlert: false,
      releaseBackgroundRuleAlert() {
        if (!releaseBackgroundAlert)
          throw new Error("Expected a held background alert");
        releaseBackgroundAlert();
      },
      automationCursorPosition: "0",
      automationObserveFailures: 0,
      automationReadFailures: 0,
      publishScript(nextId) {
        const current = automationOperation;
        if (current?.actionId !== "swb.builtin.automation.script")
          throw new Error("Missing script task");
        const updated = {
          ...current,
          revision: String(BigInt(current.revision) + 1n),
        };
        if (!nextId) {
          automationOperation = updated;
          return broadcastOperation(updated);
        }
        const ended: Operation = {
          ...updated,
          state: "succeeded",
          settledAt: sentOperation.settledAt,
        };
        publishedOperations.set(ended.operationId, ended);
        automationOperation = {
          ...current,
          operationId: nextId,
          rootOperationId: nextId,
          requestId: crypto.randomUUID(),
          revision: "1",
          state: "running",
          result: undefined,
          acceptedAt: new Date(
            Date.parse(current.acceptedAt) + 1000,
          ).toISOString(),
        };
        return broadcastOperation(automationOperation, ended);
      },
      emitRuleOperation(markMatched = false) {
        if (!automationOperation?.actionId.endsWith(".rule"))
          throw new Error("Expected published rule");
        if (markMatched && automationOperation.state === "running") {
          automationOperation = {
            ...automationOperation,
            revision: String(BigInt(automationOperation.revision) + 1n),
            progress: { completed: "1", total: "1", unit: "matches" },
          };
        }
        return broadcastOperation(automationOperation);
      },
      emitRulePeer() {
        if (
          automationOperation?.state !== "running" ||
          !automationOperation.actionId.endsWith(".rule")
        )
          throw new Error("Expected an armed rule");
        rulePeer = {
          ...automationOperation,
          operationId: "fixture-rule-peer",
          rootOperationId: "fixture-rule-peer",
        };
        return broadcastOperation(rulePeer);
      },
      emitCalendarPeer() {
        if (!automationOperation?.actionId.endsWith(".calendar"))
          throw new Error("Expected a calendar operation");
        return broadcastOperation({
          ...automationOperation,
          operationId: "fixture-calendar-peer",
          rootOperationId: "fixture-calendar-peer",
        });
      },
      automationCheckHeld: false,
      releaseAutomationCheck() {
        if (!releaseAutomationCheck)
          throw new Error("Expected automation preflight");
        releaseAutomationCheck();
      },
      automationRuleReplyHeld: null,
      releaseAutomationRuleReply() {
        if (!releaseRuleReply) throw new Error("Expected a held rule reply");
        releaseRuleReply();
      },
      finishRuleNotification() {
        if (
          automationOperation?.state !== "running" ||
          !automationOperation.actionId.endsWith(".rule")
        )
          throw new Error("Expected an armed rule");
        automationOperation = successfulAutomation(automationOperation);
      },
      finishMatchedSuiteCase() {
        if (
          automationOperation?.state !== "cancel_requested" ||
          !automationOperation.operationId.startsWith("suite-case-") ||
          automation?.sequenceSuiteOutcomes?.[suiteCase - 1] !== "passed"
        )
          throw new Error("Expected a matched case during cancellation");
        automationOperation = successfulAutomation(automationOperation);
      },
      automationCancelReplyHeld: false,
      releaseAutomationCancelReply() {
        if (!releaseCancellationReply)
          throw new Error("No delayed cancellation response");
        releaseCancellationReply();
      },
      finishAutomationCancellation() {
        if (automationOperation?.state !== "cancel_requested")
          throw new Error("Expected accepted automation cancellation");
        automationOperation = {
          ...automationOperation,
          revision: "3",
          state: "cancelled",
          error: {
            code: "CANCELLED",
            message: "The task was cancelled",
            retryable: false,
          },
        };
      },
      releaseDefinitionRead() {
        releaseDefinitionRead?.();
        releaseDefinitionRead = undefined;
      },
      holdNextFraming() {
        holdFraming = true;
      },
      setPasteAvailable(available) {
        if (!pasteAction) throw new Error("Missing paste action");
        setCatalogAction(pasteAction, available);
      },
      setFramingAvailable(available) {
        if (!framing) throw new Error("Missing framing action");
        setCatalogAction(framing.action, available);
      },
      lastFramingOperation: () => framingOperation,
      emitPeerOperations(operations, page) {
        for (const operation of operations)
          publishedOperations.set(operation.operationId, operation);
        if (page) framingResults.set(page.fileRef.id, page);
        return broadcastOperation(...operations);
      },
      setFramingResult(page, ...following) {
        followingFramingResults = following;
        nextFramingResult = page;
      },
      settleFramingCancellation() {
        if (framingOperation?.state !== "cancel_requested")
          throw new Error("Framing cancellation has not been requested");
        framingOperation = {
          ...framingOperation,
          state: "cancelled",
          settledAt: sentOperation.settledAt,
        };
      },
      captureTailRequests: [],
      captureTailResponses: [],
      captureTailResults: captureProfile?.results ?? {},
      capturePermissionChecks: [],
      holdCaptureTail(id) {
        deferredTails.add(id);
      },
      releaseCaptureTail(id) {
        deferredTails.delete(id);
        tailWaiters
          .get(id)
          ?.splice(0)
          .forEach((resolve) => resolve());
      },
      setLanRecordingAllowed(allowed) {
        lanRecordingAllowed = allowed;
      },
      setLanCaptureStorage(storage) {
        lanCaptureStorage = storage;
      },
      failLanRecording(reason = "queue") {
        if (
          lanRecordingOperation?.state !== "running" ||
          lanRecordingOperation.target.sessionId !== sharedSession.sessionId ||
          lanRecordingOperation.target.sessionEpoch !==
            sharedSession.sessionEpoch ||
          lanRecordingOperation.result?.kind !== "reference"
        )
          throw new Error("Expected a running LAN recording");
        lanRecordingOperation = {
          ...lanRecordingOperation,
          state: "failed",
          revision: "3",
          settledAt: sentOperation.settledAt,
          progress: { completed: "3", unit: "records" },
          error: {
            code: "CAPTURE_IO_FAILED",
            message: "Private recording writer failure",
            details:
              reason === "manifest"
                ? undefined
                : {
                    queueReason: "capture_budget",
                    requestedBytes: "75720",
                    availableBytes: "34328",
                  },
            retryable: false,
          },
        };
      },
      finishLanRecording() {
        if (!lanRecordingOperation || !lanStopRequested)
          throw new Error("Recording was not stopped");
        lanRecordingOperation = {
          ...lanRecordingOperation,
          state: "succeeded",
          revision: "3",
          settledAt: sentOperation.settledAt,
          result: { kind: "capture_status", value: lanRecordingStatus(true) },
        };
      },
      setCapturePermission(value) {
        tailPermission = value;
      },
      releaseHost() {
        hostAvailability = "ready";
        hostWaiters.splice(0).forEach((resolve) => resolve());
      },
      releaseDrafts() {
        draftAvailability = "ready";
        draftWaiters.splice(0).forEach((resolve) => resolve());
      },
      failRefresh() {
        refreshUnavailable = true;
      },
      failHost() {
        let delivered = 0;
        // 只从实际活跃的工作区 Native 订阅交付故障，交给生产 HostProvider 退休连接。
        for (const [subscriptionId, entry] of [...stateChannels]) {
          if (!entry.workspace || !stateChannels.has(subscriptionId)) continue;
          const callback = callbacks.get(entry.callback);
          if (!callback) continue;
          delivered++;
          callback({
            message: {
              channel: "state",
              requestId: entry.requestId,
              body: { type: "error", error: startupFailure },
            },
            index: entry.index++,
          });
        }
        return delivered;
      },
    };
    const persist = () =>
      sessionStorage.setItem(
        "workbench-native-fixture",
        JSON.stringify({
          client: clientSnapshot,
          settings: currentSettings,
          resources: fixture.mediaResources,
          workspace: currentWorkspace,
          startupScripts,
          workspaces: [...workspaceDocuments.values()],
        }),
      );
    const saveSettings = (
      value: SharedSettings,
      expectedRevision: unknown,
      requestId = "00000000-0000-0000-0000-000000000001",
    ): Operation => {
      if (expectedRevision !== currentSettings.document.revision)
        throw {
          code: "CONFLICT",
          message: "Fixture settings revision changed",
          retryable: false,
        };
      fixture.settingsWrites.push(value);
      currentSettings = {
        ...currentSettings,
        document: {
          revision: String(BigInt(currentSettings.document.revision) + 1n),
          value,
        },
      };
      persist();
      return {
        ...sentOperation,
        operationId: "settings-" + currentSettings.document.revision,
        requestId,
        rootOperationId: "settings-" + currentSettings.document.revision,
        actionId: "settings.save",
        target: currentSettings.scope.target,
        result: { kind: "settings", value: currentSettings },
      };
    };
    Object.assign(window, {
      workbenchFixture: fixture,
      __TAURI_EVENT_PLUGIN_INTERNALS__: {
        unregisterListener: (_event: string, id: number) => {
          catalogListeners.delete(id);
          sessionWindowListeners.delete(id);
          lifecycleListeners.delete(id);
          ruleListeners.delete(id);
          dropListeners.delete(id);
          return callbacks.delete(id);
        },
      },
      __TAURI_INTERNALS__: {
        metadata: {
          currentWindow: { label: "main" },
          currentWebview: { label: "main", windowLabel: "main" },
        },
        transformCallback(callback: (value: unknown) => void) {
          const id = nextCallback++;
          callbacks.set(id, callback);
          return id;
        },
        unregisterCallback: (id: number) => callbacks.delete(id),
        async invoke(command: string, args: Record<string, unknown> = {}) {
          if (
            fixture.terminalActions &&
            command !== "save_workspace_route" &&
            /^(plugin:(clipboard-manager|opener|dialog|fs)\||(?:host_)?(?:save|export)_)/.test(
              command,
            )
          )
            fixture.terminalActions.push(command);
          if (command === "host_script_debug") {
            const unavailable = {
              code: "SCRIPT_DEBUG_UNAVAILABLE",
              message: "No live debugger",
              retryable: false,
            };
            if (
              args.generation !== hostAttachment.generation ||
              args.operationId !== automationOperation?.operationId ||
              automationOperation?.state !== "running" ||
              !scriptDebugSnapshot
            )
              throw unavailable;
            if (fixture.debugDenied)
              throw {
                code: "PERMISSION_DENIED",
                message: "Debugger access revoked",
                retryable: false,
              };
            const intent = args.intent as ScriptDebugIntent;
            const snapshot = scriptDebugSnapshot;
            if (intent.kind === "inspect") {
              if (fixture.holdNextDebugRead) {
                fixture.holdNextDebugRead = false;
                await new Promise<void>((resolve) => {
                  fixture.debugReadHeld = true;
                  releaseDebugRead = resolve;
                });
                fixture.debugReadHeld = false;
                releaseDebugRead = undefined;
              }
              return { kind: "snapshot", snapshot };
            }
            const requested = intent.command;
            if (
              snapshot.phase !== "paused" ||
              requested.revision !== snapshot.revision
            )
              throw {
                code: "REVISION_CONFLICT",
                message: "Old pause",
                retryable: false,
              };
            fixture.debugCommands.push(requested);
            const revision = String(Number(snapshot.revision) + 1);
            if (requested.action === "continue") {
              scriptDebugSnapshot = { phase: "running", revision };
            } else if (requested.action === "inspectFrame") {
              if (!snapshot.frames[requested.frame]) throw unavailable;
              scriptDebugSnapshot = {
                ...snapshot,
                revision,
                selectedFrame: requested.frame,
                variables: [{ name: "count", type: "number", preview: "14" }],
              };
            } else {
              scriptDebugSnapshot = {
                phase: "paused",
                revision,
                selectedFrame: 0,
                frames:
                  requested.action === "stepInto"
                    ? [
                        { name: "compute", line: 4, column: 3 },
                        { name: "run", line: 3, column: 3 },
                      ]
                    : [{ name: "run", line: 5, column: 3 }],
                variables: [
                  { name: "value", type: "number", preview: "14" },
                  {
                    name: "next",
                    type: "number",
                    preview: requested.action === "stepOut" ? "18" : "16",
                  },
                  ...(fixture.debugStepVariables ?? []),
                ],
              };
            }
            await fixture.debugAck;
            return { kind: "accepted" };
          }
          if (command === "host_save_serial_credential") {
            const intent =
              args.intent as import("../../src/lib/tauri").LocalCredentialSave;
            if (
              args.generation !== hostAttachment.generation ||
              intent.hostId !== hostAttachment.attachment.hostId
            )
              throw new Error("Credential save scope changed");
            const bytes = intent.hex.replace(/\s/g, "").length / 2;
            fixture.credentialSaves.push({
              name: intent.name,
              hostId: intent.hostId,
              bytes,
            });
            return {
              slot: intent.name,
              hostId: intent.hostId,
              referenceId: intent.name,
            };
          }
          if (command === "host_send_confirmed_credential") {
            const intent =
              args.intent as WorkbenchFixture["credentialSends"][number];
            if (args.generation !== hostAttachment.generation)
              throw new Error("Credential send scope changed");
            fixture.credentialSends.push(intent);
            const saved = fixture.credentialSaves.find(
              ({ name, hostId }) =>
                name === intent.params.credentialRef.referenceId &&
                hostId === intent.target.hostId,
            );
            if (!saved)
              throw {
                code: "NOT_FOUND",
                message: "Missing credential",
                retryable: false,
              };
            if (fixture.credentialReceipt === "before") {
              fixture.credentialReceipt = "missing";
              throw {
                code: "DISCONNECTED",
                message: "Lost before admission",
                retryable: true,
              };
            }
            let sourceRange = credentialRanges.get(intent.requestId);
            if (!sourceRange) {
              const start = String(manualTxEnd);
              manualTxEnd += saved.bytes;
              sourceRange = { start, end: String(manualTxEnd) };
              credentialRanges.set(intent.requestId, sourceRange);
              fixture.credentialWrites.push(intent.requestId);
            }
            const operationId = "fixture-credential-" + intent.requestId;
            const receipt: Operation = {
              ...sentOperation,
              operationId,
              rootOperationId: operationId,
              actorId: hostAttachment.attachment.actorId,
              requestId: intent.requestId,
              actionId: "session.txCredential",
              target: intent.target,
              executionMode: "independent",
              state: credentialOutcomeUnknown ? "unknown" : "succeeded",
              result: {
                kind: "credential_tx",
                value: {
                  outcome: credentialOutcomeUnknown ? "unknown" : "accepted",
                  sourceRange,
                  acceptedRanges: [
                    {
                      start: "0",
                      end: String(credentialOutcomeUnknown ? 1 : saved.bytes),
                    },
                  ],
                  unknownRanges: credentialOutcomeUnknown
                    ? [{ start: "1", end: String(saved.bytes) }]
                    : [],
                },
              },
            };
            directReceipts.set(intent.requestId, receipt);
            if (fixture.holdCredentialReply) {
              await new Promise<void>((resolve) => {
                fixture.releaseCredentialReply = resolve;
              });
              fixture.holdCredentialReply = false;
              fixture.releaseCredentialReply = undefined;
            }
            if (
              loseFirstCredentialReply &&
              fixture.credentialSends.length === 1
            )
              throw {
                code: "DISCONNECTED",
                message: "Lost credential admission reply",
                retryable: true,
              };
            return receipt;
          }
          if (command === "host_run_confirmed_credential_sequence") {
            const intent =
              args.intent as WorkbenchFixture["credentialSequences"][number];
            const actionId = "swb.builtin.automation.sequence";
            if (
              automation?.action.actionId !== actionId ||
              args.generation !== hostAttachment.generation
            )
              throw new Error("Unexpected native credential sequence");
            fixture.credentialSequences.push(intent);
            if (
              !intent.credentials.every((reference) =>
                fixture.credentialSaves.some(
                  ({ name, hostId }) =>
                    name === reference.referenceId &&
                    hostId === reference.hostId,
                ),
              )
            ) {
              throw {
                code: "NOT_FOUND",
                message: "Missing credential",
                retryable: false,
              };
            }
            const operationId =
              "fixture-credential-sequence-" + intent.requestId;
            const initial = !fixture.credentialSequenceWrites.includes(
              intent.requestId,
            );
            if (initial)
              fixture.credentialSequenceWrites.push(intent.requestId);
            automationFile = JSON.stringify({
              outcome: "completed",
              completedSteps: 3,
              attempts: [],
            });
            automationOperation = {
              ...sentOperation,
              operationId,
              rootOperationId: operationId,
              actorId: hostAttachment.attachment.actorId,
              requestId: intent.requestId,
              target: intent.target,
              actionId,
              executionMode: "independent",
              result: {
                kind: "reference",
                value: {
                  resultRef: {
                    hostId: intent.target.hostId,
                    kind: "plugin_result",
                    id: operationId,
                    revision: "1",
                  },
                },
              },
            };
            if (initial && loseFirstCredentialReply)
              throw {
                code: "UNAUTHENTICATED",
                message: "Lost sequence admission reply",
                retryable: false,
              };
            return automationOperation;
          }
          if (command === "host_run_confirmed_script") {
            const actionId = "swb.builtin.automation.script";
            const intent =
              args.intent as WorkbenchFixture["confirmedScripts"][number];
            fixture.confirmedScripts.push(intent);
            if (
              automation?.action.actionId !== actionId ||
              args.generation !== hostAttachment.generation
            )
              throw new Error("Unexpected native script intent");
            const operationId =
              "fixture-script-" + fixture.confirmedScripts.length;
            scriptDebugSnapshot = intent.debugBreakpoints
              ? {
                  phase: "paused",
                  revision: "2",
                  selectedFrame: 0,
                  frames: [
                    {
                      name: "run",
                      line: intent.debugBreakpoints[0] ?? 1,
                      column: 3,
                    },
                  ],
                  variables: [{ name: "count", type: "number", preview: "14" }],
                }
              : undefined;
            const held =
              Boolean(scriptDebugSnapshot) ||
              (automation.state === "held" &&
                !(
                  automation.firstScriptCompletes &&
                  fixture.confirmedScripts.length === 1
                ));
            automationOperation = {
              ...sentOperation,
              actionId,
              operationId,
              rootOperationId: operationId,
              actorId: hostAttachment.attachment.actorId,
              target: intent.target,
              requestId: intent.requestId,
              revealTarget: { pageId: "workbench", panelId: "trustedScript" },
              executionMode: "independent",
              state: held ? "running" : "succeeded",
              result: held
                ? undefined
                : {
                    kind: "reference",
                    value: {
                      resultRef: {
                        hostId: intent.target.hostId,
                        kind: "plugin_result",
                        id: operationId,
                        revision: "1",
                      },
                    },
                  },
            };
            const scriptOutput = window.confirmedFrameCodec
              ? await window.confirmedFrameCodec(intent)
              : {
                  kind: "completed",
                  logs: ["echo"],
                  value: { bytes: "00 FF" },
                };
            if (
              !held &&
              scriptOutput &&
              typeof scriptOutput === "object" &&
              "kind" in scriptOutput &&
              scriptOutput.kind === "failed"
            ) {
              automationOperation.state = "failed";
              automationOperation.error = {
                code: "SCRIPT_EXECUTION_FAILED",
                message: "Script execution failed",
                retryable: false,
              };
            }
            automationFile = JSON.stringify(scriptOutput);
            return automationOperation;
          }
          const nativeSequence = command === "host_connection_sequence_intent";
          if (nativeSequence) {
            if (
              !automation?.connectionReport ||
              args.generation !== hostAttachment.generation
            )
              throw new Error("Unexpected native connection sequence intent");
            const intent = args.intent as Record<string, unknown>;
            if (intent.kind === "adopt") {
              if (
                !automationOperation ||
                intent.operationId !== automationOperation.operationId ||
                intent.openedOperationId !== "open" ||
                automationOperation.target.id !== openedSession.deviceId
              )
                throw new Error(
                  "Unexpected connection sequence opening receipt",
                );
              return { kind: "session", value: openedSession };
            }
            if (intent.kind !== "start")
              throw new Error("Expected connection sequence start");
            const {
              hostId,
              instanceEpoch,
              actorId,
              requestContext,
              protocolVersion,
            } = hostAttachment.attachment;
            command = "host_request";
            args = {
              generation: args.generation,
              request: {
                method: "action.invoke",
                params: {
                  hostId,
                  instanceEpoch,
                  actorId,
                  requestContext,
                  protocolVersion,
                  requestId: crypto.randomUUID(),
                  actionId: automation.action.actionId,
                  target: { hostId, kind: "device", id: intent.deviceId },
                  revealTarget: { pageId: "workbench" },
                  executionMode: "independent",
                  params: {
                    configuration: intent.configuration,
                    definition: intent.definition,
                  },
                },
              },
            };
          }
          switch (command) {
            case "open_session_window":
            case "confirm_session_window":
              return window.sessionWindowCommand(command, args);
            case "plugin:window|show":
            case "plugin:window|set_focus":
              return null;
            case "restore_rule_alert_window":
              fixture.ruleWindowFocus++;
              await fixture.restoreRuleFocus?.();
              return null;
            case "plugin:event|listen":
              if (
                args.event === "app://lifecycle-request" &&
                typeof args.handler === "number"
              )
                lifecycleListeners.add(args.handler);
              if (
                args.event === "app://rule-alert-activated" &&
                typeof args.handler === "number"
              )
                ruleListeners.add(args.handler);
              if (
                args.event === "app://session-window" &&
                typeof args.handler === "number"
              )
                sessionWindowListeners.add(args.handler);
              if (
                args.event === "app://host-catalog-changed" &&
                typeof args.handler === "number"
              )
                catalogListeners.add(args.handler);
              if (
                args.event === "app://transfer-file-drop" &&
                typeof args.handler === "number"
              )
                dropListeners.add(args.handler);
              return args.handler;
            case "plugin:event|unlisten":
            case "host_delivery_ack":
            case "plugin:notification|register_listener":
            case "plugin:notification|remove_listener":
            case "complete_frontend_startup":
            case "save_workspace_route":
              return null;
            case "host_save_chart_svg":
              if (
                typeof args.generation !== "string" ||
                typeof args.operationId !== "string" ||
                args.operationId !== framingOperation?.operationId ||
                framingOperation.state !== "succeeded"
              )
                throw new Error("Invalid settled chart artifact");
              fixture.chartArtifactSaves.push({
                generation: args.generation,
                operationId: args.operationId,
              });
              return fixture.chartArtifactSaveResult;
            case "save_sample_project_artifact":
              if (
                Object.keys(args).length !== 1 ||
                (args.artifact !== "peer" && args.artifact !== "arduinoSketch")
              )
                throw new Error("Expected a fixed sample project artifact");
              fixture.sampleProjectExports.push(args.artifact);
              if (fixture.holdNextSampleProjectExport) {
                fixture.holdNextSampleProjectExport = false;
                return new Promise<null>((resolve) => {
                  fixture.cancelSampleProjectExport = () => {
                    delete fixture.cancelSampleProjectExport;
                    resolve(null);
                  };
                });
              }
              return args.artifact === "peer"
                ? "swb-example-peer.mjs"
                : "SwbExample.ino";
            case "save_text_export":
              if (
                typeof args.name !== "string" ||
                typeof args.content !== "string"
              )
                throw new Error("Invalid text export arguments");
              if (fixture.textExportGate) await fixture.textExportGate;
              fixture.savedTextExports.push({
                name: args.name,
                content: args.content,
              });
              return args.name;
            case "respond_lifecycle": {
              const { id, approved } = args;
              if (typeof id !== "number" || typeof approved !== "boolean")
                throw new Error("Invalid lifecycle reply");
              fixture.lifecycleReplies.push({ id, approved });
              return null;
            }
            case "set_window_work_state":
              fixture.windowWorkNames = Array.isArray(args.names)
                ? args.names.filter(
                    (name): name is string => typeof name === "string",
                  )
                : [];
              return null;
            case "plugin:window|toggle_maximize":
              fixture.maximizeCalls++;
              fixture.maximized = !fixture.maximized;
              return null;
            case "plugin:window|is_maximized":
              return fixture.maximized;
            case "plugin:window|is_fullscreen":
              return fixture.fullscreenChanges.at(-1) ?? false;
            case "plugin:window|set_fullscreen":
              if (typeof args.value !== "boolean")
                throw new Error("Invalid fullscreen state");
              fixture.fullscreenChanges.push(args.value);
              return null;
            case "get_autostart_enabled":
              fixture.autostartReads++;
              return fixture.readAutostart?.() ?? false;
            case "set_autostart_enabled":
              if (typeof args.enabled !== "boolean")
                throw new Error("Expected autostart preference");
              fixture.autostartWrites.push(args.enabled);
              if (!fixture.writeAutostart) break;
              return fixture.writeAutostart(args.enabled);
            case "plugin:app|version":
              return appVersion;
            case "plugin:app|tauri_version":
              return "2.0.0";
            case "choose_lan_transfer_source":
              if (
                !remoteAttachment ||
                args.generation !== remoteAttachment.generation
              )
                throw new Error("Unknown shared connection");
              fixture.sharedFileCalls.push("choose");
              if (fixture.sharedFileGate) await fixture.sharedFileGate;
              return { ticket: "17", name: "sample.bin", length: "4" };
            case "read_lan_transfer_sample":
              fixture.sharedFileCalls.push("sample");
              return btoa(
                "ABCD".slice(
                  Number(args.offset),
                  Number(args.offset) + Number(args.length),
                ),
              );
            case "release_lan_transfer_source":
              fixture.sharedFileCalls.push("release:" + String(args.ticket));
              return null;
            case "send_lan_transfer_source":
              fixture.sharedFileCalls.push("send");
              throw {
                code: "PERMISSION_DENIED",
                message: "Access changed",
                retryable: false,
              };
            case "host_attachment":
              if (remoteAttachment) {
                fixture.sharedAttachmentCalls++;
                if (fixture.sharedRetryGate) await fixture.sharedRetryGate;
                if (!remoteReachable)
                  throw {
                    code: "LAN_CONNECTION_UNAVAILABLE",
                    message: "The paired Host cannot be reached",
                    retryable: true,
                  };
                return remoteAttachment;
              }
            // falls through to the local attachment when there is no selected route
            case "host_local_attachment":
              fixture.attachmentCalls++;
              if (hostAvailability === "pending")
                await new Promise<void>((resolve) => hostWaiters.push(resolve));
              if (hostAvailability === "failed") throw startupFailure;
              return hostAttachment;
            case "host_select_lan_route": {
              const route = args.route as LanRoute | null;
              const generation = args.generation as string | null;
              fixture.lanSwitches.push({ generation, route });
              if (fixture.lanChangeGate) await delayLanChange();
              // 断线回收连接后只保留路由。重连会分配新的代次，旧请求不能切换它。
              const activeGeneration = remoteAttachment
                ? remoteReachable
                  ? remoteAttachment.generation
                  : null
                : hostAttachment.generation;
              if (generation !== activeGeneration)
                throw {
                  code: "EPOCH_MISMATCH",
                  message: "Stale connection",
                  retryable: false,
                };
              if (!route) {
                remoteAttachment = undefined;
                return hostAttachment;
              }
              if (
                !lanOwner ||
                route.hostId !== lanOwner.hostId ||
                route.address !== lanOwner.address
              )
                throw {
                  code: "LAN_UNAVAILABLE",
                  message: "Cannot connect",
                  retryable: true,
                };
              remoteAttachment = {
                generation: String(++remoteGeneration),
                lanRoute: route,
                attachment: {
                  ...hostAttachment.attachment,
                  hostId: route.hostId,
                },
              };
              return remoteAttachment;
            }
            case "host_browser_access": {
              if (args.generation !== hostAttachment.generation)
                throw {
                  code: "EPOCH_MISMATCH",
                  message: "Stale connection",
                  retryable: false,
                };
              const intent = args.intent as LocalBrowserAccess;
              if (
                intent.kind !== "status" &&
                intent.expectedRevision != null &&
                intent.expectedRevision !== browserAccess.revision
              )
                throw {
                  code: "BROWSER_ACCESS_CHANGED",
                  message: "Browser access changed",
                  retryable: false,
                };
              if (intent.kind === "pair") {
                const url = "http://127.0.0.1:9240";
                const revision = changeBrowserAccess(intent.mode);
                return {
                  kind: "pairing",
                  revision,
                  mode: intent.mode,
                  entry: {
                    url,
                    pairingCode: "a".repeat(43),
                    clientId: "browser-hidden-fixture",
                  },
                } satisfies BrowserAccessState;
              }
              if (intent.kind === "revoke") changeBrowserAccess(null);
              return browserAccess;
            }
            case "plugin:clipboard-manager|write_text": {
              fixture.copiedLanInfo.push(String(args.text));
              const gate = fixture.clipboardGate;
              delete fixture.clipboardGate;
              if (gate) await gate;
              return null;
            }
            case "plugin:opener|open_url":
              fixture.openedExternalLinks.push(String(args.url));
              return null;
            case "host_takeover_session": {
              if (
                args.generation !== hostAttachment.generation ||
                typeof args.actorId !== "string"
              )
                throw new Error("Unexpected takeover");
              const target = args.target as Query["target"];
              fixture.lanTakeovers.push({ target, actorId: args.actorId });
              if (!activities?.some((item) => item.actorId === args.actorId))
                applyLanControlResult();
              if (fixture.lanChangeGate) await delayLanChange();
              const operationId = "takeover-" + fixture.lanTakeovers.length;
              return {
                ...sentOperation,
                operationId,
                rootOperationId: operationId,
                actionId: "session.takeover",
                target,
                result: {
                  kind: "takeover",
                  value: { affectedOperationIds: ["interrupted"] },
                },
              } satisfies Operation;
            }
            case "host_lan_access": {
              if (args.generation !== hostAttachment.generation)
                throw {
                  code: "EPOCH_MISMATCH",
                  message: "Stale connection",
                  retryable: false,
                };
              const action = args.params as LanAccessParams;
              fixture.lanCommands.push(action);
              if (action.kind === "restoreWrite") applyLanControlResult();
              if (action.kind === "status" && lanStatusFailed)
                throw new Error("LAN status unavailable");
              if (action.kind === "status" && fixture.lanStatusGate) {
                const snapshot = lanAccess;
                const gate = fixture.lanStatusGate;
                delete fixture.lanStatusGate;
                await gate;
                return snapshot;
              }
              if (action.kind !== "status" && fixture.lanChangeGate)
                await delayLanChange();
              if (action.kind === "enable")
                lanAccess = {
                  ...lanAccess,
                  listener: { kind: "listening", address: action.address },
                };
              if (action.kind === "disable")
                lanAccess = { ...lanAccess, listener: { kind: "disabled" } };
              if (action.kind === "setShares" || action.kind === "unpair") {
                const current = lanAccess.peers.find(
                  ({ peer }) => peer.hostId === action.peer.hostId,
                )?.version;
                const expected =
                  action.kind === "unpair"
                    ? action.expected
                    : action.expected?.kind === "paired"
                      ? action.expected.version
                      : undefined;
                if (
                  !action.expected ||
                  current?.pairingId !== expected?.pairingId ||
                  current?.revision !== expected?.revision
                )
                  throw {
                    code: "LAN_PAIRING_CHANGED",
                    message: "Stale pairing",
                    retryable: false,
                  };
                const peers = lanAccess.peers.filter(
                  ({ peer }) => peer.hostId !== action.peer.hostId,
                );
                if (action.kind === "setShares")
                  peers.push({
                    peer: action.peer,
                    shares: action.shares,
                    version: {
                      pairingId:
                        current?.pairingId ?? "paired-" + ++pairingSequence,
                      revision: String(BigInt(current?.revision ?? "0") + 1n),
                    },
                  });
                lanAccess = { ...lanAccess, peers };
              }
              return lanAccess;
            }
            case "host_decide_browser_takeover": {
              if (
                !pendingTakeover ||
                args.generation !== hostAttachment.generation ||
                args.takeoverId !== pendingTakeover.takeoverId ||
                typeof args.approve !== "boolean"
              )
                throw new Error("Invalid browser takeover decision");
              fixture.browserTakeoverDecisions.push({
                takeoverId: pendingTakeover.takeoverId,
                approve: args.approve,
              });
              return null;
            }
            case "claim_transfer_drop":
              if (
                args.generation !== hostAttachment.generation ||
                args.ticket !== "91"
              )
                throw new Error("Invalid drop claim");
              fixture.transferDropClaims.push(args.ticket);
              if (fixture.holdFile) {
                droppedSource = await fixture.holdFile();
                return droppedSource;
              }
              return transferSource ?? null;
            case "choose_file_resource": {
              fixture.filePickerCalls.push({
                role: String(args.role),
                generation: String(args.generation),
                captureNameHint: args.captureNameHint as CaptureNameHint | null,
              });
              if (fixture.holdFile) return fixture.holdFile();
              if (args.role === "captureSource" && fixture.captureSources)
                return fixture.captureSources.shift() ?? null;
              if (
                args.role === "exportJsonlTarget" &&
                fixture.exportJsonlDestination
              )
                return fixture.exportJsonlDestination;
              if (args.role === "captureSource" && captureSource)
                return captureSource;
              if (args.role === "captureSource" && peerOperation)
                return {
                  reference: { ...peerOperation.target, revision: "1" },
                  name: "comparison.swbc",
                  length: "64",
                  mime: "application/octet-stream",
                };
              const protocolTarget =
                args.role === "protocolTarget" ||
                args.role === "protocolReadbackTarget";
              if (
                (args.role === "captureTarget" ||
                  args.role === "captureExistingTarget" ||
                  protocolTarget) &&
                captureTarget
              ) {
                if (protocolTarget && fixture.holdNextProtocolTarget) {
                  fixture.holdNextProtocolTarget = false;
                  return new Promise<SelectedFileResource>((resolve) => {
                    fixture.releaseProtocolTarget = () => {
                      delete fixture.releaseProtocolTarget;
                      resolve(captureTarget);
                    };
                  });
                }
                return captureTarget;
              }
              if (args.role === "certificateSource")
                return certificateSource ?? null;
              if (args.role === "protocolDefinitionSource" && definitionFiles) {
                chosenDefinition = definitionFiles.shift();
                return chosenDefinition?.selected ?? null;
              }
              if (args.role === "protocolDirectory")
                return batchDirectory ?? null;
              if (args.role === "source" && batchSources)
                return batchSources.shift() ?? null;
              if (args.role === "source" && transferSource)
                return transferSource;
              if (args.role === "source" && plugin) {
                if (!fixture.holdPluginFile) return plugin.archive;
                fixture.holdPluginFile = false;
                return new Promise<SelectedFileResource | null>((resolve) => {
                  fixture.finishPluginFile = (picked) => {
                    delete fixture.finishPluginFile;
                    resolve(picked ? plugin.archive : null);
                  };
                });
              }
              if (args.role !== "media") break;
              const selected = fixture.mediaQueue.shift();
              if (!selected) return null;
              fixture.mediaResources[selected.reference.id] = selected;
              fixture.selectedMedia.push(selected.reference);
              persist();
              return {
                reference: selected.reference,
                name: selected.name,
                length: selected.length,
                mime: selected.mime,
              };
            }
            case "media_resolve": {
              const reference = args.reference as ObjectRef;
              const resource = fixture.mediaResources[reference.id];
              if (!resource)
                throw {
                  code: "NOT_FOUND",
                  message: "Unknown fixture media",
                  retryable: false,
                };
              fixture.resolvedMedia.push(reference);
              return {
                ticket: "media-ticket-" + fixture.resolvedMedia.length,
                url: resource.url,
                name: resource.name,
                mime: resource.mime,
              };
            }
            case "media_release":
              fixture.releasedMedia.push(String(args.ticket));
              return null;
            case "host_search_node_market": {
              const market = plugin?.market;
              if (!market)
                throw {
                  code: "MARKET_NOT_CONFIGURED",
                  message: "Missing catalog",
                  retryable: false,
                };
              const params = args.params as NodeMarketSearchParams;
              fixture.marketReads.push(params);
              if (market.searchFailure?.onRead === fixture.marketReads.length)
                throw market.searchFailure.error;
              if (params.after) {
                if (
                  params.after !== market.first.nextAfter ||
                  params.catalogDigest !== market.first.catalogDigest
                )
                  throw new Error("Market continuation lost its snapshot");
                if (market.holdNextPage)
                  await new Promise<void>((resolve) => {
                    fixture.finishMarketPage = resolve;
                  });
                return market.next;
              }
              return market.first;
            }
            case "host_cancel_node_market_install": {
              if (
                !marketOperation ||
                args.operationId !== marketOperation.operationId
              )
                throw new Error("Unexpected market cancellation target");
              fixture.marketCancels.push(marketOperation.operationId);
              const hostId = marketOperation.executionHostId;
              return {
                ...marketOperation,
                operationId: "fixture-market-cancel",
                rootOperationId: "fixture-market-cancel",
                actionId: "operation.cancel",
                target: {
                  kind: "operation",
                  hostId,
                  id: marketOperation.operationId,
                },
                state: "succeeded",
                result: {
                  kind: "cancellation_requested",
                  value: {
                    operationId: marketOperation.operationId,
                    state: "cancel_requested",
                  },
                },
              } satisfies Operation;
            }
            case "host_apply_node_intent": {
              if (!plugin) break;
              const intent = args.intent as LocalNodeIntent;
              fixture.pluginIntents.push(intent);
              if (intent.kind === "install" && fixture.holdPluginInstall) {
                fixture.holdPluginInstall = false;
                await new Promise<void>((resolve) => {
                  fixture.finishPluginInstall = () => {
                    delete fixture.finishPluginInstall;
                    resolve();
                  };
                });
              }
              if (intent.kind === "install" && fixture.pluginInstallFailure)
                throw {
                  code: "INVALID_ARGUMENT",
                  message: plugin.installation.archiveSha256,
                  retryable: false,
                };
              if (
                (intent.kind === "setEnabled" &&
                  fixture.pluginEnableFailure === "terminal") ||
                (intent.kind === "uninstall" && plugin.uninstallBusy)
              ) {
                const { result: _result, ...base } = sentOperation;
                const operationId =
                  "fixture-plugin-" + intent.kind + "-failure";
                const hostId = base.executionHostId;
                const running: Operation = {
                  ...base,
                  operationId,
                  rootOperationId: operationId,
                  actionId: "node.packages." + intent.kind,
                  target: { kind: "host", hostId, id: hostId },
                  state: "running",
                };
                failedPluginOperation = {
                  ...running,
                  revision: "2",
                  state: "failed",
                  error:
                    intent.kind === "uninstall"
                      ? {
                          code: "HOST_BUSY",
                          message: "private package path",
                          retryable: true,
                          ...(plugin.uninstallBusy === "loaded"
                            ? {
                                details: {
                                  component: "nodePackage",
                                  reason: "installationCodeStillLoaded",
                                },
                              }
                            : {}),
                        }
                      : {
                          code: "PERMISSION_DENIED",
                          message: "private signing details",
                          retryable: false,
                          details: { reason: "productSourceKey" },
                        },
                };
                if (!broadcastOperation(failedPluginOperation))
                  throw new Error(
                    "Missing plugin operation projection subscriber",
                  );
                return running;
              }
              if (intent.kind === "setEnabled" && fixture.pluginEnableFailure)
                throw {
                  code: "NODE_RUNTIME_MISSING",
                  message: "private runtime path",
                  retryable: false,
                };
              if (
                intent.kind === "approveSource" ||
                intent.kind === "revokeSource"
              ) {
                if (intent.expectedRevision !== String(sourceRevision))
                  throw new Error("Unexpected source revision");
                const { source, keyId, publicKeySha256 } = intent.params;
                const current = pluginSources.find(
                  (key) => key.source === source && key.keyId === keyId,
                );
                let key: NodePackageSourceKey;
                if (intent.kind === "approveSource") {
                  if (current)
                    throw new Error("Unexpected duplicate test source");
                  key = { ...intent.params, approved: true };
                  pluginSources.push(key);
                } else {
                  if (
                    !current?.approved ||
                    current.publicKeySha256 !== publicKeySha256
                  )
                    throw new Error("Unexpected source identity");
                  current.approved = false;
                  key = current;
                }
                const operationId = "fixture-source-" + ++sourceRevision;
                const hostId = sentOperation.executionHostId;
                return {
                  ...sentOperation,
                  state: "succeeded",
                  operationId,
                  rootOperationId: operationId,
                  actionId:
                    intent.kind === "approveSource"
                      ? "node.sources.approveKey"
                      : "node.sources.revokeKey",
                  target: { kind: "host", hostId, id: hostId },
                  result: {
                    kind: "node_source_changed",
                    value: {
                      revision: String(sourceRevision),
                      key: { ...key },
                    },
                  },
                } satisfies Operation;
              }
              if (intent.expectedRevision !== String(pluginRevision))
                throw new Error("Unexpected plugin revision");
              const candidate = plugin.replacement ?? plugin.installation;
              const { archiveSha256 } = plugin.installation;
              if (intent.kind === "marketInstall") {
                const market = plugin.market;
                if (
                  !market ||
                  intent.params.catalogDigest !== market.first.catalogDigest ||
                  intent.params.packageId !== candidate.manifest.id ||
                  intent.params.version !== candidate.manifest.version ||
                  intent.params.archiveSha256 !== candidate.archiveSha256
                )
                  throw new Error("Unexpected market release");
                const hostId = sentOperation.executionHostId;
                const operationId = "fixture-market-install";
                const current = {
                  ...sentOperation,
                  operationId,
                  rootOperationId: operationId,
                  actionId: "node.market.install",
                  target: { kind: "host", hostId, id: hostId },
                  executionMode: "independent",
                } as const;
                if (market.holdInstall) {
                  const { result: _result, ...running } = current;
                  marketOperation = { ...running, state: "running" };
                } else {
                  plugin.installation = candidate;
                  pluginSummary = summarizePlugin(plugin.installation);
                  marketOperation = {
                    ...current,
                    state: "succeeded",
                    result: {
                      kind: "node_package_installed",
                      value: {
                        revision: String(++pluginRevision),
                        package: pluginSummary,
                      },
                    },
                  };
                }
                return marketOperation;
              }
              if (intent.kind === "install") {
                plugin.installation = candidate;
                pluginSummary = summarizePlugin({
                  ...plugin.installation,
                  enabled: false,
                  executionTrust: null,
                });
              } else {
                if (
                  !pluginSummary ||
                  !("archiveSha256" in intent.params) ||
                  intent.params.archiveSha256 !== archiveSha256
                )
                  throw new Error("Unexpected plugin archive");
                if (
                  intent.kind === "uninstall" &&
                  intent.params.id !== pluginSummary.id
                )
                  throw new Error("Unexpected uninstall target");
                if (intent.kind === "confirmExecutionTrust")
                  pluginSummary.executionApproved = true;
                if (intent.kind === "setEnabled")
                  pluginSummary.enabled = intent.params.enabled;
                if (intent.kind === "revokeExecutionTrust") {
                  pluginSummary.executionApproved = false;
                  pluginSummary.enabled = false;
                }
              }
              if (
                plugin.sessionAction &&
                pluginSummary.id === plugin.installation.manifest.id
              ) {
                const action =
                  plugin.installation.manifest.contributes.actions.find(
                    (item) =>
                      item.actionId === plugin.sessionAction &&
                      item.targetKinds.includes("session"),
                  );
                if (!action) throw new Error("Missing fixture session action");
                const available =
                  intent.kind !== "uninstall" &&
                  pluginSummary.enabled &&
                  pluginSummary.executionApproved &&
                  pluginSummary.sourceVerified;
                setCatalogAction(action, available);
              }
              const revision = String(++pluginRevision);
              const operationId = "fixture-plugin-operation-" + revision;
              const hostId = sentOperation.executionHostId;
              const result: Operation["result"] =
                intent.kind === "uninstall"
                  ? {
                      kind: "node_package_uninstalled",
                      value: { revision, ...intent.params },
                    }
                  : {
                      kind:
                        intent.kind === "install"
                          ? "node_package_installed"
                          : "node_package_changed",
                      value: { revision, package: pluginSummary },
                    };
              if (intent.kind === "uninstall") pluginSummary = undefined;
              return {
                ...sentOperation,
                state: "succeeded",
                operationId,
                rootOperationId: operationId,
                actionId: "node.packages." + intent.kind,
                target: { kind: "host", hostId, id: hostId },
                result,
              };
            }
            case "host_open_node_view": {
              const view = plugin?.installation.manifest.contributes.views.find(
                (item) => item.id === args.viewId,
              );
              if (
                !view ||
                view.feed !== "derived" ||
                args.operationId !== "fixture-derived-" + view.actionId
              )
                break;
              fixture.openedNodeViews.push({
                id: view.id,
                presentation: args.presentation,
              });
              return "fixture-view";
            }
            case "host_apply_document_intent": {
              const intent = args.intent as LocalDocumentIntent;
              if (
                intent.kind === "workspaceSave" ||
                intent.kind === "deviceRebind"
              ) {
                const workspaceId =
                  intent.workspaceId ?? workspaceState.scope.target.id;
                const base = workspaceDocuments.get(workspaceId) ?? {
                  scope: {
                    scopeId: `workspace:${workspaceId}`,
                    target: {
                      ...workspaceState.scope.target,
                      id: workspaceId,
                    },
                  },
                  document: {
                    revision: "0",
                    value: currentWorkspace.document.value,
                  },
                };
                if (intent.expectedRevision !== base.document.revision)
                  throw { code: "CONFLICT" };
                let value: WorkspaceDocument;
                if (intent.kind === "deviceRebind") {
                  const { deviceId, bindingId, expectedDevice } = intent.params;
                  const device = hostQueryResults[
                    "device.list"
                  ].value.devices.find((entry) => entry.deviceId === deviceId);
                  if (
                    !device ||
                    device.systemName !== expectedDevice?.systemName ||
                    JSON.stringify(device.fingerprint) !==
                      JSON.stringify(expectedDevice.fingerprint)
                  )
                    throw { code: "REBIND_TARGET_CHANGED" };
                  value = {
                    ...base.document.value,
                    bindings: base.document.value.bindings.map((binding) =>
                      binding.bindingId === bindingId
                        ? {
                            ...binding,
                            deviceId,
                            portName: device.systemName,
                            fingerprint: device.fingerprint,
                          }
                        : binding,
                    ),
                  };
                } else value = intent.params.value as WorkspaceDocument;
                if (base.document.value.archived)
                  throw { code: "WORKSPACE_DELETED" };
                if (value.archived && workspaceId === "default")
                  throw { code: "INVALID_ARGUMENT" };
                fixture.workspaceWrites.push(value);
                currentWorkspace = {
                  ...base,
                  document: {
                    revision: String(BigInt(base.document.revision) + 1n),
                    value,
                  },
                };
                workspaceDocuments.set(
                  currentWorkspace.scope.target.id,
                  currentWorkspace,
                );
                persist();
                return {
                  ...sentOperation,
                  operationId:
                    "workspace-" + currentWorkspace.document.revision,
                  rootOperationId:
                    "workspace-" + currentWorkspace.document.revision,
                  actionId:
                    intent.kind === "deviceRebind"
                      ? "device.rebind"
                      : "workspace.save",
                  target: currentWorkspace.scope.target,
                  result: { kind: "workspace", value: currentWorkspace },
                };
              }
              if (intent.kind !== "settingsSave") break;
              if (fixture.holdSettingsSave) {
                fixture.holdSettingsSave = false;
                await new Promise<void>((resolve) => {
                  fixture.resumeSettingsSave = resolve;
                });
                delete fixture.resumeSettingsSave;
              }
              return saveSettings(
                intent.params.value as SharedSettings,
                intent.expectedRevision,
              );
            }
            case "host_connect_device":
              fixture.connectCalls.push(String(args.deviceId));
              fixture.connectRequests.push({
                deviceId: String(args.deviceId),
                params: args.params,
              });
              if (fixture.connectGate) await fixture.connectGate;
              if (currentConnectFailure) throw currentConnectFailure;
              if (
                watchSessionChanges &&
                args.deviceId === openedSession.deviceId
              ) {
                exposeSessionScope();
                if (currentSession.state === "disconnected") {
                  if (fixture.reopenGate) await fixture.reopenGate;
                  const reply = fixture.reopenResponses?.shift();
                  if (reply && reply !== "open") throw reply;
                  if (reply === "open") {
                    fixture.publishSession({
                      ...openedSession,
                      sessionEpoch: String(
                        BigInt(currentSession.sessionEpoch) + 1n,
                      ),
                      revision: String(BigInt(currentSession.revision) + 1n),
                    });
                  }
                }
                return currentSession;
              }
              return secondSession?.deviceId === args.deviceId
                ? secondSession
                : openedSession;
            case "host_raw_request":
            case "host_request": {
              const request = args.request as RpcRequest;
              if (
                remoteAttachment &&
                args.generation === remoteAttachment.generation &&
                request.method === "action.query" &&
                request.params.actionId !== "stream.credit" &&
                request.params.actionId !== "lan.recordings" &&
                request.params.actionId !== "capture.tail" &&
                !lanReplayQuery(request.params) &&
                !(
                  request.params.actionId === "action.check" &&
                  (request.params.params.actionId === "capture.tail" ||
                    (automation &&
                      request.params.params.actionId ===
                        automation.action.actionId &&
                      request.params.target.id === sharedSession.sessionId))
                )
              ) {
                const query = request.params;
                fixture.hostQueries.push(query.actionId);
                if (
                  query.actionId === "session.get" &&
                  secondSession?.sessionId === query.target.id
                )
                  return {
                    ok: true,
                    result: { kind: "session", value: secondSession },
                  };
                fixture.queryInputs.push(query);
                switch (query.actionId) {
                  case "catalog.list":
                    return {
                      ok: true,
                      result: hostQueryResults["catalog.list"],
                    };
                  case "device.list":
                    return {
                      ok: true,
                      result: {
                        kind: "devices",
                        value: fixture.sharedDirectory,
                      },
                    };
                  case "session.get":
                    if (
                      automation &&
                      query.target.id === sharedSession.sessionId &&
                      query.target.sessionEpoch === sharedSession.sessionEpoch
                    )
                      return {
                        ok: true,
                        result: { kind: "session", value: sharedSession },
                      };
                    break;
                  case "session.metrics":
                    if (
                      observationProfile &&
                      lanOwner?.observedMonoNs &&
                      query.target.hostId === sharedDevice.hostId &&
                      query.target.sessionEpoch ===
                        sharedSession.sessionEpoch &&
                      query.target.id === sharedSession.sessionId
                    )
                      return {
                        ok: true,
                        result: {
                          kind: "session_metrics",
                          value: {
                            ...observationProfile.metrics,
                            sessionId: sharedSession.sessionId,
                            sessionEpoch: sharedSession.sessionEpoch,
                            observedMonoNs: lanOwner.observedMonoNs,
                          },
                        },
                      };
                    throw new Error("Unexpected remote metrics target");
                  case "lan.recording.operations":
                    return {
                      ok: true,
                      result: {
                        kind: "lan_recording_operations",
                        value: {
                          operations: lanRecordingOperation
                            ? [lanRecordingOperation]
                            : [],
                        },
                      },
                    };
                  case "operation.input":
                  case "operation.get": {
                    const operation = sharedWrites.get(
                      String(query.params.operationId),
                    );
                    if (
                      !operation ||
                      !sharedHistoryReadable() ||
                      query.target.hostId !== sharedDevice.hostId
                    )
                      break;
                    if (query.actionId === "operation.get")
                      return {
                        ok: true,
                        result: {
                          kind: "operation",
                          value: {
                            operation:
                              deferredManualSend?.operationId ===
                              operation.operationId
                                ? manualSendSnapshot(deferredManualSend)
                                : operation,
                          },
                        },
                      };
                    if (
                      command !== "host_raw_request" ||
                      query.target.kind !== "host" ||
                      query.target.id !== sharedDevice.hostId ||
                      operation.result?.kind !== "tx"
                    )
                      break;
                    await waitForHistoryRead();
                    return {
                      ok: true,
                      result: {
                        kind: "operation_input",
                        value: {
                          kind: "tx",
                          value: {
                            bytesBase64: operation.result.value.bytesBase64,
                            writeWaitMs: "100",
                          },
                        },
                      },
                    };
                  }
                  case "action.check":
                    if (
                      query.params.actionId === "operation.input" ||
                      query.params.actionId === "operation.get"
                    ) {
                      const input = query.params.params;
                      if (
                        !input ||
                        typeof input !== "object" ||
                        !("operationId" in input) ||
                        !sharedWrites.has(String(input.operationId)) ||
                        query.target.id !== sharedDevice.hostId
                      )
                        break;
                      return {
                        ok: true,
                        result: {
                          kind: "action_check",
                          value: {
                            actionId: query.params.actionId,
                            target: query.target,
                            allowed: sharedHistoryReadable(),
                          },
                        },
                      };
                    }
                    if (
                      query.params.actionId === "session.tx" &&
                      query.target.id === sharedSession.sessionId &&
                      query.target.sessionEpoch === sharedSession.sessionEpoch
                    ) {
                      const params = query.params.params;
                      const fileProbe =
                        params &&
                        typeof params === "object" &&
                        "bytesBase64" in params &&
                        params.bytesBase64 === "AA==" &&
                        "writeWaitMs" in params &&
                        params.writeWaitMs === "1000";
                      if (!fileProbe) {
                        fixture.sharedTxChecks++;
                        if (fixture.sharedWriteGate)
                          await fixture.sharedWriteGate;
                      }
                      return {
                        ok: true,
                        result: {
                          kind: "action_check",
                          value: {
                            actionId: "session.tx",
                            target: query.target,
                            allowed: fixture.sharedWriteAllowed,
                          },
                        },
                      };
                    }
                    if (
                      [
                        "lan.recording.start",
                        "capture.status",
                        "capture.stop",
                      ].includes(String(query.params.actionId))
                    )
                      return {
                        ok: true,
                        result: {
                          kind: "action_check",
                          value: {
                            actionId: query.params.actionId,
                            target: query.target,
                            allowed: lanRecordingAllowed,
                          },
                        },
                      };
                    break;
                  case "capture.status":
                    if (fixture.failLanStatusRead)
                      return {
                        ok: false,
                        error: {
                          code: "IO",
                          message: "Private status I/O failure",
                          retryable: true,
                        },
                      };
                    if (lanRecordingAllowed && lanRecordingOperation)
                      return {
                        ok: true,
                        result: {
                          kind: "capture_status",
                          value: lanRecordingStatus(
                            lanRecordingOperation.state === "succeeded",
                          ),
                        },
                      };
                    break;
                  case "state.scopes":
                    return {
                      ok: true,
                      result: {
                        kind: "scopes",
                        value: { scopes: [sharedScope, sharedActivityScope] },
                      },
                    };
                  case "state.snapshot":
                    if (query.params.scopeId === sharedActivityScope.scopeId) {
                      const { hostId, instanceEpoch } =
                        remoteAttachment.attachment;
                      const revision = String(sharedActivityRevision);
                      return {
                        ok: true,
                        result: {
                          kind: "snapshot",
                          value: {
                            hostId,
                            instanceEpoch,
                            revision,
                            state: sharedActivity,
                            cursor: {
                              hostId,
                              instanceEpoch,
                              scopeId: sharedActivityScope.scopeId,
                              position: revision,
                            },
                          },
                        },
                      };
                    }
                    if (query.params.scopeId === sharedScope.scopeId) {
                      const { hostId, instanceEpoch } =
                        remoteAttachment.attachment;
                      return {
                        ok: true,
                        result: {
                          kind: "snapshot",
                          value: {
                            hostId,
                            instanceEpoch,
                            revision: sharedSession.revision,
                            cursor: {
                              hostId,
                              instanceEpoch,
                              scopeId: sharedScope.scopeId,
                              position: "0",
                            },
                            state: sharedSession,
                          },
                        },
                      };
                    }
                    break;
                  case "stream.cursor":
                    if (query.target.id === sharedSession.sessionId)
                      return {
                        ok: true,
                        result: {
                          kind: "stream_cursor",
                          value: {
                            target: query.target,
                            cursor: {
                              hostId: remoteAttachment.attachment.hostId,
                              instanceEpoch:
                                remoteAttachment.attachment.instanceEpoch,
                              scopeId: "raw:shared-session:1",
                              position: "0",
                            },
                          },
                        },
                      };
                    break;
                  case "stream.read":
                    if (query.target.id === sharedSession.sessionId)
                      return {
                        ok: true,
                        result: {
                          kind: "stream_read",
                          value: {
                            events: [],
                            nextEventSeq: "1",
                            hasMore: false,
                          },
                        },
                      };
                    break;
                }
                return {
                  ok: false,
                  error: {
                    code: "PERMISSION_DENIED",
                    message: "Unavailable for shared serial",
                    retryable: false,
                  },
                };
              }
              if (request.method === "action.invoke")
                fixture.invocations.push(request.params);
              if (request.method === "action.invoke") {
                const call = request.params;
                if (
                  plugin &&
                  plugin.installation.manifest.contributes.views.some(
                    (view) =>
                      view.feed === "derived" &&
                      view.actionId === call.actionId,
                  )
                ) {
                  const { manifest, archiveSha256 } = plugin.installation;
                  if (call.executionMode !== "independent")
                    throw new Error("Expected independent chart sampling");
                  const operationId = "fixture-derived-" + call.actionId;
                  const operation: Operation = {
                    ...sentOperation,
                    result: undefined,
                    operationId,
                    rootOperationId: operationId,
                    requestId: call.requestId,
                    actionId: call.actionId,
                    target: call.target,
                    executionMode: call.executionMode,
                    state: plugin.queueView ? "queued" : "running",
                    dependencies: [
                      {
                        id: manifest.id,
                        version: manifest.version,
                        digest: archiveSha256,
                      },
                    ],
                    owner: {
                      kind: "plugin",
                      id: manifest.id,
                      version: manifest.version,
                    },
                  };
                  if (plugin.queueView) {
                    publishedOperations.set(operationId, operation);
                    fixture.queuedView = operation;
                  }
                  return { ok: true, result: { operation } };
                }
                const script = startupScripts.find(
                  ({ reference }) => reference.actionId === call.actionId,
                );
                if (script && call.workspaceStartup) {
                  const { packageId, version } = script.reference;
                  const operationId = "fixture-startup-" + call.requestId;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId,
                        rootOperationId: operationId,
                        result: undefined,
                        requestId: call.requestId,
                        actionId: call.actionId,
                        target: call.target,
                        executionMode: call.executionMode,
                        state: "succeeded",
                        owner: { kind: "plugin", id: packageId, version },
                      },
                    },
                  };
                }
                if (
                  observationProfile &&
                  (call.actionId === "session.break" ||
                    call.actionId === "tx.drain" ||
                    call.actionId === "tx.waitBoundary")
                ) {
                  if (
                    (currentSession.readOnly &&
                      call.actionId !== "tx.waitBoundary") ||
                    call.target.sessionId !== currentSession.sessionId ||
                    call.target.sessionEpoch !== currentSession.sessionEpoch ||
                    call.expectedRevision !== currentSession.revision ||
                    call.executionMode !== "interactive" ||
                    (call.actionId === "session.break" &&
                      call.params.durationMs !== "60000")
                  )
                    throw new Error("Unexpected session control request");
                  const operationId =
                    call.actionId === "session.break"
                      ? "fixture-break"
                      : "fixture-wait-" + fixture.invocations.length;
                  fixture.controlOperation = {
                    ...sentOperation,
                    operationId,
                    rootOperationId: operationId,
                    requestId: call.requestId,
                    executionMode: call.executionMode,
                    actionId: call.actionId,
                    target: call.target,
                    state: "running",
                    revision: "1",
                    result: undefined,
                    settledAt: undefined,
                  };
                  return {
                    ok: true,
                    result: { operation: fixture.controlOperation },
                  };
                }
                if (
                  call.actionId === "operation.cancel" &&
                  fixture.controlOperation?.state === "running" &&
                  call.target.kind === "operation" &&
                  call.target.id === fixture.controlOperation.operationId
                ) {
                  fixture.controlOperation = {
                    ...fixture.controlOperation,
                    state: "cancel_requested",
                    revision: "2",
                  };
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId: "cancel-" + call.target.id,
                        rootOperationId: "cancel-" + call.target.id,
                        actionId: call.actionId,
                        target: call.target,
                        requestId: call.requestId,
                        executionMode: call.executionMode,
                        result: {
                          kind: "cancellation_requested",
                          value: {
                            operationId: call.target.id,
                            state: "cancel_requested",
                          },
                        },
                      },
                    },
                  };
                }
                if (
                  call.actionId === "session.configure" &&
                  fixture.configurationReply
                ) {
                  if (
                    currentSession.readOnly ||
                    call.expectedRevision !== currentSession.revision ||
                    call.target.sessionId !== currentSession.sessionId ||
                    call.target.sessionEpoch !== currentSession.sessionEpoch
                  )
                    throw new Error("Unexpected configuration target");
                  await fixture.configurationReply;
                  const operationId = "configure-" + fixture.invocations.length;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId,
                        rootOperationId: operationId,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        target: call.target,
                        executionMode: call.executionMode,
                        state: "cancelled",
                        result: undefined,
                      },
                    },
                  };
                }
                if (call.actionId === "session.purge" && observationProfile) {
                  const { direction, scope } = call.params;
                  if (
                    currentSession.readOnly ||
                    call.expectedRevision !== currentSession.revision ||
                    call.target.sessionId !== currentSession.sessionId ||
                    call.target.sessionEpoch !== currentSession.sessionEpoch ||
                    !["rx", "tx", "both"].includes(String(direction)) ||
                    !["application", "driver", "both"].includes(String(scope))
                  )
                    throw new Error("Unexpected queue purge");
                  await fixture.purgeGate;
                  const operationId = "purge-" + fixture.invocations.length;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId,
                        rootOperationId: operationId,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        target: call.target,
                        executionMode: call.executionMode,
                        result: {
                          kind: "purged",
                          value: {
                            direction,
                            scope,
                            outcome: "unknown",
                            affectedOperationIds: [],
                            ranges: [],
                            unknownExtent: true,
                          },
                        },
                      },
                    },
                  };
                }
                if (call.actionId === "session.control" && observationProfile) {
                  const { line, value } = call.params;
                  if (
                    currentSession.readOnly ||
                    call.target.sessionId !== currentSession.sessionId ||
                    call.target.sessionEpoch !== currentSession.sessionEpoch ||
                    call.expectedRevision !== currentSession.revision ||
                    (line !== "dtr" && line !== "rts") ||
                    typeof value !== "boolean"
                  )
                    throw new Error("Unexpected output line request");
                  const operationId = "line-" + fixture.invocations.length;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        acceptedAt: new Date(
                          Date.parse(sentOperation.acceptedAt) +
                            100 * fixture.invocations.length,
                        ).toISOString(),
                        operationId,
                        rootOperationId: operationId,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        target: call.target,
                        executionMode: call.executionMode,
                        result: {
                          kind: "control",
                          value: {
                            line,
                            requested: value,
                            actual: fixture.controlReadback ?? value,
                            status: "confirmed",
                          },
                        },
                      },
                    },
                  };
                }
                if (call.actionId === "session.terminalSize") {
                  const { kind, cols, rows } = call.params;
                  if (
                    currentSession.readOnly ||
                    call.target.sessionEpoch !== currentSession.sessionEpoch ||
                    call.expectedRevision !== currentSession.revision ||
                    (kind !== "probe" &&
                      (kind !== "resize" ||
                        typeof cols !== "number" ||
                        typeof rows !== "number"))
                  )
                    throw new Error("Unexpected PTY control");
                  const operationId = "pty-size-" + fixture.invocations.length;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId,
                        rootOperationId: operationId,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        target: call.target,
                        executionMode: call.executionMode,
                        result: {
                          kind: "terminal_size",
                          value:
                            kind === "probe"
                              ? { cols: 0, rows: 0 }
                              : { cols, rows },
                        },
                      },
                    },
                  };
                }
                if (call.actionId === "session.annotate") {
                  const { eventSeq, text } = call.params;
                  if (
                    currentSession.readOnly ||
                    typeof eventSeq !== "string" ||
                    typeof text !== "string"
                  )
                    throw new Error("Unexpected annotation request");
                  fixture.sessionAnnotations.push({
                    actorId: call.actorId,
                    eventSeq,
                    text,
                  });
                  const operationId =
                    "annotation-" + fixture.sessionAnnotations.length;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId,
                        rootOperationId: operationId,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        target: call.target,
                        executionMode: call.executionMode ?? "independent",
                        result: {
                          kind: "session_annotated",
                          value: { eventSeq },
                        },
                      },
                    },
                  };
                }
                if (
                  watchSessionChanges &&
                  call.actionId === "session.close" &&
                  (currentSession.state === "disconnected" ||
                    (currentSession.state === "open" &&
                      fixture.holdOpenSessionClose))
                ) {
                  if (
                    fixture.finishSessionClose ||
                    call.target.sessionId !== currentSession.sessionId ||
                    call.target.sessionEpoch !== currentSession.sessionEpoch
                  )
                    throw new Error("Unexpected session close");
                  await new Promise<void>((resolve) => {
                    fixture.finishSessionClose = resolve;
                  });
                  fixture.finishSessionClose = undefined;
                  fixture.publishSession({
                    ...currentSession,
                    state: "closing",
                    txGate: "closing",
                    revision: String(BigInt(currentSession.revision) + 1n),
                  });
                  const closed: SessionSnapshot = {
                    ...currentSession,
                    state: "closed",
                    txGate: "disconnected",
                    revision: String(BigInt(currentSession.revision) + 1n),
                  };
                  fixture.publishSession(closed);
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        operationId: "fixture-close",
                        rootOperationId: "fixture-close",
                        target: call.target,
                        result: { kind: "session", value: closed },
                      },
                    },
                  };
                }
                if (
                  lanOwner &&
                  replayOperation &&
                  remoteAttachment &&
                  args.generation === remoteAttachment.generation &&
                  call.actionId === "replay.open"
                ) {
                  lanReplayOperation = {
                    ...replayOperation,
                    executionHostId: call.hostId,
                    actorId: call.actorId,
                    target: call.target,
                    requestId: call.requestId,
                    executionMode: "independent",
                  };
                  const {
                    result: _result,
                    settledAt: _settledAt,
                    ...accepted
                  } = lanReplayOperation;
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...accepted,
                        state: "queued",
                        revision: "1",
                      },
                    },
                  };
                }
                if (
                  call.actionId === "lan.recording.start" &&
                  remoteAttachment &&
                  args.generation === remoteAttachment.generation
                ) {
                  if (!lanRecordingAllowed)
                    return {
                      ok: false,
                      error: {
                        code: "PERMISSION_DENIED",
                        message: "Recording not shared",
                        retryable: false,
                      },
                    };
                  const operationId = "owner-lan-recording";
                  lanRecordingOperation = {
                    ...sentOperation,
                    operationId,
                    rootOperationId: operationId,
                    executionHostId: call.target.hostId,
                    actorId: remoteAttachment.attachment.actorId,
                    actionId: call.actionId,
                    requestId: call.requestId,
                    target: call.target,
                    executionMode: "independent",
                    settledAt: undefined,
                    revision: "2",
                    state: "running",
                    result: {
                      kind: "reference",
                      value: {
                        resultRef: lanRecordingStatus(false).captureRef,
                      },
                    },
                  };
                  return {
                    ok: true,
                    result: { operation: lanRecordingOperation },
                  };
                }
                if (
                  call.actionId === "capture.stop" &&
                  lanRecordingOperation &&
                  remoteAttachment &&
                  args.generation === remoteAttachment.generation
                ) {
                  lanStopRequested = true;
                  const operationId = "owner-lan-recording-stop";
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId,
                        rootOperationId: operationId,
                        executionHostId: call.target.hostId,
                        actorId: remoteAttachment.attachment.actorId,
                        actionId: call.actionId,
                        requestId: call.requestId,
                        target: call.target,
                        executionMode: "independent",
                        state: "succeeded",
                        result: {
                          kind: "capture_status",
                          value: lanRecordingStatus(false),
                        },
                      },
                    },
                  };
                }
                const report = deviceFilesReports[call.actionId];
                if (report) {
                  const operationId = `fixture-device-file-${deviceFileResults.size + 1}`;
                  const fileRef = {
                    kind: "plugin_result",
                    hostId: call.target.hostId,
                    id: operationId,
                    revision: "1",
                  };
                  const operation: Operation = {
                    ...sentOperation,
                    operationId,
                    rootOperationId: operationId,
                    actionId: call.actionId,
                    target: call.target,
                    revealTarget: call.revealTarget,
                    requestId: call.requestId,
                    executionMode: call.executionMode ?? "independent",
                    state: "succeeded",
                    result: {
                      kind: "reference",
                      value: { resultRef: fileRef },
                    },
                  };
                  const file = {
                    ...report,
                    fileRef,
                    offset: "0",
                    nextOffset: report.totalBytes,
                    atEnd: true,
                  };
                  deviceFileResults.set(operationId, { operation, file });
                  if (fixture.failDeviceFileRead === "operation")
                    return {
                      ok: true,
                      result: {
                        operation: {
                          ...operation,
                          state: "queued",
                          result: undefined,
                        },
                      },
                    };
                  return { ok: true, result: { operation } };
                }
              }
              if (transferSource && request.method === "action.invoke") {
                const call = request.params;
                if (call.actionId === "transfer.file") {
                  transferCall = call;
                  sourceRead = "0";
                  transferOperation = {
                    ...sentOperation,
                    operationId: "fixture-file-transfer",
                    rootOperationId: "fixture-file-transfer",
                    actionId: call.actionId,
                    target: call.target,
                    requestId: call.requestId,
                    executionMode: call.executionMode ?? "independent",
                    state: "running",
                    settledAt: undefined,
                    result: {
                      kind: "file_transfer",
                      value: {
                        requested: String(call.params.length),
                        accepted: "0",
                        unknown: "0",
                        peerAcknowledged: false,
                        receiptsRef: {
                          hostId: call.target.hostId,
                          kind: "transfer_receipts",
                          id: "fixture-file-transfer",
                        },
                      },
                    },
                  };
                  return { ok: true, result: { operation: transferOperation } };
                }
                if (
                  call.actionId === "operation.cancel" &&
                  transferOperation?.operationId === call.target.id
                ) {
                  fixture.setTransferProgress(
                    transferOperation.result?.kind === "file_transfer"
                      ? transferOperation.result.value.accepted
                      : "0",
                    transferOperation.result?.kind === "file_transfer"
                      ? transferOperation.result.value.unknown
                      : "0",
                    "cancel_requested",
                  );
                  return {
                    ok: true,
                    result: {
                      operation: {
                        ...sentOperation,
                        operationId: "fixture-file-cancel",
                        rootOperationId: "fixture-file-cancel",
                        actionId: call.actionId,
                        target: call.target,
                        requestId: call.requestId,
                        executionMode: call.executionMode ?? "independent",
                        result: {
                          kind: "cancellation_requested",
                          value: {
                            operationId: call.target.id,
                            state: "cancel_requested",
                          },
                        },
                      },
                    },
                  };
                }
              }

              if (
                peerOperation &&
                request.method === "action.invoke" &&
                request.params.actionId === "replay.open" &&
                request.params.target.id === peerOperation.target.id
              )
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...peerOperation,
                      requestId: request.params.requestId,
                    },
                  },
                };
              if (
                framing &&
                nextFramingResult &&
                request.method === "action.invoke" &&
                (request.params.actionId === framing.action.actionId ||
                  framing.additionalActions?.some(
                    (entry) => entry.actionId === request.params.actionId,
                  ))
              ) {
                if (fixture.denyNextFraming) {
                  fixture.denyNextFraming = false;
                  return {
                    ok: false,
                    error: {
                      code: "PERMISSION_DENIED",
                      message: "Action denied",
                      retryable: false,
                    },
                  };
                }
                const held = holdFraming;
                holdFraming = false;
                const page = nextFramingResult;
                nextFramingResult = followingFramingResults.shift() ?? page;
                const operationId = held
                  ? "held-framing-operation"
                  : page.fileRef.id;
                if (!held) framingResults.set(operationId, page);
                framingOperation = {
                  ...sentOperation,
                  operationId,
                  rootOperationId: operationId,
                  actionId: request.params.actionId,
                  dependencies: framing.dependencies,
                  target: request.params.target,
                  executionMode: request.params.executionMode ?? "independent",
                  requestId: request.params.requestId,
                  state: held ? "running" : sentOperation.state,
                  settledAt: held ? undefined : sentOperation.settledAt,
                  result: held
                    ? undefined
                    : {
                        kind: "reference",
                        value: { resultRef: page.fileRef },
                      },
                };
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...framingOperation,
                      state: "queued",
                      result: undefined,
                    },
                  },
                };
              }
              if (
                automation &&
                request.method === "action.invoke" &&
                request.params.actionId === automation.action.actionId
              ) {
                const call = request.params;
                if (
                  remoteAttachment &&
                  args.generation === remoteAttachment.generation
                )
                  return {
                    ok: false,
                    error: {
                      code: "PERMISSION_DENIED",
                      message: "Shared task not admitted",
                      retryable: false,
                    },
                  };
                if (call.actionId.endsWith(".monitor")) {
                  await holdRuleReply("admission");
                  const operationId = "fixture-monitor";
                  automationOperation = {
                    ...sentOperation,
                    operationId,
                    rootOperationId: operationId,
                    actionId: call.actionId,
                    target: call.target,
                    requestId: call.requestId,
                    executionMode: call.executionMode ?? "independent",
                    state: "running",
                    settledAt: undefined,
                    result: undefined,
                  };
                  return {
                    ok: true,
                    result: { operation: automationOperation },
                  };
                }
                const sequence = call.actionId.endsWith(".sequence");
                const sqlite = call.actionId === sqliteWatch;
                const rule = sqlite || call.actionId.endsWith(".rule");
                const calendar = call.actionId.endsWith(".calendar");
                const loopback = call.actionId.endsWith(".loopback");
                const connection = call.actionId.endsWith(".connect");
                const waitingToArm =
                  calendar && automation.calendarInitiallyQueued;
                const retry = sequence && automation.sequenceRetry;
                const suite = sequence
                  ? automation.sequenceSuiteOutcomes
                  : undefined;
                const failed = suite?.[suiteCase] === "failed";
                const written = suite?.[suiteCase] === "written";
                const count = connection
                  ? (automation.connectionReport?.steps.length ?? 1)
                  : rule
                    ? 1
                    : sequence
                      ? retry || suite
                        ? 1
                        : 4
                      : calendar
                        ? (call.params.count ?? 1)
                        : call.params.count;
                if (typeof count !== "number")
                  throw new Error("Expected automation count");
                const id = suite
                  ? "suite-case-" + ++suiteCase
                  : sequence
                    ? "fixture-sequence"
                    : rule
                      ? ++ruleRuns === 1
                        ? "fixture-rule"
                        : "fixture-rule-" + ruleRuns
                      : calendar
                        ? ++calendarRuns === 1
                          ? "fixture-calendar"
                          : "fixture-calendar-" + calendarRuns
                        : loopback
                          ? ++loopbackRuns === 1
                            ? "fixture-loopback"
                            : "fixture-loopback-" + loopbackRuns
                          : connection
                            ? "fixture-connection-sequence"
                            : "fixture-repeat";
                const resultRef = {
                  hostId: call.target.hostId,
                  kind: "plugin_result",
                  id,
                  revision: "1",
                };
                automationOperation = {
                  ...sentOperation,
                  operationId: id,
                  rootOperationId: id,
                  actionId: call.actionId,
                  target: call.target,
                  requestId: call.requestId,
                  executionMode: call.executionMode ?? "independent",
                  state: waitingToArm
                    ? "queued"
                    : automation.state === "held"
                      ? "running"
                      : "succeeded",
                  progress: waitingToArm
                    ? undefined
                    : {
                        completed:
                          rule && automation.state === "held" ? "0" : "1",
                        total: String(count),
                        unit: calendar
                          ? "slots"
                          : rule
                            ? "matches"
                            : sequence || connection
                              ? "steps"
                              : loopback
                                ? "frames"
                                : "rounds",
                      },
                  result:
                    automation.state === "held"
                      ? undefined
                      : { kind: "reference", value: { resultRef } },
                };
                automationFile = JSON.stringify(
                  sequence
                    ? {
                        outcome: "completed",
                        completedSteps: count,
                        attempts: [
                          ...(retry
                            ? [
                                {
                                  path: "$.steps[0]",
                                  operationId: "sequence-tx-1",
                                  outcome: "response_timeout",
                                },
                              ]
                            : []),
                          {
                            path: retry
                              ? "$.steps[0].expect.retry[0]"
                              : "$.steps[0]",
                            operationId: retry
                              ? "sequence-tx-2"
                              : "sequence-tx-1",
                            outcome: "matched",
                            source: {
                              hostId: call.target.hostId,
                              sessionId: call.target.sessionId,
                              sessionEpoch: call.target.sessionEpoch,
                              direction: "rx",
                              eventStart: "44",
                              eventEnd: "45",
                              byteStart: "0",
                              byteEnd: "1",
                            },
                          },
                          ...(!retry
                            ? [
                                {
                                  path: "$.steps[0].expect.onMatch[0]",
                                  operationId: "sequence-tx-2",
                                  outcome: "written",
                                },
                              ]
                            : []),
                        ],
                      }
                    : {
                        outcome: "completed",
                        completed: count,
                        skippedSlots: 0,
                        attempted: Array.from(
                          { length: count },
                          (_, index) => ({
                            operationId: "repeat-tx-" + (index + 1),
                            outcome: "matched",
                            scheduledMs: index * 250,
                            startedMs: index * 250,
                          }),
                        ),
                      },
                );
                if (connection && automation.state === "held") {
                  // 取消后没有最终报告，已成功的打开操作仍能通过子操作查询。
                  connectionOpen = {
                    ...sentOperation,
                    operationId: "open",
                    rootOperationId: id,
                    actionId: "device.open",
                    target: call.target,
                    admission: {
                      kind: "child",
                      parentOperationId: id,
                      taskContextDigest: "0".repeat(64),
                      childKey: "1",
                    },
                    result: {
                      kind: "opened",
                      value: {
                        sessionId: openedSession.sessionId,
                        sessionEpoch: openedSession.sessionEpoch,
                        revision: openedSession.revision,
                        reused: false,
                      },
                    },
                  };
                  broadcastOperation(connectionOpen);
                }
                if (connection && automation.connectionReport)
                  automationFile = JSON.stringify(automation.connectionReport);
                if (loopback) {
                  const bitErrors =
                    automation.bitErrorRound === loopbackRuns ? 2 : 0;
                  const size = Number(call.params.frameBytes);
                  automationFile = JSON.stringify({
                    outcome: "completed",
                    source: call.params.source,
                    seed: call.params.seed,
                    runTag: (
                      0xab1234567890cdeen + BigInt(loopbackRuns)
                    ).toString(16),
                    frameBytes: size,
                    requestedFrames: count,
                    comparedFrames: count,
                    sentBytes: count * size,
                    comparedBits: count * (size - 16) * 8,
                    bitErrors,
                    bitErrorRate: bitErrors
                      ? bitErrors / (count * (size - 16) * 8)
                      : 0,
                    throughputBytesPerSecond: 12800,
                    latencyNs: { min: 5000000, max: 5000000, mean: 5000000 },
                    frames: Array.from({ length: count }, (_, index) => ({
                      sequence: index + 1,
                      operationId: `${id}-tx-${index + 1}`,
                      outcome: "compared",
                      receivedBytes: size,
                      comparedBits: (size - 16) * 8,
                      bitErrors: index === 0 ? bitErrors : 0,
                      latencyNs: 5000000,
                      source: {
                        hostId: call.target.hostId,
                        sessionId: call.target.sessionId,
                        sessionEpoch: call.target.sessionEpoch,
                        direction: "rx",
                        eventStart: String(index * 3 + 2),
                        eventEnd: String(index * 3 + 3),
                        byteStart: String(10 + size * index),
                        byteEnd: String(10 + size * (index + 1)),
                      },
                    })),
                    ...(automation.shortLoopbackRound === loopbackRuns && {
                      outcome: "missing_bytes",
                      sentBytes: size,
                      comparedFrames: 0,
                      comparedBits: 0,
                      bitErrorRate: null,
                      throughputBytesPerSecond: null,
                      latencyNs: null,
                      frames: [
                        {
                          sequence: 1,
                          operationId: id + "-tx-1",
                          outcome: "missing_bytes",
                          receivedBytes: size - 7,
                        },
                      ],
                    }),
                  });
                }
                if (calendar) {
                  const schedule = call.params.schedule;
                  const at =
                    schedule && typeof schedule === "object" && "at" in schedule
                      ? schedule.at
                      : call.params.endAt;
                  if (typeof at !== "string")
                    throw new Error("Expected calendar date");
                  const scheduledMs = Date.parse(at);
                  automationFile = JSON.stringify({
                    outcome: "completed",
                    runs: [
                      {
                        operationId: "calendar-tx-1",
                        outcome: "written",
                        scheduledMs,
                        observedMs: scheduledMs,
                      },
                    ],
                    skipped: [],
                  });
                }
                if (rule) {
                  automationFile = JSON.stringify({
                    ...(sqlite
                      ? {
                          outcome: "action_completed",
                          operationId: "fixture-append",
                        }
                      : {
                          outcome: "notification",
                          message: "Bench alert received",
                        }),
                    source: {
                      hostId: call.target.hostId,
                      sessionId: call.target.sessionId,
                      sessionEpoch: call.target.sessionEpoch,
                      direction: "rx",
                      eventStart: "44",
                      eventEnd: "45",
                      byteStart: "2",
                      byteEnd: "8",
                    },
                  });
                }
                if (sequence && automation.sequenceWriteUnconfirmed) {
                  automationFile = JSON.stringify({
                    outcome: "transmit_unconfirmed",
                    completedSteps: 0,
                    stoppedAt: "$.steps[0]",
                    attempts: [
                      {
                        path: "$.steps[0]",
                        operationId: "sequence-tx-1",
                        outcome: "transmit_unconfirmed",
                      },
                    ],
                  });
                }
                if (suite) {
                  fixture.automationCursorPosition = String(
                    BigInt(fixture.automationCursorPosition) + 4n,
                  );
                  automationFile = JSON.stringify({
                    outcome: failed ? "response_timeout" : "completed",
                    completedSteps: failed ? 0 : 1,
                    ...(failed && { stoppedAt: "$.steps[0]" }),
                    attempts: [
                      {
                        path: "$.steps[0]",
                        operationId: id + "-tx",
                        outcome: failed
                          ? "response_timeout"
                          : written
                            ? "written"
                            : "matched",
                        ...(!failed &&
                          !written && {
                            source: {
                              hostId: call.target.hostId,
                              sessionId: call.target.sessionId,
                              sessionEpoch: call.target.sessionEpoch,
                              direction: "rx",
                              eventStart: "2",
                              eventEnd: "3",
                              byteStart: "0",
                              byteEnd: "1",
                            },
                          }),
                      },
                    ],
                  });
                }
                if (rule) await holdRuleReply("admission");
                if (nativeSequence)
                  return {
                    kind: "accepted",
                    value: {
                      ...automationOperation,
                      state: "queued",
                      result: undefined,
                    },
                  };
                return {
                  ok: true,
                  result: {
                    operation:
                      automation.state === "held"
                        ? automationOperation
                        : {
                            ...automationOperation,
                            state: "queued",
                            result: undefined,
                          },
                  },
                };
              }
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "operation.cancel" &&
                ((cancelPublished &&
                  publishedOperations.has(request.params.target.id)) ||
                  (automationOperation?.state === "running" &&
                    request.params.target.id ===
                      automationOperation.operationId))
              ) {
                const id = request.params.target.id;
                const published =
                  cancelPublished && publishedOperations.get(id);
                if (published) {
                  const updated: Operation = {
                    ...published,
                    revision: String(BigInt(published.revision) + 1n),
                    state: "cancel_requested",
                  };
                  publishedOperations.set(id, updated);
                  if (!delayedCancellationReply) broadcastOperation(updated);
                } else if (automationOperation) {
                  automationOperation = {
                    ...automationOperation,
                    revision: "2",
                    state: "cancel_requested",
                  };
                }
                if (delayedCancellationReply) {
                  delayedCancellationReply = false;
                  fixture.automationCancelReplyHeld = true;
                  await new Promise<void>((resolve) => {
                    releaseCancellationReply = resolve;
                  });
                  releaseCancellationReply = undefined;
                  fixture.automationCancelReplyHeld = false;
                  return {
                    ok: false,
                    error: {
                      code: "HOST_UNAVAILABLE",
                      message: "Late cancellation response",
                      retryable: false,
                    },
                  };
                }
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      operationId: "repeat-cancel",
                      rootOperationId: "repeat-cancel",
                      actionId: request.params.actionId,
                      target: request.params.target,
                      requestId: request.params.requestId,
                      executionMode:
                        request.params.executionMode ?? "independent",
                      result: {
                        kind: "cancellation_requested",
                        value: {
                          operationId: id,
                          state: "cancel_requested",
                        },
                      },
                    },
                  },
                };
              }
              if (
                framingOperation?.state === "running" &&
                request.method === "action.invoke" &&
                request.params.actionId === "operation.cancel" &&
                request.params.target.id === framingOperation.operationId
              ) {
                framingOperation = {
                  ...framingOperation,
                  state: "cancel_requested",
                };
                const cancellation: Operation = {
                  ...sentOperation,
                  operationId: "fixture-framing-cancellation",
                  rootOperationId: "fixture-framing-cancellation",
                  actionId: request.params.actionId,
                  target: request.params.target,
                  requestId: request.params.requestId,
                  result: {
                    kind: "cancellation_requested",
                    value: {
                      operationId: framingOperation.operationId,
                      state: "cancel_requested",
                    },
                  },
                };
                return { ok: true, result: { operation: cancellation } };
              }
              if (
                replayPlayback &&
                request.method === "action.invoke" &&
                request.params.actionId === "replay.control"
              ) {
                const call = request.params;
                const params = call.params;
                if (
                  command !== "host_request" ||
                  args.generation !== replayRequestGeneration() ||
                  !validReplayTarget(call.target) ||
                  params.sessionId !== replayScope?.target.sessionId ||
                  params.sessionEpoch !== replayScope?.target.sessionEpoch ||
                  typeof params.paused !== "boolean" ||
                  params.reportPlayback !== undefined ||
                  (params.seekRecord !== undefined &&
                    typeof params.seekRecord !== "string")
                )
                  throw new Error(
                    "Invalid explicit replay.control transport or target",
                  );
                const update = params.playback;
                if (update === undefined) {
                  if (params.seekRecord !== undefined) {
                    const seek =
                      replayProfile?.page.records.findIndex(
                        (record) => replayOrdinal(record) === params.seekRecord,
                      ) ?? -1;
                    if (seek < 0) throw new Error("Unknown replay seek");
                    replayReadIndex = seek;
                    replayReaderGeneration = (
                      BigInt(replayReaderGeneration) + 1n
                    ).toString();
                  }
                  replayPlayback = { ...replayPlayback, paused: params.paused };
                } else if (
                  update &&
                  typeof update === "object" &&
                  !Array.isArray(update)
                ) {
                  if (update.kind === "set_rate") {
                    const rate = update.rate;
                    if (
                      !rate ||
                      typeof rate !== "object" ||
                      Array.isArray(rate)
                    )
                      throw new Error("Invalid replay speed");
                    if (rate.kind === "fastest") {
                      replayPlayback = {
                        ...replayPlayback,
                        rate: { kind: "fastest" },
                      };
                    } else if (
                      rate.kind === "timed" &&
                      typeof rate.speedPercent === "number"
                    ) {
                      replayPlayback = {
                        ...replayPlayback,
                        rate: {
                          kind: "timed",
                          speedPercent: rate.speedPercent,
                        },
                      };
                    } else {
                      throw new Error("Invalid replay speed");
                    }
                  } else if (update.kind === "set_breakpoint") {
                    const { breakpointRecord: _oldBreakpoint, ...previous } =
                      replayPlayback;
                    replayPlayback = {
                      ...previous,
                      ...(typeof update.record === "string"
                        ? { breakpointRecord: update.record }
                        : {}),
                      breakpointHit: false,
                    };
                  } else {
                    throw new Error("Invalid replay playback control");
                  }
                } else {
                  throw new Error("Invalid replay playback control");
                }
                const operationId = `fixture-replay-control-${replayControls.size + 1}`;
                const { result: _sendResult, ...initial } = sentOperation;
                const queued: Operation = {
                  ...initial,
                  operationId,
                  rootOperationId: operationId,
                  requestId: call.requestId,
                  actionId: call.actionId,
                  executionHostId: call.hostId,
                  actorId: call.actorId,
                  target: call.target,
                  executionMode: call.executionMode ?? "interactive",
                  state: "queued",
                };
                replayControls.set(operationId, {
                  ...queued,
                  state: "succeeded",
                  revision: "2",
                  result: { kind: "replay_position", value: replayPosition() },
                });
                return { ok: true, result: { operation: queued } };
              }
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "capture.export" &&
                fixture.exportJsonlDestination
              ) {
                const id = "export-" + request.params.requestId;
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      operationId: id,
                      rootOperationId: id,
                      requestId: request.params.requestId,
                      actionId: "capture.export",
                      target: request.params.target,
                      executionMode: request.params.executionMode,
                      result: {
                        kind: "reference",
                        value: {
                          resultRef: fixture.exportJsonlDestination.reference,
                        },
                      },
                    },
                  },
                };
              }
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "capture.recover" &&
                fixture.captureVerification
              ) {
                const id = "recover-" + request.params.requestId;
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      operationId: id,
                      rootOperationId: id,
                      requestId: request.params.requestId,
                      actionId: "capture.recover",
                      target: request.params.target,
                      executionMode: request.params.executionMode,
                      state: "failed",
                      result: undefined,
                      error: {
                        code: "TARGET_EXISTS",
                        message: "Fixture conflict",
                        retryable: false,
                      },
                    },
                  },
                };
              }
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "capture.verify" &&
                fixture.captureVerification
              )
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      operationId: "verify-" + request.params.requestId,
                      rootOperationId: "verify-" + request.params.requestId,
                      requestId: request.params.requestId,
                      actionId: "capture.verify",
                      target: request.params.target,
                      executionMode: request.params.executionMode,
                      result: {
                        kind: "capture_verification",
                        value: fixture.captureVerification,
                      },
                    },
                  },
                };
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "capture.start"
              )
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      operationId: "fixture-capture-start",
                      rootOperationId: "fixture-capture-start",
                      requestId: request.params.requestId,
                      actionId: "capture.start",
                      target: request.params.target,
                      executionMode: request.params.executionMode,
                      result: {
                        kind: "reference",
                        value: {
                          resultRef: {
                            hostId: hostAttachment.attachment.hostId,
                            kind: "capture",
                            id: "fixture-capture",
                          },
                        },
                      },
                    },
                  },
                };
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "settings.save"
              )
                return {
                  ok: true,
                  result: {
                    operation: saveSettings(
                      request.params.params.value as unknown as SharedSettings,
                      request.params.expectedRevision,
                      request.params.requestId,
                    ),
                  },
                };
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "transfer.paste"
              ) {
                const call = request.params;
                const bytes = call.params.bytesBase64;
                if (typeof bytes !== "string")
                  throw new Error("Expected paste bytes");
                const length = String(atob(bytes).length);
                const operationId = `ui-paste-${call.requestId}`;
                const outcome = fixture.pasteOutcome;
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      operationId,
                      actionId: call.actionId,
                      target: call.target,
                      requestId: call.requestId,
                      executionMode: "independent",
                      state: outcome?.state ?? "succeeded",
                      result: {
                        kind: "file_transfer",
                        value: {
                          requested: length,
                          accepted: outcome?.accepted ?? length,
                          unknown: outcome?.unknown ?? "0",
                          receiptsRef: {
                            hostId: call.target.hostId,
                            kind: "transfer_receipts",
                            id: operationId,
                            revision: "1",
                          },
                          peerAcknowledged: false,
                        },
                      },
                    },
                  },
                };
              }
              if (
                request.method === "action.invoke" &&
                request.params.actionId === "session.tx"
              ) {
                const bytesBase64 = request.params.params.bytesBase64;
                if (typeof bytesBase64 !== "string")
                  throw new Error("Expected TX bytes");
                const length = atob(bytesBase64).length;
                if (length === 0 || length > txMaxBytes)
                  return {
                    ok: false,
                    error: {
                      code: "INVALID_ARGUMENT",
                      message: "TX byte limit exceeded",
                      retryable: false,
                    },
                  };
                if (manualSendReceipts) {
                  const { target, requestId, expectedRevision, executionMode } =
                    request.params;
                  const shared =
                    remoteAttachment &&
                    args.generation === remoteAttachment.generation;
                  if (
                    shared &&
                    (!remoteReachable ||
                      !fixture.sharedWriteAllowed ||
                      target.hostId !== sharedDevice.hostId ||
                      target.sessionId !== sharedSession.sessionId ||
                      target.sessionEpoch !== sharedSession.sessionEpoch)
                  )
                    throw new Error("Write outside the shared session grant");
                  const peer =
                    !shared &&
                    secondSession &&
                    target.sessionId === secondSession.sessionId
                      ? secondSession
                      : undefined;
                  const destination = peer ?? currentSession;
                  if (
                    watchSessionChanges &&
                    (destination.state !== "open" ||
                      target.sessionId !== destination.sessionId ||
                      target.sessionEpoch !== destination.sessionEpoch)
                  )
                    throw new Error("Write outside the current open session");
                  if (
                    expectedRevision !==
                      (peer?.revision ?? fixture.manualSendRevision) &&
                    !(
                      (fixture.manualSendState ||
                        watchSessionChanges ||
                        shared) &&
                      expectedRevision === undefined
                    )
                  )
                    return {
                      ok: false,
                      error: {
                        code: "REVISION_CONFLICT",
                        message: "Session revision changed",
                        retryable: false,
                      },
                    };
                  if (!target.sessionId || !target.sessionEpoch)
                    throw new Error("Missing manual session identity");
                  fixture.sentBytes.push(bytesBase64);
                  const operationId = "manual-tx-" + fixture.sentBytes.length;
                  const start = String(manualTxEnd);
                  manualTxEnd += length;
                  const limit = String(manualTxEnd);
                  const unknown = fixture.manualSendUnknownBytes ?? 0;
                  const accepted =
                    fixture.manualSendAcceptedBytes ?? length - unknown;
                  const outcome = unknown
                    ? "unknown"
                    : accepted === length
                      ? "accepted"
                      : accepted === 0
                        ? "rejected"
                        : "partial";
                  const operation: Operation = {
                    ...sentOperation,
                    executionHostId: target.hostId,
                    state: unknown ? "unknown" : sentOperation.state,
                    target,
                    requestId,
                    executionMode: executionMode ?? sentOperation.executionMode,
                    operationId,
                    rootOperationId: operationId,
                    result: {
                      kind: "tx",
                      value: {
                        operationId,
                        sessionId: target.sessionId,
                        sessionEpoch: target.sessionEpoch,
                        bytesBase64,
                        byteStart: start,
                        byteEnd: limit,
                        acceptedRanges: accepted
                          ? [{ start: "0", end: String(accepted) }]
                          : [],
                        unknownRanges: unknown
                          ? [
                              {
                                start: String(accepted),
                                end: String(accepted + unknown),
                              },
                            ]
                          : [],
                        outcome,
                        peerAcknowledged: false,
                        ...(outcome === "partial" && {
                          backendError: {
                            code: "PARTIAL_WRITE",
                            message: "The fixture backend accepted a prefix",
                            retryable: false,
                          },
                        }),
                      },
                    },
                  };
                  if (shared) sharedWrites.set(operationId, operation);
                  if (fixture.manualSendState) {
                    deferredManualSend = { ...operation, revision: "3" };
                    return {
                      ok: true,
                      result: {
                        operation: manualSendSnapshot(deferredManualSend),
                      },
                    };
                  }
                  return { ok: true, result: { operation } };
                }
                fixture.sentBytes.push(bytesBase64);
                return {
                  ok: true,
                  result: {
                    operation: {
                      ...sentOperation,
                      requestId: request.params.requestId,
                    },
                  },
                };
              }
              if (request.method !== "action.query") break;
              const query = request.params;
              fixture.hostQueries.push(query.actionId);
              fixture.queryInputs.push(query);
              if (
                query.actionId === "operation.get" &&
                typeof query.params.requestId === "string" &&
                fixture.credentialSends.some(
                  ({ requestId }) => requestId === query.params.requestId,
                )
              ) {
                if (
                  query.params.requestContext !==
                    hostAttachment.attachment.requestContext ||
                  query.params.actorId !== hostAttachment.attachment.actorId
                )
                  throw new Error("Wrong credential lookup identity");
                const original = directReceipts.get(query.params.requestId);
                if (!original || fixture.credentialReceipt === "missing")
                  return {
                    ok: false,
                    error: {
                      code: "NOT_FOUND",
                      message: "No receipt yet",
                      retryable: false,
                    },
                  };
                const operation =
                  fixture.credentialReceipt === "unrelated"
                    ? { ...original, requestId: crypto.randomUUID() }
                    : original;
                return {
                  ok: true,
                  result: { kind: "operation", value: { operation } },
                };
              }
              if (
                query.actionId === "operation.get" &&
                query.params.requestId &&
                automationOperation?.actionId ===
                  "swb.builtin.automation.sequence"
              ) {
                if (
                  query.params.requestContext !==
                    hostAttachment.attachment.requestContext ||
                  query.params.actorId !== hostAttachment.attachment.actorId ||
                  query.params.requestId !== automationOperation.requestId
                )
                  throw new Error("Wrong credential sequence lookup");
                if (fixture.sequenceReceipt === "missing")
                  return {
                    ok: false,
                    error: {
                      code: "NOT_FOUND",
                      message: "No receipt yet",
                      retryable: false,
                    },
                  };
                const operation =
                  fixture.sequenceReceipt === "available"
                    ? automationOperation
                    : {
                        ...automationOperation,
                        requestId: crypto.randomUUID(),
                      };
                return {
                  ok: true,
                  result: { kind: "operation", value: { operation } },
                };
              }
              if (
                query.actionId === "operation.get" &&
                fixture.controlOperation &&
                query.params.operationId ===
                  fixture.controlOperation.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: fixture.controlOperation },
                  },
                };
              if (
                query.actionId === "operation.get" &&
                deferredManualSend &&
                query.params.operationId === deferredManualSend.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: {
                      operation: manualSendSnapshot(deferredManualSend),
                    },
                  },
                };
              if (Object.hasOwn(extensionQueryResults, query.actionId)) {
                const entry = extensionQueryResults[query.actionId];
                if (
                  query.actionId === "lan.recordings" &&
                  fixture.lanDirectoryGate
                ) {
                  const gate = fixture.lanDirectoryGate;
                  delete fixture.lanDirectoryGate;
                  await gate;
                }
                if (!entry) throw new Error("Missing fixture extension reply");
                return "error" in entry
                  ? { ok: false, error: entry.error }
                  : { ok: true, result: entry };
              }
              if (
                query.actionId === "workspace.experiment.export" &&
                Array.isArray(query.params.recordings) &&
                query.params.recordings.length > 0 &&
                !experimentRecordingReadable
              )
                return {
                  ok: false,
                  error: {
                    code: "PERMISSION_DENIED",
                    message: "Recording grant was revoked",
                    retryable: false,
                  },
                };
              const deviceFileResult =
                query.actionId === "file.read"
                  ? deviceFileResults.get(query.target.id)
                  : undefined;
              const deviceFileOperation =
                query.actionId === "operation.get" &&
                typeof query.params.operationId === "string"
                  ? deviceFileResults.get(query.params.operationId)?.operation
                  : undefined;
              if (
                (deviceFileResult && fixture.failDeviceFileRead === "report") ||
                (deviceFileOperation &&
                  fixture.failDeviceFileRead === "operation")
              ) {
                delete fixture.failDeviceFileRead;
                return {
                  ok: false,
                  error: {
                    code: "HOST_BUSY",
                    message: "Device file receipt interrupted",
                    retryable: true,
                  },
                };
              }
              if (deviceFileResult)
                return {
                  ok: true,
                  result: { kind: "file_read", value: deviceFileResult.file },
                };
              if (deviceFileOperation)
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: deviceFileOperation },
                  },
                };
              if (
                peerReceipt &&
                query.params.operationId === peerReceipt.operation.operationId
              ) {
                if (query.actionId === "operation.input") {
                  if (
                    command !== "host_raw_request" ||
                    query.target.kind !== "host" ||
                    query.target.id !== hostAttachment.attachment.hostId
                  )
                    throw new Error("Invalid peer input query");
                  return {
                    ok: true,
                    result: {
                      kind: "operation_input",
                      value: peerReceipt.input,
                    },
                  };
                }
                if (query.actionId === "operation.get")
                  return {
                    ok: true,
                    result: {
                      kind: "operation",
                      value: { operation: peerReceipt.operation },
                    },
                  };
              }
              const publishedOperation =
                query.actionId === "operation.get" &&
                typeof query.params.operationId === "string"
                  ? publishedOperations.get(query.params.operationId)
                  : undefined;
              if (publishedOperation)
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: publishedOperation },
                  },
                };
              const nodeOperation = [
                marketOperation,
                failedPluginOperation,
              ].find(
                (operation) =>
                  operation?.operationId === query.params.operationId,
              );
              if (query.actionId === "operation.get" && nodeOperation)
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: nodeOperation },
                  },
                };
              if (
                sendHistory &&
                query.params.operationId === sentOperation.operationId
              ) {
                if (!fixture.sendHistoryReadable)
                  return {
                    ok: false,
                    error: {
                      code: "PERMISSION_DENIED",
                      message: "History permission revoked",
                      retryable: false,
                    },
                  };
                if (query.actionId === "operation.input") {
                  if (
                    command !== "host_raw_request" ||
                    query.target.kind !== "host" ||
                    query.target.id !== hostAttachment.attachment.hostId
                  )
                    throw new Error("Invalid send history input query");
                  await waitForHistoryRead();
                  return {
                    ok: true,
                    result: {
                      kind: "operation_input",
                      value: {
                        kind: "tx",
                        value: {
                          bytesBase64: "U1RBVFVTPw==",
                          writeWaitMs: "100",
                        },
                      },
                    },
                  };
                }
                if (query.actionId === "operation.get")
                  return {
                    ok: true,
                    result: {
                      kind: "operation",
                      value: { operation: sentOperation },
                    },
                  };
              }
              if (
                (automation || watchSessionChanges) &&
                query.actionId === "session.get" &&
                query.target.id === openedSession.sessionId
              )
                return {
                  ok: true,
                  result: {
                    kind: "session",
                    value: {
                      ...currentSession,
                      ...(fixture.automationProtocolLease && {
                        lease: {
                          kind: "file_protocol",
                          state: fixture.automationProtocolLease,
                          leaseId: "transfer",
                          actorId: "sender",
                          sessionId: currentSession.sessionId,
                          sessionEpoch: currentSession.sessionEpoch,
                          ownerOperationId: "operation",
                          executionMode: "independent",
                          expiresAtMonoNs: "5000",
                        },
                      }),
                      configurationRevision:
                        fixture.suiteConfigurationRevision ??
                        currentSession.configurationRevision,
                      revision:
                        fixture.calendarSessionRevision ??
                        (loopbackRuns
                          ? String(
                              BigInt(currentSession.revision) +
                                3n * BigInt(loopbackRuns),
                            )
                          : currentSession.revision),
                    },
                  },
                };
              if (
                connectionOpen &&
                query.actionId === "operation.get" &&
                query.params.operationId === connectionOpen.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: connectionOpen },
                  },
                };
              if (
                rulePeer &&
                query.actionId === "operation.get" &&
                query.params.operationId === rulePeer.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: rulePeer },
                  },
                };
              if (
                automationOperation &&
                query.actionId === "operation.get" &&
                query.params.operationId === automationOperation.operationId
              ) {
                if (fixture.denyAutomationObservation)
                  return {
                    ok: false,
                    error: {
                      code: "PERMISSION_DENIED",
                      message: "Operation read denied",
                      retryable: false,
                    },
                  };
                if (fixture.automationObserveFailures > 0) {
                  fixture.automationObserveFailures--;
                  return {
                    ok: false,
                    error: {
                      code: "HOST_BUSY",
                      message: "Try querying the operation again",
                      retryable: true,
                    },
                  };
                }
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: automationOperation },
                  },
                };
              }
              if (
                automationOperation?.result?.kind === "reference" &&
                query.actionId === "file.read" &&
                query.target.id === automationOperation.operationId
              ) {
                if (fixture.automationReadFailures > 0) {
                  fixture.automationReadFailures--;
                  return {
                    ok: false,
                    error: {
                      code: "HOST_BUSY",
                      message: "Read busy",
                      retryable: true,
                    },
                  };
                }
                const bytes = new TextEncoder().encode(automationFile);
                const encoded = btoa(automationFile);
                const fileRef = automationOperation.result.value.resultRef;
                if (fixture.holdAutomationRead) {
                  fixture.holdAutomationRead = false;
                  await new Promise<void>((resolve) => {
                    fixture.releaseAutomationRead = resolve;
                  });
                  delete fixture.releaseAutomationRead;
                }
                const digest = new Uint8Array(
                  await crypto.subtle.digest("SHA-256", bytes),
                );
                const fingerprint = Array.from(digest, (byte) =>
                  byte.toString(16).padStart(2, "0"),
                ).join("");
                return {
                  ok: true,
                  result: {
                    kind: "file_read",
                    value: {
                      fileRef,
                      offset: "0",
                      nextOffset: String(bytes.length),
                      totalBytes: String(bytes.length),
                      fingerprint,
                      atEnd: true,
                      bytesBase64: encoded,
                    },
                  },
                };
              }
              if (
                framingOperation &&
                query.actionId === "operation.get" &&
                query.params.operationId === framingOperation.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: framingOperation },
                  },
                };
              const sampleSource =
                query.actionId === "file.read" &&
                droppedSource?.reference.id === query.target.id
                  ? droppedSource
                  : transferSource;
              if (
                sampleSource &&
                query.actionId === "file.read" &&
                query.target.id === sampleSource.reference.id
              ) {
                const prefix = [0, 0xfe, 0x23, 0xff, 1, 2, 3, 4, 5, 6];
                const content =
                  sampleSource === transferSource
                    ? transferSourceContent
                    : undefined;
                const bytes = content
                  ? Array.from(atob(content.bytesBase64), (byte) =>
                      byte.charCodeAt(0),
                    )
                  : Array.from(
                      { length: Number(sampleSource.length) },
                      (_, index) => prefix[index] ?? index % 251,
                    );
                const offset = Number(query.params.offset);
                const limit = Number(query.params.maxBytes);
                if (
                  command !== "host_raw_request" ||
                  !Number.isSafeInteger(offset) ||
                  offset < 0 ||
                  offset >= bytes.length ||
                  !Number.isSafeInteger(limit) ||
                  limit < 1 ||
                  limit > (content ? Math.max(16, bytes.length) : 16)
                )
                  throw new Error("Unexpected transfer sample request");
                const end = Math.min(offset + limit, bytes.length);
                return {
                  ok: true,
                  result: {
                    kind: "file_read",
                    value: {
                      fileRef: sampleSource.reference,
                      offset: String(offset),
                      nextOffset: String(end),
                      totalBytes: String(bytes.length),
                      fingerprint: content?.fingerprint ?? "a".repeat(64),
                      atEnd: end === bytes.length,
                      bytesBase64: btoa(
                        String.fromCharCode(...bytes.slice(offset, end)),
                      ),
                    },
                  },
                };
              }
              const framingResult = framingResults.get(query.target.id);
              if (framingResult && query.actionId === "file.read") {
                if (
                  command !== "host_raw_request" ||
                  query.params.offset !== "0"
                )
                  throw new Error("Frame result must start on the Raw channel");
                return {
                  ok: true,
                  result: { kind: "file_read", value: framingResult },
                };
              }
              if (
                chosenDefinition &&
                query.target.id === chosenDefinition.selected.reference.id &&
                (query.actionId === "file.read" ||
                  query.actionId === "file.metadata")
              ) {
                const { metadata, page, holdRead } = chosenDefinition;
                if (query.actionId === "file.metadata" && metadata)
                  return {
                    ok: true,
                    result: { kind: "file_metadata", value: metadata },
                  };
                if (
                  query.actionId !== "file.read" ||
                  !page ||
                  command !== "host_raw_request" ||
                  query.params.offset !== "0" ||
                  query.params.maxBytes !== page.totalBytes
                )
                  throw new Error("Unexpected definition file read");
                if (holdRead)
                  await new Promise<void>((resolve) => {
                    releaseDefinitionRead = resolve;
                  });
                return { ok: true, result: { kind: "file_read", value: page } };
              }
              if (
                fixture.limitPluginReads &&
                (query.actionId.startsWith("node.packages.") ||
                  query.actionId === "node.sources.list")
              ) {
                if (activePluginReads >= 2)
                  return {
                    ok: false,
                    error: {
                      code: "HOST_BUSY",
                      message: "Plugin read capacity is occupied",
                      retryable: true,
                    },
                  };
                activePluginReads++;
                await new Promise((resolve) => setTimeout(resolve, 50));
                activePluginReads--;
              }
              if (
                query.actionId === "node.packages.list" &&
                fixture.beforePluginList
              )
                await fixture.beforePluginList();
              if (plugin && query.actionId === "node.packages.list")
                return {
                  ok: true,
                  result: {
                    kind: "node_packages",
                    value: {
                      revision: String(pluginRevision),
                      packages: [
                        ...(pluginSummary ? [pluginSummary] : []),
                        ...(plugin.additionalInstalled ?? []),
                      ],
                    },
                  },
                };
              if (plugin && query.actionId === "node.sources.list")
                return {
                  ok: true,
                  result: {
                    kind: "node_package_sources",
                    value: {
                      revision: String(sourceRevision),
                      keys: pluginSources,
                    },
                  },
                };
              if (pluginSummary && query.actionId === "node.packages.runtime")
                return {
                  ok: true,
                  result: {
                    kind: "node_package_runtime",
                    value: {
                      id: pluginSummary.id,
                      archiveSha256: pluginSummary.archiveSha256,
                      phase: pluginSummary.enabled ? "active" : "inactive",
                      generation: "1",
                    },
                  },
                };
              if (
                plugin &&
                pluginSummary &&
                query.actionId === "node.packages.detailsRead"
              ) {
                const { archiveSha256, manifest, verifiedSource } =
                  plugin.installation;
                const bytes = new TextEncoder().encode(
                  JSON.stringify({
                    ...plugin.installation,
                    enabled: pluginSummary.enabled,
                    executionTrust: pluginSummary.executionApproved
                      ? {
                          archiveSha256,
                          verifiedSource,
                          permissions: manifest.permissions,
                        }
                      : null,
                  }),
                );
                const digest = await crypto.subtle.digest("SHA-256", bytes);
                return {
                  ok: true,
                  result: {
                    kind: "node_package_details",
                    value: {
                      revision: String(pluginRevision),
                      id: manifest.id,
                      archiveSha256,
                      offset: "0",
                      totalBytes: String(bytes.length),
                      bytesBase64: btoa(String.fromCharCode(...bytes)),
                      jsonSha256: Array.from(new Uint8Array(digest), (byte) =>
                        byte.toString(16).padStart(2, "0"),
                      ).join(""),
                    },
                  },
                };
              }
              if (
                replayPlayback &&
                query.actionId === "operation.get" &&
                typeof query.params.operationId === "string"
              ) {
                const operation = replayControls.get(query.params.operationId);
                if (operation) {
                  if (
                    command !== "host_request" ||
                    args.generation !== replayRequestGeneration() ||
                    query.target.kind !== "host" ||
                    query.target.id !== replayScope?.target.hostId ||
                    query.target.hostId !== replayScope?.target.hostId
                  )
                    throw new Error(
                      "Invalid replay operation observation target",
                    );
                  return {
                    ok: true,
                    result: { kind: "operation", value: { operation } },
                  };
                }
              }
              if (
                replayProfile &&
                query.actionId === "operation.get" &&
                query.params.operationId ===
                  (lanReplayOperation ?? replayOperation)?.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: lanReplayOperation ?? replayOperation },
                  },
                };
              if (
                replayProfile &&
                query.actionId === "session.get" &&
                query.target.id === replayProfile.session.sessionId
              )
                return {
                  ok: true,
                  result: { kind: "session", value: replayProfile.session },
                };
              if (
                replayPeer &&
                peerScope &&
                query.target.id === peerScope.target.id
              ) {
                if (query.actionId === "session.get")
                  return {
                    ok: true,
                    result: { kind: "session", value: replayPeer.session },
                  };
                if (query.actionId === "replay.read") {
                  if (
                    command !== "host_raw_request" ||
                    args.generation !== hostAttachment.generation ||
                    query.target.hostId !== peerScope.target.hostId ||
                    query.target.kind !== "session" ||
                    query.params.sessionId !== peerScope.target.sessionId ||
                    query.params.sessionEpoch !==
                      peerScope.target.sessionEpoch ||
                    query.params.maxRecords !== "100" ||
                    query.params.maxBytes !== "65536"
                  )
                    throw new Error("Invalid comparison replay target");
                  return {
                    ok: true,
                    result: { kind: "replay_read", value: replayPeer.page },
                  };
                }
              }
              if (
                peerOperation &&
                query.actionId === "operation.get" &&
                query.params.operationId === peerOperation.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: peerOperation },
                  },
                };
              if (
                replayProfile?.searchPages &&
                query.actionId === "replay.search"
              ) {
                const params = query.params.command;
                if (
                  command !== "host_raw_request" ||
                  args.generation !== replayRequestGeneration() ||
                  !validReplayTarget(query.target) ||
                  query.params.sessionId !== replayProfile.session.sessionId ||
                  query.params.sessionEpoch !==
                    replayProfile.session.sessionEpoch ||
                  !params ||
                  typeof params !== "object" ||
                  Array.isArray(params) ||
                  typeof params.searchId !== "string"
                )
                  throw new Error("Invalid replay search route or scope");
                if (params.kind === "stop") {
                  const stopped = replaySearchId === params.searchId;
                  if (stopped) replaySearchId = undefined;
                  return {
                    ok: true,
                    result: {
                      kind: "replay_search",
                      value: {
                        kind: "stopped",
                        searchId: params.searchId,
                        stopped,
                      },
                    },
                  };
                }
                let number = 1;
                if (params.kind === "start") replaySearchId = params.searchId;
                else if (
                  params.kind === "next" &&
                  replaySearchId === params.searchId &&
                  typeof params.page === "string"
                )
                  number = Number(params.page);
                else throw new Error("Invalid replay search cursor");
                const result = replayProfile.searchPages[number - 1];
                if (!result)
                  throw new Error("Replay search fixture page exhausted");
                return {
                  ok: true,
                  result: {
                    kind: "replay_search",
                    value: {
                      kind: "page",
                      searchId: params.searchId,
                      page: String(number),
                      result,
                    },
                  },
                };
              }
              if (replayProfile && query.actionId === "replay.read") {
                if (fixture.deniedReplayReads.includes(query.target.id))
                  return {
                    ok: false,
                    error: {
                      code: "PERMISSION_DENIED",
                      message: "Replay source revoked",
                      retryable: false,
                    },
                  };
                const archive = query.params.archive;
                if (archive !== undefined) {
                  if (
                    command !== "host_raw_request" ||
                    args.generation !== replayRequestGeneration() ||
                    !validReplayTarget(query.target) ||
                    query.params.sessionId !==
                      replayProfile.session.sessionId ||
                    query.params.sessionEpoch !==
                      replayProfile.session.sessionEpoch ||
                    query.params.maxBytes !== "65536" ||
                    query.params.maxRecords !== "100" ||
                    query.params.singleStep !== undefined ||
                    query.params.inspectPlayback !== undefined ||
                    query.params.reportPlayback !== undefined ||
                    archive === null ||
                    typeof archive !== "object" ||
                    !("record" in archive) ||
                    typeof archive.record !== "string" ||
                    !("kind" in archive) ||
                    (archive.kind !== "from" && archive.kind !== "before")
                  )
                    throw new Error("Invalid replay archive request");
                  const value =
                    replayProfile.archivePages?.[
                      `${archive.kind}:${archive.record}`
                    ];
                  if (!value)
                    throw new Error("Missing replay archive fixture page");
                  return { ok: true, result: { kind: "replay_read", value } };
                }
                const singleStep = query.params.singleStep === true;
                const inspect = query.params.inspectPlayback === true;
                if (
                  command !== "host_raw_request" ||
                  args.generation !== replayRequestGeneration() ||
                  !validReplayTarget(query.target) ||
                  query.params.maxRecords !==
                    (singleStep || inspect ? "1" : "100") ||
                  query.params.maxBytes !== "65536" ||
                  query.params.sessionId !== replayProfile.session.sessionId ||
                  query.params.sessionEpoch !==
                    replayProfile.session.sessionEpoch ||
                  (inspect
                    ? !replayPlayback ||
                      query.params.reportPlayback !== undefined ||
                      query.params.singleStep !== undefined
                    : query.params.inspectPlayback !== undefined ||
                      (replayPlayback
                        ? query.params.reportPlayback !== true
                        : singleStep ||
                          query.params.reportPlayback !== undefined))
                )
                  throw new Error(
                    "Invalid explicit replay.read transport, target or budget",
                  );
                if (!replayPlayback)
                  return {
                    ok: true,
                    result: { kind: "replay_read", value: replayProfile.page },
                  };
                if (inspect)
                  return {
                    ok: true,
                    result: { kind: "replay_read", value: playbackPage() },
                  };
                if (singleStep && fixture.holdReplayStep) {
                  fixture.holdReplayStep = false;
                  await new Promise<void>((resolve) => {
                    fixture.releaseReplayStep = resolve;
                  });
                  fixture.releaseReplayStep = undefined;
                }
                if (singleStep)
                  replayPlayback = { ...replayPlayback, paused: true };
                const records: ReplayReadResult["records"] = [];
                while (
                  replayReadIndex < replayProfile.page.records.length &&
                  (singleStep || !replayPlayback.paused) &&
                  records.length < (singleStep ? 1 : 100)
                ) {
                  const record = replayProfile.page.records[replayReadIndex]!;
                  if (
                    !singleStep &&
                    !replayPlayback.breakpointHit &&
                    replayPlayback.breakpointRecord === replayOrdinal(record)
                  ) {
                    replayPlayback = {
                      ...replayPlayback,
                      paused: true,
                      breakpointHit: true,
                    };
                    break;
                  }
                  records.push(record);
                  replayReadIndex++;
                  replayPlayback = { ...replayPlayback, breakpointHit: false };
                }
                return {
                  ok: true,
                  result: {
                    kind: "replay_read",
                    value: playbackPage(records),
                  },
                };
              }
              if (replayProfile && query.actionId === "file.read") {
                const file = replayProfile.files[query.target.id];
                if (
                  !file ||
                  command !== "host_raw_request" ||
                  typeof query.params.offset !== "string" ||
                  typeof query.params.maxBytes !== "string"
                )
                  throw new Error("Unknown explicit replay record");
                const binary = atob(file.bytesBase64);
                const offset = BigInt(query.params.offset);
                const count = BigInt(query.params.maxBytes);
                if (
                  offset < 0n ||
                  offset >= BigInt(binary.length) ||
                  count <= 0n ||
                  count > 65536n
                )
                  throw new Error("Invalid replay file.read range");
                const part = binary.slice(
                  Number(offset),
                  Number(offset + count),
                );
                const next = offset + BigInt(part.length);
                return {
                  ok: true,
                  result: {
                    kind: "file_read",
                    value: {
                      fileRef: file.reference,
                      offset: String(offset),
                      nextOffset: String(next),
                      bytesBase64: btoa(part),
                      totalBytes: String(binary.length),
                      fingerprint: file.fingerprint,
                      atEnd: next === BigInt(binary.length),
                    },
                  },
                };
              }
              if (query.actionId === "stream.credit") {
                const subscriptionId = query.params.subscriptionId;
                if (typeof subscriptionId !== "string")
                  throw new Error("Invalid stream credit fixture request");
                return {
                  ok: true,
                  result: {
                    kind: "stream_credit",
                    value: {
                      ackCursor: query.params.ackCursor,
                      grantedBytesTotal: query.params.grantedBytesTotal,
                      sentBytesTotal: (
                        rawChannels.get(subscriptionId)?.sentBytes ?? 0n
                      ).toString(),
                      acknowledgedBytesTotal: (
                        rawChannels.get(subscriptionId)?.sentBytes ?? 0n
                      ).toString(),
                    },
                  },
                };
              }
              if (refreshUnavailable && query.actionId === "catalog.list")
                throw startupFailure;
              if (
                query.actionId === "capture.redactionPreview" &&
                captureRedactionPreview
              )
                return {
                  ok: true,
                  result: {
                    kind: "capture_redaction_preview",
                    value: captureRedactionPreview,
                  },
                };
              if (query.actionId === "capture.tail") {
                fixture.captureTailRequests.push({
                  transport: command === "host_raw_request" ? "raw" : "control",
                  query,
                });
                if (
                  command !== "host_raw_request" ||
                  query.params.maxRecords !== "100" ||
                  query.params.maxBytes !== "262144"
                )
                  throw new Error("Invalid capture.tail transport or budget");
                const reference = query.params.captureRef as ObjectRef;
                const result = fixture.captureTailResults[reference.id];
                if (!result)
                  throw new Error("Missing explicit capture.tail result");
                if (deferredTails.has(reference.id))
                  await new Promise<void>((resolve) => {
                    const pending = tailWaiters.get(reference.id) ?? [];
                    pending.push(resolve);
                    tailWaiters.set(reference.id, pending);
                  });
                fixture.captureTailResponses.push(reference.id);
                return {
                  ok: true,
                  result: { kind: "capture_tail", value: result },
                };
              }
              if (query.actionId === "workspace.list") {
                return {
                  ok: true,
                  result: {
                    kind: "workspaces",
                    value: {
                      workspaces: [...workspaceDocuments.values()]
                        .filter((item) => !item.document.value.archived)
                        .map((item) => ({
                          scope: item.scope,
                          name: item.document.value.name,
                          revision: item.document.revision,
                        })),
                    },
                  },
                };
              }
              if (
                query.actionId === "workspace.export" ||
                query.actionId === "workspace.read" ||
                query.actionId === "workspace.startupPlan"
              ) {
                const document = workspaceDocuments.get(query.target.id);
                if (!document)
                  throw {
                    code: "NOT_FOUND",
                    message: "Unknown explicit workspace fixture",
                    retryable: false,
                  };
                if (query.actionId === "workspace.export") {
                  return {
                    ok: true,
                    result: {
                      kind: "document_json",
                      value: { json: JSON.stringify(document.document.value) },
                    },
                  };
                }
                if (query.actionId === "workspace.startupPlan") {
                  if (
                    query.params.workspaceRevision !==
                    document.document.revision
                  )
                    throw new Error("Unexpected workspace startup revision");
                  return {
                    ok: true,
                    result: {
                      kind: "workspace_startup_plan",
                      value: {
                        scope: document.scope,
                        workspaceRevision: document.document.revision,
                        scripts:
                          query.target.id === currentWorkspace.scope.target.id
                            ? startupScripts
                            : [],
                      },
                    },
                  };
                }
                return {
                  ok: true,
                  result: { kind: "workspace", value: document },
                };
              }
              if (
                transferOperation &&
                query.actionId === "operation.get" &&
                query.params.operationId === transferOperation.operationId
              )
                return {
                  ok: true,
                  result: {
                    kind: "operation",
                    value: { operation: transferOperation },
                  },
                };
              if (
                query.actionId === "transfer.receiptsRead" &&
                transferOperation?.state === "succeeded" &&
                transferOperation.result?.kind === "file_transfer" &&
                transferCall
              ) {
                const { receiptsRef } = transferOperation.result.value;
                const ordinal = Number(query.params.startOrdinal);
                const chunk = Number(transferCall.params.chunkBytes);
                const length = Number(transferCall.params.length);
                const count = Math.ceil(length / chunk);
                const inspect =
                  query.params.maxReceipts === "32" &&
                  query.params.maxBytes === "65536";
                if (
                  command !== "host_raw_request" ||
                  query.target.id !== receiptsRef.id ||
                  query.target.kind !== receiptsRef.kind ||
                  ordinal < 0 ||
                  ordinal > count ||
                  (!inspect &&
                    (query.params.maxReceipts !== "1" ||
                      (ordinal !== 0 && ordinal !== count - 1)))
                )
                  throw new Error("Unexpected file receipt query");
                if (inspect) {
                  fixture.receiptStarts.push(String(ordinal));
                  if (fixture.denyReceiptPage) {
                    fixture.denyReceiptPage = false;
                    return {
                      ok: false,
                      error: {
                        code: "PERMISSION_DENIED",
                        message: "private/receipt.bin",
                        retryable: false,
                      },
                    };
                  }
                }
                const current = transferOperation;
                const offset = Number(transferCall.params.offset);
                const next = Math.min(count, ordinal + (inspect ? 32 : 1));
                return {
                  ok: true,
                  result: {
                    kind: "file_transfer_receipts",
                    value: {
                      receiptsRef,
                      count: String(count),
                      nextOrdinal: String(next),
                      hasMore: next < count,
                      sealed: true,
                      receipts: Array.from(
                        { length: next - ordinal },
                        (_, i) => {
                          const start = (ordinal + i) * chunk;
                          const size = Math.min(chunk, length - start);
                          return {
                            sourceOffset: String(offset + start),
                            receipt: {
                              operationId: current.operationId,
                              sessionId: current.target.sessionId,
                              sessionEpoch: current.target.sessionEpoch,
                              byteStart: String(start),
                              byteEnd: String(start + size),
                              bytesBase64: btoa("\0".repeat(size)),
                              acceptedRanges: [
                                { start: "0", end: String(size) },
                              ],
                              unknownRanges: [],
                              outcome: "accepted",
                              peerAcknowledged: false,
                            },
                          };
                        },
                      ),
                    },
                  },
                };
              }
              if (
                query.actionId === "transfer.readProgress" &&
                transferOperation?.result?.kind === "file_transfer"
              ) {
                const reference = transferOperation.result.value.receiptsRef;
                if (
                  query.target.id !== reference.id ||
                  query.target.kind !== reference.kind
                )
                  throw new Error("Wrong transfer receipt scope");
                fixture.sourceReadCount++;
                if (fixture.rejectSourceRead)
                  return {
                    ok: false,
                    error: {
                      code: "HOST_BUSY",
                      message: "private/payload.bin",
                      retryable: true,
                    },
                  };
                return {
                  ok: true,
                  result: {
                    kind: "file_transfer_read_progress",
                    value: { receiptsRef: reference, read: sourceRead },
                  },
                };
              }
              if (query.actionId === "tx.queueStatus" && fixture.queueSample)
                return fixture.queueSample === "busy"
                  ? {
                      ok: false,
                      error: {
                        code: "HOST_BUSY",
                        message: "HOST_BUSY",
                        retryable: true,
                      },
                    }
                  : {
                      ok: true,
                      result: { kind: "queue", value: fixture.queueSample },
                    };
              if (query.actionId === "session.annotations") {
                const items = [...fixture.sessionAnnotations];
                const gate = fixture.annotationGate;
                if (gate) {
                  delete fixture.annotationGate;
                  await gate;
                }
                return {
                  ok: true,
                  result: { kind: "session_annotations", value: { items } },
                };
              }
              if (query.actionId === "session.inputs")
                return observationProfile?.inputs &&
                  observationProfile.inputs !== "unsupported"
                  ? {
                      ok: true,
                      result: {
                        kind: "session_inputs",
                        value:
                          fixture.sessionInputSample ??
                          observationProfile.inputs,
                      },
                    }
                  : {
                      ok: false,
                      error: {
                        code: "UNSUPPORTED_CAPABILITY",
                        message:
                          "UNSUPPORTED_CAPABILITY: explicit UI fixture has no input sampling",
                        retryable: false,
                      },
                    };
              if (query.actionId === "session.metrics" && observationProfile) {
                await fixture.sessionMetricsGate;
                const sample =
                  fixture.sessionMetricsSample ?? observationProfile.metrics;
                if (sample === "denied")
                  return {
                    ok: false,
                    error: {
                      code: "PERMISSION_DENIED",
                      message: "Session metrics denied",
                      retryable: false,
                    },
                  };
                return {
                  ok: true,
                  result: { kind: "session_metrics", value: sample },
                };
              }
              if (query.actionId === "host.metrics" && observationProfile)
                return {
                  ok: true,
                  result: {
                    kind: "host_metrics",
                    value:
                      fixture.hostMetricsSample ??
                      observationProfile.hostMetrics,
                  },
                };
              if (query.actionId === "file.metadata" && fileMetadata)
                return {
                  ok: true,
                  result: { kind: "file_metadata", value: fileMetadata },
                };
              if (query.actionId === "settings.read")
                return {
                  ok: true,
                  result: { kind: "settings", value: currentSettings },
                };
              if (query.actionId === "node.themes.list") {
                if (failNextThemeQuery) {
                  failNextThemeQuery = false;
                  return {
                    ok: false,
                    error: {
                      code: "HOST_BUSY",
                      message: "Busy",
                      retryable: true,
                    },
                  };
                }
                return {
                  ok: true,
                  result: { kind: "node_themes", value: { themes } },
                };
              }
              if (query.actionId === "action.check") {
                if (query.params.actionId === "session.configure") {
                  if (fixture.holdConfigureCheck)
                    await fixture.holdConfigureCheck();
                  else
                    await new Promise<void>((resolve) =>
                      setTimeout(resolve, fixture.configureCheckDelayMs),
                    );
                  return {
                    ok: true,
                    result: {
                      kind: "action_check",
                      value: {
                        actionId: query.params.actionId,
                        target: query.target,
                        allowed: fixture.configureAllowed,
                      },
                    },
                  };
                }
                const broadcast = fixture.broadcastGate;
                if (
                  broadcast &&
                  query.params.actionId === "session.tx" &&
                  (broadcast.all || query.target.id === "session")
                ) {
                  const params = query.params.params;
                  const allowed = !broadcast.denied;
                  if (
                    params &&
                    typeof params === "object" &&
                    "bytesBase64" in params &&
                    params.bytesBase64 === "AP8="
                  ) {
                    broadcast.entered++;
                    await broadcast.waiting;
                    broadcast.entered--;
                  }
                  return {
                    ok: true,
                    result: {
                      kind: "action_check",
                      value: {
                        actionId: "session.tx",
                        target: query.target,
                        allowed,
                      },
                    },
                  };
                }
                const gate = fixture.replayReadCheckGate;
                if (
                  query.params.actionId === "replay.read" &&
                  gate &&
                  gate.sessionId === query.target.id
                ) {
                  gate.entered = true;
                  await gate.waiting;
                }
                if (
                  query.params.actionId === "replay.read" &&
                  fixture.deniedReplayReads.includes(query.target.id)
                )
                  return {
                    ok: true,
                    result: {
                      kind: "action_check",
                      value: {
                        actionId: "replay.read",
                        target: query.target,
                        allowed: false,
                      },
                    },
                  };
                if (
                  automation &&
                  query.params.actionId === automation.action.actionId
                ) {
                  if (
                    automation.action.actionId.endsWith(".rule") ||
                    automation.action.actionId === sqliteWatch
                  )
                    await holdRuleReply("preflight");
                  if (++automationChecks === automation.delayAutomationCheck) {
                    fixture.automationCheckHeld = true;
                    await new Promise<void>((resolve) => {
                      releaseAutomationCheck = resolve;
                    });
                    fixture.automationCheckHeld = false;
                    releaseAutomationCheck = undefined;
                  }
                  return {
                    ok: true,
                    result: {
                      kind: "action_check",
                      value: {
                        actionId: automation.action.actionId,
                        target: query.target,
                        allowed:
                          automation.state !== "denied" &&
                          !fixture.denyAutomationCheck,
                      },
                    },
                  };
                }
                if (
                  query.params.actionId === "operation.cancel" &&
                  (automationOperation?.actionId.endsWith(".rule") ||
                    automationOperation?.actionId ===
                      "swb.builtin.automation.script") &&
                  query.target.id === automationOperation.operationId
                )
                  await holdRuleReply("cancelCheck");
                const capture = query.params.actionId === "capture.tail";
                if (capture)
                  fixture.capturePermissionChecks.push({
                    id: query.target.id,
                    decision: tailPermission,
                  });
                if (capture && tailPermission === "unknown")
                  return {
                    ok: false,
                    error: {
                      code: "HOST_BUSY",
                      message: "Explicit permission observation unavailable",
                      retryable: true,
                    },
                  };
                return {
                  ok: true,
                  result: {
                    kind: "action_check",
                    value: {
                      actionId: query.params.actionId,
                      target: query.target,
                      allowed:
                        sendHistory &&
                        (query.params.actionId === "operation.get" ||
                          query.params.actionId === "operation.input")
                          ? fixture.sendHistoryReadable
                          : !capture || tailPermission === "allow",
                    },
                  },
                };
              }
              if (
                query.actionId === "stream.read" &&
                query.params.maxEvents === "1" &&
                fixture.expireRawThrough !== undefined
              ) {
                const start = String(query.params.startEventSeq);
                const position = fixture.expireRawThrough;
                if (BigInt(start) > BigInt(position))
                  return {
                    ok: true,
                    result: {
                      kind: "stream_read",
                      value: {
                        events: [],
                        nextEventSeq: start,
                        hasMore: false,
                      },
                    },
                  };
                const scopeId =
                  fixture.automationCursorScope ??
                  [
                    "raw",
                    query.target.sessionId,
                    query.target.sessionEpoch,
                  ].join(":");
                const { hostId, instanceEpoch } = hostAttachment.attachment;
                return {
                  ok: false,
                  error: {
                    code: "CURSOR_EXPIRED",
                    message: "History evicted",
                    retryable: false,
                    details: {
                      scopeId,
                      oldestCursor: {
                        hostId,
                        instanceEpoch,
                        scopeId,
                        position,
                      },
                      snapshotRequired: true,
                    },
                  },
                };
              }
              if (
                query.actionId === "stream.derivedRead" &&
                automationOperation?.actionId.endsWith(".monitor")
              ) {
                const { operationId, target } = automationOperation;
                const { after, maxSamples } = query.params;
                if (
                  command !== "host_raw_request" ||
                  query.params.operationId !== operationId ||
                  query.target.hostId !== target.hostId ||
                  query.target.sessionId !== target.sessionId ||
                  query.target.sessionEpoch !== target.sessionEpoch ||
                  typeof after !== "string" ||
                  typeof maxSamples !== "string"
                )
                  throw new Error("Unexpected monitor reader");
                const retained = fixture.monitorSamples;
                if (!retained?.length)
                  return {
                    ok: false,
                    error: {
                      code: "NOT_FOUND",
                      message: "Awaiting first transition",
                      retryable: false,
                    },
                  };
                const samples = retained.slice(
                  Number(after),
                  Number(after) + Number(maxSamples),
                );
                const nextPosition = samples.at(-1)?.position ?? after;
                return {
                  ok: true,
                  result: {
                    kind: "stream_derived_read",
                    value: {
                      operationId,
                      instanceEpoch: hostAttachment.attachment.instanceEpoch,
                      samples,
                      nextPosition,
                      hasMore: Number(nextPosition) < retained.length,
                    },
                  },
                };
              }
              if (query.actionId === "stream.cursor") {
                if (fixture.rawCursorGate) await fixture.rawCursorGate;
                const sessionScoped =
                  watchSessionChanges ||
                  automation?.action.actionId === sqliteWatch ||
                  [".sequence", ".rule", ".loopback", ".monitor"].some(
                    (suffix) => automation?.action.actionId.endsWith(suffix),
                  ) ||
                  hostQueryResults["catalog.list"].value.items.some(
                    (entry) =>
                      entry.actionId.startsWith("swb.builtin.file-protocol.") ||
                      entry.actionId.startsWith(
                        "swb.reference.device-files.micropython.",
                      ),
                  );
                return {
                  ok: true,
                  result: {
                    kind: "stream_cursor",
                    value: {
                      target: query.target,
                      cursor: {
                        hostId: hostAttachment.attachment.hostId,
                        instanceEpoch: "1",
                        scopeId: sessionScoped
                          ? (fixture.automationCursorScope ??
                            [
                              "raw",
                              query.target.sessionId,
                              query.target.sessionEpoch,
                            ].join(":"))
                          : "session.raw",
                        position: fixture.automationCursorPosition,
                      },
                    },
                  },
                };
              }
              if (query.actionId === "device.refresh") {
                if (fixture.deviceRefreshGate) await fixture.deviceRefreshGate;
                if (fixture.deviceRefreshError)
                  return { ok: false, error: fixture.deviceRefreshError };
                if (fixture.nextDeviceRefresh) {
                  hostQueryResults["device.list"].value = {
                    devices: fixture.nextDeviceRefresh,
                    stale: false,
                  };
                  delete fixture.nextDeviceRefresh;
                }
                return {
                  ok: true,
                  result: hostQueryResults["device.list"],
                };
              }
              if (query.actionId === "recent.list") {
                if (fixture.holdRecentList) {
                  fixture.holdRecentList = false;
                  hostQueryResults["recent.list"].value =
                    await new Promise<RecentList>((resolve) => {
                      fixture.resumeRecentList = resolve;
                    });
                  delete fixture.resumeRecentList;
                }
                return { ok: true, result: hostQueryResults["recent.list"] };
              }
              if (query.actionId === "state.snapshot") {
                const scopeId = query.params.scopeId;
                if (
                  scopeId === "host.devices" ||
                  (watchSessionChanges && scopeId === sessionScope.scopeId)
                ) {
                  const devices = scopeId === "host.devices";
                  const cursor = stateCursor(
                    scopeId,
                    devices ? devicePosition : currentSession.revision,
                  );
                  return {
                    ok: true,
                    result: {
                      kind: "snapshot",
                      value: {
                        hostId: cursor.hostId,
                        instanceEpoch: cursor.instanceEpoch,
                        cursor,
                        revision: devices
                          ? String(devicePosition + 1)
                          : currentSession.revision,
                        state: devices
                          ? hostQueryResults["device.list"].value
                          : currentSession,
                      },
                    },
                  };
                }
                if (
                  scopeId === "host.operations" &&
                  (peerReceipt ||
                    watchOperations ||
                    transferSource ||
                    (automation?.connectionReport &&
                      automation.state === "held") ||
                    (plugin && !sendHistory && !replayProfile))
                ) {
                  const { hostId, instanceEpoch } = hostAttachment.attachment;
                  return {
                    ok: true,
                    result: {
                      kind: "snapshot",
                      value: {
                        hostId,
                        instanceEpoch,
                        revision: String(operationPosition + 1),
                        cursor: {
                          hostId,
                          instanceEpoch,
                          scopeId,
                          position: String(operationPosition),
                        },
                        state: {
                          items: peerReceipt
                            ? [operationSummary(peerReceipt.operation)]
                            : [],
                        },
                      },
                    },
                  };
                }
                if (scopeId === "host.operations" && sendHistory) {
                  const {
                    operationId,
                    executionHostId,
                    actorId,
                    actionId,
                    target,
                    executionMode,
                    state,
                    revision,
                    revealTarget,
                    acceptedAt,
                  } = sentOperation;
                  const { hostId, instanceEpoch } = hostAttachment.attachment;
                  return {
                    ok: true,
                    result: {
                      kind: "snapshot",
                      value: {
                        hostId,
                        instanceEpoch,
                        revision: "1",
                        cursor: {
                          hostId,
                          instanceEpoch,
                          scopeId,
                          position: "0",
                        },
                        state: {
                          // 重载后模拟操作已移出投影，但仍可按 ID 查询。
                          items: retained?.client.state.sendHistoryPins?.length
                            ? []
                            : [
                                {
                                  operationId,
                                  executionHostId,
                                  actorId,
                                  actionId,
                                  target,
                                  executionMode,
                                  state,
                                  revision,
                                  revealTarget,
                                  acceptedAt,
                                },
                              ],
                        },
                      },
                    },
                  };
                }
                if (
                  scopeId === "host.activity" &&
                  (pendingTakeover || activities)
                )
                  return {
                    ok: true,
                    result: {
                      kind: "snapshot",
                      value: {
                        hostId: hostAttachment.attachment.hostId,
                        instanceEpoch: hostAttachment.attachment.instanceEpoch,
                        revision: "1",
                        cursor: {
                          hostId: hostAttachment.attachment.hostId,
                          instanceEpoch:
                            hostAttachment.attachment.instanceEpoch,
                          scopeId,
                          position: "0",
                        },
                        state: pendingTakeover
                          ? { items: activities ?? [], pendingTakeover }
                          : { items: activities ?? [] },
                      },
                    },
                  };
                if (
                  replayProfile &&
                  replayScope &&
                  replayOperation &&
                  typeof scopeId === "string" &&
                  (scopeId === "host.operations" ||
                    scopeId === replayScope.scopeId ||
                    scopeId === peerScope?.scopeId)
                )
                  return {
                    ok: true,
                    result: {
                      kind: "snapshot",
                      value: {
                        hostId: hostAttachment.attachment.hostId,
                        instanceEpoch: hostAttachment.attachment.instanceEpoch,
                        revision: "1",
                        cursor: {
                          hostId: hostAttachment.attachment.hostId,
                          instanceEpoch:
                            hostAttachment.attachment.instanceEpoch,
                          scopeId,
                          position: "0",
                        },
                        state:
                          scopeId === "host.operations"
                            ? {
                                items: [
                                  replaySummary,
                                  ...(peerSummary ? [peerSummary] : []),
                                ],
                              }
                            : scopeId === peerScope?.scopeId && replayPeer
                              ? replayPeer.session
                              : replayProfile.session,
                      },
                    },
                  };
                const state =
                  scopeId === currentSettings.scope.scopeId
                    ? currentSettings
                    : [...workspaceDocuments.values()].some(
                          (document) => document.scope.scopeId === scopeId,
                        )
                      ? [...workspaceDocuments.values()].find(
                          (document) => document.scope.scopeId === scopeId,
                        )!
                      : null;
                if (!state) break;
                return {
                  ok: true,
                  result: {
                    kind: "snapshot",
                    value: {
                      hostId: hostAttachment.attachment.hostId,
                      instanceEpoch: hostAttachment.attachment.instanceEpoch,
                      revision: state.document.revision,
                      cursor: {
                        hostId: hostAttachment.attachment.hostId,
                        instanceEpoch: hostAttachment.attachment.instanceEpoch,
                        scopeId,
                        position: "0",
                      },
                      state,
                    },
                  },
                };
              }
              const result =
                hostQueryResults[
                  query.actionId as keyof typeof hostQueryResults
                ];
              if (result) return { ok: true, result };
              break;
            }
            case "host_raw_subscribe": {
              const request = args.request as Query;
              const channel = args.channel;
              const lifecycle = args.lifecycle;
              const after = request.params.after;
              if (
                request.actionId !== "stream.subscribe" ||
                !after ||
                typeof after !== "object" ||
                Array.isArray(after) ||
                typeof after.hostId !== "string" ||
                typeof after.instanceEpoch !== "string" ||
                typeof after.scopeId !== "string" ||
                typeof after.position !== "string" ||
                !channel ||
                typeof channel !== "object" ||
                !("id" in channel) ||
                typeof channel.id !== "number" ||
                !lifecycle ||
                typeof lifecycle !== "object" ||
                !("id" in lifecycle) ||
                typeof lifecycle.id !== "number"
              )
                throw new Error("Invalid raw subscription fixture request");
              const sessionId = request.target.sessionId ?? request.target.id;
              if (watchSessionChanges) fixture.queryInputs.push(request);
              if (fixture.deniedRawSessions.includes(sessionId)) {
                throw {
                  code: "PERMISSION_DENIED",
                  message: "Content access revoked",
                  retryable: false,
                };
              }
              const expiredThrough = fixture.expireRawThrough;
              if (
                expiredThrough !== undefined &&
                BigInt(after.position) < BigInt(expiredThrough)
              ) {
                fixture.automationCursorPosition = expiredThrough;
                throw {
                  code: "CURSOR_EXPIRED",
                  message: "History evicted",
                  retryable: false,
                  details: {
                    scopeId: after.scopeId,
                    oldestCursor: { ...after, position: expiredThrough },
                    snapshotRequired: true,
                  },
                };
              }
              const subscriptionId = `workbench-gui-subscription-${nextSubscription++}`;
              rawChannels.set(subscriptionId, {
                callback: channel.id,
                lifecycle: lifecycle.id,
                requestId: request.requestId,
                index: 0,
                lifecycleIndex: 0,
                sessionId,
                cursor: {
                  hostId: after.hostId,
                  instanceEpoch: after.instanceEpoch,
                  scopeId: after.scopeId,
                  position: after.position,
                },
                sentBytes: 0n,
              });
              fixture.rawSubscriptions.push(subscriptionId);
              return subscriptionId;
            }
            case "host_subscribe": {
              const request = args.request as Query;
              const channel = args.channel;
              if (
                request.actionId !== "state.subscribe" ||
                typeof request.requestId !== "string" ||
                typeof request.params.scopeId !== "string" ||
                !channel ||
                typeof channel !== "object" ||
                !("id" in channel) ||
                typeof channel.id !== "number"
              )
                throw new Error("Invalid state subscription fixture request");
              if (watchSessionChanges) fixture.queryInputs.push(request);
              const subscriptionId = `workbench-gui-subscription-${nextSubscription++}`;
              stateChannels.set(subscriptionId, {
                callback: channel.id,
                index: 0,
                requestId: request.requestId,
                scopeId: request.params.scopeId,
                workspace: request.target.kind === "workspace",
              });
              return subscriptionId;
            }
            case "host_raw_unsubscribe":
              rawChannels.delete(String(args.subscriptionId));
              fixture.rawSubscriptions = [...rawChannels.keys()];
              return null;
            case "host_unsubscribe": {
              const subscriptionId = String(args.subscriptionId);
              const entry = stateChannels.get(subscriptionId);
              stateChannels.delete(subscriptionId);
              if (entry) callbacks.delete(entry.callback);
              return null;
            }
            case "client_state_read":
              fixture.clientStateReads++;
              if (draftAvailability === "pending")
                await new Promise<void>((resolve) =>
                  draftWaiters.push(resolve),
                );
              if (draftAvailability === "failed")
                throw {
                  code: "STORAGE_CORRUPT",
                  message: "EXPLICIT_DRAFT_READ_FAILURE",
                  retryable: true,
                };
              return clientSnapshot;
            case "client_state_save": {
              if (fixture.holdNextClientSave) {
                fixture.holdNextClientSave = false;
                await new Promise<void>((resolve) => {
                  fixture.releaseClientSave = resolve;
                });
                delete fixture.releaseClientSave;
              }
              if (args.expectedRevision !== clientSnapshot.revision)
                throw { code: "CONFLICT" };
              const nextClientSnapshot = {
                ...clientSnapshot,
                revision: String(BigInt(clientSnapshot.revision) + 1n),
                state: args.state as ClientStateSnapshot["state"],
              };
              if (
                fixture.clientStateMaxBytes !== undefined &&
                new TextEncoder().encode(JSON.stringify(nextClientSnapshot))
                  .length > fixture.clientStateMaxBytes
              )
                throw { code: "INPUT_TOO_LONG" };
              clientSnapshot = nextClientSnapshot;
              fixture.clientStateWrites.push(clientSnapshot.state);
              persist();
              return clientSnapshot;
            }
            case "apply_host_settings_effects":
              return {
                ...settingsEffects,
                revision: currentSettings.document.revision,
              };
            case "get_diagnostics_report":
              return {
                formatVersion: "0.1",
                collectedAt: "2026-10-28T00:00:00Z",
                appVersion,
                tauriVersion: "2.0.0",
                platform: "headless-fixture",
                architecture: "x64",
                windowLabel: "main",
                settingsRevision: currentSettings.document.revision,
                configuration: {
                  language: currentSettings.document.value.language,
                  networkMode: currentSettings.document.value.networkMode,
                  runInBackground:
                    currentSettings.document.value.runInBackground,
                },
                desktop,
                autostartEnabled: false,
                updaterConfigured: false,
                recentLogs: diagnosticLogs ?? "",
              } satisfies DiagnosticsReport;
            case "save_diagnostics_json":
              if (typeof args.content !== "string")
                throw new Error("Missing report");
              fixture.savedDiagnostics.push(args.content);
              return false;
            case "get_desktop_status":
              return desktop;
            case "recover_main_window":
              fixture.recoverMainRequests.push(args);
              return null;
            case "open_other_window":
              fixture.otherWindowRequests.push(args);
              return null;
            case "present_background_rule_alert":
              if (typeof args.message !== "string")
                throw new Error("Expected a rule alert message");
              if (typeof args.activationId === "string")
                ruleActivation = args.activationId;
              fixture.backgroundRuleAlerts.push(args.message);
              if (fixture.holdBackgroundRuleAlert) {
                fixture.holdBackgroundRuleAlert = false;
                await new Promise<void>((resolve) => {
                  releaseBackgroundAlert = resolve;
                });
                releaseBackgroundAlert = undefined;
              }
              return fixture.backgroundRuleAlertResult;
            case "set_window_size": {
              const { width, height } = args;
              if (typeof width !== "number" || typeof height !== "number")
                throw new Error("Expected a window size");
              fixture.windowSizeRequests.push([width, height]);
              if (!fixture.writeWindowGeometry) break;
              const actual = await fixture.writeWindowGeometry({
                ...windowGeometry,
                width,
                height,
              });
              Object.assign(windowGeometry, actual);
              return actual;
            }
            case "get_window_geometry":
              return (
                fixture.readWindowGeometry?.(windowGeometry) ?? windowGeometry
              );
            case "recovery_status":
              return {
                active: false,
                reason: null,
                pending: false,
                archiveId: null,
              };
            case "get_workspace":
              // Shell route restoration still uses this registered command.
              return {
                routes: { main: `/${clientSnapshot.state.currentPage}` },
                secondaryOpen: false,
              };
            case "activation_snapshot":
              return [];
            case "get_update_snapshot":
            case "record_frontend_error":
              return null;
          }
          fixture.unexpectedCommands.push(command);
          throw new Error(`Unexpected IPC fixture command: ${command}`);
        },
      },
    });
  }, JSON.stringify(fixturePayload));
}

/** 单读者夹具模拟权限刷新，等待同会话新订阅接管。 */
export async function replaceRawReader(page: Page) {
  const old = await page.evaluate(
    () => window.workbenchFixture.rawSubscriptions[0],
  );
  expect(old).toBeTruthy();
  expect(
    await page.evaluate(
      (id) =>
        window.workbenchFixture.endRaw(
          {
            code: "PERMISSION_DENIED",
            message: "Authorization changed",
            retryable: false,
          },
          undefined,
          id,
        ),
      old,
    ),
  ).toBe(1);
  await expect
    .poll(() => page.evaluate(() => window.workbenchFixture.rawSubscriptions))
    .not.toContain(old);
  await expect
    .poll(() =>
      page.evaluate(() => window.workbenchFixture.rawSubscriptions.length),
    )
    .toBe(1);
}
