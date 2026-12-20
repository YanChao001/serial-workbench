use super::*;
use crate::{
    storage::{Acceptance, canonical_digest},
    test_support as support,
};

#[tokio::test]
async fn boundary_capture_includes_owner_tracked_and_settled_during_capture() {
    let h = support::Harness::new().await;
    let target = h.open("boundary-capture-transition").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let call = h.call(
        &target,
        "session.tx",
        serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
    );
    let preparation = service.prepare(&call).unwrap();
    let admission = service.admission(false, None).unwrap();
    let Acceptance::New(operation) = h
        .store
        .accept(&h.actor, &call, &canonical_digest(&call).unwrap())
        .unwrap()
    else {
        panic!()
    };
    let first_id = operation.operation_id.clone();
    let first = AcceptedCall {
        actor: h.actor.clone(),
        call,
        operation,
    };
    let (anchor, anchor_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let anchor_id = anchor.operation.operation_id.clone();
    service.execute(anchor, anchor_preparation).await.unwrap();
    let (boundary, boundary_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "tx.waitBoundary",
            serde_json::json!({"throughOperationId":anchor_id,"queueWaitMs":"5"}),
        ),
    );
    let boundary_id = boundary.operation.operation_id.clone();
    let (capturing, captured) = tokio::sync::oneshot::channel();
    let (resume_capture, capture_wait) = tokio::sync::oneshot::channel();
    *service.boundary_gap.lock().unwrap() = Some((capturing, capture_wait));
    let boundary_service = service.clone();
    let waiter = tokio::spawn(async move {
        boundary_service
            .execute(boundary, boundary_preparation)
            .await
    });
    captured.await.unwrap();
    // A 早于锚点接纳；旧实现拍照时尚未 track，此后真实执行并持久终态。
    let (settling, settled) = tokio::sync::oneshot::channel();
    let (finish_owner, owner_wait) = tokio::sync::oneshot::channel();
    *service.settlement_gap.lock().unwrap() = Some((settling, owner_wait));
    service
        .track(
            &first.operation,
            h.auth.capture_grants(&h.actor).unwrap(),
            None,
        )
        .unwrap();
    drop(admission);
    let first_service = service.clone();
    let first_job = tokio::spawn(async move { first_service.execute(first, preparation).await });
    settled.await.unwrap();
    assert_eq!(h.write_count(), 2);
    assert_eq!(
        h.store.get(&h.actor, &first_id).unwrap().state,
        OperationState::Succeeded
    );
    assert!(service.tokens.lock().unwrap().contains_key(&first_id));
    // 放行 SQL 后仍固定持有 A 的 owner；时间截止不能把遗漏误报为成功。
    let (dispatching, dispatched) = tokio::sync::oneshot::channel();
    let (resume_dispatch, dispatch_wait) = tokio::sync::oneshot::channel();
    *service.dispatch_gap.lock().unwrap() = Some((dispatching, dispatch_wait));
    resume_capture.send(()).unwrap();
    dispatched.await.unwrap();
    h.clock.advance_ms(10);
    resume_dispatch.send(()).unwrap();
    waiter.await.unwrap().unwrap();
    let result = h.store.get(&h.actor, &boundary_id).unwrap();
    let owner_still_running = service.tokens.lock().unwrap().contains_key(&first_id);
    finish_owner.send(()).unwrap();
    first_job.await.unwrap().unwrap();
    h.host.shutdown().await.unwrap();
    assert!(owner_still_running);
    assert_ne!(result.state, OperationState::Succeeded);
    assert_eq!(result.error.unwrap().code, "QUEUE_TIMEOUT");
}

#[tokio::test]
async fn boundary_waits_for_owner_even_after_persistent_terminal() {
    let h = support::Harness::new().await;
    let target = h.open("boundary-terminal-owner").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let (tx, tx_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let tx_id = tx.operation.operation_id.clone();
    // Store 已提交，但同一个 owner token 仍持有完成清理责任。
    h.store
        .settle(
            &tx_id,
            Settlement {
                state: OperationState::Interrupted,
                result: None,
                error: None,
            },
        )
        .unwrap();
    let (boundary, preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "tx.waitBoundary",
            serde_json::json!({"throughOperationId":tx_id,"queueWaitMs":"5"}),
        ),
    );
    let boundary_id = boundary.operation.operation_id.clone();
    let (entered, held) = tokio::sync::oneshot::channel();
    let (release, wait) = tokio::sync::oneshot::channel();
    *service.dispatch_gap.lock().unwrap() = Some((entered, wait));
    let worker = service.clone();
    let job = tokio::spawn(async move { worker.execute(boundary, preparation).await });
    held.await.unwrap();
    h.clock.advance_ms(10);
    release.send(()).unwrap();
    job.await.unwrap().unwrap();
    let result = h.store.get(&h.actor, &boundary_id).unwrap();
    service.tokens.lock().unwrap().remove(&tx_id);
    drop(tx_preparation);
    h.host.shutdown().await.unwrap();
    assert_ne!(result.state, OperationState::Succeeded);
    assert_eq!(result.error.unwrap().code, "QUEUE_TIMEOUT");
}

