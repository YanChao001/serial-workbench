use serial_workbench_core::*;
use serial_workbench_host::{
    device::{DeviceProvider, DeviceRuntime, TransportOpener, virtual_backend::VirtualTransport},
    state::{ProjectionLimits, ProjectionStore},
    stream::{SessionEndReason, StreamKey},
};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    time::{Duration, Instant},
};
mod support;
use support::{Gate, id};

struct Provider {
    devices: Mutex<HostResult<Vec<DeviceDescriptor>>>,
    opens: Mutex<Vec<DeviceDescriptor>>,
    opener: Option<TransportOpener>,
    binding_checks: AtomicUsize,
    gate: Mutex<Option<Arc<Gate>>>,
    publish_gate: Mutex<Option<Arc<Gate>>>,
    active: AtomicUsize,
    overlap: AtomicBool,
}
impl DeviceProvider for Provider {
    fn enumerate(&self) -> HostResult<Vec<DeviceDescriptor>> {
        if self.active.fetch_add(1, Ordering::SeqCst) != 0 {
            self.overlap.store(true, Ordering::SeqCst);
        }
        let gate = self.gate.lock().unwrap().clone();
        if let Some(gate) = gate {
            gate.hold();
        }
        let result = self.devices.lock().unwrap().clone();
        let gate = self.publish_gate.lock().unwrap().take();
        if let Some(gate) = gate {
            gate.hold();
        }
        self.active.fetch_sub(1, Ordering::SeqCst);
        result
    }
    fn open(
        &self,
        device: &DeviceDescriptor,
        config: &SerialConfiguration,
    ) -> BackendResult<Box<dyn Transport>> {
        self.opens.lock().unwrap().push(device.clone());
        if let Some(open) = &self.opener {
            return open(&device.device_id, config);
        }
        Ok(Box::new(VirtualTransport::new(config.clone())))
    }
}
fn provider(host: &Id) -> Arc<Provider> {
    Arc::new(Provider {
        devices: Mutex::new(Ok(vec![DeviceDescriptor {
            device_id: id("provider-temporary-id"),
            host_id: host.clone(),
            system_name: "COM42".into(),
            description: None,
            manufacturer: None,
            driver: None,
            fingerprint: DeviceFingerprint {
                transport: DeviceTransportKind::Serial,
                vid: Some(1),
                pid: Some(2),
                serial_number: Some("unit-a".into()),
                topology_path: Some("socket-a".into()),
                evidence: IdentityEvidence::SerialNumber,
            },
            capabilities: VirtualTransport::new(SerialConfiguration::default()).capabilities(),
        }])),
        opens: Mutex::new(vec![]),
        opener: None,
        binding_checks: AtomicUsize::new(0),
        gate: Mutex::new(None),
        publish_gate: Mutex::new(None),
        active: AtomicUsize::new(0),
        overlap: AtomicBool::new(false),
    })
}
fn runtime(h: &support::Harness, p: Arc<Provider>) -> (Arc<DeviceRuntime>, ProjectionStore) {
    let identity = h.store.identity().unwrap();
    let projections = ProjectionStore::new(
        identity.clone(),
        h.auth.clone(),
        ProjectionLimits::default(),
    );
    (
        DeviceRuntime::new(identity, p, projections.clone()).unwrap(),
        projections,
    )
}
#[tokio::test]
async fn directory_composes_serial_virtual_and_only_publishes_real_differences() {
    let h = support::Harness::new().await;
    let p = provider(&h.host_id);
    let (runtime, projections) = runtime(&h, p.clone());
    let first = runtime.refresh().await.unwrap();
    assert_eq!(first.devices.len(), 2);
    assert!(
        first
            .devices
            .iter()
            .any(|d| d.device_id == id("virtual:echo"))
    );
    let serial = first
        .devices
        .iter()
        .find(|d| d.system_name == "COM42")
        .unwrap();
    assert_ne!(serial.device_id, id("COM42"));
    assert_ne!(serial.device_id, id("provider-temporary-id"));
    let revision = projections
        .snapshot(&h.actor, &id("host.devices"))
        .await
        .unwrap()
        .revision;
    assert_eq!(runtime.refresh().await.unwrap(), first);
    assert_eq!(
        projections
            .snapshot(&h.actor, &id("host.devices"))
            .await
            .unwrap()
            .revision,
        revision
    );
    *p.devices.lock().unwrap() = Err(HostError::new("ENUMERATION_FAILED", "injected"));
    let failed = runtime.refresh().await.unwrap();
    assert!(failed.stale);
    assert_eq!(failed.devices, first.devices);
    let stale_revision = projections
        .snapshot(&h.actor, &id("host.devices"))
        .await
        .unwrap()
        .revision;
    runtime.refresh().await.unwrap();
    assert_eq!(
        projections
            .snapshot(&h.actor, &id("host.devices"))
            .await
            .unwrap()
            .revision,
        stale_revision
    );
    runtime.stop();
    h.host.shutdown().await.unwrap();
}
#[tokio::test]
async fn periodic_discovery_publishes_unplug_failure_and_replug_without_a_refresh_request() {
    let h = support::Harness::new().await;
    let provider = provider(&h.host_id);
    let (runtime, projections) = runtime(&h, provider.clone());
    let ports = provider.devices.lock().unwrap().clone().unwrap();
    runtime.refresh().await.unwrap();
    let scope = id("host.devices");
    let snapshot = projections.snapshot(&h.actor, &scope).await.unwrap();
    let mut subscription = projections
        .subscribe(&h.actor, &scope, &snapshot.cursor)
        .await
        .unwrap();
    let mut cursor = snapshot.cursor;

    for (devices, stale, has_port) in [
        (Ok(Vec::new()), false, false),
        (
            Err(HostError::new("ENUMERATION_FAILED", "injected")),
            true,
            false,
        ),
        (Ok(ports), false, true),
    ] {
        *provider.devices.lock().unwrap() = devices;
        let delta = tokio::time::timeout(Duration::from_secs(5), subscription.next())
            .await
            .expect("periodic discovery should publish without a manual refresh")
            .unwrap()
            .unwrap();
        assert_eq!(delta.previous_cursor, cursor);
        assert_eq!(delta.event_type, id("devices.changed"));
        cursor = delta.cursor;
        let directory: DeviceList =
            serde_json::from_value(serde_json::to_value(delta.payload).unwrap()).unwrap();
        assert_eq!(directory.stale, stale);
        assert_eq!(directory.devices.len(), if has_port { 2 } else { 1 });
        assert_eq!(
            directory
                .devices
                .iter()
                .any(|device| device.system_name == "COM42"),
            has_port
        );
        assert!(
            directory
                .devices
                .iter()
                .any(|device| device.device_id == id("virtual:echo"))
        );
    }
    assert!(provider.opens.lock().unwrap().is_empty());
    runtime.stop();
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn opaque_id_resolves_trusted_locator_and_renumbering_preserves_identity() {
    let h = support::Harness::new().await;
    let p = provider(&h.host_id);
    let (runtime, _) = runtime(&h, p.clone());
    let first = runtime.refresh().await.unwrap();
    let serial = first
        .devices
        .iter()
        .find(|d| d.system_name == "COM42")
        .unwrap();
    let open = runtime.opener();
    assert!(open(&id("COM42"), &SerialConfiguration::default()).is_err());
    let old_scan = Arc::new(Gate::default());
    *p.publish_gate.lock().unwrap() = Some(old_scan.clone());
    old_scan.entered().await;
    p.devices.lock().unwrap().as_mut().unwrap()[0].system_name = "COM43".into();
    let next_scan = Arc::new(Gate::default());
    *p.gate.lock().unwrap() = Some(next_scan.clone());
    let refreshed = runtime.refresh();
    tokio::pin!(refreshed);
    tokio::select! {
        biased;
        result = &mut refreshed => panic!("Refresh returned before the held scan was released: {result:?}"),
        () = std::future::ready(()) => {}
    }
    old_scan.release();
    next_scan.entered().await;
    tokio::select! {
        biased;
        result = &mut refreshed => {
            next_scan.release();
            panic!("Refresh returned the previous scan: {result:?}");
        }
        () = std::future::ready(()) => {}
    }
    next_scan.release();
    let refreshed = tokio::time::timeout(Duration::from_secs(5), refreshed)
        .await
        .unwrap()
        .unwrap();
    assert!(
        refreshed.devices.iter().any(|device| {
            device.device_id == serial.device_id && device.system_name == "COM43"
        })
    );
    let mut transport = open(&serial.device_id, &SerialConfiguration::default()).unwrap();
    assert_eq!(p.opens.lock().unwrap()[0].system_name, "COM43");
    transport.close().unwrap();
    runtime.stop();
    h.host.shutdown().await.unwrap();
}
#[tokio::test]
async fn blocked_enumeration_is_single_flight_and_stop_does_not_wait_for_provider() {
    let h = support::Harness::new().await;
    let p = provider(&h.host_id);
    let gate = Arc::new(Gate::default());
    *p.gate.lock().unwrap() = Some(gate.clone());
    let (runtime, _) = runtime(&h, p.clone());
    gate.entered().await;
    let mut refreshes = vec![];
    for _ in 0..20 {
        let runtime = runtime.clone();
        refreshes.push(tokio::spawn(async move { runtime.refresh().await }));
    }
    tokio::time::sleep(Duration::from_millis(550)).await;
    assert!(!p.overlap.load(Ordering::SeqCst));
    let start = Instant::now();
    runtime.stop();
    assert!(start.elapsed() < Duration::from_millis(100));
    for refresh in refreshes {
        assert!(
            tokio::time::timeout(Duration::from_secs(1), refresh)
                .await
                .unwrap()
                .unwrap()
                .is_err()
        );
    }
    gate.release();
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn only_active_responsibility_retains_opaque_identity_across_disappearance() {
    let h = support::Harness::new().await;
    let p = provider(&h.host_id);
    let (runtime, _) = runtime(&h, p.clone());
    let first = runtime.refresh().await.unwrap();
    let serial = first
        .devices
        .iter()
        .find(|d| d.system_name == "COM42")
        .unwrap()
        .clone();
    runtime.pin(&serial).unwrap();
    *p.devices.lock().unwrap() = Ok(vec![]);
    runtime.refresh().await.unwrap();
    let mut returned = serial.clone();
    returned.device_id = id("replacement-provider-id");
    returned.system_name = "COM43".into();
    *p.devices.lock().unwrap() = Ok(vec![returned.clone()]);
    let restored = runtime.refresh().await.unwrap();
    assert!(
        restored
            .devices
            .iter()
            .any(|d| d.device_id == serial.device_id && d.system_name == "COM43")
    );
    runtime.unpin(&serial.device_id);
    *p.devices.lock().unwrap() = Ok(vec![]);
    runtime.refresh().await.unwrap();
    *p.devices.lock().unwrap() = Ok(vec![returned]);
    let fresh = runtime.refresh().await.unwrap();
    assert!(
        !fresh
            .devices
            .iter()
            .any(|d| d.device_id == serial.device_id)
    );
    runtime.stop();
    h.host.shutdown().await.unwrap();
}

fn saved_binding(device: &DeviceDescriptor, enabled: bool) -> DeviceBinding {
    DeviceBinding {
        binding_id: id("probe"),
        host_id: device.host_id.clone(),
        device_id: device.device_id.clone(),
        port_name: Some(device.system_name.clone()),
        fingerprint: device.fingerprint.clone(),
        configuration: SerialConfiguration::default(),
        reconnect: ReconnectPolicy {
            enabled,
            ..ReconnectPolicy::default()
        },
    }
}

async fn attach(
    h: &support::Harness,
    enabled: bool,
) -> (
    Arc<DeviceRuntime>,
    Arc<Provider>,
    Target,
    Arc<Mutex<DeviceBinding>>,
) {
    let p = provider(&h.host_id);
    let (runtime, _) = runtime(h, p.clone());
    let list = runtime.refresh().await.unwrap();
    let device = list
        .devices
        .iter()
        .find(|d| d.fingerprint.transport == DeviceTransportKind::Serial)
        .unwrap();
    let target = h.device(device.device_id.as_str());
    let binding = Arc::new(Mutex::new(saved_binding(device, enabled)));
    let saved = binding.clone();
    let provider = p.clone();
    h.host
        .devices()
        .attach_runtime(
            runtime.clone(),
            Arc::new(move |_, reference| {
                provider.binding_checks.fetch_add(1, Ordering::SeqCst);
                assert_eq!(reference.workspace_id, id("bench"));
                assert_eq!(reference.binding_id, id("probe"));
                Ok(saved.lock().unwrap().clone())
            }),
        )
        .unwrap();
    (runtime, p, target, binding)
}
fn bound_params() -> OpenParams {
    OpenParams {
        transport_params: None,
        configuration: SerialConfiguration::default(),
        binding: Some(DeviceBindingReference {
            workspace_id: id("bench"),
            binding_id: id("probe"),
        }),
    }
}
async fn open_bound(h: &support::Harness, device: &Target) -> HostResult<OpenResult> {
    h.host
        .devices()
        .open_authorized(
            &h.actor,
            device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
}
fn session_target(h: &support::Harness, opened: &OpenResult) -> Target {
    Target {
        host_id: h.host_id.clone(),
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
    }
}
async fn await_reconnect_state(
    h: &support::Harness,
    device: &Target,
    target: &Target,
    expected: &str,
) {
    // Native open is earlier than owner installation. Wait for the existing session CAS
    // to retain the new epoch/status before making an epoch-sensitive authorized query.
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let document = h
                .store
                .read_document(&id(&format!("device:{}", device.id)))
                .unwrap()
                .unwrap();
            let snapshot: SessionSnapshot =
                serde_json::from_value(serde_json::to_value(document.value).unwrap()).unwrap();
            let value = serde_json::to_value(&snapshot).unwrap();
            if snapshot.session_epoch == target.session_epoch.unwrap()
                && value["reconnect"]["state"] == expected
            {
                let live = h.host.devices().snapshot(target).await.unwrap();
                assert_eq!(live.session_epoch, snapshot.session_epoch);
                loop {
                    let published = h
                        .host
                        .projections()
                        .snapshot(&h.actor, &id(&format!("session:{}", target.id)))
                        .await
                        .unwrap();
                    let published: SessionSnapshot =
                        serde_json::from_value(serde_json::to_value(published.state).unwrap())
                            .unwrap();
                    assert_eq!(published.session_epoch, snapshot.session_epoch);
                    if serde_json::to_value(published).unwrap()["reconnect"]["state"] == expected {
                        return;
                    }
                    tokio::time::sleep(Duration::from_millis(1)).await;
                }
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
}
#[tokio::test]
async fn authorized_open_keeps_success_when_recent_document_is_unwritable_and_two_actors_share_owner()
 {
    let h = support::Harness::new().await;
    let (_, _, target, _) = attach(&h, false).await;
    h.store
        .compare_and_swap_document(
            &id("host:recent-devices"),
            0.into(),
            serde_json::from_value(serde_json::json!({"formatVersion":"9.0","entries":[]}))
                .unwrap(),
        )
        .unwrap();
    let cancelled = Arc::new(AtomicBool::new(false));
    let first = h
        .host
        .devices()
        .open_authorized(&h.actor, &target, bound_params(), cancelled.clone())
        .await
        .unwrap();
    assert_eq!(
        first.recent_error.as_ref().unwrap().code,
        "INVALID_DOCUMENT"
    );
    let second_actor = h.new_actor("second");
    let second = h
        .host
        .devices()
        .open_authorized(&second_actor, &target, bound_params(), cancelled)
        .await
        .unwrap();
    assert!(second.reused);
    assert_eq!(first.session_id, second.session_id);
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    assert_eq!(
        h.host
            .devices()
            .snapshot(&session_target(&h, &first))
            .await
            .unwrap()
            .state,
        SessionState::Open
    );
    h.host.shutdown().await.unwrap();
}
#[tokio::test]
async fn cancelled_open_and_changed_binding_configuration_never_reach_owner() {
    let h = support::Harness::new().await;
    let (_, _, target, binding) = attach(&h, true).await;
    let cancelled = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &target,
            bound_params(),
            Arc::new(AtomicBool::new(true)),
        )
        .await
        .unwrap_err();
    assert_eq!(cancelled.code, "CANCELLED");
    binding.lock().unwrap().configuration.parity = Parity::Even;
    let changed = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &target,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap_err();
    assert_eq!(changed.code, "CONFIGURATION_CONFLICT");
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 0);
    h.host.shutdown().await.unwrap();
}

async fn assert_stale_tx_rejected(h: &support::Harness, old: &Target) {
    let writes = h.write_count();
    let stale = h
        .host
        .invoke(
            &h.actor,
            h.call(
                old,
                "session.tx",
                serde_json::json!({"bytesBase64":"AQ==","writeWaitMs":"100"}),
            ),
        )
        .await
        .unwrap_err();
    assert_eq!(stale.code, "EPOCH_MISMATCH");
    assert_eq!(h.write_count(), writes);
}

fn same_model_replacement(original: &DeviceDescriptor) -> DeviceDescriptor {
    let mut other = original.clone();
    other.device_id = id("other-provider-id");
    other.fingerprint.serial_number = Some("unit-b".into());
    other.fingerprint.topology_path = Some("socket-b".into());
    other
}

#[tokio::test]
async fn reconnect_after_settled_disconnect_uses_same_session_new_epoch_and_does_not_replay_tx() {
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, true).await;
    let first = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    let old = session_target(&h, &first);
    await_reconnect_state(&h, &device, &old, "idle").await;
    let sent = h.send(&old).await;
    assert_eq!(support::receipt(&sent).outcome, TxOutcome::Accepted);
    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &old, "waiting").await;
    h.clock.advance_ms(499);
    tokio::time::sleep(Duration::from_millis(40)).await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    h.clock.advance_ms(1);
    support::until(|| h.probe.opens.load(Ordering::SeqCst) == 2).await;
    let new = Target {
        session_epoch: Some(first.session_epoch.checked_next().unwrap()),
        ..old.clone()
    };
    await_reconnect_state(&h, &device, &new, "idle").await;
    assert_eq!(h.write_count(), 1);
    assert_stale_tx_rejected(&h, &old).await;
    h.host.shutdown().await.unwrap();
}
// 首次轮询可能已经取得操作前的快照，等后续复核也完成再放行后端。
async fn observe_reconnect_during_control(
    h: &support::Harness,
    provider: &Provider,
    target: &Target,
) -> SessionSnapshot {
    let checks = provider.binding_checks.load(Ordering::SeqCst);
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let snapshot = h.host.devices().snapshot(target).await.unwrap();
            if snapshot.control_state != ControlState::Asserting
                && (snapshot.reconnect.as_ref().unwrap().state != ReconnectState::Idle
                    || provider.binding_checks.load(Ordering::SeqCst) >= checks + 3)
            {
                return snapshot;
            }
            tokio::time::sleep(Duration::from_millis(2)).await;
        }
    })
    .await
    .unwrap()
}

