mod support;
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    auth::{AuthService, AuthenticatedActor},
    device::{TransportOpener, virtual_backend::VirtualTransport},
    storage::Store,
};
use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
    },
    time::Duration,
};
use support::{Harness, ManualClock, id};

fn query(host: &Store, actor: &AuthenticatedActor, target: &Target, action: &str) -> Query {
    Query {
        protocol_version: ProtocolVersion::V1_0,
        host_id: target.host_id.clone(),
        instance_epoch: host.identity().unwrap().instance_epoch,
        actor_id: actor.id().clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: id(action),
        target: target.clone(),
        params: JsonObject::default(),
        reveal_target: RevealTarget {
            page_id: id("workbench"),
            workspace_id: None,
            session_id: None,
            panel_id: None,
            result_ref: None,
        },
    }
}
async fn metrics(h: &Harness, actor: &AuthenticatedActor, target: &Target) -> serde_json::Value {
    let result = h
        .host
        .query(actor, query(&h.store, actor, target, "session.metrics"))
        .await;
    assert!(
        result.is_ok(),
        "session.metrics must be a public read query: {result:?}"
    );
    let wire = serde_json::to_value(result.unwrap()).unwrap();
    assert_eq!(wire["kind"], "session_metrics");
    wire["value"].clone()
}