fn tracked(
    h: &support::Harness,
    service: &TransmissionService,
    call: Call,
) -> (AcceptedCall, OperationPreparation) {
    let preparation = service.prepare(&call).unwrap();
    let Acceptance::New(operation) = h
        .store
        .accept(&h.actor, &call, &canonical_digest(&call).unwrap())
        .unwrap()
    else {
        panic!()
    };
    service
        .track(
            &operation,
            h.auth.capture_grants(&h.actor).unwrap(),
            call.lease_id.clone(),
        )
        .unwrap();
    (
        AcceptedCall {
            actor: h.actor.clone(),
            call,
            operation,
        },
        preparation,
    )
}
async fn assert_shutdown_retains_fixture_evidence(
    h: &support::Harness,
    target: &Target,
    unsettled: Vec<Id>,
    evidence: Vec<ObjectRef>,
    optional_evidence: Vec<ObjectRef>,
    quarantine: bool,
) {
    let report = h.host.quiesce(ShutdownMode::CancelAndSettle).await.unwrap();
    assert_eq!(report.mode, ShutdownMode::CancelAndSettle);
    assert_eq!(
        report.completed,
        unsettled.is_empty() && !quarantine,
        "{report:?}"
    );
    assert!(report.excluded_operation_id.is_none());
    assert_eq!(report.unsettled_operation_ids, unsettled);
    assert_eq!(
        report.quarantined_sessions,
        if quarantine {
            vec![target.clone()]
        } else {
            vec![]
        }
    );
    assert!(report.failures.is_empty(), "{:?}", report.failures);
    for reference in &evidence {
        assert!(report.evidence_refs.contains(reference), "{report:?}");
    }
    for reference in &report.evidence_refs {
        assert!(
            evidence.contains(reference) || optional_evidence.contains(reference),
            "{report:?}"
        );
    }
    for (index, reference) in report.evidence_refs.iter().enumerate() {
        assert!(!report.evidence_refs[..index].contains(reference));
    }
    let session = h.host.devices().session(target).unwrap();
    assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
    assert_eq!(h.probe.closes.load(Ordering::SeqCst), 1);
    assert_eq!(h.probe.close_calls.load(Ordering::SeqCst), 1);
    if report.completed {
        h.host.shutdown().await.unwrap();
    }
}

fn operation_evidence(h: &support::Harness, id: &Id) -> ObjectRef {
    let operation = h.store.get(&h.actor, id).unwrap();
    assert!(operation.result.is_some());
    ObjectRef {
        host_id: h.host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: id.clone(),
        revision: Some(operation.revision),
    }
}

fn seed_lease(
    h: &support::Harness,
    service: &TransmissionService,
    target: &Target,
    expires: u64,
) -> Lease {
    let (accepted, _) = tracked(
        h,
        service,
        h.call(
            target,
            "lease.acquire",
            serde_json::json!({"kind":"exclusive","ttlMs":"100"}),
        ),
    );
    h.store
        .mark_dispatch(&accepted.operation.operation_id)
        .unwrap();
    let lease = Lease {
        lease_id: new_id(),
        session_id: target.id.clone(),
        session_epoch: target.session_epoch.unwrap(),
        actor_id: h.actor.id().clone(),
        owner_operation_id: accepted.operation.operation_id.clone(),
        kind: LeaseKind::Exclusive,
        state: LeaseState::Active,
        execution_mode: ExecutionMode::Interactive,
        expires_at_mono_ns: expires.into(),
    };
    h.store
        .record_result_evidence(
            &lease.owner_operation_id,
            &ActionResult::Lease(lease.clone()),
        )
        .unwrap();
    *service.runtime(target).unwrap().lease.lock().unwrap() = Some(lease.clone());
    // 不启动异步到期任务：后端提交必须同步执行期限检查。
    lease
}

#[tokio::test]
async fn configuration_terminal_failure_never_resumes_backend_rx() {
    let h = support::Harness::new().await;
    let target = h.open("configuration-terminal-failure").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let mut call = h.call(
        &target,
        "session.configure",
        serde_json::json!({"requested":SerialConfiguration::default()}),
    );
    call.expected_revision = Some(1.into());
    let (accepted, prepared) = tracked(&h, &service, call);
    let operation_id = accepted.operation.operation_id.clone();
    let connection =
        rusqlite::Connection::open(h.dir.path().join("host-v0/state.sqlite3")).unwrap();
    connection.execute_batch("CREATE TRIGGER reject_terminal BEFORE UPDATE OF terminal ON operations WHEN NEW.terminal=1 BEGIN SELECT RAISE(ABORT,'terminal fixture'); END;").unwrap();
    assert!(service.execute(accepted, prepared).await.is_err());
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(
        h.probe.configured_reads.load(Ordering::SeqCst),
        0,
        "RX resumed while receipt was not durable"
    );
    assert_eq!(snapshot.tx_gate, TxGate::ConfigurationPending);
    assert_eq!(
        h.store.get(&h.actor, &operation_id).unwrap().state,
        OperationState::Running
    );
    assert_shutdown_retains_fixture_evidence(
        &h,
        &target,
        vec![operation_id],
        vec![],
        vec![],
        false,
    )
    .await;
    assert_eq!(h.probe.configured_reads.load(Ordering::SeqCst), 0);
}

