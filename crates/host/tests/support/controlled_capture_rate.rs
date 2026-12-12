use super::*;
use sha2::{Digest, Sha256};
use std::sync::{LazyLock, mpsc::TrySendError};

// 8N1 每字节占 10 位。仅模拟 Host 收到的字节量，内存对端不设置物理波特率。
const CHUNKS: usize = 1_000;
const PERIOD: Duration = Duration::from_millis(10);
const MAX_BYTES: usize = CHUNKS * 12_000;
static SOURCE: LazyLock<Vec<u8>> = LazyLock::new(|| {
    (0..(MAX_BYTES / 8) as u64)
        .flat_map(u64::to_be_bytes)
        .collect()
});

#[tokio::test]
#[ignore = "Controlled IPC and disk workload, ten seconds per rate"]
async fn records_and_reads_three_payload_rates() {
    for size in [3_000, 6_000, 12_000] {
        let (fixture, peer, probe, gate) = reconnect_fixture().await;
        let result = std::panic::AssertUnwindSafe(timeout(
            Duration::from_secs(60),
            measure(&fixture, peer, size),
        ))
        .catch_unwind()
        .await;
        gate.release();
        fixture.finish().await;
        let receipt = match result {
            Ok(value) => value.expect("Controlled capture rate timed out"),
            Err(error) => std::panic::resume_unwind(error),
        };
        assert!(probe.writes.lock().unwrap().is_empty());
        println!("controlled_capture_rate {receipt}");
    }
}

async fn measure(f: &Fixture, peer: PeerInput, size: usize) -> serde_json::Value {
    let source = &SOURCE[..size * CHUNKS];
    let digest = format!("{:x}", Sha256::digest(source));
    let target = open_bound_serial(f).await;
    let mut options = ConnectOptions::new(
        f._dir.path().to_path_buf(),
        f.client.attachment().client_id.clone(),
        ClientKind::Desktop,
    );
    options.user_control_credential = Some(read_user_control_credential(f._dir.path()).unwrap());
    let control = HostClient::connect(options).await.unwrap();
    let capture = recording::start(f, &target, &control).await;
    let raw = f.client.connect_raw().await.unwrap();
    let start = Instant::now();
    let producer = tokio::task::spawn_blocking(move || {
        let mut full = 0;
        let mut latest = Duration::ZERO;
        for (index, bytes) in source.chunks_exact(size).enumerate() {
            let deadline = start + PERIOD * (index as u32 + 1);
            std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
            match peer.try_send(Some(bytes)) {
                Ok(()) => {}
                Err(TrySendError::Full(batch)) => {
                    full += 1;
                    peer.send(batch).expect("Peer disconnected while waiting");
                }
                Err(TrySendError::Disconnected(_)) => panic!("Peer disconnected"),
            }
            latest = latest.max(deadline.elapsed());
        }
        (start.elapsed(), latest, full)
    });
    let (sent, counters, raw_digest) = tokio::join!(
        producer,
        receive::observe(f, &target, start, source.len()),
        read_raw(f, &target, &raw, source),
    );
    let (elapsed, late, full) = sent.unwrap();
    let (sealed, _) = capture.stop_and_verify(f, &target, &control, CHUNKS).await;
    assert_eq!(digest, raw_digest);
    assert_eq!(sealed["rawSha256"], digest);
    assert_eq!(sealed["rxBytes"], source.len());
    drop(raw);
    capture.after_exit(f, &control).await;
    json!({
        "targetBytesPerSecond": size * 100, "sourceBytes": source.len(),
        "sourceDurationUs": elapsed.as_micros(), "fullSlots": full,
        "maxLateUs": late.as_micros(), "rawSha256": raw_digest,
        "receivedBytes": counters["rxBytes"], "recording": sealed,
        "controlSamples": counters["control"].as_array().unwrap().len(),
        "controlP95Us": counters["controlP95Us"], "controlMaxUs": counters["controlMaxUs"]
    })
}

// 按流位置逐字节比对，既不依赖 Raw 分页大小，也不依赖每次读取的字节数。
async fn read_raw(f: &Fixture, target: &Target, raw: &RawConnection, expected: &[u8]) -> String {
    let mut event_seq = 1u64;
    let mut offset = 0;
    let mut digest = Sha256::new();
    while offset < expected.len() {
        let query = f.query(
            target,
            "stream.read",
            json!({
                "sessionId": target.id, "sessionEpoch": target.session_epoch,
                "startEventSeq": event_seq.to_string(), "maxEvents":"100", "maxBytes":"262144"
            }),
        );
        let RpcResult::Query(QueryResult::StreamRead(page)) =
            success(raw.request(RpcRequest::Query(query)).await.unwrap())
        else {
            panic!("Expected controlled Raw page")
        };
        for event in &page.events {
            assert_eq!(event.event_seq.get(), event_seq);
            assert_eq!(event.session_id, target.id);
            assert_eq!(Some(event.session_epoch), target.session_epoch);
            event_seq += 1;
            match &event.payload {
                RawPayload::Rx(rx) => {
                    let bytes = STANDARD.decode(rx.bytes_base64.as_str()).unwrap();
                    assert_eq!(rx.byte_start.get(), offset as u64);
                    let end = offset + bytes.len();
                    assert_eq!(rx.byte_end.get(), end as u64);
                    assert!(
                        bytes == expected[offset..end],
                        "Unexpected RX data at {offset}"
                    );
                    digest.update(bytes);
                    offset = end;
                }
                RawPayload::Gap(gap) => panic!("Unexpected source gap: {gap:?}"),
                _ => {}
            }
        }
        if !page.has_more && offset < expected.len() {
            tokio::time::sleep(PERIOD).await;
        }
    }
    format!("{:x}", digest.finalize())
}
