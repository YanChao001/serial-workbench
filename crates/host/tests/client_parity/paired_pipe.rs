use super::*;

pub(super) async fn check(admin: &HostClient, host: &Target, device: &Target, root: PathBuf) {
    let assets = root
        .join("dist-web")
        .canonicalize()
        .expect("Build dist-web");
    let RpcResult::BrowserAccess(BrowserAccessResult {
        browser_access: BrowserAccessState::Pairing { entry, .. },
    }) = success(
        admin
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
    completed(
        admin,
        host,
        call(
            admin,
            "auth.authorize",
            host,
            json!({
                "clientId":entry.client_id,
                "permissions":["metadata.read","content.read","device.modify"],
                "targets":[host]
            }),
        ),
    )
    .await;
    let mut child = Command::new("node")
        .arg(root.join("e2e/paired-browser-pipe.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let descriptor = json!({"url":entry.url,"pairingCode":entry.pairing_code,"deviceId":device.id});
    child
        .stdin
        .take()
        .unwrap()
        .write_all(format!("{descriptor}\n").as_bytes())
        .await
        .unwrap();
    let output = timeout(Duration::from_secs(100), child.wait_with_output())
        .await
        .expect("Paired pipe browser timed out")
        .unwrap();
    assert!(
        output.status.success(),
        "Pipe browser failed: {}",
        output.status
    );
    let result: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(
        result,
        json!({"opened":true,"received":true,"closed":true,"deviceId":device.id})
    );
    eprintln!("paired_pipe {result}");
}
