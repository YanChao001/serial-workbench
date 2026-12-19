use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Serialize;
use std::{
    collections::LinkedList,
    ops::Range,
    sync::{
        Mutex,
        atomic::{AtomicUsize, Ordering},
    },
};

#[derive(Debug)]
pub(crate) struct Budget {
    limit: usize,
    used: AtomicUsize,
    peak: AtomicUsize,
}
impl Budget {
    pub(crate) fn new(limit: usize) -> Arc<Self> {
        Arc::new(Self {
            limit,
            used: AtomicUsize::new(0),
            peak: AtomicUsize::new(0),
        })
    }
    pub(crate) fn take(self: &Arc<Self>, bytes: usize) -> HostResult<Lease> {
        let old = self
            .used
            .try_update(Ordering::AcqRel, Ordering::Acquire, |used| {
                used.checked_add(bytes).filter(|next| *next <= self.limit)
            })
            .map_err(|_| limit())?;
        self.peak.fetch_max(old + bytes, Ordering::Relaxed);
        Ok(Lease {
            budget: self.clone(),
            bytes,
        })
    }
    pub(crate) fn used(&self) -> usize {
        self.used.load(Ordering::Acquire)
    }
    pub(crate) fn available(&self) -> usize {
        self.limit - self.used()
    }
    pub(crate) fn usage(&self) -> (usize, usize) {
        let used = self.used();
        // 快照可能先于正在接纳的租约看到新占用，发布这个实际水位避免峰值回退。
        let peak = self.peak.fetch_max(used, Ordering::AcqRel).max(used);
        (used, peak)
    }
    pub(crate) fn metrics(&self) -> MemoryBudget {
        let (used, peak) = self.usage();
        crate::metrics::budget(used, peak, self.limit)
    }
}

#[test]
fn budget_snapshot_retains_usage_seen_before_the_admission_peak_update() {
    let budget = Budget::new(16);
    // 精确复现 take 已增加 used、尚未更新 peak 时的采样窗口。
    budget.used.store(7, Ordering::Release);
    assert_eq!(budget.usage(), (7, 7));
    budget.used.store(0, Ordering::Release);
    assert_eq!(budget.usage(), (0, 7));
    let lease = budget.take(5).unwrap();
    assert_eq!(budget.usage(), (5, 7));
    assert!(budget.take(12).is_err());
    assert_eq!(budget.available(), 11);
    drop(lease);
    assert_eq!(budget.usage(), (0, 7));
}