async fn disconnect_and_await_next_epoch(h: &support::Harness, device: &Target, target: &Target) {
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(h, device, target, "waiting").await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(500);
    let next = Target {
        session_epoch: Some(target.session_epoch.unwrap().checked_next().unwrap()),
        ..target.clone()
    };
    await_reconnect_state(h, device, &next, "idle").await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 2);
}

#[tokio::test]
async fn reconnect_after_finite_break_depends_on_confirmed_clear() {
    for clear_fails in [false, true] {
        let h = support::Harness::new().await;
        let (_, provider, device, _) = attach(&h, true).await;
        let opened = open_bound(&h, &device).await.unwrap();
        let target = session_target(&h, &opened);
        h.probe.clear_fails.store(clear_fails, Ordering::SeqCst);
        let pulse = h
            .invoke(h.call(
                &target,
                "session.break",
                serde_json::json!({"durationMs":"100"}),
            ))
            .await;

        // 用手动时钟维持 BREAK，等观察任务复核过进行中的隔离，再允许清线。
        support::until(|| h.probe.break_asserted.load(Ordering::SeqCst)).await;
        let during = observe_reconnect_during_control(&h, &provider, &target).await;
        h.clock.advance_ms(100);
        let done = h.wait(&pulse.operation_id).await;
        let status = during.reconnect.unwrap();
        assert_eq!(status.state, ReconnectState::Idle, "{status:?}");
        assert_eq!(during.control_state, ControlState::Asserted);
        let snapshot = h.host.devices().snapshot(&target).await.unwrap();
        if clear_fails {
            assert_eq!(done.state, OperationState::Unknown);
            assert!(matches!(
                done.result,
                Some(ActionResult::Break(ref receipt)) if receipt.clear.status == ControlStatus::Failed
            ));
            assert_eq!(snapshot.control_state, ControlState::Unknown);
            assert_eq!(snapshot.tx_gate, TxGate::ControlUnknown);
            await_reconnect_state(&h, &device, &target, "stopped").await;
            let shutdown = h.host.shutdown().await.unwrap_err();
            assert_eq!(shutdown.code, "SHUTDOWN_INCOMPLETE");
            let report: ShutdownReport =
                serde_json::from_value(serde_json::to_value(shutdown.details.unwrap()).unwrap())
                    .unwrap();
            assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
            assert!(!report.completed);
            assert!(report.unsettled_operation_ids.is_empty());
            assert_eq!(report.quarantined_sessions, vec![target]);
            assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
        } else {
            assert_eq!(done.state, OperationState::Succeeded);
            assert_eq!(snapshot.control_state, ControlState::Clear);
            assert_eq!(snapshot.tx_gate, TxGate::Ready);
            disconnect_and_await_next_epoch(&h, &device, &target).await;
            h.host.shutdown().await.unwrap();
        }
    }
}

