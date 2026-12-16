//! 离线正式包的验证、原子安装与内容复核；来源由 Host 信任仓库提供，包内声明不能自授权。
mod archive;
mod external_tool;
mod install;
mod installed;
mod manager;
mod paths;
mod product;
mod runtime;
mod source;
mod source_store;
pub(crate) mod ui_assets;

pub use archive::verify_node_package;
pub(crate) use external_tool::VerifiedExternalTool;
#[cfg(windows)]
pub(crate) use external_tool::{ObservedOutput, run_observed_tool};
pub use install::{
    InstalledNodePackage, NodePackageInstallReceipt, NodePackageInstaller, NodePackageSnapshot,
};
pub use installed::VerifiedNodeInstallation;
pub(crate) use manager::NodePackageManager;
pub(crate) use product::{
    CONNECTION_SEQUENCE_ACTION, TRUSTED_SCRIPT_ACTION, fixture_parser,
    is_current_automation_archive, is_current_file_protocol_archive, is_current_websocket_archive,
    is_known_file_protocol_archive, is_product_connection_sequence,
};
pub(crate) use product::{is_bundled_field_decode, is_connection_sequence_device_scope};
#[cfg(test)]
use serial_workbench_core::NodePackageId;
use serial_workbench_core::{
    Digest, HostError, HostResult, Id, JsonObject, NodePackageIntegrity, NodePackageManifest,
    ObjectRef,
};
pub use serial_workbench_core::{NodeExecutionTrust, VerifiedNodePackageSource};
pub use source_store::{NodePackageSourceKey, NodePackageSourceSnapshot, NodePackageSources};

#[cfg(test)]
pub(crate) fn product_package_ids() -> impl Iterator<Item = &'static NodePackageId> {
    product::packages().iter().map(product::ProductPackage::id)
}

pub(crate) const ASCII_SEND: &str = "swb.builtin.file-protocol.ascii-send";
pub(crate) const KERMIT_SEND: &str = "swb.builtin.file-protocol.kermit-send";
pub(crate) const KERMIT_RECEIVE: &str = "swb.builtin.file-protocol.kermit-receive";
pub(crate) const VERIFY_READBACK: &str = "swb.builtin.file-protocol.verify-readback";
pub(crate) const VERIFY_READBACK_RETRY: &str = "swb.builtin.file-protocol.verify-readback-retry";
pub(crate) const XMODEM_SEND: &str = "swb.builtin.file-protocol.xmodem-send";
pub(crate) const XMODEM_RECEIVE: &str = "swb.builtin.file-protocol.xmodem-receive";
pub(crate) const YMODEM_SEND: &str = "swb.builtin.file-protocol.ymodem-send";
pub(crate) const YMODEM_RECEIVE: &str = "swb.builtin.file-protocol.ymodem-receive";
pub(crate) const ZMODEM_SEND: &str = "swb.builtin.file-protocol.zmodem-send";
pub(crate) const ZMODEM_RECEIVE: &str = "swb.builtin.file-protocol.zmodem-receive";
pub(crate) const ZMODEM_ARM_RECEIVE: &str = "swb.builtin.file-protocol.zmodem-arm-receive";
pub(crate) fn is_protocol_learning_action(action: &str) -> bool {
    matches!(
        action,
        "swb.market.protocol-learning.infer"
            | "swb.builtin.protocol-learning.infer"
            | "swb.reference.protocol-learning.infer"
    )
}

pub(crate) fn is_uart_waveform_action(action: &str) -> bool {
    matches!(
        action,
        "swb.builtin.uart-waveform.inspect"
            | "swb.builtin.uart-waveform.decode"
            | "swb.reference.uart-waveform.inspect"
            | "swb.reference.uart-waveform.decode"
            | "swb.market.baud-sync.measure"
    )
}

