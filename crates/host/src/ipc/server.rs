use super::{
    InstanceGuard,
    browser::{BrowserCommand, BrowserListener, manage_access},
    connection::{ConnectionState, LocalAccess, Sessions},
    http_control::HttpControlListener,
    lan_access::{LanAccess, LanCommand},
    lan_route::LanEndpoints,
    protocol::*,
};
use crate::{
    auth::{AuthService, AuthenticatedActor, GrantStamp, HostIdentity},
    storage::Store,
};
use serial_workbench_core::*;
use serial_workbench_ipc::{
    self as local, DiscoveryFormat, DiscoveryRecord, LocalListener,
    frame::{MAX_FRAME_BYTES, write_frame},
    identity::{IdentityPin, new_request_id, random_token},
};
use std::{
    collections::{HashMap, HashSet},
    future::Future,
    path::{Path, PathBuf},
    pin::Pin,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::{
    sync::{OwnedSemaphorePermit, Semaphore, mpsc},
    task::JoinSet,
};

pub(crate) struct ControlReplyGuard {
    pub stamp: GrantStamp,
    pub operation_changes: tokio::sync::watch::Receiver<()>,
}

pub struct HandlerReply {
    pub wire_reply: RpcReply,
    pub raw_output_lease: Option<crate::stream::RawOutputLease>,
    pub(crate) control_guard: Option<ControlReplyGuard>,
}
impl From<RpcReply> for HandlerReply {
    fn from(wire_reply: RpcReply) -> Self {
        Self {
            wire_reply,
            raw_output_lease: None,
            control_guard: None,
        }
    }
}
pub type HandlerFuture = Pin<Box<dyn Future<Output = HostResult<HandlerReply>> + Send>>;
#[derive(Clone)]
pub struct ConnectionContext {
    pub connection_id: Id,
    pub actor: AuthenticatedActor,
    pub channel: IpcChannel,
    pub(crate) browser_stopped: Option<tokio::sync::watch::Receiver<bool>>,
    pub(crate) file_handoff_stopped: Option<tokio::sync::watch::Receiver<bool>>,
    pub(crate) browser_upload: Option<Arc<crate::dispatch::browser_file::BrowserUploadSlot>>,
    pub(crate) supports_events: bool,
    pub(super) events: mpsc::Sender<AuthorizedEvent>,
    pub(super) event_budget: Arc<Semaphore>,
    pub(super) subscriptions: Arc<Mutex<HashSet<Id>>>,
    pub(super) failed: Arc<tokio::sync::Notify>,
    pub(super) catalog_changed: tokio::sync::watch::Sender<Option<WireFrame>>,
}
#[cfg(test)]
pub(crate) fn test_context(
    actor: AuthenticatedActor,
    connection_id: Id,
) -> (ConnectionContext, impl Send) {
    let (events, keep_open) = mpsc::channel(16);
    (
        ConnectionContext {
            connection_id,
            actor,
            channel: IpcChannel::Control,
            browser_stopped: None,
            file_handoff_stopped: None,
            browser_upload: None,
            supports_events: true,
            events,
            event_budget: Arc::new(Semaphore::new(4 * 1024 * 1024)),
            subscriptions: Arc::new(Mutex::new(HashSet::new())),
            failed: Arc::new(tokio::sync::Notify::new()),
            catalog_changed: tokio::sync::watch::channel(None).0,
        },
        keep_open,
    )
}
pub(super) struct AuthorizedEvent {
    pub frame: EventFrame,
    pub grant: Option<(String, Target)>,
    pub _budget: OwnedSemaphorePermit,
    pub subscriptions: Arc<Mutex<HashSet<Id>>>,
    pub stamp: Option<GrantStamp>,
    pub delivery_liveness: Option<tokio::sync::watch::Receiver<bool>>,
}
pub(super) enum EventFrame {
    State(WireFrame),
    Client {
        frame: WireFrame,
        dispatch: Box<crate::client_effects::ClientEffectDispatch>,
    },
    Raw {
        delivery: crate::stream::RawMemoryLease,
        batch: Arc<crate::stream::PreparedRawBatch>,
    },
}
impl EventFrame {
    pub fn frame(&self) -> &WireFrame {
        match self {
            Self::State(frame) => frame,
            Self::Client { frame, .. } => frame,
            Self::Raw { batch, .. } => batch.frame(),
        }
    }
}
impl ConnectionContext {
    pub(crate) fn emit_client_effect(
        &self,
        dispatch: &crate::client_effects::ClientEffectDispatch,
    ) -> HostResult<()> {
        if self.channel != IpcChannel::Control
            || self.connection_id != dispatch.destination.connection_id
            || !self.actor.is_user_control()
            || self.is_closed()
        {
            return Err(invalid());
        }
        dispatch.authorize()?;
        let frame = WireFrame {
            request_id: dispatch.request.request_id.clone(),
            channel: IpcChannel::Control,
            body: IpcMessage::ClientEffect {
                request: Box::new(dispatch.request.clone()),
            },
        };
        let size = local::frame::encoded_length(&frame, MAX_FRAME_BYTES)?;
        let budget = self
            .event_budget
            .clone()
            .try_acquire_many_owned(size as u32)
            .map_err(|_| busy())?;
        self.events
            .try_send(AuthorizedEvent {
                frame: EventFrame::Client {
                    frame,
                    dispatch: Box::new(dispatch.clone()),
                },
                grant: None,
                _budget: budget,
                subscriptions: self.subscriptions.clone(),
                stamp: dispatch.authority.stamp.clone(),
                delivery_liveness: None,
            })
            .map_err(|_| busy())
    }
    pub(crate) fn emit_catalog_changed(
        &self,
        catalog_version: U64,
        visibility_token: Digest,
    ) -> HostResult<()> {
        if self.channel != IpcChannel::Control || self.is_closed() {
            return Err(invalid());
        }
        self.catalog_changed.send_replace(Some(WireFrame {
            request_id: new_request_id(),
            channel: IpcChannel::Control,
            body: IpcMessage::CatalogChanged {
                catalog_version,
                visibility_token,
            },
        }));
        Ok(())
    }
    pub fn is_closed(&self) -> bool {
        self.events.is_closed()
    }
    pub async fn closed(&self) {
        self.events.closed().await;
    }
    pub fn register_subscription(&self, id: Id) -> HostResult<()> {
        if self.is_closed() {
            return Err(busy());
        }
        let mut subscriptions = self.subscriptions.lock().map_err(|_| busy())?;
        if subscriptions.len() >= 64 {
            return Err(busy());
        }
        subscriptions.insert(id);
        Ok(())
    }
    pub(crate) fn close_subscription(&self, id: &Id) {
        if let Ok(mut subscriptions) = self.subscriptions.lock() {
            subscriptions.remove(id);
        }
    }
    /// 终止只携带此连接已登记订阅的固定错误，不借此发送未授权正文。
    pub(crate) fn end_subscription(&self, request_id: RequestId, id: &Id, code: &str) {
        let known = self
            .subscriptions
            .lock()
            .map(|mut entries| entries.remove(id))
            .unwrap_or(false);
        if !known {
            return;
        }
        let error = match code {
            "PERMISSION_DENIED" => {
                HostError::new("PERMISSION_DENIED", "Subscription authorization ended")
            }
            "READER_OVERFLOW" => {
                HostError::new("READER_OVERFLOW", "Raw reader exceeded its queue budget")
            }
            "LIMIT_EXCEEDED" => {
                HostError::new("LIMIT_EXCEEDED", "Raw batch exceeded its byte budget")
            }
            "EPOCH_MISMATCH" => HostError::new("EPOCH_MISMATCH", "Subscription source epoch ended"),
            "BACKEND_DISCONNECTED" => {
                HostError::new("BACKEND_DISCONNECTED", "Stream backend disconnected")
            }
            _ => HostError::new(
                "CURSOR_EXPIRED",
                "Subscription ended; request a new snapshot",
            ),
        };
        let frame = WireFrame {
            request_id,
            channel: if self.channel == IpcChannel::Raw {
                IpcChannel::Raw
            } else {
                IpcChannel::State
            },
            body: IpcMessage::SubscriptionEnded {
                subscription_id: id.clone(),
                error,
            },
        };
        let result = (|| {
            let size = local::frame::encoded_length(&frame, MAX_FRAME_BYTES)?;
            let budget = self
                .event_budget
                .clone()
                .try_acquire_many_owned(size as u32)
                .map_err(|_| busy())?;
            self.events
                .try_send(AuthorizedEvent {
                    frame: EventFrame::State(frame),
                    grant: None,
                    _budget: budget,
                    subscriptions: self.subscriptions.clone(),
                    stamp: None,
                    delivery_liveness: None,
                })
                .map_err(|_| busy())
        })();
        if result.is_err() {
            self.failed.notify_one();
        }
    }
    /// 入队不意味着已投递；writer 在实际输出前重新校验当前授权。
    pub fn emit(&self, frame: WireFrame, permission: &str, target: Target) -> HostResult<()> {
        self.emit_with_stamp(frame, permission, target, None, None)
    }
    pub(crate) fn emit_with_stamp(
        &self,
        frame: WireFrame,
        permission: &str,
        target: Target,
        stamp: Option<GrantStamp>,
        delivery_liveness: Option<tokio::sync::watch::Receiver<bool>>,
    ) -> HostResult<()> {
        if matches!(frame.body, IpcMessage::RawBatch { .. }) {
            return Err(invalid());
        }
        if !matches!(
            (&frame.body, self.channel, frame.channel),
            (
                IpcMessage::Delta { .. },
                IpcChannel::Control,
                IpcChannel::State
            )
        ) {
            return Err(invalid());
        }
        let size = local::frame::encoded_length(&frame, MAX_FRAME_BYTES)?;
        let budget = self
            .event_budget
            .clone()
            .try_acquire_many_owned(size as u32)
            .map_err(|_| busy())?;
        self.events
            .try_send(AuthorizedEvent {
                frame: EventFrame::State(frame),
                grant: Some((permission.into(), target)),
                _budget: budget,
                subscriptions: self.subscriptions.clone(),
                stamp,
                delivery_liveness,
            })
            .map_err(|_| busy())
    }
    pub(crate) fn emit_raw(
        &self,
        batch: Arc<crate::stream::PreparedRawBatch>,
        target: Target,
    ) -> HostResult<()> {
        if self.channel != IpcChannel::Raw
            || !self
                .subscriptions
                .lock()
                .map_err(|_| busy())?
                .contains(&batch.batch().subscription_id)
        {
            return Err(invalid());
        }
        // 正文与其原始授权代次随 Arc 传递，排队槽位单独计费。
        let budget = self
            .event_budget
            .clone()
            .try_acquire_many_owned(1024)
            .map_err(|_| busy())?;
        let stamp = batch.stamp.clone();
        let delivery_liveness = Some(batch.delivery_liveness());
        let delivery = batch.delivery_lease()?;
        self.events
            .try_send(AuthorizedEvent {
                frame: EventFrame::Raw { delivery, batch },
                grant: Some(("content.read".into(), target)),
                _budget: budget,
                subscriptions: self.subscriptions.clone(),
                stamp,
                delivery_liveness,
            })
            .map_err(|_| busy())
    }
}
pub trait RequestHandler: Send + Sync + 'static {
    /// Future 负责查询或持久接纳；已接纳业务的执行生命周期归 Host 服务所有。
    fn handle(&self, connection: ConnectionContext, request: RpcRequest) -> HandlerFuture;
    fn disconnected(&self, _connection: &ConnectionContext) {}
    fn stop_requested(&self) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        Box::pin(std::future::pending())
    }
    fn shutdown(&self) -> Pin<Box<dyn Future<Output = HostResult<()>> + Send>> {
        Box::pin(async { Ok(()) })
    }
}
pub struct HostServer {
    #[cfg(test)]
    pub(crate) accept_error: Option<HostError>,
    listener: LocalListener,
    store: Store,
    identity: HostIdentity,
    pin: IdentityPin,
    control: ContextToken,
    auth: AuthService,
    sessions: Sessions,
    normal: Arc<Semaphore>,
    urgent: Arc<Semaphore>,
    browser: Option<BrowserListener>,
    http_control: Option<HttpControlListener>,
    // Rust 按声明顺序释放字段，锁必须在其他运行态资源之后释放。
    _guard: InstanceGuard,
}
impl HostServer {
    pub async fn bind(profile: &Path) -> HostResult<Self> {
        let server = Self::prepare(profile).await?;
        server.publish_discovery().await?;
        Ok(server)
    }

