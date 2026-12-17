use super::*;
use crate::{
    ipc::HostServer,
    node_packages::NodePackageInstaller,
    node_runtime::{NodeRuntimeLimits, verify_node_runtime},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use sha2::{Digest as _, Sha256};
use std::{path::Path, sync::atomic::AtomicBool, time::Duration};

#[tokio::test]
#[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_signed_user_script_is_bound_to_operator_source_and_session() {
    check_script_session(ScriptPeer::Echo).await;
}

#[tokio::test]
#[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_signed_user_script_uses_bundled_tcp_session() {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    check_script_session(ScriptPeer::Tcp(listener)).await;
}

#[cfg(unix)]
#[path = "../../tests/support/pty_exchange.rs"]
mod pty_exchange;

#[cfg(unix)]
#[tokio::test]
#[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_signed_user_script_uses_private_pty_session() {
    check_script_session(ScriptPeer::Pty(pty_exchange::PtyExchange::open())).await;
}

#[path = "trusted_script_tests/example_peer.rs"]
mod example_peer;
#[path = "trusted_script_tests/exchange_capture.rs"]
mod exchange_capture;

#[tokio::test]
#[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_example_projects_exchange_and_replay_bundled_tcp() {
    for mode in ["arduino", "at", "modbus"] {
        check_script_session(ScriptPeer::Example(mode)).await;
    }
}

#[path = "trusted_script_tests/pipe_exchange.rs"]
mod pipe_exchange;

#[tokio::test]
#[ignore = "Needs a verified native Node distribution in SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_signed_user_script_records_local_pipe_exchange() {
    check_script_session(ScriptPeer::Pipe).await;
}

