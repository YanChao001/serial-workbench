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

#[tokio::test]
#[ignore = "Requires dist-web and local headless Chromium"]
async fn paired_browser_reconnects_to_controlled_peer() {
    // COM42 是 Provider 构造的目录项。测试只挂载内存对端，绝不走系统串口。
    let (fixture, peer, probe, gate) = reconnect_fixture().await;
    let result = std::panic::AssertUnwindSafe(timeout(
        Duration::from_secs(75),
        exercise(&fixture, &peer, &probe, &gate),
    ))
    .catch_unwind()
    .await;
    gate.release();
    fixture.finish().await;
    match result {
        Ok(value) => value.expect("Paired reconnect timed out"),
        Err(error) => std::panic::resume_unwind(error),
    }
}

async fn stage(output: &mut Lines<BufReader<ChildStdout>>, expected: &str) {
    let line = output.next_line().await.unwrap();
    assert_eq!(line.as_deref(), Some(expected), "Browser stage {expected}");
}

async fn exercise(f: &Fixture, peer: &PeerInput, probe: &Probe, gate: &Gate) {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let output = PathBuf::from(
        std::env::var_os("SWB_TEST_RECONNECT_BROWSER_OUTPUT")
            .expect("Reconnect evidence directory"),
    );
    std::fs::create_dir_all(&output).unwrap();
    let assets = root
        .join("dist-web")
        .canonicalize()
        .expect("Build browser assets");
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
    let profile = f._dir.path();
    let mut options = ConnectOptions::new(
        profile.to_path_buf(),
        id("pairing-control"),
        ClientKind::Desktop,
    );
    options.user_control_credential = Some(read_user_control_credential(profile).unwrap());
    let control = HostClient::connect(options).await.unwrap();
    let RpcResult::BrowserAccess(BrowserAccessResult {
        browser_access: BrowserAccessState::Pairing { entry, .. },
    }) = success(
        control
            .request(RpcRequest::BrowserAccess(BrowserAccessParams::Pair {
                assets_dir: assets.to_str().unwrap().into(),
                mode: BrowserAccessMode::Operate,
            }))
            .await
            .unwrap(),
    )
    else {
        panic!("Expected local browser pairing");
    };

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
        "sessionId":old.id, "epoch":old.session_epoch
    });
    browser
        .stdin
        .take()
        .unwrap()
        .write_all(format!("{descriptor}\n").as_bytes())
        .await
        .unwrap();
    let mut stages = BufReader::new(browser.stdout.take().unwrap()).lines();
    stage(&mut stages, "first-write").await;
    peer.try_send(Some(b"before\r\n")).unwrap();
    stage(&mut stages, "before-visible").await;
    peer.try_send(None).unwrap();
    gate.entered().await;
    // 第二次打开正被测试闸门阻塞。控制通道必须仍能独立查询当前目标。
    let start = Instant::now();
    let scope = timeout(Duration::from_secs(2), session_scope(f, &old.id))
        .await
        .expect("Control stalled during reconnect");
    let control_ms = start.elapsed().as_millis();
    assert_eq!(scope.target, old);
    stage(&mut stages, "retry-visible").await;
    gate.release();
    stage(&mut stages, "history-available").await;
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
    assert!(
        browser.wait().await.unwrap().success(),
        "Paired browser failed"
    );
    let opens = f.provider.opens.load(Ordering::SeqCst);
    assert_eq!(opens, 2);
    let writes = probe.writes.lock().unwrap();
    assert_eq!(writes.len(), 2);
    assert_eq!(writes[0].1, b"FIRST");
    assert_eq!(writes[1].1, b"SECOND");
    let receipt = json!({
        "opens": opens, "oldEpoch": old.session_epoch, "newEpoch": new.session_epoch,
        "controlQueryMs": control_ms, "writes": writes.len()
    });
    std::fs::write(output.join("host-receipt.json"), receipt.to_string()).unwrap();
}