#[tokio::test]
async fn two_hosts_bracket_rx_on_independent_monotonic_clocks_without_writes() {
    async fn endpoint() -> (Harness, Target, Arc<AtomicBool>) {
        let pending = Arc::new(AtomicBool::new(false));
        let trigger = pending.clone();
        let h = Harness::with_probe(support::Probe {
            read_source: Some(Box::new(move |_, wait| {
                let bytes: Arc<[u8]> = if trigger.swap(false, Ordering::SeqCst) {
                    Arc::from([7])
                } else {
                    std::thread::sleep(wait);
                    Arc::from([])
                };
                Ok(ReadBlock {
                    bytes,
                    message: None,
                })
            })),
            ..Default::default()
        })
        .await;
        let target = h.open("clock-reference").await;
        (h, target, pending)
    }
    async fn observe(h: &Harness, target: &Target) -> u64 {
        metrics(h, &h.actor, target).await["observedMonoNs"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap()
    }
    async fn receive(h: &Harness, target: &Target, trigger: &AtomicBool) -> u64 {
        trigger.store(true, Ordering::SeqCst);
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let (page, _lease) = h
                    .host
                    .streams()
                    .read_prepared(
                        &h.actor,
                        StreamReadParams {
                            session_id: target.id.clone(),
                            session_epoch: target.session_epoch.unwrap(),
                            start_event_seq: 1.into(),
                            max_events: 20.into(),
                            max_bytes: 65536.into(),
                        },
                    )
                    .await
                    .unwrap()
                    .into_parts();
                for event in page.events {
                    if matches!(event.payload, RawPayload::Rx(_)) {
                        assert_eq!(event.host_id, target.host_id);
                        assert_eq!(
                            event.time.clock_id,
                            id(&format!("clock-{}", event.instance_epoch.get()))
                        );
                        assert_eq!(event.time.precision.source, TimeSource::HostRead);
                        assert_eq!(event.time.precision.resolution_ns.get(), 1_000_000);
                        assert_eq!(
                            event.time.precision.sync_method,
                            "host_suspend_inclusive_quantized"
                        );
                        return event.time.source_mono_ns.get();
                    }
                }
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .unwrap()
    }
    let (local, a, first) = endpoint().await;
    let (remote, b, second) = endpoint().await;
    assert_ne!(a.host_id, b.host_id);
    local.clock.advance_ms(9);
    let before = observe(&local, &a).await;
    local.clock.advance_ms(1);
    let other = observe(&remote, &b).await;
    let rx_local = receive(&local, &a, &first).await;
    let rx_remote = receive(&remote, &b, &second).await;
    local.clock.advance_ms(1);
    let after = observe(&local, &a).await;
    assert_eq!(after - before, 2_000_000);
    let offset = i128::from(before + (after - before) / 2) - i128::from(other);
    assert_eq!(offset, 10_000_000);
    assert_eq!(i128::from(rx_local), i128::from(rx_remote) + offset);
    assert_eq!((local.write_count(), remote.write_count()), (0, 0));
}

// Break caught: query replay or another observer counts intent bytes again.
#[tokio::test]
async fn metrics_are_shared_and_count_only_unique_final_accepted_and_unknown_ranges() {
    let h = Harness::new().await;
    let target = h.open("observability-tx").await;
    let observer = h.auth.authenticate(&id("observer"), None).unwrap().actor;
    let before = h.host.activity_count();
    assert_eq!(
        metrics(&h, &observer, &target).await["txAcceptedBytes"],
        "0"
    );
    assert_eq!(
        h.host.activity_count(),
        before,
        "polling must not publish activity projections"
    );
    let mut optional_receipts = Vec::new();
    let mut unknown_operation = None;
    for (accepted, unknown, expected_accepted, expected_unknown) in [
        (3, false, "3", "0"),
        (0, false, "3", "0"),
        (2, true, "5", "3"),
    ] {
        h.probe.steps.lock().unwrap().push_back(support::WriteStep {
            accepted,
            unknown,
            gate: None,
            advance_ms: 0,
        });
        let call = h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        );
        let operation = h.invoke(call.clone()).await;
        let settled = h.wait(&operation.operation_id).await;
        if unknown {
            assert_eq!(settled.state, OperationState::Unknown);
            unknown_operation = Some(settled);
        } else if settled.result.is_some() {
            optional_receipts.push(ObjectRef {
                host_id: settled.execution_host_id,
                kind: ResourceKind::try_from("operation").unwrap(),
                id: settled.operation_id,
                revision: Some(settled.revision),
            });
        }
        let duplicate = h.invoke(call).await;
        assert_eq!(duplicate.operation_id, operation.operation_id);
        let first = metrics(&h, &h.actor, &target).await;
        let second = metrics(&h, &observer, &target).await;
        assert_eq!(first, second);
        assert_eq!(first["txAcceptedBytes"], expected_accepted);
        assert_eq!(first["txUnknownBytes"], expected_unknown);
        assert_eq!(first["txAcceptedBytesPerSecond"], expected_accepted);
    }
    h.clock.advance_ms(1000);
    let idle = metrics(&h, &observer, &target).await;
    assert_eq!(idle["txAcceptedBytesPerSecond"], "0");
    assert_eq!(idle["txAcceptedBytes"], "5");
    assert_eq!(idle["txWriteErrors"], "3");
    assert!(idle.get("lineErrorReports").is_none());
    assert_eq!(idle["frameCountsAvailable"], false);
    // 真实关闭允许退出，但历史 unknown TX、隔离标记和证据仍须保留。
    let unknown_operation = unknown_operation.unwrap();
    let mut report = h.host.quiesce(ShutdownMode::CancelAndSettle).await.unwrap();
    // 回执已可查时，前两笔任务仍可能在收尾。每条可选证据只能匹配一次。
    report.evidence_refs.retain(|reference| {
        if let Some(index) = optional_receipts.iter().position(|item| item == reference) {
            optional_receipts.swap_remove(index);
            return false;
        }
        true
    });
    assert_eq!(
        report,
        ShutdownReport {
            mode: ShutdownMode::CancelAndSettle,
            completed: true,
            excluded_operation_id: None,
            unsettled_operation_ids: vec![],
            quarantined_sessions: vec![],
            evidence_refs: vec![ObjectRef {
                host_id: unknown_operation.execution_host_id.clone(),
                kind: ResourceKind::try_from("operation").unwrap(),
                id: unknown_operation.operation_id.clone(),
                revision: Some(unknown_operation.revision),
            }],
            failures: vec![],
        }
    );
    assert_eq!(
        h.store
            .get(&h.actor, &unknown_operation.operation_id)
            .unwrap(),
        unknown_operation,
        "shutdown must retain the unique unknown TX settlement"
    );
    let state = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(state.state, SessionState::Closed);
    assert_eq!(state.tx_gate, TxGate::ControlUnknown);
    assert_eq!(h.probe.close_calls.load(Ordering::SeqCst), 1);
    assert_eq!(h.probe.closes.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

// Break caught: reconnect resets totals, starts duration before native open, or keeps duration running after disconnect.
#[tokio::test]
async fn reconnect_preserves_session_totals_but_replaces_driver_reports_and_duration() {
    let h = Harness::new().await;
    let old = LineErrorSource::default();
    *h.probe.line_reports.lock().unwrap() = Some(old.clone());
    let first = h.open("observability-reconnect").await;
    old.lock().unwrap().framing = 7.into();
    h.send(&first).await;
    h.clock.advance_ms(750);
    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 1).await;
    let disconnected = metrics(&h, &h.actor, &first).await;
    assert_eq!(disconnected["connectionDurationMs"], "750");
    assert_eq!(disconnected["rxReadErrors"], "1");
    assert_eq!(disconnected["lineErrorReports"]["framing"], "7");
    h.clock.advance_ms(2250);
    assert_eq!(
        metrics(&h, &h.actor, &first).await["connectionDurationMs"],
        "750"
    );
    h.probe.read_fails.store(false, Ordering::SeqCst);
    let next = LineErrorSource::default();
    *h.probe.line_reports.lock().unwrap() = Some(next.clone());
    let second = h.open("observability-reconnect").await;
    old.lock().unwrap().framing = 8.into();
    next.lock().unwrap().parity = 2.into();
    assert_eq!(first.id, second.id);
    assert_ne!(first.session_epoch, second.session_epoch);
    h.clock.advance_ms(20);
    let reconnected = metrics(&h, &h.actor, &second).await;
    assert_eq!(reconnected["lineErrorReports"]["framing"], "0");
    assert_eq!(reconnected["lineErrorReports"]["parity"], "2");
    assert_eq!(reconnected["txAcceptedBytes"], "5");
    assert_eq!(reconnected["rxReadErrors"], "1");
    assert_eq!(reconnected["connectionDurationMs"], "20");
    assert_eq!(reconnected["txAcceptedBytesPerSecond"], "0");
    let stale = h
        .host
        .query(
            &h.actor,
            query(&h.store, &h.actor, &first, "session.metrics"),
        )
        .await;
    assert_eq!(stale.unwrap_err().code, "EPOCH_MISMATCH");

    h.probe.read_fails.store(true, Ordering::SeqCst);
    support::until(|| h.probe.closes.load(Ordering::SeqCst) == 2).await;
    h.probe.read_fails.store(false, Ordering::SeqCst);
    *h.probe.line_reports.lock().unwrap() = None;
    let third = h.open("observability-reconnect").await;
    let unsupported = metrics(&h, &h.actor, &third).await;
    assert!(unsupported.get("lineErrorReports").is_none());
    assert_eq!(unsupported["rxReadErrors"], "2");
    h.host.shutdown().await.unwrap();
}

#[derive(Default)]
struct InputProbe {
    reports: LineErrorSource,
    mask: AtomicUsize,
    error: Mutex<Option<&'static str>>,
    read_gate: Mutex<Option<Arc<support::Gate>>>,
    rx: AtomicUsize,
    samples: AtomicUsize,
}
struct InputTransport {
    inner: VirtualTransport,
    probe: Arc<InputProbe>,
    clock: Arc<ManualClock>,
}
impl Transport for InputTransport {
    fn line_error_reports(&self) -> Option<LineErrorSource> {
        Some(self.probe.reports.clone())
    }
    fn capabilities(&self) -> TransportCapabilities {
        self.inner.capabilities()
    }
    fn read(&mut self, _: usize, _: Duration) -> BackendResult<ReadBlock> {
        let gate = self.probe.read_gate.lock().unwrap().take();
        if let Some(gate) = gate {
            gate.hold();
        }
        Ok(ReadBlock {
            bytes: vec![7; self.probe.rx.swap(0, Ordering::SeqCst)].into(),
            message: None,
        })
    }
    fn begin_write(
        &mut self,
        bytes: WritePayload,
        wait: Duration,
        cancelled: Arc<AtomicBool>,
        closing: Arc<AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        self.inner.begin_write(bytes, wait, cancelled, closing)
    }
    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        self.inner.configure(config)
    }
    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
        if matches!(command, ControlCommand::ModemStatus) {
            self.probe.samples.fetch_add(1, Ordering::SeqCst);
            self.clock.advance_ms(7);
            if let Some(code) = *self.probe.error.lock().unwrap() {
                return Err(HostError::new(code, "scripted input failure").into());
            }
            let mask = self.probe.mask.load(Ordering::SeqCst);
            return Ok(ControlResult::Modem {
                cts: mask & 1 != 0,
                dsr: mask & 2 != 0,
                ring: mask & 4 != 0,
                carrier: mask & 8 != 0,
            });
        }
        self.inner.control(command)
    }
    fn begin_drain(&mut self, request: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        self.inner.begin_drain(request)
    }
    fn close(&mut self) -> BackendResult<()> {
        self.inner.close()
    }
}
struct InputHarness {
    _dir: tempfile::TempDir,
    store: Store,
    host: Host,
    actor: AuthenticatedActor,
    clock: Arc<ManualClock>,
    probe: Arc<InputProbe>,
    target: Target,
}
impl InputHarness {
    async fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let clock = Arc::new(ManualClock(AtomicU64::new(0)));
        let store = Store::open_with_clock(dir.path(), clock.clone()).unwrap();
        let identity = store.begin_instance().unwrap();
        let auth = AuthService::with_clock(
            store.clone(),
            ContextToken::try_from("observability-secret").unwrap(),
            clock.clone(),
        );
        let actor = auth
            .authenticate(&id("read-only-observer"), None)
            .unwrap()
            .actor;
        let probe = Arc::new(InputProbe::default());
        let p = probe.clone();
        let c = clock.clone();
        let opener: TransportOpener = Arc::new(move |_, config| {
            c.advance_ms(40);
            Ok(Box::new(InputTransport {
                inner: VirtualTransport::new(config.clone()),
                probe: p.clone(),
                clock: c.clone(),
            }))
        });
        let host = Host::with_runtime(store.clone(), auth, clock.clone(), opener)
            .await
            .unwrap();
        let device = Target {
            host_id: identity.host_id,
            kind: ResourceKind::try_from("device").unwrap(),
            id: id("observability-inputs"),
            session_id: None,
            session_epoch: None,
        };
        let opened = host
            .devices()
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
        let target = Target {
            host_id: device.host_id,
            kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(),
            session_id: Some(opened.session_id),
            session_epoch: Some(opened.session_epoch),
        };
        Self {
            _dir: dir,
            store,
            host,
            actor,
            clock,
            probe,
            target,
        }
    }
    async fn sample(&self) -> HostResult<QueryResult> {
        self.host
            .query(
                &self.actor,
                query(&self.store, &self.actor, &self.target, "session.inputs"),
            )
            .await
    }
}

