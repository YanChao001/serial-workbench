pub mod format;
pub(crate) mod node_export;
mod plain_text_log;
mod recorded_peer;
pub mod recovery;
pub(crate) mod redaction;
pub mod replay;
mod replay_transmit;
pub mod text_export;
pub mod verify;
mod volume_index;
pub mod writer;

use crate::{
    auth::{AuthService, AuthenticatedActor, HostIdentity},
    device::DeviceService,
    files::FileService,
    storage::Store,
    stream::{Budget, RawMemoryLease, RawSubscription, StreamHub},
};
use serial_workbench_core::*;
use serial_workbench_ipc::frame::encoded_length;
use std::{
    collections::{HashMap, HashSet, VecDeque},
    sync::{Arc, Mutex, mpsc},
};
use tokio::sync::{Semaphore, watch};
use writer::{CaptureLimits, CaptureWriter};
pub struct CaptureRuntime {
    pub store: Store,
    pub auth: AuthService,
    pub identity: HostIdentity,
    pub files: FileService,
    pub streams: StreamHub,
    pub devices: DeviceService,
    pub clock: Arc<dyn Clock>,
}
#[derive(Clone)]
pub struct CaptureService {
    runtime: Arc<CaptureRuntime>,
    limits: CaptureLimits,
    opener: writer::VolumeOpener,
    active: Arc<Mutex<HashMap<Id, ActiveCapture>>>,
    verifications: Arc<Mutex<VecDeque<VerificationLease>>>,
    starts: Arc<Mutex<HashSet<Id>>>,
    queue_budget: Arc<Budget>,
    tail_budget: Arc<Semaphore>,
    #[cfg(test)]
    pub(crate) before_queue: crate::node_test_gates::GateSlot,
    #[cfg(test)]
    pub(crate) after_start_evidence: crate::node_test_gates::GateSlot,
}
struct ActiveCapture {
    location_id: Id,
    stop: watch::Sender<bool>,
    summary: watch::Receiver<CaptureSummary>,
    done: watch::Receiver<Option<HostResult<CaptureSummary>>>,
}
const CAPTURE_QUEUE_BYTES: usize = 16 * 1024 * 1024;
const HOST_CAPTURE_QUEUE_BYTES: usize = 64 * 1024 * 1024;
const CAPTURE_READERS_BYTES: usize = 4 * 1024 * 1024;
const CAPTURE_QUEUE_METADATA: usize = 128 * 1024;
// 每次原始录制只有一个写线程，逐条编码。活动帧的临时空间只预留一次。
const RAW_WRITER_SCRATCH: usize = 64 * 1024;
pub struct CaptureMemory {
    pub queued_bytes: usize,
    pub queue_limit: usize,
    pub peak_queued_bytes: usize,
}
struct StartReservation<'a> {
    id: Id,
    service: &'a CaptureService,
    pending: Option<Id>,
}
impl Drop for StartReservation<'_> {
    fn drop(&mut self) {
        // Publishing the owner receipt can fail or be cancelled before the writer takes over.
        if let Some(id) = self.pending.take()
            && let Ok(mut active) = self.service.active.lock()
        {
            active.remove(&id);
        }
        if let Ok(mut starts) = self.service.starts.lock() {
            starts.remove(&self.id);
        }
    }
}
#[derive(Clone)]
struct PumpBudget {
    writer_scratch: usize,
    capture: Arc<Budget>,
    host: Arc<Budget>,
    #[cfg(test)]
    before_queue: crate::node_test_gates::GateSlot,
}
struct CapturedBatch {
    items: Vec<StreamItem>,
    source_index: usize,
    source_position: U64,
    observed_ns: u64,
    _capture: RawMemoryLease,
    _host: RawMemoryLease,
}
struct VerificationLease {
    reference: ObjectRef,
    report: VerificationReport,
    actor_id: Id,
    _scan: verify::VerifiedCapture,
}
#[derive(Clone, Copy, PartialEq, Eq)]
enum TailPhase {
    BindFiles,
    ReadRecord,
    ReturnResult,
}
impl CaptureService {
    pub fn with_storage(
        runtime: CaptureRuntime,
        limits: CaptureLimits,
        opener: writer::VolumeOpener,
    ) -> Self {
        let mut service = Self::new(runtime);
        service.limits = limits;
        service.opener = opener;
        service
    }
    pub fn new(runtime: CaptureRuntime) -> Self {
        Self {
            runtime: Arc::new(runtime),
            limits: CaptureLimits::default(),
            opener: writer::native_volume_opener(),
            active: Arc::new(Mutex::new(HashMap::new())),
            verifications: Arc::new(Mutex::new(VecDeque::new())),
            starts: Arc::new(Mutex::new(HashSet::new())),
            queue_budget: Budget::new(HOST_CAPTURE_QUEUE_BYTES),
            tail_budget: Arc::new(Semaphore::new(1)),
            #[cfg(test)]
            before_queue: crate::node_test_gates::GateSlot::default(),
            #[cfg(test)]
            after_start_evidence: crate::node_test_gates::GateSlot::default(),
        }
    }
    pub fn memory_usage(&self) -> CaptureMemory {
        let (queued_bytes, peak_queued_bytes) = self.queue_budget.usage();
        CaptureMemory {
            queued_bytes,
            queue_limit: HOST_CAPTURE_QUEUE_BYTES,
            peak_queued_bytes,
        }
    }
    pub async fn start(
        &self,
        params: CaptureStartParams,
        owner: &Operation,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        if params.overflow_policy != OverflowPolicy::Stop {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "Capture requires stop-on-overflow",
            ));
        }
        if params.session_refs.is_empty()
            || params.session_refs.len() > 16
            || owner.actor_id != *actor.id()
            || owner.execution_mode != ExecutionMode::Independent
            || owner.state != OperationState::Running
        {
            return Err(invalid());
        }
        let redaction_rules = match (params.mode, params.redaction_rules) {
            (CaptureMode::Raw, None) => None,
            (CaptureMode::Redacted, Some(rules)) => Some(rules),
            _ => return Err(invalid()),
        };
        let redaction_bytes = match &redaction_rules {
            Some(rules) => {
                redaction::recording_reservation(params.session_refs.len(), rules.len())?
            }
            None => 0,
        };
        let mut start = {
            let mut starts = self.starts.lock().map_err(|_| busy())?;
            if !starts.insert(params.target_ref.id.clone()) {
                return Err(HostError::new(
                    "REQUEST_CONFLICT",
                    "Capture target is being started",
                ));
            }
            StartReservation {
                id: params.target_ref.id.clone(),
                service: self,
                pending: None,
            }
        };
        {
            let mut active = self.active.lock().map_err(|_| busy())?;
            if active.len() >= 64 {
                active.retain(|_, a| a.done.borrow().is_none());
            }
            if active
                .values()
                .filter(|a| a.done.borrow().is_none())
                .count()
                >= 16
                || active.values().any(|entry| {
                    entry.location_id == params.target_ref.id && entry.done.borrow().is_none()
                })
            {
                return Err(HostError::new(
                    "LIMIT_EXCEEDED",
                    "Capture owner or target is already active",
                ));
            }
        }
        let files = self.runtime.files.clone();
        let reference = params.target_ref.clone();
        let actor_copy = actor.clone();
        let (guard, write_authority) = blocking(move || {
            let authority =
                files.authorization_target(&reference, &actor_copy, "workspace.modify")?;
            let guard = files.resolve(&reference, &actor_copy, true)?;
            Ok((guard, authority))
        })
        .await?;
        let reader_bytes = CAPTURE_READERS_BYTES / params.session_refs.len();
        let budget = PumpBudget {
            writer_scratch: if redaction_rules.is_none() {
                RAW_WRITER_SCRATCH
            } else {
                0
            },
            capture: Budget::new(CAPTURE_QUEUE_BYTES),
            host: self.queue_budget.clone(),
            #[cfg(test)]
            before_queue: self.before_queue.clone(),
        };
        let reserved = u32::try_from(
            reader_bytes * params.session_refs.len()
                + CAPTURE_QUEUE_METADATA
                + redaction_bytes
                + budget.writer_scratch,
        )
        .map_err(|_| invalid())?;
        let (reader_local, reader_global) = budget.reserve(reserved)?;
        let (mut redactor, redaction_digest) = match redaction_rules {
            Some(rules) => {
                let (redactor, digest) =
                    blocking(move || redaction::RecordingRedactor::new(rules)).await?;
                (Some(redactor), Some(digest))
            }
            None => (None, None),
        };
        let mut sources = Vec::new();
        let mut append_positions = Vec::new();
        let mut subscriptions = Vec::new();
        let mut seen = std::collections::HashSet::new();
        for target in &params.session_refs {
            target.validate()?;
            if target.kind.as_str() != "session" || !seen.insert(target.id.clone()) {
                close_readers(&subscriptions);
                return Err(invalid());
            }
            let auth = self.runtime.auth.clone();
            let a = actor.clone();
            let t = target.clone();
            blocking(move || auth.require(&a, "content.read", &t)).await?;
            let snapshot = self.runtime.devices.snapshot(target).await?;
            let meta = crate::device::sessions::source_meta(
                &self.runtime.identity,
                self.runtime.clock.as_ref(),
                snapshot.configuration_revision,
            );
            sources.push(format::CaptureSource {
                device_id: Some(snapshot.device_id.clone()),
                host_id: target.host_id.clone(),
                instance_epoch: self.runtime.identity.instance_epoch,
                session_id: target.id.clone(),
                session_epoch: snapshot.session_epoch,
                configuration_digest: format::digest(
                    &serde_json::to_vec(&snapshot.configuration).map_err(|_| invalid())?,
                ),
                configuration: snapshot.configuration,
                time_precision: meta.time.precision,
            });
            let cursor = self.runtime.streams.current_cursor(target)?;
            append_positions.push(cursor.position);
            let current = self.runtime.devices.snapshot(target).await?;
            if current.configuration_revision != snapshot.configuration_revision
                || current.session_epoch != snapshot.session_epoch
                || current.device_id != snapshot.device_id
            {
                close_readers(&subscriptions);
                return Err(HostError::new(
                    "CONFIGURATION_CONFLICT",
                    "Session source or configuration changed during capture start",
                ));
            }
            match self
                .runtime
                .streams
                .subscribe_capture(
                    actor,
                    StreamSubscribeParams {
                        scope_id: cursor.scope_id.clone(),
                        after: cursor,
                        queue_bytes: (reader_bytes as u64).into(),
                        initial_credit_bytes: (reader_bytes as u64).into(),
                        overflow_policy: OverflowPolicy::Stop,
                    },
                    write_authority.clone(),
                )
                .await
            {
                Ok(reader) => subscriptions.push(reader),
                Err(error) => {
                    close_readers(&subscriptions);
                    return Err(error);
                }
            }
        }
        let mode = params.write_mode;
        let expected = params.expected_fingerprint.clone();
        let files = self.runtime.files.clone();
        let location = params.target_ref.clone();
        let creator = actor.clone();
        let redaction_start = redactor.as_ref().map(|_| {
            let identities = sources.iter().map(format::SourceIdentity::source).collect();
            let positions = append_positions
                .iter()
                .copied()
                .map(format::RedactionSourcePosition::without_line_ends)
                .collect();
            (identities, positions)
        });
        let mut limits = self.limits.clone();
        if let Some(storage_limits) = params.storage_limits {
            limits.capacity_bytes = storage_limits.capacity_bytes.get();
            limits.reserve_bytes = storage_limits.reserve_bytes.get();
        }
        let opener = self.opener.clone();
        let writer = blocking(move || {
            files.require_reference(&location, &creator, "workspace.modify")?;
            match mode {
                CaptureWriteMode::CreateNew => {
                    CaptureWriter::create_new_at(guard, sources, limits, opener, redaction_digest)
                        .map(|writer| (writer, None))
                }
                CaptureWriteMode::Append => CaptureWriter::append_at_positions(
                    guard,
                    sources,
                    limits,
                    opener,
                    Some(append_positions),
                    redaction_digest,
                ),
                CaptureWriteMode::Replace => CaptureWriter::replace_at(
                    guard,
                    sources,
                    limits,
                    expected.as_ref().ok_or_else(invalid)?,
                    opener,
                    redaction_digest,
                )
                .map(|writer| (writer, None)),
            }
        })
        .await;
        let (writer, resume) = match writer {
            Ok(w) => w,
            Err(e) => {
                close_readers(&subscriptions);
                return Err(e);
            }
        };
        if let (Some(redactor), Some((identities, positions))) = (&mut redactor, redaction_start) {
            redactor.bind_sources(identities, resume.unwrap_or(positions));
        }
        let initial = writer.summary();
        let files = self.runtime.files.clone();
        let location = params.target_ref.clone();
        let a = actor.clone();
        let storage_path = writer.storage_path().to_path_buf();
        let capture_id = initial.capture_id.clone();
        let capture_owner_id = owner.operation_id.clone();
        let capture_ref = match blocking(move || {
            files.begin_capture(
                &location,
                &storage_path,
                &capture_id,
                &a,
                mode == CaptureWriteMode::Append,
                Some(capture_owner_id),
            )
        })
        .await
        {
            Ok(reference) => reference,
            Err(error) => {
                close_readers(&subscriptions);
                return Err(error);
            }
        };
        let (summary_tx, summary_rx) = watch::channel(initial);
        let (done_tx, done_rx) = watch::channel(None);
        let (stop_tx, stop_rx) = watch::channel(false);
        let reason = Arc::new(Mutex::new(None::<HostError>));
        let (sender, receiver) = mpsc::sync_channel::<CapturedBatch>(1024);
        let stored = self.runtime.store.clone();
        let operation_id = owner.operation_id.clone();
        let evidence = ActionResult::Reference(ResultReference {
            result_ref: capture_ref.clone(),
        });
        // Clients can query or stop as soon as the owner receipt is visible.
        // Install the live summary first, without holding the registry lock across storage I/O.
        self.active.lock().map_err(|_| busy())?.insert(
            capture_ref.id.clone(),
            ActiveCapture {
                location_id: params.target_ref.id.clone(),
                stop: stop_tx.clone(),
                summary: summary_rx,
                done: done_rx.clone(),
            },
        );
        start.pending = Some(capture_ref.id.clone());
        #[cfg(test)]
        let after_start_evidence = self.after_start_evidence.clone();
        if let Err(error) = blocking(move || {
            stored.record_result_evidence(&operation_id, &evidence)?;
            #[cfg(test)]
            after_start_evidence.arrive();
            Ok(())
        })
        .await
        {
            close_readers(&subscriptions);
            // Keep the original storage error. An unsealed prefix requires recovery to a new path.
            if let Ok(failed) = blocking(move || Ok(writer.fail())).await {
                summary_tx.send_replace(failed);
            }
            done_tx.send_replace(Some(Err(error.clone())));
            return Err(error);
        }
        start.pending = None;
        for (source_index, reader) in subscriptions.into_iter().enumerate() {
            let runtime = self.runtime.clone();
            let actor = actor.clone();
            let reference = capture_ref.clone();
            let send = sender.clone();
            let stop = stop_tx.clone();
            let stopped = stop_rx.clone();
            let reason = reason.clone();
            let budget = budget.clone();
            tokio::spawn(async move {
                if let Err(error) = pump(
                    runtime,
                    actor,
                    reference,
                    (source_index, reader.clone()),
                    send.clone(),
                    stopped,
                    budget,
                )
                .await
                {
                    if let Ok(mut slot) = reason.lock() {
                        slot.get_or_insert(error);
                    }
                    stop.send_replace(true);
                }
                reader.close();
                drop(send);
            });
        }
        drop(sender);
        let clock = self.runtime.clock.clone();
        let stopped = stop_tx.clone();
        let worker_reason = reason.clone();
        let final_path = writer.publication_path().to_path_buf();
        let files = self.runtime.files.clone();
        let publication_ref = capture_ref.clone();
        let publication_actor = actor.clone();
        let progress_store = self.runtime.store.clone();
        let progress_owner = owner.operation_id.clone();
        tokio::task::spawn_blocking(move || {
            let outcome = {
                let mut writer = writer;
                writer.track_checkpoints(summary_tx.clone(), clock.clone());
                let mut failure = None;
                let mut last_synced = U64::from(0);
                let mut save_progress = |synced: U64| -> HostResult<()> {
                    if synced > last_synced {
                        progress_store.record_progress(
                            &progress_owner,
                            &Progress {
                                completed: synced,
                                unit: "records".into(),
                                total: None,
                            },
                        )?;
                        last_synced = synced;
                    }
                    Ok(())
                };
                let mut publish_summary = |summary: CaptureSummary| -> HostResult<()> {
                    save_progress(summary.watermarks.synced)?;
                    summary_tx.send_replace(summary);
                    Ok(())
                };
                loop {
                    let batch = match receiver.recv_timeout(std::time::Duration::from_millis(100)) {
                        Ok(batch) => batch,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                        Err(mpsc::RecvTimeoutError::Timeout) => {
                            if let Err(error) = writer.flush_due(clock.mono_ns()) {
                                failure = Some(error);
                                stopped.send_replace(true);
                                break;
                            }
                            if let Err(error) = publish_summary(writer.summary()) {
                                failure = Some(error);
                                stopped.send_replace(true);
                                break;
                            }
                            continue;
                        }
                    };
                    for item in batch.items {
                        let entry = match item {
                            StreamItem::Source { event } => CaptureEntry::Event(event),
                            StreamItem::ReaderGap { gap } => CaptureEntry::ReaderGap(Box::new(gap)),
                        };
                        let mut persist = |output| {
                            writer.push_observed(
                                output,
                                clock.mono_ns(),
                                Some(batch.observed_ns),
                            )?;
                            publish_summary(writer.summary())
                        };
                        let result = match &mut redactor {
                            Some(redactor) => redactor.push(entry, batch.observed_ns, persist),
                            None => persist(entry),
                        };
                        if let Err(error) = result {
                            failure = Some(error);
                            stopped.send_replace(true);
                            break;
                        }
                    }
                    if failure.is_none()
                        && let Some(redactor) = &mut redactor
                        && let Err(error) =
                            redactor.processed(batch.source_index, batch.source_position)
                    {
                        failure = Some(error);
                        stopped.send_replace(true);
                    }
                    if failure.is_some() {
                        break;
                    }
                }
                if failure.is_none() {
                    failure = worker_reason.lock().ok().and_then(|v| v.clone());
                }
                let mut redaction_resume = None;
                if failure.is_none()
                    && let Some(redactor) = &mut redactor
                {
                    match redactor.finish(|output, observed_ns| {
                        writer.push_observed(output, clock.mono_ns(), Some(observed_ns))?;
                        publish_summary(writer.summary())
                    }) {
                        Ok(positions) => redaction_resume = Some(positions),
                        Err(error) => failure = Some(error),
                    }
                }
                // A failed disk stops producers; discard their queued suffix and await
                // reader closure before releasing the reserved upstream budget.
                if failure.is_some() {
                    for batch in receiver {
                        drop(batch);
                    }
                }
                let result = match failure {
                    Some(error) => Err(error),
                    None => writer
                        .finish_in_place(redaction_resume)
                        .and_then(|summary| {
                            save_progress(summary.watermarks.synced)?;
                            let fingerprint = summary
                                .source_fingerprint
                                .as_ref()
                                .ok_or_else(format::corrupt)?;
                            files.publish_capture(
                                &publication_ref,
                                &final_path,
                                fingerprint,
                                &publication_actor,
                            )?;
                            Ok(summary)
                        }),
                };
                if let Ok(summary) = &result {
                    summary_tx.send_replace(summary.clone());
                } else {
                    let failed = writer.fail();
                    // 分卷或故障清理时仍可能提交完整前缀。更新任务进度，保留最初的错误。
                    let _ = save_progress(failed.watermarks.synced);
                    summary_tx.send_replace(failed);
                }
                result
            };
            drop(reader_local);
            drop(reader_global);
            done_tx.send_replace(Some(outcome));
            stopped.send_replace(true);
        });
        let runtime = self.runtime.clone();
        let actor = actor.clone();
        let owner_id = owner.operation_id.clone();
        let stop = stop_tx;
        let mut done = done_rx;
        tokio::spawn(async move {
            loop {
                tokio::select! {_ = done.changed()=>break,_ = tokio::time::sleep(std::time::Duration::from_millis(20))=>{let store=runtime.store.clone();let a=actor.clone();let id=owner_id.clone();match blocking(move||store.get(&a,&id)).await{Ok(op) if op.state==OperationState::CancelRequested=>{stop.send_replace(true);break},Err(_)=>{stop.send_replace(true);break},_=>{}}}}
            }
        });
        Ok(capture_ref)
    }
    pub async fn status(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<CaptureSummary> {
        let files = self.runtime.files.clone();
        let r = reference.clone();
        let a = actor.clone();
        blocking(move || files.require_reference(&r, &a, "metadata.read")).await?;
        if let Some(active) = self.active.lock().map_err(|_| busy())?.get(&reference.id) {
            return Ok(active.summary.borrow().clone());
        }
        let files = self.runtime.files.clone();
        let r = reference.clone();
        let a = actor.clone();
        let guard = blocking(move || files.resolve_metadata(&r, &a)).await?;
        blocking(move || {
            let mut summary = verify::verify_directory(guard.checked_path())?.summary;
            summary.state = inactive_state(summary.state);
            Ok(summary)
        })
        .await
    }
    pub async fn stop(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<CaptureSummary> {
        let files = self.runtime.files.clone();
        let r = reference.clone();
        let a = actor.clone();
        blocking(move || files.require_reference(&r, &a, "workspace.modify")).await?;
        let mut done = {
            let active = self.active.lock().map_err(|_| busy())?;
            let active = active
                .get(&reference.id)
                .ok_or_else(|| HostError::new("NOT_FOUND", "Active capture was not found"))?;
            active.stop.send_replace(true);
            active.done.clone()
        };
        wait_done(&mut done).await
    }
    /// start 的独立 operation 持续到此等待完成；GUI 断开不触发 stop。
    pub async fn wait(&self, reference: &ObjectRef) -> HostResult<CaptureSummary> {
        let mut done = self
            .active
            .lock()
            .map_err(|_| busy())?
            .get(&reference.id)
            .ok_or_else(|| HostError::new("NOT_FOUND", "Capture was not found"))?
            .done
            .clone();
        wait_done(&mut done).await
    }
    pub async fn owner_operation(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<Option<Id>> {
        let files = self.runtime.files.clone();
        let reference = reference.clone();
        let actor = actor.clone();
        blocking(move || files.capture_owner(&reference, &actor)).await
    }
    pub async fn final_reference(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        self.owner_operation(reference, actor).await?;
        let done = self
            .active
            .lock()
            .map_err(|_| busy())?
            .get(&reference.id)
            .map(|active| active.done.clone());
        if let Some(mut done) = done {
            wait_done(&mut done).await?;
        }
        let files = self.runtime.files.clone();
        let reference = reference.clone();
        let actor = actor.clone();
        blocking(move || {
            let result = files.metadata(&reference, &actor)?.file_ref;
            if result.revision.is_none() {
                return Err(HostError::new(
                    "CAPTURE_INCOMPLETE",
                    "Capture has not published a fixed revision",
                ));
            }
            Ok(result)
        })
        .await
    }
    pub async fn verify(
        &self,
        reference: &ObjectRef,
        actor: &AuthenticatedActor,
    ) -> HostResult<VerificationReport> {
        let files = self.runtime.files.clone();
        let r = reference.clone();
        let a = actor.clone();
        let scan = blocking(move || {
            let guard = files.resolve(&r, &a, false)?;
            verify::verify_directory(guard.checked_path())
        })
        .await?;
        let report = scan.report.clone();
        let mut cache = self.verifications.lock().map_err(|_| busy())?;
        while cache.len() >= 16 {
            cache.pop_front();
        }
        cache.push_back(VerificationLease {
            reference: reference.clone(),
            report: report.clone(),
            actor_id: actor.id().clone(),
            _scan: scan,
        });
        Ok(report)
    }
    /// 一次性验证并读取末段；不登记 verification lease，也不创建回放会话。
    pub async fn tail(
        &self,
        params: CaptureTailParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<CaptureTailResult> {
        self.tail_observed(params, actor, |_| {}).await
    }
    // 与已有导出/恢复 seam 相同：仅供可信 Host 观察，wire 参数不能控制。
    async fn tail_observed(
        &self,
        params: CaptureTailParams,
        actor: &AuthenticatedActor,
        mut observe: impl FnMut(TailPhase) + Send + 'static,
    ) -> HostResult<CaptureTailResult> {
        if !(1..=100).contains(&params.max_records.get())
            || !(1..=262144).contains(&params.max_bytes.get())
        {
            return Err(invalid());
        }
        let permit = self
            .tail_budget
            .clone()
            .try_acquire_owned()
            .map_err(|_| busy())?;
        let service = self.clone();
        let actor = actor.clone();
        blocking(move || {
            // 等待者被取消后，实际扫描仍持有名额，完成或出错才释放。
            let _permit = permit;
            let files = &service.runtime.files;
            let reference = files.current_reference(&params.capture_ref, &actor)?;
            {
                let active = service.active.lock().map_err(|_| busy())?;
                if active
                    .get(&reference.id)
                    .is_some_and(|capture| capture.done.borrow().is_none())
                {
                    return Err(HostError::new(
                        "CAPTURE_ACTIVE",
                        "Capture is still recording",
                    ));
                }
            }
            let guard = files.resolve(&reference, &actor, false)?;
            let mut scan = verify::verify_directory(guard.checked_path())?;
            observe(TailPhase::BindFiles);
            scan.bind_files(guard.checked_path())
                .map_err(|_| format::changed())?;
            let prefix = scan.report.verified_prefix.get();
            let mut result = CaptureTailResult {
                mode: scan.summary.mode,
                capture_ref: reference.clone(),
                source_fingerprint: scan.report.source_fingerprint.clone(),
                state: inactive_state(scan.summary.state),
                verified_prefix: scan.report.verified_prefix,
                container_complete: scan.report.container_complete,
                source_continuous: scan.report.source_continuous,
                first_record: prefix.checked_add(1).ok_or_else(tail_limit)?.into(),
                records: vec![],
            };
            let max_bytes = params.max_bytes.get() as usize;
            encoded_length(&result, max_bytes).map_err(|_| tail_limit())?;
            let start = prefix.saturating_sub(params.max_records.get());
            let mut records = Vec::with_capacity((prefix - start) as usize);
            let mut used = 0usize;
            for position in (start..prefix).rev() {
                observe(TailPhase::ReadRecord);
                let (record, json) = scan
                    .read_verified_record_bytes(position as usize)
                    .map_err(|_| format::changed())?;
                let previous_first = result.first_record;
                result.first_record = record.record_ordinal;
                // 每次只量空数组外层和新增记录。首条序号的位数可能变化，已有每条记录各需一个逗号。
                let overhead = encoded_length(&result, max_bytes).map_err(|_| tail_limit())?;
                let remaining = max_bytes.saturating_sub(overhead + used + records.len());
                let device_id = format::SourceIdentity::entry(&record.entry)
                    .device_id(&scan.manifest.streams)
                    .cloned();
                let Some((record, size)) =
                    replay::fit_record(record, device_id, remaining, |ordinal, budget| {
                        files.publish_record(&reference, &actor, ordinal, &json, budget)
                    })?
                else {
                    if records.is_empty() {
                        return Err(tail_limit());
                    }
                    result.first_record = previous_first;
                    break;
                };
                used += size;
                records.push(record);
            }
            records.reverse();
            result.records = records;
            // 重新解析原引用，核对路径身份、固定修订和本次完整指纹后才交付正文。
            observe(TailPhase::ReturnResult);
            let current = files.current_reference(&params.capture_ref, &actor)?;
            if current != reference {
                return Err(format::changed());
            }
            let final_guard = files.resolve(&current, &actor, false)?;
            if final_guard.directory_identity()? != guard.directory_identity()?
                || format::fingerprint(final_guard.checked_path()).map_err(|_| format::changed())?
                    != result.source_fingerprint
            {
                return Err(format::changed());
            }
            Ok(result)
        })
        .await
    }
    pub fn recovery_authorization_target(
        &self,
        params: &RecoverPrefixParams,
        actor: &AuthenticatedActor,
        permission: &str,
    ) -> HostResult<Target> {
        if !matches!(permission, "metadata.read" | "content.read") {
            return Err(invalid());
        }
        let source = self.recovery_source(params, actor)?;
        self.runtime
            .files
            .authorization_target(&source, actor, permission)
    }
    fn recovery_source(
        &self,
        params: &RecoverPrefixParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        let cache = self.verifications.lock().map_err(|_| busy())?;
        let lease = cache
            .iter()
            .find(|lease| lease.report.verification_id == params.verification_id)
            .ok_or_else(|| HostError::new("NOT_FOUND", "Verification lease was not found"))?;
        if lease.actor_id != *actor.id()
            || lease.report.source_fingerprint != params.source_fingerprint
        {
            return Err(format::changed());
        }
        Ok(lease.reference.clone())
    }
    pub(crate) fn check_recovery_destination(
        &self,
        params: &RecoverPrefixParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<()> {
        let source = self.recovery_source(params, actor)?;
        let files = &self.runtime.files;
        let source = files.resolve_recovery_source_path(&source, actor)?;
        let destination = files.resolve(&params.target_ref, actor, true)?;
        recovery::check_destination(&source, &destination)
    }
    pub async fn recover_prefix(
        &self,
        params: RecoverPrefixParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        self.recover_prefix_before_commit(params, actor, || {})
            .await
    }
    async fn recover_prefix_before_commit(
        &self,
        params: RecoverPrefixParams,
        actor: &AuthenticatedActor,
        before_commit: impl FnOnce() + Send + 'static,
    ) -> HostResult<ObjectRef> {
        let (source, report, source_scan) = {
            let mut cache = self.verifications.lock().map_err(|_| busy())?;
            let position = cache
                .iter()
                .position(|lease| lease.report.verification_id == params.verification_id)
                .ok_or_else(|| HostError::new("NOT_FOUND", "Verification lease was not found"))?;
            let lease = &cache[position];
            if lease.actor_id != *actor.id()
                || lease.report.source_fingerprint != params.source_fingerprint
            {
                return Err(format::changed());
            }
            let lease = cache.remove(position).expect("existing verification lease");
            (lease.reference, lease.report, lease._scan)
        };
        let files = self.runtime.files.clone();
        let auth = self.runtime.auth.clone();
        let a = actor.clone();
        let target = params.target_ref.clone();
        let recovered = blocking(move || {
            let _source_scan = source_scan;
            let source_path = files.resolve(&source, &a, false)?;
            let destination = files.resolve(&target, &a, true)?;
            let source_authority = files.authorization_target(&source, &a, "content.read")?;
            let target_authority = files.authorization_target(&target, &a, "workspace.modify")?;
            let grants = auth.snapshot(&a)?.capture_bound_grants(&[
                ("content.read", &source_authority),
                ("workspace.modify", &target_authority),
            ])?;
            let summary = recovery::recover_at(
                &source_path,
                &destination,
                &report,
                |temporary, destination| {
                    before_commit();
                    auth.commit_grant_stamp(&grants, || {
                        files.require_reference(&source, &a, "content.read")?;
                        files.require_reference(&target, &a, "workspace.modify")?;
                        temporary.rename_to(destination, false)
                    })
                },
            )?;
            let reference = files.begin_capture(
                &target,
                destination.checked_path(),
                &summary.capture_id,
                &a,
                false,
                None,
            )?;
            files.publish_capture(
                &reference,
                destination.checked_path(),
                summary
                    .source_fingerprint
                    .as_ref()
                    .ok_or_else(format::corrupt)?,
                &a,
            )
        })
        .await?;

        Ok(recovered)
    }
    pub async fn export_text(
        &self,
        params: TextExportParams,
        actor: &AuthenticatedActor,
    ) -> HostResult<ObjectRef> {
        self.export_text_before_commit(params, actor, || {}).await
    }

    async fn export_text_before_commit(
        &self,
        params: TextExportParams,
        actor: &AuthenticatedActor,
        before_commit: impl FnOnce() + Send + 'static,
    ) -> HostResult<ObjectRef> {
        let format = params.format.unwrap_or_default();
        if format != TextExportFormat::Text && params.text_options.is_some() {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Text log options require the text export format",
            ));
        }
        let files = self.runtime.files.clone();
        let auth = self.runtime.auth.clone();
        let a = actor.clone();
        let target = params.target_ref.clone();
        blocking(move || {
            let source = files.resolve(&params.capture_ref, &a, false)?;
            let destination = files.resolve(&target, &a, true)?;
            let source_authority =
                files.authorization_target(&params.capture_ref, &a, "content.read")?;
            let target_authority = files.authorization_target(&target, &a, "workspace.modify")?;
            let grants = auth.snapshot(&a)?.capture_bound_grants(&[
                ("content.read", &source_authority),
                ("workspace.modify", &target_authority),
            ])?;
            text_export::export_at(
                source.checked_path(),
                &destination,
                format,
                params.text_options.unwrap_or_default(),
                |temporary, destination| {
                    let publish =
                        files.prepare_file_publication(&target, temporary, destination, &a)?;
                    before_commit();
                    auth.commit_grant_stamp(&grants, || {
                        files.require_reference(&params.capture_ref, &a, "content.read")?;
                        files.require_reference(&target, &a, "workspace.modify")?;
                        publish()
                    })
                },
            )
        })
        .await
    }
    pub async fn shutdown(&self) -> HostResult<()> {
        self.verifications.lock().map_err(|_| busy())?.clear();
        let pending: Vec<_> = self
            .active
            .lock()
            .map_err(|_| busy())?
            .values()
            .map(|a| {
                a.stop.send_replace(true);
                a.done.clone()
            })
            .collect();
        for mut done in pending {
            // done 只在 writer 与 readers 释放后发布；其中的 Err 是已持久化的业务结果。
            while done.borrow().is_none() {
                done.changed().await.map_err(|_| busy())?;
            }
        }
        Ok(())
    }
}
async fn pump(
    runtime: Arc<CaptureRuntime>,
    actor: AuthenticatedActor,
    reference: ObjectRef,
    source: (usize, RawSubscription),
    sender: mpsc::SyncSender<CapturedBatch>,
    mut stopped: watch::Receiver<bool>,
    budget: PumpBudget,
) -> HostResult<()> {
    let (source_index, reader) = source;
    loop {
        if *stopped.borrow() {
            return reader.stop_capture();
        }
        let batch = tokio::select! {
            biased;
            _ = stopped.changed() => return reader.stop_capture(),
            batch = reader.next() => batch?,
        };
        let Some(batch) = batch else { return Ok(()) };
        let rx_bytes = batch
            .batch()
            .items
            .iter()
            .map(|item| {
                if let StreamItem::Source { event } = item
                    && let RawPayload::Rx(rx) = &event.payload
                {
                    return rx.bytes_base64.as_str().len();
                }
                0
            })
            .sum();
        let permits = queue_charge(batch.encoded_batch_len(), rx_bytes, budget.writer_scratch)?;
        let (local, global) = budget.reserve(permits)?;
        let files = runtime.files.clone();
        let subscription = reader.clone();
        let r = reference.clone();
        let a = actor.clone();
        let sender = sender.clone();

        let source_position = batch.batch().cursor.position;
        #[cfg(test)]
        let before_queue = batch
            .batch()
            .items
            .iter()
            .any(|item| {
                matches!(item, StreamItem::Source { event } if matches!(event.payload, RawPayload::Rx(_)))
            })
            .then(|| budget.before_queue.clone());
        let clock = runtime.clock.clone();
        blocking(move || {
            files.resolve(&r, &a, true)?;
            #[cfg(test)]
            if let Some(before_queue) = before_queue {
                before_queue.arrive();
            }
            subscription.admit_capture(batch, |items| {
                sender
                    .try_send(CapturedBatch {
                        items,
                        source_index,
                        source_position,
                        observed_ns: clock.mono_ns(),
                        _capture: local,
                        _host: global,
                    })
                    .map_err(|error| match error {
                        mpsc::TrySendError::Full(_) => {
                            queue_error("channel_full", "Capture writer queue is full", None)
                        }
                        mpsc::TrySendError::Disconnected(_) => {
                            queue_error("channel_closed", "Capture writer queue closed", None)
                        }
                    })
            })
        })
        .await?;
    }
}
fn inactive_state(state: CaptureState) -> CaptureState {
    match state {
        CaptureState::Recording | CaptureState::Finalizing => CaptureState::Incomplete,
        settled => settled,
    }
}

fn close_readers(readers: &[RawSubscription]) {
    for reader in readers {
        reader.close();
    }
}
// RX 的 Base64 缓冲区直接移交，排队期间仍按两倍正文计费。
// 写入中的一批加回共用预留后至少覆盖原四倍预算。其余字段和脱敏录制沿用原计费。
fn queue_charge(encoded: usize, rx_bytes: usize, scratch: usize) -> HostResult<u32> {
    if rx_bytes > encoded {
        return Err(invalid());
    }
    let total = encoded
        .checked_mul(4)
        .and_then(|n| n.checked_add(8192))
        .ok_or_else(invalid)?;
    u32::try_from(total - (rx_bytes * 2).min(scratch)).map_err(|_| invalid())
}

impl PumpBudget {
    fn reserve(&self, bytes: u32) -> HostResult<(RawMemoryLease, RawMemoryLease)> {
        let acquire = |budget: &Arc<Budget>, reason| {
            budget.take(bytes as usize).map_err(|_| {
                // 拒绝后采样，写线程可能已归还额度。
                queue_error(
                    reason,
                    "Capture writer byte budget exhausted",
                    Some((bytes, budget.available())),
                )
            })
        };
        let local = acquire(&self.capture, "capture_budget")?;
        let global = acquire(&self.host, "host_budget")?;
        Ok((local, global))
    }
}

fn queue_error(reason: &str, message: &str, bytes: Option<(u32, usize)>) -> HostError {
    let mut error = HostError::new("CAPTURE_IO_FAILED", message);
    let mut details = JsonObject::from([("queueReason".into(), JsonValue::String(reason.into()))]);
    if let Some((requested, available)) = bytes {
        details.insert(
            "requestedBytes".into(),
            JsonValue::String(requested.to_string()),
        );
        details.insert(
            "availableBytes".into(),
            JsonValue::String(available.to_string()),
        );
    }
    error.details = Some(Box::new(details));
    error
}
async fn wait_done(
    done: &mut watch::Receiver<Option<HostResult<CaptureSummary>>>,
) -> HostResult<CaptureSummary> {
    loop {
        if let Some(result) = done.borrow().clone() {
            return result;
        }
        done.changed().await.map_err(|_| busy())?;
    }
}
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> HostResult<T> + Send + 'static,
) -> HostResult<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| busy())?
}
fn invalid() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid capture request")
}
fn busy() -> HostError {
    HostError::new("HOST_BUSY", "Capture state is unavailable")
}

