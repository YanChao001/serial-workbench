//! 用正式 Host IPC 和签名 Node 包验证独占、流观察和显式重启。
use super::*;
use futures_util::FutureExt;
use serial_workbench_client::RawConnection;
use support::node_host_actions::{Fixture, spec};

const ACTION: &str = "example.terminal.fileProtocol";

#[tokio::test]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_file_protocol_lease_stops_stale_tasks_and_preserves_raw_stream() {
    let markers = support::Profile::isolated("host-file-protocol-markers-");
    let mut definition = spec();
    definition.action_id = id(ACTION);
    definition.permissions = vec![
        "device.modify".into(),
        "metadata.read".into(),
        "content.read".into(),
    ];
    definition.target_kinds = vec![ResourceKind::try_from("session").unwrap()];
    let source = include_str!("file-protocol-lease.mjs").replace(
        "__TEST_MARKERS__",
        &serde_json::to_string(markers.path()).unwrap(),
    );
    let fixture = Fixture::program_with_virtual(definition, source.as_bytes()).await;
    let checked = std::panic::AssertUnwindSafe(check(&fixture, &markers))
        .catch_unwind()
        .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

async fn check(fixture: &Fixture, markers: &support::Profile) {
    let client = &fixture.client;
    let device = Target {
        kind: ResourceKind::try_from("device").unwrap(),
        id: id("virtual:echo"),
        ..fixture.target.clone()
    };
    let opened = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &device,
                "device.open",
                json!({"configuration":SerialConfiguration::default()}),
            ),
        )
        .await;
    let opened = fixture.wait(client, &opened.operation_id).await;
    let Some(ActionResult::Opened(opened)) = opened.result else {
        panic!("Expected Virtual Echo open receipt: {opened:?}");
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..fixture.target.clone()
    };
    let reader = HostClient::connect(ConnectOptions::new(
        fixture.dir.path().to_path_buf(),
        id("file-protocol-observer"),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let grant = fixture
        .invoke(
            &fixture.user,
            fixture.call(
                &fixture.user,
                &fixture.target,
                "auth.authorize",
                json!({"clientId":reader.attachment().client_id,
            "permissions":["content.read","metadata.read"],"targets":[session]}),
            ),
        )
        .await;
    let grant = fixture.wait(&fixture.user, &grant.operation_id).await;
    assert_eq!(grant.state, OperationState::Succeeded, "{grant:?}");
    let raw = reader.connect_raw().await.unwrap();
    let call = |action: &str, params| fixture.call(client, &session, action, params);
    let rejected = |request, code: &'static str| async move {
        let reply = client.request(RpcRequest::Invoke(request)).await.unwrap();
        assert!(
            matches!(&reply, RpcReply::Failure { error, .. } if error.code == code),
            "{reply:?}"
        );
    };
    rejected(
        call(
            "lease.acquire",
            json!({"kind":"file_protocol","ttlMs":"12000"}),
        ),
        "PERMISSION_DENIED",
    )
    .await;

    let loop_call = call(ACTION, json!({"value":1}));
    let waiting = fixture.invoke(client, loop_call.clone()).await;
    marker(markers.path(), "loop-ready").await;
    let owner = fixture
        .invoke(client, call(ACTION, json!({"value":2})))
        .await;
    let lease_id = marker(markers.path(), "owner-ready").await;
    rejected(
        call(
            "session.tx",
            json!({"bytesBase64":"Aw==","writeWaitMs":"1000"}),
        ),
        "FILE_PROTOCOL_CONFLICT",
    )
    .await;
    rejected(call(ACTION, json!({"value":1})), "FILE_PROTOCOL_CONFLICT").await;
    let mut forged = call(
        "session.tx",
        json!({"bytesBase64":"BA==","writeWaitMs":"1000"}),
    );
    forged.lease_id = Some(id(&lease_id));
    for forged in [
        forged,
        call("lease.renew", json!({"leaseId":lease_id,"ttlMs":"1000"})),
        call("lease.release", json!({"leaseId":lease_id})),
    ] {
        // 租约 ID 已投影给同一 actor，根任务仍须匹配。
        match client.request(RpcRequest::Invoke(forged)).await.unwrap() {
            RpcReply::Failure { error, .. } => assert_eq!(error.code, "FILE_PROTOCOL_CONFLICT"),
            reply => {
                let RpcResult::Operation(receipt) = success(reply) else {
                    panic!("Expected operation");
                };
                let settled = fixture.wait(client, &receipt.operation.operation_id).await;
                if let Some(ActionResult::Tx(receipt)) = settled.result {
                    assert_eq!(settled.state, OperationState::Interrupted);
                    assert_eq!(receipt.outcome, TxOutcome::Rejected);
                    assert_eq!(
                        receipt.backend_error.unwrap().code,
                        "FILE_PROTOCOL_CONFLICT"
                    );
                } else {
                    assert_eq!(settled.state, OperationState::Interrupted, "{settled:?}");
                    assert_eq!(settled.error.unwrap().code, "FILE_PROTOCOL_CONFLICT");
                }
            }
        }
    }
    let (rx, tx) = observed(fixture, &reader, &raw, &session, 5).await;
    assert_eq!(rx, [1, 0, 10, 10, 255]);
    assert_eq!(tx, rx);
    std::fs::write(markers.path().join("owner-go"), []).unwrap();
    let owner = fixture.wait(client, &owner.operation_id).await;
    assert_eq!(owner.state, OperationState::Succeeded, "{owner:?}");

    std::fs::write(markers.path().join("loop-go"), []).unwrap();
    let stopped = fixture.wait(client, &waiting.operation_id).await;
    assert_eq!(
        stopped.error.as_ref().map(|error| error.code.as_str()),
        Some("FILE_PROTOCOL_CONFLICT"),
        "{stopped:?}"
    );
    let replay = fixture.invoke(client, loop_call).await;
    assert_eq!(replay.operation_id, waiting.operation_id);
    let (rx, tx) = observed(fixture, &reader, &raw, &session, 5).await;
    assert_eq!(rx, [1, 0, 10, 10, 255]);
    assert_eq!(tx, rx);

    let restarted = fixture
        .invoke(client, call(ACTION, json!({"value":1})))
        .await;
    assert_ne!(restarted.operation_id, waiting.operation_id);
    let restarted = fixture.wait(client, &restarted.operation_id).await;
    assert_eq!(restarted.state, OperationState::Succeeded, "{restarted:?}");
    let (rx, tx) = observed(fixture, &reader, &raw, &session, 7).await;
    assert_eq!(rx, [1, 0, 10, 10, 255, 1, 2]);
    assert_eq!(tx, rx);

    std::fs::remove_file(markers.path().join("owner-ready")).unwrap();
    std::fs::remove_file(markers.path().join("owner-go")).unwrap();
    let cancelled_owner = fixture
        .invoke(client, call(ACTION, json!({"value":3})))
        .await;
    let cancelled_lease_id = marker(markers.path(), "owner-ready").await;
    let cancel_target = Target {
        kind: ResourceKind::try_from("operation").unwrap(),
        id: cancelled_owner.operation_id.clone(),
        ..fixture.target.clone()
    };
    let cancel = fixture
        .invoke(
            client,
            fixture.call(
                client,
                &cancel_target,
                "operation.cancel",
                json!({"reason":"user"}),
            ),
        )
        .await;
    let cancel = fixture.wait(client, &cancel.operation_id).await;
    assert_eq!(cancel.state, OperationState::Succeeded, "{cancel:?}");
    let cancelled_owner = fixture.wait(client, &cancelled_owner.operation_id).await;
    assert_eq!(
        cancelled_owner.state,
        OperationState::Cancelled,
        "{cancelled_owner:?}"
    );
    let QueryResult::Session(snapshot) = fixture
        .query(&reader, &session, "session.get", json!({}))
        .await
    else {
        panic!("Expected a session snapshot after actual cancellation");
    };
    let expired = snapshot
        .lease
        .expect("Expected the expired lease to remain visible");
    assert_eq!(expired.lease_id.as_str(), cancelled_lease_id);
    assert_eq!(expired.state, LeaseState::Expired);
    assert_eq!(snapshot.tx_gate, TxGate::Ready);
    let fresh_tx = fixture
        .invoke(
            client,
            call(
                "session.tx",
                json!({"bytesBase64":"Bg==","writeWaitMs":"1000"}),
            ),
        )
        .await;
    let fresh_tx = fixture.wait(client, &fresh_tx.operation_id).await;
    assert_eq!(fresh_tx.state, OperationState::Succeeded, "{fresh_tx:?}");
    let (rx, tx) = observed(fixture, &reader, &raw, &session, 12).await;
    assert_eq!(rx, [1, 0, 10, 10, 255, 1, 2, 0, 10, 10, 255, 6]);
    assert_eq!(tx, rx);
    eprintln!(
        "file_protocol_lease archive={} exact_bytes=000a0aff unauthorized_roots_blocked=true stale_restart_required=true cancel_expired=true observed_rx_tx=12",
        fixture.archive.as_str()
    );
}