    /// Acquire the instance and bind its private endpoint before initializing the Host handler.
    pub async fn prepare(profile: &Path) -> HostResult<Self> {
        let profile = profile.to_path_buf();
        let (guard, store, identity, pin, control) = blocking(move || {
            let guard = InstanceGuard::acquire(&profile)?;
            let existing_database = guard.namespace().join("state.sqlite3").exists();
            let pin_path = guard.namespace().join("identity.secret");
            let saved_pin: Option<IdentityPin> = local::read_secret(&pin_path)?
                .map(|bytes| serde_json::from_slice(&bytes).map_err(|_| unauthenticated()))
                .transpose()?;
            if let Some(pin) = &saved_pin {
                pin.verify_profile(guard.profile())?;
            } else if existing_database {
                return Err(unauthenticated());
            }
            let store =
                Store::open_for_instance(&guard, saved_pin.as_ref().map(|pin| &pin.host_id))?;
            let identity = store.begin_instance()?;
            let pin: IdentityPin = match saved_pin {
                Some(pin) => pin,
                None => {
                    let pin = IdentityPin::new(identity.host_id.clone(), guard.profile())?;
                    local::write_secret_new(
                        &pin_path,
                        &serde_json::to_vec(&pin).map_err(|_| storage())?,
                    )?;
                    pin
                }
            };
            if pin.host_id != identity.host_id {
                return Err(host_mismatch());
            }
            let control_path = guard.namespace().join("user-control.secret");
            let control = match local::read_secret(&control_path)? {
                Some(bytes) => ContextToken::try_from(
                    std::str::from_utf8(&bytes).map_err(|_| unauthenticated())?,
                )?,
                None => {
                    let secret = random_token();
                    local::write_secret_new(&control_path, secret.as_str().as_bytes())?;
                    secret
                }
            };
            store.recover()?;
            Ok((guard, store, identity, pin, control))
        })
        .await?;
        let runtime = runtime_directory(guard.namespace(), &identity.host_id)?;
        let runtime_for_prepare = runtime.clone();
        blocking(move || local::prepare_private_directory(&runtime_for_prepare)).await?;
        repair_old_endpoint(guard.namespace(), &runtime, &identity.host_id)?;
        let listener = LocalListener::bind(&runtime, &uuid::Uuid::new_v4().to_string())?;
        let auth = AuthService::new(store.clone(), control.clone());
        Ok(Self {
            #[cfg(test)]
            accept_error: None,
            _guard: guard,
            listener,
            store,
            identity,
            pin,
            control,
            auth,
            sessions: Arc::new(Mutex::new(HashMap::new())),
            normal: Arc::new(Semaphore::new(crate::limits::NORMAL_OPERATIONS)),
            urgent: Arc::new(Semaphore::new(crate::limits::STOP_OPERATIONS)),
            browser: None,
            http_control: None,
        })
    }
    /// Publish this instance once its handler and requested local entry points are ready.
    pub async fn publish_discovery(&self) -> HostResult<()> {
        let discovery = DiscoveryRecord {
            host_id: self.identity.host_id.clone(),
            instance_epoch: self.identity.instance_epoch,
            endpoint: self.listener.endpoint().into(),
            pid: std::process::id(),
            format: DiscoveryFormat::V0_1,
            executable: Some(std::env::current_exe().map_err(|_| {
                HostError::new(
                    "STORAGE_UNAVAILABLE",
                    "Cannot identify the running Host executable",
                )
            })?),
        };
        let path = self._guard.namespace().join("discovery.json");
        blocking(move || discovery.write(&path)).await
    }