async fn gated_configuration(partial: bool) -> (support::Harness, Target, Target, Arc<Gate>, Id) {
    let gate = Arc::new(Gate::default());
    let hold = gate.clone();
    let h = support::Harness::with_probe(support::Probe {
        on_configured: Some(Box::new(move |_| hold.hold())),
        ..Default::default()
    })
    .await;
    let (_, provider, device, _) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    h.probe
        .partial_configuration
        .store(partial, Ordering::SeqCst);
    let mut requested = SerialConfiguration::default();
    if partial {
        requested.parity = Parity::Even;
    }
    let mut call = h.call(
        &target,
        "session.configure",
        serde_json::json!({"requested": requested}),
    );
    call.expected_revision = Some(opened.revision);
    let operation = h.invoke(call).await;
    gate.entered().await;
    let during = observe_reconnect_during_control(&h, &provider, &target).await;
    let status = during.reconnect.unwrap();
    assert_eq!(status.state, ReconnectState::Idle, "{status:?}");
    assert_eq!(during.tx_gate, TxGate::ConfigurationPending);
    (h, device, target, gate, operation.operation_id)
}

#[tokio::test]
async fn reconnect_waits_for_configuration_result_before_stopping() {
    for partial in [false, true] {
        let (h, device, target, gate, operation) = gated_configuration(partial).await;
        gate.release();
        let done = h.wait(&operation).await;
        assert_eq!(done.state, OperationState::Succeeded);
        let Some(ActionResult::Configuration(receipt)) = done.result else {
            panic!("expected configuration receipt");
        };
        if partial {
            assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
            await_reconnect_state(&h, &device, &target, "stopped").await;
        } else {
            assert_eq!(receipt.tx_gate, TxGate::Ready);
            disconnect_and_await_next_epoch(&h, &device, &target).await;
        }
        h.host.shutdown().await.unwrap();
    }
}

