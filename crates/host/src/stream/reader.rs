use super::credit::CreditBook;
use super::ring::{Lease, SourcePayload, json_len};
use super::*;
use crate::auth::GrantStamp;
use serial_workbench_ipc::{
    frame::{MAX_FRAME_BYTES, encoded_length},
    identity::new_request_id,
};
use std::{collections::LinkedList, sync::Weak};

const GAP_RESERVATION_BYTES: usize = 1024;

#[derive(Clone)]
pub struct RawSubscription(pub(crate) Arc<ReaderInner>);
pub struct PreparedRawBatch {
    frame: WireFrame,
    bytes: usize,
    _leases: (Lease, Option<Lease>),
    delivery: Option<IpcDelivery>,
    reservation: Arc<ReaderReservation>,
    pub(crate) stamp: Option<GrantStamp>,
    liveness: tokio::sync::watch::Receiver<bool>,
    reader: Weak<ReaderInner>,
}
struct IpcDelivery {
    bytes: usize,
    reservation: Mutex<Option<Lease>>,
}
struct ReaderReservation {
    _metadata: Lease,
    // 队首至多一个合并缺口；即使在途批次占满预算，也能如实记录丢弃范围。
    _gap: Lease,
    _global: Lease,
    budget: Arc<Budget>,
}
pub(crate) struct ReaderInner {
    id: Id,
    request_id: RequestId,
    source: Arc<SourceInner>,
    actor: AuthenticatedActor,
    auth: AuthService,
    stamp: Option<GrantStamp>,
    policy: OverflowPolicy,
    ipc_delivery: bool,
    queue_limit: usize,
    batch_limit: usize,
    budget: Arc<Budget>,
    state: Mutex<ReaderState>,
    notify: tokio::sync::Notify,
    ended: Arc<tokio::sync::Notify>,
}
struct ReaderState {
    queue: LinkedList<Queued>,
    logical: usize,
    pending: Option<Arc<PreparedRawBatch>>,
    queued: bool,
    replay: LinkedList<Arc<PreparedRawBatch>>,
    credit: CreditBook,
    closed: bool,
    error: Option<HostError>,
    drain_error: Option<HostError>,
    reservation: Option<Arc<ReaderReservation>>,
    permit: Option<OwnedSemaphorePermit>,
    liveness: tokio::sync::watch::Sender<bool>,
}
struct Queued {
    item: Item,
    cost: usize,
    _lease: Option<Lease>,
}
enum Item {
    Source(Arc<SourceEvent>),
    Gap(ReaderGap),
}
impl Queued {
    fn preparation(&self) -> HostResult<(usize, usize)> {
        let raw = match &self.item {
            Item::Source(event) => event.payload_bytes().len(),
            Item::Gap(_) => 0,
        };
        let payload_length = ring::base64_len(raw)?;
        let reserve = self
            .cost
            .checked_sub(raw)
            .and_then(|meta| meta.checked_mul(4))
            .and_then(|bytes| bytes.checked_add(8192))
            .and_then(|bytes| bytes.checked_add(payload_length))
            .ok_or_else(limit)?;
        Ok((payload_length, reserve))
    }
}

