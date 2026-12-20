use super::{
    observability::{InputPermit, InputSample, SessionObservability},
    serial::SerialHandoff,
};
use crate::{
    auth::{AuthService, AuthenticatedActor, GrantStamp, HostIdentity},
    state::ProjectionStore,
    storage::Store,
    stream::{SourceBoundary, SourceMeta, StreamHub, StreamKey, StreamSource},
};
use serial_workbench_core::*;
use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex, OnceLock,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};
use tokio::{
    runtime::Handle,
    sync::{Semaphore, oneshot},
};

pub type TransportOpener =
    Arc<dyn Fn(&Id, &SerialConfiguration) -> BackendResult<Box<dyn Transport>> + Send + Sync>;
type DeviceSlot = Arc<tokio::sync::Mutex<Option<Arc<Session>>>>;
type OwnerJoin = Arc<Mutex<Option<JoinHandle<()>>>>;
async fn wait_owner_exit(owner: &OwnerJoin) -> HostResult<()> {
    loop {
        {
            let mut join = owner.lock().map_err(|_| unavailable())?;
            if join.as_ref().is_none_or(JoinHandle::is_finished) {
                if let Some(join) = join.take() {
                    join.join().map_err(|_| unavailable())?;
                }
                return Ok(());
            }
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
}
#[derive(Clone)]
pub struct DeviceService {
    pub(crate) inner: Arc<DeviceInner>,
}
pub(crate) struct DeviceInner {
    pub store: Store,
    pub auth: AuthService,
    pub files: crate::files::FileService,
    pub identity: HostIdentity,
    pub streams: StreamHub,
    pub clock: Arc<dyn Clock>,
    projections: ProjectionStore,
    opener: TransportOpener,
    slots: Mutex<HashMap<Id, DeviceSlot>>,
    sessions: Mutex<HashMap<Id, Arc<Session>>>,
    opening: Mutex<HashMap<Id, Arc<OpeningOwner>>>,
    runtime: Mutex<Option<RuntimeAttachment>>,
    reconnect_jobs: Mutex<HashMap<Id, ReconnectJob>>,
    replay_checks: Arc<Semaphore>,
    identity_grants: super::websocket_tls::grants::IdentityGrants,
    #[cfg(all(test, windows))]
    pub(super) test_websocket_certificate_store:
        Mutex<Option<super::websocket_tls::TestCertificateStore>>,
    pub closing: AtomicBool,
    #[cfg(test)]
    owner_exit_gate: Mutex<Option<Arc<crate::test_support::Gate>>>,
}
pub(crate) struct Session {
    pub closing: Arc<AtomicBool>,
    completed: tokio::sync::watch::Receiver<Option<HostResult<()>>>,
    pub snapshot: Arc<Mutex<SessionSnapshot>>,
    plugin_binding: Option<(Id, JsonObject)>,
    pub source: StreamSource,
    sender: mpsc::SyncSender<BackendCommand>,
    join: OwnerJoin,
    pub document_revision: tokio::sync::Mutex<U64>,
    projections: ProjectionStore,
    pub(crate) observability: Arc<Mutex<SessionObservability>>,
    input_pending: Arc<AtomicBool>,
    control_in_progress: AtomicBool,
    binding_admission: OnceLock<OpenAdmission>,
    opened_by: Option<crate::auth::ActorReference>,
}
struct OpeningOwner {
    closing: Arc<AtomicBool>,
    completed: tokio::sync::watch::Receiver<Option<HostResult<()>>>,
    join: OwnerJoin,
}
impl OpeningOwner {
    // 先等实际清理，再确认线程退出。调用方结束等待不能释放设备。
    fn released(&self) -> HostResult<bool> {
        match &*self.completed.borrow() {
            None => Ok(false),
            Some(Err(error)) => Err(error.clone()),
            Some(Ok(())) => Ok(self
                .join
                .lock()
                .map_err(|_| unavailable())?
                .as_ref()
                .is_none_or(JoinHandle::is_finished)),
        }
    }
    async fn wait(&self) -> HostResult<()> {
        self.closing.store(true, Ordering::SeqCst);
        let mut completed = self.completed.clone();
        let result = completed
            .wait_for(Option::is_some)
            .await
            .map_err(|_| unavailable())?
            .clone()
            .ok_or_else(unavailable)?;
        wait_owner_exit(&self.join).await?;
        result
    }
}
fn retained_cleanup(error: &BackendError) -> Option<HostResult<()>> {
    error.cleanup.as_ref().map(|cleanup| {
        loop {
            if let Some(result) = cleanup.poll() {
                return result;
            }
            thread::sleep(Duration::from_millis(5));
        }
    })
}
fn close_unpublished(backend: &mut dyn Transport) -> HostResult<()> {
    match backend.close() {
        Ok(()) => Ok(()),
        Err(error) => retained_cleanup(&error).unwrap_or(Err(*error.error)),
    }
}
pub(crate) struct ConfigurationChange {
    result: Option<BackendResult<ConfigApplication>>,
    resume: Option<mpsc::SyncSender<()>>,
}
#[derive(Clone, Copy)]
pub(crate) struct TxDispatchFence {
    window: TxDispatchWindow,
    end_mono_ns: u64,
}
impl TxDispatchFence {
    pub(crate) fn new(window: TxDispatchWindow, clock: &dyn Clock) -> HostResult<Self> {
        let mono = clock.mono_ns();
        let wall = Self::check_wall(window, clock)?;
        let remaining_ms = window
            .latest_unix_ms
            .get()
            .saturating_sub(wall)
            .saturating_add(1);
        Ok(Self {
            window,
            end_mono_ns: mono.saturating_add(remaining_ms.saturating_mul(1_000_000)),
        })
    }

    fn check_wall(window: TxDispatchWindow, clock: &dyn Clock) -> HostResult<u64> {
        let observed = clock.wall_time();
        let millis = chrono::DateTime::parse_from_rfc3339(observed.as_str())
            .ok()
            .and_then(|time| u64::try_from(time.timestamp_millis()).ok())
            .ok_or_else(|| HostError::new("CLOCK_UNAVAILABLE", "Host wall clock is unavailable"))?;
        if millis < window.earliest_unix_ms.get() || millis > window.latest_unix_ms.get() {
            return Err(Self::outside_window());
        }
        Ok(millis)
    }

    fn outside_window() -> HostError {
        HostError::new(
            "TX_DISPATCH_WINDOW_MISSED",
            "Host did not start the write within its calendar window",
        )
    }

    pub(crate) fn check(self, clock: &dyn Clock) -> HostResult<()> {
        if clock.mono_ns() >= self.end_mono_ns {
            return Err(Self::outside_window());
        }
        Self::check_wall(self.window, clock).map(|_| ())
    }
}

pub(crate) struct BackendReplaySource {
    pub proof: crate::capture::format::ReplaySourceProof,
    #[cfg(test)]
    pub check_gate: Option<Arc<crate::test_support::Gate>>,
}

pub(crate) struct BackendAdmission {
    pub dispatch_fence: Option<TxDispatchFence>,
    pub grants: Option<(AuthService, GrantStamp)>,
    pub replay_source: Option<BackendReplaySource>,
    pub serial_bridge: Option<Arc<crate::auth::SerialBridgePeer>>,
    pub session_epoch: U64,
    pub actor_id: Id,
    pub lease_id: Option<Id>,
    pub lease: Arc<Mutex<Option<Lease>>>,
    pub cancelled: Arc<AtomicBool>,
}
impl BackendAdmission {
    fn begin(
        &self,
        snapshot: &Mutex<SessionSnapshot>,
        clock: &dyn Clock,
        asserting_break: bool,
    ) -> HostResult<()> {
        let admit = || {
            let begin = || self.begin_authorized(snapshot, clock, asserting_break);
            if let Some(peer) = &self.serial_bridge {
                peer.begin_write(begin)
            } else {
                begin()
            }
        };
        // 与撤权共用提交锁，授权、租约和代次检查后立即释放，不跨后端写入。
        if let Some((auth, stamp)) = &self.grants {
            return auth.commit_grant_stamp(stamp, admit);
        }
        admit()
    }
    fn begin_authorized(
        &self,
        snapshot: &Mutex<SessionSnapshot>,
        clock: &dyn Clock,
        asserting_break: bool,
    ) -> HostResult<()> {
        // 与 renew/revoke 使用同一租约锁；此处是 owner 开始调用的线性化点，
        // 之后直到 backend 调用没有 await，也不跨后端等待持锁。
        let lease = self.lease.lock().map_err(|_| unavailable())?;
        let snapshot = snapshot.lock().map_err(|_| unavailable())?;
        if self.cancelled.load(Ordering::SeqCst) {
            return Err(HostError::new(
                "CANCELLED",
                "Backend submission was cancelled",
            ));
        }
        if snapshot.session_epoch != self.session_epoch {
            return Err(HostError::new("EPOCH_MISMATCH", "Session epoch changed"));
        }
        if snapshot.state != SessionState::Open {
            return Err(unavailable());
        }
        if snapshot.tx_gate == TxGate::ControlUnknown
            && !(asserting_break && snapshot.control_state == ControlState::Asserting)
        {
            return Err(HostError::new(
                "CONTROL_UNKNOWN",
                "Session remains isolated",
            ));
        }
        if let Some(expected) = &self.lease_id {
            if !lease.as_ref().is_some_and(|current| {
                &current.lease_id == expected
                    && current.actor_id == self.actor_id
                    && current.session_epoch == self.session_epoch
                    && current.state == LeaseState::Active
                    && clock.mono_ns() < current.expires_at_mono_ns.get()
            }) {
                return Err(HostError::new(
                    "LEASE_EXPIRED",
                    "Lease expired before backend submission",
                ));
            }
        } else if lease.as_ref().is_some_and(|current| {
            matches!(current.state, LeaseState::Active | LeaseState::Revoking)
        }) {
            return Err(HostError::new("LEASE_CONFLICT", "A lease owns the session"));
        }
        if let Some(fence) = self.dispatch_fence {
            fence.check(clock)?;
        }
        Ok(())
    }
}
impl ConfigurationChange {
    pub fn resume(mut self) {
        if let Some(resume) = self.resume.take() {
            let _ = resume.try_send(());
        }
    }
    pub fn take_result(&mut self) -> BackendResult<ConfigApplication> {
        self.result.take().unwrap_or_else(|| Err(invalid().into()))
    }
    pub fn stop(&mut self) {
        self.resume.take();
    }
}
enum OwnerReply<T> {
    NotStarted(HostError),
    Outcome(BackendResult<T>),
}
impl<T> OwnerReply<T> {
    // 仅明确未开始时允许撤销临时状态。回执丢失仍按驱动可能已执行处理。
    async fn resolve(reply: oneshot::Receiver<Self>) -> HostResult<BackendResult<T>> {
        match reply.await {
            Ok(Self::NotStarted(error)) => Err(error),
            Ok(Self::Outcome(result)) => Ok(result),
            Err(_) => Ok(Err(unavailable().into())),
        }
    }
}
enum ConfigurationAdmission {
    Client(Box<BackendAdmission>),
    Restore { lease_id: Id, session_epoch: U64 },
}

enum BackendCommand {
    SampleInputs(InputSample),
    Drain(
        DrainRequest,
        Option<BackendAdmission>,
        oneshot::Sender<BackendResult<ControlResult>>,
    ),
    Write(
        WritePayload,
        Duration,
        BackendAdmission,
        Option<Arc<OnceLock<u64>>>,
        oneshot::Sender<BackendResult<BackendWrite>>,
    ),
    Configure(
        SerialConfiguration,
        ConfigurationAdmission,
        oneshot::Sender<OwnerReply<ConfigApplication>>,
        mpsc::Receiver<()>,
    ),
    Control(
        ControlCommand,
        Option<BackendAdmission>,
        oneshot::Sender<OwnerReply<ControlResult>>,
    ),
    Close(oneshot::Sender<BackendResult<()>>),
}
fn mailbox_error(error: mpsc::TrySendError<BackendCommand>) -> HostError {
    match error {
        mpsc::TrySendError::Full(_) => HostError::new("HOST_BUSY", "Device owner mailbox is full"),
        mpsc::TrySendError::Disconnected(_) => unavailable(),
    }
}
pub type BindingResolver = Arc<
    dyn Fn(&AuthenticatedActor, &DeviceBindingReference) -> HostResult<DeviceBinding> + Send + Sync,
>;
#[derive(Clone)]
struct RuntimeAttachment {
    directory: Arc<super::DeviceRuntime>,
    resolver: BindingResolver,
}
#[derive(Clone)]
enum OpenAuthority {
    DeviceModify(Option<RequestId>),
    ToolReturn,
}
impl OpenAuthority {
    fn require(
        &self,
        auth: &AuthService,
        actor: &AuthenticatedActor,
        target: &Target,
    ) -> HostResult<()> {
        match self {
            Self::DeviceModify(_) => auth.require(actor, "device.modify", target),
            Self::ToolReturn => {
                auth.require_control(actor)?;
                auth.require(actor, "auth.manage", target)
            }
        }
    }
}
#[derive(Clone)]
struct OpenAdmission {
    authority: OpenAuthority,
    actor: AuthenticatedActor,
    grant_stamp: Option<crate::auth::GrantStamp>,
    binding: Option<(DeviceBindingReference, DeviceBinding)>,
    cancelled: Arc<AtomicBool>,
    expected_session: Option<(Id, U64)>,
}
type OpenCheck = Arc<dyn Fn() -> HostResult<()> + Send + Sync>;

struct PluginOpen {
    host_id: Id,
    provider: crate::node_backend::RegisteredTransport,
    normalized: JsonObject,
    wire_parameters: JsonObject,
    authorize: OpenCheck,
    identity: Option<Digest>,
    #[cfg(all(test, windows))]
    test_certificate_store: Option<super::websocket_tls::TestCertificateStore>,
}

impl PluginOpen {
    fn open(self, runtime: &Handle, closing: Arc<AtomicBool>) -> BackendResult<Box<dyn Transport>> {
        if let Some(identity) = self.identity {
            #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
            {
                let check = self.authorize;
                let provider = self.provider.clone();
                let authorize: OpenCheck = Arc::new(move || {
                    if closing.load(Ordering::Acquire) {
                        return Err(open_cancelled());
                    }
                    provider.current()?;
                    check()
                });
                return super::websocket_tls::open_with_identity(
                    self.provider,
                    self.wire_parameters,
                    identity,
                    authorize,
                    runtime.clone(),
                    #[cfg(all(test, windows))]
                    self.test_certificate_store,
                );
            }
            #[cfg(not(any(windows, target_os = "macos", target_os = "linux")))]
            {
                let _ = (identity, runtime, closing);
                return Err(unsupported_system_identity().into());
            }
        }
        let check = self.authorize;
        let authorize: OpenCheck = Arc::new(move || {
            if closing.load(Ordering::Acquire) {
                return Err(open_cancelled());
            }
            check()
        });
        self.provider
            .open(self.wire_parameters, authorize, &self.host_id, runtime)
    }
}

fn unsupported_system_identity() -> HostError {
    HostError::new(
        "UNSUPPORTED_CAPABILITY",
        "System TLS client identity is unavailable on this platform",
    )
}
struct ResponsibilityPin(Arc<super::DeviceRuntime>, Id);
struct ReconnectJob {
    stop: Arc<AtomicBool>,
    task: tokio::task::JoinHandle<()>,
}
impl Drop for ResponsibilityPin {
    fn drop(&mut self) {
        self.0.unpin(&self.1);
    }
}
/// 外部工具运行期间也保留旧逻辑会话，由另一个端口的打开操作触发的清理不得退休它。
pub struct ReservedToolPort {
    native: SerialHandoff,
    _slot: DeviceSlot,
    _identity: ResponsibilityPin,
    stopped_reconnect: Option<ReconnectStatus>,
}
impl ReservedToolPort {
    pub(crate) fn initial_locator(&self) -> &str {
        self.native.initial_locator()
    }

    pub(crate) fn fingerprint(&self) -> &DeviceFingerprint {
        self.native.fingerprint()
    }

    pub(crate) fn arm_restart_guard(&mut self) -> HostResult<()> {
        self.native.arm_restart_guard()
    }

    pub fn confirm_tool_exit(&mut self) -> HostResult<()> {
        self.native.confirm_tool_exit()
    }
}

impl DeviceService {
    pub(crate) fn validate_websocket_open_input(
        &self,
        target: &Target,
        supplied: JsonObject,
    ) -> HostResult<()> {
        if target.id
            != crate::node_backend::RegisteredTransport::device_id_for_action(
                BUILTIN_WEBSOCKET_TRANSPORT_ACTION,
            )
        {
            return Ok(());
        }
        let provider = self
            .runtime_attachment()?
            .map(|runtime| runtime.directory.plugin_transport(&target.id))
            .transpose()?
            .flatten()
            .filter(crate::node_backend::RegisteredTransport::is_websocket)
            .ok_or_else(|| {
                HostError::new("DEVICE_NOT_FOUND", "The WebSocket transport is unavailable")
            })?;
        let (public, _) = provider.normalize_open_parameters(supplied)?;
        provider.websocket_ca_reference(&public)?;
        Ok(())
    }

    pub(crate) fn authorize_device_identity(
        &self,
        operator: &AuthenticatedActor,
        params: DeviceIdentityGrantParams,
    ) -> HostResult<DeviceIdentityGrantResult> {
        self.inner.auth.require_control(operator)?;
        if !cfg!(any(windows, target_os = "macos", target_os = "linux")) {
            return Err(unsupported_system_identity());
        }
        let provider = self
            .runtime_attachment()?
            .ok_or_else(invalid)?
            .directory
            .plugin_transport(&params.device_id)?
            .filter(|provider| provider.is_signed_websocket())
            .ok_or_else(|| {
                HostError::new(
                    "PERMISSION_DENIED",
                    "Client identity requires the signed WebSocket transport",
                )
            })?;
        provider.current()?;
        let target = Target {
            host_id: self.inner.identity.host_id.clone(),
            kind: ResourceKind::try_from("device")?,
            id: params.device_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        self.inner.identity_grants.issue(
            &self.inner.auth,
            operator,
            &target,
            params,
            self.inner.clock.mono_ns(),
        )
    }

    pub fn attach_runtime(
        &self,
        runtime: Arc<super::DeviceRuntime>,
        resolver: BindingResolver,
    ) -> HostResult<()> {
        let mut attachment = self.inner.runtime.lock().map_err(|_| unavailable())?;
        if attachment.is_some() {
            return Err(HostError::new(
                "REVISION_CONFLICT",
                "Device runtime is already attached",
            ));
        }
        *attachment = Some(RuntimeAttachment {
            directory: runtime,
            resolver,
        });
        Ok(())
    }
    pub async fn open_authorized(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: OpenParams,
        cancelled: Arc<AtomicBool>,
    ) -> HostResult<OpenResult> {
        self.open_authorized_request(actor, target, params, cancelled, None)
            .await
    }

    pub(crate) async fn open_authorized_request(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: OpenParams,
        cancelled: Arc<AtomicBool>,
        request_id: Option<RequestId>,
    ) -> HostResult<OpenResult> {
        self.open_authorized_with(
            actor,
            target,
            params,
            cancelled,
            self.inner.opener.clone(),
            OpenAuthority::DeviceModify(request_id),
        )
        .await
    }
    async fn open_authorized_with(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: OpenParams,
        cancelled: Arc<AtomicBool>,
        opener: TransportOpener,
        authority: OpenAuthority,
    ) -> HostResult<OpenResult> {
        if cancelled.load(Ordering::SeqCst) {
            return Err(open_cancelled());
        }
        let service = self.clone();
        let actor = actor.clone();
        let requested = target.clone();
        let reference = params.binding.clone();
        let admission = blocking(move || {
            authority.require(&service.inner.auth, &actor, &requested)?;
            let binding = reference
                .as_ref()
                .map(|reference| {
                    let runtime = service.runtime_attachment()?.ok_or_else(invalid)?;
                    let binding = (runtime.resolver)(&actor, reference)?;
                    binding.validate()?;
                    Ok((reference.clone(), binding))
                })
                .transpose()?;
            Ok(OpenAdmission {
                authority,
                grant_stamp: service.inner.auth.capture_grants(&actor)?,
                actor,
                binding,
                cancelled,
                expected_session: None,
            })
        })
        .await?;
        self.check_open(target, &params.configuration, &admission)
            .await?;
        let mut opened = self
            .open_with(target, params.clone(), Some(&admission), opener)
            .await?;
        self.record_recent(target, &params.configuration, &mut opened)
            .await;
        if !opened.reused
            && admission
                .binding
                .as_ref()
                .is_some_and(|(_, binding)| binding.reconnect.enabled)
        {
            self.register_reconnect(target.clone(), &opened, admission)
                .await;
            if let Ok(session) = self.session(&open_target(&self.inner.identity, &opened)) {
                opened.revision = session.snapshot()?.revision;
            }
        }
        Ok(opened)
    }
    pub fn new(
        store: Store,
        auth: AuthService,
        identity: HostIdentity,
        streams: StreamHub,
        clock: Arc<dyn Clock>,
        opener: TransportOpener,
        projections: ProjectionStore,
    ) -> Self {
        Self {
            inner: Arc::new(DeviceInner {
                files: crate::files::FileService::new(
                    store.clone(),
                    auth.clone(),
                    identity.clone(),
                ),
                store,
                auth,
                identity,
                streams,
                clock,
                opener,
                projections,
                slots: Mutex::new(HashMap::new()),
                sessions: Mutex::new(HashMap::new()),
                opening: Mutex::new(HashMap::new()),
                runtime: Mutex::new(None),
                reconnect_jobs: Mutex::new(HashMap::new()),
                replay_checks: Arc::new(Semaphore::new(4)),
                identity_grants: Default::default(),
                #[cfg(all(test, windows))]
                test_websocket_certificate_store: Mutex::new(None),
                closing: AtomicBool::new(false),
                #[cfg(test)]
                owner_exit_gate: Mutex::new(None),
            }),
        }
    }
    pub fn virtual_opener() -> TransportOpener {
        Arc::new(|device, config| {
            if device.as_str() != "virtual:echo" {
                return Err(HostError::new("NOT_FOUND", "Device was not found").into());
            }
            Ok(Box::new(super::virtual_backend::VirtualTransport::new(
                config.clone(),
            )))
        })
    }
    pub async fn open(&self, target: &Target, params: OpenParams) -> HostResult<OpenResult> {
        if params.binding.is_some() {
            return Err(invalid());
        }
        self.open_inner(target, params, None).await
    }
    async fn open_inner(
        &self,
        target: &Target,
        params: OpenParams,
        admission: Option<&OpenAdmission>,
    ) -> HostResult<OpenResult> {
        self.open_with(target, params, admission, self.inner.opener.clone())
            .await
    }

    async fn open_with(
        &self,
        target: &Target,
        mut params: OpenParams,
        admission: Option<&OpenAdmission>,
        opener: TransportOpener,
    ) -> HostResult<OpenResult> {
        if target.host_id != self.inner.identity.host_id || target.kind.as_str() != "device" {
            return Err(invalid());
        }
        if self.inner.closing.load(Ordering::SeqCst) {
            return Err(closing());
        }
        let attachment = self.runtime_attachment()?;
        let provider = attachment
            .as_ref()
            .map(|runtime| runtime.directory.plugin_transport(&target.id))
            .transpose()?
            .flatten();
        let plugin = if let Some(provider) = provider {
            if params.binding.is_some() {
                return Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "Plugin transport opens need explicit parameters",
                ));
            }
            let admission = admission.cloned().ok_or_else(|| {
                HostError::new(
                    "PERMISSION_DENIED",
                    "Plugin transport opens require caller authorization",
                )
            })?;
            let files = self.inner.files.clone();
            let actor = admission.actor.clone();
            let service = self.clone();
            let device_target = target.clone();
            let configuration = params.configuration.clone();
            let permissions = provider.spec().permissions.clone();
            let request_admission = admission.clone();
            let authorize: OpenCheck = Arc::new(move || {
                service.check_open_now(&device_target, &configuration, &request_admission)?;
                for permission in &permissions {
                    service.inner.auth.require(
                        &request_admission.actor,
                        permission,
                        &device_target,
                    )?;
                }
                Ok(())
            });
            let request = params.clone();
            let request_target = target.clone();
            let service = self.clone();
            let plugin = blocking(move || {
                authorize()?;
                provider.current()?;
                let supplied = request.transport_params.clone().unwrap_or_default();
                let (mut normalized, identity) = provider.normalize_open_parameters(supplied)?;
                #[cfg(all(test, windows))]
                let test_certificate_store = if identity.is_some() {
                    service.inner.test_websocket_certificate_store.lock().map_err(|_| unavailable())?.clone()
                } else {
                    None
                };
                let mut wire_parameters = normalized.clone();
                let mut authorize =
                    if let Some(reference) = provider.websocket_ca_reference(&normalized)? {
                        let certificate = super::websocket_tls::read_ca_certificates(
                            &files,
                            &reference,
                            &actor,
                            || authorize(),
                        )?;
                        let file_check: OpenCheck =
                            Arc::new(move || {
                                authorize()?;
                                files.require_reference(&reference, &actor, "content.read")
                            });
                        wire_parameters.remove("caCertificateRef");
                        wire_parameters.insert("caCertificatesDer".into(), certificate);
                        file_check
                    } else {
                        authorize
                    };
                let identity = if let Some(identity) = identity {
                    let invalid_identity = || HostError::new(
                        "INVALID_ARGUMENT", "A client certificate SHA-256 requires a WSS client"
                    );
                    if !provider.is_signed_websocket() {
                        return Err(HostError::new("PERMISSION_DENIED", "Client identity requires the signed WebSocket transport"));
                    }
                    if matches!(normalized.get("role"), Some(JsonValue::String(role)) if role != "client")
                        || !matches!(normalized.get("url"), Some(JsonValue::String(url))
                            if url.get(..6).is_some_and(|scheme| scheme.eq_ignore_ascii_case("wss://")))
                    {
                        return Err(invalid_identity());
                    }
                    let OpenAuthority::DeviceModify(Some(request_id)) = &admission.authority else {
                        return Err(HostError::new(
                            "PERMISSION_DENIED", "System identity requires an explicit connection request"
                        ));
                    };
                    let grant = service.inner.identity_grants.claim(
                        &service.inner.auth, &admission.actor, &request_target, request_id,
                        &request, service.inner.clock.mono_ns(),
                    )?;
                    authorize = Arc::new(move || {
                        authorize()?;
                        grant.check(&service.inner.auth, service.inner.clock.mono_ns())
                    });
                    normalized.insert(WSS_CLIENT_CERTIFICATE_PARAMETER.into(), JsonValue::String(identity.as_str().to_owned()));
                    Some(identity)
                } else {
                    None
                };
                Ok(PluginOpen {
                    host_id: request_target.host_id.clone(),
                    provider, normalized, wire_parameters, authorize, identity,
                    #[cfg(all(test, windows))]
                    test_certificate_store,
                })
            })
            .await?;
            // RFC 2217 仅在远端确认参数后开启会话。此处用同一组参数生成线路快照。
            plugin
                .provider
                .apply_session_configuration(&plugin.normalized, &mut params.configuration)?;
            Some(plugin)
        } else {
            if params.transport_params.is_some() {
                if let Some(admission) = admission {
                    self.check_open(target, &params.configuration, admission)
                        .await?;
                }
                return Err(HostError::new(
                    "INVALID_ARGUMENT",
                    "Transport parameters require an active plugin device",
                ));
            }
            None
        };
        let plugin_binding = plugin.as_ref().map(|plugin| {
            (
                plugin.provider.instance_id().clone(),
                plugin.normalized.clone(),
            )
        });
        let slot = {
            let mut slots = self.inner.slots.lock().map_err(|_| unavailable())?;
            let mut retired = Vec::new();
            slots.retain(|device, slot| {
                if device == &target.id || Arc::strong_count(slot) != 1 {
                    return true;
                }
                let Ok(current) = slot.try_lock() else {
                    return true;
                };
                match current.as_ref() {
                    None => false,
                    Some(session) => {
                        if let Ok(state) = session.snapshot() {
                            if state.state == SessionState::Closed
                                && state.tx_gate != TxGate::ControlUnknown
                            {
                                retired.push(state.session_id);
                                false
                            } else {
                                true
                            }
                        } else {
                            true
                        }
                    }
                }
            });
            if !retired.is_empty() {
                self.inner
                    .sessions
                    .lock()
                    .map_err(|_| unavailable())?
                    .retain(|id, _| !retired.contains(id));
            }
            if !slots.contains_key(&target.id) && slots.len() >= 16 {
                return Err(HostError::new(
                    "LIMIT_EXCEEDED",
                    "Session capacity exhausted",
                ));
            }
            slots
                .entry(target.id.clone())
                .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(None)))
                .clone()
        };
        let mut current = slot.lock().await;
        if let Some(admission) = admission {
            self.check_open(target, &params.configuration, admission)
                .await?;
        }
        let explicit_reopen = admission.is_none_or(|request| request.expected_session.is_none());
        if let Some(session) = current.as_ref() {
            let mut snapshot = session.snapshot()?;
            if snapshot.tx_gate == TxGate::ControlUnknown {
                if !explicit_reopen || snapshot.control_state != ControlState::Clear {
                    return Err(HostError::new(
                        "CONTROL_UNKNOWN",
                        "Device requires confirmed line recovery",
                    ));
                }
                // 显式重连也必须等实际资源释放及 owner 退出；旧 TX unknown 不改写。
                session.close().await?;
                self.persist(session).await?;
                snapshot = session.snapshot()?;
            }
            if snapshot.state == SessionState::Closing {
                return Err(HostError::new(
                    "HOST_BUSY",
                    "Session owner is still closing",
                ));
            }
            if snapshot.state == SessionState::Open {
                if let Some(plugin) = &plugin {
                    (plugin.authorize)()?;
                }
                if snapshot.configuration != params.configuration
                    || session.plugin_binding != plugin_binding
                {
                    let mut error = HostError::new(
                        "CONFIGURATION_CONFLICT",
                        "Device is open with a different configuration",
                    );
                    error.details = Some(Box::new(JsonObject::from([(
                        "revision".into(),
                        JsonValue::String(snapshot.revision.to_string()),
                    )])));
                    return Err(error);
                }
                return Ok(OpenResult {
                    session_id: snapshot.session_id,
                    session_epoch: snapshot.session_epoch,
                    revision: snapshot.revision,
                    reused: true,
                    recent_error: None,
                });
            }
            if snapshot.state != SessionState::Closed {
                if snapshot.state != SessionState::Disconnected
                    || !session
                        .completed
                        .borrow()
                        .as_ref()
                        .is_some_and(Result::is_ok)
                {
                    session.close().await?;
                }
                self.persist(session).await?;
            }
        }
        let document_id = document_id(&target.id)?;
        let store = self.inner.store.clone();
        let key = document_id.clone();
        let stored = blocking(move || store.read_document(&key)).await?;
        let previous: Option<SessionSnapshot> =
            stored.as_ref().map(|v| decode(&v.value)).transpose()?;
        if previous.as_ref().is_some_and(|v| {
            v.control_state != ControlState::Clear
                || (v.tx_gate == TxGate::ControlUnknown && !explicit_reopen)
        }) {
            return Err(HostError::new(
                "CONTROL_UNKNOWN",
                "Unsettled line responsibility prevents reopen",
            ));
        }
        let epoch = previous
            .as_ref()
            .map_or(Ok(U64::from(1)), |v| v.session_epoch.checked_next())?;
        let session_id = previous
            .as_ref()
            .map_or_else(new_id, |v| v.session_id.clone());
        let observability = current.as_ref().map_or_else(
            || Arc::new(Mutex::new(SessionObservability::default())),
            |session| session.observability.clone(),
        );
        let returning_tool =
            admission.is_some_and(|request| matches!(request.authority, OpenAuthority::ToolReturn));
        let opened_by = if returning_tool {
            current
                .as_ref()
                .and_then(|session| session.opened_by.clone())
        } else {
            admission.and_then(|request| request.actor.persistent_reference())
        };
        let (ready, opened) = oneshot::channel();
        if let Some(admission) = admission {
            self.check_open(target, &params.configuration, admission)
                .await?;
        }
        let location = match (&attachment, &plugin) {
            (Some(runtime), None) => runtime.directory.watch_location(&target.id)?,
            _ => None,
        };
        let (start, started) = mpsc::sync_channel(1);
        let (sender, receiver) = mpsc::sync_channel(8);
        let closing_signal = Arc::new(AtomicBool::new(false));
        let owner_closing = closing_signal.clone();
        let (completed_send, completed) = tokio::sync::watch::channel(None);
        let owner = Arc::new(OpeningOwner {
            closing: closing_signal.clone(),
            completed: completed.clone(),
            join: Arc::new(Mutex::new(None)),
        });
        let open_authority = plugin
            .as_ref()
            .map(|plugin| (plugin.provider.clone(), plugin.authorize.clone()));
        let device = target.id.clone();
        let config = params.configuration.clone();
        let clock = self.inner.clock.clone();
        let projections = self.inner.projections.clone();
        let identity = self.inner.identity.clone();
        // 注册和启动共用锁；shutdown 关闭 admission 后不会漏掉迟到的打开。
        {
            let mut opening = self.inner.opening.lock().map_err(|_| unavailable())?;
            if self.inner.closing.load(Ordering::SeqCst) {
                return Err(closing());
            }
            if let Some(previous) = opening.get(&target.id) {
                if !previous.released().unwrap_or(false) {
                    return Err(HostError::new(
                        "HOST_BUSY",
                        "Device opening or cleanup remains owned",
                    ));
                }
                if let Some(join) = previous.join.lock().map_err(|_| unavailable())?.take() {
                    let _ = join.join();
                }
            }
            opening.retain(|_, pending| !pending.released().unwrap_or(false));
            if opening.len() >= 16 {
                return Err(HostError::new(
                    "LIMIT_EXCEEDED",
                    "Device opening owner capacity exhausted",
                ));
            }
            opening.insert(target.id.clone(), owner.clone());
            #[cfg(test)]
            let owner_exit_gate = self.inner.owner_exit_gate.lock().unwrap().take();
            let runtime = Handle::current();
            let replay_checks = self.inner.replay_checks.clone();
            let join = thread::Builder::new()
                .name(format!("device-{}", target.id.as_str()))
                .spawn(move || {
                    let opened = match plugin {
                        Some(plugin) => plugin.open(&runtime, owner_closing.clone()),
                        None => opener(&device, &config),
                    };
                    let mut backend = match opened {
                        Ok(v) => v,
                        Err(e) => {
                            let _ = ready.send(Err((*e.error).clone()));
                            completed_send
                                .send_replace(Some(retained_cleanup(&e).unwrap_or(Ok(()))));
                            return;
                        }
                    };
                    let opened_at = clock.mono_ns();
                    if ready
                        .send(Ok((
                            backend.capabilities(),
                            opened_at,
                            backend.line_error_reports(),
                        )))
                        .is_err()
                    {
                        completed_send.send_replace(Some(close_unpublished(backend.as_mut())));
                        return;
                    }
                    let Ok((snapshot, source, observability)) = started.recv() else {
                        completed_send.send_replace(Some(close_unpublished(backend.as_mut())));
                        return;
                    };
                    let result = owner_loop(
                        backend,
                        receiver,
                        snapshot,
                        source,
                        OwnerContext {
                            clock,
                            identity,
                            projections,
                            observability,
                            runtime,
                            replay_checks,
                        },
                        owner_closing,
                    );
                    let cleaned = match result {
                        Ok(()) => Ok(()),
                        Err(error) => retained_cleanup(&error).unwrap_or(Err(*error.error)),
                    };
                    // 这是实际资源清理结果；此前 TX unknown 的业务记录保持独立。
                    completed_send.send_replace(Some(cleaned));
                    #[cfg(test)]
                    if let Some(gate) = owner_exit_gate {
                        gate.hold();
                    }
                })
                .map_err(|_| {
                    opening.remove(&target.id);
                    unavailable()
                })?;
            *owner.join.lock().map_err(|_| unavailable())? = Some(join);
        }
        // 发布失败只结束调用等待；owner 保留到实际原生清理结算。
        let prepared: HostResult<_> = async {
            // 冷启动的隔离记录仅在本次显式打开真实成功后替换，不提前解除持久隔离。
            let (capabilities, opened_at, line_errors) =
                opened.await.map_err(|_| unavailable())??;
            if let Some(admission) = admission {
                self.check_open(target, &params.configuration, admission)
                    .await?;
            }
            if let Some((provider, authorize)) = open_authority {
                blocking(move || {
                    provider.current()?;
                    authorize()
                })
                .await?;
            }
            let snapshot = SessionSnapshot {
                reconnect: None,
                session_id: session_id.clone(),
                device_id: target.id.clone(),
                session_epoch: epoch,
                revision: previous
                    .as_ref()
                    .map_or(Ok(U64::from(1)), |v| v.revision.checked_next())?,
                configuration_revision: previous.as_ref().map_or(Ok(U64::from(1)), |v| {
                    v.configuration_revision.checked_next()
                })?,
                state: SessionState::Open,
                configuration: params.configuration,
                read_only: previous.as_ref().is_some_and(|v| v.read_only),
                tx_gate: TxGate::Ready,
                control_state: ControlState::Clear,
                capabilities,
                lease: None,
            };
            let expected = stored.map_or(U64::from(0), |v| v.revision);
            let value = object(&snapshot)?;
            let store = self.inner.store.clone();
            let persisted = blocking(move || {
                // 打开、能力读取和验权都可能阻塞。接纳前复核定位，失败由原 owner 关闭句柄。
                if let Some(location) = location {
                    location.check()?;
                }
                store.compare_and_swap_document(&document_id, expected, value)
            })
            .await?;
            let target = Target {
                host_id: self.inner.identity.host_id.clone(),
                kind: ResourceKind::try_from("session")?,
                id: session_id.clone(),
                session_id: Some(session_id.clone()),
                session_epoch: Some(epoch),
            };
            if returning_tool && let (Some(owner), Some(previous)) = (&opened_by, &previous) {
                let owner = owner.clone();
                let auth = self.inner.auth.clone();
                let old_target = Target {
                    session_epoch: Some(previous.session_epoch),
                    ..target.clone()
                };
                let next_target = target.clone();
                blocking(move || {
                    auth.continue_tool_session_grants(&owner, &old_target, &next_target)
                })
                .await?;
            }
            let source = self.inner.streams.register_source(
                StreamKey {
                    session_id: session_id.clone(),
                    session_epoch: epoch,
                },
                target.clone(),
            )?;
            if let Err(error) = source.append_boundary(
                source_meta(
                    &self.inner.identity,
                    self.inner.clock.as_ref(),
                    snapshot.configuration_revision,
                ),
                SourceBoundary::Lifecycle(object(&serde_json::json!({"state":"open"}))?),
            ) {
                let _ = source.fail(error.clone());
                return Err(error);
            }
            let session_scope = scope_id(&snapshot.session_id)?;
            let activity_scope = crate::state::session_activity_scope(&snapshot.session_id)?;
            self.inner
                .auth
                .bind_lan_session(&target, &snapshot.device_id)?;
            let scopes = [
                (
                    session_scope,
                    Id::try_from("session.changed")?,
                    object(&snapshot)?,
                ),
                (
                    activity_scope,
                    Id::try_from("activity.changed")?,
                    object(&serde_json::json!({"items":[]}))?,
                ),
            ];
            let published = scopes.into_iter().try_for_each(|(scope, event, state)| {
                match self.inner.projections.register_scope(
                    scope.clone(),
                    target.clone(),
                    "metadata.read".into(),
                    state.clone(),
                ) {
                    Ok(()) => Ok(()),
                    Err(error) if error.code == "REVISION_CONFLICT" => self
                        .inner
                        .projections
                        .commit_for_target(&scope, target.clone(), event, state.clone(), state)
                        .map(|_| ()),
                    Err(error) => Err(error),
                }
            });
            if let Err(error) = published {
                let _ = source.close();
                return Err(error);
            }
            Ok((snapshot, source, persisted.revision, opened_at, line_errors))
        }
        .await;
        let (snapshot, source, document_revision, opened_at, line_errors) = match prepared {
            Ok(v) => v,
            Err(error) => {
                drop(start);
                closing_signal.store(true, Ordering::SeqCst);
                return Err(error);
            }
        };
        let snapshot = Arc::new(Mutex::new(snapshot));
        observability
            .lock()
            .map_err(|_| unavailable())?
            .connected(epoch, opened_at, line_errors);
        start
            .send((snapshot.clone(), source.clone(), observability.clone()))
            .map_err(|_| unavailable())?;
        let session = Arc::new(Session {
            closing: closing_signal,
            completed,
            snapshot,
            plugin_binding,
            source,
            sender,
            join: owner.join.clone(),
            document_revision: tokio::sync::Mutex::new(document_revision),
            projections: self.inner.projections.clone(),
            observability,
            input_pending: Arc::new(AtomicBool::new(false)),
            control_in_progress: AtomicBool::new(false),
            binding_admission: admission
                .filter(|request| request.binding.is_some())
                .cloned()
                .map(OnceLock::from)
                .unwrap_or_default(),
            opened_by,
        });
        let result = session.snapshot()?;
        self.inner
            .sessions
            .lock()
            .map_err(|_| unavailable())?
            .insert(session_id, session.clone());
        *current = Some(session);
        self.inner
            .opening
            .lock()
            .map_err(|_| unavailable())?
            .remove(&target.id);
        Ok(OpenResult {
            session_id: result.session_id,
            session_epoch: result.session_epoch,
            revision: result.revision,
            reused: false,
            recent_error: None,
        })
    }
    /// 配方发现只观察已登记的原生串口和当前会话，不预留设备。
    pub(crate) async fn tool_recipe_device(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
    ) -> HostResult<Option<DeviceFingerprint>> {
        self.require_tool_control(actor, target).await?;
        let snapshot = self.snapshot(target).await?;
        if snapshot.state != SessionState::Open
            || snapshot.read_only
            || snapshot.control_state != ControlState::Clear
            || snapshot.tx_gate != TxGate::Ready
        {
            return Ok(None);
        }
        let Some(attachment) = self.runtime_attachment()? else {
            return Ok(None);
        };
        let directory = attachment.directory.native_list()?;
        if directory.stale {
            return Ok(None);
        }
        Ok(directory
            .devices
            .iter()
            .find(|device| {
                device.device_id == snapshot.device_id
                    && device.fingerprint.transport == DeviceTransportKind::Serial
            })
            .filter(|device| {
                super::serial::find_handoff_identity(device, &directory.devices).is_ok()
            })
            .map(|device| device.fingerprint.clone()))
    }

    /// 先预留实际原生设备，再由传输调度器结算并关闭精确会话代次。
    pub async fn reserve_native_tool(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
    ) -> HostResult<ReservedToolPort> {
        self.require_tool_control(actor, target).await?;
        let session = self.session(target)?;
        let device = session.snapshot()?.device_id;
        let slot = self
            .inner
            .slots
            .lock()
            .map_err(|_| unavailable())?
            .get(&device)
            .cloned()
            .ok_or_else(unavailable)?;
        let current = slot.lock().await;
        let state = session.snapshot()?;
        if self.inner.closing.load(Ordering::SeqCst)
            || !current
                .as_ref()
                .is_some_and(|active| Arc::ptr_eq(active, &session))
            || state.state != SessionState::Open
            || state.read_only
            || state.control_state != ControlState::Clear
            || state.tx_gate != TxGate::Ready
        {
            return Err(tool_handoff_unavailable());
        }
        let runtime = self
            .runtime_attachment()?
            .ok_or_else(unavailable)?
            .directory;
        let native = runtime.reserve_tool_handoff(&device)?;
        Ok(ReservedToolPort {
            native,
            _slot: slot.clone(),
            _identity: ResponsibilityPin(runtime, device),
            stopped_reconnect: state
                .reconnect
                .filter(|status| status.state == ReconnectState::Stopped),
        })
    }

    /// 工具只能取得已经核对的端口地址。新鲜目录和旧 owner 的实际退出都必须通过。
    pub async fn begin_native_tool(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        handoff: &mut ReservedToolPort,
    ) -> HostResult<String> {
        self.require_tool_control(actor, target).await?;
        let session = self.session(target)?;
        let previous = session.snapshot()?;
        if !handoff.native.is_for(&previous.device_id)
            || previous.control_state != ControlState::Clear
            || previous.tx_gate == TxGate::ControlUnknown
            || !session.cleanup_confirmed()?
        {
            return Err(tool_handoff_unavailable());
        }
        let directory = self.refresh_native_tool_devices().await?;
        self.require_tool_control(actor, target).await?;
        handoff.native.begin_tool(&directory)
    }

    /// 按正常会话持久化及授权路径开启新代次。返回前一直保留独占预约。
    pub async fn return_native_tool(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        handoff: &ReservedToolPort,
        cancelled: Arc<AtomicBool>,
    ) -> HostResult<OpenResult> {
        self.require_tool_control(actor, target).await?;
        let session = self.session(target)?;
        let previous = session.snapshot()?;
        if !handoff.native.is_for(&previous.device_id) || !session.cleanup_confirmed()? {
            return Err(tool_handoff_unavailable());
        }
        let directory = self.refresh_native_tool_devices().await?;
        let (device, opener) = handoff.native.return_opener(&directory)?;
        if device != previous.device_id {
            return Err(HostError::new(
                "REQUIRES_REBIND",
                "The device directory identity changed during handoff",
            ));
        }
        let target = Target {
            host_id: target.host_id.clone(),
            kind: ResourceKind::try_from("device")?,
            id: device,
            session_id: None,
            session_epoch: None,
        };
        let mut opened = self
            .open_authorized_with(
                actor,
                &target,
                OpenParams {
                    configuration: previous.configuration,
                    binding: None,
                    transport_params: None,
                },
                cancelled,
                opener,
                OpenAuthority::ToolReturn,
            )
            .await?;
        if !opened.reused
            && let Some(binding) = session.binding_admission.get().cloned()
        {
            self.restore_tool_binding(
                &target,
                &mut opened,
                binding,
                handoff.stopped_reconnect.as_ref(),
            )
            .await;
        }
        Ok(opened)
    }

    async fn refresh_native_tool_devices(&self) -> HostResult<DeviceList> {
        self.runtime_attachment()?
            .ok_or_else(unavailable)?
            .directory
            .refresh_native()
            .await
    }

    async fn restore_tool_binding(
        &self,
        device: &Target,
        opened: &mut OpenResult,
        mut admission: OpenAdmission,
        stopped: Option<&ReconnectStatus>,
    ) {
        let target = open_target(&self.inner.identity, opened);
        let Ok(session) = self.session(&target) else {
            return;
        };
        let Ok(snapshot) = session.snapshot() else {
            return;
        };
        let Some((_, binding)) = admission.binding.as_ref() else {
            return;
        };
        let enabled = binding.reconnect.enabled;
        // 归还旧绑定沿用原打开者的授权戳。新代次的重连期望由原有登记路径设置。
        admission.expected_session = None;
        let valid = self
            .check_open(device, &snapshot.configuration, &admission)
            .await;
        if valid.is_ok() {
            let _ = session.binding_admission.set(admission.clone());
        }
        if enabled {
            match (stopped, valid) {
                (Some(status), _) => {
                    let _ = self
                        .reconnect_status(
                            &session,
                            ReconnectState::Stopped,
                            status.attempts.get(),
                            status.last_error.clone(),
                        )
                        .await;
                }
                (None, Err(error)) => {
                    let _ = self
                        .reconnect_status(&session, ReconnectState::Stopped, 0, Some(error))
                        .await;
                }
                (None, Ok(())) => {
                    self.register_reconnect(device.clone(), opened, admission)
                        .await
                }
            }
        }
        if let Ok(snapshot) = session.snapshot() {
            opened.revision = snapshot.revision;
        }
    }

    async fn require_tool_control(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
    ) -> HostResult<()> {
        if target.session_id.as_ref() != Some(&target.id)
            || self.inner.closing.load(Ordering::SeqCst)
        {
            return Err(tool_handoff_unavailable());
        }
        let auth = self.inner.auth.clone();
        let actor = actor.clone();
        let target = target.clone();
        blocking(move || OpenAuthority::ToolReturn.require(&auth, &actor, &target)).await
    }

    pub async fn snapshot(&self, target: &Target) -> HostResult<SessionSnapshot> {
        self.session(target)?.snapshot()
    }
    pub(crate) fn session(&self, target: &Target) -> HostResult<Arc<Session>> {
        if target.host_id != self.inner.identity.host_id || target.kind.as_str() != "session" {
            return Err(invalid());
        }
        let session = self
            .inner
            .sessions
            .lock()
            .map_err(|_| unavailable())?
            .get(&target.id)
            .cloned()
            .ok_or_else(|| HostError::new("NOT_FOUND", "Session was not found"))?;
        if target.session_epoch != Some(session.snapshot()?.session_epoch) {
            return Err(HostError::new("EPOCH_MISMATCH", "Session epoch changed"));
        }
        Ok(session)
    }
    pub(crate) async fn persist(&self, session: &Session) -> HostResult<()> {
        let mut revision = session.document_revision.lock().await;
        let snapshot = session.snapshot()?;
        let key = document_id(&snapshot.device_id)?;
        let value = object(&snapshot)?;
        let store = self.inner.store.clone();
        let expected = *revision;
        *revision = blocking(move || store.compare_and_swap_document(&key, expected, value))
            .await?
            .revision;
        self.publish(&snapshot)?;
        Ok(())
    }
    pub(crate) fn publish(&self, snapshot: &SessionSnapshot) -> HostResult<()> {
        let value = object(snapshot)?;
        self.inner.projections.commit(
            &scope_id(&snapshot.session_id)?,
            Id::try_from("session.changed")?,
            value.clone(),
            value,
        )?;
        Ok(())
    }
    pub(crate) async fn publish_lease(
        &self,
        session: &Session,
        lease: Option<Lease>,
    ) -> HostResult<()> {
        {
            let mut state = session.snapshot.lock().map_err(|_| invalid())?;
            state.lease = lease;
            state.revision = state.revision.checked_next()?;
        }
        self.persist(session).await
    }
    pub(crate) fn meta(&self, session: &Session) -> HostResult<SourceMeta> {
        Ok(source_meta(
            &self.inner.identity,
            self.inner.clock.as_ref(),
            session.snapshot()?.configuration_revision,
        ))
    }
    pub(crate) fn sessions(&self) -> HostResult<Vec<Arc<Session>>> {
        Ok(self
            .inner
            .sessions
            .lock()
            .map_err(|_| unavailable())?
            .values()
            .cloned()
            .collect())
    }
    pub async fn shutdown(&self) -> HostResult<()> {
        let opening: Vec<_> = {
            let opening = self.inner.opening.lock().map_err(|_| unavailable())?;
            self.inner.closing.store(true, Ordering::SeqCst);
            opening.values().cloned().collect()
        };
        for owner in &opening {
            owner.closing.store(true, Ordering::SeqCst);
        }
        let runtime = self.runtime_attachment()?;
        if let Some(runtime) = &runtime {
            runtime.directory.stop();
        }
        let jobs: Vec<_> = self
            .inner
            .reconnect_jobs
            .lock()
            .map_err(|_| unavailable())?
            .drain()
            .map(|(_, job)| job)
            .collect();
        for job in &jobs {
            job.stop.store(true, Ordering::SeqCst);
        }
        for job in jobs {
            let _ = job.task.await;
        }
        let mut failure =
            runtime.and_then(|attachment| attachment.directory.require_tool_quiescence().err());
        for owner in opening {
            if let Err(error) = owner.wait().await {
                failure.get_or_insert(error);
            }
        }
        let sessions = self.sessions()?;
        for session in &sessions {
            session.request_close()?;
        }
        for session in sessions {
            if session.cleanup_confirmed()? {
                continue;
            }
            // The Host owns this wait across its settlement budgets. A UI
            // close timeout is not a terminal result of native cleanup.
            if let Err(error) = session.finish_close().await {
                failure.get_or_insert(error);
            }
            if let Err(error) = self.persist(&session).await {
                failure.get_or_insert(error);
            }
        }
        failure.map_or(Ok(()), Err)
    }
}
impl Session {
    pub(crate) async fn wait_terminated(&self) {
        let mut completed = self.completed.clone();
        let _ = completed.wait_for(Option::is_some).await;
    }