#[tokio::test]
async fn failed_acquire_receipt_does_not_leave_an_active_lease() {
    let h = support::Harness::new().await;
    let target = h.open("lease-acquire-receipt-failure").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let connection =
        rusqlite::Connection::open(h.dir.path().join("host-v0/state.sqlite3")).unwrap();
    connection
        .execute_batch(
            "CREATE TRIGGER reject_lease_receipt BEFORE UPDATE OF operation_json ON operations
             WHEN NEW.terminal=0 AND json_extract(NEW.operation_json,'$.result.kind')='lease'
             BEGIN SELECT RAISE(ABORT,'lease receipt fixture'); END;",
        )
        .unwrap();
    for kind in ["transaction", "exclusive"] {
        let (accepted, prepared) = tracked(
            &h,
            &service,
            h.call(
                &target,
                "lease.acquire",
                serde_json::json!({"kind":kind,"ttlMs":"100"}),
            ),
        );
        let id = accepted.operation.operation_id.clone();
        service.execute(accepted, prepared).await.unwrap();
        let operation = h.store.get(&h.actor, &id).unwrap();
        assert_eq!(operation.state, OperationState::Unknown);
        assert_eq!(operation.error.unwrap().code, "STORAGE_UNAVAILABLE");
        let snapshot = h.host.devices().snapshot(&target).await.unwrap();
        assert_eq!(snapshot.lease.unwrap().state, LeaseState::Expired);
        assert_eq!(snapshot.tx_gate, TxGate::Ready);
    }
    let (tx, prepared) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let id = tx.operation.operation_id.clone();
    service.execute(tx, prepared).await.unwrap();
    assert_eq!(
        h.store.get(&h.actor, &id).unwrap().state,
        OperationState::Succeeded
    );
    assert_eq!(h.write_count(), 1);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn failed_closing_snapshot_still_releases_the_native_owner() {
    let h = support::Harness::new().await;
    let target = h.open("closing-snapshot-failure").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let (accepted, prepared) = tracked(
        &h,
        &service,
        h.call(&target, "session.close", serde_json::json!({})),
    );
    let id = accepted.operation.operation_id.clone();
    let connection =
        rusqlite::Connection::open(h.dir.path().join("host-v0/state.sqlite3")).unwrap();
    connection
        .execute_batch(
            "CREATE TRIGGER reject_closing_snapshot BEFORE UPDATE ON documents
             WHEN json_extract(NEW.value_json,'$.state')='closing'
             BEGIN SELECT RAISE(ABORT,'closing snapshot fixture'); END;",
        )
        .unwrap();
    service.execute(accepted, prepared).await.unwrap();
    let operation = h.store.get(&h.actor, &id).unwrap();
    assert_eq!(operation.state, OperationState::Unknown);
    assert_eq!(operation.error.unwrap().code, "STORAGE_UNAVAILABLE");
    let session = h.host.devices().session(&target).unwrap();
    assert_eq!(session.snapshot().unwrap().state, SessionState::Closed);
    assert!(session.cleanup_confirmed().unwrap());
    assert_eq!(h.probe.close_calls.load(Ordering::SeqCst), 1);
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn session_close_does_not_wait_for_another_sessions_admission() {
    let h = support::Harness::new().await;
    let target = h.open("close-with-unrelated-admission").await;
    let other = h.open("unrelated-admission").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let other_call = h.call(
        &other,
        "session.tx",
        serde_json::json!({"bytesBase64":"AQ==","writeWaitMs":"100"}),
    );
    let unrelated = service.admission(false, Some(&other_call)).unwrap();
    let (accepted, prepared) = tracked(
        &h,
        &service,
        h.call(&target, "session.close", serde_json::json!({})),
    );
    let id = accepted.operation.operation_id.clone();
    let mut close = Box::pin(service.execute(accepted, prepared));
    let completed = tokio::time::timeout(Duration::from_secs(2), &mut close).await;
    drop(unrelated);
    completed
        .expect("close waited for an unrelated admission")
        .unwrap();
    assert_eq!(
        h.store.get(&h.actor, &id).unwrap().state,
        OperationState::Succeeded
    );
    assert_eq!(
        h.host.devices().snapshot(&other).await.unwrap().state,
        SessionState::Open
    );
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn cancelling_purge_during_arbitration_preserves_only_application_effects() {
    let h = support::Harness::new().await;
    let target = h.open("purge-arbitration").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let start = |call| {
        let (accepted, preparation) = tracked(&h, &service, call);
        let id = accepted.operation.operation_id.clone();
        let worker = service.clone();
        let job = tokio::spawn(async move { worker.execute(accepted, preparation).await });
        (id, job)
    };
    let queued = |id: &Id| service.is_queued(&target, id);
    let send = || {
        start(h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ))
    };
    let purge = |scope: &str| {
        start(h.call(
            &target,
            "session.purge",
            serde_json::json!({"direction":"tx","scope":scope}),
        ))
    };
    let gate = Arc::new(support::Gate::default());
    h.probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 5,
        unknown: false,
        gate: Some(gate.clone()),
        advance_ms: 0,
    });
    let (active, first) = send();
    gate.entered().await;
    let (pending, second) = send();
    support::until(|| queued(&pending)).await;

    let (driver, job) = purge("driver");
    support::until(|| queued(&driver)).await;
    service.cancel(&h.actor, &driver).await.unwrap();
    job.await.unwrap().unwrap();
    assert!(queued(&pending));

    let (both, job) = purge("both");
    support::until(|| queued(&both)).await;
    service.cancel(&h.actor, &both).await.unwrap();
    job.await.unwrap().unwrap();
    second.await.unwrap().unwrap();

    // 同一等待点也可能先被另一个控制动作切到只读。
    let mut change = h.call(
        &target,
        "session.setReadOnly",
        serde_json::json!({"readOnly":true}),
    );
    change.expected_revision = Some(1.into());
    let (read_only, change) = start(change);
    support::until(|| queued(&read_only)).await;
    let (denied, job) = purge("both");
    support::until(|| queued(&denied)).await;
    gate.release();
    first.await.unwrap().unwrap();
    change.await.unwrap().unwrap();
    job.await.unwrap().unwrap();

    let driver = h.wait(&driver).await;
    let both = h.wait(&both).await;
    let denied = h.wait(&denied).await;
    let active = h.wait(&active).await;
    let pending = h.wait(&pending).await;
    h.host.shutdown().await.unwrap();
    assert_eq!(driver.state, OperationState::Cancelled);
    assert!(driver.result.is_none());
    assert_eq!(both.state, OperationState::Cancelled);
    let Some(ActionResult::Purged(receipt)) = both.result else {
        panic!("Missing application purge receipt");
    };
    assert_eq!(receipt.scope, PurgeScope::Both);
    assert_eq!(receipt.outcome, PurgeOutcome::Partial);
    assert_eq!(
        receipt.affected_operation_ids,
        std::slice::from_ref(&pending.operation_id)
    );
    assert!(receipt.ranges.is_empty());
    assert!(!receipt.unknown_extent);
    assert_eq!(denied.state, OperationState::Failed);
    assert_eq!(denied.error.unwrap().code, "READ_ONLY");
    assert!(matches!(
        denied.result,
        Some(ActionResult::Purged(receipt))
            if receipt.outcome == PurgeOutcome::Partial && !receipt.unknown_extent
    ));
    assert_eq!(support::receipt(&active).outcome, TxOutcome::Accepted);
    assert_eq!(support::receipt(&pending).outcome, TxOutcome::Rejected);
    assert_eq!(h.write_count(), 1);
}

