#[cfg(windows)]
use std::fs::OpenOptions;
// 位置授权与捕获资源分离；私有 parentRef 只复用现有授权，不自动授予内容读取。
#[path = "plugin_results.rs"]
mod plugin_results;
use crate::transmission::file_transfer::ReceiptJournalManifest;
use crate::{
    auth::{AuthService, AuthenticatedActor, HostIdentity},
    storage::Store,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{
    collections::VecDeque,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
const BLOCK: usize = 16384;
pub(crate) const MAX_FILE: u64 = 1024 * 1024 * 1024;
const PROOF_BUDGET: u64 = 8 * 1024 * 1024;
const PROOF_ENTRIES: usize = 64;
/// 计量最终返回的记录，包含可选设备标识。引用超限时不写入正文。
pub(crate) struct RecordBudget {
    pub remaining: usize,
    pub device_id: Option<Id>,
}
impl RecordBudget {
    pub fn fit(&self, record: ReplayRecord) -> Option<(ReplayRecord, usize)> {
        let record = record.with_device_id(self.device_id.clone());
        let size = serial_workbench_ipc::frame::encoded_length(&record, self.remaining).ok()?;
        Some((record, size))
    }
}

type ReadProofs = Arc<Mutex<VecDeque<(ObjectRef, Arc<ReadProof>)>>>;
#[derive(Clone)]
pub struct FileService {
    store: Store,
    auth: AuthService,
    identity: HostIdentity,
    read_bytes: Arc<AtomicU64>,
    proofs: ReadProofs,
    proof_bytes: Arc<AtomicU64>,
}
struct ProofLease {
    bytes: u64,
    used: Arc<AtomicU64>,
}

#[derive(Clone, Copy)]
enum Publication<'a> {
    File,
    Batch(&'a Id),
    CaptureExport(&'a Id),
}
impl Drop for ProofLease {
    fn drop(&mut self) {
        self.used.fetch_sub(self.bytes, Ordering::AcqRel);
    }
}
struct ReadProof {
    identity: String,
    length: u64,
    digest: Digest,
    stamp: ChangeStamp,
    blocks: Vec<[u8; 32]>,
    _lease: Option<ProofLease>,
}
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) struct ChangeStamp {
    modified: i128,
    changed: i128,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileBinding {
    client_id: Id,
    parent_ref: Option<ObjectRef>,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct LanRecordingBinding {
    actor_id: Id,
    session: Target,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FileDocument {
    format_version: String,
    path: PathBuf,
    purpose: FilePurpose,
    fingerprint: Digest,
    identity: String,
    parent_identity: String,
    length: U64,
    content_revision: U64,
    live: bool,
    capture_id: Option<Id>,
    owner_operation_id: Option<Id>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    lan_recording: Option<LanRecordingBinding>,
    bindings: Vec<FileBinding>,
}
#[derive(Clone, Copy)]
enum FixedReadAuthority {
    Grant,
    #[cfg(any(unix, windows))]
    ToolHandoff,
}

pub struct FixedFile {
    file: File,
    path: PathBuf,
    identity: String,
    length: u64,
    digest: Digest,
    proof: Arc<ReadProof>,
    service: FileService,
    reference: ObjectRef,
    actor: AuthenticatedActor,
    authority: FixedReadAuthority,
    _guard: PathGuard,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RecordDocument {
    format_version: String,
    source_ref: ObjectRef,
    authority: Target,
    record_ordinal: U64,
    fingerprint: Digest,
    bytes_base64: Bytes,
}
fn digest_bytes(bytes: &[u8]) -> HostResult<Digest> {
    Digest::try_from(format!("{:x}", Sha256::digest(bytes)).as_str())
}
impl FileService {
    /// Actual bytes read from registered files by this Host service and its clones.
    pub fn file_read_bytes(&self) -> u64 {
        self.read_bytes.load(Ordering::Relaxed)
    }
    pub fn read(
        &self,
        params: FileReadParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<FileReadResult> {
        if params.max_bytes.get() == 0 || params.max_bytes.get() > 65536 {
            return Err(invalid());
        }
        if let Some(result) = self.read_plugin_result(&params, actor)? {
            return Ok(result);
        }
        let (bytes, total, fingerprint) = if params.file_ref.kind.as_str() == "capture_record" {
            let document = self.record_document(&params.file_ref, actor, "content.read")?;
            let raw = STANDARD
                .decode(document.bytes_base64.as_str())
                .map_err(|_| invalid())?;
            if raw.len() > crate::capture::format::MAX_RECORD
                || digest_bytes(&raw)? != document.fingerprint
            {
                return Err(changed());
            }
            if params.offset.get() > raw.len() as u64 {
                return Err(invalid());
            }
            let start = params.offset.get() as usize;
            let end = (start + params.max_bytes.get() as usize).min(raw.len());
            (
                raw[start..end].to_vec(),
                raw.len() as u64,
                document.fingerprint,
            )
        } else {
            let mut file = self.open_fixed(&params.file_ref, actor)?;
            if params.offset.get() > file.len() {
                return Err(invalid());
            }
            let length = (file.len() - params.offset.get()).min(params.max_bytes.get()) as usize;
            let mut bytes = Vec::with_capacity(length);
            while bytes.len() < length {
                let chunk = file.read_chunk(
                    params.offset.get() + bytes.len() as u64,
                    (length - bytes.len()).min(BLOCK),
                )?;
                bytes.extend_from_slice(&chunk);
            }
            (bytes, file.len(), file.digest.clone())
        };
        self.require_reference(&params.file_ref, actor, "content.read")?;
        let next = params.offset.get() + bytes.len() as u64;
        Ok(FileReadResult {
            file_ref: params.file_ref,
            offset: params.offset,
            next_offset: next.into(),
            total_bytes: total.into(),
            bytes_base64: Bytes::try_from(STANDARD.encode(bytes))?,
            fingerprint,
            at_end: next == total,
        })
    }
    fn receipts_manifest(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<ReceiptJournalManifest> {
        if reference.host_id != self.identity.host_id
            || reference.kind.as_str() != "transfer_receipts"
        {
            return Err(invalid());
        }
        let key = Id::try_from(format!("transfer-receipts-{}", reference.id).as_str())?;
        let saved = self
            .store
            .read_document(&key)?
            .ok_or_else(|| HostError::new("NOT_FOUND", "Receipt journal was not found"))?;
        let manifest: ReceiptJournalManifest =
            serde_json::from_value(serde_json::to_value(saved.value).map_err(|_| invalid())?)
                .map_err(|_| invalid())?;
        if manifest.format_version != "0.1" {
            return Err(HostError::new(
                "FUTURE_FORMAT",
                "Receipt journal format is unsupported",
            ));
        }
        if reference
            .revision
            .is_some_and(|revision| revision.get() != 1 || !manifest.sealed)
        {
            return Err(revision_changed());
        }
        self.require_receipt_authority(&manifest, actor)?;
        Ok(manifest)
    }
    fn require_receipt_authority(
        &self,
        manifest: &ReceiptJournalManifest,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        let authorization = self.auth.snapshot(actor)?;
        authorization.require("content.read", &manifest.authority)?;
        if let Some(target) = &manifest.target_authority {
            authorization.require("metadata.read", target)?;
        }
        Ok(())
    }
    pub fn authorize_receipts(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        self.receipts_manifest(reference, actor).map(|_| ())
    }
    pub fn read_transfer_progress(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<FileTransferReadProgress> {
        let manifest = self.receipts_manifest(reference, actor)?;
        let key = crate::storage::file_transfer_read_key(&reference.id)?;
        let read = self
            .store
            .read_document(&key)?
            .map(|document| {
                document
                    .value
                    .get("read")
                    .and_then(|value| match value {
                        JsonValue::String(value) => U64::try_from(value.as_str()).ok(),
                        _ => None,
                    })
                    .ok_or_else(|| {
                        HostError::new("CORRUPT_DATA", "Transfer read progress is invalid")
                    })
            })
            .transpose()?;
        self.require_receipt_authority(&manifest, actor)?;
        let mut receipts_ref = reference.clone();
        receipts_ref.revision = manifest.sealed.then_some(1.into());
        Ok(FileTransferReadProgress { receipts_ref, read })
    }
    pub fn read_receipts(
        &self,
        params: FileTransferReceiptsParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<FileTransferReceiptsResult> {
        if params.max_receipts.get() == 0
            || params.max_receipts.get() > 256
            || params.max_bytes.get() == 0
            || params.max_bytes.get() > 256 * 1024
        {
            return Err(invalid());
        }
        let manifest = self.receipts_manifest(&params.receipts_ref, actor)?;
        if params.start_ordinal > manifest.count {
            return Err(invalid());
        }
        let mut reference = params.receipts_ref.clone();
        reference.revision = manifest.sealed.then_some(1.into());
        let mut result = FileTransferReceiptsResult {
            receipts_ref: reference,
            count: manifest.count,
            receipts: vec![],
            next_ordinal: params.start_ordinal,
            has_more: params.start_ordinal < manifest.count,
            sealed: manifest.sealed,
        };
        if serde_json::to_vec(&result).map_err(|_| invalid())?.len()
            > params.max_bytes.get() as usize
        {
            return Err(limit());
        }
        while result.next_ordinal < manifest.count
            && result.receipts.len() < params.max_receipts.get() as usize
        {
            let key = Id::try_from(
                format!(
                    "transfer-receipts-{}-{}",
                    params.receipts_ref.id, result.next_ordinal
                )
                .as_str(),
            )?;
            let saved = self
                .store
                .read_document(&key)?
                .ok_or_else(|| HostError::new("CORRUPT_DATA", "Committed receipt is missing"))?;
            let receipt: FileTransferReceipt =
                serde_json::from_value(serde_json::to_value(saved.value).map_err(|_| invalid())?)
                    .map_err(|_| invalid())?;
            result.receipts.push(receipt);
            result.next_ordinal = result.next_ordinal.checked_next()?;
            result.has_more = result.next_ordinal < result.count;
            if serde_json::to_vec(&result).map_err(|_| invalid())?.len()
                > params.max_bytes.get() as usize
            {
                result.receipts.pop();
                result.next_ordinal = (result.next_ordinal.get() - 1).into();
                result.has_more = true;
                if result.receipts.is_empty() {
                    return Err(limit());
                }
                break;
            }
        }
        self.require_receipt_authority(&manifest, actor)?;
        Ok(result)
    }
    fn record_document(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<RecordDocument> {
        if reference.host_id != self.identity.host_id
            || reference.kind.as_str() != "capture_record"
            || reference.revision != Some(1.into())
        {
            return Err(invalid());
        }
        let saved = self
            .store
            .read_document(&doc_key(&reference.id)?)?
            .ok_or_else(|| HostError::new("NOT_FOUND", "Capture record was not found"))?;
        let document: RecordDocument =
            serde_json::from_value(serde_json::to_value(saved.value).map_err(|_| invalid())?)
                .map_err(|_| invalid())?;
        if document.format_version != "0.1" {
            return Err(HostError::new(
                "FUTURE_FORMAT",
                "Capture record format is unsupported",
            ));
        }
        if document.authority.kind.as_str() == "capture" {
            let snapshot = self.auth.snapshot(actor)?;
            if snapshot.is_lan_peer() {
                self.require_reference(&document.source_ref, actor, permission)?;
                return Ok(document);
            }
        }
        self.auth.require(actor, permission, &document.authority)?;
        Ok(document)
    }
    pub(crate) fn publish_record(
        &self,
        source: &ObjectRef,
        actor: &AuthenticatedActor,
        ordinal: U64,
        json: &[u8],
        budget: RecordBudget,
    ) -> HostResult<Option<(ReplayRecord, usize)>> {
        if json.len() > crate::capture::format::MAX_RECORD {
            return Err(limit());
        }
        let authority = self.authorization_target(source, actor, "content.read")?;
        let fingerprint = digest_bytes(json)?;
        let identity = serde_json::to_vec(&(source, &authority, ordinal, &fingerprint))
            .map_err(|_| invalid())?;
        let id = Id::try_from(format!("record-{}", digest_bytes(&identity)?).as_str())?;
        let reference = ObjectRef {
            host_id: self.identity.host_id.clone(),
            kind: ResourceKind::try_from("capture_record")?,
            id: id.clone(),
            revision: Some(1.into()),
        };
        let Some(response) = budget.fit(ReplayRecord::Reference {
            record_ref: reference.clone(),
            record_ordinal: ordinal,
            json_bytes: (json.len() as u64).into(),
            json_sha256: fingerprint.clone(),
            device_id: None,
        }) else {
            return Ok(None);
        };
        let key = doc_key(&id)?;
        if self.store.read_document(&key)?.is_none() {
            let document = RecordDocument {
                format_version: "0.1".into(),
                source_ref: source.clone(),
                authority,
                record_ordinal: ordinal,
                fingerprint,
                bytes_base64: Bytes::try_from(STANDARD.encode(json))?,
            };
            let value =
                serde_json::from_value(serde_json::to_value(&document).map_err(|_| invalid())?)
                    .map_err(|_| invalid())?;
            if let Err(error) = self.store.compare_and_swap_document(&key, 0.into(), value)
                && error.code.as_str() != "REVISION_CONFLICT"
            {
                return Err(error);
            }
        }
        self.record_document(&reference, actor, "content.read")?;
        Ok(Some(response))
    }
    pub fn new(store: Store, auth: AuthService, identity: HostIdentity) -> Self {
        Self {
            store,
            auth,
            identity,
            read_bytes: Arc::new(AtomicU64::new(0)),
            proofs: Arc::new(Mutex::new(VecDeque::new())),
            proof_bytes: Arc::new(AtomicU64::new(0)),
        }
    }
    pub fn register(
        &self,
        params: RegisterFileParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        if !actor.is_user_control() {
            return Err(denied());
        }
        self.auth.require(
            actor,
            "auth.manage",
            &Target {
                host_id: self.identity.host_id.clone(),
                kind: ResourceKind::try_from("host")?,
                id: self.identity.host_id.clone(),
                session_id: None,
                session_epoch: None,
            },
        )?;
        let bounded = params.purpose == FilePurpose::CapturePeerSource;
        let purpose = if bounded {
            FilePurpose::CaptureSource
        } else {
            params.purpose
        };
        let path = selected_path(Path::new(&params.path))?;
        validate_path(&path, purpose == FilePurpose::CaptureTarget)?;
        let guard = PathGuard::new(&path)?;
        let parent_identity = directory_identity(path.parent().ok_or_else(invalid)?)?;
        let (identity, length, fingerprint) = if purpose == FilePurpose::ReadFile {
            let mut file = open_regular(&path)?;
            let length = file.metadata().map_err(io_error)?.len();
            if length > MAX_FILE {
                return Err(limit());
            }
            (
                file_identity(&file)?,
                length,
                hash_reader(&mut file, &self.read_bytes)?.0,
            )
        } else if purpose == FilePurpose::ProtocolDirectory {
            (guard.directory_identity()?, 0, zero_digest())
        } else if path.exists() {
            if !fs::metadata(&path).map_err(io_error)?.is_dir() {
                return Err(invalid());
            }
            if purpose == FilePurpose::CaptureSource {
                // Identify a container without rejecting a damaged recoverable prefix.
                guard.child("manifest.json")?.open_file()?;
            }
            (
                directory_identity(&path)?,
                0,
                crate::capture::format::fingerprint_with_budget(
                    &path,
                    bounded.then_some(crate::capture::format::REPLAY_PEER_SOURCE_BYTES),
                )?,
            )
        } else {
            (String::new(), 0, zero_digest())
        };
        let document = FileDocument {
            format_version: "0.1".into(),
            path: guard.checked_path().to_path_buf(),
            purpose,
            fingerprint,
            identity,
            parent_identity,
            length: length.into(),
            content_revision: 1.into(),
            live: false,
            capture_id: None,
            owner_operation_id: None,
            lan_recording: None,
            bindings: vec![FileBinding {
                client_id: actor.client_id().clone(),
                parent_ref: None,
            }],
        };
        let id = Id::try_from(format!("file-{}", uuid::Uuid::new_v4()).as_str())?;
        self.save(&id, 0.into(), &document)?;
        Ok(ObjectRef {
            host_id: self.identity.host_id.clone(),
            kind: ResourceKind::try_from("file")?,
            id,
            revision: Some(1.into()),
        })
    }
    pub(crate) fn lan_recording_destination(
        &self,
        session: &Target,
        operation: &Id,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        let authorization = self.auth.snapshot(actor)?;
        if !authorization.is_lan_peer() {
            return Err(denied());
        }
        authorization.require(LAN_RECORD_PERMISSION, session)?;
        let root = self.store.profile().join("host-v0/lan-recordings");
        serial_workbench_ipc::prepare_private_directory(&root)?;
        let path = root.join(format!("{operation}.swbr"));
        let guard = PathGuard::new(&path)?;
        let reference = ObjectRef {
            host_id: self.identity.host_id.clone(),
            kind: ResourceKind::try_from("file")?,
            id: Id::try_from(format!("lan-recording-{operation}").as_str())?,
            revision: Some(1.into()),
        };
        let document = FileDocument {
            format_version: "0.1".into(),
            path: guard.checked_path().to_path_buf(),
            purpose: FilePurpose::CaptureTarget,
            fingerprint: zero_digest(),
            identity: String::new(),
            parent_identity: guard.parent_identity()?,
            length: 0.into(),
            content_revision: 1.into(),
            live: false,
            capture_id: None,
            owner_operation_id: None,
            lan_recording: Some(LanRecordingBinding {
                actor_id: actor.id().clone(),
                session: session.clone(),
            }),
            bindings: vec![FileBinding {
                client_id: actor.client_id().clone(),
                parent_ref: None,
            }],
        };
        self.save(&reference.id, 0.into(), &document)?;
        Ok(reference)
    }

    fn load(&self, reference: &ObjectRef) -> HostResult<(U64, FileDocument)> {
        let (revision, document) = self.load_registration(reference)?;
        if reference
            .revision
            .is_some_and(|revision| revision != document.content_revision || document.live)
            || reference.revision.is_none() && document.capture_id.is_none()
        {
            return Err(revision_changed());
        }
        Ok((revision, document))
    }

    pub(crate) fn validate_lan_capture_share(&self, reference: &ObjectRef) -> HostResult<()> {
        if reference.kind.as_str() != "capture" || reference.revision.is_none() {
            return Err(invalid());
        }
        self.load(reference).map(|_| ())
    }

    pub(crate) fn list_lan_recordings(
        &self,
        actor: &AuthenticatedActor,
    ) -> HostResult<LanRecordingList> {
        let authorization = self.auth.snapshot(actor)?;
        let candidates = authorization.lan_recording_candidates();
        let mut recordings = Vec::with_capacity(candidates.len());
        for reference in candidates {
            match self.require_reference(&reference, actor, "content.read") {
                Ok(()) => recordings.push(reference),
                Err(error)
                    if matches!(
                        error.code.as_str(),
                        "PERMISSION_DENIED" | "NOT_FOUND" | "REVISION_CONFLICT"
                    ) => {}
                Err(error) => return Err(error),
            }
        }
        if self.auth.snapshot(actor)?.grant_revision() != authorization.grant_revision() {
            return Err(denied());
        }
        Ok(LanRecordingList { recordings })
    }
    fn load_registration(&self, reference: &ObjectRef) -> HostResult<(U64, FileDocument)> {
        if reference.host_id != self.identity.host_id
            || !["file", "capture"].contains(&reference.kind.as_str())
        {
            return Err(invalid());
        }
        let saved = self
            .store
            .read_document(&doc_key(&reference.id)?)?
            .ok_or_else(|| HostError::new("NOT_FOUND", "File reference was not found"))?;
        let document: FileDocument =
            serde_json::from_value(serde_json::to_value(saved.value).map_err(|_| invalid())?)
                .map_err(|_| invalid())?;
        if document.format_version != "0.1" {
            return Err(HostError::new(
                "FUTURE_FORMAT",
                "File reference format is unsupported",
            ));
        }
        if reference.kind.as_str()
            != if document.capture_id.is_some() {
                "capture"
            } else {
                "file"
            }
        {
            return Err(invalid());
        }
        Ok((saved.revision, document))
    }
    fn save(&self, id: &Id, expected: U64, document: &FileDocument) -> HostResult<()> {
        let value = serde_json::from_value(serde_json::to_value(document).map_err(|_| invalid())?)
            .map_err(|_| invalid())?;
        self.store
            .compare_and_swap_document(&doc_key(id)?, expected, value)?;
        Ok(())
    }
    /// 统一 dispatcher 可在入队和执行时调用；返回授权对象，不返回路径。
    pub fn authorization_target(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<Target> {
        self.reference_authority(reference, actor, permission, true)
    }
    /// 历史操作只读取已保存事实；原授权仍检查当前 grants，内容修订只约束实际内容读取。
    pub(crate) fn require_inspection_reference(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<()> {
        if !matches!(permission, "content.read" | "metadata.read") {
            return Err(denied());
        }
        self.reference_authority(reference, actor, permission, false)
            .map(|_| ())
    }
    fn reference_authority(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
        fixed_content: bool,
    ) -> HostResult<Target> {
        if let Some(target) = self.plugin_result_authority(reference, actor, permission)? {
            return Ok(target);
        }
        if reference.kind.as_str() == "capture_record" {
            return Ok(self
                .record_document(reference, actor, permission)?
                .authority);
        }
        let snapshot = self.auth.snapshot(actor)?;
        let lan_capture = snapshot.is_lan_peer() && reference.kind.as_str() == "capture";
        if lan_capture {
            let authority = target(reference);
            if snapshot
                .require_lan_capture(permission, &authority, reference.revision)
                .is_ok()
            {
                self.load(reference)?;
                return Ok(authority);
            }
        }
        let load = |reference: &ObjectRef| {
            if fixed_content {
                self.load(reference)
            } else {
                self.load_registration(reference)
            }
        };
        let reading = matches!(permission, "content.read" | "metadata.read");
        let (_, document) = if lan_capture {
            let (_, registered) = self.load_registration(reference).map_err(|error| {
                if error.code == "NOT_FOUND" {
                    denied()
                } else {
                    error
                }
            })?;
            if !registered.lan_recording.as_ref().is_some_and(|binding| {
                binding.actor_id == *actor.id()
                    && snapshot
                        .require(LAN_RECORD_PERMISSION, &binding.session)
                        .is_ok()
            }) {
                return Err(denied());
            }
            load(reference)?
        } else {
            load(reference)?
        };
        if snapshot.is_lan_peer()
            && let Some(binding) = &document.lan_recording
        {
            if binding.actor_id != *actor.id() {
                return Err(denied());
            }
            snapshot.require(LAN_RECORD_PERMISSION, &binding.session)?;
            if reading {
                if lan_capture
                    && fixed_content
                    && permission == "content.read"
                    && reference.revision.is_none()
                {
                    return Err(denied());
                }
                snapshot.require(permission, &binding.session)?;
                return Ok(target(reference));
            }
            if permission == "workspace.modify" {
                return Ok(binding.session.clone());
            }
            return Err(denied());
        }
        for binding in document
            .bindings
            .iter()
            .filter(|b| reading || b.client_id == *actor.client_id())
        {
            let authority = if let Some(parent) = &binding.parent_ref {
                let (_, parent_document) = load(parent)?;
                if parent_document.capture_id.is_some()
                    || !(parent_document.purpose == FilePurpose::CaptureTarget
                        || (reading && parent_document.purpose == FilePurpose::ProtocolDirectory))
                    || !parent_document.bindings.iter().any(|b| {
                        (reading || b.client_id == *actor.client_id()) && b.parent_ref.is_none()
                    })
                {
                    continue;
                }
                target(parent)
            } else {
                target(reference)
            };
            if self.auth.require(actor, permission, &authority).is_ok() {
                return Ok(authority);
            }
        }
        Err(denied())
    }
    pub fn require_reference(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<()> {
        self.authorization_target(reference, actor, permission)
            .map(|_| ())
    }
    fn document(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<FileDocument> {
        self.require_reference(reference, actor, permission)?;
        Ok(self.load(reference)?.1)
    }
    pub fn metadata(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<FileMetadata> {
        if let Some(metadata) = self.plugin_result_metadata(reference, actor, "metadata.read")? {
            return Ok(metadata);
        }
        let d = self.document(reference, actor, "metadata.read")?;
        let mut result = reference.clone();
        result.revision = if d.live {
            None
        } else {
            Some(d.content_revision)
        };
        Ok(FileMetadata {
            file_ref: result,
            purpose: d.purpose,
            length: d.length,
            fingerprint: d.fingerprint,
        })
    }
    pub(crate) fn recording_metadata(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<FileMetadata> {
        self.require_inspection_reference(reference, actor, "content.read")?;
        self.require_inspection_reference(reference, actor, "metadata.read")?;
        let (_, document) = self.load(reference)?;
        if document.live
            || matches!(
                document.purpose,
                FilePurpose::ReadFile | FilePurpose::ProtocolDirectory
            )
            || (document.purpose == FilePurpose::CaptureTarget && document.capture_id.is_none())
        {
            return Err(HostError::new(
                "NOT_FOUND",
                "No fixed recording is registered",
            ));
        }
        let mut fixed = reference.clone();
        fixed.revision = Some(document.content_revision);
        Ok(FileMetadata {
            file_ref: fixed,
            purpose: document.purpose,
            length: document.length,
            fingerprint: document.fingerprint,
        })
    }
    /// 内容查询沿现有修订与授权规则获取本次真实引用，不要求 metadata.read。
    pub(crate) fn current_reference(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        if let Some(metadata) = self.plugin_result_metadata(reference, actor, "content.read")? {
            return Ok(metadata.file_ref);
        }
        let document = self.document(reference, actor, "content.read")?;
        let mut current = reference.clone();
        current.revision = if document.live {
            None
        } else {
            Some(document.content_revision)
        };
        Ok(current)
    }
    pub(crate) fn resolve(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        write: bool,
    ) -> HostResult<PathGuard> {
        self.resolve_authorized(
            reference,
            actor,
            if write {
                "workspace.modify"
            } else {
                "content.read"
            },
            None,
        )
    }
    pub(crate) fn resolve_recovery_source_path(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<PathGuard> {
        let (document, guard) =
            self.resolve_document_path(reference, actor, "content.read", None)?;
        if document.purpose != FilePurpose::CaptureSource {
            return Err(invalid());
        }
        Ok(guard)
    }
    pub(crate) fn resolve_replay_source(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        bytes: u64,
    ) -> HostResult<PathGuard> {
        self.resolve_authorized(reference, actor, "content.read", Some(bytes))
    }
    pub(crate) fn protocol_directory(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<PathGuard> {
        let document = self.document(reference, actor, "workspace.modify")?;
        if document.purpose != FilePurpose::ProtocolDirectory || document.capture_id.is_some() {
            return Err(denied());
        }
        let guard = PathGuard::new(&document.path)?;
        if guard.parent_identity()? != document.parent_identity
            || guard.directory_identity()? != document.identity
        {
            return Err(changed());
        }
        Ok(guard)
    }
    pub(crate) fn prove_replay_source(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        bytes: u64,
    ) -> HostResult<crate::capture::format::ReplaySourceProof> {
        let (document, guard) =
            self.resolve_document_path(reference, actor, "content.read", Some(bytes))?;
        if document.live
            || reference.revision.is_none()
            || (document.capture_id.is_none() && document.purpose != FilePurpose::CaptureSource)
        {
            return Err(changed());
        }
        let (fingerprint, proof) = crate::capture::format::prove_replay_source(guard, bytes)?;
        if fingerprint != document.fingerprint {
            return Err(changed());
        }
        Ok(proof)
    }
    pub(crate) fn resolve_metadata(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<PathGuard> {
        self.resolve_authorized(reference, actor, "metadata.read", None)
    }
    fn resolve_authorized(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
        capture_budget: Option<u64>,
    ) -> HostResult<PathGuard> {
        let (document, guard) =
            self.resolve_document_path(reference, actor, permission, capture_budget)?;
        if ((document.capture_id.is_some() && reference.revision.is_some())
            || (document.capture_id.is_none() && document.purpose == FilePurpose::CaptureSource))
            && crate::capture::format::fingerprint_with_budget(&document.path, capture_budget)?
                != document.fingerprint
        {
            return Err(changed());
        }
        Ok(guard)
    }
    fn resolve_document_path(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        permission: &str,
        capture_budget: Option<u64>,
    ) -> HostResult<(FileDocument, PathGuard)> {
        let d = self.document(reference, actor, permission)?;
        let write = permission == "workspace.modify";
        if d.purpose == FilePurpose::ProtocolDirectory
            || (write && d.purpose != FilePurpose::CaptureTarget && d.capture_id.is_none())
        {
            return Err(denied());
        }
        let guard = PathGuard::new(&d.path)?;
        if guard.parent_identity()? != d.parent_identity {
            return Err(changed());
        }
        if let Some(capture_id) = &d.capture_id {
            if manifest_id_with_budget(&d.path, capture_budget)? != *capture_id {
                return Err(revision_changed());
            }
            if guard.directory_identity()? != d.identity {
                return Err(changed());
            }
        }
        Ok((d, guard))
    }
    pub(crate) fn begin_capture(
        &self,
        location: &ObjectRef,
        path: &Path,
        capture_id: &Id,
        actor: &AuthenticatedActor,
        append: bool,
        owner_operation_id: Option<Id>,
    ) -> HostResult<ObjectRef> {
        let parent = self.document(location, actor, "workspace.modify")?;
        if parent.purpose != FilePurpose::CaptureTarget
            || parent.capture_id.is_some()
            || path.parent() != parent.path.parent()
        {
            return Err(denied());
        }
        if manifest_id(path)? != *capture_id {
            return Err(changed());
        }
        let key = doc_key(capture_id)?;
        let existing = self.store.read_document(&key)?;
        let (stored_revision, mut document) = if let Some(saved) = existing {
            let mut doc: FileDocument =
                serde_json::from_value(serde_json::to_value(saved.value).map_err(|_| invalid())?)
                    .map_err(|_| invalid())?;
            if !append
                || doc.capture_id.as_ref() != Some(capture_id)
                || doc.path != path
                || doc.live
            {
                return Err(revision_changed());
            }
            doc.content_revision = doc.content_revision.checked_next()?;
            (saved.revision, doc)
        } else {
            (
                0.into(),
                FileDocument {
                    format_version: "0.1".into(),
                    path: path.to_path_buf(),
                    purpose: FilePurpose::CaptureSource,
                    fingerprint: zero_digest(),
                    identity: directory_identity(path)?,
                    parent_identity: directory_identity(path.parent().ok_or_else(invalid)?)?,
                    length: 0.into(),
                    content_revision: 1.into(),
                    live: true,
                    capture_id: Some(capture_id.clone()),
                    owner_operation_id: None,
                    lan_recording: parent.lan_recording.clone(),
                    bindings: vec![],
                },
            )
        };
        if !document
            .bindings
            .iter()
            .any(|b| b.client_id == *actor.client_id() && b.parent_ref.as_ref() == Some(location))
        {
            if document.bindings.len() >= 64 {
                return Err(limit());
            }
            document.bindings.push(FileBinding {
                client_id: actor.client_id().clone(),
                parent_ref: Some(location.clone()),
            });
        }
        document.live = true;
        document.owner_operation_id = owner_operation_id;
        document.fingerprint = zero_digest();
        self.save(capture_id, stored_revision, &document)?;
        Ok(ObjectRef {
            host_id: self.identity.host_id.clone(),
            kind: ResourceKind::try_from("capture")?,
            id: capture_id.clone(),
            revision: None,
        })
    }
    pub(crate) fn publish_capture(
        &self,
        reference: &ObjectRef,
        path: &Path,
        fingerprint: &Digest,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        self.require_reference(reference, actor, "workspace.modify")?;
        let (revision, mut doc) = self.load(reference)?;
        if doc.capture_id.as_ref() != Some(&manifest_id(path)?)
            || crate::capture::format::fingerprint(path)? != *fingerprint
        {
            return Err(changed());
        }
        doc.path = path.to_path_buf();
        doc.identity = directory_identity(path)?;
        doc.parent_identity = directory_identity(path.parent().ok_or_else(invalid)?)?;
        doc.fingerprint = fingerprint.clone();
        doc.live = false;
        self.save(&reference.id, revision, &doc)?;
        Ok(ObjectRef {
            revision: Some(doc.content_revision),
            ..reference.clone()
        })
    }
    pub(crate) fn capture_owner(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<Option<Id>> {
        let document = self.document(reference, actor, "metadata.read")?;
        if document.purpose != FilePurpose::CaptureSource {
            return Err(invalid());
        }
        Ok(document.owner_operation_id)
    }
    /// 本机控制身份没有普通内容授权。烧录只接纳该客户端直接登记的固定普通文件。
    fn tool_firmware_document(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        historical: bool,
    ) -> HostResult<FileDocument> {
        self.auth.require_control(actor)?;
        if reference.revision.is_none() || reference.kind.as_str() != "file" {
            return Err(denied());
        }
        let (_, document) = if historical {
            self.load_registration(reference)?
        } else {
            self.load(reference)?
        };
        if document.purpose != FilePurpose::ReadFile
            || !document.bindings.iter().any(|binding| {
                binding.client_id == *actor.client_id() && binding.parent_ref.is_none()
            })
        {
            return Err(denied());
        }
        Ok(document)
    }

    pub(crate) fn require_tool_firmware(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        historical: bool,
    ) -> HostResult<()> {
        self.tool_firmware_document(reference, actor, historical)
            .map(|_| ())
    }

    #[cfg(any(unix, windows))]
    pub(crate) fn tool_firmware_length(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<u64> {
        Ok(self
            .tool_firmware_document(reference, actor, false)?
            .length
            .get())
    }

    #[cfg(any(unix, windows))]
    pub(crate) fn open_tool_firmware(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        check: impl FnMut() -> HostResult<()>,
    ) -> HostResult<FixedFile> {
        self.open_fixed_with_authority(reference, actor, FixedReadAuthority::ToolHandoff, check)
    }

    fn fixed_read_document(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        authority: FixedReadAuthority,
    ) -> HostResult<FileDocument> {
        match authority {
            FixedReadAuthority::Grant => self.document(reference, actor, "content.read"),
            #[cfg(any(unix, windows))]
            FixedReadAuthority::ToolHandoff => self.tool_firmware_document(reference, actor, false),
        }
    }

    pub fn open_fixed(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<FixedFile> {
        self.open_fixed_checked(reference, actor, || Ok(()))
    }
    /// 证明获取本身也分块接受所属任务的取消、期限与授权控制。
    pub fn open_fixed_checked(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        check: impl FnMut() -> HostResult<()>,
    ) -> HostResult<FixedFile> {
        self.open_fixed_with_authority(reference, actor, FixedReadAuthority::Grant, check)
    }

    fn open_fixed_with_authority(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
        authority: FixedReadAuthority,
        mut check: impl FnMut() -> HostResult<()>,
    ) -> HostResult<FixedFile> {
        check()?;
        let d = self.fixed_read_document(reference, actor, authority)?;
        if d.purpose != FilePurpose::ReadFile {
            return Err(invalid());
        }
        let guard = PathGuard::new(&d.path)?;
        if guard.parent_identity()? != d.parent_identity {
            return Err(changed());
        }
        let mut file = open_regular(&d.path)?;
        if file_identity(&file)? != d.identity
            || file.metadata().map_err(io_error)?.len() != d.length.get()
        {
            return Err(changed());
        }
        let stamp = change_stamp(&file)?;
        let cached = {
            let mut proofs = self
                .proofs
                .lock()
                .map_err(|_| io_error(std::io::Error::other("proof lock")))?;
            let found = proofs.iter().position(|(key, proof)| {
                key == reference
                    && proof.identity == d.identity
                    && proof.length == d.length.get()
                    && proof.digest == d.fingerprint
                    && proof.stamp == stamp
            });
            found.map(|index| {
                let item = proofs.remove(index).expect("existing proof");
                let proof = item.1.clone();
                proofs.push_back(item);
                proof
            })
        };
        let proof = if let Some(proof) = cached {
            proof
        } else {
            let proof_size = d.length.get().div_ceil(BLOCK as u64) * 32;
            let lease = self.reserve_proof(proof_size)?;
            let (digest, blocks) = hash_reader_checked(&mut file, &self.read_bytes, &mut check)?;
            if digest != d.fingerprint
                || change_stamp(&file)? != stamp
                || file_identity(&file)? != d.identity
                || file.metadata().map_err(io_error)?.len() != d.length.get()
            {
                return Err(changed());
            }
            let cacheable = lease.is_some();
            let proof = Arc::new(ReadProof {
                identity: d.identity.clone(),
                length: d.length.get(),
                digest,
                stamp,
                blocks,
                _lease: lease,
            });
            if cacheable {
                let mut proofs = self
                    .proofs
                    .lock()
                    .map_err(|_| io_error(std::io::Error::other("proof lock")))?;
                proofs.retain(|(key, _)| key != reference);
                while proofs.len() >= PROOF_ENTRIES {
                    proofs.pop_front();
                }
                proofs.push_back((reference.clone(), proof.clone()));
            }
            proof
        };
        self.fixed_read_document(reference, actor, authority)?;
        check()?;
        if change_stamp(&file)? != proof.stamp {
            return Err(changed());
        }
        Ok(FixedFile {
            file,
            path: d.path,
            identity: d.identity,
            length: d.length.get(),
            digest: proof.digest.clone(),
            proof,
            service: self.clone(),
            reference: reference.clone(),
            actor: actor.clone(),
            authority,
            _guard: guard,
        })
    }
    /// 内容消费者在打开和哈希前检查所属字节预算；不额外要求元数据权限。
    pub(crate) fn read_file_length(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<u64> {
        let document = self.document(reference, actor, "content.read")?;
        if document.purpose != FilePurpose::ReadFile {
            return Err(invalid());
        }
        Ok(document.length.get())
    }
    fn reserve_proof(&self, bytes: u64) -> HostResult<Option<ProofLease>> {
        if bytes > PROOF_BUDGET {
            return Ok(None);
        }
        let mut proofs = self
            .proofs
            .lock()
            .map_err(|_| io_error(std::io::Error::other("proof lock")))?;
        loop {
            if self
                .proof_bytes
                .try_update(Ordering::AcqRel, Ordering::Acquire, |used| {
                    used.checked_add(bytes)
                        .filter(|total| *total <= PROOF_BUDGET)
                })
                .is_ok()
            {
                return Ok(Some(ProofLease {
                    bytes,
                    used: self.proof_bytes.clone(),
                }));
            }
            if proofs.pop_front().is_none() {
                return Ok(None);
            }
        }
    }
    pub(crate) fn prepare_file_publication<'a>(
        &'a self,
        location: &ObjectRef,
        temporary: &'a PathGuard,
        destination: &'a PathGuard,
        actor: &AuthenticatedActor,
    ) -> HostResult<impl FnOnce() -> HostResult<ObjectRef> + 'a> {
        self.prepare_publication(location, temporary, destination, actor, Publication::File)
    }
    pub(crate) fn prepare_batch_file_publication<'a>(
        &'a self,
        location: &ObjectRef,
        temporary: &'a PathGuard,
        destination: &'a PathGuard,
        actor: &AuthenticatedActor,
        operation: &'a Id,
    ) -> HostResult<impl FnOnce() -> HostResult<ObjectRef> + 'a> {
        self.prepare_publication(
            location,
            temporary,
            destination,
            actor,
            Publication::Batch(operation),
        )
    }
    pub(crate) fn prepare_capture_export_publication<'a>(
        &'a self,
        location: &ObjectRef,
        temporary: &'a PathGuard,
        destination: &'a PathGuard,
        actor: &AuthenticatedActor,
        operation: &'a Id,
    ) -> HostResult<impl FnOnce() -> HostResult<ObjectRef> + 'a> {
        self.prepare_publication(
            location,
            temporary,
            destination,
            actor,
            Publication::CaptureExport(operation),
        )
    }
    fn prepare_publication<'a>(
        &'a self,
        location: &ObjectRef,
        temporary: &'a PathGuard,
        destination: &'a PathGuard,
        actor: &AuthenticatedActor,
        publication: Publication<'a>,
    ) -> HostResult<impl FnOnce() -> HostResult<ObjectRef> + 'a> {
        let path = destination.checked_path();
        let batch_directory = if matches!(publication, Publication::Batch(_)) {
            let guard = self.protocol_directory(location, actor)?;
            if path.parent() != Some(guard.checked_path())
                || destination.parent_identity()? != guard.directory_identity()?
            {
                return Err(denied());
            }
            Some(guard)
        } else {
            let parent = self.document(location, actor, "workspace.modify")?;
            if parent.purpose != FilePurpose::CaptureTarget || path != parent.path {
                return Err(denied());
            }
            None
        };
        let mut file = temporary.open_file()?;
        let stamp = change_stamp(&file)?;
        let document = FileDocument {
            format_version: "0.1".into(),
            path: path.to_path_buf(),
            purpose: FilePurpose::ReadFile,
            fingerprint: hash_reader(&mut file, &self.read_bytes)?.0,
            identity: file_identity(&file)?,
            parent_identity: destination.parent_identity()?,
            length: file.metadata().map_err(io_error)?.len().into(),
            content_revision: 1.into(),
            live: false,
            capture_id: None,
            owner_operation_id: None,
            lan_recording: None,
            bindings: vec![FileBinding {
                client_id: actor.client_id().clone(),
                parent_ref: Some(location.clone()),
            }],
        };
        let id = Id::try_from(format!("file-{}", uuid::Uuid::new_v4()).as_str())?;
        let reference = ObjectRef {
            host_id: self.identity.host_id.clone(),
            kind: ResourceKind::try_from("file")?,
            id,
            revision: Some(1.into()),
        };
        Ok(move || {
            // Hash outside the authorization lock and recheck the prepared file at commit.
            let current = temporary.open_file()?;
            if file_identity(&current)? != document.identity || change_stamp(&current)? != stamp {
                return Err(changed());
            }
            drop(current);
            temporary.rename_to(destination, false)?;
            let result = destination.sync_parent().and_then(|()| {
                let operation = match publication {
                    Publication::File => return self.save(&reference.id, 0.into(), &document),
                    Publication::Batch(operation) | Publication::CaptureExport(operation) => {
                        operation
                    }
                };
                let value =
                    serde_json::from_value(serde_json::to_value(&document).map_err(|_| invalid())?)
                        .map_err(|_| invalid())?;
                if let Some(parent) = batch_directory.as_ref() {
                    if directory_identity(parent.checked_path())? != parent.directory_identity()? {
                        return Err(changed());
                    }
                    self.store.record_protocol_file(
                        operation,
                        doc_key(&reference.id)?,
                        value,
                        reference.clone(),
                        document.length,
                    )
                } else {
                    self.store.record_capture_export_file(
                        operation,
                        doc_key(&reference.id)?,
                        value,
                        reference.clone(),
                    )
                }
            });
            if result.is_err() {
                destination.discard_created_file(&document.identity);
                let _ = destination.sync_parent();
            }
            result.map(|()| reference)
        })
    }
}
fn manifest_id(path: &Path) -> HostResult<Id> {
    manifest_id_with_budget(path, None)
}
fn manifest_id_with_budget(path: &Path, budget: Option<u64>) -> HostResult<Id> {
    let value: serde_json::Value =
        crate::capture::format::read_json_with_budget(&path.join("manifest.json"), budget)?;
    crate::capture::format::CaptureFormat::from_manifest(&value)?;
    Id::try_from(
        value
            .get("captureId")
            .and_then(|v| v.as_str())
            .ok_or_else(invalid)?,
    )
}
fn revision_changed() -> HostError {
    HostError::new("REVISION_CONFLICT", "Capture content revision changed")
}
impl FixedFile {
    pub const MAX_CHUNK_BYTES: usize = BLOCK;
    pub fn len(&self) -> u64 {
        self.length
    }
    pub fn is_empty(&self) -> bool {
        self.length == 0
    }
    pub(crate) fn check(&self) -> HostResult<()> {
        self.service
            .fixed_read_document(&self.reference, &self.actor, self.authority)?;
        if self.file.metadata().map_err(io_error)?.len() != self.length
            || file_identity(&self.file)? != self.identity
            || file_identity(&open_regular(&self.path)?)? != self.identity
            || change_stamp(&self.file)? != self.proof.stamp
        {
            return Err(changed());
        }
        Ok(())
    }
    pub fn validate_revision(&mut self) -> HostResult<()> {
        self.check()?;
        if hash_reader(&mut self.file, &self.service.read_bytes)?.0 != self.digest {
            return Err(changed());
        }
        self.check()
    }
    pub fn read_chunk(&mut self, offset: u64, length: usize) -> HostResult<Vec<u8>> {
        if length > BLOCK
            || offset
                .checked_add(length as u64)
                .is_none_or(|end| end > self.length)
        {
            return Err(invalid());
        }
        self.check()?;
        let mut out = Vec::with_capacity(length);
        if length == 0 {
            return Ok(out);
        }
        let end = offset + length as u64;
        for block in offset / BLOCK as u64..=(end - 1) / BLOCK as u64 {
            let start = block * BLOCK as u64;
            let size = (self.length - start).min(BLOCK as u64) as usize;
            let mut bytes = vec![0; size];
            self.file.seek(SeekFrom::Start(start)).map_err(io_error)?;
            self.file.read_exact(&mut bytes).map_err(|_| changed())?;
            self.service
                .read_bytes
                .fetch_add(size as u64, Ordering::Relaxed);
            let hash: [u8; 32] = Sha256::digest(&bytes).into();
            if self.proof.blocks.get(block as usize) != Some(&hash) {
                return Err(changed());
            }
            let from = offset.saturating_sub(start) as usize;
            let to = (end - start).min(size as u64) as usize;
            out.extend_from_slice(&bytes[from..to]);
        }
        self.check()?;
        Ok(out)
    }
}
fn hash_reader(file: &mut File, read_bytes: &AtomicU64) -> HostResult<(Digest, Vec<[u8; 32]>)> {
    hash_reader_checked(file, read_bytes, &mut || Ok(()))
}
fn hash_reader_checked(
    file: &mut File,
    read_bytes: &AtomicU64,
    check: &mut dyn FnMut() -> HostResult<()>,
) -> HostResult<(Digest, Vec<[u8; 32]>)> {
    check()?;
    file.seek(SeekFrom::Start(0)).map_err(io_error)?;
    let initial_length = file.metadata().map_err(io_error)?.len();
    if initial_length > MAX_FILE {
        return Err(limit());
    }
    let mut hash = Sha256::new();
    let mut blocks = Vec::with_capacity(initial_length.div_ceil(BLOCK as u64) as usize);
    let mut total = 0u64;
    loop {
        let mut bytes = vec![0; BLOCK];
        let mut n = 0;
        while n < BLOCK {
            check()?;
            let read = file.read(&mut bytes[n..]).map_err(io_error)?;
            read_bytes.fetch_add(read as u64, Ordering::Relaxed);
            check()?;
            if read == 0 {
                break;
            }
            n += read;
        }
        if n == 0 {
            break;
        }
        total = total.checked_add(n as u64).ok_or_else(limit)?;
        if total > MAX_FILE {
            return Err(limit());
        }
        if total > initial_length {
            return Err(changed());
        }
        check()?;
        hash.update(&bytes[..n]);
        blocks.push(Sha256::digest(&bytes[..n]).into());
    }
    check()?;
    Ok((
        Digest::try_from(format!("{:x}", hash.finalize()).as_str())?,
        blocks,
    ))
}
pub(crate) fn change_stamp(file: &File) -> HostResult<ChangeStamp> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let meta = file.metadata().map_err(io_error)?;
        Ok(ChangeStamp {
            modified: i128::from(meta.mtime()) * 1_000_000_000 + i128::from(meta.mtime_nsec()),
            changed: i128::from(meta.ctime()) * 1_000_000_000 + i128::from(meta.ctime_nsec()),
        })
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_BASIC_INFO, FileBasicInfo, GetFileInformationByHandleEx,
        };
        let mut info: FILE_BASIC_INFO = unsafe { std::mem::zeroed() };
        if unsafe {
            GetFileInformationByHandleEx(
                file.as_raw_handle(),
                FileBasicInfo,
                (&mut info as *mut FILE_BASIC_INFO).cast(),
                std::mem::size_of::<FILE_BASIC_INFO>() as u32,
            )
        } == 0
        {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok(ChangeStamp {
            modified: i128::from(info.LastWriteTime),
            changed: i128::from(info.ChangeTime),
        })
    }
}
pub(crate) fn target(reference: &ObjectRef) -> Target {
    Target {
        host_id: reference.host_id.clone(),
        kind: reference.kind.clone(),
        id: reference.id.clone(),
        session_id: None,
        session_epoch: None,
    }
}
fn doc_key(id: &Id) -> HostResult<Id> {
    Id::try_from(format!("ref:{id}").as_str())
}
pub(crate) fn invalid() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid file reference request")
}
fn denied() -> HostError {
    HostError::new("PERMISSION_DENIED", "File access is not authorized")
}
pub(crate) fn changed() -> HostError {
    HostError::new("SOURCE_CHANGED", "File identity or contents changed")
}
pub(crate) fn io_error(_: std::io::Error) -> HostError {
    HostError::new("CAPTURE_IO_FAILED", "File operation failed")
}
fn limit() -> HostError {
    HostError::new("LIMIT_EXCEEDED", "File read budget exhausted")
}
fn zero_digest() -> Digest {
    Digest::try_from("0000000000000000000000000000000000000000000000000000000000000000")
        .expect("zero digest")
}
pub(crate) fn validate_path(path: &Path, allow_missing: bool) -> HostResult<()> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err(invalid());
    }
    let mut current = PathBuf::new();
    for part in path.components() {
        current.push(part);
        if matches!(part, Component::Prefix(_)) {
            continue;
        }
        match fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if metadata.file_type().is_symlink() {
                    return Err(invalid());
                }
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if metadata.file_attributes() & 0x400 != 0 {
                        return Err(invalid());
                    }
                }
            }
            Err(e)
                if allow_missing && current == path && e.kind() == std::io::ErrorKind::NotFound => {
            }
            Err(e) => return Err(io_error(e)),
        }
    }
    Ok(())
}
/// 只有可信选择入口解析初始父目录别名；持久引用之后使用固定物理路径。
fn selected_path(path: &Path) -> HostResult<PathBuf> {
    if !path.is_absolute()
        || path
            .components()
            .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return Err(invalid());
    }
    let parent = fs::canonicalize(path.parent().ok_or_else(invalid)?).map_err(io_error)?;
    Ok(parent.join(path.file_name().ok_or_else(invalid)?))
}
pub(crate) fn open_regular(path: &Path) -> HostResult<File> {
    validate_path(path, false)?;
    #[cfg(windows)]
    let file = {
        use std::os::windows::fs::OpenOptionsExt;
        OpenOptions::new()
            .read(true)
            .custom_flags(0x00200000)
            .open(path)
            .map_err(io_error)?
    };
    #[cfg(unix)]
    let file = {
        use std::os::fd::{AsRawFd, FromRawFd};
        let (parent, name) = open_parent(path)?;
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        unsafe { File::from_raw_fd(fd) }
    };
    if !file.metadata().map_err(io_error)?.is_file() {
        return Err(invalid());
    }
    Ok(file)
}
#[cfg(windows)]
pub(crate) fn create_regular(path: &Path) -> HostResult<File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .custom_flags(0x00200000)
            .open(path)
            .map_err(crate::capture::format::no_clobber)
    }
    #[cfg(unix)]
    {
        use std::os::fd::{AsRawFd, FromRawFd};
        let (parent, name) = open_parent(path)?;
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDWR | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o600,
            )
        };
        if fd < 0 {
            return Err(crate::capture::format::no_clobber(
                std::io::Error::last_os_error(),
            ));
        }
        Ok(unsafe { File::from_raw_fd(fd) })
    }
}
#[cfg(windows)]
pub(crate) fn create_directory(path: &Path) -> HostResult<()> {
    #[cfg(windows)]
    {
        fs::create_dir(path).map_err(crate::capture::format::no_clobber)
    }
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        let (parent, name) = open_parent(path)?;
        if unsafe { libc::mkdirat(parent.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
            return Err(crate::capture::format::no_clobber(
                std::io::Error::last_os_error(),
            ));
        }
        Ok(())
    }
}
pub(crate) fn open_directory(path: &Path) -> HostResult<File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        let file = OpenOptions::new()
            .read(true)
            .custom_flags(0x02000000 | 0x00200000)
            .share_mode(1 | 2)
            .open(path)
            .map_err(io_error)?;
        use std::os::windows::fs::MetadataExt;
        let meta = file.metadata().map_err(io_error)?;
        if !meta.is_dir() || meta.file_attributes() & 0x400 != 0 {
            return Err(invalid());
        }
        Ok(file)
    }
    #[cfg(unix)]
    {
        use std::os::fd::{AsRawFd, FromRawFd};
        use std::os::unix::ffi::OsStrExt;
        if !path.is_absolute() {
            return Err(invalid());
        }
        let mut directory = File::open("/").map_err(io_error)?;
        for component in path.components() {
            match component {
                Component::RootDir => {}
                Component::Normal(name) => {
                    let name = std::ffi::CString::new(name.as_bytes()).map_err(|_| invalid())?;
                    let fd = unsafe {
                        libc::openat(
                            directory.as_raw_fd(),
                            name.as_ptr(),
                            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                        )
                    };
                    if fd < 0 {
                        return Err(io_error(std::io::Error::last_os_error()));
                    }
                    directory = unsafe { File::from_raw_fd(fd) };
                }
                _ => return Err(invalid()),
            }
        }
        Ok(directory)
    }
}
#[cfg(unix)]
pub(crate) fn open_parent(path: &Path) -> HostResult<(File, std::ffi::CString)> {
    use std::os::unix::ffi::OsStrExt;
    let directory = open_directory(path.parent().ok_or_else(invalid)?)?;
    let name = std::ffi::CString::new(path.file_name().ok_or_else(invalid)?.as_bytes())
        .map_err(|_| invalid())?;
    Ok((directory, name))
}
pub(crate) fn directory_identity(path: &Path) -> HostResult<String> {
    file_identity(&open_directory(path)?)
}
pub(crate) fn file_identity(file: &File) -> HostResult<String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let meta = file.metadata().map_err(io_error)?;
        Ok(format!("{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::Storage::FileSystem::{
            BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle,
        };
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok(format!(
            "{}:{}:{}",
            info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
        ))
    }
}
/// 仅在完成同步写入后发布同目录临时文件。失败清理只处理原来创建的文件身份。
pub(crate) struct PendingFile {
    path: PathGuard,
    output: Option<File>,
    identity: String,
    published: bool,
}