fn tail_limit() -> HostError {
    HostError::new(
        "LIMIT_EXCEEDED",
        "Capture tail does not fit the encoded response budget",
    )
}

#[test]
fn raw_writer_scratch_covers_one_active_batch_without_charging_every_queued_body() {
    for bytes in [0, 16000, 32000, 43696, 262144] {
        let encoded = bytes + 800;
        let full = 4 * encoded + 8192;
        let queued = queue_charge(encoded, bytes, RAW_WRITER_SCRATCH).unwrap() as usize;
        assert_eq!(queue_charge(encoded, bytes, 0).unwrap() as usize, full);
        assert_eq!(
            queue_charge(encoded, 0, RAW_WRITER_SCRATCH).unwrap() as usize,
            full
        );
        assert!(queued + RAW_WRITER_SCRATCH >= full);
        assert!(queued >= full - 2 * bytes);
    }
    // 复验首个同步检查点阻塞时的积压规模。持续堵塞仍必须触发原上限。
    let base = CAPTURE_READERS_BYTES + CAPTURE_QUEUE_METADATA + RAW_WRITER_SCRATCH;
    let charge = queue_charge(16800, 16000, RAW_WRITER_SCRATCH).unwrap() as usize;
    assert!(base + 228 * charge <= CAPTURE_QUEUE_BYTES);
    assert!(base + 400 * charge > CAPTURE_QUEUE_BYTES);
    assert!(queue_charge(1, 2, RAW_WRITER_SCRATCH).is_err());
    assert!(queue_charge(usize::MAX, 0, RAW_WRITER_SCRATCH).is_err());
}

