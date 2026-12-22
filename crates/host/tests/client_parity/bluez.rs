//! 通过 Host 验证用私有 D-Bus 构建的本地 BlueZ 包，不使用系统串口或系统总线。
use super::*;
use crate::node_transport::{
    completed, discover_provider, open_session, plugin_open_failure, tx_call,
};
use futures_util::FutureExt;
use local_example::{install_local_archive, wait_for_rx};
use sha2::{Digest as _, Sha256};

const PACKAGE: &str = "swb.market.bluez-uart";

#[tokio::test]
#[ignore = "Use node scripts/test-bluez-host.mjs with SWB_NODE_RUNTIME_TEST_ROOT"]
async fn private_bus_round_trip() {
    let path = PathBuf::from(
        std::env::var_os("SWB_TEST_BLUEZ_ZIP").expect("Use scripts/test-bluez-host.mjs"),
    );
    let bytes = std::fs::read(path).unwrap();
    let digest = format!("{:x}", Sha256::digest(&bytes));
    assert_eq!(digest, std::env::var("SWB_TEST_BLUEZ_SHA256").unwrap());
    let fixture = Fixture::virtual_transports(vec![
        "plugins.manage".into(),
        "metadata.read".into(),
        "content.read".into(),
    ])
    .await;
    let result = std::panic::AssertUnwindSafe(exercise(&fixture, bytes, &digest))
        .catch_unwind()
        .await;
    fixture.finish().await;
    if let Err(error) = result {
        std::panic::resume_unwind(error);
    }
}

async fn exercise(fixture: &Fixture, bytes: Vec<u8>, digest: &str) {
    let path = fixture.dir.path().join("private-bluez.zip");
    std::fs::write(&path, bytes).unwrap();
    assert_eq!(
        install_local_archive(fixture, PACKAGE, &path)
            .await
            .as_str(),
        digest
    );
    let client = &fixture.client;
    let host = &fixture.target;
    visibility(fixture, client, false).await;
    let device = discover_provider(client, host, PACKAGE, "swb.market.bluez-uart.transport").await;
    let mut previous: Option<(Value, Target)> = None;
    for mode in ["request", "command"] {
        let reply = client
            .request(RpcRequest::Query(query_with_reveal(
                client,
                "swb.market.bluez-uart.discover",
                host,
                json!({}),
                serde_json::from_value(json!({"pageId":"workbench"})).unwrap(),
            )))
            .await
            .unwrap();
        let QueryResult::Extension(directory) = query_result(success(reply)) else {
            panic!("Expected BLE directory")
        };
        let directory = serde_json::to_value(directory).unwrap();
        let devices = directory["peripherals"].as_array().unwrap();
        assert_eq!(devices.len(), 2);
        let peripheral = devices
            .iter()
            .find(|p| p["id"] == "hci0/AA:BB:CC:DD:EE:02")
            .unwrap();
        let service = &peripheral["services"][0];
        assert_eq!(service["payloadBytes"], 20);
        let characteristic = |flag: &str| {
            service["characteristics"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c[flag] == true)
                .unwrap()["uuid"]
                .clone()
        };
        let params = json!({"configuration":SerialConfiguration::default(),"transportParams":{
            "peripheralId":peripheral["id"],"revision":peripheral["revision"],"service":service["uuid"],
            "notify":characteristic("notify"),"write":characteristic(mode),"mode":mode
        }});
        if let Some((old, _)) = &previous {
            plugin_open_failure(client, host, &device, old.clone()).await;
        } else {
            local_example::denied(fixture, &device, "device.open", params.clone()).await;
            target_access(fixture, client, &device, "device.modify", true).await;
        }
        let session = open_session(client, host, &device, params.clone()).await;
        assert!(previous.as_ref().is_none_or(|(_, old)| old != &session));
        previous = Some((params, session.clone()));
        for permission in ["metadata.read", "content.read", "device.modify"] {
            target_access(fixture, client, &session, permission, true).await;
        }
        let raw = client.connect_raw().await.unwrap();
        let payload: Vec<_> = (0u8..41)
            .map(|n| if mode == "request" { n } else { !n })
            .collect();
        let sent = completed(client, host, tx_call(client, &session, &payload)).await;
        let Some(ActionResult::Tx(receipt)) = sent.result else {
            panic!("Expected TX receipt")
        };
        assert_eq!(receipt.outcome, TxOutcome::Accepted, "{receipt:?}");
        assert!(receipt.unknown_ranges.is_empty());
        assert_eq!(
            receipt.accepted_ranges,
            vec![ByteRange {
                start: 0.into(),
                end: 41.into()
            }]
        );
        let page = wait_for_rx(fixture, &raw, &session, payload.len()).await;
        let mut received = Vec::new();
        for event in page.events {
            if let RawPayload::Rx(rx) = event.payload {
                received.extend(STANDARD.decode(rx.bytes_base64.as_str()).unwrap());
            }
        }
        assert_eq!(received, payload);
        raw.close().await.unwrap();
        completed(
            client,
            host,
            fixture.call(client, &session, "session.close", json!({})),
        )
        .await;
    }
}