    pub fn auth(&self) -> AuthService {
        self.auth.clone()
    }
    pub fn store(&self) -> Store {
        self.store.clone()
    }
    pub fn identity(&self) -> &HostIdentity {
        &self.identity
    }
    pub fn lan_endpoint(&mut self) -> HostResult<crate::lan::LanEndpoint> {
        crate::lan::LanEndpoint::load(
            self._guard.namespace(),
            self.identity.clone(),
            self.auth.clone(),
        )
    }
    pub fn write_bootstrap_capability(&self) -> HostResult<()> {
        local::write_bootstrap_capability(self.control.as_str().as_bytes())
    }
    pub async fn enable_browser(&mut self, assets: &Path) -> HostResult<BrowserEntry> {
        if self.browser.is_some() {
            return Err(busy());
        }
        let mode = BrowserAccessMode::ReadOnly;
        let auth = self.auth();
        let (listener, entry) =
            BrowserListener::bind(assets, self._guard.namespace(), auth.clone(), mode).await?;
        let client_id = entry.client_id.clone();
        blocking(move || auth.set_browser_access(&client_id, Some(mode))).await?;
        self.browser = Some(listener);
        Ok(entry)
    }

    pub async fn enable_http_control(&mut self) -> HostResult<HttpControlEntry> {
        if self.http_control.is_some() {
            return Err(busy());
        }
        let (listener, entry) =
            HttpControlListener::bind(self._guard.namespace(), self.auth()).await?;
        self.http_control = Some(listener);
        Ok(entry)
    }

