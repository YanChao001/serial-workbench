//! 原始源序号与独立 reader 的唯一拥有者；wire 编码只发生消费边界。
use crate::auth::{AuthService, AuthenticatedActor, GrantStamp, HostIdentity};
use serial_workbench_core::*;
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

mod credit;
mod provenance;
mod reader;
mod ring;
pub use reader::{PreparedRawBatch, RawSubscription};
pub(crate) use ring::{Budget, Lease as RawMemoryLease, validate_settlement, validate_tx_receipt};
use ring::{SourceEvent, SourceInner, SourceState};

#[derive(Clone)]
pub struct StreamHub {
    inner: Arc<HubInner>,
}
struct HubInner {
    identity: HostIdentity,
    auth: AuthService,
    limits: StreamLimits,
    sources: Mutex<HashMap<Id, Arc<SourceInner>>>,
    source_budget: Arc<Budget>,
    reader_budget: Arc<Budget>,
    readers: Mutex<HashMap<Id, std::sync::Weak<reader::ReaderInner>>>,
    reader_permits: Arc<Semaphore>,
}
#[derive(Clone)]
pub struct StreamSource(Arc<SourceInner>);
/// 显式读取精确会话代次的事件及其已观测终态。
pub struct SessionEventReader {
    hub: StreamHub,
    source: Arc<SourceInner>,
    actor: AuthenticatedActor,
    stamp: Option<GrantStamp>,
    _permit: OwnedSemaphorePermit,
    _lease: RawMemoryLease,
}

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SessionEndReason {
    Closed,
    BackendFault {
        #[serde(skip_serializing_if = "Option::is_none")]
        code: Option<Id>,
    },
}

#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionSourceEnd {
    pub after: Cursor,
    pub reason: SessionEndReason,
    /// 已发布的 TX 意图失去结算所有者时保留缺口。
    pub tx_evidence_gap: bool,
}

pub struct PreparedTxIntent {
    pending: ring::PendingTx,
    meta: SourceMeta,
    pin: Arc<ring::TxPin>,
    event_cost: usize,
}
pub struct TxIntentRef {
    source: Arc<SourceInner>,
    event: Arc<SourceEvent>,
    evidence: Mutex<ring::TxEvidence>,
    // 最后再释放占用标记，避免其他线程把尚存的意图或回执当成可回收空间。
    pin: Arc<ring::TxPin>,
}
impl TxIntentRef {
    pub(crate) fn write_payload(&self) -> WritePayload {
        WritePayload::retained(self.event.allocation.bytes.clone(), self.pin.clone())
    }
}
#[derive(Clone)]
pub struct SourceMeta {
    pub configuration_revision: U64,
    pub time: EventTime,
}
pub struct StreamKey {
    pub session_id: Id,
    pub session_epoch: U64,
}
#[derive(Clone, Debug, PartialEq)]
pub struct TxSettlement {
    pub outcome: TxOutcome,
    pub accepted_ranges: Vec<ByteRange>,
    pub unknown_ranges: Vec<ByteRange>,
    pub backend_error: Option<HostError>,
}
pub enum SourceBoundary {
    Gap(SourceGap),
    Configuration(ConfigurationBoundary),
    Lifecycle(JsonObject),
    Control(JsonObject),
}
#[derive(Clone, Copy)]
pub struct StreamLimits {
    pub source_bytes: usize,
    pub total_source_bytes: usize,
    pub reader_bytes: usize,
    pub total_reader_bytes: usize,
    pub max_readers: usize,
    pub batch_bytes: usize,
}
impl Default for StreamLimits {
    fn default() -> Self {
        Self {
            source_bytes: 16 * 1024 * 1024,
            total_source_bytes: 128 * 1024 * 1024,
            reader_bytes: 4 * 1024 * 1024,
            total_reader_bytes: 128 * 1024 * 1024,
            max_readers: 64,
            batch_bytes: 256 * 1024,
        }
    }
}
impl StreamHub {
    /// 录制从当前已提交前缀之后订阅；寻址必须包含精确会话代次。
    pub(crate) fn current_cursor(&self, target: &Target) -> HostResult<Cursor> {
        let source = self.target_source(target)?;
        let state = source.state.lock().map_err(|_| busy())?;
        if state.closed {
            return Err(HostError::new(
                "BACKEND_DISCONNECTED",
                "Raw source is closed",
            ));
        }
        Ok(Cursor {
            host_id: self.inner.identity.host_id.clone(),
            instance_epoch: self.inner.identity.instance_epoch,
            scope_id: source.scope.clone(),
            position: state.next.saturating_sub(1).into(),
        })
    }

