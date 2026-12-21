//! 独立 MicroPython 串流对端验证实际签名包、公开 RPC 与文件权限边界。
use super::{
    xmodem::{Peer, cursor},
    *,
};
use futures_util::FutureExt;
use std::path::Path;
use support::node_host_actions::Fixture;
use support::node_package::{archive, with_metadata};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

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

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "Requires dist-web, Chromium, the device-files bundle and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn paired_browser_uses_signed_micropython_device_file_actions() {
    let output = PathBuf::from(
        std::env::var_os("SWB_TEST_DEVICE_FILES_BROWSER_OUTPUT")
            .expect("Paired evidence directory"),
    );
    assert!(output.is_absolute());
    std::fs::create_dir_all(&output).unwrap();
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
    let checked = std::panic::AssertUnwindSafe(exercise_browser(&fixture, &peer, &output))
        .catch_unwind()
        .await;
    let _profile = fixture.finish().await;
    if let Err(failure) = checked {
        std::panic::resume_unwind(failure);
    }
}

async fn exercise_browser(fixture: &Fixture, peer: &Peer, output: &Path) {
    let archive = install(fixture).await;
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let assets = repository
        .join("dist-web")
        .canonicalize()
        .expect("Build dist-web");
    let user = &fixture.user;
    let RpcResult::BrowserAccess(BrowserAccessResult {
        browser_access: BrowserAccessState::Pairing { entry, .. },
    }) = success(
        user.request(RpcRequest::BrowserAccess(BrowserAccessParams::Pair {
            expected_revision: None,
            assets_dir: assets.to_str().unwrap().into(),
            mode: BrowserAccessMode::Operate,
        }))
        .await
        .unwrap(),
    )
    else {
        panic!("Expected actual browser pairing");
    };
    let grant = fixture
        .invoke(
            user,
            fixture.call(
                user,
                &fixture.target,
                "auth.authorize",
                json!({
                    "clientId":entry.client_id,
                    "permissions":["metadata.read","content.read","device.modify"],
                    "targets":[fixture.target],
                }),
            ),
        )
        .await;
    assert_eq!(
        fixture.wait(user, &grant.operation_id).await.state,
        OperationState::Succeeded
    );
    let mut browser = Command::new("node")
        .arg(repository.join("e2e/paired-browser-device-files.mjs"))
        .arg(output)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let descriptor = json!({"url":entry.url,"pairingCode":entry.pairing_code});
    browser
        .stdin
        .take()
        .unwrap()
        .write_all(format!("{descriptor}\n").as_bytes())
        .await
        .unwrap();
    let mut events = BufReader::new(browser.stdout.take().unwrap()).lines();
    let ready = timeout(Duration::from_secs(75), events.next_line())
        .await
        .expect("Browser did not open the paired device files tool")
        .unwrap()
        .expect("Browser exited before the device files tool was ready");
    assert_eq!(
        serde_json::from_str::<Value>(&ready).unwrap()["stage"],
        "ready"
    );

    let steps = [
        (
            LIST,
            "os.ilistdir(p)",
            "/flash",
            "F|776176652e62696e|4\r\nE|0\r\n",
        ),
        (READ, "f.seek(0)", "/flash/wave.bin", "0004ff0a|0\r\n"),
        (CREATE, "unhexlify('ab00fe07')", "/flash/new.bin", "C|4\r\n"),
        (
            LIST,
            "os.ilistdir(p)",
            "/flash",
            "F|6e65772e62696e|4\r\nF|776176652e62696e|4\r\nE|0\r\n",
        ),
        (DELETE, "fs.remove(relative)", "/flash/new.bin", "D\r\n"),
        (
            LIST,
            "os.ilistdir(p)",
            "/flash",
            "F|776176652e62696e|4\r\nE|0\r\n",
        ),
    ];
    let mut next = 0;
    for (name, marker, path, reply) in steps {
        let phase = timeout(Duration::from_secs(25), events.next_line())
            .await
            .unwrap_or_else(|_| panic!("Browser did not prepare {name} for {path}"))
            .unwrap()
            .expect("Browser exited before submitting the next file action");
        let phase: Value = serde_json::from_str(&phase).unwrap();
        assert_eq!(phase["stage"], "submitting");
        assert_eq!(phase["action"], name.rsplit('.').next().unwrap());
        assert_eq!(peer.received(next).await, [1]);
        peer.send(RAW_PROMPT);
        let (after_command, program) = command(peer, next + 1).await;
        let encoded_path = path
            .as_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>();
        assert!(
            program.contains(marker) && program.contains(&encoded_path),
            "Unexpected fixed command for {path}"
        );
        peer.send(format!("OK{reply}\x04\x04>").into_bytes());
        assert_eq!(peer.received(after_command).await, [2]);
        next = after_command + 1;
        peer.send(FRIENDLY_PROMPT);
    }
    let completed = timeout(Duration::from_secs(35), events.next_line())
        .await
        .expect("Browser did not finish checking paired file operations")
        .unwrap()
        .expect("Browser exited before reporting its paired file receipts");
    let completed: Value = serde_json::from_str(&completed).unwrap();
    assert_eq!(completed["stage"], "completed");
    assert!(
        timeout(Duration::from_secs(15), browser.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    assert_eq!(peer.probe.writes.lock().unwrap().len(), next);

    let actions = completed["actions"].as_array().unwrap();
    assert_eq!(actions.len(), steps.len());
    let reader = &fixture.client;
    let raw = reader.connect_raw().await.unwrap();
    let mut receipts = Vec::new();
    let mut previous_cursor = 0;
    for (action, (name, _, path, _)) in actions.iter().zip(steps) {
        assert_eq!(action["target"], actions[0]["target"]);
        let cursor: u64 = action["params"]["startEventSeq"]
            .as_str()
            .unwrap()
            .parse()
            .unwrap();
        assert!(cursor > previous_cursor);
        previous_cursor = cursor;
        let op = fixture
            .wait(reader, &id(action["operationId"].as_str().unwrap()))
            .await;
        assert_eq!(op.state, OperationState::Succeeded);
        assert_eq!(op.action_id.as_str(), name);
        assert_eq!(serde_json::to_value(&op.target).unwrap(), action["target"]);
        let Some(ActionResult::Reference(reference)) = &op.result else {
            panic!("Expected scoped file result");
        };
        let file = &reference.result_ref;
        let target = Target {
            host_id: file.host_id.clone(),
            kind: file.kind.clone(),
            id: file.id.clone(),
            session_id: None,
            session_epoch: None,
        };
        let read = fixture.query_call(
            reader,
            &target,
            "file.read",
            json!({
                "fileRef":file,"offset":"0","maxBytes":"65536",
            }),
        );
        let RpcResult::Query(QueryResult::FileRead(read)) =
            success(raw.request(RpcRequest::Query(read)).await.unwrap())
        else {
            panic!("Expected actual result bytes");
        };
        assert!(read.at_end);
        assert_eq!(read.fingerprint.as_str(), action["fingerprint"]);
        let body: Value =
            serde_json::from_slice(&STANDARD.decode(read.bytes_base64.as_str()).unwrap()).unwrap();
        assert_eq!(body["outcome"], "completed");
        assert_eq!(body["path"], path);
        receipts.push(json!({"action":name,"operationId":op.operation_id,"fingerprint":read.fingerprint,"body":body}));
    }
    assert_eq!(
        receipts[1]["body"]["bytesBase64"],
        STANDARD.encode([0, 4, 255, 10])
    );
    assert_eq!(receipts[2]["body"]["status"], "created");
    assert_eq!(receipts[4]["body"]["status"], "deleted");
    assert_eq!(
        receipts[5]["body"]["entries"],
        receipts[0]["body"]["entries"]
    );
    std::fs::write(
        output.join("host-receipt.json"),
        serde_json::to_vec_pretty(&json!({"archive":archive,"operations":receipts,"confirmedCommands":6,"writeBlocks":next})).unwrap(),
    ).unwrap();
}

async fn install(fixture: &Fixture) -> Digest {
    fixture.approve_test_source().await;
    let path = fixture.dir.path().join("signed-device-files.zip");
    if let Some(signed) = std::env::var_os("SWB_TEST_SIGNED_MARKET_DEVICE_FILES") {
        std::fs::copy(signed, &path).expect("Copy the package selected by the milestone");
    } else {
        let compiled = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../.cache/device-files-paired/main.mjs");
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
        std::fs::write(&path, archive(&with_metadata(files, true))).unwrap();
    }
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