#[tokio::test]
async fn explicit_close_cancels_registered_reconnect_responsibility() {
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, true).await;
    let opened = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    let target = session_target(&h, &opened);
    let closed = h
        .action(&target, "session.close", serde_json::json!({}))
        .await;
    assert_eq!(closed.state, OperationState::Succeeded);
    h.clock.advance_ms(100000);
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}
#[tokio::test]
async fn actual_revocation_stops_responsibility_and_restored_permission_does_not_revive_it() {
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    revoke_and_restore_permission(&h, &device, &target).await;
    assert_no_reconnect_after_revocation(&h, &target).await;
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn revocation_stops_reconnect_before_pending_configuration_returns() {
    let (h, device, target, gate, operation) = gated_configuration(false).await;
    // 在途配置仍持有临时隔离。撤权须独立停止重连，恢复权限也不能重建原责任。
    revoke_and_restore_permission(&h, &device, &target).await;
    let pending = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(pending.tx_gate, TxGate::ConfigurationPending);
    assert_eq!(
        h.store.get(&h.actor, &operation).unwrap().state,
        OperationState::Running
    );
    gate.release();
    let done = h.wait(&operation).await;
    assert_eq!(done.state, OperationState::Succeeded);
    let resumed = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(resumed.tx_gate, TxGate::Ready);
    assert_no_reconnect_after_revocation(&h, &target).await;
    h.host.shutdown().await.unwrap();
}

async fn revoke_and_restore_permission(h: &support::Harness, device: &Target, target: &Target) {
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    h.auth
        .revoke(
            &operator,
            RevokeParams {
                actor_id: h.actor.id().clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![device.clone()],
            },
        )
        .unwrap();
    await_reconnect_state(h, device, target, "stopped").await;
    let snapshot = h.host.devices().snapshot(target).await.unwrap();
    let stopped = snapshot.reconnect.unwrap();
    assert_eq!(stopped.last_error.unwrap().code, "PERMISSION_DENIED");
    h.auth
        .authorize(
            &operator,
            AuthorizeParams {
                client_id: h.actor.client_id().clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![device.clone()],
                expires_at: None,
            },
        )
        .unwrap();
    h.auth.require(&h.actor, "device.modify", device).unwrap();
}

async fn assert_no_reconnect_after_revocation(h: &support::Harness, target: &Target) {
    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(100000);
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    let state = h.host.devices().snapshot(target).await.unwrap();
    assert_eq!(state.state, SessionState::Disconnected);
    assert_eq!(state.reconnect.unwrap().state, ReconnectState::Stopped);
}
#[tokio::test]
async fn binding_change_and_cancel_each_stop_future_reconnects() {
    for cause in ["binding", "cancel"] {
        let h = support::Harness::new().await;
        let (_, _, device, binding) = attach(&h, true).await;
        let cancelled = Arc::new(AtomicBool::new(false));
        let opened = h
            .host
            .devices()
            .open_authorized(&h.actor, &device, bound_params(), cancelled.clone())
            .await
            .unwrap();
        let target = session_target(&h, &opened);
        match cause {
            "binding" => binding.lock().unwrap().reconnect.enabled = false,
            "cancel" => cancelled.store(true, Ordering::SeqCst),
            _ => unreachable!(),
        }
        await_reconnect_state(&h, &device, &target, "stopped").await;
        h.probe.read_fails.store(true, Ordering::SeqCst);
        support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
        h.probe.read_fails.store(false, Ordering::SeqCst);
        h.clock.advance_ms(100000);
        tokio::time::sleep(Duration::from_millis(40)).await;
        assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1, "cause: {cause}");
        h.host.shutdown().await.unwrap();
    }
}
enum ReopenStage {
    Open,
    Capabilities { fail_close: Option<Arc<Gate>> },
}

struct GatedCapabilities {
    transport: Box<dyn Transport>,
    gate: Arc<Gate>,
    fail_close: Option<Arc<Gate>>,
}

impl Transport for GatedCapabilities {
    fn capabilities(&self) -> TransportCapabilities {
        self.gate.hold();
        self.transport.capabilities()
    }

    fn read(&mut self, limit: usize, wait: Duration) -> BackendResult<ReadBlock> {
        self.transport.read(limit, wait)
    }

    fn begin_write(
        &mut self,
        bytes: WritePayload,
        wait: Duration,
        cancelled: Arc<AtomicBool>,
        closing: Arc<AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        self.transport.begin_write(bytes, wait, cancelled, closing)
    }

    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        self.transport.configure(config)
    }

    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
        self.transport.control(command)
    }

    fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        self.transport.begin_drain(request)
    }

    fn close(&mut self) -> BackendResult<()> {
        if let Some(gate) = &self.fail_close {
            gate.hold();
            return Err(HostError::new("TEST_CLOSE_FAILED", "Rejected handle close failed").into());
        }
        self.transport.close()
    }
}

struct PendingReopen {
    h: support::Harness,
    provider: Arc<Provider>,
    gate: Arc<Gate>,
    original: DeviceDescriptor,
    old: Target,
}

async fn delayed_reconnect(stage: ReopenStage) -> PendingReopen {
    delayed_reconnect_with_limit(stage, ReconnectPolicy::default().max_attempts).await
}

async fn delayed_reconnect_with_limit(
    stage: ReopenStage,
    max_attempts: PositiveU64,
) -> PendingReopen {
    let mut h = support::Harness::new().await;
    let gate = Arc::new(Gate::default());
    let delayed = gate.clone();
    let probe = h.probe.clone();
    let open = support::scripted_opener(probe.clone(), h.clock.clone());
    let mut p = provider(&h.host_id);
    Arc::get_mut(&mut p).unwrap().opener = Some(Arc::new(move |device, config| {
        let mut transport = open(device, config)?;
        if probe.opens.load(Ordering::SeqCst) == 2 {
            match &stage {
                ReopenStage::Open => delayed.hold(),
                ReopenStage::Capabilities { fail_close } => {
                    transport = Box::new(GatedCapabilities {
                        transport,
                        gate: delayed.clone(),
                        fail_close: fail_close.clone(),
                    });
                }
            }
        }
        Ok(transport)
    }));
    let (a, device, old) = open_recorded_device(&mut h, &p, max_attempts).await;
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &old, "waiting").await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(500);
    gate.entered().await;
    PendingReopen {
        h,
        provider: p,
        gate,
        original: a,
        old,
    }
}

async fn open_recorded_device(
    h: &mut support::Harness,
    p: &Arc<Provider>,
    max_attempts: PositiveU64,
) -> (DeviceDescriptor, Target, Target) {
    use serial_workbench_host::{Host, workspace::WorkspaceService};

    h.host.shutdown().await.unwrap();
    h.host =
        Host::with_device_provider(h.store.clone(), h.auth.clone(), h.clock.clone(), p.clone())
            .await
            .unwrap();
    // 沿用夹具中已获 device.modify 的客户端，用户控制身份不直接打开设备。
    let devices = h.host.devices();
    let list = devices.refresh().await.unwrap();
    let a = list
        .devices
        .into_iter()
        .find(|d| d.system_name == "COM42")
        .unwrap();
    let device = h.device(a.device_id.as_str());
    let mut binding = saved_binding(&a, true);
    binding.reconnect.max_attempts = max_attempts;
    WorkspaceService::new(h.store.clone(), id("bench"))
        .save(
            0.into(),
            WorkspaceDocument {
                bindings: vec![binding],
                ..Default::default()
            },
        )
        .unwrap();
    let opened = open_bound(h, &device).await.unwrap();
    (a, device, session_target(h, &opened))
}

