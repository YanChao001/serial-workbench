//! 录制卷编码与同步元数据。未知版本只读拒绝。
use crate::files::references::{ChangeStamp, PathGuard, change_stamp, directory_identity};
use serde::{Deserialize, Serialize};
use serial_workbench_core::*;
use sha2::{Digest as _, Sha256};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
};
pub const MAGIC: &[u8; 7] = b"SWBR01\n";
pub const TIMED_MAGIC: &[u8; 7] = b"SWBR02\n";
const REDACTED_MAGIC: &[u8; 7] = b"SWBR03\n";
const INDEXED_MAGIC: &[u8; 7] = b"SWBR04\n";
const PROVENANCE_MAGIC: &[u8; 7] = b"SWBR05\n";
pub const MAX_RECORD: usize = 1024 * 1024;
pub(super) const MAX_CAPTURE_RECORDS: usize = 1_100_000;
pub(crate) const REPLAY_PEER_SOURCE_BYTES: u64 = 8 * 1024 * 1024;
pub const MAX_METADATA: u64 = 64 * 1024 * 1024;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum CaptureFormat {
    Legacy,
    RecorderClock,
    Redacted,
    Indexed,
    Provenance(CaptureMode),
}

impl CaptureFormat {
    pub(crate) fn from_manifest(value: &serde_json::Value) -> HostResult<Self> {
        match value
            .get("formatVersion")
            .and_then(|version| version.as_str())
        {
            Some("0.1") => Ok(Self::Legacy),
            Some("0.2") => Ok(Self::RecorderClock),
            Some("0.3") => Ok(Self::Redacted),
            Some("0.4") => Ok(Self::Indexed),
            Some("0.5") => match value.get("mode").and_then(|mode| mode.as_str()) {
                Some("raw") => Ok(Self::Provenance(CaptureMode::Raw)),
                Some("redacted") => Ok(Self::Provenance(CaptureMode::Redacted)),
                _ => Err(corrupt()),
            },
            _ => Err(HostError::new(
                "FUTURE_FORMAT",
                "Capture format is unsupported",
            )),
        }
    }

    pub(super) fn for_new(mode: CaptureMode, sources: &[CaptureSource]) -> Self {
        if sources.iter().any(|source| source.device_id.is_some()) {
            return Self::Provenance(mode);
        }
        match mode {
            CaptureMode::Raw => Self::Indexed,
            CaptureMode::Redacted => Self::Redacted,
        }
    }

    pub(super) fn accepts_sources(self, sources: &[CaptureSource]) -> bool {
        let requires_device = matches!(self, Self::Provenance(_));
        (!requires_device || !sources.is_empty())
            && sources
                .iter()
                .all(|source| source.device_id.is_some() == requires_device)
    }

    pub(super) fn uses_volume_index(self) -> bool {
        matches!(self, Self::Indexed | Self::Provenance(CaptureMode::Raw))
    }

