//! Window-scoped accounting for WebView deliveries. The bridge module is registered by root.
pub(crate) mod browser_access;
mod client_effects;
pub(crate) use client_effects::UpdatePreparation;
mod connect_device;
pub(crate) mod credential_intent;
pub(crate) mod document_intents;
pub(crate) mod firmware;
pub(crate) mod lan;
mod local_control;
pub(crate) mod node_intents;
mod pending_frames;
mod platform_effects;
mod read_requests;
pub(crate) mod script_intent;
pub(crate) mod session_takeover;
pub(crate) mod virtual_serial_pairs;
use pending_frames::PendingFrames;
use serial_workbench_core::{HostError, HostResult, Id, LanRoute, RpcReply, RpcResult, U64};
pub(crate) use serial_workbench_ipc::identity::new_request_id as local_request_id;
use std::collections::{HashMap, VecDeque};

pub(crate) fn reply_result(reply: RpcReply) -> HostResult<RpcResult> {
    match reply {
        RpcReply::Success { result, .. } => Ok(*result),
        RpcReply::Failure { error, .. } => Err(error),
    }
}

#[derive(
    Clone, Copy, Debug, PartialEq, Eq, Hash, serde::Deserialize, serde::Serialize, specta::Type,
)]
#[serde(rename_all = "lowercase")]
pub(crate) enum DeliveryStream {
    Data,
    Lifecycle,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub(crate) struct DeliveryKey {
    pub generation: u64,
    pub subscription_id: Id,
    pub stream: DeliveryStream,
}

#[derive(Default)]
struct DeliveryEntries {
    sent: u64,
    acknowledged: u64,
    pending: VecDeque<(usize, bool)>,
    closed: bool,
}

pub(crate) struct DeliveryLedger {
    max_items: usize,
    max_bytes: usize,
    items: usize,
    bytes: usize,
    terminal_inflight: bool,
    entries: HashMap<DeliveryKey, DeliveryEntries>,
    changed: tokio::sync::watch::Sender<()>,
}

impl DeliveryLedger {
    fn new(max_items: usize, max_bytes: usize) -> Self {
        Self {
            max_items,
            max_bytes,
            items: 0,
            bytes: 0,
            terminal_inflight: false,
            entries: HashMap::new(),
            changed: tokio::sync::watch::channel(()).0,
        }
    }
    fn reserve(&mut self, key: &DeliveryKey, bytes: usize) -> HostResult<u64> {
        if self.items >= self.max_items || bytes > self.max_bytes.saturating_sub(self.bytes) {
            return Err(HostError::new(
                "HOST_BUSY",
                "Window delivery capacity exhausted",
            ));
        }
        let entries = self.entries.entry(key.clone()).or_default();
        if entries.closed {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Delivery stream is closed",
            ));
        }
        let ordinal = entries
            .sent
            .checked_add(1)
            .ok_or_else(|| HostError::new("COUNTER_EXHAUSTED", "Delivery counter exhausted"))?;
        entries.sent = ordinal;
        entries.pending.push_back((bytes, false));
        self.items += 1;
        self.bytes += bytes;
        Ok(ordinal)
    }
    fn acknowledge(&mut self, key: &DeliveryKey, ordinal: u64) -> HostResult<()> {
        let previous_items = self.items;
        let entries = self
            .entries
            .get_mut(key)
            .ok_or_else(|| HostError::new("INVALID_ARGUMENT", "Unknown delivery stream"))?;
        if ordinal > entries.sent {
            return Err(HostError::new(
                "INVALID_ARGUMENT",
                "Delivery acknowledgement is ahead of sent data",
            ));
        }
        while entries.acknowledged < ordinal {
            let (bytes, terminal) = entries
                .pending
                .pop_front()
                .expect("pending delivery accounting");
            entries.acknowledged += 1;
            self.items -= 1;
            self.bytes -= bytes;
            if terminal {
                self.terminal_inflight = false;
            }
        }
        if entries.closed && entries.pending.is_empty() {
            self.entries.remove(key);
        }
        if self.items != previous_items {
            self.changed.send_replace(());
        }
        Ok(())
    }
    fn close(&mut self, key: &DeliveryKey) {
        if let Some(entries) = self.entries.get_mut(key) {
            entries.closed = true;
            if entries.pending.is_empty() {
                self.entries.remove(key);
            }
        }
        self.changed.send_replace(());
    }
    #[cfg(test)]
    fn pending(&self) -> (usize, usize) {
        (self.items, self.bytes)
    }
    fn reserve_terminal(&mut self, key: &DeliveryKey, bytes: usize) -> HostResult<()> {
        if self.terminal_inflight {
            return Err(HostError::new(
                "HOST_BUSY",
                "Terminal delivery capacity exhausted",
            ));
        }
        let entries = self.entries.entry(key.clone()).or_default();
        entries.sent = entries
            .sent
            .checked_add(1)
            .ok_or_else(|| HostError::new("COUNTER_EXHAUSTED", "Delivery counter exhausted"))?;
        entries.pending.push_back((bytes, true));
        self.items += 1;
        self.bytes += bytes;
        self.terminal_inflight = true;
        Ok(())
    }
}

#[cfg(test)]
#[path = "host_bridge/tests.rs"]
mod tests;

#[derive(Clone, serde::Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DesktopAttachment {
    pub(crate) attachment: serial_workbench_core::AttachResult,
    pub(crate) generation: serial_workbench_core::U64,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(type = LanRoute, optional)]
    pub(crate) lan_route: Option<LanRoute>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[specta(type = serial_workbench_core::NodeRuntimePlatform, optional)]
    pub(crate) local_host_platform: Option<serial_workbench_core::NodeRuntimePlatform>,
}

fn local_host_platform(is_lan: bool) -> Option<serial_workbench_core::NodeRuntimePlatform> {
    use serial_workbench_core::NodeRuntimePlatform;
    if is_lan {
        return None;
    }
    match std::env::consts::OS {
        "windows" => Some(NodeRuntimePlatform::Win32),
        "linux" => Some(NodeRuntimePlatform::Linux),
        "macos" => Some(NodeRuntimePlatform::Darwin),
        _ => None,
    }
}

#[derive(Clone)]
struct SelectedLanRoute {
    route: LanRoute,
    actor_id: Id,
}

enum AttachSelection {
    Current,
    Local,
    Switch {
        generation: Option<U64>,
        route: Option<LanRoute>,
        authorize_desktop: bool,
    },
}

type CatalogNotifier = std::sync::Arc<
    dyn Fn(&str, serial_workbench_core::U64, serial_workbench_core::U64) + Send + Sync,
>;

#[derive(Clone)]
pub(crate) struct DesktopHostBridge {
    profile: std::path::PathBuf,
    inner: std::sync::Arc<tokio::sync::Mutex<BridgeState>>,
    initialization: std::sync::Arc<tokio::sync::Mutex<()>>,
    instances: std::sync::Arc<std::sync::Mutex<WindowInstances>>,
    delivery_limits: (usize, usize),
    catalog_notifier: Option<CatalogNotifier>,
}

#[derive(Default)]
struct BridgeState {
    next_generation: u64,
    windows: HashMap<String, BridgeWindow>,
    lan_windows: HashMap<String, BridgeWindow>,
    ledgers: WindowLedgers,
    lan_ledgers: WindowLedgers,
}

type WindowLedgers = HashMap<String, (u64, std::sync::Arc<std::sync::Mutex<DeliveryLedger>>)>;

impl BridgeState {
    fn windows_for_route(&self, lan: bool) -> &HashMap<String, BridgeWindow> {
        if lan {
            &self.lan_windows
        } else {
            &self.windows
        }
    }

    fn windows_for_route_mut(&mut self, lan: bool) -> &mut HashMap<String, BridgeWindow> {
        if lan {
            &mut self.lan_windows
        } else {
            &mut self.windows
        }
    }

    fn ledgers_for_route_mut(&mut self, lan: bool) -> &mut WindowLedgers {
        if lan {
            &mut self.lan_ledgers
        } else {
            &mut self.ledgers
        }
    }

    fn connection(&self, window: &str, generation: u64) -> Option<&BridgeWindow> {
        [&self.windows, &self.lan_windows]
            .into_iter()
            .find_map(|connections| {
                connections
                    .get(window)
                    .filter(|connection| connection.generation == generation)
            })
    }

    fn remove_generation(&mut self, window: &str, generation: u64) -> Option<BridgeWindow> {
        let lan = self.connection(window, generation)?.lan_route.is_some();
        self.windows_for_route_mut(lan).remove(window)
    }

    fn generation_in_slot(&self, window: &str, instance: u64, lan: bool) -> Option<u64> {
        self.windows_for_route(lan)
            .get(window)
            .filter(|connection| connection.instance == instance)
            .map(|connection| connection.generation)
    }
}

pub(crate) struct CurrentGeneration {
    state: tokio::sync::OwnedMutexGuard<BridgeState>,
}