    pub(super) async fn sample_inputs(&self, epoch: U64) -> HostResult<SessionInputs> {
        let permit = InputPermit::acquire(&self.input_pending)?;
        let (reply, receive) = oneshot::channel();
        {
            let state = self.snapshot.lock().map_err(|_| unavailable())?;
            if state.session_epoch != epoch {
                return Err(HostError::new("EPOCH_MISMATCH", "Session epoch changed"));
            }
            if self.closing.load(Ordering::SeqCst) || state.state != SessionState::Open {
                return Err(HostError::new(
                    "HOST_BUSY",
                    "Session is not open for input sampling",
                ));
            }
            self.sender
                .try_send(BackendCommand::SampleInputs(InputSample {
                    epoch,
                    reply,
                    permit,
                }))
                .map_err(|error| match error {
                    mpsc::TrySendError::Full(_) => {
                        HostError::new("HOST_BUSY", "Device control queue is full")
                    }
                    mpsc::TrySendError::Disconnected(_) => unavailable(),
                })?;
        }
        receive.await.map_err(|_| unavailable())?
    }
    pub fn snapshot(&self) -> HostResult<SessionSnapshot> {
        self.snapshot
            .lock()
            .map(|v| v.clone())
            .map_err(|_| unavailable())
    }
    // 配置、BREAK 与 RS-485 换向共用调度器的独占轮次。持快照锁登记，提前返回或取消也释放标记。
    pub(crate) fn begin_control_change(&self) -> impl Drop + '_ {
        struct Change<'a>(&'a AtomicBool);
        impl Drop for Change<'_> {
            fn drop(&mut self) {
                self.0.store(false, Ordering::SeqCst);
            }
        }
        self.control_in_progress.store(true, Ordering::SeqCst);
        Change(&self.control_in_progress)
    }
    fn reconnect_snapshot(&self) -> HostResult<(SessionSnapshot, bool)> {
        let state = self.snapshot.lock().map_err(|_| unavailable())?;
        Ok((
            state.clone(),
            self.control_in_progress.load(Ordering::SeqCst),
        ))
    }
    pub(crate) fn allows_credential_write(&self, state: &SessionSnapshot) -> bool {
        self.plugin_binding.is_none() && state.device_id.as_str() != "virtual:echo"
    }
    pub async fn write(
        &self,
        bytes: WritePayload,
        wait: Duration,
        admission: BackendAdmission,
    ) -> BackendResult<BackendWrite> {
        self.write_observed(bytes, wait, admission, None).await
    }

    pub(crate) async fn write_observed(
        &self,
        bytes: WritePayload,
        wait: Duration,
        admission: BackendAdmission,
        first_event: Option<Arc<OnceLock<u64>>>,
    ) -> BackendResult<BackendWrite> {
        let (send, receive) = oneshot::channel();
        if let Err(error) = self.sender.try_send(BackendCommand::Write(
            bytes,
            wait,
            admission,
            first_event,
            send,
        )) {
            // try_send 返回命令本身：owner 未接纳，不能把已知零写入结算为 unknown。
            return Ok(BackendWrite {
                accepted_ranges: vec![],
                unknown_ranges: vec![],
                error: Some(mailbox_error(error)),
            });
        }
        match receive.await {
            Ok(result) => result,
            Err(_) => {
                let error = unavailable();
                disconnected(&self.snapshot, &self.projections);
                let _ = self.source.fail_backend(error.clone());
                Err(error.into())
            }
        }
    }
    pub async fn configure(
        &self,
        config: SerialConfiguration,
        admission: BackendAdmission,
    ) -> HostResult<ConfigurationChange> {
        self.submit_configuration(config, ConfigurationAdmission::Client(Box::new(admission)))
            .await
    }
    pub(crate) async fn restore_trial_configuration(
        &self,
        config: SerialConfiguration,
        lease: &Lease,
    ) -> HostResult<ConfigurationChange> {
        self.submit_configuration(
            config,
            ConfigurationAdmission::Restore {
                lease_id: lease.lease_id.clone(),
                session_epoch: lease.session_epoch,
            },
        )
        .await
    }
    async fn submit_configuration(
        &self,
        config: SerialConfiguration,
        admission: ConfigurationAdmission,
    ) -> HostResult<ConfigurationChange> {
        let (send, receive) = oneshot::channel();
        let (resume, resumed) = mpsc::sync_channel(1);
        self.sender
            .try_send(BackendCommand::Configure(config, admission, send, resumed))
            .map_err(mailbox_error)?;
        let result = OwnerReply::resolve(receive).await?;
        Ok(ConfigurationChange {
            result: Some(result),
            resume: Some(resume),
        })
    }
    pub async fn control(
        &self,
        command: ControlCommand,
        admission: Option<BackendAdmission>,
    ) -> BackendResult<ControlResult> {
        self.control_outcome(command, admission).await?
    }

    // 清空驱动缓冲区时，明确未执行的拒绝不能在 Raw 流中产生缺口。
    pub(crate) async fn control_outcome(
        &self,
        command: ControlCommand,
        admission: Option<BackendAdmission>,
    ) -> HostResult<BackendResult<ControlResult>> {
        let (send, receive) = oneshot::channel();
        {
            // 和 close 的状态迁移共用锁，关闭后不能再由普通查询填充邮箱。
            let state = self.snapshot.lock().map_err(|_| unavailable())?;
            if matches!(command, ControlCommand::QueueStatus)
                && matches!(state.state, SessionState::Closing | SessionState::Closed)
            {
                return Err(HostError::new("HOST_BUSY", "Session is closing"));
            }
            self.sender
                .try_send(BackendCommand::Control(command, admission, send))
                .map_err(mailbox_error)?;
        }
        OwnerReply::resolve(receive).await
    }
    pub async fn drain(
        &self,
        request: DrainRequest,
        admission: BackendAdmission,
    ) -> BackendResult<ControlResult> {
        self.enqueue_drain(request, Some(admission)).await
    }

    // 已提交的字节可能仍在驱动队列。撤权或取消不得让 RTS 提前切回接收。
    pub(crate) async fn finish_transmission(&self, wait: Duration) -> BackendResult<ControlResult> {
        self.enqueue_drain(
            DrainRequest {
                wait,
                cancelled: Arc::new(AtomicBool::new(false)),
                closing: self.closing.clone(),
            },
            None,
        )
        .await
    }

    async fn enqueue_drain(
        &self,
        mut request: DrainRequest,
        admission: Option<BackendAdmission>,
    ) -> BackendResult<ControlResult> {
        if self.closing.load(Ordering::SeqCst) {
            return Err(HostError::new("HOST_BUSY", "Session is closing").into());
        }
        request.closing = self.closing.clone();
        let (send, receive) = oneshot::channel();
        self.sender
            .try_send(BackendCommand::Drain(request, admission, send))
            .map_err(|_| {
                BackendError::from(HostError::new("HOST_BUSY", "Device owner mailbox is full"))
            })?;
        receive
            .await
            .map_err(|_| BackendError::from(unavailable()))?
    }

    pub async fn close(&self) -> HostResult<()> {
        self.request_close()?;
        match tokio::time::timeout(Duration::from_millis(250), self.finish_close()).await {
            Ok(result) => result,
            Err(_) => {
                let error =
                    HostError::new("CONTROL_UNKNOWN", "Native owner cleanup is not confirmed");
                if let Ok(mut state) = self.snapshot.lock() {
                    state.tx_gate = TxGate::ControlUnknown;
                }
                let _ = self.source.fail(error.clone());
                Err(error)
            }
        }
    }

    pub(crate) fn cleanup_confirmed(&self) -> HostResult<bool> {
        Ok(self.snapshot()?.state == SessionState::Closed
            && self.completed.borrow().as_ref().is_some_and(Result::is_ok)
            && self.join.lock().map_err(|_| unavailable())?.is_none())
    }

    fn request_close(&self) -> HostResult<()> {
        self.closing.store(true, Ordering::SeqCst);
        {
            let mut state = self.snapshot.lock().map_err(|_| unavailable())?;
            if state.state != SessionState::Closed {
                state.state = SessionState::Closing;
                if state.tx_gate != TxGate::ControlUnknown {
                    state.tx_gate = TxGate::Closing;
                }
            }
        }
        let (send, _) = oneshot::channel();
        // 仅唤醒提示；关闭责任由独立 sideband 承载，不依赖业务邮箱空位。
        let _ = self.sender.try_send(BackendCommand::Close(send));
        Ok(())
    }

    async fn finish_close(&self) -> HostResult<()> {
        let mut completed = self.completed.clone();
        let result = completed
            .wait_for(Option::is_some)
            .await
            .map_err(|_| unavailable())?
            .clone()
            .unwrap_or_else(|| Err(unavailable()));
        // The native cleanup receipt and the owner thread's actual exit are
        // both required, including retries after a Closed snapshot was emitted.
        wait_owner_exit(&self.join).await?;
        {
            let mut state = self.snapshot.lock().map_err(|_| unavailable())?;
            // The owner may have finished before this explicit close request.
            // Its confirmed result settles the request in either ordering.
            if result.is_ok() {
                state.state = SessionState::Closed;
                if state.tx_gate != TxGate::ControlUnknown {
                    state.tx_gate = TxGate::Disconnected;
                }
            } else {
                state.state = SessionState::Disconnected;
                state.tx_gate = TxGate::ControlUnknown;
            }
        }
        if result.is_ok() {
            self.source.close()?;
        }
        result
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::SeqCst);
        if let Ok(mut state) = self.snapshot.lock() {
            if state.state != SessionState::Closed {
                state.state = SessionState::Closing;
            }
            if state.tx_gate != TxGate::ControlUnknown {
                state.tx_gate = TxGate::Closing;
            }
        }
        let (send, _) = oneshot::channel();
        let _ = self.sender.try_send(BackendCommand::Close(send));
        if let Ok(mut join) = self.join.lock()
            && join.as_ref().is_some_and(JoinHandle::is_finished)
            && let Some(join) = join.take()
        {
            let _ = join.join();
        }
    }
}
struct PendingReplayWrite {
    bytes: WritePayload,
    wait: Duration,
    admission: BackendAdmission,
    reply: oneshot::Sender<BackendResult<BackendWrite>>,
    ready: oneshot::Receiver<HostResult<BackendReplaySource>>,
}