async fn marker(root: &std::path::Path, name: &str) -> String {
    timeout(Duration::from_secs(8), async {
        loop {
            if let Ok(content) = std::fs::read_to_string(root.join(name)) {
                return content;
            }
            if let Ok(error) = std::fs::read_to_string(root.join(format!("{name}-error"))) {
                panic!("Node worker failed before {name}: {error}");
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("Node worker did not publish {name}"))
}

async fn observed(
    fixture: &Fixture,
    reader: &HostClient,
    raw: &RawConnection,
    session: &Target,
    size: usize,
) -> (Vec<u8>, Vec<u8>) {
    let mut rx = Vec::new();
    let mut tx = Vec::new();
    let mut next = U64::from(1);
    timeout(Duration::from_secs(4), async {
        loop {
            let query = fixture.query_call(
                reader,
                session,
                "stream.read",
                json!({"sessionId":session.session_id,"sessionEpoch":session.session_epoch,
                "startEventSeq":next,"maxEvents":"64","maxBytes":"8192"}),
            );
            let reply = raw.request(RpcRequest::Query(query)).await.unwrap();
            let RpcResult::Query(QueryResult::StreamRead(page)) = success(reply) else {
                panic!("Expected the independent reader's raw page");
            };
            for event in page.events {
                match event.payload {
                    RawPayload::Rx(chunk) => {
                        rx.extend(STANDARD.decode(chunk.bytes_base64.as_str()).unwrap())
                    }
                    RawPayload::Tx(receipt) if receipt.outcome == TxOutcome::Accepted => {
                        tx.extend(STANDARD.decode(receipt.bytes_base64.as_str()).unwrap());
                    }
                    _ => {}
                }
            }
            next = page.next_event_seq;
            if !page.has_more {
                if rx.len() >= size && tx.len() >= size {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        }
    })
    .await
    .unwrap_or_else(|_| {
        panic!("Expected {size} raw bytes per direction, got RX {rx:?}, TX {tx:?}")
    });
    (rx, tx)
}