#[derive(Default)]
struct WindowInstances {
    next: u64,
    active: HashMap<String, u64>,
    identities: HashMap<String, usize>,
    closed: HashMap<String, tokio::sync::watch::Sender<bool>>,
    lan_routes: HashMap<String, SelectedLanRoute>,
}
impl WindowInstances {
    fn new() -> Self {
        Self::default()
    }
    fn create(&mut self, window: &str) -> u64 {
        self.next = self.next.checked_add(1).expect("window instance counter");
        if let Some(previous) = self.closed.remove(window) {
            previous.send_replace(true);
        }
        let (closed, _) = tokio::sync::watch::channel(false);
        self.closed.insert(window.to_owned(), closed);
        self.active.insert(window.to_owned(), self.next);
        self.identities.remove(window);
        self.lan_routes.remove(window);
        self.next
    }
    fn destroy(&mut self, window: &str, instance: u64) {
        if self.current(window, instance) {
            self.active.remove(window);
            self.identities.remove(window);
            self.lan_routes.remove(window);
            if let Some(closed) = self.closed.remove(window) {
                closed.send_replace(true);
            }
        }
    }
    fn current(&self, window: &str, instance: u64) -> bool {
        self.active.get(window) == Some(&instance)
    }
    fn subscribe_closed(
        &self,
        window: &str,
        instance: u64,
    ) -> Option<tokio::sync::watch::Receiver<bool>> {
        self.current(window, instance)
            .then(|| self.closed.get(window).map(|closed| closed.subscribe()))
            .flatten()
    }
    fn resolve(&self, window: &str, identity: usize) -> Option<u64> {
        if self.identities.get(window).copied() != Some(identity) {
            return None;
        }
        self.active.get(window).copied()
    }
    fn replace_document(&mut self, window: &str, identity: usize) -> Option<u64> {
        let previous = self.resolve(window, identity)?;
        self.create(window);
        self.identities.insert(window.to_owned(), identity);
        Some(previous)
    }
}
struct BridgeWindow {
    instance: u64,
    generation: u64,
    view_generation_end: tokio::sync::watch::Sender<()>,
    client: std::sync::Arc<serial_workbench_client::HostClient>,
    control: std::sync::Arc<serial_workbench_client::HostClient>,
    lan_route: Option<LanRoute>,
    raw: std::sync::Arc<tokio::sync::Mutex<Option<std::sync::Arc<RawLink>>>>,
    subscriptions: std::sync::Arc<std::sync::Mutex<Subscriptions>>,
    pump: tokio::task::JoinHandle<()>,
    effects_pump: Option<tokio::task::JoinHandle<()>>,
    effects_registration: Option<serial_workbench_core::ClientRegistration>,
}
struct Subscription {
    query: serial_workbench_core::Query,
    channel: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
}
struct RawLink {
    connection: std::sync::Arc<serial_workbench_client::RawConnection>,
    subscriptions: std::sync::Arc<std::sync::Mutex<RawSubscriptions>>,
    pump: tokio::task::JoinHandle<()>,
}
impl Drop for RawLink {
    fn drop(&mut self) {
        self.pump.abort();
    }
}
struct RawSubscription {
    query: serial_workbench_core::Query,
    channel: tauri::ipc::Channel<serial_workbench_core::RawBatch>,
    lifecycle: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
}
struct RawSubscriptions {
    active: HashMap<Id, RawSubscription>,
    setups: std::sync::Arc<std::sync::Mutex<PendingFrames>>,
    ledger: std::sync::Arc<std::sync::Mutex<DeliveryLedger>>,
    failed: bool,
}
struct Subscriptions {
    active: HashMap<Id, Subscription>,
    setups: std::sync::Arc<std::sync::Mutex<PendingFrames>>,
    ledger: std::sync::Arc<std::sync::Mutex<DeliveryLedger>>,
    failed: bool,
}
impl Drop for BridgeWindow {
    fn drop(&mut self) {
        self.pump.abort();
        if let Some(pump) = &self.effects_pump {
            pump.abort();
        }
    }
}

impl BridgeWindow {
    fn attachment(&self) -> DesktopAttachment {
        DesktopAttachment {
            attachment: self.client.attachment().clone(),
            generation: self.generation.into(),
            lan_route: self.lan_route.clone(),
            local_host_platform: local_host_platform(self.lan_route.is_some()),
        }
    }

    async fn stop(mut self) {
        self.pump.abort();
        let _ = (&mut self.pump).await;
        if let Some(pump) = self.effects_pump.take() {
            pump.abort();
            let _ = pump.await;
        }
        let _ = self.client.close().await;
        let _ = self.control.close().await;
        let raw = self.raw.lock().await.take();
        if let Some(link) = raw {
            let _ = link.connection.close().await;
        }
    }
}

fn native_window_identity(window: &tauri::WebviewWindow) -> usize {
    use tauri::Manager;
    let table = window.resources_table();
    std::ptr::from_ref(&*table) as usize
}

impl DesktopHostBridge {
    pub(crate) async fn settings_attachment_for_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<serial_workbench_core::AttachResult> {
        self.attachment_at_generation(window, generation).await
    }