#[tokio::test]
async fn driver_reports_are_passive_and_not_read_errors() {
    let h = InputHarness::new().await;
    let read = || async {
        let result = h
            .host
            .query(
                &h.actor,
                query(&h.store, &h.actor, &h.target, "session.metrics"),
            )
            .await
            .unwrap();
        serde_json::to_value(result).unwrap()["value"].clone()
    };
    assert_eq!(read().await["lineErrorReports"]["framing"], "0");
    h.probe.reports.lock().unwrap().framing = 3.into();
    for _ in 0..2 {
        let metrics = read().await;
        assert_eq!(metrics["lineErrorReports"]["framing"], "3");
        assert_eq!(metrics["rxReadErrors"], "0");
    }
    assert_eq!(h.probe.samples.load(Ordering::SeqCst), 0);
    h.host.shutdown().await.unwrap();
}

// Break caught: returning DTR/RTS values, stale cache, query-time timestamps, or requiring a write lease.
#[tokio::test]
async fn public_inputs_sample_all_bits_at_owner_time_without_write_authority() {
    let h = InputHarness::new().await;
    for mask in 0..16 {
        h.probe.mask.store(mask, Ordering::SeqCst);
        let result = h.sample().await;
        assert!(
            result.is_ok(),
            "read-only public input sampling: {result:?}"
        );
        let wire = serde_json::to_value(result.unwrap()).unwrap();
        assert_eq!(wire["kind"], "session_inputs");
        let value = &wire["value"];
        assert_eq!(value["sessionId"], h.target.id.as_str());
        assert_eq!(value["sessionEpoch"], "1");
        assert_eq!(value["cts"], mask & 1 != 0);
        assert_eq!(value["dsr"], mask & 2 != 0);
        assert_eq!(value["ri"], mask & 4 != 0);
        assert_eq!(value["cd"], mask & 8 != 0);
        assert_eq!(
            value["sampledMonoNs"],
            (40_000_000 + (mask + 1) * 7_000_000).to_string()
        );
        assert_eq!(value["sampledAt"], "2026-11-07T00:00:00Z");
    }
    assert_eq!(h.host.activity_count(), 0);
    assert!(
        h.host
            .devices()
            .snapshot(&h.target)
            .await
            .unwrap()
            .lease
            .is_none()
    );
    h.host.shutdown().await.unwrap();
}

