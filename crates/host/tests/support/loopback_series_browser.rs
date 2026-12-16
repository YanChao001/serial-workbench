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

async fn check(host: &Fixture) {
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

    let session = run_echo_browser(host, &output, "paired-browser-loopback.mjs").await;
    let browser: Value =
        serde_json::from_slice(&std::fs::read(output.join("browser-receipt.json")).unwrap())
            .unwrap();
    let tags = browser["runTags"].as_array().unwrap();
    assert_eq!(tags.len(), 3);
    let raw = host.user.connect_raw().await.unwrap();
    let query = host.query(
        &host.user,
        "stream.read",
        session.clone(),
        json!({
            "sessionId":session.session_id, "sessionEpoch":session.session_epoch,
            "startEventSeq":"1", "maxEvents":"100", "maxBytes":"65536",
        }),
    );
    let RpcResult::Query(QueryResult::StreamRead(page)) =
        success(raw.request(RpcRequest::Query(query)).await.unwrap())
    else {
        panic!("Expected independent Raw evidence")
    };
    raw.close().await.unwrap();
    assert!(!page.has_more);
    let mut tx = Vec::new();
    let mut rx = Vec::new();
    let mut operations = Vec::new();
    for event in page.events {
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
            _ => {}
        }
    }
    assert_eq!(
        operations
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len(),
        12
    );
    assert_eq!(tx.len(), 768);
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
    std::fs::write(
        output.join("host-receipt.json"),
        serde_json::to_vec_pretty(&json!({
            "target": session, "runTags": tags, "txOperationIds": operations,
            "txBytes": tx.len(), "rxBytes": rx.len(), "comparedBits": operations.len() * 48 * 8,
            "echoBase64":STANDARD.encode(rx),
        }))
        .unwrap(),
    )
    .unwrap();
}