enum ScriptPeer {
    Pipe,
    Echo,
    Tcp(tokio::net::TcpListener),
    Example(&'static str),
    #[cfg(unix)]
    Pty(pty_exchange::PtyExchange),
}

async fn check_script_session(mut transport: ScriptPeer) {
    let root = std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").unwrap();
    let runtime = verify_node_runtime(
        Path::new(&root),
        &NodeRuntimeLimits::default(),
        &AtomicBool::new(false),
    )
    .unwrap();
    let example = match &transport {
        ScriptPeer::Example(mode) => {
            Some(example_peer::ExamplePeer::start(runtime.executable(), mode).await)
        }
        _ => None,
    };
    let mut pipe = if matches!(transport, ScriptPeer::Pipe) {
        Some(pipe_exchange::PipeExchange::new(runtime.executable()).await)
    } else {
        None
    };
    let profile = crate::test_support::Profile::isolated("host-trusted-script-");
    let server = HostServer::bind(profile.path()).await.unwrap();
    let credential = serial_workbench_client::read_user_control_credential(profile.path()).unwrap();
    let auth = server.auth();
    let local_client = Id::try_from("script-operator").unwrap();
    let operator = auth
        .authenticate_user_control(&local_client, &credential)
        .unwrap();
    let participant = Id::try_from("script-participant").unwrap();
    let registration = auth.authenticate(&participant, None).unwrap();
    let actor = registration.actor;
    let store = server.store();
    let identity = store.identity().unwrap();
    let host = Host::initialize(
        store.clone(),
        auth.clone(),
        Arc::new(crate::clock::SystemClock::new().unwrap()),
        match &transport {
            ScriptPeer::Pipe => DeviceSource::Opener(pipe.as_ref().unwrap().opener.clone()),
            ScriptPeer::Tcp(_) | ScriptPeer::Example(_) => DeviceSource::VirtualOnly,
            ScriptPeer::Echo => {
                DeviceSource::Opener(crate::device::DeviceService::virtual_opener())
            }
            #[cfg(unix)]
            ScriptPeer::Pty(pty) => DeviceSource::Opener(pty.opener.clone()),
        },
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

    let installed = NodePackageInstaller::new(store.clone(), profile.path())
        .unwrap()
        .snapshot()
        .unwrap();
    assert!(installed.packages.iter().any(|package| {
        package.enabled && package.manifest.id.as_str() == "swb.builtin.automation"
    }));
    let catalog = &host.inner.registry.runtime;
    let mut changes = catalog.subscribe();
    tokio::time::timeout(Duration::from_secs(20), async {
        loop {
            // 等待同一 Host 的首包注册完毕，避免目录重建打断权限用例。
            let ready = installed
                .packages
                .iter()
                .filter(|package| package.enabled)
                .all(|package| {
                    let status = catalog.status(&package.manifest.id).unwrap();
                    assert_ne!(status.phase, NodePackageRuntimePhase::Failed, "{status:?}");
                    status.phase == NodePackageRuntimePhase::Active
                });
            if ready {
                break;
            }
            changes.changed().await.unwrap();
        }
    })
    .await
    .unwrap();

    let mut params = json!({"configuration": SerialConfiguration::default()});
    let device_id = match &transport {
        ScriptPeer::Pipe => Id::try_from("test:local-pipe").unwrap(),
        ScriptPeer::Echo => Id::try_from("virtual:echo").unwrap(),
        #[cfg(unix)]
        ScriptPeer::Pty(pty) => pty.device_id.clone(),
        tcp @ (ScriptPeer::Tcp(_) | ScriptPeer::Example(_)) => {
            let port = if let ScriptPeer::Tcp(listener) = tcp {
                listener.local_addr().unwrap().port()
            } else {
                example.as_ref().unwrap().port
            };
            params["transportParams"] = json!({"host": "127.0.0.1", "port":port});
            host.inner
                .device_runtime
                .as_ref()
                .unwrap()
                .refresh()
                .await
                .unwrap()
                .devices
                .into_iter()
                .find(|device| {
                    device.system_name == "swb.builtin.tcp.transport"
                        && device.driver.as_deref() == Some("swb.builtin.tcp")
                })
                .expect("Expected the bundled TCP provider")
                .device_id
        }
    };
    let device = Target {
        host_id: identity.host_id.clone(),
        kind: ResourceKind::try_from("device").unwrap(),
        id: device_id,
        session_id: None,
        session_epoch: None,
    };
    let call = |caller: &AuthenticatedActor,
                target: &Target,
                action: &str,
                params: serde_json::Value| Call {
        protocol_version: ProtocolVersion::V1_0,
        host_id: identity.host_id.clone(),
        instance_epoch: identity.instance_epoch,
        actor_id: caller.id().clone(),
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        request_context: store.issue_context(caller).unwrap().token,
        action_id: Id::try_from(action).unwrap(),
        target: target.clone(),
        params: serde_json::from_value(params).unwrap(),
        reveal_target: RevealTarget {
            page_id: Id::try_from("workbench").unwrap(),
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
    let settle = |operation: Operation| {
        let store = store.clone();
        let observer = actor.clone();
        async move {
            tokio::time::timeout(Duration::from_secs(10), async {
                loop {
                    let current = store.get(&observer, &operation.operation_id).unwrap();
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
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: participant.clone(),
            permissions: vec!["device.modify".into()],
            targets: vec![device.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let opened = host
        .invoke(&actor, call(&actor, &device, "device.open", params))
        .await
        .unwrap();
    let opened = settle(opened).await;
    let Some(ActionResult::Opened(opened)) = opened.result else {
        panic!("Expected an open session, got {opened:?}");
    };
    let session = Target {
        host_id: identity.host_id.clone(),
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
    };
    let snapshot = host
        .inner
        .devices
        .session(&session)
        .unwrap()
        .snapshot()
        .unwrap();
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: participant.clone(),
            permissions: ["metadata.read", "content.read", "device.modify"]
                .into_iter()
                .map(Into::into)
                .collect(),
            targets: vec![session.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let actor = auth
        .authenticate(&participant, registration.issued_credential.as_ref())
        .unwrap()
        .actor;
    if let Some(peer) = example {
        let file_operator = auth
            .authenticate_user_control(&participant, &credential)
            .unwrap();
        let recording =
            exchange_capture::start(&host, &file_operator, &actor, &session, &call).await;
        let send = call(
            &actor,
            &session,
            "session.tx",
            json!({
                "bytesBase64":STANDARD.encode(&peer.request),"writeWaitMs":"1000",
            }),
        );
        let sent = settle(host.invoke(&actor, send).await.unwrap()).await;
        let Some(ActionResult::Tx(receipt)) = sent.result else {
            panic!("Expected example TX receipt: {sent:?}");
        };
        assert_eq!(sent.state, OperationState::Succeeded);
        assert_eq!(receipt.outcome, TxOutcome::Accepted);
        assert_eq!(receipt.session_id, session.id);
        assert_eq!(Some(receipt.session_epoch), session.session_epoch);
        tokio::time::timeout(Duration::from_secs(5), async {
            while host.inner.devices.metrics(&session).unwrap().rx_bytes.get()
                < peer.response.len() as u64
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("incomplete response from example peer");
        recording
            .verify(&host, &actor, &call, &peer.request, &peer.response)
            .await;
        let close = call(&actor, &session, "session.close", json!({}));
        assert_eq!(
            settle(host.invoke(&actor, close).await.unwrap())
                .await
                .state,
            OperationState::Succeeded
        );
        peer.stop().await;
        host.shutdown().await.unwrap();
        return;
    }
    let confirmed = |params| ConfirmedScriptInvocation {
        client_id: participant.clone(),
        call: Box::new(call(&actor, &session, TRUSTED_SCRIPT_ACTION, params)),
    };
    let input = |source: &str| {
        let digest =
            Sha256::digest([b"serial-workbench-script-v1\0ts\0", source.as_bytes()].concat());
        json!({
            "language": "ts",
            "source": source,
            "sourceSha256": format!("{digest:x}"),
            "sessionRevision": snapshot.revision,
            "configurationRevision": snapshot.configuration_revision,
        })
    };
    const SOURCE: &str = r#"
        import type { TrustedScriptApi } from "@serial-workbench/plugin-sdk/node";
        export default async function run({serial, delay, log}: TrustedScriptApi) {
          const receipt = await serial.send(new Uint8Array([0, 255]));
          for (let attempt = 0; attempt < 25; attempt++) {
            const page = await serial.read("1");
            const rx = page.events.find(event => event.kind === "rx");
            if (rx) {
              log("echo");
              const events: string[] = [];
              await serial.followSession("1", {
                onConnect(event) { log("open:" + event.sessionEpoch); },
                onReceive(event, {stop}) {
                  events.push("rx:" + event.payload.bytesBase64);
                  if (events.length === 2) stop();
                },
                onSend(event, {stop}) {
                  events.push("tx:" + event.payload.outcome);
                  if (events.length === 2) stop();
                },
                onError(error) { throw new Error(error.kind); },
              });
              return { tx: receipt, rx: rx.payload.bytesBase64, events: events.sort() };
            }
            await delay(10);
          }
          throw new Error("Expected script RX");
        }
    "#;
    assert_eq!(
        host.invoke(
            &actor,
            call(&actor, &session, TRUSTED_SCRIPT_ACTION, input(SOURCE))
        )
        .await
        .unwrap_err()
        .code,
        "PERMISSION_DENIED"
    );
    let mut changed = input(SOURCE);
    changed["source"] = json!("export default () => null;");
    assert_eq!(
        host.invoke_confirmed_script(&operator, confirmed(changed))
            .await
            .unwrap_err()
            .code,
        "SCRIPT_SOURCE_CHANGED"
    );
    let mut stale = input(SOURCE);
    stale["configurationRevision"] = json!("999");
    assert_eq!(
        host.invoke_confirmed_script(&operator, confirmed(stale))
            .await
            .unwrap_err()
            .code,
        "REVISION_CONFLICT"
    );

    let recording = if pipe.is_some() {
        // File registration and recording belong to the same desktop client, using its two roles.
        let file_operator = auth
            .authenticate_user_control(&participant, &credential)
            .unwrap();
        Some(exchange_capture::start(&host, &file_operator, &actor, &session, &call).await)
    } else {
        None
    };
    let request = confirmed(input(SOURCE));
    let operation = host
        .invoke_confirmed_script(&operator, request.clone())
        .await
        .unwrap();
    let external = !matches!(transport, ScriptPeer::Echo);
    let mut peer = match &mut transport {
        ScriptPeer::Echo | ScriptPeer::Pipe => None,
        ScriptPeer::Example(_) => unreachable!(),
        #[cfg(unix)]
        ScriptPeer::Pty(pty) => {
            tokio::time::timeout(Duration::from_secs(10), pty.respond(&[0, 255], &[0x81]))
                .await
                .unwrap();
            None
        }
        ScriptPeer::Tcp(listener) => {
            use tokio::io::{AsyncReadExt, AsyncWriteExt};
            Some(
                tokio::time::timeout(Duration::from_secs(10), async {
                    let (mut peer, _) = listener.accept().await.unwrap();
                    let mut bytes = [0; 2];
                    peer.read_exact(&mut bytes).await.unwrap();
                    assert_eq!(bytes, [0, 255]);
                    // 单字节响应不依赖 TCP 分段，且能与发出的字节区分。
                    peer.write_all(&[0x81]).await.unwrap();
                    peer
                })
                .await
                .unwrap(),
            )
        }
    };
    let completed = settle(operation).await;
    let (_, persisted) = store.retained_operation(&completed.operation_id).unwrap();
    let persisted = persisted.unwrap();
    assert!(!persisted.contains_key("source"));
    assert!(persisted.contains_key("sourceSha256"));
    let replay = host
        .invoke_confirmed_script(&operator, request)
        .await
        .unwrap();
    assert_eq!(replay.operation_id, completed.operation_id);
    assert_eq!(completed.state, OperationState::Succeeded, "{completed:?}");
    let worker = completed.worker_observation.as_ref().unwrap();
    assert_eq!(worker.peak_workers.get(), 1);
    assert_eq!(worker.live_workers.get(), 0);
    let Some(ActionResult::Reference(output)) = completed.result else {
        panic!("Expected the signed script result");
    };
    let file = host
        .inner
        .files
        .read(
            FileReadParams {
                file_ref: output.result_ref.clone(),
                offset: 0.into(),
                max_bytes: 8192.into(),
            },
            &actor,
        )
        .unwrap();
    assert!(file.at_end);
    let output_ref = output.result_ref;
    let output: serde_json::Value =
        serde_json::from_slice(&STANDARD.decode(file.bytes_base64.as_str()).unwrap()).unwrap();
    assert_eq!(output["kind"], "completed");
    assert_eq!(
        output["logs"],
        json!([
            "echo",
            format!("open:{}", session.session_epoch.unwrap().get())
        ])
    );
    let rx = if external { "gQ==" } else { "AP8=" };
    assert_eq!(
        output["value"]["events"],
        json!([format!("rx:{rx}"), "tx:accepted"])
    );
    assert_eq!(output["value"]["rx"], rx);
    assert_eq!(output["value"]["tx"]["bytesBase64"], "AP8=");
    assert_eq!(output["value"]["tx"]["outcome"], "accepted");
    if let Some(recording) = recording {
        recording
            .verify(&host, &actor, &call, &[0, 255], &[0x81])
            .await;
    }
    if external && peer.is_none() {
        let close = host
            .invoke(&actor, call(&actor, &session, "session.close", json!({})))
            .await
            .unwrap();
        assert_eq!(settle(close).await.state, OperationState::Succeeded);
        if let Some(exchange) = &mut pipe {
            let status = tokio::time::timeout(Duration::from_secs(8), exchange.child.wait())
                .await
                .expect("pipe peer did not close")
                .unwrap();
            assert!(status.success(), "pipe peer: {status}");
        }
        host.shutdown().await.unwrap();
        return;
    }
    let debugger_client = Id::try_from("script-debug-readback").unwrap();
    let debugger_reader = auth.authenticate(&debugger_client, None).unwrap().actor;
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: debugger_client.clone(),
            permissions: vec!["content.read".into()],
            targets: vec![session.clone()],
            expires_at: None,
        },
    )
    .unwrap();

    let debug_source = [
        "export default async ({ serial }: { serial: { send(value: Uint8Array): Promise<unknown> } }) => {",
        "  const count: number = 14;",
        "  const next = count + 2;",
        "  await serial.send(new Uint8Array([next]));",
        "};",
    ].join("\n");
    let mut debug_input = input(&debug_source);
    debug_input["debugBreakpoints"] = json!([3]);
    let debugging = host
        .invoke_confirmed_script(&operator, confirmed(debug_input))
        .await
        .unwrap();
    let debug_request = |operation_id: &Id, intent| ScriptDebugRequest {
        request_id: RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap(),
        client_id: participant.clone(),
        actor_id: actor.id().clone(),
        operation_id: operation_id.clone(),
        intent,
    };
    let wait_for_pause = |operation_id: Id, previous: U64| {
        let (host, operator, debug_request) = (&host, &operator, &debug_request);
        let (store, actor) = (&store, &actor);
        async move {
            tokio::time::timeout(Duration::from_secs(10), async {
                loop {
                    let current = store.get(actor, &operation_id).unwrap();
                    assert!(
                        !current.state.is_terminal(),
                        "Debugger exited before pause: {:?}",
                        current.error
                    );
                    let reply = host
                        .control_script_debugger(
                            operator,
                            debug_request(&operation_id, ScriptDebugIntent::Inspect),
                        )
                        .await;
                    match reply {
                        Ok((
                            ScriptDebugResponse {
                                script_debug:
                                    ScriptDebugResult::Snapshot {
                                        snapshot:
                                            snapshot @ ScriptDebugSnapshot::Paused { revision, .. },
                                    },
                            },
                            Some(guard),
                        )) if revision > previous => return (snapshot, guard),
                        Err(error) if error.code != "SCRIPT_DEBUG_UNAVAILABLE" => {
                            panic!("{error:?}")
                        }
                        _ => tokio::time::sleep(Duration::from_millis(10)).await,
                    }
                }
            })
            .await
            .unwrap()
        }
    };
    let (first, _) = wait_for_pause(debugging.operation_id.clone(), 0.into()).await;
    let ScriptDebugSnapshot::Paused {
        revision,
        frames,
        variables,
        ..
    } = first
    else {
        unreachable!()
    };
    assert_eq!(frames[0].line, 3);
    assert!(
        variables
            .iter()
            .any(|variable| variable.name == "count" && variable.preview == "14")
    );
    assert_eq!(
        host.control_script_debugger(
            &actor,
            debug_request(&debugging.operation_id, ScriptDebugIntent::Inspect)
        )
        .await
        .err()
        .unwrap()
        .code,
        "PERMISSION_DENIED"
    );
    let other = ScriptDebugRequest {
        client_id: debugger_client.clone(),
        actor_id: debugger_reader.id().clone(),
        ..debug_request(&debugging.operation_id, ScriptDebugIntent::Inspect)
    };
    assert_eq!(
        host.control_script_debugger(&operator, other)
            .await
            .err()
            .unwrap()
            .code,
        "PERMISSION_DENIED"
    );
    if let Some(socket) = &mut peer {
        use tokio::io::AsyncWriteExt;
        // 从暂停后的游标开始，不能用脚本先前收到的 0x81 证明采集仍在推进。
        let read = |start_event_seq: U64| {
            host.inner.streams.read_prepared(
                &debugger_reader,
                StreamReadParams {
                    session_id: session.id.clone(),
                    session_epoch: session.session_epoch.unwrap(),
                    start_event_seq,
                    max_events: 32.into(),
                    max_bytes: 8192.into(),
                },
            )
        };
        let before = read(1.into()).await.unwrap().into_parts().0;
        assert!(before.events.iter().any(|event|
            matches!(&event.payload, RawPayload::Rx(rx) if rx.bytes_base64.as_str() == "gQ==")));
        let mut cursor = before.next_event_seq;
        socket.write_all(&[0xa5]).await.unwrap();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let page = read(cursor).await.unwrap().into_parts().0;
                for event in page.events {
                    if let RawPayload::Rx(rx) = event.payload {
                        assert_eq!(rx.bytes_base64.as_str(), "pQ==");
                        return;
                    }
                }
                cursor = page.next_event_seq;
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("Missing new TCP input while paused");
        let (current, _) = wait_for_pause(debugging.operation_id.clone(), 0.into()).await;
        assert!(
            matches!(current, ScriptDebugSnapshot::Paused {revision: same, frames, ..}
            if same == revision && frames[0].line == 3)
        );
    }
    let step = debug_request(
        &debugging.operation_id,
        ScriptDebugIntent::Command {
            command: ScriptDebugCommand::StepOver { revision },
        },
    );
    assert_eq!(
        host.control_script_debugger(&operator, step)
            .await
            .unwrap()
            .0
            .script_debug,
        ScriptDebugResult::Accepted
    );
    let (second, _) = wait_for_pause(debugging.operation_id.clone(), revision).await;
    let ScriptDebugSnapshot::Paused {
        frames, variables, ..
    } = second
    else {
        unreachable!()
    };
    assert_eq!(frames[0].line, 4);
    assert!(
        variables
            .iter()
            .any(|variable| variable.name == "next" && variable.preview == "16")
    );
    let stale = debug_request(
        &debugging.operation_id,
        ScriptDebugIntent::Command {
            command: ScriptDebugCommand::Continue { revision },
        },
    );
    assert_eq!(
        host.control_script_debugger(&operator, stale)
            .await
            .err()
            .unwrap()
            .code,
        "REVISION_CONFLICT"
    );
    let debug_target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: debugging.operation_id.clone(),
        host_id: session.host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let cancelled = host
        .invoke(
            &actor,
            call(
                &actor,
                &debug_target,
                "operation.cancel",
                json!({"reason":"user"}),
            ),
        )
        .await
        .unwrap();
    assert_eq!(settle(cancelled).await.state, OperationState::Succeeded);
    let debug_receipt = settle(debugging.clone()).await;
    assert_eq!(debug_receipt.state, OperationState::Cancelled);
    assert_eq!(
        debug_receipt.worker_observation.unwrap().live_workers.get(),
        0
    );
    assert_eq!(
        host.control_script_debugger(
            &operator,
            debug_request(&debugging.operation_id, ScriptDebugIntent::Inspect)
        )
        .await
        .err()
        .unwrap()
        .code,
        "SCRIPT_DEBUG_UNAVAILABLE"
    );

    if let Some(peer) = &mut peer {
        let close = host
            .invoke(&actor, call(&actor, &session, "session.close", json!({})))
            .await
            .unwrap();
        assert_eq!(settle(close).await.state, OperationState::Succeeded);
        use tokio::io::AsyncReadExt;
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(5), peer.read(&mut [0]))
                .await
                .unwrap()
                .unwrap(),
            0
        );
        host.shutdown().await.unwrap();
        println!(
            "script_debug_tcp paused_line=3 fresh_rx=a5 same_revision=true cancelled_live_workers=0 extra_tx=0"
        );
        return;
    }

    let wait_for_worker = |operation: Operation| {
        let store = store.clone();
        let actor = actor.clone();
        async move {
            tokio::time::timeout(Duration::from_secs(10), async {
                loop {
                    let current = store.get(&actor, &operation.operation_id).unwrap();
                    assert!(!current.state.is_terminal(), "{current:?}");
                    if current
                        .worker_observation
                        .as_ref()
                        .is_some_and(|worker| worker.live_workers.get() == 1)
                    {
                        return current;
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await
            .unwrap()
        }
    };
    const DELAYED: &str = r#"
        export default async ({ serial, delay }) => {
          await delay(30000);
          await serial.send(new Uint8Array([0xbe]));
        };
    "#;
    let delayed = host
        .invoke_confirmed_script(&operator, confirmed(input(DELAYED)))
        .await
        .unwrap();
    let running = wait_for_worker(delayed).await;
    let target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: running.operation_id.clone(),
        host_id: session.host_id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let cancel = host
        .invoke(
            &actor,
            call(
                &actor,
                &target,
                "operation.cancel",
                json!({"reason":"user"}),
            ),
        )
        .await
        .unwrap();
    assert_eq!(settle(cancel).await.state, OperationState::Succeeded);
    let stopped = settle(running).await;
    assert_eq!(stopped.state, OperationState::Cancelled, "{stopped:?}");
    assert_eq!(stopped.worker_observation.unwrap().live_workers.get(), 0);

    let delayed = host
        .invoke_confirmed_script(&operator, confirmed(input(DELAYED)))
        .await
        .unwrap();
    let running = wait_for_worker(delayed).await;

    let mut debug_input = input(&debug_source);
    debug_input["debugBreakpoints"] = json!([3]);
    let to_revoke = host
        .invoke_confirmed_script(&operator, confirmed(debug_input))
        .await
        .unwrap();
    let (_, queued_snapshot) = wait_for_pause(to_revoke.operation_id.clone(), 0.into()).await;
    let raw_during_pause = host
        .inner
        .streams
        .read_prepared(
            &debugger_reader,
            StreamReadParams {
                session_id: session.session_id.clone().unwrap(),
                session_epoch: session.session_epoch.unwrap(),
                start_event_seq: 1.into(),
                max_events: 32.into(),
                max_bytes: 8192.into(),
            },
        )
        .await
        .unwrap()
        .into_parts()
        .0;
    assert!(raw_during_pause.events.iter().any(|event| {
        matches!(&event.payload, RawPayload::Rx(receipt) if receipt.bytes_base64.as_str() == "AP8=")
    }));
    assert!(
        host.control_script_debugger(
            &operator,
            debug_request(&to_revoke.operation_id, ScriptDebugIntent::Inspect)
        )
        .await
        .is_ok()
    );

    auth.revoke(
        &operator,
        RevokeParams {
            actor_id: actor.id().clone(),
            permissions: vec!["device.modify".into()],
            targets: vec![session.clone()],
        },
    )
    .unwrap();
    let revoked = settle(running).await;
    assert_ne!(revoked.state, OperationState::Succeeded, "{revoked:?}");
    assert_eq!(revoked.worker_observation.unwrap().live_workers.get(), 0);
    assert!(auth.validate_grants(&queued_snapshot.stamp).is_err());
    let debug_revoked = settle(to_revoke).await;
    assert_ne!(
        debug_revoked.state,
        OperationState::Succeeded,
        "{debug_revoked:?}"
    );
    assert_eq!(
        debug_revoked.worker_observation.unwrap().live_workers.get(),
        0
    );
    assert_eq!(
        host.invoke_confirmed_script(&operator, confirmed(input(DELAYED)))
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );

    let readback_client = Id::try_from("script-readback").unwrap();
    let readback = auth.authenticate(&readback_client, None).unwrap().actor;
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: readback_client,
            permissions: vec!["content.read".into()],
            targets: vec![session.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    assert_eq!(
        host.inner
            .files
            .read(
                FileReadParams {
                    file_ref: output_ref,
                    offset: 0.into(),
                    max_bytes: 8192.into(),
                },
                &readback
            )
            .unwrap_err()
            .code,
        "PERMISSION_DENIED"
    );
    let raw = host
        .inner
        .streams
        .read_prepared(
            &readback,
            StreamReadParams {
                session_id: session.session_id.clone().unwrap(),
                session_epoch: session.session_epoch.unwrap(),
                start_event_seq: 1.into(),
                max_events: 32.into(),
                max_bytes: 8192.into(),
            },
        )
        .await
        .unwrap()
        .into_parts()
        .0;
    let writes: Vec<_> = raw
        .events
        .into_iter()
        .filter_map(|event| match event.payload {
            RawPayload::Tx(receipt) => Some(receipt),
            _ => None,
        })
        .collect();
    assert_eq!(writes.len(), 1, "Denied scripts must create no TX");
    assert_eq!(writes[0].bytes_base64.as_str(), "AP8=");
    assert_eq!(
        json!(writes[0].operation_id),
        output["value"]["tx"]["operationId"]
    );
    println!(
        "script_host raw_writes=1 bytes=00ff cancelled_live_workers=0 revoked_live_workers=0 shared_result_denied=true paused_lines=3,4 debug_cancel_live_workers=0 stale_debug_denied=true other_debug_actor_denied=true debug_revoked_live_workers=0 queued_snapshot_denied=true raw_during_pause=true"
    );

    let payload: Vec<u8> = (0..770).map(|index| ((index * 3) % 251) as u8).collect();
    let path = profile.path().join("recorded-sequence-file.bin");
    std::fs::write(&path, &payload).unwrap();
    let source_ref = host
        .inner
        .files
        .register(
            RegisterFileParams {
                path: path.to_str().unwrap().into(),
                purpose: FilePurpose::ReadFile,
            },
            &operator,
        )
        .unwrap();
    let file_target = Target {
        host_id: source_ref.host_id.clone(),
        id: source_ref.id.clone(),
        kind: source_ref.kind.clone(),
        session_id: None,
        session_epoch: None,
    };
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: participant.clone(),
            permissions: vec!["device.modify".into()],
            targets: vec![session.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let cursor = host.inner.streams.current_cursor(&session).unwrap();
    let start = cursor.position.checked_next().unwrap();
    let definition = json!({
        "version": 2,
        "steps": [
            {"kind": "send", "hex": "FE"},
            {"kind": "file", "input": "payload", "offset": "1", "length": "768",
                "chunkBytes": "256", "bytesPerSecond": "1048576", "interChunkMs": "0",
                "writeWaitMs": "2000"},
            {"kind": "send", "hex": "FD"}
        ],
    })
    .to_string();
    let file_call = || {
        call(
            &actor,
            &session,
            "swb.builtin.automation.sequence",
            json!({
                "definition": definition,
                "startEventSeq": start,
                "fileBindings": [{"input": "payload", "sourceRef": source_ref}],
            }),
        )
    };
    let denied = host.invoke(&actor, file_call()).await.unwrap_err();
    assert_eq!(denied.code, "PERMISSION_DENIED");
    auth.authorize(
        &operator,
        AuthorizeParams {
            client_id: participant,
            permissions: vec!["content.read".into()],
            targets: vec![file_target.clone()],
            expires_at: None,
        },
    )
    .unwrap();
    let done = settle(host.invoke(&actor, file_call()).await.unwrap()).await;
    assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
    let Some(ActionResult::Reference(report)) = done.result else {
        panic!("Expected a sequence report");
    };
    let report = host
        .inner
        .files
        .read(
            FileReadParams {
                file_ref: report.result_ref,
                offset: 0.into(),
                max_bytes: 8192.into(),
            },
            &actor,
        )
        .unwrap();
    let value: serde_json::Value =
        serde_json::from_slice(&STANDARD.decode(report.bytes_base64.as_str()).unwrap()).unwrap();
    assert_eq!(value["outcome"], "completed", "{value}");
    assert_eq!(value["completedSteps"], 3);
    let transfer_id = Id::try_from(value["attempts"][1]["operationId"].as_str().unwrap()).unwrap();
    let transfer = store.get(&actor, &transfer_id).unwrap();
    assert_eq!(transfer.action_id.as_str(), "transfer.file");
    assert!(
        matches!(transfer.admission, Admission::Child { parent_operation_id, .. }
        if parent_operation_id == done.operation_id)
    );
    let Some(ActionResult::FileTransfer(receipt)) = transfer.result else {
        panic!("Expected file-transfer result");
    };
    assert_eq!(receipt.accepted, 768.into());
    assert_eq!(receipt.unknown, 0.into());
    let session_id = session.session_id.clone().unwrap();
    let session_epoch = session.session_epoch.unwrap();
    let mut start_event_seq = start;
    let mut writes = Vec::new();
    let mut pages = 0;
    loop {
        let raw = host
            .inner
            .streams
            .read_prepared(
                &readback,
                StreamReadParams {
                    session_id: session_id.clone(),
                    session_epoch,
                    start_event_seq,
                    max_events: 32.into(),
                    max_bytes: 8192.into(),
                },
            )
            .await
            .unwrap()
            .into_parts()
            .0;
        pages += 1;
        writes.extend(
            raw.events
                .into_iter()
                .filter_map(|event| match event.payload {
                    RawPayload::Tx(receipt) => Some(receipt),
                    _ => None,
                }),
        );
        if !raw.has_more {
            break;
        }
        assert!(raw.next_event_seq > start_event_seq);
        start_event_seq = raw.next_event_seq;
    }
    assert_eq!(writes.len(), 5);
    assert_eq!(writes[0].bytes_base64.as_str(), "/g==");
    for (index, write) in writes[1..4].iter().enumerate() {
        assert_eq!(write.operation_id, transfer_id);
        assert_eq!(
            STANDARD.decode(write.bytes_base64.as_str()).unwrap(),
            &payload[(1 + 256 * index)..(1 + 256 * (index + 1))],
        );
    }
    assert_eq!(writes[4].bytes_base64.as_str(), "/Q==");
    println!(
        "sequence_file denied_without_source=true child_receipt=768 raw_pages={pages} raw_order=fe,file256,file256,file256,fd"
    );

    let revoked_start = host
        .inner
        .streams
        .current_cursor(&session)
        .unwrap()
        .position
        .checked_next()
        .unwrap();
    let revoke_definition = json!({
        "version": 2,
        "steps": [
            {"kind": "file", "input": "payload", "offset": "1", "length": "16",
                "chunkBytes": "16", "bytesPerSecond": "1048576", "interChunkMs": "0",
                "writeWaitMs": "2000"},
            {"kind": "send", "hex": "F1"}
        ],
    })
    .to_string();
    let mut receipt_ready = host.inner.node_test_gates.task_operation_read_ready.arm();
    let parent = host
        .invoke(
            &actor,
            call(
                &actor,
                &session,
                "swb.builtin.automation.sequence",
                json!({
                    "definition": revoke_definition,
                    "startEventSeq": revoked_start,
                    "fileBindings": [{"input": "payload", "sourceRef": source_ref}],
                }),
            ),
        )
        .await
        .unwrap();
    receipt_ready.entered().await;
    let file_child = store
        .get_selected(
            &actor,
            &OperationGetParams::ByChild {
                parent_operation_id: parent.operation_id.clone(),
                child_key: PositiveU64::try_from(U64::from(1)).unwrap(),
            },
        )
        .unwrap();
    let file_child = settle(file_child).await;
    assert_eq!(file_child.action_id.as_str(), "transfer.file");
    assert_eq!(file_child.state, OperationState::Succeeded);
    assert_eq!(
        host.read_task_operation_for_test(&parent.operation_id, &transfer_id)
            .await
            .unwrap_err()
            .code,
        "PERMISSION_DENIED",
    );
    auth.revoke(
        &operator,
        RevokeParams {
            actor_id: actor.id().clone(),
            permissions: vec!["content.read".into()],
            targets: vec![file_target],
        },
    )
    .unwrap();
    receipt_ready.release();
    let interrupted = settle(parent).await;
    assert_eq!(
        interrupted.state,
        OperationState::Interrupted,
        "{interrupted:?}"
    );
    assert_eq!(interrupted.error.unwrap().code, "PERMISSION_DENIED");
    assert_eq!(interrupted.child_high_watermark, 1.into());
    println!(
        "sequence_file_revoked_at_delivery=true other_parent_receipt_denied=true settled_file_child=true tail_admissions=0"
    );
}