    pub(crate) fn file_retry_cursor(&self, target: &Target, final_ack: &Id) -> HostResult<U64> {
        let source = self.target_source(target)?;
        let state = source.state.lock().map_err(|_| busy())?;
        state
            .retry_cursor(final_ack)
            .ok_or_else(crate::transfer_readback::retry_unavailable)
    }

    pub(crate) fn session_annotations(&self, target: &Target) -> HostResult<SessionAnnotations> {
        let source = self.target_source(target)?;
        let mut state = source.state.lock().map_err(|_| busy())?;
        Ok(SessionAnnotations {
            items: state.live_annotations()?.iter().cloned().collect(),
        })
    }

    pub(crate) fn annotate_session(
        &self,
        target: &Target,
        actor_id: &Id,
        params: SessionAnnotateParams,
    ) -> HostResult<()> {
        const MAX_ANNOTATIONS: usize = 64;
        params.validate()?;
        let source = self.target_source(target)?;
        let mut state = source.state.lock().map_err(|_| busy())?;
        // 原始事件序号连续且只从头淘汰，同一把锁内检查范围即可。
        let oldest = state.oldest();
        let next = state.next;
        let notes = state.live_annotations()?;
        if params.event_seq.get() < oldest {
            return Err(expired(&source, oldest));
        }
        if params.event_seq.get() >= next {
            return Err(invalid());
        }
        if notes.len() == MAX_ANNOTATIONS {
            notes.pop_front();
        }
        notes.push_back(SessionAnnotation {
            actor_id: actor_id.clone(),
            event_seq: params.event_seq,
            text: params.text,
        });
        Ok(())
    }

    fn target_source(&self, target: &Target) -> HostResult<Arc<SourceInner>> {
        target.validate()?;
        if target.host_id != self.inner.identity.host_id || target.kind.as_str() != "session" {
            return Err(invalid());
        }
        let sources = self.inner.sources.lock().map_err(|_| busy())?;
        sources
            .values()
            .find(|source| source.target == *target)
            .cloned()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Raw session epoch is not available"))
    }
    pub fn new(identity: HostIdentity, auth: AuthService, limits: StreamLimits) -> Self {
        Self {
            inner: Arc::new(HubInner {
                identity,
                auth,
                limits,
                sources: Mutex::new(HashMap::new()),
                source_budget: Budget::new(limits.total_source_bytes),
                reader_budget: Budget::new(limits.total_reader_bytes),
                readers: Mutex::new(HashMap::new()),
                reader_permits: Arc::new(Semaphore::new(
                    limits.max_readers.min(Semaphore::MAX_PERMITS),
                )),
            }),
        }
    }
    pub fn register_source(&self, key: StreamKey, target: Target) -> HostResult<StreamSource> {
        if target.host_id != self.inner.identity.host_id
            || target.kind.as_str() != "session"
            || target.id != key.session_id
            || target.session_id.as_ref() != Some(&key.session_id)
            || target.session_epoch != Some(key.session_epoch)
        {
            return Err(invalid());
        }
        let scope = Id::try_from(format!("raw:{}:{}", key.session_id, key.session_epoch).as_str())?;
        let mut sources = self.inner.sources.lock().map_err(|_| busy())?;
        sources.retain(|_, source| {
            !source
                .state
                .lock()
                .map(|state| state.closed)
                .unwrap_or(false)
        });
        if sources.values().any(|source| {
            source.key.session_id == key.session_id
                && !source
                    .state
                    .lock()
                    .map(|state| state.closed)
                    .unwrap_or(false)
        }) {
            return Err(HostError::new(
                "REQUEST_CONFLICT",
                "Session already has a raw source",
            ));
        }
        if sources.len() >= 16 {
            return Err(limit());
        }
        let budget = Budget::new(self.inner.limits.source_bytes);
        let metadata = (budget.take(4096)?, self.inner.source_budget.take(4096)?);
        let source = Arc::new(SourceInner {
            metadata,
            identity: self.inner.identity.clone(),
            key,
            target,
            scope: scope.clone(),
            budget,
            global: self.inner.source_budget.clone(),
            state: Mutex::new(SourceState::new()),
            changed: tokio::sync::Notify::new(),
        });
        sources.insert(scope, source.clone());
        Ok(StreamSource(source))
    }
    fn source(&self, session_id: &Id, session_epoch: U64) -> HostResult<Arc<SourceInner>> {
        self.inner
            .sources
            .lock()
            .map_err(|_| busy())?
            .values()
            .find(|source| {
                &source.key.session_id == session_id && source.key.session_epoch == session_epoch
            })
            .cloned()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Raw session epoch is not available"))
    }