#[tokio::test]
async fn queued_acquire_ttl_is_not_restarted_after_previous_write() {
    let h = support::Harness::new().await;
    let target = h.open("queued-acquire-ttl").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let gate = Arc::new(support::Gate::default());
    h.probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 5,
        unknown: false,
        gate: Some(gate.clone()),
        advance_ms: 0,
    });
    let (tx, prep) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let tx_service = service.clone();
    let tx_job = tokio::spawn(async move { tx_service.execute(tx, prep).await });
    gate.entered().await;
    let (acquire, prep) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "lease.acquire",
            serde_json::json!({"kind":"exclusive","ttlMs":"5"}),
        ),
    );
    let id = acquire.operation.operation_id.clone();
    let acq_service = service.clone();
    let acquisition = tokio::spawn(async move { acq_service.execute(acquire, prep).await });
    let runtime = service.runtime(&target).unwrap();
    support::until(|| {
        runtime
            .queue
            .lock()
            .unwrap()
            .entries
            .iter()
            .any(|entry| entry.id == id)
    })
    .await;
    h.clock.advance_ms(10);
    gate.release();
    tx_job.await.unwrap().unwrap();
    support::until(|| {
        let op = h.store.get(&h.actor, &id).unwrap();
        op.result.is_some() || op.state.is_terminal()
    })
    .await;
    let late_lease = h.store.get(&h.actor, &id).unwrap().result;
    h.clock.advance_ms(100);
    acquisition.await.unwrap().unwrap();
    h.host.shutdown().await.unwrap();
    assert!(
        late_lease.is_none(),
        "expired acquire installed a new active lease: {late_lease:?}"
    );
}

#[tokio::test]
async fn delayed_renew_cannot_extend_from_execution_time() {
    let h = support::Harness::new().await;
    let target = h.open("renew-ttl").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let lease = seed_lease(&h, &service, &target, 100_000_000);
    let (renew, prep) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "lease.renew",
            serde_json::json!({"leaseId":lease.lease_id,"ttlMs":"5"}),
        ),
    );
    let id = renew.operation.operation_id.clone();
    h.clock.advance_ms(10);
    service.execute(renew, prep).await.unwrap();
    let result = h.store.get(&h.actor, &id).unwrap();
    let current = service
        .runtime(&target)
        .unwrap()
        .lease
        .lock()
        .unwrap()
        .clone()
        .unwrap();
    assert_eq!(current.expires_at_mono_ns, lease.expires_at_mono_ns);
    assert_ne!(result.state, OperationState::Succeeded);
    // The seeded independent owner intentionally has no expiry watcher.
    assert_shutdown_retains_fixture_evidence(
        &h,
        &target,
        vec![lease.owner_operation_id.clone()],
        vec![operation_evidence(&h, &lease.owner_operation_id)],
        vec![],
        false,
    )
    .await;
}

#[tokio::test]
async fn revoked_tx_is_rejected_at_owner_before_the_cancellation_watcher_runs() {
    rejected_after_dispatch(false).await;
}

#[tokio::test]
async fn regrant_does_not_revive_tx_waiting_for_the_owner() {
    rejected_after_dispatch(true).await;
}

fn change_device_grant(h: &support::Harness, target: &Target, regrant: bool) -> HostResult<U64> {
    let operator = h
        .auth
        .authenticate_user_control(
            &support::id("operator"),
            &ContextToken::try_from("test-user-control").unwrap(),
        )
        .unwrap();
    let revoked = h.auth.revoke(
        &operator,
        RevokeParams {
            actor_id: h.actor.id().clone(),
            permissions: vec!["device.modify".into()],
            targets: vec![target.clone()],
        },
    );
    revoked.and_then(|revision| {
        if !regrant {
            return Ok(revision);
        }
        h.auth.authorize(
            &operator,
            AuthorizeParams {
                client_id: support::id("client"),
                permissions: vec!["device.modify".into()],
                targets: vec![target.clone()],
                expires_at: None,
            },
        )
    })
}

#[tokio::test]
async fn regrant_does_not_revive_configuration_waiting_for_the_owner() {
    let configured = Arc::new(AtomicBool::new(false));
    let observed = configured.clone();
    let h = support::Harness::with_probe(support::Probe {
        on_configured: Some(Box::new(move |_| observed.store(true, Ordering::SeqCst))),
        ..Default::default()
    })
    .await;
    let target = h.open("regrant-before-configure").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let session = h.host.devices().session(&target).unwrap();
    let before = session.snapshot().unwrap();
    let cursor = h.host.streams().current_cursor(&target).unwrap();
    let mut call = h.call(
        &target,
        "session.configure",
        serde_json::json!({"requested": SerialConfiguration {
            parity: Parity::Even,
            ..Default::default()
        }}),
    );
    call.expected_revision = Some(before.revision);
    let (accepted, mut preparation) = tracked(&h, &service, call);
    let id = &accepted.operation.operation_id;
    let token = service.tokens.lock().unwrap().get(id).unwrap().clone();
    let gate = Arc::new(support::Gate::default());
    *h.probe.read_gate.lock().unwrap() = Some(gate.clone());
    gate.entered().await;
    // 调度验权完成并暂停发送后撤权，故意不运行异步通知监视器。
    let (result, ()) = tokio::join!(service.run(&accepted, &token, &mut preparation), async {
        support::until(|| session.snapshot().unwrap().tx_gate == TxGate::ConfigurationPending)
            .await;
        let outcome = change_device_grant(&h, &target, true);
        gate.release();
        outcome.unwrap();
    });
    assert!(
        !configured.load(Ordering::SeqCst),
        "old request reached driver"
    );
    let Err(error) = result else {
        panic!("old configuration reached the device");
    };
    assert_eq!(error.code, "PERMISSION_DENIED");
    assert!(!token.cancelled.load(Ordering::SeqCst));
    assert!(preparation.configuration_change.is_none());
    h.store
        .settle(
            id,
            Settlement {
                state: OperationState::Failed,
                result: None,
                error: Some(error),
            },
        )
        .unwrap();
    service.tokens.lock().unwrap().remove(id);
    assert_eq!(session.snapshot().unwrap(), before);
    assert_eq!(h.host.streams().current_cursor(&target).unwrap(), cursor);
    let sent = h.send(&target).await;
    h.host.shutdown().await.unwrap();
    assert_eq!(support::receipt(&sent).outcome, TxOutcome::Accepted);
    assert_eq!(h.write_count(), 1);
}

