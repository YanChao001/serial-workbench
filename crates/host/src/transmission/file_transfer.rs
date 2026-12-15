//! 分片发送持有同一 Transmission owner，逐块持久保留意图和真实回执。
use super::*;
use crate::auth::{AuthService, AuthenticatedActor, GrantStamp};
use crate::capture::format::REPLAY_PEER_SOURCE_BYTES;
use crate::device::sessions::BackendReplaySource;
use crate::dispatch::browser_file::BrowserTransfer;
use crate::files::{FileService, FixedFile};
use crate::storage::Store;
use serde::{Deserialize, Serialize};

const MAX_CHUNK: u64 = 16384;
pub(super) const REPLAY_CHUNK_MAX: u64 = 4096;
const MAX_RATE: u64 = 16 * 1024 * 1024;
const MAX_BATCH: usize = 256 * 1024;
const LEASE_NS: u64 = 30_000_000_000;
const RENEW_NS: u64 = 10_000_000_000;

pub(crate) struct FileTransferGuard {
    _turn: Turn,
    session: Arc<Session>,
    runtime: Arc<Runtime>,
    lease_id: Id,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReceiptJournalManifest {
    pub format_version: String,
    pub source_ref: ObjectRef,
    pub authority: Target,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_authority: Option<Target>,
    pub count: U64,
    pub sealed: bool,
}

pub fn validate_params(params: &FileTransferParams) -> HostResult<()> {
    if params.source_ref.kind.as_str() != "file"
        || params.source_ref.revision.is_none()
        || params
            .offset
            .get()
            .checked_add(params.length.get())
            .is_none()
    {
        return Err(invalid());
    }
    validate_pacing(
        params.chunk_bytes,
        params.bytes_per_second,
        params.inter_chunk_ms,
    )
}

pub(super) fn validate_paste_params(params: &PasteTransferParams) -> HostResult<()> {
    if params
        .inter_line_ms
        .is_some_and(|ms| ms.get() > i32::MAX as u64)
    {
        return Err(HostError::new(
            "LIMIT_EXCEEDED",
            "Paste line interval exceeds Host limits",
        ));
    }
    validate_pacing(
        params.chunk_bytes,
        params.bytes_per_second,
        params.inter_chunk_ms,
    )
}

fn validate_pacing(chunk_bytes: U64, bytes_per_second: U64, inter_chunk_ms: U64) -> HostResult<()> {
    if chunk_bytes.get() == 0 || bytes_per_second.get() == 0 {
        return Err(invalid());
    }
    if chunk_bytes.get() > MAX_CHUNK
        || bytes_per_second.get() > MAX_RATE
        || inter_chunk_ms.get() > 2147483647
    {
        let mut error = HostError::new("LIMIT_EXCEEDED", "Transfer exceeds Host limits");
        error.details = Some(Box::new(
            [
                (
                    "maxChunkBytes".into(),
                    JsonValue::String(MAX_CHUNK.to_string()),
                ),
                (
                    "maxBytesPerSecond".into(),
                    JsonValue::String(MAX_RATE.to_string()),
                ),
            ]
            .into(),
        ));
        return Err(error);
    }
    Ok(())
}

struct TransferPlan {
    offset: u64,
    length: u64,
    chunk_bytes: u64,
    bytes_per_second: u64,
    inter_chunk_ms: u64,
    write_wait_ms: DurationMs,
}

enum PasteData {
    Raw(Vec<u8>),
    Text {
        text: String,
        per_character: bool,
        line_ms: u64,
    },
}

impl PasteData {
    fn bytes(&self) -> &[u8] {
        match self {
            Self::Raw(bytes) => bytes,
            Self::Text { text, .. } => text.as_bytes(),
        }
    }