    async fn authorize_read(
        &self,
        actor: &AuthenticatedActor,
        source: &SourceInner,
        fixed_stamp: Option<GrantStamp>,
    ) -> HostResult<Option<GrantStamp>> {
        let auth = self.inner.auth.clone();
        let actor = actor.clone();
        let target = source.target.clone();
        tokio::task::spawn_blocking(move || {
            let authorization = auth.snapshot(&actor)?;
            if let Some(stamp) = &fixed_stamp {
                authorization.validate_grants(stamp)?;
            }
            let stamp = fixed_stamp.or_else(|| authorization.capture_grants());
            authorization.require("content.read", &target)?;
            Ok(stamp)
        })
        .await
        .map_err(|_| busy())?
    }

    fn reader_permit(&self) -> HostResult<OwnedSemaphorePermit> {
        self.inner
            .reader_permits
            .clone()
            .try_acquire_owned()
            .map_err(|_| limit())
    }

    pub async fn open_session_events(
        &self,
        actor: &AuthenticatedActor,
        key: &StreamKey,
    ) -> HostResult<SessionEventReader> {
        let permit = self.reader_permit()?;
        let lease = self.inner.reader_budget.take(4096)?;
        let source = self.source(&key.session_id, key.session_epoch)?;
        let stamp = self.authorize_read(actor, &source, None).await?;
        Ok(SessionEventReader {
            hub: self.clone(),
            source,
            actor: actor.clone(),
            stamp,
            _permit: permit,
            _lease: lease,
        })
    }

