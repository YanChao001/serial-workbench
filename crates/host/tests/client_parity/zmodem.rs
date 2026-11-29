//! Windows 首方签名包通过真实 Host 和独立字节对端核对 ZMODEM 续传。
use super::{
    xmodem::{Peer, cursor, has_pending_file, open_protocol_session, register},
    *,
};
use futures_util::FutureExt;
use support::node_host_actions::Fixture;

const SEND: &str = "swb.builtin.file-protocol.zmodem-send";
const RECEIVE: &str = "swb.builtin.file-protocol.zmodem-receive";
const ARM_RECEIVE: &str = "swb.builtin.file-protocol.zmodem-arm-receive";
const READINESS: u32 = 0x2100_0400;
const BINARY: u32 = 0x0100_0000;
const WAIT_FOR_ACK: u8 = 0x6b;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_zmodem_resumes_registered_files_with_independent_peer() {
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
async fn native_node_builtin_zmodem_arm_only_starts_on_new_verified_rx_and_uses_the_same_operation()
{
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
    let checked = std::panic::AssertUnwindSafe(exercise_armed(&fixture, &peer))
        .catch_unwind()
        .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

async fn exercise_armed(fixture: &Fixture, peer: &Peer) {
    let client = &fixture.client;
    let (operator, session, archive) = open_protocol_session(fixture).await;
    let raw = client.connect_raw().await.unwrap();
    let root = fixture.dir.path();
    let destination = root.join("zmodem-auto.bin");
    let chosen = register(
        fixture,
        &operator,
        &destination,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let request = hex_header(0, 0);
    let before = cursor(fixture, &raw, &session).await;
    peer.send(request.clone());
    timeout(Duration::from_secs(4), async {
        while cursor(fixture, &raw, &session).await <= before {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Old RX must be committed before arming");

    let arm = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                ARM_RECEIVE,
                json!({"targetRef":chosen,"startEventSeq":"1"}),
            ),
        )
        .await;
    wait_for_arming(fixture, &arm.operation_id).await;
    let sent = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                "session.tx",
                json!({
                    "bytesBase64":STANDARD.encode(&request),
                    "writeWaitMs":"1000","queueWaitMs":"1000",
                }),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(client, &sent.operation_id).await.state,
        OperationState::Succeeded
    );
    assert_eq!(peer.received(0).await, request);
    let mut bad = request.clone();
    bad[17] = b'1';
    peer.send(bad);
    peer.send(b"rz\r unrelated data".to_vec());
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 1);
    let QueryResult::Session(waiting) = fixture
        .query(client, &session, "session.get", json!({}))
        .await
    else {
        panic!("Expected current session")
    };
    assert!(waiting.lease.is_none());
    assert!(!destination.exists());
    assert!(!has_pending_file(root, ".zmodem-pending-"));

    peer.send(request[..9].to_vec());
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 1);
    let bytes = [0, 0x18, 0x11, 0xff];
    let mut follow = request[9..].to_vec();
    follow.extend_from_slice(&offer(bytes.len()));
    peer.send(follow);
    assert_eq!(peer.received(1).await, hex_header(1, READINESS));
    assert_eq!(peer.received(2).await, hex_header(9, 0));
    peer.send(data_frame(0, &bytes));
    assert_eq!(peer.received(3).await, hex_header(3, 4));
    assert!(!destination.exists());
    peer.send(hex_header(11, 4));
    assert_eq!(peer.received(4).await, hex_header(1, READINESS));
    assert_eq!(std::fs::read(&destination).unwrap(), bytes);
    peer.send(hex_header(8, 0));
    assert_eq!(peer.received(5).await, hex_header(8, 0));
    peer.send(*b"OO");
    let received = fixture.wait(client, &arm.operation_id).await;
    assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
    assert_eq!(received.action_id.as_str(), ARM_RECEIVE);
    assert_eq!(received.root_operation_id, arm.operation_id);
    let report = fixture.result_on_raw(client, &raw, &received).await;
    assert_eq!(report["outcome"], "completed");
    assert_eq!(report["dataBytes"], "4");
    assert!(report["fileId"].is_string());
    peer.send(request.clone());
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 6);

    let idle_path = root.join("zmodem-auto-stopped.bin");
    let idle = register(
        fixture,
        &operator,
        &idle_path,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let idle = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                ARM_RECEIVE,
                json!({"targetRef":idle,"startEventSeq":cursor(fixture,&raw,&session).await}),
            ),
        )
        .await;
    wait_for_arming(fixture, &idle.operation_id).await;
    let stop_target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: idle.operation_id.clone(),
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
    let cancelled = fixture.wait(client, &idle.operation_id).await;
    assert_eq!(cancelled.state, OperationState::Cancelled, "{cancelled:?}");
    peer.send(request);
    tokio::time::sleep(Duration::from_millis(150)).await;
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 6);
    assert!(!idle_path.exists());
    let expired_path = root.join("zmodem-auto-expired.bin");
    let expired = register(
        fixture,
        &operator,
        &expired_path,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let waiting_since = std::time::Instant::now();
    let expired = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                ARM_RECEIVE,
                json!({"targetRef":expired,"startEventSeq":cursor(fixture,&raw,&session).await}),
            ),
        )
        .await;
    wait_for_arming(fixture, &expired.operation_id).await;
    let expired = fixture
        .wait_with_budget(client, &expired.operation_id, Duration::from_secs(70))
        .await;
    assert_eq!(expired.state, OperationState::Succeeded, "{expired:?}");
    assert!(waiting_since.elapsed() >= Duration::from_secs(60));
    assert_eq!(
        fixture.result_on_raw(client, &raw, &expired).await,
        json!({"outcome":"failed","errorCode":"ZMODEM_ARM_EXPIRED"})
    );
    assert!(!expired_path.exists());
    assert!(!has_pending_file(root, ".zmodem-pending-"));
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 6);
    eprintln!(
        "zmodem_auto_native archive={archive:?} historical_rx_ignored=true tx_ignored=true bad_crc_ignored=true no_idle_lease=true raw_send_while_armed=true split_trigger=true saved_bytes=4 same_operation=true one_shot=true cancel_ended_wait=true actual_expiry_seconds={} expiry_without_tx=true",
        waiting_since.elapsed().as_secs()
    );
}