impl PendingReplayWrite {
    fn poll(&mut self, closing: bool) -> Option<HostResult<BackendReplaySource>> {
        if closing {
            return Some(Err(closing_error()));
        }
        if self.admission.cancelled.load(Ordering::SeqCst) {
            return Some(Err(HostError::new(
                "CANCELLED",
                "Backend submission was cancelled",
            )));
        }
        match self.ready.try_recv() {
            Ok(result) => Some(result),
            Err(oneshot::error::TryRecvError::Empty) => None,
            Err(oneshot::error::TryRecvError::Closed) => Some(Err(unavailable())),
        }
    }
}

fn rejected_write(error: HostError) -> BackendWrite {
    BackendWrite {
        accepted_ranges: vec![],
        unknown_ranges: vec![],
        error: Some(error),
    }
}

fn unknown_write(length: usize, error: HostError) -> BackendWrite {
    BackendWrite {
        accepted_ranges: vec![],
        unknown_ranges: vec![ByteRange {
            start: 0.into(),
            end: (length as u64).into(),
        }],
        error: Some(error),
    }
}

fn complete_write(
    snapshot: &Mutex<SessionSnapshot>,
    reply: oneshot::Sender<BackendResult<BackendWrite>>,
    result: BackendResult<BackendWrite>,
) {
    // 必须在交回结果前关闭发送入口，避免排队请求在未知写入之后继续执行。
    if !matches!(&result, Ok(write) if write.unknown_ranges.is_empty())
        && let Ok(mut state) = snapshot.lock()
    {
        state.tx_gate = TxGate::ControlUnknown;
    }
    let _ = reply.send(result);
}

