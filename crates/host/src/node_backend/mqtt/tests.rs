use super::*;
use serde_json::json;

fn request(url: &str) -> JsonObject {
    serde_json::from_value(json!({
        "url":url,"hostAuth":true,"subscribeTopic":"swb/rx","publishTopic":"swb/tx","qos":2,
        "willTopic":"swb/will","willMessage":"offline"
    }))
    .unwrap()
}

#[test]
fn old_provider_private_offer_and_anonymous_downgrade_are_rejected() {
    let mut params = request("mqtts://broker.example:8883");
    let schema =
        serde_json::from_value(json!({"properties":{"hostAuth":{"type":"boolean"}}})).unwrap();
    check_request(&params, &schema, true).unwrap();
    assert!(check_request(&params, &SchemaObject::new(), true).is_err());
    assert!(check_request(&params, &schema, false).is_err());
    params.remove("hostAuth");
    assert!(check_request(&params, &schema, true).is_err());
    check_request(&params, &schema, false).unwrap();
    params.insert("hostRelay".into(), JsonValue::Object(JsonObject::new()));
    assert!(check_request(&params, &schema, false).is_err());
}

#[test]
fn refuses_broker_substitution_untrusted_ca_and_broadened_topics() {
    let url = "mqtts://broker.example:8883";
    let mut params = request(url);
    let create = |p: &JsonObject, approved, ca| Broker::new(p, approved, "account".into(), ca);
    assert!(create(&params, "mqtts://other.example:8883", None).is_err());
    assert!(create(&params, url, Some("not DER")).is_err());
    for key in ["willTopic", "publishTopic", "subscribeTopic"] {
        let value = params
            .insert(key.into(), JsonValue::String("swb/#".into()))
            .unwrap();
        assert!(create(&params, url, None).is_err());
        params.insert(key.into(), value);
    }
}

#[tokio::test]
async fn mqtt_packet_reader_checks_size_and_canonical_remaining_length_before_forwarding() {
    let mut bytes = Vec::new();
    for mut input in [
        &b"\x10\x80\0"[..],
        b"\x10\x80\x80\x80\x80",
        b"\x10\x02a",
        b"\x10\x81\x01",
    ] {
        assert!(packet(&mut input, 128, &mut bytes).await.is_err());
    }
    let mut input = &b"\xc0\0\xe0\0"[..];
    assert_eq!(packet(&mut input, 128, &mut bytes).await.unwrap(), 2);
    assert_eq!(bytes, b"\xc0\0");
    assert_eq!(input, b"\xe0\0");
}

#[tokio::test]
async fn closing_only_drains_disconnect_and_rejects_late_output() {
    let policy = Policy {
        subscribe: "in".into(),
        publish: "out".into(),
        qos: 0,
        will: None,
    };
    let stop = CancellationToken::new();
    stop.cancel();
    let mut wire = Vec::new();
    assert!(
        forward(&policy, &b"\x30\x06\0\x03out1"[..], &mut wire, &stop)
            .await
            .is_err()
    );
    assert!(wire.is_empty());
    forward(&policy, &b"\xe0\0\xc0\0"[..], &mut wire, &stop)
        .await
        .unwrap();
    assert_eq!(wire, b"\xe0\0");
}

#[tokio::test]
async fn local_close_during_tls_drops_the_unfinished_connection() {
    let target = listen().await.unwrap();
    let listener = listen().await.unwrap();
    let local_address = listener.local_addr().unwrap();
    let url = format!("mqtts://{}", target.local_addr().unwrap());
    let broker = Broker::new(&request(&url), &url, "user".into(), None).unwrap();
    let job = tokio::spawn(serve(
        listener,
        broker,
        "pass".into(),
        b"synthetic",
        Arc::new(|| Ok(())),
        CancellationToken::new(),
    ));
    let mut local = TcpStream::connect(local_address).await.unwrap();
    write_connect(&mut local).await;
    let (mut peer, _) = timeout(Duration::from_secs(2), target.accept())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(peer.read_u8().await.unwrap(), 0x16);
    drop(local);
    let error = timeout(Duration::from_secs(1), job)
        .await
        .expect("must not wait for TLS timeout")
        .unwrap()
        .unwrap_err();
    assert_eq!(error.kind(), io::ErrorKind::InvalidData);
}

async fn write_connect(local: &mut TcpStream) {
    let body = b"\0\x04MQTT\x04\x96\0\x3c\0\x03old\0\x08swb/will\0\x07offline\0\x04pass";
    local.write_all(&[0x10, body.len() as u8]).await.unwrap();
    local.write_all(body).await.unwrap();
}

#[tokio::test]
#[ignore = "Run only via scripts/test-mqtt-auth.mjs with a loopback TLS broker"]
async fn authenticated_loopback() {
    let url = std::env::var("SWB_MQTT_URL").unwrap();
    assert!(url.starts_with("mqtts://127.0.0.1:"));
    let broker = Broker::new(
        &request(&url),
        &url,
        "fixture-user".into(),
        Some(&std::env::var("SWB_MQTT_CA_DER_BASE64").unwrap()),
    )
    .unwrap();
    // Deny after TLS verification, before the first application byte.
    let listener = listen().await.unwrap();
    let address = listener.local_addr().unwrap();
    let revoked = AtomicBool::new(false);
    let check: Authority = Arc::new(move || {
        if revoked.swap(true, Ordering::SeqCst) {
            Err(invalid())
        } else {
            Ok(())
        }
    });
    let task = tokio::spawn(serve(
        listener,
        broker,
        "pass".into(),
        b"fixture-pass",
        check,
        CancellationToken::new(),
    ));
    let mut local = TcpStream::connect(address).await.unwrap();
    write_connect(&mut local).await;
    assert_eq!(
        task.await.unwrap().unwrap_err().kind(),
        io::ErrorKind::PermissionDenied
    );
    drop(local);

    // Use the normal Host setup path, substituting only the OS credential read.
    let runtime = Handle::current();
    let relay = tokio::task::spawn_blocking(move || {
        let mut params = request(&url);
        let relay = start_with(
            &runtime,
            &mut params,
            Arc::new(|| Ok(())),
            |approved, username, name| {
                assert_eq!(
                    (approved, username, name),
                    (url.as_str(), "fixture-user", "fixture")
                );
                Ok(b"fixture-pass")
            },
        )
        .unwrap();
        let offer = serde_json::to_value(params.remove("hostRelay").unwrap()).unwrap();
        assert_eq!(params, request(&url));
        println!(
            "SWB_RELAY {} {}",
            offer["port"],
            offer["ticket"].as_str().unwrap()
        );
        relay
    })
    .await
    .unwrap();
    timeout(Duration::from_secs(18), async {
        while !relay.task.is_finished() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap();
    relay.poll().unwrap().unwrap();
}
