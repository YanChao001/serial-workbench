use super::super::test_peer::{fixture, server_fixture};
use super::*;
use crate::{
    device::websocket_tls::windows_identity::tests::temporary_store,
    test_support::node_host_actions::Fixture,
};
use futures_util::FutureExt as _;
use serde_json::{Value, json};
use serial_workbench_client::RawConnection;
use std::{net::Ipv4Addr, panic::AssertUnwindSafe, path::Path};
use tokio::net::TcpListener;
use tokio_rustls::TlsAcceptor;
use tokio_tungstenite::accept_async;

const WAIT: Duration = Duration::from_secs(10);
const ORIGINAL: &str = "p256";
const REPLACEMENT: &str = "p384";

async fn bundled_host() -> Fixture {
    Fixture::bundled_transport(
        [
            "metadata.read",
            "content.read",
            "device.modify",
            "workspace.modify",
            "plugins.manage",
        ]
        .map(str::to_owned)
        .to_vec(),
    )
    .await
}

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT"]
async fn signed_host_wss_identity_survives_rotation_with_public_receipts_and_export() {
    let host = bundled_host().await;
    // 断言失败也先关停独立 Host，收回 Node 和会话资源。
    let result = AssertUnwindSafe(check_rotation(&host)).catch_unwind().await;
    let source_profile = host.finish().await;
    let saved = result.unwrap_or_else(|panic| std::panic::resume_unwind(panic));
    let database = source_profile.path().join("host-v0/state.sqlite3");
    assert_public_only(&std::fs::read(database).unwrap(), &fixture());
    println!(
        "windows_signed_host_mtls_storage rejected_input_absent=true private_markers_absent=true"
    );

    let host = bundled_host().await;
    let result = AssertUnwindSafe(check_rebuild(&host, saved))
        .catch_unwind()
        .await;
    let _destination_profile = host.finish().await;
    result.unwrap_or_else(|panic| std::panic::resume_unwind(panic));
}

struct PublicConnection {
    listener: TcpListener,
    acceptor: TlsAcceptor,
    ca: CertificateDer<'static>,
    params: OpenParams,
    origin_host: Id,
}