    fn next_chunk(&self, offset: usize, limit: usize) -> HostResult<(usize, u64)> {
        let Self::Text {
            text,
            per_character,
            line_ms,
        } = self
        else {
            return Ok((limit, 0));
        };
        let tail = text.get(offset..).ok_or_else(invalid)?;
        let mut length = 0;
        for ch in tail.chars() {
            let end = length + ch.len_utf8();
            if end > limit {
                break;
            }
            length = end;
            // CRLF may straddle two writes. Only the LF completes that line.
            let line_end = ch == '\n' || (ch == '\r' && tail.as_bytes().get(end) != Some(&b'\n'));
            if line_end {
                return Ok((length, *line_ms));
            }
            if *per_character {
                break;
            }
        }
        Ok((length, 0))
    }
}

pub(super) struct PreparedPaste {
    data: PasteData,
    plan: TransferPlan,
}

impl PreparedPaste {
    pub(super) fn new(params: PasteTransferParams) -> HostResult<Self> {
        validate_paste_params(&params)?;
        let bytes = STANDARD
            .decode(params.bytes_base64.as_str())
            .map_err(|_| invalid())?;
        let mut chunk_bytes = params.chunk_bytes.get();
        let per_character = params.utf8_characters == Some(true);
        let line_ms = params.inter_line_ms.map_or(0, |ms| ms.get());
        let data = if per_character || line_ms > 0 {
            // Validate the whole paste before the first write; never replace malformed bytes.
            let text = String::from_utf8(bytes).map_err(|_| invalid())?;
            let widest = text.chars().map(char::len_utf8).max().ok_or_else(invalid)? as u64;
            if widest > chunk_bytes {
                return Err(invalid());
            }
            if per_character {
                chunk_bytes = widest;
            }
            PasteData::Text {
                text,
                per_character,
                line_ms,
            }
        } else {
            PasteData::Raw(bytes)
        };
        let plan = TransferPlan {
            offset: 0,
            length: data.bytes().len() as u64,
            chunk_bytes,
            bytes_per_second: params.bytes_per_second.get(),
            inter_chunk_ms: params.inter_chunk_ms.get(),
            write_wait_ms: params.write_wait_ms,
        };
        Ok(Self { data, plan })
    }

    pub(super) fn len(&self) -> usize {
        self.data.bytes().len()
    }
}

pub(super) enum PreparedTransfer {
    Paste(PreparedPaste),
    Browser(BrowserTransfer),
}

struct RecordedTransferSource {
    files: FileService,
    actor: AuthenticatedActor,
    reference: ObjectRef,
    bytes: Arc<[u8]>,
    spans: Vec<ReplayTransmitSpan>,
    grants: Option<(AuthService, GrantStamp)>,
}

enum TransferSource {
    File(Box<FixedFile>),
    Paste(PasteData),
    Browser(BrowserTransfer),
    Replay(Box<RecordedTransferSource>),
}

impl TransferSource {
    fn replay_spans(&self, offset: u64, length: usize) -> Option<Vec<ReplayTransmitSpan>> {
        let Self::Replay(replay) = self else {
            return None;
        };
        let end = offset + length as u64;
        Some(
            replay
                .spans
                .iter()
                .filter_map(|span| {
                    let first = span.source.byte_start?.get();
                    let last = span.source.byte_end?.get();
                    let output = span.output_offset.get();
                    let start = offset.max(output);
                    let stop = end.min(output + (last - first));
                    (stop > start).then(|| ReplayTransmitSpan {
                        record_ordinal: span.record_ordinal,
                        output_offset: start.into(),
                        source: SourceRange {
                            byte_start: Some((first + (start - output)).into()),
                            byte_end: Some((first + (stop - output)).into()),
                            ..span.source.clone()
                        },
                    })
                })
                .collect(),
        )
    }

    async fn read_chunk(self, offset: u64, length: usize) -> HostResult<(Self, Arc<[u8]>)> {
        match self {
            Self::File(mut file) => {
                blocking(move || {
                    let bytes = file.read_chunk(offset, length)?;
                    Ok((Self::File(file), bytes.into()))
                })
                .await
            }
            Self::Browser(mut upload) => {
                blocking(move || {
                    let bytes = upload.read_chunk(offset, length)?;
                    Ok((Self::Browser(upload), bytes.into()))
                })
                .await
            }
            Self::Paste(paste) => {
                let bytes = read_buffer_chunk(paste.bytes(), offset, length)?;
                Ok((Self::Paste(paste), bytes))
            }
            Self::Replay(replay) => {
                let bytes = read_buffer_chunk(&replay.bytes, offset, length)?;
                Ok((Self::Replay(replay), bytes))
            }
        }
    }

    async fn prove_replay(&self) -> HostResult<Option<BackendReplaySource>> {
        let Self::Replay(replay) = self else {
            return Ok(None);
        };
        let files = replay.files.clone();
        let reference = replay.reference.clone();
        let actor = replay.actor.clone();
        blocking(move || {
            let proof = files.prove_replay_source(&reference, &actor, REPLAY_PEER_SOURCE_BYTES)?;
            Ok(Some(BackendReplaySource {
                proof,
                #[cfg(test)]
                check_gate: None,
            }))
        })
        .await
    }

