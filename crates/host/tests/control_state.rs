#[path = "control_state/baud_trial.rs"]
mod baud_trial;
#[path = "control_state/rs485.rs"]
mod rs485;
mod support;
use serial_workbench_core::*;
use std::{
    collections::VecDeque,
    sync::{Arc, atomic::Ordering},
};

#[derive(Default)]
struct ControlProbe {
    turnaround: std::sync::Mutex<Vec<rs485::Step>>,
    driver_direction: std::sync::atomic::AtomicBool,
    rts_unsupported: std::sync::atomic::AtomicBool,
    drain_unsupported: std::sync::atomic::AtomicBool,
    clear_rts_unknown: std::sync::atomic::AtomicBool,
    drain_failed: std::sync::atomic::AtomicBool,
    commands: std::sync::Mutex<Vec<ControlCommand>>,
    writes: std::sync::atomic::AtomicUsize,
    configure_error: std::sync::atomic::AtomicBool,
    configuration_unsupported: std::sync::atomic::AtomicBool,
    next_application: std::sync::Mutex<Option<ConfigApplication>>,
    write_gate: std::sync::Mutex<Option<std::sync::Arc<support::Gate>>>,
    unknown_line_close: std::sync::Mutex<Option<std::sync::Arc<support::Gate>>>,
    assert_gate: std::sync::Mutex<Option<std::sync::Arc<support::Gate>>>,
    purge_ranges: std::sync::Mutex<Vec<DirectionalRange>>,
    next_rx: std::sync::Mutex<VecDeque<Arc<[u8]>>>,
    rx_on_write: std::sync::Mutex<Vec<Arc<[u8]>>>,
    pending_bytes: std::sync::atomic::AtomicU64,
}
struct UnknownLine(ControlLine);

impl PendingLineControl for UnknownLine {
    fn poll(&mut self) -> Option<BackendResult<ControlResult>> {
        Some(Ok(ControlResult::LineUnknown {
            line: self.0,
            error: HostError::new("CONTROL_UNKNOWN", "Line acknowledgement lost"),
        }))
    }
}

struct ControlTransport(std::sync::Arc<ControlProbe>);
impl Transport for ControlTransport {
    fn capabilities(&self) -> TransportCapabilities {
        let driver = self.0.driver_direction.load(Ordering::SeqCst);
        TransportCapabilities {
            semantics: TransportSemantics::Stream,
            configuration: !self.0.configuration_unsupported.load(Ordering::SeqCst),
            dtr: true,
            rts: !driver && !self.0.rts_unsupported.load(Ordering::SeqCst),
            finite_break: true,
            queue_status: true,
            drain: !self.0.drain_unsupported.load(Ordering::SeqCst),
            purge_rx: true,
            purge_tx: true,
            driver_rs485: driver.then_some(DriverRs485 {
                rs422: false,
                tx_rts: true,
                after_rts: false,
                rx_during_tx: false,
                before_ms: 7,
                after_ms: 12,
            }),
        }
    }
    fn read(&mut self, _: usize, _: std::time::Duration) -> BackendResult<ReadBlock> {
        Ok(ReadBlock {
            bytes: self
                .0
                .next_rx
                .lock()
                .unwrap()
                .pop_front()
                .unwrap_or_default(),
            message: None,
        })
    }
    fn begin_write(
        &mut self,
        bytes: WritePayload,
        _: std::time::Duration,
        _: std::sync::Arc<std::sync::atomic::AtomicBool>,
        _: std::sync::Arc<std::sync::atomic::AtomicBool>,
    ) -> BackendResult<Box<dyn PendingWrite>> {
        self.0.writes.fetch_add(1, Ordering::SeqCst);
        let chunks = std::mem::take(&mut *self.0.rx_on_write.lock().unwrap());
        self.0.next_rx.lock().unwrap().extend(chunks);
        self.0
            .turnaround
            .lock()
            .unwrap()
            .push(rs485::Step::Write(bytes.len()));
        self.0
            .pending_bytes
            .store(bytes.len() as u64, Ordering::SeqCst);
        let gate = self.0.write_gate.lock().unwrap().take();
        Ok(support::pending_write(
            BackendWrite {
                accepted_ranges: vec![ByteRange {
                    start: 0.into(),
                    end: (bytes.len() as u64).into(),
                }],
                unknown_ranges: vec![],
                error: None,
            },
            gate,
        ))
    }
    fn configure(&mut self, config: &SerialConfiguration) -> BackendResult<ConfigApplication> {
        if self.0.configuration_unsupported.load(Ordering::SeqCst) {
            return Err(HostError::new("UNSUPPORTED_CAPABILITY", "No line configuration").into());
        }
        if let Some(application) = self.0.next_application.lock().unwrap().take() {
            return Ok(application);
        }
        if self.0.configure_error.load(Ordering::SeqCst) {
            // 后端可能已应用部分字段，错误本身不能证明未修改硬件。
            return Err(HostError::new(
                "BACKEND_CONFIGURATION",
                "Configuration stopped after hardware change",
            )
            .into());
        }
        let readback: JsonObject =
            serde_json::from_value(serde_json::to_value(config).unwrap()).unwrap();
        Ok(ConfigApplication {
            fields: readback
                .iter()
                .map(|(field, actual)| ConfigField {
                    field: field.clone(),
                    status: FieldStatus::Applied,
                    actual: Some(actual.clone()),
                })
                .collect(),
            readback,
        })
    }
    fn control(&mut self, command: ControlCommand) -> BackendResult<ControlResult> {
        self.0.commands.lock().unwrap().push(command.clone());
        Ok(match command {
            ControlCommand::Purge { .. } => ControlResult::Purged {
                ranges: self.0.purge_ranges.lock().unwrap().clone(),
                unknown_extent: true,
            },
            ControlCommand::SetLine { line, value } => {
                if line == ControlLine::Rts {
                    self.0
                        .turnaround
                        .lock()
                        .unwrap()
                        .push(rs485::Step::Rts(value));
                    if !value && self.0.clear_rts_unknown.load(Ordering::SeqCst) {
                        return Ok(ControlResult::LineUnknown {
                            line,
                            error: HostError::new(
                                "CONTROL_UNKNOWN",
                                "RTS clear acknowledgement lost",
                            ),
                        });
                    }
                }
                ControlResult::Line { line, value }
            }
            ControlCommand::AssertBreak => {
                if let Some(gate) = self.0.assert_gate.lock().unwrap().take() {
                    gate.hold();
                }
                ControlResult::Break { asserted: true }
            }
            ControlCommand::ClearBreak => ControlResult::Break { asserted: false },
            ControlCommand::QueueStatus => ControlResult::Queue {
                pending_bytes: self.0.pending_bytes.load(Ordering::SeqCst).into(),
            },
            ControlCommand::ModemStatus | ControlCommand::TerminalSize(_) => {
                return Err(HostError::new(
                    "UNSUPPORTED_CAPABILITY",
                    "Unsupported test transport control",
                )
                .into());
            }
        })
    }
    fn begin_line_control(
        &mut self,
        line: ControlLine,
        _: bool,
        _: std::sync::Arc<std::sync::atomic::AtomicBool>,
        _: std::sync::Arc<std::sync::atomic::AtomicBool>,
    ) -> Option<BackendResult<Box<dyn PendingLineControl>>> {
        self.0.unknown_line_close.lock().unwrap().as_ref()?;
        Some(Ok(Box::new(UnknownLine(line))))
    }
    fn begin_drain(&mut self, _: DrainRequest) -> BackendResult<Box<dyn PendingDrain>> {
        Ok(Box::new(ProbeDrain(Some(self.0.clone()), false)))
    }
    fn close(&mut self) -> BackendResult<()> {
        if let Some(gate) = self.0.unknown_line_close.lock().unwrap().take() {
            gate.hold();
        }
        Ok(())
    }
}
struct ProbeDrain(Option<std::sync::Arc<ControlProbe>>, bool);

