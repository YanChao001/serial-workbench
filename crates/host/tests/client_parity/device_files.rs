//! 独立 MicroPython 串流对端验证实际签名包、公开 RPC 与文件权限边界。
use super::{
    xmodem::{Peer, cursor},
    *,
};
use futures_util::FutureExt;
use support::node_host_actions::Fixture;
use support::node_package::{archive, with_metadata};

const PACKAGE: &str = "swb.reference.device-files";
const LIST: &str = "swb.reference.device-files.micropython.list";
const READ: &str = "swb.reference.device-files.micropython.read";
const CREATE: &str = "swb.reference.device-files.micropython.create";
const DELETE: &str = "swb.reference.device-files.micropython.delete";
const RAW_PROMPT: &[u8] = b"\r\nraw REPL; CTRL-B to exit\r\n>";
const FRIENDLY_PROMPT: &[u8] = b"\r\nMicroPython v1.29.0 on independent test peer\r\n>>> ";

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "Requires the bundled device-files reference and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn native_node_market_micropython_file_operations_use_an_independent_peer() {
    let peer = Peer::new();
    let fixture = Fixture::connected(
        vec![
            "plugins.manage".into(),
            "metadata.read".into(),
            "content.read".into(),
            "device.modify".into(),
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

async fn install(fixture: &Fixture) -> Digest {
    fixture.approve_test_source().await;
    let compiled =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.cache/device-files-delete/main.mjs");
    let files = std::collections::BTreeMap::from([
        (
            "dist/main.mjs".into(),
            std::fs::read(compiled).expect("Bundle the MicroPython reference"),
        ),
        (
            "manifest.json".into(),
            include_bytes!(
                "../../../../packages/plugin-sdk/examples/reference-device-files/manifest.json"
            )
            .to_vec(),
        ),
        (
            "LICENSE".into(),
            include_bytes!("../../../../LICENSE").to_vec(),
        ),
        (
            "NOTICE".into(),
            include_bytes!("../../../../NOTICE").to_vec(),
        ),
    ]);
    let path = fixture.dir.path().join("signed-device-files.zip");
    let bytes = archive(&with_metadata(files, true));
    std::fs::write(&path, &bytes).unwrap();
    let installed = fixture
        .install_archive(
            &path,
            json!({"kind":"trusted","source":"test-source","keyId":"test-key"}),
        )
        .await;
    let Some(ActionResult::NodePackageInstalled(installation)) = installed.result else {
        panic!("Expected the signed file package: {installed:?}");
    };
    let package = installation.package;
    assert_eq!(package.id.as_str(), PACKAGE);
    assert!(package.source_verified && !package.enabled && !package.execution_approved);
    let mut identity = json!({"id":package.id,"archiveSha256":package.archive_sha256});
    let trust = fixture
        .mutate(
            &fixture.user,
            "node.packages.confirmExecutionTrust",
            identity.clone(),
            installation.revision.get(),
        )
        .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = trust.result else {
        panic!("Expected independent execution trust: {trust:?}");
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
            let status = fixture
                .query(
                    &fixture.client,
                    &fixture.target,
                    "node.packages.runtime",
                    json!({"id":package.id}),
                )
                .await;
            if let QueryResult::NodePackageRuntime(value) = status
                && value.phase == NodePackageRuntimePhase::Active
            {
                assert_eq!(value.archive_sha256.as_ref(), Some(&package.archive_sha256));
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
    })
    .await
    .expect("Signed MicroPython package failed to start");
    package.archive_sha256
}

async fn exercise(fixture: &Fixture, peer: &Peer) {
    let archive = install(fixture).await;
    let client = &fixture.client;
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
                    "configuration":SerialConfiguration::default(),
                }),
            ),
        )
        .await;
    let open = fixture.wait(client, &open.operation_id).await;
    let Some(ActionResult::Opened(opened)) = open.result else {
        panic!("Expected the scripted stream: {open:?}");
    };
    let session = Target {
        kind: ResourceKind::try_from("session").unwrap(),
        id: opened.session_id.clone(),
        session_id: Some(opened.session_id),
        session_epoch: Some(opened.session_epoch),
        ..fixture.target.clone()
    };
    let raw = client.connect_raw().await.unwrap();
    let start = cursor(fixture, &raw, &session).await;
    peer.send(RAW_PROMPT);
    timeout(Duration::from_secs(3), async {
        while cursor(fixture, &raw, &session).await == start {
            tokio::time::sleep(Duration::from_millis(15)).await;
        }
    })
    .await
    .expect("The historical greeting did not reach the raw ring");
    let denied = client
        .request(RpcRequest::Invoke(fixture.call(
            client,
            &session,
            LIST,
            json!({
                "idleConfirmed":false,"path":"/flash","startEventSeq":start,"ordinal":2,"limit":2,
            }),
        )))
        .await
        .unwrap();
    assert!(matches!(denied, RpcReply::Failure { .. }));
    assert!(peer.probe.writes.lock().unwrap().is_empty());
    let listing = fixture.invoke(client, fixture.call(client, &session, LIST, json!({
        "idleConfirmed":true,"path":"/flash","startEventSeq":start,"ordinal":2,"limit":2,
    }))).await;
    assert_eq!(peer.received(0).await, [1]);
    tokio::time::sleep(Duration::from_millis(120)).await;
    assert_eq!(peer.probe.writes.lock().unwrap().len(), 1);
    peer.send(&RAW_PROMPT[..RAW_PROMPT.len() - 1]);
    peer.send(&RAW_PROMPT[RAW_PROMPT.len() - 1..]);
    let (mut next, listing_program) = command(peer, 1).await;
    assert!(listing_program.contains("os.ilistdir(p)"));
    assert!(listing_program.contains("if i >= 4"));
    peer.send(b"OKD|e6b58be8af95|-1\r\nF|612e62696e|7\r\nE|1\r\n\x04".as_slice());
    peer.send(b"\x04>".as_slice());
    assert_eq!(peer.received(next).await, [2]);
    next += 1;
    peer.send(FRIENDLY_PROMPT);
    let listing = fixture.wait(client, &listing.operation_id).await;
    assert_eq!(listing.state, OperationState::Succeeded, "{listing:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &listing).await,
        json!({
            "outcome":"completed","console":"restored","path":"/flash","nextOrdinal":4,
            "entries":[{"name":"测试","kind":"directory"},{"name":"a.bin","kind":"file","size":"7"}],
        })
    );

    let read = fixture.invoke(client, fixture.call(client, &session, READ, json!({
        "idleConfirmed":true,"path":"/flash/a.bin","startEventSeq":cursor(fixture,&raw,&session).await,
        "offset":19,"length":4,
    }))).await;
    assert_eq!(peer.received(next).await, [1]);
    peer.send(RAW_PROMPT);
    let (after_read, read_program) = command(peer, next + 1).await;
    assert!(read_program.contains("f.seek(19)") && read_program.contains("data = f.read(5)"));
    assert!(read_program.contains("2f666c6173682f612e62696e"));
    peer.send(b"O".as_slice());
    peer.send(b"K0004ff0a|1\r\n\x04\x04>".as_slice());
    assert_eq!(peer.received(after_read).await, [2]);
    next = after_read + 1;
    peer.send(FRIENDLY_PROMPT);
    let read = fixture.wait(client, &read.operation_id).await;
    assert_eq!(read.state, OperationState::Succeeded, "{read:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &read).await,
        json!({
            "outcome":"completed","console":"restored","path":"/flash/a.bin","offset":19,
            "bytesBase64":STANDARD.encode([0,4,255,10]),"hasMore":true,
        })
    );

    let create_path = "/flash/new.bin";
    for (wire, expected) in [
        (
            b"KC|4\r\n\x04\x04>".as_slice(),
            json!({"outcome":"completed","console":"restored","path":create_path,"status":"created","bytes":4}),
        ),
        (
            b"KE\r\n\x04\x04>".as_slice(),
            json!({"outcome":"completed","console":"restored","path":create_path,"status":"conflict"}),
        ),
    ] {
        let submission = fixture
            .invoke(
                client,
                fixture.call(
                    client,
                    &session,
                    CREATE,
                    json!({
                        "idleConfirmed":true,"path":create_path,
                        "startEventSeq":cursor(fixture,&raw,&session).await,
                        "bytesBase64":STANDARD.encode([0,4,255,10]),
                    }),
                ),
            )
            .await;
        assert_eq!(peer.received(next).await, [1]);
        peer.send(RAW_PROMPT);
        let (after_create, program) = command(peer, next + 1).await;
        assert!(program.contains("vfs.mount()"));
        assert!(program.contains("fs.open(relative, 'xb')"));
        assert!(program.contains("fs.open(relative, 'rb')"));
        assert!(program.contains("unhexlify('0004ff0a')"));
        assert!(!program.contains("rename") && !program.contains("remove"));
        peer.send(b"O".as_slice());
        peer.send(wire);
        assert_eq!(peer.received(after_create).await, [2]);
        next = after_create + 1;
        peer.send(FRIENDLY_PROMPT);
        let operation = fixture.wait(client, &submission.operation_id).await;
        assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
        assert_eq!(
            fixture.result_on_raw(client, &raw, &operation).await,
            expected
        );
    }

    let no_exclusive_writer = client
        .request(RpcRequest::Invoke(fixture.call(
            client,
            &session,
            DELETE,
            json!({
                "idleConfirmed":true,"path":create_path,
                "startEventSeq":cursor(fixture,&raw,&session).await,
                "confirmedPath":create_path,"soleWriterConfirmed":false,
            }),
        )))
        .await
        .unwrap();
    assert!(matches!(no_exclusive_writer, RpcReply::Failure { .. }));
    assert_eq!(peer.probe.writes.lock().unwrap().len(), next);

    let wrong_target = fixture.invoke(client, fixture.call(client, &session, DELETE, json!({
        "idleConfirmed":true,"path":create_path,"startEventSeq":cursor(fixture,&raw,&session).await,
        "confirmedPath":"/flash/other.bin","soleWriterConfirmed":true,
    }))).await;
    let wrong_target = fixture.wait(client, &wrong_target.operation_id).await;
    assert_eq!(
        wrong_target.state,
        OperationState::Failed,
        "{wrong_target:?}"
    );
    assert_eq!(peer.probe.writes.lock().unwrap().len(), next);

    for (wire, status) in [
        (b"OKD\r\n\x04\x04>".as_slice(), "deleted"),
        (b"OKM\r\n\x04\x04>".as_slice(), "missing"),
    ] {
        let deletion = fixture.invoke(client, fixture.call(client, &session, DELETE, json!({
            "idleConfirmed":true,"path":create_path,"startEventSeq":cursor(fixture,&raw,&session).await,
            "confirmedPath":create_path,"soleWriterConfirmed":true,
        }))).await;
        assert_eq!(peer.received(next).await, [1]);
        peer.send(RAW_PROMPT);
        let (after_delete, program) = command(peer, next + 1).await;
        assert_eq!(program.matches("fs.remove(relative)").count(), 1);
        assert!(program.contains("mode = fs.stat(relative)[0]"));
        assert!(program.contains("current is not fs"));
        assert!(!program.contains("rmdir") && !program.contains("rename"));
        peer.send(wire);
        assert_eq!(peer.received(after_delete).await, [2]);
        next = after_delete + 1;
        peer.send(FRIENDLY_PROMPT);
        let operation = fixture.wait(client, &deletion.operation_id).await;
        assert_eq!(operation.state, OperationState::Succeeded, "{operation:?}");
        assert_eq!(
            fixture.result_on_raw(client, &raw, &operation).await,
            json!({"outcome":"completed","console":"restored","path":create_path,"status":status}),
        );
    }

    let uncertain = fixture.invoke(client, fixture.call(client, &session, DELETE, json!({
        "idleConfirmed":true,"path":create_path,"startEventSeq":cursor(fixture,&raw,&session).await,
        "confirmedPath":create_path,"soleWriterConfirmed":true,
    }))).await;
    assert_eq!(peer.received(next).await, [1]);
    peer.send(RAW_PROMPT);
    let (after_command, _) = command(peer, next + 1).await;
    peer.send(b"NO".as_slice());
    let uncertain = fixture.wait(client, &uncertain.operation_id).await;
    assert_eq!(uncertain.state, OperationState::Succeeded, "{uncertain:?}");
    assert_eq!(
        fixture.result_on_raw(client, &raw, &uncertain).await,
        json!({
            "outcome":"failed","errorCode":"MICROPYTHON_REPL_INVALID",
            "commandStatus":"unconfirmed","console":"unconfirmed",
        })
    );
    assert_eq!(peer.probe.writes.lock().unwrap().len(), after_command);
    println!(
        "micropython_device_files archive={archive} entries=2 next_ordinal=4 bytes=0004ff0a historical_banner_ignored=true idle_required=true created_bytes=4 create_conflict=true delete_confirmed=true absent_before_retry=true sole_writer_required=true different_confirmation_no_tx=true unknown_ack_did_not_retry=true"
    );
}

async fn command(peer: &Peer, start: usize) -> (usize, String) {
    let mut program = Vec::new();
    for index in start..start + 48 {
        let bytes = peer.received(index).await;
        assert!(bytes.len() <= 256);
        assert!(!bytes.contains(&1) && !bytes.contains(&2) && !bytes.contains(&3));
        if let Some(end) = bytes.iter().position(|byte| *byte == 4) {
            assert_eq!(end + 1, bytes.len());
            program.extend_from_slice(&bytes[..end]);
            let wire = std::str::from_utf8(&program).unwrap();
            let literal = wire
                .strip_prefix("exec(")
                .and_then(|value| value.strip_suffix(", {})"))
                .unwrap();
            return (index + 1, serde_json::from_str(literal).unwrap());
        }
        program.extend_from_slice(&bytes);
    }
    panic!("Expected one bounded MicroPython command")
}