    pub(crate) fn version(self) -> &'static str {
        match self {
            Self::Legacy => "0.1",
            Self::RecorderClock => "0.2",
            Self::Redacted => "0.3",
            Self::Indexed => "0.4",
            Self::Provenance(_) => "0.5",
        }
    }

    pub(crate) fn magic(self) -> &'static [u8; 7] {
        match self {
            Self::Legacy => MAGIC,
            Self::RecorderClock => TIMED_MAGIC,
            Self::Redacted => REDACTED_MAGIC,
            Self::Indexed => INDEXED_MAGIC,
            Self::Provenance(_) => PROVENANCE_MAGIC,
        }
    }

    pub(super) fn max_records(self) -> usize {
        if self.uses_volume_index() {
            MAX_CAPTURE_RECORDS
        } else {
            100_000
        }
    }

    pub(crate) fn uses_recorder_clock(self) -> bool {
        self != Self::Legacy
    }

    pub(crate) fn mode(self) -> CaptureMode {
        match self {
            Self::Redacted => CaptureMode::Redacted,
            Self::Provenance(mode) => mode,
            Self::Legacy | Self::RecorderClock | Self::Indexed => CaptureMode::Raw,
        }
    }

    pub(crate) fn validate_entry(self, entry: &CaptureEntry) -> HostResult<()> {
        let redacted = self.mode() == CaptureMode::Redacted;
        match entry {
            CaptureEntry::ReaderGap(gap) => {
                let range = &gap.missing_event_range;
                if range.start.get() == 0 || range.end <= range.start {
                    return Err(corrupt());
                }
                Ok(())
            }
            CaptureEntry::Redacted(record) if redacted => {
                if record.event_start.get() == 0
                    || record.event_end <= record.event_start
                    || record
                        .byte_range
                        .as_ref()
                        .is_some_and(|range| range.end <= range.start)
                {
                    return Err(corrupt());
                }
                if let CaptureRedactedResult::Text { text, replacements } = &record.result
                    && (record.byte_range.is_none()
                        || !super::redaction::valid_output(text, *replacements))
                {
                    return Err(corrupt());
                }
                Ok(())
            }
            CaptureEntry::Event(event) if !redacted && event.event_seq.get() != 0 => Ok(()),
            CaptureEntry::TxSettlement(_) if !redacted => Ok(()),
            _ => Err(corrupt()),
        }
    }
}

pub(crate) fn breaks_continuity(entry: &CaptureEntry) -> bool {
    match entry {
        CaptureEntry::ReaderGap(_) => true,
        CaptureEntry::Event(event) => matches!(event.payload, RawPayload::Gap(_)),
        CaptureEntry::Redacted(record) => {
            matches!(record.result, CaptureRedactedResult::Omitted { .. })
        }
        CaptureEntry::TxSettlement(_) => false,
    }
}

/// 字节连续性由调用方核对。只有同一非空消息的连续分片能跨记录解码或搜索。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct MessageIdentity {
    id: Id,
    kind: String,
    byte_origin: u64,
    length: U64,
    empty: bool,
}

impl MessageIdentity {
    pub(super) fn from_fragment(
        fragment: MessageFragment,
        start: u64,
        byte_len: usize,
    ) -> HostResult<Self> {
        let offset = fragment.fragment_offset.get();
        if offset
            .checked_add(byte_len as u64)
            .is_none_or(|end| end > fragment.message_length.get())
        {
            return Err(corrupt());
        }
        Ok(Self {
            id: fragment.message_id,
            kind: fragment.message_type,
            byte_origin: start.checked_sub(offset).ok_or_else(corrupt)?,
            length: fragment.message_length,
            empty: byte_len == 0,
        })
    }
}

pub(crate) fn record_digest(observed: Option<u64>, json: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    if let Some(time) = observed {
        hasher.update(time.to_le_bytes());
    }
    hasher.update(json);
    hasher.finalize().into()
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CaptureSource {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "read_device_id"
    )]
    pub device_id: Option<Id>,
    pub host_id: Id,
    pub instance_epoch: U64,
    pub session_id: Id,
    pub session_epoch: U64,
    pub configuration_digest: Digest,
    pub configuration: SerialConfiguration,
    pub time_precision: TimePrecision,
}
fn read_device_id<'de, D: serde::Deserializer<'de>>(input: D) -> Result<Option<Id>, D::Error> {
    Id::deserialize(input).map(Some)
}

