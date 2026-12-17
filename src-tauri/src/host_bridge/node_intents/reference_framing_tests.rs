use super::*;
use serde_json::{Value, json};

#[tokio::test]
#[ignore = "requires an installed Host with the bundled framing plugin"]
async fn native_bundled_framing_scans_installed_host_echo() {
    with_formal_host("framing", async move |profile, pid| {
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
        let scan = invoke(
            &bridge,
            client,
            &session,
            "swb.reference.framing.scan",
            json!({"startEventSeq":"1","endEventSeq":page.next_event_seq,
                "headerBase64":"pVo=","footerBase64":"DQ==","maxFrameLength":32,
                "lengthField":{"offset":2,"width":1,"byteOrder":"be","adjustment":4}}),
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
        eprintln!(
            "framing_installed archive={} generation={} frames=2 rx_bytes=11",
            package.archive_sha256,
            active.generation.get()
        );
    })
    .await;
}