#[derive(Debug)]
pub(crate) struct Lease {
    budget: Arc<Budget>,
    bytes: usize,
}
impl Drop for Lease {
    fn drop(&mut self) {
        self.budget.used.fetch_sub(self.bytes, Ordering::AcqRel);
    }
}
pub(crate) struct Allocation {
    pub(crate) bytes: Arc<[u8]>,
    local: Lease,
    _global: Lease,
}
// 预留、意图句柄与后端写入共同持有一次。源环和读者只持有 Allocation，
// 最后一个外部持有者释放后，意图与回执即可随历史一起回收。
pub(crate) struct TxPin {
    allocation: Arc<Allocation>,
    // 按字段顺序先释放分配，再扣减占用，析构时无需重新获取源锁。
    _guard: PinnedBytes,
}
struct PinnedBytes {
    total: Arc<AtomicUsize>,
    bytes: usize,
}
impl TxPin {
    fn new(allocation: Arc<Allocation>, pinned_bytes: Arc<AtomicUsize>) -> Arc<Self> {
        let bytes = allocation.local.bytes;
        pinned_bytes.fetch_add(bytes, Ordering::AcqRel);
        Arc::new(Self {
            allocation,
            _guard: PinnedBytes {
                total: pinned_bytes,
                bytes,
            },
        })
    }
}
impl Drop for PinnedBytes {
    fn drop(&mut self) {
        self.total.fetch_sub(self.bytes, Ordering::AcqRel);
    }
}
pub(crate) struct SourceEvent {
    pub(crate) seq: u64,
    pub(crate) meta: SourceMeta,
    pub(crate) payload: SourcePayload,
    pub(crate) allocation: Arc<Allocation>,
    pub(crate) cost: usize,
}
pub(crate) enum SourcePayload {
    Rx {
        slice: Range<usize>,
        start: u64,
        end: u64,
        message: Option<MessageFragment>,
    },
    Intent {
        operation: Id,
        start: u64,
        end: u64,
    },
    Receipt {
        operation: Id,
        start: u64,
        end: u64,
        settlement: TxSettlement,
    },
    Boundary(SourceBoundary),
}
pub(crate) struct SourceInner {
    pub(crate) identity: HostIdentity,
    pub(crate) key: StreamKey,
    pub(crate) target: Target,
    pub(crate) scope: Id,
    pub(crate) budget: Arc<Budget>,
    pub(crate) global: Arc<Budget>,
    pub(crate) state: Mutex<SourceState>,
    pub(crate) changed: tokio::sync::Notify,
    pub(crate) metadata: (Lease, Lease),
}
pub(crate) struct SourceState {
    pub(crate) ring: LinkedList<Arc<SourceEvent>>,
    annotations: std::collections::VecDeque<SessionAnnotation>,
    pub(crate) next: u64,
    rx: u64,
    tx: u64,
    pub(crate) closed: bool,
    pub(crate) end: Option<SessionEndReason>,
    backend_end: Option<SessionEndReason>,
    pub(super) capture_failure: Option<HostError>,
    pub(crate) pending_tx: usize,
    pinned_tx_bytes: Arc<AtomicUsize>,
    pub(crate) tx_evidence_gap: bool,
    pub(crate) readers: Vec<std::sync::Weak<super::reader::ReaderInner>>,
}
impl SourceState {
    pub(crate) fn new() -> Self {
        Self {
            ring: LinkedList::new(),
            annotations: Default::default(),
            next: 1,
            rx: 0,
            tx: 0,
            closed: false,
            end: None,
            backend_end: None,
            capture_failure: None,
            pending_tx: 0,
            pinned_tx_bytes: Arc::new(AtomicUsize::new(0)),
            tx_evidence_gap: false,
            readers: vec![],
        }
    }
    pub(super) fn oldest(&self) -> u64 {
        self.ring.front().map_or(self.next, |event| event.seq)
    }
    // 留存序号连续，只从头部淘汰。调用方已核对 [start, end) 的边界。
    pub(super) fn collect_window<'a, T>(
        &'a self,
        start: u64,
        end: u64,
        project: impl Fn(&'a Arc<SourceEvent>) -> T,
    ) -> Vec<T> {
        let count = (end - start) as usize;
        if count == 0 {
            return Vec::new();
        }
        let back = (self.next - end) as usize;
        let front = (start - self.oldest()) as usize;
        if front <= back {
            self.ring
                .iter()
                .skip(front)
                .take(count)
                .map(project)
                .collect()
        } else {
            let mut page: Vec<_> = self
                .ring
                .iter()
                .rev()
                .skip(back)
                .take(count)
                .map(project)
                .collect();
            page.reverse();
            page
        }
    }
    pub(crate) fn retry_cursor(&self, final_ack: &Id) -> Option<U64> {
        if self.closed || self.pending_tx != 0 || self.tx_evidence_gap {
            return None;
        }
        for event in self.ring.iter().rev() {
            match &event.payload {
                SourcePayload::Receipt {
                    operation,
                    end,
                    settlement,
                    ..
                } if operation == final_ack => {
                    return (*end == self.tx && settlement.outcome == TxOutcome::Accepted)
                        .then(|| self.next.into());
                }
                SourcePayload::Receipt { .. }
                | SourcePayload::Intent { .. }
                | SourcePayload::Boundary(_) => return None,
                SourcePayload::Rx { .. } => {}
            }
        }
        None
    }
    fn can_reclaim_for(&self, source: &SourceInner, cost: usize) -> bool {
        // 即使清空本源，也无法释放固定开销、仍在持有的发送数据和其他源的占用。
        let fixed = source.metadata.0.bytes + self.pinned_tx_bytes.load(Ordering::Acquire);
        let reclaimable = source.budget.used().saturating_sub(fixed);
        let global_floor = source.global.used().saturating_sub(reclaimable);
        cost <= source.budget.limit.saturating_sub(fixed)
            && cost <= source.global.limit.saturating_sub(global_floor)
    }
    fn allocation(
        &mut self,
        source: &SourceInner,
        bytes: Arc<[u8]>,
        cost: usize,
    ) -> HostResult<Arc<Allocation>> {
        if cost > source.budget.limit || cost > source.global.limit {
            return Err(limit());
        }
        loop {
            let reserved = source
                .budget
                .take(cost)
                .and_then(|local| source.global.take(cost).map(|global| (local, global)));
            match reserved {
                Ok((local, global)) => {
                    return Ok(Arc::new(Allocation {
                        bytes,
                        local,
                        _global: global,
                    }));
                }
                Err(error) => {
                    // 其他源可能已占用刚腾出的全局额度，每次淘汰前都要复核。
                    if !self.can_reclaim_for(source, cost) {
                        return Err(error);
                    }
                    let Some(evicted) = self.ring.pop_front() else {
                        return Err(error);
                    };
                    // Unencoded reader projections can retain the entire backing allocation.
                    // Reclaim their prefix with the reader's policy before retrying the source budget.
                    for reader in self.readers.iter().filter_map(|reader| reader.upgrade()) {
                        reader.reclaim_through(evicted.seq);
                    }
                }
            }
        }
    }
    // 标注顺序按提交时间排列。仅在读写标注时做清理，避免逐帧扫描。
    pub(super) fn live_annotations(
        &mut self,
    ) -> HostResult<&mut std::collections::VecDeque<SessionAnnotation>> {
        self.ensure_open()?;
        let oldest = self.oldest();
        self.annotations
            .retain(|note| note.event_seq.get() >= oldest);
        Ok(&mut self.annotations)
    }
    fn ensure_open(&self) -> HostResult<()> {
        if self.closed {
            Err(HostError::new("EPOCH_MISMATCH", "Raw source is closed"))
        } else {
            Ok(())
        }
    }
    fn finish_capture_failure(&mut self) {
        if self.pending_tx == 0
            && let Some(error) = self.capture_failure.take()
        {
            for reader in self.readers.drain(..).filter_map(|reader| reader.upgrade()) {
                reader.drain_capture(error.clone());
            }
        }
    }
    fn publish(&mut self, event: Arc<SourceEvent>) {
        self.readers.retain(|reader| {
            if let Some(reader) = reader.upgrade() {
                reader.offer(event.clone());
                reader.is_open()
            } else {
                false
            }
        });
        self.ring.push_back(event);
        self.next += 1;
    }
}
pub(crate) enum TxEvidence {
    Pending(PendingTx),
    Settled(Arc<SourceEvent>),
}