    pub(crate) fn can_close_window_instance(&self, window: &str, instance: u64) -> bool {
        self.instances
            .lock()
            .expect("window instances")
            .current(window, instance)
    }
    async fn start_effects(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        executor: std::sync::Arc<dyn platform_effects::PlatformEffectExecutor>,
    ) -> HostResult<serial_workbench_core::ClientRegistration> {
        use serial_workbench_core::*;
        let _initialization = self.initialization.lock().await;
        let (control, instance) = {
            let state = self.inner.lock().await;
            let connected = state
                .windows
                .get(window)
                .filter(|entry| {
                    entry.generation == generation.get()
                        && self
                            .instances
                            .lock()
                            .expect("window instances")
                            .current(window, entry.instance)
                })
                .ok_or_else(|| {
                    HostError::new("EPOCH_MISMATCH", "Window Host connection changed")
                })?;
            if connected.lan_route.is_some() {
                return Err(local_control_only());
            }
            if let Some(registration) = &connected.effects_registration {
                return Ok(registration.clone());
            }
            (connected.control.clone(), connected.instance)
        };
        let reply = control
            .request(RpcRequest::ClientRegister(ClientRegisterParams {
                generation,
                capabilities: executor.capabilities(),
            }))
            .await?;
        let registration = match reply {
            RpcReply::Success { result, .. } => match *result {
                RpcResult::ClientRegistration(value) => value,
                _ => return Err(HostError::new("INTERNAL", "Invalid registration response")),
            },
            RpcReply::Failure { error, .. } => return Err(error),
        };
        let mut state = self.inner.lock().await;
        let entry = state
            .windows
            .get_mut(window)
            .filter(|entry| {
                entry.generation == generation.get()
                    && entry.instance == instance
                    && entry.effects_pump.is_none()
                    && self
                        .instances
                        .lock()
                        .expect("window instances")
                        .current(window, instance)
            })
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window Host connection changed"))?;
        let registered = registration.clone();
        let instances = self.instances.clone();
        let label = window.to_owned();
        let pump = tokio::spawn(async move {
            let attachment = control.attachment().clone();
            let mut inbox = self::client_effects::EffectInbox::new(256, 4 * 1024 * 1024);
            while let Ok(Some(frame)) = control.next_event().await {
                let IpcMessage::ClientEffect { request } = frame.body else {
                    continue;
                };
                if !instances
                    .lock()
                    .expect("window instances")
                    .current(&label, instance)
                {
                    break;
                }
                if self::client_effects::validate_delivery(
                    &attachment.host_id,
                    attachment.instance_epoch,
                    &registered,
                    &request,
                )
                .is_err()
                {
                    continue;
                }
                if inbox.push(*request).is_err() {
                    let _ = control.close().await;
                    break;
                }
                let Some(request) = inbox.pop() else { continue };
                let preparation = matches!(
                    request.action,
                    ClientEffectAction::UpdaterInstallPrepared {}
                )
                .then(|| {
                    let instances = instances.clone();
                    let label = label.clone();
                    UpdatePreparation {
                        control: control.clone(),
                        delivery: ClientUpdatePreparation {
                            host_id: request.host_id.clone(),
                            instance_epoch: request.instance_epoch,
                            client_target_id: request.client_target_id.clone(),
                            generation: request.generation,
                            delivery_id: request.delivery_id.clone(),
                        },
                        window_is_current: Box::new(move || {
                            instances
                                .lock()
                                .expect("window instances")
                                .current(&label, instance)
                        }),
                    }
                });
                let outcome = match executor
                    .execute(request.action.clone(), preparation)
                    .await
                    .and_then(|result| {
                        result.validate_for(request.action.capability())?;
                        Ok(result)
                    }) {
                    Ok(result) => ClientEffectOutcome::Succeeded { result },
                    Err(error) => ClientEffectOutcome::Failed { error },
                };
                if !instances
                    .lock()
                    .expect("window instances")
                    .current(&label, instance)
                {
                    break;
                }
                let receipt = ClientEffectReceipt {
                    host_id: request.host_id,
                    instance_epoch: request.instance_epoch,
                    client_target_id: request.client_target_id,
                    generation: request.generation,
                    delivery_id: request.delivery_id,
                    outcome,
                };
                if control
                    .request(RpcRequest::ClientReceipt(ClientReceiptSubmission::Effect(
                        Box::new(receipt),
                    )))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            inbox.close();
        });
        entry.effects_pump = Some(pump);
        entry.effects_registration = Some(registration.clone());
        Ok(registration)
    }
    pub(crate) async fn window_instance_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<u64> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let state = self.inner.lock().await;
        let connected = state
            .connection(window, generation.get())
            .filter(|connected| {
                self.instances
                    .lock()
                    .expect("window instances")
                    .current(window, connected.instance)
            })
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window Host connection changed"))?;
        if !self
            .instances
            .lock()
            .expect("window instances")
            .current(window, connected.instance)
        {
            return Err(HostError::new("EPOCH_MISMATCH", "Window instance closed"));
        }
        Ok(connected.instance)
    }
    pub(crate) fn bind_window(&self, window: &tauri::WebviewWindow) -> HostResult<u64> {
        use tauri::Manager;
        crate::commands::require_host_window(window.label())
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let current = window
            .app_handle()
            .get_webview_window(window.label())
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        let requested = native_window_identity(window);
        let registered = native_window_identity(&current);
        if requested != registered {
            return Err(HostError::new("EPOCH_MISMATCH", "Window instance changed"));
        }
        let instances = self.instances.lock().expect("window instances");
        instances
            .resolve(window.label(), requested)
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance changed"))
    }
    pub(crate) fn register_new_window(&self, window: &tauri::WebviewWindow) -> HostResult<()> {
        crate::commands::require_host_window(window.label())
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let label = window.label().to_owned();
        let identity = native_window_identity(window);
        {
            let mut instances = self.instances.lock().expect("window instances");
            instances.create(&label);
            instances.identities.insert(label.clone(), identity);
        }
        self.bind_instance_listener(window, label, identity);
        Ok(())
    }
    pub(crate) fn document_started(&self, window: &tauri::WebviewWindow) {
        use tauri::Manager;
        if let Some(previous) =
            self.replace_document(window.label(), native_window_identity(window))
        {
            let owner = window.label().to_owned();
            let _ = window.app_handle().run_on_main_thread(move || {
                crate::node_view::close_owned_views(&owner, Some(previous))
            });
            if let Some(tickets) = window
                .app_handle()
                .try_state::<crate::media_protocol::MediaTickets>()
            {
                tickets.destroy_window(window.label(), previous);
            }
            window
                .app_handle()
                .state::<crate::lifecycle::LifecycleState>()
                .remove_window(window.label());
        }
    }
    fn replace_document(&self, window: &str, identity: usize) -> Option<u64> {
        let previous = self
            .instances
            .lock()
            .expect("window instances")
            .replace_document(window, identity)?;
        let bridge = self.clone();
        let label = window.to_owned();
        tauri::async_runtime::spawn(async move {
            bridge.retire_instance(&label, previous).await;
        });
        Some(previous)
    }
    async fn retire_instance(&self, label: &str, instance: u64) {
        let (local, lan) = {
            let mut state = self.inner.lock().await;
            for lan in [false, true] {
                let ledgers = state.ledgers_for_route_mut(lan);
                if ledgers
                    .get(label)
                    .is_some_and(|(owner, _)| *owner == instance)
                {
                    ledgers.remove(label);
                }
            }
            let local = state.generation_in_slot(label, instance, false);
            let lan = state.generation_in_slot(label, instance, true);
            (
                local.and_then(|generation| state.remove_generation(label, generation)),
                lan.and_then(|generation| state.remove_generation(label, generation)),
            )
        };
        async fn stop(connection: Option<BridgeWindow>) {
            if let Some(connection) = connection {
                connection.stop().await;
            }
        }
        tokio::join!(stop(local), stop(lan));
    }
    fn bind_instance_listener(
        &self,
        window: &tauri::WebviewWindow,
        label: String,
        identity: usize,
    ) {
        use tauri::Manager;
        let bridge = self.clone();
        let app = window.app_handle().clone();
        window.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let Some(instance) = bridge
                    .instances
                    .lock()
                    .expect("window instances")
                    .resolve(&label, identity)
                else {
                    return;
                };
                if let Some(tickets) = app.try_state::<crate::media_protocol::MediaTickets>() {
                    tickets.destroy_window(&label, instance);
                }
                bridge
                    .instances
                    .lock()
                    .expect("window instances")
                    .destroy(&label, instance);
                let bridge = bridge.clone();
                let label = label.clone();
                tauri::async_runtime::spawn(async move {
                    bridge.retire_instance(&label, instance).await;
                });
            }
        });
    }
    #[cfg(test)]
    fn create_instance_for_test(&self, window: &str) -> u64 {
        self.instances
            .lock()
            .expect("window instances")
            .create(window)
    }
    #[cfg(test)]
    fn destroy_instance_for_test(&self, window: &str, instance: u64) {
        self.instances
            .lock()
            .expect("window instances")
            .destroy(window, instance)
    }
    #[cfg(test)]
    async fn attach_instance_for_test(
        &self,
        window: &str,
        instance: u64,
    ) -> HostResult<DesktopAttachment> {
        self.attach_instance_with(window, instance, async {}).await
    }
    #[cfg(test)]
    async fn attach_instance_with<F: std::future::Future<Output = ()>>(
        &self,
        window: &str,
        instance: u64,
        after_attach: F,
    ) -> HostResult<DesktopAttachment> {
        self.attach_guarded(window, instance, after_attach, async { Ok(()) })
            .await
    }
    #[cfg(test)]
    async fn attach_instance_with_gate_for_test(
        &self,
        window: &str,
        instance: u64,
        entered: std::sync::Arc<tokio::sync::Notify>,
        release: tokio::sync::oneshot::Receiver<()>,
    ) -> HostResult<DesktopAttachment> {
        self.attach_instance_with(window, instance, async move {
            entered.notify_one();
            let _ = release.await;
        })
        .await
    }
    #[cfg(test)]
    async fn disconnect_for_test(&self, window: &str) {
        self.inner.lock().await.windows.remove(window);
    }
    #[cfg(test)]
    async fn pending_for_test(&self, window: &str) -> (usize, usize) {
        let ledger = self
            .inner
            .lock()
            .await
            .ledgers
            .get(window)
            .map(|(_, ledger)| ledger.clone());
        ledger
            .map(|ledger| ledger.lock().expect("delivery ledger").pending())
            .unwrap_or_default()
    }
    #[cfg(test)]
    async fn bootstrap_with_test_start<F, Fut>(
        &self,
        window: &str,
        start: F,
    ) -> HostResult<DesktopAttachment>
    where
        F: FnOnce() -> Fut,
        Fut: std::future::Future<Output = HostResult<()>>,
    {
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .create(window);
        self.attach_guarded(window, instance, async {}, start())
            .await
    }
    #[cfg(test)]
    async fn raw_subscribe(
        &self,
        window: &str,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::RawBatch>,
        lifecycle: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .active
            .get(window)
            .copied()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        self.raw_subscribe_for_instance(window, instance, query, channel, lifecycle)
            .await
    }
    #[cfg(test)]
    async fn raw_subscribe_for_instance(
        &self,
        window: &str,
        instance: u64,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::RawBatch>,
        lifecycle: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        let attached = self.attachment_for_instance(window, instance).await?;
        self.raw_subscribe_at_generation(window, attached.generation, query, channel, lifecycle)
            .await
    }
    async fn raw_subscribe_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::RawBatch>,
        lifecycle: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let bridge = self.clone();
        let window = window.to_owned();
        let (send, receive) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let result = bridge
                .raw_subscribe_inner(&window, generation, query, channel, lifecycle)
                .await;
            if let Err(Ok(id)) = send.send(result) {
                let _ = bridge
                    .raw_unsubscribe_at_generation(&window, generation, id)
                    .await;
            }
        });
        receive
            .await
            .map_err(|_| HostError::new("UNAUTHENTICATED", "Raw subscription creation stopped"))?
    }
    #[cfg(test)]
    async fn raw_unsubscribe(&self, window: &str, id: Id) -> HostResult<()> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .active
            .get(window)
            .copied()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        self.raw_unsubscribe_for_instance(window, instance, id)
            .await
    }
    #[cfg(test)]
    async fn raw_unsubscribe_for_instance(
        &self,
        window: &str,
        instance: u64,
        id: Id,
    ) -> HostResult<()> {
        let attached = self.attachment_for_instance(window, instance).await?;
        self.raw_unsubscribe_at_generation(window, attached.generation, id)
            .await
    }
    async fn raw_unsubscribe_at_generation(
        &self,
        window: &str,
        requested_generation: serial_workbench_core::U64,
        id: Id,
    ) -> HostResult<()> {
        use serial_workbench_core::{RpcReply, RpcRequest};
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let (slot, generation) = {
            let state = self.inner.lock().await;
            let connected = state
                .connection(window, requested_generation.get())
                .filter(|connected| {
                    self.instances
                        .lock()
                        .expect("window instances")
                        .current(window, connected.instance)
                })
                .ok_or_else(|| {
                    HostError::new("EPOCH_MISMATCH", "Window Host connection changed")
                })?;
            (connected.raw.clone(), connected.generation)
        };
        let Some(raw) = slot.lock().await.clone() else {
            return Ok(());
        };
        let subscription = {
            let mut subscriptions = raw.subscriptions.lock().expect("raw subscriptions");
            let item = subscriptions.active.remove(&id);
            subscriptions
                .ledger
                .lock()
                .expect("delivery ledger")
                .close(&DeliveryKey {
                    generation,
                    subscription_id: id.clone(),
                    stream: DeliveryStream::Data,
                });
            item
        };
        let Some(subscription) = subscription else {
            return Ok(());
        };
        match raw
            .connection
            .request(RpcRequest::SubscriptionClose(make_close_query(
                subscription.query,
                &id,
            )))
            .await?
        {
            RpcReply::Success { .. } => Ok(()),
            RpcReply::Failure { error, .. } => Err(error),
        }
    }
    #[cfg(test)]
    async fn raw_request(
        &self,
        window: &str,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .active
            .get(window)
            .copied()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        self.raw_request_for_instance(window, instance, request)
            .await
    }
    #[cfg(test)]
    async fn raw_request_for_instance(
        &self,
        window: &str,
        instance: u64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let attached = self.attachment_for_instance(window, instance).await?;
        self.raw_request_for_generation(window, attached.generation, request)
            .await
    }
    async fn raw_request_for_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        use serial_workbench_core::RpcRequest;
        if matches!(
            &request,
            RpcRequest::StreamSubscribe(_) | RpcRequest::SubscriptionClose(_)
        ) || matches!(&request, RpcRequest::Query(query) if matches!(query.action_id.as_str(), "stream.subscribe" | "subscription.close"))
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Request requires a bridge subscription command",
            ));
        }
        self.raw_request_at_generation(window, generation, request)
            .await
    }
    async fn raw_subscribe_inner(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::RawBatch>,
        lifecycle: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        use serial_workbench_core::{RpcReply, RpcRequest, RpcResult};
        let instance = self
            .window_instance_at_generation(window, generation)
            .await?;
        let raw = self.raw_link_at_generation(window, generation).await?;
        let setup = PendingFrames::begin(
            &raw.subscriptions.lock().expect("raw subscriptions").setups,
            query.request_id.clone(),
            (channel.id(), Some(lifecycle.id())),
        )?;
        let reply = raw
            .connection
            .request(RpcRequest::StreamSubscribe(query.clone()))
            .await?;
        let id = match reply {
            RpcReply::Success { result, .. } => match *result {
                RpcResult::Subscription(value) => value.subscription_id,
                _ => {
                    return Err(HostError::new(
                        "INVALID_ARGUMENT",
                        "Invalid raw subscription reply",
                    ));
                }
            },
            RpcReply::Failure { error, .. } => return Err(error),
        };
        let slot = {
            let state = self.inner.lock().await;
            state
                .connection(window, generation.get())
                .filter(|connected| {
                    connected.instance == instance
                        && self
                            .instances
                            .lock()
                            .expect("window instances")
                            .current(window, instance)
                })
                .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window Host connection changed"))?
                .raw
                .clone()
        };
        let current_raw = slot
            .lock()
            .await
            .clone()
            .ok_or_else(|| HostError::new("UNAUTHENTICATED", "Raw connection closed"))?;
        if !std::sync::Arc::ptr_eq(&raw, &current_raw) {
            let _ = raw
                .connection
                .request(RpcRequest::SubscriptionClose(make_close_query(query, &id)))
                .await;
            return Err(HostError::new(
                "UNAUTHENTICATED",
                "Raw connection changed during subscription setup",
            ));
        }
        let mut subscriptions = raw.subscriptions.lock().expect("raw subscriptions");
        subscriptions.active.insert(
            id.clone(),
            RawSubscription {
                query,
                channel,
                lifecycle,
            },
        );
        for frame in setup.take() {
            let matches = match &frame.body {
                serial_workbench_core::IpcMessage::RawBatch { batch } => {
                    batch.subscription_id == id
                }
                serial_workbench_core::IpcMessage::SubscriptionEnded {
                    subscription_id, ..
                } => subscription_id == &id,
                _ => false,
            };
            if matches && let Some(query) = deliver_raw(&mut subscriptions, generation.get(), frame)
            {
                let connection = raw.connection.clone();
                let id = id.clone();
                tokio::spawn(async move {
                    let _ = connection
                        .request(serial_workbench_core::RpcRequest::SubscriptionClose(
                            make_close_query(query, &id),
                        ))
                        .await;
                });
            }
        }
        if subscriptions.failed {
            let connection = raw.connection.clone();
            tokio::spawn(async move {
                let _ = connection.close().await;
            });
            return Err(HostError::new("UNAUTHENTICATED", "Raw connection closed"));
        }
        Ok(id)
    }
    pub(crate) async fn raw_request_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let raw = self.raw_link_at_generation(window, generation).await?;
        let result = raw.connection.request(request).await;
        let state = self.inner.lock().await;
        if !state
            .connection(window, generation.get())
            .is_some_and(|connected| {
                self.instances
                    .lock()
                    .expect("window instances")
                    .current(window, connected.instance)
            })
        {
            return Err(HostError::new(
                "EPOCH_MISMATCH",
                "Window Host connection changed; the request may have completed",
            ));
        }
        result
    }
    async fn raw_link_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<std::sync::Arc<RawLink>> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let (client, raw, ledger) = {
            let state = self.inner.lock().await;
            let connected = state
                .connection(window, generation.get())
                .filter(|connected| {
                    self.instances
                        .lock()
                        .expect("window instances")
                        .current(window, connected.instance)
                })
                .ok_or_else(|| {
                    HostError::new("EPOCH_MISMATCH", "Window Host connection changed")
                })?;
            (
                connected.client.clone(),
                connected.raw.clone(),
                connected
                    .subscriptions
                    .lock()
                    .expect("subscription lock")
                    .ledger
                    .clone(),
            )
        };
        let raw = {
            let mut slot = raw.lock().await;
            if slot.is_none() {
                let connection = std::sync::Arc::new(client.connect_raw().await?);
                let subscriptions = std::sync::Arc::new(std::sync::Mutex::new(RawSubscriptions {
                    active: HashMap::new(),
                    setups: Default::default(),
                    ledger,
                    failed: false,
                }));
                let events = subscriptions.clone();
                let reader = connection.clone();
                let owner_slot = std::sync::Arc::downgrade(&raw);
                let pump = tokio::spawn(async move {
                    while let Ok(Some(frame)) = reader.next_event().await {
                        let id = match &frame.body {
                            serial_workbench_core::IpcMessage::RawBatch { batch } => {
                                batch.subscription_id.clone()
                            }
                            serial_workbench_core::IpcMessage::SubscriptionEnded {
                                subscription_id,
                                ..
                            } => subscription_id.clone(),
                            _ => continue,
                        };
                        let mut events = events.lock().expect("raw subscriptions");
                        if events.active.contains_key(&id) {
                            let close = deliver_raw(&mut events, generation.get(), frame);
                            let failed = events.failed;
                            drop(events);
                            if let Some(query) = close {
                                let connection = reader.clone();
                                tokio::spawn(async move {
                                    let _ = connection
                                        .request(
                                            serial_workbench_core::RpcRequest::SubscriptionClose(
                                                make_close_query(query, &id),
                                            ),
                                        )
                                        .await;
                                });
                            }
                            if failed {
                                break;
                            }
                        } else if events
                            .setups
                            .lock()
                            .expect("pending subscription frames")
                            .push(frame)
                            .is_err()
                        {
                            break;
                        }
                    }
                    {
                        let mut events = events.lock().expect("raw subscriptions");
                        let pending: Vec<_> = events
                            .active
                            .iter()
                            .map(|(id, item)| (id.clone(), item.query.request_id.clone()))
                            .collect();
                        for (id, request_id) in pending {
                            let frame = serial_workbench_core::WireFrame {
                                request_id,
                                channel: serial_workbench_core::IpcChannel::Raw,
                                body: serial_workbench_core::IpcMessage::SubscriptionEnded {
                                    subscription_id: id,
                                    error: HostError::new(
                                        "UNAUTHENTICATED",
                                        "Raw connection closed",
                                    ),
                                },
                            };
                            let _ = deliver_raw(&mut events, generation.get(), frame);
                        }
                    }
                    let _ = reader.close().await;
                    if let Some(owner_slot) = owner_slot.upgrade() {
                        tokio::spawn(async move {
                            let mut slot = owner_slot.lock().await;
                            if slot.as_ref().is_some_and(|link| {
                                std::sync::Arc::ptr_eq(&link.connection, &reader)
                            }) {
                                slot.take();
                            }
                        });
                    }
                });
                *slot = Some(std::sync::Arc::new(RawLink {
                    connection,
                    subscriptions,
                    pump,
                }));
            }
            slot.as_ref().expect("raw connection").clone()
        };
        Ok(raw)
    }
    async fn delivery_ack(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        subscription_id: Id,
        stream: DeliveryStream,
        ordinal: serial_workbench_core::U64,
    ) -> HostResult<()> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let state = self.inner.lock().await;
        let key = DeliveryKey {
            generation: generation.get(),
            subscription_id,
            stream,
        };
        let mut has_ledger = false;
        for ledgers in [&state.ledgers, &state.lan_ledgers] {
            if let Some((_, ledger)) = ledgers.get(window) {
                has_ledger = true;
                let mut ledger = ledger.lock().expect("delivery ledger");
                if ledger.entries.contains_key(&key) {
                    return ledger.acknowledge(&key, ordinal.get());
                }
            }
        }
        if has_ledger {
            Err(HostError::new(
                "INVALID_ARGUMENT",
                "Unknown delivery stream",
            ))
        } else {
            Err(HostError::new(
                "EPOCH_MISMATCH",
                "Window Host connection changed",
            ))
        }
    }
    pub(crate) async fn control_attachment_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<serial_workbench_core::AttachResult> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let state = self.inner.lock().await;
        let connected = state
            .connection(window, generation.get())
            .filter(|connected| {
                self.instances
                    .lock()
                    .expect("window instances")
                    .current(window, connected.instance)
            })
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window Host connection changed"))?;
        if connected.lan_route.is_some() {
            return Err(local_control_only());
        }
        Ok(connected.control.attachment().clone())
    }
    pub(crate) async fn control_request_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let manage_lan = matches!(&request, serial_workbench_core::RpcRequest::LanAccess(_));
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let client = {
            let state = self.inner.lock().await;
            let connected = state
                .connection(window, generation.get())
                .filter(|connected| {
                    self.instances
                        .lock()
                        .expect("window instances")
                        .current(window, connected.instance)
                })
                .ok_or_else(|| {
                    HostError::new("EPOCH_MISMATCH", "Window Host connection changed")
                })?;
            if connected.lan_route.is_some() && !manage_lan {
                return Err(local_control_only());
            }
            connected.control.clone()
        };
        let result = client.request(request).await;
        let state = self.inner.lock().await;
        if !state
            .connection(window, generation.get())
            .is_some_and(|connected| {
                self.instances
                    .lock()
                    .expect("window instances")
                    .current(window, connected.instance)
            })
        {
            return Err(HostError::new(
                "EPOCH_MISMATCH",
                "Window Host connection changed; the request may have completed",
            ));
        }
        result
    }
    #[cfg(test)]
    fn new_with_limits(profile: std::path::PathBuf, items: usize, bytes: usize) -> Self {
        let mut bridge = Self::new(profile);
        bridge.delivery_limits = (items, bytes);
        bridge
    }
    pub(crate) async fn attachment_for_instance(
        &self,
        window: &str,
        instance: u64,
    ) -> HostResult<DesktopAttachment> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let state = self.inner.lock().await;
        let connected = state
            .windows
            .get(window)
            .filter(|connected| {
                connected.instance == instance
                    && self
                        .instances
                        .lock()
                        .expect("window instances")
                        .current(window, instance)
            })
            .ok_or_else(|| {
                HostError::new(
                    "EPOCH_MISMATCH",
                    "Window Host connection changed; attach explicitly",
                )
            })?;
        Ok(connected.attachment())
    }
    pub(crate) async fn attachment_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<serial_workbench_core::AttachResult> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let state = self.inner.lock().await;
        let connected = state
            .connection(window, generation.get())
            .filter(|connected| {
                self.instances
                    .lock()
                    .expect("window instances")
                    .current(window, connected.instance)
            })
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window Host connection changed"))?;
        Ok(connected.client.attachment().clone())
    }
    pub(crate) async fn lan_attachment_at_generation(
        &self,
        window: &str,
        generation: U64,
    ) -> HostResult<serial_workbench_core::AttachResult> {
        let current = self.lock_current_generation(window, generation).await?;
        let connected = current
            .state
            .connection(window, generation.get())
            .expect("locked generation");
        if connected.lan_route.is_none() {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "A paired LAN connection is required",
            ));
        }
        Ok(connected.client.attachment().clone())
    }

    pub(crate) async fn request_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let client = self.business_connection(window, generation).await?;
        let result = client.request(request).await;
        self.attachment_at_generation(window, generation)
            .await
            .map_err(|_| {
                HostError::new(
                    "EPOCH_MISMATCH",
                    "Window Host connection changed; the request may have completed",
                )
            })?;
        result
    }

    pub(crate) async fn connect_node_view_raw(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<(
        serial_workbench_client::RawConnection,
        serial_workbench_client::HostClient,
    )> {
        let client = self.business_connection(window, generation).await?;
        // Each Control connection owns one Raw lane. A terminal view releases
        // its own lane on close without interrupting the workbench reader.
        let view_client = client.reconnect().await?;
        let expected = client.attachment();
        let actual = view_client.attachment();
        if actual.host_id != expected.host_id
            || actual.instance_epoch != expected.instance_epoch
            || actual.actor_id != expected.actor_id
        {
            return Err(HostError::new(
                "EPOCH_MISMATCH",
                "View Host connection changed",
            ));
        }
        let connection = view_client.connect_raw().await?;
        self.attachment_at_generation(window, generation).await?;
        Ok((connection, view_client))
    }

    async fn business_connection(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<std::sync::Arc<serial_workbench_client::HostClient>> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        {
            let state = self.inner.lock().await;
            Ok(state
                .connection(window, generation.get())
                .filter(|connected| {
                    self.instances
                        .lock()
                        .expect("window instances")
                        .current(window, connected.instance)
                })
                .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window Host connection changed"))?
                .client
                .clone())
        }
    }
    #[cfg(test)]
    async fn destroy_window(&self, window: &str, generation: serial_workbench_core::U64) {
        let mut state = self.inner.lock().await;
        if state
            .windows
            .get(window)
            .is_some_and(|connected| connected.generation == generation.get())
        {
            state.windows.remove(window);
        }
    }
    pub(crate) fn local_profile(&self) -> &std::path::Path {
        &self.profile
    }

    pub(crate) fn new(profile: std::path::PathBuf) -> Self {
        Self {
            profile,
            inner: std::sync::Arc::new(tokio::sync::Mutex::new(BridgeState::default())),
            initialization: std::sync::Arc::new(tokio::sync::Mutex::new(())),
            instances: std::sync::Arc::new(std::sync::Mutex::new(WindowInstances::new())),
            delivery_limits: (256, 4 * 1024 * 1024),
            catalog_notifier: None,
        }
    }
    pub(crate) fn with_catalog_notifier(
        mut self,
        notify: impl Fn(&str, serial_workbench_core::U64, serial_workbench_core::U64)
        + Send
        + Sync
        + 'static,
    ) -> Self {
        self.catalog_notifier = Some(std::sync::Arc::new(notify));
        self
    }
    #[cfg(test)]
    pub(crate) async fn attach(&self, window: &str) -> HostResult<DesktopAttachment> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let instance = {
            let mut instances = self.instances.lock().expect("window instances");
            instances
                .active
                .get(window)
                .copied()
                .unwrap_or_else(|| instances.create(window))
        };
        self.attach_guarded(window, instance, async {}, async { Ok(()) })
            .await
    }
    pub(crate) async fn attach_guarded<
        F: std::future::Future<Output = ()>,
        G: std::future::Future<Output = HostResult<()>>,
    >(
        &self,
        window: &str,
        instance: u64,
        after_attach: F,
        first_start: G,
    ) -> HostResult<DesktopAttachment> {
        self.attach_selected(
            window,
            instance,
            AttachSelection::Current,
            after_attach,
            first_start,
        )
        .await
    }

    async fn attach_selected<
        F: std::future::Future<Output = ()>,
        G: std::future::Future<Output = HostResult<()>>,
    >(
        &self,
        window: &str,
        instance: u64,
        selection: AttachSelection,
        after_attach: F,
        first_start: G,
    ) -> HostResult<DesktopAttachment> {
        let _initialization = self.initialization.lock().await;
        let (mut closed, previous_route) = {
            let instances = self.instances.lock().expect("window instances");
            let closed = instances
                .subscribe_closed(window, instance)
                .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
            (closed, instances.lan_routes.get(window).cloned())
        };
        let was_lan = previous_route.is_some();
        let local_only = matches!(selection, AttachSelection::Local);
        let authorize_desktop = matches!(
            selection,
            AttachSelection::Switch {
                authorize_desktop: true,
                ..
            }
        );
        let (route, expected_actor, switched_generation) = match selection {
            AttachSelection::Current => match previous_route {
                Some(selected) => (Some(selected.route), Some(selected.actor_id), None),
                None => (None, None, None),
            },
            AttachSelection::Local => (None, None, None),
            AttachSelection::Switch {
                generation, route, ..
            } => (route, None, Some(generation.map(U64::get))),
        };
        let is_lan = route.is_some();
        let (reuse, retired) = {
            let mut state = self.inner.lock().await;
            let mut instances = self.instances.lock().expect("window instances");
            if !instances.current(window, instance) {
                return Err(HostError::new("EPOCH_MISMATCH", "Window instance closed"));
            }
            if let Some(expected) = switched_generation
                && state.generation_in_slot(window, instance, was_lan) != expected
            {
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Window Host connection changed",
                ));
            }
            let connected = state.windows_for_route(is_lan).get(window);
            match connected {
                Some(connection) if connection.instance != instance => {
                    (None, state.windows_for_route_mut(is_lan).remove(window))
                }
                Some(connection) if connection.lan_route == route => {
                    let attachment = connection.attachment();
                    let retired = if switched_generation.is_some() && was_lan && !is_lan {
                        instances.lan_routes.remove(window);
                        state.lan_ledgers.remove(window);
                        state.lan_windows.remove(window)
                    } else {
                        None
                    };
                    (Some(attachment), retired)
                }
                _ => (None, None),
            }
        };
        if let Some(retired) = retired {
            retired.stop().await;
        }
        if let Some(attachment) = reuse {
            return Ok(attachment);
        }
        let pid = std::process::id();
        log::debug!("Native Host attachment phase=connect pid={pid} lan={is_lan}");
        let connect = async {
            if let Some(route) = &route
                && authorize_desktop
            {
                self.authorize_paired_lan(window, instance, route).await?;
            }
            let mut options = serial_workbench_client::ConnectOptions::new(
                self.profile.clone(),
                Id::try_from("desktop").expect("desktop identity"),
                serial_workbench_core::ClientKind::Desktop,
            );
            options.expected_host_executable =
                std::env::var_os("SWB_DEV_EXPECTED_HOST_EXECUTABLE").map(Into::into);
            let profile = self.profile.clone();
            let fresh = !crate::blocking::run(move || {
                Ok(serial_workbench_ipc::profile_has_host_state(&profile))
            })
            .await
            .map_err(|_| HostError::new("STORAGE_UNAVAILABLE", "Host profile is unavailable"))??;
            let prestarted = if fresh {
                first_start.await?;
                Some(std::sync::Arc::new(
                    serial_workbench_client::HostClient::connect_or_start(options.clone()).await?,
                ))
            } else {
                None
            };
            log::debug!("Native Host attachment phase=credential pid={pid} fresh={fresh}");
            let credential = serial_workbench_client::read_user_control_credential(&self.profile)?;
            let mut control_options = options.clone();
            control_options.user_control_credential = Some(credential);
            log::debug!("Native Host attachment phase=control pid={pid}");
            let control = std::sync::Arc::new(
                serial_workbench_client::HostClient::connect_or_start(control_options).await?,
            );
            options.lan_route.clone_from(&route);
            log::debug!("Native Host attachment phase=client pid={pid}");
            let client = match (prestarted, &route) {
                (Some(client), None) => client,
                _ => std::sync::Arc::new(
                    serial_workbench_client::HostClient::connect_or_start(options).await?,
                ),
            };
            if control.local_instance() != client.local_instance() {
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Host changed while attaching",
                ));
            }
            if expected_actor
                .as_ref()
                .is_some_and(|actor| actor != &client.attachment().actor_id)
            {
                return Err(HostError::new(
                    "ACTOR_MISMATCH",
                    "The paired actor changed while reconnecting",
                ));
            }
            after_attach.await;
            Ok::<_, HostError>((client, control))
        };
        let (client, control) = tokio::select! {
            result = connect => result.inspect_err(|error| {
                let code = match error.code.as_str() {
                    "ACTOR_MISMATCH" | "EPOCH_MISMATCH" | "HOST_BUSY" | "HOST_ID_MISMATCH"
                    | "HOST_START_FAILED" | "INVALID_ARGUMENT" | "PERMISSION_DENIED"
                    | "STORAGE_UNAVAILABLE" | "UNAUTHENTICATED" | "VERSION_MISMATCH" => &error.code,
                    _ => "OTHER",
                };
                log::debug!("Native Host attachment phase=failed pid={pid} code={code}");
            })?,
            _ = closed.changed() => return Err(HostError::new("EPOCH_MISMATCH", "Window instance closed")),
        };
        let epoch = client.attachment().instance_epoch.get();
        log::debug!("Native Host attachment phase=authenticated pid={pid} epoch={epoch}");
        let (attachment, retired) = {
            let mut state = self.inner.lock().await;
            let mut instances = self.instances.lock().expect("window instances");
            if !instances.current(window, instance) {
                return Err(HostError::new("EPOCH_MISMATCH", "Window instance closed"));
            }
            if let Some(expected) = switched_generation
                && state.generation_in_slot(window, instance, was_lan) != expected
            {
                return Err(HostError::new(
                    "EPOCH_MISMATCH",
                    "Window Host connection changed",
                ));
            }
            state.next_generation = state.next_generation.checked_add(1).ok_or_else(|| {
                HostError::new("COUNTER_EXHAUSTED", "Connection generation exhausted")
            })?;
            let generation = state.next_generation;
            let attachment = DesktopAttachment {
                attachment: client.attachment().clone(),
                generation: generation.into(),
                lan_route: route.clone(),
                local_host_platform: local_host_platform(is_lan),
            };
            let ledgers = state.ledgers_for_route_mut(is_lan);
            if (is_lan && switched_generation.is_some())
                || ledgers
                    .get(window)
                    .is_some_and(|(owner, _)| *owner != instance)
            {
                ledgers.remove(window);
            }
            let ledger = ledgers
                .entry(window.to_owned())
                .or_insert_with(|| {
                    (
                        instance,
                        std::sync::Arc::new(std::sync::Mutex::new(DeliveryLedger::new(
                            self.delivery_limits.0,
                            self.delivery_limits.1,
                        ))),
                    )
                })
                .1
                .clone();
            let subscriptions = std::sync::Arc::new(std::sync::Mutex::new(Subscriptions {
                active: HashMap::new(),
                setups: Default::default(),
                ledger,
                failed: false,
            }));
            let events = subscriptions.clone();
            let source = client.clone();
            let owner = std::sync::Arc::downgrade(&self.inner);
            let owner_label = window.to_owned();
            let event_instances = self.instances.clone();
            let notify_catalog = self.catalog_notifier.clone();
            let pump = tokio::spawn(async move {
                let stopped = loop {
                    let frame = match source.next_event().await {
                        Ok(Some(frame)) => frame,
                        Ok(None) => break "event_stream_ended",
                        Err(_) => break "event_stream_failed",
                    };
                    let id = match &frame.body {
                        serial_workbench_core::IpcMessage::Delta {
                            subscription_id, ..
                        }
                        | serial_workbench_core::IpcMessage::SubscriptionEnded {
                            subscription_id,
                            ..
                        } => subscription_id,
                        serial_workbench_core::IpcMessage::CatalogChanged {
                            catalog_version,
                            ..
                        } if frame.channel == serial_workbench_core::IpcChannel::Control => {
                            let current = event_instances
                                .lock()
                                .expect("window instances")
                                .current(&owner_label, instance);
                            if current && let Some(notify) = &notify_catalog {
                                notify(&owner_label, generation.into(), *catalog_version);
                            }
                            continue;
                        }
                        _ => continue,
                    };
                    let id = id.clone();
                    {
                        let subscriptions = events.lock().expect("subscription lock");
                        if !subscriptions.active.contains_key(&id) {
                            if subscriptions
                                .setups
                                .lock()
                                .expect("pending subscription frames")
                                .push(frame)
                                .is_err()
                            {
                                break "pending_frames_overflow";
                            }
                            continue;
                        }
                    }
                    let close = tokio::select! {
                        result = deliver_state_when_ready(&events, generation, &frame) => result,
                        _ = source.wait_for_disconnect() => break "event_stream_failed",
                    };
                    let failed = events.lock().expect("subscription lock").failed;
                    if let Some(query) = close {
                        let client = source.clone();
                        tokio::spawn(async move {
                            let _ = close_subscription(client, query, id).await;
                        });
                    }
                    if failed {
                        break "state_delivery_failed";
                    }
                };
                // 仅记录固定原因，不包含目标、请求、状态正文或凭据。
                log::warn!("Native Host state pump stopped: reason={stopped}");
                {
                    let mut subscriptions = events.lock().expect("subscription lock");
                    let pending: Vec<_> = subscriptions
                        .active
                        .iter()
                        .map(|(id, item)| (id.clone(), item.query.request_id.clone()))
                        .collect();
                    for (id, request_id) in pending {
                        let frame = serial_workbench_core::WireFrame {
                            request_id,
                            channel: serial_workbench_core::IpcChannel::State,
                            body: serial_workbench_core::IpcMessage::SubscriptionEnded {
                                subscription_id: id,
                                error: HostError::new("UNAUTHENTICATED", "Host connection closed"),
                            },
                        };
                        let _ = deliver_state(&mut subscriptions, generation, frame);
                    }
                }
                let _ = source.close().await;
                if let Some(owner) = owner.upgrade() {
                    tokio::spawn(async move {
                        let mut state = owner.lock().await;
                        state.remove_generation(&owner_label, generation);
                    });
                }
            });
            let retired = state.windows_for_route_mut(is_lan).insert(
                window.to_owned(),
                BridgeWindow {
                    instance,
                    generation,
                    view_generation_end: tokio::sync::watch::channel(()).0,
                    client,
                    control,
                    lan_route: route.clone(),
                    raw: std::sync::Arc::new(tokio::sync::Mutex::new(None)),
                    subscriptions,
                    pump,
                    effects_pump: None,
                    effects_registration: None,
                },
            );
            let retired = if let Some(route) = route {
                instances.lan_routes.insert(
                    window.to_owned(),
                    SelectedLanRoute {
                        route,
                        actor_id: attachment.attachment.actor_id.clone(),
                    },
                );
                retired
            } else if !local_only && was_lan {
                instances.lan_routes.remove(window);
                state.lan_ledgers.remove(window);
                state.lan_windows.remove(window)
            } else {
                retired
            };
            (attachment, retired)
        };
        if let Some(retired) = retired {
            retired.stop().await;
        }
        Ok(attachment)
    }
    #[cfg(test)]
    pub(crate) async fn request(
        &self,
        window: &str,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .active
            .get(window)
            .copied()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        self.request_for_instance(window, instance, request).await
    }
    #[cfg(test)]
    async fn request_for_instance(
        &self,
        window: &str,
        instance: u64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        let attached = self.attachment_for_instance(window, instance).await?;
        self.request_for_generation(window, attached.generation, request)
            .await
    }
    async fn request_for_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        request: serial_workbench_core::RpcRequest,
    ) -> HostResult<serial_workbench_core::RpcReply> {
        use serial_workbench_core::RpcRequest;
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        if matches!(
            &request,
            RpcRequest::Attach(_)
                | RpcRequest::BrowserAccess(_)
                | RpcRequest::BrowserFileHandoff(_)
                | RpcRequest::BrowserTakeover(_)
                | RpcRequest::LanAccess(_)
                | RpcRequest::SerialBridge(_)
                | RpcRequest::ClientRegister(_)
                | RpcRequest::ClientUnregister(_)
                | RpcRequest::ClientReceipt(_)
                | RpcRequest::StateSubscribe(_)
                | RpcRequest::StreamSubscribe(_)
                | RpcRequest::SubscriptionClose(_)
        ) {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Request requires a bridge subscription command",
            ));
        }
        if matches!(&request, RpcRequest::Query(query) if matches!(query.action_id.as_str(), "state.subscribe" | "stream.subscribe" | "subscription.close" | "file.register" | "auth.authorize" | "auth.authorizeDeviceIdentity" | "auth.revoke" | "client.register" | "client.unregister" | "client.receipt"))
            || matches!(&request, RpcRequest::Invoke(call) if matches!(call.action_id.as_str(), "file.register" | "auth.authorize" | "auth.authorizeDeviceIdentity" | "auth.revoke" | "session.takeover" | "client.register" | "client.unregister" | "client.receipt"))
            || matches!(&request, RpcRequest::InvokeChild(call) if matches!(call.action_id.as_str(), "file.register" | "auth.authorize" | "auth.authorizeDeviceIdentity" | "auth.revoke" | "session.takeover" | "client.register" | "client.unregister" | "client.receipt"))
        {
            return Err(HostError::new(
                "PERMISSION_DENIED",
                "Request requires a trusted bridge command",
            ));
        }
        self.request_at_generation(window, generation, request)
            .await
    }
    pub(crate) async fn with_current_generation<T>(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        apply: impl FnOnce() -> HostResult<T>,
    ) -> HostResult<T> {
        let _current = self.lock_current_generation(window, generation).await?;
        apply()
    }

    /// Protect a final, synchronous effect against removal of its Host connection.
    pub(crate) async fn lock_current_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<CurrentGeneration> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let state = self.inner.clone().lock_owned().await;
        if !state
            .connection(window, generation.get())
            .is_some_and(|connected| {
                self.instances
                    .lock()
                    .expect("window instances")
                    .current(window, connected.instance)
            })
        {
            return Err(HostError::new(
                "EPOCH_MISMATCH",
                "Window Host connection changed",
            ));
        }
        Ok(CurrentGeneration { state })
    }

    pub(crate) async fn watch_view_generation_end(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
    ) -> HostResult<tokio::sync::watch::Receiver<()>> {
        let current = self.lock_current_generation(window, generation).await?;
        // 连接被移除时发送端随该代连接销毁，已打开的视图不再依赖页面轮询。
        Ok(current
            .state
            .connection(window, generation.get())
            .expect("locked generation")
            .view_generation_end
            .subscribe())
    }
    #[cfg(test)]
    async fn subscribe(
        &self,
        window: &str,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .active
            .get(window)
            .copied()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        self.subscribe_for_instance(window, instance, query, channel)
            .await
    }
    #[cfg(test)]
    async fn subscribe_for_instance(
        &self,
        window: &str,
        instance: u64,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        let attached = self.attachment_for_instance(window, instance).await?;
        self.subscribe_at_generation(window, attached.generation, query, channel)
            .await
    }
    async fn subscribe_at_generation(
        &self,
        window: &str,
        generation: serial_workbench_core::U64,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let bridge = self.clone();
        let window = window.to_owned();
        let (send, receive) = tokio::sync::oneshot::channel();
        tokio::spawn(async move {
            let result = bridge
                .subscribe_inner(&window, generation, query, channel)
                .await;
            if let Err(Ok(id)) = send.send(result) {
                let _ = bridge
                    .unsubscribe_at_generation(&window, generation, id)
                    .await;
            }
        });
        receive
            .await
            .map_err(|_| HostError::new("UNAUTHENTICATED", "Subscription creation stopped"))?
    }
    async fn subscribe_inner(
        &self,
        window: &str,
        requested_generation: serial_workbench_core::U64,
        query: serial_workbench_core::Query,
        channel: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    ) -> HostResult<Id> {
        use serial_workbench_core::{RpcReply, RpcRequest, RpcResult};
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let instance = self
            .window_instance_at_generation(window, requested_generation)
            .await?;
        let (client, subscriptions, generation) = {
            let state = self.inner.lock().await;
            let connected = state
                .connection(window, requested_generation.get())
                .filter(|connected| connected.instance == instance)
                .ok_or_else(|| {
                    HostError::new("EPOCH_MISMATCH", "Window Host connection changed")
                })?;
            (
                connected.client.clone(),
                connected.subscriptions.clone(),
                connected.generation,
            )
        };
        let setup = PendingFrames::begin(
            &subscriptions.lock().expect("subscription lock").setups,
            query.request_id.clone(),
            (channel.id(), None),
        )?;
        let result = client
            .request(RpcRequest::StateSubscribe(query.clone()))
            .await?;
        let id = match result {
            RpcReply::Success { result, .. } => match *result {
                RpcResult::Subscription(value) => value.subscription_id,
                _ => {
                    return Err(HostError::new(
                        "INVALID_ARGUMENT",
                        "Invalid subscription reply",
                    ));
                }
            },
            RpcReply::Failure { error, .. } => return Err(error),
        };
        let alive = {
            let state = self.inner.lock().await;
            state
                .connection(window, generation)
                .is_some_and(|connected| connected.instance == instance)
        };
        let instance_current = self
            .instances
            .lock()
            .expect("window instances")
            .current(window, instance);
        if !alive || !instance_current {
            let _ = close_subscription(client, query, id).await;
            return Err(HostError::new("EPOCH_MISMATCH", "Window instance closed"));
        }
        let mut subscriptions = subscriptions.lock().expect("subscription lock");
        subscriptions.active.insert(
            id.clone(),
            Subscription {
                query,
                channel: channel.clone(),
            },
        );
        for frame in setup.take() {
            let matches = match &frame.body {
                serial_workbench_core::IpcMessage::Delta {
                    subscription_id, ..
                }
                | serial_workbench_core::IpcMessage::SubscriptionEnded {
                    subscription_id, ..
                } => subscription_id == &id,
                _ => false,
            };
            if matches && let Some(query) = deliver_state(&mut subscriptions, generation, frame) {
                let client = client.clone();
                let id = id.clone();
                tokio::spawn(async move {
                    let _ = close_subscription(client, query, id).await;
                });
            }
        }
        if subscriptions.failed {
            let connection = client.clone();
            tokio::spawn(async move {
                let _ = connection.close().await;
            });
            return Err(HostError::new("UNAUTHENTICATED", "Host connection closed"));
        }
        Ok(id)
    }
    #[cfg(test)]
    async fn unsubscribe(&self, window: &str, id: Id) -> HostResult<()> {
        let instance = self
            .instances
            .lock()
            .expect("window instances")
            .active
            .get(window)
            .copied()
            .ok_or_else(|| HostError::new("EPOCH_MISMATCH", "Window instance closed"))?;
        self.unsubscribe_for_instance(window, instance, id).await
    }
    #[cfg(test)]
    async fn unsubscribe_for_instance(
        &self,
        window: &str,
        instance: u64,
        id: Id,
    ) -> HostResult<()> {
        let attached = self.attachment_for_instance(window, instance).await?;
        self.unsubscribe_at_generation(window, attached.generation, id)
            .await
    }
    async fn unsubscribe_at_generation(
        &self,
        window: &str,
        requested_generation: serial_workbench_core::U64,
        id: Id,
    ) -> HostResult<()> {
        crate::commands::require_host_window(window)
            .map_err(|_| HostError::new("PERMISSION_DENIED", "Window cannot access Host"))?;
        let (client, subscriptions, generation) = {
            let state = self.inner.lock().await;
            let connected = state
                .connection(window, requested_generation.get())
                .filter(|connected| {
                    self.instances
                        .lock()
                        .expect("window instances")
                        .current(window, connected.instance)
                })
                .ok_or_else(|| HostError::new("UNAUTHENTICATED", "Window disconnected"))?;
            (
                connected.client.clone(),
                connected.subscriptions.clone(),
                connected.generation,
            )
        };
        let subscription = {
            let mut subscriptions = subscriptions.lock().expect("subscription lock");
            let subscription = subscriptions.active.remove(&id);
            subscriptions
                .ledger
                .lock()
                .expect("delivery ledger")
                .close(&DeliveryKey {
                    generation,
                    subscription_id: id.clone(),
                    stream: DeliveryStream::Data,
                });
            subscription
        };
        let Some(subscription) = subscription else {
            return Ok(());
        };
        close_subscription(client, subscription.query, id).await
    }
}