async fn wait_for_arming(fixture: &Fixture, id: &Id) {
    timeout(Duration::from_secs(4), async {
        loop {
            let QueryResult::Operation(value) = fixture
                .query(
                    &fixture.client,
                    &fixture.target,
                    "operation.get",
                    json!({"operationId":id}),
                )
                .await
            else {
                panic!("Expected armed operation")
            };
            assert!(
                !value.operation.state.is_terminal(),
                "Arming ended early: {value:?}"
            );
            if value.operation.state == OperationState::Running {
                assert!(value.operation.progress.is_none());
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("Operation entered its waiting phase");
}

async fn exercise(fixture: &Fixture, peer: &Peer) {
    let client = &fixture.client;
    let (operator, session, archive) = open_protocol_session(fixture).await;
    let raw = client.connect_raw().await.unwrap();
    let root = fixture.dir.path();
    let bytes: Vec<u8> = (0..1025).map(|offset| (offset * 97) as u8).collect();
    let source = root.join("zmodem-source.bin");
    std::fs::write(&source, &bytes).unwrap();
    let source = register(fixture, &operator, &source, "read_file", "content.read").await;
    let outgoing = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                SEND,
                json!({
                    "sourceRef": source,
                    "name": "payload.bin",
                    "startEventSeq": cursor(fixture, &raw, &session).await,
                }),
            ),
        )
        .await;
    assert_eq!(peer.received(0).await, hex_header(0, 0));
    peer.send(hex_header(1, READINESS));
    check_header(&peer.received(1).await, 4, BINARY);
    check_packet(&peer.received(2).await, &metadata(bytes.len()));
    peer.send(hex_header(13, 512));
    assert_eq!(peer.received(3).await, hex_header(13, crc32(&bytes[..512])));
    peer.send(hex_header(9, 512));
    check_header(&peer.received(4).await, 10, 512);
    check_packet(&peer.received(5).await, &bytes[512..]);
    peer.send(hex_header(3, 1025));
    assert_eq!(peer.received(6).await, hex_header(11, 1025));
    peer.send(hex_header(1, READINESS));
    assert_eq!(peer.received(7).await, hex_header(8, 0));
    peer.send(hex_header(8, 0));
    assert_eq!(peer.received(8).await, b"OO");
    let sent = fixture.wait(client, &outgoing.operation_id).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &sent).await,
        json!({"outcome":"completed","name":"payload.bin","dataBytes":"1025","resumedFrom":"512"})
    );

    let prefix_path = root.join("zmodem-prefix.bin");
    std::fs::write(&prefix_path, &bytes[..512]).unwrap();
    let prefix = register(
        fixture,
        &operator,
        &prefix_path,
        "read_file",
        "content.read",
    )
    .await;
    let resumed_path = root.join("zmodem-received.bin");
    let resumed = register(
        fixture,
        &operator,
        &resumed_path,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let receive = fixture.invoke(
        client,
        fixture.call(client, &session, RECEIVE, json!({
            "targetRef":resumed, "prefixRef":prefix, "startEventSeq":cursor(fixture,&raw,&session).await,
        })),
    ).await;
    assert_eq!(peer.received(9).await, hex_header(1, READINESS));
    peer.send(offer(bytes.len()));
    assert_eq!(peer.received(10).await, hex_header(13, 512));
    peer.send(hex_header(13, crc32(&bytes[..512])));
    assert_eq!(peer.received(11).await, hex_header(9, 512));
    assert!(has_pending_file(root, ".zmodem-pending-"));
    assert!(!resumed_path.exists());
    peer.send(data_frame(512, &bytes[512..]));
    assert_eq!(peer.received(12).await, hex_header(3, 1025));
    peer.send(hex_header(11, 1025));
    assert_eq!(peer.received(13).await, hex_header(1, READINESS));
    assert_eq!(std::fs::read(&resumed_path).unwrap(), bytes);
    assert_eq!(std::fs::read(&prefix_path).unwrap(), bytes[..512]);
    peer.send(hex_header(8, 0));
    assert_eq!(peer.received(14).await, hex_header(8, 0));
    peer.send(*b"OO");
    let received = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
    let report = fixture.result_on_raw(client, &raw, &received).await;
    assert_eq!(report["outcome"], "completed");
    assert_eq!(report["resumedFrom"], "512");
    assert_eq!(report["dataBytes"], "1025");
    assert!(report["fileId"].is_string());

    let fallback_path = root.join("zmodem-received-from-zero.bin");
    let fallback = register(
        fixture,
        &operator,
        &fallback_path,
        "capture_target",
        "workspace.modify",
    )
    .await;
    let repaired = fixture.invoke(
        client,
        fixture.call(client, &session, RECEIVE, json!({
            "targetRef":fallback, "prefixRef":prefix, "startEventSeq":cursor(fixture,&raw,&session).await,
        })),
    ).await;
    assert_eq!(peer.received(15).await, hex_header(1, READINESS));
    peer.send(offer(bytes.len()));
    assert_eq!(peer.received(16).await, hex_header(13, 512));
    peer.send(hex_header(13, crc32(&bytes[..512]) ^ 1));
    assert_eq!(peer.received(17).await, hex_header(9, 0));
    peer.send(data_frame(0, &bytes[..1024]));
    assert_eq!(peer.received(18).await, hex_header(3, 1024));
    peer.send(data_frame(1024, &bytes[1024..]));
    assert_eq!(peer.received(19).await, hex_header(3, 1025));
    peer.send(hex_header(11, 1025));
    assert_eq!(peer.received(20).await, hex_header(1, READINESS));
    assert_eq!(std::fs::read(&fallback_path).unwrap(), bytes);
    peer.send(hex_header(8, 0));
    assert_eq!(peer.received(21).await, hex_header(8, 0));
    peer.send(*b"OO");
    let repaired = fixture.wait(client, &repaired.operation_id).await;
    assert_eq!(repaired.state, OperationState::Succeeded, "{repaired:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &repaired).await["resumedFrom"],
        "0"
    );

    let stopped_path = root.join("zmodem-stopped.bin");
    let stopped = register(
        fixture,
        &operator,
        &stopped_path,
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
                    "targetRef":stopped, "startEventSeq":cursor(fixture,&raw,&session).await,
                }),
            ),
        )
        .await;
    assert_eq!(peer.received(22).await, hex_header(1, READINESS));
    peer.send(offer(bytes.len()));
    assert_eq!(peer.received(23).await, hex_header(9, 0));
    peer.send(data_frame(0, &bytes[..64]));
    assert_eq!(peer.received(24).await, hex_header(3, 64));
    assert!(has_pending_file(root, ".zmodem-pending-"));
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
    assert_eq!(
        fixture.wait(client, &stop.operation_id).await.state,
        OperationState::Succeeded
    );
    let cancelled = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(cancelled.state, OperationState::Cancelled, "{cancelled:?}");
    assert!(!stopped_path.exists());
    assert!(!has_pending_file(root, ".zmodem-pending-"));
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 25);
    eprintln!(
        "zmodem_native archive={archive:?} bytes=1025 tx_resume=512 rx_resume=512 bad_prefix_offset=0 source_preserved=true published_before_ack=true cancel_removed_partial=true"
    );
}

