use super::*;
#[path = "../../../../crates/host/examples/support/package_toggle.rs"]
mod package_toggle;
use serde_json::{Value, json};

#[tokio::test]
#[ignore = "requires an installed Host with the bundled framing plugin"]
async fn native_bundled_framing_scans_installed_host_echo() {
    with_formal_host("framing", verify_framing_recovery).await;
}

async fn verify_framing_recovery(profile: PathBuf, pid: u32) {
    let bridge = DesktopHostBridge::new(profile);
    let desktop = bridge.attach("main").await.unwrap();
    let client = &desktop.attachment;
    let descriptor: Value = serde_json::from_str(include_str!(
        "../../../../crates/host/resources/node-packages/framing.json"
    ))
    .unwrap();
    let id = NodePackageId::try_from("swb.reference.framing").unwrap();
    let snapshot = list(&bridge, client).await;
    let package = snapshot
        .packages
        .iter()
        .find(|p| p.id == id)
        .expect("Bundled framing package");
    assert!(package.source_verified && package.enabled && package.execution_approved);
    assert_eq!(json!(package.archive_sha256), descriptor["archiveSha256"]);
    let active = tokio::time::timeout(Duration::from_secs(30), async {
        loop {
            let status = runtime(&bridge, client, &id).await;
            if status.phase == NodePackageRuntimePhase::Active {
                break status;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("Bundled framing did not activate");
    assert_eq!(
        active.archive_sha256.as_ref(),
        Some(&package.archive_sha256)
    );
    assert!(active.generation.get() > 0);
    verify_formal_runtime(&bridge, client, pid).await;
    let session = open_peer(&bridge, &desktop).await;
    tx(&bridge, client, &session, &[0xa5, 0x5a, 2, 0x10]).await;
    wait_reference_rx_end(&bridge, client, &session, 4).await;
    tx(
        &bridge,
        client,
        &session,
        &[0xef, 0x0d, 0xa5, 0x5a, 1, 0x44, 0x0d],
    )
    .await;
    let page = wait_reference_rx_end(&bridge, client, &session, 11).await;
    const SCAN: &str = "swb.reference.framing.scan";
    let visible = action_catalog_version(&bridge, client, SCAN, true).await;
    let params = |page: &StreamReadResult| {
        json!({"startEventSeq":"1","endEventSeq":page.next_event_seq,
                "headerBase64":"pVo=","footerBase64":"DQ==","maxFrameLength":32,
                "lengthField":{"offset":2,"width":1,"byteOrder":"be","adjustment":4}})
    };
    let scan = invoke(
        &bridge,
        client,
        &session,
        SCAN,
        params(&page),
        ExecutionMode::Independent,
    )
    .await;
    assert_eq!(scan.owner.kind, OwnerKind::Plugin);
    assert_eq!(scan.owner.id.as_str(), id.as_str());
    assert_eq!(scan.target, session);
    let output = reference_result(&bridge, client, scan).await;
    assert_eq!(output["incompleteBytes"], 0);
    let frames = output["frames"].as_array().unwrap();
    assert_eq!(frames.len(), 2);
    for (frame, (start, end, bytes)) in frames
        .iter()
        .zip([("0", "6", "pVoCEO8N"), ("6", "11", "pVoBRA0=")])
    {
        assert_eq!(frame["bytesBase64"], bytes);
        let source = &frame["source"];
        assert_eq!(source["hostId"], json!(session.host_id));
        assert_eq!(source["sessionId"], json!(session.id));
        assert_eq!(source["sessionEpoch"], json!(session.session_epoch));
        assert_eq!(source["direction"], "rx");
        assert_eq!(source["byteStart"], start);
        assert_eq!(source["byteEnd"], end);
    }
    let stale = action_call(
        client,
        &session,
        SCAN,
        params(&page),
        ExecutionMode::Independent,
    );
    let toggle = async |expected_revision, enabled| {
        let params = NodePackageSetEnabledParams {
            id: id.clone(),
            archive_sha256: package.archive_sha256.clone(),
            enabled,
        };
        package_toggle::set_enabled(
            &params,
            expected_revision,
            || async {
                let accepted = bridge
                    .apply_node_intent(
                        "main",
                        desktop.generation,
                        LocalNodeIntent::SetEnabled {
                            expected_revision,
                            params: params.clone(),
                        },
                    )
                    .await
                    .unwrap();
                wait_terminal(&bridge, client, &accepted.operation_id).await
            },
            || async { list(&bridge, client).await.revision },
        )
        .await
    };
    let revision = toggle(snapshot.revision, false).await;
    let hidden = action_catalog_version(&bridge, client, SCAN, false).await;
    assert!(hidden > visible);
    assert_error(
        bridge
            .request("main", RpcRequest::Invoke(stale))
            .await
            .unwrap(),
        "UNSUPPORTED_CAPABILITY",
    );

    // 解析器停用时 Host 仍须采集，恢复后直接读取同一代次，不重发。
    tx(&bridge, client, &session, &[0xa5, 0x5a, 1, 0x55, 0x0d]).await;
    let captured = wait_reference_rx_end(&bridge, client, &session, 16).await;
    toggle(revision, true).await;
    assert!(action_catalog_version(&bridge, client, SCAN, true).await > hidden);
    let resumed = invoke(
        &bridge,
        client,
        &session,
        SCAN,
        params(&captured),
        ExecutionMode::Independent,
    )
    .await;
    assert_eq!(resumed.target, session);
    let result = reference_result(&bridge, client, resumed).await;
    let restored = result["frames"].as_array().unwrap();
    assert_eq!(result["incompleteBytes"], 0);
    assert_eq!(restored.len(), 3);
    for (before, after) in frames.iter().zip(restored) {
        assert_eq!(after["bytesBase64"], before["bytesBase64"]);
        assert_eq!(after["source"], before["source"]);
    }
    assert_eq!(restored[2]["bytesBase64"], "pVoBVQ0=");
    let source = &restored[2]["source"];
    assert_eq!(source["hostId"], json!(session.host_id));
    assert_eq!(source["direction"], "rx");
    assert_eq!(source["sessionId"], json!(session.id));
    assert_eq!(source["sessionEpoch"], json!(session.session_epoch));
    assert_eq!(source["byteStart"], "11");
    assert_eq!(source["byteEnd"], "16");
    eprintln!(
        "framing_installed archive={} generation={} frames=2 rx_bytes=11 stale_rejected=true restored_frames=3 restored_rx_bytes=16",
        package.archive_sha256,
        active.generation.get()
    );
}