async fn check_rotation(host: &Fixture) -> PublicConnection {
    let certificates = fixture();
    let (acceptor, ca, peer_leaf) = server_fixture(certificates["root"].as_str());
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let url = format!("wss://{}/device", listener.local_addr().unwrap());
    let device = signed_websocket_device(host).await;
    let ca_path = host.dir.path().join("peer-ca.cer");
    std::fs::write(&ca_path, ca.as_ref()).unwrap();
    let ca_ref = register(host, &ca_path, "read_file").await;
    let peer_pin = crate::auth::hash(peer_leaf.as_ref());
    let parameters = |key: &str| {
        json!({
            "configuration":SerialConfiguration::default(),
            "transportParams":{
                "role":"client", "url":url, "peerCertificateSha256":[peer_pin],
                "caCertificateRef":ca_ref, "clientCertificateSha256":certificates["identities"][key]["sha256"],
            },
        })
    };

    select_test_store(host, &certificates, ORIGINAL);
    let original = parameters(ORIGINAL);
    assert_malformed_identity_input_is_not_recorded(host, &device, &listener, &original).await;
    let (opened, peer) = tokio::join!(
        open_device(host, &device, original.clone()),
        accept_device(&listener, &acceptor, &certificates["identities"][ORIGINAL]),
    );
    let mut peer = peer;
    let session = opened_session(host, &opened);
    let recording = begin_recording(host, &session).await;
    let raw = host.client.connect_raw().await.unwrap();
    let public_input = saved_open(host, &raw, &opened).await;
    let expected: OpenParams = serde_json::from_value(original.clone()).unwrap();
    assert_eq!(public_input, expected);
    assert_public_only(&serde_json::to_vec(&public_input).unwrap(), &certificates);

    let write = action(
        host,
        &session,
        "session.tx",
        json!({
            "bytesBase64": STANDARD.encode([0, 255]), "writeWaitMs":"1000",
        }),
    )
    .await;
    let Some(ActionResult::Tx(receipt)) = write.result else {
        panic!("Expected true TX receipt: {:?}", write.error);
    };
    assert_eq!(write.state, OperationState::Succeeded);
    assert_eq!(receipt.accepted_ranges, plugin_transport::prefix(2));
    assert!(receipt.unknown_ranges.is_empty());
    assert_eq!(
        timeout(WAIT, peer.next()).await.unwrap().unwrap().unwrap(),
        Message::Binary([0, 255].as_slice().into()),
    );
    peer.send(Message::Text("tls-roundtrip".into()))
        .await
        .unwrap();
    peer.send(Message::Binary(Vec::new().into())).await.unwrap();
    assert_raw_exchange(host, &raw, &session, &write.operation_id).await;
    export_recording(host, recording, &certificates).await;

    select_test_store(host, &certificates, REPLACEMENT);
    let replacement = parameters(REPLACEMENT);
    let conflict = open_device(host, &device, replacement.clone()).await;
    assert_failed(&conflict, "CONFIGURATION_CONFLICT");
    assert_no_connection(&listener).await;
    close_device(host, &session, &mut peer).await;
    drop(peer);

    let removed = open_device(host, &device, original).await;
    assert_failed(&removed, "TLS_CLIENT_IDENTITY_UNAVAILABLE");
    assert_no_connection(&listener).await;
    let (opened, peer) = tokio::join!(
        open_device(host, &device, replacement.clone()),
        accept_device(
            &listener,
            &acceptor,
            &certificates["identities"][REPLACEMENT]
        ),
    );
    let mut peer = peer;
    let turned_over = opened_session(host, &opened);
    assert!(turned_over.session_epoch.unwrap() > session.session_epoch.unwrap());
    let params = saved_open(host, &raw, &opened).await;
    let expected: OpenParams = serde_json::from_value(replacement).unwrap();
    assert_eq!(params, expected);
    assert_public_only(&serde_json::to_vec(&params).unwrap(), &certificates);
    close_device(host, &turned_over, &mut peer).await;
    raw.close().await.unwrap();
    println!(
        "windows_signed_host_mtls tx=00ff raw_text=true raw_empty=true capture_export=true public_open_reference=true active_rotation_denied=true retired_identity_peer_connections=0 rotated_epoch={}",
        turned_over.session_epoch.unwrap()
    );
    PublicConnection {
        listener,
        acceptor,
        ca,
        params,
        origin_host: host.target.id.clone(),
    }
}

async fn check_rebuild(host: &Fixture, saved: PublicConnection) {
    assert_ne!(saved.origin_host, host.target.id);
    let device = signed_websocket_device(host).await;
    let mut params = serde_json::to_value(saved.params).unwrap();

    let copied = open_device(host, &device, params.clone()).await;
    assert_failed(&copied, "INVALID_ARGUMENT");
    assert_no_connection(&saved.listener).await;

    let ca_path = host.dir.path().join("peer-ca.cer");
    std::fs::write(&ca_path, saved.ca.as_ref()).unwrap();
    params["transportParams"]["caCertificateRef"] =
        json!(register(host, &ca_path, "read_file").await);
    let missing = open_device(host, &device, params.clone()).await;
    assert_failed(&missing, "TLS_CLIENT_IDENTITY_UNAVAILABLE");
    assert_no_connection(&saved.listener).await;

    let certificates = fixture();
    select_test_store(host, &certificates, REPLACEMENT);
    let (opened, mut peer) = tokio::join!(
        open_device(host, &device, params),
        accept_device(
            &saved.listener,
            &saved.acceptor,
            &certificates["identities"][REPLACEMENT]
        ),
    );
    let session = opened_session(host, &opened);
    close_device(host, &session, &mut peer).await;
    println!(
        "windows_signed_host_mtls_rebuild distinct_host=true old_ca_ref_rejected=true missing_identity_peer_connections=0 reconfigured_ca_and_key_connected=true"
    );
}

async fn saved_open(host: &Fixture, raw: &RawConnection, opened: &Operation) -> OpenParams {
    let result = raw_query(
        host,
        raw,
        &host.target,
        "operation.input",
        json!({"operationId":opened.operation_id}),
    )
    .await;
    let QueryResult::OperationInput(OperationInput::Open(params)) = result else {
        panic!("Expected authorized connection input");
    };
    params
}

