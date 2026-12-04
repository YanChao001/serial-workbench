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
    sync::Arc,
    time::Duration,
};
use tokio::{
    process::Command,
    sync::oneshot,
    task::JoinHandle,
    time::{sleep, timeout},
};

type ServerTask = (oneshot::Sender<()>, JoinHandle<HostResult<()>>);

fn serve(mut server: HostServer, host: Host) -> ServerTask {
    let (stop, stopped) = oneshot::channel();
    let task = tokio::spawn(async move {
        server
            .serve_until(Arc::new(host), async {
                let _ = stopped.await;
            })
            .await
    });
    (stop, task)
}

async fn stop((signal, task): ServerTask) {
    signal.send(()).unwrap();
    timeout(Duration::from_secs(5), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
}

async fn operator(profile: &Path) -> HostClient {
    let mut options = ConnectOptions::new(
        profile.to_owned(),
        id("lan-receipt-operator"),
        ClientKind::Cli,
    );
    options.user_control_credential = Some(read_user_control_credential(profile).unwrap());
    HostClient::connect(options).await.unwrap()
}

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

async fn operation(client: &HostClient, accepted: &Operation) -> Operation {
    let target = Target {
        host_id: accepted.execution_host_id.clone(),
        kind: ResourceKind::try_from("operation").unwrap(),
        id: accepted.operation_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let query = query(
        client,
        "operation.get",
        target,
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

async fn manage(client: &HostClient, params: LanAccessParams) -> LanAccessResult {
    let RpcResult::LanAccess(status) =
        success(client.request(RpcRequest::LanAccess(params)).await.unwrap())
    else {
        panic!("Expected LAN status");
    };
    status
}

async fn enable(client: &HostClient, address: &str) -> String {
    let listener = manage(
        client,
        LanAccessParams::Enable {
            address: address.into(),
        },
    )
    .await;
    let LanListenerState::Listening { address } = listener.listener else {
        panic!("Expected the owner Host to listen");
    };
    address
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

async fn open_session(host: &Host, host_id: Id) -> Target {
    let device = Target {
        host_id,
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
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
    Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..device
    }
}

async fn paired_mcp(
    owner_operator: &HostClient,
    caller_profile: &Path,
    session: &Target,
) -> (HostClient, ServerTask, String) {
    let mut caller_server = HostServer::bind(caller_profile).await.unwrap();
    let caller_peer = caller_server.lan_endpoint().unwrap().peer();
    let caller_auth = caller_server.auth();
    let caller = Host::new(caller_server.store(), caller_auth.clone())
        .await
        .unwrap();
    let caller_task = serve(caller_server, caller);
    let caller_operator = operator(caller_profile).await;
    let owner_peer = manage(owner_operator, LanAccessParams::Status {})
        .await
        .local_peer;
    let address = enable(owner_operator, "127.0.0.1:0").await;
    manage(
        owner_operator,
        LanAccessParams::SetShares {
            peer: caller_peer.clone(),
            shares: vec![LanShare {
                target: session.clone(),
                access: LanShareAccess::Operate,
                capture_revision: None,
                recording: false,
            }],
        },
    )
    .await;
    manage(
        &caller_operator,
        LanAccessParams::SetShares {
            peer: owner_peer.clone(),
            shares: vec![],
        },
    )
    .await;

    let mut options = ConnectOptions::new(
        caller_profile.to_owned(),
        id("lan-receipt-mcp"),
        ClientKind::Mcp,
    );
    let local = HostClient::connect(options.clone()).await.unwrap();
    let caller_user = caller_auth
        .authenticate_user_control(
            &caller_operator.attachment().client_id,
            &read_user_control_credential(caller_profile).unwrap(),
        )
        .unwrap();
    caller_auth
        .authorize(
            &caller_user,
            AuthorizeParams {
                client_id: local.attachment().client_id.clone(),
                permissions: vec![LAN_CONNECT_PERMISSION.into()],
                targets: vec![Target {
                    host_id: caller_peer.host_id.clone(),
                    kind: ResourceKind::try_from("host").unwrap(),
                    id: caller_peer.host_id,
                    session_id: None,
                    session_epoch: None,
                }],
                expires_at: None,
            },
        )
        .unwrap();
    options.lan_route = Some(LanRoute {
        host_id: owner_peer.host_id,
        address: address.clone(),
    });
    (
        HostClient::connect(options).await.unwrap(),
        caller_task,
        address,
    )
}

fn tx_call(client: &HostClient, session: Target) -> Call {
    let request = query(
        client,
        "session.tx",
        session,
        json!({
            "bytesBase64": "AQIDBAU=", "writeWaitMs": "1000",
        }),
    );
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

#[tokio::test]
async fn mcp_route_recovers_partial_and_unknown_tx_receipts_without_writing_again() {
    for (unknown, outcome) in [(false, TxOutcome::Partial), (true, TxOutcome::Unknown)] {
        let owner_profile = Profile::isolated("lan-tx-owner-");
        let caller_profile = Profile::isolated("lan-tx-caller-");
        let owner_server = HostServer::bind(owner_profile.path()).await.unwrap();
        let probe = Arc::new(Probe::default());
        let owner = scripted_host(&owner_server, probe.clone()).await;
        let session = open_session(&owner, owner_server.identity().host_id.clone()).await;
        let owner_task = serve(owner_server, owner);
        let owner_operator = operator(owner_profile.path()).await;
        let (remote, caller_task, address) =
            paired_mcp(&owner_operator, caller_profile.path(), &session).await;

        probe.steps.lock().unwrap().push_back(WriteStep {
            accepted: 2,
            unknown,
            gate: None,
            advance_ms: 0,
        });
        let call = tx_call(&remote, session);
        let accepted = submit(&remote, call.clone()).await;
        let finished = timeout(Duration::from_secs(5), async {
            loop {
                let receipt = operation(&remote, &accepted).await;
                if receipt.state.is_terminal() {
                    break receipt;
                }
                sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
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
    let session = open_session(&host, server.identity().host_id.clone()).await;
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
    let (remote, caller_task, address) =
        paired_mcp(&owner_operator, caller_profile.path(), &session).await;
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
