use super::*;
use futures_util::FutureExt;
use serial_workbench_client::read_user_control_credential;
use serial_workbench_host::settings::SettingsService;
use std::{path::PathBuf, process::Stdio, time::Instant};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::ChildStdout,
    time::timeout,
};

#[path = "paired_browser_access.rs"]
mod access;
#[path = "controlled_capture_rate.rs"]
mod controlled_capture_rate;
#[path = "browser_control.rs"]
mod ipc;
#[path = "paired_browser_receive.rs"]
mod receive;
#[path = "paired_browser_recording.rs"]
mod recording;
#[path = "sequence_audit.rs"]
mod sequence_audit;

#[derive(Clone, Copy)]
enum Scenario {
    Reconnect,
    Configuration,
    Selection,
    History,
    Receive,
    Recording,
    StopRecording,
    Access,
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_reconnects_to_controlled_peer() {
    run(Scenario::Reconnect).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_confirms_partial_configuration_from_ipc() {
    run(Scenario::Configuration).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_resends_history_in_preview_order() {
    run(Scenario::History).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_confirms_cross_event_selection() {
    run(Scenario::Selection).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_receives_while_control_stays_responsive() {
    run(Scenario::Receive).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_observes_read_only_takeover_and_revocation() {
    run(Scenario::Access).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_records_while_control_stays_responsive() {
    run(Scenario::Recording).await;
}

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_stops_recording_during_receive() {
    run(Scenario::StopRecording).await;
}

struct PendingClock {
    path: PathBuf,
    before: Vec<serde_json::Value>,
    report: serde_json::Value,
}

async fn run(scenario: Scenario) {
    // COM42 是 Provider 构造的目录项。测试只挂载内存对端，绝不走系统串口。
    let (fixture, peer, probe, gate) = reconnect_fixture().await;
    let mut pending_clock = None;
    let result = std::panic::AssertUnwindSafe(timeout(
        Duration::from_secs(75),
        exercise(&fixture, &peer, &probe, &gate, scenario, &mut pending_clock),
    ))
    .catch_unwind()
    .await;
    gate.release();
    if let Some(pending) = pending_clock {
        let receipt = json!({
            "status": "failed", "stage": "post-receive-clock",
            "cause": if result.is_err() { "panic" } else { "timeout" },
            "beforeClockSamples": pending.before, "host": pending.report,
        });
        if let Err(error) = std::fs::File::create_new(&pending.path)
            .and_then(|file| serde_json::to_writer(file, &receipt).map_err(std::io::Error::other))
        {
            eprintln!("Could not save {}: {error}", pending.path.display());
        }
    }
    fixture.finish().await;
    match result {
        Ok(value) => value.expect("Paired serial scenario timed out"),
        Err(error) => std::panic::resume_unwind(error),
    }
}

async fn stage(output: &mut Lines<BufReader<ChildStdout>>, expected: &str) {
    let line = output.next_line().await.unwrap();
    assert_eq!(line.as_deref(), Some(expected), "Browser stage {expected}");
}

async fn exercise(
    f: &Fixture,
    peer: &PeerInput,
    probe: &Probe,
    gate: &Gate,
    scenario: Scenario,
    pending_clock: &mut Option<PendingClock>,
) {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let key = match scenario {
        Scenario::Reconnect => "SWB_TEST_RECONNECT_BROWSER_OUTPUT",
        Scenario::Configuration => "SWB_TEST_CONFIGURATION_BROWSER_OUTPUT",
        Scenario::Selection => "SWB_TEST_SELECTION_BROWSER_OUTPUT",
        Scenario::History => "SWB_TEST_HISTORY_BROWSER_OUTPUT",
        Scenario::Receive => "SWB_TEST_RECEIVE_BROWSER_OUTPUT",
        Scenario::Recording | Scenario::StopRecording => "SWB_TEST_CAPTURE_BROWSER_OUTPUT",
        Scenario::Access => "SWB_TEST_ACCESS_BROWSER_OUTPUT",
    };
    let stop_during_receive = matches!(scenario, Scenario::StopRecording);
    let with_recording = matches!(scenario, Scenario::Recording | Scenario::StopRecording);
    let mut output = PathBuf::from(std::env::var_os(key).expect(key));
    if stop_during_receive {
        output.push("stop-during-receive");
    }
    std::fs::create_dir_all(&output).unwrap();
    let assets = std::env::var_os("SWB_TEST_PAIRED_ASSETS")
        .map(PathBuf::from)
        .unwrap_or_else(|| root.join("dist-web"));
    assert!(
        assets.is_absolute(),
        "Expected absolute paired browser assets path"
    );
    let assets = assets.canonicalize().expect("Build browser assets");
    let settings = SettingsService::new(f.store.clone());
    let current = settings.read().unwrap();
    settings
        .save(
            current.revision,
            SharedSettings {
                language: Language::En,
                auto_check_updates: false,
                ..current.value
            },
        )
        .unwrap();
    let old = open_bound_serial(f).await;
    let initial = match scenario {
        Scenario::Reconnect
        | Scenario::Selection
        | Scenario::History
        | Scenario::Receive
        | Scenario::Recording
        | Scenario::StopRecording
        | Scenario::Access => None,
        Scenario::Configuration => Some(snapshot(f, &old).await),
    };
    let profile = f._dir.path();
    // 写入登记文件的普通连接必须与本机选择该目录的控制连接同名。二者仍是不同身份。
    let control_id = if with_recording {
        f.client.attachment().client_id.clone()
    } else {
        id("pairing-control")
    };
    let mut options = ConnectOptions::new(profile.to_path_buf(), control_id, ClientKind::Desktop);
    options.user_control_credential = Some(read_user_control_credential(profile).unwrap());
    let control = HostClient::connect(options).await.unwrap();
    let RpcResult::BrowserAccess(BrowserAccessResult {
        browser_access: BrowserAccessState::Pairing { entry, .. },
    }) = success(
        control
            .request(RpcRequest::BrowserAccess(BrowserAccessParams::Pair {
                expected_revision: None,
                assets_dir: assets.to_str().unwrap().into(),
                mode: BrowserAccessMode::Operate,
            }))
            .await
            .unwrap(),
    )
    else {
        panic!("Expected local browser pairing");
    };

    let recording = if with_recording {
        Some(recording::start(f, &old, &control).await)
    } else {
        None
    };
    let receive_check = with_recording || matches!(scenario, Scenario::Receive);
    let mut browser = tokio::process::Command::new("node")
        .arg(root.join("e2e/paired-browser-reconnect.mjs"))
        .arg(&output)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let descriptor = json!({
        "url":entry.url, "pairingCode":entry.pairing_code,
        "sessionId":old.id, "epoch":old.session_epoch,
        "receiveCheck":receive_check,
        "selectionCheck":matches!(scenario, Scenario::Selection),
        "historyCheck":matches!(scenario, Scenario::History),
        "accessClient":matches!(scenario, Scenario::Access).then_some(access::CLIENT),
        "configurationCheck":initial.as_ref().map(|session| &session.configuration)
    });
    let mut input = browser.stdin.take().unwrap();
    input
        .write_all(format!("{descriptor}\n").as_bytes())
        .await
        .unwrap();
    let mut stages = BufReader::new(browser.stdout.take().unwrap()).lines();
    let (expected, mut evidence) = if receive_check {
        let origin = Instant::now();
        let before = receive::sample_clock(origin, &mut input, &mut stages).await;
        stage(&mut stages, "receive-ready").await;
        let start = Instant::now();
        let mut report = if let Some(recording) = &recording {
            recording
                .exercise(f, &old, peer, &control, start, stop_during_receive)
                .await
        } else {
            receive::exercise(f, &old, peer, start).await
        };
        report["sourceStartMs"] = json!(start.duration_since(origin).as_secs_f64() * 1000.0);
        // 浏览器可能在末段校验失败或超时。校时结束前让外层持有已核验的 Host 数据。
        *pending_clock = Some(PendingClock {
            path: output.join("host-failure-receipt.json"),
            before,
            report,
        });
        let after = receive::sample_clock(origin, &mut input, &mut stages).await;
        let PendingClock {
            before, mut report, ..
        } = pending_clock.take().unwrap();
        report["clockSamples"] = json!([before, after]);
        (vec![], report)
    } else if matches!(scenario, Scenario::History) {
        stage(&mut stages, "history-preview").await;
        let first = b"FIRST".as_slice();
        let second = b"SECOND".as_slice();
        {
            let writes = probe.writes.lock().unwrap();
            assert_eq!(writes.len(), 2, "Preview must not resend");
            assert_eq!(writes[0].1, first);
            assert_eq!(writes[1].1, second);
        }
        input.write_all(b"continue\n").await.unwrap();
        (vec![first, second, second, first], json!({}))
    } else if matches!(scenario, Scenario::Selection) {
        stage(&mut stages, "selection-ready").await;
        peer.try_send(Some(b"AB")).unwrap();
        stage(&mut stages, "selection-first").await;
        peer.try_send(Some(b"CD\r\n")).unwrap();
        (vec![b"BC".as_slice()], json!({}))
    } else if matches!(scenario, Scenario::Access) {
        let result = access::exercise(f, &old, peer, probe, &control, &mut stages).await;
        (
            vec![b"WEB".as_slice(), b"MCP".as_slice(), b"CLI".as_slice()],
            result,
        )
    } else if let Some(initial) = initial {
        let confirmation = confirm_configuration(f, &old, initial, peer, probe, &mut stages).await;
        (
            vec![
                b"CHECK".as_slice(),
                b"A\nB\r\n".as_slice(),
                b"A\r\nBC\r\n".as_slice(),
                b"PING\r\n".as_slice(),
            ],
            confirmation,
        )
    } else {
        let recovery = reconnect(f, &old, peer, probe, gate, &mut stages).await;
        (vec![b"FIRST".as_slice(), b"SECOND".as_slice()], recovery)
    };
    drop(input);
    assert!(
        browser.wait().await.unwrap().success(),
        "Paired browser failed"
    );
    if matches!(scenario, Scenario::Selection | Scenario::History) {
        evidence = verify_writes(f, &old, &output, scenario, &expected).await;
    }
    if matches!(scenario, Scenario::Access) {
        evidence["afterBrowserExit"] = access::counters(f, &old, 9).await; // WEB + MCP + CLI
    }
    if receive_check {
        let browser: serde_json::Value =
            serde_json::from_slice(&std::fs::read(output.join("browser-receipt.json")).unwrap())
                .unwrap();
        assert_eq!(browser["rawSha256"], evidence["rawSha256"]);
        evidence["latency"] = receive::latency(&evidence, &browser);
    }
    if let Some(recording) = recording {
        evidence["recording"]["afterBrowserExit"] = recording.after_exit(f, &control).await;
    }
    let opens = f.provider.opens.load(Ordering::SeqCst);
    assert_eq!(
        opens,
        match scenario {
            Scenario::Reconnect => 2,
            Scenario::Configuration
            | Scenario::Selection
            | Scenario::History
            | Scenario::Receive
            | Scenario::Recording
            | Scenario::StopRecording
            | Scenario::Access => 1,
        }
    );
    let writes = probe.writes.lock().unwrap();
    let actual: Vec<_> = writes
        .iter()
        .map(|(_, bytes, _)| bytes.as_slice())
        .collect();
    assert_eq!(actual, expected);
    evidence["opens"] = json!(opens);
    evidence["writes"] = json!(writes.len());
    std::fs::write(output.join("host-receipt.json"), evidence.to_string()).unwrap();
}

async fn verify_writes(
    f: &Fixture,
    target: &Target,
    output: &std::path::Path,
    scenario: Scenario,
    expected: &[&[u8]],
) -> serde_json::Value {
    let browser: serde_json::Value =
        serde_json::from_slice(&std::fs::read(output.join("browser-receipt.json")).unwrap())
            .unwrap();
    f.authorize(&f.client, &["content.read"]);
    let raw = f.client.connect_raw().await.unwrap();
    let request = f.query(
        target,
        "stream.read",
        json!({
            "sessionId":target.id, "sessionEpoch":target.session_epoch,
            "startEventSeq":"1", "maxEvents":"100", "maxBytes":"262144"
        }),
    );
    let RpcResult::Query(QueryResult::StreamRead(page)) =
        success(raw.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("Expected independent Raw read");
    };
    assert!(!page.has_more);
    let mut received = Vec::new();
    let mut receipts = Vec::new();
    for event in page.events {
        assert_eq!(event.host_id, target.host_id);
        assert_eq!(event.session_id, target.id);
        assert_eq!(Some(event.session_epoch), target.session_epoch);
        match event.payload {
            RawPayload::Rx(rx) => received.push((event.event_seq, rx)),
            RawPayload::Tx(tx) => receipts.push(tx),
            RawPayload::Gap(_) => panic!("Unexpected gap in selected range"),
            _ => {}
        }
    }
    assert_eq!(receipts.len(), expected.len());
    let mut offset = 0;
    let mut ids = Vec::new();
    for (tx, bytes) in receipts.iter().zip(expected) {
        assert_eq!(tx.session_id, target.id);
        assert_eq!(Some(tx.session_epoch), target.session_epoch);
        assert_eq!(tx.outcome, TxOutcome::Accepted);
        assert_eq!(STANDARD.decode(tx.bytes_base64.as_str()).unwrap(), *bytes);
        assert_eq!(tx.byte_start.get(), offset);
        let size = bytes.len() as u64;
        offset += size;
        assert_eq!(tx.byte_end.get(), offset);
        assert!(tx.unknown_ranges.is_empty());
        let [range] = tx.accepted_ranges.as_slice() else {
            panic!("Expected a single complete acceptance range");
        };
        assert_eq!((range.start.get(), range.end.get()), (0, size));
        assert!(!ids.contains(&tx.operation_id));
        ids.push(tx.operation_id.clone());
    }
    if matches!(scenario, Scenario::History) {
        let history = &browser["history"];
        assert_eq!(history["previewWrites"], 2);
        assert_eq!(history["sourceIds"], json!(&ids[..2]));
        assert_eq!(history["lastAccepted"], json!(ids[3]));
        return json!({"sessionId":target.id, "epoch":target.session_epoch, "previewWrites":2, "acceptedBytes":offset, "receipts":receipts});
    }
    let [(first, left), (second, right)] = received.as_slice() else {
        panic!("Expected two source events");
    };
    assert_eq!(STANDARD.decode(left.bytes_base64.as_str()).unwrap(), b"AB");
    assert_eq!(
        STANDARD.decode(right.bytes_base64.as_str()).unwrap(),
        b"CD\r\n"
    );
    assert_eq!(left.byte_end, right.byte_start);
    assert_eq!(browser["selection"]["event"], json!(first));
    assert_eq!(browser["selection"]["hex"], "42 43");
    assert_eq!(browser["selection"]["unconfirmedTx"], 0);
    json!({"sourceEvents":[first, second], "acceptedBytes":offset})
}

async fn reconnect(
    f: &Fixture,
    old: &Target,
    peer: &PeerInput,
    probe: &Probe,
    gate: &Gate,
    stages: &mut Lines<BufReader<ChildStdout>>,
) -> serde_json::Value {
    stage(stages, "first-write").await;
    peer.try_send(Some(b"before\r\n")).unwrap();
    stage(stages, "before-visible").await;
    peer.try_send(None).unwrap();
    gate.entered().await;
    // 第二次打开正被测试闸门阻塞。控制通道必须仍能独立查询当前目标。
    let start = Instant::now();
    let scope = timeout(Duration::from_secs(2), session_scope(f, &old.id))
        .await
        .expect("Control stalled during reconnect");
    let control_ms = start.elapsed().as_millis();
    assert_eq!(&scope.target, old);
    stage(stages, "retry-visible").await;
    gate.release();
    stage(stages, "history-available").await;
    let new = session_scope(f, &old.id).await.target;
    assert_eq!(
        new,
        Target {
            session_epoch: Some(old.session_epoch.unwrap().checked_next().unwrap()),
            ..old.clone()
        }
    );
    assert_eq!(probe.writes.lock().unwrap().len(), 1);
    peer.try_send(Some(b"after\r\n")).unwrap();
    json!({
        "oldEpoch": old.session_epoch, "newEpoch": new.session_epoch,
        "controlQueryMs": control_ms
    })
}

async fn snapshot(f: &Fixture, target: &Target) -> SessionSnapshot {
    let QueryResult::Session(snapshot) = f.read(target, "session.get").await else {
        panic!("Expected current session");
    };
    assert_eq!(snapshot.session_id, target.id);
    assert_eq!(Some(snapshot.session_epoch), target.session_epoch);
    snapshot
}

async fn confirm_configuration(
    f: &Fixture,
    target: &Target,
    initial: SessionSnapshot,
    peer: &PeerInput,
    probe: &Probe,
    stages: &mut Lines<BufReader<ChildStdout>>,
) -> serde_json::Value {
    stage(stages, "draft-ready").await;
    probe.partial_configuration.store(true, Ordering::SeqCst);
    let requested = SerialConfiguration {
        parity: Parity::Even,
        ..initial.configuration.clone()
    };
    let operation = f
        .invoke(
            target,
            "session.configure",
            json!({"requested": requested}),
            Some(initial.revision),
        )
        .await;
    assert_eq!(operation.state, OperationState::Succeeded);
    let Some(ActionResult::Configuration(receipt)) = operation.result else {
        panic!("Expected partial configuration receipt");
    };
    assert_eq!(receipt.requested, requested);
    assert!(
        receipt
            .fields
            .iter()
            .any(|field| field.field == "parity" && field.status == FieldStatus::Rejected)
    );
    assert_eq!(json!(receipt.readback), json!(initial.configuration));
    assert_eq!(receipt.tx_gate, TxGate::ConfigurationPending);
    // 自动重连遇到未确认配置时还要发布 stopped。等这次独立投影完成再取浏览器应提交的版本。
    let pending = timeout(Duration::from_secs(5), async {
        loop {
            let current = snapshot(f, target).await;
            if current
                .reconnect
                .as_ref()
                .is_some_and(|status| status.state == ReconnectState::Stopped)
            {
                break current;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("Pending configuration did not stop automatic reconnect");
    assert_eq!(pending.tx_gate, TxGate::ConfigurationPending);
    assert_eq!(pending.configuration, initial.configuration);
    assert!(receipt.revision > initial.configuration_revision);
    assert_eq!(pending.configuration_revision, receipt.revision);
    assert!(pending.revision >= pending.configuration_revision);
    // RX 只作同步信号。写入仍须等浏览器按读回值重新确认全部字段。
    probe.partial_configuration.store(false, Ordering::SeqCst);
    peer.try_send(Some(b"check-config\r\n")).unwrap();
    stage(
        stages,
        &format!("configuration-confirmed {}", pending.revision.get()),
    )
    .await;
    let confirmed = snapshot(f, target).await;
    assert!(confirmed.configuration_revision > pending.revision);
    assert!(confirmed.revision >= confirmed.configuration_revision);
    assert_eq!(confirmed.configuration, initial.configuration);
    assert_eq!(confirmed.tx_gate, TxGate::Ready);
    assert!(probe.writes.lock().unwrap().is_empty());
    peer.try_send(Some(b"write-ready\r\n")).unwrap();
    json!({
        "epoch": target.session_epoch, "requestedParity": requested.parity,
        "readback": receipt.readback, "pendingRevision": pending.revision,
        "pendingConfigurationRevision":pending.configuration_revision,
        "confirmedRevision": confirmed.revision, "confirmedConfigurationRevision":confirmed.configuration_revision,
        "txGate": confirmed.tx_gate
    })
}