async fn rejected_after_dispatch(regrant: bool) {
    let h = support::Harness::new().await;
    let target = h.open("revoked-before-write").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let (accepted, mut preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQID","writeWaitMs":"100"}),
        ),
    );
    let id = &accepted.operation.operation_id;
    let token = service.tokens.lock().unwrap().get(id).unwrap().clone();
    let gate = Arc::new(support::Gate::default());
    *h.probe.read_gate.lock().unwrap() = Some(gate.clone());
    gate.entered().await;
    // 直接运行发送流程，模拟撤权通知尚未被异步监视器处理。预记回执已在调度验权之后。
    let (result, ()) = tokio::join!(service.run(&accepted, &token, &mut preparation), async {
        support::until(|| h.store.get(&h.actor, id).unwrap().result.is_some()).await;
        let outcome = change_device_grant(&h, &target, regrant);
        gate.release();
        outcome.unwrap();
    });
    let done = result.unwrap();
    let settled = h
        .store
        .settle(
            id,
            Settlement {
                state: done.state,
                result: Some(done.result),
                error: done.error,
            },
        )
        .unwrap();
    service.tokens.lock().unwrap().remove(id);
    h.host.shutdown().await.unwrap();
    assert!(!token.cancelled.load(Ordering::SeqCst));
    assert_eq!(h.write_count(), 0);
    let receipt = support::receipt(&settled);
    assert_eq!(receipt.outcome, TxOutcome::Rejected);
    assert!(receipt.accepted_ranges.is_empty() && receipt.unknown_ranges.is_empty());
    assert_eq!(
        receipt.backend_error.as_ref().unwrap().code,
        "PERMISSION_DENIED"
    );
}

#[tokio::test]
async fn expired_lease_is_rechecked_after_arbitration_without_expiry_watcher() {
    let h = support::Harness::new().await;
    let target = h.open("late-backend-lease").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let lease = seed_lease(&h, &service, &target, 5_000_000);
    let mut call = h.call(
        &target,
        "session.tx",
        serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
    );
    call.lease_id = Some(lease.lease_id);
    let (tx, prep) = tracked(&h, &service, call);
    let (entered, held) = tokio::sync::oneshot::channel();
    let (release, wait) = tokio::sync::oneshot::channel();
    *service.dispatch_gap.lock().unwrap() = Some((entered, wait));
    let execution_service = service.clone();
    let execution = tokio::spawn(async move { execution_service.execute(tx, prep).await });
    held.await.unwrap();
    h.clock.advance_ms(6);
    release.send(()).unwrap();
    execution.await.unwrap().unwrap();
    assert_eq!(
        h.write_count(),
        0,
        "expired lease reached actual backend write"
    );
    assert_shutdown_retains_fixture_evidence(
        &h,
        &target,
        vec![lease.owner_operation_id.clone()],
        vec![operation_evidence(&h, &lease.owner_operation_id)],
        vec![],
        false,
    )
    .await;
}

#[tokio::test]
async fn disconnected_owner_expires_transaction_without_waiting_for_ttl() {
    let h = support::Harness::new().await;
    let target = h.open("disconnect-transaction").await;
    let owner = h
        .invoke(h.call(
            &target,
            "lease.acquire",
            serde_json::json!({"kind":"transaction","ttlMs":"30000"}),
        ))
        .await;
    let active = h
        .wait_for_operation(&h.actor, &owner.operation_id, |op| op.result.is_some())
        .await;
    let Some(ActionResult::Lease(lease)) = active.result else {
        panic!("expected active transaction")
    };
    assert_eq!(lease.state, LeaseState::Active);

    // 不推进手动时钟，也不主动释放或关闭会话，只有后端读失败能唤醒持有者。
    h.probe.read_fails.store(true, Ordering::SeqCst);
    let settled = h.wait(&owner.operation_id).await;
    assert!(h.clock.mono_ns() < lease.expires_at_mono_ns.get());
    assert_eq!(settled.state, OperationState::Succeeded);
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    assert_eq!(snapshot.state, SessionState::Disconnected);
    assert_eq!(snapshot.tx_gate, TxGate::Disconnected);
    let expired = snapshot.lease.unwrap();
    assert_eq!(expired.lease_id, lease.lease_id);
    assert_eq!(expired.state, LeaseState::Expired);
    assert_eq!(settled.result, Some(ActionResult::Lease(expired)));
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn release_after_unknown_write_keeps_persistent_isolation() {
    let h = support::Harness::new().await;
    let target = h.open("unknown-release").await;
    let owner = h
        .invoke(h.call(
            &target,
            "lease.acquire",
            serde_json::json!({"kind":"exclusive","ttlMs":"100"}),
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
    let Some(ActionResult::Lease(lease)) =
        h.store.get(&h.actor, &owner.operation_id).unwrap().result
    else {
        panic!()
    };
    let gate = Arc::new(support::Gate::default());
    h.probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 3,
        unknown: true,
        gate: Some(gate.clone()),
        advance_ms: 0,
    });
    let mut call = h.call(
        &target,
        "session.tx",
        serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
    );
    call.lease_id = Some(lease.lease_id.clone());
    let tx = h.invoke(call).await;
    gate.entered().await;
    let release = h
        .invoke(h.call(
            &target,
            "lease.release",
            serde_json::json!({"leaseId":lease.lease_id}),
        ))
        .await;
    support::until(|| {
        h.host
            .devices()
            .session(&target)
            .unwrap()
            .snapshot()
            .unwrap()
            .lease
            .is_some_and(|v| v.state == LeaseState::Revoking)
    })
    .await;
    gate.release();
    assert_eq!(
        h.wait(&tx.operation_id).await.state,
        OperationState::Unknown
    );
    let release = h.wait(&release.operation_id).await;
    let owner = h.wait(&owner.operation_id).await;
    let snapshot = h.host.devices().snapshot(&target).await.unwrap();
    let before = h.write_count();
    let later = h.send(&target).await;
    assert_eq!(release.state, OperationState::Unknown);
    assert_eq!(owner.state, OperationState::Unknown);
    assert_eq!(snapshot.tx_gate, TxGate::ControlUnknown);
    assert_eq!(h.write_count(), before);
    assert_eq!(support::receipt(&later).outcome, TxOutcome::Rejected);
    // A later admission retires finished jobs; still-finishing lease jobs may
    // also be retained, but every reference must identify this fixture's receipt.
    assert_shutdown_retains_fixture_evidence(
        &h,
        &target,
        vec![],
        vec![operation_evidence(&h, &later.operation_id)],
        vec![
            operation_evidence(&h, &owner.operation_id),
            operation_evidence(&h, &tx.operation_id),
            operation_evidence(&h, &release.operation_id),
        ],
        false,
    )
    .await;
    assert_eq!(
        h.host
            .devices()
            .session(&target)
            .unwrap()
            .snapshot()
            .unwrap()
            .tx_gate,
        TxGate::ControlUnknown
    );
}

#[tokio::test]
async fn boundary_does_not_report_success_after_terminal_commit_failed() {
    let h = support::Harness::new().await;
    let target = h.open("boundary-terminal").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let (tx, prep) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let id = tx.operation.operation_id.clone();
    let connection =
        rusqlite::Connection::open(h.dir.path().join("host-v0/state.sqlite3")).unwrap();
    connection.execute_batch("CREATE TRIGGER reject_terminal BEFORE UPDATE OF terminal ON operations WHEN NEW.terminal=1 BEGIN SELECT RAISE(ABORT,'terminal fixture'); END;").unwrap();
    assert!(service.execute(tx, prep).await.is_err());
    connection
        .execute_batch("DROP TRIGGER reject_terminal;")
        .unwrap();
    let (boundary, prep) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "tx.waitBoundary",
            serde_json::json!({"throughOperationId":id,"queueWaitMs":"5"}),
        ),
    );
    let boundary_id = boundary.operation.operation_id.clone();
    let work = tokio::spawn(async move { service.execute(boundary, prep).await });
    h.clock.advance_ms(10);
    work.await.unwrap().unwrap();
    let result = h.store.get(&h.actor, &boundary_id).unwrap();
    assert_ne!(result.state, OperationState::Succeeded);
    assert_eq!(
        h.store.get(&h.actor, &id).unwrap().state,
        OperationState::Running
    );
    assert_shutdown_retains_fixture_evidence(
        &h,
        &target,
        vec![id.clone()],
        vec![operation_evidence(&h, &id)],
        vec![],
        false,
    )
    .await;
}