    async fn read(
        &self,
        actor: &AuthenticatedActor,
        params: StreamReadParams,
        output_bytes: usize,
        reader: Option<&SessionEventReader>,
    ) -> HostResult<(StreamReadResult, Option<SessionSourceEnd>)> {
        if params.start_event_seq.get() == 0
            || params.max_events.get() == 0
            || params.max_events.get() > 100
            || params.max_bytes.get() == 0
            || params.max_bytes.get() > self.inner.limits.batch_bytes as u64
        {
            return Err(invalid());
        }
        let (source, fixed_stamp) = match reader {
            Some(reader)
                if reader.source.key.session_id == params.session_id
                    && reader.source.key.session_epoch == params.session_epoch =>
            {
                (reader.source.clone(), reader.stamp.clone())
            }
            Some(_) => return Err(invalid()),
            None => (self.source(&params.session_id, params.session_epoch)?, None),
        };
        let stamp = self.authorize_read(actor, &source, fixed_stamp).await?;
        let (events, source_next, end) = {
            let state = source.state.lock().map_err(|_| busy())?;
            let oldest = state.oldest();
            let start = params.start_event_seq.get();
            if start < oldest {
                return Err(expired(&source, oldest));
            }
            if start > state.next {
                return Err(invalid());
            }
            let count = (state.next - start).min(params.max_events.get());
            let events = state.collect_window(start, start + count, Arc::clone);
            let end = if reader.is_some() && state.pending_tx == 0 {
                state.end.clone().map(|reason| SessionSourceEnd {
                    after: Cursor {
                        host_id: source.identity.host_id.clone(),
                        instance_epoch: source.identity.instance_epoch,
                        scope_id: source.scope.clone(),
                        position: (state.next - 1).into(),
                    },
                    reason,
                    tx_evidence_gap: state.tx_evidence_gap,
                })
            } else {
                None
            };
            (events, state.next, end)
        };
        // 编码和计量不占用接收源锁；候选引用继续持有源环的真实预算。
        let mut result = StreamReadResult {
            events: vec![],
            next_event_seq: params.start_event_seq,
            has_more: params.start_event_seq.get() < source_next,
        };
        let mut content_bytes = 0usize;
        for event in events {
            let candidate_bytes = event
                .cost
                .checked_mul(4)
                .and_then(|bytes| bytes.checked_add(8192))
                .ok_or_else(limit)?;
            if output_bytes
                .checked_add(candidate_bytes)
                .is_none_or(|bytes| bytes > self.inner.limits.reader_bytes)
            {
                if result.events.is_empty() {
                    return Err(limit());
                }
                break;
            }
            let _candidate = self.inner.reader_budget.take(candidate_bytes)?;
            let mut wire = event.wire_without_bytes(&source)?;
            let payload_bytes = ring::base64_len(event.payload_bytes().len())?;
            let wire_bytes = match ring::json_len_with_payload(
                &wire,
                payload_bytes,
                params.max_bytes.get() as usize,
            ) {
                Ok(bytes) => bytes,
                Err(_) if result.events.is_empty() => return Err(limit()),
                Err(_) => break,
            };
            let header = StreamReadResult {
                events: vec![],
                next_event_seq: (event.seq + 1).into(),
                has_more: event.seq + 1 < source_next,
            };
            let next_content_bytes = content_bytes
                .checked_add(wire_bytes)
                .and_then(|bytes| bytes.checked_add(usize::from(!result.events.is_empty())))
                .ok_or_else(limit)?;
            let fits = ring::json_len(&header, params.max_bytes.get() as usize)
                .ok()
                .and_then(|bytes| bytes.checked_add(next_content_bytes))
                .is_some_and(|bytes| bytes <= params.max_bytes.get() as usize);
            if !fits {
                if result.events.is_empty() {
                    return Err(limit());
                }
                break;
            }
            event.fill_payload(&mut wire)?;
            content_bytes = next_content_bytes;
            result.next_event_seq = header.next_event_seq;
            result.has_more = header.has_more;
            result.events.push(wire);
        }
        if let Some(stamp) = stamp {
            let auth = self.inner.auth.clone();
            tokio::task::spawn_blocking(move || auth.validate_grants(&stamp))
                .await
                .map_err(|_| busy())??;
        }
        let end = if result.has_more { None } else { end };
        Ok((result, end))
    }
    pub fn memory_usage(&self) -> StreamMemory {
        let (source_bytes, source_peak) = self.inner.source_budget.usage();
        let (reader_bytes, reader_peak) = self.inner.reader_budget.usage();
        StreamMemory {
            source_limit: self.inner.limits.total_source_bytes,
            reader_limit: self.inner.limits.total_reader_bytes,
            source_bytes,
            source_peak,
            reader_bytes,
            reader_peak,
        }
    }
}
#[derive(Debug)]
pub struct StreamMemory {
    pub source_limit: usize,
    pub reader_limit: usize,
    pub source_bytes: usize,
    pub source_peak: usize,
    pub reader_bytes: usize,
    pub reader_peak: usize,
}
pub struct RawOutputLease {
    _lease: ring::Lease,
}
impl RawOutputLease {
    pub(crate) fn reserve(budget: &Arc<Budget>, bytes: usize) -> HostResult<Self> {
        Ok(Self {
            _lease: budget.take(bytes)?,
        })
    }
}
pub struct PreparedStreamRead {
    result: StreamReadResult,
    lease: RawOutputLease,
}
impl PreparedStreamRead {
    pub fn into_parts(self) -> (StreamReadResult, RawOutputLease) {
        (self.result, self.lease)
    }
}
impl SessionEventReader {
    /// 终态与页尾配对，可以按同一游标重读。旧代引用随读取器释放。
    pub async fn read_prepared(
        &self,
        params: StreamReadParams,
    ) -> HostResult<(PreparedStreamRead, Option<SessionSourceEnd>)> {
        self.hub.prepare_read(&self.actor, params, Some(self)).await
    }
}
impl StreamHub {
    pub async fn read_prepared(
        &self,
        actor: &AuthenticatedActor,
        params: StreamReadParams,
    ) -> HostResult<PreparedStreamRead> {
        self.prepare_read(actor, params, None)
            .await
            .map(|(read, _)| read)
    }
    async fn prepare_read(
        &self,
        actor: &AuthenticatedActor,
        params: StreamReadParams,
        reader: Option<&SessionEventReader>,
    ) -> HostResult<(PreparedStreamRead, Option<SessionSourceEnd>)> {
        if params.max_bytes.get() == 0
            || params.max_bytes.get() > self.inner.limits.batch_bytes as u64
        {
            return Err(invalid());
        }
        // 同一租约覆盖 DTO、一次边界候选与 writer 的有界编码暂存。
        let bytes = (params.max_bytes.get() as usize)
            .checked_mul(6)
            .and_then(|v| v.checked_add(16384))
            .ok_or_else(limit)?;
        if bytes > self.inner.limits.reader_bytes {
            return Err(limit());
        }
        let lease = RawOutputLease::reserve(&self.inner.reader_budget, bytes)?;
        let (result, end) = self.read(actor, params, bytes, reader).await?;
        Ok((PreparedStreamRead { result, lease }, end))
    }
}
fn expired(source: &SourceInner, oldest: u64) -> HostError {
    let cursor = Cursor {
        host_id: source.identity.host_id.clone(),
        instance_epoch: source.identity.instance_epoch,
        scope_id: source.scope.clone(),
        position: oldest.saturating_sub(1).into(),
    };
    let mut error = HostError::new("CURSOR_EXPIRED", "Raw history is no longer retained");
    error.details = serde_json::from_value(
        serde_json::json!({"scopeId":source.scope,"oldestCursor":cursor,"snapshotRequired":true}),
    )
    .ok()
    .map(Box::new);
    error
}
fn invalid() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid raw stream request")
}
fn limit() -> HostError {
    HostError::new("LIMIT_EXCEEDED", "Raw stream byte budget exhausted")
}
fn busy() -> HostError {
    HostError::new("HOST_BUSY", "Raw stream state is unavailable")
}