fn deliver_raw(
    subscriptions: &mut RawSubscriptions,
    generation: u64,
    frame: serial_workbench_core::WireFrame,
) -> Option<serial_workbench_core::Query> {
    use serial_workbench_core::IpcMessage;
    let (id, stream) = match &frame.body {
        IpcMessage::RawBatch { batch } => (batch.subscription_id.clone(), DeliveryStream::Data),
        IpcMessage::SubscriptionEnded {
            subscription_id, ..
        } => (subscription_id.clone(), DeliveryStream::Lifecycle),
        _ => return None,
    };
    let subscription = subscriptions.active.get(&id)?;
    let data = subscription.channel.clone();
    let lifecycle = subscription.lifecycle.clone();
    let key = DeliveryKey {
        generation,
        subscription_id: id.clone(),
        stream,
    };
    let size = serial_workbench_ipc::frame::encoded_length(
        &frame,
        serial_workbench_ipc::frame::MAX_FRAME_BYTES,
    )
    .ok();
    let mut ledger = subscriptions.ledger.lock().expect("delivery ledger");
    let accepted = size.is_some_and(|size| {
        if stream == DeliveryStream::Lifecycle {
            ledger
                .reserve(&key, size)
                .or_else(|_| ledger.reserve_terminal(&key, size).map(|_| 0))
                .is_ok()
        } else {
            ledger.reserve(&key, size).is_ok()
        }
    });
    let sent = if accepted {
        match &frame.body {
            IpcMessage::RawBatch { batch } => data.send((**batch).clone()).is_ok(),
            IpcMessage::SubscriptionEnded { .. } => lifecycle.send(frame.clone()).is_ok(),
            _ => false,
        }
    } else {
        false
    };
    if sent {
        if stream == DeliveryStream::Lifecycle {
            ledger.close(&key);
            subscriptions.active.remove(&id);
        }
        return None;
    }
    let subscription = subscriptions.active.remove(&id)?;
    let terminal = if stream == DeliveryStream::Lifecycle {
        frame.clone()
    } else {
        serial_workbench_core::WireFrame {
            request_id: frame.request_id,
            channel: serial_workbench_core::IpcChannel::Raw,
            body: IpcMessage::SubscriptionEnded {
                subscription_id: id.clone(),
                error: HostError::new("CURSOR_EXPIRED", "Raw delivery capacity exhausted"),
            },
        }
    };
    let terminal_key = DeliveryKey {
        generation,
        subscription_id: id,
        stream: DeliveryStream::Lifecycle,
    };
    let size = serial_workbench_ipc::frame::encoded_length(
        &terminal,
        serial_workbench_ipc::frame::MAX_FRAME_BYTES,
    )
    .ok();
    let terminal_sent = size
        .is_some_and(|size| ledger.reserve_terminal(&terminal_key, size).is_ok())
        && lifecycle.send(terminal).is_ok();
    if !terminal_sent {
        subscriptions.failed = true;
    }
    ledger.close(&key);
    ledger.close(&terminal_key);
    Some(subscription.query)
}