#[tokio::test]
async fn boundary_rejects_unknown_foreign_epoch_and_lease_anchors() {
    let h = support::Harness::new().await;
    let old_target = h.open("boundary-anchor-current").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let (old_tx, old_preparation) = tracked(
        &h,
        &service,
        h.call(
            &old_target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let old_id = old_tx.operation.operation_id.clone();
    service.execute(old_tx, old_preparation).await.unwrap();
    let (close, close_preparation) = tracked(
        &h,
        &service,
        h.call(&old_target, "session.close", serde_json::json!({})),
    );
    service.execute(close, close_preparation).await.unwrap();
    let target = h.open("boundary-anchor-current").await;
    assert_eq!(target.id, old_target.id);
    assert_ne!(target.session_epoch, old_target.session_epoch);

    let foreign_target = h.open("boundary-anchor-foreign").await;
    let (foreign_tx, foreign_preparation) = tracked(
        &h,
        &service,
        h.call(
            &foreign_target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let foreign_id = foreign_tx.operation.operation_id.clone();
    service
        .execute(foreign_tx, foreign_preparation)
        .await
        .unwrap();
    let (lease, lease_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "lease.acquire",
            serde_json::json!({"kind":"exclusive","ttlMs":"100"}),
        ),
    );
    let lease_id = lease.operation.operation_id.clone();
    let mut outcomes = vec![];
    for (label, through) in [
        ("unknown", support::id("missing-boundary-operation")),
        ("foreign session", foreign_id),
        ("old epoch", old_id),
        ("lease owner", lease_id.clone()),
    ] {
        let (boundary, preparation) = tracked(
            &h,
            &service,
            h.call(
                &target,
                "tx.waitBoundary",
                serde_json::json!({"throughOperationId":through,"queueWaitMs":"5"}),
            ),
        );
        let id = boundary.operation.operation_id.clone();
        service.execute(boundary, preparation).await.unwrap();
        outcomes.push((label, h.store.get(&h.actor, &id).unwrap()));
    }
    // 非法 lease 锚点从未执行；明确终结并释放测试预留，不给夹具留下隐式 owner。
    h.store.request_cancel(&h.actor, &lease_id).unwrap();
    service
        .tokens
        .lock()
        .unwrap()
        .get(&lease_id)
        .unwrap()
        .cancel();
    service.execute(lease, lease_preparation).await.unwrap();
    h.host.shutdown().await.unwrap();
    for (label, outcome) in outcomes {
        assert_ne!(
            outcome.state,
            OperationState::Succeeded,
            "Accepted invalid {label} boundary"
        );
        assert!(
            outcome.error.is_some(),
            "Missing target error for {label}: {outcome:?}"
        );
    }
    assert_eq!(h.write_count(), 2);
}

#[tokio::test]
async fn boundary_cannot_succeed_for_persistently_accepted_untracked_tx() {
    let h = support::Harness::new().await;
    let target = h.open("boundary-untracked").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let call = h.call(
        &target,
        "session.tx",
        serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
    );
    let preparation = service.prepare(&call).unwrap();
    let admission = service.admission(false, None).unwrap();
    let Acceptance::New(operation) = h
        .store
        .accept(&h.actor, &call, &canonical_digest(&call).unwrap())
        .unwrap()
    else {
        panic!()
    };
    let tx_id = operation.operation_id.clone();
    // 此刻 TX 已进入真实 Store 接纳顺序，但尚无 token，亦未进入 scheduler。
    let tx = AcceptedCall {
        actor: h.actor.clone(),
        call,
        operation,
    };
    let (boundary, boundary_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "tx.waitBoundary",
            serde_json::json!({"throughOperationId":tx_id,"queueWaitMs":"5"}),
        ),
    );
    let boundary_id = boundary.operation.operation_id.clone();
    let connection =
        rusqlite::Connection::open(h.dir.path().join("host-v0/state.sqlite3")).unwrap();
    let sql = format!(
        "CREATE TRIGGER reject_early_boundary BEFORE UPDATE OF terminal ON operations \
         WHEN NEW.operation_id='{}' AND NEW.terminal=1 \
         AND json_extract(NEW.operation_json,'$.state')='succeeded' \
         AND EXISTS(SELECT 1 FROM operations WHERE operation_id='{}' AND terminal=0) \
         BEGIN SELECT RAISE(ABORT,'boundary before TX terminal fixture'); END;",
        boundary_id.as_str(),
        tx_id.as_str()
    );
    // 两个 ID 均为本测试 Store 创建的 UUID，非外部输入；SQL 仅安装真实终态约束。
    connection.execute_batch(&sql).unwrap();
    let (entered, held) = tokio::sync::oneshot::channel();
    let (release, wait) = tokio::sync::oneshot::channel();
    *service.dispatch_gap.lock().unwrap() = Some((entered, wait));
    let boundary_service = service.clone();
    let waiter = tokio::spawn(async move {
        boundary_service
            .execute(boundary, boundary_preparation)
            .await
    });
    held.await.unwrap();
    h.clock.advance_ms(10);
    release.send(()).unwrap();
    let execution = waiter.await.unwrap();
    let result = h.store.get(&h.actor, &boundary_id).unwrap();
    let still_queued = h.store.get(&h.actor, &tx_id).unwrap().state;
    connection
        .execute_batch("DROP TRIGGER reject_early_boundary;")
        .unwrap();
    // 直到 waiter 结束，TX 都未 track；之后才正常执行，完成夹具清理。
    service
        .track(
            &tx.operation,
            h.auth.capture_grants(&h.actor).unwrap(),
            None,
        )
        .unwrap();
    drop(admission);
    service.execute(tx, preparation).await.unwrap();
    h.host.shutdown().await.unwrap();
    assert!(
        execution.is_ok(),
        "Boundary attempted premature success and hit terminal trigger: {execution:?}"
    );
    assert_eq!(still_queued, OperationState::Queued);
    assert_ne!(result.state, OperationState::Succeeded);
    assert_eq!(result.error.unwrap().code, "QUEUE_TIMEOUT");
    assert_eq!(h.write_count(), 1);
}

#[tokio::test]
async fn completed_boundary_does_not_include_a_later_blocked_tx() {
    let h = support::Harness::new().await;
    let target = h.open("boundary-fixed-prefix").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let (first, first_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let first_id = first.operation.operation_id.clone();
    service.execute(first, first_preparation).await.unwrap();
    assert!(
        h.store
            .get(&h.actor, &first_id)
            .unwrap()
            .state
            .is_terminal()
    );
    let gate = Arc::new(support::Gate::default());
    h.probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 5,
        unknown: false,
        gate: Some(gate.clone()),
        advance_ms: 0,
    });
    let (later, later_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let later_id = later.operation.operation_id.clone();
    let later_service = service.clone();
    let later_job =
        tokio::spawn(async move { later_service.execute(later, later_preparation).await });
    gate.entered().await;
    let (boundary, boundary_preparation) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "tx.waitBoundary",
            serde_json::json!({"throughOperationId":first_id,"queueWaitMs":"5"}),
        ),
    );
    let boundary_id = boundary.operation.operation_id.clone();
    let (entered, held) = tokio::sync::oneshot::channel();
    let (release, wait) = tokio::sync::oneshot::channel();
    *service.dispatch_gap.lock().unwrap() = Some((entered, wait));
    let boundary_service = service.clone();
    let waiter = tokio::spawn(async move {
        boundary_service
            .execute(boundary, boundary_preparation)
            .await
    });
    held.await.unwrap();
    h.clock.advance_ms(10);
    release.send(()).unwrap();
    waiter.await.unwrap().unwrap();
    let boundary_result = h.store.get(&h.actor, &boundary_id).unwrap();
    let later_still_running = h.store.get(&h.actor, &later_id).unwrap().state;
    gate.release();
    later_job.await.unwrap().unwrap();
    let later_result = h.store.get(&h.actor, &later_id).unwrap();
    h.host.shutdown().await.unwrap();
    assert_eq!(
        boundary_result.state,
        OperationState::Succeeded,
        "Old completed prefix was extended by a newer TX: {boundary_result:?}"
    );
    assert_eq!(later_still_running, OperationState::Running);
    assert_eq!(support::receipt(&later_result).outcome, TxOutcome::Accepted);
    assert_eq!(h.write_count(), 2);
}