#[cfg(test)]
mod capture_cursor_tests {
    use super::*;
    use crate::test_support::Harness;

    #[tokio::test]
    async fn confirmed_backend_exit_survives_late_source_failure() {
        let h = Harness::new().await;
        let target = h.open("close-before-config-failure").await;
        let source = StreamSource(
            h.host
                .streams()
                .source(&target.id, target.session_epoch.unwrap())
                .unwrap(),
        );
        source.finish_backend_close(&Ok(()), false).unwrap();
        assert!(source.0.state.lock().unwrap().end.is_none());
        source
            .fail(HostError::new("HOST_IO", "Configuration commit failed"))
            .unwrap();
        assert_eq!(
            source.0.state.lock().unwrap().end,
            Some(SessionEndReason::Closed)
        );
    }
    #[tokio::test]
    async fn annotations_follow_retained_events_and_end_with_the_source() {
        let h = Harness::new().await;
        let target = h.open("annotated").await;
        let streams = h.host.streams();
        let actor = Id::try_from("observer").unwrap();
        let note = |seq: u64, text: &str| {
            streams.annotate_session(
                &target,
                &actor,
                SessionAnnotateParams {
                    event_seq: seq.into(),
                    text: text.into(),
                },
            )
        };
        h.send(&target).await;
        let source = StreamSource(streams.target_source(&target).unwrap());
        let first = source.0.state.lock().unwrap().oldest();
        let next = source.0.state.lock().unwrap().next;
        assert!(next > first + 1);
        assert_eq!(note(next, "future").unwrap_err().code, "INVALID_ARGUMENT");
        for i in 0..65 {
            note(first, &i.to_string()).unwrap();
        }
        let notes = streams.session_annotations(&target).unwrap().items;
        assert_eq!(notes.len(), 64);
        assert_eq!(notes[0].text, "1");
        assert_eq!(notes[63].actor_id, actor);
        note(first + 1, "retained").unwrap();
        source.0.state.lock().unwrap().ring.pop_front();
        assert_eq!(note(first, "expired").unwrap_err().code, "CURSOR_EXPIRED");
        let notes = streams.session_annotations(&target).unwrap().items;
        assert_eq!(notes.len(), 1);
        assert_eq!(notes[0].text, "retained");
        let mut old = target.clone();
        old.session_epoch = Some(0.into());
        assert_eq!(
            streams.session_annotations(&old).unwrap_err().code,
            "EPOCH_MISMATCH"
        );
        source.fail(HostError::new("HOST_IO", "test")).unwrap();
        assert_eq!(
            streams.session_annotations(&target).unwrap_err().code,
            "EPOCH_MISMATCH"
        );
        assert_eq!(
            note(first + 1, "closed").unwrap_err().code,
            "EPOCH_MISMATCH"
        );
    }