impl PendingFile {
    pub(crate) fn new(destination: &PathGuard, prefix: &str) -> HostResult<Self> {
        if destination.checked_path().exists() {
            return Err(HostError::new(
                "TARGET_EXISTS",
                "Export target already exists",
            ));
        }
        let path = destination.sibling(std::ffi::OsStr::new(&format!(
            ".{prefix}-pending-{}",
            uuid::Uuid::new_v4()
        )))?;
        let output = path.create_file()?;
        let identity = file_identity(&output)?;
        Ok(Self {
            path,
            output: Some(output),
            identity,
            published: false,
        })
    }

    pub(crate) fn file(&mut self) -> &mut File {
        self.output.as_mut().expect("pending export owns file")
    }

    pub(crate) fn publish<T>(
        mut self,
        destination: &PathGuard,
        publish: impl FnOnce(&PathGuard, &PathGuard) -> HostResult<T>,
    ) -> HostResult<T> {
        self.file().sync_all().map_err(io_error)?;
        drop(self.output.take());
        let result = publish(&self.path, destination)?;
        self.published = true;
        Ok(result)
    }
}

impl Drop for PendingFile {
    fn drop(&mut self) {
        drop(self.output.take());
        if !self.published {
            self.path.discard_created_file(&self.identity);
        }
    }
}