pub(crate) struct PendingTx {
    source: Arc<SourceInner>,
    committed: bool,
    settled: bool,
}
impl Drop for PendingTx {
    fn drop(&mut self) {
        if !self.settled {
            if let Ok(mut state) = self.source.state.lock() {
                state.pending_tx -= 1;
                state.tx_evidence_gap |= self.committed;
                state.finish_capture_failure();
            }
            self.source.changed.notify_waiters();
        }
    }
}

impl StreamSource {
    pub fn reserve_tx_intent(
        &self,
        meta: SourceMeta,
        bytes: Arc<[u8]>,
    ) -> HostResult<PreparedTxIntent> {
        if bytes.is_empty() || bytes.len() > TX_MAX_BYTES {
            return Err(limit());
        }
        let metadata = meta_cost(&meta)?;
        let event_cost = bytes.len().checked_add(metadata + 256).ok_or_else(limit)?;
        // Final settlement capacity is owned before durable operation admission.
        let cost = bytes
            .len()
            .checked_mul(64)
            .and_then(|bytes| bytes.checked_add(16384 + metadata))
            .ok_or_else(limit)?;
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        state.ensure_open()?;
        state.tx.checked_add(bytes.len() as u64).ok_or_else(limit)?;
        state.next.checked_add(1).ok_or_else(limit)?;
        let pending_tx = state.pending_tx.checked_add(1).ok_or_else(limit)?;
        let allocation = state.allocation(&self.0, bytes, cost)?;
        // 预留横跨持久接纳，关闭不能越过日后仍可提交的旧代意图。
        state.pending_tx = pending_tx;
        Ok(PreparedTxIntent {
            pending: PendingTx {
                source: self.0.clone(),
                committed: false,
                settled: false,
            },
            meta,
            pin: TxPin::new(allocation, state.pinned_tx_bytes.clone()),
            event_cost,
        })
    }
    pub fn commit_tx_intent(
        &self,
        mut prepared: PreparedTxIntent,
        operation_id: Id,
    ) -> HostResult<TxIntentRef> {
        if !Arc::ptr_eq(&self.0, &prepared.pending.source) {
            return Err(invalid());
        }
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        let end = state
            .tx
            .checked_add(prepared.pin.allocation.bytes.len() as u64)
            .ok_or_else(limit)?;
        state.next.checked_add(1).ok_or_else(limit)?;
        // A reserved, durably accepted intent remains audit evidence after close.
        // Publishing it does not reopen the source or authorize backend work.
        let event = Arc::new(SourceEvent {
            seq: state.next,
            meta: prepared.meta,
            payload: SourcePayload::Intent {
                operation: operation_id,
                start: state.tx,
                end,
            },
            allocation: prepared.pin.allocation.clone(),
            cost: prepared.event_cost,
        });
        state.tx = end;
        state.publish(event.clone());
        prepared.pending.committed = true;
        drop(state);
        self.0.changed.notify_waiters();
        Ok(TxIntentRef {
            source: self.0.clone(),
            event,
            evidence: Mutex::new(TxEvidence::Pending(prepared.pending)),
            pin: prepared.pin,
        })
    }
    pub fn initial_cursor(&self) -> Cursor {
        self.cursor(0)
    }
    pub fn cursor(&self, position: u64) -> Cursor {
        Cursor {
            host_id: self.0.identity.host_id.clone(),
            instance_epoch: self.0.identity.instance_epoch,
            scope_id: self.0.scope.clone(),
            position: position.into(),
        }
    }
    pub(crate) fn next_event_seq(&self) -> Option<u64> {
        self.0.state.lock().ok().map(|state| state.next)
    }