impl PendingDrain for ProbeDrain {
    fn poll(&mut self) -> Option<BackendResult<ControlResult>> {
        if !std::mem::replace(&mut self.1, true) {
            return None;
        }
        let probe = self.0.take()?;
        probe.turnaround.lock().unwrap().push(rs485::Step::Drain);
        if probe.drain_failed.load(Ordering::SeqCst) {
            return Some(Ok(ControlResult::Drained {
                status: ControlStatus::Failed,
                error: Some(HostError::new("DRAIN_FAILED", "Drain failed")),
            }));
        }
        probe.pending_bytes.store(0, Ordering::SeqCst);
        Some(Ok(ControlResult::Drained {
            status: ControlStatus::Confirmed,
            error: None,
        }))
    }
}

async fn control_harness() -> (support::Harness, std::sync::Arc<ControlProbe>) {
    let mut h = support::Harness::new().await;
    h.host.shutdown().await.unwrap();
    let probe = std::sync::Arc::new(ControlProbe::default());
    let p = probe.clone();
    h.host = serial_workbench_host::Host::with_runtime(
        h.store.clone(),
        h.auth.clone(),
        h.clock.clone(),
        std::sync::Arc::new(move |_, _| Ok(Box::new(ControlTransport(p.clone())))),
    )
    .await
    .unwrap();
    (h, probe)
}

#[tokio::test]
async fn unknown_line_publishes_isolation_and_stops_duration_before_backend_close() {
    let (h, probe) = control_harness().await;
    let target = h.open("line-unknown").await;
    let devices = h.host.devices();
    let before = devices.snapshot(&target).await.unwrap();
    let scope = support::id(&format!("session:{}", target.id));
    let projections = h.host.projections();
    let snapshot = projections.snapshot(&h.actor, &scope).await.unwrap();
    let mut changes = projections
        .subscribe(&h.actor, &scope, &snapshot.cursor)
        .await
        .unwrap();
    let gate = std::sync::Arc::new(support::Gate::default());
    *probe.unknown_line_close.lock().unwrap() = Some(gate.clone());
    h.clock.advance_ms(137);
    let op = h
        .invoke(h.call(
            &target,
            "session.control",
            serde_json::json!({"line": ControlLine::Dtr, "value": true}),
        ))
        .await;
    gate.entered().await;
    h.clock.advance_ms(800);
    let during_close = devices.metrics(&target).unwrap();
    gate.release();

    let done = h.wait(&op.operation_id).await;
    assert_eq!(done.state, OperationState::Unknown);
    let delta = tokio::time::timeout(std::time::Duration::from_secs(2), changes.next())
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert_eq!(delta.event_type.as_str(), "session.changed");
    let first: SessionSnapshot =
        serde_json::from_value(serde_json::to_value(delta.payload).unwrap()).unwrap();
    assert_eq!(first.state, SessionState::Disconnected);
    assert_eq!(first.tx_gate, TxGate::ControlUnknown);
    assert_eq!(first.revision, before.revision.checked_next().unwrap());
    assert_eq!(first, devices.snapshot(&target).await.unwrap());
    let latest = projections.snapshot(&h.actor, &scope).await.unwrap();
    assert_eq!(
        serde_json::to_value(first).unwrap(),
        serde_json::to_value(latest.state).unwrap()
    );
    assert_eq!(during_close.connection_duration_ms.get(), 137);
    h.clock.advance_ms(500);
    assert_eq!(
        devices
            .metrics(&target)
            .unwrap()
            .connection_duration_ms
            .get(),
        137
    );
    h.host.shutdown().await.unwrap();
}

async fn configure_even(h: &support::Harness, target: &Target, revision: U64) -> Operation {
    let mut call = h.call(
        target,
        "session.configure",
        serde_json::json!({"requested": SerialConfiguration {
            parity: Parity::Even,
            ..Default::default()
        }}),
    );
    call.expected_revision = Some(revision);
    let op = h.invoke(call).await;
    h.wait(&op.operation_id).await
}

