import { createContext, useContext } from "react";
import type { HostConnection } from "@/lib/host-client";
import type {
  LanTransferOptions,
  LanTransferSource,
} from "@/lib/generated/bindings";
import type {
  BrowserFileProgress,
  BrowserSequenceDraft,
} from "@/lib/browser-file-transfer";
import type { ReceiveIdleMs } from "@/lib/receive-history";
import type {
  ConnectionSequenceIntent,
  LocalScriptIntent,
  LocalCredentialIntent,
  LocalCredentialSequenceIntent,
  LocalCredentialSave,
  ConnectionSequenceIntentResult,
  FileResourceRole,
  SelectedFileResource,
  TransferDrop,
} from "@/lib/tauri";
import type {
  Call,
  ActionCheckParams,
  ActionCheckResult,
  ActionSpec,
  ActivitySummary,
  BrowserTakeoverRequest,
  CommandLibraryChange,
  CommandLibraryReadParams,
  CommandLibraryReadResult,
  CaptureRecord,
  CaptureStatusResult,
  CaptureTailResult,
  DeviceDescriptor,
  DocumentJsonResult,
  FavoritesSaveParams,
  FileReadParams,
  FileMetadata,
  FileTransferParams,
  FileReadResult,
  FileTransferReceiptsParams,
  FileTransferReceiptsResult,
  FileTransferReadProgressParams,
  FileTransferReadProgress,
  HostMetrics,
  ObjectRef,
  OpenParams,
  Operation,
  OperationInput,
  OperationSummary,
  WorkspaceCredentialReference,
  ScriptDebugIntent,
  ScriptDebugResult,
  RebindParams,
  RecentList,
  ReplayReadParams,
  ReplayReadResult,
  ReplayPeerState,
  ReplayTransmitPreview,
  ReplayTransmitSelection,
  ReplaySearchParams,
  ReplaySearchResult,
  ReplayRecord,
  SessionSnapshot,
  SessionMetrics,
  SessionAnnotation,
  SessionInputs,
  SerialBridgeParams,
  SerialBridgeStatus,
  TxParams,
  SerialConfiguration,
  WorkspaceDocument,
  WorkspaceDocumentResult,
  WorkspaceConfigurationExportParams,
  WorkspaceConfigurationInspection,
  WorkspaceStartupPlan,
  WorkspaceListResult,
  Target,
} from "@serial-workbench/contracts";

export type SendTurnaround = NonNullable<TxParams["rs485"]>;
export type SendSourceMetadata = Required<
  Pick<TxParams, "sourceText" | "transforms">
>;

export type HostInvocation = Pick<
  Call,
  | "actionId"
  | "target"
  | "params"
  | "expectedRevision"
  | "leaseId"
  | "workspaceStartup"
> &
  Required<Pick<Call, "executionMode">>;

type DisplayHistory = {
  items: readonly import("@/lib/receive-history").HistoryStreamItem[];
  trimmed: boolean;
  removed?: import("@/lib/receive-history").HistoryPosition;
};
export type HostStreamView = DisplayHistory & {
  historyUsage?: import("@/lib/receive-history").ReceiveHistoryUsage;
  sourceSubscriptionId?: string;
  latestReaderGap?: import("@serial-workbench/contracts").ReaderGap;
  latestSourceGap?: Extract<
    import("@serial-workbench/contracts").RawEvent,
    { kind: "gap" }
  >;
  sourceItems?: readonly import("@serial-workbench/contracts").StreamItem[];
  sourceRemoved?: import("@/lib/receive-history").HistoryPosition;
  error: Error | null;
  receiveIdleMs?: ReceiveIdleMs;
  /** 同设备自动恢复前的只读显示内容，不能用于当前代的订阅、选区动作或发送。 */
  previousEpoch?: DisplayHistory & { sessionEpoch: string };
};
export type HostActionCheckInput = ActionCheckParams & { target: Target };
export type HostActionAvailability = {
  input: HostActionCheckInput;
  result: ActionCheckResult | null;
  error: Error | null;
  /** 本地允许结果已过期，等待同一输入的续检。此时 result 为空。 */
  renewing?: true;
};
export type HostState = {
  status: "preview" | "connecting" | "ready" | "error";
  error: Error | null;
  /** 仅标记主动刷新设备目录本身的错误，不把后续会话同步失败归给设备。 */
  errorSource?: "deviceRefresh";
  devices: DeviceDescriptor[];
  devicesStale: boolean;
  catalog: readonly ActionSpec[];
  sessions: SessionSnapshot[];
  replaySessionEpochs?: ReadonlyMap<string, string>;
  operations: Operation[];
  scriptStops?: ReadonlyMap<
    string,
    { pending: true } | { pending: false; failure: unknown }
  >;
  operationSummaries: OperationSummary[];
  operationSummariesReady: boolean;
  activities?: readonly ActivitySummary[];
  pendingTakeover?: BrowserTakeoverRequest;
  streams: ReadonlyMap<string, HostStreamView>;
  workspace?: WorkspaceDocumentResult;
};
export type CommandBodyFileAccess =
  | { kind: "browser" }
  | (Pick<HostContextValue, "fileMetadata" | "readFile" | "pickDroppedFile"> & {
      kind: "native";
      choose(signal: AbortSignal): Promise<SelectedFileResource | null>;
    });

