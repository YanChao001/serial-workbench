//! 文件协议 Node 任务只能访问接纳时绑定的文件。读写和原子发布归 Host 持有。
use super::{node_actions::ActionAuthority, *};
use crate::{
    files::{
        FixedFile,
        references::{PathGuard, PendingFile, io_error},
    },
    node_backend::{RegisteredHandler, TaskRawFuture, TaskRawPage, TaskRawResult},
    node_packages::{XMODEM_RECEIVE, XMODEM_SEND},
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::io::Write;

#[derive(Clone, Copy)]
enum Intent {
    Send,
    Receive { maximum: U64, expected: Option<U64> },
}

enum TaskFile {
    Unopened,
    Source(FixedFile),
    Destination {
        destination: PathGuard,
        pending: PendingFile,
        length: U64,
    },
    Published {
        file_ref: ObjectRef,
        length: U64,
    },
    Failed,
}

pub(super) struct ProtocolFileAccess {
    host: Host,
    actor: AuthenticatedActor,
    session: Target,
    reference: ObjectRef,
    intent: Intent,
    grants: GrantStamp,
    file: Arc<tokio::sync::Mutex<TaskFile>>,
}

impl ProtocolFileAccess {
    pub(super) fn prepare(
        host: &Host,
        actor: &AuthenticatedActor,
        call: &Call,
        binding: &RegisteredHandler,
    ) -> HostResult<Option<Arc<Self>>> {
        let (intent, reference, permission, start) = match call.action_id.as_str() {
            XMODEM_SEND => {
                let params: XmodemSendParams = decode(&call.params)?;
                if !matches!(params.block_bytes.get(), 128 | 1024) {
                    return Err(invalid());
                }
                (
                    Intent::Send,
                    params.source_ref,
                    "content.read",
                    params.start_event_seq,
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
                        maximum: params.maximum_bytes,
                        expected: params.expected_bytes,
                    },
                    params.target_ref,
                    "workspace.modify",
                    params.start_event_seq,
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
        if call.target.kind.as_str() != "session"
            || start.get() == 0
            || reference.kind.as_str() != "file"
            || reference.revision.is_none()
        {
            return Err(invalid());
        }
        let session = host.inner.devices.session(&call.target)?.snapshot()?;
        if session.capabilities.semantics != TransportSemantics::Stream {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "XMODEM requires a stream session",
            ));
        }
        let files = &host.inner.files;
        let path_target = files.authorization_target(&reference, actor, permission)?;
        let grants = host.inner.auth.snapshot(actor)?.capture_bound_grants(&[
            ("device.modify", &call.target),
            ("content.read", &call.target),
            (permission, &path_target),
        ])?;
        Ok(Some(Arc::new(Self {
            host: host.clone(),
            actor: actor.clone(),
            session: call.target.clone(),
            reference,
            intent,
            grants,
            file: Arc::new(tokio::sync::Mutex::new(TaskFile::Unopened)),
        })))
    }

    pub(super) fn check(&self) -> HostResult<()> {
        self.host.inner.auth.validate_grants(&self.grants)
    }

    pub(super) async fn retire(&self) {
        let mut file = self.file.lock().await;
        *file = TaskFile::Failed;
    }

    pub(super) fn request(
        self: Arc<Self>,
        request: NodeProtocolFileRequest,
        authority: Arc<ActionAuthority>,
        operation: Id,
        root: Id,
    ) -> TaskRawFuture {
        Box::pin(async move {
            let mut file = self.file.clone().try_lock_owned().map_err(|_| busy())?;
            let lease_owner = self.clone();
            let check = Arc::new(move || {
                authority.check()?;
                lease_owner
                    .host
                    .inner
                    .sessions
                    .require_live_file_protocol(&lease_owner.session, &root)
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
        state: &mut TaskFile,
        request: NodeProtocolFileRequest,
        operation: &Id,
        check: impl Fn() -> HostResult<()>,
    ) -> HostResult<NodeProtocolFileResult> {
        use NodeProtocolFileRequest as Request;
        use NodeProtocolFileResult as Result;
        let files = &self.host.inner.files;
        match request {
            Request::Describe => {
                if matches!(state, TaskFile::Unopened) {
                    *state = match self.intent {
                        Intent::Send => {
                            let file =
                                files.open_fixed_checked(&self.reference, &self.actor, &check)?;
                            if file.len() > XMODEM_FILE_MAX_BYTES {
                                return Err(limit());
                            }
                            TaskFile::Source(file)
                        }
                        Intent::Receive { .. } => {
                            let destination = files.resolve(&self.reference, &self.actor, true)?;
                            let pending = PendingFile::new(&destination, "xmodem")?;
                            check()?;
                            TaskFile::Destination {
                                destination,
                                pending,
                                length: 0.into(),
                            }
                        }
                    };
                }
                match (&self.intent, state) {
                    (Intent::Send, TaskFile::Source(file)) => Ok(Result::Source {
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
            Request::Read { offset, max_bytes } => {
                let TaskFile::Source(file) = state else {
                    return Err(denied());
                };
                let size = max_bytes.get();
                if size == 0 || size > NODE_PROTOCOL_FILE_MAX_CHUNK_BYTES as u64 {
                    return Err(limit());
                }
                let data = file.read_chunk(offset.get(), size as usize)?;
                check()?;
                Ok(Result::Read {
                    offset,
                    bytes_base64: Bytes::try_from(STANDARD.encode(data).as_str())?,
                })
            }
            Request::Append {
                offset,
                bytes_base64,
            } => {
                let Intent::Receive { maximum, .. } = self.intent else {
                    return Err(denied());
                };
                let TaskFile::Destination {
                    pending, length, ..
                } = state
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
                    || bytes.len() as u64 > maximum.get() - length.get()
                {
                    return Err(limit());
                }
                if let Err(error) = pending.file().write_all(&bytes) {
                    *state = TaskFile::Failed;
                    return Err(io_error(error));
                }
                *length = (offset.get() + bytes.len() as u64).into();
                Ok(Result::Appended { length: *length })
            }
            Request::Publish { length } => {
                if let TaskFile::Published {
                    file_ref,
                    length: saved,
                } = state
                    && length == *saved
                {
                    return Ok(Result::Published {
                        length,
                        file_ref: file_ref.clone(),
                    });
                }
                let Intent::Receive { expected, .. } = self.intent else {
                    return Err(denied());
                };
                let TaskFile::Destination { length: saved, .. } = state else {
                    return Err(denied());
                };
                if length != *saved || expected.is_some_and(|size| length != size) {
                    return Err(invalid());
                }
                let TaskFile::Destination {
                    destination,
                    pending,
                    ..
                } = std::mem::replace(state, TaskFile::Failed)
                else {
                    return Err(invalid());
                };
                let file_ref = pending.publish(&destination, |temporary, target| {
                    let publish = files.prepare_file_publication(
                        &self.reference,
                        temporary,
                        target,
                        &self.actor,
                    )?;
                    check()?;
                    self.host
                        .inner
                        .auth
                        .commit_grant_stamp(&self.grants, publish)
                })?;
                *state = TaskFile::Published {
                    file_ref: file_ref.clone(),
                    length,
                };
                self.host.inner.store.record_result_evidence(
                    operation,
                    &ActionResult::Reference(ResultReference {
                        result_ref: file_ref.clone(),
                    }),
                )?;
                Ok(Result::Published { length, file_ref })
            }
        }
    }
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
