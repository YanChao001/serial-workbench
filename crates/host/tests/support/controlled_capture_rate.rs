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
    let mut failures = Vec::new();
    for size in [3_000, 6_000, 12_000] {
        let rate = size * 100;
        println!("controlled_rate_start {rate} B/s");
        let (fixture, peer, probe, gate) = reconnect_fixture().await;
        let result = std::panic::AssertUnwindSafe(timeout(
            Duration::from_secs(60),
            measure(&fixture, peer, size),
        ))
        .catch_unwind()
        .await;
        gate.release();
        fixture.finish().await;
        assert!(probe.writes.lock().unwrap().is_empty());
        // 每档使用独立的 Host 和临时目录。保留 panic 的原始输出，最后汇总所有未过档位。
        match result {
            Ok(Ok(receipt)) => {
                println!("controlled_capture_rate {receipt}");
                if receipt["cadenceMet"] != true {
                    failures.push((rate, "input cadence"));
                }
            }
            Ok(Err(_)) => failures.push((rate, "timeout")),
            Err(_) => failures.push((rate, "assertion")),
        }
    }
    assert!(
        failures.is_empty(),
        "Controlled rates failed (B/s): {failures:?}"
    );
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
        let mut latest_wake = Duration::ZERO;
        let mut previous = start;
        let mut first_full = None;
        for (index, bytes) in source.chunks_exact(size).enumerate() {
            let deadline = start + PERIOD * (index as u32 + 1);
            std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
            let wake = Instant::now();
            let wake_late = wake.saturating_duration_since(deadline);
            latest_wake = latest_wake.max(wake_late);
            let mut waited = false;
            loop {
                match peer.try_send(Some(bytes)) {
                    Ok(()) => break,
                    Err(TrySendError::Full(_)) => {
                        // 不在阻塞线程无限等待。超过下个供数时点仍满，立即报告未交付批次。
                        assert!(
                            deadline.elapsed() < PERIOD,
                            "Input still full at next deadline: batch {index} (zero-based), {size} bytes per batch, {} bytes sent, woke {} us late, {} us from previous enqueue to wake, now {} us late",
                            index * size,
                            wake_late.as_micros(),
                            wake.duration_since(previous).as_micros(),
                            deadline.elapsed().as_micros()
                        );
                        waited = true;
                        std::thread::sleep(Duration::from_millis(1));
                    }
                    Err(TrySendError::Disconnected(_)) => panic!("Peer disconnected"),
                }
            }
            let sent = Instant::now();
            if waited {
                full += 1;
                // 只保存首个满槽的时间，不在供数过程中序列化或写日志。
                first_full.get_or_insert((
                    index,
                    wake_late,
                    wake.duration_since(previous),
                    sent.duration_since(wake),
                ));
            }
            previous = sent;
            latest = latest.max(sent.saturating_duration_since(deadline));
        }
        let detail = first_full.map(|(index, late, gap, wait)| {
            json!({
                "batch": index, "wakeLateUs": late.as_micros(),
                "previousEnqueueToWakeUs": gap.as_micros(), "retryUs": wait.as_micros(),
            })
        });
        (
            previous.duration_since(start),
            latest,
            full,
            latest_wake,
            detail,
        )
    });
    let (sent, counters, raw_digest) = tokio::join!(
        async { producer.await.unwrap() },
        receive::observe(f, &target, start, source.len()),
        read_raw(f, &target, &raw, source),
    );
    let (elapsed, late, full, wake, first_full) = sent;
    assert_eq!(digest, raw_digest);
    let mut receipt = json!({
        "targetBytesPerSecond": size * 100, "sourceBytes": source.len(),
        "sourceDurationUs": elapsed.as_micros(), "fullSlots": full,
        "actualBytesPerSecond": (source.len() as f64 / elapsed.as_secs_f64()).round() as u64,
        "cadenceMet": full == 0 && late < PERIOD,
        "maxLateUs": late.as_micros(), "maxWakeLateUs": wake.as_micros(),
        "firstFullSlot": first_full, "rawSha256": raw_digest,
        "receivedBytes": counters["rxBytes"],
        "controlSamples": counters["control"].as_array().unwrap().len(),
        "controlP95Us": counters["controlP95Us"], "controlMaxUs": counters["controlMaxUs"]
    });
    // 录制意外终止时，仍保留已完成的供数与 Raw 核对，不把它算作封存成功。
    println!("controlled_source_rate {receipt}");
    let (sealed, _) = capture.stop_and_verify(f, &target, &control, CHUNKS).await;
    assert_eq!(sealed["rawSha256"], digest);
    assert_eq!(sealed["rxBytes"], source.len());
    drop(raw);
    receipt["afterRelease"] = capture.after_exit(f, &control).await;
    receipt["recording"] = sealed;
    receipt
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