#[tokio::test]
async fn rs485_dispatch_window_guards_assertion_and_write_but_allows_restore() {
    let h = support::Harness::new().await;
    let target = h.open("rs485-dispatch-window").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let now = chrono::DateTime::parse_from_rfc3339(h.clock.wall_time().as_str())
        .unwrap()
        .timestamp_millis();
    // The fixture wall clock stays fixed. Only the original monotonic deadline expires.
    for expire_before_rts in [true, false] {
        let call = h.call(
            &target,
            "session.tx",
            serde_json::json!({
                "bytesBase64": "AQID",
                "writeWaitMs": "100",
                "rs485": {
                    "txRts": true,
                    "beforeMs": if expire_before_rts { "0" } else { "20" },
                    "afterMs": "0"
                },
                "dispatchWindow": {
                    "earliestUnixMs": now.to_string(),
                    "latestUnixMs": (now + 10).to_string()
                }
            }),
        );
        let (accepted, prepared) = tracked(&h, &service, call);
        let id = accepted.operation.operation_id.clone();
        let (entered, wait) = tokio::sync::oneshot::channel();
        let (resume, release) = tokio::sync::oneshot::channel();
        *service.dispatch_gap.lock().unwrap() = Some((entered, release));
        let owner = service.clone();
        let pending = tokio::spawn(async move { owner.execute(accepted, prepared).await });
        tokio::time::timeout(Duration::from_secs(2), wait)
            .await
            .unwrap()
            .unwrap();
        if expire_before_rts {
            h.clock.advance_ms(20);
        }
        resume.send(()).unwrap();
        if !expire_before_rts {
            support::until(|| !h.probe.rts_changes.lock().unwrap().is_empty()).await;
            support::until(|| {
                h.clock.advance_ms(5);
                pending.is_finished()
            })
            .await;
        }
        tokio::time::timeout(Duration::from_secs(2), pending)
            .await
            .unwrap()
            .unwrap()
            .unwrap();
        let done = h.store.get(&h.actor, &id).unwrap();
        let receipt = support::receipt(&done);
        assert_eq!(receipt.outcome, TxOutcome::Rejected);
        assert!(receipt.accepted_ranges.is_empty());
        assert!(receipt.unknown_ranges.is_empty());
        assert_eq!(
            receipt.backend_error.as_ref().unwrap().code,
            "TX_DISPATCH_WINDOW_MISSED"
        );
        assert_eq!(h.write_count(), 0);
        let changes = h.probe.rts_changes.lock().unwrap();
        if expire_before_rts {
            assert!(changes.is_empty());
        } else {
            assert_eq!(*changes, [true, false]);
        }
    }
    h.host.shutdown().await.unwrap();
}

