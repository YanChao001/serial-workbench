use crate::connection::disconnected;
use serde::Serialize;
use serial_workbench_core::*;
use serial_workbench_ipc::{
    LocalStream,
    frame::{MAX_FRAME_BYTES, read_frame, write_frame},
    identity::new_request_id,
};
use sha2::{Digest as _, Sha256};
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex as StdMutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncWrite, WriteHalf},
    sync::{Mutex, watch},
    task::JoinHandle,
};

type Pending = Arc<StdMutex<HashMap<RequestId, PendingRequest>>>;
struct PendingRequest {
    reply: watch::Sender<Option<HostResult<RpcReply>>>,
    identity: Arc<()>,
    fingerprint: [u8; 32],
    shareable: bool,
    waiters: usize,
    diagnostic: RequestDiagnostic,
    started: Instant,
}

fn request_fingerprint(frame: &WireFrame) -> HostResult<[u8; 32]> {
    struct BoundedDigest {
        hash: Sha256,
        remaining: usize,
    }
    impl std::io::Write for BoundedDigest {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            if bytes.len() > self.remaining {
                return Err(std::io::Error::other("request limit"));
            }
            self.remaining -= bytes.len();
            self.hash.update(bytes);
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut writer = BoundedDigest {
        hash: Sha256::new(),
        remaining: MAX_FRAME_BYTES,
    };
    serde_json::to_writer(&mut writer, frame)
        .map_err(|_| HostError::new("LIMIT_EXCEEDED", "IPC request exceeds the byte limit"))?;
    Ok(writer.hash.finalize().into())
}

#[derive(Clone, Copy, Serialize)]
struct RequestDiagnostic {
    method: &'static str,
    action: &'static str,
}
impl RequestDiagnostic {
    fn of(request: &RpcRequest) -> Self {
        let (method, action) = match request {
            RpcRequest::Attach(_) => ("host.attach", None),
            RpcRequest::BrowserAccess(_) => ("browser.access", None),
            RpcRequest::BrowserFileHandoff(_) => ("browser.fileHandoff", None),
            RpcRequest::BrowserTakeover(_) => ("browser.takeover", None),
            RpcRequest::LanAccess(_) => ("lan.access", None),
            RpcRequest::SerialBridge(_) => ("serialBridge.manage", None),
            RpcRequest::Invoke(call) => ("action.invoke", Some(&call.action_id)),
            RpcRequest::RunConfirmedScript(_) => ("script.runConfirmed", None),
            RpcRequest::SendConfirmedCredential(_) => ("credential.sendConfirmed", None),
            RpcRequest::SaveLocalCredential(_) => ("credential.saveLocal", None),
            RpcRequest::RunConfirmedCredentialSequence(_) => {
                ("credential.runSequenceConfirmed", None)
            }
            RpcRequest::DebugScript(_) => ("script.debug", None),
            RpcRequest::InvokeChild(call) => ("action.invokeChild", Some(&call.action_id)),
            RpcRequest::Query(query) => ("action.query", Some(&query.action_id)),
            RpcRequest::CatalogList(query) => ("catalog.list", Some(&query.action_id)),
            RpcRequest::OperationGet(query) => ("operation.get", Some(&query.action_id)),
            RpcRequest::OperationCancel(call) => ("operation.cancel", Some(&call.action_id)),
            RpcRequest::StateSnapshot(query) => ("state.snapshot", Some(&query.action_id)),
            RpcRequest::StateSubscribe(query) => ("state.subscribe", Some(&query.action_id)),
            RpcRequest::SubscriptionClose(query) => ("subscription.close", Some(&query.action_id)),
            RpcRequest::ObjectRead(query) => ("object.read", Some(&query.action_id)),
            RpcRequest::StreamRead(query) => ("stream.read", Some(&query.action_id)),
            RpcRequest::StreamSubscribe(query) => ("stream.subscribe", Some(&query.action_id)),
            RpcRequest::StreamCredit(query) => ("stream.credit", Some(&query.action_id)),
            RpcRequest::ClientRegister(_) => ("client.register", None),
            RpcRequest::ClientUnregister(_) => ("client.unregister", None),
            RpcRequest::ClientReceipt(_) => ("client.receipt", None),
        };
        Self {
            method,
            // 只输出 Core 固定目录名称，不回显未知动作或请求正文。
            action: action
                .and_then(|id| BuiltinAction::find(id.as_str()).ok())
                .map_or("other", BuiltinAction::action_id),
        }
    }
}

#[derive(Serialize)]
struct ConflictDiagnostic {
    connection: Option<u64>,
    channel: &'static str,
    request_digest: String,
    first: RequestDiagnostic,
    second: RequestDiagnostic,
    inflight_ms: u64,
}
impl ConflictDiagnostic {
    fn new(
        connection: Option<u64>,
        channel: IpcChannel,
        request_id: &RequestId,
        first: &PendingRequest,
        second: RequestDiagnostic,
    ) -> Self {
        let digest = Sha256::digest(request_id.as_str().as_bytes());
        Self {
            connection,
            channel: match channel {
                IpcChannel::Control => "control",
                IpcChannel::Raw => "raw",
                IpcChannel::State => "state",
            },
            request_digest: format!("{:x}", digest)[..16].to_owned(),
            first: first.diagnostic,
            second,
            inflight_ms: first
                .started
                .elapsed()
                .as_millis()
                .try_into()
                .unwrap_or(u64::MAX),
        }
    }
}

struct ConflictWarnings {
    since: Instant,
    emitted: u8,
}
impl ConflictWarnings {
    fn admit(&mut self, now: Instant) -> bool {
        if now.saturating_duration_since(self.since) >= Duration::from_secs(60) {
            self.since = now;
            self.emitted = 0;
        }
        if self.emitted >= 20 {
            return false;
        }
        self.emitted += 1;
        true
    }
}
fn warn_conflict(diagnostic: &ConflictDiagnostic) {
    if !log::log_enabled!(target: "serial_workbench_client", log::Level::Warn) {
        return;
    }
    // 全进程限制条数；不为诊断增加请求重试、任务或无界日志队列。
    static WARNINGS: StdMutex<Option<ConflictWarnings>> = StdMutex::new(None);
    let admitted = WARNINGS.lock().is_ok_and(|mut warnings| {
        let now = Instant::now();
        warnings
            .get_or_insert(ConflictWarnings {
                since: now,
                emitted: 0,
            })
            .admit(now)
    });
    if admitted && let Ok(value) = serde_json::to_string(diagnostic) {
        log::warn!(target: "serial_workbench_client", "RPC_REQUEST_CONFLICT {value}");
    }
}

fn next_connection_id() -> Option<u64> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    // 诊断序号耗尽不改变业务请求的接纳或错误语义。
    NEXT.try_update(Ordering::Relaxed, Ordering::Relaxed, |value| {
        value.checked_add(1)
    })
    .ok()
}
fn channel_label(channel: IpcChannel) -> &'static str {
    match channel {
        IpcChannel::Control => "control",
        IpcChannel::State => "state",
        IpcChannel::Raw => "raw",
    }
}
fn diagnostic_error_code(error: &HostError) -> &str {
    let code = error.code.as_str();
    if !code.is_empty()
        && code.len() <= 64
        && code
            .bytes()
            .all(|byte| byte.is_ascii_uppercase() || byte.is_ascii_digit() || byte == b'_')
    {
        code
    } else {
        "UNKNOWN"
    }
}
mod events;
use events::{EventQueue, PushError};
pub(crate) struct RpcConnection<S = LocalStream> {
    writer: Mutex<Option<WriteHalf<S>>>,
    pending: Pending,
    healthy: Arc<AtomicBool>,
    events: Arc<EventQueue>,
    reader: Mutex<Option<JoinHandle<()>>>,
    closed: watch::Sender<bool>,
    channel: IpcChannel,
    diagnostic_id: Option<u64>,
}
impl<S: AsyncRead + AsyncWrite + Unpin + Send + 'static> RpcConnection<S> {
    pub fn is_connected(&self) -> bool {
        self.healthy.load(Ordering::Acquire)
    }

    pub async fn wait_for_disconnect(&self) {
        let mut closed = self.closed.subscribe();
        let _ = closed.wait_for(|closed| *closed).await;
    }

    pub async fn close(&self) -> HostResult<()> {
        self.healthy.store(false, Ordering::Release);
        self.closed.send_replace(true);
        for (_, pending) in self.pending.lock().map_err(|_| disconnected())?.drain() {
            pending.reply.send_replace(Some(Err(disconnected())));
        }
        // Keep the handle in its slot until joined. A cancelled close waiter must
        // not detach ownership or make a concurrent close report completion early.
        let mut reader = self.reader.lock().await;
        if let Some(task) = reader.as_mut() {
            task.abort();
            let _ = task.await;
        }
        reader.take();
        drop(reader);
        // Dropping both split halves closes the named pipe as well as Unix
        // sockets, including when a late worker still holds Arc<HostClient>.
        self.writer.lock().await.take();
        self.events.close();
        Ok(())
    }
    pub fn new(stream: S, channel: IpcChannel) -> Self {
        let (mut read, write) = tokio::io::split(stream);
        let pending: Pending = Arc::new(StdMutex::new(HashMap::new()));
        let healthy = Arc::new(AtomicBool::new(true));
        let (closed, _) = watch::channel(false);
        let events = Arc::new(EventQueue::new());
        let reader_events = events.clone();
        let reader_pending = pending.clone();
        let reader_healthy = healthy.clone();
        let reader_closed = closed.clone();
        let diagnostic_id = next_connection_id();
        let reader = tokio::spawn(async move {
            let mut closed = reader_closed.subscribe();
            // 每条停止记录只含连接内序号、固定类别和受限错误码。
            let warn_stop = |reason: &str, message: &str, incoming: &str, code: &str| {
                log::warn!(target: "serial_workbench_client",
                    "RPC_READER_STOP connection={diagnostic_id:?} channel={} reason={reason} message={message} incoming={incoming} code={code}",
                    channel_label(channel),
                );
            };
            loop {
                let incoming_frame = tokio::select! {
                    biased;
                    _ = closed.wait_for(|closed| *closed) => break,
                    frame = read_frame(&mut read, MAX_FRAME_BYTES) => frame,
                };
                let frame = match incoming_frame {
                    Ok(Some(frame)) => frame,
                    Ok(None) => {
                        // EOF 也发生于正常 Host 关停，默认日志不能污染 CLI 成功输出。
                        log::debug!(target: "serial_workbench_client",
                            "RPC_READER_STOP connection={diagnostic_id:?} channel={} reason=eof message=- incoming=- code=-",
                            channel_label(channel),
                        );
                        break;
                    }
                    Err(error) => {
                        warn_stop("read_error", "-", "-", diagnostic_error_code(&error));
                        break;
                    }
                };
                let message = match &frame.body {
                    IpcMessage::Reply { .. } => "reply",
                    IpcMessage::Error { .. } => "error",
                    IpcMessage::Delta { .. } => "delta",
                    IpcMessage::CatalogChanged { .. } => "catalog_changed",
                    IpcMessage::ClientEffect { .. } => "client_effect",
                    IpcMessage::RawBatch { .. } => "raw_batch",
                    IpcMessage::SubscriptionEnded { .. } => "subscription_ended",
                    _ => "other",
                };
                let incoming = channel_label(frame.channel);
                match frame.body {
                    IpcMessage::Reply { reply } if frame.channel == channel => {
                        if let Some(sender) = reader_pending
                            .lock()
                            .expect("pending mutex")
                            .remove(&frame.request_id)
                        {
                            sender.reply.send_replace(Some(Ok(*reply)));
                        }
                        continue;
                    }
                    IpcMessage::Error { ref error } => {
                        if let Some(sender) = reader_pending
                            .lock()
                            .expect("pending mutex")
                            .remove(&frame.request_id)
                        {
                            sender.reply.send_replace(Some(Err(error.clone())));
                            continue;
                        }
                    }
                    IpcMessage::Delta { .. }
                        if channel == IpcChannel::Control && frame.channel == IpcChannel::State => {
                    }
                    IpcMessage::CatalogChanged { .. }
                        if channel == IpcChannel::Control
                            && frame.channel == IpcChannel::Control => {}
                    IpcMessage::ClientEffect { .. }
                        if channel == IpcChannel::Control
                            && frame.channel == IpcChannel::Control => {}
                    IpcMessage::RawBatch { .. }
                        if channel == IpcChannel::Raw && frame.channel == IpcChannel::Raw => {}
                    IpcMessage::SubscriptionEnded { .. }
                        if (channel == IpcChannel::Control
                            && frame.channel == IpcChannel::State)
                            || (channel == IpcChannel::Raw && frame.channel == IpcChannel::Raw) => {
                    }
                    _ => {
                        warn_stop("unexpected_message", message, incoming, "-");
                        break;
                    }
                }
                let Ok(size) = serial_workbench_ipc::frame::encoded_length(&frame, MAX_FRAME_BYTES)
                else {
                    warn_stop("event_encoding_failed", message, incoming, "-");
                    break;
                };
                match reader_events.push(frame, size) {
                    Ok(()) => {}
                    Err(PushError::Bytes) => {
                        warn_stop("event_bytes_exhausted", message, incoming, "-");
                        break;
                    }
                    Err(PushError::Slots) => {
                        warn_stop("event_slots_exhausted", message, incoming, "-");
                        break;
                    }
                    Err(PushError::Closed) => {
                        warn_stop("event_receiver_closed", message, incoming, "-");
                        break;
                    }
                }
            }
            reader_healthy.store(false, Ordering::Release);
            reader_closed.send_replace(true);
            for (_, pending) in reader_pending.lock().expect("pending mutex").drain() {
                pending.reply.send_replace(Some(Err(disconnected())));
            }
            reader_events.close();
        });
        Self {
            writer: Mutex::new(Some(write)),
            pending,
            healthy,
            events,
            reader: Mutex::new(Some(reader)),
            closed,
            channel,
            diagnostic_id,
        }
    }
    pub async fn request(&self, request: RpcRequest) -> HostResult<RpcReply> {
        let required = request.required_channel()?;
        if (self.channel == IpcChannel::Control && required == RequestChannel::Raw)
            || (self.channel == IpcChannel::Raw && required == RequestChannel::Control)
        {
            return Ok(RpcReply::Failure {
                ok: False,
                error: HostError::new(
                    "PERMISSION_DENIED",
                    "Request requires a different physical connection",
                ),
            });
        }
        if !self.is_connected() {
            return Err(disconnected());
        }
        let request_id = request_id(&request);
        let diagnostic = RequestDiagnostic::of(&request);
        // 只合并同一物理连接上完全相同的在途查询；业务调用和流控制不重放。
        let shareable = matches!(&request, RpcRequest::Query(_) | RpcRequest::OperationGet(_));
        let frame = WireFrame {
            request_id: request_id.clone(),
            channel: self.channel,
            body: IpcMessage::Request {
                request: Box::new(request),
            },
        };
        // 完整帧须在接纳前满足线协议限额；本地编码失败不影响物理连接。
        let fingerprint = request_fingerprint(&frame)?;
        let admitted = {
            let mut pending = self.pending.lock().map_err(|_| disconnected())?;
            if !self.is_connected() {
                return Err(disconnected());
            }
            if pending
                .values()
                .map(|entry| entry.waiters.max(1))
                .sum::<usize>()
                >= 256
            {
                return Err(HostError::new(
                    "HOST_BUSY",
                    "Client request capacity exhausted",
                ));
            }
            if let Some(first) = pending.get_mut(&request_id) {
                if shareable && first.shareable && first.fingerprint == fingerprint {
                    first.waiters += 1;
                    Ok((first.reply.subscribe(), first.identity.clone(), false))
                } else {
                    Err(ConflictDiagnostic::new(
                        self.diagnostic_id,
                        self.channel,
                        &request_id,
                        first,
                        diagnostic,
                    ))
                }
            } else {
                let (send, receive) = watch::channel(None);
                let identity = Arc::new(());
                pending.insert(
                    request_id.clone(),
                    PendingRequest {
                        reply: send,
                        identity: identity.clone(),
                        fingerprint,
                        shareable,
                        waiters: 1,
                        diagnostic,
                        started: Instant::now(),
                    },
                );
                Ok((receive, identity, true))
            }
        };
        let (mut receive, identity, must_write) = match admitted {
            Ok(value) => value,
            Err(conflict) => {
                // 日志在 pending 锁外输出，原请求仍由原 future/guard 持有。
                warn_conflict(&conflict);
                return Err(HostError::new(
                    "REQUEST_CONFLICT",
                    "This request is already pending on the connection",
                ));
            }
        };
        let mut pending_guard = PendingGuard {
            pending: self.pending.clone(),
            request_id,
            identity,
            must_write,
        };
        if must_write {
            {
                let mut closed = self.closed.subscribe();
                let mut writer = self.writer.lock().await;
                if !self.is_connected() {
                    return Err(disconnected());
                }
                let writer = writer.as_mut().ok_or_else(disconnected)?;
                let mut write_guard = WriteGuard {
                    healthy: &self.healthy,
                    closed: &self.closed,
                    complete: false,
                    diagnostic_id: self.diagnostic_id,
                    channel: channel_label(self.channel),
                };
                tokio::select! {
                    biased;
                    _ = closed.wait_for(|closed| *closed) => return Err(disconnected()),
                    result = tokio::time::timeout(Duration::from_secs(5), write_frame(writer, &frame, MAX_FRAME_BYTES)) => {
                        result.map_err(|_| disconnected())??;
                    }
                }
                write_guard.complete = true;
            }
            pending_guard.must_write = false;
        }
        let reply = receive
            .wait_for(|reply| reply.is_some())
            .await
            .map_err(|_| disconnected())?;
        reply.as_ref().expect("completed reply").clone()
    }
    pub async fn next_event(&self) -> HostResult<Option<WireFrame>> {
        if !self.is_connected() {
            return Err(disconnected());
        }
        let mut closed = self.closed.subscribe();
        let event = tokio::select! {
            biased;
            _ = closed.wait_for(|closed| *closed) => return Err(disconnected()),
            event = self.events.next() => event,
        };
        match event {
            Some(frame) => Ok(Some(frame)),
            None if self.is_connected() => Ok(None),
            None => Err(disconnected()),
        }
    }
}
impl<S> Drop for RpcConnection<S> {
    fn drop(&mut self) {
        self.healthy.store(false, Ordering::Release);
        self.closed.send_replace(true);
        if let Some(reader) = self.reader.get_mut().take() {
            reader.abort();
        }
    }
}
struct PendingGuard {
    pending: Pending,
    request_id: RequestId,
    identity: Arc<()>,
    must_write: bool,
}
impl Drop for PendingGuard {
    fn drop(&mut self) {
        if let Ok(mut pending) = self.pending.lock() {
            // 已写入的请求保留到实际回复或断开，避免晚回复交给同 ID 的新请求。
            let remove = pending.get_mut(&self.request_id).is_some_and(|entry| {
                if !Arc::ptr_eq(&entry.identity, &self.identity) {
                    return false;
                }
                entry.waiters -= 1;
                self.must_write
            });
            if remove {
                pending.remove(&self.request_id);
            }
        }
    }
}
struct WriteGuard<'a> {
    healthy: &'a AtomicBool,
    closed: &'a watch::Sender<bool>,
    complete: bool,
    diagnostic_id: Option<u64>,
    channel: &'static str,
}
impl Drop for WriteGuard<'_> {
    fn drop(&mut self) {
        if !self.complete {
            log::warn!(target: "serial_workbench_client",
                "RPC_WRITE_INTERRUPTED connection={:?} channel={}",
                self.diagnostic_id,
                self.channel,
            );
            self.healthy.store(false, Ordering::Release);
            self.closed.send_replace(true);
        }
    }
}
fn request_id(request: &RpcRequest) -> RequestId {
    match request {
        RpcRequest::BrowserFileHandoff(BrowserFileHandoffParams::Submit { call, .. }) => {
            call.request_id.clone()
        }
        RpcRequest::Attach(_)
        | RpcRequest::BrowserAccess(_)
        | RpcRequest::BrowserFileHandoff(_)
        | RpcRequest::BrowserTakeover(_)
        | RpcRequest::LanAccess(_)
        | RpcRequest::SerialBridge(_)
        | RpcRequest::InvokeChild(_)
        | RpcRequest::ClientRegister(_)
        | RpcRequest::ClientUnregister(_)
        | RpcRequest::ClientReceipt(_) => new_request_id(),
        RpcRequest::Invoke(call) | RpcRequest::OperationCancel(call) => call.request_id.clone(),
        RpcRequest::RunConfirmedScript(params) => params.call.request_id.clone(),
        RpcRequest::SendConfirmedCredential(params) => params.call.request_id.clone(),
        RpcRequest::SaveLocalCredential(params) => params.request_id.clone(),
        RpcRequest::RunConfirmedCredentialSequence(params) => params.call.request_id.clone(),
        RpcRequest::DebugScript(params) => params.request_id.clone(),
        RpcRequest::Query(q)
        | RpcRequest::CatalogList(q)
        | RpcRequest::OperationGet(q)
        | RpcRequest::StateSnapshot(q)
        | RpcRequest::StateSubscribe(q)
        | RpcRequest::SubscriptionClose(q)
        | RpcRequest::ObjectRead(q)
        | RpcRequest::StreamRead(q)
        | RpcRequest::StreamSubscribe(q)
        | RpcRequest::StreamCredit(q) => q.request_id.clone(),
    }
}

#[cfg(test)]
mod tests;