// Break caught: masking backend errors with an older successful modem sample.
#[tokio::test]
async fn inputs_propagate_backend_failure_and_reject_old_epoch() {
    let h = InputHarness::new().await;
    let initial = h.sample().await;
    assert!(
        initial.is_ok(),
        "initial sample must be available: {initial:?}"
    );
    for code in ["UNSUPPORTED_CAPABILITY", "BACKEND_IO"] {
        *h.probe.error.lock().unwrap() = Some(code);
        assert_eq!(h.sample().await.unwrap_err().code, code);
    }
    let mut stale = h.target.clone();
    stale.session_epoch = Some(0.into());
    let before = h.probe.samples.load(Ordering::SeqCst);
    let result = h
        .host
        .query(
            &h.actor,
            query(&h.store, &h.actor, &stale, "session.inputs"),
        )
        .await;
    assert_eq!(result.unwrap_err().code, "EPOCH_MISMATCH");
    assert_eq!(h.probe.samples.load(Ordering::SeqCst), before);
    h.host.shutdown().await.unwrap();
}

// Break caught: observable RX is counted only when a client reads its stream, or duration includes opener time.
#[tokio::test]
async fn rx_metrics_are_counted_before_any_observer_and_expire_when_idle() {
    let h = InputHarness::new().await;
    h.probe.rx.store(13, Ordering::SeqCst);
    support::until(|| h.probe.rx.load(Ordering::SeqCst) == 0).await;
    // A sample is an owner barrier after the RX read has completed.
    let barrier = h.sample().await;
    assert!(barrier.is_ok(), "owner sample barrier: {barrier:?}");
    let result = h
        .host
        .query(
            &h.actor,
            query(&h.store, &h.actor, &h.target, "session.metrics"),
        )
        .await;
    assert!(result.is_ok(), "public RX metrics: {result:?}");
    let value = serde_json::to_value(result.unwrap()).unwrap()["value"].clone();
    assert_eq!(value["rxBytes"], "13");
    assert_eq!(value["rxBytesPerSecond"], "13");
    assert_eq!(value["connectionDurationMs"], "7");
    h.clock.advance_ms(1000);
    let value = serde_json::to_value(
        h.host
            .query(
                &h.actor,
                query(&h.store, &h.actor, &h.target, "session.metrics"),
            )
            .await
            .unwrap(),
    )
    .unwrap();
    assert_eq!(value["value"]["rxBytesPerSecond"], "0");
    assert_eq!(value["value"]["rxBytes"], "13");
    h.host.shutdown().await.unwrap();
}

