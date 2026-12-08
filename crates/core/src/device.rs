use crate::{
    DurationMs, Id, PositiveU64, SerialConfiguration, TransportCapabilities, U64,
    identity::non_null_option,
};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use specta::Type;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase")]
pub enum DeviceTransportKind {
    Serial,
    Pty,
    Virtual,
    Plugin,
    Replay,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase")]
pub enum IdentityEvidence {
    SerialNumber,
    Topology,
    Unreliable,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceFingerprint {
    pub transport: DeviceTransportKind,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "u16")]
    #[specta(type = u16, optional)]
    pub vid: Option<u16>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "u16")]
    #[specta(type = u16, optional)]
    pub pid: Option<u16>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub serial_number: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub topology_path: Option<String>,
    pub evidence: IdentityEvidence,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceDescriptor {
    pub device_id: Id,
    pub host_id: Id,
    pub system_name: String,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub description: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub manufacturer: Option<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub driver: Option<String>,
    pub fingerprint: DeviceFingerprint,
    pub capabilities: TransportCapabilities,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceList {
    pub devices: Vec<DeviceDescriptor>,
    pub stale: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VirtualSerialPair {
    pub pair_id: Id,
    pub endpoints: [String; 2],
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VirtualSerialPairs {
    pub can_create_pty: bool,
    pub pairs: Vec<VirtualSerialPair>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct VirtualSerialPairRelease {
    pub pair_id: Id,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdAdaptersParams {
    pub package_id: crate::NodePackageId,
    pub expected_install_revision: U64,
    pub archive_sha256: crate::Digest,
    pub tool_id: Id,
    pub probe_id: Id,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdProfileList {
    pub profiles: Vec<OpenOcdProfileSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdProfileSummary {
    pub probe: OpenOcdAdaptersParams,
    pub profile: crate::NodeOpenOcdTargetProfile,
    pub display_name: String,
    pub tool_version: String,
    pub source: Id,
    pub licenses: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdAdaptersResult {
    pub install_revision: U64,
    pub adapters: Vec<OpenOcdAdapter>,
    pub inaccessible: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdAdapter {
    pub vendor_id: u16,
    pub product_id: u16,
    pub instance_id: String,
    pub serial_number: String,
    pub location_paths: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdTargetParams {
    pub probe: OpenOcdAdaptersParams,
    pub adapter: OpenOcdAdapter,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdTargetResult {
    pub install_revision: U64,
    pub adapter: OpenOcdAdapter,
    pub device_id_code: u32,
    pub silicon_uid: String,
    pub flash_start_address: u32,
    pub flash_byte_length: u32,
    pub sectors: Vec<OpenOcdFlashSector>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub flash_enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdFlashSector {
    pub address: u32,
    pub byte_length: u32,
    pub write_protected: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdFlashSelection {
    pub target: OpenOcdTargetParams,
    pub device_id_code: u32,
    pub silicon_uid: String,
    pub address: u32,
    pub confirmed_byte_length: u32,
    pub confirmed_erase_end: u32,
    pub timeout_ms: DurationMs,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdFlashParams {
    pub selection: OpenOcdFlashSelection,
    pub source_ref: crate::ObjectRef,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct OpenOcdFlashResult {
    pub selection: OpenOcdFlashSelection,
    pub source_ref: crate::ObjectRef,
    pub firmware_sha256: crate::Digest,
    pub write_started: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "u32")]
    #[specta(type = u32, optional)]
    pub write_exit_code: Option<u32>,
    pub write_completed: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "u32")]
    #[specta(type = u32, optional)]
    pub readback_exit_code: Option<u32>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "crate::Digest")]
    #[specta(type = crate::Digest, optional)]
    pub readback_sha256: Option<crate::Digest>,
    pub write_verified: bool,
    pub device_revalidated: bool,
    pub ownership_unconfirmed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuProfileList {
    pub profiles: Vec<UsbDfuProfileSummary>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuProfileSummary {
    pub probe: UsbDfuTargetsParams,
    pub profile: crate::NodeUsbDfuFlashProfile,
    pub display_name: String,
    pub tool_version: String,
    pub source: Id,
    pub licenses: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuTargetsParams {
    pub package_id: crate::NodePackageId,
    pub expected_install_revision: U64,
    pub archive_sha256: crate::Digest,
    pub tool_id: Id,
    pub probe_id: Id,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuTargetsResult {
    pub install_revision: U64,
    pub targets: Vec<UsbDfuTarget>,
    pub inaccessible: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuTarget {
    pub vendor_id: u16,
    pub product_id: u16,
    pub device_release: u16,
    pub device_address: u8,
    pub configuration: u8,
    pub interface: u8,
    pub path: String,
    pub alternate_setting: u8,
    pub alternate_name: String,
    pub serial_number: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuFlashSelection {
    pub probe: UsbDfuTargetsParams,
    pub target: UsbDfuTarget,
    pub address: u32,
    pub confirmed_byte_length: u32,
    pub confirmed_erase_end: u32,
    pub timeout_ms: DurationMs,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuFlashParams {
    pub selection: UsbDfuFlashSelection,
    pub source_ref: crate::ObjectRef,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UsbDfuFlashResult {
    pub selection: UsbDfuFlashSelection,
    pub source_ref: crate::ObjectRef,
    pub firmware_sha256: crate::Digest,
    pub write_started: bool,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "u32")]
    #[specta(type = u32, optional)]
    pub write_exit_code: Option<u32>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "u32")]
    #[specta(type = u32, optional)]
    pub readback_exit_code: Option<u32>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "crate::identity::non_null_option"
    )]
    #[schemars(with = "crate::Digest")]
    #[specta(type = crate::Digest, optional)]
    pub readback_sha256: Option<crate::Digest>,
    pub write_verified: bool,
    pub device_revalidated: bool,
    pub ownership_unconfirmed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReconnectPolicy {
    pub enabled: bool,
    pub max_delay_ms: DurationMs,
    pub max_attempts: PositiveU64,
}
impl Default for ReconnectPolicy {
    fn default() -> Self {
        Self {
            enabled: false,
            max_delay_ms: DurationMs::try_from(U64::from(30_000)).expect("valid default"),
            max_attempts: PositiveU64::try_from(U64::from(10)).expect("valid default"),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceBinding {
    pub binding_id: Id,
    pub host_id: Id,
    pub device_id: Id,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub port_name: Option<String>,
    pub fingerprint: DeviceFingerprint,
    pub configuration: SerialConfiguration,
    pub reconnect: ReconnectPolicy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecentConnection {
    pub device_id: Id,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "String")]
    #[specta(type = String, optional)]
    pub port_name: Option<String>,
    pub fingerprint: DeviceFingerprint,
    pub configuration: SerialConfiguration,
    pub opened_at: crate::Timestamp,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecentList {
    pub revision: U64,
    pub entries: Vec<RecentConnection>,
}

impl DeviceBinding {
    pub fn validate(&self) -> crate::HostResult<()> {
        if self.port_name.as_ref().is_some_and(|name| {
            name.trim().is_empty() || name.len() > 1024 || name.chars().any(char::is_control)
        }) {
            return Err(crate::HostError::new(
                "INVALID_ARGUMENT",
                "Invalid device port selection",
            ));
        }
        if self.reconnect.enabled
            && self.reconnect.max_delay_ms.get() < self.configuration.reconnect_backoff_ms.get()
        {
            return Err(crate::HostError::new(
                "INVALID_ARGUMENT",
                "Reconnect maximum delay is shorter than the initial delay",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DeviceBindingReference {
    pub workspace_id: Id,
    pub binding_id: Id,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "snake_case")]
pub enum ReconnectState {
    Idle,
    Waiting,
    Attempting,
    RequiresRebind,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ReconnectStatus {
    pub state: ReconnectState,
    pub attempts: U64,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "crate::HostError")]
    #[specta(type=crate::HostError, optional)]
    pub last_error: Option<crate::HostError>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RebindParams {
    pub binding_id: Id,
    pub device_id: Id,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "non_null_option"
    )]
    #[schemars(with = "RebindDeviceIdentity")]
    #[specta(type = RebindDeviceIdentity, optional)]
    pub expected_device: Option<RebindDeviceIdentity>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RebindDeviceIdentity {
    pub system_name: String,
    pub fingerprint: DeviceFingerprint,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, JsonSchema, Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FavoritesSaveParams {
    pub binding_ids: Vec<Id>,
}
