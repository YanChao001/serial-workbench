use crate::*;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

/// 手动发送的最终字节上限；单条 TX 编码后仍须适配默认 Raw 批次与源环预算。
pub const TX_MAX_BYTES: usize = 128 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum TxOutcome {
    Accepted,
    Partial,
    Rejected,
    Unknown,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum TxGate {
    Ready,
    ConfigurationPending,
    ControlUnknown,
    Closing,
    Disconnected,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum FieldStatus {
    Applied,
    Rejected,
    Unknown,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum ControlStatus {
    Confirmed,
    Failed,
    Unknown,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ByteRange {
    pub start: U64,
    pub end: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxReceipt {
    pub operation_id: Id,
    pub session_id: Id,
    pub session_epoch: U64,
    pub outcome: TxOutcome,
    pub bytes_base64: Bytes,
    pub byte_start: U64,
    pub byte_end: U64,
    pub accepted_ranges: Vec<ByteRange>,
    pub unknown_ranges: Vec<ByteRange>,
    pub peer_acknowledged: False,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "HostError")]
    #[specta(type=HostError, optional)]
    pub backend_error: Option<HostError>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CredentialTxParams {
    pub credential_ref: WorkspaceCredentialReference,
    pub configuration_revision: U64,
    pub write_wait_ms: DurationMs,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CredentialTxReceipt {
    pub outcome: TxOutcome,
    pub source_range: ByteRange,
    pub accepted_ranges: Vec<ByteRange>,
    pub unknown_ranges: Vec<ByteRange>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfigField {
    pub field: String,
    pub status: FieldStatus,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(schema_with = "config_actual_schema")]
    #[specta(type=NonNullJsonValue, optional)]
    pub actual: Option<JsonValue>,
}
fn config_actual_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({"allOf":[generator.subschema_for::<JsonValue>(),{"not":{"type":"null"}}]})
}
struct NonNullJsonValue;
impl Type for NonNullJsonValue {
    fn definition(types: &mut specta::Types) -> specta::datatype::DataType {
        let _ = JsonValue::definition(types);
        specta::datatype::DataType::Reference(specta_typescript::define("Exclude<JsonValue, null>"))
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfigReceipt {
    pub requested: SerialConfiguration,
    pub fields: Vec<ConfigField>,
    pub readback: JsonObject,
    pub revision: U64,
    pub boundary_event_seq: U64,
    pub tx_gate: TxGate,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ControlTransition {
    pub status: ControlStatus,
    pub at: Timestamp,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "HostError")]
    #[specta(type=HostError, optional)]
    pub error: Option<HostError>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BreakReceipt {
    pub assert: ControlTransition,
    pub clear: ControlTransition,
}

macro_rules! wire_enum {
    ($name:ident { $($variant:ident => $wire:literal),+ $(,)? }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
        pub enum $name { $(#[serde(rename = $wire)] $variant),+ }
    };
}
wire_enum!(DataBits { Five => "5", Six => "6", Seven => "7", Eight => "8" });
wire_enum!(Parity { None => "none", Even => "even", Odd => "odd", Mark => "mark", Space => "space" });
wire_enum!(StopBits { One => "one", OnePointFive => "onePointFive", Two => "two" });
wire_enum!(FlowControl { None => "none", RtsCts => "rtsCts", XonXoff => "xonXoff", DsrDtr => "dsrDtr" });
wire_enum!(TransportSemantics { Stream => "stream", Message => "message" });
wire_enum!(SessionState { Closed => "closed", Opening => "opening", Open => "open", Disconnected => "disconnected", Closing => "closing" });
wire_enum!(ControlState { Clear => "clear", Asserting => "asserting", Asserted => "asserted", Clearing => "clearing", Unknown => "unknown" });
wire_enum!(ControlLine { Dtr => "dtr", Rts => "rts" });
wire_enum!(PurgeDirection { Rx => "rx", Tx => "tx", Both => "both" });
wire_enum!(PurgeScope { Application => "application", Driver => "driver", Both => "both" });
wire_enum!(PurgeOutcome { Completed => "completed", Partial => "partial", Unknown => "unknown" });
wire_enum!(LeaseKind { Ordinary => "ordinary", Transaction => "transaction", Exclusive => "exclusive", FileProtocol => "file_protocol", ConfigurationTrial => "configuration_trial" });
wire_enum!(ExplicitLeaseKind { Transaction => "transaction", Exclusive => "exclusive", FileProtocol => "file_protocol", ConfigurationTrial => "configuration_trial" });
wire_enum!(LeaseState { Active => "active", Revoking => "revoking", Released => "released", Expired => "expired" });
wire_enum!(TakeoverReason { User => "user" });

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialConfiguration {
    pub baud_rate: PositiveU64,
    pub data_bits: DataBits,
    pub parity: Parity,
    pub stop_bits: StopBits,
    pub flow_control: FlowControl,
    pub read_wait_ms: DurationMs,
    pub write_wait_ms: DurationMs,
    pub reconnect_backoff_ms: DurationMs,
}
impl Default for SerialConfiguration {
    fn default() -> Self {
        Self {
            baud_rate: PositiveU64::try_from(U64::from(9600)).expect("positive baud"),
            data_bits: DataBits::Eight,
            parity: Parity::None,
            stop_bits: StopBits::One,
            flow_control: FlowControl::None,
            read_wait_ms: DurationMs::try_from(U64::from(20)).expect("read wait"),
            write_wait_ms: DurationMs::try_from(U64::from(1000)).expect("write wait"),
            reconnect_backoff_ms: DurationMs::try_from(U64::from(500)).expect("reconnect wait"),
        }
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DriverRs485 {
    pub rs422: bool,
    pub tx_rts: bool,
    pub after_rts: bool,
    pub rx_during_tx: bool,
    pub before_ms: u32,
    pub after_ms: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransportCapabilities {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "DriverRs485")]
    #[specta(type=DriverRs485, optional)]
    pub driver_rs485: Option<DriverRs485>,
    pub semantics: TransportSemantics,
    pub configuration: bool,
    pub dtr: bool,
    pub rts: bool,
    pub finite_break: bool,
    pub queue_status: bool,
    pub drain: bool,
    pub purge_rx: bool,
    pub purge_tx: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionSnapshot {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "ReconnectStatus")]
    #[specta(type=ReconnectStatus, optional)]
    pub reconnect: Option<ReconnectStatus>,
    pub session_id: Id,
    pub device_id: Id,
    pub session_epoch: U64,
    pub revision: U64,
    pub configuration_revision: U64,
    pub state: SessionState,
    pub configuration: SerialConfiguration,
    pub read_only: bool,
    pub tx_gate: TxGate,
    pub control_state: ControlState,
    pub capabilities: TransportCapabilities,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Lease")]
    #[specta(type=Lease, optional)]
    pub lease: Option<Lease>,
}
/// 当前连接代次内驱动报告各错误标志的次数，不代表出错字节数。
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LineErrorReports {
    pub framing: U64,
    pub parity: U64,
    pub overrun: U64,
    pub rx_overflow: U64,
    pub break_signal: U64,
}
impl Default for LineErrorReports {
    fn default() -> Self {
        Self {
            framing: 0.into(),
            parity: 0.into(),
            overrun: 0.into(),
            rx_overflow: 0.into(),
            break_signal: 0.into(),
        }
    }
}
pub const SESSION_ANNOTATION_MAX_BYTES: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionAnnotateParams {
    pub event_seq: U64,
    pub text: String,
}

impl SessionAnnotateParams {
    pub fn validate(&self) -> HostResult<()> {
        if self.event_seq.get() == 0
            || self.text.len() > SESSION_ANNOTATION_MAX_BYTES
            || self.text.trim().is_empty()
            || self
                .text
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\r' | '\n' | '\t'))
        {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Invalid session annotation",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionAnnotation {
    pub actor_id: Id,
    pub event_seq: U64,
    pub text: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionAnnotations {
    pub items: Vec<SessionAnnotation>,
}

/// 操作历史仅记录目标事件，正文由受内容权限保护的会话查询返回。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionAnnotationReceipt {
    pub event_seq: U64,
}

/// 当前 Host instance 的会话累计值；重连重启连接时长和驱动错误报告计数。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionMetrics {
    pub session_id: Id,
    pub session_epoch: U64,
    pub instance_epoch: U64,
    pub observed_at: Timestamp,
    pub observed_mono_ns: U64,
    pub connection_duration_ms: U64,
    pub rx_bytes: U64,
    pub tx_accepted_bytes: U64,
    pub tx_unknown_bytes: U64,
    pub rx_read_errors: U64,
    pub tx_write_errors: U64,
    pub rx_bytes_per_second: U64,
    pub tx_accepted_bytes_per_second: U64,
    pub rate_window_ms: U64,
    pub rate_resolution_ms: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "LineErrorReports")]
    #[specta(type=LineErrorReports, optional)]
    pub line_error_reports: Option<LineErrorReports>,
    pub frame_counts_available: False,
}
/// owner 实际读取的输入线；不表示输出线设定，也不提供边沿历史。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SessionInputs {
    pub session_id: Id,
    pub session_epoch: U64,
    pub sampled_at: Timestamp,
    pub sampled_mono_ns: U64,
    pub cts: bool,
    pub dsr: bool,
    pub ri: bool,
    pub cd: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenParams {
    pub configuration: SerialConfiguration,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "DeviceBindingReference")]
    #[specta(type=DeviceBindingReference, optional)]
    pub binding: Option<DeviceBindingReference>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "JsonObject")]
    #[specta(type = JsonObject, optional)]
    pub transport_params: Option<JsonObject>,
}
pub const WSS_CLIENT_CERTIFICATE_PARAMETER: &str = "clientCertificateSha256";
pub const BUILTIN_WEBSOCKET_TRANSPORT_ACTION: &str = "swb.builtin.websocket.transport";
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenResult {
    pub session_id: Id,
    pub session_epoch: U64,
    pub revision: U64,
    pub reused: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "HostError")]
    #[specta(type=HostError, optional)]
    pub recent_error: Option<HostError>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialToolRecipeList {
    pub install_revision: U64,
    pub recipes: Vec<SerialToolRecipeSummary>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialToolRecipeSummary {
    pub recipe_id: Id,
    pub package_id: NodePackageId,
    pub display_name: String,
    pub package_version: crate::NodePackageVersion,
    pub archive_sha256: Digest,
    pub tool_id: Id,
    pub tool_version: String,
    pub source: Id,
    pub licenses: Vec<String>,
    pub sector_size: u32,
    pub address_limit: u32,
    pub accepts_offset: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolHandoffParams {
    pub package_id: NodePackageId,
    pub expected_install_revision: U64,
    pub archive_sha256: Digest,
    pub tool_id: Id,
    pub timeout_ms: DurationMs,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "EsptoolFlashParams")]
    #[specta(type=EsptoolFlashParams, optional)]
    pub esptool: Option<EsptoolFlashParams>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "SerialToolRecipeParams")]
    #[specta(type=SerialToolRecipeParams, optional)]
    pub recipe: Option<SerialToolRecipeParams>,
}

