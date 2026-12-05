use super::*;
use serial_workbench_host::node_runtime::{NodeRuntimeLimits, verify_node_runtime};
use std::{path::Path, path::PathBuf, process::Stdio, sync::atomic::AtomicBool};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    time::timeout,
};

const PACKAGE: &str = "swb.builtin.protocol-learning";
const ACTION: &str = "swb.builtin.protocol-learning.infer";
const MARKET_PACKAGE: &str = "swb.market.protocol-learning";
const MARKET_ACTION: &str = "swb.market.protocol-learning.infer";
const CHUNKS: &[&[u8]] = &[
    &[0xa5, 0x10],
    &[1],
    &[0xa5, 0x20, 2, 0xcc],
    &[0xa5, 0x30, 3, 0xdd, 0x7e],
];
const WAIT: Duration = Duration::from_secs(30);

#[tokio::test]
#[ignore = "Requires built web assets, Chromium and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn paired_browser_learns_from_a_sealed_replay_with_the_signed_host() {
    let runtime = tokio::task::spawn_blocking(|| {
        let root = PathBuf::from(
            std::env::var_os("SWB_NODE_RUNTIME_TEST_ROOT").expect("Verified fixed Node runtime"),
        );
        verify_node_runtime(
            &root,
            &NodeRuntimeLimits::default(),
            &AtomicBool::new(false),
        )
        .unwrap()
    })
    .await
    .unwrap();
    let output = PathBuf::from(
        std::env::var_os("SWB_TEST_PROTOCOL_LEARNING_OUTPUT").expect("Learning evidence directory"),
    );
    std::fs::create_dir_all(&output).unwrap();
    let host = Fixture::with_runtime(true, Some(runtime)).await;
    use futures_util::FutureExt;
    let result = std::panic::AssertUnwindSafe(check(&host, &output))
        .catch_unwind()
        .await;
    host.finish().await;
    if let Err(failure) = result {
        std::panic::resume_unwind(failure);
    }
}

async fn install_market_learning(host: &Fixture, archive: &Path) -> Digest {
    let public_key = ed25519_dalek::SigningKey::from_bytes(&[7; 32])
        .verifying_key()
        .to_bytes();
    let public_key_sha256 = format!("{:x}", sha2::Sha256::digest(public_key));
    let source = "test-source";
    let key_id = "test-key";
    host.auth
        .authorize(
            &host.operator,
            AuthorizeParams {
                client_id: host.user.attachment().client_id.clone(),
                permissions: vec!["plugins.manage".into()],
                targets: vec![host.host()],
                expires_at: None,
            },
        )
        .unwrap();
    let mutate = |action, parameters, revision, local| {
        let client = if local { &host.control } else { &host.user };
        let mut call = host.call(client, action, host.host(), parameters);
        call.expected_revision = Some(revision);
        async move {
            let reply = client.request(RpcRequest::Invoke(call)).await.unwrap();
            let RpcReply::Success { result, .. } = reply else {
                panic!("{action} admission failed: {reply:?}");
            };
            let RpcResult::Operation(accepted) = *result else {
                panic!("Expected {action} management admission");
            };
            let settled = host.wait(&accepted.operation, false).await;
            assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
            settled
        }
    };
    mutate(
        "node.sources.approveKey",
        json!({"source":source,"keyId":key_id,"publicKey":public_key,"publicKeySha256":public_key_sha256}),
        0.into(),
        true,
    ).await;
    let registered = host
        .action(
            &host.control,
            "file.register",
            host.host(),
            json!({"path":archive.to_str().unwrap(),"purpose":"read_file"}),
        )
        .await;
    let Some(ActionResult::FileMetadata(metadata)) = registered.result else {
        panic!("Expected registered signed market archive: {registered:?}");
    };
    let revision = serial_workbench_host::node_packages::NodePackageInstaller::new(
        host.store.clone(),
        host.dir.path(),
    )
    .unwrap()
    .snapshot()
    .unwrap()
    .revision;
    let installed = mutate(
        "node.packages.install",
        json!({"archiveRef":metadata.file_ref,"source":{"kind":"trusted","source":source,"keyId":key_id}}),
        revision,
        false,
    ).await;
    let Some(ActionResult::NodePackageInstalled(installed)) = installed.result else {
        panic!("Expected market installation receipt");
    };
    assert_eq!(installed.package.id.as_str(), MARKET_PACKAGE);
    let digest = installed.package.archive_sha256;
    let identity = json!({"id":MARKET_PACKAGE,"archiveSha256":digest});
    let trusted = mutate(
        "node.packages.confirmExecutionTrust",
        identity.clone(),
        installed.revision,
        true,
    )
    .await;
    let Some(ActionResult::NodePackageChanged(trusted)) = trusted.result else {
        panic!("Expected execution trust receipt");
    };
    let mut enabled = identity;
    enabled["enabled"] = json!(true);
    mutate("node.packages.setEnabled", enabled, trusted.revision, false).await;
    digest
}