    // 只对照发送窗口内完整保留的一段连续 RX。遇缺口、控制边界、消息或截断就保留显示。
    pub(crate) fn rs485_echo_range(
        &self,
        first: u64,
        end: u64,
        mut tx: &[u8],
    ) -> Option<ByteRange> {
        let state = self.0.state.lock().ok()?;
        if first >= end || state.next != end || end - first > tx.len() as u64 {
            return None;
        }
        let mut expected = end;
        for event in state.ring.iter().rev() {
            let SourcePayload::Rx {
                message: None,
                start,
                ..
            } = &event.payload
            else {
                return None;
            };
            if event.seq != expected - 1 {
                return None;
            }
            tx = tx.strip_suffix(event.payload_bytes())?;
            expected -= 1;
            if expected == first {
                return tx.is_empty().then_some(ByteRange {
                    start: (*start).into(),
                    end: state.rx.into(),
                });
            }
        }
        None
    }

    pub fn append_rx(
        &self,
        meta: SourceMeta,
        bytes: Arc<[u8]>,
        message: Option<MessageFragment>,
    ) -> HostResult<()> {
        if bytes.is_empty() && message.is_none() {
            return Ok(());
        }
        let count = bytes.len().div_ceil(16384).max(1);
        let metadata = meta_cost(&meta)?
            .checked_add(message.as_ref().map_or(0, |m| {
                256 + m.message_type.capacity() + m.message_id.as_str().len()
            }))
            .ok_or_else(limit)?;
        let cost = bytes
            .len()
            .checked_add(count.checked_mul(metadata).ok_or_else(limit)?)
            .ok_or_else(limit)?;
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        state.ensure_open()?;
        let end = state.rx.checked_add(bytes.len() as u64).ok_or_else(limit)?;
        state.next.checked_add(count as u64).ok_or_else(limit)?;
        if let Some(message) = &message
            && ((bytes.is_empty() && message.message_length.get() != 0)
                || message
                    .fragment_offset
                    .get()
                    .checked_add(bytes.len() as u64)
                    .is_none_or(|end| end > message.message_length.get()))
        {
            return Err(invalid());
        }
        let allocation = state.allocation(&self.0, bytes, cost)?;
        for index in 0..count {
            let start = index * 16384;
            let stop = (start + 16384).min(allocation.bytes.len());
            let mut fragment = message.clone();
            if let Some(fragment) = &mut fragment {
                fragment.fragment_offset = (fragment.fragment_offset.get() + start as u64).into();
            }
            let event = Arc::new(SourceEvent {
                seq: state.next,
                meta: meta.clone(),
                payload: SourcePayload::Rx {
                    slice: start..stop,
                    start: state.rx + start as u64,
                    end: state.rx + stop as u64,
                    message: fragment,
                },
                allocation: allocation.clone(),
                cost: metadata + stop - start,
            });
            state.publish(event);
        }
        state.rx = end;
        drop(state);
        self.0.changed.notify_waiters();
        Ok(())
    }
    pub fn append_tx_intent(
        &self,
        meta: SourceMeta,
        operation_id: Id,
        bytes: Arc<[u8]>,
    ) -> HostResult<TxIntentRef> {
        let prepared = self.reserve_tx_intent(meta, bytes)?;
        self.commit_tx_intent(prepared, operation_id)
    }
    pub fn complete_tx(
        &self,
        intent: &TxIntentRef,
        meta: SourceMeta,
        settlement: TxSettlement,
    ) -> HostResult<U64> {
        if !Arc::ptr_eq(&self.0, &intent.source) {
            return Err(invalid());
        }
        validate_settlement(&settlement, intent.event.allocation.bytes.len())?;
        if meta_cost(&meta)? > 8192 {
            return Err(limit());
        }
        let mut evidence = intent.evidence.lock().map_err(|_| busy())?;
        let pending = match &mut *evidence {
            TxEvidence::Pending(pending) => pending,
            TxEvidence::Settled(event) => {
                return match &event.payload {
                    SourcePayload::Receipt {
                        settlement: old, ..
                    } if old == &settlement => Ok(event.seq.into()),
                    _ => Err(HostError::new(
                        "REQUEST_CONFLICT",
                        "TX already has a different receipt",
                    )),
                };
            }
        };
        let SourcePayload::Intent {
            operation,
            start,
            end,
        } = &intent.event.payload
        else {
            return Err(invalid());
        };
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        state.next.checked_add(1).ok_or_else(limit)?;
        let cost = intent
            .event
            .cost
            .checked_add((settlement.accepted_ranges.len() + settlement.unknown_ranges.len()) * 64)
            .and_then(|cost| cost.checked_add(8192))
            .ok_or_else(limit)?;
        let event = Arc::new(SourceEvent {
            seq: state.next,
            meta,
            payload: SourcePayload::Receipt {
                operation: operation.clone(),
                start: *start,
                end: *end,
                settlement,
            },
            allocation: intent.event.allocation.clone(),
            cost,
        });
        state.publish(event.clone());
        let seq = event.seq.into();
        state.pending_tx -= 1;
        state.finish_capture_failure();
        pending.settled = true;
        *evidence = TxEvidence::Settled(event);
        drop(state);
        self.0.changed.notify_waiters();
        Ok(seq)
    }
    pub fn append_boundary(&self, meta: SourceMeta, boundary: SourceBoundary) -> HostResult<U64> {
        let cost = meta_cost(&meta)?
            .checked_add(
                match &boundary {
                    SourceBoundary::Gap(v) => json_len(v, 65536)?,
                    SourceBoundary::Configuration(v) => json_len(v, 65536)?,
                    SourceBoundary::Lifecycle(v) | SourceBoundary::Control(v) => {
                        json_len(v, 65536)?
                    }
                }
                .checked_mul(16)
                .ok_or_else(limit)?,
            )
            .ok_or_else(limit)?;
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        state.ensure_open()?;
        state.next.checked_add(1).ok_or_else(limit)?;
        let seq = Self::publish_boundary(&self.0, &mut state, meta, boundary, cost)?;
        drop(state);
        self.0.changed.notify_waiters();
        Ok(seq.into())
    }
    pub fn append_redacted_tx(&self, meta: SourceMeta, length: usize) -> HostResult<ByteRange> {
        if length == 0 || length > TX_MAX_BYTES {
            return Err(limit());
        }
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        state.ensure_open()?;
        state.next.checked_add(1).ok_or_else(limit)?;
        let end = state.tx.checked_add(length as u64).ok_or_else(limit)?;
        let range = ByteRange {
            start: state.tx.into(),
            end: end.into(),
        };
        // 在同一锁内留出发送位置，Raw 从未收到该区间的实际字节。
        let gap = SourceGap {
            reason: SourceGapReason::Redacted,
            known_extent: true,
            missing_event_range: None,
            missing_byte_range: Some(DirectionalRange {
                direction: Direction::Tx,
                start: range.start,
                end: range.end,
            }),
            direction: Some(Direction::Tx),
        };
        let cost = meta_cost(&meta)?
            .checked_add(json_len(&gap, 65536)?.checked_mul(16).ok_or_else(limit)?)
            .ok_or_else(limit)?;
        Self::publish_boundary(&self.0, &mut state, meta, SourceBoundary::Gap(gap), cost)?;
        state.tx = end;
        drop(state);
        self.0.changed.notify_waiters();
        Ok(range)
    }
    fn publish_boundary(
        source: &SourceInner,
        state: &mut SourceState,
        meta: SourceMeta,
        boundary: SourceBoundary,
        cost: usize,
    ) -> HostResult<u64> {
        let allocation = state.allocation(source, Arc::from([]), cost)?;
        let seq = state.next;
        state.publish(Arc::new(SourceEvent {
            seq,
            meta,
            payload: SourcePayload::Boundary(boundary),
            allocation,
            cost,
        }));
        Ok(seq)
    }
    pub(crate) fn closed_normally(&self) -> bool {
        self.0
            .state
            .lock()
            .is_ok_and(|state| state.closed && matches!(state.end, Some(SessionEndReason::Closed)))
    }