/// Windows 持有祖先目录的非 delete-share 句柄，阻止登记到提交期间父目录替换。
pub(crate) struct PathGuard {
    path: PathBuf,
    _ancestors: Vec<File>,
    parent: File,
    directory: Option<File>,
}
impl PathGuard {
    pub(crate) fn new(path: &Path) -> HostResult<Self> {
        validate_path(path, true)?;
        let mut current = PathBuf::new();
        let mut ancestors = Vec::new();
        let pinned = path.parent().ok_or_else(invalid)?;
        for part in pinned.components() {
            current.push(part);
            if current.is_dir() {
                ancestors.push(open_directory(&current)?);
            }
        }
        validate_path(path, true)?;
        let parent = open_directory(path.parent().ok_or_else(invalid)?)?;
        let directory = if path.is_dir() {
            Some(open_guard_directory(&parent, path)?)
        } else {
            None
        };
        Ok(Self {
            path: path.to_path_buf(),
            _ancestors: ancestors,
            parent,
            directory,
        })
    }
    pub(crate) fn checked_path(&self) -> &Path {
        &self.path
    }
}

#[cfg(unix)]
fn guard_name(path: &Path) -> HostResult<std::ffi::CString> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        std::ffi::CString::new(path.file_name().ok_or_else(invalid)?.as_bytes())
            .map_err(|_| invalid())
    }
    #[cfg(windows)]
    {
        let _ = path;
        Err(invalid())
    }
}
fn open_guard_directory(parent: &File, path: &Path) -> HostResult<File> {
    #[cfg(unix)]
    {
        use std::os::fd::{AsRawFd, FromRawFd};
        let name = guard_name(path)?;
        let fd = unsafe {
            libc::openat(
                parent.as_raw_fd(),
                name.as_ptr(),
                libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            )
        };
        if fd < 0 {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok(unsafe { File::from_raw_fd(fd) })
    }
    #[cfg(windows)]
    {
        let _ = parent;
        open_directory(path)
    }
}
impl PathGuard {
    pub(crate) fn open_existing_directory(&mut self) -> HostResult<()> {
        self.directory = Some(open_guard_directory(&self.parent, &self.path)?);
        Ok(())
    }
    pub(crate) fn release_directory(&mut self) {
        self.directory.take();
    }
    pub(crate) fn parent_identity(&self) -> HostResult<String> {
        file_identity(&self.parent)
    }
    pub(crate) fn directory_identity(&self) -> HostResult<String> {
        file_identity(self.directory.as_ref().ok_or_else(changed)?)
    }
    pub(crate) fn is_within(&self, directory: &Self) -> HostResult<bool> {
        let identity = directory.directory_identity()?;
        for ancestor in std::iter::once(&self.parent).chain(&self._ancestors) {
            if file_identity(ancestor)? == identity {
                return Ok(true);
            }
        }
        Ok(false)
    }
    pub(crate) fn directory_stamp(&self) -> HostResult<ChangeStamp> {
        change_stamp(self.directory.as_ref().ok_or_else(changed)?)
    }
    pub(crate) fn sibling(&self, name: &std::ffi::OsStr) -> HostResult<Self> {
        if Path::new(name).components().count() != 1
            || !matches!(
                Path::new(name).components().next(),
                Some(Component::Normal(_))
            )
        {
            return Err(invalid());
        }
        let path = self.path.with_file_name(name);
        Ok(Self {
            directory: None,
            path,
            parent: self.parent.try_clone().map_err(io_error)?,
            _ancestors: self
                ._ancestors
                .iter()
                .map(File::try_clone)
                .collect::<std::io::Result<Vec<_>>>()
                .map_err(io_error)?,
        })
    }
    pub(crate) fn child(&self, name: &str) -> HostResult<Self> {
        if Path::new(name).components().count() != 1
            || !matches!(
                Path::new(name).components().next(),
                Some(Component::Normal(_))
            )
        {
            return Err(invalid());
        }
        Ok(Self {
            path: self.path.join(name),
            parent: self
                .directory
                .as_ref()
                .ok_or_else(invalid)?
                .try_clone()
                .map_err(io_error)?,
            directory: None,
            _ancestors: self
                ._ancestors
                .iter()
                .map(File::try_clone)
                .collect::<std::io::Result<Vec<_>>>()
                .map_err(io_error)?,
        })
    }
    pub(crate) fn create_directory(&mut self) -> HostResult<()> {
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            let name = guard_name(&self.path)?;
            if unsafe { libc::mkdirat(self.parent.as_raw_fd(), name.as_ptr(), 0o700) } != 0 {
                return Err(crate::capture::format::no_clobber(
                    std::io::Error::last_os_error(),
                ));
            }
        }
        #[cfg(windows)]
        {
            create_directory(&self.path)?;
        }
        self.directory = Some(open_guard_directory(&self.parent, &self.path)?);
        Ok(())
    }
    pub(crate) fn create_file(&self) -> HostResult<File> {
        #[cfg(unix)]
        {
            use std::os::fd::{AsRawFd, FromRawFd};
            let name = guard_name(&self.path)?;
            let fd = unsafe {
                libc::openat(
                    self.parent.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_RDWR
                        | libc::O_CREAT
                        | libc::O_EXCL
                        | libc::O_NOFOLLOW
                        | libc::O_CLOEXEC,
                    0o600,
                )
            };
            if fd < 0 {
                return Err(crate::capture::format::no_clobber(
                    std::io::Error::last_os_error(),
                ));
            }
            Ok(unsafe { File::from_raw_fd(fd) })
        }
        #[cfg(windows)]
        {
            create_regular(&self.path)
        }
    }
    /// 不可变代码校验持有该句柄，Windows 在 owner 退出前拒绝写入及删除共享。
    pub(crate) fn open_pinned_file(&self) -> HostResult<File> {
        #[cfg(unix)]
        {
            self.open_file()
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
            let file = OpenOptions::new()
                .read(true)
                .share_mode(1)
                .custom_flags(0x00200000)
                .open(&self.path)
                .map_err(io_error)?;
            let metadata = file.metadata().map_err(io_error)?;
            if !metadata.is_file() || metadata.file_attributes() & 0x400 != 0 {
                return Err(invalid());
            }
            Ok(file)
        }
    }
    pub(crate) fn open_file(&self) -> HostResult<File> {
        #[cfg(unix)]
        {
            use std::os::fd::{AsRawFd, FromRawFd};
            let name = guard_name(&self.path)?;
            let fd = unsafe {
                libc::openat(
                    self.parent.as_raw_fd(),
                    name.as_ptr(),
                    libc::O_RDONLY | libc::O_NOFOLLOW | libc::O_NONBLOCK | libc::O_CLOEXEC,
                )
            };
            if fd < 0 {
                return Err(io_error(std::io::Error::last_os_error()));
            }
            let file = unsafe { File::from_raw_fd(fd) };
            if !file.metadata().map_err(io_error)?.is_file() {
                return Err(invalid());
            }
            Ok(file)
        }
        #[cfg(windows)]
        {
            open_regular(&self.path)
        }
    }
    pub(crate) fn discard_created_file(&self, expected_identity: &str) {
        let Ok(file) = self.open_file() else { return };
        if !file_identity(&file).is_ok_and(|identity| identity == expected_identity) {
            return;
        }
        drop(file);
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            if let Ok(name) = guard_name(&self.path) {
                // 相对于已持有的父目录清理，不追踪原路径后来指向的父目录。
                unsafe { libc::unlinkat(self.parent.as_raw_fd(), name.as_ptr(), 0) };
            }
        }
        #[cfg(windows)]
        {
            let _ = fs::remove_file(&self.path);
        }
    }
    pub(crate) fn rename_to(&self, target: &Self, replace: bool) -> HostResult<()> {
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            let from = guard_name(&self.path)?;
            let to = guard_name(&target.path)?;
            let result = if replace {
                unsafe {
                    libc::renameat(
                        self.parent.as_raw_fd(),
                        from.as_ptr(),
                        target.parent.as_raw_fd(),
                        to.as_ptr(),
                    )
                }
            } else {
                #[cfg(target_os = "linux")]
                {
                    unsafe {
                        libc::renameat2(
                            self.parent.as_raw_fd(),
                            from.as_ptr(),
                            target.parent.as_raw_fd(),
                            to.as_ptr(),
                            libc::RENAME_NOREPLACE,
                        )
                    }
                }
                #[cfg(target_os = "macos")]
                {
                    unsafe {
                        libc::renameatx_np(
                            self.parent.as_raw_fd(),
                            from.as_ptr(),
                            target.parent.as_raw_fd(),
                            to.as_ptr(),
                            libc::RENAME_EXCL,
                        )
                    }
                }
            };
            if result != 0 {
                return Err(crate::capture::format::no_clobber(
                    std::io::Error::last_os_error(),
                ));
            }
        }
        #[cfg(windows)]
        {
            let result = if replace {
                // std also handles a live FILE_SHARE_DELETE reader via
                // FileRenameInfoEx; MoveFileExW alone rejects it with OS code 5.
                fs::rename(&self.path, &target.path)
            } else {
                self.rename_no_clobber_windows(target)
            };
            if let Err(error) = result {
                if !replace && target.path.exists() {
                    return Err(HostError::new("TARGET_EXISTS", "Target already exists"));
                }
                let os_code = error.raw_os_error();
                let mut error = crate::capture::format::no_clobber(error);
                error.message = format!("Capture rename failed (Windows OS code {os_code:?})");
                return Err(error);
            }
        }
        Ok(())
    }
    #[cfg(windows)]
    pub(crate) fn rename_no_clobber_windows(&self, target: &Self) -> std::io::Result<()> {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{MOVEFILE_WRITE_THROUGH, MoveFileExW};

        let from: Vec<u16> = self.path.as_os_str().encode_wide().chain(Some(0)).collect();
        let to: Vec<u16> = target
            .path
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect();
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_WRITE_THROUGH) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        Ok(())
    }
    pub(crate) fn sync_parent(&self) -> HostResult<()> {
        #[cfg(unix)]
        {
            self.parent.sync_all().map_err(io_error)?;
        }
        Ok(())
    }
}
