//! 签名文件协议包经真实 Host IPC 和独立串口字节对端传输已登记文件。
use super::*;
use futures_util::FutureExt;
use std::{collections::VecDeque, sync::Mutex};
use support::node_host_actions::Fixture;

const SEND: &str = "swb.builtin.file-protocol.xmodem-send";
const RECEIVE: &str = "swb.builtin.file-protocol.xmodem-receive";
const SEND_BATCH: &str = "swb.builtin.file-protocol.ymodem-send";
const RECEIVE_BATCH: &str = "swb.builtin.file-protocol.ymodem-receive";

pub(super) struct Peer {
    rx: Arc<Mutex<VecDeque<Vec<u8>>>>,
    pub(super) probe: Arc<support::Probe>,
}

impl Peer {
    pub(super) fn new() -> Self {
        let rx = Arc::new(Mutex::new(VecDeque::<Vec<u8>>::new()));
        let incoming = rx.clone();
        let probe = Arc::new(support::Probe {
            read_source: Some(Box::new(move |limit, wait| {
                let bytes = incoming.lock().unwrap().pop_front();
                if bytes.is_none() {
                    std::thread::sleep(wait);
                }
                let bytes = bytes.unwrap_or_default();
                assert!(bytes.len() <= limit);
                Ok(ReadBlock {
                    bytes: bytes.into(),
                    message: None,
                })
            })),
            ..support::Probe::default()
        });
        Self { rx, probe }
    }

    pub(super) fn send(&self, bytes: impl Into<Vec<u8>>) {
        self.rx.lock().unwrap().push_back(bytes.into());
    }