    pub fn close(&self) -> HostResult<()> {
        self.stop(None, Some(SessionEndReason::Closed))
    }
    pub fn fail(&self, error: HostError) -> HostResult<()> {
        // 源停止供给也可能源于等待超时或内部失败。
        self.stop(Some(error), None)
    }
    pub(crate) fn fail_backend(&self, error: HostError) -> HostResult<()> {
        let reason = backend_fault(&error);
        self.stop(Some(error), Some(reason))
    }
    pub(crate) fn finish_backend_close(
        &self,
        result: &BackendResult<()>,
        requested_close: bool,
    ) -> HostResult<()> {
        let reason = match result {
            Ok(()) => SessionEndReason::Closed,
            Err(error) => backend_fault(&error.error),
        };
        if requested_close {
            return self.stop(None, Some(reason));
        }
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        if state.end.is_none() {
            if state.closed {
                state.end = Some(reason);
                self.0.changed.notify_waiters();
            } else {
                // 配置失败的调用方可能晚于原生 owner 观察到失败。保留先到的关闭结果。
                state.backend_end.get_or_insert(reason);
            }
        }
        Ok(())
    }
    fn stop(&self, error: Option<HostError>, reason: Option<SessionEndReason>) -> HostResult<()> {
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        let observed_close = state.backend_end.take();
        if state.end.is_none() {
            state.end = reason.or(observed_close);
        }
        if !state.closed {
            state.closed = true;
            state.annotations.clear();
            let error =
                error.unwrap_or_else(|| HostError::new("EPOCH_MISMATCH", "Raw source epoch ended"));
            // 后端断连时已接纳的写入仍会结算。只让内部录制读完该代的尾部。
            let drain = matches!(state.end, Some(SessionEndReason::BackendFault { .. }));
            state.readers.retain(|weak| {
                let Some(reader) = weak.upgrade() else {
                    return false;
                };
                if drain && reader.is_capture() {
                    return true;
                }
                reader.end(Some(error.clone()));
                false
            });
            if !state.readers.is_empty() {
                state.capture_failure = Some(error);
                state.finish_capture_failure();
            }
        }
        self.0.changed.notify_waiters();
        Ok(())
    }
}
fn backend_fault(error: &HostError) -> SessionEndReason {
    SessionEndReason::BackendFault {
        code: Id::try_from(error.code.as_str()).ok(),
    }
}