#[test]
fn capture_queue_identifies_the_exhausted_budget_and_releases_local_permits() {
    let budget = PumpBudget {
        writer_scratch: 0,
        capture: Budget::new(8),
        host: Budget::new(4),
        before_queue: Default::default(),
    };
    for (request, reason, available) in [(9, "capture_budget", "8"), (6, "host_budget", "4")] {
        let error = budget.reserve(request).unwrap_err();
        assert_eq!(error.code, "CAPTURE_IO_FAILED");
        assert_eq!(
            serde_json::to_value(error.details).unwrap(),
            serde_json::json!({
                "queueReason":reason,"requestedBytes":request.to_string(),"availableBytes":available
            })
        );
        assert_eq!(budget.capture.available(), 8);
        assert_eq!(budget.host.usage(), (0, 0));
    }
    let first = budget.reserve(3).unwrap();
    let second = budget.reserve(1).unwrap();
    assert_eq!(budget.host.usage(), (4, 4));
    drop(first);
    assert_eq!(budget.host.usage(), (1, 4));
    drop(second);
    assert_eq!(budget.host.usage(), (0, 4));
}

#[cfg(test)]
mod tail_tests {
    use super::*;
    use crate::{
        state::{ProjectionLimits, ProjectionStore},
        stream::StreamLimits,
    };
    use serde_json::json;
    use std::sync::atomic::Ordering;
    struct Fixture {
        _dir: tempfile::TempDir,
        path: std::path::PathBuf,
        service: CaptureService,
        actor: AuthenticatedActor,
        operator: AuthenticatedActor,
        reference: ObjectRef,
    }
    impl Fixture {
        fn new() -> Self {
            let dir = tempfile::tempdir().unwrap();
            let store = Store::open(dir.path()).unwrap();
            let identity = store.begin_instance().unwrap();
            let secret = ContextToken::try_from("tail-test").unwrap();
            let auth = AuthService::new(store.clone(), secret.clone());
            let operator = auth
                .authenticate_user_control(&Id::try_from("user").unwrap(), &secret)
                .unwrap();
            let actor = auth
                .authenticate(&Id::try_from("user").unwrap(), None)
                .unwrap()
                .actor;
            auth.authorize(
                &operator,
                AuthorizeParams {
                    client_id: actor.client_id().clone(),
                    permissions: vec!["content.read".into(), "workspace.modify".into()],
                    targets: vec![Target {
                        host_id: identity.host_id.clone(),
                        kind: ResourceKind::try_from("host").unwrap(),
                        id: identity.host_id.clone(),
                        session_id: None,
                        session_epoch: None,
                    }],
                    expires_at: None,
                },
            )
            .unwrap();
            let files = FileService::new(store.clone(), auth.clone(), identity.clone());
            let path = dir.path().canonicalize().unwrap().join("abandoned");
            let location = files
                .register(
                    RegisterFileParams {
                        path: path.to_str().unwrap().into(),
                        purpose: FilePurpose::CaptureTarget,
                    },
                    &operator,
                )
                .unwrap();
            let source = serde_json::from_value(json!({"hostId":"original","instanceEpoch":"7","sessionId":"source","sessionEpoch":"9","configurationDigest":"0000000000000000000000000000000000000000000000000000000000000000","configuration":SerialConfiguration::default(),"timePrecision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}})).unwrap();
            let mut writer =
                CaptureWriter::create(&path, vec![source], CaptureLimits::default()).unwrap();
            let event = serde_json::from_value(json!({"hostId":"original","instanceEpoch":"7","sessionId":"source","sessionEpoch":"9","eventSeq":"1","configurationRevision":"1","time":{"clockId":"c","sourceMonoNs":"1","receivedWallTime":"2026-11-07T00:00:00Z","precision":{"source":"host_read","resolutionNs":"1","syncMethod":"none"}},"kind":"lifecycle","payload":{"note":"original"}})).unwrap();
            writer
                .push(CaptureEntry::Event(Box::new(event)), 0)
                .unwrap();
            let summary = writer.finish().unwrap();
            // 模拟写入结束后发布前退出：当前 0.1 capture 引用仍合法且没有 revision。
            let reference = files
                .begin_capture(&location, &path, &summary.capture_id, &actor, false, None)
                .unwrap();
            let clock: Arc<dyn Clock> = Arc::new(crate::test_support::ManualClock(0.into()));
            let streams = StreamHub::new(identity.clone(), auth.clone(), StreamLimits::default());
            let projections =
                ProjectionStore::new(identity.clone(), auth.clone(), ProjectionLimits::default());
            let devices = DeviceService::new(
                store.clone(),
                auth.clone(),
                identity.clone(),
                streams.clone(),
                clock.clone(),
                DeviceService::virtual_opener(),
                projections,
            );
            let service = CaptureService::new(CaptureRuntime {
                store,
                auth,
                identity,
                files,
                streams,
                devices,
                clock,
            });
            Self {
                _dir: dir,
                path,
                service,
                actor,
                operator,
                reference,
            }
        }
        fn params(&self) -> CaptureTailParams {
            CaptureTailParams {
                capture_ref: self.reference.clone(),
                max_records: 100.into(),
                max_bytes: 262144.into(),
            }
        }
        fn no_retained_resources(&self) {
            assert!(self.service.verifications.lock().unwrap().is_empty());
            assert!(self.service.active.lock().unwrap().is_empty());
            assert!(self.service.starts.lock().unwrap().is_empty());
            assert_eq!(self.service.tail_budget.available_permits(), 1);
            assert_eq!(
                self.service
                    .runtime
                    .store
                    .operation_metadata()
                    .unwrap()
                    .get("items"),
                Some(&JsonValue::Array(vec![]))
            );
        }
    }
    #[tokio::test]
    async fn capture_recovery_revocation_at_publish_keeps_original_and_target_intact() {
        for permission in ["content.read", "workspace.modify"] {
            let f = Fixture::new();
            let root = f.path.parent().unwrap();
            let destination = root.join("recovered");
            let files = &f.service.runtime.files;
            let target = files
                .register(
                    RegisterFileParams {
                        path: destination.to_str().unwrap().into(),
                        purpose: FilePurpose::CaptureTarget,
                    },
                    &f.operator,
                )
                .unwrap();
            let report = f.service.verify(&f.reference, &f.actor).await.unwrap();
            let scope = files
                .authorization_target(
                    if permission == "content.read" {
                        &f.reference
                    } else {
                        &target
                    },
                    &f.actor,
                    permission,
                )
                .unwrap();
            let auth = f.service.runtime.auth.clone();
            let actor_id = f.actor.id().clone();
            let operator = f.operator.clone();
            let error = f
                .service
                .recover_prefix_before_commit(
                    RecoverPrefixParams {
                        verification_id: report.verification_id,
                        source_fingerprint: report.source_fingerprint.clone(),
                        target_ref: target,
                    },
                    &f.actor,
                    move || {
                        auth.revoke(
                            &operator,
                            RevokeParams {
                                actor_id,
                                permissions: vec![permission.into()],
                                targets: vec![scope],
                            },
                        )
                        .unwrap();
                    },
                )
                .await
                .unwrap_err();
            assert_eq!(error.code, "PERMISSION_DENIED");
            assert!(!destination.exists());
            assert_eq!(
                format::fingerprint(&f.path).unwrap(),
                report.source_fingerprint
            );
            assert!(f.service.verifications.lock().unwrap().is_empty());
        }
    }
    #[tokio::test]
    async fn capture_text_export_revocation_before_publish_keeps_source_and_removes_output() {
        for (format, permission) in [
            (TextExportFormat::Csv, "content.read"),
            (TextExportFormat::Jsonl, "workspace.modify"),
        ] {
            let f = Fixture::new();
            let root = f.path.parent().unwrap();
            let destination = root.join("export.txt");
            let files = &f.service.runtime.files;
            let target = files
                .register(
                    RegisterFileParams {
                        path: destination.to_str().unwrap().into(),
                        purpose: FilePurpose::CaptureTarget,
                    },
                    &f.operator,
                )
                .unwrap();
            let affected = if permission == "content.read" {
                &f.reference
            } else {
                &target
            };
            let scope = files
                .authorization_target(affected, &f.actor, permission)
                .unwrap();
            let before = format::fingerprint(&f.path).unwrap();
            let auth = f.service.runtime.auth.clone();
            let actor_id = f.actor.id().clone();
            let operator = f.operator.clone();
            let revoked = Arc::new(std::sync::atomic::AtomicBool::new(false));
            let commit_witness = revoked.clone();
            let result = f
                .service
                .export_text_before_commit(
                    TextExportParams {
                        capture_ref: f.reference.clone(),
                        target_ref: target,
                        format: Some(format),
                        text_options: None,
                    },
                    &f.actor,
                    move || {
                        auth.revoke(
                            &operator,
                            RevokeParams {
                                actor_id,
                                permissions: vec![permission.into()],
                                targets: vec![scope],
                            },
                        )
                        .unwrap();
                        commit_witness.store(true, Ordering::SeqCst);
                    },
                )
                .await;
            assert!(revoked.load(Ordering::SeqCst));
            assert_eq!(result.unwrap_err().code, "PERMISSION_DENIED");
            assert!(!destination.exists());
            assert!(std::fs::read_dir(root).unwrap().all(|entry| {
                !entry
                    .unwrap()
                    .file_name()
                    .to_string_lossy()
                    .starts_with(".text-pending-")
            }));
            assert_eq!(format::fingerprint(&f.path).unwrap(), before);
        }
    }
    #[tokio::test]
    async fn capture_export_registration_failure_allows_retry_at_same_destination() {
        let f = Fixture::new();
        let root = f.path.parent().unwrap();
        let destination = root.join("export.csv");
        let target = f
            .service
            .runtime
            .files
            .register(
                RegisterFileParams {
                    path: destination.to_str().unwrap().into(),
                    purpose: FilePurpose::CaptureTarget,
                },
                &f.operator,
            )
            .unwrap();
        let database = rusqlite::Connection::open(root.join("host-v0/state.sqlite3")).unwrap();
        database
            .execute_batch(
                "CREATE TRIGGER reject_export BEFORE INSERT ON documents \
             BEGIN SELECT RAISE(ABORT, 'injected export registration failure'); END;",
            )
            .unwrap();
        let params = TextExportParams {
            capture_ref: f.reference.clone(),
            target_ref: target,
            format: Some(TextExportFormat::Csv),
            text_options: None,
        };
        let original = format::fingerprint(&f.path).unwrap();
        assert_eq!(
            f.service
                .export_text(params.clone(), &f.actor)
                .await
                .unwrap_err()
                .code,
            "STORAGE_UNAVAILABLE",
        );
        assert!(!destination.exists());
        database
            .execute_batch("DROP TRIGGER reject_export;")
            .unwrap();
        let published = f.service.export_text(params, &f.actor).await.unwrap();
        assert_eq!(published.revision, Some(1.into()));
        assert!(
            std::fs::read_to_string(destination)
                .unwrap()
                .contains("recordOrdinal,volume,")
        );
        assert_eq!(format::fingerprint(&f.path).unwrap(), original);
    }
    #[tokio::test]
    async fn abandoned_live_capture_tail_uses_local_snapshot_and_releases_all_handles() {
        let f = Fixture::new();
        let before = format::fingerprint(&f.path).unwrap();
        for _ in 0..18 {
            let result = f.service.tail(f.params(), &f.actor).await.unwrap();
            assert_eq!(result.capture_ref, f.reference);
            assert_eq!(result.verified_prefix.get(), 1);
            assert_eq!(result.source_fingerprint, before);
            f.no_retained_resources();
        }
        assert_eq!(format::fingerprint(&f.path).unwrap(), before);
        std::fs::rename(&f.path, f.path.with_file_name("archived")).unwrap();
    }
    #[tokio::test]
    async fn capture_tail_source_change_at_each_consumption_boundary_is_atomic() {
        for phase in [
            TailPhase::BindFiles,
            TailPhase::ReadRecord,
            TailPhase::ReturnResult,
        ] {
            let f = Fixture::new();
            let path = f.path.clone();
            let result = f
                .service
                .tail_observed(f.params(), &f.actor, move |current| {
                    if current == phase {
                        let volume = path.join(format::volume_name(1));
                        let mut bytes = std::fs::read(&volume).unwrap();
                        *bytes.last_mut().unwrap() ^= 1;
                        std::fs::write(volume, bytes).unwrap();
                    }
                })
                .await;
            assert_eq!(result.unwrap_err().code, "SOURCE_CHANGED");
            f.no_retained_resources();
            std::fs::rename(&f.path, f.path.with_file_name("archived")).unwrap();
        }
    }
    #[tokio::test]
    async fn capture_tail_cancelled_waiter_keeps_scan_admission_until_worker_exits() {
        let f = Fixture::new();
        let gate = Arc::new(crate::test_support::Gate::default());
        let seen = gate.clone();
        let service = f.service.clone();
        let actor = f.actor.clone();
        let params = f.params();
        let waiting = tokio::spawn(async move {
            service
                .tail_observed(params, &actor, move |phase| {
                    if phase == TailPhase::BindFiles {
                        seen.hold();
                    }
                })
                .await
        });
        gate.entered().await;
        waiting.abort();
        assert!(waiting.await.unwrap_err().is_cancelled());
        assert_eq!(
            f.service.tail(f.params(), &f.actor).await.unwrap_err().code,
            "HOST_BUSY"
        );
        gate.release();
        crate::test_support::until(|| f.service.tail_budget.available_permits() == 1).await;
        f.no_retained_resources();
        f.service.tail(f.params(), &f.actor).await.unwrap();
    }

    #[tokio::test]
    async fn capture_tail_revoked_during_scan_returns_no_content() {
        let f = Fixture::new();
        let auth = f.service.runtime.auth.clone();
        let operator = auth
            .authenticate_user_control(
                &Id::try_from("user").unwrap(),
                &ContextToken::try_from("tail-test").unwrap(),
            )
            .unwrap();
        let actor_id = f.actor.id().clone();
        let identity = f.service.runtime.identity.clone();
        let result = f
            .service
            .tail_observed(f.params(), &f.actor, move |phase| {
                if phase == TailPhase::ReadRecord {
                    auth.revoke(
                        &operator,
                        RevokeParams {
                            actor_id: actor_id.clone(),
                            permissions: vec!["content.read".into()],
                            targets: vec![Target {
                                host_id: identity.host_id.clone(),
                                kind: ResourceKind::try_from("host").unwrap(),
                                id: identity.host_id.clone(),
                                session_id: None,
                                session_epoch: None,
                            }],
                        },
                    )
                    .unwrap();
                }
            })
            .await;
        assert_eq!(result.unwrap_err().code, "PERMISSION_DENIED");
        f.no_retained_resources();
    }
}