async fn check(host: &Fixture, output: &Path) {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let assets = repository
        .join("dist-web")
        .canonicalize()
        .expect("Build dist-web");
    let settings = serial_workbench_host::settings::SettingsService::new(host.store.clone());
    let current = settings.read().unwrap();
    settings
        .save(
            current.revision,
            SharedSettings {
                language: Language::En,
                ..current.value
            },
        )
        .unwrap();
    let (package_id, action, digest) = if let Some(market_archive) =
        std::env::var_os("SWB_TEST_SIGNED_MARKET_PROTOCOL_LEARNING")
    {
        (
            MARKET_PACKAGE,
            MARKET_ACTION,
            install_market_learning(host, Path::new(&market_archive)).await,
        )
    } else {
        let descriptor: Value = serde_json::from_str(include_str!(
            "../../resources/node-packages/protocol-learning.json"
        ))
        .unwrap();
        let digest = Digest::try_from(descriptor["archiveSha256"].as_str().unwrap()).unwrap();
        (PACKAGE, ACTION, digest)
    };
    timeout(WAIT, async {
        loop {
            let request = host.query(
                &host.control,
                "node.packages.runtime",
                host.host(),
                json!({"id":package_id}),
            );
            let RpcResult::Query(QueryResult::NodePackageRuntime(runtime)) = success(
                host.control
                    .request(RpcRequest::Query(request))
                    .await
                    .unwrap(),
            ) else {
                panic!("Expected protocol learning runtime state");
            };
            assert_ne!(
                runtime.phase,
                NodePackageRuntimePhase::Failed,
                "{runtime:?}"
            );
            if runtime.phase == NodePackageRuntimePhase::Active {
                assert_eq!(runtime.archive_sha256.as_ref(), Some(&digest));
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("Selected protocol learning package must register");

    let (capture, authority) = record_samples(host, action).await;
    let replay = host
        .action(
            &host.user,
            "replay.open",
            host.reference_target(&capture.capture_ref),
            json!({"captureRef":capture.capture_ref,"mode":"fastest"}),
        )
        .await;
    let Some(ActionResult::Opened(session)) = &replay.result else {
        panic!("Expected sealed replay: {:?}", replay.error);
    };
    let replay_target = Target {
        session_id: Some(session.session_id.clone()),
        session_epoch: Some(session.session_epoch),
        ..host.target("session", session.session_id.as_str())
    };
    let raw = host.user.connect_raw().await.unwrap();
    let query = host.query(
        &host.user,
        "replay.read",
        replay_target.clone(),
        json!({"sessionId":session.session_id,"sessionEpoch":session.session_epoch,
            "maxRecords":"100","maxBytes":"65536","archive":{"kind":"from","record":"1"}}),
    );
    let RpcResult::Query(QueryResult::ReplayRead(page)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected original replay records");
    };
    assert!(page.at_end);
    assert_eq!(page.mode, CaptureMode::Raw);
    let recorded_rx: Vec<_> = page
        .records
        .iter()
        .filter_map(|record| {
            let ReplayRecord::Inline { record } = record else {
                panic!("Expected inline records");
            };
            let CaptureEntry::Event(event) = &record.entry else {
                return None;
            };
            let RawPayload::Rx(rx) = &event.payload else {
                return None;
            };
            Some((
                record.record_ordinal,
                event.event_seq,
                rx.byte_start,
                rx.byte_end,
                STANDARD.decode(rx.bytes_base64.as_str()).unwrap(),
            ))
        })
        .collect();
    let [head, tail, second, third] = recorded_rx.as_slice() else {
        panic!("Expected four recorded RX events: {recorded_rx:?}");
    };
    for ((_, _, _, _, bytes), expected) in recorded_rx.iter().zip(CHUNKS) {
        assert_eq!(bytes, expected);
    }
    assert_eq!(head.2.get(), 0);
    assert_eq!(head.3, tail.2);
    assert_eq!(tail.3, second.2);
    assert_eq!(second.3, third.2);
    assert_eq!(third.3.get(), 12);

    let RpcResult::BrowserAccess(BrowserAccessResult {
        browser_access: BrowserAccessState::Pairing { entry, .. },
    }) = success(
        host.control
            .request(RpcRequest::BrowserAccess(BrowserAccessParams::Pair {
                assets_dir: assets.to_str().unwrap().into(),
                mode: BrowserAccessMode::Operate,
            }))
            .await
            .unwrap(),
    )
    else {
        panic!("Expected real Host pairing");
    };
    host.auth
        .authorize(
            &host.operator,
            AuthorizeParams {
                client_id: entry.client_id.clone(),
                permissions: vec!["metadata.read".into(), "content.read".into()],
                targets: vec![host.host()],
                expires_at: None,
            },
        )
        .unwrap();

    let mut child = tokio::process::Command::new("node")
        .arg(repository.join("e2e/paired-browser-protocol-learning.mjs"))
        .arg(output)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut events = BufReader::new(child.stdout.take().unwrap()).lines();
    let pairing = json!({"url":entry.url,"pairingCode":entry.pairing_code,
        "replayOperationId":replay.operation_id, "replaySessionId":session.session_id,
        "replaySessionEpoch":session.session_epoch, "actionId":action});
    input
        .write_all(format!("{pairing}\n").as_bytes())
        .await
        .unwrap();
    let event = timeout(Duration::from_secs(75), events.next_line())
        .await
        .expect("Chromium did not finish analyzing and downloading")
        .unwrap()
        .expect("Chromium exited before learning");
    let event: Value = serde_json::from_str(&event).unwrap();
    assert_eq!(event["stage"], "learned");
    let learned = host
        .store
        .get(&host.operator, &id(event["operationId"].as_str().unwrap()))
        .unwrap();
    assert_eq!(learned.action_id.as_str(), action);
    assert_eq!(learned.target, replay_target);
    assert_eq!(learned.state, OperationState::Succeeded);
    assert!(learned.dependencies.as_ref().is_some_and(|dependencies| {
        dependencies
            .iter()
            .any(|dependency| dependency.id.as_str() == package_id && dependency.digest == digest)
    }));
    let Some(ActionResult::Reference(reference)) = &learned.result else {
        panic!("Expected verified plugin result reference");
    };
    let read_report = || {
        RpcRequest::Query(host.query(
            &host.user,
            "file.read",
            host.reference_target(&reference.result_ref),
            json!({"fileRef":reference.result_ref,"offset":"0","maxBytes":"65536"}),
        ))
    };
    let RpcResult::Query(QueryResult::FileRead(file)) =
        success(raw.request(read_report()).await.unwrap())
    else {
        panic!("Expected verified protocol analysis");
    };
    let analysis: Value =
        serde_json::from_slice(&STANDARD.decode(file.bytes_base64.as_str()).unwrap()).unwrap();
    assert_eq!(analysis["distinctSamples"], 3);
    assert_eq!(analysis["candidates"][0]["kind"], "length");
    assert_eq!(analysis["candidates"][0]["offset"], 2);
    assert_eq!(analysis["candidates"][0]["adjustment"], 2);
    assert_eq!(analysis["candidates"][0]["evidence"][0]["hex"], "01");
    assert_eq!(event["resultSha256"], file.fingerprint.as_str());
    let download = std::fs::read(output.join("protocol-draft.json")).unwrap();
    let draft: Value = serde_json::from_slice(&download).unwrap();
    let mut expected = analysis["drafts"][0]["definition"].clone();
    expected["fields"][0]["id"] = "recorded_header".into();
    assert_eq!(draft, expected);
    assert_eq!(
        event["downloadSha256"],
        format!("{:x}", sha2::Sha256::digest(&download))
    );

    let saved_input: String = rusqlite::Connection::open_with_flags(
        host.dir.path().join("host-v0/state.sqlite3"),
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY,
    )
    .unwrap()
    .query_row(
        "SELECT input_json FROM operations WHERE operation_id=?1",
        [learned.operation_id.as_str()],
        |row| row.get(0),
    )
    .unwrap();
    let saved_input: Value = serde_json::from_str(&saved_input).unwrap();
    assert!(saved_input["params"].get("samples").is_none());

    host.auth
        .revoke(
            &host.operator,
            RevokeParams {
                actor_id: learned.actor_id.clone(),
                permissions: vec!["content.read".into()],
                targets: vec![authority.clone()],
            },
        )
        .unwrap();
    host.auth
        .revoke(
            &host.operator,
            RevokeParams {
                actor_id: host.user.attachment().actor_id.clone(),
                permissions: vec!["content.read".into()],
                targets: vec![authority],
            },
        )
        .unwrap();
    assert_eq!(
        failure(raw.request(read_report()).await.unwrap()).code,
        "PERMISSION_DENIED"
    );
    let observe = host.query(
        &host.user,
        "operation.get",
        host.host(),
        json!({"operationId":learned.operation_id}),
    );
    assert_eq!(
        failure(host.user.request(RpcRequest::Query(observe)).await.unwrap()).code,
        "PERMISSION_DENIED"
    );
    input.write_all(b"source-revoked\n").await.unwrap();
    drop(input);
    let status = timeout(WAIT, child.wait())
        .await
        .expect("Chromium revocation timeout")
        .unwrap();
    assert!(
        status.success(),
        "Paired protocol learning Chromium: {status}"
    );
    let browser: Value =
        serde_json::from_slice(&std::fs::read(output.join("browser-receipt.json")).unwrap())
            .unwrap();
    assert_eq!(browser["sourceRevoked"], true);
    assert_eq!(browser["operationId"], learned.operation_id.as_str());
    assert_eq!(browser["selectedSourceByte"], "01");
    std::fs::write(output.join("host-receipt.json"), serde_json::to_vec_pretty(&json!({
        "archiveSha256":digest,
        "actionId":action,
        "browserOperationId":learned.operation_id,
        "replayOperationId":replay.operation_id,
        "resultSha256":file.fingerprint,
        "recordedSourceFingerprint":capture.summary.source_fingerprint,
        "evidenceRecord":{"recordOrdinal":tail.0,"eventSeq":tail.1,"byteStart":tail.2,"byteEnd":tail.3},
        "captureRecords":page.records.len(),
        "sampleWidths":[3,4,5],
        "downloadSha256":event["downloadSha256"],
    })).unwrap()).unwrap();
    eprintln!(
        "paired_protocol_learning action={action} archive={digest} distinct=3 length_adjustment=2 evidence=01 source_revoked=true result_denied=true receipt_denied=true samples_ephemeral=true"
    );
    raw.close().await.unwrap();
}

async fn record_samples(host: &Fixture, action: &str) -> (CaptureStatusResult, Target) {
    let session = host.open().await;
    let destination = host.register("protocol-learning.swbc").await;
    let (owner, live) = host.start(&host.user, &session, &destination).await;
    let raw = host.user.connect_raw().await.unwrap();
    let query = host.query(
        &host.user,
        "stream.read",
        session.clone(),
        json!({"sessionId":session.session_id,"sessionEpoch":session.session_epoch,
            "startEventSeq":"1","maxEvents":"100","maxBytes":"65536"}),
    );
    let mut prefix = Vec::new();
    for chunk in CHUNKS {
        let written = host
            .action(
                &host.user,
                "session.tx",
                session.clone(),
                json!({"bytesBase64":STANDARD.encode(chunk),"writeWaitMs":"1000"}),
            )
            .await;
        assert_eq!(
            written.state,
            OperationState::Succeeded,
            "{:?}",
            written.error
        );
        prefix.extend_from_slice(chunk);
        timeout(WAIT, async {
            loop {
                let RpcResult::Query(QueryResult::StreamRead(read)) =
                    success(raw.request(RpcRequest::Query(query.clone())).await.unwrap())
                else {
                    panic!("Expected Virtual Echo Raw stream");
                };
                let seen: Vec<_> = read
                    .events
                    .into_iter()
                    .filter_map(|event| {
                        let RawPayload::Rx(rx) = event.payload else {
                            return None;
                        };
                        Some(STANDARD.decode(rx.bytes_base64.as_str()).unwrap())
                    })
                    .flatten()
                    .collect();
                if seen == prefix {
                    break;
                }
                assert!(prefix.starts_with(&seen), "Unexpected Virtual Echo bytes");
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
        })
        .await
        .expect("Virtual Echo did not fill the expected prefix");
    }
    host.wait_written(&live, (2 * CHUNKS.len()) as u64).await;
    let capture = host.stop_capture(&owner, &live).await;
    assert_eq!(capture.summary.state, CaptureState::Complete);
    assert!(capture.summary.source_fingerprint.is_some());
    check_live_source(host, &session, action).await;
    raw.close().await.unwrap();
    (capture, host.reference_target(&destination))
}

async fn check_live_source(host: &Fixture, session: &Target, action: &str) {
    let client = &host.user;
    let samples = [
        CHUNKS[0..2].concat(),
        CHUNKS[2].to_vec(),
        CHUNKS[3].to_vec(),
    ];
    let mut call = host.call(
        client,
        action,
        session.clone(),
        json!({"samples":samples.iter().map(|sample| STANDARD.encode(sample)).collect::<Vec<_>>() }),
    );
    call.execution_mode = Some(ExecutionMode::Independent);
    let RpcResult::Operation(accepted) = success(
        client
            .request(RpcRequest::Invoke(call.clone()))
            .await
            .unwrap(),
    ) else {
        panic!("Expected live learning admission");
    };
    let settled = host.wait(&accepted.operation, false).await;
    assert_eq!(settled.state, OperationState::Succeeded, "{settled:?}");
    assert_eq!(&settled.target, session);
    let RpcResult::Operation(replayed) = success(
        client
            .request(RpcRequest::Invoke(call.clone()))
            .await
            .unwrap(),
    ) else {
        panic!("Expected the original live learning receipt");
    };
    assert_eq!(replayed.operation.operation_id, settled.operation_id);
    host.auth
        .revoke(
            &host.operator,
            RevokeParams {
                actor_id: client.attachment().actor_id.clone(),
                permissions: vec!["content.read".into()],
                targets: vec![session.clone()],
            },
        )
        .unwrap();
    assert_eq!(
        failure(client.request(RpcRequest::Invoke(call)).await.unwrap()).code,
        "PERMISSION_DENIED"
    );
    println!(
        "live_protocol_learning session_scope=true same_request=true revoked_same_request_denied=true"
    );
}
