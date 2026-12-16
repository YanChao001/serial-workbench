//! 已实现 Host 动作的具体输入输出；通用查询只增加可辨识的 wire 包装。
use crate::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogListParams {
    pub page_size: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type=String, optional)]
    pub page_token: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub catalog_version: Option<U64>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(untagged, rename_all_fields = "camelCase", deny_unknown_fields)]
pub enum OperationGetParams {
    ById {
        operation_id: Id,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::identity::non_null_option"
        )]
        #[schemars(with = "ContextToken")]
        #[specta(type=ContextToken, optional)]
        request_context: Option<ContextToken>,
    },
    ByRequest {
        actor_id: Id,
        request_id: RequestId,
        request_context: ContextToken,
    },
    ByChild {
        parent_operation_id: Id,
        child_key: PositiveU64,
    },
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum CancelReason {
    User,
    Revoked,
    Takeover,
    Shutdown,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperationCancelParams {
    pub reason: CancelReason,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StateSnapshotParams {
    pub scope_id: Id,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StateSubscribeParams {
    pub scope_id: Id,
    pub after: Cursor,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SubscriptionCloseParams {
    pub subscription_id: Id,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AuthorizationResult {
    pub grant_revision: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CancellationResult {
    pub operation_id: Id,
    pub state: OperationState,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ShutdownRequested {
    pub instance_epoch: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StreamCursorResult {
    pub target: Target,
    pub cursor: Cursor,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    content = "value",
    rename_all = "snake_case",
    deny_unknown_fields
)]
pub enum QueryResult {
    Extension(QueryValue),
    ActionCheck(ActionCheckResult),
    WorkspaceImportPreview(WorkspaceDocument),
    WorkspaceConfigurationInspection(Box<WorkspaceConfigurationInspection>),
    WorkspaceStartupPlan(Box<WorkspaceStartupPlan>),
    ExperimentPackage(Box<ExperimentPackage>),
    ExperimentInspection(Box<ExperimentInspection>),
    ClientEffect(ClientEffectResult),
    Clients(ClientListResult),
    HostMetrics(HostMetrics),
    StartupConfig(StartupConfigSnapshot),
    NodePackages(NodePackageListResult),
    SerialToolRecipes(SerialToolRecipeList),
    OpenOcdProfiles(OpenOcdProfileList),
    OpenOcdAdapters(OpenOcdAdaptersResult),
    OpenOcdTarget(OpenOcdTargetResult),
    UsbDfuTargets(UsbDfuTargetsResult),
    UsbDfuProfiles(UsbDfuProfileList),
    NodeMarketSearch(NodeMarketSearchResult),
    NodePackageDetails(NodePackageDetailsReadResult),
    NodePackageRuntime(NodePackageRuntimeStatus),
    NodeViewAsset(Box<NodeViewAssetReadResult>),
    NodeThemes(NodeThemesResult),
    NodePackageSources(NodeSourceListResult),
    CaptureStatus(CaptureStatusResult),
    CaptureTail(CaptureTailResult),
    CaptureRedactionPreview(CaptureRedactionPreviewResult),
    ReplayRead(ReplayReadResult),
    ReplayPeerState(ReplayPeerState),
    ReplayTransmitPreview(Box<ReplayTransmitPreview>),
    ReplaySearch(ReplaySearchResult),
    Recent(RecentList),
    FileMetadata(FileMetadata),
    FileRead(FileReadResult),
    FileTransferReceipts(FileTransferReceiptsResult),
    FileTransferReadProgress(FileTransferReadProgress),
    StreamCursor(StreamCursorResult),
    Scopes(StateScopesResult),
    LanRecordings(LanRecordingList),
    LanRecordingOperations(LanRecordingOperations),
    Settings(SettingsDocumentResult),
    Workspace(WorkspaceDocumentResult),
    Workspaces(WorkspaceListResult),
    CommandLibrary(CommandLibraryReadResult),
    DocumentJson(DocumentJsonResult),
    StreamRead(StreamReadResult),
    StreamDerivedRead(DerivedReadResult),
    StreamSubscribe(StreamSubscribeResult),
    StreamCredit(StreamCreditResult),
    Devices(DeviceList),
    VirtualSerialPairs(VirtualSerialPairs),
    Session(SessionSnapshot),
    SessionMetrics(SessionMetrics),
    SessionAnnotations(SessionAnnotations),
    SessionInputs(SessionInputs),
    Queue(QueueStatus),
    Catalog(CatalogListResult),
    Operation(Box<OperationResult>),
    OperationInput(OperationInput),
    Snapshot(Snapshot),
    Subscription(SubscriptionResult),
    Closed(ClosedResult),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RequestChannel {
    Control,
    Raw,
    Either,
}

impl RpcRequest {
    /// 物理连接限制从 actionId 推导，通用入口不能绕过专用 RPC 的限制。
    pub fn required_channel(&self) -> HostResult<RequestChannel> {
        let (id, expected) = match self {
            Self::Attach(_)
            | Self::BrowserAccess(_)
            | Self::BrowserFileHandoff(_)
            | Self::BrowserTakeover(_)
            | Self::LanAccess(_)
            | Self::SerialBridge(_)
            | Self::ClientRegister(_)
            | Self::ClientUnregister(_)
            | Self::ClientReceipt(_)
            | Self::RunConfirmedScript(_)
            | Self::SendConfirmedCredential(_)
            | Self::SaveLocalCredential(_)
            | Self::RunConfirmedCredentialSequence(_)
            | Self::DebugScript(_) => return Ok(RequestChannel::Control),
            Self::Query(q) => (q.action_id.as_str(), None),
            Self::Invoke(c) => (c.action_id.as_str(), None),
            Self::InvokeChild(c) => (c.action_id.as_str(), None),
            Self::CatalogList(q) => (q.action_id.as_str(), Some("catalog.list")),
            Self::OperationGet(q) => (q.action_id.as_str(), Some("operation.get")),
            Self::OperationCancel(c) => (c.action_id.as_str(), Some("operation.cancel")),
            Self::StateSnapshot(q) => (q.action_id.as_str(), Some("state.snapshot")),
            Self::StateSubscribe(q) => (q.action_id.as_str(), Some("state.subscribe")),
            Self::SubscriptionClose(q) => (q.action_id.as_str(), Some("subscription.close")),
            Self::ObjectRead(q) => (q.action_id.as_str(), Some("object.read")),
            Self::StreamRead(q) => (q.action_id.as_str(), Some("stream.read")),
            Self::StreamSubscribe(q) => (q.action_id.as_str(), Some("stream.subscribe")),
            Self::StreamCredit(q) => (q.action_id.as_str(), Some("stream.credit")),
        };
        if expected.is_some_and(|expected| expected != id) {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "RPC method and action identity differ",
            ));
        }
        Ok(match id {
            "stream.cursor"
            | "stream.read"
            | "stream.derivedRead"
            | "stream.subscribe"
            | "stream.credit"
            | "file.read"
            | "transfer.receiptsRead"
            | "transfer.readProgress"
            | "operation.input"
            | "capture.tail"
            | "replay.read"
            | "replay.search" => RequestChannel::Raw,
            "subscription.close" => RequestChannel::Either,
            _ => RequestChannel::Control,
        })
    }
}

impl BuiltinAction {
    /// Pure wire validation shared by normal admission and permission checks.
    /// Execution state, leases and CAS remain the responsibility of execution.
    pub fn validate_query_params(self, query: &Query) -> HostResult<()> {
        fn decode<T: serde::de::DeserializeOwned>(params: &JsonObject) -> HostResult<T> {
            serde_json::from_value(serde_json::to_value(params).map_err(|_| invalid())?)
                .map_err(|_| invalid())
        }
        fn invalid() -> HostError {
            HostError::new(
                "INVALID_ARGUMENT",
                "Action parameters or target identity are invalid",
            )
        }
        macro_rules! typed {
            ($ty:ty) => {{
                let _: $ty = decode(&query.params)?;
            }};
        }
        match self {
            Self::WorkspaceList => typed!(WorkspaceListParams),
            Self::CommandLibraryRead => typed!(CommandLibraryReadParams),
            Self::CommandLibraryChange => typed!(CommandLibraryChange),
            Self::CommandLibraryImport | Self::CommandLibraryExport => {
                typed!(CommandLibraryFileParams)
            }
            Self::ActionCheck => typed!(ActionCheckParams),
            Self::Client(capability) => {
                ClientEffectAction::from_params(capability, &query.params)?;
            }
            Self::HostMetrics => typed!(HostMetricsParams),
            Self::CaptureStart => typed!(CaptureStartParams),
            Self::LanRecordingStart => typed!(LanRecordingStartParams),
            Self::CaptureStop => typed!(CaptureStopParams),
            Self::CaptureStatus | Self::CaptureVerify => typed!(CaptureVerifyParams),
            Self::CaptureTail => typed!(CaptureTailParams),
            Self::CaptureRedactionPreview => typed!(CaptureRedactionPreviewParams),
            Self::CaptureRecover => typed!(RecoverPrefixParams),
            Self::CaptureExport => typed!(TextExportParams),
            Self::ReplayOpen => typed!(ReplayOpenParams),
            Self::ReplayPeerOpen => typed!(ReplayPeerOpenParams),
            Self::ReplayPeerSubmit => typed!(ReplayPeerSubmitParams),
            Self::ReplayTransmitPreview => typed!(ReplayTransmitSelection),
            Self::ReplayTransmit => typed!(ReplayTransmitParams),
            Self::ReplayRead => typed!(ReplayReadParams),
            Self::ReplaySearch => typed!(ReplaySearchParams),
            Self::ReplayControl => typed!(ReplayControlParams),
            Self::DeviceRebind => typed!(RebindParams),
            Self::VirtualSerialPairRelease => {
                typed!(VirtualSerialPairRelease);
                if query.target.id != query.host_id {
                    return Err(invalid());
                }
            }
            Self::FavoritesSave => typed!(FavoritesSaveParams),
            Self::FileRegister => typed!(RegisterFileParams),
            Self::NodePackagesInstall => typed!(NodePackageInstallParams),
            Self::NodeMarketInstall => typed!(NodeMarketInstallParams),
            Self::NodePackageSetEnabled => typed!(NodePackageSetEnabledParams),
            Self::NodePackageRuntime => typed!(NodePackageRuntimeParams),
            Self::NodeViewAssetRead => typed!(NodeViewAssetReadParams),

            Self::NodePackageConfirmExecutionTrust
            | Self::NodePackageRevokeExecutionTrust
            | Self::NodePackageUninstall => {
                typed!(NodePackageIdentityParams)
            }
            Self::NodePackagesList => typed!(NodePackageListParams),
            Self::NodeMarketSearch => typed!(NodeMarketSearchParams),
            Self::NodePackageDetailsRead => typed!(NodePackageDetailsReadParams),
            Self::NodeSourcesList => typed!(NodeSourceListParams),
            Self::NodeSourceApproveKey => typed!(NodeSourceApproveParams),
            Self::NodeSourceRevokeKey => typed!(NodeSourceRevokeParams),
            Self::FileMetadata => typed!(FileMetadataParams),
            Self::FileRead => typed!(FileReadParams),
            Self::TransferReceiptsRead => typed!(FileTransferReceiptsParams),
            Self::TransferReadProgress => typed!(FileTransferReadProgressParams),
            Self::TransferFile => typed!(FileTransferParams),
            Self::TransferPaste => typed!(PasteTransferParams),
            Self::SettingsSave => typed!(SettingsSaveParams),
            Self::WorkspaceSave => typed!(WorkspaceSaveParams),
            Self::WorkspaceConfigurationImport => typed!(WorkspaceConfigurationImportParams),
            Self::WorkspaceConfigurationExport => typed!(WorkspaceConfigurationExportParams),
            Self::WorkspaceStartupPlan => typed!(WorkspaceStartupPlanParams),
            Self::ExperimentExport => typed!(ExperimentExportParams),
            Self::ExperimentInspect | Self::WorkspaceConfigurationInspect => {
                typed!(DocumentImportParams)
            }
            Self::SettingsImport | Self::WorkspaceImport | Self::WorkspaceImportPreview => {
                typed!(DocumentImportParams)
            }
            Self::CatalogList => typed!(CatalogListParams),
            Self::OperationGet => typed!(OperationGetParams),
            Self::OperationInput => typed!(OperationInputParams),
            Self::OperationCancel => typed!(OperationCancelParams),
            Self::StateSnapshot => typed!(StateSnapshotParams),
            Self::StateSubscribe => typed!(StateSubscribeParams),
            Self::SubscriptionClose => typed!(SubscriptionCloseParams),
            Self::Authorize => typed!(AuthorizeParams),
            Self::AuthorizeDeviceIdentity => typed!(DeviceIdentityGrantParams),
            Self::Revoke => typed!(RevokeParams),
            Self::DeviceOpen => typed!(OpenParams),
            Self::SessionTx => typed!(TxParams),
            Self::SessionTxCredential => typed!(CredentialTxParams),
            Self::SessionConfigure => typed!(ConfigureParams),
            Self::SessionControl => typed!(ControlParams),
            Self::SessionTerminalSize => typed!(TerminalSizeParams),
            Self::SessionBreak => typed!(BreakParams),
            Self::SessionSetReadOnly => typed!(SetReadOnlyParams),
            Self::SessionTakeover => typed!(TakeoverParams),
            Self::LeaseAcquire => typed!(LeaseAcquireParams),
            Self::LeaseRenew => typed!(LeaseRenewParams),
            Self::LeaseRelease => typed!(LeaseReleaseParams),
            Self::TxWaitBoundary => typed!(WaitBoundaryParams),
            Self::TxDrain => typed!(DrainParams),
            Self::SessionPurge => typed!(PurgeParams),
            Self::StreamRead => {
                let params: StreamReadParams = decode(&query.params)?;
                if params.session_id != query.target.id
                    || Some(params.session_epoch) != query.target.session_epoch
                {
                    return Err(invalid());
                }
            }
            Self::StreamDerivedRead => decode::<DerivedReadParams>(&query.params)?.validate()?,
            Self::StreamSubscribe => {
                let params: StreamSubscribeParams = decode(&query.params)?;
                if params.scope_id.as_str()
                    != format!(
                        "raw:{}:{}",
                        query.target.id,
                        query.target.session_epoch.ok_or_else(invalid)?
                    )
                    || params.after.scope_id != params.scope_id
                    || params.after.host_id != query.host_id
                    || params.after.instance_epoch != query.instance_epoch
                {
                    return Err(invalid());
                }
            }
            Self::SessionAnnotate => decode::<SessionAnnotateParams>(&query.params)?.validate()?,
            Self::StreamCredit => typed!(StreamCreditParams),
            Self::ToolHandoff => typed!(ToolHandoffParams),
            Self::SerialToolRecipes => typed!(EmptyParams),
            Self::OpenOcdProfiles => typed!(EmptyParams),
            Self::OpenOcdAdapters => typed!(OpenOcdAdaptersParams),
            Self::OpenOcdTarget => typed!(OpenOcdTargetParams),
            Self::OpenOcdFlash => typed!(OpenOcdFlashParams),
            Self::UsbDfuTargets | Self::UsbDfuWritableTargets => typed!(UsbDfuTargetsParams),
            Self::UsbDfuProfiles => typed!(EmptyParams),
            Self::UsbDfuFlash => typed!(UsbDfuFlashParams),
            Self::StateScopes
            | Self::NodeThemesList
            | Self::VirtualSerialPairList
            | Self::VirtualSerialPairCreate => {
                typed!(EmptyParams);
                if query.target.id != query.host_id {
                    return Err(invalid());
                }
            }
            Self::ClientList
            | Self::StartupConfigGet
            | Self::ReplayClose
            | Self::ReplayPeerState
            | Self::ReplayPeerClose
            | Self::DeviceRefresh
            | Self::RecentList
            | Self::StreamCursor
            | Self::SettingsRead
            | Self::SettingsExport
            | Self::WorkspaceRead
            | Self::WorkspaceExport
            | Self::DeviceList
            | Self::SessionGet
            | Self::SessionMetrics
            | Self::SessionAnnotations
            | Self::SessionInputs
            | Self::SessionClose
            | Self::TxQueueStatus
            | Self::LanRecordings
            | Self::LanRecordingOperations
            | Self::HostShutdown => typed!(EmptyParams),
        }
        Ok(())
    }
}