// Break caught: queued cancellation is misclassified as physical write failure.
#[tokio::test]
async fn cancellation_before_dispatch_does_not_count_as_a_write_error() {
    let h = Harness::new().await;
    let target = h.open("observability-cancel").await;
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
    let queued = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
        .await;
    h.cancel(&queued).await;
    gate.release();
    h.wait(&first.operation_id).await;
    h.wait(&queued.operation_id).await;
    let value = metrics(&h, &h.actor, &target).await;
    assert_eq!(value["txAcceptedBytes"], "5");
    assert_eq!(value["txUnknownBytes"], "0");
    assert_eq!(value["txWriteErrors"], "0");
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn empty_os_queue_does_not_confirm_a_cancelled_or_timed_out_drain() {
    for cancel in [true, false] {
        let h = Harness::with_probe(support::Probe {
            drain_hold: AtomicBool::new(true),
            read_source: Some(Box::new(|_, _| {
                Ok(ReadBlock {
                    bytes: Arc::from([]),
                    message: None,
                })
            })),
            ..Default::default()
        })
        .await;
        let target = h.open("drain-observation").await;
        let drain = h
            .invoke(h.call(&target, "tx.drain", serde_json::json!({"writeWaitMs":"10"})))
            .await;
        support::until(|| h.probe.drain_started.load(Ordering::SeqCst)).await;
        h.clock.advance_ms(9);
        let before = h.host.activity_count();
        let status = h
            .host
            .query(
                &h.actor,
                query(&h.store, &h.actor, &target, "tx.queueStatus"),
            )
            .await
            .unwrap();
        assert!(matches!(status, QueryResult::Queue(v) if v.pending_bytes.get() == 0));
        assert_eq!(
            h.host.activity_count(),
            before,
            "queue polling should stay silent"
        );
        let current = || h.store.get(&h.actor, &drain.operation_id).unwrap();
        assert_eq!(current().state, OperationState::Running);
        if cancel {
            h.cancel(&drain).await;
        } else {
            h.clock.advance_ms(1);
        }
        let done = h.wait(&drain.operation_id).await;
        let stopped = h.probe.drain_cancelled.lock().unwrap().clone().unwrap();
        assert!(stopped.load(Ordering::SeqCst));
        assert_eq!(done.state, OperationState::Unknown);
        assert_eq!(
            done.result,
            Some(ActionResult::Drained(DrainReceipt {
                status: ControlStatus::Unknown,
            }))
        );
        assert_eq!(
            h.host.devices().snapshot(&target).await.unwrap().tx_gate,
            TxGate::ControlUnknown
        );
        h.probe.drain_release.store(true, Ordering::SeqCst);
        h.host.shutdown().await.unwrap();
        assert_eq!(current(), done);
    }
}

// Break caught: sampling fills all owner slots or a cancelled sample still touches the backend.
#[tokio::test]
async fn sampling_is_bounded_and_cancelled_query_releases_without_blocking_control_or_close() {
    let h = InputHarness::new().await;
    let gate = Arc::new(support::Gate::default());
    *h.probe.read_gate.lock().unwrap() = Some(gate.clone());
    gate.entered().await;
    let mut first = Box::pin(h.sample());
    let mut competing = Box::pin(h.sample());
    // Pending during authorization does not prove that a sample holds the owner permit.
    let busy = tokio::time::timeout(Duration::from_secs(1), async {
        tokio::select! {
            result = first.as_mut() => result,
            result = competing.as_mut() => result,
        }
    })
    .await
    .expect("a competing sample must reject while the device read is blocked");
    let busy = busy.unwrap_err();
    assert_eq!(busy.code, "HOST_BUSY");
    assert_eq!(busy.message, "An input sample is already pending");
    for _ in 0..12 {
        let result = tokio::time::timeout(Duration::from_millis(100), h.sample())
            .await
            .expect("sampling flood must reject promptly");
        assert_eq!(result.unwrap_err().code, "HOST_BUSY");
    }
    let mut queue = Box::pin(h.host.query(
        &h.actor,
        query(&h.store, &h.actor, &h.target, "tx.queueStatus"),
    ));
    assert!(
        tokio::time::timeout(Duration::from_millis(10), queue.as_mut())
            .await
            .is_err(),
        "normal queue query must retain capacity"
    );
    drop(first);
    drop(competing);
    gate.release();
    assert!(
        tokio::time::timeout(Duration::from_secs(1), queue)
            .await
            .unwrap()
            .is_ok()
    );
    assert_eq!(
        h.probe.samples.load(Ordering::SeqCst),
        0,
        "cancelled sample never reaches modem read"
    );
    assert!(h.sample().await.is_ok());
    tokio::time::timeout(Duration::from_secs(1), h.host.shutdown())
        .await
        .unwrap()
        .unwrap();
}
