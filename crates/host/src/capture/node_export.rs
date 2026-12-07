//! The formatter receives verified records and a private staging file, never the selected paths.
use super::{
    format::fingerprint,
    verify::{VerifiedCapture, open_export_source},
};
use crate::{
    auth::{AuthService, AuthenticatedActor, GrantStamp},
    files::{
        FileService,
        references::{MAX_FILE, PathGuard, PendingFile, change_stamp, io_error},
    },
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serial_workbench_core::*;
use std::{
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};

// Base64, the result envelope and the request identity also occupy the private Raw frame.
const CHUNK_BYTES: usize = 64 * 1024;
const STAGE_PREFIX: &str = "capture-";
const STAGE_RANDOM_CHARS: usize = 16;
const OUTPUT_NAME: &str = "output";

pub(crate) fn staging_root(profile: &Path) -> PathBuf {
    profile.join("host-v0/capture-export")
}

/// Called only when opening the Host profile. The task directory is private to
/// the Host, and recovery unlinks known files without traversing children.
pub(crate) fn recover_staging(profile: &Path) -> HostResult<()> {
    let path = staging_root(profile);
    let entries = match fs::read_dir(&path) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(io_error(error)),
    };
    let guard = PathGuard::new(&path)?;
    guard.directory_identity()?;
    for entry in entries {
        let entry = entry.map_err(io_error)?;
        let name = entry.file_name();
        if !name
            .to_str()
            .and_then(|name| name.strip_prefix(STAGE_PREFIX))
            .is_some_and(|name| {
                name.len() == STAGE_RANDOM_CHARS
                    && name.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
            || !entry.file_type().map_err(io_error)?.is_dir()
        {
            continue;
        }
        let stage = entry.path();
        {
            let directory = PathGuard::new(&stage)?;
            directory.directory_identity()?;
            for name in [OUTPUT_NAME, "output-journal", "output-wal", "output-shm"] {
                match fs::remove_file(directory.checked_path().join(name)) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(io_error(error)),
                }
            }
        }
        fs::remove_dir(stage).map_err(io_error)?;
    }
    Ok(())
}

pub(crate) struct NodeCaptureExport {
    auth: AuthService,
    files: FileService,
    actor: AuthenticatedActor,
    params: NodeCaptureExportParams,
    grants: GrantStamp,
    staging_root: PathBuf,
    state: Mutex<Option<OpenedExport>>,
}

struct OpenedExport {
    source: PathGuard,
    destination: PathGuard,
    scan: VerifiedCapture,
    output: PathGuard,
    info: NodeCaptureExportSource,
    position: usize,
    record_bytes: Vec<u8>,
    offset: usize,
    sequence: u64,
    last: Option<NodeCaptureExportResult>,
    end_delivered: bool,
    failed: bool,
    _directory: tempfile::TempDir,
}

impl NodeCaptureExport {
    pub(crate) fn bind(
        files: FileService,
        auth: AuthService,
        actor: &AuthenticatedActor,
        call: &Call,
        staging_root: PathBuf,
    ) -> HostResult<Self> {
        let params: NodeCaptureExportParams =
            serde_json::from_value(serde_json::to_value(&call.params).map_err(|_| invalid())?)
                .map_err(|_| invalid())?;
        if call.target.host_id != params.capture_ref.host_id
            || call.target.kind != params.capture_ref.kind
            || call.target.id != params.capture_ref.id
        {
            return Err(invalid());
        }
        let source = files.authorization_target(&params.capture_ref, actor, "content.read")?;
        let destination =
            files.authorization_target(&params.target_ref, actor, "workspace.modify")?;
        let grants = auth.snapshot(actor)?.capture_bound_grants(&[
            ("content.read", &source),
            ("workspace.modify", &destination),
        ])?;
        Ok(Self {
            auth,
            files,
            actor: actor.clone(),
            params,
            grants,
            staging_root,
            state: Mutex::new(None),
        })
    }

    pub(crate) fn check(&self) -> HostResult<()> {
        self.auth.validate_grants(&self.grants)
    }

    pub(crate) fn prepare(&self) -> HostResult<()> {
        self.check()?;
        let opened = self.open()?;
        *self.state.lock().map_err(|_| unavailable())? = Some(opened);
        Ok(())
    }

    pub(crate) fn request(
        &self,
        request: NodeCaptureExportRequest,
    ) -> HostResult<NodeCaptureExportResult> {
        self.check()?;
        let mut state = self.state.lock().map_err(|_| unavailable())?;
        match request {
            NodeCaptureExportRequest::Open => {
                let opened = state.as_ref().ok_or_else(unavailable)?;
                let path = opened.output.checked_path().to_str().ok_or_else(invalid)?;
                Ok(NodeCaptureExportResult::Opened {
                    source: opened.info.clone(),
                    staging_path: path.to_owned(),
                })
            }
            NodeCaptureExportRequest::Read { sequence } => {
                state.as_mut().ok_or_else(invalid)?.read(sequence.get())
            }
        }
    }

    fn open(&self) -> HostResult<OpenedExport> {
        let source = self
            .files
            .resolve(&self.params.capture_ref, &self.actor, false)?;
        let destination = self
            .files
            .resolve(&self.params.target_ref, &self.actor, true)?;
        let scan = open_export_source(source.checked_path(), &destination)?;
        self.check()?;
        let info = NodeCaptureExportSource {
            fingerprint: scan.report.source_fingerprint.clone(),
            format: scan.manifest.format_version.clone(),
            mode: scan.summary.mode,
            source_continuous: scan.report.source_continuous,
            record_count: U64::from(scan.index.records.len() as u64),
            recovered_from: scan.manifest.recovered_from.clone(),
        };

        match fs::create_dir(&self.staging_root) {
            Ok(()) => {}
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(io_error(error)),
        }
        let directory_guard = PathGuard::new(&self.staging_root)?;
        directory_guard.directory_identity()?;
        let directory = tempfile::Builder::new()
            .prefix(STAGE_PREFIX)
            .rand_bytes(STAGE_RANDOM_CHARS)
            .tempdir_in(directory_guard.checked_path())
            .map_err(io_error)?;
        // Create the ordinary file before the formatter opens it. An empty file is not publishable.
        let output = PathGuard::new(&directory.path().join(OUTPUT_NAME))?;
        drop(output.create_file()?);
        Ok(OpenedExport {
            source,
            destination,
            scan,
            _directory: directory,
            output,
            info,
            position: 0,
            record_bytes: Vec::new(),
            offset: 0,
            sequence: 0,
            last: None,
            end_delivered: false,
            failed: false,
        })
    }

    pub(crate) fn publish(
        &self,
        operation: &Id,
        check_operation: impl Fn() -> HostResult<()>,
    ) -> HostResult<ObjectRef> {
        self.check()?;
        let opened = self
            .state
            .lock()
            .map_err(|_| unavailable())?
            .take()
            .ok_or_else(incomplete)?;
        if !opened.end_delivered || opened.failed {
            return Err(incomplete());
        }
        let mut input = opened.output.open_file()?;
        let stamp = change_stamp(&input)?;
        let length = input.metadata().map_err(io_error)?.len();
        if length == 0 {
            return Err(incomplete());
        }
        if length > MAX_FILE {
            return Err(HostError::new(
                "LIMIT_EXCEEDED",
                "Capture export exceeds the registered file size limit",
            ));
        }
        let mut pending = PendingFile::new(&opened.destination, "capture-export")?;
        let mut buffer = vec![0; CHUNK_BYTES];
        let mut copied = 0;
        loop {
            check_operation()?;
            let count = input.read(&mut buffer).map_err(io_error)?;
            if count == 0 {
                break;
            }
            copied += count as u64;
            if copied > length {
                return Err(incomplete());
            }
            pending
                .file()
                .write_all(&buffer[..count])
                .map_err(io_error)?;
        }
        if copied != length || change_stamp(&input)? != stamp {
            return Err(incomplete());
        }
        if fingerprint(opened.source.checked_path())? != opened.info.fingerprint {
            return Err(HostError::new(
                "SOURCE_CHANGED",
                "Capture source changed before publication",
            ));
        }
        pending.publish(&opened.destination, |temporary, destination| {
            let publish = self.files.prepare_capture_export_publication(
                &self.params.target_ref,
                temporary,
                destination,
                &self.actor,
                operation,
            )?;
            self.auth.commit_grant_stamp(&self.grants, || {
                check_operation()?;
                self.files.require_reference(
                    &self.params.capture_ref,
                    &self.actor,
                    "content.read",
                )?;
                self.files.require_reference(
                    &self.params.target_ref,
                    &self.actor,
                    "workspace.modify",
                )?;
                publish()
            })
        })
    }
}

impl OpenedExport {
    fn read(&mut self, sequence: u64) -> HostResult<NodeCaptureExportResult> {
        if self.failed {
            return Err(incomplete());
        }
        if self.sequence.checked_sub(1) == Some(sequence) {
            return self.last.clone().ok_or_else(invalid);
        }
        if sequence != self.sequence {
            return Err(invalid());
        }
        let next = self.sequence.checked_add(1).ok_or_else(invalid)?;
        let result = match self.read_chunk() {
            Ok(result) => result,
            Err(error) => {
                self.failed = true;
                return Err(error);
            }
        };
        self.sequence = next;
        self.last = Some(result.clone());
        Ok(result)
    }

    fn read_chunk(&mut self) -> HostResult<NodeCaptureExportResult> {
        Ok(if self.position == self.scan.index.records.len() {
            self.end_delivered = true;
            NodeCaptureExportResult::End
        } else {
            let mut chunk = Vec::with_capacity(CHUNK_BYTES);
            while chunk.len() < CHUNK_BYTES && self.position < self.scan.index.records.len() {
                if self.record_bytes.is_empty() {
                    let (record, observed, _) = self.scan.read_verified_stored(self.position)?;
                    let location = &self.scan.index.records[self.position];
                    self.record_bytes = serde_json::to_vec(&NodeCaptureExportRecord {
                        record,
                        volume: location.volume,
                        offset: location.offset,
                        length: location.length,
                        recorder_mono_ns: observed.map(U64::from),
                    })
                    .map_err(|_| incomplete())?;
                    self.record_bytes.push(b'\n');
                }
                let end = (self.offset + CHUNK_BYTES - chunk.len()).min(self.record_bytes.len());
                chunk.extend_from_slice(&self.record_bytes[self.offset..end]);
                self.offset = end;
                if end == self.record_bytes.len() {
                    self.position += 1;
                    self.record_bytes.clear();
                    self.offset = 0;
                }
            }
            NodeCaptureExportResult::Chunk {
                bytes_base64: Bytes::try_from(STANDARD.encode(chunk).as_str())?,
                record_end: self.record_bytes.is_empty(),
            }
        })
    }
}

fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Capture export request or cursor is invalid",
    )
}

fn unavailable() -> HostError {
    HostError::new("HOST_BUSY", "Capture export staging is unavailable")
}

fn incomplete() -> HostError {
    HostError::new(
        "NODE_OUTPUT_INVALID",
        "Capture exporter did not produce a complete file",
    )
}
