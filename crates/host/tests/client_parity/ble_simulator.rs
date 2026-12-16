use super::*;

pub(super) async fn check(
    client: &HostClient,
    auth: &AuthService,
    operator: &AuthenticatedActor,
    host: &Target,
    device: &Target,
) {
    let QueryResult::Extension(catalog) = query_result(success(
        client
            .request(RpcRequest::Query(query_with_reveal(
                client,
                "swb.market.ble-simulator.discover",
                host,
                json!({}),
                serde_json::from_value(json!({"pageId":"workbench"})).unwrap(),
            )))
            .await
            .unwrap(),
    )) else {
        panic!("Expected the simulator service directory")
    };
    let catalog = serde_json::to_value(catalog).unwrap();
    let services = catalog["services"].as_array().unwrap();
    assert_eq!(services.len(), 2);
    grant(auth, operator, client, device, &["device.modify"]);
    let mut previous = None;
    for (index, mode, size) in [(0, "request", 20), (1, "command", 64), (0, "command", 20)] {
        let service = &services[index];
        assert_eq!(service["payloadBytes"], size);
        let chars = service["characteristics"].as_array().unwrap();
        let characteristic =
            |property: &str| chars.iter().find(|c| c[property] == true).unwrap()["uuid"].clone();
        let params = json!({
            "configuration": SerialConfiguration::default(),
            "transportParams": {
                "revision": catalog["revision"],
                "service": service["uuid"],
                "notify": characteristic("notify"),
                "write": characteristic(mode),
                "mode": mode
            }
        });
        if previous.is_none() {
            let mut stale = params.clone();
            stale["transportParams"]["revision"] = json!("stale");
            plugin_open_failure(client, host, device, stale).await;
        }
        let session = open_session(client, host, device, params).await;
        let identity = (session.session_id.clone(), session.session_epoch);
        assert_ne!(previous.as_ref(), Some(&identity));
        previous = Some(identity);
        grant(
            auth,
            operator,
            client,
            &session,
            &["metadata.read", "content.read", "device.modify"],
        );
        let raw = client.connect_raw().await.unwrap();
        let mut expected = Vec::new();
        for seed in [0u8, 255] {
            let bytes: Vec<u8> = (0..(2 * size + 1)).map(|i| seed ^ (i as u8)).collect();
            let sent = completed(client, host, tx_call(client, &session, &bytes)).await;
            let Some(ActionResult::Tx(receipt)) = sent.result else {
                panic!("Expected a TX receipt");
            };
            assert_eq!(receipt.outcome, TxOutcome::Accepted, "{receipt:?}");
            assert!(receipt.unknown_ranges.is_empty());
            assert_eq!(
                receipt.accepted_ranges,
                vec![ByteRange {
                    start: 0.into(),
                    end: (bytes.len() as u64).into()
                }]
            );
            expected.extend_from_slice(&bytes);
            let read = || {
                query(
                    client,
                    "stream.read",
                    &session,
                    json!({
                        "sessionId": session.session_id,
                        "sessionEpoch": session.session_epoch,
                        "startEventSeq": "1",
                        "maxEvents": "64",
                        "maxBytes": "65536"
                    }),
                )
            };
            timeout(WAIT, async {
                loop {
                    let reply = raw.request(RpcRequest::Query(read())).await.unwrap();
                    let QueryResult::StreamRead(page) = query_result(success(reply)) else {
                        panic!("Expected simulator raw events")
                    };
                    let mut received = Vec::new();
                    for event in page.events {
                        if let RawPayload::Rx(rx) = event.payload {
                            received.extend(STANDARD.decode(rx.bytes_base64.as_str()).unwrap());
                        }
                    }
                    assert!(
                        expected.starts_with(&received),
                        "{mode} returned unexpected bytes {received:?}"
                    );
                    if received == expected {
                        break;
                    }
                    tokio::time::sleep(Duration::from_millis(10)).await;
                }
            })
            .await
            .expect("Complete echo across GATT fragments");
        }
        raw.close().await.unwrap();
        completed(
            client,
            host,
            call(client, "session.close", &session, json!({})),
        )
        .await;
        eprintln!(
            "BLE simulator mode={mode} payload={size} echoed={} closed=true",
            expected.len()
        );
    }
}