impl CaptureSource {
    pub(super) fn matches_append(&self, current: &Self) -> bool {
        if self.device_id.is_some() {
            return self == current;
        }
        *self
            == Self {
                device_id: None,
                ..current.clone()
            }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct SourceIdentity {
    pub(super) host_id: Id,
    pub(super) instance_epoch: U64,
    pub(super) session_id: Id,
    pub(super) session_epoch: U64,
}
impl SourceIdentity {
    pub(crate) fn source(source: &CaptureSource) -> Self {
        Self {
            host_id: source.host_id.clone(),
            instance_epoch: source.instance_epoch,
            session_id: source.session_id.clone(),
            session_epoch: source.session_epoch,
        }
    }
    pub(crate) fn entry(entry: &CaptureEntry) -> Self {
        let (host, instance, session, epoch) = match entry {
            CaptureEntry::Event(event) => (
                &event.host_id,
                event.instance_epoch,
                &event.session_id,
                event.session_epoch,
            ),
            CaptureEntry::Redacted(record) => (
                &record.host_id,
                record.instance_epoch,
                &record.session_id,
                record.session_epoch,
            ),
            CaptureEntry::TxSettlement(settlement) => (
                &settlement.host_id,
                settlement.instance_epoch,
                &settlement.receipt.session_id,
                settlement.receipt.session_epoch,
            ),
            CaptureEntry::ReaderGap(gap) => (
                &gap.host_id,
                gap.instance_epoch,
                &gap.session_id,
                gap.session_epoch,
            ),
        };
        Self {
            host_id: host.clone(),
            instance_epoch: instance,
            session_id: session.clone(),
            session_epoch: epoch,
        }
    }
    fn matches(&self, source: &CaptureSource) -> bool {
        source.host_id == self.host_id
            && source.instance_epoch == self.instance_epoch
            && source.session_id == self.session_id
            && source.session_epoch == self.session_epoch
    }

    pub(crate) fn declared(&self, sources: &[CaptureSource]) -> bool {
        sources.iter().any(|source| self.matches(source))
    }

    pub(super) fn device_id<'a>(&self, sources: &'a [CaptureSource]) -> Option<&'a Id> {
        sources
            .iter()
            .find(|source| self.matches(source))
            .and_then(|source| source.device_id.as_ref())
    }
}
pub(crate) fn validate_entry_source(
    entry: &CaptureEntry,
    sources: &[CaptureSource],
) -> HostResult<SourceIdentity> {
    let source = SourceIdentity::entry(entry);
    if !source.declared(sources) {
        return Err(corrupt());
    }
    if let CaptureEntry::Event(event) = entry
        && let RawPayload::Tx(receipt) = &event.payload
        && (receipt.session_id != event.session_id || receipt.session_epoch != event.session_epoch)
    {
        return Err(corrupt());
    }
    Ok(source)
}
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(crate) struct SettlementKey {
    source: SourceIdentity,
    pub(crate) operation_id: Id,
    byte_start: U64,
    byte_end: U64,
}
impl SettlementKey {
    pub(crate) fn intent(source: SourceIdentity, intent: &TxIntent) -> Self {
        Self {
            source,
            operation_id: intent.operation_id.clone(),
            byte_start: intent.byte_start,
            byte_end: intent.byte_end,
        }
    }
    pub(crate) fn receipt(source: SourceIdentity, receipt: &TxReceipt) -> Self {
        Self {
            source,
            operation_id: receipt.operation_id.clone(),
            byte_start: receipt.byte_start,
            byte_end: receipt.byte_end,
        }
    }
    pub(crate) fn entry(entry: &CaptureEntry) -> Option<Self> {
        let receipt = match entry {
            CaptureEntry::TxSettlement(settlement) => &settlement.receipt,
            CaptureEntry::Event(event) => {
                if let RawPayload::Tx(receipt) = &event.payload {
                    receipt
                } else {
                    return None;
                }
            }
            _ => return None,
        };
        Some(Self::receipt(SourceIdentity::entry(entry), receipt))
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Volume {
    pub ordinal: U64,
    pub record_start: U64,
    pub record_end: U64,
    pub length: U64,
    pub digest: Digest,
    pub previous_digest: Digest,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub format_version: String,
    pub capture_id: Id,
    pub mode: CaptureMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redaction_digest: Option<Digest>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) redaction_resume: Option<Vec<RedactionSourcePosition>>,
    pub streams: Vec<CaptureSource>,
    pub volumes: Vec<Volume>,
    pub state: CaptureState,
    pub watermarks: CaptureWatermarks,
    pub source_continuous: bool,
    pub recovered_from: Option<Digest>,
    pub verified_prefix: U64,
}
/// Index-aligned with `Manifest::streams`. No raw bytes survive a recorder stop.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RedactionSourcePosition {
    pub event_position: U64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rx: Option<RedactionLineEnd>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tx: Option<RedactionLineEnd>,
}
impl RedactionSourcePosition {
    pub(crate) fn without_line_ends(event_position: U64) -> Self {
        Self {
            event_position,
            rx: None,
            tx: None,
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct RedactionLineEnd {
    pub byte_end: U64,
    pub configuration_revision: U64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct IndexEntry {
    pub record_ordinal: U64,
    pub volume: U64,
    pub offset: U64,
    pub length: U64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CaptureIndex {
    pub format_version: String,
    pub records: Vec<IndexEntry>,
}
#[cfg(test)]
pub(super) fn replace_fixture_rx(original: &[u8]) -> Vec<u8> {
    assert!(original.starts_with(CaptureFormat::Indexed.magic()));
    let length_at = CaptureFormat::Indexed.magic().len();
    let time_at = length_at + 4;
    let json_at = time_at + 8;
    let length = u32::from_le_bytes(original[length_at..time_at].try_into().unwrap()) as usize;
    let digest_at = json_at + length;
    let json = std::str::from_utf8(&original[json_at..digest_at])
        .unwrap()
        .replace("AQID", "CQID");
    assert_eq!(json.len(), length);
    assert_ne!(json.as_bytes(), &original[json_at..digest_at]);
    let mut altered = original.to_vec();
    altered[json_at..digest_at].copy_from_slice(json.as_bytes());
    let checksum = Sha256::digest(&altered[time_at..digest_at]);
    altered[digest_at..digest_at + 32].copy_from_slice(&checksum);
    altered
}

pub fn volume_name(ordinal: u64) -> String {
    format!("volume-{ordinal:06}.swbr")
}
pub fn digest(bytes: &[u8]) -> Digest {
    Digest::try_from(format!("{:x}", Sha256::digest(bytes)).as_str()).expect("SHA256 hex")
}
pub fn zero_digest() -> Digest {
    Digest::try_from("0000000000000000000000000000000000000000000000000000000000000000")
        .expect("zero digest")
}
pub(crate) use crate::files::references::{changed, io_error};
pub fn corrupt() -> HostError {
    HostError::new("CAPTURE_CORRUPT", "Capture structure or digest is invalid")
}
pub fn no_clobber(error: std::io::Error) -> HostError {
    if error.kind() == std::io::ErrorKind::AlreadyExists {
        HostError::new("TARGET_EXISTS", "Target already exists")
    } else {
        io_error(error)
    }
}
pub fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> HostResult<T> {
    read_json_with_budget(path, None)
}
pub(crate) fn read_json_with_budget<T: serde::de::DeserializeOwned>(
    path: &Path,
    budget: Option<u64>,
) -> HostResult<T> {
    let file = open_read(path)?;
    let maximum = budget.unwrap_or(MAX_METADATA).min(MAX_METADATA);
    let exceeded = if budget.is_some() {
        peer_directory_limit
    } else {
        corrupt
    };
    if file.metadata().map_err(io_error)?.len() > maximum {
        return Err(exceeded());
    }
    read_json_content(file, maximum, exceeded)
}
fn read_json_content<T: serde::de::DeserializeOwned>(
    reader: impl Read,
    maximum: u64,
    exceeded: fn() -> HostError,
) -> HostResult<T> {
    let mut data = Vec::new();
    reader
        .take(maximum + 1)
        .read_to_end(&mut data)
        .map_err(io_error)?;
    if data.len() as u64 > maximum {
        return Err(exceeded());
    }
    serde_json::from_slice(&data).map_err(|_| corrupt())
}
pub fn open_read(path: &Path) -> HostResult<File> {
    crate::files::references::open_regular(path)
}
pub fn hash_file(file: &mut File) -> HostResult<Digest> {
    file.seek(SeekFrom::Start(0)).map_err(io_error)?;
    hash_read(file)
}
pub(super) fn hash_file_bounded(file: &mut File, length: u64) -> HostResult<Digest> {
    file.seek(SeekFrom::Start(0)).map_err(io_error)?;
    let digest = hash_read((&mut *file).take(length + 1))?;
    if file.metadata().map_err(io_error)?.len() != length {
        return Err(changed());
    }
    Ok(digest)
}
fn hash_read(mut file: impl Read) -> HostResult<Digest> {
    let mut hash = Sha256::new();
    let mut bytes = [0; 65536];
    loop {
        let n = file.read(&mut bytes).map_err(io_error)?;
        if n == 0 {
            break;
        }
        hash.update(&bytes[..n]);
    }
    Digest::try_from(format!("{:x}", hash.finalize()).as_str())
}
pub fn write_json(path: &Path, value: &impl Serialize) -> HostResult<()> {
    write_json_at(&crate::files::references::PathGuard::new(path)?, value)
}
pub(crate) fn write_json_at(
    target: &crate::files::references::PathGuard,
    value: &impl Serialize,
) -> HostResult<()> {
    let bytes = serde_json::to_vec(value).map_err(|_| corrupt())?;
    if bytes.len() as u64 > MAX_METADATA {
        return Err(HostError::new(
            "LIMIT_EXCEEDED",
            "Capture metadata budget exhausted",
        ));
    }
    let temp = target.sibling(std::ffi::OsStr::new(&format!(
        ".pending-{}",
        uuid::Uuid::new_v4()
    )))?;
    let mut file = temp.create_file()?;
    file.write_all(&bytes).map_err(io_error)?;
    file.sync_all().map_err(io_error)?;
    temp.rename_to(target, true)?;
    #[cfg(windows)]
    // Flush the renamed file's metadata through the same RW identity. A
    // FileRenameInfoEx fallback does not carry MOVEFILE_WRITE_THROUGH.
    file.sync_all().map_err(io_error)?;
    target.sync_parent()
}
pub fn rename_no_replace(source: &Path, target: &Path) -> HostResult<()> {
    let mut source = crate::files::references::PathGuard::new(source)?;
    let mut target = crate::files::references::PathGuard::new(target)?;
    source.release_directory();
    target.release_directory();
    source.rename_to(&target, false)
}
pub fn sync_directory(path: &Path) -> HostResult<()> {
    #[cfg(unix)]
    {
        crate::files::references::open_directory(path)?
            .sync_all()
            .map_err(io_error)?;
    }
    #[cfg(windows)]
    {
        let _ = path;
    }
    Ok(())
}
pub fn fingerprint(path: &Path) -> HostResult<Digest> {
    fingerprint_with_budget(path, None)
}

pub(crate) fn fingerprint_with_budget(path: &Path, bytes: Option<u64>) -> HostResult<Digest> {
    fingerprint_entries(path, bytes, None)
}

/// 指纹与文件句柄一起交给设备 owner，派发时仅复核身份与变更戳。
pub(crate) struct ReplaySourceProof {
    directory: PathGuard,
    identity: String,
    stamp: ChangeStamp,
    files: Vec<(File, ChangeStamp)>,
}

impl ReplaySourceProof {
    pub(crate) fn check(&self) -> HostResult<()> {
        if directory_identity(self.directory.checked_path())? != self.identity
            || self.directory.directory_stamp()? != self.stamp
        {
            return Err(changed());
        }
        for (file, stamp) in &self.files {
            if change_stamp(file)? != *stamp {
                return Err(changed());
            }
        }
        Ok(())
    }
}

pub(crate) fn prove_replay_source(
    directory: PathGuard,
    bytes: u64,
) -> HostResult<(Digest, ReplaySourceProof)> {
    let path = directory.checked_path().to_path_buf();
    let mut proof = ReplaySourceProof {
        identity: directory.directory_identity()?,
        stamp: directory.directory_stamp()?,
        directory,
        files: Vec::new(),
    };
    let digest = fingerprint_entries(&path, Some(bytes), Some(&mut proof))?;
    proof.check()?;
    Ok((digest, proof))
}

fn fingerprint_entries(
    path: &Path,
    mut bytes_left: Option<u64>,
    mut proof: Option<&mut ReplaySourceProof>,
) -> HostResult<Digest> {
    crate::files::references::validate_path(path, false)?;
    const PEER_MAX_FILES: usize = 4098;
    let entry_limit = if bytes_left.is_some() {
        PEER_MAX_FILES + 1
    } else {
        usize::MAX
    };
    let mut names = fs::read_dir(path)
        .map_err(io_error)?
        .take(entry_limit)
        .map(|e| e.map(|e| e.path()).map_err(io_error))
        .collect::<HostResult<Vec<_>>>()?;
    if bytes_left.is_some() && names.len() > PEER_MAX_FILES {
        return Err(peer_directory_limit());
    }
    names.sort();
    let mut hash = Sha256::new();
    hash.update(directory_identity(path)?.as_bytes());
    for name in names {
        let file_name = name
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(corrupt)?;
        if file_name.starts_with('.') {
            continue;
        }
        let (mut file, stamp) = if let Some(proof) = &proof {
            let file = proof.directory.child(file_name)?.open_pinned_file()?;
            let stamp = change_stamp(&file)?;
            (file, Some(stamp))
        } else {
            (open_read(&name)?, None)
        };
        hash.update(file_name.as_bytes());
        hash.update(crate::files::references::file_identity(&file)?.as_bytes());
        let length = file.metadata().map_err(io_error)?.len();
        hash.update(length.to_le_bytes());
        let digest = if let Some(remaining) = &mut bytes_left {
            *remaining = remaining
                .checked_sub(length)
                .ok_or_else(peer_directory_limit)?;
            hash_file_bounded(&mut file, length)?
        } else {
            hash_file(&mut file)?
        };
        hash.update(digest.as_str().as_bytes());
        if let (Some(proof), Some(stamp)) = (proof.as_deref_mut(), stamp) {
            proof.files.push((file, stamp));
        }
    }
    Digest::try_from(format!("{:x}", hash.finalize()).as_str())
}
fn peer_directory_limit() -> HostError {
    HostError::new(
        "REPLAY_PEER_LIMIT",
        "Interactive recording exceeds the source size limit",
    )
}

pub fn record_time(record: &CaptureRecord) -> Option<u64> {
    if let CaptureEntry::Event(event) = &record.entry {
        Some(event.time.source_mono_ns.get())
    } else {
        None
    }
}
pub fn available_bytes(path: &Path) -> HostResult<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
        let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        let mut available = 0;
        if unsafe {
            GetDiskFreeSpaceExW(
                path.as_ptr(),
                &mut available,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            )
        } == 0
        {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok(available)
    }
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let path = std::ffi::CString::new(path.as_os_str().as_bytes()).map_err(|_| corrupt())?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        if unsafe { libc::statvfs(path.as_ptr(), &mut stat) } != 0 {
            return Err(io_error(std::io::Error::last_os_error()));
        }
        Ok((stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    struct GrowingMetadata {
        consumed: u64,
    }
    impl Read for GrowingMetadata {
        fn read(&mut self, output: &mut [u8]) -> std::io::Result<usize> {
            output.fill(b' ');
            self.consumed += output.len() as u64;
            Ok(output.len())
        }
    }
    #[test]
    fn metadata_growth_is_bounded_by_actual_read_bytes() {
        let mut growing = GrowingMetadata { consumed: 0 };
        let result: HostResult<serde_json::Value> =
            read_json_content(&mut growing, MAX_METADATA, corrupt);
        assert_eq!(result.unwrap_err().code, "CAPTURE_CORRUPT");
        assert_eq!(growing.consumed, MAX_METADATA + 1);
        growing.consumed = 0;
        let budget = 128;
        let result: HostResult<serde_json::Value> =
            read_json_content(&mut growing, budget, peer_directory_limit);
        assert_eq!(result.unwrap_err().code, "REPLAY_PEER_LIMIT");
        assert_eq!(growing.consumed, budget + 1);
    }
    #[test]
    fn metadata_content_accepts_valid_json() {
        let result: serde_json::Value = read_json_content(
            b"{\"formatVersion\":\"1\"}".as_slice(),
            MAX_METADATA,
            corrupt,
        )
        .unwrap();
        assert_eq!(result["formatVersion"], "1");
    }
}