    async fn verify_chunk(
        self,
        offset: u64,
        length: usize,
        sent: &[u8],
    ) -> HostResult<(Self, HostResult<()>)> {
        let Self::File(mut file) = self else {
            return Ok((self, Ok(())));
        };
        let (file, checked) = blocking(move || {
            let checked = file.read_chunk(offset, length);
            Ok((file, checked))
        })
        .await?;
        let verified = checked.and_then(|checked| {
            if checked == sent {
                Ok(())
            } else {
                Err(HostError::new(
                    "SOURCE_CHANGED",
                    "File changed before chunk dispatch",
                ))
            }
        });
        Ok((Self::File(file), verified))
    }
}

fn read_buffer_chunk(bytes: &[u8], offset: u64, length: usize) -> HostResult<Arc<[u8]>> {
    let start = usize::try_from(offset).map_err(|_| invalid())?;
    let end = start.checked_add(length).ok_or_else(invalid)?;
    Ok(bytes.get(start..end).ok_or_else(invalid)?.into())
}

struct TransferInput {
    source: TransferSource,
    reference: ObjectRef,
    authority: Target,
    plan: TransferPlan,
}

impl TransmissionService {
    async fn open_file_transfer(
        &self,
        accepted: &AcceptedCall,
        browser_file: Option<BrowserTransfer>,
    ) -> HostResult<TransferInput> {
        let params: FileTransferParams = decode(&accepted.call.params)?;
        validate_params(&params)?;
        let plan = TransferPlan {
            offset: params.offset.get(),
            length: params.length.get(),
            chunk_bytes: params.chunk_bytes.get(),
            bytes_per_second: params.bytes_per_second.get(),
            inter_chunk_ms: params.inter_chunk_ms.get(),
            write_wait_ms: params.write_wait_ms,
        };
        if let Some(upload) = browser_file {
            return Ok(TransferInput {
                source: TransferSource::Browser(upload),
                reference: params.source_ref,
                authority: accepted.call.target.clone(),
                plan,
            });
        }
        let files = FileService::new(
            self.devices.inner.store.clone(),
            self.devices.inner.auth.clone(),
            self.devices.inner.identity.clone(),
        );
        let reference = params.source_ref.clone();
        let actor = accepted.actor.clone();
        let end = params
            .offset
            .get()
            .checked_add(params.length.get())
            .ok_or_else(invalid)?;
        let (fixed, authority) = blocking(move || {
            let authority = files.authorization_target(&reference, &actor, "content.read")?;
            let fixed = files.open_fixed(&reference, &actor)?;
            if end > fixed.len() {
                return Err(invalid());
            }
            Ok((fixed, authority))
        })
        .await?;
        Ok(TransferInput {
            source: TransferSource::File(Box::new(fixed)),
            reference: params.source_ref,
            authority,
            plan,
        })
    }

    async fn open_replay_transfer(
        &self,
        accepted: &AcceptedCall,
        snapshot: SessionSnapshot,
    ) -> HostResult<TransferInput> {
        let params: ReplayTransmitParams = decode(&accepted.call.params)?;
        let files = FileService::new(
            self.devices.inner.store.clone(),
            self.devices.inner.auth.clone(),
            self.devices.inner.identity.clone(),
        );
        let auth = self.devices.inner.auth.clone();
        let actor = accepted.actor.clone();
        let target = accepted.call.target.clone();
        blocking(move || {
            let authority = files.authorization_target(
                &params.selection.capture_ref,
                &actor,
                "content.read",
            )?;
            let authorization = auth.snapshot(&actor)?;
            authorization.require("content.read", &authority)?;
            authorization.require("device.modify", &target)?;
            let stamp = if actor.is_user_control() || authorization.is_lan_peer() {
                authorization.capture_grants()
            } else {
                Some(authorization.capture_bound_grants(&[
                    ("content.read", &authority),
                    ("device.modify", &target),
                ])?)
            };
            let preview = crate::capture::replay::transmit_preview(
                &files,
                &actor,
                &target,
                &snapshot,
                &params.selection,
            )?;
            if preview.preview_digest != params.preview_digest {
                return Err(HostError::new(
                    "REPLAY_PREVIEW_CHANGED",
                    "Review the current recorded TX preview before sending",
                ));
            }
            if let Some(stamp) = &stamp {
                auth.validate_grants(stamp)?;
            }
            let bytes: Arc<[u8]> = STANDARD
                .decode(preview.bytes_base64.as_str())
                .map_err(|_| invalid())?
                .into();
            let rate = preview.bytes_per_second.get();
            let plan = TransferPlan {
                offset: 0,
                length: bytes.len() as u64,
                chunk_bytes: rate.div_ceil(20).min(REPLAY_CHUNK_MAX),
                bytes_per_second: rate,
                inter_chunk_ms: 0,
                write_wait_ms: DurationMs::try_from(U64::from(1000))?,
            };
            let reference = preview.capture_ref;
            Ok(TransferInput {
                source: TransferSource::Replay(Box::new(RecordedTransferSource {
                    files,
                    actor,
                    reference: reference.clone(),
                    bytes,
                    spans: preview.spans,
                    grants: stamp.map(|stamp| (auth, stamp)),
                })),
                reference,
                authority,
                plan,
            })
        })
        .await
    }