struct PendingWriteReply {
    job: Box<dyn PendingWrite>,
    reply: oneshot::Sender<BackendResult<BackendWrite>>,
    wait: BackendWait,
    length: usize,
}
struct PendingLineControlReply {
    job: Box<dyn PendingLineControl>,
    line: ControlLine,
    reply: oneshot::Sender<OwnerReply<ControlResult>>,
}

struct PendingDrainReply {
    job: Box<dyn PendingDrain>,
    reply: oneshot::Sender<BackendResult<ControlResult>>,
    wait: BackendWait,
}
struct BackendWait {
    deadline: u64,
    cancelled: Arc<AtomicBool>,
    native_cancelled: Arc<AtomicBool>,
    cleanup_at: Option<Instant>,
    timed_out: bool,
}
impl BackendWait {
    fn cleanup_expired(&mut self, clock: &dyn Clock, closing: bool) -> bool {
        let cancelled = self.cancelled.load(Ordering::SeqCst);
        if clock.mono_ns() >= self.deadline && !cancelled && !closing {
            self.timed_out = true;
        }
        if closing || cancelled || self.timed_out {
            self.native_cancelled.store(true, Ordering::SeqCst);
            self.cleanup_at.get_or_insert_with(Instant::now);
        }
        self.cleanup_at
            .is_some_and(|at| at.elapsed() >= Duration::from_millis(150))
    }
    fn normalize_error(&self, error: &mut HostError) {
        if self.timed_out && error.code == "CANCELLED" {
            error.code = "WRITE_TIMEOUT".into();
            error.message = "Serial operation wait expired".into();
        }
    }
    fn normalize_write(
        &self,
        result: &mut BackendResult<BackendWrite>,
        observability: &Mutex<SessionObservability>,
    ) -> HostResult<()> {
        let error = match result {
            Ok(write) => write.error.as_mut(),
            Err(error) => Some(error.error.as_mut()),
        };
        if let Some(error) = error {
            // 领域超时也会请求原生取消，按回执的最终错误码计数。
            self.normalize_error(error);
            observability
                .lock()
                .map_err(|_| unavailable())?
                .write_error(error);
        }
        Ok(())
    }
}
struct OwnerContext {
    clock: Arc<dyn Clock>,
    identity: HostIdentity,
    projections: ProjectionStore,
    observability: Arc<Mutex<SessionObservability>>,
    runtime: Handle,
    replay_checks: Arc<Semaphore>,
}

const IDLE_MAILBOX_WAIT: Duration = Duration::from_millis(1);

fn mailbox_wait_after_empty_read(elapsed: Duration) -> Duration {
    // 非阻塞后端需要防空转，已等过的空读不再叠加 Windows 短计时器的开销。
    if elapsed < IDLE_MAILBOX_WAIT {
        IDLE_MAILBOX_WAIT
    } else {
        Duration::ZERO
    }
}

