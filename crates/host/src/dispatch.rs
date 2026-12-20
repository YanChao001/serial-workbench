//! 统一动作接纳与连接适配；持久操作由 Store 持有，执行任务由 Host 持有。
#[path = "browser_file.rs"]
pub(crate) mod browser_file;
#[path = "browser_takeover.rs"]
mod browser_takeover;
#[path = "experiment_api.rs"]
mod experiment_api;
#[path = "marketplace/api.rs"]
mod marketplace_api;
#[path = "node_actions.rs"]
mod node_actions;
#[path = "node_queries.rs"]
mod node_queries;
#[path = "node_views.rs"]
mod node_views;
#[path = "operation_inspection.rs"]
mod operation_inspection;
#[path = "protocol_file_task.rs"]
mod protocol_file_task;
#[path = "sequence_credentials.rs"]
mod sequence_credentials;
#[path = "serial_bridge.rs"]
mod serial_bridge;
#[path = "shutdown.rs"]
mod shutdown;
#[path = "task_children.rs"]
mod task_children;
#[path = "workspace/configuration_api.rs"]
mod workspace_configuration_api;
use crate::{
    auth::{AuthService, AuthenticatedActor, GrantStamp},
    device::{DeviceService, TransportOpener},
    ipc::{ConnectionContext, ControlReplyGuard, HandlerFuture, HandlerReply, RequestHandler},
    node_packages::VerifiedExternalTool,
    registry::Registry,
    state::{ProjectionLimits, ProjectionStore, Subscription},
    storage::{Acceptance, Settlement, Store, canonical_digest},
    stream::{RawOutputLease, RawSubscription, StreamHub, StreamLimits},
    transmission::TransmissionService,
};
use serde::{Serialize, de::DeserializeOwned};
use serial_workbench_core::*;
use serial_workbench_ipc::identity::new_request_id;
use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex},
};
use tokio::{
    sync::{Semaphore, oneshot},
    task::JoinHandle,
};

#[derive(Clone)]
pub struct Host {
    inner: Arc<HostInner>,
}
struct HostInner {
    shutdown: shutdown::ShutdownCoordinator,
    startup_config: Option<StartupConfigSnapshot>,
    store: Store,
    auth: AuthService,
    registry: Arc<Registry>,
    documents: Arc<crate::documents::DocumentService>,
    files: crate::files::FileService,
    browser_file_budget: browser_file::BrowserFileBudget,
    node_packages: Arc<crate::node_packages::NodePackageManager>,
    market_capacity: Arc<Semaphore>,
    node_query_capacity: Arc<Semaphore>,
    http_push: node_actions::http_push::ReceiverGate,
    node_raw_read_capacity: Arc<Semaphore>,
    node_derived_capacity: Arc<Semaphore>,
    node_view_capacity: Arc<Semaphore>,
    tasks: Mutex<HashMap<Id, Arc<task_children::TaskScope>>>,
    capture_api: crate::capture_api::CaptureApi,
    client_effects: crate::client_effects::ClientEffects,
    clock: Arc<dyn Clock>,
    projections: ProjectionStore,
    activities: Mutex<ActivityLog>,
    jobs: Mutex<Jobs>,
    capacity: Arc<Semaphore>,
    stop_capacity: Arc<Semaphore>,
    subscriptions: Mutex<HashMap<Id, Pump>>,
    operation_projection: tokio::sync::Mutex<Option<JsonObject>>,
    operation_projection_task: Mutex<Option<JoinHandle<()>>>,
    devices: DeviceService,
    device_runtime: Option<Arc<crate::device::DeviceRuntime>>,
    streams: StreamHub,
    derived: crate::derived::DerivedHub,
    sessions: TransmissionService,
    serial_bridges: serial_bridge::SerialBridges,
    stop_requested: tokio::sync::watch::Sender<bool>,
    catalog_watchers: tokio::sync::Mutex<HashMap<Id, oneshot::Sender<()>>>,
    #[cfg(test)]
    admission_gate: Mutex<Option<(oneshot::Sender<()>, oneshot::Receiver<()>)>>,
    #[cfg(test)]
    rebind_after_accept: crate::node_test_gates::GateSlot,
    #[cfg(test)]
    catalog_gate: Mutex<Option<(oneshot::Sender<()>, oneshot::Receiver<()>)>>,
    #[cfg(test)]
    node_test_gates: crate::node_test_gates::NodeTestGates,
}
struct Jobs {
    closing: bool,
    handles: Vec<OwnedJob>,
}
impl Drop for HostInner {
    fn drop(&mut self) {
        self.node_packages.request_quiesce(true);
        if let Some(task) = self
            .operation_projection_task
            .get_mut()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take()
        {
            task.abort();
        }
    }
}
struct OwnedJob {
    handle: JoinHandle<()>,
    operation_id: Arc<Mutex<Option<Id>>>,
}
struct Pump {
    connection_id: Id,
    channel: IpcChannel,
    target: Target,
    stop: oneshot::Sender<()>,
}
#[derive(Default)]
struct ActivityLog {
    records: VecDeque<(ActivitySummary, usize)>,
    reserved: usize,
    pending_takeover: Option<browser_takeover::PendingTakeover>,
}
pub(crate) struct AcceptedCall {
    pub actor: AuthenticatedActor,
    pub call: Call,
    pub operation: Operation,
}
struct QueryOutput {
    result: QueryResult,
    raw_output_lease: Option<RawOutputLease>,
}
enum CredentialSendSource {
    LocalConfirmation,
    SequenceSlot(WritePayload),
}
enum DeviceSource {
    Native,
    VirtualOnly,
    Provider(Arc<dyn crate::device::DeviceProvider>),
    Opener(TransportOpener),
}
impl Host {
    /// 可信嵌入方可在首次市场请求前提供连接 TLS 配置。
    pub fn initialize_market_tls(&self, tls: rustls::ClientConfig) -> HostResult<()> {
        self.inner.node_packages.initialize_market_tls(tls)
    }

