// Generated from Rust core DTOs. Do not edit.
import type {
  Accent,
  ActionCheckParams,
  ActionCheckResult,
  ActionKind,
  ActionResult,
  ActionSpec,
  ActivitySnapshot,
  Admission,
  AsciiLineEnding,
  AsciiSendParams,
  AttachParams,
  AttachResult,
  AuthorizationResult,
  AuthorizeParams,
  BackgroundFit,
  BackgroundPreset,
  BackgroundSelection,
  BreakParams,
  BreakReceipt,
  ByteRange,
  Bytes,
  Call,
  CancelReason,
  Cancellation,
  CancellationResult,
  CaptureRecord,
  CaptureRedactedRecord,
  CaptureRedactedResult,
  CaptureRedactionOmission,
  CaptureRedactionPreviewParams,
  CaptureRedactionPreviewResult,
  CaptureRedactionRule,
  CaptureStartParams,
  CaptureStatusResult,
  CaptureStopParams,
  CaptureStorageLimits,
  CaptureTailParams,
  CaptureTailResult,
  CaptureTxSettlement,
  CaptureVerifyParams,
  CatalogListParams,
  CatalogListResult,
  Certainty,
  CharacterRemapRules,
  ChildCall,
  ClientAutostartParams,
  ClientCapability,
  ClientClipboardWriteParams,
  ClientEffectAcknowledged,
  ClientEffectAction,
  ClientEffectOutcome,
  ClientEffectReceipt,
  ClientEffectRequest,
  ClientEffectResult,
  ClientFullscreenParams,
  ClientKind,
  ClientListItem,
  ClientListResult,
  ClientReceiptSubmission,
  ClientRegisterParams,
  ClientRegistration,
  ClientResetGeometryParams,
  ClientSettingsObservation,
  ClientUnregisterParams,
  ClientUpdatePreparation,
  ClientWindowSizeParams,
  ClosedResult,
  CommandLibraryChange,
  CommandLibraryFileParams,
  CommandLibraryReadParams,
  CommandLibraryReadResult,
  CommandLibraryRevision,
  ConfigField,
  ConfigReceipt,
  ConfigurationBoundary,
  ConfigureParams,
  ContextToken,
  ControlLine,
  ControlParams,
  ControlReceipt,
  ControlState,
  ControlStatus,
  ControlTransition,
  CredentialTxParams,
  CredentialTxReceipt,
  Cursor,
  DataBits,
  Delta,
  Dependency,
  DerivedMemoryMetrics,
  DerivedProvenance,
  DerivedPublishParams,
  DerivedPublishResult,
  DerivedQuality,
  DerivedReadParams,
  DerivedReadResult,
  DerivedSample,
  DeviceBindingReference,
  DeviceDescriptor,
  DeviceIdentityGrantParams,
  DeviceIdentityGrantResult,
  DeviceList,
  Digest,
  Direction,
  DirectionalRange,
  DocumentImportParams,
  DocumentJsonResult,
  DrainParams,
  DrainReceipt,
  DriverRs485,
  DurationMs,
  EmptyParams,
  EsptoolFlashParams,
  EsptoolFlashResult,
  EventTime,
  ExecutionLocation,
  ExecutionMode,
  ExperimentExportParams,
  ExperimentInspection,
  ExperimentPackage,
  ExplicitLeaseKind,
  FavoritesSaveParams,
  FieldStatus,
  FileMetadata,
  FileMetadataParams,
  FileReadParams,
  FileReadResult,
  FileTransferParams,
  FileTransferReadProgress,
  FileTransferReadProgressParams,
  FileTransferReceipt,
  FileTransferReceiptsParams,
  FileTransferReceiptsResult,
  FileTransferResult,
  FlowControl,
  Font,
  FontSize,
  HostError,
  HostMetrics,
  HostMetricsParams,
  HttpControlEntry,
  HttpControlRequest,
  Id,
  IpcChannel,
  IpcMessage,
  JsonValue,
  KermitReceiveParams,
  KermitSendParams,
  LanAccessParams,
  LanAccessResult,
  LanRecordingStartParams,
  Language,
  LayoutTemplate,
  Lease,
  LeaseAcquireParams,
  LeaseKind,
  LeaseReleaseParams,
  LeaseRenewParams,
  LeaseState,
  Limits,
  LineEnding,
  MemoryBudget,
  MessageFragment,
  Motion,
  NetworkMode,
  NodeCaptureExportParams,
  NodeCaptureExportRecord,
  NodeCaptureExportRequest,
  NodeCaptureExportResult,
  NodeCaptureExportSource,
  NodeExecutionTrust,
  NodeMarketInstallParams,
  NodeMarketPackage,
  NodeMarketRating,
  NodeMarketRelease,
  NodeMarketSearchParams,
  NodeMarketSearchResult,
  NodeMetrics,
  NodePackageChangeResult,
  NodePackageDetailsReadParams,
  NodePackageDetailsReadResult,
  NodePackageHostProtocolVersion,
  NodePackageId,
  NodePackageIdentityParams,
  NodePackageInstallParams,
  NodePackageInstallSource,
  NodePackageInstallation,
  NodePackageIntegrity,
  NodePackageListParams,
  NodePackageListResult,
  NodePackageManifest,
  NodePackagePath,
  NodePackageRegistration,
  NodePackageRuntimeParams,
  NodePackageRuntimePhase,
  NodePackageRuntimeStatus,
  NodePackageSetEnabledParams,
  NodePackageSignature,
  NodePackageSourceKey,
  NodePackageSummary,
  NodePackageUninstallResult,
  NodePackageVersion,
  NodeProtocolFileRequest,
  NodeProtocolFileResult,
  NodeRuntimeLibraryRelease,
  NodeRuntimeRelease,
  NodeRuntimeSelfTest,
  NodeSourceApproveParams,
  NodeSourceChangeResult,
  NodeSourceListParams,
  NodeSourceListResult,
  NodeSourceRevokeParams,
  NodeThemeEntry,
  NodeThemeReference,
  NodeThemeTokens,
  NodeThemesResult,
  NodeViewAssetReadParams,
  NodeViewAssetReadResult,
  ObjectReadResult,
  ObjectRef,
  OpenOcdAdaptersParams,
  OpenOcdAdaptersResult,
  OpenOcdFlashParams,
  OpenOcdFlashResult,
  OpenOcdFlashSelection,
  OpenOcdProfileList,
  OpenOcdProfileSummary,
  OpenOcdTargetParams,
  OpenOcdTargetResult,
  OpenParams,
  OpenResult,
  Operation,
  OperationCancelParams,
  OperationGetParams,
  OperationInput,
  OperationInputParams,
  OperationInputRedaction,
  OperationResult,
  OperationState,
  OperationSummary,
  OperationsSnapshot,
  OverflowPolicy,
  Owner,
  OwnerKind,
  Parity,
  PasteTransferParams,
  PositiveU64,
  Progress,
  ProtocolBatchFiles,
  ProtocolDraftInput,
  ProtocolVersion,
  PurgeDirection,
  PurgeOutcome,
  PurgeParams,
  PurgeReceipt,
  PurgeScope,
  Query,
  QueryResult,
  QueryValue,
  QueueStatus,
  Radius,
  RawBatch,
  RawEvent,
  RawPayload,
  ReaderGap,
  ReaderGapReason,
  RebindDeviceIdentity,
  RebindParams,
  RecentList,
  ReconnectState,
  ReconnectStatus,
  RecoverPrefixParams,
  RegisterFileParams,
  ReplayArchiveRange,
  ReplayControlParams,
  ReplayOpenParams,
  ReplayPeerClosed,
  ReplayPeerOpenParams,
  ReplayPeerProgress,
  ReplayPeerResponse,
  ReplayPeerState,
  ReplayPeerSubmitParams,
  ReplayReadParams,
  ReplayReadResult,
  ReplayRecord,
  ReplaySearchCommand,
  ReplaySearchHit,
  ReplaySearchPage,
  ReplaySearchParams,
  ReplaySearchResult,
  ReplayTransmitParams,
  ReplayTransmitPreview,
  ReplayTransmitSelection,
  ReplayTransmitSpan,
  RequestId,
  ResourceKind,
  ResultReference,
  RetentionMs,
  RevealTarget,
  RevokeParams,
  RpcReply,
  RpcRequest,
  RpcResult,
  Rs485Turnaround,
  RxPayload,
  SafeInteger,
  SerialBridgeParams,
  SerialBridgeStatus,
  SerialConfiguration,
  SerialToolRecipeList,
  SessionAnnotateParams,
  SessionAnnotation,
  SessionAnnotationReceipt,
  SessionAnnotations,
  SessionInputs,
  SessionMetrics,
  SessionSnapshot,
  SessionState,
  SetReadOnlyParams,
  SettingsDocumentResult,
  SettingsSaveParams,
  SettingsSnapshot,
  SharedSettings,
  ShutdownMode,
  ShutdownReport,
  ShutdownRequested,
  SignedDecimal,
  Snapshot,
  SourceGap,
  SourceGapReason,
  SourceRange,
  StartupConfigSnapshot,
  StartupConfigSource,
  StartupLogLevel,
  StartupProfileReference,
  StateScopeRef,
  StateScopesResult,
  StateSnapshotParams,
  StateSubscribeParams,
  StopBits,
  StreamCreditParams,
  StreamCreditResult,
  StreamCursorResult,
  StreamItem,
  StreamReadParams,
  StreamReadResult,
  StreamSubscribeParams,
  StreamSubscribeResult,
  SubscriptionCloseParams,
  SubscriptionResult,
  TakeoverParams,
  TakeoverReason,
  TakeoverReceipt,
  Target,
  TerminalMode,
  TerminalSettings,
  TerminalSizeParams,
  TerminalSizeReceipt,
  TerminalTypography,
  TextExportParams,
  Theme,
  TimePrecision,
  TimeSource,
  Timestamp,
  ToolHandoffParams,
  ToolHandoffResult,
  TransferDigestAlgorithm,
  TransferDigestSummary,
  TransferReadbackOutcome,
  TransferReadbackParams,
  TransferReadbackResult,
  TransferReadbackRetryOutcome,
  TransferReadbackRetryParams,
  TransferReadbackRetryResult,
  TransformReference,
  TransportCapabilities,
  TransportSemantics,
  TxDispatchWindow,
  TxGate,
  TxIntent,
  TxOutcome,
  TxParams,
  TxReceipt,
  TxSourceText,
  U64,
  UsbDfuFlashParams,
  UsbDfuFlashResult,
  UsbDfuFlashSelection,
  UsbDfuProfileList,
  UsbDfuProfileSummary,
  UsbDfuTarget,
  UsbDfuTargetsParams,
  UsbDfuTargetsResult,
  VerificationReport,
  VerifiedNodePackageSource,
  VirtualSerialPair,
  VirtualSerialPairRelease,
  VirtualSerialPairs,
  WaitBoundaryParams,
  WaitBoundaryReceipt,
  WireFrame,
  WorkerMemorySample,
  WorkerObservation,
  WorkspaceChartBinding,
  WorkspaceChartFormat,
  WorkspaceConfigurationExportParams,
  WorkspaceConfigurationImportParams,
  WorkspaceConfigurationImportResult,
  WorkspaceConfigurationInspection,
  WorkspaceDocument,
  WorkspaceDocumentResult,
  WorkspaceListParams,
  WorkspaceListResult,
  WorkspaceSaveParams,
  WorkspaceSnapshot,
  WorkspaceStartupPlan,
  WorkspaceStartupPlanParams,
  WorkspaceSummary,
  WorkspaceView,
  XmodemReceiveParams,
  XmodemSendParams,
  YmodemReceiveParams,
  YmodemSendParams,
  YmodemSourceFile,
  ZmodemReceiveParams,
  ZmodemSendParams,
} from "./types.ts";
export type HostToClientFrame = WireFrame & {
  body: Extract<
    WireFrame["body"],
    {
      type:
        | "clientEffect"
        | "hostHello"
        | "authenticated"
        | "lanRouted"
        | "rawAttached"
        | "reply"
        | "error"
        | "rawBatch"
        | "delta"
        | "subscriptionEnded"
        | "catalogChanged";
    }
  >;
};
export declare function validateAccent(value: unknown): value is Accent;
export declare function validateActionCheckParams(
  value: unknown,
): value is ActionCheckParams;
export declare function validateActionCheckResult(
  value: unknown,
): value is ActionCheckResult;
export declare function validateActionKind(value: unknown): value is ActionKind;
export declare function validateActionResult(
  value: unknown,
): value is ActionResult;
export declare function validateActionSpec(value: unknown): value is ActionSpec;
export declare function validateActivitySnapshot(
  value: unknown,
): value is ActivitySnapshot;
export declare function validateAdmission(value: unknown): value is Admission;
export declare function validateAsciiLineEnding(
  value: unknown,
): value is AsciiLineEnding;
export declare function validateAsciiSendParams(
  value: unknown,
): value is AsciiSendParams;
export declare function validateAttachParams(
  value: unknown,
): value is AttachParams;
export declare function validateAttachResult(
  value: unknown,
): value is AttachResult;
export declare function validateAuthorizationResult(
  value: unknown,
): value is AuthorizationResult;
export declare function validateAuthorizeParams(
  value: unknown,
): value is AuthorizeParams;
export declare function validateBackgroundFit(
  value: unknown,
): value is BackgroundFit;
export declare function validateBackgroundPreset(
  value: unknown,
): value is BackgroundPreset;
export declare function validateBackgroundSelection(
  value: unknown,
): value is BackgroundSelection;
export declare function validateBreakParams(
  value: unknown,
): value is BreakParams;
export declare function validateBreakReceipt(
  value: unknown,
): value is BreakReceipt;
export declare function validateByteRange(value: unknown): value is ByteRange;
export declare function validateBytes(value: unknown): value is Bytes;
export declare function validateCall(value: unknown): value is Call;
export declare function validateCancelReason(
  value: unknown,
): value is CancelReason;
export declare function validateCancellation(
  value: unknown,
): value is Cancellation;
export declare function validateCancellationResult(
  value: unknown,
): value is CancellationResult;
export declare function validateCaptureRecord(
  value: unknown,
): value is CaptureRecord;
export declare function validateCaptureRedactedRecord(
  value: unknown,
): value is CaptureRedactedRecord;
export declare function validateCaptureRedactedResult(
  value: unknown,
): value is CaptureRedactedResult;
export declare function validateCaptureRedactionOmission(
  value: unknown,
): value is CaptureRedactionOmission;
export declare function validateCaptureRedactionPreviewParams(
  value: unknown,
): value is CaptureRedactionPreviewParams;
export declare function validateCaptureRedactionPreviewResult(
  value: unknown,
): value is CaptureRedactionPreviewResult;
export declare function validateCaptureRedactionRule(
  value: unknown,
): value is CaptureRedactionRule;
export declare function validateCaptureStartParams(
  value: unknown,
): value is CaptureStartParams;
export declare function validateCaptureStatusResult(
  value: unknown,
): value is CaptureStatusResult;
export declare function validateCaptureStopParams(
  value: unknown,
): value is CaptureStopParams;
export declare function validateCaptureStorageLimits(
  value: unknown,
): value is CaptureStorageLimits;
export declare function validateCaptureTailParams(
  value: unknown,
): value is CaptureTailParams;
export declare function validateCaptureTailResult(
  value: unknown,
): value is CaptureTailResult;
export declare function validateCaptureTxSettlement(
  value: unknown,
): value is CaptureTxSettlement;
export declare function validateCaptureVerifyParams(
  value: unknown,
): value is CaptureVerifyParams;
export declare function validateCatalogListParams(
  value: unknown,
): value is CatalogListParams;
export declare function validateCatalogListResult(
  value: unknown,
): value is CatalogListResult;
export declare function validateCertainty(value: unknown): value is Certainty;
export declare function validateCharacterRemapRules(
  value: unknown,
): value is CharacterRemapRules;
export declare function validateChildCall(value: unknown): value is ChildCall;
export declare function validateClientAutostartParams(
  value: unknown,
): value is ClientAutostartParams;
export declare function validateClientCapability(
  value: unknown,
): value is ClientCapability;
export declare function validateClientClipboardWriteParams(
  value: unknown,
): value is ClientClipboardWriteParams;
export declare function validateClientEffectAcknowledged(
  value: unknown,
): value is ClientEffectAcknowledged;
export declare function validateClientEffectAction(
  value: unknown,
): value is ClientEffectAction;
export declare function validateClientEffectOutcome(
  value: unknown,
): value is ClientEffectOutcome;
export declare function validateClientEffectReceipt(
  value: unknown,
): value is ClientEffectReceipt;
export declare function validateClientEffectRequest(
  value: unknown,
): value is ClientEffectRequest;
export declare function validateClientEffectResult(
  value: unknown,
): value is ClientEffectResult;
export declare function validateClientFullscreenParams(
  value: unknown,
): value is ClientFullscreenParams;
export declare function validateClientKind(value: unknown): value is ClientKind;
export declare function validateClientListItem(
  value: unknown,
): value is ClientListItem;
export declare function validateClientListResult(
  value: unknown,
): value is ClientListResult;
export declare function validateClientReceiptSubmission(
  value: unknown,
): value is ClientReceiptSubmission;
export declare function validateClientRegisterParams(
  value: unknown,
): value is ClientRegisterParams;
export declare function validateClientRegistration(
  value: unknown,
): value is ClientRegistration;
export declare function validateClientResetGeometryParams(
  value: unknown,
): value is ClientResetGeometryParams;
export declare function validateClientSettingsObservation(
  value: unknown,
): value is ClientSettingsObservation;
export declare function validateClientUnregisterParams(
  value: unknown,
): value is ClientUnregisterParams;
export declare function validateClientUpdatePreparation(
  value: unknown,
): value is ClientUpdatePreparation;
export declare function validateClientWindowSizeParams(
  value: unknown,
): value is ClientWindowSizeParams;
export declare function validateClosedResult(
  value: unknown,
): value is ClosedResult;
export declare function validateCommandLibraryChange(
  value: unknown,
): value is CommandLibraryChange;
export declare function validateCommandLibraryFileParams(
  value: unknown,
): value is CommandLibraryFileParams;
export declare function validateCommandLibraryReadParams(
  value: unknown,
): value is CommandLibraryReadParams;
export declare function validateCommandLibraryReadResult(
  value: unknown,
): value is CommandLibraryReadResult;
export declare function validateCommandLibraryRevision(
  value: unknown,
): value is CommandLibraryRevision;
export declare function validateConfigField(
  value: unknown,
): value is ConfigField;
export declare function validateConfigReceipt(
  value: unknown,
): value is ConfigReceipt;
export declare function validateConfigurationBoundary(
  value: unknown,
): value is ConfigurationBoundary;
export declare function validateConfigureParams(
  value: unknown,
): value is ConfigureParams;
export declare function validateContextToken(
  value: unknown,
): value is ContextToken;
export declare function validateControlLine(
  value: unknown,
): value is ControlLine;
export declare function validateControlParams(
  value: unknown,
): value is ControlParams;
export declare function validateControlReceipt(
  value: unknown,
): value is ControlReceipt;
export declare function validateControlState(
  value: unknown,
): value is ControlState;
export declare function validateControlStatus(
  value: unknown,
): value is ControlStatus;
export declare function validateControlTransition(
  value: unknown,
): value is ControlTransition;
export declare function validateCredentialTxParams(
  value: unknown,
): value is CredentialTxParams;
export declare function validateCredentialTxReceipt(
  value: unknown,
): value is CredentialTxReceipt;
export declare function validateCursor(value: unknown): value is Cursor;
export declare function validateDataBits(value: unknown): value is DataBits;
export declare function validateDelta(value: unknown): value is Delta;
export declare function validateDependency(value: unknown): value is Dependency;
export declare function validateDerivedMemoryMetrics(
  value: unknown,
): value is DerivedMemoryMetrics;
export declare function validateDerivedProvenance(
  value: unknown,
): value is DerivedProvenance;
export declare function validateDerivedPublishParams(
  value: unknown,
): value is DerivedPublishParams;
export declare function validateDerivedPublishResult(
  value: unknown,
): value is DerivedPublishResult;
export declare function validateDerivedQuality(
  value: unknown,
): value is DerivedQuality;
export declare function validateDerivedReadParams(
  value: unknown,
): value is DerivedReadParams;
export declare function validateDerivedReadResult(
  value: unknown,
): value is DerivedReadResult;
export declare function validateDerivedSample(
  value: unknown,
): value is DerivedSample;
export declare function validateDeviceBindingReference(
  value: unknown,
): value is DeviceBindingReference;
export declare function validateDeviceDescriptor(
  value: unknown,
): value is DeviceDescriptor;
export declare function validateDeviceIdentityGrantParams(
  value: unknown,
): value is DeviceIdentityGrantParams;
export declare function validateDeviceIdentityGrantResult(
  value: unknown,
): value is DeviceIdentityGrantResult;
export declare function validateDeviceList(value: unknown): value is DeviceList;
export declare function validateDigest(value: unknown): value is Digest;
export declare function validateDirection(value: unknown): value is Direction;
export declare function validateDirectionalRange(
  value: unknown,
): value is DirectionalRange;
export declare function validateDocumentImportParams(
  value: unknown,
): value is DocumentImportParams;
export declare function validateDocumentJsonResult(
  value: unknown,
): value is DocumentJsonResult;
export declare function validateDrainParams(
  value: unknown,
): value is DrainParams;
export declare function validateDrainReceipt(
  value: unknown,
): value is DrainReceipt;
export declare function validateDriverRs485(
  value: unknown,
): value is DriverRs485;
export declare function validateDurationMs(value: unknown): value is DurationMs;
export declare function validateEmptyParams(
  value: unknown,
): value is EmptyParams;
export declare function validateEsptoolFlashParams(
  value: unknown,
): value is EsptoolFlashParams;
export declare function validateEsptoolFlashResult(
  value: unknown,
): value is EsptoolFlashResult;
export declare function validateEventTime(value: unknown): value is EventTime;
export declare function validateExecutionLocation(
  value: unknown,
): value is ExecutionLocation;
export declare function validateExecutionMode(
  value: unknown,
): value is ExecutionMode;
export declare function validateExperimentExportParams(
  value: unknown,
): value is ExperimentExportParams;
export declare function validateExperimentInspection(
  value: unknown,
): value is ExperimentInspection;
export declare function validateExperimentPackage(
  value: unknown,
): value is ExperimentPackage;
export declare function validateExplicitLeaseKind(
  value: unknown,
): value is ExplicitLeaseKind;
export declare function validateFavoritesSaveParams(
  value: unknown,
): value is FavoritesSaveParams;
export declare function validateFieldStatus(
  value: unknown,
): value is FieldStatus;
export declare function validateFileMetadata(
  value: unknown,
): value is FileMetadata;
export declare function validateFileMetadataParams(
  value: unknown,
): value is FileMetadataParams;
export declare function validateFileReadParams(
  value: unknown,
): value is FileReadParams;
export declare function validateFileReadResult(
  value: unknown,
): value is FileReadResult;
export declare function validateFileTransferParams(
  value: unknown,
): value is FileTransferParams;
export declare function validateFileTransferReadProgress(
  value: unknown,
): value is FileTransferReadProgress;
export declare function validateFileTransferReadProgressParams(
  value: unknown,
): value is FileTransferReadProgressParams;
export declare function validateFileTransferReceipt(
  value: unknown,
): value is FileTransferReceipt;
export declare function validateFileTransferReceiptsParams(
  value: unknown,
): value is FileTransferReceiptsParams;
export declare function validateFileTransferReceiptsResult(
  value: unknown,
): value is FileTransferReceiptsResult;
export declare function validateFileTransferResult(
  value: unknown,
): value is FileTransferResult;
export declare function validateFlowControl(
  value: unknown,
): value is FlowControl;
export declare function validateFont(value: unknown): value is Font;
export declare function validateFontSize(value: unknown): value is FontSize;
export declare function validateHostError(value: unknown): value is HostError;
export declare function validateHostMetrics(
  value: unknown,
): value is HostMetrics;
export declare function validateHostMetricsParams(
  value: unknown,
): value is HostMetricsParams;
export declare function validateHostToClientFrame(
  value: unknown,
): value is HostToClientFrame;
export declare function validateHttpControlEntry(
  value: unknown,
): value is HttpControlEntry;
export declare function validateHttpControlRequest(
  value: unknown,
): value is HttpControlRequest;
export declare function validateId(value: unknown): value is Id;
export declare function validateIpcChannel(value: unknown): value is IpcChannel;
export declare function validateIpcMessage(value: unknown): value is IpcMessage;
export declare function validateJsonValue(value: unknown): value is JsonValue;
export declare function validateKermitReceiveParams(
  value: unknown,
): value is KermitReceiveParams;
export declare function validateKermitSendParams(
  value: unknown,
): value is KermitSendParams;
export declare function validateLanAccessParams(
  value: unknown,
): value is LanAccessParams;
export declare function validateLanAccessResult(
  value: unknown,
): value is LanAccessResult;
export declare function validateLanRecordingStartParams(
  value: unknown,
): value is LanRecordingStartParams;
export declare function validateLanguage(value: unknown): value is Language;
export declare function validateLayoutTemplate(
  value: unknown,
): value is LayoutTemplate;
export declare function validateLease(value: unknown): value is Lease;
export declare function validateLeaseAcquireParams(
  value: unknown,
): value is LeaseAcquireParams;
export declare function validateLeaseKind(value: unknown): value is LeaseKind;
export declare function validateLeaseReleaseParams(
  value: unknown,
): value is LeaseReleaseParams;
export declare function validateLeaseRenewParams(
  value: unknown,
): value is LeaseRenewParams;
export declare function validateLeaseState(value: unknown): value is LeaseState;
export declare function validateLimits(value: unknown): value is Limits;
export declare function validateLineEnding(value: unknown): value is LineEnding;
export declare function validateMemoryBudget(
  value: unknown,
): value is MemoryBudget;
export declare function validateMessageFragment(
  value: unknown,
): value is MessageFragment;
export declare function validateMotion(value: unknown): value is Motion;
export declare function validateNetworkMode(
  value: unknown,
): value is NetworkMode;
export declare function validateNodeCaptureExportParams(
  value: unknown,
): value is NodeCaptureExportParams;
export declare function validateNodeCaptureExportRecord(
  value: unknown,
): value is NodeCaptureExportRecord;
export declare function validateNodeCaptureExportRequest(
  value: unknown,
): value is NodeCaptureExportRequest;
export declare function validateNodeCaptureExportResult(
  value: unknown,
): value is NodeCaptureExportResult;
export declare function validateNodeCaptureExportSource(
  value: unknown,
): value is NodeCaptureExportSource;
export declare function validateNodeExecutionTrust(
  value: unknown,
): value is NodeExecutionTrust;
export declare function validateNodeMarketInstallParams(
  value: unknown,
): value is NodeMarketInstallParams;
export declare function validateNodeMarketPackage(
  value: unknown,
): value is NodeMarketPackage;
export declare function validateNodeMarketRating(
  value: unknown,
): value is NodeMarketRating;
export declare function validateNodeMarketRelease(
  value: unknown,
): value is NodeMarketRelease;
export declare function validateNodeMarketSearchParams(
  value: unknown,
): value is NodeMarketSearchParams;
export declare function validateNodeMarketSearchResult(
  value: unknown,
): value is NodeMarketSearchResult;
export declare function validateNodeMetrics(
  value: unknown,
): value is NodeMetrics;
export declare function validateNodePackageChangeResult(
  value: unknown,
): value is NodePackageChangeResult;
export declare function validateNodePackageDetailsReadParams(
  value: unknown,
): value is NodePackageDetailsReadParams;
export declare function validateNodePackageDetailsReadResult(
  value: unknown,
): value is NodePackageDetailsReadResult;
export declare function validateNodePackageHostProtocolVersion(
  value: unknown,
): value is NodePackageHostProtocolVersion;
export declare function validateNodePackageId(
  value: unknown,
): value is NodePackageId;
export declare function validateNodePackageIdentityParams(
  value: unknown,
): value is NodePackageIdentityParams;
export declare function validateNodePackageInstallParams(
  value: unknown,
): value is NodePackageInstallParams;
export declare function validateNodePackageInstallSource(
  value: unknown,
): value is NodePackageInstallSource;
export declare function validateNodePackageInstallation(
  value: unknown,
): value is NodePackageInstallation;
export declare function validateNodePackageIntegrity(
  value: unknown,
): value is NodePackageIntegrity;
export declare function validateNodePackageListParams(
  value: unknown,
): value is NodePackageListParams;
export declare function validateNodePackageListResult(
  value: unknown,
): value is NodePackageListResult;
export declare function validateNodePackageManifest(
  value: unknown,
): value is NodePackageManifest;
export declare function validateNodePackagePath(
  value: unknown,
): value is NodePackagePath;
export declare function validateNodePackageRegistration(
  value: unknown,
): value is NodePackageRegistration;
export declare function validateNodePackageRuntimeParams(
  value: unknown,
): value is NodePackageRuntimeParams;
export declare function validateNodePackageRuntimePhase(
  value: unknown,
): value is NodePackageRuntimePhase;
export declare function validateNodePackageRuntimeStatus(
  value: unknown,
): value is NodePackageRuntimeStatus;
export declare function validateNodePackageSetEnabledParams(
  value: unknown,
): value is NodePackageSetEnabledParams;
export declare function validateNodePackageSignature(
  value: unknown,
): value is NodePackageSignature;
export declare function validateNodePackageSourceKey(
  value: unknown,
): value is NodePackageSourceKey;
export declare function validateNodePackageSummary(
  value: unknown,
): value is NodePackageSummary;
export declare function validateNodePackageUninstallResult(
  value: unknown,
): value is NodePackageUninstallResult;
export declare function validateNodePackageVersion(
  value: unknown,
): value is NodePackageVersion;
export declare function validateNodeProtocolFileRequest(
  value: unknown,
): value is NodeProtocolFileRequest;
export declare function validateNodeProtocolFileResult(
  value: unknown,
): value is NodeProtocolFileResult;
export declare function validateNodeRuntimeLibraryRelease(
  value: unknown,
): value is NodeRuntimeLibraryRelease;
export declare function validateNodeRuntimeRelease(
  value: unknown,
): value is NodeRuntimeRelease;
export declare function validateNodeRuntimeSelfTest(
  value: unknown,
): value is NodeRuntimeSelfTest;
export declare function validateNodeSourceApproveParams(
  value: unknown,
): value is NodeSourceApproveParams;
export declare function validateNodeSourceChangeResult(
  value: unknown,
): value is NodeSourceChangeResult;
export declare function validateNodeSourceListParams(
  value: unknown,
): value is NodeSourceListParams;
export declare function validateNodeSourceListResult(
  value: unknown,
): value is NodeSourceListResult;
export declare function validateNodeSourceRevokeParams(
  value: unknown,
): value is NodeSourceRevokeParams;
export declare function validateNodeThemeEntry(
  value: unknown,
): value is NodeThemeEntry;
export declare function validateNodeThemeReference(
  value: unknown,
): value is NodeThemeReference;
export declare function validateNodeThemeTokens(
  value: unknown,
): value is NodeThemeTokens;
export declare function validateNodeThemesResult(
  value: unknown,
): value is NodeThemesResult;
export declare function validateNodeViewAssetReadParams(
  value: unknown,
): value is NodeViewAssetReadParams;
export declare function validateNodeViewAssetReadResult(
  value: unknown,
): value is NodeViewAssetReadResult;
export declare function validateObjectReadResult(
  value: unknown,
): value is ObjectReadResult;
export declare function validateObjectRef(value: unknown): value is ObjectRef;
export declare function validateOpenOcdAdaptersParams(
  value: unknown,
): value is OpenOcdAdaptersParams;
export declare function validateOpenOcdAdaptersResult(
  value: unknown,
): value is OpenOcdAdaptersResult;
export declare function validateOpenOcdFlashParams(
  value: unknown,
): value is OpenOcdFlashParams;
export declare function validateOpenOcdFlashResult(
  value: unknown,
): value is OpenOcdFlashResult;
export declare function validateOpenOcdFlashSelection(
  value: unknown,
): value is OpenOcdFlashSelection;
export declare function validateOpenOcdProfileList(
  value: unknown,
): value is OpenOcdProfileList;
export declare function validateOpenOcdProfileSummary(
  value: unknown,
): value is OpenOcdProfileSummary;
export declare function validateOpenOcdTargetParams(
  value: unknown,
): value is OpenOcdTargetParams;
export declare function validateOpenOcdTargetResult(
  value: unknown,
): value is OpenOcdTargetResult;
export declare function validateOpenParams(value: unknown): value is OpenParams;
export declare function validateOpenResult(value: unknown): value is OpenResult;
export declare function validateOperation(value: unknown): value is Operation;
export declare function validateOperationCancelParams(
  value: unknown,
): value is OperationCancelParams;
export declare function validateOperationGetParams(
  value: unknown,
): value is OperationGetParams;
export declare function validateOperationInput(
  value: unknown,
): value is OperationInput;
export declare function validateOperationInputParams(
  value: unknown,
): value is OperationInputParams;
export declare function validateOperationInputRedaction(
  value: unknown,
): value is OperationInputRedaction;
export declare function validateOperationResult(
  value: unknown,
): value is OperationResult;
export declare function validateOperationState(
  value: unknown,
): value is OperationState;
export declare function validateOperationSummary(
  value: unknown,
): value is OperationSummary;
export declare function validateOperationsSnapshot(
  value: unknown,
): value is OperationsSnapshot;
export declare function validateOverflowPolicy(
  value: unknown,
): value is OverflowPolicy;
export declare function validateOwner(value: unknown): value is Owner;
export declare function validateOwnerKind(value: unknown): value is OwnerKind;
export declare function validateParity(value: unknown): value is Parity;
export declare function validatePasteTransferParams(
  value: unknown,
): value is PasteTransferParams;
export declare function validatePositiveU64(
  value: unknown,
): value is PositiveU64;
export declare function validateProgress(value: unknown): value is Progress;
export declare function validateProtocolBatchFiles(
  value: unknown,
): value is ProtocolBatchFiles;
export declare function validateProtocolDraftInput(
  value: unknown,
): value is ProtocolDraftInput;
export declare function validateProtocolVersion(
  value: unknown,
): value is ProtocolVersion;
export declare function validatePurgeDirection(
  value: unknown,
): value is PurgeDirection;
export declare function validatePurgeOutcome(
  value: unknown,
): value is PurgeOutcome;
export declare function validatePurgeParams(
  value: unknown,
): value is PurgeParams;
export declare function validatePurgeReceipt(
  value: unknown,
): value is PurgeReceipt;
export declare function validatePurgeScope(value: unknown): value is PurgeScope;
export declare function validateQuery(value: unknown): value is Query;
export declare function validateQueryResult(
  value: unknown,
): value is QueryResult;
export declare function validateQueryValue(value: unknown): value is QueryValue;
export declare function validateQueueStatus(
  value: unknown,
): value is QueueStatus;
export declare function validateRadius(value: unknown): value is Radius;
export declare function validateRawBatch(value: unknown): value is RawBatch;
export declare function validateRawEvent(value: unknown): value is RawEvent;
export declare function validateRawPayload(value: unknown): value is RawPayload;
export declare function validateReaderGap(value: unknown): value is ReaderGap;
export declare function validateReaderGapReason(
  value: unknown,
): value is ReaderGapReason;
export declare function validateRebindDeviceIdentity(
  value: unknown,
): value is RebindDeviceIdentity;
export declare function validateRebindParams(
  value: unknown,
): value is RebindParams;
export declare function validateRecentList(value: unknown): value is RecentList;
export declare function validateReconnectState(
  value: unknown,
): value is ReconnectState;
export declare function validateReconnectStatus(
  value: unknown,
): value is ReconnectStatus;
export declare function validateRecoverPrefixParams(
  value: unknown,
): value is RecoverPrefixParams;
export declare function validateRegisterFileParams(
  value: unknown,
): value is RegisterFileParams;
export declare function validateReplayArchiveRange(
  value: unknown,
): value is ReplayArchiveRange;
export declare function validateReplayControlParams(
  value: unknown,
): value is ReplayControlParams;
export declare function validateReplayOpenParams(
  value: unknown,
): value is ReplayOpenParams;
export declare function validateReplayPeerClosed(
  value: unknown,
): value is ReplayPeerClosed;
export declare function validateReplayPeerOpenParams(
  value: unknown,
): value is ReplayPeerOpenParams;
export declare function validateReplayPeerProgress(
  value: unknown,
): value is ReplayPeerProgress;
export declare function validateReplayPeerResponse(
  value: unknown,
): value is ReplayPeerResponse;
export declare function validateReplayPeerState(
  value: unknown,
): value is ReplayPeerState;
export declare function validateReplayPeerSubmitParams(
  value: unknown,
): value is ReplayPeerSubmitParams;
export declare function validateReplayReadParams(
  value: unknown,
): value is ReplayReadParams;
export declare function validateReplayReadResult(
  value: unknown,
): value is ReplayReadResult;
export declare function validateReplayRecord(
  value: unknown,
): value is ReplayRecord;
export declare function validateReplaySearchCommand(
  value: unknown,
): value is ReplaySearchCommand;
export declare function validateReplaySearchHit(
  value: unknown,
): value is ReplaySearchHit;
export declare function validateReplaySearchPage(
  value: unknown,
): value is ReplaySearchPage;
export declare function validateReplaySearchParams(
  value: unknown,
): value is ReplaySearchParams;
export declare function validateReplaySearchResult(
  value: unknown,
): value is ReplaySearchResult;
export declare function validateReplayTransmitParams(
  value: unknown,
): value is ReplayTransmitParams;
export declare function validateReplayTransmitPreview(
  value: unknown,
): value is ReplayTransmitPreview;
export declare function validateReplayTransmitSelection(
  value: unknown,
): value is ReplayTransmitSelection;
export declare function validateReplayTransmitSpan(
  value: unknown,
): value is ReplayTransmitSpan;
export declare function validateRequestId(value: unknown): value is RequestId;
export declare function validateResourceKind(
  value: unknown,
): value is ResourceKind;
export declare function validateResultReference(
  value: unknown,
): value is ResultReference;
export declare function validateRetentionMs(
  value: unknown,
): value is RetentionMs;
export declare function validateRevealTarget(
  value: unknown,
): value is RevealTarget;
export declare function validateRevokeParams(
  value: unknown,
): value is RevokeParams;
export declare function validateRpcReply(value: unknown): value is RpcReply;
export declare function validateRpcRequest(value: unknown): value is RpcRequest;
export declare function validateRpcResult(value: unknown): value is RpcResult;
export declare function validateRs485Turnaround(
  value: unknown,
): value is Rs485Turnaround;
export declare function validateRxPayload(value: unknown): value is RxPayload;
export declare function validateSafeInteger(
  value: unknown,
): value is SafeInteger;
export declare function validateSerialBridgeParams(
  value: unknown,
): value is SerialBridgeParams;
export declare function validateSerialBridgeStatus(
  value: unknown,
): value is SerialBridgeStatus;
export declare function validateSerialConfiguration(
  value: unknown,
): value is SerialConfiguration;
export declare function validateSerialToolRecipeList(
  value: unknown,
): value is SerialToolRecipeList;
export declare function validateSessionAnnotateParams(
  value: unknown,
): value is SessionAnnotateParams;
export declare function validateSessionAnnotation(
  value: unknown,
): value is SessionAnnotation;
export declare function validateSessionAnnotationReceipt(
  value: unknown,
): value is SessionAnnotationReceipt;
export declare function validateSessionAnnotations(
  value: unknown,
): value is SessionAnnotations;
export declare function validateSessionInputs(
  value: unknown,
): value is SessionInputs;
export declare function validateSessionMetrics(
  value: unknown,
): value is SessionMetrics;
export declare function validateSessionSnapshot(
  value: unknown,
): value is SessionSnapshot;
export declare function validateSessionState(
  value: unknown,
): value is SessionState;
export declare function validateSetReadOnlyParams(
  value: unknown,
): value is SetReadOnlyParams;
export declare function validateSettingsDocumentResult(
  value: unknown,
): value is SettingsDocumentResult;
export declare function validateSettingsSaveParams(
  value: unknown,
): value is SettingsSaveParams;
export declare function validateSettingsSnapshot(
  value: unknown,
): value is SettingsSnapshot;
export declare function validateSharedSettings(
  value: unknown,
): value is SharedSettings;
export declare function validateShutdownMode(
  value: unknown,
): value is ShutdownMode;
export declare function validateShutdownReport(
  value: unknown,
): value is ShutdownReport;
export declare function validateShutdownRequested(
  value: unknown,
): value is ShutdownRequested;
export declare function validateSignedDecimal(
  value: unknown,
): value is SignedDecimal;
export declare function validateSnapshot(value: unknown): value is Snapshot;
export declare function validateSourceGap(value: unknown): value is SourceGap;
export declare function validateSourceGapReason(
  value: unknown,
): value is SourceGapReason;
export declare function validateSourceRange(
  value: unknown,
): value is SourceRange;
export declare function validateStartupConfigSnapshot(
  value: unknown,
): value is StartupConfigSnapshot;
export declare function validateStartupConfigSource(
  value: unknown,
): value is StartupConfigSource;
export declare function validateStartupLogLevel(
  value: unknown,
): value is StartupLogLevel;
export declare function validateStartupProfileReference(
  value: unknown,
): value is StartupProfileReference;
export declare function validateStateScopeRef(
  value: unknown,
): value is StateScopeRef;
export declare function validateStateScopesResult(
  value: unknown,
): value is StateScopesResult;
export declare function validateStateSnapshotParams(
  value: unknown,
): value is StateSnapshotParams;
export declare function validateStateSubscribeParams(
  value: unknown,
): value is StateSubscribeParams;
export declare function validateStopBits(value: unknown): value is StopBits;
export declare function validateStreamCreditParams(
  value: unknown,
): value is StreamCreditParams;
export declare function validateStreamCreditResult(
  value: unknown,
): value is StreamCreditResult;
export declare function validateStreamCursorResult(
  value: unknown,
): value is StreamCursorResult;
export declare function validateStreamItem(value: unknown): value is StreamItem;
export declare function validateStreamReadParams(
  value: unknown,
): value is StreamReadParams;
export declare function validateStreamReadResult(
  value: unknown,
): value is StreamReadResult;
export declare function validateStreamSubscribeParams(
  value: unknown,
): value is StreamSubscribeParams;
export declare function validateStreamSubscribeResult(
  value: unknown,
): value is StreamSubscribeResult;
export declare function validateSubscriptionCloseParams(
  value: unknown,
): value is SubscriptionCloseParams;
export declare function validateSubscriptionResult(
  value: unknown,
): value is SubscriptionResult;
export declare function validateTakeoverParams(
  value: unknown,
): value is TakeoverParams;
export declare function validateTakeoverReason(
  value: unknown,
): value is TakeoverReason;
export declare function validateTakeoverReceipt(
  value: unknown,
): value is TakeoverReceipt;
export declare function validateTarget(value: unknown): value is Target;
export declare function validateTerminalMode(
  value: unknown,
): value is TerminalMode;
export declare function validateTerminalSettings(
  value: unknown,
): value is TerminalSettings;
export declare function validateTerminalSizeParams(
  value: unknown,
): value is TerminalSizeParams;
export declare function validateTerminalSizeReceipt(
  value: unknown,
): value is TerminalSizeReceipt;
export declare function validateTerminalTypography(
  value: unknown,
): value is TerminalTypography;
export declare function validateTextExportParams(
  value: unknown,
): value is TextExportParams;
export declare function validateTheme(value: unknown): value is Theme;
export declare function validateTimePrecision(
  value: unknown,
): value is TimePrecision;
export declare function validateTimeSource(value: unknown): value is TimeSource;
export declare function validateTimestamp(value: unknown): value is Timestamp;
export declare function validateToolHandoffParams(
  value: unknown,
): value is ToolHandoffParams;
export declare function validateToolHandoffResult(
  value: unknown,
): value is ToolHandoffResult;
export declare function validateTransferDigestAlgorithm(
  value: unknown,
): value is TransferDigestAlgorithm;
export declare function validateTransferDigestSummary(
  value: unknown,
): value is TransferDigestSummary;
export declare function validateTransferReadbackOutcome(
  value: unknown,
): value is TransferReadbackOutcome;
export declare function validateTransferReadbackParams(
  value: unknown,
): value is TransferReadbackParams;
export declare function validateTransferReadbackResult(
  value: unknown,
): value is TransferReadbackResult;
export declare function validateTransferReadbackRetryOutcome(
  value: unknown,
): value is TransferReadbackRetryOutcome;
export declare function validateTransferReadbackRetryParams(
  value: unknown,
): value is TransferReadbackRetryParams;
export declare function validateTransferReadbackRetryResult(
  value: unknown,
): value is TransferReadbackRetryResult;
export declare function validateTransformReference(
  value: unknown,
): value is TransformReference;
export declare function validateTransportCapabilities(
  value: unknown,
): value is TransportCapabilities;
export declare function validateTransportSemantics(
  value: unknown,
): value is TransportSemantics;
export declare function validateTxDispatchWindow(
  value: unknown,
): value is TxDispatchWindow;
export declare function validateTxGate(value: unknown): value is TxGate;
export declare function validateTxIntent(value: unknown): value is TxIntent;
export declare function validateTxOutcome(value: unknown): value is TxOutcome;
export declare function validateTxParams(value: unknown): value is TxParams;
export declare function validateTxReceipt(value: unknown): value is TxReceipt;
export declare function validateTxSourceText(
  value: unknown,
): value is TxSourceText;
export declare function validateU64(value: unknown): value is U64;
export declare function validateUsbDfuFlashParams(
  value: unknown,
): value is UsbDfuFlashParams;
export declare function validateUsbDfuFlashResult(
  value: unknown,
): value is UsbDfuFlashResult;
export declare function validateUsbDfuFlashSelection(
  value: unknown,
): value is UsbDfuFlashSelection;
export declare function validateUsbDfuProfileList(
  value: unknown,
): value is UsbDfuProfileList;
export declare function validateUsbDfuProfileSummary(
  value: unknown,
): value is UsbDfuProfileSummary;
export declare function validateUsbDfuTarget(
  value: unknown,
): value is UsbDfuTarget;
export declare function validateUsbDfuTargetsParams(
  value: unknown,
): value is UsbDfuTargetsParams;
export declare function validateUsbDfuTargetsResult(
  value: unknown,
): value is UsbDfuTargetsResult;
export declare function validateVerificationReport(
  value: unknown,
): value is VerificationReport;
export declare function validateVerifiedNodePackageSource(
  value: unknown,
): value is VerifiedNodePackageSource;
export declare function validateVirtualSerialPair(
  value: unknown,
): value is VirtualSerialPair;
export declare function validateVirtualSerialPairRelease(
  value: unknown,
): value is VirtualSerialPairRelease;
export declare function validateVirtualSerialPairs(
  value: unknown,
): value is VirtualSerialPairs;
export declare function validateWaitBoundaryParams(
  value: unknown,
): value is WaitBoundaryParams;
export declare function validateWaitBoundaryReceipt(
  value: unknown,
): value is WaitBoundaryReceipt;
export declare function validateWireFrame(value: unknown): value is WireFrame;
export declare function validateWorkerMemorySample(
  value: unknown,
): value is WorkerMemorySample;
export declare function validateWorkerObservation(
  value: unknown,
): value is WorkerObservation;
export declare function validateWorkspaceChartBinding(
  value: unknown,
): value is WorkspaceChartBinding;
export declare function validateWorkspaceChartFormat(
  value: unknown,
): value is WorkspaceChartFormat;
export declare function validateWorkspaceConfigurationExportParams(
  value: unknown,
): value is WorkspaceConfigurationExportParams;
export declare function validateWorkspaceConfigurationImportParams(
  value: unknown,
): value is WorkspaceConfigurationImportParams;
export declare function validateWorkspaceConfigurationImportResult(
  value: unknown,
): value is WorkspaceConfigurationImportResult;
export declare function validateWorkspaceConfigurationInspection(
  value: unknown,
): value is WorkspaceConfigurationInspection;
export declare function validateWorkspaceDocument(
  value: unknown,
): value is WorkspaceDocument;
export declare function validateWorkspaceDocumentResult(
  value: unknown,
): value is WorkspaceDocumentResult;
export declare function validateWorkspaceListParams(
  value: unknown,
): value is WorkspaceListParams;
export declare function validateWorkspaceListResult(
  value: unknown,
): value is WorkspaceListResult;
export declare function validateWorkspaceSaveParams(
  value: unknown,
): value is WorkspaceSaveParams;
export declare function validateWorkspaceSnapshot(
  value: unknown,
): value is WorkspaceSnapshot;
export declare function validateWorkspaceStartupPlan(
  value: unknown,
): value is WorkspaceStartupPlan;
export declare function validateWorkspaceStartupPlanParams(
  value: unknown,
): value is WorkspaceStartupPlanParams;
export declare function validateWorkspaceSummary(
  value: unknown,
): value is WorkspaceSummary;
export declare function validateWorkspaceView(
  value: unknown,
): value is WorkspaceView;
export declare function validateXmodemReceiveParams(
  value: unknown,
): value is XmodemReceiveParams;
export declare function validateXmodemSendParams(
  value: unknown,
): value is XmodemSendParams;
export declare function validateYmodemReceiveParams(
  value: unknown,
): value is YmodemReceiveParams;
export declare function validateYmodemSendParams(
  value: unknown,
): value is YmodemSendParams;
export declare function validateYmodemSourceFile(
  value: unknown,
): value is YmodemSourceFile;
export declare function validateZmodemReceiveParams(
  value: unknown,
): value is ZmodemReceiveParams;
export declare function validateZmodemSendParams(
  value: unknown,
): value is ZmodemSendParams;