fn owner_loop(
    mut backend: Box<dyn Transport>,
    receiver: mpsc::Receiver<BackendCommand>,
    snapshot: Arc<Mutex<SessionSnapshot>>,
    source: StreamSource,
    context: OwnerContext,
    closing: Arc<AtomicBool>,
) -> BackendResult<()> {
    let OwnerContext {
        clock,
        identity,
        projections,
        observability,
        runtime,
        replay_checks,
    } = context;
    let append_lifecycle = |state: &SessionSnapshot| {
        if let Ok(boundary) = object(&serde_json::json!({"state": state.state})) {
            let _ = source.append_boundary(
                source_meta(&identity, clock.as_ref(), state.configuration_revision),
                SourceBoundary::Lifecycle(boundary),
            );
        }
    };
    let fail_backend = |error| {
        // fail_backend 会封闭 Raw。须先让按事件游标读取的任务看见断连。
        if let Ok(state) = snapshot.lock() {
            append_lifecycle(&state);
        }
        let _ = source.fail_backend(error);
    };
    let mut checking_replay: Option<PendingReplayWrite> = None;
    let mut writing: Option<PendingWriteReply> = None;
    let mut pending: Option<PendingDrainReply> = None;
    let mut line_control: Option<PendingLineControlReply> = None;
    let mut close_reply = None;
    let mut mailbox_wait = IDLE_MAILBOX_WAIT;
    loop {
        // 领域期限先请求取消；poll 仍优先收取已存在的完成证据。
        let write_cleanup_expired = writing.as_mut().is_some_and(|pending| {
            pending
                .wait
                .cleanup_expired(clock.as_ref(), closing.load(Ordering::SeqCst))
        });
        let drain_cleanup_expired = pending.as_mut().is_some_and(|pending| {
            pending
                .wait
                .cleanup_expired(clock.as_ref(), closing.load(Ordering::SeqCst))
        });
        if let Some(pending_write) = &mut writing
            && let Some(mut result) = pending_write.job.poll()
        {
            pending_write
                .wait
                .normalize_write(&mut result, &observability)?;
            let reply = writing.take().expect("pending write").reply;
            complete_write(&snapshot, reply, result);
        }
        if writing.is_some() && write_cleanup_expired {
            let PendingWriteReply {
                reply,
                length,
                wait,
                ..
            } = writing.take().expect("pending write");
            let error = HostError::new(
                if wait.timed_out {
                    "WRITE_TIMEOUT"
                } else {
                    "CONTROL_UNKNOWN"
                },
                "Write backend did not retain a bounded settlement",
            );
            if wait.timed_out {
                observability
                    .lock()
                    .map_err(|_| unavailable())?
                    .write_error(&error);
            }
            complete_write(&snapshot, reply, Ok(unknown_write(length, error)));
        }
        if let Some(pending_drain) = &mut pending
            && let Some(mut result) = pending_drain.job.poll()
        {
            match &mut result {
                Ok(ControlResult::Drained {
                    error: Some(error), ..
                }) => pending_drain.wait.normalize_error(error),
                Err(error) => pending_drain.wait.normalize_error(&mut error.error),
                _ => {}
            }
            if (matches!(
                &result,
                Ok(ControlResult::Drained {
                    status: ControlStatus::Unknown,
                    ..
                })
            ) || result.is_err())
                && let Ok(mut state) = snapshot.lock()
            {
                state.tx_gate = TxGate::ControlUnknown;
            }
            let _ = pending.take().expect("pending drain").reply.send(result);
        }
        if pending.is_some() && drain_cleanup_expired {
            let PendingDrainReply { reply, wait, .. } = pending.take().expect("pending drain");
            if let Ok(mut state) = snapshot.lock() {
                state.tx_gate = TxGate::ControlUnknown;
            }
            let _ = reply.send(Ok(ControlResult::Drained {
                status: ControlStatus::Unknown,
                error: Some(HostError::new(
                    if wait.timed_out {
                        "WRITE_TIMEOUT"
                    } else {
                        "CONTROL_UNKNOWN"
                    },
                    "Drain cleanup did not finish within its budget",
                )),
            }));
        }
        if let Some(control) = line_control.as_mut()
            && let Some(result) = control.job.poll()
        {
            if let Ok(ControlResult::LineUnknown { error, .. }) = &result {
                // 首条断连通知就要隔离未知置线结果，在线时长不含后端清理等待。
                observability
                    .lock()
                    .map_err(|_| unavailable())?
                    .disconnected(clock.mono_ns());
                publish_disconnect(&snapshot, &projections, TxGate::ControlUnknown);
                fail_backend(error.clone());
                closing.store(true, Ordering::SeqCst);
            }
            let _ = line_control
                .take()
                .expect("pending line control")
                .reply
                .send(OwnerReply::Outcome(result));
        }
        if closing.load(Ordering::SeqCst)
            && pending.is_none()
            && writing.is_none()
            && line_control.is_none()
            && checking_replay.is_none()
        {
            // 已接纳只读查询仍可结算；副作用命令在 admission 中因 Closing 拒绝。
            for _ in 0..8 {
                let Ok(command) = receiver.try_recv() else {
                    break;
                };
                match command {
                    BackendCommand::SampleInputs(sample) => {
                        sample.complete(backend.as_mut(), &snapshot, clock.as_ref(), &closing);
                    }
                    BackendCommand::Control(
                        command @ (ControlCommand::QueueStatus | ControlCommand::ModemStatus),
                        _,
                        reply,
                    ) => {
                        let _ = reply.send(OwnerReply::Outcome(backend.control(command)));
                    }
                    BackendCommand::Close(reply) => {
                        close_reply = Some(reply);
                    }
                    BackendCommand::Write(_, _, _, _, reply) => {
                        let _ = reply.send(Ok(BackendWrite {
                            accepted_ranges: vec![],
                            unknown_ranges: vec![],
                            error: Some(closing_error()),
                        }));
                    }
                    BackendCommand::Configure(_, _, reply, _) => {
                        let _ = reply.send(OwnerReply::NotStarted(closing_error()));
                    }
                    BackendCommand::Control(_, _, reply) => {
                        let _ = reply.send(OwnerReply::NotStarted(closing_error()));
                    }
                    BackendCommand::Drain(_, _, reply) => {
                        let _ = reply.send(Err(closing_error().into()));
                    }
                }
            }
            break;
        }
        let ready = checking_replay
            .as_mut()
            .and_then(|check| check.poll(closing.load(Ordering::SeqCst)));
        let checked = ready.and_then(|result| {
            let mut request = checking_replay.take().expect("pending replay proof");
            match result {
                Ok(source) => {
                    request.admission.replay_source = Some(source);
                    Some(BackendCommand::Write(
                        request.bytes,
                        request.wait,
                        request.admission,
                        None,
                        request.reply,
                    ))
                }
                Err(error) => {
                    let _ = request.reply.send(Ok(rejected_write(error)));
                    None
                }
            }
        });
        let replay_verified = checked.is_some();
        // 即使不等待，每次读取前也给控制命令一次处理机会。
        let command = checked.map_or_else(|| receiver.recv_timeout(mailbox_wait), Ok);
        match command {
            Ok(BackendCommand::SampleInputs(sample)) => {
                sample.complete(backend.as_mut(), &snapshot, clock.as_ref(), &closing);
            }
            Ok(BackendCommand::Drain(mut request, admission, reply)) => {
                let deadline = backend_deadline(clock.as_ref(), request.wait);
                let cancelled = request.cancelled.clone();
                let native_cancelled = Arc::new(AtomicBool::new(false));
                request.cancelled = native_cancelled.clone();
                let started = if pending.is_some()
                    || writing.is_some()
                    || line_control.is_some()
                    || checking_replay.is_some()
                {
                    Err(HostError::new("HOST_BUSY", "Drain is already pending").into())
                } else {
                    admission
                        .map_or(Ok(()), |check| {
                            check.begin(&snapshot, clock.as_ref(), false)
                        })
                        .map_err(BackendError::from)
                        .and_then(|()| backend.begin_drain(request))
                };
                match started {
                    Ok(job) => {
                        pending = Some(PendingDrainReply {
                            job,
                            reply,
                            wait: BackendWait {
                                deadline,
                                cancelled,
                                native_cancelled,
                                cleanup_at: None,
                                timed_out: false,
                            },
                        })
                    }
                    Err(error) => {
                        let _ = reply.send(Err(error));
                    }
                }
            }
            Ok(BackendCommand::Write(bytes, wait, mut admission, first_event, send)) => {
                let admitted = if closing.load(Ordering::SeqCst) {
                    Err(closing_error())
                } else if pending.is_some()
                    || writing.is_some()
                    || line_control.is_some()
                    || checking_replay.is_some()
                {
                    Err(HostError::new(
                        "HOST_BUSY",
                        "Pending I/O owns the TX boundary",
                    ))
                } else {
                    admission.begin(&snapshot, clock.as_ref(), false)
                };
                if let Err(error) = admitted {
                    // 后端尚未开始写入，拒绝时保留可确认的零接纳区间。
                    let _ = send.send(Ok(rejected_write(error)));
                    continue;
                }
                if !replay_verified && let Some(source) = admission.replay_source.take() {
                    let Ok(permit) = replay_checks.clone().try_acquire_owned() else {
                        let error = HostError::new("HOST_BUSY", "Replay source checks are busy");
                        let _ = send.send(Ok(rejected_write(error)));
                        continue;
                    };
                    let (done, ready) = oneshot::channel();
                    // 邮箱接纳后，文件元数据复核也继续让出设备读写线程。
                    runtime.spawn_blocking(move || {
                        let _permit = permit;
                        #[cfg(test)]
                        if let Some(gate) = &source.check_gate {
                            gate.hold();
                        }
                        let result = source.proof.check().map(|()| source);
                        let _ = done.send(result);
                    });
                    checking_replay = Some(PendingReplayWrite {
                        bytes,
                        wait,
                        admission,
                        reply: send,
                        ready,
                    });
                    continue;
                }
                let cancelled = admission.cancelled.clone();
                let native_cancelled = Arc::new(AtomicBool::new(false));
                let deadline = backend_deadline(clock.as_ref(), wait);
                let length = bytes.len();
                // 设备 owner 在实际写入入口取边界，排队和发送前等待中的接收不属于本次回显。
                if let Some(mark) = first_event
                    && let Some(seq) = source.next_event_seq()
                {
                    let _ = mark.set(seq);
                }
                let started = (|| {
                    let result =
                        backend.begin_write(bytes, wait, native_cancelled.clone(), closing.clone());
                    if let Err(error) = &result {
                        observability
                            .lock()
                            .map_err(|_| unavailable())?
                            .write_error(&error.error);
                    }
                    result
                })();
                match started {
                    Ok(job) => {
                        writing = Some(PendingWriteReply {
                            job,
                            reply: send,
                            length,
                            wait: BackendWait {
                                deadline,
                                cancelled,
                                native_cancelled,
                                cleanup_at: None,
                                timed_out: false,
                            },
                        })
                    }
                    Err(error) => {
                        let write = BackendWrite {
                            accepted_ranges: error.accepted_ranges,
                            unknown_ranges: error.unknown_ranges,
                            error: Some(*error.error),
                        };
                        complete_write(&snapshot, send, Ok(write));
                    }
                }
            }
            Ok(BackendCommand::Configure(config, admission, send, resumed)) => {
                let admitted = if closing.load(Ordering::SeqCst) {
                    Err(closing_error())
                } else if pending.is_some()
                    || writing.is_some()
                    || line_control.is_some()
                    || checking_replay.is_some()
                {
                    Err(HostError::new(
                        "HOST_BUSY",
                        "Pending I/O owns the configuration boundary",
                    ))
                } else {
                    match admission {
                        ConfigurationAdmission::Client(client) => {
                            client.begin(&snapshot, clock.as_ref(), false)
                        }
                        ConfigurationAdmission::Restore {
                            lease_id,
                            session_epoch,
                        } => {
                            // Only the same revoking lease may restore its saved configuration.
                            if snapshot.lock().is_ok_and(|state| {
                                state.state == SessionState::Open
                                    && state.session_epoch == session_epoch
                                    && state.lease.as_ref().is_some_and(|lease| {
                                        lease.lease_id == lease_id
                                            && lease.kind == LeaseKind::ConfigurationTrial
                                            && lease.state == LeaseState::Revoking
                                    })
                            }) {
                                Ok(())
                            } else {
                                Err(unavailable())
                            }
                        }
                    }
                };
                if let Err(error) = admitted {
                    let _ = send.send(OwnerReply::NotStarted(error));
                } else {
                    // 驱动一旦开始改参，即使报错也须等待配置边界结算。
                    let _ = send.send(OwnerReply::Outcome(backend.configure(&config)));
                    loop {
                        match resumed.recv_timeout(Duration::from_millis(20)) {
                            Ok(()) => break,
                            Err(mpsc::RecvTimeoutError::Timeout)
                                if !closing.load(Ordering::SeqCst) => {}
                            _ => {
                                closing.store(true, Ordering::SeqCst);
                                break;
                            }
                        }
                    }
                }
            }
            Ok(BackendCommand::Control(command, admission, send)) => {
                let cancelled = admission
                    .as_ref()
                    .map(|admission| admission.cancelled.clone())
                    .unwrap_or_default();
                let check = if (pending.is_some()
                    || writing.is_some()
                    || line_control.is_some()
                    || checking_replay.is_some())
                    && !matches!(
                        command,
                        ControlCommand::QueueStatus | ControlCommand::ModemStatus
                    ) {
                    Err(HostError::new(
                        "HOST_BUSY",
                        "Pending I/O owns the control boundary",
                    ))
                } else {
                    admission.map_or(Ok(()), |admission| {
                        admission.begin(
                            &snapshot,
                            clock.as_ref(),
                            matches!(command, ControlCommand::AssertBreak),
                        )
                    })
                };
                if let Err(error) = check {
                    let _ = send.send(OwnerReply::NotStarted(error));
                } else if let ControlCommand::SetLine { line, value } = command
                    && let Some(started) =
                        backend.begin_line_control(line, value, cancelled, closing.clone())
                {
                    match started {
                        Ok(job) => {
                            line_control = Some(PendingLineControlReply {
                                job,
                                line,
                                reply: send,
                            })
                        }
                        Err(error) => {
                            let _ = send.send(OwnerReply::Outcome(Err(error)));
                        }
                    }
                } else {
                    let _ = send.send(OwnerReply::Outcome(backend.control(command)));
                }
            }
            Ok(BackendCommand::Close(send)) => {
                closing.store(true, Ordering::SeqCst);
                close_reply = Some(send);
            }
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
        if closing.load(Ordering::SeqCst) {
            continue;
        }
        // 空闲读取采用已提交的等待策略，控制轮次仍封顶以保证关闭与取消响应。
        let wait_ms = match snapshot.lock() {
            Ok(value) => value.configuration.read_wait_ms.get().min(20),
            Err(_) => break,
        };
        let read_started = Instant::now();
        match backend.read(16 * 1024, Duration::from_millis(wait_ms)) {
            Ok(block) if !block.bytes.is_empty() || block.message.is_some() => {
                mailbox_wait = Duration::ZERO;
                observability
                    .lock()
                    .map_err(|_| unavailable())?
                    .received(block.bytes.len(), clock.mono_ns());
                let revision = match snapshot.lock() {
                    Ok(v) => v.configuration_revision,
                    Err(_) => break,
                };
                if let Err(error) = source.append_rx(
                    source_meta(&identity, clock.as_ref(), revision),
                    block.bytes,
                    block.message,
                ) {
                    observability
                        .lock()
                        .map_err(|_| unavailable())?
                        .disconnected(clock.mono_ns());
                    disconnected(&snapshot, &projections);
                    // 设备已交付此块，源无法保留字节时必须报告已知故障。
                    fail_backend(error);
                    if pending.is_some() || writing.is_some() || line_control.is_some() {
                        closing.store(true, Ordering::SeqCst);
                    } else {
                        break;
                    }
                }
            }
            Ok(_) => mailbox_wait = mailbox_wait_after_empty_read(read_started.elapsed()),
            Err(error) => {
                {
                    let mut metrics = observability.lock().map_err(|_| unavailable())?;
                    metrics.read_error(&error.error);
                    metrics.disconnected(clock.mono_ns());
                }
                disconnected(&snapshot, &projections);
                fail_backend(*error.error);
                if pending.is_some() || writing.is_some() || line_control.is_some() {
                    closing.store(true, Ordering::SeqCst);
                } else {
                    break;
                }
            }
        }
    }
    if let Some(request) = checking_replay.take() {
        let _ = request.reply.send(Ok(rejected_write(unavailable())));
    }
    if let Some(PendingWriteReply { reply, length, .. }) = writing.take() {
        complete_write(&snapshot, reply, Ok(unknown_write(length, unavailable())));
    }
    if let Some(PendingDrainReply { reply, .. }) = pending.take() {
        if let Ok(mut state) = snapshot.lock() {
            state.tx_gate = TxGate::ControlUnknown;
        }
        let _ = reply.send(Ok(ControlResult::Drained {
            status: ControlStatus::Unknown,
            error: Some(unavailable()),
        }));
    }
    let result = backend.close();
    if let Some(control) = line_control.take() {
        let _ = control
            .reply
            .send(OwnerReply::Outcome(Ok(ControlResult::LineUnknown {
                line: control.line,
                error: HostError::new(
                    "CONTROL_UNKNOWN",
                    "Session owner ended before line acknowledgement",
                ),
            })));
    }
    observability
        .lock()
        .map_err(|_| unavailable())?
        .disconnected(clock.mono_ns());
    let mut requested_close = false;
    if let Ok(mut state) = snapshot.lock() {
        requested_close = state.state == SessionState::Closing;
        // 原生清理不能把此前的断连或仍待领域处理的邮箱故障覆写为正常关闭。
        if requested_close {
            state.state = if result.is_ok() {
                SessionState::Closed
            } else {
                SessionState::Disconnected
            };
        }
        if result.is_err() {
            state.tx_gate = TxGate::ControlUnknown;
        } else if requested_close && state.tx_gate != TxGate::ControlUnknown {
            state.tx_gate = TxGate::Disconnected;
        }
        append_lifecycle(&state);
    }
    let _ = source.finish_backend_close(&result, requested_close);
    if let Some(reply) = close_reply {
        let _ = reply.send(result.clone());
    }
    result
}

fn closing_error() -> HostError {
    HostError::new("HOST_BUSY", "Session is closing")
}
fn backend_deadline(clock: &dyn Clock, wait: Duration) -> u64 {
    clock
        .mono_ns()
        .saturating_add(wait.as_nanos().min(u128::from(u64::MAX)) as u64)
}

fn disconnected(snapshot: &Mutex<SessionSnapshot>, projections: &ProjectionStore) {
    publish_disconnect(snapshot, projections, TxGate::Disconnected);
}

fn publish_disconnect(
    snapshot: &Mutex<SessionSnapshot>,
    projections: &ProjectionStore,
    gate: TxGate,
) {
    if let Ok(mut state) = snapshot.lock() {
        state.state = SessionState::Disconnected;
        if gate == TxGate::ControlUnknown
            || !matches!(
                state.tx_gate,
                TxGate::ControlUnknown | TxGate::ConfigurationPending
            )
        {
            state.tx_gate = gate;
        }
        if let Ok(revision) = state.revision.checked_next() {
            state.revision = revision;
        }
        if let (Ok(scope), Ok(value), Ok(event)) = (
            scope_id(&state.session_id),
            object(&*state),
            Id::try_from("session.changed"),
        ) {
            let _ = projections.commit(&scope, event, value.clone(), value);
        }
    }
}
pub(crate) fn source_meta(identity: &HostIdentity, clock: &dyn Clock, revision: U64) -> SourceMeta {
    SourceMeta {
        configuration_revision: revision,
        time: EventTime {
            clock_id: Id::try_from(format!("clock-{}", identity.instance_epoch.get()).as_str())
                .expect("clock id"),
            source_mono_ns: (clock.mono_ns() / 1_000_000 * 1_000_000).into(),
            received_wall_time: clock.wall_time(),
            source_wall_time: None,
            precision: TimePrecision {
                source: TimeSource::HostRead,
                resolution_ns: 1_000_000.into(),
                sync_method: "host_suspend_inclusive_quantized".into(),
                offset_estimate_ns: None,
                offset_error_ns: None,
                rtt_ns: None,
            },
        },
    }
}
pub(crate) async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> HostResult<T> + Send + 'static,
) -> HostResult<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| unavailable())?
}
pub(crate) fn object<T: serde::Serialize>(value: &T) -> HostResult<JsonObject> {
    serde_json::from_value(serde_json::to_value(value).map_err(|_| invalid())?)
        .map_err(|_| invalid())
}
pub(crate) fn decode<T: serde::de::DeserializeOwned>(value: &JsonObject) -> HostResult<T> {
    serde_json::from_value(serde_json::to_value(value).map_err(|_| invalid())?)
        .map_err(|_| invalid())
}
fn document_id(device: &Id) -> HostResult<Id> {
    Id::try_from(format!("device:{}", device.as_str()).as_str())
}
fn scope_id(session: &Id) -> HostResult<Id> {
    Id::try_from(format!("session:{}", session.as_str()).as_str())
}
pub(crate) fn new_id() -> Id {
    Id::try_from(uuid::Uuid::new_v4().to_string().as_str()).expect("UUID")
}
fn tool_handoff_unavailable() -> HostError {
    HostError::new(
        "DEVICE_BUSY",
        "The serial session is not ready for tool handoff",
    )
}
pub(crate) fn invalid() -> HostError {
    HostError::new("INVALID_ARGUMENT", "Invalid session parameters")
}
pub(crate) fn unavailable() -> HostError {
    HostError::new("BACKEND_DISCONNECTED", "Device owner is unavailable")
}
pub(crate) fn closing() -> HostError {
    HostError::new("HOST_BUSY", "Host is shutting down")
}

#[cfg(test)]
mod mailbox_tests {
    use super::*;
    use crate::{test_support as support, transmission::TransmissionService};
    use std::{future::Future, pin::Pin, task::Poll};

    #[test]
    fn empty_reads_wait_only_when_the_backend_returned_early() {
        let idle = Duration::from_millis(1);
        for elapsed in [Duration::ZERO, Duration::from_nanos(999_999)] {
            assert_eq!(mailbox_wait_after_empty_read(elapsed), idle);
        }
        for elapsed in [idle, Duration::from_millis(20)] {
            assert_eq!(mailbox_wait_after_empty_read(elapsed), Duration::ZERO);
        }
    }

    #[tokio::test]
    async fn continuous_receive_drains_without_an_idle_mailbox_wait_and_still_closes() {
        let h = support::Harness::new().await;
        h.probe.drain_started.store(true, Ordering::SeqCst);
        let target = h.open("continuous-receive").await;
        let drained = tokio::time::timeout(Duration::from_millis(500), async {
            while h.probe.rx_during_drain.load(Ordering::SeqCst) < 1000 {
                tokio::task::yield_now().await;
            }
        })
        .await;
        h.probe.drain_release.store(true, Ordering::SeqCst);
        let session = h.host.devices().session(&target).unwrap();
        session.close().await.unwrap();
        assert!(
            drained.is_ok(),
            "continuous data was delayed by idle mailbox waits"
        );
    }

    #[tokio::test]
    async fn configured_read_wait_reaches_backend_without_expanding_owner_control_budget() {
        let h = support::Harness::new().await;
        let configuration = SerialConfiguration {
            read_wait_ms: DurationMs::try_from(U64::from(5)).unwrap(),
            ..Default::default()
        };
        let opened = h
            .host
            .devices()
            .open(
                &h.device("read-wait-policy"),
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration,
                },
            )
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(1), async {
            while h.probe.last_read_wait_ms.load(Ordering::SeqCst) != 5 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        let target = Target {
            host_id: h.host_id.clone(),
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id),
            session_epoch: Some(opened.session_epoch),
        };
        let session = h.host.devices().session(&target).unwrap();
        session.snapshot.lock().unwrap().configuration.read_wait_ms =
            DurationMs::try_from(U64::from(500)).unwrap();
        tokio::time::timeout(Duration::from_secs(1), async {
            while h.probe.last_read_wait_ms.load(Ordering::SeqCst) != 20 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap();
        session.close().await.unwrap();
    }

    #[tokio::test]
    async fn explicit_reopen_after_confirmed_write_cleanup_starts_new_epoch_without_replaying() {
        let h = support::Harness::new().await;
        let name = "manual-write-recovery";
        let target = h.open(name).await;
        let session = h.host.devices().session(&target).unwrap();
        h.probe.steps.lock().unwrap().push_back(support::WriteStep {
            accepted: 0,
            unknown: true,
            gate: None,
            advance_ms: 0,
        });
        let original = session
            .write(
                WritePayload::owned(Arc::from([1, 2, 3])),
                Duration::from_secs(1),
                BackendAdmission {
                    dispatch_fence: None,
                    grants: None,
                    replay_source: None,
                    serial_bridge: None,
                    session_epoch: target.session_epoch.unwrap(),
                    actor_id: h.actor.id().clone(),
                    lease_id: None,
                    lease: Arc::new(Mutex::new(None)),
                    cancelled: Arc::new(AtomicBool::new(false)),
                },
            )
            .await
            .unwrap();
        assert!(!original.unknown_ranges.is_empty());
        session.close().await.unwrap();
        assert_eq!(
            session.snapshot().unwrap().control_state,
            ControlState::Clear
        );
        assert_eq!(session.snapshot().unwrap().tx_gate, TxGate::ControlUnknown);
        let reopened = h
            .host
            .devices()
            .open(
                &h.device(name),
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration: SerialConfiguration::default(),
                },
            )
            .await
            .expect("explicit reopen must recover only after confirmed cleanup");
        assert!(!reopened.reused);
        assert_eq!(reopened.session_id, target.id);
        assert!(reopened.session_epoch > target.session_epoch.unwrap());
        assert_eq!(h.probe.writes.lock().unwrap().len(), 1);
        assert!(!original.unknown_ranges.is_empty());
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn explicit_reopen_keeps_quarantine_while_owner_cleanup_is_pending() {
        let h = support::Harness::new().await;
        let name = "manual-recovery-pending";
        let target = h.open(name).await;
        let session = h.host.devices().session(&target).unwrap();
        let gate = hold_read(&h).await;
        session.snapshot.lock().unwrap().tx_gate = TxGate::ControlUnknown;
        let result = h
            .host
            .devices()
            .open(
                &h.device(name),
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration: SerialConfiguration::default(),
                },
            )
            .await;
        gate.release();
        assert_eq!(result.unwrap_err().code, "CONTROL_UNKNOWN");
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
        assert_eq!(session.snapshot().unwrap().tx_gate, TxGate::ControlUnknown);
        session.close().await.unwrap();
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
    }