impl ToolHandoffParams {
    pub fn firmware_source(&self) -> Option<&ObjectRef> {
        self.recipe
            .as_ref()
            .map(|recipe| &recipe.source_ref)
            .or_else(|| self.esptool.as_ref().map(|flash| &flash.source_ref))
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialToolRecipeParams {
    pub recipe_id: Id,
    pub source_ref: ObjectRef,
    pub offset: u32,
    pub confirmed_erase_start: u32,
    pub confirmed_erase_end: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EsptoolFlashParams {
    pub source_ref: ObjectRef,
    pub offset: u32,
    pub confirmed_erase_start: u32,
    pub confirmed_erase_end: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ToolHandoffResult {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "u32")]
    #[specta(type=u32, optional)]
    pub exit_code: Option<u32>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "OpenResult")]
    #[specta(type=OpenResult, optional)]
    pub reopened: Option<OpenResult>,
    pub ownership_unconfirmed: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "EsptoolFlashResult")]
    #[specta(type=EsptoolFlashResult, optional)]
    pub esptool: Option<EsptoolFlashResult>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "SerialToolRecipeResult")]
    #[specta(type=SerialToolRecipeResult, optional)]
    pub recipe: Option<Box<SerialToolRecipeResult>>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SerialToolRecipeResult {
    pub package_id: NodePackageId,
    pub archive_sha256: Digest,
    pub recipe_id: Id,
    pub tool_id: Id,
    pub tool_version: String,
    pub source_ref: ObjectRef,
    pub firmware_sha256: Digest,
    pub offset: u32,
    pub byte_length: u32,
    pub erase_start: u32,
    pub erase_end: u32,
    pub process_started: bool,
    pub write_verified: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type=String, optional)]
    pub reopen_error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EsptoolFlashResult {
    pub source_ref: ObjectRef,
    pub firmware_sha256: Digest,
    pub offset: u32,
    pub byte_length: u32,
    pub erase_start: u32,
    pub erase_end: u32,
    pub process_started: bool,
    pub write_verified: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type=String, optional)]
    pub reopen_error_code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TransformReference {
    pub id: Id,
    pub version: String,
    pub configuration_digest: Digest,
}
pub const CHARACTER_REMAP_TRANSFORM_ID: &str = "terminal.character-remap";
pub const CHARACTER_REMAP_TRANSFORM_VERSION: &str = "1";
pub const CHARACTER_REMAP_MAX_REPLACEMENTS: usize = 16;
pub const CHARACTER_REMAP_MAX_REPLACEMENT_UTF16: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum CharacterRemapNewline {
    Keep,
    Cr,
    Lf,
    Crlf,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum CharacterRemapBackspace {
    Keep,
    Remove,
    Apply,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum CharacterRemapCase {
    Keep,
    Lower,
    Upper,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CharacterRemapReplacement {
    #[schemars(length(equal = 1))]
    pub source: String,
    #[schemars(length(max = CHARACTER_REMAP_MAX_REPLACEMENT_UTF16))]
    pub replacement: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CharacterRemapRules {
    pub newline: CharacterRemapNewline,
    pub backspace: CharacterRemapBackspace,
    pub letter_case: CharacterRemapCase,
    #[schemars(length(max = CHARACTER_REMAP_MAX_REPLACEMENTS))]
    pub replacements: Vec<CharacterRemapReplacement>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxSourceText {
    #[serde(deserialize_with = "tx_source_bytes")]
    #[schemars(schema_with = "tx_source_bytes_schema")]
    #[specta(type=Bytes)]
    pub utf8_base64: Bytes,
    pub encoding: TextEncoding,
    pub mapping: CharacterRemapRules,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxDispatchWindow {
    pub earliest_unix_ms: U64,
    pub latest_unix_ms: U64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rs485Turnaround {
    pub tx_rts: bool,
    #[serde(deserialize_with = "turnaround_delay")]
    #[schemars(schema_with = "turnaround_delay_schema")]
    #[specta(type=U64)]
    pub before_ms: U64,
    #[serde(deserialize_with = "turnaround_delay")]
    #[schemars(schema_with = "turnaround_delay_schema")]
    #[specta(type=U64)]
    pub after_ms: U64,
}

fn turnaround_delay<'de, D: serde::Deserializer<'de>>(d: D) -> Result<U64, D::Error> {
    let delay = U64::deserialize(d)?;
    if delay.get() > 1000 {
        return Err(serde::de::Error::custom("RS-485 delay exceeds 1000 ms"));
    }
    Ok(delay)
}

fn turnaround_delay_schema(_: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({"type": "string", "pattern": crate::identity::decimal_pattern(1000, 0)})
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TxParams {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Rs485Turnaround")]
    #[specta(type=Rs485Turnaround, optional)]
    pub rs485: Option<Rs485Turnaround>,
    #[serde(deserialize_with = "tx_bytes")]
    #[schemars(schema_with = "tx_bytes_schema")]
    #[specta(type=Bytes)]
    pub bytes_base64: Bytes,
    pub write_wait_ms: DurationMs,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "DurationMs")]
    #[specta(type=DurationMs, optional)]
    pub queue_wait_ms: Option<DurationMs>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "TxDispatchWindow")]
    #[specta(type=TxDispatchWindow, optional)]
    pub dispatch_window: Option<TxDispatchWindow>,

    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "ObjectRef")]
    #[specta(type=ObjectRef, optional)]
    pub source_input_ref: Option<ObjectRef>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "TxSourceText")]
    #[specta(type=TxSourceText, optional)]
    pub source_text: Option<TxSourceText>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "Vec<TransformReference>")]
    #[specta(type=Vec<TransformReference>, optional)]
    pub transforms: Option<Vec<TransformReference>>,
}
fn tx_source_bytes<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Bytes, D::Error> {
    let value = Bytes::deserialize(deserializer)?;
    if value.decoded_len() > TX_MAX_BYTES {
        return Err(serde::de::Error::custom(
            "TX source text exceeds the byte limit",
        ));
    }
    Ok(value)
}
fn tx_source_bytes_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
    schemars::json_schema!({"anyOf":[{"const":""}, tx_bytes_schema(generator)]})
}
pub(crate) fn tx_bytes<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<Bytes, D::Error> {
    let value = Bytes::deserialize(deserializer)?;
    if !(1..=TX_MAX_BYTES).contains(&value.decoded_len()) {
        return Err(serde::de::Error::custom(format!(
            "TX must contain 1 through {TX_MAX_BYTES} decoded bytes"
        )));
    }
    Ok(value)
}
pub(crate) fn tx_bytes_schema(generator: &mut schemars::SchemaGenerator) -> schemars::Schema {
    let complete = TX_MAX_BYTES / 3 * 4;
    let maximum = TX_MAX_BYTES.div_ceil(3) * 4;
    // 相同的 Base64 字符数可表示不同字节数；尾部 padding 也必须满足上限。
    if TX_MAX_BYTES.is_multiple_of(3) {
        schemars::json_schema!({"allOf":[generator.subschema_for::<Bytes>(),{"type":"string","minLength":4,"maxLength":maximum}]})
    } else {
        let padding = if TX_MAX_BYTES % 3 == 1 { "==$" } else { "=$" };
        schemars::json_schema!({"allOf":[generator.subschema_for::<Bytes>(),{"type":"string","minLength":4,"anyOf":[{"type":"string","maxLength":complete},{"type":"string","maxLength":maximum,"pattern":padding}]}]})
    }
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ConfigureParams {
    pub requested: SerialConfiguration,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ControlParams {
    pub line: ControlLine,
    pub value: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum TerminalSizeParams {
    Probe {},
    Resize {
        #[serde(deserialize_with = "terminal_dimension::<_, 4096>")]
        #[schemars(range(min = 1, max = 4096))]
        #[specta(type = u16)]
        cols: u16,
        #[serde(deserialize_with = "terminal_dimension::<_, 2048>")]
        #[schemars(range(min = 1, max = 2048))]
        #[specta(type = u16)]
        rows: u16,
    },
}

fn terminal_dimension<'de, D: serde::Deserializer<'de>, const MAX: u16>(
    d: D,
) -> Result<u16, D::Error> {
    let value = u16::deserialize(d)?;
    if (1..=MAX).contains(&value) {
        Ok(value)
    } else {
        Err(serde::de::Error::custom("Invalid terminal dimension"))
    }
}

/// Native readback can be zero before a PTY has been sized.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalSizeReceipt {
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ControlReceipt {
    pub line: ControlLine,
    pub requested: bool,
    pub status: ControlStatus,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "bool")]
    #[specta(type=bool,optional)]
    pub actual: Option<bool>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BreakParams {
    pub duration_ms: DurationMs,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SetReadOnlyParams {
    pub read_only: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Lease {
    pub lease_id: Id,
    pub session_id: Id,
    pub session_epoch: U64,
    pub actor_id: Id,
    pub owner_operation_id: Id,
    pub kind: LeaseKind,
    pub state: LeaseState,
    pub execution_mode: ExecutionMode,
    pub expires_at_mono_ns: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LeaseAcquireParams {
    pub kind: ExplicitLeaseKind,
    pub ttl_ms: DurationMs,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LeaseRenewParams {
    pub lease_id: Id,
    pub ttl_ms: DurationMs,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LeaseReleaseParams {
    pub lease_id: Id,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TakeoverParams {
    pub actor_id: Id,
    pub reason: TakeoverReason,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct TakeoverReceipt {
    pub affected_operation_ids: Vec<Id>,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WaitBoundaryParams {
    pub through_operation_id: Id,
    pub queue_wait_ms: DurationMs,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct WaitBoundaryReceipt {
    pub through_operation_id: Id,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QueueStatus {
    pub pending_bytes: U64,
    pub observed_at: Timestamp,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrainParams {
    pub write_wait_ms: DurationMs,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrainReceipt {
    pub status: ControlStatus,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PurgeParams {
    pub direction: PurgeDirection,
    pub scope: PurgeScope,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PurgeReceipt {
    pub direction: PurgeDirection,
    pub scope: PurgeScope,
    pub outcome: PurgeOutcome,
    pub affected_operation_ids: Vec<Id>,
    pub ranges: Vec<DirectionalRange>,
    pub unknown_extent: bool,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(deny_unknown_fields)]
pub struct EmptyParams {}

#[cfg(test)]
mod annotation_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn session_annotation_validates_utf8_bytes_and_rejects_forged_authors() {
        let mut params = SessionAnnotateParams {
            event_seq: 1.into(),
            text: "注".repeat(170) + "ab",
        };
        assert!(params.validate().is_ok());
        params.text.push('c');
        assert!(params.validate().is_err());
        for text in ["", " \t\r\n", "bad\0note", "bad\u{1b}note"] {
            params.text = text.into();
            assert!(params.validate().is_err());
        }
        params.text = "读数\r\n\t稳定".into();
        assert!(params.validate().is_ok());
        params.event_seq = 0.into();
        assert!(params.validate().is_err());
        assert!(
            serde_json::from_value::<SessionAnnotateParams>(json!({
                "eventSeq":"1", "text":"note", "actorId":"other"
            }))
            .is_err()
        );
    }

    #[test]
    fn session_annotation_is_a_content_query_and_a_non_transport_mutation() {
        let read = BuiltinAction::find("session.annotations").unwrap();
        let write = BuiltinAction::find("session.annotate").unwrap();
        assert!(read.is_session_observation());
        assert_eq!(read.spec().kind, ActionKind::Query);
        assert_eq!(read.spec().permissions, ["content.read"]);
        assert!(read.spec().event_types.is_empty());
        assert!(!write.is_device_action());
        assert_eq!(write.spec().kind, ActionKind::Action);
        assert_eq!(write.spec().permissions, ["device.modify", "content.read"]);
        let receipt = SessionAnnotationReceipt {
            event_seq: 1.into(),
        };
        assert_eq!(
            serde_json::to_value(receipt).unwrap(),
            json!({"eventSeq":"1"})
        );
    }
}