pub(crate) fn uart_waveform_source(params: &JsonObject) -> HostResult<Option<ObjectRef>> {
    let Some(source) = params.get("sourceRef") else {
        return Ok(None);
    };
    let invalid = |_| HostError::new("INVALID_ARGUMENT", "Invalid waveform source reference");
    let source: ObjectRef =
        serde_json::from_value(serde_json::to_value(source).map_err(invalid)?).map_err(invalid)?;
    if source.kind.as_str() != "file" || source.revision.is_none() {
        return Err(HostError::new(
            "INVALID_ARGUMENT",
            "Waveform analysis needs a fixed file reference",
        ));
    }
    Ok(Some(source))
}
use std::{
    fmt,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

#[derive(Debug, Clone)]
pub struct NodePackageLimits {
    pub max_archive_bytes: u64,
    pub max_files: usize,
    pub max_file_bytes: u64,
    pub max_total_bytes: u64,
    pub max_metadata_bytes: usize,
    pub max_path_bytes: usize,
    pub timeout: Duration,
}
impl Default for NodePackageLimits {
    fn default() -> Self {
        Self {
            max_archive_bytes: 256 * 1024 * 1024,
            max_files: 10_000,
            max_file_bytes: 64 * 1024 * 1024,
            max_total_bytes: 512 * 1024 * 1024,
            max_metadata_bytes: 1024 * 1024,
            max_path_bytes: 1024,
            timeout: Duration::from_secs(30),
        }
    }
}

/// Trusted 的密钥来自调用方已认可的来源记录；不能从归档创建此身份。
#[derive(Debug, Clone, Copy)]
pub enum NodePackageSource<'a> {
    Local,
    Trusted {
        source: &'a Id,
        key_id: &'a Id,
        public_key: &'a [u8; 32],
    },
}

pub struct VerifiedNodePackage {
    bytes: Vec<u8>,
    manifest: NodePackageManifest,
    integrity: NodePackageIntegrity,
    archive_sha256: Digest,
    verified_source: Option<VerifiedNodePackageSource>,
}
impl VerifiedNodePackage {
    pub fn manifest(&self) -> &NodePackageManifest {
        &self.manifest
    }
    pub fn integrity(&self) -> &NodePackageIntegrity {
        &self.integrity
    }
    pub fn archive_sha256(&self) -> &Digest {
        &self.archive_sha256
    }
    pub fn is_source_verified(&self) -> bool {
        self.verified_source.is_some()
    }
    pub fn verified_source(&self) -> Option<&VerifiedNodePackageSource> {
        self.verified_source.as_ref()
    }
    /// 保留已验证的不可变归档，后续安装不重新打开可能已被替换的来源路径。
    pub fn archive_bytes(&self) -> &[u8] {
        &self.bytes
    }
}
impl fmt::Debug for VerifiedNodePackage {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("VerifiedNodePackage")
            .field("id", &self.manifest.id)
            .field("version", &self.manifest.version)
            .field("archive_sha256", &self.archive_sha256)
            .field("verified_source", &self.verified_source)
            .finish_non_exhaustive()
    }
}

fn failure(code: &str, reason: &str) -> HostError {
    let mut error = HostError::new(code, "Node package verification failed");
    error.retryable = code == "HOST_BUSY";
    error.details = Some(Box::new(
        serde_json::from_value(serde_json::json!({
            "component":"nodePackage", "reason":reason
        }))
        .expect("static verification details"),
    ));
    error
}
fn invalid(reason: &str) -> HostError {
    failure("INVALID_ARGUMENT", reason)
}
fn limit(reason: &str) -> HostError {
    failure("LIMIT_EXCEEDED", reason)
}

struct Control<'a> {
    cancel: &'a AtomicBool,
    deadline: Instant,
}
impl<'a> Control<'a> {
    fn new(cancel: &'a AtomicBool, timeout: Duration) -> HostResult<Self> {
        Ok(Self {
            cancel,
            deadline: Instant::now()
                .checked_add(timeout)
                .ok_or_else(|| invalid("invalidBudget"))?,
        })
    }
    fn check(&self) -> HostResult<()> {
        if self.cancel.load(Ordering::Relaxed) {
            return Err(failure("CANCELLED", "cancelled"));
        }
        if Instant::now() >= self.deadline {
            return Err(limit("verificationDeadline"));
        }
        Ok(())
    }
    fn checked<T, E>(&self, result: Result<T, E>, reason: &str) -> HostResult<T> {
        self.check()?;
        result.map_err(|_| invalid(reason))
    }
}
