use super::*;

const SAMPLES: &str = include_str!("../../../../scripts/fixtures/response-faults.json");

fn bytes(hex: &Value) -> Vec<u8> {
    hex.as_str()
        .unwrap()
        .split_ascii_whitespace()
        .map(|s| u8::from_str_radix(s, 16).unwrap())
        .collect()
}

pub(super) fn answer(request: &[u8], chunks: &mut VecDeque<(std::time::Instant, Arc<[u8]>)>) {
    let now = std::time::Instant::now();
    let [index] = request else {
        panic!("Unexpected probe {request:?}")
    };
    if *index == 0 {
        chunks.push_back((now, Arc::from([0x55, 0xaa])));
        return;
    }
    let samples: Vec<Value> = serde_json::from_str(SAMPLES).unwrap();
    for frame in samples[usize::from(*index - 1)]["frames"]
        .as_array()
        .unwrap()
    {
        let delay = Duration::from_millis(frame["atMs"].as_u64().unwrap());
        chunks.push_back((now + delay, bytes(&frame["hex"]).into()));
    }
}

#[tokio::test]
#[ignore = "requires prepared Node and the signed automation receipt"]
async fn native_automation_response_faults() {
    let package = signed_reference("SWB_TEST_SIGNED_AUTOMATION_RECEIPT");
    let open_virtual = DeviceService::virtual_opener();
    let opener: TransportOpener = Arc::new(move |id, config| {
        Ok(Box::new(ScheduledPeer {
            inner: open_virtual(id, config)?,
            chunks: VecDeque::new(),
            script: PeerScript::ResponseFaults,
        }))
    });
    with_embedded_opener(opener, async move |profile| {
        let bridge = DesktopHostBridge::new(profile.to_owned());
        let desktop = bridge.attach("main").await.unwrap();
        let client = &desktop.attachment;
        install_signed_reference(&bridge, &desktop, package, "swb.reference.automation").await;
        let session = open_peer(&bridge, &desktop).await;
        let run = async |probe: u8, expected: &[u8], timeout_ms: u64, observe_ms: u64| {
            let operation = invoke(&bridge, client, &session, RUN, json!({
                "responseTimeoutMs":timeout_ms,
                "lateResponseWaitMs":observe_ms,
                "steps":[step(&[probe], expected)]
            }), ExecutionMode::Independent).await;
            result(&bridge, client, operation).await
        };
        let samples: Vec<Value> = serde_json::from_str(SAMPLES).unwrap();
        let mut end = 0;
        for sample in &samples {
            let probe = u8::try_from(sample["round"].as_u64().unwrap()).unwrap();
            let expected = bytes(&sample["expectedHex"]);
            let (outcome, observe) = match sample["outcome"].as_str().unwrap() {
                "mismatch" => ("unexpected_response", 0),
                "late" => ("response_timeout", 3000),
                "timeout" => ("response_timeout", 0),
                "duplicate" => ("matched", 0),
                other => panic!("Unknown sample {other}"),
            };
            let report = run(probe, &expected, sample["timeoutMs"].as_u64().unwrap(), observe).await;
            assert_eq!(report["outcome"], outcome, "{sample}: {report}");
            let attempt = &report["attempted"][0];
            assert_eq!(attempt.get("lateResponse").is_some(), observe != 0, "{report}");
            assert_eq!(attempt.get("source").is_some(), outcome == "matched", "{report}");
            if outcome == "matched" || observe != 0 {
                let source = &attempt[if observe == 0 { "source" } else { "lateResponse" }];
                assert_eq!(source["sessionId"], session.id.as_str());
                assert_eq!(source["byteStart"], end.to_string());
                assert_eq!(source["byteEnd"], (end + expected.len() as u64).to_string());
            }
            for frame in sample["frames"].as_array().unwrap() {
                let payload = bytes(&frame["hex"]);
                end += payload.len() as u64;
                let page = wait_reference_rx_end(&bridge, client, &session, end).await;
                assert!(page.events.iter().any(|event| matches!(&event.payload, RawPayload::Rx(rx)
                    if rx.byte_end.get() == end && rx.bytes_base64.as_str() == STANDARD.encode(&payload))));
            }
            eprintln!("fault={} observed={outcome} rx_end={end}", sample["case"]);
        }

        // 新请求使用相同的应答。来源偏移必须跳过上一轮的两份副本。
        assert_eq!(end, 10);
        let recovered = run(0, &[0x55,0xaa], 2000, 0).await;
        assert_eq!(recovered["outcome"], "matched", "{recovered}");
        let source = &recovered["attempted"][0]["source"];
        assert_eq!(source["sessionId"], session.id.as_str());
        assert_eq!(source["byteStart"], "10");
        assert_eq!(source["byteEnd"], "12");
        eprintln!("response_faults same_session_recovery=matched rx_range=10..12");
    }).await;
}
