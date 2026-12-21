use crate::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum ProtocolVersion {
    #[serde(rename = "1.0")]
    V1_0,
}

impl ProtocolVersion {
    pub const CURRENT: Self = Self::V1_0;

    pub const fn as_wire(self) -> &'static str {
        match self {
            Self::V1_0 => "1.0",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type, Default)]
#[serde(rename_all = "snake_case")]
pub enum ExecutionMode {
    #[default]
    Interactive,
    Independent,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObjectRef {
    pub host_id: Id,
    pub kind: ResourceKind,
    pub id: Id,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub revision: Option<U64>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RevealTarget {
    pub page_id: Id,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Id")]
    #[specta(type=Id, optional)]
    pub workspace_id: Option<Id>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Id")]
    #[specta(type=Id, optional)]
    pub session_id: Option<Id>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Id")]
    #[specta(type=Id, optional)]
    pub panel_id: Option<Id>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "ObjectRef")]
    #[specta(type=ObjectRef, optional)]
    pub result_ref: Option<ObjectRef>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Cursor {
    pub host_id: Id,
    pub instance_epoch: U64,
    pub scope_id: Id,
    pub position: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Query {
    pub protocol_version: ProtocolVersion,
    pub host_id: Id,
    pub instance_epoch: U64,
    pub actor_id: Id,
    pub request_id: RequestId,
    pub action_id: Id,
    pub target: Target,
    pub params: JsonObject,
    pub reveal_target: RevealTarget,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Call {
    pub protocol_version: ProtocolVersion,
    pub host_id: Id,
    pub instance_epoch: U64,
    pub actor_id: Id,
    pub request_id: RequestId,
    pub request_context: ContextToken,
    pub action_id: Id,
    pub target: Target,
    pub params: JsonObject,
    pub reveal_target: RevealTarget,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub expected_revision: Option<U64>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Id")]
    #[specta(type=Id, optional)]
    pub lease_id: Option<Id>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "ExecutionMode")]
    #[specta(type=ExecutionMode, optional)]
    pub execution_mode: Option<ExecutionMode>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "WorkspaceStartupSelection")]
    #[specta(type=WorkspaceStartupSelection, optional)]
    pub workspace_startup: Option<WorkspaceStartupSelection>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChildCall {
    pub protocol_version: ProtocolVersion,
    pub host_id: Id,
    pub instance_epoch: U64,
    pub actor_id: Id,
    pub task_context: ContextToken,
    pub parent_operation_id: Id,
    pub child_key: PositiveU64,
    pub action_id: Id,
    pub target: Target,
    pub params: JsonObject,
    pub reveal_target: RevealTarget,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub expected_revision: Option<U64>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Id")]
    #[specta(type=Id, optional)]
    pub lease_id: Option<Id>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Snapshot {
    pub host_id: Id,
    pub instance_epoch: U64,
    pub revision: U64,
    pub cursor: Cursor,
    pub state: JsonObject,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Delta {
    pub cursor: Cursor,
    pub previous_cursor: Cursor,
    pub revision: U64,
    pub event_type: Id,
    pub payload: JsonObject,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Limits {
    pub max_request_bytes: U64,
    pub max_page_items: U64,
    pub max_batch_bytes: U64,
    pub max_reader_queue_bytes: U64,
    pub result_retention_ms: RetentionMs,
    pub max_lease_ttl_ms: DurationMs,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum ClientKind {
    Desktop,
    Browser,
    Cli,
    Mcp,
    Node,
    Peer,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttachParams {
    pub supported_protocol_versions: Vec<String>,
    pub client_kind: ClientKind,
    pub client_id: Id,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Id")]
    #[specta(type=Id, optional)]
    pub expected_host_id: Option<Id>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttachResult {
    pub host_id: Id,
    pub instance_epoch: U64,
    pub protocol_version: ProtocolVersion,
    pub catalog_version: U64,
    pub actor_id: Id,
    pub client_id: Id,
    pub limits: Limits,
    pub request_context: ContextToken,
    pub request_context_accept_until: Timestamp,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OperationResult {
    pub operation: Operation,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SubscriptionResult {
    pub subscription_id: Id,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ClosedResult {
    pub closed: True,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ObjectReadResult {
    pub bytes_base64: Bytes,
    pub revision: U64,
    pub length: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "U64")]
    #[specta(type=U64, optional)]
    pub next_offset: Option<U64>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogListResult {
    pub catalog_version: U64,
    pub items: Vec<ActionSpec>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type=String, optional)]
    pub next_page_token: Option<String>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmedScriptInvocation {
    pub client_id: Id,
    pub call: Box<Call>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmedCredentialSend {
    pub client_id: Id,
    pub call: Box<Call>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalCredentialSaveRequest {
    pub request_id: RequestId,
    pub host_id: Id,
    pub instance_epoch: U64,
    pub name: Id,
    pub hex: String,
}

impl std::fmt::Debug for LocalCredentialSaveRequest {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("LocalCredentialSaveRequest([redacted])")
    }
}

impl Drop for LocalCredentialSaveRequest {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.hex);
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LocalCredentialSaved {
    pub credential: WorkspaceCredentialReference,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfirmedCredentialSequence {
    pub client_id: Id,
    pub call: Box<Call>,
    pub configuration_revision: U64,
    pub credentials: Vec<WorkspaceCredentialReference>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(tag = "method", content = "params", deny_unknown_fields)]
pub enum RpcRequest {
    #[serde(rename = "browser.access")]
    BrowserAccess(BrowserAccessParams),
    #[serde(rename = "browser.fileHandoff")]
    BrowserFileHandoff(BrowserFileHandoffParams),
    #[serde(rename = "browser.takeover")]
    BrowserTakeover(BrowserTakeoverParams),
    #[serde(rename = "lan.access")]
    LanAccess(LanAccessParams),
    #[serde(rename = "serialBridge.manage")]
    SerialBridge(SerialBridgeParams),
    #[serde(rename = "client.register")]
    ClientRegister(ClientRegisterParams),
    #[serde(rename = "client.unregister")]
    ClientUnregister(ClientUnregisterParams),
    #[serde(rename = "client.receipt")]
    ClientReceipt(ClientReceiptSubmission),
    #[serde(rename = "action.query")]
    Query(Query),
    #[serde(rename = "host.attach")]
    Attach(AttachParams),
    #[serde(rename = "catalog.list")]
    CatalogList(Query),
    #[serde(rename = "action.invoke")]
    Invoke(Call),
    #[serde(rename = "script.runConfirmed")]
    RunConfirmedScript(ConfirmedScriptInvocation),
    #[serde(rename = "credential.sendConfirmed")]
    SendConfirmedCredential(ConfirmedCredentialSend),
    #[serde(rename = "credential.saveLocal")]
    SaveLocalCredential(LocalCredentialSaveRequest),
    #[serde(rename = "credential.runSequenceConfirmed")]
    RunConfirmedCredentialSequence(ConfirmedCredentialSequence),
    #[serde(rename = "script.debug")]
    DebugScript(ScriptDebugRequest),
    #[serde(rename = "action.invokeChild")]
    InvokeChild(ChildCall),
    #[serde(rename = "operation.get")]
    OperationGet(Query),
    #[serde(rename = "operation.cancel")]
    OperationCancel(Call),
    #[serde(rename = "state.snapshot")]
    StateSnapshot(Query),
    #[serde(rename = "state.subscribe")]
    StateSubscribe(Query),
    #[serde(rename = "subscription.close")]
    SubscriptionClose(Query),
    #[serde(rename = "object.read")]
    ObjectRead(Query),
    #[serde(rename = "stream.read")]
    StreamRead(Query),
    #[serde(rename = "stream.subscribe")]
    StreamSubscribe(Query),
    #[serde(rename = "stream.credit")]
    StreamCredit(Query),
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(untagged)]
pub enum RpcResult {
    BrowserAccess(BrowserAccessResult),
    BrowserFileHandoff(BrowserFileHandoffProgress),
    LanAccess(LanAccessResult),
    SerialBridge(SerialBridgeStatus),
    ClientRegistration(ClientRegistration),
    ClientEffectAcknowledged(ClientEffectAcknowledged),
    ScriptDebug(ScriptDebugResponse),
    CredentialSaved(LocalCredentialSaved),
    Query(QueryResult),
    Attach(AttachResult),
    Operation(Box<OperationResult>),
    Catalog(CatalogListResult),
    Snapshot(Snapshot),
    Subscription(SubscriptionResult),
    Closed(ClosedResult),
    Object(ObjectReadResult),
    StreamRead(StreamReadResult),
    StreamCredit(StreamCreditResult),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum BrowserFileHandoffParams {
    Begin {
        target: Target,
        length: U64,
    },
    Append {
        upload_id: Id,
        offset: U64,
        bytes_base64: Bytes,
    },
    Seal {
        upload_id: Id,
    },
    Submit {
        upload_id: Id,
        call: Box<Call>,
    },
    SubmitSequence {
        upload_id: Id,
        call: Box<Call>,
    },
    Discard {
        upload_id: Id,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrowserFileHandoffProgress {
    pub upload_id: Id,
    pub received_bytes: U64,
    pub total_bytes: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Digest")]
    #[specta(type = Digest, optional)]
    pub sealed_fingerprint: Option<Digest>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase")]
pub enum BrowserAccessMode {
    ReadOnly,
    Operate,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum BrowserAccessParams {
    Status {},
    Pair {
        assets_dir: String,
        mode: BrowserAccessMode,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::identity::non_null_option"
        )]
        #[schemars(with = "U64")]
        #[specta(type = U64, optional)]
        expected_revision: Option<U64>,
    },
    Revoke {
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::identity::non_null_option"
        )]
        #[schemars(with = "U64")]
        #[specta(type = U64, optional)]
        expected_revision: Option<U64>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum BrowserTakeoverParams {
    Request { target: Target, actor_id: Id },
    Decide { takeover_id: Id, approve: bool },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrowserTakeoverRequest {
    pub takeover_id: Id,
    pub client_id: Id,
    pub device_id: Id,
    pub target: Target,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpControlRequest {
    pub request_id: RequestId,
    pub request: Box<RpcRequest>,
}

#[derive(Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HttpControlEntry {
    pub url: String,
    pub client_id: Id,
    pub credential: ContextToken,
}

impl std::fmt::Debug for HttpControlEntry {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("HttpControlEntry")
            .field("url", &self.url)
            .field("client_id", &self.client_id)
            .finish_non_exhaustive()
    }
}

#[derive(Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrowserEntry {
    pub url: String,
    pub pairing_code: ContextToken,
    pub client_id: Id,
}
impl std::fmt::Debug for BrowserEntry {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("BrowserEntry")
            .field("url", &self.url)
            .field("client_id", &self.client_id)
            .finish_non_exhaustive()
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum BrowserAccessState {
    Disabled {
        revision: U64,
    },
    Enabled {
        revision: U64,
        url: String,
        mode: BrowserAccessMode,
    },
    Pairing {
        revision: U64,
        entry: BrowserEntry,
        mode: BrowserAccessMode,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BrowserAccessResult {
    pub browser_access: BrowserAccessState,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(untagged, deny_unknown_fields)]
pub enum RpcReply {
    Success { ok: True, result: Box<RpcResult> },
    Failure { ok: False, error: HostError },
}
