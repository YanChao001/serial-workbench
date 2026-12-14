use super::*;
use tokio::sync::watch;

const BLOCK: usize = 12_000;
const BATCHES: usize = 1_500;
const ROUNDS: usize = 4;
const BYTES: usize = BLOCK * BATCHES;

#[tokio::test]
#[ignore = "Controlled Host IPC retention, RSS and recording workload"]
async fn paused_reader_recovers_after_repeated_source_eviction() {
    let (f, peer, probe, gate) = reconnect_fixture().await;
    let result =
        std::panic::AssertUnwindSafe(timeout(Duration::from_secs(300), exercise(&f, &peer)))
            .catch_unwind()
            .await;
    gate.release();
    timeout(Duration::from_secs(15), f.finish()).await.unwrap();
    assert!(probe.writes.lock().unwrap().is_empty());
    result
        .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        .expect("Retention exercise timed out");
}

async fn feed(peer: &PeerInput, data: &'static [u8], sent: watch::Sender<usize>) {
    for (index, block) in data.as_chunks::<BLOCK>().0.iter().enumerate() {
        loop {
            tokio::time::sleep(PERIOD).await;
            match peer.try_send(Some(block)) {
                Ok(()) => break,
                Err(TrySendError::Full(_)) => continue,
                Err(TrySendError::Disconnected(_)) => panic!("Controlled peer disconnected"),
            }
        }
        sent.send_replace(index + 1);
    }
}

// 供数不等待查询。分别记录发起时已送入对端的批数和查询耗时，避免把它当作 Host 实收水位。
async fn sample_capture(
    f: &Fixture,
    control: &HostClient,
    capture: &recording::Recording,
    start: Instant,
    round: usize,
    mut sent: watch::Receiver<usize>,
) {
    let mut timer = tokio::time::interval(Duration::from_secs(1));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = sent.wait_for(|count| *count == BATCHES) => return,
            _ = timer.tick() => {}
        }
        let issued = start.elapsed().as_micros();
        let offered = round * BATCHES + *sent.borrow();
        let (metrics, (status, status_us)) =
            tokio::join!(recording::metrics(f, control), capture.status(f));
        println!(
            "raw_retention_progress {}",
            json!({
                "round": round+1, "issuedUs": issued, "offeredBatches": offered,
                "completedUs": start.elapsed().as_micros(), "statusUs": status_us,
                "queue": metrics.capture_queue, "state": status.summary.state,
                "watermarks": status.summary.watermarks,
            })
        );
        if status.summary.state != CaptureState::Recording {
            // 两路仍须继续核对。最后由 stop_and_verify 报告录制操作终态和失败详情。
            return;
        }
    }
}

async fn expired(client: &HostClient, raw: &RawConnection, target: &Target, seq: u64) -> Cursor {
    let RpcReply::Failure { error, .. } = raw.request(raw_page(client, target, seq)).await.unwrap()
    else {
        panic!("Expired reader silently skipped lost data");
    };
    assert_eq!(error.code, "CURSOR_EXPIRED");
    let details = serde_json::to_value(error.details.unwrap()).unwrap();
    assert_eq!(details["snapshotRequired"], true);
    let oldest: Cursor = serde_json::from_value(details["oldestCursor"].clone()).unwrap();
    assert_eq!(
        details["scopeId"],
        serde_json::to_value(&oldest.scope_id).unwrap()
    );
    oldest
}