    pub(super) async fn received(&self, index: usize) -> Vec<u8> {
        timeout(Duration::from_secs(7), async {
            loop {
                if let Some((_, bytes, _)) = self.probe.writes.lock().unwrap().get(index) {
                    return bytes.clone();
                }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap_or_else(|_| panic!("File protocol peer did not receive Host write {index}"))
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_xmodem_transfers_registered_files_with_independent_peer() {
    let peer = Peer::new();
    let fixture = Fixture::connected_with_bundled_packages_on(
        vec![
            "device.modify".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        support::scripted_opener(peer.probe.clone(), Arc::new(support::ManualClock(0.into()))),
    )
    .await;
    let checked = std::panic::AssertUnwindSafe(exercise(&fixture, &peer))
        .catch_unwind()
        .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_ymodem_transfers_batches_and_preserves_published_files_on_cancel() {
    let peer = Peer::new();
    let fixture = Fixture::connected_with_bundled_packages_on(
        vec![
            "device.modify".into(),
            "metadata.read".into(),
            "content.read".into(),
        ],
        support::scripted_opener(peer.probe.clone(), Arc::new(support::ManualClock(0.into()))),
    )
    .await;
    let checked = std::panic::AssertUnwindSafe(exercise_batch(&fixture, &peer))
        .catch_unwind()
        .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

async fn exercise_batch(fixture: &Fixture, peer: &Peer) {
    let client = &fixture.client;
    let (operator, session, archive) = open_protocol_session(fixture).await;
    let raw = client.connect_raw().await.unwrap();
    let root = fixture.dir.path();
    let content: Vec<_> = (0..1025).map(|index| (index * 73) as u8).collect();
    let first = root.join("source-one.bin");
    let second = root.join("source-two.bin");
    std::fs::write(&first, &content).unwrap();
    std::fs::write(&second, []).unwrap();
    let first = register(fixture, &operator, &first, "read_file", "content.read").await;
    let second = register(fixture, &operator, &second, "read_file", "content.read").await;
    let send = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                SEND_BATCH,
                json!({
                    "sources":[{"sourceRef":first,"name":"first.bin"},{"sourceRef":second,"name":"empty.bin"}],
                    "startEventSeq":cursor(fixture, &raw, &session).await,
                    "blockBytes":"1024"
                }),
            ),
        )
        .await;
    peer.send([0x43]);
    assert_eq!(peer.received(0).await, batch_header("first.bin", 1025));
    peer.send([0x06, 0x43]);
    let first_block = frame(1, 1024, &content[..1024]);
    assert_eq!(peer.received(1).await, first_block);
    peer.send([0x15]);
    assert_eq!(peer.received(2).await, first_block);
    peer.send([0x06]);
    assert_eq!(peer.received(3).await, frame(2, 128, &content[1024..]));
    peer.send([0x06]);
    assert_eq!(peer.received(4).await, [0x04]);
    peer.send([0x15]);
    assert_eq!(peer.received(5).await, [0x04]);
    peer.send([0x06, 0x43]);
    assert_eq!(peer.received(6).await, batch_header("empty.bin", 0));
    peer.send([0x06, 0x43]);
    assert_eq!(peer.received(7).await, [0x04]);
    peer.send([0x15]);
    assert_eq!(peer.received(8).await, [0x04]);
    peer.send([0x06, 0x43]);
    assert_eq!(peer.received(9).await, frame(0, 128, &[0; 128]));
    peer.send([0x06]);
    let sent = fixture.wait(client, &send.operation_id).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &sent).await,
        json!({"outcome":"completed","dataBytes":"1025","files":[
            {"name":"first.bin","dataBytes":"1025"},{"name":"empty.bin","dataBytes":"0"}
        ]})
    );

    let destination = root.join("batch-output");
    std::fs::create_dir(&destination).unwrap();
    let target = register(
        fixture,
        &operator,
        &destination,
        "protocol_directory",
        "workspace.modify",
    )
    .await;
    let start_receive = || async {
        fixture
            .invoke(
                client,
                fixture.call(
                    client,
                    &session,
                    RECEIVE_BATCH,
                    json!({
                        "directoryRef":target,
                        "startEventSeq":cursor(fixture, &raw, &session).await
                    }),
                ),
            )
            .await
    };
    let receive = start_receive().await;
    assert_eq!(peer.received(10).await, [0x43]);
    peer.send(batch_header("first.bin", 1025));
    assert_eq!(peer.received(11).await, [0x06, 0x43]);
    peer.send(first_block.clone());
    assert_eq!(peer.received(12).await, [0x06]);
    peer.send(first_block);
    assert_eq!(peer.received(13).await, [0x06]);
    peer.send(frame(2, 128, &content[1024..]));
    assert_eq!(peer.received(14).await, [0x06]);
    assert!(!destination.join("first.bin").exists());
    peer.send([0x04]);
    assert_eq!(peer.received(15).await, [0x15]);
    peer.send([0x04]);
    assert_eq!(peer.received(16).await, [0x06, 0x43]);
    assert_eq!(
        std::fs::read(destination.join("first.bin")).unwrap(),
        content
    );
    peer.send(batch_header("empty.bin", 0));
    assert_eq!(peer.received(17).await, [0x06, 0x43]);
    peer.send([0x04]);
    assert_eq!(peer.received(18).await, [0x15]);
    peer.send([0x04]);
    assert_eq!(peer.received(19).await, [0x06, 0x43]);
    assert_eq!(
        std::fs::metadata(destination.join("empty.bin"))
            .unwrap()
            .len(),
        0
    );
    peer.send(frame(0, 128, &[0; 128]));
    assert_eq!(peer.received(20).await, [0x06]);
    let received = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
    let result = fixture.result_on_raw(client, &raw, &received).await;
    assert_eq!(result["dataBytes"], "1025");
    assert_eq!(result["outcome"], "completed");
    let receipts = result["files"]
        .as_array()
        .expect("File publication receipts");
    assert_eq!(receipts.len(), 2);
    assert_eq!(receipts[0]["name"], "first.bin");
    assert_eq!(receipts[1]["name"], "empty.bin");
    assert_ne!(receipts[0]["fileId"], receipts[1]["fileId"]);

    let exists = start_receive().await;
    assert_eq!(peer.received(21).await, [0x43]);
    peer.send(batch_header("first.bin", 1));
    assert_eq!(peer.received(22).await, [0x18, 0x18]);
    assert_ne!(
        fixture.wait(client, &exists.operation_id).await.state,
        OperationState::Succeeded
    );
    assert_eq!(
        std::fs::read(destination.join("first.bin")).unwrap(),
        content
    );

    let cancel = start_receive().await;
    assert_eq!(peer.received(23).await, [0x43]);
    peer.send(batch_header("saved.bin", 3));
    assert_eq!(peer.received(24).await, [0x06, 0x43]);
    peer.send(frame(1, 128, &[0, 0x1a, 0xff]));
    assert_eq!(peer.received(25).await, [0x06]);
    peer.send([0x04]);
    assert_eq!(peer.received(26).await, [0x15]);
    peer.send([0x04]);
    assert_eq!(peer.received(27).await, [0x06, 0x43]);
    peer.send(batch_header("cancelled.bin", 6));
    assert_eq!(peer.received(28).await, [0x06, 0x43]);
    peer.send(frame(1, 128, &[0, 1, 2, 3, 4, 5]));
    assert_eq!(peer.received(29).await, [0x06]);
    assert!(has_pending_file(&destination, ".ymodem-pending-"));
    let stop_target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: cancel.operation_id.clone(),
        ..fixture.target.clone()
    };
    let stop = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &stop_target,
                "operation.cancel",
                json!({"reason":"user"}),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(client, &stop.operation_id).await.state,
        OperationState::Succeeded
    );
    let cancelled = fixture.wait(client, &cancel.operation_id).await;
    assert_eq!(cancelled.state, OperationState::Cancelled, "{cancelled:?}");
    let Some(ActionResult::ProtocolBatchFiles(files)) = cancelled.result else {
        panic!("Previously published file was lost from cancellation evidence: {cancelled:?}")
    };
    assert_eq!(files.bytes.get(), 3);
    assert_eq!(files.file_refs.len(), 1);
    assert_eq!(files.file_refs[0].kind.as_str(), "file");
    assert_eq!(
        std::fs::read(destination.join("saved.bin")).unwrap(),
        [0, 0x1a, 0xff]
    );
    assert!(!destination.join("cancelled.bin").exists());
    assert!(!has_pending_file(&destination, ".ymodem-pending-"));
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 30);
    eprintln!(
        "ymodem_native archive={archive} sent_files=2 received_files=2 bytes_per_direction=1025 no_overwrite=true atomic_publish_before_ack=true cancelled_second_preserved_first=true"
    );
}

fn batch_header(name: &str, length: usize) -> Vec<u8> {
    let mut payload = format!("{name}\0{length}\0").into_bytes();
    payload.resize(128, 0);
    frame(0, 128, &payload)
}

pub(super) async fn open_protocol_session(fixture: &Fixture) -> (HostClient, Target, Digest) {
    let client = &fixture.client;
    let mut control_options = ConnectOptions::new(
        fixture.dir.path().to_path_buf(),
        client.attachment().client_id.clone(),
        ClientKind::Desktop,
    );
    control_options.user_control_credential =
        Some(serial_workbench_client::read_user_control_credential(fixture.dir.path()).unwrap());
    let operator = HostClient::connect(control_options).await.unwrap();
    assert_eq!(
        operator.attachment().client_id,
        client.attachment().client_id
    );
    let package = NodePackageId::try_from("swb.builtin.file-protocol").unwrap();
    let archive = timeout(Duration::from_secs(12), async {
        loop {
            let result = fixture
                .query(
                    client,
                    &fixture.target,
                    "node.packages.runtime",
                    json!({"id":package}),
                )
                .await;
            if let QueryResult::NodePackageRuntime(status) = result
                && status.phase == NodePackageRuntimePhase::Active
            {
                return status
                    .archive_sha256
                    .expect("running file protocol archive");
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("Signed file protocol package failed to start");
    let device = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        ..fixture.target.clone()
    };
    let open = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &device,
                "device.open",
                json!({
                    "configuration":SerialConfiguration::default()
                }),
            ),
        )
        .await;
    let open = fixture.wait(client, &open.operation_id).await;
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("Expected the fixture stream session: {open:?}")
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..fixture.target.clone()
    };
    (operator, session, archive)
}

async fn exercise(fixture: &Fixture, peer: &Peer) {
    let client = &fixture.client;
    let (operator, session, archive) = open_protocol_session(fixture).await;
    let source_path = fixture.dir.path().join("xmodem-source.bin");
    let source: Vec<u8> = (0..1025).map(|index| index as u8).collect();
    std::fs::write(&source_path, &source).unwrap();
    let source_ref = register(
        fixture,
        &operator,
        &source_path,
        "read_file",
        "content.read",
    )
    .await;
    let raw = client.connect_raw().await.unwrap();
    let start = || async { cursor(fixture, &raw, &session).await };
    let send = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                SEND,
                json!({
                    "sourceRef":source_ref,"startEventSeq":start().await,"blockBytes":"1024"
                }),
            ),
        )
        .await;
    timeout(Duration::from_secs(8), async {
        loop {
            let QueryResult::Session(snapshot) = fixture
                .query(client, &session, "session.get", json!({}))
                .await
            else {
                panic!("Expected session lease projection");
            };
            if snapshot.lease.is_some_and(|lease| {
                lease.kind == LeaseKind::FileProtocol && lease.state == LeaseState::Active
            }) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Send did not acquire the file protocol lease");
    peer.send([0x43]);
    let sent = peer.received(0).await;
    assert_eq!(sent, frame(1, 1024, &source[..1024]));
    peer.send([0x15]);
    assert_eq!(peer.received(1).await, sent);
    peer.send([0x06]);
    assert_eq!(peer.received(2).await, frame(2, 128, &source[1024..]));
    peer.send([0x06]);
    assert_eq!(peer.received(3).await, [0x04]);
    peer.send([0x06]);
    let sent = fixture.wait(client, &send.operation_id).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &sent).await,
        json!({
            "outcome":"completed","check":"crc16","dataBytes":"1025","paddingBytes":"127","blocks":"2"
        })
    );

    let destination = fixture.dir.path().join("xmodem-received.bin");
    let target_ref = register(
        fixture,
        &operator,
        &destination,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let receive = fixture.invoke(client, fixture.call(client, &session, RECEIVE, json!({
        "targetRef":target_ref,"startEventSeq":start().await,"maximumBytes":"8192","expectedBytes":"1025"
    }))).await;
    assert_eq!(peer.received(4).await, [0x43]);
    let first = frame(1, 1024, &source[..1024]);
    peer.send(first[..33].to_vec());
    peer.send(first[33..].to_vec());
    assert_eq!(peer.received(5).await, [0x06]);
    assert!(!destination.exists());
    peer.send(first);
    assert_eq!(peer.received(6).await, [0x06]);
    peer.send(frame(2, 128, &source[1024..]));
    assert_eq!(peer.received(7).await, [0x06]);
    peer.send([0x04]);
    assert_eq!(peer.received(8).await, [0x06]);
    assert_eq!(std::fs::read(&destination).unwrap(), source);
    let received = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
    let result = fixture.result_on_raw(client, &raw, &received).await;
    assert_eq!(result["dataBytes"], "1025");
    assert_eq!(result["outcome"], "completed");
    assert!(result["fileId"].is_string());

    let unbound = fixture.dir.path().join("xmodem-unbound.bin");
    let unbound_ref = register(
        fixture,
        &fixture.user,
        &unbound,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let reply = client
        .request(RpcRequest::Invoke(fixture.call(
            client,
            &session,
            RECEIVE,
            json!({
                "targetRef":unbound_ref,"startEventSeq":start().await,"maximumBytes":"8192"
            }),
        )))
        .await
        .unwrap();
    assert!(matches!(reply, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
    assert!(!unbound.exists());
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 9);

    let discarded = fixture.dir.path().join("xmodem-cancelled.bin");
    let discard_ref = register(
        fixture,
        &operator,
        &discarded,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let receive = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                RECEIVE,
                json!({
                    "targetRef":discard_ref,"startEventSeq":start().await,"maximumBytes":"8192"
                }),
            ),
        )
        .await;
    assert_eq!(peer.received(9).await, [0x43]);
    peer.send(frame(1, 128, &[0, 10, 255]));
    assert_eq!(peer.received(10).await, [0x06]);
    assert!(partial_file_exists(fixture.dir.path()));
    let stop_target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: receive.operation_id.clone(),
        ..fixture.target.clone()
    };
    let stop = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &stop_target,
                "operation.cancel",
                json!({"reason":"user"}),
            ),
        )
        .await;
    let stop = fixture.wait(client, &stop.operation_id).await;
    assert_eq!(stop.state, OperationState::Succeeded, "{stop:?}");
    let discarded_operation = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(
        discarded_operation.state,
        OperationState::Cancelled,
        "{discarded_operation:?}"
    );
    assert!(!discarded.exists());
    assert!(!partial_file_exists(fixture.dir.path()));
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 11);
    eprintln!(
        "xmodem_native archive={archive} send_bytes=1025 receive_bytes=1025 retry_identical=true duplicate_not_saved=true published_before_ack=true foreign_target_denied=true cancelled_partial_removed=true"
    );
}