enum StateDelivery {
    Ready(Option<Box<serial_workbench_core::Query>>),
    Waiting(tokio::sync::watch::Receiver<()>),
}

#[derive(Clone, Copy)]
enum StateDeliveryPolicy {
    WaitForAck,
    Retire,
}

async fn deliver_state_when_ready(
    subscriptions: &std::sync::Arc<std::sync::Mutex<Subscriptions>>,
    generation: u64,
    frame: &serial_workbench_core::WireFrame,
) -> Option<serial_workbench_core::Query> {
    loop {
        let delivery = {
            let mut subscriptions = subscriptions.lock().expect("subscription lock");
            if subscriptions.failed {
                return None;
            }
            try_deliver_state(
                &mut subscriptions,
                generation,
                frame,
                StateDeliveryPolicy::WaitForAck,
            )
        };
        match delivery {
            StateDelivery::Ready(close) => return close.map(|query| *query),
            StateDelivery::Waiting(mut changed) => {
                // 等待不持有窗口或订阅锁，取消不提前归还已交付的预算。
                if changed.changed().await.is_err() {
                    return None;
                }
            }
        }
    }
}

fn deliver_state(
    subscriptions: &mut Subscriptions,
    generation: u64,
    frame: serial_workbench_core::WireFrame,
) -> Option<serial_workbench_core::Query> {
    match try_deliver_state(
        subscriptions,
        generation,
        &frame,
        StateDeliveryPolicy::Retire,
    ) {
        StateDelivery::Ready(close) => close.map(|query| *query),
        StateDelivery::Waiting(_) => unreachable!("setup delivery must not wait for a reply ACK"),
    }
}