    pub async fn with_device_provider(
        store: Store,
        auth: AuthService,
        clock: Arc<dyn Clock>,
        provider: Arc<dyn crate::device::DeviceProvider>,
    ) -> HostResult<Self> {
        Self::initialize(
            store,
            auth,
            clock,
            DeviceSource::Provider(provider),
            None,
            None,
        )
        .await
    }
    pub async fn new(store: Store, auth: AuthService) -> HostResult<Self> {
        Self::initialize(
            store,
            auth,
            Arc::new(crate::clock::SystemClock::new()?),
            DeviceSource::Native,
            None,
            None,
        )
        .await
    }
    pub async fn with_startup_config(
        store: Store,
        auth: AuthService,
        snapshot: StartupConfigSnapshot,
    ) -> HostResult<Self> {
        Self::initialize(
            store,
            auth,
            Arc::new(crate::clock::SystemClock::new()?),
            DeviceSource::Native,
            Some(snapshot),
            None,
        )
        .await
    }
    /// 独立 Windows 原生验收专用。产品启动路径保持使用真实设备目录。
    #[cfg(all(windows, debug_assertions, feature = "firmware-e2e"))]
    pub async fn with_firmware_e2e_device(
        store: Store,
        auth: AuthService,
        snapshot: StartupConfigSnapshot,
        workspace: &std::path::Path,
    ) -> HostResult<Self> {
        let unavailable = || {
            HostError::new(
                "INVALID_ARGUMENT",
                "Invalid isolated firmware fixture directory",
            )
        };
        let root = workspace.canonicalize().map_err(|_| unavailable())?;
        let temp = std::env::temp_dir()
            .canonicalize()
            .map_err(|_| unavailable())?;
        if root.parent() != Some(temp.as_path())
            || !root
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("starter-e2e-"))
            || store.profile().canonicalize().map_err(|_| unavailable())?
                != root.join("host-profile")
        {
            return Err(unavailable());
        }
        let lock = root.join("firmware-device.lock");
        if !std::fs::symlink_metadata(&lock).is_ok_and(|metadata| metadata.file_type().is_file()) {
            return Err(unavailable());
        }
        let provider = crate::device::serial::tool_handoff_sim_provider::SimSerialProvider::new(
            store.identity()?.host_id,
            lock,
        );
        Self::initialize(
            store,
            auth,
            Arc::new(crate::clock::SystemClock::new()?),
            DeviceSource::Provider(Arc::new(provider)),
            Some(snapshot),
            None,
        )
        .await
    }

    /// 独立 Linux tty0tty 验收使用原生句柄和固定测试身份。
    #[cfg(all(target_os = "linux", debug_assertions, feature = "firmware-e2e"))]
    pub async fn with_tty0tty_firmware_fixture(
        store: Store,
        auth: AuthService,
        snapshot: StartupConfigSnapshot,
        mode: &std::ffi::OsStr,
    ) -> HostResult<Self> {
        let provider_store = store.clone();
        let mode = mode.to_owned();
        let provider = blocking(move || {
            crate::device::serial::SerialProvider::tty0tty_fixture(
                provider_store.identity()?.host_id,
                &mode,
            )
            .with_restart_guards(provider_store)
        })
        .await?;
        Self::initialize(
            store,
            auth,
            Arc::new(crate::clock::SystemClock::new()?),
            DeviceSource::Provider(Arc::new(provider)),
            Some(snapshot),
            None,
        )
        .await
    }

    /// macOS 固件验收通过独立 PTY 使用原生串口和重启隔离。
    #[cfg(all(target_os = "macos", debug_assertions, feature = "firmware-e2e"))]
    pub async fn with_macos_pty_firmware_fixture(
        store: Store,
        auth: AuthService,
        snapshot: StartupConfigSnapshot,
        paths: &std::ffi::OsStr,
    ) -> HostResult<Self> {
        let provider_store = store.clone();
        let paths = paths.to_owned();
        let provider = blocking(move || {
            crate::device::serial::SerialProvider::macos_pty_fixture(
                provider_store.identity()?.host_id,
                &paths,
            )?
            .with_restart_guards(provider_store)
        })
        .await?;
        Self::initialize(
            store,
            auth,
            Arc::new(crate::clock::SystemClock::new()?),
            DeviceSource::Provider(Arc::new(provider)),
            Some(snapshot),
            None,
        )
        .await
    }

    pub async fn with_runtime(
        store: Store,
        auth: AuthService,
        clock: Arc<dyn Clock>,
        opener: TransportOpener,
    ) -> HostResult<Self> {
        Self::initialize(store, auth, clock, DeviceSource::Opener(opener), None, None).await
    }
    /// 可信 Rust 嵌入方可移交已校验的同套 Node 证明；该入口不接受 RPC 路径。
    pub async fn with_verified_node_runtime(
        store: Store,
        auth: AuthService,
        clock: Arc<dyn Clock>,
        opener: TransportOpener,
        node: crate::node_runtime::VerifiedNodeRuntime,
    ) -> HostResult<Self> {
        Self::initialize(
            store,
            auth,
            clock,
            DeviceSource::Opener(opener),
            None,
            Some(node),
        )
        .await
    }
    /// 保留随包插件传输与虚拟设备，不启动系统串口发现。
    pub async fn with_bundled_virtual_devices(
        store: Store,
        auth: AuthService,
        snapshot: StartupConfigSnapshot,
        runtime: crate::node_runtime::VerifiedNodeRuntime,
    ) -> HostResult<Self> {
        Self::initialize(
            store,
            auth,
            Arc::new(crate::clock::SystemClock::new()?),
            DeviceSource::VirtualOnly,
            Some(snapshot),
            Some(runtime),
        )
        .await
    }

    pub async fn with_verified_node_runtime_native(
        store: Store,
        auth: AuthService,
        clock: Arc<dyn Clock>,
        runtime: crate::node_runtime::VerifiedNodeRuntime,
    ) -> HostResult<Self> {
        Self::initialize(
            store,
            auth,
            clock,
            DeviceSource::Native,
            None,
            Some(runtime),
        )
        .await
    }

    async fn initialize(
        store: Store,
        auth: AuthService,
        clock: Arc<dyn Clock>,
        source: DeviceSource,
        startup_config: Option<StartupConfigSnapshot>,
        node: Option<crate::node_runtime::VerifiedNodeRuntime>,
    ) -> HostResult<Self> {
        let registry_store = store.clone();
        let registry_auth = auth.clone();
        let registry =
            Arc::new(blocking(move || Registry::new(registry_store, registry_auth)).await?);
        let identity_store = store.clone();
        let identity = blocking(move || identity_store.identity()).await?;
        let export_profile = store.profile().to_path_buf();
        if let Err(error) =
            blocking(move || crate::capture::node_export::recover_staging(&export_profile)).await
        {
            eprintln!(
                "Capture export staging cleanup remains pending: {}",
                error.code
            );
        }
        let streams = StreamHub::new(identity.clone(), auth.clone(), StreamLimits::default());
        let projections =
            ProjectionStore::new(identity.clone(), auth.clone(), ProjectionLimits::default());
        let (device_runtime, opener) = match source {
            DeviceSource::Opener(opener) => (None, opener),
            DeviceSource::VirtualOnly => {
                let runtime = crate::device::DeviceRuntime::virtual_only(
                    identity.clone(),
                    projections.clone(),
                )?;
                (Some(runtime.clone()), runtime.opener())
            }
            DeviceSource::Native => {
                let runtime_identity = identity.clone();
                let runtime_projections = projections.clone();
                let runtime_store = store.clone();
                let runtime = blocking(move || {
                    crate::device::DeviceRuntime::native(
                        runtime_identity,
                        runtime_projections,
                        runtime_store,
                    )
                })
                .await?;
                (Some(runtime.clone()), runtime.opener())
            }
            DeviceSource::Provider(provider) => {
                let runtime = crate::device::DeviceRuntime::new(
                    identity.clone(),
                    provider,
                    projections.clone(),
                )?;
                (Some(runtime.clone()), runtime.opener())
            }
        };
        let documents = Arc::new(crate::documents::DocumentService::new(
            store.clone(),
            auth.clone(),
            projections.clone(),
        ));
        let devices = DeviceService::new(
            store.clone(),
            auth.clone(),
            identity.clone(),
            streams.clone(),
            clock.clone(),
            opener,
            projections.clone(),
        );
        let sessions = TransmissionService::new(devices.clone());
        if let Some(runtime) = &device_runtime {
            let resolver = documents.clone();
            devices.attach_runtime(
                runtime.clone(),
                Arc::new(move |actor, reference| resolver.resolve_device_binding(actor, reference)),
            )?;
        }
        let files = devices.inner.files.clone();
        #[cfg(test)]
        let node_test_gates = crate::node_test_gates::NodeTestGates::default();
        let node_packages = Arc::new(crate::node_packages::NodePackageManager::new(
            store.clone(),
            auth.clone(),
            files.clone(),
            registry.runtime.clone(),
            clock.clone(),
            #[cfg(test)]
            node_test_gates.clone(),
        ));
        if let Some(runtime) = &device_runtime {
            let packages = node_packages.clone();
            runtime.attach_plugin_catalog(move || packages.registered_transports())?;
        }
        if let Some(node) = node {
            node_packages.provide_runtime(node)?;
        }
        let recovery_manager = node_packages.clone();
        let provision_bundled = startup_config.is_some();
        if let Err(error) = blocking(move || {
            let limits = crate::node_packages::NodePackageLimits::default();
            let cancel = std::sync::atomic::AtomicBool::new(false);
            recovery_manager.recover_installations(&limits, &cancel)?;
            if provision_bundled {
                recovery_manager.provision_bundled_packages(&limits, &cancel)?;
            }
            Ok(())
        })
        .await
        {
            // 待恢复代码保持原件；实际Node效果会在安装名额内重试并拒绝未解决状态。
            eprintln!("Node package preparation remains pending: {}", error.code);
        }
        let client_effects = crate::client_effects::ClientEffects::new(store.clone(), auth.clone());
        let capture_api = crate::capture_api::CaptureApi::new(crate::capture::CaptureRuntime {
            store: store.clone(),
            auth: auth.clone(),
            identity: identity.clone(),
            files: files.clone(),
            streams: streams.clone(),
            devices: devices.clone(),
            clock: clock.clone(),
        });
        let target = Target {
            host_id: identity.host_id.clone(),
            id: identity.host_id,
            kind: ResourceKind::try_from("host")?,
            session_id: None,
            session_epoch: None,
        };
        for scope in ["host.activity", "host.operations"]
            .into_iter()
            .chain(device_runtime.is_none().then_some("host.devices"))
        {
            projections.register_scope(
                id(scope),
                target.clone(),
                "metadata.read".into(),
                object(serde_json::json!({"items":[]}))?,
            )?;
        }
        let host = Self {
            inner: Arc::new(HostInner {
                shutdown: shutdown::ShutdownCoordinator::default(),
                startup_config,
                documents,
                store,
                auth,
                files,
                browser_file_budget: browser_file::BrowserFileBudget::new(),
                node_packages,
                market_capacity: Arc::new(Semaphore::new(1)),
                node_query_capacity: Arc::new(Semaphore::new(2)),
                http_push: Default::default(),
                node_raw_read_capacity: Arc::new(Semaphore::new(
                    crate::node_backend::RAW_READ_SLOTS,
                )),
                node_derived_capacity: Arc::new(Semaphore::new(crate::node_backend::DERIVED_SLOTS)),
                node_view_capacity: Arc::new(Semaphore::new(4)),
                tasks: Mutex::new(HashMap::new()),
                capture_api,
                client_effects,
                clock,
                registry,
                projections,
                activities: Mutex::new(ActivityLog::default()),
                jobs: Mutex::new(Jobs {
                    closing: false,
                    handles: Vec::new(),
                }),
                capacity: Arc::new(Semaphore::new(crate::limits::NORMAL_OPERATIONS)),
                stop_capacity: Arc::new(Semaphore::new(crate::limits::STOP_OPERATIONS)),
                subscriptions: Mutex::new(HashMap::new()),
                operation_projection: tokio::sync::Mutex::new(None),
                operation_projection_task: Mutex::new(None),
                devices,
                device_runtime,
                streams,
                derived: crate::derived::DerivedHub::new(),
                sessions,
                serial_bridges: serial_bridge::SerialBridges::default(),
                stop_requested: tokio::sync::watch::channel(false).0,
                catalog_watchers: tokio::sync::Mutex::new(HashMap::new()),
                #[cfg(test)]
                admission_gate: Mutex::new(None),
                #[cfg(test)]
                rebind_after_accept: crate::node_test_gates::GateSlot::default(),
                #[cfg(test)]
                catalog_gate: Mutex::new(None),
                #[cfg(test)]
                node_test_gates,
            }),
        };
        host.start_operation_projection()?;
        host.publish_operations().await?;
        let recovery =
            crate::node_packages::NodePackageManager::start_recovery(&host.inner.node_packages);
        host.inner
            .jobs
            .lock()
            .map_err(|_| busy())?
            .handles
            .push(OwnedJob {
                handle: recovery,
                operation_id: Arc::new(Mutex::new(None)),
            });
        Ok(host)
    }
    pub fn projections(&self) -> &ProjectionStore {
        &self.inner.projections
    }
    #[cfg(test)]
    pub(crate) async fn with_virtual_test_clock(
        store: Store,
        auth: AuthService,
        clock: Arc<dyn Clock>,
    ) -> HostResult<Self> {
        Self::initialize(store, auth, clock, DeviceSource::VirtualOnly, None, None).await
    }
    #[cfg(test)]
    pub(crate) fn hold_next_session_dispatch(
        &self,
    ) -> (oneshot::Receiver<()>, oneshot::Sender<()>) {
        self.inner.sessions.hold_next_dispatch()
    }
    pub fn devices(&self) -> &DeviceService {
        &self.inner.devices
    }
    pub fn streams(&self) -> &StreamHub {
        &self.inner.streams
    }
    pub fn files(&self) -> &crate::files::FileService {
        &self.inner.files
    }
    pub fn activity_count(&self) -> usize {
        self.inner
            .activities
            .lock()
            .expect("activity mutex")
            .records
            .len()
    }
    async fn validate(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
        kind: ActionKind,
    ) -> HostResult<BuiltinAction> {
        self.validate_source(actor, query, kind, None).await
    }

    async fn validate_source(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
        kind: ActionKind,
        browser_file: Option<&browser_file::BrowserFileAdmission>,
    ) -> HostResult<BuiltinAction> {
        if &query.actor_id != actor.id() {
            return Err(HostError::new(
                "ACTOR_MISMATCH",
                "Actor does not match authentication",
            ));
        }
        query.target.validate()?;
        let replay = query.action_id.as_str() != "action.check"
            && query.target.kind.as_str() == "session"
            && self.inner.capture_api.owns_replay(&query.target.id);
        let store = self.inner.store.clone();
        let auth = self.inner.auth.clone();
        let actor = actor.clone();
        let check_query = query.clone();
        let check_actor = actor.clone();
        let action = blocking(move || {
            let query = check_query;
            let actor = check_actor;
            let identity = store.identity()?;
            if query.host_id != identity.host_id || query.target.host_id != identity.host_id {
                return Err(HostError::new(
                    "HOST_ID_MISMATCH",
                    "Target belongs to another Host",
                ));
            }
            if query.instance_epoch != identity.instance_epoch {
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Host instance has changed",
                ));
            }
            let action = BuiltinAction::find(query.action_id.as_str())?;
            if matches!(
                action,
                BuiltinAction::OpenOcdProfiles
                    | BuiltinAction::OpenOcdAdapters
                    | BuiltinAction::OpenOcdTarget
                    | BuiltinAction::OpenOcdFlash
                    | BuiltinAction::UsbDfuTargets
                    | BuiltinAction::UsbDfuProfiles
                    | BuiltinAction::UsbDfuWritableTargets
                    | BuiltinAction::UsbDfuFlash
            ) && !cfg!(any(windows, target_os = "linux"))
            {
                return Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "This Host has no contained USB firmware tool executor",
                ));
            }
            if matches!(
                action,
                BuiltinAction::ToolHandoff
                    | BuiltinAction::SerialToolRecipes
                    | BuiltinAction::UsbDfuTargets
                    | BuiltinAction::UsbDfuProfiles
                    | BuiltinAction::UsbDfuWritableTargets
                    | BuiltinAction::UsbDfuFlash
                    | BuiltinAction::OpenOcdFlash
                    | BuiltinAction::OpenOcdProfiles
                    | BuiltinAction::OpenOcdAdapters
                    | BuiltinAction::OpenOcdTarget
                    | BuiltinAction::NodeMarketSearch
                    | BuiltinAction::NodeMarketInstall
            ) {
                auth.require_control(&actor)?;
            }
            let spec = action.spec();
            if spec.kind != kind || !spec.target_kinds.contains(&query.target.kind) {
                return Err(invalid());
            }
            if action == BuiltinAction::ToolHandoff {
                VerifiedExternalTool::require_serial_process_owner()?;
            }
            if (action.is_virtual_pair_api()
                || matches!(
                    action,
                    BuiltinAction::FileRegister
                        | BuiltinAction::NodeSourceApproveKey
                        | BuiltinAction::NodeSourceRevokeKey
                        | BuiltinAction::NodePackageConfirmExecutionTrust
                        | BuiltinAction::NodePackageRevokeExecutionTrust
                ))
                && !actor.is_user_control()
            {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "This action requires user control",
                ));
            }
            let mut authorization = None;
            for permission in &spec.permissions {
                // 引用权限由 FileService 解析到保存的原始授权目标，不能套用派生引用 target。
                if (matches!(
                    action,
                    BuiltinAction::TransferFile | BuiltinAction::NodePackagesInstall
                ) && permission == "content.read")
                    || action.is_capture_api()
                    || replay
                    || matches!(
                        action,
                        BuiltinAction::FileMetadata
                            | BuiltinAction::FileRead
                            | BuiltinAction::TransferReceiptsRead
                            | BuiltinAction::TransferReadProgress
                            | BuiltinAction::OperationGet
                            | BuiltinAction::OperationInput
                            | BuiltinAction::OperationCancel
                            | BuiltinAction::NodeViewAssetRead
                            | BuiltinAction::CatalogList
                    )
                {
                    continue;
                }
                if authorization.is_none() {
                    authorization = Some(auth.snapshot(&actor)?);
                }
                if let Some(authorization) = &authorization {
                    if action == BuiltinAction::SessionTerminalSize
                        && (authorization.is_lan_peer()
                            || actor.task().is_some()
                            || actor.serial_bridge().is_some()
                            || actor.mcp_client_id().is_some())
                    {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Terminal size requires a local interactive client",
                        ));
                    }
                    if matches!(
                        action,
                        BuiltinAction::StateScopes
                            | BuiltinAction::DeviceList
                            | BuiltinAction::LanRecordings
                            | BuiltinAction::LanRecordingOperations
                    ) && authorization.is_lan_peer()
                    {
                        // 各目录逐项验权，配对身份只看到 B 明确共享的范围。
                        continue;
                    }
                    authorization.require(permission, &query.target)?;
                }
            }
            action.validate_query_params(&query)?;
            Ok(action)
        })
        .await?;
        if action.is_capture_api() || replay {
            self.inner
                .capture_api
                .authorize(action, &query.target, &query.params, &actor)
                .await?;
        }
        if let Some(file) = browser_file {
            if action != BuiltinAction::TransferFile {
                return Err(invalid());
            }
            file.validate_reference(query)?;
        } else {
            self.authorize_resource(&actor, query, action).await?;
        }
        Ok(action)
    }
    // Both normal admission and action.check resolve composite authority here.
    // Reading a reference's authority never opens its payload or performs the action.
    async fn authorize_resource(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
        action: BuiltinAction,
    ) -> HostResult<()> {
        match action {
            action
                if action.is_document_action()
                    || matches!(
                        action,
                        BuiltinAction::SettingsRead
                            | BuiltinAction::SettingsExport
                            | BuiltinAction::WorkspaceRead
                            | BuiltinAction::WorkspaceExport
                            | BuiltinAction::WorkspaceImportPreview
                            | BuiltinAction::WorkspaceConfigurationInspect
                            | BuiltinAction::WorkspaceConfigurationExport
                            | BuiltinAction::WorkspaceStartupPlan
                            | BuiltinAction::ExperimentExport
                            | BuiltinAction::ExperimentInspect
                            | BuiltinAction::CommandLibraryRead
                    ) =>
            {
                crate::documents::DocumentService::reference(&query.target)?;
            }
            BuiltinAction::ReplayTransmitPreview | BuiltinAction::ReplayTransmit => {
                let selection = if action == BuiltinAction::ReplayTransmitPreview {
                    decode::<ReplayTransmitSelection>(&query.params)?
                } else {
                    decode::<ReplayTransmitParams>(&query.params)?.selection
                };
                let files = self.inner.files.clone();
                let actor = actor.clone();
                blocking(move || {
                    files.require_reference(&selection.capture_ref, &actor, "content.read")
                })
                .await?;
            }
            BuiltinAction::NodePackagesInstall => {
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                let target = query.target.clone();
                let params: NodePackageInstallParams = decode(&query.params)?;
                blocking(move || manager.authorize_inspection(&actor, &target, &params)).await?;
            }
            BuiltinAction::DeviceOpen => {
                let params: OpenParams = decode(&query.params)?;
                if let Some(reference) = params.binding {
                    let documents = self.inner.documents.clone();
                    let actor = actor.clone();
                    blocking(move || {
                        documents
                            .resolve_device_binding(&actor, &reference)
                            .map(|_| ())
                    })
                    .await?;
                }
            }
            BuiltinAction::OperationCancel => {
                self.authorize_cancellation(actor, &query.target, decode(&query.params)?)
                    .await?;
            }
            BuiltinAction::OperationGet => {
                self.inspect_operation(actor, &query.target, decode(&query.params)?, false)
                    .await?;
            }
            BuiltinAction::OperationInput => {
                let params: OperationInputParams = decode(&query.params)?;
                self.inspect_operation(
                    actor,
                    &query.target,
                    OperationGetParams::ById {
                        operation_id: params.operation_id,
                        request_context: None,
                    },
                    true,
                )
                .await?;
            }
            BuiltinAction::FileMetadata
            | BuiltinAction::FileRead
            | BuiltinAction::TransferReceiptsRead
            | BuiltinAction::TransferReadProgress
            | BuiltinAction::TransferFile => {
                let files = self.inner.files.clone();
                let actor = actor.clone();
                let query = query.clone();
                blocking(move || match action {
                    BuiltinAction::FileMetadata => {
                        let params: FileMetadataParams = decode(&query.params)?;
                        require_reference_target(&query.target, &params.file_ref)?;
                        files.require_reference(&params.file_ref, &actor, "metadata.read")
                    }
                    BuiltinAction::FileRead => {
                        let params: FileReadParams = decode(&query.params)?;
                        require_reference_target(&query.target, &params.file_ref)?;
                        files.require_reference(&params.file_ref, &actor, "content.read")
                    }
                    BuiltinAction::TransferReadProgress => {
                        let params: FileTransferReadProgressParams = decode(&query.params)?;
                        require_reference_target(&query.target, &params.receipts_ref)?;
                        files.authorize_receipts(&params.receipts_ref, &actor)
                    }
                    BuiltinAction::TransferReceiptsRead => {
                        let params: FileTransferReceiptsParams = decode(&query.params)?;
                        require_reference_target(&query.target, &params.receipts_ref)?;
                        files.authorize_receipts(&params.receipts_ref, &actor)
                    }
                    BuiltinAction::TransferFile => {
                        let params: FileTransferParams = decode(&query.params)?;
                        files.require_reference(&params.source_ref, &actor, "content.read")
                    }
                    _ => Err(invalid()),
                })
                .await?;
            }
            _ => {}
        }
        Ok(())
    }
    fn activity(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
        action: BuiltinAction,
    ) -> HostResult<()> {
        self.activity_with_reveal(actor, query, action_reveal(action, &query.target))
    }
    fn activity_with_reveal(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
        mut reveal_target: RevealTarget,
    ) -> HostResult<()> {
        reveal_target.result_ref = None;
        self.record_activity(ActivitySummary {
            activity_id: new_id(),
            actor_id: actor.id().clone(),
            action_id: query.action_id.clone(),
            request_id: query.request_id.clone(),
            target: query.target.clone(),
            reveal_target,
            observations: 1.into(),
            observed_at: self.inner.clock.wall_time(),
            mcp_client_id: actor.mcp_client_id().cloned(),
            operation_id: None,
        })
    }
    fn record_activity(&self, activity: ActivitySummary) -> HostResult<()> {
        let shared_target = (activity.mcp_client_id.is_some()
            && activity.target.kind.as_str() == "session")
            .then(|| activity.target.clone());
        let mut activities = self.inner.activities.lock().map_err(|_| busy())?;
        if let Some((existing, _)) = activities.records.iter_mut().find(|(entry, _)| {
            activity.operation_id.is_none()
                && entry.operation_id.is_none()
                && entry.actor_id == activity.actor_id
                && entry.request_id == activity.request_id
        }) {
            if existing.action_id != activity.action_id || existing.target != activity.target {
                return Err(HostError::new(
                    "REQUEST_CONFLICT",
                    "Query identity already refers to another activity",
                ));
            }
            existing.observations = existing.observations.checked_next()?;
        } else {
            // 活动是整份投影，须为 wire 信封和 U64 观察次数增长预留空间。
            let bytes = serde_json::to_vec(&activity).map_err(|_| invalid())?.len() + 21;
            let limit = serial_workbench_ipc::frame::MAX_FRAME_BYTES * 3 / 4;
            while activities.records.len() >= 1024 || activities.reserved + bytes > limit {
                let Some((_, retired)) = activities.records.pop_front() else {
                    return Err(invalid());
                };
                activities.reserved -= retired;
            }
            activities.records.push_back((activity, bytes));
            activities.reserved += bytes;
        }
        self.publish_activity(&activities)?;
        if let Some(target) = shared_target {
            self.publish_session_activity(&activities, &target)?;
        }
        Ok(())
    }
    fn publish_session_activity(
        &self,
        activities: &ActivityLog,
        target: &Target,
    ) -> HostResult<()> {
        let mut items: Vec<_> = activities
            .records
            .iter()
            .rev()
            .map(|(item, _)| item)
            .filter(|item| item.mcp_client_id.is_some() && &item.target == target)
            .take(32)
            .collect();
        items.reverse();
        let state = object(serde_json::json!({"items":items}))?;
        let result = self.inner.projections.commit_for_current_target(
            &crate::state::session_activity_scope(&target.id)?,
            target,
            id("activity.changed"),
            state.clone(),
            state,
        );
        match result {
            Ok(_) => Ok(()),
            // 迟到查询或操作观察不能附着到同一串口的新会话代次。
            Err(error) if matches!(error.code.as_str(), "NOT_FOUND" | "EPOCH_MISMATCH") => Ok(()),
            Err(error) => Err(error),
        }
    }
    fn publish_activity(&self, activities: &ActivityLog) -> HostResult<()> {
        // 这里只发布活动元数据，params、正文、令牌及错误详情不进入共享投影。
        let items: Vec<_> = activities.records.iter().map(|(item, _)| item).collect();
        let mut state = object(serde_json::json!({"items":items}))?;
        if let Some(pending) = &activities.pending_takeover {
            let value = serde_json::to_value(&pending.summary).map_err(|_| invalid())?;
            state.insert(
                "pendingTakeover".into(),
                serde_json::from_value(value).map_err(|_| invalid())?,
            );
        }
        self.inner.projections.commit(
            &id("host.activity"),
            id("activity.changed"),
            state.clone(),
            state,
        )?;
        Ok(())
    }
    async fn observe_mcp_operation(&self, actor: &AuthenticatedActor, operation: &Operation) {
        let Some(client_id) = actor.mcp_client_id() else {
            return;
        };
        let mut reveal_target = operation.reveal_target.clone();
        reveal_target.result_ref = None;
        let activity = ActivitySummary {
            activity_id: new_id(),
            actor_id: operation.actor_id.clone(),
            action_id: operation.action_id.clone(),
            request_id: operation.request_id.clone(),
            target: operation.target.clone(),
            reveal_target,
            observations: 1.into(),
            observed_at: operation.accepted_at.clone(),
            mcp_client_id: Some(client_id.clone()),
            operation_id: Some(operation.operation_id.clone()),
        };
        let host = self.clone();
        if let Err(error) = blocking(move || host.record_activity(activity)).await {
            // 观察失败不撤回已经持久接纳的操作。
            eprintln!("MCP activity publication failed: {}", error.code);
        }
    }
    async fn preflight_node_install(
        &self,
        actor: &AuthenticatedActor,
        query: &Query,
    ) -> HostResult<()> {
        let manager = self.inner.node_packages.clone();
        let actor = actor.clone();
        let target = query.target.clone();
        let params: NodePackageInstallParams = decode(&query.params)?;
        blocking(move || manager.authorize(&actor, &target, &params)).await
    }

    pub async fn check_action(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: ActionCheckParams,
    ) -> HostResult<ActionCheckResult> {
        self.check_action_connected(actor, target, params, false)
            .await
    }

    async fn check_action_connected(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: ActionCheckParams,
        paired_browser: bool,
    ) -> HostResult<ActionCheckResult> {
        if BuiltinAction::find(params.action_id.as_str()).is_err() {
            return self.check_extension_query(actor, target, params).await;
        }
        let action = BuiltinAction::find(params.action_id.as_str())?;
        if action == BuiltinAction::ActionCheck {
            return Err(invalid());
        }
        target.validate()?;
        let spec = action.spec();
        if !spec.target_kinds.contains(&target.kind) {
            return Err(invalid());
        }
        // Connection-owned state has additional ownership gates.
        // They need a reusable read-only gate before they can advertise permission here.
        if matches!(
            action,
            BuiltinAction::Client(_)
                | BuiltinAction::StateSnapshot
                | BuiltinAction::StateSubscribe
                | BuiltinAction::SubscriptionClose
                | BuiltinAction::StreamCredit
        ) {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "This action has no read-only permission check",
            ));
        }
        if action == BuiltinAction::SessionTxCredential
            || (paired_browser && action == BuiltinAction::SessionTerminalSize)
        {
            return Ok(ActionCheckResult {
                action_id: params.action_id,
                target: target.clone(),
                allowed: false,
            });
        }
        let auth = self.inner.auth.clone();
        let store = self.inner.store.clone();
        let reader = actor.clone();
        let (identity, stamp) =
            blocking(move || Ok((store.identity()?, auth.capture_grants(&reader)?))).await?;
        let query = Query {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_id: new_request_id(),
            action_id: params.action_id.clone(),
            target: target.clone(),
            params: params.params,
            reveal_target: spec.reveal_target.clone(),
        };
        let authorization = match self.validate(actor, &query, spec.kind).await {
            Ok(BuiltinAction::NodePackagesInstall) => self
                .preflight_node_install(actor, &query)
                .await
                .map(|()| BuiltinAction::NodePackagesInstall),
            Ok(BuiltinAction::NodeViewAssetRead) => self
                .check_node_view_asset(actor, &query, paired_browser)
                .await
                .map(|()| BuiltinAction::NodeViewAssetRead),
            result => result,
        };
        let auth = self.inner.auth.clone();
        let store = self.inner.store.clone();
        blocking(move || {
            if store.identity()?.instance_epoch != identity.instance_epoch {
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Host instance has changed",
                ));
            }
            if let Some(stamp) = stamp {
                auth.validate_grants(&stamp)?;
            }
            Ok(())
        })
        .await?;
        let allowed = match authorization {
            Ok(_) => true,
            Err(error) if error.code == "PERMISSION_DENIED" => false,
            Err(error) => return Err(error),
        };
        Ok(ActionCheckResult {
            action_id: params.action_id,
            target: target.clone(),
            allowed,
        })
    }
    pub async fn query(&self, actor: &AuthenticatedActor, query: Query) -> HostResult<QueryResult> {
        self.query_connected(actor, query, None, true)
            .await
            .map(|output| output.result)
    }
    async fn query_connected(
        &self,
        actor: &AuthenticatedActor,
        query: Query,
        connection: Option<ConnectionContext>,
        observe: bool,
    ) -> HostResult<QueryOutput> {
        if BuiltinAction::find(query.action_id.as_str()).is_err() {
            return self
                .query_extension(actor, query)
                .await
                .map(|result| QueryOutput {
                    result,
                    raw_output_lease: None,
                });
        }
        let action = self.validate(actor, &query, ActionKind::Query).await?;
        if observe
            && !action.is_session_observation()
            && (action != BuiltinAction::ReplaySearch
                || matches!(
                    decode::<ReplaySearchParams>(&query.params)?.command,
                    ReplaySearchCommand::Start { .. }
                ))
            && !matches!(
                action,
                BuiltinAction::ActionCheck
                    | BuiltinAction::WorkspaceImportPreview
                    | BuiltinAction::WorkspaceConfigurationInspect
                    | BuiltinAction::WorkspaceConfigurationExport
                    | BuiltinAction::WorkspaceStartupPlan
                    | BuiltinAction::ExperimentExport
                    | BuiltinAction::ExperimentInspect
                    | BuiltinAction::HostMetrics
                    | BuiltinAction::OperationGet
                    | BuiltinAction::CaptureStatus
                    | BuiltinAction::NodeViewAssetRead
                    | BuiltinAction::NodeThemesList
                    | BuiltinAction::SerialToolRecipes
                    | BuiltinAction::UsbDfuTargets
                    | BuiltinAction::UsbDfuProfiles
                    | BuiltinAction::UsbDfuWritableTargets
                    | BuiltinAction::OpenOcdProfiles
                    | BuiltinAction::OpenOcdAdapters
                    | BuiltinAction::OpenOcdTarget
                    | BuiltinAction::StateScopes
                    | BuiltinAction::LanRecordings
                    | BuiltinAction::LanRecordingOperations
                    | BuiltinAction::StateSnapshot
                    | BuiltinAction::StateSubscribe
                    | BuiltinAction::SubscriptionClose
                    | BuiltinAction::StreamCursor
                    | BuiltinAction::StreamRead
                    | BuiltinAction::StreamDerivedRead
                    | BuiltinAction::StreamSubscribe
                    | BuiltinAction::StreamCredit
            )
        {
            // 传输、投影和任务轮询不再观测自身；否则一次更新会放大为整份活动历史。
            // 发起回放搜索记为一次活动，续页与停止沿用同一次搜索。
            let host = self.clone();
            let observer = actor.clone();
            let observed = query.clone();
            blocking(move || host.activity(&observer, &observed, action)).await?;
        }
        let paired_browser = connection
            .as_ref()
            .is_some_and(|context| context.browser_stopped.is_some());
        let result = match action {
            BuiltinAction::ActionCheck => self
                .check_action_connected(
                    actor,
                    &query.target,
                    decode(&query.params)?,
                    paired_browser,
                )
                .await
                .map(QueryResult::ActionCheck),
            BuiltinAction::ExperimentExport => self
                .experiment_export(actor, query)
                .await
                .map(|package| QueryResult::ExperimentPackage(Box::new(package))),
            BuiltinAction::ExperimentInspect => self
                .experiment_inspect(actor, query)
                .await
                .map(|preview| QueryResult::ExperimentInspection(Box::new(preview))),
            BuiltinAction::WorkspaceConfigurationInspect => self
                .inspect_workspace_configuration(actor, query)
                .await
                .map(|preview| QueryResult::WorkspaceConfigurationInspection(Box::new(preview))),
            BuiltinAction::WorkspaceConfigurationExport => self
                .export_workspace_configuration(actor, query)
                .await
                .map(QueryResult::DocumentJson),
            BuiltinAction::WorkspaceStartupPlan => self
                .workspace_startup_plan(actor, query)
                .await
                .map(|plan| QueryResult::WorkspaceStartupPlan(Box::new(plan))),
            BuiltinAction::WorkspaceImportPreview => {
                let documents = self.inner.documents.clone();
                let actor = actor.clone();
                blocking(move || {
                    documents
                        .preview_workspace_import(&actor, &query.target, decode(&query.params)?)
                        .map(QueryResult::WorkspaceImportPreview)
                })
                .await
            }
            BuiltinAction::StartupConfigGet => {
                let _: EmptyParams = decode(&query.params)?;
                self.inner
                    .startup_config
                    .clone()
                    .map(QueryResult::StartupConfig)
                    .ok_or_else(|| {
                        HostError::new(
                            "STARTUP_CONFIG_UNAVAILABLE",
                            "This Host has no injected process configuration",
                        )
                    })
            }
            BuiltinAction::NodeThemesList => {
                let registry = self.inner.registry.clone();
                let actor = actor.clone();
                blocking(move || {
                    registry
                        .node_themes(&actor, &query.target)
                        .map(QueryResult::NodeThemes)
                })
                .await
            }
            BuiltinAction::SerialToolRecipes => {
                let _: EmptyParams = decode(&query.params)?;
                self.inner
                    .sessions
                    .serial_tool_recipes(actor, &query.target)
                    .await
                    .map(QueryResult::SerialToolRecipes)
            }
            #[cfg(any(windows, target_os = "linux"))]
            BuiltinAction::OpenOcdProfiles => {
                let store = self.inner.store.clone();
                blocking(move || {
                    crate::node_packages::NodePackageInstaller::list_open_ocd_profiles(&store)
                        .map(QueryResult::OpenOcdProfiles)
                })
                .await
            }
            #[cfg(any(windows, target_os = "linux"))]
            BuiltinAction::OpenOcdAdapters => {
                let params: OpenOcdAdaptersParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .open_ocd_adapters(&actor, &query.target, query.instance_epoch, params)
                        .map(QueryResult::OpenOcdAdapters)
                })
                .await
            }
            #[cfg(any(windows, target_os = "linux"))]
            BuiltinAction::OpenOcdTarget => {
                let params: OpenOcdTargetParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .open_ocd_target(&actor, &query.target, query.instance_epoch, params)
                        .map(QueryResult::OpenOcdTarget)
                })
                .await
            }
            #[cfg(any(windows, target_os = "linux"))]
            BuiltinAction::UsbDfuProfiles => {
                let store = self.inner.store.clone();
                blocking(move || {
                    crate::node_packages::NodePackageInstaller::list_usb_dfu_profiles(&store)
                        .map(QueryResult::UsbDfuProfiles)
                })
                .await
            }
            #[cfg(any(windows, target_os = "linux"))]
            BuiltinAction::UsbDfuTargets | BuiltinAction::UsbDfuWritableTargets => {
                let params: UsbDfuTargetsParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .usb_dfu_targets(
                            &actor,
                            &query.target,
                            query.instance_epoch,
                            params,
                            action == BuiltinAction::UsbDfuWritableTargets,
                        )
                        .map(QueryResult::UsbDfuTargets)
                })
                .await
            }
            BuiltinAction::NodePackagesList => {
                let params: NodePackageListParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .list(&actor, &query.target, params)
                        .map(QueryResult::NodePackages)
                })
                .await
            }
            BuiltinAction::NodeMarketSearch => self
                .search_market(actor, query.target, decode(&query.params)?)
                .await
                .map(QueryResult::NodeMarketSearch),
            BuiltinAction::NodeViewAssetRead => self
                .read_node_view_asset(actor, query.target, decode(&query.params)?, paired_browser)
                .await
                .map(|asset| QueryResult::NodeViewAsset(Box::new(asset))),
            BuiltinAction::NodePackageRuntime => {
                let params: NodePackageRuntimeParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .runtime_status(&actor, &query.target, params)
                        .map(QueryResult::NodePackageRuntime)
                })
                .await
            }
            BuiltinAction::NodeSourcesList => {
                let params: NodeSourceListParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .sources_list(&actor, &query.target, params)
                        .map(QueryResult::NodePackageSources)
                })
                .await
            }
            BuiltinAction::NodePackageDetailsRead => {
                let params: NodePackageDetailsReadParams = decode(&query.params)?;
                let manager = self.inner.node_packages.clone();
                let actor = actor.clone();
                blocking(move || {
                    manager
                        .details_read(&actor, &query.target, params)
                        .map(QueryResult::NodePackageDetails)
                })
                .await
            }
            BuiltinAction::OperationInput => {
                let params: OperationInputParams = decode(&query.params)?;
                let (_, input) = self
                    .inspect_operation(
                        actor,
                        &query.target,
                        OperationGetParams::ById {
                            operation_id: params.operation_id,
                            request_context: None,
                        },
                        true,
                    )
                    .await?;
                Ok(QueryResult::OperationInput(input))
            }
            BuiltinAction::ClientList => {
                let _: EmptyParams = decode(&query.params)?;
                let clients = self.inner.client_effects.clone();
                let actor = actor.clone();
                blocking(move || clients.list(&actor).map(QueryResult::Clients)).await
            }
            BuiltinAction::Client(capability) => {
                let effect = ClientEffectAction::from_params(capability, &query.params)?;
                let clients = self.inner.client_effects.clone();
                let actor = actor.clone();
                let (dispatch, waiter) = blocking(move || {
                    clients.reserve(&actor, &query.target, query.request_id, None, effect)
                })
                .await?;
                self.send_client_effect(dispatch).await?;
                match waiter.wait().await? {
                    ClientEffectOutcome::Succeeded { result } => {
                        Ok(QueryResult::ClientEffect(result))
                    }
                    ClientEffectOutcome::Failed { error } => Err(error),
                }
            }
            BuiltinAction::HostMetrics => {
                let _: HostMetricsParams = decode(&query.params)?;
                let store = self.inner.store.clone();
                let stream = self.inner.streams.memory_usage();
                let capture = self.inner.capture_api.memory_usage();
                let clock = self.inner.clock.clone();
                let host = self.clone();
                let mut metrics = blocking(move || {
                    let mut metrics = crate::metrics::snapshot(
                        &store.identity()?,
                        stream,
                        capture,
                        clock.as_ref(),
                    )?;
                    metrics.derived = Some(host.inner.derived.memory_usage()?);
                    Ok(metrics)
                })
                .await?;
                // 阻塞快照之后再复核实际Node，避免把等待期间已退出的实例缓存带入回执。
                metrics.node = self.inner.node_packages.metrics();
                Ok(QueryResult::HostMetrics(metrics))
            }
            BuiltinAction::ReplayTransmitPreview => {
                let snapshot = self.inner.devices.snapshot(&query.target).await?;
                let result = self
                    .inner
                    .capture_api
                    .replay_transmit_preview(
                        decode(&query.params)?,
                        &query.target,
                        &snapshot,
                        actor,
                    )
                    .await?;
                let current = self.inner.devices.snapshot(&query.target).await?;
                if current.revision != snapshot.revision
                    || current.session_epoch != snapshot.session_epoch
                {
                    return Err(HostError::new(
                        "REVISION_CONFLICT",
                        "The preview target changed",
                    ));
                }
                Ok(QueryResult::ReplayTransmitPreview(Box::new(result)))
            }
            action if action.is_capture_api() => {
                if matches!(
                    action,
                    BuiltinAction::ReplayRead
                        | BuiltinAction::ReplaySearch
                        | BuiltinAction::CaptureTail
                ) && connection.is_none()
                {
                    return Err(HostError::new(
                        "CLIENT_REQUIRED",
                        "Capture content requires a raw connection",
                    ));
                }
                self.inner
                    .capture_api
                    .query(action, &query, actor, connection.as_ref())
                    .await
            }
            BuiltinAction::DeviceRefresh => {
                let _: EmptyParams = decode(&query.params)?;
                self.inner.devices.refresh().await.map(QueryResult::Devices)
            }
            BuiltinAction::VirtualSerialPairList => {
                let runtime = self.inner.device_runtime.clone();
                blocking(move || match runtime {
                    Some(runtime) => runtime.virtual_pairs(),
                    None => Ok(VirtualSerialPairs {
                        can_create_pty: false,
                        pairs: Vec::new(),
                    }),
                })
                .await
                .map(QueryResult::VirtualSerialPairs)
            }
            BuiltinAction::RecentList => {
                let _: EmptyParams = decode(&query.params)?;
                let devices = self.inner.devices.clone();
                blocking(move || devices.recent().map(QueryResult::Recent)).await
            }
            BuiltinAction::FileMetadata
            | BuiltinAction::FileRead
            | BuiltinAction::TransferReceiptsRead
            | BuiltinAction::TransferReadProgress => {
                if action != BuiltinAction::FileMetadata && connection.is_none() {
                    return Err(HostError::new(
                        "CLIENT_REQUIRED",
                        "Raw file query requires a connection",
                    ));
                }
                let files = self.inner.files.clone();
                let auth = self.inner.auth.clone();
                let actor = actor.clone();
                blocking(move || {
                    let stamp = auth.capture_grants(&actor)?;
                    let result = match action {
                        BuiltinAction::FileMetadata => {
                            let params: FileMetadataParams = decode(&query.params)?;
                            require_reference_target(&query.target, &params.file_ref)?;
                            files.require_reference(&params.file_ref, &actor, "metadata.read")?;
                            let metadata = files.metadata(&params.file_ref, &actor)?;
                            files.require_reference(&params.file_ref, &actor, "metadata.read")?;
                            QueryResult::FileMetadata(metadata)
                        }
                        BuiltinAction::FileRead => {
                            let params: FileReadParams = decode(&query.params)?;
                            require_reference_target(&query.target, &params.file_ref)?;
                            let reference = params.file_ref.clone();
                            files.require_reference(&reference, &actor, "content.read")?;
                            let read = files.read(params, &actor)?;
                            files.require_reference(&reference, &actor, "content.read")?;
                            QueryResult::FileRead(read)
                        }
                        BuiltinAction::TransferReadProgress => {
                            let params: FileTransferReadProgressParams = decode(&query.params)?;
                            let reference = params.receipts_ref;
                            require_reference_target(&query.target, &reference)?;
                            let progress = files.read_transfer_progress(&reference, &actor)?;
                            QueryResult::FileTransferReadProgress(progress)
                        }
                        BuiltinAction::TransferReceiptsRead => {
                            let params: FileTransferReceiptsParams = decode(&query.params)?;
                            require_reference_target(&query.target, &params.receipts_ref)?;
                            let reference = params.receipts_ref.clone();
                            files.authorize_receipts(&reference, &actor)?;
                            let page = files.read_receipts(params, &actor)?;
                            files.authorize_receipts(&reference, &actor)?;
                            QueryResult::FileTransferReceipts(page)
                        }
                        _ => return Err(invalid()),
                    };
                    if let Some(stamp) = stamp {
                        auth.validate_grants(&stamp)?;
                    }
                    Ok(result)
                })
                .await
            }
            BuiltinAction::StreamCursor => {
                let _: EmptyParams = decode(&query.params)?;
                let _context = connection.ok_or_else(|| {
                    HostError::new("CLIENT_REQUIRED", "Raw cursor requires a connection")
                })?;
                let streams = self.inner.streams.clone();
                let auth = self.inner.auth.clone();
                let actor = actor.clone();
                let target = query.target;
                blocking(move || {
                    let stamp = {
                        let authorization = auth.snapshot(&actor)?;
                        authorization.require("content.read", &target)?;
                        authorization.capture_grants()
                    };
                    let cursor = streams.current_cursor(&target)?;
                    let authorization = auth.snapshot(&actor)?;
                    if let Some(stamp) = &stamp {
                        authorization.validate_grants(stamp)?;
                    }
                    authorization.require("content.read", &target)?;
                    Ok(QueryResult::StreamCursor(StreamCursorResult {
                        target,
                        cursor,
                    }))
                })
                .await
            }
            BuiltinAction::StateScopes => {
                let _: EmptyParams = decode(&query.params)?;
                if query.target.id != query.host_id {
                    return Err(invalid());
                }
                Ok(QueryResult::Scopes(
                    self.inner.projections.list_scopes(actor).await?,
                ))
            }
            BuiltinAction::LanRecordingOperations => {
                let _: EmptyParams = decode(&query.params)?;
                if query.target.id != query.host_id {
                    return Err(invalid());
                }
                let store = self.inner.store.clone();
                let auth = self.inner.auth.clone();
                let actor = actor.clone();
                blocking(move || {
                    let authorization = auth.snapshot(&actor)?;
                    let mut operations = Vec::new();
                    if authorization.is_lan_peer() {
                        operations = store.lan_recording_operations(actor.id())?;
                        operations.retain(|operation| {
                            authorization
                                .require("metadata.read", &operation.target)
                                .is_ok()
                                && authorization
                                    .require("content.read", &operation.target)
                                    .is_ok()
                        });
                        if auth.snapshot(&actor)?.grant_revision() != authorization.grant_revision()
                        {
                            return Err(HostError::new(
                                "PERMISSION_DENIED",
                                "Recording authorization changed",
                            ));
                        }
                        for operation in &mut operations {
                            operation_inspection::redact_error_details(operation);
                        }
                    }
                    Ok(QueryResult::LanRecordingOperations(
                        LanRecordingOperations { operations },
                    ))
                })
                .await
            }
            BuiltinAction::LanRecordings => {
                let _: EmptyParams = decode(&query.params)?;
                if query.target.id != query.host_id {
                    return Err(invalid());
                }
                let files = self.inner.files.clone();
                let actor = actor.clone();
                blocking(move || files.list_lan_recordings(&actor))
                    .await
                    .map(QueryResult::LanRecordings)
            }
            BuiltinAction::SettingsRead
            | BuiltinAction::SettingsExport
            | BuiltinAction::WorkspaceList
            | BuiltinAction::WorkspaceRead
            | BuiltinAction::WorkspaceExport
            | BuiltinAction::CommandLibraryRead => {
                let documents = self.inner.documents.clone();
                let actor = actor.clone();
                blocking(move || documents.query(&actor, &query, action)).await
            }
            BuiltinAction::StreamRead => {
                let _context = connection.ok_or_else(|| {
                    HostError::new(
                        "CLIENT_REQUIRED",
                        "Raw reads require a connection that retains the output budget",
                    )
                })?;
                let params: StreamReadParams = decode(&query.params)?;
                let (result, lease) = self
                    .inner
                    .streams
                    .read_prepared(actor, params)
                    .await?
                    .into_parts();
                return Ok(QueryOutput {
                    result: QueryResult::StreamRead(result),
                    raw_output_lease: Some(lease),
                });
            }
            BuiltinAction::StreamDerivedRead => {
                let _context = connection.ok_or_else(|| {
                    HostError::new(
                        "CLIENT_REQUIRED",
                        "Derived reads require a Raw data connection",
                    )
                })?;
                let params: DerivedReadParams = decode(&query.params)?;
                let host = self.clone();
                let (result, lease) = blocking(move || {
                    host.inner
                        .derived
                        .read(&query.target, query.instance_epoch, params)
                })
                .await?;
                return Ok(QueryOutput {
                    result: QueryResult::StreamDerivedRead(result),
                    raw_output_lease: Some(lease),
                });
            }
            BuiltinAction::StreamSubscribe => {
                let params: StreamSubscribeParams = decode(&query.params)?;
                let context = connection.ok_or_else(|| {
                    HostError::new("CLIENT_REQUIRED", "Raw subscription requires a connection")
                })?;
                let subscription = self.inner.streams.subscribe(actor, params).await?;
                if subscription.target() != &query.target {
                    subscription.close();
                    return Err(invalid());
                }
                let subscription_id = subscription.id().clone();
                self.start_raw_pump(context, query.request_id, subscription)?;
                Ok(QueryResult::StreamSubscribe(StreamSubscribeResult {
                    subscription_id,
                }))
            }
            BuiltinAction::StreamCredit => {
                let params: StreamCreditParams = decode(&query.params)?;
                let context = connection.ok_or_else(|| {
                    HostError::new("CLIENT_REQUIRED", "Raw credit requires its connection")
                })?;
                {
                    let pumps = self.inner.subscriptions.lock().map_err(|_| busy())?;
                    let pump = pumps
                        .get(&params.subscription_id)
                        .ok_or_else(|| HostError::new("NOT_FOUND", "Subscription is not active"))?;
                    if pump.connection_id != context.connection_id
                        || pump.channel != context.channel
                        || pump.target != query.target
                    {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Subscription belongs to another connection or target",
                        ));
                    }
                }
                Ok(QueryResult::StreamCredit(
                    self.inner.streams.credit(actor, params).await?,
                ))
            }
            BuiltinAction::DeviceList => {
                let _: EmptyParams = decode(&query.params)?;
                let listed = if let Some(runtime) = &self.inner.device_runtime {
                    runtime.list()?
                } else {
                    DeviceList {
                        devices: vec![DeviceDescriptor {
                            device_id: id("virtual:echo"),
                            host_id: query.target.host_id.clone(),
                            system_name: "virtual:echo".into(),
                            description: Some("Virtual echo".into()),
                            manufacturer: None,
                            driver: None,
                            fingerprint: DeviceFingerprint {
                                transport: DeviceTransportKind::Virtual,
                                vid: None,
                                pid: None,
                                serial_number: None,
                                topology_path: None,
                                evidence: IdentityEvidence::Unreliable,
                            },
                            capabilities: TransportCapabilities {
                                semantics: TransportSemantics::Stream,
                                configuration: true,
                                dtr: true,
                                rts: true,
                                finite_break: true,
                                queue_status: true,
                                drain: true,
                                purge_rx: true,
                                purge_tx: true,
                                driver_rs485: None,
                            },
                        }],
                        stale: false,
                    }
                };
                let auth = self.inner.auth.clone();
                let device_service = self.inner.devices.clone();
                let actor = actor.clone();
                let host_id = query.target.host_id.clone();
                let listed = blocking(move || {
                    filter_lan_devices(&auth, &actor, &device_service, host_id, listed)
                })
                .await?;
                Ok(QueryResult::Devices(listed))
            }
            BuiltinAction::SessionGet => {
                let _: EmptyParams = decode(&query.params)?;
                if self.inner.capture_api.owns_replay(&query.target.id) {
                    return Ok(QueryOutput {
                        result: QueryResult::Session(
                            self.inner
                                .capture_api
                                .snapshot(&query.target, actor)
                                .await?,
                        ),
                        raw_output_lease: None,
                    });
                }
                Ok(QueryResult::Session(
                    self.inner.devices.snapshot(&query.target).await?,
                ))
            }
            BuiltinAction::TxQueueStatus => {
                let _: EmptyParams = decode(&query.params)?;
                Ok(QueryResult::Queue(
                    self.inner.sessions.queue_status(&query.target).await?,
                ))
            }
            BuiltinAction::SessionAnnotations => {
                let _: EmptyParams = decode(&query.params)?;
                let streams = self.inner.streams.clone();
                let auth = self.inner.auth.clone();
                let actor = actor.clone();
                let target = query.target;
                blocking(move || {
                    auth.commit_authorized(&actor, &action.spec().permissions, &target, || {
                        streams
                            .session_annotations(&target)
                            .map(QueryResult::SessionAnnotations)
                    })
                })
                .await
            }
            BuiltinAction::SessionMetrics => {
                let _: EmptyParams = decode(&query.params)?;
                self.inner
                    .devices
                    .metrics(&query.target)
                    .map(QueryResult::SessionMetrics)
            }
            BuiltinAction::SessionInputs => {
                let _: EmptyParams = decode(&query.params)?;
                self.inner
                    .devices
                    .inputs(&query.target)
                    .await
                    .map(QueryResult::SessionInputs)
            }
            BuiltinAction::CatalogList => {
                let params = decode(&query.params)?;
                let supports_events = connection
                    .as_ref()
                    .is_none_or(|context| context.supports_events);
                if let Some(context) = connection
                    && supports_events
                {
                    self.ensure_catalog_watch(context).await?;
                }
                let registry = self.inner.registry.clone();
                let actor = actor.clone();
                Ok(QueryResult::Catalog(
                    blocking(move || registry.list_for_delivery(&actor, params, supports_events))
                        .await?,
                ))
            }
            BuiltinAction::OperationGet => {
                let selector: OperationGetParams = decode(&query.params)?;
                let (operation, _) = self
                    .inspect_operation(actor, &query.target, selector, false)
                    .await?;
                Ok(QueryResult::Operation(Box::new(OperationResult {
                    operation,
                })))
            }
            BuiltinAction::StateSnapshot => {
                let params: StateSnapshotParams = decode(&query.params)?;
                Ok(QueryResult::Snapshot(
                    self.inner
                        .projections
                        .snapshot_for(actor, &params.scope_id, &query.target)
                        .await?,
                ))
            }
            BuiltinAction::StateSubscribe => {
                let params: StateSubscribeParams = decode(&query.params)?;
                let context = connection.ok_or_else(|| {
                    HostError::new(
                        "CLIENT_REQUIRED",
                        "State subscription requires a connection",
                    )
                })?;
                let subscription = self
                    .inner
                    .projections
                    .subscribe_for(actor, &params.scope_id, &params.after, &query.target)
                    .await?;
                let subscription_id = subscription.id().clone();
                self.start_pump(context, query.request_id, subscription)?;
                Ok(QueryResult::Subscription(SubscriptionResult {
                    subscription_id,
                }))
            }
            BuiltinAction::SubscriptionClose => {
                let params: SubscriptionCloseParams = decode(&query.params)?;
                let context = connection.ok_or_else(|| {
                    HostError::new(
                        "CLIENT_REQUIRED",
                        "Closing a subscription requires its connection",
                    )
                })?;
                let mut pumps = self.inner.subscriptions.lock().map_err(|_| busy())?;
                if let Some(pump) = pumps.get(&params.subscription_id)
                    && (pump.connection_id != context.connection_id
                        || pump.channel != context.channel
                        || pump.target != query.target)
                {
                    return Err(HostError::new(
                        "PERMISSION_DENIED",
                        "Subscription belongs to another connection",
                    ));
                }
                if let Some(pump) = pumps.remove(&params.subscription_id) {
                    context.close_subscription(&params.subscription_id);
                    let _ = pump.stop.send(());
                }
                Ok(QueryResult::Closed(ClosedResult { closed: True }))
            }
            _ => Err(invalid()),
        };
        result.map(|result| QueryOutput {
            result,
            raw_output_lease: None,
        })
    }
    fn start_pump(
        &self,
        context: ConnectionContext,
        request_id: RequestId,
        mut subscription: Subscription,
    ) -> HostResult<()> {
        let subscription_id = subscription.id().clone();
        context.register_subscription(subscription_id.clone())?;
        let (stop, mut stopped) = oneshot::channel();
        self.inner.subscriptions.lock().map_err(|_| busy())?.insert(
            subscription_id.clone(),
            Pump {
                connection_id: context.connection_id.clone(),
                channel: context.channel,
                target: subscription.target().clone(),
                stop,
            },
        );
        let host = self.clone();
        tokio::spawn(async move {
            loop {
                if context.is_closed() {
                    break;
                }
                let next = tokio::select! { _=&mut stopped=>break, _=context.closed()=>break, next=subscription.next()=>next };
                match next {
                    Ok(Some(delta)) => {
                        let frame = WireFrame {
                            request_id: request_id.clone(),
                            channel: IpcChannel::State,
                            body: IpcMessage::Delta {
                                subscription_id: subscription_id.clone(),
                                delta: Box::new(delta),
                            },
                        };
                        if let Err(error) = context.emit_with_stamp(
                            frame,
                            subscription.permission(),
                            subscription.target().clone(),
                            subscription.grant_stamp(),
                            Some(subscription.delivery_liveness()),
                        ) {
                            context.end_subscription(
                                request_id.clone(),
                                &subscription_id,
                                &error.code,
                            );
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(error) => {
                        context.end_subscription(request_id.clone(), &subscription_id, &error.code);
                        break;
                    }
                }
            }
            subscription.close();
            context.close_subscription(&subscription_id);
            if let Ok(mut pumps) = host.inner.subscriptions.lock() {
                pumps.remove(&subscription_id);
            }
        });
        Ok(())
    }
    fn start_raw_pump(
        &self,
        context: ConnectionContext,
        request_id: RequestId,
        subscription: RawSubscription,
    ) -> HostResult<()> {
        let subscription_id = subscription.id().clone();
        if context.is_closed() {
            subscription.close();
            return Err(HostError::new("CLIENT_CLOSED", "Connection is closed"));
        }
        if let Err(error) = context.register_subscription(subscription_id.clone()) {
            subscription.close();
            return Err(error);
        }
        let (stop, mut stopped) = oneshot::channel();
        self.inner.subscriptions.lock().map_err(|_| busy())?.insert(
            subscription_id.clone(),
            Pump {
                connection_id: context.connection_id.clone(),
                channel: context.channel,
                target: subscription.target().clone(),
                stop,
            },
        );
        let host = self.clone();
        tokio::spawn(async move {
            loop {
                if context.is_closed() {
                    break;
                }
                let next = tokio::select! {_=&mut stopped=>break,_=context.closed()=>break,next=subscription.next()=>next};
                match next {
                    Ok(Some(batch)) => {
                        if let Err(error) = subscription.deliver(&context, &batch) {
                            context.end_subscription(
                                request_id.clone(),
                                &subscription_id,
                                &error.code,
                            );
                            break;
                        }
                    }
                    Ok(None) => break,
                    Err(error) => {
                        context.end_subscription(request_id.clone(), &subscription_id, &error.code);
                        break;
                    }
                }
            }
            subscription.close();
            context.close_subscription(&subscription_id);
            if let Ok(mut pumps) = host.inner.subscriptions.lock() {
                pumps.remove(&subscription_id);
            }
        });
        Ok(())
    }
    async fn catalog_visibility(
        &self,
        actor: &AuthenticatedActor,
    ) -> HostResult<crate::registry::CatalogVisibility> {
        #[cfg(test)]
        {
            let gate = self
                .inner
                .catalog_gate
                .lock()
                .map_err(|_| invalid())?
                .take();
            if let Some((entered, wait)) = gate {
                let _ = entered.send(());
                let _ = wait.await;
            }
        }
        for attempt in 0..3 {
            let registry = self.inner.registry.clone();
            let actor = actor.clone();
            match blocking(move || registry.visibility(&actor)).await {
                Err(error) if error.code == "CATALOG_CHANGED" && attempt < 2 => continue,
                result => return result,
            }
        }
        unreachable!("the final catalog attempt returns its result")
    }
    async fn ensure_catalog_watch(&self, context: ConnectionContext) -> HostResult<()> {
        if context.channel != IpcChannel::Control || context.is_closed() {
            return Err(HostError::new(
                "CLIENT_CLOSED",
                "Catalog requires a live control connection",
            ));
        }
        if self
            .inner
            .catalog_watchers
            .lock()
            .await
            .contains_key(&context.connection_id)
        {
            return Ok(());
        }
        let mut changes = self.inner.auth.subscribe_changes();
        changes.borrow_and_update();
        let mut runtime_changes = self.inner.registry.runtime.subscribe();
        runtime_changes.borrow_and_update();
        let mut current = tokio::select! {
            _ = context.closed() => return Err(HostError::new("CLIENT_CLOSED", "Connection is closed")),
            result = self.catalog_visibility(&context.actor) => result?,
        };
        if context.is_closed() {
            return Err(HostError::new("CLIENT_CLOSED", "Connection is closed"));
        }
        let (stop, mut stopped) = oneshot::channel();
        // 目录计算会访问存储，期间不持有跨客户端的登记表锁。
        let mut watchers = self.inner.catalog_watchers.lock().await;
        if context.is_closed() {
            return Err(HostError::new("CLIENT_CLOSED", "Connection is closed"));
        }
        // 关闭先设置 closing 再清登记表，锁内复核避免初始化晚到重新登记。
        if self.inner.jobs.lock().map_err(|_| busy())?.closing {
            return Err(busy());
        }
        if watchers.contains_key(&context.connection_id) {
            return Ok(());
        }
        watchers.insert(context.connection_id.clone(), stop);
        drop(watchers);
        let host = self.clone();
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut stopped => break,
                    _ = context.closed() => break,
                    result = changes.changed() => if result.is_err() { break; },
                    result = runtime_changes.changed() => if result.is_err() { break; },
                    _ = host.inner.auth.wait_grant_expiry(current.stamp.as_ref()) => {},
                }
                let next = match tokio::select! {
                    _ = &mut stopped => break,
                    _ = context.closed() => break,
                    result = host.catalog_visibility(&context.actor) => result,
                } {
                    Ok(next) => next,
                    Err(error) if error.code == "CATALOG_CHANGED" => continue,
                    Err(_) => break,
                };
                let authorization_changed =
                    next.stamp.as_ref().map(GrantStamp::revision_and_expiry)
                        != current.stamp.as_ref().map(GrantStamp::revision_and_expiry);
                if (authorization_changed
                    || next.version != current.version
                    || next.token != current.token)
                    && context
                        .emit_catalog_changed(next.version, next.token.clone())
                        .is_err()
                {
                    break;
                }
                current = next;
            }
            host.inner
                .catalog_watchers
                .lock()
                .await
                .remove(&context.connection_id);
        });
        Ok(())
    }
    pub async fn invoke(&self, actor: &AuthenticatedActor, call: Call) -> HostResult<Operation> {
        if actor.serial_bridge().is_some()
            && (call.action_id.as_str() != BuiltinAction::SessionTx.action_id()
                || call.lease_id.is_some())
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "The serial bridge can only submit ordinary writes",
            ));
        }
        self.invoke_with_browser_file(actor, call, None).await
    }

    async fn invoke_with_browser_file(
        &self,
        actor: &AuthenticatedActor,
        call: Call,
        browser_file: Option<browser_file::BrowserFileAdmission>,
    ) -> HostResult<Operation> {
        self.invoke_with_sources(actor, call, browser_file, None)
            .await
    }

    pub(super) async fn send_confirmed_credential(
        &self,
        operator: &AuthenticatedActor,
        params: ConfirmedCredentialSend,
    ) -> HostResult<Operation> {
        let ConfirmedCredentialSend { client_id, call } = params;
        if call.action_id.as_str() != BuiltinAction::SessionTxCredential.action_id()
            || call.execution_mode != Some(ExecutionMode::Independent)
            || call.lease_id.is_some()
        {
            return Err(invalid());
        }
        let auth = self.inner.auth.clone();
        let operator = operator.clone();
        let actor_id = call.actor_id.clone();
        let actor =
            blocking(move || auth.restore_for_operator(&operator, client_id, actor_id)).await?;
        self.invoke_with_sources(
            &actor,
            *call,
            None,
            Some(CredentialSendSource::LocalConfirmation),
        )
        .await
    }

    async fn invoke_with_sources(
        &self,
        actor: &AuthenticatedActor,
        mut call: Call,
        browser_file: Option<browser_file::BrowserFileAdmission>,
        credential: Option<CredentialSendSource>,
    ) -> HostResult<Operation> {
        if call.action_id.as_str() == BuiltinAction::SessionTxCredential.action_id()
            && credential.is_none()
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Credential sending requires explicit local user confirmation",
            ));
        }
        if BuiltinAction::find(call.action_id.as_str()).is_err() {
            return self.invoke_extension(actor, call).await;
        }
        if call.workspace_startup.is_some() {
            return Err(invalid());
        }
        let query = call_query(&call);
        let action = self
            .validate_source(actor, &query, ActionKind::Action, browser_file.as_ref())
            .await?;
        let replay_session = call.target.kind.as_str() == "session"
            && self.inner.capture_api.owns_replay(&call.target.id);
        if replay_session
            && matches!(
                action,
                BuiltinAction::ToolHandoff
                    | BuiltinAction::SessionTxCredential
                    | BuiltinAction::SessionTerminalSize
            )
        {
            return Err(HostError::new(
                "UNSUPPORTED_CAPABILITY",
                "This action requires a native session",
            ));
        }
        let device_action = action.is_device_action() && !replay_session;
        call.params = match action {
            BuiltinAction::Client(capability) => {
                ClientEffectAction::from_params(capability, &call.params)?;
                call.params.clone()
            }
            action
                if action.is_capture_api()
                    || (replay_session && action == BuiltinAction::SessionClose) =>
            {
                crate::capture_api::normalize(action, &call)?
            }
            action if action.is_document_action() => crate::documents::normalize(action, &call)?,
            BuiltinAction::SessionAnnotate => normalize::<SessionAnnotateParams>(&call.params)?,
            BuiltinAction::HostShutdown => normalize::<EmptyParams>(&call.params)?,
            BuiltinAction::VirtualSerialPairCreate | BuiltinAction::VirtualSerialPairRelease => {
                if call.lease_id.is_some() || call.expected_revision.is_some() {
                    return Err(invalid());
                }
                if action == BuiltinAction::VirtualSerialPairCreate {
                    normalize::<EmptyParams>(&call.params)?
                } else {
                    normalize::<VirtualSerialPairRelease>(&call.params)?
                }
            }
            BuiltinAction::FileRegister => normalize::<RegisterFileParams>(&call.params)?,
            BuiltinAction::UsbDfuFlash | BuiltinAction::OpenOcdFlash => {
                if call.lease_id.is_some()
                    || call.expected_revision.is_some()
                    || call
                        .execution_mode
                        .is_some_and(|mode| mode != ExecutionMode::Independent)
                {
                    return Err(invalid());
                }
                call.execution_mode = Some(ExecutionMode::Independent);
                if action == BuiltinAction::OpenOcdFlash {
                    normalize::<OpenOcdFlashParams>(&call.params)?
                } else {
                    normalize::<UsbDfuFlashParams>(&call.params)?
                }
            }
            action if action.is_node_mutation() => {
                if call.expected_revision.is_none() {
                    return Err(invalid());
                }
                match action {
                    BuiltinAction::NodePackagesInstall => {
                        normalize::<NodePackageInstallParams>(&call.params)?
                    }
                    BuiltinAction::NodeMarketInstall => {
                        normalize::<NodeMarketInstallParams>(&call.params)?
                    }
                    BuiltinAction::NodePackageConfirmExecutionTrust
                    | BuiltinAction::NodePackageRevokeExecutionTrust
                    | BuiltinAction::NodePackageUninstall => {
                        normalize::<NodePackageIdentityParams>(&call.params)?
                    }
                    BuiltinAction::NodePackageSetEnabled => {
                        normalize::<NodePackageSetEnabledParams>(&call.params)?
                    }
                    BuiltinAction::NodeSourceApproveKey => {
                        normalize::<NodeSourceApproveParams>(&call.params)?
                    }
                    BuiltinAction::NodeSourceRevokeKey => {
                        normalize::<NodeSourceRevokeParams>(&call.params)?
                    }
                    _ => return Err(invalid()),
                }
            }
            BuiltinAction::Authorize => normalize::<AuthorizeParams>(&call.params)?,
            BuiltinAction::AuthorizeDeviceIdentity => {
                normalize::<DeviceIdentityGrantParams>(&call.params)?
            }
            BuiltinAction::Revoke => normalize::<RevokeParams>(&call.params)?,
            BuiltinAction::OperationCancel => normalize::<OperationCancelParams>(&call.params)?,
            action if action.is_device_action() => crate::transmission::normalize(action, &call)?,
            _ => return Err(invalid()),
        };
        if action == BuiltinAction::LeaseAcquire
            && matches!(call.params.get("kind"), Some(JsonValue::String(kind)) if kind == "file_protocol")
            && actor.task().is_none()
        {
            return Err(crate::transmission::file_protocol_task_required());
        }
        if action == BuiltinAction::NodeMarketInstall && call.execution_mode.is_none() {
            call.execution_mode = Some(ExecutionMode::Independent);
        }
        call.reveal_target = action_reveal(action, &call.target);
        let lookup_store = self.inner.store.clone();
        let lookup_actor = actor.clone();
        let lookup_call = call.clone();
        let lookup_files = self.inner.files.clone();
        let rebind_devices =
            (action == BuiltinAction::DeviceRebind).then(|| self.inner.devices.clone());
        let (existing, rebind) = blocking(move || {
            let existing = lookup_store.lookup_call(
                &lookup_actor,
                &lookup_call,
                &canonical_digest(&lookup_call)?,
            )?;
            if let Some(operation) = &existing {
                authorize_transfer_result(&lookup_files, &lookup_actor, operation)?;
            }
            // 接纳前开始监视，覆盖回执发出后到执行前的换口。目录错误仍由新操作结算。
            let rebind = rebind_devices
                .filter(|_| existing.is_none())
                .map(|devices| {
                    let params: RebindParams = decode(&lookup_call.params)?;
                    devices.watch_rebind(&params.device_id)
                })
                .transpose();
            Ok((existing, rebind))
        })
        .await?;
        if let Some(mut existing) = existing {
            operation_inspection::redact_error_details(&mut existing);
            return Ok(existing);
        }
        if action == BuiltinAction::DeviceOpen {
            let params: OpenParams = decode(&call.params)?;
            if let Some(supplied) = params.transport_params {
                let devices = self.inner.devices.clone();
                let target = call.target.clone();
                // 先校验签名 WebSocket 的公开连接参数，再记录任何新受理输入。
                blocking(move || devices.validate_websocket_open_input(&target, supplied)).await?;
            }
        }
        if action == BuiltinAction::NodePackagesInstall {
            // 当前读授权已通过；只有尚未接纳的新请求才复核安装输入和来源。
            self.preflight_node_install(actor, &call_query(&call))
                .await?;
        }
        if action == BuiltinAction::TransferFile && browser_file.is_none() {
            let files = self.inner.files.clone();
            let actor = actor.clone();
            let params: FileTransferParams = decode(&call.params)?;
            blocking(move || {
                let source = files.open_fixed(&params.source_ref, &actor)?;
                if params
                    .offset
                    .get()
                    .checked_add(params.length.get())
                    .is_none_or(|end| end > source.len())
                {
                    return Err(invalid());
                }
                Ok(())
            })
            .await?;
        }
        let client_preparation = if let BuiltinAction::Client(capability) = action {
            let effect = ClientEffectAction::from_params(capability, &call.params)?;
            let clients = self.inner.client_effects.clone();
            let actor = actor.clone();
            let target = call.target.clone();
            let request_id = call.request_id.clone();
            Some(blocking(move || clients.prepare(&actor, &target, request_id, effect)).await?)
        } else {
            None
        };
        let operation_source = self
            .inner
            .capture_api
            .operation_source(action, &call.target, &call.params, actor)
            .await?;
        let capacity = if crate::limits::is_stop(call.action_id.as_str()) {
            &self.inner.stop_capacity
        } else {
            &self.inner.capacity
        };
        let permit = capacity.clone().try_acquire_owned().map_err(|_| busy())?;
        let (send, receive) = oneshot::channel();
        let host = self.clone();
        let actor = actor.clone();
        let admission = device_action
            .then(|| {
                self.inner
                    .sessions
                    .admission(crate::limits::is_stop(call.action_id.as_str()), Some(&call))
            })
            .transpose()?;
        let credential_write = credential.is_some();
        let preparation = match credential {
            Some(CredentialSendSource::LocalConfirmation) => {
                Some(self.inner.sessions.prepare_credential(&call).await?)
            }
            Some(CredentialSendSource::SequenceSlot(payload)) => Some(
                self.inner
                    .sessions
                    .prepare_bound_credential(&call, payload)?,
            ),
            None if device_action => Some(self.inner.sessions.prepare(&call)?),
            None => None,
        };
        {
            let mut jobs = self.inner.jobs.lock().map_err(|_| busy())?;
            if jobs.closing && !crate::limits::is_stop(call.action_id.as_str()) {
                return Err(busy());
            }
            if !jobs.closing {
                jobs.handles.retain(|job| !job.handle.is_finished());
            }
            let operation_id = Arc::new(Mutex::new(None));
            let accepted_slot = operation_id.clone();
            actor.mark_admission_queued();
            let handle = tokio::spawn(async move {
                let mut admission = admission;
                #[cfg(test)]
                {
                    let gate = host.inner.admission_gate.lock().expect("test gate").take();
                    if let Some((entered, release)) = gate {
                        let _ = entered.send(());
                        let _ = release.await;
                    }
                }
                let _permit = permit;
                let store = host.inner.store.clone();
                let accept_actor = actor.clone();
                let accept_call = call.clone();
                let accept_auth = host.inner.auth.clone();
                let accept_files = host.inner.files.clone();
                let accept_host = host.clone();
                let acceptance = blocking(move || {
                    if matches!(
                        action,
                        BuiltinAction::ToolHandoff
                            | BuiltinAction::UsbDfuFlash
                            | BuiltinAction::OpenOcdFlash
                            | BuiltinAction::NodeMarketInstall
                    ) {
                        accept_auth.require_control(&accept_actor)?;
                    }
                    let authority = accept_auth.snapshot(&accept_actor)?;
                    if matches!(
                        action,
                        BuiltinAction::UsbDfuFlash | BuiltinAction::OpenOcdFlash
                    ) {
                        authority.require("auth.manage", &accept_call.target)?;
                        let source_ref = firmware_source(action.action_id(), &accept_call.params)?;
                        accept_files.require_tool_firmware(&source_ref, &accept_actor, false)?;
                    }
                    let stamp = if action == BuiltinAction::SessionAnnotate {
                        for permission in &action.spec().permissions {
                            authority.require(permission, &accept_call.target)?;
                        }
                        authority.capture_session_write_grants(&accept_call.target)
                    } else if device_action && accept_call.target.kind.as_str() == "session" {
                        if matches!(
                            action,
                            BuiltinAction::SessionTakeover | BuiltinAction::ToolHandoff
                        ) {
                            authority.require("auth.manage", &accept_call.target)?;
                            authority.capture_grants()
                        } else {
                            authority.require("device.modify", &accept_call.target)?;
                            authority.capture_session_write_grants(&accept_call.target)
                        }
                    } else {
                        authority.capture_grants()
                    };
                    let digest = canonical_digest(&accept_call)?;
                    let (acceptance, browser_stamp, upload) = if let Some(handoff) = browser_file {
                        handoff.accept(&accept_host, &accept_actor, &accept_call, &digest)?
                    } else {
                        let commit = || {
                            store.accept_with_source(
                                &accept_actor,
                                &accept_call,
                                &digest,
                                operation_source.as_ref(),
                            )
                        };
                        let accepted = if credential_write && let Some(stamp) = &stamp {
                            accept_auth.commit_grant_stamp(stamp, commit)?
                        } else {
                            commit()?
                        };
                        (accepted, None, None)
                    };
                    let stamp = browser_stamp.or(stamp);
                    let operation = match &acceptance {
                        Acceptance::New(operation) | Acceptance::Existing(operation) => operation,
                    };
                    *accepted_slot.lock().map_err(|_| busy())? =
                        Some(operation.operation_id.clone());
                    if let Acceptance::Existing(operation) = &acceptance {
                        authorize_transfer_result(&accept_files, &accept_actor, operation)?;
                        if let Some(stamp) = &stamp {
                            accept_auth.validate_grants(stamp)?;
                        }
                    }
                    Ok((acceptance, stamp, upload))
                })
                .await;
                match acceptance {
                    Err(error) => {
                        let _ = send.send(Err(error));
                    }
                    Ok((Acceptance::Existing(mut operation), _, _)) => {
                        operation_inspection::redact_error_details(&mut operation);
                        let _ = send.send(Ok(operation));
                    }
                    Ok((Acceptance::New(operation), stamp, upload)) => {
                        let mut call = call;
                        call.request_id = operation.request_id.clone();
                        host.observe_mcp_operation(&actor, &operation).await;
                        if let Some(prepared) = client_preparation {
                            let accepted = AcceptedCall {
                                actor,
                                call,
                                operation,
                            };
                            let binding = blocking({
                                let operation = accepted.operation.clone();
                                move || prepared.bind(Some(&operation))
                            })
                            .await;
                            let _ = send.send(Ok(accepted.operation.clone()));
                            host.execute_client_effect(accepted, binding).await;
                            return;
                        }
                        if device_action {
                            if let Err(error) =
                                host.inner
                                    .sessions
                                    .track(&operation, stamp, call.lease_id.clone())
                            {
                                let _ = host
                                    .inner
                                    .sessions
                                    .reject_untracked(&operation, error.clone())
                                    .await;
                                let _ = send.send(Err(error));
                                return;
                            }
                            drop(admission.take());
                            let mut preparation = preparation.expect("device preparation");
                            if let Some(upload) = upload {
                                preparation.set_browser_file(upload);
                            }
                            let _ = send.send(Ok(operation.clone()));
                            let _ = host
                                .inner
                                .sessions
                                .execute(
                                    AcceptedCall {
                                        actor,
                                        call,
                                        operation,
                                    },
                                    preparation,
                                )
                                .await;
                            // Store changes are coalesced by the projection owner;
                            // a settled device job must not wait for another full snapshot.
                            return;
                        }
                        let _ = send.send(Ok(operation.clone()));
                        #[cfg(test)]
                        if action == BuiltinAction::DeviceRebind {
                            let gate = host.inner.rebind_after_accept.clone();
                            tokio::task::spawn_blocking(move || gate.arrive())
                                .await
                                .unwrap();
                        }
                        // Store changes wake the sole projection owner. Starting the
                        // action must not wait for the operation-history display.
                        host.execute_short(
                            action,
                            AcceptedCall {
                                actor,
                                call,
                                operation,
                            },
                            stamp,
                            rebind,
                        )
                        .await;
                    }
                }
            });
            jobs.handles.push(OwnedJob {
                handle,
                operation_id,
            });
        }
        receive.await.map_err(|_| busy())?
    }
    async fn send_client_effect(
        &self,
        dispatch: crate::client_effects::ClientEffectDispatch,
    ) -> HostResult<()> {
        let clients = self.inner.client_effects.clone();
        blocking(move || {
            let sent = (|| {
                dispatch.authorize()?;
                clients.mark_dispatched(&dispatch.request.delivery_id)?;
                dispatch.destination.emit_client_effect(&dispatch)
            })();
            if let Err(error) = &sent {
                // No queue insertion succeeded: the platform cannot have begun.
                clients.reject_undelivered(&dispatch.request.delivery_id, error.clone())?;
            }
            sent
        })
        .await
    }
    async fn execute_client_effect(
        &self,
        accepted: AcceptedCall,
        binding: HostResult<(
            crate::client_effects::ClientEffectDispatch,
            crate::client_effects::ClientEffectWaiter,
        )>,
    ) {
        let result = async {
            let (dispatch, waiter) = binding?;
            let store = self.inner.store.clone();
            let operation_id = accepted.operation.operation_id.clone();
            let prepared = blocking(move || {
                dispatch.authorize()?;
                store.mark_dispatch(&operation_id)?;
                Ok(dispatch)
            })
            .await;
            let dispatch = match prepared {
                Ok(dispatch) => dispatch,
                Err(error) => {
                    let clients = self.inner.client_effects.clone();
                    let delivery_id = waiter.delivery_id.clone();
                    let rejected = error.clone();
                    let _ =
                        blocking(move || clients.reject_undelivered(&delivery_id, rejected)).await;
                    return Err(error);
                }
            };
            self.send_client_effect(dispatch).await?;
            Ok(match waiter.wait().await {
                Ok(ClientEffectOutcome::Succeeded { result }) => Settlement {
                    state: OperationState::Succeeded,
                    result: Some(ActionResult::ClientEffect(result)),
                    error: None,
                },
                Ok(ClientEffectOutcome::Failed { error }) => Settlement {
                    state: OperationState::Failed,
                    result: None,
                    error: Some(error),
                },
                Err(error) => Settlement {
                    state: OperationState::Unknown,
                    result: None,
                    error: Some(error),
                },
            })
        }
        .await;
        let outcome = result.unwrap_or_else(|error| Settlement {
            state: OperationState::Interrupted,
            result: None,
            error: Some(error),
        });
        let store = self.inner.store.clone();
        let operation_id = accepted.operation.operation_id;
        let _ = blocking(move || {
            if let Some(result) = &outcome.result {
                store.record_result_evidence(&operation_id, result)?;
            }
            store.settle(&operation_id, outcome)
        })
        .await;
    }
    async fn execute_short(
        &self,
        action: BuiltinAction,
        accepted: AcceptedCall,
        stamp: Option<GrantStamp>,
        rebind: HostResult<Option<crate::device::DeviceLocation>>,
    ) {
        #[cfg(any(windows, target_os = "linux"))]
        if matches!(
            action,
            BuiltinAction::UsbDfuFlash | BuiltinAction::OpenOcdFlash
        ) {
            let outcome = self
                .inner
                .node_packages
                .fixed_firmware_flash(action, &accepted, stamp)
                .await
                .unwrap_or_else(|error| Settlement {
                    state: OperationState::Interrupted,
                    result: None,
                    error: Some(error),
                });
            let store = self.inner.store.clone();
            let id = accepted.operation.operation_id;
            let _ = blocking(move || store.settle(&id, outcome)).await;
            return;
        }
        if action.is_node_mutation()
            || action.is_capture_api()
            || (action == BuiltinAction::SessionClose
                && self.inner.capture_api.owns_replay(&accepted.call.target.id))
        {
            let outcome = if action.is_node_mutation() {
                self.inner.node_packages.execute(&accepted, stamp).await
            } else {
                self.inner.capture_api.execute(action, &accepted).await
            }
            .unwrap_or_else(|error| Settlement {
                state: OperationState::Interrupted,
                result: None,
                error: Some(error),
            });
            let store = self.inner.store.clone();
            let operation_id = accepted.operation.operation_id;
            let _ = blocking(move || {
                if let Some(result) = &outcome.result {
                    store.record_result_evidence(&operation_id, result)?;
                }
                store.settle(&operation_id, outcome)
            })
            .await;
            return;
        }
        if action == BuiltinAction::OperationCancel {
            let result = self.cancel_operation(&accepted).await;
            let store = self.inner.store.clone();
            let id = accepted.operation.operation_id;
            let _ = blocking(move || {
                store.settle(
                    &id,
                    match result {
                        Ok(operation) => Settlement {
                            state: OperationState::Succeeded,
                            result: Some(ActionResult::CancellationRequested(CancellationResult {
                                operation_id: operation.operation_id,
                                state: operation.state,
                            })),
                            error: None,
                        },
                        Err(error) => Settlement {
                            state: OperationState::Failed,
                            result: None,
                            error: Some(error),
                        },
                    },
                )
            })
            .await;
            return;
        }
        let store = self.inner.store.clone();
        let auth = self.inner.auth.clone();
        let documents = self.inner.documents.clone();
        let files = self.inner.files.clone();
        let devices = self.inner.devices.clone();
        let device_runtime = self.inner.device_runtime.clone();
        let streams = self.inner.streams.clone();
        let operation_id = accepted.operation.operation_id.clone();
        let result = blocking(move || {
            let check = (|| {
                let authorization = auth.snapshot(&accepted.actor)?;
                for permission in &action.spec().permissions {
                    authorization.require(permission, &accepted.call.target)?;
                }
                if store.identity()?.instance_epoch != accepted.call.instance_epoch {
                    return Err(HostError::new("EPOCH_MISMATCH", "Host instance changed"));
                }
                Ok(())
            })();
            if let Err(error) = check {
                return store.settle(
                    &operation_id,
                    Settlement {
                        state: OperationState::Interrupted,
                        result: None,
                        error: Some(error),
                    },
                );
            }
            store.mark_dispatch(&operation_id)?;
            if action.is_document_action() {
                let location = match rebind {
                    Ok(value) => value,
                    Err(error) => {
                        return store.settle(
                            &operation_id,
                            Settlement {
                                state: OperationState::Failed,
                                result: None,
                                error: Some(error),
                            },
                        );
                    }
                };
                let outcome = documents.execute(
                    &files,
                    &accepted.actor,
                    &accepted.call,
                    action,
                    location,
                    &operation_id,
                );
                // 命令库将结果证据和数据写入同一事务；其余文档沿用独立回执。
                if !matches!(
                    action,
                    BuiltinAction::CommandLibraryChange
                        | BuiltinAction::CommandLibraryImport
                        | BuiltinAction::WorkspaceConfigurationImport
                ) && let Some(result) = &outcome.result
                {
                    store.record_result_evidence(&operation_id, result)?;
                }
                return store.settle(&operation_id, outcome);
            }
            let result = (|| match action {
                BuiltinAction::SessionAnnotate => {
                    let params: SessionAnnotateParams = decode(&accepted.call.params)?;
                    let event_seq = params.event_seq;
                    let target = &accepted.call.target;
                    auth.commit_authorized(
                        &accepted.actor,
                        &action.spec().permissions,
                        target,
                        || {
                            if let Some(stamp) = &stamp {
                                auth.validate_grants(stamp)?;
                            }
                            streams.annotate_session(target, accepted.actor.id(), params)
                        },
                    )?;
                    Ok(ActionResult::SessionAnnotated(SessionAnnotationReceipt {
                        event_seq,
                    }))
                }
                BuiltinAction::VirtualSerialPairCreate
                | BuiltinAction::VirtualSerialPairRelease => {
                    let runtime = device_runtime.ok_or_else(|| {
                        HostError::new(
                            "UNSUPPORTED_CAPABILITY",
                            "Virtual serial pairs are unavailable",
                        )
                    })?;
                    let pair = if action == BuiltinAction::VirtualSerialPairCreate {
                        runtime.create_pty_pair()?
                    } else {
                        let params: VirtualSerialPairRelease = decode(&accepted.call.params)?;
                        runtime.release_pty_pair(&params.pair_id)?
                    };
                    let result = ActionResult::VirtualSerialPair(pair);
                    store.record_result_evidence(&operation_id, &result)?;
                    Ok(result)
                }
                BuiltinAction::FileRegister => {
                    let reference =
                        files.register(decode(&accepted.call.params)?, &accepted.actor)?;
                    let result =
                        ActionResult::FileMetadata(files.metadata(&reference, &accepted.actor)?);
                    store.record_result_evidence(&operation_id, &result)?;
                    Ok(result)
                }
                BuiltinAction::HostShutdown => {
                    Ok(ActionResult::ShutdownRequested(ShutdownRequested {
                        instance_epoch: accepted.call.instance_epoch,
                    }))
                }
                BuiltinAction::Authorize => auth
                    .authorize(&accepted.actor, decode(&accepted.call.params)?)
                    .map(|grant_revision| {
                        ActionResult::AuthorizationChanged(AuthorizationResult { grant_revision })
                    }),
                BuiltinAction::AuthorizeDeviceIdentity => devices
                    .authorize_device_identity(&accepted.actor, decode(&accepted.call.params)?)
                    .map(ActionResult::DeviceIdentityGranted),
                BuiltinAction::Revoke => auth
                    .revoke(&accepted.actor, decode(&accepted.call.params)?)
                    .map(|grant_revision| {
                        ActionResult::AuthorizationChanged(AuthorizationResult { grant_revision })
                    }),
                BuiltinAction::OperationCancel => store
                    .request_cancel(&accepted.actor, &accepted.call.target.id)
                    .map(|operation| {
                        ActionResult::CancellationRequested(CancellationResult {
                            operation_id: operation.operation_id,
                            state: operation.state,
                        })
                    }),
                _ => Err(invalid()),
            })();
            match result {
                Ok(result) => store.settle(
                    &operation_id,
                    Settlement {
                        state: OperationState::Succeeded,
                        result: Some(result),
                        error: None,
                    },
                ),
                Err(error) => store.settle(
                    &operation_id,
                    Settlement {
                        state: OperationState::Failed,
                        result: None,
                        error: Some(error),
                    },
                ),
            }
        })
        .await;
        let stop = action == BuiltinAction::HostShutdown
            && matches!(&result, Ok(operation) if operation.state == OperationState::Succeeded
                && matches!(operation.result, Some(ActionResult::ShutdownRequested(_))));
        if stop {
            if let Ok(mut jobs) = self.inner.jobs.lock() {
                jobs.closing = true;
            }
            self.inner.stop_requested.send_replace(true);
        }
    }
    async fn authorize_cancellation(
        &self,
        actor: &AuthenticatedActor,
        target: &Target,
        params: OperationCancelParams,
    ) -> HostResult<()> {
        target.validate()?;
        if target.kind.as_str() != "operation"
            || target.session_id.is_some()
            || target.session_epoch.is_some()
        {
            return Err(invalid());
        }
        if params.reason != CancelReason::User && !actor.is_user_control() {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Cancellation reason requires user control",
            ));
        }
        let store = self.inner.store.clone();
        let auth = self.inner.auth.clone();
        let actor = actor.clone();
        let target = target.clone();
        blocking(move || {
            let authorization = auth.snapshot(&actor)?;
            if !actor.is_user_control() && !authorization.is_lan_peer() {
                authorization.require("metadata.read", &target)?;
            }
            // TransmissionService::cancel and Store::request_cancel check ownership again
            // before signalling or changing state.
            let operation = store.get(&actor, &target.id)?;
            if matches!(
                operation.action_id.as_str(),
                "session.toolHandoff" | "usb.dfuFlash" | "debug.openOcdFlash"
            ) {
                auth.require_control(&actor)
            } else if authorization.is_lan_peer() && operation.target.kind.as_str() == "session" {
                // LAN 共享限定到原会话，操作编号本身不是共享资源。
                authorization.require("metadata.read", &operation.target)?;
                authorization.require("device.modify", &operation.target)
            } else if actor.is_user_control() || authorization.is_lan_peer() {
                authorization.require("metadata.read", &target)
            } else {
                Ok(())
            }
        })
        .await
    }
    async fn cancel_operation(&self, accepted: &AcceptedCall) -> HostResult<Operation> {
        // Recheck current rights, reason, owner and Host epoch at actual dispatch.
        self.validate(
            &accepted.actor,
            &call_query(&accepted.call),
            ActionKind::Action,
        )
        .await?;
        let store = self.inner.store.clone();
        let id = accepted.operation.operation_id.clone();
        blocking(move || store.mark_dispatch(&id)).await?;
        self.inner
            .sessions
            .cancel(&accepted.actor, &accepted.call.target.id)
            .await
    }
    async fn publish_operations(&self) -> HostResult<()> {
        let mut published = self.inner.operation_projection.lock().await;
        let store = self.inner.store.clone();
        let state = blocking(move || store.operation_metadata()).await?;
        if published.as_ref() == Some(&state) {
            return Ok(());
        }
        self.inner.projections.commit_operations(state.clone())?;
        *published = Some(state);
        Ok(())
    }
    fn start_operation_projection(&self) -> HostResult<()> {
        let mut task = self
            .inner
            .operation_projection_task
            .lock()
            .map_err(|_| busy())?;
        let mut changes = self.inner.store.subscribe_operation_changes();
        let owner = Arc::downgrade(&self.inner);
        *task = Some(tokio::spawn(async move {
            while changes.changed().await.is_ok() {
                let Some(inner) = owner.upgrade() else {
                    break;
                };
                let host = Host { inner };
                let _ = host.publish_operations().await;
            }
        }));
        Ok(())
    }
    async fn stop_operation_projection(&self) -> HostResult<()> {
        let task = self
            .inner
            .operation_projection_task
            .lock()
            .map_err(|_| busy())?
            .take();
        if let Some(task) = task {
            task.abort();
            let _ = task.await;
        }
        Ok(())
    }
    pub async fn shutdown(&self) -> HostResult<()> {
        self.finish_shutdown().await
    }
}
impl RequestHandler for Host {
    fn stop_requested(&self) -> std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>> {
        let mut stopped = self.inner.stop_requested.subscribe();
        Box::pin(async move {
            while !*stopped.borrow_and_update() {
                if stopped.changed().await.is_err() {
                    break;
                }
            }
        })
    }
    fn shutdown(
        &self,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = HostResult<()>> + Send>> {
        let host = self.clone();
        Box::pin(async move { Host::shutdown(&host).await })
    }
    fn handle(&self, context: ConnectionContext, request: RpcRequest) -> HandlerFuture {
        let host = self.clone();
        Box::pin(async move {
            let required = request.required_channel()?;
            if (context.channel == IpcChannel::Control && required == RequestChannel::Raw)
                || (context.channel == IpcChannel::Raw && required == RequestChannel::Control)
            {
                return Err(HostError::new(
                    "PERMISSION_DENIED",
                    "Request requires a different physical connection",
                ));
            }
            let generic = matches!(request, RpcRequest::Query(_));
            let observe = !matches!(request, RpcRequest::CatalogList(_));
            let actor = context.actor.clone();
            let mut raw_output_lease = None;
            let mut control_guard = None;
            let result = match request {
                RpcRequest::BrowserFileHandoff(params) => {
                    host.browser_file_handoff(context, params).await?
                }
                RpcRequest::BrowserTakeover(params) => {
                    host.browser_takeover(context, params).await?
                }
                RpcRequest::SerialBridge(params) => {
                    RpcResult::SerialBridge(host.manage_serial_bridge(&actor, params).await?)
                }
                RpcRequest::ClientRegister(params) => {
                    if !actor.is_user_control() {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Client receiver management requires user control",
                        ));
                    }
                    let clients = host.inner.client_effects.clone();
                    blocking(move || {
                        clients
                            .register(&context, params)
                            .map(RpcResult::ClientRegistration)
                    })
                    .await?
                }
                RpcRequest::ClientUnregister(params) => {
                    if !actor.is_user_control() {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Client receiver management requires user control",
                        ));
                    }
                    let clients = host.inner.client_effects.clone();
                    blocking(move || clients.unregister(&context, params).map(RpcResult::Closed))
                        .await?
                }
                RpcRequest::ClientReceipt(params) => {
                    if !actor.is_user_control() {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Client receiver management requires user control",
                        ));
                    }
                    let acknowledged = match params {
                        ClientReceiptSubmission::UpdatePreparation(preparation) => {
                            host.prepare_client_update(context, preparation).await?
                        }
                        receipt => {
                            let clients = host.inner.client_effects.clone();
                            blocking(move || clients.receipt(&context, receipt)).await?
                        }
                    };
                    RpcResult::ClientEffectAcknowledged(acknowledged)
                }
                RpcRequest::DebugScript(params) => {
                    let (response, guard) = host.control_script_debugger(&actor, params).await?;
                    control_guard = guard;
                    RpcResult::ScriptDebug(response)
                }
                RpcRequest::RunConfirmedScript(params) => {
                    RpcResult::Operation(Box::new(OperationResult {
                        operation: host.invoke_confirmed_script(&actor, params).await?,
                    }))
                }
                RpcRequest::SendConfirmedCredential(params) => {
                    RpcResult::Operation(Box::new(OperationResult {
                        operation: host.send_confirmed_credential(&actor, params).await?,
                    }))
                }
                RpcRequest::SaveLocalCredential(params) => {
                    if !actor.is_user_control() || context.browser_stopped.is_some() {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Credential saving requires local user control",
                        ));
                    }
                    #[cfg(any(windows, target_os = "linux", target_os = "macos"))]
                    {
                        let store = host.inner.store.clone();
                        let credential =
                            blocking(move || crate::credential_store::save_local(&store, params))
                                .await?;
                        RpcResult::CredentialSaved(LocalCredentialSaved { credential })
                    }
                    #[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
                    {
                        drop(params);
                        return Err(HostError::new(
                            "UNSUPPORTED_CAPABILITY",
                            "The system credential provider is unavailable on this Host",
                        ));
                    }
                }
                RpcRequest::RunConfirmedCredentialSequence(params) => {
                    RpcResult::Operation(Box::new(OperationResult {
                        operation: host
                            .invoke_confirmed_credential_sequence(&actor, params)
                            .await?,
                    }))
                }
                RpcRequest::Invoke(call) | RpcRequest::OperationCancel(call) => {
                    if context.browser_stopped.is_some()
                        && call.action_id.as_str() == BuiltinAction::SessionTerminalSize.action_id()
                    {
                        return Err(HostError::new(
                            "PERMISSION_DENIED",
                            "Terminal size requires a local interactive client",
                        ));
                    }
                    RpcResult::Operation(Box::new(OperationResult {
                        operation: host.invoke(&actor, call).await?,
                    }))
                }
                RpcRequest::InvokeChild(call) => RpcResult::Operation(Box::new(OperationResult {
                    operation: host.invoke_child(&actor, call).await?,
                })),
                RpcRequest::Query(q)
                | RpcRequest::CatalogList(q)
                | RpcRequest::OperationGet(q)
                | RpcRequest::StateSnapshot(q)
                | RpcRequest::StateSubscribe(q)
                | RpcRequest::SubscriptionClose(q)
                | RpcRequest::ObjectRead(q)
                | RpcRequest::StreamRead(q)
                | RpcRequest::StreamSubscribe(q)
                | RpcRequest::StreamCredit(q) => {
                    let output = host
                        .query_connected(&actor, q, Some(context), observe)
                        .await?;
                    raw_output_lease = output.raw_output_lease;
                    let result = output.result;
                    if generic {
                        RpcResult::Query(result)
                    } else {
                        match result {
                            QueryResult::Catalog(value) => RpcResult::Catalog(value),
                            QueryResult::Operation(value) => RpcResult::Operation(value),
                            QueryResult::Snapshot(value) => RpcResult::Snapshot(value),
                            QueryResult::Subscription(value) => RpcResult::Subscription(value),
                            QueryResult::Closed(value) => RpcResult::Closed(value),
                            QueryResult::StreamRead(value) => RpcResult::StreamRead(value),
                            QueryResult::StreamSubscribe(value) => {
                                RpcResult::Subscription(SubscriptionResult {
                                    subscription_id: value.subscription_id,
                                })
                            }
                            QueryResult::StreamCredit(value) => RpcResult::StreamCredit(value),
                            other => RpcResult::Query(other),
                        }
                    }
                }
                _ => {
                    return Err(HostError::new(
                        "UNSUPPORTED_CAPABILITY",
                        "Action handler is not registered",
                    ));
                }
            };
            Ok(HandlerReply {
                wire_reply: RpcReply::Success {
                    ok: True,
                    result: Box::new(result),
                },
                raw_output_lease,
                control_guard,
            })
        })
    }
    fn disconnected(&self, context: &ConnectionContext) {
        self.inner
            .capture_api
            .release_search_connection(&context.connection_id);
        let _ = self
            .inner
            .client_effects
            .disconnected(&context.connection_id);
        if let Ok(mut pumps) = self.inner.subscriptions.lock() {
            pumps.retain(|_, pump| {
                pump.connection_id != context.connection_id
                    || (context.channel == IpcChannel::Raw && pump.channel != IpcChannel::Raw)
            });
        }
    }
}
fn filter_lan_devices(
    auth: &AuthService,
    actor: &AuthenticatedActor,
    service: &DeviceService,
    host_id: Id,
    mut listed: DeviceList,
) -> HostResult<DeviceList> {
    let authorization = auth.snapshot(actor)?;
    if !authorization.is_lan_peer() {
        return Ok(listed);
    }
    let mut visible_sessions = std::collections::HashSet::new();
    for session in service.sessions()? {
        let snapshot = session.snapshot()?;
        if authorization
            .require(
                "metadata.read",
                &Target {
                    host_id: host_id.clone(),
                    kind: ResourceKind::try_from("session")?,
                    id: snapshot.session_id.clone(),
                    session_id: Some(snapshot.session_id),
                    session_epoch: Some(snapshot.session_epoch),
                },
            )
            .is_ok()
        {
            visible_sessions.insert(snapshot.device_id);
        }
    }
    let device_kind = ResourceKind::try_from("device")?;
    listed.devices.retain_mut(|device| {
        let explicitly_shared = authorization
            .require(
                "metadata.read",
                &Target {
                    host_id: device.host_id.clone(),
                    kind: device_kind.clone(),
                    id: device.device_id.clone(),
                    session_id: None,
                    session_epoch: None,
                },
            )
            .is_ok();
        if explicitly_shared {
            return true;
        }
        if !visible_sessions.contains(&device.device_id) {
            return false;
        }
        device.description = None;
        device.manufacturer = None;
        device.driver = None;
        device.fingerprint = DeviceFingerprint {
            transport: device.fingerprint.transport,
            evidence: IdentityEvidence::Unreliable,
            vid: None,
            pid: None,
            serial_number: None,
            topology_path: None,
        };
        true
    });
    Ok(listed)
}