    fn connection_state(&self, handler: Arc<dyn RequestHandler>) -> ConnectionState {
        ConnectionState {
            store: self.store.clone(),
            auth: self.auth.clone(),
            identity: self.identity.clone(),
            pin: self.pin.clone(),
            sessions: self.sessions.clone(),
            normal: self.normal.clone(),
            urgent: self.urgent.clone(),
            handler,
        }
    }

    pub async fn serve_until<F: Future<Output = ()>>(
        &mut self,
        handler: Arc<dyn RequestHandler>,
        shutdown: F,
    ) -> HostResult<()> {
        self.serve(handler, shutdown).await
    }

    async fn serve<F: Future<Output = ()>>(
        &mut self,
        handler: Arc<dyn RequestHandler>,
        shutdown: F,
    ) -> HostResult<()> {
        tokio::pin!(shutdown);
        let stop_requested = handler.stop_requested();
        tokio::pin!(stop_requested);
        let connection = self.connection_state(handler.clone());
        let mut browser_revision = U64::from(0);
        let mut browser = self
            .browser
            .take()
            .map(|listener| listener.start(connection.clone()));
        let http_control = self
            .http_control
            .take()
            .map(|listener| listener.start(connection.clone()));
        let (browser_access, mut browser_requests) = mpsc::channel::<BrowserCommand>(8);
        let connections = Arc::new(Semaphore::new(128));
        let lan_connections = Arc::new(Semaphore::new(32));
        let mut lan_state = connection.clone();
        lan_state.sessions = Sessions::default();
        let (lan_commands, mut lan_requests) = mpsc::channel::<LanCommand>(8);
        let endpoints = LanEndpoints::new(
            self._guard.namespace().to_path_buf(),
            self.identity.clone(),
            self.auth.clone(),
        );
        let access = LocalAccess {
            browser: browser_access,
            lan: lan_commands,
            endpoints: endpoints.clone(),
        };
        let mut lan = LanAccess::new(endpoints, lan_state.sessions.clone());
        let mut tasks = JoinSet::new();
        let mut failure = None;
        let mut stopping = false;
        let mut settlement: Option<Pin<Box<dyn Future<Output = HostResult<()>> + Send>>> = None;
        let mut retry_at = None;
        loop {
            if stopping {
                if let Some(browser) = &browser {
                    browser.stop_accepting();
                }
                if let Some(http_control) = &http_control {
                    http_control.stop_accepting();
                }
            }
            tokio::select! {
                _ = &mut shutdown, if !stopping => {
                    stopping = true;
                    lan.stop();
                    settlement = Some(handler.shutdown());
                },
                _ = &mut stop_requested, if !stopping => {
                    stopping = true;
                    lan.stop();
                    settlement = Some(handler.shutdown());
                },
                _ = async { tokio::time::sleep_until(retry_at.expect("retry deadline")).await }, if retry_at.is_some() => {
                    retry_at = None;
                    settlement = Some(handler.shutdown());
                },
                result = async { settlement.as_mut().expect("settlement owner").await }, if settlement.is_some() => {
                    settlement = None;
                    match result {
                        Err(error) if error.code == "SHUTDOWN_INCOMPLETE" => {
                            // The owner still holds live evidence/work. Keep the listener,
                            // existing recovery connections and instance guard alive.
                            retry_at = Some(tokio::time::Instant::now() + Duration::from_millis(250));
                        }
                        result => {
                            if let Err(error) = result {
                                if failure.is_none() { failure = Some(error); }
                                else { eprintln!("Host cleanup shutdown failed: {}", error.code); }
                            }
                            break;
                        }
                    }
                },
                Some(_) = tasks.join_next(), if !tasks.is_empty() => {},
                Some(command) = browser_requests.recv() => {
                    let result = if stopping {
                        Err(HostError::new("HOST_UNAVAILABLE", "Host is stopping"))
                    } else {
                        manage_access(command.params, self._guard.namespace(), &connection, &mut browser, &mut browser_revision)
                            .await
                    };
                    // The explicit local action was accepted and still settles if its waiter closed.
                    let _ = command.response.send(result);
                },
                Some(command) = lan_requests.recv() => {
                    let result = if stopping {
                        Err(HostError::new("HOST_STOPPING", "The Host is stopping"))
                    } else {
                        lan.manage(command.operator, command.params).await
                    };
                    let _ = command.reply.send(result);
                },
                peer = lan.accept(), if !stopping => {
                    match peer {
                        Ok((stream, admission, lifetime)) => {
                            if let Ok(permit) = lan_connections.clone().try_acquire_owned() {
                                let state = lan_state.clone();
                                tasks.spawn(async move {
                                    let _permit = permit;
                                    let _ = state.serve_lan(&admission, stream, lifetime).await;
                                });
                            }
                        }
                        Err(_) => {
                            eprintln!("LAN listener failed: LAN_CONNECTION_FAILED");
                            lan.stop();
                        }
                    }
                },
                stream = async {
                    #[cfg(test)]
                    if let Some(error) = self.accept_error.take() { return Err(error); }
                    self.listener.accept().await
                }, if failure.is_none() => {
                    let mut stream = match stream {
                        Ok(stream) => stream,
                        Err(error) => {
                            failure = Some(error);
                            stopping = true;
                            lan.stop();
                            if settlement.is_none() {
                                retry_at = None;
                                settlement = Some(handler.shutdown());
                            }
                            continue;
                        }
                    };
                    let Ok(permit) = connections.clone().try_acquire_owned() else {
                        let frame = error_frame(new_request_id(), IpcChannel::Control, busy());
                        let _ = tokio::time::timeout(Duration::from_millis(100), write_frame(&mut stream, &frame, MAX_FRAME_BYTES)).await;
                        continue;
                    };
                    let state = connection.clone();
                    let access = access.clone();
                    tasks.spawn(async move { let _permit = permit; let _ = state.serve(stream, access).await; });
                }
            }
        }
        drop(browser_requests);
        drop(lan_requests);
        tasks.shutdown().await;
        if let Some(browser) = browser
            && let Err(error) = browser.finish().await
        {
            failure.get_or_insert(error);
        }
        if let Some(http_control) = http_control
            && let Err(error) = http_control.finish().await
        {
            failure.get_or_insert(error);
        }
        // Only a completed barrier (or a non-Host handler's ordinary error)
        // reaches here. Incomplete Host settlement never releases this server.
        let store = self.store.clone();
        let checkpoint_result = blocking(move || store.checkpoint()).await;
        if let Err(error) = checkpoint_result {
            if failure.is_some() {
                // 保留最早失败原因；次要清理错误只记录稳定 code。
                eprintln!("Host cleanup checkpoint failed: {}", error.code);
            } else {
                failure = Some(error);
            }
        }
        if let Some(error) = failure {
            return Err(error);
        }
        let namespace = self._guard.namespace().to_path_buf();
        let pin = self.pin.clone();
        let epoch = self.identity.instance_epoch;
        blocking(move || local::shutdown::record_completed_shutdown(&namespace, &pin, epoch)).await
    }
}
impl Drop for HostServer {
    fn drop(&mut self) {
        // guard 在 Drop 返回后才释放；仅移除本实例的确切 socket。
        #[cfg(unix)]
        {
            let _ = std::fs::remove_file(self.listener.endpoint());
        }
    }
}
fn runtime_directory(namespace: &Path, host: &Id) -> HostResult<PathBuf> {
    #[cfg(unix)]
    {
        if namespace.as_os_str().as_encoded_bytes().len() + 48 > 103 {
            use sha2::Digest as _;
            let digest = format!(
                "{:x}",
                sha2::Sha256::digest(format!("{}:{}", namespace.display(), host).as_bytes())
            );
            return Ok(Path::new("/tmp")
                .canonicalize()
                .map_err(|_| storage())?
                .join(format!("swb-{}", &digest[..24])));
        }
    }
    let _ = host;
    Ok(namespace.to_path_buf())
}
fn repair_old_endpoint(namespace: &Path, runtime: &Path, host: &Id) -> HostResult<()> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::FileTypeExt;
        if let Ok(old) = DiscoveryRecord::read(&namespace.join("discovery.json")) {
            let endpoint = Path::new(&old.endpoint);
            if &old.host_id == host
                && endpoint.parent() == Some(runtime)
                && std::fs::symlink_metadata(endpoint).is_ok_and(|m| m.file_type().is_socket())
            {
                std::fs::remove_file(endpoint).map_err(|_| storage())?;
            }
        }
    }
    let _ = (namespace, runtime, host);
    Ok(())
}