#[tokio::test]
async fn tx_calendar_window_is_checked_at_device_dispatch_after_host_waiting() {
    let h = support::Harness::new().await;
    let target = h.open("calendar-dispatch-window").await;
    let service = TransmissionService::new(h.host.devices().clone());
    let now = chrono::DateTime::parse_from_rfc3339(h.clock.wall_time().as_str())
        .unwrap()
        .timestamp_millis();
    let call = |earliest: i64, latest: i64| {
        h.call(
            &target,
            "session.tx",
            serde_json::json!({
                "bytesBase64": "AQIDBAU=",
                "writeWaitMs": "100",
                "dispatchWindow": {
                    "earliestUnixMs": earliest.to_string(),
                    "latestUnixMs": latest.to_string()
                }
            }),
        )
    };
    let (allowed, prepared) = tracked(&h, &service, call(now, now + 10));
    let allowed_id = allowed.operation.operation_id.clone();
    service.execute(allowed, prepared).await.unwrap();
    let sent = h.store.get(&h.actor, &allowed_id).unwrap();
    assert!(matches!(sent.result, Some(ActionResult::Tx(tx)) if tx.outcome == TxOutcome::Accepted));
    assert_eq!(h.write_count(), 1);

    let (late, prepared) = tracked(&h, &service, call(now, now + 10));
    let late_id = late.operation.operation_id.clone();
    let (entered, wait_for_dispatch) = tokio::sync::oneshot::channel();
    let (continue_dispatch, release) = tokio::sync::oneshot::channel();
    *service.dispatch_gap.lock().unwrap() = Some((entered, release));
    let owner = service.clone();
    let pending = tokio::spawn(async move { owner.execute(late, prepared).await });
    tokio::time::timeout(Duration::from_secs(2), wait_for_dispatch)
        .await
        .expect("the admitted write reached the dispatch boundary")
        .unwrap();
    h.clock.advance_ms(20);
    continue_dispatch.send(()).unwrap();
    pending.await.unwrap().unwrap();
    let missed = h.store.get(&h.actor, &late_id).unwrap();
    let Some(ActionResult::Tx(tx)) = missed.result else {
        panic!("missing rejected transmission receipt: {missed:?}");
    };
    assert_eq!(tx.outcome, TxOutcome::Rejected);
    assert!(tx.accepted_ranges.is_empty());
    assert!(tx.unknown_ranges.is_empty());
    assert_eq!(tx.backend_error.unwrap().code, "TX_DISPATCH_WINDOW_MISSED");
    assert_eq!(h.write_count(), 1, "no overdue write reached the backend");

    let (expired, prepared) = tracked(&h, &service, call(now - 20, now - 10));
    let expired_id = expired.operation.operation_id.clone();
    service.execute(expired, prepared).await.unwrap();
    let missed = h.store.get(&h.actor, &expired_id).unwrap();
    let Some(ActionResult::Tx(tx)) = missed.result else {
        panic!("missing expired transmission receipt: {missed:?}");
    };
    assert_eq!(tx.outcome, TxOutcome::Rejected);
    assert_eq!(tx.backend_error.unwrap().code, "TX_DISPATCH_WINDOW_MISSED");
    assert_eq!(h.write_count(), 1);
    let held_write = Arc::new(support::Gate::default());
    h.probe.steps.lock().unwrap().push_back(support::WriteStep {
        accepted: 5,
        unknown: false,
        gate: Some(held_write.clone()),
        advance_ms: 0,
    });
    let (ordinary, prepared) = tracked(
        &h,
        &service,
        h.call(
            &target,
            "session.tx",
            serde_json::json!({"bytesBase64":"AQIDBAU=","writeWaitMs":"100"}),
        ),
    );
    let owner = service.clone();
    let held = tokio::spawn(async move { owner.execute(ordinary, prepared).await });
    support::until(|| held_write.entered.load(Ordering::SeqCst)).await;
    let (queued, prepared) = tracked(&h, &service, call(now, now + 10));
    let queued_id = queued.operation.operation_id.clone();
    let owner = service.clone();
    let pending = tokio::spawn(async move { owner.execute(queued, prepared).await });
    let runtime = service.runtime(&target).unwrap();
    support::until(|| {
        runtime
            .queue
            .lock()
            .unwrap()
            .entries
            .iter()
            .any(|entry| entry.id == queued_id)
    })
    .await;
    h.clock.advance_ms(20);
    let queue_result = tokio::time::timeout(Duration::from_secs(2), pending).await;
    held_write.release();
    held.await.unwrap().unwrap();
    queue_result
        .expect("the elapsed calendar window releases the queued operation")
        .unwrap()
        .unwrap();
    let missed = h.store.get(&h.actor, &queued_id).unwrap();
    let Some(ActionResult::Tx(tx)) = missed.result else {
        panic!("missing queued transmission receipt: {missed:?}");
    };
    assert_eq!(tx.outcome, TxOutcome::Rejected);
    assert_eq!(tx.backend_error.unwrap().code, "TX_DISPATCH_WINDOW_MISSED");
    assert_eq!(
        h.write_count(),
        2,
        "the queued scheduled write stayed in Host"
    );
    h.host.shutdown().await.unwrap();
}