fn metadata(length: usize) -> Vec<u8> {
    format!("payload.bin\0{length}\0").into_bytes()
}

fn offer(length: usize) -> Vec<u8> {
    let mut bytes = binary_header(4, BINARY);
    bytes.extend_from_slice(&binary_packet(&metadata(length)));
    bytes
}

fn data_frame(offset: u32, data: &[u8]) -> Vec<u8> {
    let mut bytes = binary_header(10, offset);
    bytes.extend_from_slice(&binary_packet(data));
    bytes
}

fn header_bytes(kind: u8, value: u32) -> [u8; 5] {
    let [a, b, c, d] = value.to_le_bytes();
    [kind, a, b, c, d]
}

fn hex_header(kind: u8, value: u32) -> Vec<u8> {
    use std::fmt::Write;
    let data = header_bytes(kind, value);
    let mut value = "**\u{18}B".to_owned();
    for byte in data.into_iter().chain(crc16(&data).to_be_bytes()) {
        write!(value, "{byte:02x}").unwrap();
    }
    value.push_str("\r\n");
    if !matches!(kind, 3 | 8) {
        value.push('\u{11}');
    }
    value.into_bytes()
}

fn binary_header(kind: u8, value: u32) -> Vec<u8> {
    let data = header_bytes(kind, value);
    let mut output = vec![0x2a, 0x18, 0x43];
    for byte in data.into_iter().chain(crc32(&data).to_le_bytes()) {
        quote(&mut output, byte);
    }
    output
}