impl TxIntentRef {
    pub fn event_seq(&self) -> U64 {
        self.event.seq.into()
    }
    pub fn byte_range(&self) -> ByteRange {
        match self.event.payload {
            SourcePayload::Intent { start, end, .. } => ByteRange {
                start: start.into(),
                end: end.into(),
            },
            _ => unreachable!(),
        }
    }
    pub fn receipt(&self, settlement: &TxSettlement) -> HostResult<TxReceipt> {
        validate_settlement(settlement, self.event.allocation.bytes.len())?;
        let SourcePayload::Intent {
            operation,
            start,
            end,
        } = &self.event.payload
        else {
            return Err(invalid());
        };
        Ok(receipt(
            &self.source,
            operation,
            *start,
            *end,
            Bytes::try_from(STANDARD.encode(&self.event.allocation.bytes))?,
            settlement,
        ))
    }
}
fn receipt(
    source: &SourceInner,
    operation: &Id,
    start: u64,
    end: u64,
    bytes_base64: Bytes,
    settlement: &TxSettlement,
) -> TxReceipt {
    TxReceipt {
        operation_id: operation.clone(),
        session_id: source.key.session_id.clone(),
        session_epoch: source.key.session_epoch,
        outcome: settlement.outcome,
        bytes_base64,
        byte_start: start.into(),
        byte_end: end.into(),
        accepted_ranges: settlement.accepted_ranges.clone(),
        unknown_ranges: settlement.unknown_ranges.clone(),
        peer_acknowledged: False,
        backend_error: settlement.backend_error.clone(),
    }
}
impl SourceEvent {
    pub(super) fn payload_bytes(&self) -> &[u8] {
        match &self.payload {
            SourcePayload::Rx { slice, .. } => &self.allocation.bytes[slice.clone()],
            SourcePayload::Intent { .. } | SourcePayload::Receipt { .. } => &self.allocation.bytes,
            SourcePayload::Boundary(_) => &[],
        }
    }
    pub(super) fn fill_payload(&self, wire: &mut RawEvent) -> HostResult<()> {
        let bytes = self.payload_bytes();
        if bytes.is_empty() {
            return Ok(());
        }
        let field = match &mut wire.payload {
            RawPayload::Rx(rx) => &mut rx.bytes_base64,
            RawPayload::TxIntent(intent) => &mut intent.bytes_base64,
            RawPayload::Tx(receipt) => &mut receipt.bytes_base64,
            _ => return Err(invalid()),
        };
        *field = Bytes::try_from(STANDARD.encode(bytes))?;
        Ok(())
    }
    pub(super) fn wire_without_bytes(&self, source: &SourceInner) -> HostResult<RawEvent> {
        let payload = match &self.payload {
            SourcePayload::Rx {
                start,
                end,
                message,
                ..
            } => RawPayload::Rx(RxPayload {
                bytes_base64: Bytes::try_from("")?,
                byte_start: (*start).into(),
                byte_end: (*end).into(),
                message: message.clone(),
            }),
            SourcePayload::Intent {
                operation,
                start,
                end,
            } => RawPayload::TxIntent(TxIntent {
                operation_id: operation.clone(),
                bytes_base64: Bytes::try_from("")?,
                byte_start: (*start).into(),
                byte_end: (*end).into(),
            }),
            SourcePayload::Receipt {
                operation,
                start,
                end,
                settlement,
            } => RawPayload::Tx(Box::new(receipt(
                source,
                operation,
                *start,
                *end,
                Bytes::try_from("")?,
                settlement,
            ))),
            SourcePayload::Boundary(boundary) => match boundary {
                SourceBoundary::Gap(v) => RawPayload::Gap(v.clone()),
                SourceBoundary::Configuration(v) => RawPayload::ConfigurationBoundary(v.clone()),
                SourceBoundary::Lifecycle(v) => RawPayload::Lifecycle(v.clone()),
                SourceBoundary::Control(v) => RawPayload::Control(v.clone()),
            },
        };
        Ok(RawEvent {
            host_id: source.identity.host_id.clone(),
            instance_epoch: source.identity.instance_epoch,
            session_id: source.key.session_id.clone(),
            session_epoch: source.key.session_epoch,
            event_seq: self.seq.into(),
            configuration_revision: self.meta.configuration_revision,
            time: self.meta.time.clone(),
            payload,
        })
    }
}
pub(super) fn base64_len(raw: usize) -> HostResult<usize> {
    raw.div_ceil(3).checked_mul(4).ok_or_else(limit)
}