async fn exercise(f: &Fixture, peer: &PeerInput) {
    let target = open_bound_serial(f).await;
    let control = capture_control(f).await;
    let capture = recording::start(f, &target, &control).await;
    let (fast, relay, slow) = readers(f).await;
    // 对端接收静态切片。各轮平移一批，同一位置的内容可区分，输入内存不随供数累加。
    static DATA: LazyLock<Vec<u8>> = LazyLock::new(|| {
        (0..((BYTES + BLOCK * (ROUNDS - 1)) / 8) as u64)
            .flat_map(u64::to_be_bytes)
            .collect()
    });
    let mut hash = Sha256::new();
    let mut next = RawPosition::default();
    let mut paused = next;
    let start = Instant::now();
    for round in 0..ROUNDS {
        let base = round * BYTES;
        let source = &DATA[round * BLOCK..round * BLOCK + BYTES];
        hash.update(source);
        let mut boundaries = Vec::with_capacity(BATCHES);
        let mut fast_encoded = 0;
        let mut slow_encoded = 0;
        let (sent, progress) = watch::channel(0);
        let (_, digest, control_samples, _) = tokio::join!(
            feed(peer, source, sent),
            next.read(
                &f.client,
                &target,
                &fast,
                source,
                async |seq, end, encoded| {
                    boundaries.push((seq, end));
                    fast_encoded += encoded.len();
                }
            ),
            receive::observe(f, &target, Instant::now(), base + BYTES),
            sample_capture(f, &control, &capture, start, round, progress),
        );
        assert_eq!(digest, format!("{:x}", Sha256::digest(source)));
        // 配置事件也占序号。按快路实收的 RX 边界核对恢复位置。
        assert_eq!(next.offset, base + BYTES);
        assert_eq!(boundaries.len(), BATCHES);
        let oldest = expired(&relay, &slow, &target, paused.seq).await;
        let lost = oldest.position.get();
        assert!((paused.seq..next.seq - 1).contains(&lost));
        // 返回边界前一条仍须过期，边界后一条开始可连续读取。
        assert_eq!(expired(&relay, &slow, &target, lost).await, oldest);
        let offset = boundaries
            .iter()
            .rev()
            .find(|(seq, _)| *seq <= lost)
            .expect("Expected dropped RX bytes")
            .1;
        assert!(offset > base && offset < next.offset);
        let suffix = &source[offset - base..];
        paused = RawPosition {
            seq: lost + 1,
            offset,
        };
        let restored = paused
            .read(&relay, &target, &slow, suffix, async |_, _, encoded| {
                slow_encoded += encoded.len();
            })
            .await;
        assert_eq!(restored, format!("{:x}", Sha256::digest(suffix)));
        assert_eq!(paused, next);
        let sample = recording::metrics(f, &control).await;
        assert!(sample.rss_bytes.get() > 0 && sample.rss_peak_bytes >= sample.rss_bytes);
        assert!(
            sample.source.used_bytes.get()
                <= serial_workbench_host::stream::StreamLimits::default().source_bytes as u64
        );
        println!(
            "raw_retention {}",
            json!({
                "round":round+1,"elapsedMs":start.elapsed().as_millis(),"rxBytes":next.offset,
                "fastBase64Bytes":fast_encoded,"slowBase64Bytes":slow_encoded,
                "expiredThrough":lost,"resumeByte":offset,"restoredBytes":suffix.len(),
                "controlP95Us":control_samples["controlP95Us"],"rss":sample.rss_bytes,"rssPeak":sample.rss_peak_bytes,
                "source":sample.source,"reader":sample.reader,"capture":sample.capture_queue
            })
        );
    }
    // 72 MB 归档的完整校验随数据量增长。停止接纳仍限 8 秒，终态与独立回放分别核对。
    let (sealed, _) = capture
        .stop_and_verify_with_limit(
            f,
            &target,
            &control,
            ROUNDS * BATCHES,
            Duration::from_secs(60),
        )
        .await;
    assert_eq!(sealed["rxBytes"], ROUNDS * BYTES);
    assert_eq!(sealed["rawSha256"], format!("{:x}", hash.finalize()));
    drop((fast, slow, relay));
    let released = capture.after_exit(f, &control).await;
    println!(
        "raw_retention_sealed {}",
        json!({"stopAdmissionUs":sealed["stopAdmissionUs"],"stopTerminalUs":sealed["stopTerminalUs"],"ownerTerminalUs":sealed["ownerTerminalUs"],"watermarks":sealed["watermarks"],"sha256":sealed["rawSha256"],"afterRelease":released})
    );
}