fn binary_packet(bytes: &[u8]) -> Vec<u8> {
    let mut output = Vec::new();
    for byte in bytes.iter().copied() {
        quote(&mut output, byte);
    }
    output.extend_from_slice(&[0x18, WAIT_FOR_ACK]);
    let covered: Vec<_> = bytes.iter().copied().chain([WAIT_FOR_ACK]).collect();
    for byte in crc32(&covered).to_le_bytes() {
        quote(&mut output, byte);
    }
    output.push(0x11);
    output
}

fn quote(output: &mut Vec<u8>, byte: u8) {
    if matches!(byte, 0x10 | 0x11 | 0x13 | 0x18 | 0x90 | 0x91 | 0x93) {
        output.extend_from_slice(&[0x18, byte ^ 0x40]);
    } else {
        output.push(byte);
    }
}

fn decoded(wire: &mut impl Iterator<Item = u8>) -> (u8, bool) {
    let first = wire.next().expect("Missing wire byte");
    if first != 0x18 {
        return (first, false);
    }
    match wire.next().expect("Missing escaped wire byte") {
        code @ 0x68..=0x6b => (code, true),
        0x6c => (0x7f, false),
        0x6d => (0xff, false),
        code if code & 0x60 == 0x40 => (code ^ 0x40, false),
        code => panic!("Unexpected escape {code:#x}"),
    }
}

fn check_header(wire: &[u8], kind: u8, value: u32) {
    assert!(wire.starts_with(&[0x2a, 0x18, 0x43]));
    let mut wire = wire[3..].iter().copied();
    let bytes = header_bytes(kind, value);
    for byte in bytes.into_iter().chain(crc32(&bytes).to_le_bytes()) {
        assert_eq!(decoded(&mut wire), (byte, false));
    }
    assert_eq!(wire.next(), None);
}

fn check_packet(wire: &[u8], bytes: &[u8]) {
    let mut wire = wire.iter().copied();
    for byte in bytes.iter().copied() {
        assert_eq!(decoded(&mut wire), (byte, false));
    }
    assert_eq!(decoded(&mut wire), (WAIT_FOR_ACK, true));
    let covered: Vec<_> = bytes.iter().copied().chain([WAIT_FOR_ACK]).collect();
    for byte in crc32(&covered).to_le_bytes() {
        assert_eq!(decoded(&mut wire), (byte, false));
    }
    assert_eq!(wire.next(), Some(0x11));
    assert_eq!(wire.next(), None);
}

fn crc16(bytes: &[u8]) -> u16 {
    let mut remainder = 0u16;
    for &byte in bytes {
        remainder ^= u16::from(byte) << 8;
        for _ in 0..8 {
            let subtract = remainder & 0x8000 != 0;
            remainder <<= 1;
            if subtract {
                remainder ^= 0x1021;
            }
        }
    }
    remainder
}

fn crc32(bytes: &[u8]) -> u32 {
    let mut remainder = u32::MAX;
    for &byte in bytes {
        remainder ^= u32::from(byte);
        for _ in 0..8 {
            let subtract = remainder & 1 != 0;
            remainder >>= 1;
            if subtract {
                remainder ^= 0xedb8_8320;
            }
        }
    }
    !remainder
}