fn try_deliver_state(
    subscriptions: &mut Subscriptions,
    generation: u64,
    frame: &serial_workbench_core::WireFrame,
    policy: StateDeliveryPolicy,
) -> StateDelivery {
    use serial_workbench_core::IpcMessage;
    let id = match &frame.body {
        IpcMessage::Delta {
            subscription_id, ..
        }
        | IpcMessage::SubscriptionEnded {
            subscription_id, ..
        } => subscription_id.clone(),
        _ => return StateDelivery::Ready(None),
    };
    let Some(subscription) = subscriptions.active.get(&id) else {
        return StateDelivery::Ready(None);
    };
    let channel = subscription.channel.clone();
    let key = DeliveryKey {
        generation,
        subscription_id: id.clone(),
        stream: DeliveryStream::Data,
    };
    let size = serial_workbench_ipc::frame::encoded_length(
        frame,
        serial_workbench_ipc::frame::MAX_FRAME_BYTES,
    )
    .ok();
    let is_terminal = matches!(frame.body, IpcMessage::SubscriptionEnded { .. });
    let accepted = if let Some(size) = size {
        let mut ledger = subscriptions.ledger.lock().expect("delivery ledger");
        let reservation = if is_terminal {
            // 正常终态也消耗普通预算；唯一应急槽只用于普通容量真正耗尽。
            ledger
                .reserve(&key, size)
                .or_else(|_| ledger.reserve_terminal(&key, size).map(|_| 0))
        } else {
            ledger.reserve(&key, size)
        };
        match reservation {
            Ok(_) => true,
            Err(error)
                if matches!(policy, StateDeliveryPolicy::WaitForAck)
                    && error.code == "HOST_BUSY"
                    && size <= ledger.max_bytes =>
            {
                // 预留失败与订阅容量变化共用账本锁，不存在检查后被抢占的空隙。
                return StateDelivery::Waiting(ledger.changed.subscribe());
            }
            Err(_) => false,
        }
    } else {
        false
    };
    if accepted && channel.send(frame.clone()).is_ok() {
        if matches!(frame.body, IpcMessage::SubscriptionEnded { .. }) {
            subscriptions
                .ledger
                .lock()
                .expect("delivery ledger")
                .close(&key);
            subscriptions.active.remove(&id);
        }
        return StateDelivery::Ready(None);
    }
    let subscription = subscriptions
        .active
        .remove(&id)
        .expect("active subscription");
    let terminal = if is_terminal {
        frame.clone()
    } else {
        serial_workbench_core::WireFrame {
            request_id: frame.request_id.clone(),
            channel: serial_workbench_core::IpcChannel::State,
            body: IpcMessage::SubscriptionEnded {
                subscription_id: id,
                error: HostError::new("CURSOR_EXPIRED", "Subscription delivery capacity exhausted"),
            },
        }
    };
    let terminal_size = serial_workbench_ipc::frame::encoded_length(
        &terminal,
        serial_workbench_ipc::frame::MAX_FRAME_BYTES,
    )
    .ok();
    let mut ledger = subscriptions.ledger.lock().expect("delivery ledger");
    let terminal_sent = terminal_size
        .is_some_and(|size| ledger.reserve_terminal(&key, size).is_ok())
        && channel.send(terminal).is_ok();
    if !terminal_sent {
        let reason = if size.is_none() {
            "frame_encoding"
        } else if accepted {
            "frontend_channel_closed"
        } else {
            "delivery_budget_exhausted"
        };
        log::warn!(
            "Native Host state delivery stopped: reason={reason} pending_items={} pending_bytes={}",
            ledger.items,
            ledger.bytes,
        );
        subscriptions.failed = true;
    }
    ledger.close(&key);
    StateDelivery::Ready(Some(Box::new(subscription.query)))
}