// Base64 不含 JSON 需转义的字符，计量空正文后可直接加上编码长度。
pub(super) fn json_len_with_payload(
    value: &impl Serialize,
    payload: usize,
    max: usize,
) -> HostResult<usize> {
    let available = max.checked_sub(payload).ok_or_else(limit)?;
    Ok(json_len(value, available)? + payload)
}
pub(crate) fn validate_settlement(value: &TxSettlement, length: usize) -> HostResult<()> {
    validate_tx_ranges(
        value.outcome,
        &value.accepted_ranges,
        &value.unknown_ranges,
        length as u64,
    )?;
    if let Some(error) = &value.backend_error {
        json_len(error, 4096)?;
    }
    Ok(())
}

pub(crate) fn validate_tx_receipt(receipt: &TxReceipt) -> HostResult<()> {
    let length = receipt
        .byte_end
        .get()
        .checked_sub(receipt.byte_start.get())
        .ok_or_else(invalid)?;
    validate_tx_ranges(
        receipt.outcome,
        &receipt.accepted_ranges,
        &receipt.unknown_ranges,
        length,
    )
}

// 后端可以按任意顺序报告区间，Raw 与录制回放都按相同的相对偏移校验。
fn validate_tx_ranges(
    outcome: TxOutcome,
    accepted: &[ByteRange],
    unknown: &[ByteRange],
    length: u64,
) -> HostResult<()> {
    if (accepted.len() + unknown.len()) as u64 > length {
        return Err(limit());
    }
    let mut ranges: Vec<_> = accepted.iter().chain(unknown).collect();
    ranges.sort_unstable_by_key(|range| range.start);
    let mut end = 0;
    for range in ranges {
        if range.start.get() < end || range.start >= range.end || range.end.get() > length {
            return Err(invalid());
        }
        end = range.end.get();
    }
    let count: u64 = accepted.iter().map(|r| r.end.get() - r.start.get()).sum();
    let valid = match outcome {
        TxOutcome::Accepted => count == length && unknown.is_empty(),
        TxOutcome::Rejected => count == 0 && unknown.is_empty(),
        TxOutcome::Partial => count > 0 && count < length && unknown.is_empty(),
        TxOutcome::Unknown => !unknown.is_empty(),
    };
    if !valid {
        return Err(invalid());
    }
    Ok(())
}
fn meta_cost(meta: &SourceMeta) -> HostResult<usize> {
    Ok(1024 + json_len(&meta.time, 65536)? * 4)
}
pub(crate) fn json_len(value: &impl Serialize, max: usize) -> HostResult<usize> {
    serial_workbench_ipc::frame::encoded_length(value, max).map_err(|_| limit())
}
