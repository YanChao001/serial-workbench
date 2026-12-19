use super::*;
use futures_util::FutureExt;
use std::path::PathBuf;
use tokio::time::timeout;

#[tokio::test]
#[ignore = "Requires built web assets, Chromium and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn paired_browser_virtual_loopback_series() {
    let host = mapped_capture_browser::host_with_bundled_runtime().await;
    let result = std::panic::AssertUnwindSafe(check(&host))
        .catch_unwind()
        .await;
    host.finish().await;
    if let Err(failure) = result {
        std::panic::resume_unwind(failure);
    }
}

fn setting(name: &str, default: u64, min: u64, max: u64) -> u64 {
    let raw = match std::env::var(name) {
        Ok(value) => value,
        Err(std::env::VarError::NotPresent) => return default,
        Err(_) => panic!("{name} must be a decimal integer"),
    };
    let value = raw
        .parse::<u64>()
        .unwrap_or_else(|_| panic!("{name} must be a decimal integer"));
    assert!(
        raw == value.to_string() && (min..=max).contains(&value),
        "{name} must be a decimal integer in {min}..={max}"
    );
    value
}

async fn check(host: &Fixture) {
    let rounds = setting("SWB_TEST_LOOPBACK_ROUNDS", 3, 3, 100) as usize;
    let interval = setting("SWB_TEST_LOOPBACK_INTERVAL_S", 1, 0, 3600);
    let output = PathBuf::from(
        std::env::var_os("SWB_TEST_LOOPBACK_OUTPUT").expect("Loopback evidence directory"),
    );
    timeout(Duration::from_secs(30), async {
        loop {
            let query = host.query(
                &host.control,
                "node.packages.runtime",
                host.host(),
                json!({"id":"swb.builtin.automation"}),
            );
            let RpcResult::Query(QueryResult::NodePackageRuntime(runtime)) = success(
                host.control
                    .request(RpcRequest::Query(query))
                    .await
                    .unwrap(),
            ) else {
                panic!("Expected automation runtime")
            };
            assert_ne!(
                runtime.phase,
                NodePackageRuntimePhase::Failed,
                "{runtime:?}"
            );
            if runtime.phase == NodePackageRuntimePhase::Active {
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .expect("Bundled automation not active");

    let before = million_row_workload::metrics(host).await;
    let session = run_echo_browser_with_options(
        host,
        &output,
        "paired-browser-loopback.mjs",
        json!({"rounds": rounds, "intervalSeconds": interval}),
        Duration::from_secs(60 + rounds as u64 * (16 + interval)),
    )
    .await;
    let browser: Value =
        serde_json::from_slice(&std::fs::read(output.join("browser-receipt.json")).unwrap())
            .unwrap();
    let tags = browser["runTags"].as_array().unwrap();
    assert_eq!(tags.len(), rounds);
    let after_browser = million_row_workload::metrics(host).await;
    let raw = host.user.connect_raw().await.unwrap();
    let mut tx = Vec::new();
    let mut rx = Vec::new();
    let mut operations = Vec::new();
    let mut raw_pages = 0_usize;
    let mut seq = 1_u64;
    timeout(Duration::from_secs(30), async {
        loop {
            let query = host.query(
                &host.user,
                "stream.read",
                session.clone(),
                json!({
                    "sessionId":session.session_id, "sessionEpoch":session.session_epoch,
                    "startEventSeq":seq.to_string(), "maxEvents":"100", "maxBytes":"65536",
                }),
            );
            let RpcResult::Query(QueryResult::StreamRead(page)) =
                success(raw.request(RpcRequest::Query(query)).await.unwrap())
            else {
                panic!("Expected independent Raw evidence")
            };
            raw_pages += 1;
            assert!(!page.events.is_empty(), "Empty Raw page at event {seq}");
            for event in page.events {
                assert_eq!(event.event_seq.get(), seq);
                seq += 1;
                assert_eq!(event.host_id, session.host_id);
                assert_eq!(event.instance_epoch, host.user.attachment().instance_epoch);
                assert_eq!(Some(&event.session_id), session.session_id.as_ref());
                assert_eq!(Some(event.session_epoch), session.session_epoch);
                match event.payload {
                    RawPayload::Tx(receipt) => {
                        assert_eq!(receipt.outcome, TxOutcome::Accepted);
                        assert_eq!(receipt.byte_start.get(), tx.len() as u64);
                        assert!(receipt.unknown_ranges.is_empty());
                        assert_eq!(
                            receipt.accepted_ranges,
                            vec![ByteRange {
                                start: 0.into(),
                                end: 64.into()
                            }]
                        );
                        let bytes = STANDARD.decode(receipt.bytes_base64.as_str()).unwrap();
                        assert_eq!(bytes.len(), 64);
                        tx.extend(bytes);
                        assert_eq!(receipt.byte_end.get(), tx.len() as u64);
                        operations.push(receipt.operation_id);
                    }
                    RawPayload::Rx(payload) => {
                        assert_eq!(payload.byte_start.get(), rx.len() as u64);
                        rx.extend(STANDARD.decode(payload.bytes_base64.as_str()).unwrap());
                        assert_eq!(payload.byte_end.get(), rx.len() as u64);
                    }
                    RawPayload::Gap(gap) => panic!("Unexpected loopback gap: {gap:?}"),
                    _ => {}
                }
            }
            assert_eq!(page.next_event_seq.get(), seq);
            if !page.has_more {
                break;
            }
        }
    })
    .await
    .expect("Timed out reading independent loopback evidence");
    raw.close().await.unwrap();
    assert_eq!(operations.len(), rounds * 4);
    assert_eq!(
        operations
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len(),
        rounds * 4
    );
    assert_eq!(tx.len(), rounds * 256);
    assert_eq!(rx, tx);
    let mut seen = std::collections::HashSet::new();
    for (round, tag) in tx.as_chunks::<256>().0.iter().zip(tags) {
        let run = &round[8..16];
        assert!(seen.insert(run));
        assert_eq!(
            tag.as_str().unwrap(),
            format!("{:016x}", u64::from_be_bytes(run.try_into().unwrap()))
        );
        for (index, frame) in round.as_chunks::<64>().0.iter().enumerate() {
            assert_eq!(&frame[..4], &1_u32.to_le_bytes());
            assert_eq!(&frame[4..8], &((index + 1) as u32).to_le_bytes());
            assert_eq!(&frame[8..16], run);
            // The same seed and sequence must reproduce the first round's payload.
            assert_eq!(&frame[16..], &tx[index * 64 + 16..(index + 1) * 64]);
        }
    }
    // The UI keeps frame details only for the last round. Derive the reference from Raw.
    let last_round_frames: Vec<_> = (operations.len() - 4..operations.len())
        .map(|i| {
            let range = i * 64..(i + 1) * 64;
            let echoed = &rx[range.clone()];
            json!({
                "sequence": u32::from_le_bytes(echoed[4..8].try_into().unwrap()),
                "operationId": operations[i],
                "tx": format!("{:08X}", support::crc32(&tx[range])),
                "rx": format!("{:08X}", support::crc32(echoed)),
            })
        })
        .collect();
    assert_eq!(browser["lastRoundFrames"], json!(last_round_frames));
    let closed = host
        .action(&host.user, "session.close", session.clone(), json!({}))
        .await;
    assert_eq!(
        closed.state,
        OperationState::Succeeded,
        "{:?}",
        closed.error
    );
    let after_close = million_row_workload::metrics(host).await;
    assert_eq!(after_close.reader.used_bytes, before.reader.used_bytes);
    assert_eq!(
        after_close.capture_queue.used_bytes,
        before.capture_queue.used_bytes
    );
    for sample in [&before, &after_browser, &after_close] {
        assert_eq!(sample.host_id, session.host_id);
        assert_eq!(sample.instance_epoch, host.user.attachment().instance_epoch);
        assert_eq!(sample.process_id, before.process_id);
    }
    std::fs::write(
        output.join("host-receipt.json"),
        serde_json::to_vec_pretty(&json!({
            "rounds": rounds, "intervalSeconds": interval, "rawPages": raw_pages,
            "resources":{"before":before,"afterBrowser":after_browser,"afterClose":after_close},
            "target": session, "runTags": tags, "txOperationIds": operations,
            "txBytes": tx.len(), "rxBytes": rx.len(), "comparedBits": operations.len() * 48 * 8,
            "echoBase64":STANDARD.encode(rx), "lastRoundFrames":last_round_frames,
        }))
        .unwrap(),
    )
    .unwrap();
}