#[tokio::test]
async fn reconnect_after_long_pause_opens_only_the_renumbered_original_and_never_replays_tx() {
    let mut h = support::Harness::new().await;
    let mut p = provider(&h.host_id);
    Arc::get_mut(&mut p).unwrap().opener =
        Some(support::scripted_opener(h.probe.clone(), h.clock.clone()));
    let (mut original, device, old) =
        open_recorded_device(&mut h, &p, ReconnectPolicy::default().max_attempts).await;
    assert_eq!(
        support::receipt(&h.send(&old).await).outcome,
        TxOutcome::Accepted
    );
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &old, "waiting").await;
    h.probe.read_fails.store(false, Ordering::SeqCst);

    // 只推进单调时钟。恢复时先看到同型号的 B，原设备 A 尚未出现。
    let other = same_model_replacement(&original);
    *p.devices.lock().unwrap() = Ok(vec![other.clone()]);
    let devices = h.host.devices();
    devices.refresh().await.unwrap();
    let scan = Arc::new(Gate::default());
    *p.publish_gate.lock().unwrap() = Some(scan.clone());
    h.clock.advance_ms(8 * 60 * 60 * 1000);
    scan.entered().await;
    scan.release();
    let missing = devices.refresh().await.unwrap();
    assert!(
        missing
            .devices
            .iter()
            .any(|d| d.system_name == "COM42" && d.device_id != device.id)
    );
    assert!(!missing.devices.iter().any(|d| d.device_id == device.id));
    let disconnected = devices.snapshot(&old).await.unwrap();
    assert_eq!(disconnected.state, SessionState::Disconnected);
    assert_eq!(disconnected.reconnect.unwrap().attempts, U64::from(0));
    assert_eq!(p.opens.lock().unwrap().len(), 1);

    original.system_name = "COM43".into();
    original.device_id = id("provider-temporary-id");
    *p.devices.lock().unwrap() = Ok(vec![other, original.clone()]);
    devices.refresh().await.unwrap();
    let next = Target {
        session_epoch: Some(old.session_epoch.unwrap().checked_next().unwrap()),
        ..old.clone()
    };
    await_reconnect_state(&h, &device, &next, "idle").await;
    let reopened = devices.snapshot(&next).await.unwrap();
    assert_eq!(reopened.device_id, device.id);
    assert_eq!(reopened.state, SessionState::Open);
    let opens = p.opens.lock().unwrap().clone();
    assert_eq!(opens.len(), 2);
    assert_eq!(opens[0].system_name, "COM42");
    assert_eq!(opens[1].system_name, "COM43");
    assert!(opens.iter().all(|d| d.fingerprint == original.fingerprint));
    assert_eq!(h.write_count(), 1);
    assert_stale_tx_rejected(&h, &old).await;
    let fresh = h
        .invoke(h.call(
            &next,
            "session.tx",
            serde_json::json!({"bytesBase64":"AP8=","writeWaitMs":"100"}),
        ))
        .await;
    assert_eq!(
        support::receipt(&h.wait(&fresh.operation_id).await).outcome,
        TxOutcome::Accepted
    );
    assert_eq!(h.write_count(), 2);
    assert_eq!(h.probe.writes.lock().unwrap()[1].1, [0, 255]);
    h.host.shutdown().await.unwrap();
}