async fn close_subscription(
    client: std::sync::Arc<serial_workbench_client::HostClient>,
    query: serial_workbench_core::Query,
    id: Id,
) -> HostResult<()> {
    use serial_workbench_core::{RpcReply, RpcRequest};
    match client
        .request(RpcRequest::SubscriptionClose(make_close_query(query, &id)))
        .await?
    {
        RpcReply::Success { .. } => Ok(()),
        RpcReply::Failure { error, .. } => Err(error),
    }
}
fn make_close_query(
    mut query: serial_workbench_core::Query,
    id: &Id,
) -> serial_workbench_core::Query {
    query.action_id = Id::try_from("subscription.close").expect("action ID");
    query.request_id = local_request_id();
    query.params =
        serde_json::from_value(serde_json::json!({ "subscriptionId": id })).expect("close params");
    query
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_connect_device(
    window: tauri::WebviewWindow,
    generation: serial_workbench_core::U64,
    device_id: Id,
    params: serial_workbench_core::OpenParams,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<serial_workbench_core::SessionSnapshot> {
    state.bind_window(&window)?;
    state
        .connect_device_intent(window.label(), generation, device_id, params)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_connection_sequence_intent(
    window: tauri::WebviewWindow,
    generation: serial_workbench_core::U64,
    intent: connect_device::sequence::ConnectionSequenceIntent,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<connect_device::sequence::ConnectionSequenceIntentResult> {
    state.bind_window(&window)?;
    state
        .connection_sequence_intent(window.label(), generation, intent)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_attachment(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<DesktopAttachment> {
    let instance = state.bind_window(&window)?;
    let attachment = state
        .attach_guarded(window.label(), instance, async {}, async { Ok(()) })
        .await?;
    register_effects(&window, &state, &attachment).await?;
    Ok(attachment)
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_local_attachment(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<DesktopAttachment> {
    let instance = state.bind_window(&window)?;
    let attachment = state
        .attach_selected(
            window.label(),
            instance,
            AttachSelection::Local,
            async {},
            async { Ok(()) },
        )
        .await?;
    register_effects(&window, &state, &attachment).await?;
    Ok(attachment)
}

async fn register_effects(
    window: &tauri::WebviewWindow,
    bridge: &DesktopHostBridge,
    attachment: &DesktopAttachment,
) -> HostResult<()> {
    use platform_effects::PlatformEffectExecutor;
    use tauri::Manager;
    if attachment.lan_route.is_some() {
        return Ok(());
    }
    let executor = std::sync::Arc::new(platform_effects::PlatformEffects::new(
        window.app_handle().clone(),
        window.clone(),
        attachment.generation,
    ));
    if !executor.capabilities().is_empty() {
        bridge
            .start_effects(window.label(), attachment.generation, executor)
            .await?;
    }
    Ok(())
}

fn local_control_only() -> HostError {
    HostError::new(
        "PERMISSION_DENIED",
        "This operation is available on the local Host",
    )
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_request(
    window: tauri::WebviewWindow,
    request: serial_workbench_core::RpcRequest,
    generation: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<serial_workbench_core::RpcReply> {
    state.bind_window(&window)?;
    state
        .request_for_generation(window.label(), generation, request)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_subscribe(
    window: tauri::WebviewWindow,
    request: serial_workbench_core::Query,
    channel: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    generation: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Id> {
    state.bind_window(&window)?;
    state
        .subscribe_at_generation(window.label(), generation, request, channel)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_unsubscribe(
    window: tauri::WebviewWindow,
    subscription_id: Id,
    generation: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<()> {
    state.bind_window(&window)?;
    state
        .unsubscribe_at_generation(window.label(), generation, subscription_id)
        .await
}

#[tauri::command]
#[specta::specta]
pub(crate) async fn host_raw_request(
    window: tauri::WebviewWindow,
    request: serial_workbench_core::RpcRequest,
    generation: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<serial_workbench_core::RpcReply> {
    state.bind_window(&window)?;
    state
        .raw_request_for_generation(window.label(), generation, request)
        .await
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn host_raw_subscribe(
    window: tauri::WebviewWindow,
    request: serial_workbench_core::Query,
    channel: tauri::ipc::Channel<serial_workbench_core::RawBatch>,
    lifecycle: tauri::ipc::Channel<serial_workbench_core::WireFrame>,
    generation: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<Id> {
    state.bind_window(&window)?;
    state
        .raw_subscribe_at_generation(window.label(), generation, request, channel, lifecycle)
        .await
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn host_raw_unsubscribe(
    window: tauri::WebviewWindow,
    subscription_id: Id,
    generation: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<()> {
    state.bind_window(&window)?;
    state
        .raw_unsubscribe_at_generation(window.label(), generation, subscription_id)
        .await
}
#[tauri::command]
#[specta::specta]
pub(crate) async fn host_delivery_ack(
    window: tauri::WebviewWindow,
    generation: serial_workbench_core::U64,
    subscription_id: Id,
    stream: DeliveryStream,
    ordinal: serial_workbench_core::U64,
    state: tauri::State<'_, DesktopHostBridge>,
) -> HostResult<()> {
    state.bind_window(&window)?;
    state
        .delivery_ack(window.label(), generation, subscription_id, stream, ordinal)
        .await
}