#[cfg(test)]
mod shutdown_tests {
    use super::*;
    use serial_workbench_client::{ConnectOptions, HostClient};
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn catalog_query(client: &HostClient) -> Query {
        let attachment = client.attachment();
        Query {
            protocol_version: attachment.protocol_version,
            host_id: attachment.host_id.clone(),
            instance_epoch: attachment.instance_epoch,
            actor_id: attachment.actor_id.clone(),
            request_id: new_request_id(),
            action_id: Id::try_from("catalog.list").unwrap(),
            target: Target {
                host_id: attachment.host_id.clone(),
                kind: ResourceKind::try_from("host").unwrap(),
                id: attachment.host_id.clone(),
                session_id: None,
                session_epoch: None,
            },
            params: serde_json::from_value(serde_json::json!({"pageSize":"100"})).unwrap(),
            reveal_target: RevealTarget {
                page_id: Id::try_from("workbench").unwrap(),
                workspace_id: None,
                session_id: None,
                panel_id: None,
                result_ref: None,
            },
        }
    }

    #[tokio::test]
    async fn prepared_host_publishes_discovery_after_handler_is_ready() {
        let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let mut server = HostServer::prepare(profile.path()).await.unwrap();
        let identity = server.identity().clone();
        let options = ConnectOptions::new(
            profile.path().into(),
            Id::try_from("startup-observer").unwrap(),
            ClientKind::Cli,
        );
        assert!(local::profile_has_running_host(profile.path()).unwrap());
        assert_eq!(
            HostClient::connect(options.clone())
                .await
                .err()
                .unwrap()
                .code,
            "STORAGE_UNAVAILABLE",
        );
        let handler = crate::Host::new(server.store(), server.auth())
            .await
            .unwrap();
        server.publish_discovery().await.unwrap();
        let (stop, stopped) = tokio::sync::oneshot::channel();
        let running = tokio::spawn(async move {
            server
                .serve_until(Arc::new(handler), async {
                    let _ = stopped.await;
                })
                .await
        });
        let client = HostClient::connect_or_start(options).await.unwrap();
        assert_eq!(client.attachment().host_id, identity.host_id);
        assert_eq!(client.attachment().instance_epoch, identity.instance_epoch);
        assert!(matches!(
            client
                .request(RpcRequest::CatalogList(catalog_query(&client)))
                .await,
            Ok(RpcReply::Success { .. }),
        ));
        client.close().await.unwrap();
        stop.send(()).unwrap();
        running.await.unwrap().unwrap();
        assert!(!local::profile_has_running_host(profile.path()).unwrap());
    }