impl PendingReopen {
    async fn rejected(&self) -> ReconnectStatus {
        tokio::time::timeout(Duration::from_secs(3), async {
            loop {
                let state = self
                    .h
                    .host
                    .devices()
                    .snapshot(&self.old)
                    .await
                    .expect("stale COM42 open advanced the epoch");
                assert_eq!(state.state, SessionState::Disconnected);
                let status = state.reconnect.unwrap();
                if status.state != ReconnectState::Attempting
                    && self.h.probe.closes.load(Ordering::SeqCst) == 2
                {
                    return status;
                }
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
        })
        .await
        .expect("the superseded handle must close before retry")
    }
}

#[tokio::test]
async fn reconnect_stops_on_the_last_failed_attempt_without_waiting_again() {
    let limit = PositiveU64::try_from(U64::from(1)).unwrap();
    let f = delayed_reconnect_with_limit(ReopenStage::Open, limit).await;
    move_port_during_reopen(&f, false).await;
    let status = f.rejected().await;
    assert_eq!(status.state, ReconnectState::Stopped);
    assert_eq!(status.attempts, U64::from(1));
    assert_eq!(status.last_error.unwrap().code, "RECONNECT_EXHAUSTED");
    f.h.clock.advance_ms(1_000);
    f.h.host.devices().refresh().await.unwrap();
    f.h.host.shutdown().await.unwrap();
    assert_eq!(f.h.probe.opens.load(Ordering::SeqCst), 2);
    assert!(f.h.probe.writes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn reconnect_discards_late_open_when_the_original_port_changes_owners() {
    assert_renumbered_reconnect(ReopenStage::Open, false).await;
}

#[tokio::test]
async fn reconnect_discards_late_open_even_if_the_original_port_returns() {
    assert_renumbered_reconnect(ReopenStage::Open, true).await;
}

#[tokio::test]
async fn reconnect_discards_late_open_when_the_port_moves_during_capabilities() {
    assert_renumbered_reconnect(ReopenStage::Capabilities { fail_close: None }, false).await;
}

#[tokio::test]
async fn reconnect_stops_when_an_unpublished_handle_fails_to_close() {
    assert_reopen_cleanup_failure(false).await;
}

#[tokio::test]
async fn reconnect_stops_before_rebind_when_unpublished_cleanup_fails() {
    assert_reopen_cleanup_failure(true).await;
}

async fn add_duplicate_during_reopen(f: &PendingReopen) {
    let devices = f.h.host.devices();
    let mut duplicate = f.original.clone();
    duplicate.device_id = id("duplicate-provider-id");
    duplicate.system_name = "COM43".into();
    duplicate.fingerprint.topology_path = Some("socket-b".into());
    f.provider
        .devices
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .push(duplicate);
    let list = tokio::time::timeout(Duration::from_secs(3), devices.refresh())
        .await
        .unwrap()
        .unwrap();
    assert!(list.devices.contains(&f.original));
    assert!(list.devices.iter().any(|d| d.system_name == "COM43"));
}

async fn assert_reopen_cleanup_failure(duplicate: bool) {
    let close = Arc::new(Gate::default());
    let f = delayed_reconnect_with_limit(
        ReopenStage::Capabilities {
            fail_close: Some(close.clone()),
        },
        PositiveU64::try_from(U64::from(1)).unwrap(),
    )
    .await;
    let device = f.h.device(f.original.device_id.as_str());
    if duplicate {
        add_duplicate_during_reopen(&f).await;
        f.gate.release();
    } else {
        move_port_during_reopen(&f, false).await;
    }
    close.entered().await;
    // 退避到期且目录已刷新，未完成的清理不能消耗新的尝试。
    f.h.clock.advance_ms(1_000);
    let devices = f.h.host.devices();
    let during = tokio::time::timeout(Duration::from_secs(3), async {
        devices.refresh().await?;
        devices.snapshot(&f.old).await
    })
    .await;
    close.release();
    let during = during.unwrap().unwrap();
    assert_eq!(during.state, SessionState::Disconnected);
    let pending = during.reconnect.unwrap();
    assert_eq!(pending.attempts, U64::from(1));
    assert_eq!(pending.state, ReconnectState::Attempting);
    await_reconnect_state(&f.h, &device, &f.old, "stopped").await;
    let stopped = devices.snapshot(&f.old).await.unwrap().reconnect.unwrap();
    assert_eq!(stopped.attempts, U64::from(1));
    assert_eq!(stopped.last_error.unwrap().code, "CONTROL_UNKNOWN");
    assert_eq!(f.h.probe.opens.load(Ordering::SeqCst), 2);
    assert!(f.h.probe.writes.lock().unwrap().is_empty());
    let shutdown = f.h.host.shutdown().await.unwrap_err();
    assert_eq!(shutdown.code, "SHUTDOWN_INCOMPLETE");
    let report: ShutdownReport =
        serde_json::from_value(serde_json::to_value(shutdown.details.unwrap()).unwrap()).unwrap();
    assert!(!report.completed);
    assert!(
        report
            .failures
            .iter()
            .any(|error| error.code == "TEST_CLOSE_FAILED")
    );
}

async fn move_port_during_reopen(f: &PendingReopen, restore_original: bool) {
    let devices = f.h.host.devices();
    let device = f.h.device(f.original.device_id.as_str());
    // 重试已取走 A 的旧定位。接纳前 A 被重编号，B 占用 COM42，A 的不透明 ID 保持不变。
    let refresh = tokio::time::timeout(Duration::from_secs(3), async {
        {
            let mut directory = f.provider.devices.lock().unwrap();
            let ports = directory.as_mut().unwrap();
            let b = same_model_replacement(&ports[0]);
            ports[0].system_name = "COM43".into();
            ports.push(b);
        }
        let list = devices.refresh().await.unwrap();
        assert!(
            list.devices
                .iter()
                .any(|d| d.device_id == device.id && d.system_name == "COM43")
        );
        assert!(
            list.devices
                .iter()
                .any(|d| d.device_id != device.id && d.system_name == "COM42")
        );
        if restore_original {
            {
                let mut directory = f.provider.devices.lock().unwrap();
                let ports = directory.as_mut().unwrap();
                ports.truncate(1);
                ports[0].system_name = "COM42".into();
            }
            let restored = devices.refresh().await.unwrap();
            assert!(restored.devices.contains(&f.original));
        }
    })
    .await;
    f.gate.release();
    refresh.unwrap();
}

async fn assert_renumbered_reconnect(stage: ReopenStage, restore_original: bool) {
    let f = delayed_reconnect(stage).await;
    let devices = f.h.host.devices();
    let device = f.h.device(f.original.device_id.as_str());
    move_port_during_reopen(&f, restore_original).await;
    assert_eq!(f.rejected().await.state, ReconnectState::Waiting);
    f.h.clock.advance_ms(1_000);
    let next = Target {
        session_epoch: Some(f.old.session_epoch.unwrap().checked_next().unwrap()),
        ..f.old.clone()
    };
    await_reconnect_state(&f.h, &device, &next, "idle").await;
    let current = devices.snapshot(&next).await.unwrap();
    assert_eq!(current.state, SessionState::Open);
    assert_eq!(current.device_id, device.id);
    let attempts = f.provider.opens.lock().unwrap().clone();
    assert_eq!(attempts.len(), 3);
    assert_eq!(attempts[1].system_name, "COM42");
    let expected = if restore_original { "COM42" } else { "COM43" };
    assert_eq!(attempts[2].system_name, expected);
    assert_eq!(attempts[2].fingerprint, f.original.fingerprint);
    f.h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn reconnect_requires_rebind_when_a_duplicate_appears_during_open() {
    let f = delayed_reconnect(ReopenStage::Open).await;
    let devices = f.h.host.devices();
    add_duplicate_during_reopen(&f).await;

    // 在下一次扫描前就必须处理已确认的歧义，不能先转回普通退避等待。
    let scan = Arc::new(Gate::default());
    *f.provider.gate.lock().unwrap() = Some(scan.clone());
    f.gate.release();
    let rejected = f.rejected().await;
    f.provider
        .devices
        .lock()
        .unwrap()
        .as_mut()
        .unwrap()
        .truncate(1);
    scan.release();
    assert_eq!(rejected.state, ReconnectState::RequiresRebind);
    assert_eq!(rejected.last_error.unwrap().code, "REQUIRES_REBIND");
    f.h.clock.advance_ms(100_000);
    let restored = devices.refresh().await.unwrap();
    assert!(restored.devices.contains(&f.original));
    assert!(!restored.devices.iter().any(|d| d.system_name == "COM43"));
    let unchanged = devices.snapshot(&f.old).await.unwrap();
    assert_eq!(unchanged.state, SessionState::Disconnected);
    assert_eq!(
        unchanged.reconnect.unwrap().state,
        ReconnectState::RequiresRebind
    );
    assert_eq!(f.h.probe.opens.load(Ordering::SeqCst), 2);
    f.h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn reconnect_waits_for_a_scan_started_after_disconnect_before_using_the_port() {
    let h = support::Harness::new().await;
    let (_, p, device, _) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    // 旧扫描已取得原设备，断线后才交付结果。下一轮才会看见插口变化。
    let old = Arc::new(Gate::default());
    *p.publish_gate.lock().unwrap() = Some(old.clone());
    old.entered().await;
    p.devices.lock().unwrap().as_mut().unwrap()[0]
        .fingerprint
        .topology_path = Some("different-socket".into());
    let fresh = Arc::new(Gate::default());
    *p.gate.lock().unwrap() = Some(fresh.clone());
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &target, "waiting").await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(500);
    old.release();
    fresh.entered().await;
    assert_rebind_after_scan(&h, &p, &device, &target, &fresh).await;
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn reconnect_rechecks_identity_when_backoff_expires_even_after_a_successful_scan() {
    let h = support::Harness::new().await;
    let (runtime, p, device, _) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &target, "waiting").await;
    h.probe.read_fails.store(false, Ordering::SeqCst);

    // 退避期间已成功扫描到原设备。下一次扫描尚未交付时，同名端口换了插口。
    runtime.refresh().await.unwrap();
    let fresh = Arc::new(Gate::default());
    *p.gate.lock().unwrap() = Some(fresh.clone());
    fresh.entered().await;
    p.devices.lock().unwrap().as_mut().unwrap()[0]
        .fingerprint
        .topology_path = Some("different-socket".into());
    h.clock.advance_ms(500);
    assert_rebind_after_scan(&h, &p, &device, &target, &fresh).await;
    h.host.shutdown().await.unwrap();
}

async fn assert_rebind_after_scan(
    h: &support::Harness,
    p: &Provider,
    device: &Target,
    target: &Target,
    fresh: &Gate,
) {
    // 足够跨过一次尝试的全部绑定复核，目录阻塞不能妨碍撤权和停止检查。
    let checks = p.binding_checks.load(Ordering::SeqCst);
    support::until(|| {
        h.probe.opens.load(Ordering::SeqCst) != 1
            || p.binding_checks.load(Ordering::SeqCst) >= checks + 8
    })
    .await;
    let opens = h.probe.opens.load(Ordering::SeqCst);
    fresh.release();
    assert_eq!(opens, 1, "reopened using a stale device identity");
    await_reconnect_state(h, device, target, "requires_rebind").await;
    let status = h
        .host
        .devices()
        .snapshot(target)
        .await
        .unwrap()
        .reconnect
        .unwrap();
    assert_eq!(status.attempts, U64::from(0));
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
}

fn add_duplicate_serial(p: &Provider, original_port: &str) {
    let mut devices = p.devices.lock().unwrap();
    let devices = devices.as_mut().unwrap();
    devices[0].system_name = original_port.into();
    let mut duplicate = devices[0].clone();
    duplicate.device_id = id("duplicate");
    duplicate.system_name = "COM43".into();
    duplicate.fingerprint.topology_path = Some("socket-b".into());
    devices.push(duplicate);
}

#[tokio::test]
async fn reassigned_device_id_requires_rebind_even_after_the_duplicate_disappears() {
    let h = support::Harness::new().await;
    let (runtime, p, device, binding) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    add_duplicate_serial(&p, "COM44");
    let ambiguous = runtime.refresh().await.unwrap();
    let moved = ambiguous
        .devices
        .iter()
        .find(|d| d.system_name == "COM44")
        .unwrap();
    assert_ne!(moved.device_id, device.id);
    p.devices.lock().unwrap().as_mut().unwrap().truncate(1);
    let current = runtime.refresh().await.unwrap();
    let remaining = current
        .devices
        .iter()
        .find(|d| d.system_name == "COM44")
        .unwrap();
    assert_eq!(remaining.device_id, moved.device_id);
    assert_eq!(remaining.fingerprint, binding.lock().unwrap().fingerprint);

    // 指纹已恢复唯一，目录中的设备 ID 仍与原会话不同。
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &target, "requires_rebind").await;
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(snapshot.state, SessionState::Disconnected);
    assert_eq!(snapshot.session_epoch, opened.session_epoch);
    let status = snapshot.reconnect.unwrap();
    assert_eq!(status.attempts, U64::from(0));
    assert_eq!(status.last_error.unwrap().code, "REQUIRES_REBIND");
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn duplicate_serial_requires_review_but_explicit_open_can_keep_the_original_device_id() {
    let h = support::Harness::new().await;
    let (runtime, p, device, binding) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    add_duplicate_serial(&p, "COM42");
    h.probe.read_fails.store(true, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &target, "requires_rebind").await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(500);
    // 原设备仍在同一位置。确认这只设备时，绑定字段可以完全不变。
    let original = runtime.descriptor(&device.id).unwrap();
    assert_eq!(original.system_name, "COM42");
    assert_eq!(original.fingerprint, binding.lock().unwrap().fingerprint);
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    let confirmed = open_bound(&h, &device).await.unwrap();
    assert_eq!(confirmed.session_id, opened.session_id);
    assert_eq!(
        confirmed.session_epoch,
        opened.session_epoch.checked_next().unwrap()
    );
    await_reconnect_state(&h, &device, &session_target(&h, &confirmed), "idle").await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 2);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn topology_change_is_observable_requires_rebind_and_never_opens() {
    let h = support::Harness::new().await;
    let (runtime, p, device, binding) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    p.devices.lock().unwrap().as_mut().unwrap()[0]
        .fingerprint
        .topology_path = Some("different-socket".into());
    let moved = runtime.refresh().await.unwrap();
    let moved = moved
        .devices
        .iter()
        .find(|d| d.system_name == "COM42")
        .unwrap();
    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(100000);
    await_reconnect_state(&h, &device, &target, "requires_rebind").await;
    let moved_target = h.device(moved.device_id.as_str());
    let error = open_bound(&h, &moved_target).await.unwrap_err();
    assert_eq!(error.code, "REQUIRES_REBIND");
    // 已提示重绑后，即使旧位置重新出现，也不能再由原责任认领设备。
    p.devices.lock().unwrap().as_mut().unwrap()[0]
        .fingerprint
        .topology_path = Some("socket-a".into());
    h.clock.advance_ms(500);
    let restored = runtime.refresh().await.unwrap();
    let restored = restored
        .devices
        .iter()
        .find(|d| d.system_name == "COM42")
        .unwrap();
    assert_ne!(restored.device_id, device.id);
    assert_eq!(
        h.host.devices().snapshot(&target).await.unwrap().state,
        SessionState::Disconnected
    );
    // 更新已确认的绑定本身不打开端口，下一次显式打开才登记新责任。
    binding.lock().unwrap().device_id = restored.device_id.clone();
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    let confirmed = h.device(restored.device_id.as_str());
    let reopened = open_bound(&h, &confirmed).await.unwrap();
    await_reconnect_state(&h, &confirmed, &session_target(&h, &reopened), "idle").await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 2);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn host_restart_advances_epoch_and_does_not_restore_old_reconnect_responsibility() {
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, true).await;
    h.host
        .devices()
        .open_authorized(
            &h.actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    let previous = h.store.identity().unwrap();
    h.host.shutdown().await.unwrap();
    let store =
        serial_workbench_host::storage::Store::open_with_clock(h.dir.path(), h.clock.clone())
            .unwrap();
    let next = store.begin_instance().unwrap();
    assert!(next.instance_epoch > previous.instance_epoch);
    let auth = serial_workbench_host::auth::AuthService::with_clock(
        store.clone(),
        ContextToken::try_from("next-control").unwrap(),
        h.clock.clone(),
    );
    let opens = Arc::new(AtomicUsize::new(0));
    let count = opens.clone();
    let host = serial_workbench_host::Host::with_runtime(
        store,
        auth,
        h.clock.clone(),
        Arc::new(move |_, config| {
            count.fetch_add(1, Ordering::SeqCst);
            Ok(Box::new(VirtualTransport::new(config.clone())))
        }),
    )
    .await
    .unwrap();
    h.clock.advance_ms(100000);
    tokio::time::sleep(Duration::from_millis(60)).await;
    assert_eq!(opens.load(Ordering::SeqCst), 0);
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    host.shutdown().await.unwrap();
}

fn history(target: &Target) -> StreamReadParams {
    StreamReadParams {
        session_id: target.id.clone(),
        session_epoch: target.session_epoch.unwrap(),
        start_event_seq: 1.into(),
        max_events: 20.into(),
        max_bytes: 65536.into(),
    }
}

async fn read_rx(h: &support::Harness, target: &Target, expected: &str) -> StreamReadResult {
    tokio::time::timeout(Duration::from_secs(5), async {
        loop {
            let (page, _lease) = h
                .host
                .streams()
                .read_prepared(&h.actor, history(target))
                .await
                .unwrap()
                .into_parts();
            assert!(!page.has_more);
            assert!(page.events.iter().all(|event| event.session_id == target.id
                && Some(event.session_epoch) == target.session_epoch));
            if let Some(rx) = page.events.iter().find_map(|event| match &event.payload {
                RawPayload::Rx(rx) => Some(rx),
                _ => None,
            }) {
                assert_eq!(rx.bytes_base64.as_str(), expected);
                assert_eq!(rx.byte_start, U64::from(0));
                return page;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn settled_rx_failure_with_old_queued_tx_reconnects_without_replaying_queue() {
    let (peer, incoming) = std::sync::mpsc::sync_channel::<&[u8]>(1);
    let incoming = Mutex::new(incoming);
    let h = support::Harness::with_probe(support::Probe {
        read_source: Some(Box::new(move |limit, wait| {
            let bytes = incoming
                .lock()
                .unwrap()
                .recv_timeout(wait)
                .unwrap_or_default();
            assert!(bytes.len() <= limit);
            Ok(ReadBlock {
                bytes: bytes.into(),
                message: None,
            })
        })),
        ..Default::default()
    })
    .await;
    let (runtime, provider, device, _) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    let reader = h
        .host
        .streams()
        .open_session_events(
            &h.actor,
            &StreamKey {
                session_id: target.id.clone(),
                session_epoch: opened.session_epoch,
            },
        )
        .await
        .unwrap();
    peer.try_send(b"before").unwrap();
    read_rx(&h, &target, "YmVmb3Jl").await;
    let gate = Arc::new(Gate::default());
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
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"1000"}),
        ))
        .await;
    gate.entered().await;
    let queued = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"BgcICQo=","writeWaitMs":"1000"}),
        ))
        .await;
    h.probe.read_fails.store(true, Ordering::SeqCst);
    tokio::time::timeout(Duration::from_secs(1), async {
        while h.host.devices().snapshot(&target).await.unwrap().state != SessionState::Disconnected
        {
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    })
    .await
    .unwrap();
    gate.release();
    let settled = h.wait(&first.operation_id).await;
    assert_eq!(support::receipt(&settled).outcome, TxOutcome::Accepted);
    let rejected = h.wait(&queued.operation_id).await;
    assert_eq!(support::receipt(&rejected).outcome, TxOutcome::Rejected);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    await_reconnect_state(&h, &device, &target, "waiting").await;
    let before = read_rx(&h, &target, "YmVmb3Jl").await;
    // 同型号的另一只适配器占用旧端口，原设备带着同一份身份依据换号回来。
    let mut original = provider.devices.lock().unwrap().as_ref().unwrap()[0].clone();
    let replacement = same_model_replacement(&original);
    *provider.devices.lock().unwrap() = Ok(vec![replacement.clone()]);
    runtime.refresh().await.unwrap();
    original.system_name = "COM43".into();
    *provider.devices.lock().unwrap() = Ok(vec![replacement, original]);
    let restored = runtime.refresh().await.unwrap();
    assert!(
        restored
            .devices
            .iter()
            .any(|entry| entry.device_id == device.id && entry.system_name == "COM43")
    );
    h.clock.advance_ms(500);
    let next = Target {
        session_epoch: Some(opened.session_epoch.checked_next().unwrap()),
        ..target.clone()
    };
    await_reconnect_state(&h, &device, &next, "idle").await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 2);
    peer.try_send(b"after").unwrap();
    let after = read_rx(&h, &next, "YWZ0ZXI=").await;
    assert!(
        !after
            .events
            .iter()
            .any(|event| matches!(event.payload, RawPayload::TxIntent(_) | RawPayload::Tx(_)))
    );
    // 新代已接收，旧代读取器仍可重读已结算的历史和断线终态。
    let (retained, end) = reader.read_prepared(history(&target)).await.unwrap();
    assert_eq!(retained.into_parts().0, before);
    assert!(matches!(
        end.unwrap().reason,
        SessionEndReason::BackendFault { .. }
    ));
    assert_eq!(h.write_count(), 1);
    assert_eq!(h.probe.writes.lock().unwrap()[0].1, [1, 2, 3, 4, 5]);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn stale_discovery_cannot_authorize_open_from_a_retained_locator() {
    let h = support::Harness::new().await;
    let (runtime, p, device, _) = attach(&h, false).await;
    *p.devices.lock().unwrap() = Err(HostError::new("ENUMERATION_FAILED", "injected"));
    assert!(runtime.refresh().await.unwrap().stale);
    let error = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap_err();
    assert_eq!(error.code, "DISCOVERY_STALE");
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 0);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn unsettled_configuration_survives_disconnect_and_never_reopens() {
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, true).await;
    let opened = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    let target = session_target(&h, &opened);
    h.probe.partial_configuration.store(true, Ordering::SeqCst);
    let mut call = h.call(&target, "session.configure", serde_json::json!({"requested": SerialConfiguration { parity: Parity::Even, ..Default::default() }}));
    call.expected_revision = Some(h.host.devices().snapshot(&target).await.unwrap().revision);
    let operation = h.invoke(call).await;
    let completed = h.wait(&operation.operation_id).await;
    assert!(
        matches!(completed.result, Some(ActionResult::Configuration(ref receipt)) if receipt.tx_gate == TxGate::ConfigurationPending)
    );
    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    assert_eq!(
        h.host.devices().snapshot(&target).await.unwrap().tx_gate,
        TxGate::ConfigurationPending
    );
    h.clock.advance_ms(100000);
    await_reconnect_state(&h, &device, &target, "stopped").await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

fn rapid_revoke_and_reauthorize(h: &support::Harness, device: &Target) {
    let operator = h
        .auth
        .authenticate_user_control(
            &id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    // No await between these changes: watch may coalesce them into a single wake.
    h.auth
        .revoke(
            &operator,
            RevokeParams {
                actor_id: h.actor.id().clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![device.clone()],
            },
        )
        .unwrap();
    h.auth
        .authorize(
            &operator,
            AuthorizeParams {
                client_id: h.actor.client_id().clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![device.clone()],
                expires_at: None,
            },
        )
        .unwrap();
    assert!(h.auth.require(&h.actor, "device.modify", device).is_ok());
}

#[tokio::test]
async fn revoke_and_reauthorize_during_reopen_stops_without_publishing_another_wait() {
    let f = delayed_reconnect(ReopenStage::Open).await;
    let device = f.h.device(f.original.device_id.as_str());
    rapid_revoke_and_reauthorize(&f.h, &device);
    let projections = f.h.host.projections();
    let scope = id(&format!("session:{}", f.old.id));
    let snapshot = projections.snapshot(&f.h.actor, &scope).await.unwrap();
    let mut changes = projections
        .subscribe(&f.h.actor, &scope, &snapshot.cursor)
        .await
        .unwrap();
    f.gate.release();

    // 即使等待状态很短，订阅者也不能先收到一次无效的重试承诺。
    let delta = tokio::time::timeout(Duration::from_secs(3), changes.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    drop(changes);
    assert_eq!(delta.event_type.as_str(), "session.changed");
    let first: SessionSnapshot =
        serde_json::from_value(serde_json::to_value(delta.payload).unwrap()).unwrap();
    assert_eq!(Some(first.session_epoch), f.old.session_epoch);
    assert_eq!(first.state, SessionState::Disconnected);
    let status = first.reconnect.unwrap();
    assert_eq!(status.state, ReconnectState::Stopped);
    assert_eq!(status.attempts, U64::from(1));
    assert_eq!(status.last_error.unwrap().code, "PERMISSION_DENIED");
    support::until(|| f.h.probe.closes.load(Ordering::SeqCst) == 2).await;
    f.h.clock.advance_ms(1_000);
    f.h.host.devices().refresh().await.unwrap();
    f.h.host.shutdown().await.unwrap();
    assert_eq!(f.h.probe.opens.load(Ordering::SeqCst), 2);
    assert!(f.h.probe.writes.lock().unwrap().is_empty());
}

#[tokio::test]
async fn rapid_revoke_and_reauthorize_cannot_revive_the_original_responsibility() {
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, true).await;
    let opened = open_bound(&h, &device).await.unwrap();
    let target = session_target(&h, &opened);
    rapid_revoke_and_reauthorize(&h, &device);
    await_reconnect_state(&h, &device, &target, "stopped").await;
    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    h.clock.advance_ms(100000);
    tokio::time::sleep(Duration::from_millis(40)).await;
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn successful_explicit_reuse_updates_recent_and_retains_failure_diagnostic_without_reopening()
{
    let h = support::Harness::new().await;
    let (_, _, device, _) = attach(&h, false).await;
    let first = h
        .host
        .devices()
        .open_authorized(
            &h.actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    let recent_before = h.host.devices().recent().unwrap();
    let actor = h.new_actor("second-recent-actor");
    let reused = h
        .host
        .devices()
        .open_authorized(
            &actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    assert!(reused.reused);
    assert_eq!(first.session_id, reused.session_id);
    let recent_after = h.host.devices().recent().unwrap();
    assert!(
        recent_after.revision > recent_before.revision,
        "a newly accepted explicit open must refresh global recent even when the owner is reused"
    );
    assert_eq!(recent_after.entries.len(), 1);
    let malformed =
        serde_json::from_value(serde_json::json!({"formatVersion":"9.0","entries":[]})).unwrap();
    h.store
        .compare_and_swap_document(&id("host:recent-devices"), recent_after.revision, malformed)
        .unwrap();
    let result = h
        .host
        .devices()
        .open_authorized(
            &actor,
            &device,
            bound_params(),
            Arc::new(AtomicBool::new(false)),
        )
        .await
        .unwrap();
    assert!(result.reused);
    assert_eq!(result.recent_error.unwrap().code, "INVALID_DOCUMENT");
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    assert_eq!(
        h.host
            .devices()
            .snapshot(&session_target(&h, &first))
            .await
            .unwrap()
            .state,
        SessionState::Open
    );
    h.host.shutdown().await.unwrap();
}