async fn signed_websocket_device(host: &Fixture) -> Target {
    let descriptor: Value = serde_json::from_str(include_str!(
        "../../../../resources/node-packages/websocket.json"
    ))
    .unwrap();
    timeout(WAIT, async {
        loop {
            let QueryResult::NodePackageRuntime(state) = host
                .query(
                    &host.client,
                    &host.target,
                    "node.packages.runtime",
                    json!({"id":"swb.builtin.websocket"}),
                )
                .await
            else {
                panic!("Expected bundled runtime status");
            };
            assert_ne!(state.phase, NodePackageRuntimePhase::Failed, "{state:?}");
            if state.phase == NodePackageRuntimePhase::Active {
                assert_eq!(
                    state.archive_sha256.as_ref().unwrap().as_str(),
                    descriptor["archiveSha256"].as_str().unwrap(),
                );
                let QueryResult::Devices(devices) = host
                    .query(&host.client, &host.target, "device.refresh", json!({}))
                    .await
                else {
                    panic!("Expected device directory");
                };
                if let Some(device) = devices
                    .devices
                    .into_iter()
                    .find(|device| device.system_name == BUILTIN_WEBSOCKET_TRANSPORT_ACTION)
                {
                    return Target {
                        kind: ResourceKind::try_from("device").unwrap(),
                        id: device.device_id,
                        ..host.target.clone()
                    };
                }
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Signed product WebSocket registration")
}

fn select_test_store(host: &Fixture, fixtures: &Value, selected: &str) {
    let certificate = fixtures["identities"][selected].clone();
    *host
        .host
        .devices()
        .inner
        .test_websocket_certificate_store
        .lock()
        .unwrap() = Some(Arc::new(move || temporary_store(&certificate)));
}

async fn open_device(host: &Fixture, device: &Target, params: Value) -> Operation {
    let typed: OpenParams = serde_json::from_value(params.clone()).unwrap();
    let mut request = host.call(&host.client, device, "device.open", params);
    request.execution_mode = Some(ExecutionMode::Interactive);
    let grant = host.call(
        &host.user,
        &host.target,
        "auth.authorizeDeviceIdentity",
        json!({
            "actorId": request.actor_id,
            "clientId": host.client.attachment().client_id,
            "deviceId": device.id,
            "openRequestId": request.request_id,
            "openParamsDigest": crate::auth::hash(&serde_json::to_vec(&typed).unwrap()),
        }),
    );
    let issued = host.invoke(&host.user, grant).await;
    let issued = host.wait(&host.user, &issued.operation_id).await;
    assert_eq!(issued.state, OperationState::Succeeded, "{issued:?}");
    assert!(
        matches!(issued.result, Some(ActionResult::DeviceIdentityGranted(grant))
        if grant.open_request_id == request.request_id)
    );
    let opened = host.invoke(&host.client, request).await;
    host.wait(&host.client, &opened.operation_id).await
}

fn opened_session(host: &Fixture, operation: &Operation) -> Target {
    assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
    let Some(ActionResult::Opened(opened)) = &operation.result else {
        panic!("Expected opened WSS");
    };
    assert!(!opened.reused);
    Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id.clone()),
        session_epoch: Some(opened.session_epoch),
        ..host.target.clone()
    }
}

async fn accept_device(
    listener: &TcpListener,
    acceptor: &TlsAcceptor,
    identity: &Value,
) -> WebSocketStream<tokio_rustls::server::TlsStream<TcpStream>> {
    timeout(WAIT, async {
        let (socket, _) = listener.accept().await.unwrap();
        let tls = acceptor.accept(socket).await.unwrap();
        let leaf = &tls.get_ref().1.peer_certificates().unwrap()[0];
        assert_eq!(
            crate::auth::hash(leaf.as_ref()).as_str(),
            identity["sha256"].as_str().unwrap()
        );
        accept_async(tls).await.unwrap()
    })
    .await
    .expect("Mutually authenticated WebSocket upgrade")
}

async fn close_device(
    host: &Fixture,
    session: &Target,
    peer: &mut WebSocketStream<tokio_rustls::server::TlsStream<TcpStream>>,
) {
    let (closed, ()) = tokio::join!(action(host, session, "session.close", json!({})), async {
        assert!(matches!(
            timeout(WAIT, peer.next()).await.unwrap(),
            Some(Ok(Message::Close(_)))
        ));
        peer.flush().await.unwrap();
        peer.get_mut().shutdown().await.unwrap();
    },);
    assert_eq!(closed.state, OperationState::Succeeded, "{closed:?}");
}

fn assert_failed(operation: &Operation, code: &str) {
    assert_eq!(operation.state, OperationState::Failed, "{operation:?}");
    assert_eq!(
        operation.error.as_ref().unwrap().code,
        code,
        "{operation:?}"
    );
}

async fn assert_no_connection(listener: &TcpListener) {
    assert!(
        timeout(Duration::from_millis(120), listener.accept())
            .await
            .is_err()
    );
}

async fn assert_malformed_identity_input_is_not_recorded(
    host: &Fixture,
    device: &Target,
    listener: &TcpListener,
    public: &Value,
) {
    const MARKER: &str = "-----BEGIN PRIVATE KEY----- synthetic-test-marker";
    for field in [
        WSS_CLIENT_CERTIFICATE_PARAMETER,
        "privateKey",
        "caCertificateRef",
    ] {
        let mut malformed = public.clone();
        malformed["transportParams"][field] = json!(MARKER);
        let call = host.call(&host.client, device, "device.open", malformed);
        let lookup = host.query_call(&host.client, &host.target, "operation.get", json!({
            "actorId":call.actor_id, "requestId":call.request_id, "requestContext":call.request_context,
        }));
        let reply = host.client.request(RpcRequest::Invoke(call)).await.unwrap();
        assert!(
            matches!(&reply, RpcReply::Failure { error, .. }
                if error.code == "INVALID_ARGUMENT" && !error.message.contains(MARKER)),
            "{field} reached operation acceptance or returned caller data"
        );
        let stored = host
            .client
            .request(RpcRequest::OperationGet(lookup))
            .await
            .unwrap();
        assert!(matches!(stored, RpcReply::Failure { error, .. } if error.code == "NOT_FOUND"));
    }
    assert_no_connection(listener).await;
}

async fn action(host: &Fixture, target: &Target, name: &str, params: Value) -> Operation {
    let accepted = host
        .invoke(&host.client, host.call(&host.client, target, name, params))
        .await;
    host.wait(&host.client, &accepted.operation_id).await
}

async fn raw_query(
    host: &Fixture,
    raw: &RawConnection,
    target: &Target,
    name: &str,
    params: Value,
) -> QueryResult {
    let query = host.query_call(&host.client, target, name, params);
    let reply = raw.request(RpcRequest::Query(query)).await.unwrap();
    let RpcReply::Success { result, .. } = reply else {
        panic!("Raw query failed: {reply:?}");
    };
    let RpcResult::Query(result) = *result else {
        panic!("Expected Raw query result");
    };
    result
}

async fn assert_raw_exchange(host: &Fixture, raw: &RawConnection, session: &Target, write: &Id) {
    timeout(WAIT, async {
        loop {
            let QueryResult::StreamRead(page) = raw_query(
                host,
                raw,
                session,
                "stream.read",
                json!({
                    "sessionId":session.id, "sessionEpoch":session.session_epoch,
                    "startEventSeq":"1", "maxEvents":"20", "maxBytes":"65536",
                }),
            )
            .await
            else {
                panic!("Expected Raw bytes");
            };
            let mut tx = false;
            let mut text = false;
            let mut empty = false;
            for event in page.events {
                match event.payload {
                    RawPayload::Tx(receipt) if &receipt.operation_id == write => {
                        tx = STANDARD.decode(receipt.bytes_base64.as_str()).unwrap() == [0, 255];
                    }
                    RawPayload::Rx(payload) => {
                        let message = payload.message.unwrap();
                        let bytes = STANDARD.decode(payload.bytes_base64.as_str()).unwrap();
                        text |= message.message_type == "text" && bytes == b"tls-roundtrip";
                        empty |= message.message_type == "binary" && bytes.is_empty();
                    }
                    _ => {}
                }
            }
            if tx && text && empty {
                return;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("Raw has TX and both received WebSocket messages");
}

async fn register(host: &Fixture, path: &Path, purpose: &str) -> ObjectRef {
    let registered = host.call(
        &host.user,
        &host.target,
        "file.register",
        json!({
            "path":path, "purpose":purpose,
        }),
    );
    let registered = host.invoke(&host.user, registered).await;
    let registered = host.wait(&host.user, &registered.operation_id).await;
    let Some(ActionResult::FileMetadata(file)) = registered.result else {
        panic!("Expected registered file: {:?}", registered.error);
    };
    file.file_ref
}

fn reference_target(host: &Fixture, reference: &ObjectRef) -> Target {
    Target {
        id: reference.id.clone(),
        kind: reference.kind.clone(),
        ..host.target.clone()
    }
}

async fn begin_recording(host: &Fixture, session: &Target) -> (Id, ObjectRef) {
    let path = host.dir.path().join("wss-capture");
    let file = register(host, &path, "capture_target").await;
    let target = reference_target(host, &file);
    let request = host.call(
        &host.client,
        &target,
        "capture.start",
        json!({
            "sessionRefs":[session], "targetRef":file, "overflowPolicy":"stop",
        }),
    );
    let accepted = host.invoke(&host.client, request).await;
    let owner = accepted.operation_id;
    let live = timeout(WAIT, async {
        loop {
            let QueryResult::Operation(result) = host
                .query(
                    &host.client,
                    &host.target,
                    "operation.get",
                    json!({"operationId":owner}),
                )
                .await
            else {
                panic!("Expected recording owner");
            };
            if let Some(ActionResult::Reference(reference)) = result.operation.result {
                return reference.result_ref;
            }
            assert!(
                !result.operation.state.is_terminal(),
                "{:?}",
                result.operation.error
            );
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("Ready recording");
    (owner, live)
}

async fn export_recording(host: &Fixture, recording: (Id, ObjectRef), certificates: &Value) {
    let (owner, live) = recording;
    let target = reference_target(host, &live);
    timeout(WAIT, async {
        loop {
            let QueryResult::CaptureStatus(status) = host
                .query(
                    &host.client,
                    &target,
                    "capture.status",
                    json!({"captureRef":live}),
                )
                .await
            else {
                panic!("Expected live capture");
            };
            if status.summary.watermarks.written.get() >= 4 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("Actual capture persisted TX intent, receipt and both RX messages");
    let stopped = action(host, &target, "capture.stop", json!({"captureRef":live})).await;
    assert_eq!(stopped.state, OperationState::Succeeded, "{stopped:?}");
    let sealed = host.wait(&host.client, &owner).await;
    let Some(ActionResult::CaptureStatus(status)) = sealed.result else {
        panic!("Expected sealed capture");
    };
    assert!(status.summary.container_complete && status.summary.source_continuous);
    let path = host.dir.path().join("wss-export.jsonl");
    let destination = register(host, &path, "capture_target").await;
    let exported = action(
        host,
        &reference_target(host, &status.capture_ref),
        "capture.export",
        json!({"captureRef":status.capture_ref,"targetRef":destination,"format":"jsonl"}),
    )
    .await;
    assert_eq!(exported.state, OperationState::Succeeded, "{exported:?}");
    let bytes = std::fs::read(&path).unwrap();
    let output = std::str::from_utf8(&bytes).unwrap();
    assert!(output.lines().count() >= 4);
    assert!(output.contains("\"text\":\"tls-roundtrip\""));
    assert_public_only(&bytes, certificates);
}

fn assert_public_only(bytes: &[u8], certificates: &Value) {
    for marker in [
        b"PRIVATE KEY-----".as_slice(),
        b"loopback-test-only".as_slice(),
    ] {
        assert!(!bytes.windows(marker.len()).any(|window| window == marker));
    }
    for key in [ORIGINAL, REPLACEMENT] {
        let encoded = certificates["identities"][key]["pfx"].as_str().unwrap();
        let binary = STANDARD.decode(encoded).unwrap();
        assert!(
            !bytes
                .windows(encoded.len())
                .any(|window| window == encoded.as_bytes())
        );
        assert!(!bytes.windows(binary.len()).any(|window| window == binary));
    }
}