    pub(super) async fn transfer(
        &self,
        accepted: &AcceptedCall,
        token: &ControlToken,
        session: &Arc<Session>,
        runtime: &Arc<Runtime>,
        guard: &mut Option<FileTransferGuard>,
        prepared: Option<PreparedTransfer>,
    ) -> HostResult<Completion> {
        let input = match prepared {
            Some(PreparedTransfer::Paste(paste)) => TransferInput {
                source: TransferSource::Paste(paste.data),
                reference: ObjectRef {
                    host_id: accepted.call.target.host_id.clone(),
                    kind: ResourceKind::try_from("operation")?,
                    id: accepted.operation.operation_id.clone(),
                    revision: None,
                },
                authority: accepted.call.target.clone(),
                plan: paste.plan,
            },
            Some(PreparedTransfer::Browser(upload)) => {
                self.open_file_transfer(accepted, Some(upload)).await?
            }
            None if accepted.call.action_id.as_str() == "replay.transmit" => {
                self.open_replay_transfer(accepted, session.snapshot()?)
                    .await?
            }
            None => self.open_file_transfer(accepted, None).await?,
        };
        let turn = self
            .acquire(
                accepted,
                token,
                session,
                runtime,
                input.plan.chunk_bytes as usize,
                QueueWait::default(),
            )
            .await?;
        // Store.mark_dispatch只在queued -> running时调用一次。
        self.dispatch(accepted, token, session).await?;
        let lease = Lease {
            lease_id: new_id(),
            session_id: accepted.call.target.id.clone(),
            session_epoch: accepted.call.target.session_epoch.ok_or_else(invalid)?,
            actor_id: accepted.actor.id().clone(),
            owner_operation_id: accepted.operation.operation_id.clone(),
            kind: LeaseKind::Exclusive,
            state: LeaseState::Active,
            execution_mode: ExecutionMode::Independent,
            expires_at_mono_ns: self.now().checked_add(LEASE_NS).ok_or_else(invalid)?.into(),
        };
        *guard = Some(FileTransferGuard {
            _turn: turn,
            session: session.clone(),
            runtime: runtime.clone(),
            lease_id: lease.lease_id.clone(),
        });
        {
            let _transition = runtime.lease_transition.lock().await;
            *runtime.lease.lock().map_err(|_| invalid())? = Some(lease.clone());
            self.devices
                .publish_lease(session, Some(lease.clone()))
                .await?;
        }
        let mut call = accepted.call.clone();
        call.lease_id = Some(lease.lease_id.clone());
        // 本owner的lease发布会推进会话revision，原expectedRevision已在首次dispatch验证。
        call.expected_revision = None;
        let run = FileRun {
            service: self,
            accepted: AcceptedCall {
                actor: accepted.actor.clone(),
                call,
                operation: accepted.operation.clone(),
            },
            token,
            session: session.clone(),
            runtime: runtime.clone(),
            plan: input.plan,
        };
        let work = run.run(input.source, input.reference, input.authority);
        tokio::pin!(work);
        let mut maintain = true;
        let mut renew_at = self.now().saturating_add(RENEW_NS);
        loop {
            tokio::select! {
                result = &mut work => return result,
                _ = runtime.changed.notified(), if maintain => {
                    if self.check_lease(runtime, &run.accepted).is_err() {
                        token.cancel();
                        maintain = false;
                    }
                }
                _ = crate::clock::wait_until(self.devices.inner.clock.as_ref(), renew_at), if maintain => {
                    if self.renew_file_lease(session, runtime, &lease.lease_id).await.is_err() {
                        token.cancel();
                        maintain = false;
                    }
                    renew_at = self.now().saturating_add(RENEW_NS);
                }
            }
        }
    }

    async fn renew_file_lease(
        &self,
        session: &Session,
        runtime: &Runtime,
        id: &Id,
    ) -> HostResult<()> {
        let _transition = runtime.lease_transition.lock().await;
        let lease = {
            let mut slot = runtime.lease.lock().map_err(|_| invalid())?;
            let lease = slot
                .as_mut()
                .filter(|v| {
                    &v.lease_id == id
                        && v.state == LeaseState::Active
                        && self.now() < v.expires_at_mono_ns.get()
                })
                .ok_or_else(cancelled)?;
            lease.expires_at_mono_ns = self.now().checked_add(LEASE_NS).ok_or_else(invalid)?.into();
            lease.clone()
        };
        self.devices.publish_lease(session, Some(lease)).await
    }