    #[tokio::test]
    async fn explicit_reopen_does_not_clear_unsettled_line_control() {
        let h = support::Harness::new().await;
        let name = "manual-recovery-line-control";
        let target = h.open(name).await;
        let session = h.host.devices().session(&target).unwrap();
        session.close().await.unwrap();
        {
            let mut state = session.snapshot.lock().unwrap();
            state.tx_gate = TxGate::ControlUnknown;
            state.control_state = ControlState::Asserted;
        }
        let error = h
            .host
            .devices()
            .open(
                &h.device(name),
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration: SerialConfiguration::default(),
                },
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, "CONTROL_UNKNOWN");
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
        assert_eq!(
            session.snapshot().unwrap().control_state,
            ControlState::Asserted
        );
        session.snapshot.lock().unwrap().control_state = ControlState::Clear;
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
    }

    #[tokio::test]
    async fn automatic_reopen_cannot_clear_a_confirmed_closed_quarantine() {
        let h = support::Harness::new().await;
        let name = "automatic-recovery-quarantine";
        let target = h.open(name).await;
        let session = h.host.devices().session(&target).unwrap();
        session.close().await.unwrap();
        {
            let mut state = session.snapshot.lock().unwrap();
            state.tx_gate = TxGate::ControlUnknown;
            state.state = SessionState::Disconnected;
        }
        let error = h
            .host
            .devices()
            .open_inner(
                &h.device(name),
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration: SerialConfiguration::default(),
                },
                Some(&OpenAdmission {
                    authority: OpenAuthority::DeviceModify(None),
                    actor: h.actor.clone(),
                    grant_stamp: None,
                    binding: None,
                    cancelled: Arc::new(AtomicBool::new(false)),
                    expected_session: Some((target.id.clone(), target.session_epoch.unwrap())),
                }),
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, "CONTROL_UNKNOWN");
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
        session.close().await.unwrap();
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
    }

    #[tokio::test]
    async fn explicit_reopen_recovers_persisted_quarantine_only_by_opening_a_new_epoch() {
        let h = support::Harness::new().await;
        let name = "manual-recovery-persisted";
        let device = h.device(name);
        let target = h.open(name).await;
        let service = h.host.devices();
        let session = service.session(&target).unwrap();
        session.close().await.unwrap();
        session.snapshot.lock().unwrap().tx_gate = TxGate::ControlUnknown;
        service.persist(&session).await.unwrap();
        // 模拟同一持久记录在尚无本进程会话的显式打开路径。
        service.inner.slots.lock().unwrap().remove(&device.id);
        service.inner.sessions.lock().unwrap().remove(&target.id);
        let reopened = service
            .open(
                &device,
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration: SerialConfiguration::default(),
                },
            )
            .await
            .unwrap();
        assert!(!reopened.reused);
        assert!(reopened.session_epoch > target.session_epoch.unwrap());
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 2);
        assert!(h.probe.writes.lock().unwrap().is_empty());
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn shutdown_retains_the_owner_beyond_the_ui_close_wait_and_accepts_its_late_exit() {
        let h = support::Harness::new().await;
        let exited = Arc::new(support::Gate::default());
        *h.host.devices().inner.owner_exit_gate.lock().unwrap() = Some(exited.clone());
        let target = h.open("shutdown-late-owner-exit").await;
        let devices = h.host.devices().clone();
        let session = devices.session(&target).unwrap();
        let first = session.close().await;
        exited.entered().await;
        assert_eq!(first.unwrap_err().code, "CONTROL_UNKNOWN");
        assert!(session.completed.borrow().as_ref().unwrap().is_ok());

        let shutdown_devices = devices.clone();
        let shutdown = tokio::spawn(async move { shutdown_devices.shutdown().await });
        tokio::time::sleep(Duration::from_millis(300)).await;
        let prematurely_finished = shutdown.is_finished();
        exited.release();
        let result = tokio::time::timeout(Duration::from_secs(2), shutdown)
            .await
            .unwrap()
            .unwrap();
        // Reap even on the old implementation's failing path.
        session.close().await.unwrap();
        assert!(
            !prematurely_finished,
            "Host shutdown must retain a live native owner"
        );
        result.expect("the UI close timeout must not become a permanent cleanup failure");
        assert!(session.join.lock().unwrap().is_none());
        assert_eq!(session.snapshot().unwrap().tx_gate, TxGate::ControlUnknown);
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn completed_close_and_shutdown_wait_for_actual_owner_thread_exit() {
        let h = support::Harness::new().await;
        let exited = Arc::new(support::Gate::default());
        *h.host.devices().inner.owner_exit_gate.lock().unwrap() = Some(exited.clone());
        let target = h.open("owner-thread-exit").await;
        let devices = h.host.devices().clone();
        let session = devices.session(&target).unwrap();
        let read = hold_read(&h).await;
        let mut first = Box::pin(session.close());
        poll_pending(first.as_mut()).await;
        read.release();
        exited.entered().await;
        assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
        assert!(session.completed.borrow().as_ref().unwrap().is_ok());
        let first_state = std::future::poll_fn(|cx| Poll::Ready(first.as_mut().poll(cx))).await;
        let mut second = Box::pin(session.close());
        let second_state = std::future::poll_fn(|cx| Poll::Ready(second.as_mut().poll(cx))).await;
        let mut shutdown = Box::pin(devices.shutdown());
        let shutdown_state =
            std::future::poll_fn(|cx| Poll::Ready(shutdown.as_mut().poll(cx))).await;
        let premature = [
            first_state.is_ready(),
            second_state.is_ready(),
            shutdown_state.is_ready(),
        ];
        exited.release();
        match first_state {
            Poll::Ready(result) => result,
            Poll::Pending => first.await,
        }
        .unwrap();
        match second_state {
            Poll::Ready(result) => result,
            Poll::Pending => second.await,
        }
        .unwrap();
        match shutdown_state {
            Poll::Ready(result) => result,
            Poll::Pending => shutdown.await,
        }
        .unwrap();
        let reaped = session.join.lock().unwrap().is_none();
        // Also clean up the old implementation when running the red regression.
        if let Some(join) = session.join.lock().unwrap().take() {
            join.join().unwrap();
        }
        assert_eq!(
            premature, [false; 3],
            "A close path reported success while its owner thread was still held"
        );
        assert!(reaped, "Successful shutdown retained the owner JoinHandle");
        assert_eq!(h.probe.close_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn replay_source_changed_after_mailbox_submission_is_known_zero_write() {
        use crate::{capture::format, files::references::PathGuard};

        let h = support::Harness::new().await;
        let target = h.open("replay-source-owner-fence").await;
        let session = h.host.devices().session(&target).unwrap();
        let recording = tempfile::tempdir_in(std::env::temp_dir().canonicalize().unwrap()).unwrap();
        std::fs::write(recording.path().join("manifest.json"), b"before").unwrap();
        let directory = PathGuard::new(recording.path()).unwrap();
        let (_, proof) =
            format::prove_replay_source(directory, format::REPLAY_PEER_SOURCE_BYTES).unwrap();
        h.probe.steps.lock().unwrap().push_back(support::WriteStep {
            accepted: 3,
            unknown: false,
            gate: None,
            advance_ms: 0,
        });
        let read = hold_read(&h).await;
        let check_gate = Arc::new(support::Gate::default());
        let mut submitted = Box::pin(session.write(
            WritePayload::owned(Arc::from([1, 2, 3])),
            Duration::from_millis(100),
            BackendAdmission {
                dispatch_fence: None,
                serial_bridge: None,
                grants: None,
                replay_source: Some(BackendReplaySource {
                    proof,
                    check_gate: Some(check_gate.clone()),
                }),
                session_epoch: target.session_epoch.unwrap(),
                actor_id: h.actor.id().clone(),
                lease_id: None,
                lease: Arc::new(Mutex::new(None)),
                cancelled: Arc::new(AtomicBool::new(false)),
            },
        ));
        poll_pending(submitted.as_mut()).await;
        read.release();
        check_gate.entered().await;
        let service = TransmissionService::new(h.host.devices().clone());
        let query =
            tokio::time::timeout(Duration::from_secs(2), service.queue_status(&target)).await;
        let changed = std::fs::write(recording.path().join("added.swbs"), b"new");
        check_gate.release();
        query
            .expect("slow recording proof must not stall device queries")
            .unwrap();
        changed.unwrap();
        let result = submitted.await.unwrap();
        assert!(result.accepted_ranges.is_empty());
        assert!(result.unknown_ranges.is_empty());
        assert_eq!(result.error.unwrap().code, "SOURCE_CHANGED");
        assert_eq!(h.probe.steps.lock().unwrap().len(), 1);
        assert_eq!(session.snapshot().unwrap().tx_gate, TxGate::Ready);
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn write_deadline_counts_a_prompt_native_cancel_but_not_user_cancellation() {
        let h = support::Harness::new().await;
        let target = h.open("write-cancel-metrics").await;
        let session = h.host.devices().session(&target).unwrap();
        for (cancelled, code, errors) in [(true, "CANCELLED", 0), (false, "WRITE_TIMEOUT", 1)] {
            let mut wait = BackendWait {
                deadline: backend_deadline(h.clock.as_ref(), Duration::from_millis(10)),
                cancelled: Arc::new(AtomicBool::new(false)),
                native_cancelled: Arc::new(AtomicBool::new(false)),
                cleanup_at: None,
                timed_out: false,
            };
            let mut job = support::pending_write_on_cancel(
                rejected_write(HostError::new("CANCELLED", "Native write cancelled")),
                Some(Arc::new(support::Gate::default())),
                wait.native_cancelled.clone(),
            );
            assert!(job.poll().is_none());
            wait.cancelled.store(cancelled, Ordering::SeqCst);
            h.clock.advance_ms(10);
            assert!(!wait.cleanup_expired(h.clock.as_ref(), false));
            let mut result = job
                .poll()
                .expect("native cancellation must unblock the write");
            wait.normalize_write(&mut result, &session.observability)
                .unwrap();
            assert_eq!(result.unwrap().error.unwrap().code, code);
            assert_eq!(
                h.host.devices().metrics(&target).unwrap().tx_write_errors,
                U64::from(errors)
            );
        }
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn write_deadline_requests_cancel_then_settles_without_advancing_domain_clock_again() {
        assert_expired_write_settles_once(3).await;
        assert_expired_write_settles_once(1).await;
    }

    async fn assert_expired_write_settles_once(accepted: usize) {
        let h = support::Harness::new().await;
        let target = h.open("write-domain-deadline").await;
        let session = h.host.devices().session(&target).unwrap();
        let gate = Arc::new(support::Gate::default());
        h.probe.steps.lock().unwrap().push_back(support::WriteStep {
            // 同时覆盖后端迟到的全部接受和部分写入超时。
            accepted,
            unknown: false,
            gate: Some(gate.clone()),
            advance_ms: 0,
        });
        let cancelled = Arc::new(AtomicBool::new(false));
        let admission = BackendAdmission {
            dispatch_fence: None,
            grants: None,
            replay_source: None,
            serial_bridge: None,
            session_epoch: target.session_epoch.unwrap(),
            actor_id: h.actor.id().clone(),
            lease_id: None,
            lease: Arc::new(Mutex::new(None)),
            cancelled: cancelled.clone(),
        };
        let writing_session = session.clone();
        let writing = tokio::spawn(async move {
            writing_session
                .write(
                    WritePayload::owned(Arc::from([1, 2, 3])),
                    Duration::from_millis(10),
                    admission,
                )
                .await
        });
        gate.entered().await;
        h.clock.advance_ms(10);
        let result = tokio::time::timeout(Duration::from_millis(500), writing).await;
        let cancellation_observed = h
            .probe
            .write_cancelled
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .load(Ordering::SeqCst);
        let errors = h.host.devices().metrics(&target).unwrap().tx_write_errors;
        gate.release();
        assert!(
            cancellation_observed,
            "owner must request native cancellation at the domain deadline"
        );
        assert!(
            !cancelled.load(Ordering::SeqCst),
            "deadline must not impersonate a user cancellation"
        );
        let result = result
            .expect("cleanup must not require another fake-clock advance")
            .unwrap()
            .unwrap();
        assert_eq!(
            result.unknown_ranges,
            [ByteRange {
                start: 0.into(),
                end: 3.into()
            }]
        );
        assert_eq!(result.error.unwrap().code, "WRITE_TIMEOUT");
        assert_eq!(errors, 1.into());
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
        assert_eq!(
            h.host.devices().metrics(&target).unwrap().tx_write_errors,
            errors,
            "releasing the late write must not count the timeout again"
        );
    }

    #[tokio::test]
    async fn drain_deadline_requests_cancel_without_advancing_domain_clock_again() {
        let h = support::Harness::new().await;
        let target = h.open("drain-domain-deadline").await;
        let session = h.host.devices().session(&target).unwrap();
        h.probe.drain_hold.store(true, Ordering::SeqCst);
        let cancelled = Arc::new(AtomicBool::new(false));
        let admission = BackendAdmission {
            dispatch_fence: None,
            grants: None,
            replay_source: None,
            serial_bridge: None,
            session_epoch: target.session_epoch.unwrap(),
            actor_id: h.actor.id().clone(),
            lease_id: None,
            lease: Arc::new(Mutex::new(None)),
            cancelled: cancelled.clone(),
        };
        let request = DrainRequest {
            wait: Duration::from_millis(10),
            cancelled: cancelled.clone(),
            closing: session.closing.clone(),
        };
        let draining_session = session.clone();
        let draining =
            tokio::spawn(async move { draining_session.drain(request, admission).await });
        support::until(|| h.probe.drain_started.load(Ordering::SeqCst)).await;
        h.clock.advance_ms(10);
        let result = tokio::time::timeout(Duration::from_millis(500), draining).await;
        let cancellation_observed = h
            .probe
            .drain_cancelled
            .lock()
            .unwrap()
            .as_ref()
            .unwrap()
            .load(Ordering::SeqCst);
        h.probe.drain_release.store(true, Ordering::SeqCst);
        assert!(
            cancellation_observed,
            "owner must request drain cancellation at the domain deadline"
        );
        assert!(
            !cancelled.load(Ordering::SeqCst),
            "deadline must not impersonate a user cancellation"
        );
        assert!(matches!(
            result
                .expect("cleanup must not require another fake-clock advance")
                .unwrap()
                .unwrap(),
            ControlResult::Drained {
                status: ControlStatus::Unknown,
                ..
            }
        ));
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
    }

    #[tokio::test]
    async fn pending_drain_keeps_receiving_and_closing_settles_without_waiting_for_drain() {
        let h = support::Harness::new().await;
        let target = h.open("drain-rx").await;
        let session = h.host.devices().session(&target).unwrap();
        h.probe.drain_hold.store(true, Ordering::SeqCst);
        let request = DrainRequest {
            wait: Duration::from_secs(60),
            cancelled: Arc::new(AtomicBool::new(false)),
            closing: session.closing.clone(),
        };
        let admission = BackendAdmission {
            dispatch_fence: None,
            grants: None,
            replay_source: None,
            serial_bridge: None,
            session_epoch: target.session_epoch.unwrap(),
            actor_id: h.actor.id().clone(),
            lease_id: None,
            lease: Arc::new(Mutex::new(None)),
            cancelled: request.cancelled.clone(),
        };
        let mut draining = Box::pin(session.drain(request, admission));
        poll_pending(draining.as_mut()).await;
        support::until(|| h.probe.rx_during_drain.load(Ordering::SeqCst) >= 3).await;
        assert!(matches!(
            std::future::poll_fn(|cx| Poll::Ready(draining.as_mut().poll(cx))).await,
            Poll::Pending
        ));
        tokio::time::timeout(Duration::from_secs(1), session.close())
            .await
            .unwrap()
            .unwrap();
        assert!(matches!(
            draining.await.unwrap(),
            ControlResult::Drained {
                status: ControlStatus::Unknown,
                ..
            }
        ));
        assert_eq!(session.snapshot().unwrap().tx_gate, TxGate::ControlUnknown);
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
    }

    #[tokio::test]
    async fn close_wait_is_bounded_when_backend_read_does_not_return() {
        let h = support::Harness::new().await;
        let target = h.open("bounded-close").await;
        let session = h.host.devices().session(&target).unwrap();
        let gate = hold_read(&h).await;
        let result = tokio::time::timeout(Duration::from_millis(500), session.close()).await;
        gate.release();
        assert!(
            result.is_ok(),
            "close waited indefinitely for the blocked owner"
        );
        assert_eq!(result.unwrap().unwrap_err().code, "CONTROL_UNKNOWN");
        assert_shutdown_preserves_closed_unknown_evidence(&h, &target).await;
    }

    async fn assert_shutdown_preserves_closed_unknown_evidence(
        h: &support::Harness,
        target: &Target,
    ) {
        let report = h.host.quiesce(ShutdownMode::CancelAndSettle).await.unwrap();
        assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
        assert!(report.completed, "{report:?}");
        assert!(report.quarantined_sessions.is_empty());
        assert!(report.unsettled_operation_ids.is_empty());
        assert!(report.failures.is_empty());
        let session = h.host.devices().session(target).unwrap();
        assert_eq!(*session.completed.borrow(), Some(Ok(())));
        assert_eq!(h.probe.closes.load(Ordering::SeqCst), 1);
        assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
        assert_eq!(session.snapshot().unwrap().tx_gate, TxGate::ControlUnknown);
        h.host.shutdown().await.unwrap();
    }

    async fn poll_pending<T>(future: Pin<&mut impl Future<Output = T>>) {
        let mut future = future;
        std::future::poll_fn(|cx| {
            assert!(future.as_mut().poll(cx).is_pending());
            Poll::Ready(())
        })
        .await;
    }

    async fn hold_read(h: &support::Harness) -> Arc<support::Gate> {
        let gate = Arc::new(support::Gate::default());
        *h.probe.read_gate.lock().unwrap() = Some(gate.clone());
        gate.entered().await;
        gate
    }

    #[tokio::test]
    async fn full_mailbox_close_joins_owner_and_allows_host_shutdown() {
        let h = support::Harness::new().await;
        let target = h.open("full-close").await;
        let session = h.host.devices().session(&target).unwrap();
        let service = TransmissionService::new(h.host.devices().clone());
        let gate = hold_read(&h).await;
        let mut queries = (0..8)
            .map(|_| Box::pin(service.queue_status(&target)))
            .collect::<Vec<_>>();
        for query in &mut queries {
            poll_pending(query.as_mut()).await;
        }
        // 每个 future 已真实入队，owner 仍阻塞在 read，八个槽全部占满。
        let mut close = Box::pin(session.close());
        poll_pending(close.as_mut()).await;
        let closing_query = service.queue_status(&target).await;
        gate.release();
        for query in queries {
            query.await.unwrap();
        }
        let result = tokio::time::timeout(Duration::from_millis(500), close).await;
        if result.is_err() {
            // RED 清理：把旧实现丢失的 Close 补交，释放其已启动的 blocking join。
            let (send, receive) = oneshot::channel();
            assert!(session.sender.try_send(BackendCommand::Close(send)).is_ok());
            receive.await.unwrap().unwrap();
        }
        tokio::time::timeout(Duration::from_secs(2), h.host.shutdown())
            .await
            .unwrap()
            .unwrap();
        assert!(
            result.is_ok(),
            "full mailbox lost Close and owner join never finished"
        );
        result.unwrap().unwrap();
        assert_eq!(closing_query.unwrap_err().code, "HOST_BUSY");
        assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
        assert!(session.join.lock().unwrap().is_none());
        assert_eq!(h.probe.closes.load(Ordering::SeqCst), 1);
        assert_eq!(h.probe.close_calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn close_operation_settles_with_full_query_mailbox_before_host_shutdown() {
        let h = support::Harness::new().await;
        let target = h.open("close-operation").await;
        let service = TransmissionService::new(h.host.devices().clone());
        let gate = hold_read(&h).await;
        let mut queries = (0..8)
            .map(|_| Box::pin(service.queue_status(&target)))
            .collect::<Vec<_>>();
        for query in &mut queries {
            poll_pending(query.as_mut()).await;
        }
        let close = h
            .invoke(h.call(&target, "session.close", serde_json::json!({})))
            .await;
        let session = h.host.devices().session(&target).unwrap();
        support::until(|| session.snapshot().unwrap().state == SessionState::Closing).await;
        let late_query = service.queue_status(&target).await;
        gate.release();
        for query in queries {
            query.await.unwrap();
        }
        let done = h.wait(&close.operation_id).await;
        tokio::time::timeout(Duration::from_secs(2), h.host.shutdown())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(late_query.unwrap_err().code, "HOST_BUSY");
        assert_eq!(done.state, OperationState::Succeeded);
        assert!(
            matches!(done.result, Some(ActionResult::Session(state)) if state.state == SessionState::Closed)
        );
        assert!(session.join.lock().unwrap().is_none());
        assert_eq!(h.probe.close_calls.load(Ordering::SeqCst), 1);
    }

    async fn leased_tx(h: &support::Harness, target: &Target) -> Operation {
        let owner = h
            .invoke(h.call(
                target,
                "lease.acquire",
                serde_json::json!({"kind":"exclusive","ttlMs":"30000"}),
            ))
            .await;
        support::until(|| {
            h.store
                .get(&h.actor, &owner.operation_id)
                .unwrap()
                .result
                .is_some()
        })
        .await;
        let lease = h
            .host
            .devices()
            .snapshot(target)
            .await
            .unwrap()
            .lease
            .unwrap();
        let mut call = h.call(
            target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        );
        call.lease_id = Some(lease.lease_id);
        let operation = h.invoke(call).await;
        h.wait(&operation.operation_id).await
    }

    fn assert_rejected(
        h: &support::Harness,
        done: &Operation,
        state: &SessionSnapshot,
        code: &str,
    ) {
        assert_eq!(h.write_count(), 0);
        assert_eq!(done.state, OperationState::Succeeded);
        let receipt = support::receipt(done);
        assert_eq!(receipt.outcome, TxOutcome::Rejected);
        assert!(receipt.accepted_ranges.is_empty());
        assert!(receipt.unknown_ranges.is_empty());
        assert_eq!(receipt.backend_error.as_ref().unwrap().code, code);
        assert_eq!(state.tx_gate, TxGate::Ready);
        assert_eq!(state.control_state, ControlState::Clear);
    }

    #[tokio::test]
    async fn full_mailbox_rejects_purge_without_driver_gap() {
        let h = support::Harness::new().await;
        let target = h.open("full-purge").await;
        let service = TransmissionService::new(h.host.devices().clone());
        let gate = hold_read(&h).await;
        let mut queries = (0..8)
            .map(|_| Box::pin(service.queue_status(&target)))
            .collect::<Vec<_>>();
        for query in &mut queries {
            poll_pending(query.as_mut()).await;
        }
        let driver = h
            .action(
                &target,
                "session.purge",
                serde_json::json!({"direction":"rx","scope":"driver"}),
            )
            .await;
        let both = h
            .action(
                &target,
                "session.purge",
                serde_json::json!({"direction":"tx","scope":"both"}),
            )
            .await;
        gate.release();
        for query in queries {
            query.await.unwrap();
        }
        let prepared = h
            .host
            .streams()
            .read_prepared(
                &h.actor,
                StreamReadParams {
                    session_id: target.id.clone(),
                    session_epoch: target.session_epoch.unwrap(),
                    start_event_seq: 1.into(),
                    max_events: 100.into(),
                    max_bytes: (256 * 1024).into(),
                },
            )
            .await
            .unwrap();
        let (page, lease) = prepared.into_parts();
        drop(lease);
        let sent = h.send(&target).await;
        h.host.shutdown().await.unwrap();

        for operation in [&driver, &both] {
            assert_eq!(operation.state, OperationState::Failed);
            assert_eq!(operation.error.as_ref().unwrap().code, "HOST_BUSY");
        }
        assert!(driver.result.is_none());
        let Some(ActionResult::Purged(receipt)) = both.result else {
            panic!("Missing application purge receipt");
        };
        assert_eq!(receipt.scope, PurgeScope::Both);
        assert_eq!(receipt.outcome, PurgeOutcome::Partial);
        assert!(!receipt.unknown_extent);
        assert!(receipt.ranges.is_empty());
        let mut controls = Vec::new();
        for event in &page.events {
            match &event.payload {
                RawPayload::Gap(gap) => assert_ne!(gap.reason, SourceGapReason::Purge),
                RawPayload::Control(value) => controls.push(value),
                _ => {}
            }
        }
        assert_eq!(controls, [&object(&receipt).unwrap()]);
        assert_eq!(support::receipt(&sent).outcome, TxOutcome::Accepted);
    }

    async fn start_configure_even(
        h: &support::Harness,
        target: &Target,
        revision: U64,
    ) -> Operation {
        let mut call = h.call(
            target,
            "session.configure",
            serde_json::json!({"requested": SerialConfiguration {
                parity: Parity::Even,
                ..Default::default()
            }}),
        );
        call.expected_revision = Some(revision);
        h.invoke(call).await
    }

    #[tokio::test]
    async fn cancelled_mailbox_configure_keeps_the_original_session_writable() {
        let configured = Arc::new(AtomicBool::new(false));
        let observed = configured.clone();
        let h = support::Harness::with_probe(support::Probe {
            on_configured: Some(Box::new(move |_| observed.store(true, Ordering::SeqCst))),
            ..Default::default()
        })
        .await;
        let target = h.open("cancel-configure").await;
        let session = h.host.devices().session(&target).unwrap();
        let before = session.snapshot().unwrap();
        let cursor = h.host.streams().current_cursor(&target).unwrap();
        // 临时暂停已生效，但设备线程仍在读取，无法开始本次改参。
        let gate = hold_read(&h).await;
        let op = start_configure_even(&h, &target, before.revision).await;
        support::until(|| session.snapshot().unwrap().tx_gate == TxGate::ConfigurationPending)
            .await;
        h.cancel(&op).await;
        let pending = h.store.get(&h.actor, &op.operation_id).unwrap().state;
        gate.release();
        let done = h.wait(&op.operation_id).await;
        assert_eq!(pending, OperationState::CancelRequested);
        assert!(!configured.load(Ordering::SeqCst));
        assert_eq!(done.state, OperationState::Cancelled, "{done:?}");
        assert_eq!(done.error.unwrap().code, "CANCELLED");
        assert!(done.result.is_none());
        assert_eq!(session.snapshot().unwrap(), before);
        let saved = h
            .store
            .read_document(&document_id(&before.device_id).unwrap())
            .unwrap()
            .unwrap();
        assert_eq!(decode::<SessionSnapshot>(&saved.value).unwrap(), before);
        assert_eq!(h.host.streams().current_cursor(&target).unwrap(), cursor);
        let sent = h.send(&target).await;
        h.host.shutdown().await.unwrap();
        assert_eq!(support::receipt(&sent).outcome, TxOutcome::Accepted);
        assert_eq!(h.write_count(), 1);
    }

    #[tokio::test]
    async fn full_mailbox_configure_preserves_gate_revision_and_raw_cursor() {
        for original in [
            TxGate::Ready,
            TxGate::ConfigurationPending,
            TxGate::ControlUnknown,
        ] {
            let h = support::Harness::new().await;
            let target = h.open("full-configure").await;
            let devices = h.host.devices();
            let session = devices.session(&target).unwrap();
            session.snapshot.lock().unwrap().tx_gate = original;
            devices.persist(&session).await.unwrap();
            let before = session.snapshot().unwrap();
            let cursor = h.host.streams().current_cursor(&target).unwrap();
            let service = TransmissionService::new(devices.clone());
            let gate = hold_read(&h).await;
            let mut queries = (0..8)
                .map(|_| Box::pin(service.queue_status(&target)))
                .collect::<Vec<_>>();
            for query in &mut queries {
                poll_pending(query.as_mut()).await;
            }
            let op = start_configure_even(&h, &target, before.revision).await;
            let done = h.wait(&op.operation_id).await;
            gate.release();
            for query in queries {
                query.await.unwrap();
            }
            assert_eq!(done.state, OperationState::Failed, "{done:?}");
            assert_eq!(done.error.unwrap().code, "HOST_BUSY");
            assert!(done.result.is_none());
            assert_eq!(h.probe.configured_reads.load(Ordering::SeqCst), 0);
            assert_eq!(session.snapshot().unwrap(), before);
            let saved = h
                .store
                .read_document(&document_id(&before.device_id).unwrap())
                .unwrap()
                .unwrap();
            assert_eq!(decode::<SessionSnapshot>(&saved.value).unwrap(), before);
            assert_eq!(h.host.streams().current_cursor(&target).unwrap(), cursor);
            if original == TxGate::Ready {
                assert_eq!(
                    support::receipt(&h.send(&target).await).outcome,
                    TxOutcome::Accepted
                );
                assert_eq!(h.write_count(), 1);
            }
            h.host.shutdown().await.unwrap();
        }
    }

    #[tokio::test]
    async fn disconnected_mailbox_configure_is_a_known_failure() {
        let h = support::Harness::new().await;
        let target = h.open("disconnected-configure").await;
        let session = h.host.devices().session(&target).unwrap();
        let (send, receive) = oneshot::channel();
        assert!(session.sender.try_send(BackendCommand::Close(send)).is_ok());
        receive.await.unwrap().unwrap();
        session.wait_terminated().await;
        let before = session.snapshot().unwrap();
        let op = start_configure_even(&h, &target, before.revision).await;
        let done = h.wait(&op.operation_id).await;
        assert_eq!(done.state, OperationState::Failed, "{done:?}");
        assert_eq!(done.error.unwrap().code, "BACKEND_DISCONNECTED");
        assert!(done.result.is_none());
        assert_eq!(session.snapshot().unwrap(), before);
        h.host.shutdown().await.unwrap();
    }

    fn device_admission(h: &support::Harness, target: &Target) -> BackendAdmission {
        BackendAdmission {
            dispatch_fence: None,
            grants: None,
            replay_source: None,
            serial_bridge: None,
            session_epoch: target.session_epoch.unwrap(),
            actor_id: h.actor.id().clone(),
            lease_id: None,
            lease: Arc::new(Mutex::new(None)),
            cancelled: Arc::new(AtomicBool::new(false)),
        }
    }

    #[tokio::test]
    async fn queued_purge_distinguishes_refusal_from_lost_driver_reply() {
        for lose_reply in [false, true] {
            let h = support::Harness::new().await;
            let target = h.open("queued-purge").await;
            let session = h.host.devices().session(&target).unwrap();
            let gate = hold_read(&h).await;
            let admission = device_admission(&h, &target);
            let cancelled = admission.cancelled.clone();
            let mut request = Box::pin(session.control_outcome(
                ControlCommand::Purge {
                    direction: PurgeDirection::Rx,
                },
                Some(admission),
            ));
            poll_pending(request.as_mut()).await;
            if lose_reply {
                h.probe.read_fails.store(true, Ordering::SeqCst);
            } else {
                cancelled.store(true, Ordering::SeqCst);
            }
            gate.release();
            match request.await {
                Err(error) if !lose_reply => assert_eq!(error.code, "CANCELLED"),
                Ok(Err(error)) if lose_reply => {
                    assert_eq!(error.error.code, "BACKEND_DISCONNECTED")
                }
                _ => panic!("unexpected purge outcome"),
            }
            h.host.shutdown().await.unwrap();
        }
    }

    #[tokio::test]
    async fn closing_mailbox_configure_is_rejected_before_the_driver_starts() {
        let h = support::Harness::new().await;
        let target = h.open("closing-configure").await;
        let session = h.host.devices().session(&target).unwrap();
        let gate = hold_read(&h).await;
        let mut request = Box::pin(session.configure(
            SerialConfiguration::default(),
            device_admission(&h, &target),
        ));
        poll_pending(request.as_mut()).await;
        session.request_close().unwrap();
        gate.release();
        let Err(error) = request.await else {
            panic!("a closing owner must reject the queued configuration")
        };
        assert_eq!(error.code, "HOST_BUSY");
        session.finish_close().await.unwrap();
        assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn accepted_mailbox_configure_keeps_lost_reply_uncertain() {
        let h = support::Harness::new().await;
        let target = h.open("lost-configure-reply").await;
        let session = h.host.devices().session(&target).unwrap();
        let gate = hold_read(&h).await;
        let mut request = Box::pin(session.configure(
            SerialConfiguration::default(),
            device_admission(&h, &target),
        ));
        // 已投递但 owner 在读取时退出，回执通道随邮箱一起断开。
        poll_pending(request.as_mut()).await;
        h.probe.read_fails.store(true, Ordering::SeqCst);
        gate.release();
        let mut change = request.await.unwrap();
        let Err(error) = change.take_result() else {
            panic!("missing owner reply must not confirm configuration")
        };
        assert_eq!(error.error.code, "BACKEND_DISCONNECTED");
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn full_mailbox_tx_is_rejected_without_isolating_lease() {
        let h = support::Harness::new().await;
        let target = h.open("full-write").await;
        let service = TransmissionService::new(h.host.devices().clone());
        let gate = hold_read(&h).await;
        let mut queries = (0..8)
            .map(|_| Box::pin(service.queue_status(&target)))
            .collect::<Vec<_>>();
        for query in &mut queries {
            poll_pending(query.as_mut()).await;
        }
        let done = leased_tx(&h, &target).await;
        let state = h.host.devices().snapshot(&target).await.unwrap();
        gate.release();
        for query in queries {
            query.await.unwrap();
        }
        h.host.shutdown().await.unwrap();
        assert_rejected(&h, &done, &state, "HOST_BUSY");
    }

    #[tokio::test]
    async fn disconnected_mailbox_tx_is_rejected_without_isolating_lease() {
        let h = support::Harness::new().await;
        let target = h.open("disconnected-write").await;
        let session = h.host.devices().session(&target).unwrap();
        // 让真实 owner 退出而保留提交前领域快照，固定复现 sender 已断开的窗口。
        let (send, receive) = oneshot::channel();
        assert!(session.sender.try_send(BackendCommand::Close(send)).is_ok());
        receive.await.unwrap().unwrap();
        support::until(|| session.join.lock().unwrap().as_ref().unwrap().is_finished()).await;
        let done = leased_tx(&h, &target).await;
        let state = session.snapshot().unwrap();
        h.host.shutdown().await.unwrap();
        assert_rejected(&h, &done, &state, "BACKEND_DISCONNECTED");
    }
}

impl DeviceService {
    fn runtime_attachment(&self) -> HostResult<Option<RuntimeAttachment>> {
        self.inner
            .runtime
            .lock()
            .map(|runtime| runtime.clone())
            .map_err(|_| unavailable())
    }
    pub(crate) fn watch_rebind(&self, device_id: &Id) -> HostResult<super::DeviceLocation> {
        self.runtime_attachment()?
            .ok_or_else(unavailable)?
            .directory
            .watch_rebind(device_id)
    }
    pub fn list(&self) -> HostResult<DeviceList> {
        self.runtime_attachment()?
            .ok_or_else(unavailable)?
            .directory
            .list()
    }
    pub async fn refresh(&self) -> HostResult<DeviceList> {
        self.runtime_attachment()?
            .ok_or_else(unavailable)?
            .directory
            .refresh()
            .await
    }
    pub fn recent(&self) -> HostResult<RecentList> {
        super::RecentConnections::new(self.inner.store.clone()).list()
    }
    fn reconnect_cleanup_ready(&self, device: &Id, session: &Session) -> HostResult<bool> {
        match &*session.completed.borrow() {
            None => return Ok(false),
            Some(Err(error)) => return Err(error.clone()),
            Some(Ok(())) => {}
        }
        // 上次重试可能尚未发布就失效，旧会话的完成信号不代表这个句柄也已释放。
        let opening = self.inner.opening.lock().map_err(|_| unavailable())?;
        opening
            .get(device)
            .map_or(Ok(true), |owner| owner.released())
    }

    async fn check_open(
        &self,
        target: &Target,
        configuration: &SerialConfiguration,
        admission: &OpenAdmission,
    ) -> HostResult<()> {
        let service = self.clone();
        let target = target.clone();
        let configuration = configuration.clone();
        let admission = admission.clone();
        blocking(move || service.check_open_now(&target, &configuration, &admission)).await
    }
    fn check_open_now(
        &self,
        target: &Target,
        configuration: &SerialConfiguration,
        admission: &OpenAdmission,
    ) -> HostResult<()> {
        if admission.cancelled.load(Ordering::SeqCst) {
            return Err(open_cancelled());
        }
        if self.inner.closing.load(Ordering::SeqCst) {
            return Err(closing());
        }
        if self.inner.store.identity()?.instance_epoch != self.inner.identity.instance_epoch {
            return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
        }
        admission
            .authority
            .require(&self.inner.auth, &admission.actor, target)?;
        if let Some(stamp) = &admission.grant_stamp {
            self.inner.auth.validate_grants(stamp)?;
        }
        if let Some(runtime) = self.runtime_attachment()? {
            let (list, native_stale) = runtime.directory.list_with_native_stale()?;
            let descriptor = list
                .devices
                .iter()
                .find(|device| device.device_id == target.id)
                .ok_or_else(|| {
                    HostError::new("DEVICE_NOT_FOUND", "Device is absent from the directory")
                })?;
            if native_stale
                && matches!(
                    descriptor.fingerprint.transport,
                    DeviceTransportKind::Serial | DeviceTransportKind::Pty
                )
            {
                return Err(HostError::new(
                    "DISCOVERY_STALE",
                    "Device discovery must succeed before opening",
                ));
            }
            if let Some((reference, binding)) = &admission.binding {
                let latest = (runtime.resolver)(&admission.actor, reference)?;
                if latest != *binding || binding.configuration != *configuration {
                    return Err(HostError::new(
                        "CONFIGURATION_CONFLICT",
                        "Saved device binding changed",
                    ));
                }
                if binding.host_id != target.host_id {
                    return Err(invalid());
                }
                let exact =
                    super::IdentityMatcher::match_device(&binding.fingerprint, &list.devices)
                        == super::MatchResult::Exact(target.id.clone());
                let explicit = admission.expected_session.is_none()
                    && binding.device_id == target.id
                    && binding.fingerprint == descriptor.fingerprint;
                if !exact && !explicit {
                    return Err(HostError::new(
                        "REQUIRES_REBIND",
                        "Device identity requires explicit rebinding",
                    ));
                }
            }
        } else if admission.binding.is_some() {
            return Err(invalid());
        }
        if let Some((session_id, epoch)) = &admission.expected_session {
            let session = self
                .inner
                .sessions
                .lock()
                .map_err(|_| unavailable())?
                .get(session_id)
                .cloned()
                .ok_or_else(unavailable)?;
            let state = session.snapshot()?;
            if state.session_epoch != *epoch {
                return Err(HostError::new("EPOCH_MISMATCH", "Session epoch changed"));
            }
            if state.state != SessionState::Disconnected {
                return Err(open_cancelled());
            }
            if state.tx_gate == TxGate::ControlUnknown
                || state.control_state != ControlState::Clear
                || !session
                    .completed
                    .borrow()
                    .as_ref()
                    .is_some_and(Result::is_ok)
            {
                return Err(HostError::new(
                    "CONTROL_UNKNOWN",
                    "Previous owner cleanup is not confirmed",
                ));
            }
            if state.tx_gate == TxGate::ConfigurationPending {
                return Err(HostError::new(
                    "CONFIGURATION_PENDING",
                    "Configuration is unsettled",
                ));
            }
            if state.lease.as_ref().is_some_and(|lease| {
                matches!(lease.state, LeaseState::Active | LeaseState::Revoking)
            }) {
                return Err(HostError::new(
                    "LEASE_CONFLICT",
                    "A lease still owns the previous session",
                ));
            }
        }
        Ok(())
    }
    async fn record_recent(
        &self,
        target: &Target,
        configuration: &SerialConfiguration,
        opened: &mut OpenResult,
    ) {
        let result = async {
            let Some(runtime) = self.runtime_attachment()? else {
                return Ok(());
            };
            let descriptor = runtime.directory.descriptor(&target.id)?;
            if descriptor.fingerprint.transport == DeviceTransportKind::Plugin {
                return Ok(());
            }
            let recent = super::RecentConnections::new(self.inner.store.clone());
            let entry = RecentConnection {
                device_id: target.id.clone(),
                port_name: Some(descriptor.system_name),
                fingerprint: descriptor.fingerprint,
                configuration: configuration.clone(),
                opened_at: self.inner.clock.wall_time(),
            };
            blocking(move || recent.record(entry)).await?;
            Ok::<_, HostError>(())
        }
        .await;
        opened.recent_error = result.err();
    }
    async fn reconnect_status(
        &self,
        session: &Arc<Session>,
        state: ReconnectState,
        attempts: u64,
        error: Option<HostError>,
    ) -> HostResult<()> {
        let snapshot = session.snapshot()?;
        if !self
            .inner
            .sessions
            .lock()
            .map_err(|_| unavailable())?
            .get(&snapshot.session_id)
            .is_some_and(|current| Arc::ptr_eq(current, session))
        {
            return Ok(());
        }
        {
            let mut snapshot = session.snapshot.lock().map_err(|_| unavailable())?;
            let status = ReconnectStatus {
                state,
                attempts: attempts.into(),
                last_error: error,
            };
            if snapshot.reconnect.as_ref() == Some(&status) {
                return Ok(());
            }
            snapshot.reconnect = Some(status);
            snapshot.revision = snapshot.revision.checked_next()?;
        }
        self.persist(session).await
    }
    async fn register_reconnect(
        &self,
        device: Target,
        opened: &OpenResult,
        mut admission: OpenAdmission,
    ) {
        let target = open_target(&self.inner.identity, opened);
        let Ok(session) = self.session(&target) else {
            return;
        };
        let Some((_, binding)) = admission.binding.clone() else {
            return;
        };
        let Ok(Some(runtime)) = self.runtime_attachment() else {
            return;
        };
        let old = self.inner.reconnect_jobs.lock().ok().and_then(|mut jobs| {
            // 仅退役已结束的观察任务；会话与原生隔离资源仍由各自 owner 持有。
            jobs.retain(|_, job| !job.task.is_finished());
            jobs.remove(&opened.session_id)
        });
        if let Some(old) = old {
            old.stop.store(true, Ordering::SeqCst);
            let _ = old.task.await;
        }
        let pin = match runtime
            .directory
            .descriptor(&device.id)
            .and_then(|descriptor| runtime.directory.pin(&descriptor))
        {
            Ok(()) => ResponsibilityPin(runtime.directory.clone(), device.id.clone()),
            Err(error) => {
                let _ = self
                    .reconnect_status(&session, ReconnectState::Stopped, 0, Some(error))
                    .await;
                return;
            }
        };
        let _ = self
            .reconnect_status(&session, ReconnectState::Idle, 0, None)
            .await;
        admission.expected_session = Some((opened.session_id.clone(), opened.session_epoch));
        let weak = Arc::downgrade(&self.inner);
        let mut grants = self.inner.auth.subscribe_changes();
        let session_id = opened.session_id.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let stopped = stop.clone();
        let job = tokio::spawn(async move {
            let _pin = pin;
            let mut target = target;
            let mut schedule: Option<super::ReconnectResponsibility> = None;
            let mut refresh_after: Option<(u64, bool)> = None;
            let mut pending_status = None;
            let mut attempts = 0;
            loop {
                let Some(inner) = weak.upgrade() else {
                    break;
                };
                let service = DeviceService { inner };
                let Ok(session) = service.session(&target) else {
                    break;
                };
                let Ok((snapshot, control_in_progress)) = session.reconnect_snapshot() else {
                    break;
                };
                if schedule.as_ref().is_some_and(|responsibility| {
                    responsibility.session_epoch != snapshot.session_epoch
                }) {
                    schedule = None;
                    pending_status = None;
                    attempts = 0;
                }
                let checked = {
                    let service = service.clone();
                    let snapshot = snapshot.clone();
                    let admission = admission.clone();
                    let runtime = runtime.clone();
                    let device = device.clone();
                    let stopped = stopped.clone();
                    blocking(move || -> HostResult<()> {
                        if stopped.load(Ordering::SeqCst)
                            || admission.cancelled.load(Ordering::SeqCst)
                            || service.inner.closing.load(Ordering::SeqCst)
                            || matches!(
                                snapshot.state,
                                SessionState::Closed | SessionState::Closing
                            )
                        {
                            return Err(open_cancelled());
                        }
                        if service.inner.store.identity()?.instance_epoch
                            != service.inner.identity.instance_epoch
                        {
                            return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
                        }
                        service
                            .inner
                            .auth
                            .require(&admission.actor, "device.modify", &device)?;
                        if let Some(stamp) = &admission.grant_stamp {
                            service.inner.auth.validate_grants(stamp)?;
                        }
                        let (reference, original) =
                            admission.binding.as_ref().ok_or_else(invalid)?;
                        if (runtime.resolver)(&admission.actor, reference)? != *original
                            || snapshot.configuration != original.configuration
                        {
                            return Err(HostError::new(
                                "CONFIGURATION_CONFLICT",
                                "Saved binding or active configuration changed",
                            ));
                        }
                        // 操作前先持久隔离，仍在线时等本次控制结果。断线后不能借此绕过隔离。
                        if snapshot.state == SessionState::Open && control_in_progress {
                            return Ok(());
                        }
                        if snapshot.tx_gate == TxGate::ControlUnknown
                            || snapshot.control_state != ControlState::Clear
                        {
                            return Err(HostError::new(
                                "CONTROL_UNKNOWN",
                                "Session remains isolated",
                            ));
                        }
                        if snapshot.tx_gate == TxGate::ConfigurationPending {
                            return Err(HostError::new(
                                "CONFIGURATION_PENDING",
                                "Configuration is unsettled",
                            ));
                        }
                        Ok(())
                    })
                    .await
                };
                if let Err(error) = checked {
                    let _ = service
                        .reconnect_status(&session, ReconnectState::Stopped, attempts, Some(error))
                        .await;
                    break;
                }
                if snapshot.state == SessionState::Disconnected {
                    let cleanup = service.reconnect_cleanup_ready(&device.id, &session);
                    if cleanup.is_err() {
                        let _ = service
                            .reconnect_status(
                                &session,
                                ReconnectState::Stopped,
                                attempts,
                                Some(HostError::new("CONTROL_UNKNOWN", "Owner cleanup failed")),
                            )
                            .await;
                        break;
                    }
                    let settled = matches!(cleanup, Ok(true))
                        && !snapshot.lease.as_ref().is_some_and(|lease| {
                            matches!(lease.state, LeaseState::Active | LeaseState::Revoking)
                        });
                    if settled {
                        let initial = schedule.is_none();
                        if initial {
                            pending_status = Some((ReconnectState::Waiting, None));
                            refresh_after = None;
                            schedule = super::ReconnectResponsibility::new(
                                admission.actor.id().clone(),
                                binding.clone(),
                                snapshot.session_epoch,
                                service.inner.clock.clone(),
                            )
                            .ok();
                        }
                        if let Some((state, error)) = pending_status.take() {
                            let rebind = state == ReconnectState::RequiresRebind;
                            let _ = service
                                .reconnect_status(&session, state, attempts, error)
                                .await;
                            if rebind {
                                break;
                            }
                        }
                        // 断线时先查是否需要重绑，实际打开前须等退避到期后发起的新扫描。
                        // 每个阶段只请求一次，等候期间继续轮询停止和撤权。
                        let due = schedule.as_ref().is_some_and(|s| s.backoff_elapsed());
                        if !schedule.as_ref().is_some_and(|s| s.exhausted())
                            && refresh_after.is_none_or(|(_, at_deadline)| due && !at_deadline)
                        {
                            match runtime.directory.request_refresh() {
                                Ok(started) => refresh_after = Some((started, due)),
                                Err(error) => {
                                    let _ = service
                                        .reconnect_status(
                                            &session,
                                            ReconnectState::Stopped,
                                            attempts,
                                            Some(error),
                                        )
                                        .await;
                                    break;
                                }
                            }
                        }
                        let identity = refresh_after
                            .filter(|(started, _)| runtime.directory.refreshed_since(*started))
                            .and_then(|_| runtime.directory.list_with_native_stale().ok())
                            .filter(|(_, native_stale)| !*native_stale)
                            .map(|(list, _)| {
                                super::IdentityMatcher::match_device(
                                    &binding.fingerprint,
                                    &list.devices,
                                )
                            });
                        let exact = match identity {
                            None | Some(super::MatchResult::Missing) => false,
                            Some(super::MatchResult::Exact(id)) if id == device.id => true,
                            // 指纹恢复唯一后，新的设备 ID 仍须重新确认。
                            Some(_) => {
                                let _ = service
                                    .reconnect_status(
                                        &session,
                                        ReconnectState::RequiresRebind,
                                        attempts,
                                        Some(HostError::new(
                                            "REQUIRES_REBIND",
                                            "Device identity requires explicit rebinding",
                                        )),
                                    )
                                    .await;
                                // 重绑须由用户确认后显式打开。结束旧责任并释放身份保留，
                                // 以免目录再次变化时沿用旧绑定自动打开。
                                break;
                            }
                        };
                        if let Some(schedule) = schedule.as_mut() {
                            let decision = schedule.poll(super::ReconnectGate {
                                authorized: true,
                                identity_exact: due && exact,
                                configuration_settled: true,
                                epoch_current: true,
                                closed: false,
                                cancelled: false,
                            });
                            match decision {
                                super::ReconnectDecision::Attempt => {
                                    attempts += 1;
                                    let _ = service
                                        .reconnect_status(
                                            &session,
                                            ReconnectState::Attempting,
                                            attempts,
                                            None,
                                        )
                                        .await;
                                    let params = OpenParams {
                                        transport_params: None,
                                        configuration: binding.configuration.clone(),
                                        binding: admission
                                            .binding
                                            .as_ref()
                                            .map(|(reference, _)| reference.clone()),
                                    };
                                    match service
                                        .open_inner(&device, params, Some(&admission))
                                        .await
                                    {
                                        Ok(mut opened) => {
                                            service
                                                .record_recent(
                                                    &device,
                                                    &binding.configuration,
                                                    &mut opened,
                                                )
                                                .await;
                                            target = open_target(&service.inner.identity, &opened);
                                            admission.expected_session =
                                                Some((opened.session_id, opened.session_epoch));
                                            if let Ok(current) = service.session(&target) {
                                                let _ = service
                                                    .reconnect_status(
                                                        &current,
                                                        ReconnectState::Idle,
                                                        0,
                                                        opened.recent_error,
                                                    )
                                                    .await;
                                            }
                                            attempts = 0;
                                        }
                                        Err(error) if error.code == "REQUIRES_REBIND" => {
                                            // 锁存身份歧义。复核原授权和清理结果后再提示重绑，不再扫描。
                                            pending_status =
                                                Some((ReconnectState::RequiresRebind, Some(error)));
                                            continue;
                                        }
                                        Err(error) => {
                                            schedule.attempt_failed();
                                            refresh_after = None;
                                            // 等下一轮复核原授权和句柄清理，仍可重试时才发布等待状态。
                                            pending_status = (!schedule.exhausted())
                                                .then_some((ReconnectState::Waiting, Some(error)));
                                            continue;
                                        }
                                    }
                                }
                                super::ReconnectDecision::Stopped => {
                                    let _ = service
                                        .reconnect_status(
                                            &session,
                                            ReconnectState::Stopped,
                                            attempts,
                                            Some(HostError::new(
                                                "RECONNECT_EXHAUSTED",
                                                "Reconnect attempt limit reached",
                                            )),
                                        )
                                        .await;
                                    break;
                                }
                                super::ReconnectDecision::Wait => {}
                            }
                        }
                    }
                } else {
                    schedule = None;
                    pending_status = None;
                }
                drop(service);
                tokio::select! { _ = grants.changed() => {}, _ = tokio::time::sleep(Duration::from_millis(20)) => {} }
            }
        });
        if let Ok(mut jobs) = self.inner.reconnect_jobs.lock() {
            jobs.insert(session_id, ReconnectJob { stop, task: job });
        }
    }
}
fn open_cancelled() -> HostError {
    HostError::new("CANCELLED", "Device open responsibility was cancelled")
}
fn open_target(identity: &HostIdentity, opened: &OpenResult) -> Target {
    Target {
        host_id: identity.host_id.clone(),
        kind: ResourceKind::try_from("session").expect("session kind"),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
    }
}

#[cfg(test)]
mod responsibility_budget_tests {
    use super::*;
    use crate::{
        device::{DeviceProvider, DeviceRuntime, virtual_backend::VirtualTransport},
        state::ProjectionLimits,
        test_support as support,
    };
    struct ManyDevices(Id);
    struct RuntimeProvider {
        host_id: Id,
        opener: TransportOpener,
    }
    impl DeviceProvider for RuntimeProvider {
        fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
            Ok(ManyDevices(self.host_id.clone())
                .enumerate()?
                .into_iter()
                .take(1)
                .collect())
        }
        fn open(
            &self,
            descriptor: &DeviceDescriptor,
            configuration: &SerialConfiguration,
        ) -> BackendResult<Box<dyn Transport>> {
            (self.opener)(&descriptor.device_id, configuration)
        }
    }
    #[tokio::test]
    async fn host_close_after_disconnected_owner_settles_closed_and_allows_new_epoch() {
        let mut h = support::Harness::new().await;
        let provider = Arc::new(RuntimeProvider {
            host_id: h.host_id.clone(),
            opener: h.host.devices().inner.opener.clone(),
        });
        h.host.shutdown().await.unwrap();
        h.host = crate::Host::with_device_provider(
            h.store.clone(),
            h.auth.clone(),
            h.clock.clone(),
            provider,
        )
        .await
        .unwrap();
        let descriptor = h
            .host
            .devices()
            .refresh()
            .await
            .unwrap()
            .devices
            .into_iter()
            .find(|device| device.fingerprint.transport == DeviceTransportKind::Serial)
            .unwrap();
        let device = h.device(descriptor.device_id.as_str());
        let params = serde_json::json!({"configuration": SerialConfiguration::default()});
        let opened = h.action(&device, "device.open", params.clone()).await;
        assert_eq!(
            opened.state,
            OperationState::Succeeded,
            "{:?}",
            opened.error
        );
        let Some(ActionResult::Opened(first)) = opened.result else {
            panic!("open result")
        };
        let target = open_target(&h.store.identity().unwrap(), &first);
        let session = h.host.devices().session(&target).unwrap();
        h.probe.read_fails.store(true, Ordering::SeqCst);
        let mut completed = session.completed.clone();
        let cleanup =
            tokio::time::timeout(Duration::from_secs(3), completed.wait_for(Option::is_some))
                .await
                .unwrap()
                .unwrap()
                .clone()
                .unwrap();
        assert_eq!(cleanup, Ok(()));
        assert_eq!(h.probe.closes.load(Ordering::SeqCst), 1);
        assert_eq!(
            session.snapshot().unwrap().state,
            SessionState::Disconnected
        );
        let closed = h
            .action(&target, "session.close", serde_json::json!({}))
            .await;
        assert_eq!(
            closed.state,
            OperationState::Succeeded,
            "{:?}",
            closed.error
        );
        let Some(ActionResult::Session(receipt)) = closed.result else {
            panic!("close result")
        };
        assert_eq!(receipt.state, SessionState::Closed);
        let persisted = h
            .store
            .read_document(&document_id(&device.id).unwrap())
            .unwrap()
            .unwrap();
        let persisted: SessionSnapshot = decode(&persisted.value).unwrap();
        assert_eq!(persisted.state, SessionState::Closed);
        assert_eq!(persisted.session_epoch, first.session_epoch);
        h.probe.read_fails.store(false, Ordering::SeqCst);
        let reopened = h.action(&device, "device.open", params).await;
        assert_eq!(
            reopened.state,
            OperationState::Succeeded,
            "{:?}",
            reopened.error
        );
        let Some(ActionResult::Opened(second)) = reopened.result else {
            panic!("open result")
        };
        assert_eq!(second.session_id, first.session_id);
        assert_eq!(
            second.session_epoch,
            first.session_epoch.checked_next().unwrap()
        );
        assert!(!second.reused);
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 2);
        assert_eq!(
            h.host.devices().snapshot(&target).await.unwrap_err().code,
            "EPOCH_MISMATCH"
        );
        h.host.shutdown().await.unwrap();
    }
    impl DeviceProvider for ManyDevices {
        fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
            Ok((0..21)
                .map(|index| DeviceDescriptor {
                    device_id: support::id(&format!("provider-{index}")),
                    host_id: self.0.clone(),
                    system_name: format!("COM{}", index + 1),
                    description: None,
                    manufacturer: None,
                    driver: None,
                    fingerprint: DeviceFingerprint {
                        transport: DeviceTransportKind::Serial,
                        vid: Some(1),
                        pid: Some(2),
                        serial_number: Some(format!("unit-{index}")),
                        topology_path: Some(format!("socket-{index}")),
                        evidence: IdentityEvidence::SerialNumber,
                    },
                    capabilities: VirtualTransport::new(SerialConfiguration::default())
                        .capabilities(),
                })
                .collect())
        }
        fn open(
            &self,
            _: &DeviceDescriptor,
            _: &SerialConfiguration,
        ) -> BackendResult<Box<dyn Transport>> {
            unreachable!("Harness owns the injected transport")
        }
    }
    #[tokio::test]
    async fn retired_responsibilities_do_not_accumulate_and_active_owner_is_retained() {
        let h = support::Harness::new().await;
        let identity = h.store.identity().unwrap();
        let directory = DeviceRuntime::new(
            identity.clone(),
            Arc::new(ManyDevices(h.host_id.clone())),
            ProjectionStore::new(identity, h.auth.clone(), ProjectionLimits::default()),
        )
        .unwrap();
        let devices: Vec<_> = directory
            .refresh()
            .await
            .unwrap()
            .devices
            .into_iter()
            .filter(|device| device.fingerprint.transport == DeviceTransportKind::Serial)
            .collect();
        let lookup = directory.clone();
        h.host
            .devices()
            .attach_runtime(
                directory,
                Arc::new(move |_, reference| {
                    let descriptor = lookup.descriptor(&reference.binding_id)?;
                    Ok(DeviceBinding {
                        binding_id: reference.binding_id.clone(),
                        host_id: descriptor.host_id,
                        device_id: descriptor.device_id,
                        port_name: Some(descriptor.system_name),
                        fingerprint: descriptor.fingerprint,
                        configuration: SerialConfiguration::default(),
                        reconnect: ReconnectPolicy {
                            enabled: true,
                            ..Default::default()
                        },
                    })
                }),
            )
            .unwrap();
        let mut live = None;
        for (index, descriptor) in devices.iter().enumerate() {
            let opened = h
                .host
                .devices()
                .open_authorized(
                    &h.actor,
                    &h.device(descriptor.device_id.as_str()),
                    OpenParams {
                        transport_params: None,
                        configuration: SerialConfiguration::default(),
                        binding: Some(DeviceBindingReference {
                            workspace_id: support::id("bench"),
                            binding_id: descriptor.device_id.clone(),
                        }),
                    },
                    Arc::new(AtomicBool::new(false)),
                )
                .await
                .unwrap();
            if index == 20 {
                live = Some(opened);
                break;
            }
            let target = open_target(&h.store.identity().unwrap(), &opened);
            let closed = h
                .action(&target, "session.close", serde_json::json!({}))
                .await;
            assert_eq!(closed.state, OperationState::Succeeded);
            support::until(|| {
                h.host
                    .devices()
                    .inner
                    .reconnect_jobs
                    .lock()
                    .unwrap()
                    .get(&opened.session_id)
                    .is_none_or(|job| job.task.is_finished())
            })
            .await;
        }
        {
            let jobs = h.host.devices().inner.reconnect_jobs.lock().unwrap();
            assert!(
                jobs.len() <= 16,
                "retired responsibilities exceeded the live-session budget: {}",
                jobs.len()
            );
            assert!(
                !jobs
                    .get(&live.unwrap().session_id)
                    .unwrap()
                    .task
                    .is_finished()
            );
        }
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 21);
        assert_eq!(h.probe.closes.load(Ordering::SeqCst), 20);
        h.host.shutdown().await.unwrap();
    }
}