fn require_reference_target(target: &Target, reference: &ObjectRef) -> HostResult<()> {
    if target.host_id != reference.host_id
        || target.kind != reference.kind
        || target.id != reference.id
        || target.session_id.is_some()
        || target.session_epoch.is_some()
    {
        return Err(invalid());
    }
    Ok(())
}
fn firmware_source(action: &str, params: &JsonObject) -> HostResult<ObjectRef> {
    match action {
        "debug.openOcdFlash" => Ok(decode::<OpenOcdFlashParams>(params)?.source_ref),
        _ => Ok(decode::<UsbDfuFlashParams>(params)?.source_ref),
    }
}

fn authorize_transfer_result(
    files: &crate::files::FileService,
    actor: &AuthenticatedActor,
    operation: &Operation,
) -> HostResult<()> {
    if let Some(ActionResult::FileTransfer(result)) = &operation.result {
        files.authorize_receipts(&result.receipts_ref, actor)?;
    }
    let firmware_source = match &operation.result {
        Some(ActionResult::UsbDfuFlash(result)) => Some(&result.source_ref),
        Some(ActionResult::OpenOcdFlash(result)) => Some(&result.source_ref),
        _ => None,
    };
    if let Some(source) = firmware_source {
        files.require_tool_firmware(source, actor, true)?;
    }
    if let Some(ActionResult::ToolHandoff(result)) = &operation.result {
        for source in result
            .recipe
            .iter()
            .map(|recipe| &recipe.source_ref)
            .chain(result.esptool.iter().map(|flash| &flash.source_ref))
        {
            files.require_tool_firmware(source, actor, true)?;
        }
    }
    Ok(())
}
fn call_query(call: &Call) -> Query {
    Query {
        protocol_version: call.protocol_version,
        host_id: call.host_id.clone(),
        instance_epoch: call.instance_epoch,
        actor_id: call.actor_id.clone(),
        request_id: call.request_id.clone(),
        action_id: call.action_id.clone(),
        target: call.target.clone(),
        params: call.params.clone(),
        reveal_target: call.reveal_target.clone(),
    }
}
fn action_reveal(action: BuiltinAction, target: &Target) -> RevealTarget {
    let mut reveal = action.spec().reveal_target.clone();
    if target.kind.as_str() == "workspace" {
        reveal.workspace_id = Some(target.id.clone());
    }
    reveal.session_id = target.session_id.clone();
    reveal
}
fn decode<T: DeserializeOwned>(params: &JsonObject) -> HostResult<T> {
    serde_json::from_value(serde_json::to_value(params).map_err(|_| invalid())?)
        .map_err(|_| invalid())
}
fn normalize<T: DeserializeOwned + Serialize>(params: &JsonObject) -> HostResult<JsonObject> {
    object(serde_json::to_value(decode::<T>(params)?).map_err(|_| invalid())?)
}
fn object(value: serde_json::Value) -> HostResult<JsonObject> {
    serde_json::from_value(value).map_err(|_| invalid())
}
fn id(value: &str) -> Id {
    Id::try_from(value).expect("static Id")
}
fn new_id() -> Id {
    id(&uuid::Uuid::new_v4().to_string())
}
fn invalid() -> HostError {
    HostError::new(
        "INVALID_ARGUMENT",
        "Action parameters or target are invalid",
    )
}
fn busy() -> HostError {
    HostError::new("HOST_BUSY", "Host request capacity is exhausted")
}
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> HostResult<T> + Send + 'static,
) -> HostResult<T> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| HostError::new("STORAGE_UNAVAILABLE", "Host worker is unavailable"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc::{HostServer, InstanceGuard};
    use std::sync::atomic::{AtomicBool, Ordering};

    #[derive(Default)]
    struct BundledSlavePeer {
        serving: AtomicBool,
        read_fails: AtomicBool,
        incoming: Mutex<VecDeque<Vec<u8>>>,
        replies: Mutex<Vec<Vec<u8>>>,
        reply_written: tokio::sync::Notify,
        lines: Mutex<Vec<(ControlLine, bool, std::time::Instant)>>,
        retry_response: Mutex<Option<(Vec<u8>, Vec<u8>)>>,
    }

    impl BundledSlavePeer {
        fn opener(self: &Arc<Self>) -> TransportOpener {
            let peer = self.clone();
            let open = DeviceService::virtual_opener();
            Arc::new(move |id, config| {
                Ok(Box::new(BundledPeerTransport {
                    inner: open(id, config)?,
                    peer: peer.clone(),
                }))
            })
        }
    }

    struct BundledPeerTransport {
        inner: Box<dyn Transport>,
        peer: Arc<BundledSlavePeer>,
    }

    impl Transport for BundledPeerTransport {
        fn capabilities(&self) -> TransportCapabilities {
            self.inner.capabilities()
        }
        fn read(&mut self, limit: usize, wait: std::time::Duration) -> BackendResult<ReadBlock> {
            if self.peer.read_fails.load(Ordering::Acquire) {
                return Err(
                    HostError::new("BACKEND_DISCONNECTED", "Test peer disconnected").into(),
                );
            }
            let echo = self.inner.read(limit, wait)?;
            if !self.peer.serving.load(Ordering::Acquire) {
                return Ok(echo);
            }
            let mut queue = self.peer.incoming.lock().unwrap();
            let mut bytes = queue.pop_front().unwrap_or_default();
            if bytes.len() > limit {
                queue.push_front(bytes.split_off(limit));
            }
            Ok(ReadBlock {
                bytes: Arc::from(bytes),
                message: None,
            })
        }
        fn begin_write(
            &mut self,
            bytes: WritePayload,
            wait: std::time::Duration,
            cancelled: Arc<AtomicBool>,
            closing: Arc<AtomicBool>,
        ) -> BackendResult<Box<dyn PendingWrite>> {
            if self.peer.serving.load(Ordering::Acquire) {
                self.peer.replies.lock().unwrap().push(bytes.to_vec());
                self.peer.reply_written.notify_one();
                if let Some((request, response)) = self.peer.retry_response.lock().unwrap().as_ref()
                    && &*bytes == request.as_slice()
                {
                    self.peer
                        .incoming
                        .lock()
                        .unwrap()
                        .push_back(response.clone());
                }
            }
            self.inner.begin_write(bytes, wait, cancelled, closing)
        }
        fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
            self.inner.configure(config)
        }
        fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
            let result = self.inner.control(command)?;
            if let ControlResult::Line { line, value } = &result {
                self.peer
                    .lines
                    .lock()
                    .unwrap()
                    .push((*line, *value, std::time::Instant::now()));
            }
            Ok(result)
        }
        fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
            self.inner.begin_drain(request)
        }
        fn close(&mut self) -> BackendResult<()> {
            self.inner.close()
        }
    }

    #[tokio::test]
    async fn actor_fifo_rotates_without_interleaving_requests() {
        use crate::test_support as support;

        let h = support::Harness::new().await;
        let target = h.open("fair").await;
        let actor_b = h.new_actor("actor-b");
        let gate = Arc::new(support::Gate::default());
        h.probe.steps.lock().unwrap().push_back(support::WriteStep {
            accepted: 5,
            unknown: false,
            gate: Some(gate.clone()),
            advance_ms: 0,
        });
        let first = h
            .invoke(h.call(
                &target,
                "session.tx",
                serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
            ))
            .await;
        gate.entered().await;
        let a2 = h
            .invoke(h.call(
                &target,
                "session.tx",
                serde_json::json!({"bytesBase64":"Ag==","writeWaitMs":"100"}),
            ))
            .await;
        // Durable admission can return before the executor puts the write in the scheduler queue.
        support::until(|| h.host.inner.sessions.is_queued(&target, &a2.operation_id)).await;
        let a3 = h
            .invoke(h.call(
                &target,
                "session.tx",
                serde_json::json!({"bytesBase64":"Aw==","writeWaitMs":"100"}),
            ))
            .await;
        support::until(|| h.host.inner.sessions.is_queued(&target, &a3.operation_id)).await;
        let b = h
            .host
            .invoke(
                &actor_b,
                h.call_as(
                    &actor_b,
                    &target,
                    "session.tx",
                    serde_json::json!({"bytesBase64":"CQ==","writeWaitMs":"100"}),
                ),
            )
            .await
            .unwrap();
        support::until(|| h.host.inner.sessions.is_queued(&target, &b.operation_id)).await;
        assert_eq!(h.write_count(), 1);
        gate.release();

        for operation in [&first, &a2, &a3] {
            assert_eq!(
                h.wait(&operation.operation_id).await.state,
                OperationState::Succeeded
            );
        }
        assert_eq!(
            h.wait_as(&actor_b, &b.operation_id).await.state,
            OperationState::Succeeded
        );
        let writes = h
            .probe
            .writes
            .lock()
            .unwrap()
            .iter()
            .map(|(_, bytes, _)| bytes.clone())
            .collect::<Vec<_>>();
        assert_eq!(writes, [vec![1, 2, 3, 4, 5], vec![9], vec![2], vec![3]]);
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn paced_paste_cancellation_hands_off_to_queued_actors_in_turn() {
        use crate::test_support as support;

        let h = support::Harness::new().await;
        let target = h.open("paste-handoff").await;
        let peer = h.new_actor("peer");
        let mut call = h.call(
            &target,
            "transfer.paste",
            serde_json::json!({
                "bytesBase64":"AQIDBAU=", "chunkBytes":"2", "bytesPerSecond":"4",
                "interChunkMs":"700", "writeWaitMs":"1000"
            }),
        );
        call.execution_mode = Some(ExecutionMode::Independent);
        let paste = h.invoke(call).await;
        h.wait_for_operation(&h.actor, &paste.operation_id, |op| {
            matches!(&op.result, Some(ActionResult::FileTransfer(r))
                if r.accepted.get() == 2 && r.unknown.get() == 0)
        })
        .await;

        // Keep the pacing clock frozen until both actors have drained their queues.
        let mut pending = Vec::new();
        for (actor, bytes) in [
            (&h.actor, "EQ=="),
            (&h.actor, "Eg=="),
            (&peer, "IQ=="),
            (&peer, "Ig=="),
        ] {
            let tx = h.call_as(
                actor,
                &target,
                "session.tx",
                serde_json::json!({"bytesBase64":bytes,"writeWaitMs":"1000"}),
            );
            let op = h.host.invoke(actor, tx).await.unwrap();
            support::until(|| h.host.inner.sessions.is_queued(&target, &op.operation_id)).await;
            pending.push((actor, op.operation_id));
        }
        assert_eq!(h.write_count(), 1);
        assert_eq!(h.cancel(&paste).await.state, OperationState::Succeeded);
        let done = h.wait(&paste.operation_id).await;
        assert_eq!(done.state, OperationState::Cancelled);
        let Some(ActionResult::FileTransfer(result)) = done.result else {
            panic!("missing cancelled paste receipt");
        };
        assert_eq!(
            (
                result.requested.get(),
                result.accepted.get(),
                result.unknown.get()
            ),
            (5, 2, 0)
        );
        for (actor, id) in pending {
            assert_eq!(h.wait_as(actor, &id).await.state, OperationState::Succeeded);
        }
        let writes = h
            .probe
            .writes
            .lock()
            .unwrap()
            .iter()
            .map(|(_, bytes, _)| bytes.clone())
            .collect::<Vec<_>>();
        assert_eq!(
            writes,
            [vec![1, 2], vec![0x21], vec![0x11], vec![0x22], vec![0x12]]
        );
        assert_eq!(h.clock.mono_ns(), 0);
        h.host.shutdown().await.unwrap();
    }

    async fn wait_for_product_registration(
        host: &Host,
    ) -> Result<Vec<NodePackageRuntimeStatus>, tokio::time::error::Elapsed> {
        let catalog = &host.inner.registry.runtime;
        let mut updates = catalog.subscribe();
        tokio::time::timeout(std::time::Duration::from_secs(30), async {
            loop {
                let statuses: Vec<_> = crate::node_packages::product_package_ids()
                    .map(|id| {
                        catalog.status(id).unwrap_or_else(|error| {
                            panic!(
                                "Unable to read bundled package status for {}: {error:?}",
                                id.as_str()
                            )
                        })
                    })
                    .collect();
                if statuses
                    .iter()
                    .all(|status| status.phase == NodePackageRuntimePhase::Active)
                    || statuses
                        .iter()
                        .any(|status| status.phase == NodePackageRuntimePhase::Failed)
                {
                    break statuses;
                }
                updates.changed().await.unwrap();
            }
        })
        .await
    }

    #[tokio::test]
    #[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
    async fn native_node_bundled_protocol_registers_on_first_start_and_restart() {
        use crate::node_runtime::{NodeRuntimeLimits, verify_node_runtime};
        use std::path::PathBuf;

        let root = PathBuf::from(std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap());
        let profile = crate::test_support::Profile::isolated("host-bundled-framing-");
        let framing = NodePackageId::try_from("swb.reference.framing").unwrap();
        let fields = NodePackageId::try_from("swb.reference.fields").unwrap();
        let modbus = NodePackageId::try_from("swb.reference.modbus").unwrap();
        let slave = NodePackageId::try_from("swb.reference.modbus.slave").unwrap();
        let chart = NodePackageId::try_from("swb.builtin.chart").unwrap();
        let automation = NodePackageId::try_from("swb.builtin.automation").unwrap();
        let tcp = NodePackageId::try_from("swb.builtin.tcp").unwrap();
        let rfc2217 = NodePackageId::try_from("swb.builtin.rfc2217").unwrap();
        let udp = NodePackageId::try_from("swb.builtin.udp").unwrap();
        let websocket = NodePackageId::try_from("swb.builtin.websocket").unwrap();
        let peer = Arc::new(BundledSlavePeer::default());
        let mut first_revision = None;
        let mut pending_calendar: Option<(Id, tokio::time::Instant, ContextToken)> = None;
        for epoch in [1_u64, 2] {
            let server = HostServer::bind(profile.path()).await.unwrap();
            let store = server.store();
            let runtime = verify_node_runtime(
                &root,
                &NodeRuntimeLimits::default(),
                &AtomicBool::new(false),
            )
            .unwrap();
            let host = Host::initialize(
                store.clone(),
                server.auth(),
                Arc::new(crate::clock::SystemClock::new().unwrap()),
                DeviceSource::Opener(peer.opener()),
                Some(StartupConfigSnapshot {
                    profile_reference: StartupProfileReference::HostProfile,
                    profile_source: StartupConfigSource::Argument,
                    log_level: StartupLogLevel::Info,
                    log_level_source: StartupConfigSource::Default,
                }),
                Some(runtime),
            )
            .await
            .unwrap();
            let catalog = &host.inner.registry.runtime;
            let statuses = wait_for_product_registration(&host).await;
            let registered = catalog.snapshot().map(|(_, handlers)| {
                [
                    (&framing, "swb.reference.framing.scan"),
                    (&fields, "swb.reference.fields.decode"),
                    (&fields, "swb.reference.fields.encode"),
                    (&fields, "swb.reference.fields.frameTemplate"),
                    (&fields, "swb.reference.fields.identifyCrc"),
                    (&fields, "swb.reference.fields.modbus"),
                    (&fields, "swb.reference.fields.modbusServer"),
                    (&fields, "swb.reference.fields.nmea"),
                    (&fields, "swb.reference.fields.at"),
                    (&fields, "swb.reference.fields.compareSessions"),
                    (&modbus, "swb.reference.modbus.transaction"),
                    (&slave, "swb.reference.modbus.slave.serve"),
                    (&chart, "swb.builtin.chart.sample"),
                    (&chart, "swb.builtin.chart.exportSvg"),
                    (&chart, "swb.builtin.chart.exportCsv"),
                    (&chart, "swb.builtin.chart.exportPng"),
                    (&automation, "swb.builtin.automation.repeat"),
                    (&automation, "swb.builtin.automation.sequence"),
                    (&automation, "swb.builtin.automation.rule"),
                    (&automation, "swb.builtin.automation.calendar"),
                    (&automation, "swb.builtin.automation.loopback"),
                    (&automation, "swb.builtin.automation.connect"),
                    (&automation, "swb.builtin.automation.script"),
                ]
                .into_iter()
                .all(|(package, action)| {
                    handlers.iter().any(|handler| {
                        handler.package() == package && handler.spec().action_id.as_str() == action
                    })
                })
            });
            // Active status can be observed before registration releases the owner lock.
            let transports = tokio::time::timeout(std::time::Duration::from_secs(30), async {
                loop {
                    match host.inner.node_packages.registered_transports() {
                        Err(error) if error.code == "HOST_BUSY" && error.retryable => {
                            tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                        }
                        result => break result,
                    }
                }
            })
            .await
            .expect("bundled transport registrations became readable");
            let transports_registered = transports.map(|items| {
                let host_id = store.identity().unwrap().host_id;
                let devices: Vec<_> = items.iter().map(|item| item.descriptor(&host_id)).collect();
                [
                    (&tcp, "swb.builtin.tcp.transport"),
                    (&rfc2217, "swb.builtin.rfc2217.transport"),
                    (&udp, "swb.builtin.udp.transport"),
                    (&websocket, "swb.builtin.websocket.transport"),
                ]
                .into_iter()
                .all(|(package, contribution)| {
                    devices.iter().any(|device| {
                        device.system_name == contribution
                            && device.driver.as_deref() == Some(package.as_str())
                    })
                })
            });
            let execution = if epoch == 1 && registered.as_ref().is_ok_and(|active| *active) {
                Some(
                    tokio::spawn(check_bundled_field_actions(
                        host.clone(),
                        profile.path().to_path_buf(),
                        peer.clone(),
                    ))
                    .await,
                )
            } else {
                None
            };
            if epoch == 2 {
                let (operation_id, check_after, credential) = pending_calendar.as_ref().unwrap();
                let actor = server
                    .auth()
                    .authenticate(&id("bundled-fields-operator"), Some(credential))
                    .unwrap()
                    .actor;
                let before = store.get(&actor, operation_id).unwrap();
                match before.state {
                    OperationState::Cancelled | OperationState::Interrupted => {}
                    OperationState::Failed => {
                        assert_eq!(before.error.as_ref().unwrap().code, "NODE_ACTION_FAILED");
                    }
                    _ => panic!("shutdown did not end the armed calendar task: {before:?}"),
                }
                assert_eq!(before.child_high_watermark, 0.into());
                tokio::time::sleep_until(*check_after).await;
                let after = store.get(&actor, operation_id).unwrap();
                assert_eq!(after.state, before.state);
                assert_eq!(after.revision, before.revision);
                assert_eq!(after.child_high_watermark, 0.into());
                eprintln!(
                    "bundled_calendar_restart terminal_before_due=true no_child_after_original_due=true"
                );
            }
            host.shutdown().await.unwrap();
            let statuses =
                statuses.expect("bundled protocol packages reached a terminal registration phase");
            assert!(
                statuses
                    .iter()
                    .all(|status| status.phase == NodePackageRuntimePhase::Active),
                "{statuses:?}"
            );
            assert!(registered.unwrap());
            assert!(
                transports_registered.unwrap(),
                "bundled TCP, RFC 2217, UDP and WebSocket providers were not registered"
            );
            if let Some(execution) = execution {
                pending_calendar = Some(execution.expect("bundled field actions on the real Host"));
            }
            assert_eq!(store.identity().unwrap().instance_epoch, U64::from(epoch));
            let installed =
                crate::node_packages::NodePackageInstaller::read_snapshot(&store).unwrap();
            assert_eq!(installed.packages.len(), statuses.len());
            let expected_bundles = [
                (
                    &modbus,
                    "modbus",
                    include_str!("../resources/node-packages/modbus.json"),
                ),
                (
                    &slave,
                    "modbus_slave",
                    include_str!("../resources/node-packages/modbus-slave.json"),
                ),
                (
                    &rfc2217,
                    "rfc2217",
                    include_str!("../resources/node-packages/rfc2217.json"),
                ),
                (
                    &udp,
                    "udp",
                    include_str!("../resources/node-packages/udp.json"),
                ),
                (
                    &websocket,
                    "websocket",
                    include_str!("../resources/node-packages/websocket.json"),
                ),
            ];
            for status in statuses {
                let package = installed
                    .packages
                    .iter()
                    .find(|package| package.manifest.id == status.id)
                    .unwrap();
                assert_eq!(
                    status.archive_sha256.as_ref(),
                    Some(&package.archive_sha256)
                );
                assert_eq!(
                    package.verified_source.as_ref().unwrap().source.as_str(),
                    "swb.product",
                    "bundled package {}",
                    status.id.as_str()
                );
                if let Some((_, name, descriptor)) =
                    expected_bundles.iter().find(|(id, _, _)| *id == &status.id)
                {
                    let descriptor: serde_json::Value = serde_json::from_str(descriptor).unwrap();
                    assert_eq!(
                        package.archive_sha256.as_str(),
                        descriptor["archiveSha256"].as_str().unwrap()
                    );
                    assert_eq!(
                        package.manifest.version.as_str(),
                        descriptor["version"].as_str().unwrap()
                    );
                    eprintln!(
                        "bundled_{name} epoch={epoch} archive={} source=swb.product active=true version={}",
                        package.archive_sha256,
                        package.manifest.version.as_str()
                    );
                }
            }
            eprintln!(
                "bundled_catalog epoch={epoch} active={} source=swb.product",
                installed.packages.len()
            );
            let revision = first_revision.get_or_insert(installed.revision);
            assert_eq!(installed.revision, *revision);
            drop(host);
            drop(server);
        }
    }

    #[tokio::test]
    #[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
    async fn native_node_connection_sequence_owns_fresh_session_and_stops_before_tail() {
        use crate::node_runtime::{NodeRuntimeLimits, verify_node_runtime};
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::{path::Path, time::Duration};

        let root = std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap();
        let profile = crate::test_support::Profile::isolated("host-connection-sequence-");
        let server = HostServer::bind(profile.path()).await.unwrap();
        let runtime = verify_node_runtime(
            Path::new(&root),
            &NodeRuntimeLimits::default(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let credential =
            serial_workbench_client::read_user_control_credential(profile.path()).unwrap();
        let auth = server.auth();
        let client = id("connection-sequence-business");
        let actor = auth.authenticate(&client, None).unwrap().actor;
        let operator = auth
            .authenticate_user_control(&id("connection-sequence-operator"), &credential)
            .unwrap();
        let store = server.store();
        let identity = store.identity().unwrap();
        let peer = Arc::new(BundledSlavePeer::default());
        let host = Host::initialize(
            store.clone(),
            auth.clone(),
            Arc::new(crate::clock::SystemClock::new().unwrap()),
            DeviceSource::Opener(peer.opener()),
            Some(StartupConfigSnapshot {
                profile_reference: StartupProfileReference::HostProfile,
                profile_source: StartupConfigSource::Argument,
                log_level: StartupLogLevel::Info,
                log_level_source: StartupConfigSource::Default,
            }),
            Some(runtime),
        )
        .await
        .unwrap();
        // 请求上下文记录目录版本，所有随包处理器均已注册后再接纳首笔操作。
        let statuses = wait_for_product_registration(&host)
            .await
            .expect("bundled packages reached a terminal registration phase");
        assert!(
            statuses
                .iter()
                .all(|status| status.phase == NodePackageRuntimePhase::Active),
            "{statuses:?}"
        );

        let device = Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("device").unwrap(),
            id: id("virtual:echo"),
            session_id: None,
            session_epoch: None,
        };
        let call = |target: &Target, action: &str, params: serde_json::Value| Call {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            request_context: store.issue_context(&actor).unwrap().token,
            action_id: id(action),
            target: target.clone(),
            params: serde_json::from_value(params).unwrap(),
            reveal_target: RevealTarget {
                page_id: id("workbench"),
                panel_id: None,
                session_id: None,
                workspace_id: None,
                result_ref: None,
            },
            expected_revision: None,
            lease_id: None,
            execution_mode: Some(ExecutionMode::Independent),
            workspace_startup: None,
        };
        const OPERATION_TIMEOUT: Duration = Duration::from_secs(15);
        let settle = |operation: Operation| {
            let store = store.clone();
            let actor = actor.clone();
            async move {
                tokio::time::timeout(OPERATION_TIMEOUT, async {
                    loop {
                        let current = store.get(&actor, &operation.operation_id).unwrap();
                        if current.state.is_terminal() {
                            return current;
                        }
                        tokio::time::sleep(Duration::from_millis(10)).await;
                    }
                })
                .await
                .unwrap()
            }
        };
        let read_result = |operation: Operation| {
            assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
            let Some(ActionResult::Reference(output)) = operation.result else {
                panic!("Expected the signed connection sequence result");
            };
            let result = host
                .inner
                .files
                .read(
                    FileReadParams {
                        file_ref: output.result_ref,
                        offset: 0.into(),
                        max_bytes: 8192.into(),
                    },
                    &actor,
                )
                .unwrap();
            assert!(result.at_end);
            serde_json::from_slice::<serde_json::Value>(
                &STANDARD.decode(result.bytes_base64.as_str()).unwrap(),
            )
            .unwrap()
        };
        let send = |ready| {
            serde_json::json!({
                "configuration": SerialConfiguration::default(),
                "definition": {
                    "version": 1,
                    "beforeOpenMs": 10,
                    "steps": [
                        {"kind":"send","bytesBase64":"AQID"},
                        {"kind":"ready","bytesBase64":ready,"timeoutMs":500},
                        {"kind":"send","bytesBase64":"BA=="}
                    ]
                }
            })
        };
        let action = "swb.builtin.automation.connect";
        let grant = |target: &Target| {
            auth.authorize(
                &operator,
                AuthorizeParams {
                    client_id: client.clone(),
                    permissions: ["metadata.read", "device.modify", "content.read"]
                        .into_iter()
                        .map(Into::into)
                        .collect(),
                    targets: vec![target.clone()],
                    expires_at: None,
                },
            )
            .unwrap();
        };
        assert!(
            host.invoke(&actor, call(&device, action, send("AQID")))
                .await
                .is_err()
        );
        grant(&device);
        let good = host
            .invoke(&actor, call(&device, action, send("AQID")))
            .await
            .unwrap();
        let done = read_result(settle(good).await);
        assert_eq!(done["outcome"], "completed", "{done}");
        assert_eq!(done["steps"][3]["source"]["byteStart"], "0");
        assert_eq!(done["steps"][3]["source"]["byteEnd"], "3");
        let session: Target = serde_json::from_value(done["session"].clone()).unwrap();

        let reused = host
            .invoke(&actor, call(&device, action, send("AQID")))
            .await
            .unwrap();
        let rejected = read_result(settle(reused).await);
        assert_eq!(rejected["outcome"], "port_in_use", "{rejected}");
        assert_eq!(rejected["steps"][2]["state"], "skipped");

        let raw = |target: Target| {
            let streams = host.inner.streams.clone();
            let actor = actor.clone();
            async move {
                let prepared = streams
                    .read_prepared(
                        &actor,
                        StreamReadParams {
                            session_id: target.session_id.unwrap(),
                            session_epoch: target.session_epoch.unwrap(),
                            start_event_seq: 1.into(),
                            max_events: 32.into(),
                            max_bytes: 8192.into(),
                        },
                    )
                    .await
                    .unwrap();
                prepared
                    .into_parts()
                    .0
                    .events
                    .into_iter()
                    .filter_map(|event| match event.payload {
                        RawPayload::Tx(receipt) => Some(receipt.bytes_base64.as_str().to_owned()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
            }
        };
        assert!(
            host.invoke(
                &actor,
                call(&session, "session.close", serde_json::json!({}))
            )
            .await
            .is_err()
        );
        grant(&session);
        assert_eq!(raw(session.clone()).await, ["AQID", "BA=="]);

        let close = host
            .invoke(
                &actor,
                call(&session, "session.close", serde_json::json!({})),
            )
            .await
            .unwrap();
        assert_eq!(settle(close).await.state, OperationState::Succeeded);
        let timed = host
            .invoke(&actor, call(&device, action, send("CQ==")))
            .await
            .unwrap();
        let timed = read_result(settle(timed).await);
        assert_eq!(timed["outcome"], "ready_timeout", "{timed}");
        assert_eq!(timed["steps"][4]["state"], "skipped");
        let next: Target = serde_json::from_value(timed["session"].clone()).unwrap();
        assert_eq!(
            next.session_epoch.unwrap(),
            session.session_epoch.unwrap().checked_next().unwrap()
        );
        assert!(
            host.invoke(&actor, call(&next, "session.close", serde_json::json!({})))
                .await
                .is_err()
        );
        grant(&next);
        assert_eq!(raw(next.clone()).await, ["AQID"]);
        let close = host
            .invoke(&actor, call(&next, "session.close", serde_json::json!({})))
            .await
            .unwrap();
        assert_eq!(settle(close).await.state, OperationState::Succeeded);

        let mut delayed = send("AQID");
        delayed["definition"]["beforeOpenMs"] = serde_json::json!(5000);
        let running = host
            .invoke(&actor, call(&device, action, delayed))
            .await
            .unwrap();
        tokio::time::timeout(Duration::from_secs(4), async {
            loop {
                let progress = store.get(&actor, &running.operation_id).unwrap();
                if progress.state == OperationState::Running && progress.progress.is_some() {
                    assert_eq!(progress.child_high_watermark, 0.into());
                    break;
                }
                assert!(!progress.state.is_terminal(), "{progress:?}");
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let cancelled = host
            .invoke(
                &actor,
                call(
                    &Target {
                        host_id: identity.host_id.clone(),
                        kind: ResourceKind::try_from("operation").unwrap(),
                        id: running.operation_id.clone(),
                        session_id: None,
                        session_epoch: None,
                    },
                    "operation.cancel",
                    serde_json::json!({"reason":"user"}),
                ),
            )
            .await
            .unwrap();
        assert_eq!(settle(cancelled).await.state, OperationState::Succeeded);
        let stopped = settle(running).await;
        assert_eq!(stopped.state, OperationState::Cancelled, "{stopped:?}");
        assert_eq!(stopped.child_high_watermark, 0.into());
        let mut long_ready = send("CQ==");
        long_ready["definition"]["steps"][1]["timeoutMs"] = serde_json::json!(5000);
        let after_open = host
            .invoke(&actor, call(&device, action, long_ready))
            .await
            .unwrap();
        let wake_selector = OperationGetParams::ByChild {
            parent_operation_id: after_open.operation_id.clone(),
            child_key: PositiveU64::try_from(U64::from(3)).unwrap(),
        };
        let written = tokio::time::timeout(Duration::from_secs(4), async {
            loop {
                if let Ok(child) = store.get_selected(&actor, &wake_selector)
                    && child.state == OperationState::Succeeded
                {
                    assert_eq!(child.action_id.as_str(), "session.tx");
                    break child;
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let cancel_target = Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("operation").unwrap(),
            id: after_open.operation_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let request = host
            .invoke(
                &actor,
                call(
                    &cancel_target,
                    "operation.cancel",
                    serde_json::json!({"reason":"user"}),
                ),
            )
            .await
            .unwrap();
        assert_eq!(settle(request).await.state, OperationState::Succeeded);
        assert_eq!(settle(after_open).await.state, OperationState::Cancelled);
        let host_target = Target {
            kind: ResourceKind::try_from("host").unwrap(),
            id: identity.host_id.clone(),
            ..device.clone()
        };
        let selector = OperationGetParams::ById {
            operation_id: written.operation_id.clone(),
            request_context: None,
        };
        let (redacted, _) = host
            .inspect_operation(&actor, &host_target, selector.clone(), false)
            .await
            .unwrap();
        assert_eq!(redacted.state, OperationState::Succeeded);
        assert_eq!(redacted.operation_id, written.operation_id);
        assert!(redacted.result.is_none());
        assert!(
            host.inspect_operation(&actor, &host_target, selector.clone(), true)
                .await
                .is_err()
        );
        let stranger = auth
            .authenticate(&id("connection-sequence-stranger"), None)
            .unwrap()
            .actor;
        assert!(
            host.inspect_operation(&stranger, &host_target, selector, false)
                .await
                .is_err()
        );
        grant(&written.target);
        assert_eq!(raw(written.target.clone()).await, ["AQID"]);
        let close = host
            .invoke(
                &actor,
                call(&written.target, "session.close", serde_json::json!({})),
            )
            .await
            .unwrap();
        assert_eq!(settle(close).await.state, OperationState::Succeeded);

        // 切换为独立对端。只在观察到唤醒帧后才交付就绪字节，不能靠本地回显通过。
        peer.serving.store(true, Ordering::Release);
        for disconnect in [false, true] {
            peer.replies.lock().unwrap().clear();
            peer.lines.lock().unwrap().clear();
            let mut reset = send("T0s=");
            reset["definition"]["steps"] = serde_json::json!([
                {"kind":"line","line":"dtr","value":false},
                {"kind":"line","line":"rts","value":false},
                {"kind":"delay","milliseconds":30},
                {"kind":"line","line":"dtr","value":true},
                {"kind":"line","line":"rts","value":true},
                {"kind":"send","bytesBase64":"AQID"},
                {"kind":"ready","bytesBase64":"T0s=","timeoutMs":5000},
                {"kind":"send","bytesBase64":"BA=="}
            ]);
            let running = host
                .invoke(&actor, call(&device, action, reset))
                .await
                .unwrap();
            // 等待包含运行时启动、打开会话与线路复位。对端的就绪期限从发送后另计。
            tokio::time::timeout(OPERATION_TIMEOUT, async {
                while peer.replies.lock().unwrap().is_empty() {
                    let progress = store.get(&actor, &running.operation_id).unwrap();
                    assert!(!progress.state.is_terminal(), "{progress:?}");
                    // 通知只用于唤醒，前一轮的尾帧也可能留下通知。
                    let _ = tokio::time::timeout(
                        Duration::from_millis(250),
                        peer.reply_written.notified(),
                    )
                    .await;
                }
            })
            .await
            .unwrap_or_else(|_| {
                let progress = store.get(&actor, &running.operation_id);
                let lines = peer.lines.lock().unwrap();
                panic!(
                    "Missing wake frame (disconnect={disconnect}): {progress:?}, lines={lines:?}"
                );
            });
            assert_eq!(*peer.replies.lock().unwrap(), [vec![1, 2, 3]]);
            {
                let lines = peer.lines.lock().unwrap();
                use ControlLine::{Dtr, Rts};
                assert_eq!(
                    lines
                        .iter()
                        .map(|&(line, value, _)| (line, value))
                        .collect::<Vec<_>>(),
                    [(Dtr, false), (Rts, false), (Dtr, true), (Rts, true)]
                );
                assert!(lines[2].2.duration_since(lines[1].2) >= Duration::from_millis(29));
            }
            peer.incoming.lock().unwrap().push_back(vec![b'O']);
            tokio::time::timeout(Duration::from_secs(3), async {
                while !peer.incoming.lock().unwrap().is_empty() {
                    tokio::time::sleep(Duration::from_millis(5)).await;
                }
            })
            .await
            .expect("Expected first ready fragment");
            if disconnect {
                peer.read_fails.store(true, Ordering::Release);
            } else {
                peer.incoming.lock().unwrap().push_back(vec![b'K']);
            }
            let report = read_result(settle(running).await);
            let target: Target = serde_json::from_value(report["session"].clone()).unwrap();
            grant(&target);
            let steps = &report["steps"];
            assert_eq!(steps[7]["state"], "succeeded", "{report}");
            if disconnect {
                assert_eq!(report["outcome"], "session_changed", "{report}");
                assert_eq!(steps[9]["state"], "skipped");
                assert_eq!(*peer.replies.lock().unwrap(), [vec![1, 2, 3]]);
                assert_eq!(raw(target).await, ["AQID"]);
            } else {
                assert_eq!(report["outcome"], "completed", "{report}");
                let source = &steps[8]["source"];
                assert_eq!(source["byteStart"], "0");
                assert_eq!(source["byteEnd"], "2");
                let event = |key: &str| source[key].as_str().unwrap().parse::<u64>().unwrap();
                assert!(event("eventEnd") >= event("eventStart") + 2);
                assert_eq!(*peer.replies.lock().unwrap(), [vec![1, 2, 3], vec![4]]);
                assert_eq!(raw(target.clone()).await, ["AQID", "BA=="]);
                let close = host
                    .invoke(
                        &actor,
                        call(&target, "session.close", serde_json::json!({})),
                    )
                    .await
                    .unwrap();
                assert_eq!(settle(close).await.state, OperationState::Succeeded);
            }
        }
        host.shutdown().await.unwrap();
        eprintln!(
            "connection_sequence rx=010203 successful_tail=04 timed_out_tail=none reused_write=none preopen_cancel_children=0 post_wake_cancel_metadata_only=true cancel_tail=none reset=dtr_rts split_ready=OK disconnect_tail=none"
        );
    }

    #[tokio::test]
    #[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
    async fn native_node_bundled_tcp_opens_both_roles_and_sends_exact_bytes() {
        use crate::node_runtime::{NodeRuntimeLimits, verify_node_runtime};
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::{
            net::{Ipv4Addr, SocketAddr},
            path::Path,
            time::Duration,
        };
        use tokio::{
            io::AsyncReadExt,
            net::{TcpListener, TcpStream},
            time::timeout,
        };

        let root = std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap();
        let profile = crate::test_support::Profile::isolated("host-bundled-tcp-");
        let server = HostServer::bind(profile.path()).await.unwrap();
        let runtime = verify_node_runtime(
            Path::new(&root),
            &NodeRuntimeLimits::default(),
            &AtomicBool::new(false),
        )
        .unwrap();
        let host = Host::initialize(
            server.store(),
            server.auth(),
            Arc::new(crate::clock::SystemClock::new().unwrap()),
            DeviceSource::Native,
            Some(StartupConfigSnapshot {
                profile_reference: StartupProfileReference::HostProfile,
                profile_source: StartupConfigSource::Argument,
                log_level: StartupLogLevel::Info,
                log_level_source: StartupConfigSource::Default,
            }),
            Some(runtime),
        )
        .await
        .unwrap();
        let credential =
            serial_workbench_client::read_user_control_credential(profile.path()).unwrap();
        let check = tokio::spawn({
            let host = host.clone();
            async move {
                let statuses = wait_for_product_registration(&host)
                    .await
                    .expect("bundled packages reached a terminal registration phase");
                assert!(
                    statuses.iter().all(|status| status.phase == NodePackageRuntimePhase::Active),
                    "{statuses:?}"
                );

                let devices = host.inner.device_runtime.as_ref().unwrap().refresh().await.unwrap();
                let tcp = devices
                    .devices
                    .iter()
                    .find(|device| device.system_name == "swb.builtin.tcp.transport"
                        && device.driver.as_deref() == Some("swb.builtin.tcp"))
                    .expect("Expected the bundled TCP device in the live directory");
                let auth = &host.inner.auth;
                let store = &host.inner.store;
                let identity = store.identity().unwrap();
                let client = id("bundled-tcp-client");
                let actor = auth.authenticate(&client, None).unwrap().actor;
                let operator = auth.authenticate_user_control(&id("bundled-tcp-operator"), &credential).unwrap();
                let device = Target {
                    host_id: identity.host_id.clone(),
                    kind: ResourceKind::try_from("device").unwrap(),
                    id: tcp.device_id.clone(),
                    session_id: None,
                    session_epoch: None,
                };
                let grant = |target: &Target, permissions: Vec<String>| {
                    auth.authorize(&operator, AuthorizeParams {
                        client_id: client.clone(),
                        permissions,
                        targets: vec![target.clone()],
                        expires_at: None,
                    }).unwrap();
                };
                let call = |target: &Target, action: &str, params: serde_json::Value| Call {
                    protocol_version: ProtocolVersion::V1_0,
                    host_id: identity.host_id.clone(),
                    instance_epoch: identity.instance_epoch,
                    actor_id: actor.id().clone(),
                    request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
                    request_context: store.issue_context(&actor).unwrap().token,
                    action_id: id(action),
                    target: target.clone(),
                    params: serde_json::from_value(params).unwrap(),
                    reveal_target: serde_json::from_value(serde_json::json!({"pageId":"workbench"})).unwrap(),
                    expected_revision: None,
                    lease_id: None,
                    execution_mode: None,
                    workspace_startup: None,
                };
                let wait = Duration::from_secs(5);
                let settled = |operation: Operation| {
                    let actor = actor.clone();
                    async move {
                        timeout(wait, async {
                            loop {
                                let current = store.get(&actor, &operation.operation_id).unwrap();
                                if current.state.is_terminal() {
                                    assert_eq!(current.state, OperationState::Succeeded, "{current:?}");
                                    break current.result.unwrap();
                                }
                                tokio::time::sleep(Duration::from_millis(10)).await;
                            }
                        })
                        .await
                        .unwrap()
                    }
                };

                let echo_device = Target { id: id("virtual:echo"), ..device.clone() };
                grant(&echo_device, vec!["device.modify".into()]);
                let opened = host.invoke(&actor, call(&echo_device, "device.open", serde_json::json!({
                    "configuration": SerialConfiguration::default(),
                }))).await.unwrap();
                let ActionResult::Opened(echo) = settled(opened).await else {
                    panic!("Expected the native Host Virtual Echo session");
                };
                let echo = Target {
                    kind: ResourceKind::try_from("session").unwrap(),
                    id: echo.session_id.clone(),
                    session_id: Some(echo.session_id),
                    session_epoch: Some(echo.session_epoch),
                    ..echo_device
                };
                let loopback_action = "swb.builtin.automation.loopback";
                let snapshot = host.devices().snapshot(&echo).await.unwrap();
                let params = serde_json::json!({
                    "source": "virtual_echo", "seed": 123, "count": 4, "frameBytes": 64,
                    "timeoutMs": 1000, "startEventSeq": "1",
                    "sessionRevision": snapshot.revision,
                    "configurationRevision": snapshot.configuration_revision,
                });
                grant(&echo, vec!["metadata.read".into(), "content.read".into()]);
                let denied = host.invoke(&actor, call(&echo, loopback_action, params.clone())).await.unwrap_err();
                assert_eq!(denied.code, "PERMISSION_DENIED");
                grant(&echo, vec!["metadata.read".into(), "content.read".into(), "device.modify".into()]);
                let mut mislabeled = params.clone();
                mislabeled["source"] = serde_json::json!("serial_loopback");
                mislabeled["wired"] = serde_json::json!(true);
                let denied = host.invoke(&actor, call(&echo, loopback_action, mislabeled)).await.unwrap_err();
                assert_eq!(denied.code, "LOOPBACK_TARGET_UNAVAILABLE");
                let mut stale = params.clone();
                stale["sessionRevision"] = serde_json::json!(snapshot.revision.checked_next().unwrap());
                let denied = host.invoke(&actor, call(&echo, loopback_action, stale)).await.unwrap_err();
                assert_eq!(denied.code, "REVISION_CONFLICT");
                let measured = host.invoke(&actor, call(&echo, loopback_action, params)).await.unwrap();
                let ActionResult::Reference(output) = settled(measured).await else {
                    panic!("Expected the signed loopback measurement result");
                };
                let file = host.inner.files.read(FileReadParams {
                    file_ref: output.result_ref, offset: 0.into(), max_bytes: 8192.into(),
                }, &actor).unwrap();
                assert!(file.at_end);
                let report: serde_json::Value = serde_json::from_slice(&STANDARD.decode(file.bytes_base64.as_str()).unwrap()).unwrap();
                assert_eq!(report["outcome"], "completed", "{report}");
                assert_eq!(report["source"], "virtual_echo");
                assert_eq!(report["sentBytes"], 256);
                assert_eq!(report["comparedBits"], 1536);
                assert_eq!(report["bitErrors"], 0);
                assert_eq!(report["frames"].as_array().unwrap().len(), 4);
                assert!(report["latencyNs"]["mean"].as_f64().unwrap() > 0.0);
                assert!(report["throughputBytesPerSecond"].as_f64().unwrap() > 0.0);
                let closing = host.invoke(&actor, call(&echo, "session.close", serde_json::json!({}))).await.unwrap();
                settled(closing).await;
                eprintln!("bundled_loopback source=virtual_echo frames=4 sent_bytes=256 compared_bits=1536 bit_errors=0 unauthorized_wrong_source_and_stale_rejected=true");

                grant(&device, vec!["device.modify".into()]);
                let mut previous_epoch = None;
                let scoped = crate::test_support::scoped_ipv6_test_endpoint();
                let (bind, tcp_host) = scoped.as_ref().map_or(
                    (SocketAddr::from((Ipv4Addr::LOCALHOST, 0)), "127.0.0.1"),
                    |(address, host)| (*address, host.as_str()),
                );
                for role in ["client", "server"] {
                    let reserved = TcpListener::bind(bind).await.unwrap();
                    let mut endpoint = bind;
                    endpoint.set_port(reserved.local_addr().unwrap().port());
                    let mut listener = Some(reserved);
                    if role == "server" {
                        drop(listener.take());
                    }
                    let opened = host.invoke(&actor, call(&device, "device.open", serde_json::json!({
                        "configuration": SerialConfiguration::default(),
                        "transportParams": {"role":role,"host":tcp_host,"port":endpoint.port()},
                    }))).await.unwrap();
                    let ActionResult::Opened(opened) = settled(opened).await else {
                        panic!("Expected a live TCP session");
                    };
                    assert!(!opened.reused);
                    assert!(previous_epoch.is_none_or(|epoch| opened.session_epoch > epoch));
                    previous_epoch = Some(opened.session_epoch);
                    let session = Target {
                        kind: ResourceKind::try_from("session").unwrap(),
                        id: opened.session_id.clone(),
                        session_id: Some(opened.session_id),
                        session_epoch: Some(opened.session_epoch),
                        ..device.clone()
                    };
                    let mut peer = if let Some(listener) = listener {
                        timeout(wait, listener.accept()).await.unwrap().unwrap().0
                    } else {
                        timeout(wait, TcpStream::connect(endpoint)).await.unwrap().unwrap()
                    };
                    grant(&session, vec!["device.modify".into(), "content.read".into()]);
                    let sample = [0, 0xff, 13, 10, 128];
                    let accepted = host.invoke(&actor, call(&session, "session.tx", serde_json::json!({
                        "bytesBase64":STANDARD.encode(sample),"writeWaitMs":"1000",
                    }))).await.unwrap();
                    let ActionResult::Tx(receipt) = settled(accepted).await else {
                        panic!("Expected an actual TX receipt");
                    };
                    assert_eq!(receipt.outcome, TxOutcome::Accepted);
                    assert_eq!(receipt.session_epoch, opened.session_epoch);
                    let mut received = [0; 5];
                    timeout(wait, peer.read_exact(&mut received)).await.unwrap().unwrap();
                    assert_eq!(received, sample);
                    let closing = host.invoke(&actor, call(&session, "session.close", serde_json::json!({}))).await.unwrap();
                    settled(closing).await;
                    assert_eq!(timeout(wait, peer.read(&mut received)).await.unwrap().unwrap(), 0);
                    eprintln!("bundled_tcp role={role} scoped_ipv6={} epoch={:?} peer_closed=true exact_bytes={}", scoped.is_some(), opened.session_epoch, received.len());
                }
            }
        }).await;
        host.shutdown().await.unwrap();
        check.unwrap();
    }

    async fn check_register_follower(
        host: &Host,
        session: &Target,
        start: U64,
        expected: &Id,
        follower: &AuthenticatedActor,
        request: &[u8],
        response: &[u8],
    ) {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use serde_json::json;

        let identity = host.inner.store.identity().unwrap();
        let (mut raw, _keep_open) =
            crate::ipc::test_context(follower.clone(), id("register-follower-raw"));
        raw.channel = IpcChannel::Raw;
        let query = |action: BuiltinAction, target: Target, params: serde_json::Value| Query {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: follower.id().clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: action.spec().action_id.clone(),
            target,
            params: serde_json::from_value(params).unwrap(),
            reveal_target: action.spec().reveal_target.clone(),
        };
        let lookup = |operation: &Id| {
            query(
                BuiltinAction::OperationGet,
                Target {
                    host_id: identity.host_id.clone(),
                    kind: ResourceKind::try_from("operation").unwrap(),
                    id: operation.clone(),
                    session_id: None,
                    session_epoch: None,
                },
                json!({"operationId":operation}),
            )
        };
        let read = query(
            BuiltinAction::StreamRead,
            session.clone(),
            json!({
                "sessionId":session.id, "sessionEpoch":session.session_epoch,
                "startEventSeq":start, "maxEvents":"32", "maxBytes":"4096"
            }),
        );
        let page = host
            .query_connected(follower, read, Some(raw.clone()), true)
            .await
            .unwrap();
        let QueryResult::StreamRead(page) = page.result else {
            panic!("Expected the follower's session stream");
        };
        let mut writes = page.events.iter().filter_map(|event| match &event.payload {
            RawPayload::Tx(receipt) => Some((event.event_seq, receipt)),
            _ => None,
        });
        let (seq, tx) = writes.next().unwrap();
        assert!(writes.next().is_none());
        assert_eq!(tx.outcome, TxOutcome::Accepted);
        assert_eq!(tx.bytes_base64.as_str(), STANDARD.encode(request));
        assert!(page.events.iter().any(|event| {
            matches!(&event.payload, RawPayload::Rx(rx) if rx.bytes_base64.as_str() == STANDARD.encode(response))
        }));
        let QueryResult::Operation(child) = host
            .query(follower, lookup(&tx.operation_id))
            .await
            .unwrap()
        else {
            panic!("Missing child write");
        };
        assert_eq!(child.operation.target, *session);
        assert_eq!(child.operation.action_id.as_str(), "session.tx");
        assert_eq!(child.operation.state, OperationState::Succeeded);
        let Admission::Child {
            parent_operation_id,
            ..
        } = child.operation.admission
        else {
            panic!("Expected a child of the Modbus transaction");
        };
        assert_eq!(&parent_operation_id, expected);
        let QueryResult::Operation(parent) = host
            .query(follower, lookup(&parent_operation_id))
            .await
            .unwrap()
        else {
            panic!("Missing Modbus transaction");
        };
        assert_ne!(parent.operation.actor_id, *follower.id());
        assert_eq!(parent.operation.target, *session);
        // The UI discovers both operations in the first 128 summaries before reading details.
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let snapshot = host
                    .inner
                    .projections
                    .snapshot(follower, &id("host.operations"))
                    .await
                    .unwrap();
                let list: OperationsSnapshot = decode(&snapshot.state).unwrap();
                if [&tx.operation_id, expected].iter().all(|id| {
                    list.items.iter().take(128).any(|item| {
                        item.operation_id == **id && item.state == OperationState::Succeeded
                    })
                }) {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("follower must discover the completed transaction and write");
        assert_eq!(
            parent.operation.action_id.as_str(),
            "swb.reference.modbus.transaction"
        );
        assert_eq!(parent.operation.state, OperationState::Succeeded);
        let Some(ActionResult::Reference(output)) = parent.operation.result else {
            panic!("Missing follower result reference");
        };
        let reference = output.result_ref;
        let file = query(
            BuiltinAction::FileRead,
            Target {
                host_id: reference.host_id.clone(),
                kind: reference.kind.clone(),
                id: reference.id.clone(),
                session_id: None,
                session_epoch: None,
            },
            json!({"fileRef":reference,"offset":"0","maxBytes":"65536"}),
        );
        let result = host
            .query_connected(follower, file, Some(raw), true)
            .await
            .unwrap();
        let QueryResult::FileRead(read) = result.result else {
            panic!("Expected the follower's Modbus result file");
        };
        assert!(read.at_end);
        let report: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap();
        let attempt = &report["attempts"][0];
        assert_eq!(attempt["outcome"], "matched", "{report:?}");
        assert_eq!(attempt["operationId"], tx.operation_id.as_str());
        assert_eq!(attempt["requestTransactionId"], 17);
        assert_eq!(
            attempt["response"]["bytesBase64"],
            STANDARD.encode(response)
        );
        assert_eq!(attempt["trace"]["tx"]["eventSeq"], json!(seq));
    }

    async fn check_bundled_field_actions(
        host: Host,
        profile: std::path::PathBuf,
        peer: Arc<BundledSlavePeer>,
    ) -> (Id, tokio::time::Instant, ContextToken) {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::time::Duration;

        let store = &host.inner.store;
        let auth = &host.inner.auth;
        let identity = store.identity().unwrap();
        let client_id = id("bundled-fields-operator");
        let authentication = auth.authenticate(&client_id, None).unwrap();
        let credential = authentication.issued_credential.unwrap();
        let actor = authentication.actor;
        let capability = serial_workbench_client::read_user_control_credential(&profile).unwrap();
        let operator = auth
            .authenticate_user_control(&id("bundled-fields-control"), &capability)
            .unwrap();
        let device = Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("device").unwrap(),
            id: id("virtual:echo"),
            session_id: None,
            session_epoch: None,
        };
        let grant = |permission: &str, target: &Target| {
            auth.authorize(
                &operator,
                AuthorizeParams {
                    client_id: client_id.clone(),
                    permissions: vec![permission.into()],
                    targets: vec![target.clone()],
                    expires_at: None,
                },
            )
            .unwrap();
        };
        let call = |target: &Target, action: &str, params: serde_json::Value| Call {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            request_context: store.issue_context(&actor).unwrap().token,
            action_id: id(action),
            target: target.clone(),
            params: serde_json::from_value(params).unwrap(),
            reveal_target: serde_json::from_value(serde_json::json!({"pageId":"workbench"}))
                .unwrap(),
            expected_revision: None,
            lease_id: None,
            execution_mode: None,
            workspace_startup: None,
        };
        let settled_as = |actor: &AuthenticatedActor, accepted: Operation| {
            let actor = actor.clone();
            async move {
                tokio::time::timeout(Duration::from_secs(15), async {
                    loop {
                        let operation = store.get(&actor, &accepted.operation_id).unwrap();
                        if operation.state.is_terminal() {
                            assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
                            break operation.result.unwrap();
                        }
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                })
                .await
                .unwrap()
            }
        };
        let settled = |accepted| settled_as(&actor, accepted);
        grant("device.modify", &device);
        let opened = host
            .invoke(
                &actor,
                call(
                    &device,
                    "device.open",
                    serde_json::json!({"configuration": SerialConfiguration::default()}),
                ),
            )
            .await
            .unwrap();
        let ActionResult::Opened(open) = settled(opened).await else {
            panic!("Expected an open session");
        };
        let session = Target {
            id: open.session_id.clone(),
            kind: ResourceKind::try_from("session").unwrap(),
            session_id: Some(open.session_id),
            session_epoch: Some(open.session_epoch),
            host_id: device.host_id.clone(),
        };
        let definition = r#"{"version":"1","byteLength":1,"fields":[{"id":"reading","kind":"integer","byteOffset":0,"width":1,"order":"big","calibration":{"kind":"table","revision":"probe-2","interpolation":"linear","points":[{"raw":"64","value":"33"},{"raw":"66","value":"34"}]}}]}"#;
        let decode_params = serde_json::json!({"definition":definition,"bytesBase64":"QQ=="});
        let crc_params = serde_json::json!({
            "width":16,
            "samples":[
                {"bytesBase64":"MTIzNDU2Nzg5","checksumBase64":"N0s="},
                {"bytesBase64":"AQMAAAAK","checksumBase64":"xc0="}
            ]
        });
        let modbus_params = serde_json::json!({
            "mode":"decode","transport":"rtu","direction":"request","bytesBase64":"AQMAAAAKxc0="
        });
        let modbus_compare = serde_json::json!({
            "mode":"compare","transport":"tcp",
            "requestBase64":STANDARD.encode([0, 1, 0, 0, 0, 6, 1, 3, 0, 0, 0, 2]),
            "responseBase64":STANDARD.encode([0, 1, 0, 0, 0, 3, 1, 0x83, 2]),
        });
        let server_request = STANDARD.encode([0, 1, 0, 0, 0, 6, 1, 6, 0, 1, 1, 2]);
        let modbus_server = serde_json::json!({
            "transport":"tcp","requestBase64":&server_request,"model":{
                "unitId":1,
                "tables":{"holdingRegisters":[{"start":0,"values":[12,0]}]}
            }
        });
        let nmea = serde_json::json!({
            "text":"$GPVTG,77.52,T,,M,0.004,N,0.008,K,A*06\r\n$GPVTG,77.52,T,,M,0.004,N,0.008,K,A*00"
        });
        let at_response = serde_json::json!({
            "command":"AT+CREG?",
            "text":"AT+CREG?\r\n+CREG: 5\r\n+CREG: 2,5\r\nOK",
        });
        let comparison = serde_json::json!({
            "baseline": [
                {"position":"1","bytesBase64":"QQ==","time":{"clockId":"base","monoNs":"9007199254740993","segment":0}},
                {"position":"2","bytesBase64":"Qg==","time":{"clockId":"base","monoNs":"9007199254741014","segment":0}}
            ],
            "candidate": [
                {"position":"1","bytesBase64":"Qg==","time":{"clockId":"test","monoNs":"9007199254800000","segment":0}},
                {"position":"2","bytesBase64":"Qg==","time":{"clockId":"test","monoNs":"9007199254800015","segment":0}}
            ],
            "alignment": {"kind":"ordinal"},
            "detail": {"rowIndex":0}
        });
        let frame_template_action = "swb.reference.fields.frameTemplate";
        let frame_template = serde_json::json!({
            "version":"1",
            "headerHex":"AA 55",
            "length":{"width":1,"order":"big","coverage":"payload"},
            "sequence":{"width":2,"order":"little","variable":"serial"},
            "payload":{"variable":"data","format":"hex"},
            "checksum":{"algorithm":"xor","order":"big","coverage":"sequence-payload"},
            "tailHex":"0D",
        })
        .to_string();
        let frame_assemble = serde_json::json!({
            "mode":"assemble","template":&frame_template,"values":{"serial":"258","data":"10 20 30"},
        });
        let frame_decode = |bytes: &[u8]| {
            serde_json::json!({
                "mode":"decode","template":&frame_template,"bytesBase64":STANDARD.encode(bytes),
            })
        };
        let frame = [0xaa, 0x55, 3, 2, 1, 0x10, 0x20, 0x30, 3, 0x0d];
        let mut corrupt_frame = frame;
        corrupt_frame[8] ^= 1;
        for (action, params) in [
            ("swb.reference.fields.decode", decode_params.clone()),
            (frame_template_action, frame_assemble.clone()),
            ("swb.reference.fields.identifyCrc", crc_params.clone()),
            ("swb.reference.fields.modbus", modbus_params.clone()),
            ("swb.reference.fields.modbus", modbus_compare.clone()),
            ("swb.reference.fields.modbusServer", modbus_server.clone()),
            ("swb.reference.fields.nmea", nmea.clone()),
            ("swb.reference.fields.at", at_response.clone()),
            ("swb.reference.fields.compareSessions", comparison.clone()),
            (
                "swb.builtin.chart.sample",
                serde_json::json!({"sampleCount":2}),
            ),
            (
                "swb.builtin.chart.exportSvg",
                serde_json::json!({"sampleCount":2}),
            ),
            (
                "swb.builtin.chart.exportCsv",
                serde_json::json!({"sampleCount":2}),
            ),
            (
                "swb.builtin.chart.exportPng",
                serde_json::json!({"sampleCount":2}),
            ),
        ] {
            assert_eq!(
                host.invoke(&actor, call(&session, action, params))
                    .await
                    .unwrap_err()
                    .code,
                "PERMISSION_DENIED"
            );
        }
        grant("content.read", &session);
        peer.serving.store(true, Ordering::Release);
        peer.incoming
            .lock()
            .unwrap()
            .extend([b"1.".to_vec(), b"25\n-2\n".to_vec()]);
        let sample_params = serde_json::json!({"sampleCount":2});
        let sampling = host
            .invoke(
                &actor,
                call(&session, "swb.builtin.chart.sample", sample_params.clone()),
            )
            .await
            .unwrap();
        let sample_operation = sampling.operation_id.clone();
        assert!(matches!(
            settled(sampling).await,
            ActionResult::Reference(_)
        ));
        peer.serving.store(false, Ordering::Release);
        let (page, lease) = host
            .inner
            .derived
            .read(
                &session,
                identity.instance_epoch,
                DerivedReadParams {
                    operation_id: sample_operation,
                    after: 0.into(),
                    max_samples: 2.into(),
                    max_bytes: 4096.into(),
                },
            )
            .unwrap();
        drop(lease);
        assert_eq!(page.samples.len(), 2);
        assert_eq!(page.next_position.get(), 2);
        assert!(!page.has_more);
        let mut start = 0;
        for (sample, (value, end)) in page
            .samples
            .iter()
            .zip([(serde_json::json!(1.25), 5), (serde_json::json!(-2), 8)])
        {
            assert_eq!(serde_json::to_value(&sample.value).unwrap(), value);
            assert_eq!(
                sample.provenance.parser_id.as_str(),
                "swb.builtin.chart.sample"
            );
            assert_eq!(sample.provenance.unit.as_deref(), Some("V"));
            let [source] = &sample.provenance.sources[..] else {
                panic!("Expected one exact RX range");
            };
            assert_eq!(source.byte_start.map(U64::get), Some(start));
            assert_eq!(source.byte_end.map(U64::get), Some(end));
            start = end;
        }
        for (action, prefix) in [
            ("swb.builtin.chart.exportSvg", b"<svg ".as_slice()),
            (
                "swb.builtin.chart.exportCsv",
                b"sample_index,value_v,".as_slice(),
            ),
            (
                "swb.builtin.chart.exportPng",
                serial_workbench_core::PNG_SIGNATURE.as_slice(),
            ),
        ] {
            let exporting = host
                .invoke(&actor, call(&session, action, sample_params.clone()))
                .await
                .unwrap();
            let ActionResult::Reference(result) = settled(exporting).await else {
                panic!("Expected the bundled chart file for {action}");
            };
            let file = host
                .inner
                .files
                .read(
                    FileReadParams {
                        file_ref: result.result_ref,
                        offset: 0.into(),
                        max_bytes: 4096.into(),
                    },
                    &actor,
                )
                .unwrap();
            assert!(file.at_end);
            let bytes = STANDARD.decode(file.bytes_base64.as_str()).unwrap();
            assert!(bytes.starts_with(prefix), "{action}");
        }
        eprintln!("bundled_chart authorized=true samples=2 raw_bytes=8 svg=true csv=true png=true");
        let yaml = "version: \"1\"\nbyteLength: 1\nfields:\n  - id: reading\n    kind: integer\n    byteOffset: 0\n    width: 1\n    order: big\n    scale: \"0.5\"\n    bias: \"1\"";
        let reader = auth
            .authenticate(&id("draft-observer"), None)
            .unwrap()
            .actor;
        for (action, params, expected_status) in [
            (
                "swb.reference.fields.encode",
                serde_json::json!({"definition":definition,"values":{"reading":"33.5"}}),
                "encoded",
            ),
            ("swb.reference.fields.decode", decode_params, "decoded"),
            (frame_template_action, frame_assemble, "verified"),
            (frame_template_action, frame_decode(&frame), "verified"),
            (
                frame_template_action,
                frame_decode(&corrupt_frame),
                "invalid",
            ),
            (
                "swb.reference.fields.encode",
                serde_json::json!({"definition":yaml,"definitionFormat":"yaml","values":{"reading":"33.5"}}),
                "encoded",
            ),
            (
                "swb.reference.fields.decode",
                serde_json::json!({"definition":yaml,"definitionFormat":"yaml","bytesBase64":"QQ=="}),
                "decoded",
            ),
            (
                "swb.reference.fields.decode",
                serde_json::json!({"definition":yaml.replace("width: 1","width: 2"),"definitionFormat":"yaml","bytesBase64":"QQ=="}),
                "invalid",
            ),
            ("swb.reference.fields.identifyCrc", crc_params, "matched"),
            ("swb.reference.fields.modbus", modbus_params, "decoded"),
            (
                "swb.reference.fields.modbus",
                modbus_compare,
                "device-exception",
            ),
            (
                "swb.reference.fields.modbusServer",
                modbus_server,
                "replied",
            ),
            ("swb.reference.fields.nmea", nmea, "parsed"),
            ("swb.reference.fields.at", at_response, "parsed"),
            (
                "swb.reference.fields.compareSessions",
                comparison,
                "compared",
            ),
        ] {
            let calibrated = params["definition"] == definition;
            let expected_draft = (action == "swb.reference.fields.decode")
                .then(|| serde_json::from_value::<ProtocolDraftInput>(params.clone()).unwrap());
            let accepted = host
                .invoke(&actor, call(&session, action, params))
                .await
                .unwrap();
            let selector = OperationGetParams::ById {
                operation_id: accepted.operation_id.clone(),
                request_context: None,
            };
            let ActionResult::Reference(output) = settled(accepted).await else {
                panic!("Expected a codec result file");
            };
            if let Some(draft) = expected_draft {
                let target = Target {
                    kind: ResourceKind::try_from("host").unwrap(),
                    id: identity.host_id.clone(),
                    ..device.clone()
                };
                let (_, input) = host
                    .inspect_operation(&actor, &target, selector.clone(), true)
                    .await
                    .unwrap();
                assert_eq!(input, OperationInput::ProtocolDraft(draft));
                assert_eq!(
                    host.inspect_operation(&reader, &target, selector, true)
                        .await
                        .unwrap_err()
                        .code,
                    "PERMISSION_DENIED"
                );
            }
            let read = host
                .inner
                .files
                .read(
                    FileReadParams {
                        file_ref: output.result_ref,
                        offset: 0.into(),
                        max_bytes: 4096.into(),
                    },
                    &actor,
                )
                .unwrap();
            assert!(read.at_end);
            let report: serde_json::Value =
                serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap())
                    .unwrap();
            assert_eq!(report["status"], expected_status);
            if action == frame_template_action {
                if expected_status == "verified" {
                    assert_eq!(report["bytesBase64"], STANDARD.encode(frame));
                    assert_eq!(
                        report["values"],
                        serde_json::json!({"serial":"258","data":"10 20 30"})
                    );
                    assert_eq!(
                        report["parts"][3]["range"],
                        serde_json::json!({"start":5,"end":8})
                    );
                    assert_eq!(
                        report["parts"][4]["coverage"],
                        serde_json::json!({"start":3,"end":8})
                    );
                } else {
                    assert_eq!(
                        report,
                        serde_json::json!({"status":"invalid","path":"checksum"})
                    );
                }
            } else if action == "swb.reference.fields.compareSessions" {
                assert_eq!(report["rows"][0]["changedBytes"], 1);
                assert_eq!(report["rows"][1]["elapsedDeltaNs"], "-6");
                assert_eq!(
                    report["detail"]["byteRanges"]["items"],
                    serde_json::json!([{"start":0,"end":1}])
                );
                assert!(report["detail"]["fields"].is_null());
                eprintln!(
                    "bundled_session_comparison permission_denied_before_grant=true changed_bytes=1 relative_delta_ns=-6"
                );
            } else if action == "swb.reference.fields.modbusServer" {
                assert_eq!(report["responseBase64"], server_request);
                assert_eq!(
                    report["model"]["tables"]["holdingRegisters"],
                    serde_json::json!([{"start":0,"values":[12,258]}])
                );
            } else if action == "swb.reference.fields.at" {
                assert_eq!(report["state"], "complete");
                assert_eq!(
                    report["lines"],
                    serde_json::json!([
                        {"line":1,"raw":"AT+CREG?","kind":"echo"},
                        {"line":2,"raw":"+CREG: 5","kind":"urc","code":"+CREG"},
                        {"line":3,"raw":"+CREG: 2,5","kind":"response","code":"+CREG"},
                        {"line":4,"raw":"OK","kind":"result","code":"OK"}
                    ])
                );
            } else if expected_status == "parsed" {
                assert_eq!(report["lines"][0]["type"], "VTG");
                assert_eq!(
                    report["lines"][0]["fields"][2]["value"],
                    serde_json::Value::Null
                );
                assert_eq!(
                    report["lines"][0]["fields"][0],
                    serde_json::json!({"id":"trueCourse","value":77.52,"raw":"77.52","start":7,"end":12,"unit":"deg"})
                );
                assert_eq!(report["lines"][1]["status"], "invalid");
                assert_eq!(report["lines"][1]["path"], "checksum");
            } else if expected_status == "device-exception" {
                assert_eq!(
                    report,
                    serde_json::json!({"status":"device-exception","exceptionCode":2})
                );
            } else if action == "swb.reference.fields.modbus" {
                assert_eq!(
                    report,
                    serde_json::json!({"status":"decoded","broadcast":false,"packet":{
                        "unitId":1,"pdu":{"functionCode":3,"address":0,"quantity":10}
                    }})
                );
            } else if expected_status == "matched" {
                assert_eq!(report["distinctSamples"], 2);
                assert_eq!(
                    report["candidates"],
                    serde_json::json!([{"name":"CRC-16/MODBUS","width":16,"polynomial":32773,
                        "initial":65535,"reflectInput":true,"reflectOutput":true,
                        "finalXor":0,"order":"little"}])
                );
            } else if expected_status == "invalid" {
                assert_eq!(
                    report,
                    serde_json::json!({"status":"invalid","path":"fields[0].width","position":{"line":7,"column":5}})
                );
            } else if expected_status == "encoded" {
                assert_eq!(
                    report,
                    serde_json::json!({"status":"encoded","bytesBase64":"QQ=="})
                );
            } else {
                assert_eq!(report["status"], "decoded");
                assert_eq!(report["readings"][0]["value"], "33.5");
                assert_eq!(report["readings"][0]["rawHex"], "41");
                assert_eq!(report["readings"][0]["rawValue"], "65");
                if calibrated {
                    assert_eq!(
                        report["readings"][0]["calibration"],
                        serde_json::json!({"kind":"table","revision":"probe-2","status":"applied"})
                    );
                }
                assert_eq!(
                    report["readings"][0]["bytes"],
                    serde_json::json!({"start":0,"end":1})
                );
            }
        }
        let modbus = "swb.reference.modbus.transaction";
        let slave = "swb.reference.modbus.slave.serve";
        let slave_params = serde_json::json!({
            "transport": "tcp", "durationMs": 15_000, "requestLimit": 2,
            "model": {"unitId":1,"tables":{"holdingRegisters":[{"start":0,"values":[12,0]}]}},
        });
        let request = [0, 17, 0, 0, 0, 6, 1, 3, 0, 0, 0, 1];
        let params = serde_json::json!({
            "transport": "tcp",
            "requestBase64": STANDARD.encode(request),
            "responseTimeoutMs": 200,
            "includeTrace": true,
        });
        let repeat = "swb.builtin.automation.repeat";
        let repeat_params = serde_json::json!({
            "sendBase64": "Uw==", "expectBase64": "Uw==", "periodMs": 150, "count": 2,
        });
        grant("metadata.read", &session);
        let denied_repeat = host
            .invoke(&actor, call(&session, repeat, repeat_params.clone()))
            .await
            .unwrap_err();
        assert_eq!(denied_repeat.code, "PERMISSION_DENIED");

        let sequence = "swb.builtin.automation.sequence";
        let sequence_params = || {
            let cursor = host.inner.streams.current_cursor(&session).unwrap();
            let start_event_seq = cursor.position.get().checked_add(1).unwrap().to_string();
            let document = serde_json::json!({
                "version": 1,
                "variables": {"code": "51"},
                "steps": [
                    {"kind":"send","hex":"${code}","writeWaitMs":3200,"expect":{"hex":"51"}},
                    {"kind":"delay","milliseconds":20},
                    {"kind":"send","hex":"52","expect":{"hex":"52"}}
                ]
            });
            serde_json::json!({"definition":document.to_string(),"startEventSeq":start_event_seq})
        };
        let denied_sequence = host
            .invoke(&actor, call(&session, sequence, sequence_params()))
            .await
            .unwrap_err();
        assert_eq!(denied_sequence.code, "PERMISSION_DENIED");

        let denied = host
            .invoke(&actor, call(&session, modbus, params.clone()))
            .await
            .unwrap_err();
        assert_eq!(denied.code, "PERMISSION_DENIED");
        let denied_slave = host
            .invoke(&actor, call(&session, slave, slave_params.clone()))
            .await
            .unwrap_err();
        assert_eq!(denied_slave.code, "PERMISSION_DENIED");
        grant("device.modify", &session);
        let accepted = host
            .invoke(&actor, call(&session, modbus, params))
            .await
            .unwrap();
        let ActionResult::Reference(output) = settled(accepted).await else {
            panic!("Expected a bundled Modbus result file");
        };
        let read = host
            .inner
            .files
            .read(
                FileReadParams {
                    file_ref: output.result_ref,
                    offset: 0.into(),
                    max_bytes: 4096.into(),
                },
                &actor,
            )
            .unwrap();
        assert!(read.at_end);
        let trace: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap();
        assert_eq!(trace["outcome"], "response_timeout", "{trace:?}");
        assert_eq!(trace["attempts"].as_array().unwrap().len(), 1);
        assert_eq!(trace["attempts"][0]["requestTransactionId"], 17);
        assert!(trace["attempts"][0]["trace"]["tx"]["eventSeq"].is_string());
        assert!(trace["attempts"][0]["trace"].get("rxFirst").is_none());
        assert_eq!(trace["ignoredFrames"], 1, "Virtual Echo is not a reply");
        eprintln!(
            "bundled_modbus denied_without_device_modify=true accepted_tx=true invalid_echo_ignored=true"
        );
        let wait_armed = |operation_id: Id, unit: &'static str| {
            let actor = actor.clone();
            async move {
                tokio::time::timeout(Duration::from_secs(8), async {
                    loop {
                        let state = store.get(&actor, &operation_id).unwrap();
                        if state.progress.as_ref().is_some_and(|p| p.unit == unit) {
                            break;
                        }
                        assert!(!state.state.is_terminal(), "{state:?}");
                        tokio::time::sleep(Duration::from_millis(20)).await;
                    }
                })
                .await
                .expect("Signed operation reported its armed source cursor");
            }
        };
        peer.serving.store(true, Ordering::Release);
        let started = host
            .invoke(&actor, call(&session, slave, slave_params.clone()))
            .await
            .unwrap();
        wait_armed(started.operation_id.clone(), "frames").await;
        assert!(peer.replies.lock().unwrap().is_empty());
        let write = [0, 21, 0, 0, 0, 6, 1, 6, 0, 1, 1, 2];
        let query = [0, 22, 0, 0, 0, 6, 1, 3, 0, 1, 0, 1];
        let reply = [0, 22, 0, 0, 0, 5, 1, 3, 2, 1, 2];
        peer.incoming
            .lock()
            .unwrap()
            .extend([write[..3].to_vec(), [&write[3..], &query].concat()]);
        let read_slave = |result: ActionResult| {
            let ActionResult::Reference(output) = result else {
                panic!("Expected the live slave result file");
            };
            let result = host
                .inner
                .files
                .read(
                    FileReadParams {
                        file_ref: output.result_ref,
                        offset: 0.into(),
                        max_bytes: 4096.into(),
                    },
                    &actor,
                )
                .unwrap();
            assert!(result.at_end);

            serde_json::from_slice::<serde_json::Value>(
                &STANDARD.decode(result.bytes_base64.as_str()).unwrap(),
            )
            .unwrap()
        };
        let live = read_slave(settled(started).await);
        assert_eq!(live["reason"], "request_limit");
        assert_eq!(live["receivedBytes"], 24);
        assert_eq!(
            live["model"]["tables"]["holdingRegisters"][0]["values"],
            serde_json::json!([12, 258])
        );
        assert_eq!(live["processed"][0]["tx"]["confirmed"], true);
        assert_eq!(live["processed"][1]["tx"]["confirmed"], true);
        assert_eq!(
            live["processed"][0]["source"]["byteEnd"],
            live["processed"][1]["source"]["byteStart"]
        );
        assert_eq!(
            *peer.replies.lock().unwrap(),
            vec![write.to_vec(), reply.to_vec()]
        );

        let idle = host
            .invoke(&actor, call(&session, slave, slave_params.clone()))
            .await
            .unwrap();
        wait_armed(idle.operation_id.clone(), "frames").await;
        let cancellation = Target {
            host_id: identity.host_id.clone(),
            kind: ResourceKind::try_from("operation").unwrap(),
            id: idle.operation_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let cancel_op = host
            .invoke(
                &actor,
                call(
                    &cancellation,
                    "operation.cancel",
                    serde_json::json!({"reason":"user"}),
                ),
            )
            .await
            .unwrap();
        assert!(matches!(
            settled(cancel_op).await,
            ActionResult::CancellationRequested(_)
        ));
        tokio::time::timeout(Duration::from_secs(8), async {
            loop {
                let state = store.get(&actor, &idle.operation_id).unwrap();
                if state.state.is_terminal() {
                    assert_eq!(state.state, OperationState::Cancelled, "{state:?}");
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("Slave cancellation reached its terminal state");
        // RTU FC06: split the bad CRC across two reads, then append a valid write.
        let mut rtu = slave_params.clone();
        rtu["transport"] = serde_json::json!("rtu");
        let started = host
            .invoke(&actor, call(&session, slave, rtu))
            .await
            .unwrap();
        wait_armed(started.operation_id.clone(), "frames").await;
        let bad = [1, 6, 0, 0, 0, 99, 0xc9, 0xe2]; // correct CRC ends in e3
        let good = [1, 6, 0, 1, 1, 2, 0x58, 0x5b];
        peer.incoming
            .lock()
            .unwrap()
            .extend([bad[..7].to_vec(), [&bad[7..], &good].concat()]);
        let rtu = read_slave(settled(started).await);
        assert_eq!(rtu["reason"], "request_limit");
        assert_eq!(rtu["receivedBytes"], 16);
        assert_eq!(rtu["pendingFrame"], false);
        assert_eq!(
            rtu["model"]["tables"]["holdingRegisters"][0]["values"],
            serde_json::json!([12, 258])
        );
        let frames = rtu["processed"].as_array().unwrap();
        assert_eq!(frames.len(), 2);
        assert_eq!(frames[0]["status"], "discarded");
        assert_eq!(frames[0]["path"], "frame.crc");
        assert!(frames[0].get("tx").is_none());
        assert_eq!(frames[1]["status"], "replied");
        assert_eq!(frames[1]["tx"]["confirmed"], true);
        assert_eq!(
            frames[0]["source"]["byteEnd"],
            frames[1]["source"]["byteStart"]
        );
        assert_eq!(&peer.replies.lock().unwrap()[2..], &[good.to_vec()]);
        eprintln!("bundled_modbus_rtu received_bytes=16 crc_discarded=1 confirmed=1");

        let mut brief = slave_params;
        brief["durationMs"] = serde_json::json!(100);
        let restarted = host
            .invoke(&actor, call(&session, slave, brief))
            .await
            .unwrap();
        assert!(matches!(
            settled(restarted).await,
            ActionResult::Reference(_)
        ));
        assert_eq!(peer.replies.lock().unwrap().len(), 3);
        eprintln!(
            "bundled_modbus_slave authorized=true split_write_read=true accepted_replies=2 cancelled=true lease_reusable=true"
        );

        // Another client follows the same FC03 transaction with read-only grants.
        let follower_id = id("bundled-register-follower");
        let follower = auth.authenticate(&follower_id, None).unwrap().actor;
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: follower_id.clone(),
                permissions: vec!["metadata.read".into()],
                targets: vec![Target {
                    host_id: identity.host_id.clone(),
                    id: identity.host_id.clone(),
                    kind: ResourceKind::try_from("host").unwrap(),
                    session_id: None,
                    session_epoch: None,
                }],
                expires_at: None,
            },
        )
        .unwrap();
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: follower_id,
                permissions: vec!["metadata.read".into(), "content.read".into()],
                targets: vec![session.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        let response = [0, 17, 0, 0, 0, 5, 1, 3, 2, 0x12, 0x34];
        let cursor = host.inner.streams.current_cursor(&session).unwrap();
        let matched = host
            .invoke(
                &actor,
                call(
                    &session,
                    modbus,
                    serde_json::json!({
                        "transport":"tcp", "requestBase64":STANDARD.encode(request),
                        "responseTimeoutMs":2000, "includeTrace":true,
                        "startEventSeq":cursor.position.checked_next().unwrap()
                    }),
                ),
            )
            .await
            .unwrap();
        // The transport starts writing before the Host records its TX receipt.
        // Let tx_intent and tx reach the stream before the device replies.
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while host
                .inner
                .streams
                .current_cursor(&session)
                .unwrap()
                .position
                .get()
                < cursor.position.get() + 2
            {
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
        })
        .await
        .unwrap();
        peer.incoming.lock().unwrap().push_back(response.to_vec());
        let parent_id = matched.operation_id.clone();
        settled(matched).await;
        check_register_follower(
            &host,
            &session,
            cursor.position.checked_next().unwrap(),
            &parent_id,
            &follower,
            &request,
            &response,
        )
        .await;
        assert_eq!(&peer.replies.lock().unwrap()[3..], &[request.to_vec()]);
        eprintln!("bundled_register_follow read_only=true accepted_tx=1 matched=true value=4660");
        peer.serving.store(false, Ordering::Release);
        let mut scheduled = call(&session, repeat, repeat_params);
        scheduled.execution_mode = Some(ExecutionMode::Independent);
        let accepted = host.invoke(&actor, scheduled).await.unwrap();
        let ActionResult::Reference(output) = settled(accepted).await else {
            panic!("Expected the signed scheduled-send result file");
        };
        let read = host
            .inner
            .files
            .read(
                FileReadParams {
                    file_ref: output.result_ref,
                    offset: 0.into(),
                    max_bytes: 4096.into(),
                },
                &actor,
            )
            .unwrap();
        assert!(read.at_end);
        let report: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap();
        assert_eq!(report["outcome"], "completed", "{report}");
        assert_eq!(report["completed"], 2);
        let attempts = report["attempted"].as_array().unwrap();
        assert_eq!(attempts.len(), 2);
        assert!(attempts.iter().all(|item| item["outcome"] == "matched"));
        assert_ne!(attempts[0]["operationId"], attempts[1]["operationId"]);
        eprintln!("bundled_scheduled_send denied_without_device_modify=true confirmed_echoes=2");

        let accepted = host
            .invoke(&actor, call(&session, sequence, sequence_params()))
            .await
            .unwrap();
        let ActionResult::Reference(output) = settled(accepted).await else {
            panic!("Expected the signed command-sequence result file");
        };
        let read = host
            .inner
            .files
            .read(
                FileReadParams {
                    file_ref: output.result_ref,
                    offset: 0.into(),
                    max_bytes: 4096.into(),
                },
                &actor,
            )
            .unwrap();
        assert!(read.at_end);
        let report: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap();
        assert_eq!(report["outcome"], "completed", "{report}");
        assert_eq!(report["completedSteps"], 3);
        let steps = report["attempts"].as_array().unwrap();
        assert_eq!(steps.len(), 2);
        for (attempt, frame) in steps.iter().zip([b"Q", b"R"]) {
            assert_eq!(attempt["outcome"], "matched");
            assert_eq!(attempt["source"]["sessionId"], session.id.as_str());
            let op = store
                .get(&actor, &id(attempt["operationId"].as_str().unwrap()))
                .unwrap();
            let Some(ActionResult::Tx(write)) = op.result else {
                panic!("Missing signed sequence write receipt");
            };
            assert_eq!(write.outcome, TxOutcome::Accepted);
            assert_eq!(write.bytes_base64.as_str(), STANDARD.encode(frame));
        }
        eprintln!(
            "bundled_command_sequence denied_without_device_modify=true confirmed_echoes=2 delay_steps=1"
        );

        let previous_writes = peer.replies.lock().unwrap().len();
        assert!(peer.incoming.lock().unwrap().is_empty());
        *peer.retry_response.lock().unwrap() = Some((vec![0x54], vec![0xa5]));
        peer.serving.store(true, Ordering::Release);
        let document = serde_json::json!({
            "version": 1,
            "steps": [{
                "kind": "send",
                "hex": "53",
                "expect": {"hex": "A4", "timeoutMs": 100, "retry": [{"hex": "54", "expectHex": "A5"}]}
            }]
        });
        let cursor = host.inner.streams.current_cursor(&session).unwrap();
        let accepted = host
            .invoke(
                &actor,
                call(
                    &session,
                    sequence,
                    serde_json::json!({
                        "definition": document.to_string(),
                        "startEventSeq": cursor.position.get().checked_add(1).unwrap().to_string()
                    }),
                ),
            )
            .await
            .unwrap();
        let ActionResult::Reference(output) = settled(accepted).await else {
            panic!("Expected the signed assertion result file");
        };
        let read = host
            .inner
            .files
            .read(
                FileReadParams {
                    file_ref: output.result_ref,
                    offset: 0.into(),
                    max_bytes: 4096.into(),
                },
                &actor,
            )
            .unwrap();
        assert!(read.at_end);
        let report: serde_json::Value =
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap();
        assert_eq!(report["outcome"], "completed", "{report}");
        assert_eq!(report["completedSteps"], 1);
        let attempts = report["attempts"].as_array().unwrap();
        assert_eq!(attempts.len(), 2);
        assert_eq!(attempts[0]["outcome"], "response_timeout");
        assert_eq!(attempts[1]["outcome"], "matched");
        assert_eq!(attempts[1]["path"], "$.steps[0].expect.retry[0]");
        assert_ne!(attempts[0]["operationId"], attempts[1]["operationId"]);
        assert_eq!(
            &peer.replies.lock().unwrap()[previous_writes..],
            &[vec![0x53], vec![0x54]]
        );
        peer.serving.store(false, Ordering::Release);
        eprintln!(
            "bundled_assertion first_attempt=response_timeout retry=matched distinct_peer_writes=2"
        );

        let arm_rule = || {
            let cursor = host.inner.streams.current_cursor(&session).unwrap();
            let document = serde_json::json!({
                "version": 1,
                "observationMs": 10_000,
                "condition": {"kind":"regex","pattern":"^ALARM$"},
                "effect": {"kind":"send","bytesBase64":STANDARD.encode(b"ACK\n")},
            });
            let mut operation = call(
                &session,
                "swb.builtin.automation.rule",
                serde_json::json!({
                    "definition": document.to_string(),
                    "startEventSeq": cursor.position.get().checked_add(1).unwrap().to_string(),
                }),
            );
            operation.execution_mode = Some(ExecutionMode::Independent);
            operation
        };
        let report_as = |reader: &AuthenticatedActor, result: ActionResult| -> serde_json::Value {
            let ActionResult::Reference(output) = result else {
                panic!("Expected the signed automation result file");
            };
            let read = host
                .inner
                .files
                .read(
                    FileReadParams {
                        file_ref: output.result_ref,
                        offset: 0.into(),
                        max_bytes: 4096.into(),
                    },
                    reader,
                )
                .unwrap();
            assert!(read.at_end);
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap()
        };
        let read_automation_report = |result| report_as(&actor, result);
        let second_id = id("bundled-rule-second");
        let second = auth.authenticate(&second_id, None).unwrap().actor;
        assert_ne!(actor.id(), second.id());
        auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: second_id,
                permissions: vec![
                    "metadata.read".into(),
                    "content.read".into(),
                    "device.modify".into(),
                ],
                targets: vec![session.clone()],
                expires_at: None,
            },
        )
        .unwrap();
        let rule = host.invoke(&actor, arm_rule()).await.unwrap();
        let rule_id = rule.operation_id.clone();
        wait_armed(rule.operation_id.clone(), "matches").await;
        let duplicate = host.invoke(&actor, arm_rule()).await.unwrap();
        let rejected = read_automation_report(settled(duplicate).await);
        assert_eq!(rejected, serde_json::json!({"outcome":"already_armed"}));
        let mut other = arm_rule();
        other.actor_id = second.id().clone();
        other.request_context = store.issue_context(&second).unwrap().token;
        let competing = host.invoke(&second, other).await.unwrap();
        assert_eq!(competing.actor_id, *second.id());
        assert_ne!(competing.operation_id, rule_id);
        let rejected = report_as(&second, settled_as(&second, competing).await);
        assert_eq!(rejected, serde_json::json!({"outcome":"already_armed"}));
        let input = host.invoke(&actor, call(
            &session,
            "session.tx",
            serde_json::json!({"bytesBase64":STANDARD.encode(b"\nALARM\n"),"writeWaitMs":"1000"}),
        )).await.unwrap();
        assert!(
            matches!(settled(input).await, ActionResult::Tx(tx) if tx.outcome == TxOutcome::Accepted)
        );
        let matched = read_automation_report(settled(rule).await);
        assert_eq!(matched["outcome"], "written", "{matched}");
        assert_eq!(matched["source"]["sessionId"], session.id.as_str());
        assert_eq!(matched["source"]["direction"], "rx");
        let from = matched["source"]["byteStart"]
            .as_str()
            .unwrap()
            .parse::<u64>()
            .unwrap();
        let to = matched["source"]["byteEnd"]
            .as_str()
            .unwrap()
            .parse::<u64>()
            .unwrap();
        assert_eq!(to - from, b"ALARM\n".len() as u64);
        let effect = store
            .get(&actor, &id(matched["operationId"].as_str().unwrap()))
            .unwrap();
        assert_eq!(effect.root_operation_id, rule_id);
        assert_eq!(effect.target, session);
        assert!(matches!(effect.result, Some(ActionResult::Tx(tx))
            if tx.outcome == TxOutcome::Accepted && tx.bytes_base64.as_str() == STANDARD.encode(b"ACK\n")));
        eprintln!(
            "bundled_rule duplicate_arm_rejected=true cross_client_rejected=true source_bytes=6 confirmed_write_ack=true"
        );

        let response_delay_ms = 1250;
        peer.serving.store(true, Ordering::Release);
        let previous_writes = peer.replies.lock().unwrap().len();
        let cursor = host.inner.streams.current_cursor(&session).unwrap();
        let definition = serde_json::json!({
            "version": 1,
            "startAtBoundary": true,
            "observationMs": 10_000,
            "condition": {"kind":"hex","hex":"50 49 4E 47"},
            "effect": {"kind":"send","bytesBase64":STANDARD.encode(b"PONG"),"responseDelayMs":response_delay_ms},
        });
        let mut response = call(
            &session,
            "swb.builtin.automation.rule",
            serde_json::json!({
                "definition": definition.to_string(),
                "startEventSeq": cursor.position.get().checked_add(1).unwrap().to_string(),
            }),
        );
        response.execution_mode = Some(ExecutionMode::Independent);
        let response = host.invoke(&actor, response).await.unwrap();
        wait_armed(response.operation_id.clone(), "matches").await;
        let observed_after = tokio::time::Instant::now();
        // A non-matching fixed frame precedes a request split into two peer writes.
        peer.incoming
            .lock()
            .unwrap()
            .extend([b"SKIPPI".to_vec(), b"NG".to_vec()]);
        tokio::time::timeout(Duration::from_secs(4), async {
            loop {
                let state = store.get(&actor, &response.operation_id).unwrap();
                if state
                    .progress
                    .as_ref()
                    .is_some_and(|p| p.unit == "matches" && p.completed.get() == 1)
                {
                    break;
                }
                assert!(!state.state.is_terminal(), "{state:?}");
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        let manual = host.invoke(&actor, call(
            &session,
            "session.tx",
            serde_json::json!({"bytesBase64":STANDARD.encode(b"MANUAL"),"writeWaitMs":"1000"}),
        )).await.unwrap();
        assert!(
            matches!(settled(manual).await, ActionResult::Tx(tx) if tx.outcome == TxOutcome::Accepted)
        );
        let reply = read_automation_report(settled(response).await);
        assert_eq!(reply["outcome"], "written", "{reply}");
        assert_eq!(
            reply["source"]["sessionEpoch"],
            session.session_epoch.as_ref().unwrap().to_string()
        );
        let start = reply["source"]["byteStart"]
            .as_str()
            .unwrap()
            .parse::<u64>()
            .unwrap();
        let end = reply["source"]["byteEnd"]
            .as_str()
            .unwrap()
            .parse::<u64>()
            .unwrap();
        assert_eq!(end - start, 4);
        assert!(observed_after.elapsed() >= Duration::from_millis(response_delay_ms));
        assert_eq!(
            &peer.replies.lock().unwrap()[previous_writes..],
            &[b"MANUAL".to_vec(), b"PONG".to_vec()]
        );
        peer.serving.store(false, Ordering::Release);
        eprintln!(
            "bundled_auto_response delay_ms={response_delay_ms} fixed_request=PING peer_writes=MANUAL,PONG"
        );

        let read_events = |target: &Target, start_event_seq| {
            let streams = &host.inner.streams;
            let actor = &actor;
            let params = StreamReadParams {
                session_id: target.id.clone(),
                session_epoch: target.session_epoch.unwrap(),
                start_event_seq,
                max_events: 32.into(),
                max_bytes: 4096.into(),
            };
            async move {
                streams
                    .read_prepared(actor, params)
                    .await
                    .unwrap()
                    .into_parts()
                    .0
                    .events
            }
        };
        let previous_writes = peer.replies.lock().unwrap().len();
        peer.serving.store(true, Ordering::Release);
        let cursor = host.inner.streams.current_cursor(&session).unwrap();
        let start_event_seq = cursor.position.checked_next().unwrap();
        let definition = serde_json::json!({
            "version": 1,
            "steps": [{
                "kind": "send", "hex": "55",
                "expect": {"hex": "A6", "timeoutMs": 5000, "retry": [{"hex": "56", "expectHex": "A7"}]}
            }]
        });
        let sequence_before_reopen = host
            .invoke(
                &actor,
                call(
                    &session,
                    sequence,
                    serde_json::json!({
                        "definition": definition.to_string(),
                        "startEventSeq": start_event_seq
                    }),
                ),
            )
            .await
            .unwrap();
        let original_write = tokio::time::timeout(Duration::from_secs(4), async {
            loop {
                if let Some(receipt) = read_events(&session, start_event_seq)
                    .await
                    .into_iter()
                    .find_map(|event| match event.payload {
                        RawPayload::Tx(receipt) if receipt.bytes_base64.as_str() == "VQ==" => {
                            Some(*receipt)
                        }
                        _ => None,
                    })
                {
                    break receipt;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("First sequence write must be confirmed before the disconnect");
        assert_eq!(original_write.outcome, TxOutcome::Accepted);
        assert_eq!(Some(original_write.session_epoch), session.session_epoch);
        assert!(
            !store
                .get(&actor, &sequence_before_reopen.operation_id)
                .unwrap()
                .state
                .is_terminal()
        );
        peer.read_fails.store(true, Ordering::Release);
        tokio::time::timeout(Duration::from_secs(4), async {
            while host.devices().snapshot(&session).await.unwrap().state
                != SessionState::Disconnected
            {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("The first transport must disconnect");
        peer.read_fails.store(false, Ordering::Release);

        let reopened = host
            .invoke(
                &actor,
                call(
                    &device,
                    "device.open",
                    serde_json::json!({"configuration": SerialConfiguration::default()}),
                ),
            )
            .await
            .unwrap();
        let ActionResult::Opened(reopened) = settled(reopened).await else {
            panic!("Expected a new transport for the same device");
        };
        assert!(!reopened.reused);
        assert_eq!(reopened.session_id, session.id);
        assert_eq!(
            reopened.session_epoch,
            session.session_epoch.unwrap().checked_next().unwrap()
        );
        let session = Target {
            session_epoch: Some(reopened.session_epoch),
            ..session
        };
        grant("content.read", &session);
        grant("device.modify", &session);
        let cursor = host.inner.streams.current_cursor(&session).unwrap();
        let next_event_seq = cursor.position.checked_next().unwrap();
        peer.incoming.lock().unwrap().push_back(vec![0xa6]);
        tokio::time::timeout(Duration::from_secs(4), async {
            loop {
                if read_events(&session, next_event_seq).await.into_iter().any(|event| {
                    event.session_epoch == reopened.session_epoch &&
                        matches!(event.payload, RawPayload::Rx(rx) if rx.bytes_base64.as_str() == "pg==")
                }) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }).await.expect("The late reply must reach the new session epoch");

        let terminal = tokio::time::timeout(Duration::from_secs(8), async {
            loop {
                let operation = store
                    .get(&actor, &sequence_before_reopen.operation_id)
                    .unwrap();
                if operation.state.is_terminal() {
                    break operation;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        })
        .await
        .expect("The sequence must settle on its original session");
        if terminal.state == OperationState::Succeeded {
            let report = read_automation_report(terminal.result.unwrap());
            assert!(
                matches!(
                    report["outcome"].as_str(),
                    Some("source_changed" | "response_timeout")
                ),
                "{report}"
            );
        }
        assert_eq!(
            &peer.replies.lock().unwrap()[previous_writes..],
            &[vec![0x55]]
        );
        let query = Query {
            protocol_version: ProtocolVersion::V1_0,
            host_id: identity.host_id.clone(),
            instance_epoch: identity.instance_epoch,
            actor_id: actor.id().clone(),
            request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
            action_id: id("operation.get"),
            target: Target {
                host_id: identity.host_id.clone(),
                kind: ResourceKind::try_from("operation").unwrap(),
                id: original_write.operation_id.clone(),
                session_id: None,
                session_epoch: None,
            },
            params: serde_json::from_value(
                serde_json::json!({"operationId":original_write.operation_id}),
            )
            .unwrap(),
            reveal_target: BuiltinAction::OperationGet.spec().reveal_target.clone(),
        };
        let QueryResult::Operation(retained) = host.query(&actor, query).await.unwrap() else {
            panic!("Expected the original write through operation.get");
        };
        assert_eq!(
            retained.operation.root_operation_id,
            sequence_before_reopen.operation_id
        );
        assert_eq!(
            retained.operation.result,
            Some(ActionResult::Tx(original_write))
        );
        peer.serving.store(false, Ordering::Release);
        eprintln!(
            "bundled_retry_reopen same_session=true next_epoch=true late_reply_on_new_epoch=true peer_writes=1 retained_original_tx=true"
        );

        let calendar = "swb.builtin.automation.calendar";
        let session_revision = host.devices().snapshot(&session).await.unwrap().revision;
        let now = chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now());
        let due = now + chrono::Duration::milliseconds(2_000);
        let bytes = STANDARD.encode(b"CAL\n");
        let mut input = call(
            &session,
            calendar,
            serde_json::json!({
                "schedule": { "kind": "once", "at": due.to_rfc3339_opts(chrono::SecondsFormat::Millis, true) },
                "sessionRevision": session_revision,
                "bytesBase64": bytes,
            }),
        );
        input.execution_mode = Some(ExecutionMode::Independent);
        let accepted = host.invoke(&actor, input).await.unwrap();
        let parent_id = accepted.operation_id.clone();
        let report = read_automation_report(settled(accepted).await);
        assert_eq!(report["outcome"], "completed", "{report}");
        let runs = report["runs"].as_array().unwrap();
        assert_eq!(runs.len(), 1);
        assert_eq!(runs[0]["scheduledMs"], due.timestamp_millis());
        assert_eq!(runs[0]["outcome"], "written");
        assert!(runs[0]["observedMs"].as_i64().unwrap() >= due.timestamp_millis());
        let child = store
            .get(&actor, &id(runs[0]["operationId"].as_str().unwrap()))
            .unwrap();
        assert_eq!(child.root_operation_id, parent_id);
        assert!(matches!(child.result, Some(ActionResult::Tx(tx))
            if tx.outcome == TxOutcome::Accepted && tx.bytes_base64.as_str() == bytes));
        eprintln!("bundled_calendar independent=true writes=1 exact_frame=true due_window=true");

        let check_after_restart = tokio::time::Instant::now() + Duration::from_secs(11);
        let later = chrono::DateTime::<chrono::Utc>::from(std::time::SystemTime::now())
            + chrono::Duration::seconds(8);
        let mut pending = call(
            &session,
            calendar,
            serde_json::json!({
                "schedule": { "kind": "once", "at": later.to_rfc3339_opts(chrono::SecondsFormat::Millis, true) },
                "sessionRevision": session_revision,
                "bytesBase64": STANDARD.encode(b"NO-REPLAY\n"),
            }),
        );
        pending.execution_mode = Some(ExecutionMode::Independent);
        let pending = host.invoke(&actor, pending).await.unwrap();
        wait_armed(pending.operation_id.clone(), "slots").await;
        let operation = store.get(&actor, &pending.operation_id).unwrap();
        assert_eq!(operation.state, OperationState::Running);
        assert_eq!(operation.child_high_watermark, 0.into());
        (pending.operation_id, check_after_restart, credential)
    }

    #[tokio::test]
    async fn catalog_initialization_releases_the_map_lock_and_cancels_on_close() {
        let h = crate::test_support::Harness::new().await;
        let (first, keep_first) = crate::ipc::test_context(h.actor.clone(), id("first-catalog"));
        let (second, keep_second) = crate::ipc::test_context(h.actor.clone(), id("second-catalog"));
        let (entered, wait_entered) = oneshot::channel();
        let (_release, wait) = oneshot::channel();
        *h.host.inner.catalog_gate.lock().unwrap() = Some((entered, wait));
        let host = h.host.clone();
        let initializing = tokio::spawn(async move { host.ensure_catalog_watch(first).await });
        wait_entered.await.unwrap();
        tokio::time::timeout(
            std::time::Duration::from_secs(3),
            h.host.ensure_catalog_watch(second),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(h.host.inner.catalog_watchers.lock().await.len(), 1);
        drop(keep_first);
        assert_eq!(
            tokio::time::timeout(std::time::Duration::from_secs(3), initializing)
                .await
                .unwrap()
                .unwrap()
                .unwrap_err()
                .code,
            "CLIENT_CLOSED"
        );
        drop(keep_second);
        tokio::time::timeout(std::time::Duration::from_secs(3), async {
            while !h.host.inner.catalog_watchers.lock().await.is_empty() {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        h.host.shutdown().await.unwrap();
    }
    #[tokio::test]
    async fn catalog_initialization_cannot_register_after_host_shutdown() {
        let h = crate::test_support::Harness::new().await;
        let (context, keep_open) = crate::ipc::test_context(h.actor.clone(), id("closing-catalog"));
        let (entered, wait_entered) = oneshot::channel();
        let (release, wait) = oneshot::channel();
        *h.host.inner.catalog_gate.lock().unwrap() = Some((entered, wait));
        let host = h.host.clone();
        let initializing = tokio::spawn(async move { host.ensure_catalog_watch(context).await });
        wait_entered.await.unwrap();
        h.host.shutdown().await.unwrap();
        release.send(()).unwrap();
        assert_eq!(
            tokio::time::timeout(std::time::Duration::from_secs(3), initializing)
                .await
                .unwrap()
                .unwrap()
                .unwrap_err()
                .code,
            "HOST_BUSY"
        );
        assert!(h.host.inner.catalog_watchers.lock().await.is_empty());
        drop(keep_open);
    }
    #[tokio::test]
    async fn concurrent_catalog_initialization_registers_only_one_connection_watcher() {
        let h = crate::test_support::Harness::new().await;
        let (context, keep_open) = crate::ipc::test_context(h.actor.clone(), id("same-catalog"));
        let (entered, wait_entered) = oneshot::channel();
        let (release, wait) = oneshot::channel();
        *h.host.inner.catalog_gate.lock().unwrap() = Some((entered, wait));
        let host = h.host.clone();
        let first = context.clone();
        let initializing = tokio::spawn(async move { host.ensure_catalog_watch(first).await });
        wait_entered.await.unwrap();
        h.host.ensure_catalog_watch(context).await.unwrap();
        release.send(()).unwrap();
        initializing.await.unwrap().unwrap();
        assert_eq!(h.host.inner.catalog_watchers.lock().await.len(), 1);
        drop(keep_open);
        h.host.shutdown().await.unwrap();
        assert!(h.host.inner.catalog_watchers.lock().await.is_empty());
    }
    #[tokio::test]
    async fn takeover_waits_for_the_selected_admission_but_not_another_serial_port() {
        use crate::test_support as support;
        let h = support::Harness::new().await;
        let target = h.open("takeover-selected").await;
        let other = h.open("takeover-other").await;
        let operator = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let mut pending = Vec::new();
        for serial in [&target, &other] {
            let (entered, ready) = oneshot::channel();
            let (release, held) = oneshot::channel();
            *h.host.inner.admission_gate.lock().unwrap() = Some((entered, held));
            let host = h.host.clone();
            let actor = h.actor.clone();
            let call = h.call(
                serial,
                "session.tx",
                serde_json::json!({"bytesBase64":"WA==","writeWaitMs":"1000"}),
            );
            let waiting = tokio::spawn(async move { host.invoke(&actor, call).await });
            ready.await.unwrap();
            pending.push((release, waiting));
        }
        let takeover = h
            .host
            .invoke(
                &operator,
                h.call_as(
                    &operator,
                    &target,
                    "session.takeover",
                    serde_json::json!({"actorId":h.actor.id(),"reason":"user"}),
                ),
            )
            .await
            .unwrap();
        support::until(|| h.auth.require(&h.actor, "device.modify", &target).is_err()).await;
        assert!(
            !h.store
                .get(&operator, &takeover.operation_id)
                .unwrap()
                .state
                .is_terminal()
        );
        let (release_other, write_other) = pending.pop().unwrap();
        let (release_target, write_target) = pending.pop().unwrap();
        release_target.send(()).unwrap();
        assert_eq!(
            write_target.await.unwrap().unwrap_err().code,
            "PERMISSION_DENIED"
        );
        support::until(|| {
            h.store
                .get(&operator, &takeover.operation_id)
                .unwrap()
                .state
                .is_terminal()
        })
        .await;
        assert_eq!(
            h.store
                .get(&operator, &takeover.operation_id)
                .unwrap()
                .state,
            OperationState::Succeeded
        );
        assert_eq!(h.write_count(), 0);
        release_other.send(()).unwrap();
        let sent = write_other.await.unwrap().unwrap();
        assert_eq!(
            h.wait(&sent.operation_id).await.state,
            OperationState::Succeeded
        );
        assert_eq!(h.write_count(), 1);
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn duplicate_transfer_admission_rechecks_source_after_another_call_settles() {
        let h = crate::test_support::Harness::new().await;
        let target = h.open("duplicate-admission").await;
        let operator = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let path = h.dir.path().join("duplicate-source.bin");
        std::fs::write(&path, [1, 2, 3]).unwrap();
        let reference = h
            .host
            .files()
            .register(
                RegisterFileParams {
                    path: path.to_str().unwrap().into(),
                    purpose: FilePurpose::ReadFile,
                },
                &operator,
            )
            .unwrap();
        let mut call = h.call(&target, "transfer.file", serde_json::json!({"sourceRef":reference,"offset":"0","length":"3","chunkBytes":"3","bytesPerSecond":"1000000","interChunkMs":"0","writeWaitMs":"1000"}));
        call.execution_mode = Some(ExecutionMode::Independent);
        let (entered, wait_entered) = oneshot::channel();
        let (release, held) = oneshot::channel();
        *h.host.inner.admission_gate.lock().unwrap() = Some((entered, held));
        let host = h.host.clone();
        let actor = h.actor.clone();
        let waiting_call = call.clone();
        let waiting = tokio::spawn(async move { host.invoke(&actor, waiting_call).await });
        wait_entered.await.unwrap();
        let other = h.host.invoke(&h.actor, call).await.unwrap();
        let settled = h.wait(&other.operation_id).await;
        assert_eq!(
            settled.state,
            OperationState::Succeeded,
            "{:?}",
            settled.error
        );
        assert!(matches!(
            settled.result,
            Some(ActionResult::FileTransfer(_))
        ));
        h.auth
            .revoke(
                &operator,
                RevokeParams {
                    actor_id: h.actor.id().clone(),
                    permissions: vec!["content.read".into()],
                    targets: vec![Target {
                        host_id: reference.host_id,
                        kind: reference.kind,
                        id: reference.id,
                        session_id: None,
                        session_epoch: None,
                    }],
                },
            )
            .unwrap();
        release.send(()).unwrap();
        let result = waiting.await.unwrap();
        h.host.shutdown().await.unwrap();
        assert!(
            matches!(result, Err(ref error) if error.code == "PERMISSION_DENIED"),
            "admission duplicate must recheck source authority: {result:?}"
        );
    }
    struct RebindProvider {
        host: Id,
        swapped: AtomicBool,
        opened: AtomicBool,
    }

    impl crate::device::DeviceProvider for RebindProvider {
        fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
            use crate::device::virtual_backend::VirtualTransport;

            let device = |serial: &str, port: &str| DeviceDescriptor {
                device_id: id(serial),
                host_id: self.host.clone(),
                system_name: port.into(),
                description: None,
                manufacturer: None,
                driver: None,
                fingerprint: DeviceFingerprint {
                    transport: DeviceTransportKind::Serial,
                    vid: Some(1),
                    pid: Some(2),
                    serial_number: Some(serial.into()),
                    topology_path: None,
                    evidence: IdentityEvidence::SerialNumber,
                },
                capabilities: VirtualTransport::new(SerialConfiguration::default()).capabilities(),
            };
            let (a, b) = if self.swapped.load(Ordering::SeqCst) {
                ("sim-2", "sim-1")
            } else {
                ("sim-1", "sim-2")
            };
            Ok(vec![device("unit-a", a), device("unit-b", b)])
        }

        fn open(
            &self,
            _: &DeviceDescriptor,
            _: &SerialConfiguration,
        ) -> BackendResult<Box<dyn Transport>> {
            self.opened.store(true, Ordering::SeqCst);
            Err(HostError::new("DEVICE_UNSUPPORTED", "Rebind must not open a device").into())
        }
    }

    #[tokio::test]
    async fn rebind_rejects_a_port_swap_and_return_before_workspace_commit() {
        assert_rebind_rejects_port_swap(|host| host.documents.before_commit.arm()).await;
    }

    #[tokio::test]
    async fn rebind_rejects_a_port_swap_and_return_after_acceptance_before_dispatch() {
        assert_rebind_rejects_port_swap(|host| host.rebind_after_accept.arm()).await;
    }

    async fn assert_rebind_rejects_port_swap(
        arm: impl FnOnce(&HostInner) -> crate::node_test_gates::Gate,
    ) {
        use crate::{test_support::Harness, workspace::WorkspaceService};

        let mut h = Harness::new().await;
        h.host.shutdown().await.unwrap();
        let provider = Arc::new(RebindProvider {
            host: h.host_id.clone(),
            swapped: AtomicBool::new(false),
            opened: AtomicBool::new(false),
        });
        h.host = Host::with_device_provider(
            h.store.clone(),
            h.auth.clone(),
            h.clock.clone(),
            provider.clone(),
        )
        .await
        .unwrap();
        let target = Target {
            host_id: h.host_id.clone(),
            kind: ResourceKind::try_from("workspace").unwrap(),
            id: id("bench"),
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
                    targets: vec![target.clone()],
                    expires_at: None,
                },
            )
            .unwrap();
        let devices = h.host.devices();
        let initial = devices.refresh().await.unwrap();
        assert!(!initial.stale);
        let at = |port: &str| {
            initial
                .devices
                .iter()
                .find(|d| d.system_name == port)
                .unwrap()
        };
        let (selected, previous) = (at("sim-1"), at("sim-2"));
        let workspace = WorkspaceService::new(h.store.clone(), target.id.clone());
        let original = workspace
            .save(
                0.into(),
                WorkspaceDocument {
                    bindings: vec![DeviceBinding {
                        binding_id: id("probe"),
                        host_id: h.host_id.clone(),
                        device_id: previous.device_id.clone(),
                        port_name: Some(previous.system_name.clone()),
                        fingerprint: previous.fingerprint.clone(),
                        configuration: SerialConfiguration::default(),
                        reconnect: ReconnectPolicy::default(),
                    }],
                    ..Default::default()
                },
            )
            .unwrap();
        let request = || {
            let mut call = h.call(
                &target,
                "device.rebind",
                serde_json::json!({
                    "bindingId": "probe", "deviceId": selected.device_id,
                    "expectedDevice": {
                        "systemName": selected.system_name, "fingerprint": selected.fingerprint
                    }
                }),
            );
            call.expected_revision = Some(original.revision);
            call
        };
        let mut gate = arm(&h.host.inner);
        let accepted = h.invoke(request()).await;
        assert_eq!(accepted.state, OperationState::Queued);
        gate.entered().await;
        // A、B 互换端口后换回。最终目录和确认时完全一致，旧确认仍应失效。
        let scans = tokio::time::timeout(std::time::Duration::from_secs(3), async {
            provider.swapped.store(true, Ordering::SeqCst);
            let swapped = devices.refresh().await.unwrap();
            assert!(!swapped.stale);
            assert!(swapped.devices.iter().any(|d| {
                d.system_name == selected.system_name && d.device_id == previous.device_id
            }));
            provider.swapped.store(false, Ordering::SeqCst);
            assert_eq!(devices.refresh().await.unwrap(), initial);
        })
        .await;
        gate.release();
        scans.unwrap();
        let rejected = h.wait(&accepted.operation_id).await;
        assert_eq!(rejected.state, OperationState::Failed, "{rejected:?}");
        assert_eq!(rejected.error.unwrap().code, "REBIND_TARGET_CHANGED");
        assert_eq!(workspace.read().unwrap(), original);
        assert!(!provider.opened.load(Ordering::SeqCst));

        let retry = h.invoke(request()).await;
        let saved = h.wait(&retry.operation_id).await;
        assert_eq!(saved.state, OperationState::Succeeded, "{saved:?}");
        let current = workspace.read().unwrap();
        assert_eq!(current.revision, original.revision.checked_next().unwrap());
        let binding = &current.value.bindings[0];
        assert_eq!(binding.device_id, selected.device_id);
        assert_eq!(binding.port_name.as_ref(), Some(&selected.system_name));
        assert_eq!(binding.fingerprint, selected.fingerprint);
        assert!(!provider.opened.load(Ordering::SeqCst));
        h.host.shutdown().await.unwrap();
    }

    #[tokio::test]
    async fn device_authorization_settles_while_operation_projection_is_busy() {
        use crate::test_support as support;
        let h = support::Harness::new().await;
        let operator = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let target = Target {
            host_id: h.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            id: h.host_id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let projection = h.host.inner.operation_projection.lock().await;
        let call = h.call_as(
            &operator,
            &target,
            "auth.authorize",
            serde_json::json!({
                "clientId":h.actor.client_id(),"permissions":["metadata.read"],"targets":[target],
            }),
        );
        let accepted = h.host.invoke(&operator, call).await.unwrap();
        let completed = tokio::time::timeout(std::time::Duration::from_secs(1), async {
            loop {
                let store = h.store.clone();
                let actor = operator.clone();
                let operation_id = accepted.operation_id.clone();
                let operation =
                    tokio::task::spawn_blocking(move || store.get(&actor, &operation_id))
                        .await
                        .unwrap()
                        .unwrap();
                if operation.state == OperationState::Succeeded {
                    return operation;
                }
                tokio::time::sleep(std::time::Duration::from_millis(5)).await;
            }
        })
        .await;
        drop(projection);
        h.host.shutdown().await.unwrap();
        assert!(
            completed.is_ok(),
            "Serial connection authorization waited for operation-history display"
        );
    }
    #[tokio::test]
    async fn settled_device_owner_retires_while_operation_projection_is_busy() {
        use crate::test_support as support;
        let h = support::Harness::new().await;
        let target = h.open("projection-owner").await;
        let projection = h.host.inner.operation_projection.lock().await;
        let accepted = h
            .invoke(h.call(
                &target,
                "session.tx",
                serde_json::json!({"bytesBase64":"AQ==","writeWaitMs":"100"}),
            ))
            .await;
        let settled = h.wait(&accepted.operation_id).await;
        assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
        assert_eq!(h.write_count(), 1);
        support::until(|| {
            let (pending, admissions) = h.host.inner.sessions.quiesce_pending().unwrap();
            pending.is_empty() && admissions == 0
        })
        .await;
        let retired = tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let finished = {
                    let jobs = h.host.inner.jobs.lock().unwrap();
                    let owner = jobs
                        .handles
                        .iter()
                        .find(|job| {
                            job.operation_id.lock().unwrap().as_ref()
                                == Some(&accepted.operation_id)
                        })
                        .expect("the last admitted device owner is retained");
                    owner.handle.is_finished()
                };
                if finished {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
        })
        .await;
        assert!(
            retired.is_ok(),
            "durably settled device owner still waits for duplicate operation projection"
        );
        let shutdown =
            tokio::time::timeout(std::time::Duration::from_secs(6), h.host.shutdown()).await;
        drop(projection);
        let error = shutdown
            .expect("shutdown retains its existing bounded wait")
            .expect_err("shutdown must await the final operation projection");
        assert_eq!(error.code, "SHUTDOWN_INCOMPLETE");
        let report: ShutdownReport = decode(error.details.as_deref().unwrap()).unwrap();
        assert!(!report.completed);
        assert!(report.unsettled_operation_ids.is_empty(), "{report:?}");
        assert!(report.quarantined_sessions.is_empty(), "{report:?}");
        assert_eq!(report.failures.len(), 1, "{report:?}");
        assert_eq!(report.failures[0].code, "SHUTDOWN_INCOMPLETE");
        assert_eq!(
            report.failures[0].message,
            "Host settlement budget expired before all owners completed"
        );
        tokio::time::timeout(std::time::Duration::from_secs(5), async {
            loop {
                let snapshot = h
                    .host
                    .inner
                    .projections
                    .snapshot(&h.actor, &id("host.operations"))
                    .await
                    .unwrap();
                let snapshot: OperationsSnapshot = decode(&snapshot.state).unwrap();
                if snapshot.items.iter().any(|operation| {
                    operation.operation_id == settled.operation_id
                        && operation.state == settled.state
                        && operation.revision == settled.revision
                }) {
                    break;
                }
                tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            }
        })
        .await
        .expect("the existing projection owner must publish the durable terminal state");
        assert_eq!(
            serde_json::to_value(h.store.get(&h.actor, &settled.operation_id).unwrap()).unwrap(),
            serde_json::to_value(settled).unwrap()
        );
        assert_eq!(h.write_count(), 1);
        h.host.shutdown().await.unwrap();
    }
    #[tokio::test]
    async fn empty_runtime_does_not_publish_catalog_changes_on_shutdown() {
        let h = crate::test_support::Harness::new().await;
        let changes = h.host.inner.registry.runtime.subscribe();
        h.host.shutdown().await.unwrap();
        assert!(!changes.has_changed().unwrap());
    }

    #[tokio::test]
    async fn saturated_normal_operations_preserve_cancel_close_release_and_shutdown() {
        use crate::test_support as support;
        for stop in ["operation.cancel", "session.close", "lease.release"] {
            let h = support::Harness::new().await;
            let mut targets = vec![];
            let mut leases = vec![];
            for name in ["capacity-a", "capacity-b"] {
                let target = h.open(name).await;
                let op = h
                    .invoke(h.call(
                        &target,
                        "lease.acquire",
                        serde_json::json!({"kind":"exclusive","ttlMs":"30000"}),
                    ))
                    .await;
                eprintln!(
                    "saturated stage=lease_evidence stop={stop} device={name} operation={}",
                    op.operation_id
                );
                let wait_started = std::time::Instant::now();
                let waited = tokio::time::timeout(std::time::Duration::from_secs(5), async {
                    while h
                        .store
                        .get(&h.actor, &op.operation_id)
                        .unwrap()
                        .result
                        .is_none()
                    {
                        tokio::time::sleep(std::time::Duration::from_millis(2)).await;
                    }
                })
                .await;
                if waited.is_err() {
                    eprintln!(
                        "saturated timeout stage=lease_evidence stop={stop} device={name} elapsed={:?} operation={:?}",
                        wait_started.elapsed(),
                        h.store.get(&h.actor, &op.operation_id)
                    );
                }
                waited.unwrap();
                let Some(ActionResult::Lease(lease)) =
                    h.store.get(&h.actor, &op.operation_id).unwrap().result
                else {
                    panic!()
                };
                targets.push(target);
                leases.push(lease);
            }
            let mut queued = vec![];
            for index in 0..222 {
                queued.push(
                    h.invoke(h.call(
                        &targets[index % 2],
                        "session.tx",
                        serde_json::json!({"bytesBase64":"AQ==","writeWaitMs":"100"}),
                    ))
                    .await,
                );
            }
            let ordinary = h
                .host
                .invoke(
                    &h.actor,
                    h.call(
                        &targets[0],
                        "session.tx",
                        serde_json::json!({"bytesBase64":"AQ==","writeWaitMs":"100"}),
                    ),
                )
                .await;
            let (target, params) = match stop {
                "operation.cancel" => (
                    Target {
                        host_id: h.host_id.clone(),
                        kind: ResourceKind::try_from("operation").unwrap(),
                        id: queued[0].operation_id.clone(),
                        session_id: None,
                        session_epoch: None,
                    },
                    serde_json::json!({"reason":"user"}),
                ),
                "lease.release" => (
                    targets[0].clone(),
                    serde_json::json!({"leaseId":leases[0].lease_id}),
                ),
                _ => (targets[0].clone(), serde_json::json!({})),
            };
            let stopping = h.host.invoke(&h.actor, h.call(&target, stop, params)).await;
            assert!(
                matches!(ordinary,Err(ref error) if error.code=="HOST_BUSY"),
                "ordinary accepted while all normal slots occupied: {stop}"
            );
            assert!(
                stopping.is_ok(),
                "stop admission failed: {stop}: {stopping:?}"
            );
            let stopping = stopping.unwrap();
            let mut operation_ids = leases
                .iter()
                .map(|lease| lease.owner_operation_id.clone())
                .collect::<Vec<_>>();
            operation_ids.extend(
                queued
                    .iter()
                    .map(|operation| operation.operation_id.clone()),
            );
            operation_ids.push(stopping.operation_id);
            tokio::time::timeout(std::time::Duration::from_secs(60), async {
                h.store.trace_requests(true);
                let shutdown_started = std::time::Instant::now();
                eprintln!("saturated stage=shutdown_begin stop={stop} at={shutdown_started:?}");
                let mut shutdown = h.host.shutdown().await;
                // 满载时取证可能先于关停报告超时。等同一存储队列越过读请求后，
                // 在原有总时限内重试一次，仍检查每一份回执及实际清理结果。
                if let Err(error) = &shutdown
                    && let Some(JsonValue::Object(cause)) =
                        error.details.as_deref().and_then(|details| details.get("cause"))
                {
                    let cause: HostError = decode(cause).unwrap();
                    assert_eq!(error.code, "SHUTDOWN_INCOMPLETE");
                    assert!(error.retryable);
                    assert_eq!(cause.code, "SHUTDOWN_INCOMPLETE");
                    assert!(cause.retryable);
                    assert_eq!(
                        cause.message,
                        "Reading retained operation evidence exceeded the shutdown budget"
                    );
                    let store = h.store.clone();
                    let actor = h.actor.clone();
                    let id = operation_ids[0].clone();
                    blocking(move || store.get(&actor, &id)).await.unwrap();
                    shutdown = h.host.shutdown().await;
                }
                h.store.trace_requests(false);
                let (pending, admissions) = h.host.inner.sessions.quiesce_pending().unwrap();
                let jobs = h
                    .host
                    .inner
                    .jobs
                    .lock()
                    .unwrap()
                    .handles
                    .iter()
                    .map(|job| {
                        (
                            job.operation_id.lock().unwrap().clone(),
                            job.handle.is_finished(),
                        )
                    })
                    .collect::<Vec<_>>();
                eprintln!(
                    "saturated stage=shutdown_return stop={stop} elapsed={:?} pending={pending:?} admissions={admissions} jobs={jobs:?}",
                    shutdown_started.elapsed()
                );
                if let Err(error) = shutdown {
                    assert_eq!(error.code, "SHUTDOWN_INCOMPLETE");
                    assert!(error.retryable);
                    let report: ShutdownReport = decode(error.details.as_deref().unwrap()).unwrap();
                    assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
                    assert!(!report.completed);
                    assert!(report.excluded_operation_id.is_none());
                    assert!(report.quarantined_sessions.is_empty(), "{report:?}");
                    assert!(!report.failures.is_empty(), "{report:?}");
                    for failure in &report.failures {
                        assert_eq!(failure.code, "SHUTDOWN_INCOMPLETE", "{report:?}");
                        assert!(failure.retryable, "{report:?}");
                    }
                    assert_eq!(admissions, 0, "accepted calls still awaiting admission");
                    assert!(
                        report
                            .unsettled_operation_ids
                            .iter()
                            .all(|id| operation_ids.contains(id)),
                        "{report:?}"
                    );
                    let reported = |id: &Id| {
                        report.unsettled_operation_ids.contains(id)
                            || report.evidence_refs.iter().any(|reference| {
                                reference.host_id == h.host_id
                                    && reference.kind.as_str() == "operation"
                                    && &reference.id == id
                            })
                    };
                    for id in &pending {
                        assert!(operation_ids.contains(id), "unowned token: {id}");
                        assert!(reported(id), "unreported token: {id}: {report:?}");
                    }
                    for (id, finished) in &jobs {
                        if !finished {
                            let id = id.as_ref().expect("accepted owner has an operation");
                            assert!(operation_ids.contains(id), "unowned job: {id}");
                            assert!(reported(id), "unreported owner: {id}: {report:?}");
                        }
                    }
                    // Preserve the narrower case where durable evidence is
                    // already terminal but later cleanup has not completed.
                    if report.unsettled_operation_ids.is_empty() {
                        assert_eq!(report.failures.len(), 1, "{report:?}");
                        assert_eq!(
                            report.failures[0].message,
                            "Host settlement budget expired before all owners completed"
                        );
                    }
                    // A bounded barrier may expire while these real owners are
                    // finishing. Retry only after they actually retire.
                    eprintln!("saturated stage=owner_retirement stop={stop}");
                    let wait_started = std::time::Instant::now();
                    let retirement_budget = std::time::Duration::from_secs(60)
                        .saturating_sub(shutdown_started.elapsed());
                    let waited = tokio::time::timeout(retirement_budget, async {
                        loop {
                            let (pending, admissions) =
                                h.host.inner.sessions.quiesce_pending().unwrap();
                            if pending.is_empty()
                                && admissions == 0
                                && h.host
                                    .inner
                                    .jobs
                                    .lock()
                                    .unwrap()
                                    .handles
                                    .iter()
                                    .all(|job| job.handle.is_finished())
                            {
                                break;
                            }
                            tokio::time::sleep(std::time::Duration::from_millis(2)).await;
                        }
                    })
                    .await;
                    if waited.is_err() {
                        let (pending, admissions) =
                            h.host.inner.sessions.quiesce_pending().unwrap();
                        let jobs = h
                            .host
                            .inner
                            .jobs
                            .lock()
                            .unwrap()
                            .handles
                            .iter()
                            .map(|job| {
                                (
                                    job.operation_id.lock().unwrap().clone(),
                                    job.handle.is_finished(),
                                )
                            })
                            .collect::<Vec<_>>();
                        let mut ids = pending.clone();
                        for (id, finished) in &jobs {
                            if !finished
                                && let Some(id) = id
                                && !ids.contains(id)
                            {
                                ids.push(id.clone());
                            }
                        }
                        let operations = ids
                            .iter()
                            .map(|id| h.store.get(&h.actor, id))
                            .collect::<Vec<_>>();
                        eprintln!(
                            "saturated timeout stage=owner_retirement stop={stop} elapsed={:?} pending={pending:?} admissions={admissions} jobs={jobs:?} operations={operations:?} first_report={report:?}",
                            wait_started.elapsed()
                        );
                    }
                    waited.unwrap();
                }
                let before = operation_ids
                    .iter()
                    .map(|id| h.store.get(&h.actor, id).unwrap())
                    .collect::<Vec<_>>();
                let writes = h.write_count();
                // Inspect the final barrier only after actual owner retirement;
                // its original budget must still produce complete evidence.
                let report = h.host.quiesce(ShutdownMode::CancelAndSettle).await.unwrap();
                assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
                assert!(report.completed, "{report:?}");
                assert!(report.excluded_operation_id.is_none());
                assert!(report.unsettled_operation_ids.is_empty(), "{report:?}");
                assert!(report.quarantined_sessions.is_empty(), "{report:?}");
                assert!(report.failures.is_empty(), "{report:?}");
                assert_eq!(report.evidence_refs.len(), operation_ids.len());
                for operation in &before {
                    assert!(operation.result.is_some());
                    assert!(!matches!(
                        operation.state,
                        OperationState::Queued
                            | OperationState::Running
                            | OperationState::CancelRequested
                    ));
                    assert!(
                        report.evidence_refs.contains(&ObjectRef {
                            host_id: h.host_id.clone(),
                            kind: ResourceKind::try_from("operation").unwrap(),
                            id: operation.operation_id.clone(),
                            revision: Some(operation.revision),
                        }),
                        "{report:?}"
                    );
                }
                // Successful process teardown requires a completed report.
                h.host.shutdown().await.unwrap();
                assert_eq!(h.write_count(), writes, "retry dispatched new backend work");
                for operation in before {
                    assert_eq!(
                        serde_json::to_value(
                            h.store.get(&h.actor, &operation.operation_id).unwrap()
                        )
                        .unwrap(),
                        serde_json::to_value(operation).unwrap()
                    );
                }
            })
            .await
            .unwrap();
            assert!(h.probe.closes.load(std::sync::atomic::Ordering::SeqCst) >= 2);
            for target in targets {
                let session = h.host.devices().session(&target).unwrap();
                assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
            }
            assert_eq!(
                h.probe
                    .close_calls
                    .load(std::sync::atomic::Ordering::SeqCst),
                2
            );
        }
    }
    #[tokio::test]
    async fn cancelled_waiter_does_not_release_instance_lock_before_owned_admission_settles() {
        owned_admission_shutdown(false, false).await;
    }
    #[tokio::test]
    async fn listener_error_does_not_release_instance_lock_before_owned_admission_settles() {
        owned_admission_shutdown(true, false).await;
    }
    #[tokio::test]
    async fn shutdown_action_waits_for_owned_jobs_before_releasing_instance_lock() {
        owned_admission_shutdown(false, true).await;
    }
    #[tokio::test]
    async fn terminal_size_requires_local_control_even_with_device_modify() {
        let h = crate::test_support::Harness::new().await;
        let target = h.open("terminal-size-control").await;
        let params = ActionCheckParams {
            action_id: id("session.terminalSize"),
            params: object(serde_json::json!({"kind": "probe"})).unwrap(),
        };
        let mut mcp = h.actor.clone();
        mcp.observe_as_mcp();
        for (actor, browser, allowed) in [
            (&h.actor, false, true),
            (&h.actor, true, false),
            (&mcp, false, false),
        ] {
            let check = h
                .host
                .check_action_connected(actor, &target, params.clone(), browser)
                .await
                .unwrap();
            assert_eq!(check.allowed, allowed);
        }
        let mut call = h.call(
            &target,
            "session.terminalSize",
            serde_json::json!({"kind":"probe"}),
        );
        call.expected_revision = Some(1.into());
        let error = h.host.invoke(&mcp, call).await.unwrap_err();
        assert_eq!(error.code, "PERMISSION_DENIED");
    }

    #[tokio::test]
    async fn shutdown_rejects_ordinary_actor_and_settlement_failure_never_signals_stop() {
        let h = crate::test_support::Harness::new().await;
        let target = Target {
            host_id: h.host_id.clone(),
            id: h.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            session_id: None,
            session_epoch: None,
        };
        let call = h.call(&target, "host.shutdown", serde_json::json!({}));
        assert!(
            matches!(h.host.invoke(&h.actor, call.clone()).await, Err(error) if error.code == "PERMISSION_DENIED")
        );
        let actor = h
            .auth
            .authenticate_user_control(
                &id("operator"),
                &ContextToken::try_from("test-user-control").unwrap(),
            )
            .unwrap();
        let connection =
            rusqlite::Connection::open(h.dir.path().join("host-v0/state.sqlite3")).unwrap();
        connection.execute_batch("CREATE TRIGGER reject_shutdown_terminal BEFORE UPDATE ON operations WHEN NEW.terminal=1 BEGIN SELECT RAISE(ABORT, 'injected terminal failure'); END;").unwrap();
        let mut call = call;
        call.actor_id = actor.id().clone();
        call.request_context = h.store.issue_context(&actor).unwrap().token;
        let accepted = h.host.invoke(&actor, call).await.unwrap();
        crate::test_support::until(|| {
            h.host
                .inner
                .jobs
                .lock()
                .unwrap()
                .handles
                .iter()
                .filter(|job| {
                    job.operation_id.lock().unwrap().as_ref() == Some(&accepted.operation_id)
                })
                .all(|job| job.handle.is_finished())
        })
        .await;
        assert_eq!(
            h.store.get(&actor, &accepted.operation_id).unwrap().state,
            OperationState::Running
        );
        assert!(!*h.host.inner.stop_requested.borrow());
        let error = h.host.shutdown().await.unwrap_err();
        assert_eq!(error.code, "SHUTDOWN_INCOMPLETE");
        let report: ShutdownReport = decode(error.details.as_deref().unwrap()).unwrap();
        assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
        assert!(!report.completed);
        assert!(report.excluded_operation_id.is_none());
        assert_eq!(
            report.unsettled_operation_ids,
            vec![accepted.operation_id.clone()]
        );
        assert!(report.quarantined_sessions.is_empty());
        assert!(report.evidence_refs.is_empty());
        assert!(report.failures.is_empty());
        assert!(h.host.inner.jobs.lock().unwrap().handles.is_empty());
        assert_eq!(h.probe.closes.load(std::sync::atomic::Ordering::SeqCst), 0);
        assert_eq!(
            h.store.get(&actor, &accepted.operation_id).unwrap().state,
            OperationState::Running
        );
        assert!(!*h.host.inner.stop_requested.borrow());
    }
    async fn owned_admission_shutdown(listener_error: bool, action_shutdown: bool) {
        let dir =
            tempfile::tempdir_in(std::fs::canonicalize(std::env::temp_dir()).unwrap()).unwrap();
        let mut server = HostServer::bind(dir.path()).await.unwrap();
        if listener_error {
            server.accept_error = Some(HostError::new(
                "TEST_ACCEPT_ERROR",
                "Injected listener failure",
            ));
        }
        let store = server.store();
        let auth = server.auth();
        let secret =
            serial_workbench_ipc::read_secret(&dir.path().join("host-v0/user-control.secret"))
                .unwrap()
                .unwrap();
        let secret = ContextToken::try_from(std::str::from_utf8(&secret).unwrap()).unwrap();
        let actor = auth
            .authenticate_user_control(&id("operator"), &secret)
            .unwrap();
        auth.authenticate(&id("recipient"), None).unwrap();
        let identity = store.identity().unwrap();
        let target = Target {
            host_id: identity.host_id.clone(),
            id: identity.host_id.clone(),
            kind: ResourceKind::try_from("host").unwrap(),
            session_id: None,
            session_epoch: None,
        };
        let call=Call {protocol_version:ProtocolVersion::V1_0,host_id:identity.host_id,instance_epoch:identity.instance_epoch,actor_id:actor.id().clone(),request_id:RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),request_context:store.issue_context(&actor).unwrap().token,action_id:id("auth.authorize"),target:target.clone(),params:object(serde_json::json!({"clientId":"recipient","permissions":["content.read"],"targets":[target]})).unwrap(),reveal_target:BuiltinAction::Authorize.spec().reveal_target.clone(),expected_revision:None,lease_id:None,execution_mode:None,workspace_startup:None};
        let selector = OperationGetParams::ByRequest {
            actor_id: actor.id().clone(),
            request_id: call.request_id.clone(),
            request_context: call.request_context.clone(),
        };
        let mut shutdown_call = call.clone();
        shutdown_call.action_id = id("host.shutdown");
        shutdown_call.params = JsonObject::new();
        shutdown_call.request_id =
            RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
        let host = Host::new(store.clone(), auth).await.unwrap();
        let (entered, wait_entered) = oneshot::channel();
        let (release, held) = oneshot::channel();
        *host.inner.admission_gate.lock().unwrap() = Some((entered, held));
        let invoke_host = host.clone();
        let invoke_actor = actor.clone();
        let waiter = tokio::spawn(async move { invoke_host.invoke(&invoke_actor, call).await });
        wait_entered.await.unwrap();
        waiter.abort();
        let _ = waiter.await;
        let (stop, done) = oneshot::channel();
        let service = host.clone();
        let running = tokio::spawn(async move {
            server
                .serve_until(Arc::new(service), async {
                    let _ = done.await;
                })
                .await
        });
        let shutdown_operation = if action_shutdown {
            Some(host.invoke(&actor, shutdown_call).await.unwrap())
        } else {
            None
        };
        if !listener_error && !action_shutdown {
            stop.send(()).unwrap();
        }
        // 关闭标记是确定性的同步证据；不是依赖睡眠推测已开始关闭。
        tokio::time::timeout(std::time::Duration::from_secs(3), async {
            loop {
                if host.inner.jobs.lock().unwrap().closing || running.is_finished() {
                    break;
                }
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert!(!running.is_finished());
        assert!(matches!(InstanceGuard::acquire(dir.path()),Err(error) if error.code=="HOST_BUSY"));
        release.send(()).unwrap();
        let result = running.await.unwrap();
        if listener_error {
            assert!(
                matches!(result, Err(error) if error.code == "TEST_ACCEPT_ERROR" && error.message == "Injected listener failure")
            );
        } else {
            result.unwrap();
        }
        assert_eq!(
            store.get_selected(&actor, &selector).unwrap().state,
            OperationState::Succeeded
        );
        if let Some(operation) = shutdown_operation {
            let operation = store.get(&actor, &operation.operation_id).unwrap();
            assert_eq!(operation.state, OperationState::Succeeded);
            assert!(matches!(
                operation.result,
                Some(ActionResult::ShutdownRequested(_))
            ));
        }
        assert!(InstanceGuard::acquire(dir.path()).is_ok());
    }
}