    pub(super) async fn finish_file_transfer(
        &self,
        guard: FileTransferGuard,
        settled: &HostResult<Operation>,
    ) -> HostResult<()> {
        // 结算失败也属于未知；先关TX gate，再释放Turn，不能让下一普通TX越过失败证据。
        if settled
            .as_ref()
            .map_or(true, |op| op.state == OperationState::Unknown)
        {
            self.isolate_lease(&guard.session).await?;
        }
        let _transition = guard.runtime.lease_transition.lock().await;
        let lease = {
            let mut slot = guard.runtime.lease.lock().map_err(|_| invalid())?;
            slot.as_mut()
                .filter(|v| v.lease_id == guard.lease_id)
                .map(|lease| {
                    lease.state = LeaseState::Released;
                    lease.clone()
                })
        };
        if let Some(lease) = lease {
            self.devices
                .publish_lease(&guard.session, Some(lease))
                .await?;
        }
        Ok(())
    }
}

struct FileRun<'a> {
    service: &'a TransmissionService,
    accepted: AcceptedCall,
    token: &'a ControlToken,
    session: Arc<Session>,
    runtime: Arc<Runtime>,
    plan: TransferPlan,
}
impl FileRun<'_> {
    async fn gate(&self) -> HostResult<()> {
        if self.token.cancelled.load(Ordering::SeqCst) {
            return Err(cancelled());
        }
        self.service
            .require_token(&self.accepted, self.token)
            .await?;
        self.service.devices.session(&self.accepted.call.target)?;
        self.service.gate(&self.session, &self.accepted)?;
        self.service.check_lease(&self.runtime, &self.accepted)
    }
    async fn evidence(
        &self,
        result: &FileTransferResult,
        source_read: Option<U64>,
    ) -> HostResult<()> {
        let store = self.service.devices.inner.store.clone();
        let id = self.accepted.operation.operation_id.clone();
        let evidence = ActionResult::FileTransfer(result.clone());
        blocking(move || store.record_transfer_evidence(&id, &evidence, source_read)).await?;
        Ok(())
    }
    async fn run(
        &self,
        mut source: TransferSource,
        reference: ObjectRef,
        authority: Target,
    ) -> HostResult<Completion> {
        let mut journal = ReceiptJournal::create(
            self.service.devices.inner.store.clone(),
            &self.accepted.operation,
            reference,
            authority,
        )
        .await?;
        let mut result = FileTransferResult {
            requested: self.plan.length.into(),
            accepted: 0.into(),
            unknown: 0.into(),
            receipts_ref: journal.reference.clone(),
            peer_acknowledged: false,
        };
        self.evidence(&result, journal.source_read).await?;
        let mut pacer = ChunkPacer::new(
            self.service.now(),
            self.plan.chunk_bytes,
            self.plan.bytes_per_second,
            self.plan.inter_chunk_ms,
        );
        let mut consumed = 0;
        let mut failure = None;
        while consumed < self.plan.length {
            let limit = (self.plan.length - consumed).min(self.plan.chunk_bytes) as usize;
            let (length, line_ms) = match &source {
                TransferSource::Paste(data) => data.next_chunk(consumed as usize, limit)?,
                _ => (limit, 0),
            };
            let attempt = async {
                self.gate().await?;
                let ready = pacer.ready_at(self.service.now(), length as u64);
                tokio::select! {
                    _ = crate::clock::wait_until(self.service.devices.inner.clock.as_ref(), ready) => {},
                    _ = self.token.wake.notified() => {},
                }
                self.gate().await?;
                pacer.consume(self.service.now(), length as u64);
                self.chunk(source, self.plan.offset + consumed, length, &mut journal, &mut result).await
            }.await;
            match attempt {
                Ok((next, receipt)) => {
                    source = next;
                    consumed += length as u64;
                    pacer.finished(self.service.now(), line_ms);
                    if receipt.outcome != TxOutcome::Accepted || receipt.backend_error.is_some() {
                        failure = Some(receipt.backend_error.unwrap_or_else(|| {
                            HostError::new(
                                "PARTIAL_WRITE",
                                "Transfer stopped after an incomplete chunk",
                            )
                        }));
                        break;
                    }
                }
                Err(error) => {
                    if error.code == "STORAGE_UNAVAILABLE" {
                        // 不封存落库不确定的journal；保留已持久水位和live证据供查询。
                        return Err(error);
                    }
                    failure = Some(error);
                    break;
                }
            }
        }
        journal.seal().await?;
        result.receipts_ref = journal.reference;
        self.evidence(&result, journal.source_read).await?;
        let state = if result.unknown.get() > 0 {
            OperationState::Unknown
        } else if consumed == self.plan.length && failure.is_none() {
            OperationState::Succeeded
        } else if self.token.cancelled.load(Ordering::SeqCst) {
            OperationState::Cancelled
        } else {
            OperationState::Failed
        };
        Ok(Completion {
            state,
            result: ActionResult::FileTransfer(result),
            error: failure,
        })
    }

    async fn chunk(
        &self,
        source: TransferSource,
        offset: u64,
        length: usize,
        journal: &mut ReceiptJournal,
        aggregate: &mut FileTransferResult,
    ) -> HostResult<(TransferSource, TxReceipt)> {
        // 每次只读取一个有界块；固定源自己核对当前授权、文件身份和块摘要。
        let (source, bytes) = source.read_chunk(offset, length).await?;
        if let Some(read) = &mut journal.source_read {
            *read = read
                .get()
                .checked_add(length as u64)
                .ok_or_else(invalid)?
                .into();
        }
        self.gate().await?;
        let prepared = self
            .session
            .source
            .reserve_tx_intent(self.service.devices.meta(&self.session)?, bytes.clone())?;
        let intent = self
            .session
            .source
            .commit_tx_intent(prepared, self.accepted.operation.operation_id.clone())?;
        let pending = TxSettlement {
            outcome: TxOutcome::Unknown,
            accepted_ranges: vec![],
            unknown_ranges: vec![ByteRange {
                start: 0.into(),
                end: (length as u64).into(),
            }],
            backend_error: None,
        };
        let replay_spans = source.replay_spans(offset, length);
        let appended = journal
            .append(&FileTransferReceipt {
                source_offset: offset.into(),
                receipt: intent.receipt(&pending)?,
                replay_spans: replay_spans.clone(),
            })
            .await;
        let ordinal = match appended {
            Ok(ordinal) => ordinal,
            Err(error) => {
                self.reject_intent(&intent, &error)?;
                return Err(error);
            }
        };
        aggregate.unknown = (aggregate.unknown.get() + length as u64).into();
        if let Err(error) = self.evidence(aggregate, journal.source_read).await {
            self.reject_intent(&intent, &error)?;
            return Err(error);
        }
        // 先读取录制指纹，停止请求无需等待外部目录的扫描。
        let replay_source = source.prove_replay().await;
        let dispatch = self.token.dispatch.lock().await;
        let ready = self.gate().await.and(replay_source);
        let (source, ready) = if ready.is_ok() {
            let (source, verified) = source.verify_chunk(offset, length, &bytes).await?;
            (source, verified.and(ready))
        } else {
            (source, ready)
        };
        let ready = match ready {
            Ok(replay_source) => self.gate().await.map(|()| replay_source),
            Err(error) => Err(error),
        };
        let outcome = match ready {
            Ok(replay_source) => {
                // session.write内部投递不跨await；释放dispatch锁使用户取消能到达native owner。
                let mut admission =
                    self.service
                        .backend_admission(&self.accepted, self.token, &self.runtime);
                if let TransferSource::Replay(replay) = &source {
                    // 回放的授权同时绑定录制读取和目标写入，校验来源前后都要复核。
                    admission.grants = replay.grants.clone();
                }
                admission.replay_source = replay_source;
                drop(dispatch);
                write_settlement(
                    self.session
                        .write(
                            intent.write_payload(),
                            Duration::from_millis(self.plan.write_wait_ms.get()),
                            admission,
                        )
                        .await,
                    length,
                )?
            }
            Err(error) => {
                drop(dispatch);
                TxSettlement {
                    outcome: TxOutcome::Rejected,
                    accepted_ranges: vec![],
                    unknown_ranges: vec![],
                    backend_error: Some(error),
                }
            }
        };
        let receipt = intent.receipt(&outcome)?;
        self.session.record_tx(&receipt, self.service.now())?;
        aggregate.accepted =
            (aggregate.accepted.get() + range_bytes(&receipt.accepted_ranges)?).into();
        aggregate.unknown = (aggregate.unknown.get() - length as u64
            + range_bytes(&receipt.unknown_ranges)?)
        .into();
        // native已提供的证据先进入公共TX源和持久累计结果，journal失败不能盖掉已知前缀。
        let published = self.session.source.complete_tx(
            &intent,
            self.service.devices.meta(&self.session)?,
            outcome,
        );
        self.evidence(aggregate, journal.source_read).await?;
        journal
            .replace(
                ordinal,
                &FileTransferReceipt {
                    source_offset: offset.into(),
                    receipt: receipt.clone(),
                    replay_spans,
                },
            )
            .await
            .map_err(journal_error)?;
        published?;
        Ok((source, receipt))
    }

    fn reject_intent(
        &self,
        intent: &crate::stream::TxIntentRef,
        error: &HostError,
    ) -> HostResult<()> {
        self.session.source.complete_tx(
            intent,
            self.service.devices.meta(&self.session)?,
            TxSettlement {
                outcome: TxOutcome::Rejected,
                accepted_ranges: vec![],
                unknown_ranges: vec![],
                backend_error: Some(error.clone()),
            },
        )?;
        Ok(())
    }
}