enum PreparationLease {
    Ready(Lease),
    AwaitAck,
    Retry,
}
impl PreparedRawBatch {
    pub(crate) fn mark_written(self: &Arc<Self>) -> HostResult<()> {
        let Some(reader) = self.reader.upgrade() else {
            return Ok(());
        };
        let mut state = reader.state.lock().map_err(|_| busy())?;
        // A replay may finish after the first copy was acknowledged and released.
        if !state.closed && state.credit.previous().position < self.batch().cursor.position {
            commit_sent(&mut state, self)?;
        }
        drop(state);
        reader.notify.notify_waiters();
        Ok(())
    }
    pub(crate) fn delivery_liveness(&self) -> tokio::sync::watch::Receiver<bool> {
        self.liveness.clone()
    }
    pub fn batch(&self) -> &RawBatch {
        match &self.frame.body {
            IpcMessage::RawBatch { batch } => batch,
            _ => unreachable!(),
        }
    }
    /// 精确的 RawBatch JSON 字节数，供录制预算和读者额度共用。
    pub(crate) fn encoded_batch_len(&self) -> usize {
        self.bytes
    }
    pub(crate) fn frame(&self) -> &WireFrame {
        &self.frame
    }
    pub(crate) fn delivery_lease(&self) -> HostResult<RawMemoryLease> {
        let delivery = self.delivery.as_ref().ok_or_else(invalid)?;
        if let Some(reserved) = delivery.reservation.lock().map_err(|_| busy())?.take() {
            return Ok(reserved);
        }
        // 重放也在入队前取得本次输出预算，不让 writer 在开始交付后再竞争内存。
        self.reservation.budget.take(delivery.bytes)
    }
}
impl ReaderState {
    fn check_open(&self) -> HostResult<bool> {
        if let Some(error) = &self.error {
            return Err(error.clone());
        }
        Ok(!self.closed)
    }
    fn discard_front(&mut self, source: &SourceInner, missing: &mut Option<ReaderGap>) -> bool {
        let Some(old) = self.queue.pop_front() else {
            return false;
        };
        self.logical -= old.cost;
        let gap = match old.item {
            Item::Gap(gap) => gap,
            Item::Source(old) => gap_for(source, &old),
        };
        merge_gap(missing, gap);
        true
    }
    fn discard_for_preparation(&mut self, source: &SourceInner) -> bool {
        let mut missing = None;
        if self
            .queue
            .front()
            .is_some_and(|front| matches!(front.item, Item::Gap(_)))
        {
            if self.queue.len() == 1 {
                return false;
            }
            self.discard_front(source, &mut missing);
        }
        self.discard_front(source, &mut missing);
        if let Some(gap) = missing {
            self.prepend_gap(gap);
            return true;
        }
        false
    }
    fn prepend_gap(&mut self, gap: ReaderGap) {
        self.logical += GAP_RESERVATION_BYTES;
        self.queue.push_front(Queued {
            item: Item::Gap(gap),
            cost: GAP_RESERVATION_BYTES,
            _lease: None,
        });
    }
    fn end(&mut self, error: Option<HostError>) {
        if self.closed {
            return;
        }
        self.closed = true;
        self.liveness.send_replace(false);
        self.error = error;
        self.queue.clear();
        self.logical = 0;
        self.pending = None;
        self.queued = false;
        self.replay.clear();
        self.credit.clear();
        self.reservation = None;
        self.permit = None;
    }
}
impl ReaderInner {
    pub(crate) fn reclaim_through(&self, seq: u64) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        // 源事件按序追加，只有队首可能有一个合并缺口。淘汰较旧的源事件时无需扫描整条队列。
        let first = state.queue.iter().find_map(|queued| match &queued.item {
            Item::Source(event) => Some(event.seq),
            Item::Gap(_) => None,
        });
        if state.closed || first.is_none_or(|first| first > seq) {
            return;
        }
        if self.policy != OverflowPolicy::DropWithGap {
            state.end(Some(overflow()));
        } else {
            let mut missing = None;
            while state
                .queue
                .front()
                .is_some_and(|queued| match &queued.item {
                    Item::Source(event) => event.seq <= seq,
                    Item::Gap(_) => true,
                })
            {
                state.discard_front(&self.source, &mut missing);
            }
            if let Some(gap) = missing {
                state.prepend_gap(gap);
            }
        }
        let ended = state.closed;
        drop(state);
        self.notify.notify_waiters();
        if ended {
            self.ended.notify_waiters();
        }
    }
    pub(crate) fn is_open(&self) -> bool {
        self.state
            .lock()
            .map(|state| !state.closed)
            .unwrap_or(false)
    }
    pub(crate) fn offer(&self, event: Arc<SourceEvent>) {
        if let Ok(mut state) = self.state.lock() {
            if state.closed {
                return;
            }
            let cost = event.cost;
            let mut missing: Option<ReaderGap> = None;
            loop {
                let fits =
                    state
                        .logical
                        .saturating_add(cost)
                        .saturating_add(if missing.is_some() {
                            GAP_RESERVATION_BYTES
                        } else {
                            0
                        })
                        <= self.queue_limit;
                if let Some(lease) = fits.then(|| self.budget.take(1024).ok()).flatten() {
                    if let Some(gap) = missing {
                        state.prepend_gap(gap);
                    }
                    state.logical += cost;
                    state.queue.push_back(Queued {
                        item: Item::Source(event),
                        cost,
                        _lease: Some(lease),
                    });
                    break;
                }
                if self.policy != OverflowPolicy::DropWithGap {
                    state.end(Some(overflow()));
                    self.notify.notify_waiters();
                    self.ended.notify_waiters();
                    return;
                }
                if !state.discard_front(&self.source, &mut missing) {
                    // 未确认帧不能回收；丢弃本次未交付事件，并用预留的缺口空间合并。
                    merge_gap(&mut missing, gap_for(&self.source, &event));
                    if let Some(gap) = missing {
                        state.prepend_gap(gap);
                    }
                    break;
                }
            }
        }
        self.notify.notify_waiters();
    }
    pub(super) fn is_capture(&self) -> bool {
        !self.ipc_delivery
    }
    pub(super) fn drain_capture(&self, error: HostError) {
        if let Ok(mut state) = self.state.lock() {
            state.drain_error = Some(error);
        }
        self.notify.notify_waiters();
    }
    pub(crate) fn end(&self, error: Option<HostError>) {
        if let Ok(mut state) = self.state.lock() {
            state.end(error)
        }
        self.notify.notify_waiters();
        self.ended.notify_waiters();
    }
    fn reserve_preparation(
        &self,
        state: &mut ReaderState,
        bytes: usize,
    ) -> HostResult<PreparationLease> {
        match self.budget.take(bytes) {
            Ok(lease) => Ok(PreparationLease::Ready(lease)),
            // 已发送批次仍由 ACK 释放，排队压力不能改写这些批次。
            Err(_) if !state.replay.is_empty() => Ok(PreparationLease::AwaitAck),
            Err(_)
                if self.policy == OverflowPolicy::DropWithGap
                    && state.discard_for_preparation(&self.source) =>
            {
                Ok(PreparationLease::Retry)
            }
            Err(error) => {
                let error = if state
                    .queue
                    .front()
                    .is_some_and(|front| matches!(front.item, Item::Gap(_)))
                {
                    overflow()
                } else {
                    error
                };
                state.end(Some(error.clone()));
                self.ended.notify_waiters();
                Err(error)
            }
        }
    }
    // 只尝试已到达的下一条 RX。预算不足就保留单条，不为凑批等待或淘汰队首。
    fn pair_capture_rx(
        &self,
        state: &ReaderState,
        batch: &mut RawBatch,
        first_payload: usize,
    ) -> HostResult<Option<(Lease, usize)>> {
        let mut queue = state.queue.iter();
        let (Some(first), Some(second)) = (queue.next(), queue.next()) else {
            return Ok(None);
        };
        let (Item::Source(a), Item::Source(b)) = (&first.item, &second.item) else {
            return Ok(None);
        };
        if !matches!(a.payload, SourcePayload::Rx { .. })
            || !matches!(b.payload, SourcePayload::Rx { .. })
        {
            return Ok(None);
        }
        let (payload, reserve) = second.preparation()?;
        let max = self
            .batch_limit
            .min(self.queue_limit)
            .min(usize::try_from(state.credit.available()).unwrap_or(usize::MAX));
        let Some(total) = first_payload.checked_add(payload).filter(|n| *n <= max) else {
            return Ok(None);
        };
        let Ok(extra) = self.budget.take(reserve) else {
            return Ok(None);
        };
        batch.items.push(StreamItem::Source {
            event: Box::new(b.wire_without_bytes(&self.source)?),
        });
        batch.cursor.position = b.seq.into();
        match ring::json_len_with_payload(batch, total, max) {
            Ok(length) => Ok(Some((extra, length))),
            Err(_) => {
                batch.items.pop();
                batch.cursor.position = a.seq.into();
                Ok(None)
            }
        }
    }

    async fn authorize(&self) -> HostResult<()> {
        let auth = self.auth.clone();
        let actor = self.actor.clone();
        let target = self.source.target.clone();
        let stamp = self.stamp.clone();
        let result = tokio::task::spawn_blocking(move || {
            let authorization = auth.snapshot(&actor)?;
            if let Some(stamp) = stamp {
                authorization.validate_grants(&stamp)?;
            }
            authorization.require("content.read", &target)
        })
        .await
        .map_err(|_| busy())?;
        if let Err(error) = &result {
            self.end(Some(error.clone()));
        }
        result
    }
}
impl RawSubscription {
    pub fn id(&self) -> &Id {
        &self.0.id
    }
    pub fn target(&self) -> &Target {
        &self.0.source.target
    }
    pub fn close(&self) {
        self.0.end(None);
    }
    // 与源故障按相同锁序划定停止边界。主动停止不等未决写入，也不能覆盖已知故障。
    pub(crate) fn stop_capture(&self) -> HostResult<()> {
        let source = self.0.source.state.lock().map_err(|_| busy())?;
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        let error = state
            .error
            .as_ref()
            .or(state.drain_error.as_ref())
            .or(source.capture_failure.as_ref())
            .cloned();
        state.end(error.clone());
        drop(state);
        drop(source);
        self.0.notify.notify_waiters();
        self.0.ended.notify_waiters();
        error.map_or(Ok(()), Err)
    }
    pub async fn try_next(&self) -> HostResult<Option<Arc<PreparedRawBatch>>> {
        self.0.authorize().await?;
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        if !state.check_open()? {
            return Ok(None);
        }
        if let Some(batch) = &state.pending {
            return Ok((!state.queued).then(|| batch.clone()));
        }
        if state.credit.available() == 0 {
            return Ok(None);
        }
        loop {
            let Some(front) = state.queue.front() else {
                if let Some(error) = &state.drain_error {
                    return Err(error.clone());
                }
                return Ok(None);
            };
            // 源字节由环持有。准备批次只分配一份 Base64，元数据与暂存仍按原上限预留。
            let (payload_length, reserve) = front.preparation()?;
            let reservation = state.reservation.as_ref().ok_or_else(busy)?.clone();
            let lease = match self.0.reserve_preparation(&mut state, reserve)? {
                PreparationLease::Ready(lease) => lease,
                PreparationLease::AwaitAck => return Ok(None),
                PreparationLease::Retry => continue,
            };
            let front = state.queue.front().ok_or_else(busy)?;
            let (item, position) = match &front.item {
                Item::Source(event) => (
                    StreamItem::Source {
                        event: Box::new(event.wire_without_bytes(&self.0.source)?),
                    },
                    event.seq,
                ),
                Item::Gap(gap) => (
                    StreamItem::ReaderGap { gap: gap.clone() },
                    gap.missing_event_range.end.get() - 1,
                ),
            };
            let mut batch = RawBatch {
                subscription_id: self.0.id.clone(),
                cursor: Cursor {
                    position: position.into(),
                    ..state.credit.previous()
                },
                previous_cursor: state.credit.previous(),
                items: vec![item],
            };
            let max_bytes = self.0.batch_limit.min(self.0.queue_limit);
            let mut length = match fit_batch(&mut batch, payload_length, max_bytes) {
                Ok(length) => length,
                Err(error) => {
                    state.end(Some(error.clone()));
                    self.0.ended.notify_waiters();
                    return Err(error);
                }
            };
            if length as u64 > state.credit.available() {
                return Ok(None);
            }
            let extra = if !self.0.ipc_delivery
                && let Some((lease, paired_length)) =
                    self.0.pair_capture_rx(&state, &mut batch, payload_length)?
            {
                length = paired_length;
                Some(lease)
            } else {
                None
            };
            let count = batch.items.len();
            let mut frame = WireFrame {
                request_id: self.0.request_id.clone(),
                channel: IpcChannel::Raw,
                body: IpcMessage::RawBatch {
                    batch: Box::new(batch),
                },
            };
            // 录制直接消费 RawBatch，入队前另付捕获预算，无需编码 IPC 帧。
            let delivery = if self.0.ipc_delivery {
                // Base64 字符不会被 JSON 转义。只计数空正文的帧，再加上精确的 Base64 长度。
                let bytes = encoded_length(
                    &frame,
                    MAX_FRAME_BYTES
                        .checked_sub(payload_length)
                        .ok_or_else(limit)?,
                )?
                .checked_add(payload_length)
                .and_then(|bytes| bytes.checked_mul(2))
                // 保留原有编码分配余量和 IPC 槽位计费；容量仍来自同一 reader 预算。
                .and_then(|bytes| bytes.checked_add(256 + 1024))
                .ok_or_else(limit)?;
                let reserved = match self.0.reserve_preparation(&mut state, bytes)? {
                    PreparationLease::Ready(delivery) => delivery,
                    PreparationLease::AwaitAck => return Ok(None),
                    PreparationLease::Retry => continue,
                };
                Some(IpcDelivery {
                    bytes,
                    reservation: Mutex::new(Some(reserved)),
                })
            } else {
                None
            };
            let IpcMessage::RawBatch { batch } = &mut frame.body else {
                unreachable!();
            };
            for (queued, item) in state.queue.iter().zip(&mut batch.items) {
                match (&queued.item, item) {
                    (Item::Source(event), StreamItem::Source { event: wire }) => {
                        event.fill_payload(wire)?
                    }
                    (Item::Gap(_), StreamItem::ReaderGap { .. }) => {}
                    _ => unreachable!(),
                }
            }
            let prepared = Arc::new(PreparedRawBatch {
                frame,
                bytes: length,
                _leases: (lease, extra),
                delivery,
                reservation,
                stamp: self.0.stamp.clone(),
                liveness: state.liveness.subscribe(),
                reader: Arc::downgrade(&self.0),
            });
            for _ in 0..count {
                let popped = state.queue.pop_front().ok_or_else(busy)?;
                state.logical -= popped.cost;
            }
            state.pending = Some(prepared.clone());
            return Ok(Some(prepared));
        }
    }
    pub async fn next(&self) -> HostResult<Option<Arc<PreparedRawBatch>>> {
        loop {
            let notified = self.0.notify.notified();
            if let Some(batch) = self.try_next().await? {
                return Ok(Some(batch));
            }
            // 空读后、等待通知前也可能发生撤权或溢出，不能当作正常关闭。
            if !self.0.state.lock().map_err(|_| busy())?.check_open()? {
                return Ok(None);
            }
            notified.await;
        }
    }
    /// 内部录制没有 IPC 重放。最终验权后只允许同步、非阻塞地转交当前批次。
    pub(crate) fn admit_capture(
        &self,
        prepared: Arc<PreparedRawBatch>,
        enqueue: impl FnOnce(Vec<StreamItem>) -> HostResult<()>,
    ) -> HostResult<()> {
        if self.0.ipc_delivery {
            return Err(invalid());
        }
        let stamp = self.0.stamp.as_ref().ok_or_else(|| {
            HostError::new(
                "PERMISSION_DENIED",
                "Capture requires bound recording grants",
            )
        })?;
        self.0
            .auth
            .commit_grant_stamp(stamp, || {
                let mut state = self.0.state.lock().map_err(|_| busy())?;
                if !state.check_open()? {
                    return Err(invalid());
                }
                if !state
                    .pending
                    .as_ref()
                    .is_some_and(|batch| Arc::ptr_eq(batch, &prepared))
                {
                    return Err(invalid());
                }
                state.pending = None;
                let prepared = Arc::try_unwrap(prepared).map_err(|_| invalid())?;
                let IpcMessage::RawBatch { batch } = prepared.frame.body else {
                    unreachable!();
                };
                // 写队列已预留独立预算。提交失败时不能推进游标或归还额度。
                enqueue(batch.items)?;
                state.credit.consume(batch.cursor, prepared.bytes as u64)
            })
            // 录制交接出错即终止该读者，释放授权锁后再清理积压和唤醒等待者。
            .inspect_err(|error| self.0.end(Some(error.clone())))
    }
    pub fn mark_sent(&self, batch: &Arc<PreparedRawBatch>) -> HostResult<()> {
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        commit_sent(&mut state, batch)?;
        drop(state);
        self.0.notify.notify_waiters();
        Ok(())
    }
    pub fn replay(&self, cursor: &Cursor) -> HostResult<Arc<PreparedRawBatch>> {
        self.0
            .state
            .lock()
            .map_err(|_| busy())?
            .replay
            .iter()
            .find(|batch| &batch.batch().cursor == cursor)
            .cloned()
            .ok_or_else(invalid)
    }
    pub fn deliver(
        &self,
        context: &crate::ipc::ConnectionContext,
        batch: &Arc<PreparedRawBatch>,
    ) -> HostResult<()> {
        let mut state = self.0.state.lock().map_err(|_| busy())?;
        if state.closed {
            return Err(state.error.clone().unwrap_or_else(invalid));
        }
        let replay = state.replay.iter().any(|sent| Arc::ptr_eq(sent, batch));
        if !state
            .pending
            .as_ref()
            .is_some_and(|pending| Arc::ptr_eq(pending, batch))
            && !replay
        {
            return Err(invalid());
        }
        if !replay && state.queued {
            return Ok(());
        }
        context.emit_raw(batch.clone(), self.target().clone())?;
        if !replay {
            state.queued = true;
        }
        Ok(())
    }
}
fn fit_batch(batch: &mut RawBatch, payload_bytes: usize, max_bytes: usize) -> HostResult<usize> {
    match ring::json_len_with_payload(batch, payload_bytes, max_bytes) {
        Ok(length) => Ok(length),
        Err(error) => {
            let [StreamItem::ReaderGap { gap }] = batch.items.as_mut_slice() else {
                return Err(error);
            };
            // 只精简本次待投递的副本。原队列要保留完整范围，供等待额度期间继续合并。
            if gap.missing_byte_ranges.take().is_none() {
                return Err(overflow());
            }
            json_len(batch, max_bytes).map_err(|_| overflow())
        }
    }
}
fn commit_sent(state: &mut ReaderState, batch: &Arc<PreparedRawBatch>) -> HostResult<()> {
    if state.closed {
        return Err(state.error.clone().unwrap_or_else(invalid));
    }
    if state.replay.iter().any(|sent| Arc::ptr_eq(sent, batch)) {
        return Ok(());
    }
    if !state
        .pending
        .as_ref()
        .is_some_and(|pending| Arc::ptr_eq(pending, batch))
    {
        return Err(invalid());
    }
    state.credit.sent(
        batch.batch().cursor.clone(),
        batch.encoded_batch_len() as u64,
    )?;
    state.replay.push_back(batch.clone());
    state.pending = None;
    state.queued = false;
    Ok(())
}
impl StreamHub {
    pub async fn subscribe(
        &self,
        actor: &AuthenticatedActor,
        params: StreamSubscribeParams,
    ) -> HostResult<RawSubscription> {
        self.subscribe_reader(actor, params, None).await
    }
    pub(crate) async fn subscribe_capture(
        &self,
        actor: &AuthenticatedActor,
        params: StreamSubscribeParams,
        destination: Target,
    ) -> HostResult<RawSubscription> {
        self.subscribe_reader(actor, params, Some(destination))
            .await
    }
    async fn subscribe_reader(
        &self,
        actor: &AuthenticatedActor,
        params: StreamSubscribeParams,
        recording_destination: Option<Target>,
    ) -> HostResult<RawSubscription> {
        let queue = usize::try_from(params.queue_bytes.get()).map_err(|_| invalid())?;
        if queue == 0
            || queue > self.inner.limits.reader_bytes
            || params.initial_credit_bytes.get() > queue as u64
        {
            return Err(invalid());
        }
        if params.overflow_policy == OverflowPolicy::FlowControl {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "Backend flow control requires explicit support and permission",
            ));
        }
        let source = self
            .inner
            .sources
            .lock()
            .map_err(|_| busy())?
            .get(&params.scope_id)
            .cloned()
            .ok_or_else(invalid)?;
        if params.after.host_id != source.identity.host_id
            || params.after.instance_epoch != source.identity.instance_epoch
            || params.after.scope_id != source.scope
        {
            return Err(invalid());
        }
        let changes = self.inner.auth.subscribe_changes();
        let auth = self.inner.auth.clone();
        let check_actor = actor.clone();
        let target = source.target.clone();
        let ipc_delivery = recording_destination.is_none();
        let stamp = tokio::task::spawn_blocking(move || {
            let authorization = auth.snapshot(&check_actor)?;
            if let Some(destination) = recording_destination {
                return authorization
                    .capture_recording_grants(&target, &destination)
                    .map(Some);
            }
            let stamp = authorization.capture_grants();
            authorization.require("content.read", &target)?;
            if let Some(stamp) = &stamp {
                authorization.validate_grants(stamp)?;
            }
            Ok::<_, HostError>(stamp)
        })
        .await
        .map_err(|_| busy())??;
        let mut readers = self.inner.readers.lock().map_err(|_| busy())?;
        readers.retain(|_, reader| {
            reader.upgrade().is_some_and(|reader| {
                reader
                    .state
                    .lock()
                    .map(|state| !state.closed)
                    .unwrap_or(false)
            })
        });
        let permit = self.reader_permit()?;
        let global = self.inner.reader_budget.take(queue)?;
        let budget = Budget::new(queue);
        let reservation = Arc::new(ReaderReservation {
            _metadata: budget.take(4096)?,
            _gap: budget.take(GAP_RESERVATION_BYTES)?,
            _global: global,
            budget: budget.clone(),
        });
        let id = Id::try_from(uuid::Uuid::new_v4().to_string().as_str())?;
        let reader = Arc::new(ReaderInner {
            id: id.clone(),
            request_id: new_request_id(),
            source: source.clone(),
            actor: actor.clone(),
            auth: self.inner.auth.clone(),
            stamp,
            policy: params.overflow_policy,
            ipc_delivery,
            queue_limit: queue,
            batch_limit: self.inner.limits.batch_bytes,
            budget,
            state: Mutex::new(ReaderState {
                queue: LinkedList::new(),
                logical: 0,
                pending: None,
                queued: false,
                replay: LinkedList::new(),
                credit: CreditBook::new(
                    params.after.clone(),
                    queue as u64,
                    params.initial_credit_bytes.get(),
                )?,
                closed: false,
                error: None,
                drain_error: None,
                reservation: Some(reservation),
                permit: Some(permit),
                liveness: tokio::sync::watch::channel(true).0,
            }),
            notify: tokio::sync::Notify::new(),
            ended: Arc::new(tokio::sync::Notify::new()),
        });
        let mut state = source.state.lock().map_err(|_| busy())?;
        if state.closed {
            return Err(HostError::new("EPOCH_MISMATCH", "Raw source is closed"));
        }
        let oldest = state.oldest();
        let start = params
            .after
            .position
            .get()
            .checked_add(1)
            .ok_or_else(invalid)?;
        if start < oldest {
            return Err(expired(&source, oldest));
        }
        if start > state.next {
            return Err(invalid());
        }
        // 跟到最新位置的订阅无需扫描历史。回填按顺序逐条入队，不复制整段。
        if start < state.next {
            for event in state.ring.iter().skip((start - oldest) as usize) {
                reader.offer(event.clone());
            }
        }
        state
            .readers
            .retain(|reader| reader.upgrade().is_some_and(|reader| reader.is_open()));
        state.readers.push(Arc::downgrade(&reader));
        readers.insert(id, Arc::downgrade(&reader));
        drop(state);
        drop(readers);
        monitor(Arc::downgrade(&reader), changes);
        Ok(RawSubscription(reader))
    }
    pub async fn credit(
        &self,
        actor: &AuthenticatedActor,
        params: StreamCreditParams,
    ) -> HostResult<StreamCreditResult> {
        let reader = self
            .inner
            .readers
            .lock()
            .map_err(|_| busy())?
            .get(&params.subscription_id)
            .and_then(Weak::upgrade)
            .ok_or_else(invalid)?;
        if actor.id() != reader.actor.id() || actor.client_id() != reader.actor.client_id() {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Reader belongs to another actor",
            ));
        }
        reader.authorize().await?;
        let mut state = reader.state.lock().map_err(|_| busy())?;
        if state.closed {
            return Err(state.error.clone().unwrap_or_else(invalid));
        }
        let result = state
            .credit
            .grant(&params.ack_cursor, params.granted_bytes_total.get())?;
        while state
            .replay
            .front()
            .is_some_and(|batch| batch.batch().cursor.position <= params.ack_cursor.position)
        {
            state.replay.pop_front();
        }
        drop(state);
        reader.notify.notify_waiters();
        Ok(result)
    }
}
fn monitor(reader: Weak<ReaderInner>, mut changes: tokio::sync::watch::Receiver<U64>) {
    tokio::spawn(async move {
        loop {
            let Some(current) = reader.upgrade() else {
                return;
            };
            if current.state.lock().map(|s| s.closed).unwrap_or(true) {
                return;
            }
            let auth = current.auth.clone();
            let stamp = current.stamp.clone();
            let ended = current.ended.clone();
            let closed = ended.notified();
            drop(current);
            tokio::select! {
                value=changes.changed()=>{if value.is_err(){return}},
                _=closed=>{return},
                _=auth.wait_grant_expiry(stamp.as_ref())=>{},
            }
            let Some(current) = reader.upgrade() else {
                return;
            };
            if current.authorize().await.is_err() {
                return;
            }
        }
    });
}
impl Drop for ReaderInner {
    fn drop(&mut self) {
        if let Ok(state) = self.state.get_mut() {
            state.liveness.send_replace(false);
        }
        self.ended.notify_waiters();
    }
}
fn gap_for(source: &SourceInner, event: &SourceEvent) -> ReaderGap {
    let range = match &event.payload {
        SourcePayload::Rx { start, end, .. } if start < end => Some(DirectionalRange {
            direction: Direction::Rx,
            start: (*start).into(),
            end: (*end).into(),
        }),
        SourcePayload::Intent { start, end, .. } => Some(DirectionalRange {
            direction: Direction::Tx,
            start: (*start).into(),
            end: (*end).into(),
        }),
        _ => None,
    };
    ReaderGap {
        host_id: source.identity.host_id.clone(),
        instance_epoch: source.identity.instance_epoch,
        session_id: source.key.session_id.clone(),
        session_epoch: source.key.session_epoch,
        reason: ReaderGapReason::ReaderOverflow,
        missing_event_range: ByteRange {
            start: event.seq.into(),
            end: (event.seq + 1).into(),
        },
        missing_byte_ranges: Some(range.into_iter().collect()),
    }
}
fn merge_gap(current: &mut Option<ReaderGap>, next: ReaderGap) {
    if let Some(gap) = current {
        gap.missing_event_range.end = next.missing_event_range.end;
        match (&mut gap.missing_byte_ranges, next.missing_byte_ranges) {
            (Some(ranges), Some(next)) => {
                for range in next {
                    if let Some(old) = ranges
                        .iter_mut()
                        .rev()
                        .find(|old| old.direction == range.direction)
                        && old.end == range.start
                    {
                        old.end = range.end;
                        continue;
                    }
                    // 脱敏区间没有公开 TX 意图，不能横跨它合并。分段超出预留空间
                    // 时只报告精确的事件缺口，不再声称掌握完整字节范围。
                    let fixed = size_of::<Queued>()
                        + size_of::<[usize; 2]>() // 双向链表节点的前后指针
                        + gap.host_id.as_str().len()
                        + gap.session_id.as_str().len();
                    if fixed + (ranges.len() + 1) * size_of::<DirectionalRange>()
                        > GAP_RESERVATION_BYTES
                    {
                        gap.missing_byte_ranges = None;
                        return;
                    }
                    ranges.reserve_exact(1);
                    ranges.push(range);
                }
            }
            _ => gap.missing_byte_ranges = None,
        }
    } else {
        *current = Some(next)
    }
}
fn overflow() -> HostError {
    HostError::new("READER_OVERFLOW", "Raw reader exceeded its queue budget")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{Harness, id};

    async fn open_reader(
        harness: &Harness,
        window: u64,
        overflow_policy: OverflowPolicy,
    ) -> (Target, StreamSource, RawSubscription, SourceMeta) {
        let target = harness.open("raw-reader").await;
        subscribe(
            harness,
            harness.host.streams(),
            target,
            window,
            overflow_policy,
        )
        .await
    }

    async fn subscribe(
        harness: &Harness,
        streams: &StreamHub,
        target: Target,
        window: u64,
        overflow_policy: OverflowPolicy,
    ) -> (Target, StreamSource, RawSubscription, SourceMeta) {
        let source = StreamSource(streams.target_source(&target).unwrap());
        let after = streams.current_cursor(&target).unwrap();
        let reader = streams
            .subscribe(
                &harness.actor,
                StreamSubscribeParams {
                    scope_id: after.scope_id.clone(),
                    after,
                    queue_bytes: window.into(),
                    initial_credit_bytes: window.into(),
                    overflow_policy,
                },
            )
            .await
            .unwrap();
        let meta = crate::device::sessions::source_meta(
            &harness.store.identity().unwrap(),
            harness.clock.as_ref(),
            0.into(),
        );
        (target, source, reader, meta)
    }

    fn bounded_hub(h: &Harness, target: &Target, batch_bytes: usize) -> StreamHub {
        let hub = StreamHub::new(
            h.store.identity().unwrap(),
            h.auth.clone(),
            StreamLimits {
                batch_bytes,
                ..StreamLimits::default()
            },
        );
        register_source(&hub, target);
        hub
    }

    fn register_source(hub: &StreamHub, target: &Target) -> StreamSource {
        hub.register_source(
            StreamKey {
                session_id: target.id.clone(),
                session_epoch: target.session_epoch.unwrap(),
            },
            target.clone(),
        )
        .unwrap()
    }

    #[tokio::test]
    async fn reader_gap_excludes_redacted_tx_and_empty_rx_from_lost_bytes() {
        let h = Harness::new().await;
        let (target, source, reader, meta) =
            open_reader(&h, 65_536, OverflowPolicy::DropWithGap).await;
        let before = h.host.streams().current_cursor(&target).unwrap();
        h.send(&target).await;
        source.append_redacted_tx(meta.clone(), 3).unwrap();
        h.send(&target).await;
        source
            .append_rx(
                meta.clone(),
                Arc::from([]),
                Some(MessageFragment {
                    message_id: id("empty"),
                    message_type: "binary".into(),
                    fragment_offset: 0.into(),
                    message_length: 0.into(),
                }),
            )
            .unwrap();
        // 单条控制记录的内存超过本读者队列，迫使整段未读事件合并成一个缺口。
        let control =
            serde_json::from_value(serde_json::json!({"data": "x".repeat(4096)})).unwrap();
        let last = source
            .append_boundary(meta, SourceBoundary::Control(control))
            .unwrap();
        let prepared = reader.try_next().await.unwrap().unwrap();
        let batch = prepared.batch();
        let StreamItem::ReaderGap { gap } = &batch.items[0] else {
            panic!("expected reader gap")
        };
        assert_eq!(batch.previous_cursor, before);
        assert_eq!(batch.cursor.position, last);
        assert_eq!(
            gap.missing_event_range.start,
            before.position.checked_next().unwrap()
        );
        assert_eq!(gap.missing_event_range.end, last.checked_next().unwrap());
        let tx = |start: u64, end: u64| DirectionalRange {
            direction: Direction::Tx,
            start: start.into(),
            end: end.into(),
        };
        assert_eq!(gap.missing_byte_ranges, Some(vec![tx(0, 5), tx(8, 13)]));
    }

    fn append_disjoint_tx(source: &StreamSource, meta: &SourceMeta, count: usize) {
        for _ in 0..count {
            let intent = source
                .append_tx_intent(meta.clone(), id("public"), Arc::from([1]))
                .unwrap();
            source
                .complete_tx(
                    &intent,
                    meta.clone(),
                    TxSettlement {
                        outcome: TxOutcome::Accepted,
                        accepted_ranges: vec![ByteRange {
                            start: 0.into(),
                            end: 1.into(),
                        }],
                        unknown_ranges: vec![],
                        backend_error: None,
                    },
                )
                .unwrap();
            source.append_redacted_tx(meta.clone(), 1).unwrap();
        }
    }

    #[tokio::test]
    async fn reader_gap_keeps_its_event_extent_if_disjoint_tx_ranges_exhaust_the_reservation() {
        let h = Harness::new().await;
        let (target, source, reader, meta) =
            open_reader(&h, 65_536, OverflowPolicy::DropWithGap).await;
        let before = h.host.streams().current_cursor(&target).unwrap();
        append_disjoint_tx(
            &source,
            &meta,
            GAP_RESERVATION_BYTES / size_of::<DirectionalRange>() + 1,
        );
        let last = h.host.streams().current_cursor(&target).unwrap();
        reader.0.reclaim_through(last.position.get());
        let prepared = reader.try_next().await.unwrap().unwrap();
        let batch = prepared.batch();
        let StreamItem::ReaderGap { gap } = &batch.items[0] else {
            panic!("expected reader gap")
        };
        assert_eq!(batch.previous_cursor, before);
        assert_eq!(batch.cursor, last);
        assert_eq!(
            gap.missing_event_range.start,
            before.position.checked_next().unwrap()
        );
        assert_eq!(
            gap.missing_event_range.end,
            last.position.checked_next().unwrap()
        );
        assert!(gap.missing_byte_ranges.is_none());
    }

    #[tokio::test]
    async fn reader_gap_omits_only_oversized_byte_ranges_with_a_small_batch_limit() {
        let h = Harness::new().await;
        let target = h.open("small-batch").await;
        let hub = bounded_hub(&h, &target, 1024);
        let (target, source, reader, meta) =
            subscribe(&h, &hub, target, 65_536, OverflowPolicy::DropWithGap).await;
        append_disjoint_tx(&source, &meta, 16);
        let last = hub.current_cursor(&target).unwrap();
        reader.0.reclaim_through(last.position.get());
        {
            let state = reader.0.state.lock().unwrap();
            let Item::Gap(gap) = &state.queue.front().unwrap().item else {
                panic!("expected reader gap")
            };
            assert_eq!(gap.missing_byte_ranges.as_ref().unwrap().len(), 16);
        }
        source.append_rx(meta, Arc::from([1]), None).unwrap();
        let next = hub.current_cursor(&target).unwrap();
        let prepared = reader.try_next().await.unwrap().unwrap();
        let batch = prepared.batch();
        let StreamItem::ReaderGap { gap } = &batch.items[0] else {
            panic!("expected reader gap")
        };
        assert_eq!(batch.previous_cursor, source.initial_cursor());
        assert_eq!(batch.cursor, last);
        assert_eq!(
            gap.missing_event_range,
            ByteRange {
                start: 1.into(),
                end: next.position
            }
        );
        assert!(gap.missing_byte_ranges.is_none());
        assert!(prepared.encoded_batch_len() <= 1024);
        assert_eq!(
            prepared.encoded_batch_len(),
            serde_json::to_vec(batch).unwrap().len()
        );
        reader.mark_sent(&prepared).unwrap();
        reader.0.reclaim_through(next.position.get());
        let remaining = reader.try_next().await.unwrap().unwrap();
        assert_eq!(remaining.batch().previous_cursor, last);
        assert_eq!(remaining.batch().cursor, next);
        let StreamItem::ReaderGap { gap } = &remaining.batch().items[0] else {
            panic!("expected reader gap")
        };
        assert_eq!(gap.missing_byte_ranges.as_ref().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn reader_gap_too_large_for_the_batch_limit_has_a_distinct_terminal_error() {
        let h = Harness::new().await;
        let target = h.open("tiny-batch").await;
        let hub = bounded_hub(&h, &target, 64);
        for (reclaim, expected) in [(true, "READER_OVERFLOW"), (false, "LIMIT_EXCEEDED")] {
            let (_, source, reader, meta) = subscribe(
                &h,
                &hub,
                target.clone(),
                65_536,
                OverflowPolicy::DropWithGap,
            )
            .await;
            source.append_rx(meta, Arc::from([1]), None).unwrap();
            if reclaim {
                reader
                    .0
                    .reclaim_through(hub.current_cursor(&target).unwrap().position.get());
            }
            let error = reader.try_next().await.err().expect("oversized batch");
            assert_eq!(error.code, expected);
            assert!(!reader.0.is_open());
            assert_eq!(hub.memory_usage().reader_bytes, 0);
        }
    }

    #[tokio::test]
    async fn reader_gap_reclaims_only_the_expired_prefix_behind_a_pending_gap() {
        let h = Harness::new().await;
        let (target, source, reader, meta) =
            open_reader(&h, 65_536, OverflowPolicy::DropWithGap).await;
        let before = h.host.streams().current_cursor(&target).unwrap();
        for _ in 0..3 {
            source
                .append_rx(meta.clone(), Arc::from([1]), None)
                .unwrap();
        }
        let first = before.position.get() + 1;
        reader.0.reclaim_through(first - 1);
        assert_eq!(reader.0.state.lock().unwrap().queue.len(), 3);
        reader.0.reclaim_through(first);
        reader.0.reclaim_through(first);
        assert_eq!(reader.0.state.lock().unwrap().queue.len(), 3);
        reader.0.reclaim_through(first + 1);
        let prepared = reader.try_next().await.unwrap().unwrap();
        let StreamItem::ReaderGap { gap } = &prepared.batch().items[0] else {
            panic!("expected reader gap")
        };
        assert_eq!(
            gap.missing_event_range,
            ByteRange {
                start: first.into(),
                end: (first + 2).into()
            }
        );
        assert_eq!(
            gap.missing_byte_ranges,
            Some(vec![DirectionalRange {
                direction: Direction::Rx,
                start: 0.into(),
                end: 2.into(),
            }])
        );
        reader.mark_sent(&prepared).unwrap();
        let remaining = reader.try_next().await.unwrap().unwrap();
        assert_eq!(remaining.batch().previous_cursor, prepared.batch().cursor);
        assert_eq!(remaining.batch().cursor.position.get(), first + 2);
        assert!(matches!(
            remaining.batch().items[0],
            StreamItem::Source { .. }
        ));
    }

    async fn assert_unread_rx(reader: &RawSubscription) {
        let prepared = reader.try_next().await.unwrap().unwrap();
        let StreamItem::Source { event } = &prepared.batch().items[0] else {
            panic!("expected the original RX event")
        };
        let RawPayload::Rx(rx) = &event.payload else {
            panic!("expected RX before any TX intent")
        };
        assert_eq!(rx.bytes_base64.as_str(), "AQ==");
    }

    #[tokio::test]
    async fn rejected_tx_reservation_preserves_unread_rx() {
        let h = Harness::new().await;
        let (_, source, reader, meta) = open_reader(&h, 1024 * 1024, OverflowPolicy::Stop).await;
        source
            .append_rx(meta.clone(), Arc::from([1]), None)
            .unwrap();
        // 两笔最大 TX 的结算预留已经超过单源预算，清空历史也无济于事。
        let bytes: Arc<[u8]> = vec![0; TX_MAX_BYTES].into();
        let reserve = || source.reserve_tx_intent(meta.clone(), bytes.clone());
        let first = reserve().unwrap();
        assert_eq!(reserve().err().unwrap().code, "LIMIT_EXCEEDED");
        let intent = source.commit_tx_intent(first, id("pending")).unwrap();
        assert_eq!(reserve().err().unwrap().code, "LIMIT_EXCEEDED");
        let write = intent.write_payload();
        source
            .complete_tx(
                &intent,
                meta.clone(),
                TxSettlement {
                    outcome: TxOutcome::Accepted,
                    accepted_ranges: vec![ByteRange {
                        start: 0.into(),
                        end: (TX_MAX_BYTES as u64).into(),
                    }],
                    unknown_ranges: vec![],
                    backend_error: None,
                },
            )
            .unwrap();
        drop(intent);
        assert_eq!(reserve().err().unwrap().code, "LIMIT_EXCEEDED");
        assert_unread_rx(&reader).await;
        drop(reader);
        // 后端释放最后一个引用后，正常滚动回收已结算的意图和回执。
        drop(write);
        reserve().unwrap();
    }

    #[tokio::test]
    async fn rejected_tx_reservation_preserves_unread_rx_under_global_pressure() {
        let h = Harness::new().await;
        let target = h.open("raw-reader").await;
        let hub = StreamHub::new(
            h.store.identity().unwrap(),
            h.auth.clone(),
            StreamLimits {
                total_source_bytes: StreamLimits::default().source_bytes,
                ..StreamLimits::default()
            },
        );
        register_source(&hub, &target);
        let other = register_source(&hub, &h.open("other-source").await);
        let (_, source, reader, meta) =
            subscribe(&h, &hub, target, 65_536, OverflowPolicy::DropWithGap).await;
        source
            .append_rx(meta.clone(), Arc::from([1]), None)
            .unwrap();
        let bytes: Arc<[u8]> = vec![0; TX_MAX_BYTES].into();
        let held = other
            .reserve_tx_intent(meta.clone(), bytes.clone())
            .unwrap();
        let reserve = || source.reserve_tx_intent(meta.clone(), bytes.clone());
        assert_eq!(reserve().err().unwrap().code, "LIMIT_EXCEEDED");
        assert_unread_rx(&reader).await;
        drop(held);
        reserve().unwrap();
    }

    #[tokio::test]
    async fn reader_gap_that_cannot_be_prepared_reports_reader_overflow() {
        let h = Harness::new().await;
        let (_, source, reader, meta) = open_reader(&h, 8192, OverflowPolicy::DropWithGap).await;
        source.append_rx(meta, Arc::from([1]), None).unwrap();
        let error = reader
            .try_next()
            .await
            .err()
            .expect("gap must not silently disappear");
        assert_eq!(error.code, "READER_OVERFLOW");
        assert_eq!(h.host.streams().memory_usage().reader_bytes, 0);
    }

    // 16 个录制来源平分 4 MiB 的上游订阅预算。
    const CAPTURE_WINDOW: u64 = 256 * 1024;

    async fn raw_and_capture(
        h: &Harness,
    ) -> (StreamSource, RawSubscription, RawSubscription, SourceMeta) {
        let destination = Target {
            host_id: h.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            id: h.host_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let operator = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        h.auth
            .authorize(
                &operator,
                AuthorizeParams {
                    client_id: h.actor.client_id().clone(),
                    permissions: vec!["workspace.modify".into()],
                    targets: vec![destination.clone()],
                    expires_at: None,
                },
            )
            .unwrap();
        let (target, source, raw, meta) =
            open_reader(h, CAPTURE_WINDOW, OverflowPolicy::Stop).await;
        let streams = h.host.streams();
        let after = streams.current_cursor(&target).unwrap();
        let capture = streams
            .subscribe_capture(
                &h.actor,
                StreamSubscribeParams {
                    scope_id: after.scope_id.clone(),
                    after,
                    queue_bytes: CAPTURE_WINDOW.into(),
                    initial_credit_bytes: CAPTURE_WINDOW.into(),
                    overflow_policy: OverflowPolicy::Stop,
                },
                destination,
            )
            .await
            .unwrap();
        (source, raw, capture, meta)
    }

    #[tokio::test]
    async fn rx_window_and_both_queues_share_the_ingress_allocation() {
        let h = Harness::new().await;
        let (source, raw, capture, meta) = raw_and_capture(&h).await;
        let bytes: Arc<[u8]> = vec![0xab; 12_000].into();
        source.append_rx(meta, bytes.clone(), None).unwrap();
        let page = {
            let state = source.0.state.lock().unwrap();
            let event = state.ring.back().unwrap();
            assert!(Arc::ptr_eq(&event.allocation.bytes, &bytes));
            state.collect_window(event.seq, event.seq + 1, Arc::clone)
        };
        // 编码前，分页、外部订阅和录制排队都只持有同一个源事件。
        for reader in [&raw, &capture] {
            let state = reader.0.state.lock().unwrap();
            let Item::Source(queued) = &state.queue.front().unwrap().item else {
                panic!("Expected queued RX");
            };
            assert!(Arc::ptr_eq(queued, &page[0]));
            assert_eq!(queued.payload_bytes().as_ptr(), bytes.as_ptr());
        }
    }

    #[tokio::test]
    async fn capture_reader_avoids_ipc_reservation_for_full_rx_chunks() {
        let h = Harness::new().await;
        let (source, raw, capture, meta) = raw_and_capture(&h).await;
        source
            .append_rx(meta, vec![0xff; 16_384].into(), None)
            .unwrap();
        let sent = raw.try_next().await.unwrap().unwrap();
        let recorded = capture.try_next().await.unwrap().unwrap();
        assert_eq!(recorded.batch().items, sent.batch().items);
        assert_eq!(
            recorded.encoded_batch_len(),
            serde_json::to_vec(recorded.batch()).unwrap().len()
        );
        assert_eq!(
            raw.0.budget.used(),
            capture.0.budget.used() + sent.delivery.as_ref().unwrap().bytes
        );
        assert!(recorded.delivery_lease().is_err());
    }

    #[tokio::test]
    async fn backend_fault_drains_only_capture_until_tx_settles() {
        let h = Harness::new().await;
        let (source, raw, capture, meta) = raw_and_capture(&h).await;
        let intent = source
            .append_tx_intent(meta.clone(), id("pending"), vec![1].into())
            .unwrap();
        let prepared = capture.next().await.unwrap().unwrap();
        let fault = HostError::new("BACKEND_DISCONNECTED", "peer left");
        source.fail_backend(fault.clone()).unwrap();
        assert_eq!(raw.try_next().await.err(), Some(fault.clone()));
        capture.admit_capture(prepared, |_| Ok(())).unwrap();
        assert!(capture.try_next().await.unwrap().is_none());
        source
            .complete_tx(
                &intent,
                meta,
                TxSettlement {
                    outcome: TxOutcome::Unknown,
                    accepted_ranges: vec![],
                    unknown_ranges: vec![ByteRange {
                        start: 0.into(),
                        end: 1.into(),
                    }],
                    backend_error: Some(fault.clone()),
                },
            )
            .unwrap();
        let tail = capture.next().await.unwrap().unwrap();
        capture.admit_capture(tail, |items| {
            assert!(matches!(items.as_slice(), [StreamItem::Source{event}] if matches!(event.payload,RawPayload::Tx(_))));
            Ok(())
        }).unwrap();
        assert_eq!(capture.next().await.err(), Some(fault));
        capture.close();
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn backend_fault_releases_capture_when_tx_reservation_is_abandoned() {
        let h = Harness::new().await;
        let (source, _, capture, meta) = raw_and_capture(&h).await;
        let reserved = source.reserve_tx_intent(meta, vec![1].into()).unwrap();
        let fault = HostError::new("BACKEND_DISCONNECTED", "peer left");
        source.fail_backend(fault.clone()).unwrap();
        assert!(capture.try_next().await.unwrap().is_none());
        drop(reserved);
        assert_eq!(capture.try_next().await.err(), Some(fault));
        capture.close();
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn backend_fault_and_capture_stop_preserve_the_first_boundary() {
        for fault_first in [false, true] {
            let h = Harness::new().await;
            let (source, _, capture, meta) = raw_and_capture(&h).await;
            let intent = source
                .append_tx_intent(meta, id("pending"), vec![1].into())
                .unwrap();
            let fault = HostError::new("BACKEND_DISCONNECTED", "peer left");
            if fault_first {
                source.fail_backend(fault.clone()).unwrap();
                assert_eq!(capture.stop_capture(), Err(fault));
            } else {
                capture.stop_capture().unwrap();
                source.fail_backend(fault).unwrap();
                assert!(capture.try_next().await.unwrap().is_none());
            }
            assert!(!capture.0.is_open());
            drop(intent);
            h.host.shutdown().await.unwrap();
        }
    }

    #[tokio::test]
    async fn empty_reader_keeps_the_failure_when_closed_before_waiting() {
        let h = Harness::new().await;
        let (_, raw, capture, _) = raw_and_capture(&h).await;
        assert!(capture.try_next().await.unwrap().is_none());
        capture.0.end(Some(overflow()));
        let state = capture.0.state.lock().unwrap();
        assert_eq!(state.check_open().unwrap_err().code, "READER_OVERFLOW");
        drop(state);
        raw.close();
        assert!(!raw.0.state.lock().unwrap().check_open().unwrap());
    }

    #[tokio::test]
    async fn capture_pairs_only_ready_rx_and_keeps_individual_payloads() {
        let h = Harness::new().await;
        let (source, raw, capture, meta) = raw_and_capture(&h).await;
        for byte in [1, 2, 3] {
            source
                .append_rx(meta.clone(), vec![byte].into(), None)
                .unwrap();
        }
        let external = raw.try_next().await.unwrap().unwrap();
        assert_eq!(external.batch().items.len(), 1);
        let pair = capture.try_next().await.unwrap().unwrap();
        let batch = pair.batch();
        assert_eq!(batch.items.len(), 2);
        assert_eq!(batch.items[0], external.batch().items[0]);
        assert_eq!(
            pair.encoded_batch_len(),
            serde_json::to_vec(batch).unwrap().len()
        );
        let cursor = batch.cursor.clone();
        assert_eq!(
            cursor.position.get(),
            batch.previous_cursor.position.get() + 2
        );
        capture
            .admit_capture(pair, |items| {
                let StreamItem::Source { event } = &items[1] else {
                    panic!()
                };
                let RawPayload::Rx(rx) = &event.payload else {
                    panic!()
                };
                assert_eq!(rx.bytes_base64.as_str(), "Ag==");
                Ok(())
            })
            .unwrap();
        let last = capture.try_next().await.unwrap().unwrap();
        assert_eq!(last.batch().previous_cursor, cursor);
        assert_eq!(last.batch().items.len(), 1);
        capture.admit_capture(last, |_| Ok(())).unwrap();
        let state = capture.0.state.lock().unwrap();
        assert_eq!(state.credit.available(), CAPTURE_WINDOW);
        assert_eq!(state.logical, 0);
    }

    #[tokio::test]
    async fn capture_pair_falls_back_without_consuming_the_second_event() {
        let h = Harness::new().await;
        let (source, _, capture, meta) = raw_and_capture(&h).await;
        for _ in 0..2 {
            source
                .append_rx(meta.clone(), vec![1].into(), None)
                .unwrap();
        }
        let reader = &capture.0;
        let reserve = reader
            .state
            .lock()
            .unwrap()
            .queue
            .front()
            .unwrap()
            .preparation()
            .unwrap()
            .1;
        let pressure = reader
            .budget
            .take(CAPTURE_WINDOW as usize - reader.budget.used() - reserve)
            .unwrap();
        let first = capture.try_next().await.unwrap().unwrap();
        assert_eq!(first.batch().items.len(), 1);
        let cursor = first.batch().cursor.clone();
        capture.admit_capture(first, |_| Ok(())).unwrap();
        drop(pressure);
        let second = capture.try_next().await.unwrap().unwrap();
        assert_eq!(second.batch().previous_cursor, cursor);
        assert_eq!(second.batch().items.len(), 1);
        assert_eq!(
            second.batch().cursor.position.get(),
            cursor.position.get() + 1
        );
    }

    #[tokio::test]
    async fn capture_pair_reverts_the_cursor_when_metadata_exceeds_credit() {
        let h = Harness::new().await;
        let (source, _, capture, meta) = raw_and_capture(&h).await;
        // 两条 Base64 正文刚好占满额度，合批加上 JSON 元数据后放不下。
        let available = 2 * ring::base64_len(1024).unwrap() as u64;
        let initial = {
            let mut state = capture.0.state.lock().unwrap();
            let initial = state.credit.previous();
            state.credit = CreditBook::new(initial.clone(), CAPTURE_WINDOW, available).unwrap();
            initial
        };
        for byte in [1, 2] {
            source
                .append_rx(meta.clone(), vec![byte; 1024].into(), None)
                .unwrap();
        }
        for i in 0..2 {
            let prepared = capture.try_next().await.unwrap().unwrap();
            let batch = prepared.batch();
            assert_eq!(batch.items.len(), 1);
            assert_eq!(
                batch.previous_cursor.position.get(),
                initial.position.get() + i
            );
            assert_eq!(batch.cursor.position.get(), initial.position.get() + i + 1);
            assert_eq!(
                prepared.encoded_batch_len(),
                serde_json::to_vec(batch).unwrap().len()
            );
            assert!(prepared.encoded_batch_len() as u64 <= available);
            capture.admit_capture(prepared, |_| Ok(())).unwrap();
        }
        assert_eq!(
            capture.0.state.lock().unwrap().credit.available(),
            available
        );
    }

    #[tokio::test]
    async fn capture_admission_moves_the_payload_and_returns_credit_only_on_success() {
        let h = Harness::new().await;
        let (source, raw, capture, meta) = raw_and_capture(&h).await;
        source
            .append_rx(meta.clone(), vec![0xff; 16_384].into(), None)
            .unwrap();
        let external = raw.try_next().await.unwrap().unwrap();
        assert!(
            raw.admit_capture(external, |_| panic!("IPC readers cannot bypass delivery"))
                .is_err()
        );
        assert!(raw.try_next().await.unwrap().is_some());
        let payload_ptr = |items: &[StreamItem]| {
            let [StreamItem::Source { event }] = items else {
                panic!("expected one event")
            };
            let RawPayload::Rx(rx) = &event.payload else {
                panic!("expected RX")
            };
            rx.bytes_base64.as_str().as_ptr() as usize
        };
        let prepared = capture.try_next().await.unwrap().unwrap();
        let original = payload_ptr(&prepared.batch().items);
        let cursor = prepared.batch().cursor.clone();
        let mut queued = None;
        capture
            .admit_capture(prepared, |items| {
                queued = Some(items);
                Ok(())
            })
            .unwrap();
        assert_eq!(payload_ptr(&queued.unwrap()), original);
        {
            let state = capture.0.state.lock().unwrap();
            assert_eq!(state.credit.previous(), cursor);
            assert_eq!(state.credit.available(), CAPTURE_WINDOW);
            assert!(state.pending.is_none() && state.replay.is_empty());
        }
        source
            .append_rx(meta, Arc::from(&b"tail"[..]), None)
            .unwrap();
        let tail = capture.try_next().await.unwrap().unwrap();
        let error = capture
            .admit_capture(tail, |_| {
                Err(HostError::new("CAPTURE_IO_FAILED", "queue full"))
            })
            .unwrap_err();
        assert_eq!(error.code, "CAPTURE_IO_FAILED");
        let state = capture.0.state.lock().unwrap();
        assert!(state.closed);
        assert_eq!(state.credit.previous(), cursor);
    }

    #[tokio::test]
    async fn capture_reader_keeps_tx_and_receipt_when_ipc_frame_would_exceed_window() {
        let h = Harness::new().await;
        let (source, raw, capture, meta) = raw_and_capture(&h).await;
        let length = 64 * 1024;
        let intent = source
            .append_tx_intent(meta.clone(), id("tx"), vec![1; length].into())
            .unwrap();
        source
            .complete_tx(
                &intent,
                meta,
                TxSettlement {
                    outcome: TxOutcome::Accepted,
                    accepted_ranges: vec![ByteRange {
                        start: 0.into(),
                        end: (length as u64).into(),
                    }],
                    unknown_ranges: vec![],
                    backend_error: None,
                },
            )
            .unwrap();
        assert_eq!(raw.try_next().await.err().unwrap().code, "LIMIT_EXCEEDED");
        let mut granted = CAPTURE_WINDOW;
        for receipt in [false, true] {
            let batch = capture.try_next().await.unwrap().unwrap();
            let [StreamItem::Source { event }] = batch.batch().items.as_slice() else {
                panic!("expected one recorded event")
            };
            match &event.payload {
                RawPayload::TxIntent(payload) if !receipt => {
                    assert_eq!(payload.byte_end.get(), length as u64)
                }
                RawPayload::Tx(payload) if receipt => {
                    assert_eq!(payload.byte_end.get(), length as u64)
                }
                _ => panic!("expected TX intent followed by its receipt"),
            }
            capture.mark_sent(&batch).unwrap();
            granted += batch.encoded_batch_len() as u64;
            h.host
                .streams()
                .credit(
                    &h.actor,
                    StreamCreditParams {
                        subscription_id: capture.id().clone(),
                        ack_cursor: batch.batch().cursor.clone(),
                        granted_bytes_total: granted.into(),
                    },
                )
                .await
                .unwrap();
        }
    }

    #[tokio::test]
    async fn raw_delivery_reserves_the_exact_frame_with_payload_and_metadata() {
        let harness = Harness::new().await;
        let window = 1024 * 1024;
        let (target, source, subscription, meta) =
            open_reader(&harness, window, OverflowPolicy::Stop).await;
        let streams = harness.host.streams();
        // Cover all Base64 padding cases and a full Raw chunk.
        for size in [1usize, 2, 3, 16_384] {
            source
                .append_rx(
                    meta.clone(),
                    Arc::from(vec![0xff; size]),
                    Some(MessageFragment {
                        message_id: id("frame-size"),
                        fragment_offset: 0.into(),
                        message_length: (size as u64).into(),
                        message_type: "文本\n\"消息\"\\end".into(),
                    }),
                )
                .unwrap();
        }
        harness.send(&target).await;

        let mut granted = window;
        for index in 0..6 {
            let prepared = subscription.try_next().await.unwrap().unwrap();
            let item = &prepared.batch().items[0];
            let StreamItem::Source { event } = item else {
                panic!("Expected a source event");
            };
            match index {
                0..=3 => assert!(matches!(event.payload, RawPayload::Rx(_))),
                4 => assert!(matches!(event.payload, RawPayload::TxIntent(_))),
                _ => assert!(matches!(event.payload, RawPayload::Tx(_))),
            }
            let serialized = serde_json::to_vec(prepared.frame()).unwrap();
            assert_eq!(
                prepared.delivery.as_ref().unwrap().bytes,
                serialized.len() * 2 + 256 + 1024
            );
            let batch_bytes = serde_json::to_vec(prepared.batch()).unwrap().len();
            assert_eq!(prepared.encoded_batch_len(), batch_bytes);
            subscription.mark_sent(&prepared).unwrap();
            granted += batch_bytes as u64;
            streams
                .credit(
                    &harness.actor,
                    StreamCreditParams {
                        subscription_id: subscription.id().clone(),
                        ack_cursor: prepared.batch().cursor.clone(),
                        granted_bytes_total: granted.into(),
                    },
                )
                .await
                .unwrap();
        }
    }
}