export type CommandLibraryAccess = {
  owner: string;
  bodyFiles?: CommandBodyFileAccess;
  files?: {
    importArchive(
      workspaceId: string,
      revision: string,
      signal: AbortSignal,
    ): Promise<boolean>;
    exportArchive(
      workspaceId: string,
      revision: string,
      signal: AbortSignal,
    ): Promise<boolean>;
  };
  open(
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<CommandLibraryReadResult>;
  read(
    workspaceId: string,
    params: CommandLibraryReadParams,
    signal: AbortSignal,
  ): Promise<CommandLibraryReadResult>;
  change?(
    workspaceId: string,
    revision: string,
    change: CommandLibraryChange,
    signal: AbortSignal,
  ): Promise<string>;
};

export type HostContextValue = {
  manageSerialBridge?(
    params: SerialBridgeParams,
    signal?: AbortSignal,
  ): Promise<SerialBridgeStatus>;
  commandLibrary?: CommandLibraryAccess;
  credential?: {
    save(
      intent: LocalCredentialSave,
      signal: AbortSignal,
    ): Promise<WorkspaceCredentialReference>;
    pending(target: Target): LocalCredentialIntent | undefined;
    send(
      intent: LocalCredentialIntent,
      signal: AbortSignal,
    ): Promise<Operation>;
    lookup(
      intent: LocalCredentialIntent,
      signal: AbortSignal,
    ): Promise<Operation | undefined>;
    retry(
      intent: LocalCredentialIntent,
      signal: AbortSignal,
    ): Promise<Operation>;
    receipt(
      intent: LocalCredentialIntent,
      admitted: Operation,
      signal: AbortSignal,
    ): Promise<Operation>;
  };
  stopScript?(operationId: string): void;
  runConfirmedScript?(
    intent: LocalScriptIntent,
    signal: AbortSignal,
  ): Promise<Operation>;
  credentialSequence?: {
    pending(target: Target): LocalCredentialSequenceIntent | undefined;
    run(
      intent: LocalCredentialSequenceIntent,
      signal: AbortSignal,
    ): Promise<Operation>;
    lookup(
      intent: LocalCredentialSequenceIntent,
      signal: AbortSignal,
    ): Promise<Operation>;
  };
  scriptDebug?(
    operation: Operation,
    intent: ScriptDebugIntent,
    signal: AbortSignal,
  ): Promise<ScriptDebugResult>;
  connectionSequenceIntent?(
    intent: ConnectionSequenceIntent,
    signal: AbortSignal,
  ): Promise<ConnectionSequenceIntentResult>;
  state: HostState;
  connection?: HostConnection;
  browserFile?: {
    send(
      target: Target,
      file: File,
      draft: Omit<FileTransferParams, "sourceRef">,
      report: (progress: BrowserFileProgress) => void,
      signal: AbortSignal,
      expectedRevision?: string,
    ): Promise<Operation | null>;
    recover(target: Target, signal: AbortSignal): Promise<Operation | null>;
    hasPending(target: Target): boolean;
  };
  browserSequence?: {
    send(
      target: Target,
      draft: BrowserSequenceDraft,
      report: (progress: BrowserFileProgress) => void,
      signal: AbortSignal,
    ): Promise<Operation | null>;
    recover(target: Target, signal: AbortSignal): Promise<Operation | null>;
    hasPending(target: Target): boolean;
  };
  refresh(options?: {
    enumerateDevices?: boolean;
    projectionsOnly?: boolean;
  }): Promise<void>;
  metrics(signal?: AbortSignal): Promise<HostMetrics>;
  sessionAnnotations(
    target: Target,
    signal?: AbortSignal,
  ): Promise<SessionAnnotation[]>;
  annotateSession(
    target: Target,
    eventSeq: string,
    text: string,
  ): Promise<void>;
  sessionMetrics(target: Target, signal?: AbortSignal): Promise<SessionMetrics>;
  sessionInputs(target: Target, signal?: AbortSignal): Promise<SessionInputs>;
  readOperationSummary?(
    operationId: string,
    signal?: AbortSignal,
  ): Promise<OperationSummary>;
  operationInput(
    operationId: string,
    signal?: AbortSignal,
  ): Promise<OperationInput>;
  pickFile(
    role: FileResourceRole,
    signal?: AbortSignal,
    selectedSessionId?: string,
  ): Promise<SelectedFileResource | null>;
  lanFileTransfer?: {
    choose(
      target: Target,
      signal?: AbortSignal,
    ): Promise<LanTransferSource | null>;
    readSample(
      ticket: LanTransferSource["ticket"],
      offset: LanTransferOptions["offset"],
      length: LanTransferOptions["length"],
    ): Promise<string>;
    release(ticket: LanTransferSource["ticket"]): Promise<void>;
    send(
      ticket: LanTransferSource["ticket"],
      options: LanTransferOptions,
      signal?: AbortSignal,
      expectedRevision?: string,
    ): Promise<Operation>;
  };
  pickDroppedFile?(
    drop: TransferDrop,
    signal?: AbortSignal,
  ): Promise<SelectedFileResource | null>;
  trustedConnect(
    deviceId: string,
    signal?: AbortSignal,
    configuration?: SerialConfiguration,
    transportParams?: OpenParams["transportParams"],
    binding?: OpenParams["binding"],
  ): Promise<SessionSnapshot>;
  readReplayRecord(
    reference: Extract<ReplayRecord, { kind: "reference" }>,
    signal?: AbortSignal,
  ): Promise<CaptureRecord>;
  readFile(
    params: FileReadParams,
    signal?: AbortSignal,
  ): Promise<FileReadResult>;
  fileMetadata(
    reference: ObjectRef,
    signal?: AbortSignal,
  ): Promise<FileMetadata>;
  readCaptureTail(
    reference: ObjectRef,
    signal?: AbortSignal,
  ): Promise<CaptureTailResult>;
  captureStatus(
    reference: ObjectRef,
    signal?: AbortSignal,
  ): Promise<CaptureStatusResult>;
  readTransferProgress?(
    params: FileTransferReadProgressParams,
    signal?: AbortSignal,
  ): Promise<FileTransferReadProgress>;
  readFileReceipts(
    params: FileTransferReceiptsParams,
    signal?: AbortSignal,
  ): Promise<FileTransferReceiptsResult>;
  previewReplayTransmit?(
    target: Target,
    selection: ReplayTransmitSelection,
    signal: AbortSignal,
  ): Promise<ReplayTransmitPreview>;
  readReplayPeer?(
    target: Target,
    signal: AbortSignal,
  ): Promise<ReplayPeerState>;
  readReplay(
    params: ReplayReadParams,
    signal?: AbortSignal,
  ): Promise<ReplayReadResult>;
  searchReplay(
    params: ReplaySearchParams,
    signal?: AbortSignal,
  ): Promise<ReplaySearchResult>;
  loadWorkspace(
    workspaceId: string,
    signal?: AbortSignal,
    options?: { select?: boolean },
  ): Promise<WorkspaceDocumentResult>;
  /** 持久工作区的有界名称目录，按调用方权限过滤。 */
  listWorkspaces(
    signal?: AbortSignal,
    after?: string,
  ): Promise<WorkspaceListResult>;
  /** Explicit user gesture; resolves only with this save's successful receipt. */
  saveWorkspace(
    base: WorkspaceDocumentResult,
    value: WorkspaceDocument,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocumentResult>;
  saveFavorites(
    base: WorkspaceDocumentResult,
    params: FavoritesSaveParams,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocumentResult>;
  rebindDevice(
    base: WorkspaceDocumentResult,
    params: RebindParams,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocumentResult>;
  recentConnections(signal?: AbortSignal): Promise<RecentList>;
  exportWorkspace(
    workspaceId: string,
    signal?: AbortSignal,
  ): Promise<DocumentJsonResult>;
  previewWorkspaceImport(
    workspaceId: string,
    json: string,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocument>;
  readWorkspaceStartupPlan?(
    base: WorkspaceDocumentResult,
    signal: AbortSignal,
  ): Promise<WorkspaceStartupPlan>;
  inspectWorkspaceConfiguration(
    workspaceId: string,
    json: string,
    signal: AbortSignal,
  ): Promise<WorkspaceConfigurationInspection>;
  importWorkspaceConfiguration(
    base: WorkspaceDocumentResult,
    preview: WorkspaceConfigurationInspection,
    json: string,
    signal?: AbortSignal,
  ): Promise<WorkspaceDocumentResult>;
  exportWorkspaceConfiguration(
    workspaceId: string,
    params: WorkspaceConfigurationExportParams,
    signal: AbortSignal,
  ): Promise<DocumentJsonResult>;
  /** 观察既有操作更新。undefined 表示读取权限被撤回。 */
  watchOperation?(
    id: string,
    listener: (value: Operation | undefined) => void,
  ): () => void;
  /** 按原操作身份读取一次最新结果，不等待终态，也不重新提交。 */
  refreshOperation(
    operation: Operation,
    signal?: AbortSignal,
  ): Promise<Operation>;
  waitForOperation(
    operation: Operation,
    signal?: AbortSignal,
    until?: "running" | "succeeded" | "terminal",
    pollIntervalMs?: number,
  ): Promise<Operation>;
  checkAction(
    input: HostActionCheckInput,
    signal?: AbortSignal,
  ): Promise<ActionCheckResult>;
  /** UI observations only. Null result/error means unknown; invoke reauthorizes. */
  watchActions(
    inputs: readonly HostActionCheckInput[],
    listener: (values: readonly HostActionAvailability[]) => void,
  ): () => void;
  open(
    deviceId: string,
    signal?: AbortSignal,
    configuration?: SerialConfiguration,
    transportParams?: OpenParams["transportParams"],
    binding?: OpenParams["binding"],
  ): Promise<SessionSnapshot>;
  send(
    target: Target,
    bytes: Uint8Array,
    signal?: AbortSignal,
    writeWaitMs?: string,
    expectedRevision?: string,
    source?: SendSourceMetadata,
    rs485?: SendTurnaround,
  ): Promise<Operation>;
  takeover?(
    target: Target,
    actorId: string,
    signal?: AbortSignal,
  ): Promise<Operation>;
  decideBrowserTakeover?(id: string, approve: boolean): Promise<void>;
  invoke(input: HostInvocation, signal?: AbortSignal): Promise<Operation>;
  watchSession(
    sessionId: string,
    listener: () => void,
    expectedEpoch?: string,
  ): () => void;
  setReceiveIdleMs?(
    sessionId: string,
    sessionEpoch: string,
    value: ReceiveIdleMs,
  ): void;
};
export type LocalTimelineSource = Pick<HostContextValue, "watchSession"> & {
  sessionMetrics?: HostContextValue["sessionMetrics"];
  state: HostState;
  attachment: { hostId: string; instanceEpoch: string };
  generation: string;
};
export const LocalTimelineContext = createContext<
  LocalTimelineSource | undefined
>(undefined);

export const HostContext = createContext<HostContextValue | null>(null);
export function useHost(): HostContextValue {
  const value = useContext(HostContext);
  if (!value) throw new Error("HostProvider is required");
  return value;
}