fn range_bytes(ranges: &[ByteRange]) -> HostResult<u64> {
    ranges
        .iter()
        .try_fold(0u64, |sum, range| {
            sum.checked_add(range.end.get().checked_sub(range.start.get())?)
        })
        .ok_or_else(invalid)
}

struct ReceiptJournal {
    store: Store,
    reference: ObjectRef,
    manifest: ReceiptJournalManifest,
    source_read: Option<U64>,
    revision: U64,
}
impl ReceiptJournal {
    async fn create(
        store: Store,
        operation: &Operation,
        source_ref: ObjectRef,
        authority: Target,
    ) -> HostResult<Self> {
        let action = operation.action_id.as_str();
        let mut journal = Self {
            store,
            reference: ObjectRef {
                host_id: operation.execution_host_id.clone(),
                kind: ResourceKind::try_from("transfer_receipts")?,
                id: operation.operation_id.clone(),
                revision: None,
            },
            source_read: (action == "transfer.file").then_some(0.into()),
            manifest: ReceiptJournalManifest {
                format_version: "0.1".into(),
                source_ref,
                authority,
                target_authority: (action == "replay.transmit").then(|| operation.target.clone()),
                count: 0.into(),
                sealed: false,
            },
            revision: 0.into(),
        };
        journal.save_manifest().await?;
        Ok(journal)
    }
    async fn save_manifest(&mut self) -> HostResult<()> {
        let store = self.store.clone();
        let key =
            Id::try_from(format!("transfer-receipts-{}", self.reference.id.as_str()).as_str())?;
        let expected = self.revision;
        let value = object(&self.manifest)?;
        self.revision = blocking(move || store.compare_and_swap_document(&key, expected, value))
            .await
            .map_err(journal_error)?
            .revision;
        Ok(())
    }
    async fn record(
        &self,
        ordinal: U64,
        expected: U64,
        record: &FileTransferReceipt,
    ) -> HostResult<()> {
        if serde_json::to_vec(record).map_err(|_| invalid())?.len() > MAX_BATCH {
            return Err(HostError::new(
                "LIMIT_EXCEEDED",
                "Transfer receipt exceeds one batch",
            ));
        }
        let store = self.store.clone();
        let key = Id::try_from(
            format!(
                "transfer-receipts-{}-{}",
                self.reference.id.as_str(),
                ordinal.get()
            )
            .as_str(),
        )?;
        let value = object(record)?;
        blocking(move || store.compare_and_swap_document(&key, expected, value))
            .await
            .map_err(journal_error)?;
        Ok(())
    }
    async fn append(&mut self, record: &FileTransferReceipt) -> HostResult<U64> {
        let ordinal = self.manifest.count;
        self.record(ordinal, 0.into(), record).await?;
        self.manifest.count = ordinal.checked_next()?;
        self.save_manifest().await?;
        Ok(ordinal)
    }
    async fn replace(&self, ordinal: U64, record: &FileTransferReceipt) -> HostResult<()> {
        self.record(ordinal, 1.into(), record).await
    }
    async fn seal(&mut self) -> HostResult<()> {
        self.manifest.sealed = true;
        self.save_manifest().await?;
        self.reference.revision = Some(1.into());
        Ok(())
    }
}