    struct FailingShutdown {
        count: Arc<AtomicUsize>,
        profile: PathBuf,
    }
    impl RequestHandler for FailingShutdown {
        fn handle(&self, _: ConnectionContext, _: RpcRequest) -> HandlerFuture {
            Box::pin(async { Err(HostError::new("UNSUPPORTED_CAPABILITY", "No test handler")) })
        }
        fn shutdown(&self) -> Pin<Box<dyn Future<Output = HostResult<()>> + Send>> {
            assert!(local::profile_has_running_host(&self.profile).unwrap());
            self.count.fetch_add(1, Ordering::SeqCst);
            Box::pin(async {
                Err(HostError::new(
                    "TEST_SHUTDOWN_ERROR",
                    "Injected shutdown failure",
                ))
            })
        }
    }

    #[tokio::test]
    async fn cleanup_error_does_not_skip_checkpoint_or_replace_accept_error() {
        for accept_error in [false, true] {
            let directory =
                tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
            let mut server = HostServer::bind(directory.path()).await.unwrap();
            let database =
                rusqlite::Connection::open(directory.path().join("host-v0/state.sqlite3")).unwrap();
            database.execute_batch("CREATE TABLE cleanup_audit (stage TEXT NOT NULL); CREATE TRIGGER observe_checkpoint AFTER UPDATE OF retention_clock_ns ON host_identity BEGIN INSERT INTO cleanup_audit VALUES('checkpoint'); END;").unwrap();
            if accept_error {
                server.accept_error = Some(HostError::new(
                    "TEST_ACCEPT_ERROR",
                    "Injected listener failure",
                ));
            }
            let shutdown_count = Arc::new(AtomicUsize::new(0));
            let result = server
                .serve_until(
                    Arc::new(FailingShutdown {
                        count: shutdown_count.clone(),
                        profile: directory.path().into(),
                    }),
                    async {
                        if accept_error {
                            std::future::pending::<()>().await;
                        }
                    },
                )
                .await;
            let checkpoints: i64 = database
                .query_row("SELECT count(*) FROM cleanup_audit", [], |row| row.get(0))
                .unwrap();
            assert_eq!(
                checkpoints, 1,
                "checkpoint must still commit after a shutdown failure"
            );
            assert_eq!(shutdown_count.load(Ordering::SeqCst), 1);
            assert_eq!(
                result.unwrap_err().code,
                if accept_error {
                    "TEST_ACCEPT_ERROR"
                } else {
                    "TEST_SHUTDOWN_ERROR"
                }
            );
            assert!(local::profile_has_running_host(directory.path()).unwrap());
            drop(server);
            assert!(!local::profile_has_running_host(directory.path()).unwrap());
        }
    }