    #[tokio::test]
    async fn capture_cursor_tracks_committed_events_and_rejects_old_epoch() {
        let h = Harness::new().await;
        let target = h.open("cursor-capture").await;
        let before = h.host.streams().current_cursor(&target).unwrap();
        h.send(&target).await;
        let after = h.host.streams().current_cursor(&target).unwrap();
        assert_eq!(after.position.get(), before.position.get() + 2);
        let mut old = target;
        old.session_epoch = Some(U64::from(0));
        assert_eq!(
            h.host.streams().current_cursor(&old).unwrap_err().code,
            "EPOCH_MISMATCH"
        );
    }

    #[tokio::test]
    async fn redacted_tx_reserves_its_range_between_public_writes() {
        let h = Harness::new().await;
        let target = h.open("redacted-tx").await;
        let source = StreamSource(
            h.host
                .streams()
                .source(&target.id, target.session_epoch.unwrap())
                .unwrap(),
        );
        let first = h.send(&target).await;
        let Some(ActionResult::Tx(first)) = first.result else {
            panic!("Missing first write receipt");
        };
        let meta = source
            .0
            .state
            .lock()
            .unwrap()
            .ring
            .back()
            .unwrap()
            .meta
            .clone();
        let range = source.append_redacted_tx(meta, 3).unwrap();
        let second = h.send(&target).await;
        let Some(ActionResult::Tx(second)) = second.result else {
            panic!("Missing second write receipt");
        };
        assert_eq!(range.start, first.byte_end);
        assert_eq!(range.end, second.byte_start);
        assert_eq!(range.end.get() - range.start.get(), 3);

        let state = source.0.state.lock().unwrap();
        let mut events = state
            .ring
            .iter()
            .map(|event| event.wire_without_bytes(&source.0).unwrap());
        let event = events
            .find(|event| matches!(event.payload, RawPayload::Gap(_)))
            .unwrap();
        assert_eq!(
            event.payload,
            RawPayload::Gap(SourceGap {
                reason: SourceGapReason::Redacted,
                known_extent: true,
                missing_event_range: None,
                missing_byte_range: Some(DirectionalRange {
                    direction: Direction::Tx,
                    start: range.start,
                    end: range.end,
                }),
                direction: Some(Direction::Tx),
            })
        );
        assert!(matches!(
            events.next().unwrap().payload,
            RawPayload::TxIntent(_)
        ));
    }
}