fn journal_error(cause: HostError) -> HostError {
    if cause.code == "STORAGE_UNAVAILABLE" {
        return cause;
    }
    let mut error = HostError::new(
        "STORAGE_UNAVAILABLE",
        "Transfer journal was not durably committed",
    );
    error.details = Some(Box::new(
        [("causeCode".into(), JsonValue::String(cause.code))].into(),
    ));
    error
}

/// 容量至多一个chunk，信用以纳秒×字节保存，避免低速和尾块的舍入突发。
struct ChunkPacer {
    last: u64,
    credit: u128,
    capacity: u128,
    rate: u64,
    interval_ns: u64,
    after: u64,
}
impl ChunkPacer {
    fn new(now: u64, chunk: u64, rate: u64, inter_chunk_ms: u64) -> Self {
        Self {
            last: now,
            credit: u128::from(chunk) * 1_000_000_000,
            capacity: u128::from(chunk) * 1_000_000_000,
            rate,
            interval_ns: inter_chunk_ms * 1_000_000,
            after: now,
        }
    }
    fn refill(&mut self, now: u64) {
        self.credit = self
            .capacity
            .min(self.credit + u128::from(now.saturating_sub(self.last)) * u128::from(self.rate));
        self.last = now;
    }
    fn ready_at(&mut self, now: u64, bytes: u64) -> u64 {
        self.refill(now);
        let missing = (u128::from(bytes) * 1_000_000_000).saturating_sub(self.credit);
        let wait = missing.div_ceil(u128::from(self.rate));
        now.saturating_add(wait.min(u128::from(u64::MAX)) as u64)
            .max(self.after)
    }
    fn consume(&mut self, now: u64, bytes: u64) {
        self.refill(now);
        self.credit = self
            .credit
            .saturating_sub(u128::from(bytes) * 1_000_000_000);
        self.finished(now, 0);
    }
    fn finished(&mut self, now: u64, line_ms: u64) {
        self.after = now.saturating_add(self.interval_ns.max(line_ms * 1_000_000));
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paste_line_delay_follows_complete_endings_and_overlaps_chunk_delay() {
        let data = PasteData::Text {
            text: "中\r\nA\rB\n😀".into(),
            per_character: false,
            line_ms: 80,
        };
        // The first CR fits exactly, its LF belongs to the next write.
        assert_eq!(data.next_chunk(0, 4).unwrap(), (4, 0));
        assert_eq!(data.next_chunk(4, 4).unwrap(), (1, 80));
        assert_eq!(data.next_chunk(5, 4).unwrap(), (2, 80));
        assert_eq!(data.next_chunk(7, 4).unwrap(), (2, 80));
        assert_eq!(data.next_chunk(9, 4).unwrap(), (4, 0));

        let mut pacer = ChunkPacer::new(0, 4, 1000, 20);
        pacer.finished(100, 80);
        assert_eq!(pacer.ready_at(100, 1), 80_000_100);
        pacer.finished(90_000_000, 5);
        assert_eq!(pacer.ready_at(90_000_000, 1), 110_000_000);
    }

    #[test]
    fn file_token_bucket_caps_idle_credit_at_one_chunk() {
        let mut bucket = ChunkPacer::new(0, 2, 2, 0);
        assert_eq!(bucket.ready_at(0, 2), 0);
        bucket.consume(0, 2);
        assert_eq!(bucket.ready_at(0, 2), 1_000_000_000);
        bucket.consume(1_000_000_000, 2);
        assert_eq!(bucket.ready_at(50_000_000_000, 2), 50_000_000_000);
        bucket.consume(50_000_000_000, 2);
        assert_eq!(bucket.ready_at(50_000_000_000, 2), 51_000_000_000);
    }

    #[test]
    fn file_token_bucket_partial_tail_and_inter_chunk_deadline() {
        let mut bucket = ChunkPacer::new(100, 2, 2, 1500);
        bucket.consume(100, 2);
        assert_eq!(bucket.ready_at(100, 1), 1_500_000_100);
    }
}

#[cfg(test)]
#[test]
fn file_transfer_validates_chunk_rate_duration_and_fixed_source() {
    let value = serde_json::json!({"hostId":"host","kind":"file","id":"source","revision":"1"});
    let reference: ObjectRef = serde_json::from_value(value).unwrap();
    for (field, bad) in [
        ("chunkBytes", "0"),
        ("chunkBytes", "16385"),
        ("bytesPerSecond", "0"),
        ("bytesPerSecond", "16777217"),
        ("interChunkMs", "2147483648"),
    ] {
        let mut value = serde_json::json!({"sourceRef":reference,"offset":"0","length":"5","chunkBytes":"2","bytesPerSecond":"1000000","interChunkMs":"0","writeWaitMs":"1000"});
        value[field] = serde_json::json!(bad);
        let parsed: FileTransferParams = serde_json::from_value(value).unwrap();
        assert!(validate_params(&parsed).is_err(), "{field}={bad}");
    }
    let mut value: FileTransferParams = serde_json::from_value(serde_json::json!({"sourceRef":reference,"offset":"0","length":"5","chunkBytes":"2","bytesPerSecond":"1000000","interChunkMs":"0","writeWaitMs":"1000"})).unwrap();
    value.source_ref.revision = None;
    assert!(validate_params(&value).is_err());
}
