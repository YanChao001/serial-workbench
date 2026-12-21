use crate::lan_route::{enable, manage, open_virtual_echo, operator, paired_mcp, serve, stop};
use crate::support::{self, Gate, ManualClock, Probe, Profile, WriteStep, id};
use serde_json::{Value, json};
use serial_workbench_client::{ConnectOptions, HostClient, read_user_control_credential};
use serial_workbench_core::*;
use serial_workbench_host::{
    Host,
    ipc::HostServer,
    lan::{LanShare, LanShareAccess},
};
use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{
    process::Command,
    time::{sleep, timeout},
};

fn success(reply: RpcReply) -> RpcResult {
    match reply {
        RpcReply::Success { result, .. } => *result,
        RpcReply::Failure { error, .. } => panic!("Expected successful LAN RPC: {error:?}"),
    }
}

async fn submit(client: &HostClient, call: Call) -> Operation {
    let RpcResult::Operation(result) =
        success(client.request(RpcRequest::Invoke(call)).await.unwrap())
    else {
        panic!("Expected a LAN invocation receipt");
    };
    result.operation
}

fn query(client: &HostClient, action: &str, target: Target, params: Value) -> Query {
    let attachment = client.attachment();
    let mut reveal_target = BuiltinAction::find(action)
        .unwrap()
        .spec()
        .reveal_target
        .clone();
    reveal_target.session_id = target.session_id.clone();
    Query {
        protocol_version: attachment.protocol_version,
        host_id: attachment.host_id.clone(),
        instance_epoch: attachment.instance_epoch,
        actor_id: attachment.actor_id.clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        action_id: id(action),
        target,
        params: serde_json::from_value(params).unwrap(),
        reveal_target,
    }
}

fn operation_target(accepted: &Operation) -> Target {
    Target {
        host_id: accepted.execution_host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: accepted.operation_id.clone(),
        session_id: None,
        session_epoch: None,
    }
}

async fn operation(client: &HostClient, accepted: &Operation) -> Operation {
    let query = query(
        client,
        "operation.get",
        operation_target(accepted),
        json!({"operationId": accepted.operation_id}),
    );
    let RpcResult::Operation(result) = success(
        client
            .request(RpcRequest::OperationGet(query))
            .await
            .unwrap(),
    ) else {
        panic!("Expected the original LAN operation");
    };
    result.operation
}

