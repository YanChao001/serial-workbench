use super::*;
use Step::*;
use base64::{Engine as _, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Step {
    Rts(bool),
    Write(usize),
    Drain,
}

fn tx(tx_rts: bool, before: &str, after: &str) -> Value {
    json!({
        "bytesBase64":"AQID",
        "writeWaitMs":"3000",
        "rs485":{"txRts":tx_rts, "beforeMs":before, "afterMs":after}
    })
}

#[tokio::test]
async fn driver_direction_reserves_rts_without_blocking_ordinary_writes() {
    check_driver_direction(false, "UNSUPPORTED_CAPABILITY").await;
    check_driver_direction(true, "CONTROL_CONFLICT").await;
}

async fn check_driver_direction(rts: bool, expected_error: &str) {
    let (h, probe) = control_harness().await;
    probe.driver_direction.store(true, Ordering::SeqCst);
    probe.rts_unsupported.store(!rts, Ordering::SeqCst);
    let target = h.open("driver-direction").await;
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(snapshot.capabilities.driver_rs485.unwrap().before_ms, 7);
    assert_eq!(snapshot.capabilities.rts, rts);
    let manual = h.call(&target, "session.tx", tx(true, "0", "0"));
    let error = h.host.invoke(&h.actor, manual).await.unwrap_err();
    assert_eq!(error.code, expected_error);
    assert_eq!(probe.writes.load(Ordering::SeqCst), 0);
    assert!(probe.turnaround.lock().unwrap().is_empty());
    let line = h
        .action(
            &target,
            "session.control",
            json!({"line":"rts","value":true}),
        )
        .await;
    assert_eq!(line.error.unwrap().code, "CONTROL_CONFLICT");
    let requested = SerialConfiguration {
        flow_control: FlowControl::RtsCts,
        ..snapshot.configuration
    };
    let mut config = h.call(&target, "session.configure", json!({"requested":requested}));
    config.expected_revision = Some(snapshot.revision);
    let admitted = h.invoke(config).await;
    let done = h.wait(&admitted.operation_id).await;
    assert_eq!(done.error.unwrap().code, "CONTROL_CONFLICT");
    let current = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(current.revision, snapshot.revision);
    assert_eq!(current.tx_gate, TxGate::Ready);
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Accepted
    );
    assert_eq!(*probe.turnaround.lock().unwrap(), [Write(5)]);
    assert!(probe.commands.lock().unwrap().is_empty());
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn both_polarities_drain_before_receiving_and_do_not_latch_on_normal_tx() {
    let (h, probe) = control_harness().await;
    let target = h.open("rs485").await;
    for polarity in [true, false] {
        let call = h.call(&target, "session.tx", tx(polarity, "0", "0"));
        let admitted = h.invoke(call.clone()).await;
        let done = h.wait(&admitted.operation_id).await;
        assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
        assert_eq!(support::receipt(&done).outcome, TxOutcome::Accepted);
        assert_eq!(h.invoke(call).await.operation_id, done.operation_id);
        assert_eq!(
            std::mem::take(&mut *probe.turnaround.lock().unwrap()),
            [Rts(polarity), Write(3), Drain, Rts(!polarity)]
        );
    }
    assert_eq!(
        support::receipt(&h.send(&target).await).outcome,
        TxOutcome::Accepted
    );
    assert_eq!(*probe.turnaround.lock().unwrap(), [Write(5)]);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn only_complete_split_echo_is_marked_and_identical_later_reply_stays_visible() {
    let sent: &[u8] = &[1, 2, 3];
    let cases: [(bool, &[u8]); 5] = [
        (true, sent),
        (true, &[1, 2, 4]),
        (true, &[1, 2]),
        (true, &[1, 2, 3, 4]),
        (false, sent),
    ];
    for (turnaround, received) in cases {
        let (h, probe) = control_harness().await;
        let target = h.open("rs485-echo").await;
        *probe.rx_on_write.lock().unwrap() =
            vec![Arc::from(&received[..1]), Arc::from(&received[1..])];
        let params = if turnaround {
            tx(true, "0", "100")
        } else {
            json!({"bytesBase64":"AQID","writeWaitMs":"3000"})
        };
        let admitted = h.invoke(h.call(&target, "session.tx", params)).await;
        let end = received.len() as u64;
        wait_raw(
            &h,
            &target,
            |payload| matches!(payload, RawPayload::Rx(rx) if rx.byte_end.get() == end),
        )
        .await;
        if turnaround {
            // Freeze the post-drain delay until both original RX events are observable.
            support::until(|| probe.turnaround.lock().unwrap().contains(&Drain)).await;
            support::until(|| {
                h.clock.advance_ms(10);
                probe.turnaround.lock().unwrap().contains(&Rts(false))
            })
            .await;
        }
        let done = h.wait(&admitted.operation_id).await;
        assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
        probe.next_rx.lock().unwrap().push_back(Arc::from(sent));
        let events = wait_raw(&h, &target, |payload| {
            matches!(payload, RawPayload::Rx(rx) if rx.byte_end.get() == end + sent.len() as u64)
        }).await;
        let mut rx_events = Vec::new();
        let mut markers = Vec::new();
        for event in events {
            match event.payload {
                RawPayload::Rx(rx) => rx_events.push((
                    event.event_seq,
                    STANDARD.decode(rx.bytes_base64.as_str()).unwrap(),
                )),
                RawPayload::Control(control) => {
                    let marker = json!(control);
                    if marker["kind"] == "rs485Echo" {
                        markers.push(marker);
                    }
                }
                _ => {}
            }
        }
        let [first, last, reply] = rx_events.as_slice() else {
            panic!("expected two preserved RX chunks and one later response: {rx_events:?}");
        };
        assert_eq!(first.1, &received[..1]);
        assert_eq!(last.1, &received[1..]);
        assert_eq!(reply.1, sent);
        if turnaround && received == sent {
            assert_eq!(
                markers,
                [json!({
                    "kind":"rs485Echo", "operationId":done.operation_id,
                    "firstEventSeq":first.0, "lastEventSeq":last.0, "byteStart":"0","byteEnd":"3"
                })]
            );
        } else {
            assert!(
                markers.is_empty(),
                "turnaround={turnaround} RX={received:?} {markers:?}"
            );
        }
        h.host.shutdown().await.unwrap();
    }
}

#[tokio::test]
async fn turnaround_waits_before_write_and_after_drain_on_the_session_clock() {
    let (h, probe) = control_harness().await;
    let target = h.open("rs485-delays").await;
    let admitted = h
        .invoke(h.call(&target, "session.tx", tx(true, "55", "85")))
        .await;
    // Only advance between the observed transitions, never while waiting for TX or drain.
    for (step_count, minimum_ms) in [(1, 55_u64), (3, 85)] {
        support::until(|| probe.turnaround.lock().unwrap().len() >= step_count).await;
        let start = h.clock.mono_ns();
        support::until(|| {
            let steps = probe.turnaround.lock().unwrap();
            if steps.len() > step_count {
                return true;
            }
            h.clock.advance_ms(5);
            false
        })
        .await;
        assert!(h.clock.mono_ns() - start >= minimum_ms * 1_000_000);
    }
    let done = h.wait(&admitted.operation_id).await;
    assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
    assert_eq!(
        *probe.turnaround.lock().unwrap(),
        [Rts(true), Write(3), Drain, Rts(false)]
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn failed_drain_or_unconfirmed_restore_isolates_without_replaying_accepted_bytes() {
    for drain_failed in [false, true] {
        let (h, probe) = control_harness().await;
        let target = h.open("rs485-unconfirmed").await;
        probe
            .clear_rts_unknown
            .store(!drain_failed, Ordering::SeqCst);
        probe.drain_failed.store(drain_failed, Ordering::SeqCst);
        let call = h.call(&target, "session.tx", tx(true, "0", "0"));
        let admitted = h.invoke(call.clone()).await;
        let done = h.wait(&admitted.operation_id).await;
        assert_eq!(done.state, OperationState::Unknown, "{done:?}");
        let receipt = support::receipt(&done);
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(receipt.bytes_base64.as_str(), "AQID");
        assert_eq!(
            receipt.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: 3.into()
            }]
        );
        assert!(receipt.unknown_ranges.is_empty());
        assert_eq!(
            h.host.devices().snapshot(&target).await.unwrap().tx_gate,
            TxGate::ControlUnknown
        );
        assert_eq!(h.invoke(call).await.operation_id, done.operation_id);
        assert_eq!(
            *probe.turnaround.lock().unwrap(),
            [Rts(true), Write(3), Drain, Rts(false)]
        );
        h.host.shutdown().await.unwrap();
    }
}

#[tokio::test]
async fn cancellation_before_write_restores_receive_direction() {
    let (h, probe) = control_harness().await;
    let target = h.open("rs485-cancel").await;
    let operation = h
        .invoke(h.call(&target, "session.tx", tx(true, "1000", "0")))
        .await;
    support::until(|| !probe.turnaround.lock().unwrap().is_empty()).await;
    h.cancel(&operation).await;
    let done = h.wait(&operation.operation_id).await;
    assert_eq!(done.state, OperationState::Cancelled, "{done:?}");
    assert_eq!(*probe.turnaround.lock().unwrap(), [Rts(true), Rts(false)]);
    assert_eq!(
        h.host.devices().snapshot(&target).await.unwrap().tx_gate,
        TxGate::Ready
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn delays_require_canonical_milliseconds_within_one_second() {
    let (h, probe) = control_harness().await;
    let target = h.open("rs485-invalid").await;
    for field in ["beforeMs", "afterMs"] {
        for value in [json!("1001"), json!("-1"), json!("01"), json!(1)] {
            let mut params = tx(false, "0", "0");
            params["rs485"][field] = value;
            let call = h.call(&target, "session.tx", params);
            let error = h.host.invoke(&h.actor, call).await.unwrap_err();
            assert_eq!(error.code, "INVALID_ARGUMENT");
        }
    }
    assert!(probe.turnaround.lock().unwrap().is_empty());
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn missing_capabilities_and_hardware_flow_control_reject_before_changing_rts() {
    for (missing_rts, missing_drain) in [(true, false), (false, true), (false, false)] {
        let (h, probe) = control_harness().await;
        probe.rts_unsupported.store(missing_rts, Ordering::SeqCst);
        probe
            .drain_unsupported
            .store(missing_drain, Ordering::SeqCst);
        let target = h.open("rs485-conflict").await;
        let expected = if missing_rts || missing_drain {
            "UNSUPPORTED_CAPABILITY"
        } else {
            let snapshot = h.host.devices().snapshot(&target).await.unwrap();
            let requested = SerialConfiguration {
                flow_control: FlowControl::RtsCts,
                ..snapshot.configuration
            };
            let mut config = h.call(&target, "session.configure", json!({"requested":requested}));
            config.expected_revision = Some(snapshot.revision);
            let admitted = h.invoke(config).await;
            assert_eq!(
                h.wait(&admitted.operation_id).await.state,
                OperationState::Succeeded
            );
            "CONTROL_CONFLICT"
        };
        let call = h.call(&target, "session.tx", tx(true, "0", "0"));
        let error = h.host.invoke(&h.actor, call).await.unwrap_err();
        assert_eq!(error.code, expected);
        assert!(probe.turnaround.lock().unwrap().is_empty());
        h.host.shutdown().await.unwrap();
    }
}

#[tokio::test]
async fn revocation_during_turnaround_releases_rts_without_waiting_for_the_deadline() {
    let (h, probe) = control_harness().await;
    let target = h.open("rs485-revoke").await;
    let admitted = h
        .invoke(h.call(&target, "session.tx", tx(true, "1000", "0")))
        .await;
    support::until(|| !probe.turnaround.lock().unwrap().is_empty()).await;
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

    let done = h.wait(&admitted.operation_id).await;
    assert_eq!(support::receipt(&done).outcome, TxOutcome::Rejected);
    assert_eq!(*probe.turnaround.lock().unwrap(), [Rts(true), Rts(false)]);
    h.host.shutdown().await.unwrap();
}
