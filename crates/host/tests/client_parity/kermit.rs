//! Independent short-packet peer for the signed Kermit tasks.
use super::{
    xmodem::{Peer, cursor, has_pending_file, open_protocol_session, register},
    *,
};
use futures_util::FutureExt;
use support::node_host_actions::Fixture;

const SEND: &str = "swb.builtin.file-protocol.kermit-send";
const RECEIVE: &str = "swb.builtin.file-protocol.kermit-receive";
const DATA: &[u8] = &[0, 10, 35, 38, 128, 255];
const QUOTED: &[u8] = b"#@#J###&&#@&#?";
const SETTINGS: &[u8] = b"~% @-#&1  ";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_kermit_confirms_peer_bytes_and_publishes_only_the_selected_target() {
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

async fn exercise(fixture: &Fixture, peer: &Peer) {
    let client = &fixture.client;
    let (operator, session, archive) = open_protocol_session(fixture).await;
    let raw = client.connect_raw().await.unwrap();
    let root = fixture.dir.path();
    let source_path = root.join("kermit-send.bin");
    let mut original = DATA.to_vec();
    original.extend_from_slice(&[b'A'; 1019]);
    std::fs::write(&source_path, &original).unwrap();
    let source = register(
        fixture,
        &operator,
        &source_path,
        "read_file",
        "content.read",
    )
    .await;
    let send_call = fixture.call(client, &session, SEND, json!({
        "sourceRef":source,"name":"PORT.BIN","startEventSeq":cursor(fixture,&raw,&session).await,
    }));
    let send = fixture.invoke(client, send_call).await;
    assert_eq!(peer.received(0).await, packet(0, b'S', SETTINGS));
    peer.send(packet(0, b'Y', SETTINGS));
    assert_eq!(peer.received(1).await, packet(1, b'F', b"PORT.BIN"));
    peer.send(packet(1, b'Y', b""));
    let mut index = 2;
    let mut seq = 2;
    let first = peer.received(index).await;
    peer.send(packet(seq, b'N', b""));
    index += 1;
    assert_eq!(peer.received(index).await, first);
    let mut wire = vec![];
    loop {
        let data = peer.received(index).await;
        assert_eq!(data[0], 1);
        assert_eq!(data[2], seq + 32);
        assert_eq!(
            data[usize::from(data[1]) - 31],
            check(&data[1..data.len() - 2])
        );
        index += 1;
        if data[3] == b'Z' {
            break;
        }
        assert_eq!(data[3], b'D');
        wire.extend_from_slice(&data[4..data.len() - 2]);
        peer.send(packet(seq, b'Y', b""));
        seq = (seq + 1) % 64;
    }
    assert_eq!(wire, [QUOTED, &[b'A'; 1019]].concat());
    peer.send(packet(seq, b'Y', b""));
    seq = (seq + 1) % 64;
    assert_eq!(peer.received(index).await, packet(seq, b'B', b""));
    let still_sending = fixture
        .query(
            client,
            &fixture.target,
            "operation.get",
            json!({"operationId":send.operation_id}),
        )
        .await;
    assert!(
        matches!(still_sending, QueryResult::Operation(value) if value.operation.state == OperationState::Running)
    );
    peer.send(packet(seq, b'Y', b""));
    index += 1;
    let sent = fixture.wait(client, &send.operation_id).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &sent).await,
        json!({
            "outcome":"completed","name":"PORT.BIN","dataBytes":"1025","peerAcknowledged":true,
        })
    );

    let path = root.join("kermit-received.bin");
    let target = register(
        fixture,
        &operator,
        &path,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let receive_call = fixture.call(
        client,
        &session,
        RECEIVE,
        json!({
            "targetRef":target,"startEventSeq":cursor(fixture,&raw,&session).await,
        }),
    );
    let receive = fixture.invoke(client, receive_call).await;
    let init = packet(0, b'S', b"~% @-#&3~");
    peer.send(init[..3].to_vec());
    peer.send(init[3..].to_vec());
    assert_eq!(peer.received(index).await, packet(0, b'Y', SETTINGS));
    peer.send(packet(1, b'F', b"../untrusted.bin"));
    assert_eq!(peer.received(index + 1).await, packet(1, b'Y', b""));
    let frame = packet(2, b'D', QUOTED);
    let mut corrupt = frame.clone();
    corrupt[3] = b'Q';
    peer.send(corrupt);
    assert_eq!(peer.received(index + 2).await, packet(2, b'N', b""));
    peer.send(frame.clone());
    assert_eq!(peer.received(index + 3).await, packet(2, b'Y', b""));
    peer.send(frame);
    assert_eq!(peer.received(index + 4).await, packet(2, b'Y', b""));
    assert!(!path.exists());
    peer.send(packet(3, b'Z', b""));
    assert_eq!(peer.received(index + 5).await, packet(3, b'Y', b""));
    assert_eq!(std::fs::read(&path).unwrap(), DATA);
    let saved = fixture
        .query(
            client,
            &fixture.target,
            "operation.get",
            json!({"operationId":receive.operation_id}),
        )
        .await;
    assert!(matches!(saved, QueryResult::Operation(value)
        if value.operation.state == OperationState::Running
            && matches!(value.operation.result.as_ref(), Some(ActionResult::Reference(saved))
                if saved.result_ref.kind.as_str() == "file")));
    peer.send(packet(4, b'B', b""));
    assert_eq!(peer.received(index + 6).await, packet(4, b'Y', b""));
    let received = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
    let result = fixture.result_on_raw(client, &raw, &received).await;
    assert_eq!(result["name"], "../untrusted.bin");
    assert_eq!(result["dataBytes"], "6");
    assert!(result["fileId"].is_string());
    assert!(!root.join("untrusted.bin").exists());
    index += 7;

    let path = root.join("kermit-cancelled.bin");
    let target = register(
        fixture,
        &operator,
        &path,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let receive_call = fixture.call(
        client,
        &session,
        RECEIVE,
        json!({
            "targetRef":target,"startEventSeq":cursor(fixture,&raw,&session).await,
        }),
    );
    let receive = fixture.invoke(client, receive_call).await;
    peer.send(packet(0, b'S', SETTINGS));
    assert_eq!(peer.received(index).await, packet(0, b'Y', SETTINGS));
    peer.send(packet(1, b'F', b"PORT.BIN"));
    assert_eq!(peer.received(index + 1).await, packet(1, b'Y', b""));
    peer.send(packet(2, b'D', QUOTED));
    assert_eq!(peer.received(index + 2).await, packet(2, b'Y', b""));
    let cancel = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: receive.operation_id.clone(),
        ..fixture.target.clone()
    };
    let stop = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &cancel,
                "operation.cancel",
                json!({"reason":"user"}),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(client, &stop.operation_id).await.state,
        OperationState::Succeeded
    );
    assert_eq!(
        fixture.wait(client, &receive.operation_id).await.state,
        OperationState::Cancelled
    );
    assert!(!path.exists());
    assert!(!has_pending_file(root, "kermit-cancelled.bin"));
    println!(
        "kermit_native archive={} sent=1025 received=6 peer_confirmed=true retried_same_packet=true duplicate_not_saved=true published_before_ack=true local_cancelled=true",
        archive.unwrap()
    );
}

fn check(body: &[u8]) -> u8 {
    let sum: u32 = body.iter().map(|byte| u32::from(*byte)).sum();
    32 + ((sum + (sum % 256) / 64) % 64) as u8
}

fn packet(seq: u8, kind: u8, data: &[u8]) -> Vec<u8> {
    let mut bytes = vec![1, 35 + u8::try_from(data.len()).unwrap(), seq + 32, kind];
    bytes.extend_from_slice(data);
    bytes.push(check(&bytes[1..]));
    bytes.push(13);
    bytes
}