fn partial_file_exists(parent: &std::path::Path) -> bool {
    has_pending_file(parent, ".xmodem-pending-")
}

pub(super) fn has_pending_file(parent: &std::path::Path, prefix: &str) -> bool {
    std::fs::read_dir(parent).unwrap().any(|entry| {
        entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with(prefix)
    })
}

pub(super) async fn register(
    fixture: &Fixture,
    operator: &HostClient,
    path: &std::path::Path,
    purpose: &str,
    permission: &str,
) -> ObjectRef {
    let operation = fixture
        .invoke(
            operator,
            fixture.call(
                operator,
                &fixture.target,
                "file.register",
                json!({"path":path,"purpose":purpose}),
            ),
        )
        .await;
    let registered = fixture.wait(operator, &operation.operation_id).await;
    let Some(ActionResult::FileMetadata(file)) = registered.result else {
        panic!("Expected a registered file: {registered:?}")
    };
    let reference = file.file_ref;
    let file_target = Target {
        host_id: reference.host_id.clone(),
        kind: reference.kind.clone(),
        id: reference.id.clone(),
        session_id: None,
        session_epoch: None,
    };
    let grant = fixture
        .invoke(
            operator,
            fixture.call(
                operator,
                &fixture.target,
                "auth.authorize",
                json!({"clientId":fixture.client.attachment().client_id,
            "permissions":[permission],"targets":[file_target]}),
            ),
        )
        .await;
    let grant = fixture.wait(operator, &grant.operation_id).await;
    assert_eq!(grant.state, OperationState::Succeeded, "{grant:?}");
    reference
}

pub(super) async fn cursor(
    fixture: &Fixture,
    raw: &serial_workbench_client::RawConnection,
    session: &Target,
) -> U64 {
    let query = fixture.query_call(&fixture.client, session, "stream.cursor", json!({}));
    let reply = raw.request(RpcRequest::Query(query)).await.unwrap();
    let RpcResult::Query(QueryResult::StreamCursor(result)) = success(reply) else {
        panic!("Expected source cursor")
    };
    result.cursor.position.checked_next().unwrap()
}

fn frame(sequence: u8, size: usize, data: &[u8]) -> Vec<u8> {
    let mut result = vec![if size == 128 { 1 } else { 2 }, sequence, 255 - sequence];
    result.extend_from_slice(data);
    result.resize(3 + size, 0x1a);
    let mut remainder: u16 = 0;
    for &byte in &result[3..] {
        for position in (0..8).rev() {
            let quotient = ((byte >> position) & 1) as u16 ^ (remainder >> 15);
            remainder <<= 1;
            if quotient != 0 {
                remainder ^= 4129;
            }
        }
    }
    result.extend_from_slice(&remainder.to_be_bytes());
    result
}
