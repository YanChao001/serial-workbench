//! Independent short-packet peer for the signed Kermit tasks.
use super::{
    xmodem::{Peer, cursor, has_pending_file, open_protocol_session, register},
    *,
};
use futures_util::FutureExt;
use sha2::{Digest as _, Sha256};
use support::node_host_actions::Fixture;

const SEND: &str = "swb.builtin.file-protocol.kermit-send";
const RECEIVE: &str = "swb.builtin.file-protocol.kermit-receive";
const VERIFY: &str = "swb.builtin.file-protocol.verify-readback";
const VERIFY_RETRY: &str = "swb.builtin.file-protocol.verify-readback-retry";
const SDK_PACKAGE: &str = "swb.reference.transfer-verification";
const SDK_COMPARE: &str = "swb.reference.transfer-verification.compare";
const SDK_RETRY: &str = "swb.reference.transfer-verification.retry";
const DATA: &[u8] = &[0, 10, 35, 38, 128, 255];
const QUOTED: &[u8] = b"#@#J###&&#@&#?";
const SETTINGS: &[u8] = b"~% @-#&1  ";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_kermit_confirms_peer_bytes_and_publishes_only_the_selected_target() {
    let peer = Peer::new();
    let fixture = Fixture::connected_with_bundled_packages_on(
        vec!["device.modify".into(), "metadata.read".into()],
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
    let grant = fixture
        .invoke(
            &operator,
            fixture.call(
                &operator,
                &fixture.target,
                "auth.authorize",
                json!({
                    "clientId": client.attachment().client_id,
                    "permissions": ["content.read"],
                    "targets": [&session],
                }),
            ),
        )
        .await;
    let grant = fixture.wait(&operator, &grant.operation_id).await;
    assert_eq!(grant.state, OperationState::Succeeded, "{grant:?}");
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
    let waiting_for_peer = fixture
        .query(
            client,
            &fixture.target,
            "operation.get",
            json!({"operationId":receive.operation_id}),
        )
        .await;
    assert!(matches!(waiting_for_peer, QueryResult::Operation(value)
        if value.operation.state == OperationState::Running
            && value.operation.result.is_none()
            && value.operation.reveal_target.result_ref.is_none()));
    peer.send(packet(4, b'B', b""));
    assert_eq!(peer.received(index + 6).await, packet(4, b'Y', b""));
    let received = fixture.wait(client, &receive.operation_id).await;
    assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
    let result = fixture.result_on_raw(client, &raw, &received).await;
    assert_eq!(result["name"], "../untrusted.bin");
    assert_eq!(result["dataBytes"], "6");
    let saved = ObjectRef {
        kind: ResourceKind::try_from("file").unwrap(),
        id: Id::try_from(result["fileId"].as_str().unwrap()).unwrap(),
        host_id: session.host_id.clone(),
        revision: Some(1.into()),
    };
    let denied = raw
        .request(RpcRequest::Query(fixture.query_call(
            client,
            &Target {
                kind: saved.kind.clone(),
                id: saved.id.clone(),
                ..fixture.target.clone()
            },
            "file.read",
            json!({"fileRef":saved,"offset":"0","maxBytes":"6"}),
        )))
        .await
        .unwrap();
    assert!(matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"));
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

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires SWB_NODE_RUNTIME_TEST_ROOT pointing to a prepared native distribution"]
async fn native_node_builtin_readback_compares_and_retries_only_the_current_named_file() {
    let peer = Peer::new();
    let fixture = Fixture::connected_with_bundled_packages_on(
        vec!["device.modify".into(), "metadata.read".into()],
        support::scripted_opener(peer.probe.clone(), Arc::new(support::ManualClock(0.into()))),
    )
    .await;
    let checked = std::panic::AssertUnwindSafe(exercise_readback(&fixture, &peer, None))
        .catch_unwind()
        .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires the compiled public SDK example and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_market_readback_uses_signed_child_actions_for_the_original_caller() {
    let peer = Peer::new();
    let fixture = Fixture::connected_with_bundled_packages_on(
        vec![
            "device.modify".into(),
            "metadata.read".into(),
            "plugins.manage".into(),
        ],
        support::scripted_opener(peer.probe.clone(), Arc::new(support::ManualClock(0.into()))),
    )
    .await;
    let checked = std::panic::AssertUnwindSafe(async {
        let archive = install_sdk_reference(&fixture).await;
        exercise_readback(&fixture, &peer, Some(archive)).await;
    })
    .catch_unwind()
    .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

async fn install_sdk_reference(fixture: &Fixture) -> Digest {
    use support::node_package::{archive, with_metadata};
    fixture.approve_test_source().await;
    let compiled = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../.cache/plugin-sdk/examples/reference-transfer-verification/main.js");
    let files = std::collections::BTreeMap::from([
        ("dist/main.mjs".into(), std::fs::read(compiled).expect("Compile the SDK reference")),
        ("manifest.json".into(), include_bytes!("../../../../packages/plugin-sdk/examples/reference-transfer-verification/manifest.json").to_vec()),
        ("LICENSE".into(), include_bytes!("../../../../LICENSE").to_vec()),
        ("NOTICE".into(), include_bytes!("../../../../NOTICE").to_vec()),
    ]);
    let path = fixture.dir.path().join("signed-transfer-verification.zip");
    std::fs::write(&path, archive(&with_metadata(files, true))).unwrap();
    let archive_ref = register(fixture, &fixture.user, &path, "read_file", "content.read").await;
    let QueryResult::NodePackages(packages) = fixture
        .query(
            &fixture.client,
            &fixture.target,
            "node.packages.list",
            json!({}),
        )
        .await
    else {
        panic!("Expected the bundled package registry revision");
    };
    let installed = fixture
        .mutate(
            &fixture.client,
            "node.packages.install",
            json!({"archiveRef":archive_ref, "source":{"kind":"trusted", "source":"test-source", "keyId":"test-key"}}),
            packages.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageInstalled(installation)) = installed.result else {
        panic!("Expected the signed SDK package: {installed:?}");
    };
    let package = installation.package;
    assert_eq!(package.id.as_str(), SDK_PACKAGE);
    assert!(package.source_verified && !package.enabled && !package.execution_approved);
    let mut identity = json!({"id":package.id, "archiveSha256":package.archive_sha256});
    let trusted = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            installation.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = trusted.result else {
        panic!("Expected explicit execution trust for the SDK package: {trusted:?}");
    };
    identity["enabled"] = json!(true);
    let enabled = fixture
        .mutate(
            &fixture.client,
            "node.packages.setEnabled",
            identity,
            trusted.revision.get(),
        )
        .await;
    assert_eq!(enabled.state, OperationState::Succeeded, "{enabled:?}");
    timeout(Duration::from_secs(12), async {
        loop {
            let result = fixture
                .query(
                    &fixture.client,
                    &fixture.target,
                    "node.packages.runtime",
                    json!({"id":package.id}),
                )
                .await;
            if let QueryResult::NodePackageRuntime(status) = result
                && status.phase == NodePackageRuntimePhase::Active
            {
                assert_eq!(
                    status.archive_sha256.as_ref(),
                    Some(&package.archive_sha256)
                );
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("Signed SDK package failed to start");
    package.archive_sha256
}

async fn readback_report(
    fixture: &Fixture,
    raw: &serial_workbench_client::RawConnection,
    operation: &Operation,
) -> Value {
    let client = &fixture.client;
    let result = fixture.result_on_raw(client, raw, operation).await;
    let builtin_action = match operation.action_id.as_str() {
        SDK_COMPARE => VERIFY,
        SDK_RETRY => VERIFY_RETRY,
        _ => return result,
    };
    assert_eq!(result["state"], "succeeded", "{result}");
    let lookup = fixture
        .query(
            client,
            &fixture.target,
            "operation.get",
            json!({"operationId":result["childOperationId"]}),
        )
        .await;
    let QueryResult::Operation(child) = lookup else {
        panic!("Expected the actual signed child operation");
    };
    let child = child.operation;
    assert_eq!(child.actor_id, operation.actor_id);
    assert_eq!(child.target, operation.target);
    assert_eq!(child.action_id.as_str(), builtin_action);
    assert_eq!(child.root_operation_id, operation.operation_id);
    assert!(
        matches!(&child.admission, Admission::Child { parent_operation_id, .. }
        if parent_operation_id == &operation.operation_id)
    );
    assert!(
        matches!(&child.result, Some(ActionResult::Reference(reference))
        if json!(reference.result_ref) == result["resultRef"])
    );
    fixture.result_on_raw(client, raw, &child).await
}

async fn exercise_readback(fixture: &Fixture, peer: &Peer, sdk_archive: Option<Digest>) {
    let client = &fixture.client;
    let (operator, session, archive) = open_protocol_session(fixture).await;
    grant_readback_content(fixture, &operator, &session).await;
    let raw = client.connect_raw().await.unwrap();
    let root = fixture.dir.path();
    let source_path = root.join("verified-source.bin");
    std::fs::write(&source_path, DATA).unwrap();
    let source = register(
        fixture,
        &operator,
        &source_path,
        "read_file",
        "content.read",
    )
    .await;
    let send_call = fixture.call(client, &session, SEND, json!({
        "sourceRef":source,"name":"SOURCE.BIN","startEventSeq":cursor(fixture,&raw,&session).await,
    }));
    let operation = fixture.invoke(client, send_call).await;
    for (index, kind, bytes) in [
        (0, b'S', SETTINGS),
        (1, b'F', b"SOURCE.BIN"),
        (2, b'D', QUOTED),
        (3, b'Z', b""),
        (4, b'B', b""),
    ] {
        assert_eq!(peer.received(index).await, packet(index as u8, kind, bytes));
        peer.send(packet(
            index as u8,
            b'Y',
            if index == 0 { SETTINGS } else { b"" },
        ));
    }
    let sent = fixture.wait(client, &operation.operation_id).await;
    assert_eq!(sent.state, OperationState::Succeeded, "{sent:?}");
    let complete_send = fixture.result_on_raw(client, &raw, &sent).await;
    assert_eq!(complete_send["peerAcknowledged"], true);

    let mut sample_ids = Vec::new();
    let (compare_action, retry_action) = if sdk_archive.is_some() {
        (SDK_COMPARE, SDK_RETRY)
    } else {
        (VERIFY, VERIFY_RETRY)
    };
    for (readback_index, body) in [QUOTED, b"#A#J###&&#@&#?", QUOTED].into_iter().enumerate() {
        let before_receive = peer.probe.writes.lock().unwrap().len();
        let output = root.join(format!("verified-readback-{readback_index}.bin"));
        let target = register(
            fixture,
            &operator,
            &output,
            "capture_target",
            "workspace.modify",
        )
        .await;
        let target_authority = Target {
            host_id: target.host_id.clone(),
            kind: target.kind.clone(),
            id: target.id.clone(),
            session_id: None,
            session_epoch: None,
        };
        grant_readback_content(fixture, &operator, &target_authority).await;
        let call = fixture.call(
            client,
            &session,
            RECEIVE,
            json!({
                "targetRef":target,"startEventSeq":cursor(fixture,&raw,&session).await,
            }),
        );
        let receive = fixture.invoke(client, call).await;
        for (index, kind, bytes) in [
            (0, b'S', SETTINGS),
            (1, b'F', b"SOURCE.BIN"),
            (2, b'D', body),
            (3, b'Z', b""),
            (4, b'B', b""),
        ] {
            peer.send(packet(index as u8, kind, bytes));
            assert_eq!(
                peer.received(before_receive + index).await,
                packet(index as u8, b'Y', if index == 0 { SETTINGS } else { b"" })
            );
        }
        let received = fixture.wait(client, &receive.operation_id).await;
        assert_eq!(received.state, OperationState::Succeeded, "{received:?}");
        let params = json!({
            "sendOperationId":sent.operation_id,
            "readbackOperationId":received.operation_id,
            "algorithm":"sha256",
        });
        revoke_readback_content(fixture, &operator, &target_authority).await;
        let request = RpcRequest::Invoke(fixture.call(client, &session, VERIFY, params.clone()));
        let denied = client.request(request).await.unwrap();
        assert!(
            matches!(&denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED"),
            "Verification must enforce the readback file grant: {denied:?}"
        );
        if sdk_archive.is_some() {
            let denied = fixture
                .invoke(
                    client,
                    fixture.call(client, &session, SDK_COMPARE, params.clone()),
                )
                .await;
            let denied = fixture.wait(client, &denied.operation_id).await;
            assert_eq!(denied.state, OperationState::Succeeded, "{denied:?}");
            assert_eq!(
                fixture.result_on_raw(client, &raw, &denied).await,
                json!({"errorCode":"PERMISSION_DENIED"})
            );
        }
        grant_readback_content(fixture, &operator, &target_authority).await;
        let verification = fixture
            .invoke(
                client,
                fixture.call(client, &session, compare_action, params.clone()),
            )
            .await;
        let done = fixture.wait(client, &verification.operation_id).await;
        assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
        let result = readback_report(fixture, &raw, &done).await;
        let expected = if readback_index == 1 {
            "mismatch"
        } else {
            "matched"
        };
        assert_eq!(
            result,
            json!({
                "outcome":expected,
                "algorithm":"sha256",
                "sendOperationId":sent.operation_id,
                "readbackOperationId":received.operation_id,
                "offset":"0",
                "original":{"bytes":"6","digest":format!("{:x}", Sha256::digest(DATA))},
                "readback":{"bytes":"6","digest":format!("{:x}", Sha256::digest(std::fs::read(output).unwrap()))},
            })
        );
        let before_retry = before_receive + 5;
        assert_eq!(peer.probe.writes.lock().unwrap().len(), before_retry);
        if sdk_archive.is_some() && readback_index == 0 {
            let forwarded = fixture.result_on_raw(client, &raw, &done).await;
            revoke_readback_content(fixture, &operator, &target_authority).await;
            let denied = client
                .request(RpcRequest::Query(fixture.query_call(
                    client,
                    &fixture.target,
                    "operation.get",
                    json!({"operationId":forwarded["childOperationId"]}),
                )))
                .await
                .unwrap();
            assert!(
                matches!(denied, RpcReply::Failure { error, .. } if error.code == "PERMISSION_DENIED")
            );
            grant_readback_content(fixture, &operator, &target_authority).await;
        }
        if readback_index == 0 {
            let retry = fixture
                .invoke(
                    client,
                    fixture.call(
                        client,
                        &session,
                        retry_action,
                        json!({"comparison":params,"overwriteName":"SOURCE.BIN"}),
                    ),
                )
                .await;
            let done = fixture.wait(client, &retry.operation_id).await;
            assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
            assert_eq!(
                readback_report(fixture, &raw, &done).await,
                json!({"comparison":result,"retry":{"kind":"not_needed"}})
            );
            assert_eq!(peer.probe.writes.lock().unwrap().len(), before_retry);
        } else if readback_index == 1 {
            let wrong_name = client
                .request(RpcRequest::Invoke(fixture.call(
                    client,
                    &session,
                    VERIFY_RETRY,
                    json!({"comparison":params,"overwriteName":"OTHER.BIN"}),
                )))
                .await
                .unwrap();
            assert!(
                matches!(wrong_name, RpcReply::Failure { error, .. } if error.code == "READBACK_RETRY_UNAVAILABLE")
            );
            assert_eq!(peer.probe.writes.lock().unwrap().len(), before_retry);
            let retry_params = json!({"comparison":params,"overwriteName":"SOURCE.BIN"});
            let retry = fixture
                .invoke(
                    client,
                    fixture.call(client, &session, retry_action, retry_params.clone()),
                )
                .await;
            for (index, kind, bytes) in [
                (0, b'S', SETTINGS),
                (1, b'F', b"SOURCE.BIN"),
                (2, b'D', QUOTED),
                (3, b'Z', b""),
                (4, b'B', b""),
            ] {
                assert_eq!(
                    peer.received(before_retry + index).await,
                    packet(index as u8, kind, bytes)
                );
                if kind == b'B' {
                    let running = fixture
                        .query(
                            client,
                            &fixture.target,
                            "operation.get",
                            json!({"operationId":retry.operation_id}),
                        )
                        .await;
                    assert!(matches!(running, QueryResult::Operation(value)
                        if value.operation.state == OperationState::Running));
                }
                peer.send(packet(
                    index as u8,
                    b'Y',
                    if index == 0 { SETTINGS } else { b"" },
                ));
            }
            let done = fixture.wait(client, &retry.operation_id).await;
            assert_eq!(done.state, OperationState::Succeeded, "{done:?}");
            assert_eq!(
                readback_report(fixture, &raw, &done).await,
                json!({"comparison":result,"retry":{"kind":"acknowledged","bytes":"6"}})
            );
            let stale = fixture
                .invoke(
                    client,
                    fixture.call(client, &session, retry_action, retry_params),
                )
                .await;
            let stale = fixture.wait(client, &stale.operation_id).await;
            assert_eq!(stale.state, OperationState::Succeeded, "{stale:?}");
            assert_eq!(
                readback_report(fixture, &raw, &stale).await,
                json!({"comparison":result,"retry":{"kind":"blocked"}})
            );
            assert_eq!(peer.probe.writes.lock().unwrap().len(), before_retry + 5);
        }
        sample_ids.push(received.operation_id);
    }

    let reversed = client.request(RpcRequest::Invoke(fixture.call(
        client, &session, VERIFY,
        json!({"sendOperationId":sample_ids[0],"readbackOperationId":sent.operation_id,"algorithm":"md5"}),
    ))).await.unwrap();
    assert!(
        matches!(reversed, RpcReply::Failure{error,..} if error.code == "READBACK_EVIDENCE_UNAVAILABLE")
    );
    if let Some(sdk_archive) = sdk_archive {
        let reversed = fixture.invoke(client, fixture.call(client, &session, SDK_COMPARE,
            json!({"sendOperationId":sample_ids[0],"readbackOperationId":sent.operation_id,"algorithm":"md5"}),
        )).await;
        let reversed = fixture.wait(client, &reversed.operation_id).await;
        assert_eq!(
            fixture.result_on_raw(client, &raw, &reversed).await,
            json!({"errorCode":"READBACK_EVIDENCE_UNAVAILABLE"})
        );
        println!(
            "sdk_readback signed_archive={sdk_archive} same_actor_child=true denied_file_scope=true settled_report_revoked=true reversed_evidence_denied=true retry_bytes=6"
        );
    }
    std::fs::write(source_path, b"change").unwrap();
    let changed = fixture.invoke(client, fixture.call(client, &session, VERIFY,
        json!({"sendOperationId":sent.operation_id,"readbackOperationId":sample_ids[0],"algorithm":"crc32"}),
    )).await;
    let changed = fixture.wait(client, &changed.operation_id).await;
    assert_ne!(changed.state, OperationState::Succeeded);
    assert!(changed.result.is_none());
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 25);
    println!(
        "kermit_readback archive={} matched=6 mismatched=6 retry_bytes=6 fresh_readback_bytes=6 source_revision_checked=true denied_file_scope=true wrong_name_denied=true stale_retry_blocked=true",
        archive.unwrap()
    );
}

async fn grant_readback_content(fixture: &Fixture, operator: &HostClient, target: &Target) {
    let grant = fixture
        .invoke(
            operator,
            fixture.call(
                operator,
                &fixture.target,
                "auth.authorize",
                json!({
                    "clientId":fixture.client.attachment().client_id,
                    "permissions":["content.read"],
                    "targets":[target],
                }),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(operator, &grant.operation_id).await.state,
        OperationState::Succeeded
    );
}

async fn revoke_readback_content(fixture: &Fixture, operator: &HostClient, target: &Target) {
    let revocation = fixture
        .invoke(
            operator,
            fixture.call(
                operator,
                &fixture.target,
                "auth.revoke",
                json!({
                    "actorId":fixture.client.attachment().actor_id,
                    "permissions":["content.read"],
                    "targets":[target],
                }),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(operator, &revocation.operation_id).await.state,
        OperationState::Succeeded
    );
}
