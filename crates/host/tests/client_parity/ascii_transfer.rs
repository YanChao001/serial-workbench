//! Signed ASCII action checked against independent bytes at the stream backend.
use super::{
    xmodem::{Peer, open_protocol_session, register},
    *,
};
use futures_util::FutureExt;
use std::time::Instant;
use support::node_host_actions::Fixture;

const SEND: &str = "swb.builtin.file-protocol.ascii-send";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_ascii_normalizes_and_paces_writes_and_cancels_at_line_boundary() {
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
    let source = fixture.dir.path().join("ascii-peer.txt");
    std::fs::write(&source, b"A\r\nB\rC\nD").unwrap();
    let reference = register(fixture, &operator, &source, "read_file", "content.read").await;
    let parameters = json!({
        "sourceRef": reference, "lineEnding": "lf", "bytesPerSecond": "100",
        "interLineMs": "500"
    });
    let mut outside_limits = parameters.clone();
    outside_limits["bytesPerSecond"] = json!("0");
    let rejected = client
        .request(RpcRequest::Invoke(fixture.call(
            client,
            &session,
            SEND,
            outside_limits,
        )))
        .await
        .unwrap();
    assert!(
        matches!(&rejected, RpcReply::Failure { error, .. } if error.code == "INVALID_ARGUMENT"),
        "{rejected:?}"
    );
    assert!(peer.probe.writes.lock().unwrap().is_empty());

    let operation = fixture
        .invoke(
            client,
            fixture.call(client, &session, SEND, parameters.clone()),
        )
        .await;
    assert_eq!(peer.received(0).await, b"A\n");
    let first = Instant::now();
    assert_eq!(peer.received(1).await, b"B\n");
    let observed_spacing = first.elapsed();
    assert!(
        observed_spacing >= Duration::from_millis(410),
        "{observed_spacing:?}"
    );
    assert_eq!(peer.received(2).await, b"C\n");
    assert_eq!(peer.received(3).await, b"D");
    let settled = fixture.wait(client, &operation.operation_id).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &settled).await,
        json!({"outcome":"completed","dataBytes":"7","peerAcknowledged":false})
    );

    let invalid = fixture.dir.path().join("ascii-with-high-byte.txt");
    std::fs::write(&invalid, b"Y\nQ\x80N").unwrap();
    let invalid = register(fixture, &operator, &invalid, "read_file", "content.read").await;
    let mut invalid_parameters = parameters.clone();
    invalid_parameters["lineEnding"] = json!("crlf");
    invalid_parameters["sourceRef"] = json!(invalid);
    let operation = fixture
        .invoke(
            client,
            fixture.call(client, &session, SEND, invalid_parameters),
        )
        .await;
    assert_eq!(peer.received(4).await, b"Y\r\n");
    let settled = fixture.wait(client, &operation.operation_id).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &settled).await,
        json!({"outcome":"failed","errorCode":"ASCII_NON_ASCII","dataBytes":"3",
               "sourceOffset":"3","peerAcknowledged":false})
    );
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 5);

    let mut slow = parameters;
    slow["interLineMs"] = json!("5000");
    let operation = fixture
        .invoke(client, fixture.call(client, &session, SEND, slow))
        .await;
    assert_eq!(peer.received(5).await, b"A\n");
    let stop_target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: operation.operation_id.clone(),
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
    let settled = fixture.wait(client, &operation.operation_id).await;
    assert_eq!(settled.state, OperationState::Cancelled, "{settled:?}");
    let followup = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &session,
                "session.tx",
                json!({
                    "bytesBase64":"UQ==","writeWaitMs":"1000","queueWaitMs":"1000"
                }),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(client, &followup.operation_id).await.state,
        OperationState::Succeeded
    );
    assert_eq!(peer.received(6).await, b"Q");
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 7);
    println!(
        "ascii_file archive={} peer_bytes=7 spacing_ms={} rejected_source_offset=3 cancelled_prefix_bytes=2",
        archive.unwrap(),
        observed_spacing.as_millis()
    );
}