    struct ObserveRawDisconnect {
        observed: Mutex<Option<tokio::sync::oneshot::Sender<bool>>>,
    }

    impl RequestHandler for ObserveRawDisconnect {
        fn handle(&self, _: ConnectionContext, _: RpcRequest) -> HandlerFuture {
            Box::pin(async {
                Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "Test requires attach only",
                ))
            })
        }

        fn disconnected(&self, context: &ConnectionContext) {
            if context.channel == IpcChannel::Raw
                && let Some(observer) = self.observed.lock().unwrap().take()
            {
                let _ = observer.send(context.is_closed());
            }
        }
    }

    #[tokio::test]
    async fn raw_disconnect_closes_output_before_releasing_connection_resources() {
        use serial_workbench_client::{ConnectOptions, HostClient};

        let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let mut server = HostServer::bind(profile.path()).await.unwrap();
        let (observed, disconnected) = tokio::sync::oneshot::channel();
        let handler = Arc::new(ObserveRawDisconnect {
            observed: Mutex::new(Some(observed)),
        });
        let (stop, stopped) = tokio::sync::oneshot::channel();
        let running = tokio::spawn(async move {
            server
                .serve_until(handler, async {
                    let _ = stopped.await;
                })
                .await
        });
        let client = HostClient::connect(ConnectOptions::new(
            profile.path().into(),
            Id::try_from("raw-disconnect-observer").unwrap(),
            ClientKind::Cli,
        ))
        .await
        .unwrap();
        let raw = client.connect_raw().await.unwrap();
        raw.close().await.unwrap();
        let closed_at_callback = tokio::time::timeout(Duration::from_secs(5), disconnected)
            .await
            .unwrap()
            .unwrap();
        stop.send(()).unwrap();
        tokio::time::timeout(Duration::from_secs(8), running)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        assert!(
            closed_at_callback,
            "connection-owned state was cleared before output closed"
        );
    }

    struct RetryableShutdown {
        host: crate::Host,
        entered: Arc<tokio::sync::Notify>,
        may_finish: Arc<std::sync::atomic::AtomicBool>,
    }
    impl RequestHandler for RetryableShutdown {
        fn handle(&self, context: ConnectionContext, request: RpcRequest) -> HandlerFuture {
            self.host.handle(context, request)
        }
        fn disconnected(&self, context: &ConnectionContext) {
            self.host.disconnected(context);
        }
        fn shutdown(&self) -> Pin<Box<dyn Future<Output = HostResult<()>> + Send>> {
            self.entered.notify_one();
            let may_finish = self.may_finish.load(Ordering::SeqCst);
            let host = self.host.clone();
            Box::pin(async move {
                if may_finish {
                    host.shutdown().await
                } else {
                    Err(HostError::new(
                        "SHUTDOWN_INCOMPLETE",
                        "Injected unsettled owner",
                    ))
                }
            })
        }
    }

    // A real server/socket boundary test. The process harness separately proves
    // binary lifetime; a library report alone does not establish that result.
    #[tokio::test]
    async fn incomplete_shutdown_keeps_serving_and_holds_instance_until_retry_finishes() {
        let profile = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        let mut server = HostServer::bind(profile.path()).await.unwrap();
        let host = crate::Host::new(server.store(), server.auth())
            .await
            .unwrap();
        let entered = Arc::new(tokio::sync::Notify::new());
        let may_finish = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let handler = Arc::new(RetryableShutdown {
            host,
            entered: entered.clone(),
            may_finish: may_finish.clone(),
        });
        let (stop, stopped) = tokio::sync::oneshot::channel();
        let running = tokio::spawn(async move {
            server
                .serve_until(handler, async {
                    let _ = stopped.await;
                })
                .await
        });
        let client = HostClient::connect(ConnectOptions::new(
            profile.path().into(),
            Id::try_from("shutdown-observer").unwrap(),
            ClientKind::Cli,
        ))
        .await
        .unwrap();
        stop.send(()).unwrap();
        entered.notified().await;
        let held = local::profile_has_running_host(profile.path()).unwrap();
        let still_running = !running.is_finished();
        let query = catalog_query(&client);
        let observed = tokio::time::timeout(
            Duration::from_secs(1),
            client.request(RpcRequest::Query(query)),
        )
        .await;
        may_finish.store(true, Ordering::SeqCst);
        let finished = tokio::time::timeout(Duration::from_secs(5), running).await;
        assert!(
            held && still_running,
            "incomplete settlement must retain the live server and instance lock"
        );
        assert!(
            matches!(observed, Ok(Ok(RpcReply::Success { .. }))),
            "the existing connection must still support read/stop recovery: {observed:?}"
        );
        assert!(
            matches!(finished, Ok(Ok(Ok(())))),
            "settlement retry must eventually finish the server: {finished:?}"
        );
        assert!(!local::profile_has_running_host(profile.path()).unwrap());
    }
}