#[tokio::test]
async fn flow_changes_reserve_only_the_owned_line_before_dispatch_to_the_device() {
    let (h, probe) = control_harness().await;
    let target = h.open("flow-control").await;
    for (flow_control, owned) in [
        (FlowControl::RtsCts, Some(ControlLine::Rts)),
        (FlowControl::DsrDtr, Some(ControlLine::Dtr)),
        (FlowControl::XonXoff, None),
        (FlowControl::None, None),
    ] {
        let before = h.host.devices().snapshot(&target).await.unwrap();
        let requested = SerialConfiguration {
            flow_control,
            ..before.configuration
        };
        let mut call = h.call(
            &target,
            "session.configure",
            serde_json::json!({"requested":requested}),
        );
        call.expected_revision = Some(before.revision);
        let admitted = h.invoke(call).await;
        let applied = h.wait(&admitted.operation_id).await;
        assert_eq!(applied.state, OperationState::Succeeded);
        let current = h.host.devices().snapshot(&target).await.unwrap();
        assert_eq!(current.configuration.flow_control, flow_control);
        assert_eq!(current.tx_gate, TxGate::Ready);
        for line in [ControlLine::Rts, ControlLine::Dtr] {
            for value in [true, false] {
                let op = h
                    .action(
                        &target,
                        "session.control",
                        serde_json::json!({"line":line, "value":value}),
                    )
                    .await;
                let sent = std::mem::take(&mut *probe.commands.lock().unwrap());
                if Some(line) == owned {
                    assert_eq!(op.state, OperationState::Failed);
                    assert_eq!(op.error.unwrap().code, "CONTROL_CONFLICT");
                    assert!(sent.is_empty());
                } else {
                    assert_eq!(op.state, OperationState::Succeeded);
                    assert!(matches!(
                        sent.as_slice(),
                        [ControlCommand::SetLine { line: l, value: v }] if (*l, *v) == (line, value)
                    ));
                    let Some(ActionResult::Control(receipt)) = op.result else {
                        panic!("missing line receipt");
                    };
                    assert_eq!(receipt.line, line);
                    assert_eq!(receipt.requested, value);
                    assert_eq!(receipt.status, ControlStatus::Confirmed);
                    assert_eq!(receipt.actual, Some(value));
                }
            }
        }
    }
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn configuration_gate_unsupported_transport_keeps_its_writable_session() {
    let (h, probe) = control_harness().await;
    probe
        .configuration_unsupported
        .store(true, Ordering::SeqCst);
    let target = h.open("unconfigurable").await;
    let before = h.host.devices().snapshot(&target).await.unwrap();
    assert!(!before.capabilities.configuration);
    let op = configure_even(&h, &target, before.revision).await;
    assert_eq!(op.error.unwrap().code, "UNSUPPORTED_CAPABILITY");
    let after = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(after.tx_gate, TxGate::Ready);
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.configuration_revision, before.configuration_revision);
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Accepted
    );
    assert_eq!(probe.writes.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn configuration_gate_requires_unambiguous_applied_fields_and_readback() {
    let (h, probe) = control_harness().await;
    let target = h.open("conflicting-receipt").await;
    let mut backend = ControlTransport(probe.clone());
    let config = SerialConfiguration {
        parity: Parity::Even,
        ..Default::default()
    };
    let mut revision = U64::from(1);
    for duplicate in [true, false] {
        let mut application = backend.configure(&config).unwrap();
        if duplicate {
            application.fields.push(ConfigField {
                field: "parity".into(),
                status: FieldStatus::Unknown,
                actual: None,
            });
        } else {
            application
                .fields
                .iter_mut()
                .find(|field| field.field == "parity")
                .unwrap()
                .actual = Some(JsonValue::String("odd".into()));
        }
        *probe.next_application.lock().unwrap() = Some(application);
        let op = configure_even(&h, &target, revision).await;
        assert_eq!(op.state, OperationState::Unknown);
        let Some(ActionResult::Configuration(receipt)) = op.result else {
            panic!("missing ambiguous receipt");
        };
        assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
        revision = receipt.revision;
        let snapshot = h.host.devices().snapshot(&target).await.unwrap();
        assert_eq!(snapshot.configuration, SerialConfiguration::default());
        assert_eq!(
            support::receipt(&h.send(&target).await).outcome,
            TxOutcome::Rejected
        );
        assert_eq!(probe.writes.load(Ordering::SeqCst), 0);
    }
    let confirmed = configure_even(&h, &target, revision).await;
    assert_eq!(confirmed.state, OperationState::Succeeded);
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Accepted
    );
    assert_eq!(probe.writes.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn configuration_error_retains_unknown_receipt_boundary_and_closed_gate() {
    let (h, probe) = control_harness().await;
    let target = h.open("configuration-error").await;
    probe.configure_error.store(true, Ordering::SeqCst);
    let done = configure_even(&h, &target, 1.into()).await;
    assert_eq!(done.state, OperationState::Unknown);
    let receipt = match done.result {
        Some(ActionResult::Configuration(v)) => v,
        other => panic!("Missing configuration evidence: {other:?}"),
    };
    assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
    assert_eq!(receipt.revision, 2.into());
    assert!(receipt.boundary_event_seq.get() > 0);
    assert!(receipt.readback.is_empty());
    assert_eq!(
        receipt.fields.len(),
        serde_json::to_value(&receipt.requested)
            .unwrap()
            .as_object()
            .unwrap()
            .len()
    );
    assert!(
        receipt
            .fields
            .iter()
            .all(|f| f.status == FieldStatus::Unknown && f.actual.is_none())
    );
    assert_eq!(
        h.host
            .devices()
            .snapshot(&target)
            .await
            .unwrap()
            .configuration_revision,
        receipt.revision
    );
    let persisted = h
        .store
        .read_document(&support::id("device:configuration-error"))
        .unwrap()
        .unwrap();
    let snapshot: SessionSnapshot =
        serde_json::from_value(serde_json::to_value(persisted.value).unwrap()).unwrap();
    assert_eq!(snapshot.revision, 2.into());
    assert_eq!(snapshot.configuration_revision, receipt.revision);
    assert_eq!(snapshot.configuration, SerialConfiguration::default());
    assert_eq!(snapshot.tx_gate, TxGate::ConfigurationPending);
    let events = raw_events(&h, &target).await;
    assert!(events.iter().any(|event| event.event_seq==receipt.boundary_event_seq && event.configuration_revision==receipt.revision
        && matches!(&event.payload, RawPayload::ConfigurationBoundary(v) if v.revision==U64::from(2) && v.certainty==Certainty::Uncertain && v.receipt_ref.id==done.operation_id)));
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Rejected
    );
    assert_eq!(probe.writes.load(Ordering::SeqCst), 0);
    h.host.shutdown().await.unwrap();
}

async fn raw_events(h: &support::Harness, target: &Target) -> Vec<RawEvent> {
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
    let (page, _lease) = prepared.into_parts();
    assert!(!page.has_more);
    for (index, event) in page.events.iter().enumerate() {
        assert_eq!(event.event_seq.get(), index as u64 + 1);
    }
    page.events
}

fn assert_purge_boundary(
    events: &[RawEvent],
    receipt: &PurgeReceipt,
    gaps: &[(Option<Direction>, Option<DirectionalRange>)],
) {
    let mut boundaries = events.iter().filter_map(|event| match &event.payload {
        payload @ (RawPayload::Gap(_) | RawPayload::Control(_)) => Some(payload),
        _ => None,
    });
    for (direction, range) in gaps {
        let Some(RawPayload::Gap(gap)) = boundaries.next() else {
            panic!("Missing purge gap");
        };
        assert_eq!(gap.reason, SourceGapReason::Purge);
        assert_eq!(&gap.direction, direction);
        assert_eq!(gap.known_extent, range.is_some());
        assert_eq!(&gap.missing_byte_range, range);
        assert!(gap.missing_event_range.is_none());
    }
    let Some(RawPayload::Control(control)) = boundaries.next() else {
        panic!("Missing purge control boundary");
    };
    assert_eq!(serde_json::json!(control), serde_json::json!(receipt));
    assert!(boundaries.next().is_none());
}

#[tokio::test]
async fn application_rx_purge_does_not_clear_driver_buffers() {
    let (h, probe) = control_harness().await;
    let target = h.open("rx-application").await;
    probe.next_rx.lock().unwrap().push_back(Arc::from([0x41]));
    let before = wait_raw(&h, &target, |payload| matches!(payload, RawPayload::Rx(_))).await;
    let done = h
        .action(
            &target,
            "session.purge",
            serde_json::json!({"direction":"rx","scope":"application"}),
        )
        .await;
    assert!(
        probe.commands.lock().unwrap().is_empty(),
        "Application purge reached driver"
    );
    let Some(ActionResult::Purged(receipt)) = done.result else {
        panic!("Missing application purge receipt");
    };
    assert_eq!(receipt.direction, PurgeDirection::Rx);
    assert_eq!(receipt.scope, PurgeScope::Application);
    assert_eq!(receipt.outcome, PurgeOutcome::Completed);
    assert!(!receipt.unknown_extent && receipt.affected_operation_ids.is_empty());
    let application = raw_events(&h, &target).await;
    assert!(application.starts_with(&before));
    assert_purge_boundary(&application[before.len()..], &receipt, &[]);
    let driver = h
        .action(
            &target,
            "session.purge",
            serde_json::json!({"direction":"rx","scope":"driver"}),
        )
        .await;
    assert_eq!(driver.state, OperationState::Succeeded);
    let Some(ActionResult::Purged(receipt)) = driver.result else {
        panic!("Missing driver purge receipt");
    };
    assert_eq!(receipt.direction, PurgeDirection::Rx);
    assert_eq!(receipt.scope, PurgeScope::Driver);
    assert_eq!(receipt.outcome, PurgeOutcome::Unknown);
    assert!(receipt.unknown_extent && receipt.ranges.is_empty());
    let after = raw_events(&h, &target).await;
    assert!(after.starts_with(&application));
    assert_purge_boundary(
        &after[application.len()..],
        &receipt,
        &[(Some(Direction::Rx), None)],
    );
    let both = h
        .action(
            &target,
            "session.purge",
            serde_json::json!({"direction":"both","scope":"driver"}),
        )
        .await;
    let Some(ActionResult::Purged(receipt)) = both.result else {
        panic!("Missing bidirectional purge receipt");
    };
    assert_eq!(receipt.direction, PurgeDirection::Both);
    assert_eq!(receipt.scope, PurgeScope::Driver);
    assert_eq!(receipt.outcome, PurgeOutcome::Unknown);
    assert!(receipt.unknown_extent && receipt.ranges.is_empty());
    let final_events = raw_events(&h, &target).await;
    assert!(final_events.starts_with(&after));
    assert_purge_boundary(&final_events[after.len()..], &receipt, &[(None, None)]);
    assert!(matches!(
        probe.commands.lock().unwrap().as_slice(),
        [
            ControlCommand::Purge {
                direction: PurgeDirection::Rx
            },
            ControlCommand::Purge {
                direction: PurgeDirection::Both
            },
        ]
    ));
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn both_purge_retains_application_operations_and_driver_extent() {
    let (h, probe) = control_harness().await;
    let target = h.open("both-purge").await;
    let gate = std::sync::Arc::new(support::Gate::default());
    *probe.write_gate.lock().unwrap() = Some(gate.clone());
    let range = DirectionalRange {
        direction: Direction::Tx,
        start: 3.into(),
        end: 5.into(),
    };
    *probe.purge_ranges.lock().unwrap() = vec![range.clone()];
    let first = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
        .await;
    gate.entered().await;
    let second = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
        .await;
    let before = wait_intent(&h, &target, &second.operation_id).await;
    let purge = h
        .invoke(h.call(
            &target,
            "session.purge",
            serde_json::json!({"direction":"tx","scope":"both"}),
        ))
        .await;
    let second = h.wait(&second.operation_id).await;
    gate.release();
    let done = h.wait(&purge.operation_id).await;
    let first = h.wait(&first.operation_id).await;
    let after = raw_events(&h, &target).await;
    h.host.shutdown().await.unwrap();
    assert_eq!(support::receipt(&first).outcome, TxOutcome::Accepted);
    assert_eq!(support::receipt(&second).outcome, TxOutcome::Rejected);
    let Some(ActionResult::Purged(receipt)) = done.result else {
        panic!("Missing combined purge receipt");
    };
    assert_eq!(receipt.direction, PurgeDirection::Tx);
    assert_eq!(receipt.scope, PurgeScope::Both);
    assert_eq!(
        receipt.affected_operation_ids,
        std::slice::from_ref(&second.operation_id)
    );
    assert_eq!(receipt.ranges, std::slice::from_ref(&range));
    assert!(receipt.unknown_extent);
    assert_eq!(receipt.outcome, PurgeOutcome::Unknown);
    assert!(after.starts_with(&before));
    for op in [&first, &second] {
        assert!(after.iter().any(|event| {
            matches!(&event.payload, RawPayload::Tx(tx) if tx.as_ref() == support::receipt(op))
        }));
    }
    assert_purge_boundary(
        &after[before.len()..],
        &receipt,
        &[
            (Some(Direction::Tx), Some(range)),
            (Some(Direction::Tx), None),
        ],
    );
    assert_eq!(probe.writes.load(Ordering::SeqCst), 1);
}

fn operator(h: &support::Harness) -> serial_workbench_host::auth::AuthenticatedActor {
    h.auth
        .authenticate_user_control(
            &support::id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap()
}
async fn wait_as(
    h: &support::Harness,
    actor: &serial_workbench_host::auth::AuthenticatedActor,
    id: &Id,
) -> Operation {
    support::until(|| support::terminal(h.store.get(actor, id).unwrap().state)).await;
    h.store.get(actor, id).unwrap()
}
async fn wait_intent(h: &support::Harness, target: &Target, id: &Id) -> Vec<RawEvent> {
    wait_raw(
        h,
        target,
        |payload| matches!(payload, RawPayload::TxIntent(v) if &v.operation_id == id),
    )
    .await
}

async fn wait_raw(
    h: &support::Harness,
    target: &Target,
    ready: impl Fn(&RawPayload) -> bool,
) -> Vec<RawEvent> {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let events = raw_events(h, target).await;
            if events.iter().any(|event| ready(&event.payload)) {
                return events;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn targeted_takeover_waits_for_a_and_preserves_b_lease_and_reauthorization() {
    let h = support::Harness::new().await;
    let target = h.open("takeover-target").await;
    let other = h.open("takeover-unrelated").await;
    let b = h.new_actor("actor-b");
    let operator = operator(&h);
    let lease = h
        .host
        .invoke(
            &b,
            h.call_as(
                &b,
                &other,
                "lease.acquire",
                serde_json::json!({"kind":"exclusive","ttlMs":"30000"}),
            ),
        )
        .await
        .unwrap();
    support::until(|| {
        h.store
            .get(&b, &lease.operation_id)
            .unwrap()
            .result
            .is_some()
    })
    .await;
    let gate = std::sync::Arc::new(support::Gate::default());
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
    let second = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
        .await;
    let other_tx = h
        .host
        .invoke(
            &b,
            h.call_as(
                &b,
                &target,
                "session.tx",
                serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
            ),
        )
        .await
        .unwrap();
    wait_intent(&h, &target, &second.operation_id).await;
    wait_intent(&h, &target, &other_tx.operation_id).await;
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
    support::until(|| {
        h.store
            .get(&operator, &takeover.operation_id)
            .unwrap()
            .state
            != OperationState::Queued
    })
    .await;
    // Running precedes the takeover's token snapshot and authorization revocation.
    // Keep the write blocked until revocation proves that snapshot has happened.
    support::until(|| h.auth.require(&h.actor, "device.modify", &target).is_err()).await;
    let waited = !support::terminal(
        h.store
            .get(&operator, &takeover.operation_id)
            .unwrap()
            .state,
    );
    gate.release();
    let done = wait_as(&h, &operator, &takeover.operation_id).await;
    let revoked = h.auth.require(&h.actor, "device.modify", &target).is_err();
    let first = h.wait(&first.operation_id).await;
    let second = h.wait(&second.operation_id).await;
    let b_done = wait_as(&h, &b, &other_tx.operation_id).await;
    let lease_running =
        h.store.get(&b, &lease.operation_id).unwrap().state == OperationState::Running;
    let ids = match done.result {
        Some(ActionResult::Takeover(v)) => v.affected_operation_ids,
        other => panic!("{other:?}"),
    };
    h.auth
        .authorize(
            &operator,
            AuthorizeParams {
                client_id: support::id("client"),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
    let fresh = h.send(&target).await;
    h.host.shutdown().await.unwrap();
    assert!(revoked, "Takeover did not revoke target actor");
    assert!(waited, "Takeover returned before started write settled");
    assert!(ids.contains(&first.operation_id) && ids.contains(&second.operation_id));
    assert!(!ids.contains(&other_tx.operation_id));
    assert_eq!(support::receipt(&first).outcome, TxOutcome::Accepted);
    assert_eq!(support::receipt(&second).outcome, TxOutcome::Rejected);
    assert_eq!(support::receipt(&b_done).outcome, TxOutcome::Accepted);
    assert!(lease_running);
    assert_eq!(support::receipt(&fresh).outcome, TxOutcome::Accepted);
}

#[tokio::test]
async fn takeover_preserves_unknown_break_cleanup_instead_of_claiming_success() {
    let h = support::Harness::new().await;
    let target = h.open("takeover-break").await;
    let operator = operator(&h);
    h.probe.clear_fails.store(true, Ordering::SeqCst);
    let pulse = h
        .invoke(h.call(
            &target,
            "session.break",
            serde_json::json!({"durationMs":"100"}),
        ))
        .await;
    support::until(|| h.probe.break_asserted.load(Ordering::SeqCst)).await;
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
    let done = wait_as(&h, &operator, &takeover.operation_id).await;
    let pulse = h.wait(&pulse.operation_id).await;
    let gate = h.host.devices().snapshot(&target).await.unwrap().tx_gate;
    let shutdown = h.host.shutdown().await.unwrap_err();
    assert_eq!(shutdown.code, "SHUTDOWN_INCOMPLETE");
    let report: ShutdownReport =
        serde_json::from_value(serde_json::to_value(shutdown.details.unwrap()).unwrap()).unwrap();
    assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
    assert_eq!(report.excluded_operation_id, None);
    assert!(!report.completed);
    assert!(report.unsettled_operation_ids.is_empty());
    assert_eq!(report.quarantined_sessions, vec![target.clone()]);
    assert!(
        matches!(pulse.result, Some(ActionResult::Break(ref v)) if v.clear.status==ControlStatus::Failed)
    );
    assert_eq!(gate, TxGate::ControlUnknown);
    assert_eq!(done.state, OperationState::Unknown);
    assert!(
        matches!(done.result, Some(ActionResult::Takeover(ref v)) if v.affected_operation_ids.contains(&pulse.operation_id))
    );
    assert_eq!(h.probe.clear_count.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn break_revocation_then_regrant_clears_without_resuming_the_old_operation() {
    let (h, probe) = control_harness().await;
    let target = h.open("break-regrant").await;
    let gate = std::sync::Arc::new(support::Gate::default());
    *probe.assert_gate.lock().unwrap() = Some(gate.clone());
    let pulse = h
        .invoke(h.call(
            &target,
            "session.break",
            serde_json::json!({"durationMs":"100"}),
        ))
        .await;
    gate.entered().await;
    let document = h
        .store
        .read_document(&support::id("device:break-regrant"))
        .unwrap()
        .unwrap();
    let responsible: SessionSnapshot =
        serde_json::from_value(serde_json::to_value(document.value).unwrap()).unwrap();
    let operator = operator(&h);
    h.auth
        .revoke(
            &operator,
            RevokeParams {
                actor_id: h.actor.id().clone(),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
            },
        )
        .unwrap();
    h.auth
        .authorize(
            &operator,
            AuthorizeParams {
                client_id: support::id("client"),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
        .unwrap();
    gate.release();
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            if h.host
                .devices()
                .snapshot(&target)
                .await
                .unwrap()
                .control_state
                == ControlState::Asserted
                || support::terminal(h.store.get(&h.actor, &pulse.operation_id).unwrap().state)
            {
                break;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    h.clock.advance_ms(100);
    let done = h.wait(&pulse.operation_id).await;
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    let commands = probe.commands.lock().unwrap().clone();
    h.host.shutdown().await.unwrap();
    assert_eq!(responsible.control_state, ControlState::Asserting);
    assert_eq!(responsible.tx_gate, TxGate::ControlUnknown);
    assert_eq!(done.state, OperationState::Cancelled);
    assert!(
        matches!(done.result, Some(ActionResult::Break(ref v)) if v.clear.status==ControlStatus::Confirmed)
    );
    assert_eq!(
        commands
            .iter()
            .filter(|v| matches!(v, ControlCommand::ClearBreak))
            .count(),
        1
    );
    assert_eq!(snapshot.tx_gate, TxGate::Ready);
}
#[tokio::test]
async fn partial_configuration_closes_gate_until_full_confirmed_configuration() {
    let h = support::Harness::new().await;
    let target = h.open("config").await;
    h.probe.partial_configuration.store(true, Ordering::SeqCst);
    let op = configure_even(&h, &target, 1.into()).await;
    assert_eq!(op.state, OperationState::Succeeded);
    assert!(
        matches!(op.result,Some(ActionResult::Configuration(ref v)) if v.tx_gate==TxGate::ConfigurationPending && v.revision==U64::from(2))
    );
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(snapshot.configuration_revision, 2.into());
    assert_eq!(snapshot.configuration, SerialConfiguration::default());
    let tx = h.send(&target).await;
    assert_eq!(support::receipt(&tx).outcome, TxOutcome::Rejected);
    assert_eq!(h.write_count(), 0);
    h.probe.partial_configuration.store(false, Ordering::SeqCst);
    let confirmed = configure_even(&h, &target, 2.into()).await;
    assert_eq!(confirmed.state, OperationState::Succeeded);
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Accepted
    );
    h.host.shutdown().await.unwrap();
}
#[tokio::test]
async fn cancelling_active_break_clears_once_before_reopening_tx() {
    let h = support::Harness::new().await;
    let target = h.open("break-cancel").await;
    let pulse = h
        .invoke(h.call(
            &target,
            "session.break",
            serde_json::json!({"durationMs":"60000"}),
        ))
        .await;
    support::until(|| h.probe.break_asserted.load(Ordering::SeqCst)).await;
    assert_eq!(
        h.host.devices().snapshot(&target).await.unwrap().tx_gate,
        TxGate::ControlUnknown
    );
    h.cancel(&pulse).await;
    let done = h.wait(&pulse.operation_id).await;
    assert_eq!(done.state, OperationState::Cancelled);
    let Some(ActionResult::Break(receipt)) = done.result else {
        panic!("Expected both BREAK transitions");
    };
    assert_eq!(receipt.assert.status, ControlStatus::Confirmed);
    assert_eq!(receipt.clear.status, ControlStatus::Confirmed);
    assert_eq!(h.probe.clear_count.load(Ordering::SeqCst), 1);
    assert!(!h.probe.break_asserted.load(Ordering::SeqCst));
    let cleared = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(cleared.control_state, ControlState::Clear);
    assert_eq!(cleared.tx_gate, TxGate::Ready);
    assert_eq!(h.write_count(), 0);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn break_clear_failure_isolates_transmission_and_prevents_reopen() {
    let h = support::Harness::new().await;
    let target = h.open("break").await;
    h.probe.clear_fails.store(true, Ordering::SeqCst);
    let op = h
        .invoke(h.call(
            &target,
            "session.break",
            serde_json::json!({"durationMs":"10"}),
        ))
        .await;
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            if h.host
                .devices()
                .snapshot(&target)
                .await
                .unwrap()
                .control_state
                == ControlState::Asserted
            {
                break;
            }
            let store = h.store.clone();
            let actor = h.actor.clone();
            let id = op.operation_id.clone();
            let operation = tokio::task::spawn_blocking(move || store.get(&actor, &id))
                .await
                .unwrap()
                .unwrap();
            if support::terminal(operation.state) {
                break;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
    h.clock.advance_ms(10);
    let done = h.wait(&op.operation_id).await;
    assert!(
        matches!(done.result,Some(ActionResult::Break(ref v)) if v.clear.status==ControlStatus::Failed)
    );
    assert_eq!(
        h.host.devices().snapshot(&target).await.unwrap().tx_gate,
        TxGate::ControlUnknown
    );
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Rejected
    );
    assert_eq!(
        h.host
            .devices()
            .open(
                &h.device("break"),
                OpenParams {
                    transport_params: None,
                    binding: None,
                    configuration: SerialConfiguration::default()
                }
            )
            .await
            .unwrap_err()
            .code,
        "CONTROL_UNKNOWN"
    );
    assert_eq!(h.probe.opens.load(Ordering::SeqCst), 1);
    assert_eq!(h.write_count(), 0);
    let shutdown = h.host.shutdown().await.unwrap_err();
    assert_eq!(shutdown.code, "SHUTDOWN_INCOMPLETE");
    let report: ShutdownReport =
        serde_json::from_value(serde_json::to_value(shutdown.details.unwrap()).unwrap()).unwrap();
    assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
    assert_eq!(report.excluded_operation_id, None);
    assert!(!report.completed);
    assert!(report.unsettled_operation_ids.is_empty());
    assert_eq!(report.quarantined_sessions, vec![target]);
}

#[tokio::test]
async fn read_only_requires_explicit_revision_checked_release() {
    let h = support::Harness::new().await;
    let target = h.open("readonly").await;
    let mut call = h.call(
        &target,
        "session.setReadOnly",
        serde_json::json!({"readOnly":true}),
    );
    call.expected_revision = Some(1.into());
    let op = h.invoke(call).await;
    assert!(
        matches!(h.wait(&op.operation_id).await.result,Some(ActionResult::Session(v)) if v.read_only)
    );
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Rejected
    );
    for (action, params) in [
        (
            "session.control",
            serde_json::json!({"line":"dtr","value":true}),
        ),
        ("session.break", serde_json::json!({"durationMs":"1"})),
        ("tx.drain", serde_json::json!({"writeWaitMs":"1"})),
        (
            "session.purge",
            serde_json::json!({"direction":"tx","scope":"application"}),
        ),
    ] {
        assert_eq!(
            h.action(&target, action, params).await.error.unwrap().code,
            "READ_ONLY"
        );
    }
    let mut call = h.call(
        &target,
        "session.setReadOnly",
        serde_json::json!({"readOnly":false}),
    );
    call.expected_revision = Some(2.into());
    let op = h.invoke(call).await;
    h.wait(&op.operation_id).await;
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Accepted
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn lease_ttl_queue_wait_and_write_wait_have_independent_fake_clock_origins() {
    let h = support::Harness::new().await;
    let target = h.open("deadlines").await;
    let acquire = h
        .invoke(h.call(
            &target,
            "lease.acquire",
            serde_json::json!({"kind":"exclusive","ttlMs":"20"}),
        ))
        .await;
    support::until(|| {
        h.store
            .get(&h.actor, &acquire.operation_id)
            .unwrap()
            .result
            .is_some()
    })
    .await;
    let lease = match h
        .store
        .get(&h.actor, &acquire.operation_id)
        .unwrap()
        .result
        .unwrap()
    {
        ActionResult::Lease(v) => v,
        other => panic!("{other:?}"),
    };
    let queued = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"7","queueWaitMs":"5"}),
        ))
        .await;
    wait_intent(&h, &target, &queued.operation_id).await;
    // 观察该操作的真实源意图后推进时钟，不把缓存元数据当成已排队证据。
    h.clock.advance_ms(5);
    let expired_queue = h.wait(&queued.operation_id).await;
    assert_eq!(
        support::receipt(&expired_queue)
            .backend_error
            .as_ref()
            .unwrap()
            .code,
        "QUEUE_TIMEOUT"
    );
    assert_eq!(h.write_count(), 0);
    // 本次发送等待租约释放 15 ms，仍须拿到完整的 7 ms 后端写入预算。
    let waiting = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"7","queueWaitMs":"30"}),
        ))
        .await;
    wait_intent(&h, &target, &waiting.operation_id).await;
    assert_eq!(h.write_count(), 0);
    h.clock.advance_ms(15);
    let released = h.wait(&acquire.operation_id).await;
    assert!(matches!(released.result,Some(ActionResult::Lease(v)) if v.state==LeaseState::Expired));
    let renew = h
        .action(
            &target,
            "lease.renew",
            serde_json::json!({"leaseId":lease.lease_id,"ttlMs":"20"}),
        )
        .await;
    assert_eq!(renew.error.unwrap().code, "LEASE_EXPIRED");
    let done = h.wait(&waiting.operation_id).await;
    assert_eq!(support::receipt(&done).outcome, TxOutcome::Accepted);
    assert_eq!(
        h.probe.writes.lock().unwrap()[0].2,
        std::time::Duration::from_millis(7)
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn application_purge_and_cancelled_boundary_preserve_already_started_tx() {
    let (h, probe) = control_harness().await;
    let target = h.open("purge").await;
    let gate = std::sync::Arc::new(support::Gate::default());
    *probe.write_gate.lock().unwrap() = Some(gate.clone());
    let first = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
        .await;
    gate.entered().await;
    let second = h
        .invoke(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
        .await;
    let boundary = h
        .invoke(h.call(
            &target,
            "tx.waitBoundary",
            serde_json::json!({"throughOperationId":first.operation_id,"queueWaitMs":"100"}),
        ))
        .await;
    h.wait_for_operation(&h.actor, &boundary.operation_id, |op| {
        op.state == OperationState::Running
    })
    .await;
    h.cancel(&boundary).await;
    let cancelled = h.wait(&boundary.operation_id).await;
    assert_eq!(cancelled.state, OperationState::Cancelled);
    assert!(matches!(
        cancelled.result,
        Some(ActionResult::Boundary(receipt)) if receipt.through_operation_id == first.operation_id
    ));
    let before = wait_intent(&h, &target, &second.operation_id).await;
    let purge = h
        .action(
            &target,
            "session.purge",
            serde_json::json!({"direction":"tx","scope":"application"}),
        )
        .await;
    gate.release();
    let Some(ActionResult::Purged(receipt)) = purge.result else {
        panic!("Missing pending TX purge receipt");
    };
    assert_eq!(
        receipt.affected_operation_ids,
        std::slice::from_ref(&second.operation_id)
    );
    let first = h.wait(&first.operation_id).await;
    let second = h.wait(&second.operation_id).await;
    assert_eq!(support::receipt(&first).outcome, TxOutcome::Accepted);
    assert_eq!(support::receipt(&second).outcome, TxOutcome::Rejected);
    assert_eq!(probe.writes.load(Ordering::SeqCst), 1);
    let after = raw_events(&h, &target).await;
    assert!(after.starts_with(&before));
    assert_purge_boundary(&after[before.len()..], &receipt, &[]);

    // 应用清空与发送结算不保证驱动队列已空。独立观察同一后端，再实际排空。
    let observer =
        serial_workbench_host::transmission::TransmissionService::new(h.host.devices().clone());
    assert_eq!(
        observer.queue_status(&target).await.unwrap().pending_bytes,
        5.into()
    );
    let drain = h
        .action(
            &target,
            "tx.drain",
            serde_json::json!({"writeWaitMs":"100"}),
        )
        .await;
    assert_eq!(drain.state, OperationState::Succeeded);
    assert_eq!(
        drain.result,
        Some(ActionResult::Drained(DrainReceipt {
            status: ControlStatus::Confirmed,
        }))
    );
    assert_eq!(
        observer.queue_status(&target).await.unwrap().pending_bytes,
        0.into()
    );
    assert!(raw_events(&h, &target).await.starts_with(&after));
    assert_eq!(h.wait(&first.operation_id).await, first);
    assert_eq!(h.wait(&second.operation_id).await, second);
    h.host.shutdown().await.unwrap();
}

enum TrialEnd {
    NoChange,
    Release,
    Cancel,
    Expire,
    Revoke,
    PartialRestore,
}

async fn check_configuration_trial(end: TrialEnd) {
    let applied = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let observed = applied.clone();
    let h = support::Harness::with_probe(support::Probe {
        on_configured: Some(Box::new(move |config| {
            observed.lock().unwrap().push(config.clone());
        })),
        ..Default::default()
    })
    .await;
    let target = h.open("baud-trial").await;
    let devices = h.host.devices();
    let original = devices.snapshot(&target).await.unwrap();
    let mut call = h.call(
        &target,
        "lease.acquire",
        serde_json::json!({"kind":"configuration_trial","ttlMs":"1000"}),
    );
    if matches!(end, TrialEnd::NoChange) {
        let rejected = h.host.invoke(&h.actor, call.clone()).await.unwrap_err();
        assert_eq!(rejected.code, "INVALID_ARGUMENT");
        call.request_id = RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
    }
    call.expected_revision = Some(original.revision);
    let acquire = h.invoke(call).await;
    let held = h
        .wait_for_operation(&h.actor, &acquire.operation_id, |op| {
            op.state.is_terminal() || matches!(op.result, Some(ActionResult::Lease(_)))
        })
        .await;
    assert_eq!(held.state, OperationState::Running, "{:?}", held.error);
    let Some(ActionResult::Lease(lease)) = held.result else {
        panic!("missing trial lease")
    };
    assert_eq!(lease.state, LeaseState::Active);

    if matches!(end, TrialEnd::NoChange) {
        assert_eq!(h.cancel(&acquire).await.state, OperationState::Succeeded);
        assert_eq!(
            h.wait(&acquire.operation_id).await.state,
            OperationState::Cancelled
        );
        let after = devices.snapshot(&target).await.unwrap();
        assert_eq!(
            after.configuration_revision,
            original.configuration_revision
        );
        assert_eq!(after.tx_gate, TxGate::Ready);
        assert!(applied.lock().unwrap().is_empty());
        h.host.shutdown().await.unwrap();
        return;
    }

    let trial = SerialConfiguration {
        baud_rate: PositiveU64::try_from(U64::from(115200)).unwrap(),
        ..original.configuration.clone()
    };
    let mut change = h.call(
        &target,
        "session.configure",
        serde_json::json!({"requested":trial}),
    );
    change.lease_id = Some(lease.lease_id.clone());
    change.expected_revision = Some(devices.snapshot(&target).await.unwrap().revision);
    let configured = h.invoke(change).await;
    let done = h.wait(&configured.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded, "{:?}", done.error);
    let during = devices.snapshot(&target).await.unwrap();
    assert_eq!(during.configuration, trial);
    assert!(during.configuration_revision > original.configuration_revision);

    let mut tx = h.call(
        &target,
        "session.tx",
        serde_json::json!({"bytesBase64":"VQ==","writeWaitMs":"100"}),
    );
    tx.lease_id = Some(lease.lease_id.clone());
    let error = match h.host.invoke(&h.actor, tx).await {
        Err(error) => error,
        Ok(accepted) => {
            let rejected = h.wait(&accepted.operation_id).await;
            if let Some(ActionResult::Tx(receipt)) = rejected.result {
                assert_eq!(receipt.outcome, TxOutcome::Rejected);
                receipt.backend_error.or(rejected.error).unwrap()
            } else {
                rejected.error.expect("trial write was not rejected")
            }
        }
    };
    assert_eq!(error.code, "LEASE_CONFLICT");
    assert_eq!(h.write_count(), 0);

    match end {
        TrialEnd::NoChange => unreachable!(),
        TrialEnd::Release => {
            let released = h
                .action(
                    &target,
                    "lease.release",
                    serde_json::json!({"leaseId":lease.lease_id}),
                )
                .await;
            assert_eq!(released.state, OperationState::Succeeded);
        }
        TrialEnd::Cancel => {
            assert_eq!(h.cancel(&acquire).await.state, OperationState::Succeeded);
        }
        TrialEnd::Revoke => h
            .auth
            .revoke(
                &operator(&h),
                RevokeParams {
                    actor_id: h.actor.id().clone(),
                    permissions: vec!["device.modify".into()],
                    targets: vec![target.clone()],
                },
            )
            .map(|_| ())
            .unwrap(),
        TrialEnd::Expire => h.clock.advance_ms(1001),
        TrialEnd::PartialRestore => {
            h.probe.partial_configuration.store(true, Ordering::SeqCst);
            h.clock.advance_ms(1001);
        }
    }
    let finished = h.wait(&acquire.operation_id).await;
    let after = devices.snapshot(&target).await.unwrap();
    assert_eq!(after.session_epoch, original.session_epoch);
    assert_eq!(h.write_count(), 0);
    let events = raw_events(&h, &target).await;
    let boundaries: Vec<_> = events
        .iter()
        .filter_map(|event| match &event.payload {
            RawPayload::ConfigurationBoundary(value) => {
                Some((value.revision, value.certainty, &value.receipt_ref.id))
            }
            _ => None,
        })
        .collect();
    let partial = matches!(end, TrialEnd::PartialRestore);
    assert_eq!(
        boundaries,
        [
            (
                during.configuration_revision,
                Certainty::Confirmed,
                &configured.operation_id
            ),
            (
                after.configuration_revision,
                if partial {
                    Certainty::Uncertain
                } else {
                    Certainty::Confirmed
                },
                &acquire.operation_id
            ),
        ]
    );
    if partial {
        assert_eq!(finished.state, OperationState::Unknown);
        assert_eq!(after.tx_gate, TxGate::ControlUnknown);
        assert_eq!(
            support::receipt(&h.send(&target).await).outcome,
            TxOutcome::Rejected
        );
        assert_eq!(h.write_count(), 0);
    } else {
        let expected = match end {
            TrialEnd::Cancel | TrialEnd::Revoke => OperationState::Cancelled,
            _ => OperationState::Succeeded,
        };
        assert_eq!(finished.state, expected, "{:?}", finished.error);
        assert_eq!(after.tx_gate, TxGate::Ready);
        assert!(after.configuration_revision > during.configuration_revision);
        assert_eq!(after.configuration, original.configuration);
        assert_eq!(*applied.lock().unwrap(), [trial, original.configuration]);
        if matches!(end, TrialEnd::Revoke) {
            assert!(h.auth.require(&h.actor, "device.modify", &target).is_err());
            h.host.shutdown().await.unwrap();
            return;
        }
        assert_eq!(
            support::receipt(&h.send(&target).await).outcome,
            TxOutcome::Accepted
        );
        assert_eq!(h.write_count(), 1);
    }
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn configuration_trial_requires_revision_and_skips_unused_restore() {
    check_configuration_trial(TrialEnd::NoChange).await;
}

#[tokio::test]
async fn configuration_trial_restores_on_release() {
    check_configuration_trial(TrialEnd::Release).await;
}

#[tokio::test]
async fn configuration_trial_restores_on_cancel() {
    check_configuration_trial(TrialEnd::Cancel).await;
}

#[tokio::test]
async fn configuration_trial_restores_on_expiry() {
    check_configuration_trial(TrialEnd::Expire).await;
}

#[tokio::test]
async fn configuration_trial_restores_on_revocation_without_granting_access() {
    check_configuration_trial(TrialEnd::Revoke).await;
}

#[tokio::test]
async fn configuration_trial_incomplete_restore_blocks_writes() {
    check_configuration_trial(TrialEnd::PartialRestore).await;
}

#[tokio::test]
async fn active_lease_is_published_before_its_operation_finishes() {
    let h = support::Harness::new().await;
    let target = h.open("lease-projection").await;
    let acquire = h
        .invoke(h.call(
            &target,
            "lease.acquire",
            serde_json::json!({"kind":"exclusive","ttlMs":"30000"}),
        ))
        .await;
    support::until(|| {
        h.store
            .get(&h.actor, &acquire.operation_id)
            .unwrap()
            .result
            .is_some()
    })
    .await;
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    let operation = h.store.get(&h.actor, &acquire.operation_id).unwrap();
    h.host.shutdown().await.unwrap();
    assert_eq!(operation.state, OperationState::Running);
    assert!(matches!(
        snapshot.lease,
        Some(Lease {
            state: LeaseState::Active,
            ..
        })
    ));
}