async fn settled(client: &HostClient, accepted: &Operation) -> Operation {
    timeout(Duration::from_secs(5), async {
        loop {
            let receipt = operation(client, accepted).await;
            if receipt.state.is_terminal() {
                break receipt;
            }
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap()
}

async fn session_snapshot(client: &HostClient, session: &Target) -> SessionSnapshot {
    let request = query(client, "session.get", session.clone(), json!({}));
    let RpcResult::Query(QueryResult::Session(snapshot)) =
        success(client.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("Expected a session snapshot");
    };
    assert_eq!(snapshot.session_id, session.id);
    assert_eq!(Some(snapshot.session_epoch), session.session_epoch);
    snapshot
}

async fn scripted_host(server: &HostServer, probe: Arc<Probe>) -> Host {
    let clock = Arc::new(ManualClock(0.into()));
    Host::with_runtime(
        server.store(),
        server.auth(),
        clock.clone(),
        support::scripted_opener(probe, clock),
    )
    .await
    .unwrap()
}

fn action_call(client: &HostClient, action: &str, target: Target, params: Value) -> Call {
    let request = query(client, action, target, params);
    Call {
        protocol_version: request.protocol_version,
        host_id: request.host_id,
        instance_epoch: request.instance_epoch,
        actor_id: request.actor_id,
        action_id: request.action_id,
        request_id: request.request_id,
        target: request.target,
        params: request.params,
        reveal_target: request.reveal_target,
        request_context: client.attachment().request_context.clone(),
        execution_mode: Some(ExecutionMode::Independent),
        workspace_startup: None,
        expected_revision: None,
        lease_id: None,
    }
}

fn tx_call(client: &HostClient, session: Target) -> Call {
    action_call(
        client,
        "session.tx",
        session,
        json!({
            "bytesBase64":"AQIDBAU=", "writeWaitMs":"1000",
        }),
    )
}

async fn handoff(client: &HostClient, params: BrowserFileHandoffParams) -> RpcReply {
    client
        .request(RpcRequest::BrowserFileHandoff(params))
        .await
        .unwrap()
}

async fn progress(
    client: &HostClient,
    params: BrowserFileHandoffParams,
) -> BrowserFileHandoffProgress {
    let RpcResult::BrowserFileHandoff(progress) = success(handoff(client, params).await) else {
        panic!("Expected file handoff progress");
    };
    progress
}

#[tokio::test]
async fn lan_file_handoff_sends_one_range_and_discards_unsubmitted_uploads() {
    let owner_profile = Profile::isolated("lan-file-owner-");
    let caller_profile = Profile::isolated("lan-file-caller-");
    let owner_server = HostServer::bind(owner_profile.path()).await.unwrap();
    let probe = Arc::new(Probe::default());
    let owner = scripted_host(&owner_server, probe.clone()).await;
    let session = open_virtual_echo(&owner, owner_server.identity().host_id.clone()).await;
    let owner_task = serve(owner_server, owner);
    let owner_operator = operator(owner_profile.path()).await;
    let (remote, caller_task, address) = paired_mcp(
        &owner_operator,
        caller_profile.path(),
        &session,
        LanShareAccess::ReadOnly,
    )
    .await;
    let begin = BrowserFileHandoffParams::Begin {
        target: session.clone(),
        length: 5.into(),
    };
    for client in [&remote, &owner_operator] {
        let denied = handoff(client, begin.clone()).await;
        assert!(
            matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
        );
    }
    let peer = manage(&owner_operator, LanAccessParams::Status {})
        .await
        .peers
        .remove(0)
        .peer;
    let shared = LanAccessParams::SetShares {
        expected: None,
        peer: peer.clone(),
        shares: vec![LanShare {
            target: session.clone(),
            access: LanShareAccess::Operate,
            capture_revision: None,
            recording: false,
        }],
    };
    manage(&owner_operator, shared.clone()).await;
    let foreign = handoff(
        &remote,
        BrowserFileHandoffParams::Begin {
            target: Target {
                host_id: id("foreign-owner"),
                ..session.clone()
            },
            length: 5.into(),
        },
    )
    .await;
    assert!(
        matches!(&foreign, RpcReply::Failure { error, .. } if error.code == "HOST_ID_MISMATCH"),
        "{foreign:?}"
    );

    let revoked = progress(&remote, begin.clone()).await;
    manage(
        &owner_operator,
        LanAccessParams::SetShares {
            expected: None,
            peer,
            shares: Vec::new(),
        },
    )
    .await;
    let append = handoff(
        &remote,
        BrowserFileHandoffParams::Append {
            upload_id: revoked.upload_id,
            offset: 0.into(),
            bytes_base64: Bytes::try_from("AQI=").unwrap(),
        },
    )
    .await;
    assert!(matches!(append, RpcReply::Failure { .. }));
    manage(&owner_operator, shared).await;

    let dropped = progress(&remote, begin.clone()).await;
    assert_eq!(dropped.received_bytes, 0.into());
    manage(&owner_operator, LanAccessParams::Disable {}).await;
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();
    assert_eq!(enable(&owner_operator, &address).await, address);
    let remote = remote.reconnect().await.unwrap();
    let old = handoff(
        &remote,
        BrowserFileHandoffParams::Seal {
            upload_id: dropped.upload_id.clone(),
        },
    )
    .await;
    assert!(matches!(old, RpcReply::Failure { .. }));

    let started = progress(&remote, begin).await;
    assert_ne!(started.upload_id, dropped.upload_id);
    let upload_id = started.upload_id;
    for (offset, data, received) in [(0u64, "AQI=", 2u64), (2, "AwQF", 5)] {
        let appended = progress(
            &remote,
            BrowserFileHandoffParams::Append {
                upload_id: upload_id.clone(),
                offset: offset.into(),
                bytes_base64: Bytes::try_from(data).unwrap(),
            },
        )
        .await;
        assert_eq!(appended.received_bytes, received.into());
        assert_eq!(appended.upload_id, upload_id);
    }
    let sealed = progress(
        &remote,
        BrowserFileHandoffParams::Seal {
            upload_id: upload_id.clone(),
        },
    )
    .await;
    assert_eq!(sealed.received_bytes, 5.into());
    assert!(sealed.sealed_fingerprint.is_some());
    let source_ref = ObjectRef {
        host_id: session.host_id.clone(),
        kind: ResourceKind::try_from("file").unwrap(),
        id: upload_id.clone(),
        revision: Some(1.into()),
    };
    let call = action_call(
        &remote,
        "transfer.file",
        session.clone(),
        json!({
            "sourceRef":source_ref,"offset":"1","length":"3","chunkBytes":"4096",
            "bytesPerSecond":"1048576","interChunkMs":"0","writeWaitMs":"1000",
        }),
    );
    let gate = Arc::new(Gate::default());
    probe.steps.lock().unwrap().push_back(WriteStep {
        accepted: 3,
        unknown: false,
        gate: Some(gate.clone()),
        advance_ms: 0,
    });
    let submit = BrowserFileHandoffParams::Submit {
        upload_id,
        call: Box::new(call),
    };
    let RpcResult::Operation(accepted) = success(handoff(&remote, submit.clone()).await) else {
        panic!("Expected accepted LAN file transfer");
    };
    gate.entered().await;
    manage(&owner_operator, LanAccessParams::Disable {}).await;
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();
    gate.release();
    assert_eq!(enable(&owner_operator, &address).await, address);
    let reconnected = remote.reconnect().await.unwrap();
    let finished = timeout(Duration::from_secs(5), async {
        loop {
            let current = operation(&reconnected, &accepted.operation).await;
            if current.state.is_terminal() {
                break current;
            }
            sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
    assert_eq!(finished.execution_host_id, session.host_id);
    let Some(ActionResult::FileTransfer(result)) = &finished.result else {
        panic!("Missing file transfer receipt");
    };
    assert_eq!(result.accepted, 3.into());
    let RpcResult::Operation(retry) = success(handoff(&reconnected, submit).await) else {
        panic!("Expected original LAN file transfer");
    };
    assert_eq!(retry.operation, finished);

    drop(reconnected);
    drop(remote);
    drop(owner_operator);
    stop(caller_task).await;
    stop(owner_task).await;
    let writes = probe.writes.lock().unwrap();
    assert_eq!(writes.len(), 1);
    assert_eq!(writes[0].1, [2, 3, 4]);
}

#[tokio::test]
async fn mcp_route_recovers_partial_configuration_without_reapplying() {
    configuration_after_reconnect(false).await;
}

#[tokio::test]
async fn mcp_route_cancels_inflight_configuration_without_hiding_partial_readback() {
    configuration_after_reconnect(true).await;
}

async fn configuration_after_reconnect(cancel_during_apply: bool) {
    let owner_profile = Profile::isolated("lan-config-owner-");
    let caller_profile = Profile::isolated("lan-config-caller-");
    let owner_server = HostServer::bind(owner_profile.path()).await.unwrap();
    let auth = owner_server.auth();
    let gate = Arc::new(Gate::default());
    let applying = gate.clone();
    let calls = Arc::new(AtomicUsize::new(0));
    let configured = calls.clone();
    let probe = Arc::new(Probe {
        on_configured: Some(Box::new(move |_| {
            if configured.fetch_add(1, Ordering::SeqCst) == 0 && cancel_during_apply {
                applying.hold();
            }
        })),
        ..Default::default()
    });
    probe.partial_configuration.store(true, Ordering::SeqCst);
    let owner = scripted_host(&owner_server, probe.clone()).await;
    let session = open_virtual_echo(&owner, owner_server.identity().host_id.clone()).await;
    let owner_task = serve(owner_server, owner);
    let owner_operator = operator(owner_profile.path()).await;
    let (remote, caller_task, address) = paired_mcp(
        &owner_operator,
        caller_profile.path(),
        &session,
        LanShareAccess::Operate,
    )
    .await;
    let local = HostClient::connect(ConnectOptions::new(
        owner_profile.path().to_owned(),
        id("lan-config-desktop"),
        ClientKind::Desktop,
    ))
    .await
    .unwrap();
    let user = auth
        .authenticate_user_control(
            &owner_operator.attachment().client_id,
            &read_user_control_credential(owner_profile.path()).unwrap(),
        )
        .unwrap();
    auth.authorize(
        &user,
        AuthorizeParams {
            client_id: local.attachment().client_id.clone(),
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
    let initial = session_snapshot(&remote, &session).await;
    let requested = SerialConfiguration {
        parity: Parity::Even,
        ..initial.configuration.clone()
    };
    let mut call = action_call(
        &remote,
        "session.configure",
        session.clone(),
        json!({"requested":requested}),
    );
    call.expected_revision = Some(initial.revision);
    let accepted = submit(&remote, call.clone()).await;
    if cancel_during_apply {
        // 后端已修改部分参数。收到取消请求不能抹掉稍后返回的实际读回值。
        gate.entered().await;
        let mut cancel = action_call(
            &remote,
            "operation.cancel",
            operation_target(&accepted),
            json!({"reason":"user"}),
        );
        cancel.execution_mode = None;
        let observed = timeout(Duration::from_secs(3), async {
            let reply = remote
                .request(RpcRequest::OperationCancel(cancel))
                .await
                .unwrap();
            if !matches!(reply, RpcReply::Success { .. }) {
                return Err(reply);
            }
            loop {
                let state = operation(&remote, &accepted).await.state;
                if state == OperationState::CancelRequested || state.is_terminal() {
                    break Ok(state);
                }
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await;
        gate.release();
        assert_eq!(observed.unwrap().unwrap(), OperationState::CancelRequested);
    }
    let finished = settled(&remote, &accepted).await;
    assert_eq!(finished.state, OperationState::Succeeded, "{finished:?}");
    let Some(ActionResult::Configuration(receipt)) = &finished.result else {
        panic!("Expected partial configuration receipt");
    };
    assert_eq!(receipt.requested, requested);
    assert!(
        receipt
            .fields
            .iter()
            .any(|field| field.field == "parity" && field.status == FieldStatus::Rejected)
    );
    assert_eq!(json!(receipt.readback), json!(initial.configuration));
    assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
    assert!(receipt.revision > initial.configuration_revision);

    manage(&owner_operator, LanAccessParams::Disable {}).await;
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();
    assert_eq!(enable(&owner_operator, &address).await, address);
    let reconnected = remote.reconnect().await.unwrap();
    assert_eq!(operation(&reconnected, &accepted).await, finished);
    assert_eq!(submit(&reconnected, call).await, finished);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    for client in [&local, &reconnected] {
        let pending = session_snapshot(client, &session).await;
        assert_eq!(pending.configuration_revision, receipt.revision);
        assert_eq!(pending.configuration, initial.configuration);
        assert_eq!(pending.tx_gate, TxGate::ConfigurationPending);
        let blocked = submit(client, tx_call(client, session.clone())).await;
        assert_eq!(
            support::receipt(&settled(client, &blocked).await).outcome,
            TxOutcome::Rejected
        );
    }
    assert!(probe.writes.lock().unwrap().is_empty());

    // 本地端按最新版本确认读回值。远端只能在确认后发起一次新的写入。
    let pending = session_snapshot(&local, &session).await;
    probe.partial_configuration.store(false, Ordering::SeqCst);
    let mut confirm = action_call(
        &local,
        "session.configure",
        session.clone(),
        json!({"requested":pending.configuration}),
    );
    confirm.expected_revision = Some(pending.revision);
    let accepted = submit(&local, confirm).await;
    assert_eq!(
        settled(&local, &accepted).await.state,
        OperationState::Succeeded
    );
    assert_eq!(calls.load(Ordering::SeqCst), 2);
    // 同一会话的操作授权不允许远端代取消本地操作者的请求。
    let mut foreign = action_call(
        &reconnected,
        "operation.cancel",
        operation_target(&accepted),
        json!({"reason":"user"}),
    );
    foreign.execution_mode = None;
    let denied = reconnected
        .request(RpcRequest::OperationCancel(foreign))
        .await
        .unwrap();
    assert!(matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
    for client in [&local, &reconnected] {
        let confirmed = session_snapshot(client, &session).await;
        assert_eq!(confirmed.tx_gate, TxGate::Ready);
        assert!(confirmed.configuration_revision > pending.revision);
        assert_eq!(confirmed.configuration, initial.configuration);
    }
    assert!(probe.writes.lock().unwrap().is_empty());
    let sent = submit(&reconnected, tx_call(&reconnected, session)).await;
    assert_eq!(
        support::receipt(&settled(&reconnected, &sent).await).outcome,
        TxOutcome::Accepted
    );
    assert_eq!(probe.opens.load(Ordering::SeqCst), 1);
    drop(reconnected);
    drop(remote);
    drop(local);
    drop(owner_operator);
    stop(caller_task).await;
    stop(owner_task).await;
    let writes = probe.writes.lock().unwrap();
    assert_eq!(writes.len(), 1);
    assert_eq!(writes[0].1, [1, 2, 3, 4, 5]);
}

#[tokio::test]
async fn mcp_route_recovers_partial_and_unknown_tx_receipts_without_writing_again() {
    for (unknown, outcome) in [(false, TxOutcome::Partial), (true, TxOutcome::Unknown)] {
        let owner_profile = Profile::isolated("lan-tx-owner-");
        let caller_profile = Profile::isolated("lan-tx-caller-");
        let owner_server = HostServer::bind(owner_profile.path()).await.unwrap();
        let probe = Arc::new(Probe::default());
        let owner = scripted_host(&owner_server, probe.clone()).await;
        let session = open_virtual_echo(&owner, owner_server.identity().host_id.clone()).await;
        let owner_task = serve(owner_server, owner);
        let owner_operator = operator(owner_profile.path()).await;
        let (remote, caller_task, address) = paired_mcp(
            &owner_operator,
            caller_profile.path(),
            &session,
            LanShareAccess::Operate,
        )
        .await;

        probe.steps.lock().unwrap().push_back(WriteStep {
            accepted: 2,
            unknown,
            gate: None,
            advance_ms: 0,
        });
        let call = tx_call(&remote, session);
        let accepted = submit(&remote, call.clone()).await;
        let finished = settled(&remote, &accepted).await;
        let receipt = support::receipt(&finished);
        assert_eq!(receipt.outcome, outcome);
        assert_eq!(
            receipt.accepted_ranges,
            [ByteRange {
                start: 0.into(),
                end: 2.into()
            }]
        );
        if unknown {
            assert_eq!(finished.state, OperationState::Unknown);
            assert_eq!(
                receipt.unknown_ranges,
                [ByteRange {
                    start: 2.into(),
                    end: 5.into()
                }]
            );
        } else {
            assert!(receipt.unknown_ranges.is_empty());
        }
        manage(&owner_operator, LanAccessParams::Disable {}).await;
        timeout(Duration::from_secs(5), remote.wait_for_disconnect())
            .await
            .unwrap();
        assert_eq!(enable(&owner_operator, &address).await, address);
        let reconnected = remote.reconnect().await.unwrap();
        assert_eq!(operation(&reconnected, &accepted).await, finished);
        // MCP retains the original request context across transport reattachment.
        assert_eq!(submit(&reconnected, call).await, finished);
        drop(reconnected);
        drop(remote);
        drop(owner_operator);
        stop(caller_task).await;
        stop(owner_task).await;
        let writes = probe.writes.lock().unwrap();
        assert_eq!(writes.len(), 1);
        assert_eq!(writes[0].1, [1, 2, 3, 4, 5]);
    }
}

const CRASH_OWNER_PROFILE: &str = "SWB_TEST_LAN_CRASH_OWNER_PROFILE";

#[tokio::test]
#[ignore = "Started only by the isolated LAN owner crash test"]
async fn lan_crash_owner_fixture() {
    let profile = PathBuf::from(std::env::var_os(CRASH_OWNER_PROFILE).unwrap());
    let mut server = HostServer::prepare(&profile).await.unwrap();
    let probe = Arc::new(Probe::default());
    let gate = Arc::new(Gate::default());
    probe.steps.lock().unwrap().push_back(WriteStep {
        accepted: 0,
        unknown: true,
        gate: Some(gate.clone()),
        advance_ms: 0,
    });
    let host = scripted_host(&server, probe).await;
    let session = open_virtual_echo(&host, server.identity().host_id.clone()).await;
    server.publish_discovery().await.unwrap();
    let ready = profile.join("lan-crash-session.json");
    let pending = ready.with_extension("tmp");
    std::fs::write(&pending, serde_json::to_vec(&session).unwrap()).unwrap();
    std::fs::rename(pending, ready).unwrap();
    let marker = profile.join("lan-crash-write-dispatched");
    let marker_task = tokio::spawn(async move {
        while !gate.entered.load(std::sync::atomic::Ordering::SeqCst) {
            sleep(Duration::from_millis(10)).await;
        }
        std::fs::write(marker, b"dispatched without a final receipt").unwrap();
    });
    server
        .serve_until(Arc::new(host), std::future::pending())
        .await
        .unwrap();
    marker_task.await.unwrap();
}

async fn wait_for_file(path: &Path) {
    timeout(Duration::from_secs(10), async {
        while !path.is_file() {
            sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Expected isolated owner process evidence");
}

#[tokio::test]
async fn mcp_route_reads_unknown_after_owner_process_exit() {
    let owner_profile = Profile::isolated("lan-crash-owner-");
    let caller_profile = Profile::isolated("lan-crash-caller-");
    let mut owner_process = Command::new(std::env::current_exe().unwrap())
        .args([
            "--ignored",
            "--exact",
            "lan_receipts::lan_crash_owner_fixture",
        ])
        .env(CRASH_OWNER_PROFILE, owner_profile.path())
        .kill_on_drop(true)
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let ready = owner_profile.path().join("lan-crash-session.json");
    wait_for_file(&ready).await;
    let session = serde_json::from_slice(&std::fs::read(ready).unwrap()).unwrap();
    let owner_operator = operator(owner_profile.path()).await;
    let (remote, caller_task, address) = paired_mcp(
        &owner_operator,
        caller_profile.path(),
        &session,
        LanShareAccess::Operate,
    )
    .await;
    let call = tx_call(&remote, session);
    let accepted = submit(&remote, call.clone()).await;
    wait_for_file(&owner_profile.path().join("lan-crash-write-dispatched")).await;
    let running = operation(&remote, &accepted).await;
    assert_eq!(running.state, OperationState::Running);
    let dispatched = support::receipt(&running);
    assert_eq!(dispatched.outcome, TxOutcome::Unknown);
    assert!(dispatched.accepted_ranges.is_empty());
    assert_eq!(
        dispatched.unknown_ranges,
        [ByteRange {
            start: 0.into(),
            end: 5.into()
        }]
    );

    owner_process.kill().await.unwrap();
    timeout(Duration::from_secs(5), remote.wait_for_disconnect())
        .await
        .unwrap();
    drop(owner_operator);

    let owner_server = HostServer::bind(owner_profile.path()).await.unwrap();
    assert_eq!(owner_server.identity().host_id, running.execution_host_id);
    assert_eq!(
        owner_server.identity().instance_epoch,
        call.instance_epoch.checked_next().unwrap()
    );
    let restarted_probe = Arc::new(Probe::default());
    let owner = scripted_host(&owner_server, restarted_probe.clone()).await;
    let owner_task = serve(owner_server, owner);
    let owner_operator = operator(owner_profile.path()).await;
    assert_eq!(enable(&owner_operator, &address).await, address);
    let reconnected = remote.reconnect().await.unwrap();
    let recovered = operation(&reconnected, &accepted).await;
    assert_eq!(recovered.operation_id, running.operation_id);
    assert_eq!(recovered.actor_id, running.actor_id);
    assert_eq!(recovered.request_id, running.request_id);
    assert_eq!(recovered.state, OperationState::Unknown);
    assert_eq!(support::receipt(&recovered), dispatched);
    assert_eq!(recovered.child_high_watermark, 0.into());
    let retry = reconnected.request(RpcRequest::Invoke(call)).await.unwrap();
    assert!(matches!(retry, RpcReply::Failure { error, .. } if error.code == "EPOCH_MISMATCH"));
    assert_eq!(operation(&reconnected, &accepted).await, recovered);

    drop(reconnected);
    drop(remote);
    drop(owner_operator);
    stop(caller_task).await;
    stop(owner_task).await;
    assert_eq!(
        restarted_probe
            .opens
            .load(std::sync::atomic::Ordering::SeqCst),
        0
    );
    assert!(restarted_probe.writes.lock().unwrap().is_empty());
}
