//! 文件协议 Node 任务只能访问接纳时绑定的文件。读写和原子发布归 Host 持有。
use super::{node_actions::ActionAuthority, *};
use crate::{
    files::{
        FixedFile,
        references::{PathGuard, PendingFile, io_error},
    },
    node_backend::{RegisteredHandler, TaskRawFuture, TaskRawPage, TaskRawResult},
    node_packages::{
        ASCII_SEND, KERMIT_RECEIVE, KERMIT_SEND, VERIFY_READBACK, VERIFY_READBACK_RETRY,
        XMODEM_RECEIVE, XMODEM_SEND, YMODEM_RECEIVE, YMODEM_SEND, ZMODEM_ARM_RECEIVE,
        ZMODEM_RECEIVE, ZMODEM_SEND,
    },
    transfer_readback::{self, ReadbackFiles},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::{collections::HashSet, io::Write};

enum Intent {
    Send(ObjectRef),
    VerifyReadback(ReadbackFiles),
    Receive {
        reference: ObjectRef,
        maximum: U64,
        expected: Option<U64>,
    },
    BatchSend(Vec<ObjectRef>),
    BatchReceive(ObjectRef),
    ResumeReceive {
        reference: ObjectRef,
        prefix: Option<ObjectRef>,
    },
}

enum TaskFile {
    Unopened,
    Source {
        ordinal: usize,
        file: FixedFile,
    },
    RetrySource(FixedFile),
    Destination {
        destination: PathGuard,
        pending: PendingFile,
        length: U64,
        maximum: U64,
        expected: Option<U64>,
    },
    Published {
        file_ref: ObjectRef,
        length: U64,
    },
    Failed,
}

struct FileState {
    current: TaskFile,
    prefix: Option<FixedFile>,
    batch_names: HashSet<String>,
    batch_bytes: u64,
}

pub(super) struct ProtocolFileAccess {
    host: Host,
    actor: AuthenticatedActor,
    session: Target,
    intent: Intent,
    grants: GrantStamp,
    armed_cursor: Option<U64>,
    file: Arc<tokio::sync::Mutex<FileState>>,
}

impl ProtocolFileAccess {
    pub(super) fn prepare(
        host: &Host,
        actor: &AuthenticatedActor,
        call: &Call,
        binding: &RegisteredHandler,
    ) -> HostResult<Option<Arc<Self>>> {
        let (intent, start) = match call.action_id.as_str() {
            VERIFY_READBACK | VERIFY_READBACK_RETRY => {
                if !crate::node_packages::is_current_file_protocol_archive(
                    binding.package(),
                    binding.archive_sha256(),
                ) {
                    return Err(denied());
                }
                let (comparison, overwrite_name) =
                    if call.action_id.as_str() == VERIFY_READBACK_RETRY {
                        let params: TransferReadbackRetryParams = decode(&call.params)?;
                        (params.comparison, Some(params.overwrite_name))
                    } else {
                        (decode(&call.params)?, None)
                    };
                host.inner
                    .auth
                    .require(actor, "metadata.read", &call.target)?;
                host.inner
                    .auth
                    .require(actor, "content.read", &call.target)?;
                if overwrite_name.is_some() {
                    host.inner
                        .auth
                        .require(actor, "device.modify", &call.target)?;
                }
                let files = transfer_readback::bind(
                    &host.inner.store,
                    actor.id(),
                    &call.target,
                    comparison,
                    overwrite_name,
                )?;
                (Intent::VerifyReadback(files), None)
            }
            KERMIT_SEND => {
                let params: KermitSendParams = decode(&call.params)?;
                if params.name.len() > KERMIT_FILE_NAME_MAX_BYTES {
                    return Err(invalid());
                }
                file_name_key(&params.name)?;
                (
                    Intent::Send(params.source_ref),
                    Some(params.start_event_seq),
                )
            }
            KERMIT_RECEIVE => {
                let params: KermitReceiveParams = decode(&call.params)?;
                (
                    Intent::Receive {
                        reference: params.target_ref,
                        maximum: XMODEM_FILE_MAX_BYTES.into(),
                        expected: None,
                    },
                    Some(params.start_event_seq),
                )
            }
            ASCII_SEND => {
                let params: AsciiSendParams = decode(&call.params)?;
                if !(1..=ASCII_MAX_BYTES_PER_SECOND).contains(&params.bytes_per_second.get())
                    || params.inter_line_ms.get() > ASCII_MAX_LINE_DELAY_MS
                {
                    return Err(invalid());
                }
                (Intent::Send(params.source_ref), None)
            }
            XMODEM_SEND => {
                let params: XmodemSendParams = decode(&call.params)?;
                if !matches!(params.block_bytes.get(), 128 | 1024) {
                    return Err(invalid());
                }
                (
                    Intent::Send(params.source_ref),
                    Some(params.start_event_seq),
                )
            }
            XMODEM_RECEIVE => {
                let params: XmodemReceiveParams = decode(&call.params)?;
                if params.maximum_bytes.get() == 0
                    || params.maximum_bytes.get() > XMODEM_FILE_MAX_BYTES
                    || params
                        .expected_bytes
                        .is_some_and(|size| size > params.maximum_bytes)
                {
                    return Err(invalid());
                }
                (
                    Intent::Receive {
                        reference: params.target_ref,
                        maximum: params.maximum_bytes,
                        expected: params.expected_bytes,
                    },
                    Some(params.start_event_seq),
                )
            }
            YMODEM_SEND => {
                let params: YmodemSendParams = decode(&call.params)?;
                if !matches!(params.block_bytes.get(), 128 | 1024)
                    || params.sources.is_empty()
                    || params.sources.len() > YMODEM_BATCH_MAX_FILES
                {
                    return Err(invalid());
                }
                let mut names = HashSet::new();
                let sources = params
                    .sources
                    .into_iter()
                    .map(|source| {
                        if !names.insert(file_name_key(&source.name)?) {
                            return Err(invalid());
                        }
                        Ok(source.source_ref)
                    })
                    .collect::<HostResult<Vec<_>>>()?;
                (Intent::BatchSend(sources), Some(params.start_event_seq))
            }
            YMODEM_RECEIVE => {
                let params: YmodemReceiveParams = decode(&call.params)?;
                (
                    Intent::BatchReceive(params.directory_ref),
                    Some(params.start_event_seq),
                )
            }
            ZMODEM_SEND => {
                let params: ZmodemSendParams = decode(&call.params)?;
                file_name_key(&params.name)?;
                (
                    Intent::Send(params.source_ref),
                    Some(params.start_event_seq),
                )
            }
            ZMODEM_RECEIVE | ZMODEM_ARM_RECEIVE => {
                let params: ZmodemReceiveParams = decode(&call.params)?;
                (
                    Intent::ResumeReceive {
                        reference: params.target_ref,
                        prefix: params.prefix_ref,
                    },
                    Some(params.start_event_seq),
                )
            }
            _ => return Ok(None),
        };
        if !crate::node_packages::is_current_file_protocol_archive(
            binding.package(),
            binding.archive_sha256(),
        ) {
            return Err(denied());
        }
        if call.target.kind.as_str() != "session" || start.is_some_and(|value| value.get() == 0) {
            return Err(invalid());
        }
        let session = host.inner.devices.session(&call.target)?.snapshot()?;
        if session.capabilities.semantics != TransportSemantics::Stream {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "File protocols require a stream session",
            ));
        }
        let files = &host.inner.files;
        let bindings = match &intent {
            Intent::Send(reference) => vec![(reference, "content.read")],
            Intent::VerifyReadback(verification) => verification
                .files
                .iter()
                .map(|source| (source, "content.read"))
                .collect(),
            Intent::Receive { reference, .. } | Intent::BatchReceive(reference) => {
                vec![(reference, "workspace.modify")]
            }
            Intent::BatchSend(sources) => sources
                .iter()
                .map(|source| (source, "content.read"))
                .collect(),
            Intent::ResumeReceive { reference, prefix } => {
                let mut sources = vec![(reference, "workspace.modify")];
                if let Some(prefix) = prefix {
                    sources.push((prefix, "content.read"));
                }
                sources
            }
        };
        let file_actor = if matches!(&intent, Intent::VerifyReadback(_)) {
            actor.readback_file_grantee(&call.target)?
        } else {
            actor.clone()
        };
        let mut path_targets = Vec::with_capacity(bindings.len());
        for (reference, permission) in bindings {
            if reference.kind.as_str() != "file"
                || reference
                    .revision
                    .is_none_or(|revision| revision.get() == 0)
            {
                return Err(invalid());
            }
            path_targets.push((
                permission,
                files.authorization_target(reference, &file_actor, permission)?,
            ));
        }
        let mut required = vec![("content.read", &call.target)];
        if call.action_id.as_str() != VERIFY_READBACK {
            required.push(("device.modify", &call.target));
        }
        required.extend(
            path_targets
                .iter()
                .map(|(permission, target)| (*permission, target)),
        );
        let grants = host
            .inner
            .auth
            .snapshot(&file_actor)?
            .capture_bound_grants(&required)?;
        let armed_cursor = if call.action_id.as_str() == ZMODEM_ARM_RECEIVE {
            let cursor = host.inner.streams.current_cursor(&call.target)?;
            Some(
                start
                    .ok_or_else(invalid)?
                    .max(cursor.position.checked_next()?),
            )
        } else {
            None
        };
        Ok(Some(Arc::new(Self {
            host: host.clone(),
            actor: file_actor,
            session: call.target.clone(),
            intent,
            grants,
            armed_cursor,
            file: Arc::new(tokio::sync::Mutex::new(FileState {
                current: TaskFile::Unopened,
                prefix: None,
                batch_names: HashSet::new(),
                batch_bytes: 0,
            })),
        })))
    }

    pub(super) fn check(&self) -> HostResult<()> {
        self.host.inner.auth.validate_grants(&self.grants)
    }

    pub(super) async fn retire(&self) {
        let mut file = self.file.lock().await;
        file.current = TaskFile::Failed;
        file.prefix = None;
    }

    pub(super) fn request(
        self: Arc<Self>,
        request: NodeProtocolFileRequest,
        authority: Arc<ActionAuthority>,
        operation: Id,
        root: Id,
    ) -> TaskRawFuture {
        Box::pin(async move {
            if matches!(request, NodeProtocolFileRequest::ArmedCursor) {
                let start_event_seq = self.armed_cursor.ok_or_else(denied)?;
                authority.check()?;
                return Ok(TaskRawPage::protected(
                    Ok(TaskRawResult::FileProtocol {
                        value: NodeProtocolFileResult::ArmedCursor { start_event_seq },
                    }),
                    Arc::new(move || authority.check()),
                    None,
                ));
            }
            let mut file = self.file.clone().try_lock_owned().map_err(|_| busy())?;
            let lease_owner = self.clone();
            let retry = matches!(request, NodeProtocolFileRequest::PrepareReadbackRetry)
                || matches!(file.current, TaskFile::RetrySource(_));
            let check = Arc::new(move || {
                authority.check()?;
                if retry || !matches!(&lease_owner.intent, Intent::VerifyReadback(_)) {
                    lease_owner
                        .host
                        .inner
                        .sessions
                        .require_live_file_protocol(&lease_owner.session, &root)?;
                }
                Ok(())
            });
            let read_authority = check.clone();
            let response = blocking(move || {
                check()?;
                self.execute(&mut file, request, &operation, || check())
            })
            .await?;
            Ok(TaskRawPage::protected(
                Ok(TaskRawResult::FileProtocol { value: response }),
                read_authority,
                None,
            ))
        })
    }

    fn execute(
        &self,
        state: &mut FileState,
        request: NodeProtocolFileRequest,
        operation: &Id,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<NodeProtocolFileResult> {
        use NodeProtocolFileRequest as Request;
        use NodeProtocolFileResult as Result;
        let files = &self.host.inner.files;
        match request {
            Request::ArmedCursor => Err(denied()),
            Request::PrepareReadbackRetry => {
                let Intent::VerifyReadback(comparison) = &self.intent else {
                    return Err(denied());
                };
                let retry = comparison.retry.as_ref().ok_or_else(denied)?;
                if !matches!(&state.current, TaskFile::Source { ordinal: 1, .. }) {
                    return Err(denied());
                }
                let file = self.open_source(&comparison.files[0], &check)?;
                let length = comparison.lengths[0];
                if length.get() != file.len() {
                    return Err(HostError::new(
                        "REFERENCE_CHANGED",
                        "File length does not match the transfer evidence",
                    ));
                }
                let start_event_seq = self
                    .host
                    .inner
                    .streams
                    .file_retry_cursor(&self.session, &retry.final_ack_operation)?;
                check()?;
                state.current = TaskFile::RetrySource(file);
                Ok(Result::ReadbackRetrySource {
                    length,
                    name: retry.name.clone(),
                    start_event_seq,
                })
            }
            Request::Describe => {
                if let Intent::ResumeReceive { reference, .. } = &self.intent {
                    files.resolve(reference, &self.actor, true)?;
                    return Ok(Result::Destination {
                        maximum_bytes: XMODEM_FILE_MAX_BYTES.into(),
                    });
                }
                if let Intent::BatchReceive(reference) = &self.intent {
                    files.protocol_directory(reference, &self.actor)?;
                }
                if matches!(&self.intent, Intent::BatchSend(_) | Intent::BatchReceive(_)) {
                    return Ok(Result::Batch {
                        maximum_files: (YMODEM_BATCH_MAX_FILES as u64).into(),
                        maximum_file_bytes: XMODEM_FILE_MAX_BYTES.into(),
                        maximum_batch_bytes: YMODEM_BATCH_MAX_BYTES.into(),
                    });
                }
                if matches!(state.current, TaskFile::Unopened) {
                    state.current = match &self.intent {
                        Intent::Send(reference) => {
                            let file = self.open_source(reference, &check)?;
                            TaskFile::Source { ordinal: 0, file }
                        }
                        Intent::Receive {
                            reference,
                            maximum,
                            expected,
                        } => {
                            let destination = files.resolve(reference, &self.actor, true)?;
                            let pending = PendingFile::new(&destination, "xmodem")?;
                            check()?;
                            TaskFile::Destination {
                                destination,
                                pending,
                                length: 0.into(),
                                maximum: *maximum,
                                expected: *expected,
                            }
                        }
                        _ => return Err(denied()),
                    };
                }
                match (&self.intent, &state.current) {
                    (Intent::Send(_), TaskFile::Source { file, .. }) => Ok(Result::Source {
                        length: file.len().into(),
                    }),
                    (Intent::Receive { maximum, .. }, TaskFile::Destination { .. }) => {
                        Ok(Result::Destination {
                            maximum_bytes: *maximum,
                        })
                    }
                    _ => Err(denied()),
                }
            }
            Request::SelectSource { ordinal } => {
                let (sources, expected) = match &self.intent {
                    Intent::BatchSend(sources) => (sources.as_slice(), None),
                    Intent::VerifyReadback(comparison) => {
                        (comparison.files.as_slice(), Some(&comparison.lengths))
                    }
                    _ => return Err(denied()),
                };
                let ordinal = usize::try_from(ordinal.get()).map_err(|_| invalid())?;
                let reference = sources.get(ordinal).ok_or_else(invalid)?;
                let next = match &state.current {
                    TaskFile::Unopened => 0,
                    TaskFile::Source {
                        ordinal: current,
                        file,
                    } if ordinal == *current => {
                        return Ok(Result::Source {
                            length: file.len().into(),
                        });
                    }
                    TaskFile::Source {
                        ordinal: current, ..
                    } => current + 1,
                    _ => return Err(denied()),
                };
                if ordinal != next {
                    return Err(invalid());
                }
                let file = self.open_source(reference, &check)?;
                let length = file.len();
                if expected.is_some_and(|sizes| sizes[ordinal].get() != length) {
                    return Err(HostError::new(
                        "REFERENCE_CHANGED",
                        "File length does not match the transfer evidence",
                    ));
                }
                if length > YMODEM_BATCH_MAX_BYTES - state.batch_bytes {
                    return Err(limit());
                }
                state.batch_bytes += length;
                state.current = TaskFile::Source { ordinal, file };
                Ok(Result::Source {
                    length: length.into(),
                })
            }
            Request::OpenDestination {
                name,
                expected_bytes,
            } => {
                let Intent::BatchReceive(reference) = &self.intent else {
                    return Err(denied());
                };
                if !matches!(
                    state.current,
                    TaskFile::Unopened | TaskFile::Published { .. }
                ) {
                    return Err(denied());
                }
                let maximum = XMODEM_FILE_MAX_BYTES.min(YMODEM_BATCH_MAX_BYTES - state.batch_bytes);
                if state.batch_names.len() >= YMODEM_BATCH_MAX_FILES
                    || expected_bytes.is_some_and(|bytes| bytes.get() > maximum)
                {
                    return Err(limit());
                }
                let name_key = file_name_key(&name)?;
                if state.batch_names.contains(&name_key) {
                    return Err(invalid());
                }
                let directory = files.protocol_directory(reference, &self.actor)?;
                let destination = directory.child(&name)?;
                let pending = PendingFile::new(&destination, "ymodem")?;
                check()?;
                state.batch_names.insert(name_key);
                state.current = TaskFile::Destination {
                    destination,
                    pending,
                    length: 0.into(),
                    maximum: maximum.into(),
                    expected: expected_bytes,
                };
                Ok(Result::Destination {
                    maximum_bytes: maximum.into(),
                })
            }
            Request::Read { offset, max_bytes } => {
                let file = match &mut state.current {
                    TaskFile::Source { file, .. } | TaskFile::RetrySource(file) => file,
                    _ => return Err(denied()),
                };
                read_protocol_chunk(file, offset, max_bytes, check)
            }
            Request::DescribePrefix => {
                let Intent::ResumeReceive {
                    prefix: Some(reference),
                    ..
                } = &self.intent
                else {
                    return Err(denied());
                };
                if !matches!(state.current, TaskFile::Unopened) {
                    return Err(denied());
                }
                if state.prefix.is_none() {
                    state.prefix = Some(self.open_source(reference, check)?);
                }
                let file = state.prefix.as_ref().ok_or_else(denied)?;
                Ok(Result::Source {
                    length: file.len().into(),
                })
            }
            Request::ReadPrefix { offset, max_bytes } => {
                let file = state.prefix.as_mut().ok_or_else(denied)?;
                read_protocol_chunk(file, offset, max_bytes, check)
            }
            Request::OpenResumableDestination {
                resumed_from,
                expected_bytes,
            } => {
                let Intent::ResumeReceive { reference, .. } = &self.intent else {
                    return Err(denied());
                };
                if !matches!(state.current, TaskFile::Unopened)
                    || resumed_from.get() > XMODEM_FILE_MAX_BYTES
                    || expected_bytes.is_some_and(|length| {
                        length.get() > XMODEM_FILE_MAX_BYTES || length < resumed_from
                    })
                {
                    return Err(invalid());
                }
                let destination = files.resolve(reference, &self.actor, true)?;
                let mut pending = PendingFile::new(&destination, "zmodem")?;
                if resumed_from.get() != 0 {
                    let prefix = state.prefix.as_mut().ok_or_else(denied)?;
                    if prefix.len() != resumed_from.get() {
                        return Err(invalid());
                    }
                    let mut offset = 0;
                    while offset < prefix.len() {
                        check()?;
                        let length = (prefix.len() - offset)
                            .min(NODE_PROTOCOL_FILE_MAX_CHUNK_BYTES as u64)
                            as usize;
                        let bytes = prefix.read_chunk(offset, length)?;
                        pending.file().write_all(&bytes).map_err(io_error)?;
                        offset += bytes.len() as u64;
                    }
                }
                check()?;
                state.prefix = None;
                state.current = TaskFile::Destination {
                    destination,
                    pending,
                    length: resumed_from,
                    maximum: XMODEM_FILE_MAX_BYTES.into(),
                    expected: expected_bytes,
                };
                Ok(Result::Appended {
                    length: resumed_from,
                })
            }
            Request::Append {
                offset,
                bytes_base64,
            } => {
                let TaskFile::Destination {
                    pending,
                    length,
                    maximum,
                    expected,
                    ..
                } = &mut state.current
                else {
                    return Err(denied());
                };
                if offset != *length {
                    return Err(invalid());
                }
                let bytes = STANDARD
                    .decode(bytes_base64.as_str())
                    .map_err(|_| invalid())?;
                if bytes.is_empty()
                    || bytes.len() > NODE_PROTOCOL_FILE_MAX_CHUNK_BYTES
                    || bytes.len() as u64 > expected.unwrap_or(*maximum).get() - length.get()
                {
                    return Err(limit());
                }
                if let Err(error) = pending.file().write_all(&bytes) {
                    state.current = TaskFile::Failed;
                    return Err(io_error(error));
                }
                *length = (offset.get() + bytes.len() as u64).into();
                Ok(Result::Appended { length: *length })
            }
            Request::Publish { length } => {
                if let TaskFile::Published {
                    file_ref,
                    length: saved,
                } = &state.current
                    && length == *saved
                {
                    return Ok(Result::Published {
                        length,
                        file_ref: file_ref.clone(),
                    });
                }
                let (reference, batch) = match &self.intent {
                    Intent::Receive { reference, .. } | Intent::ResumeReceive { reference, .. } => {
                        (reference, false)
                    }
                    Intent::BatchReceive(reference) => (reference, true),
                    _ => return Err(denied()),
                };
                let TaskFile::Destination {
                    length: saved,
                    expected,
                    ..
                } = &state.current
                else {
                    return Err(denied());
                };
                if length != *saved || expected.is_some_and(|size| length != size) {
                    return Err(invalid());
                }
                let TaskFile::Destination {
                    destination,
                    pending,
                    ..
                } = std::mem::replace(&mut state.current, TaskFile::Failed)
                else {
                    return Err(invalid());
                };
                let file_ref = pending.publish(&destination, |temporary, target| {
                    let auth = &self.host.inner.auth;
                    if batch {
                        let publish = files.prepare_batch_file_publication(
                            reference,
                            temporary,
                            target,
                            &self.actor,
                            operation,
                        )?;
                        check()?;
                        auth.commit_grant_stamp(&self.grants, publish)
                    } else {
                        let publish = files.prepare_file_publication(
                            reference,
                            temporary,
                            target,
                            &self.actor,
                        )?;
                        check()?;
                        auth.commit_grant_stamp(&self.grants, publish)
                    }
                })?;
                state.current = TaskFile::Published {
                    file_ref: file_ref.clone(),
                    length,
                };
                if batch {
                    state.batch_bytes += length.get();
                } else {
                    self.host.inner.store.record_result_evidence(
                        operation,
                        &ActionResult::Reference(ResultReference {
                            result_ref: file_ref.clone(),
                        }),
                    )?;
                }
                Ok(Result::Published { length, file_ref })
            }
        }
    }

    fn open_source(
        &self,
        reference: &ObjectRef,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<FixedFile> {
        let file = self
            .host
            .inner
            .files
            .open_fixed_checked(reference, &self.actor, check)?;
        if file.len() > XMODEM_FILE_MAX_BYTES {
            return Err(limit());
        }
        Ok(file)
    }
}

fn read_protocol_chunk(
    file: &mut FixedFile,
    offset: U64,
    maximum: U64,
    check: impl Fn() -> HostResult<()>,
) -> HostResult<NodeProtocolFileResult> {
    let size = maximum.get();
    if size == 0 || size > NODE_PROTOCOL_FILE_MAX_CHUNK_BYTES as u64 {
        return Err(limit());
    }
    let data = file.read_chunk(offset.get(), size as usize)?;
    check()?;
    Ok(NodeProtocolFileResult::Read {
        offset,
        bytes_base64: Bytes::try_from(STANDARD.encode(data).as_str())?,
    })
}

fn file_name_key(name: &str) -> HostResult<String> {
    if name.is_empty()
        || name.len() > 255
        || name.ends_with('.')
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_graphic() && !b"<>:\"/\\|?*".contains(&byte))
    {
        return Err(invalid());
    }
    let key = name.to_ascii_lowercase();
    let stem = key.split('.').next().unwrap_or_default();
    let device_number = stem
        .get(3..)
        .is_some_and(|digit| matches!(digit.as_bytes(), [b'1'..=b'9']));
    if matches!(stem, "con" | "prn" | "aux" | "nul")
        || (device_number && (stem.starts_with("com") || stem.starts_with("lpt")))
    {
        return Err(invalid());
    }
    Ok(key)
}

pub(super) fn denied() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "The Node task has no matching file protocol binding",
    )
}

fn limit() -> HostError {
    HostError::new(
        "LIMIT_EXCEEDED",
        "The file protocol exceeded its authorized byte budget",
    )
}
