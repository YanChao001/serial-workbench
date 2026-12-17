use super::*;
use serde_json::json;

#[tokio::test]
#[ignore = "requires an installed Host and signed BLE simulator"]
async fn native_signed_ble_simulator_through_installed_host() {
    const PACKAGE: &str = "swb.market.ble-simulator";
    let package = signed_reference("SWB_TEST_SIGNED_BLE_RECEIPT");
    let digest = package.archive_sha256.clone();
    with_formal_host("ble", async move |profile, pid| {
        let bridge = DesktopHostBridge::new(profile);
        let desktop = bridge.attach("main").await.unwrap();
        let client = &desktop.attachment;
        let revision = install_signed_reference(&bridge, &desktop, package, PACKAGE).await;
        verify_formal_runtime(&bridge, client, pid).await;
        let provider = async || {
            let request = host_query(client, "device.refresh", json!({}));
            let RpcResult::Query(QueryResult::Devices(list)) = success(
                bridge.request("main", RpcRequest::Query(request)).await.unwrap()
            ) else { panic!("Expected the device directory") };
            list.devices.into_iter().find(|d| {
                d.fingerprint.transport == DeviceTransportKind::Plugin
                    && d.system_name == "swb.market.ble-simulator.transport"
            })
        };
        let device = tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                if let Some(provider) = provider().await {
                    assert_eq!(provider.driver.as_deref(), Some(PACKAGE));
                    assert_eq!(provider.host_id, client.host_id);
                    break provider.device_id;
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }).await.expect("Missing BLE simulator");
        let mut discover = host_query(client, "swb.market.ble-simulator.discover", json!({}));
        discover.reveal_target.page_id = Id::try_from("workbench").unwrap();
        let RpcResult::Query(QueryResult::Extension(catalog)) = success(
            bridge.request("main", RpcRequest::Query(discover.clone())).await.unwrap()
        ) else {panic!("Expected the simulator services")};
        let catalog = serde_json::to_value(catalog).unwrap();
        let service = &catalog["services"][0];
        assert_eq!(service["payloadBytes"], 20);
        let characteristic = |property: &str| service["characteristics"].as_array().unwrap()
            .iter().find(|item| item[property] == true).unwrap()["uuid"].clone();
        let opened = bridge.connect_device_intent("main", desktop.generation, device, OpenParams {
            configuration: SerialConfiguration::default(), binding: None,
            transport_params: Some(serde_json::from_value(json!({
                "revision":catalog["revision"], "service":service["uuid"],
                "notify":characteristic("notify"), "write":characteristic("request"), "mode":"request"
            })).unwrap())
        }).await.unwrap();
        let session = Target {
            host_id: client.host_id.clone(), kind: ResourceKind::try_from("session").unwrap(),
            id: opened.session_id.clone(), session_id: Some(opened.session_id), session_epoch: Some(opened.session_epoch),
        };
        let sent: Vec<u8> = (0..41).map(|index| index * 6).collect();
        tx(&bridge, client, &session, &sent).await;
        let page = wait_reference_rx_end(&bridge, client, &session, sent.len() as u64).await;
        let mut received = Vec::new();
        for event in page.events {
            if let RawPayload::Rx(rx) = event.payload {
                assert_eq!(rx.byte_start.get(), received.len() as u64);
                received.extend(STANDARD.decode(rx.bytes_base64.as_str()).unwrap());
                assert_eq!(rx.byte_end.get(), received.len() as u64);
            }
        }
        assert_eq!(received, sent);
        let closing = invoke(&bridge, client, &session, "session.close", json!({}), ExecutionMode::Interactive).await;
        let closed = wait(&bridge, client, closing).await;
        assert_eq!(closed.target, session);
        let id = NodePackageId::try_from(PACKAGE).unwrap();
        let ActionResult::NodePackageChanged(disabled) = apply(
            &bridge,
            &desktop,
            LocalNodeIntent::SetEnabled {
                expected_revision: revision,
                params: NodePackageSetEnabledParams {
                    id: id.clone(),
                    archive_sha256: digest.clone(),
                    enabled: false,
                },
            },
        ).await else {
            panic!("Missing BLE simulator disable receipt");
        };
        assert_eq!(disabled.package.id, id);
        assert_eq!(disabled.package.archive_sha256, digest);
        assert!(!disabled.package.enabled);
        assert_eq!(runtime(&bridge, client, &id).await.phase, NodePackageRuntimePhase::Inactive);
        assert!(provider().await.is_none(), "Disabled BLE provider still listed");
        discover.request_id = local_request_id();
        assert!(matches!(
            bridge.request("main", RpcRequest::Query(discover)).await.unwrap(),
            RpcReply::Failure { .. }
        ), "Disabled BLE service discovery still available");
        eprintln!("ble_installed archive={digest} payload=20 echoed=41 closed=true disabled=true withdrawn=true");
    }).await;
}
