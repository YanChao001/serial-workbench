use super::*;
use sequence_audit::SequenceAudit;
use sha2::{Digest, Sha256};
use std::sync::{LazyLock, OnceLock, mpsc::TrySendError};

#[path = "controlled_node_gc.rs"]
mod node_gc;
#[path = "controlled_retention.rs"]
mod retention;

// 8N1 每字节占 10 位。仅模拟 Host 收到的字节量，内存对端不设置物理波特率。
const CHUNKS: usize = 1_000;
const PERIOD: Duration = Duration::from_millis(10);
const MAX_BYTES: usize = CHUNKS * 12_000;
static SOURCE: LazyLock<Vec<u8>> = LazyLock::new(|| {
    (0..(MAX_BYTES / 8) as u64)
        .flat_map(u64::to_be_bytes)
        .collect()
});

// Mac 托管机的休眠可能跨过下一批时点。仅在显式运行的短测中让供数线程独占一个核的预算。
fn wait_for_batch(deadline: Instant) -> Instant {
    if cfg!(target_os = "macos") {
        loop {
            let now = Instant::now();
            if now >= deadline {
                return now;
            }
            std::hint::spin_loop();
        }
    }
    std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
    Instant::now()
}

// 首次晚醒仍按实测时间计入供数统计。只有满槽后的重试受下一批时点限制。
fn input_attempt_allowed(deadline: Instant, attempt: Instant, retry: bool) -> bool {
    !retry || attempt < deadline + PERIOD
}

#[test]
fn input_retry_excludes_next_deadline_but_preserves_late_first_attempt() {
    let deadline = Instant::now();
    let next = deadline + PERIOD;
    let tick = Duration::from_nanos(1);
    assert!(input_attempt_allowed(deadline, next - tick, true));
    for attempt in [next, next + tick] {
        assert!(!input_attempt_allowed(deadline, attempt, true));
        assert!(input_attempt_allowed(deadline, attempt, false));
    }
}

#[derive(Debug)]
struct Sent {
    deadline: Instant,
    wake: Instant,
    attempt: Instant,
    returned: Instant,
}

impl Sent {
    // 单槽可能在 try_send 返回前已被读走。只能界定入队到观察到接收返回的区间。
    fn read_delay(&self, taken: Instant) -> (Duration, Duration) {
        (
            taken.saturating_duration_since(self.returned),
            taken.saturating_duration_since(self.attempt),
        )
    }
}

#[derive(Default)]
struct BatchTiming {
    sent: OnceLock<Sent>,
    read: OnceLock<(Instant, Instant)>,
}

// 单生产者和单读者按 FIFO 分别写同一序号的两个槽位。热路径不分配、不输出。
struct ReadTrace {
    batches: Vec<BatchTiming>,
    count: AtomicUsize,
}

impl ReadTrace {
    fn new(count: usize) -> Self {
        Self {
            batches: (0..count).map(|_| BatchTiming::default()).collect(),
            count: AtomicUsize::new(0),
        }
    }

    fn observe(&self, entered: Instant, taken: Instant) {
        let index = self.count.fetch_add(1, Ordering::Relaxed);
        if let Some(batch) = self.batches.get(index) {
            batch.read.set((entered, taken)).unwrap();
        }
    }

    fn previous(&self, index: usize) -> Option<serde_json::Value> {
        let previous = index.checked_sub(1)?;
        let batch = self.batches.get(previous)?;
        let sent = batch.sent.get()?;
        let late = |time: Instant| time.saturating_duration_since(sent.deadline).as_micros();
        let read = batch.read.get().map(|&(entered, taken)| {
            let order = if entered < sent.attempt {
                "beforeAttempt"
            } else if entered > sent.returned {
                "afterReturn"
            } else {
                "overlap"
            };
            let (lower, upper) = sent.read_delay(taken);
            json!({
                "beginVsSend": order, "beginToTakeUs": taken.duration_since(entered).as_micros(),
                "takeLateUs": late(taken), "delayLowerUs": lower.as_micros(),
                "delayUpperUs": upper.as_micros(),
            })
        });
        Some(json!({
            "batch": previous, "wakeLateUs": late(sent.wake),
            "attemptLateUs": late(sent.attempt), "enqueueLateUs": late(sent.returned),
            "read": read,
        }))
    }

    fn summary(&self) -> serde_json::Value {
        let reads = self.count.load(Ordering::Relaxed);
        assert_eq!(reads, self.batches.len(), "unexpected peer read count");
        let (mut latest, mut low, mut high) = (Duration::ZERO, Duration::ZERO, Duration::ZERO);
        for (index, batch) in self.batches.iter().enumerate() {
            let sent = batch
                .sent
                .get()
                .unwrap_or_else(|| panic!("missing send {index}"));
            let &(_, taken) = batch
                .read
                .get()
                .unwrap_or_else(|| panic!("missing read {index}"));
            assert!(
                taken >= sent.attempt,
                "read preceded send attempt for batch {index}"
            );
            let (lower, upper) = sent.read_delay(taken);
            latest = latest.max(taken.saturating_duration_since(sent.deadline));
            low = low.max(lower);
            high = high.max(upper);
        }
        json!({
            "batches": reads, "maxTakeLateUs": latest.as_micros(),
            "maxDelayLowerUs": low.as_micros(), "maxDelayUpperUs": high.as_micros(),
        })
    }
}

#[test]
fn peer_read_timing_bounds_send_races_and_names_the_previous_batch() {
    let trace = ReadTrace::new(3);
    let origin = Instant::now();
    for (index, (entered, taken, order)) in [
        (1, 4, "beforeAttempt"),
        (4, 6, "overlap"),
        (7, 9, "afterReturn"),
    ]
    .into_iter()
    .enumerate()
    {
        let at = |us| origin + PERIOD * index as u32 + Duration::from_micros(us);
        trace.observe(at(entered), at(taken));
        trace.batches[index]
            .sent
            .set(Sent {
                deadline: at(0),
                wake: at(2),
                attempt: at(3),
                returned: at(5),
            })
            .unwrap();
        let previous = trace.previous(index + 1).unwrap();
        assert_eq!(previous["batch"], index);
        assert_eq!(previous["read"]["beginVsSend"], order);
        if index == 0 {
            assert_eq!(previous["read"]["delayLowerUs"], 0);
            assert_eq!(previous["read"]["delayUpperUs"], 1);
        }
    }
    assert_eq!(
        trace.summary(),
        json!({
            "batches": 3, "maxTakeLateUs": 9, "maxDelayLowerUs": 4, "maxDelayUpperUs": 6,
        })
    );
}

#[test]
#[should_panic(expected = "unexpected peer read count")]
fn peer_read_timing_rejects_extra_batches() {
    let trace = ReadTrace::new(1);
    let now = Instant::now();
    trace.observe(now, now);
    assert!(trace.previous(0).is_none());
    trace.observe(now, now);
    trace.summary();
}

#[tokio::test]
#[ignore = "Controlled IPC and disk workload, ten seconds per rate"]
async fn records_and_reads_three_payload_rates() {
    let mut failures = Vec::new();
    for size in [3_000, 6_000, 12_000] {
        let rate = size * 100;
        println!("controlled_rate_start {rate} B/s");
        let trace = Arc::new(ReadTrace::new(CHUNKS));
        let reader = trace.clone();
        let (fixture, peer, probe, gate) =
            reconnect_fixture_observed(Some(Box::new(move |entered, taken| {
                reader.observe(entered, taken)
            })))
            .await;
        let result = std::panic::AssertUnwindSafe(timeout(
            Duration::from_secs(60),
            // 封存期间保留发送端，使空读仍按原来的超时等待。
            measure(&fixture, peer.clone(), size, trace.clone()),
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
            Ok(Err(_)) => {
                let sent = trace
                    .batches
                    .iter()
                    .take_while(|b| b.sent.get().is_some())
                    .count();
                eprintln!(
                    "controlled_rate_timeout rate={rate} enqueued={sent}/{CHUNKS} reads={} last={:?}",
                    trace.count.load(Ordering::Relaxed),
                    trace.previous(sent)
                );
                failures.push((rate, "timeout"));
            }
            Err(_) => failures.push((rate, "assertion")),
        }
    }
    assert!(
        failures.is_empty(),
        "Controlled rates failed (B/s): {failures:?}"
    );
}

async fn capture_control(f: &Fixture) -> HostClient {
    let mut options = ConnectOptions::new(
        f._dir.path().to_path_buf(),
        f.client.attachment().client_id.clone(),
        ClientKind::Desktop,
    );
    options.user_control_credential = Some(read_user_control_credential(f._dir.path()).unwrap());
    HostClient::connect(options).await.unwrap()
}

fn first_difference(source: &[u8], offset: usize, bytes: &[u8]) -> Option<usize> {
    if source.get(offset..offset + bytes.len()) == Some(bytes) {
        return None;
    }
    bytes
        .iter()
        .enumerate()
        .find_map(|(i, byte)| (source.get(offset + i) != Some(byte)).then_some(offset + i))
}

#[test]
fn raw_difference_uses_absolute_offsets_including_extra_bytes() {
    assert_eq!(first_difference(b"1234", 2, b"34"), None);
    assert_eq!(first_difference(b"1234", 2, b"35"), Some(3));
    assert_eq!(first_difference(b"1234", 2, b"345"), Some(4));
}

async fn measure(
    f: &Fixture,
    peer: PeerInput,
    size: usize,
    trace: Arc<ReadTrace>,
) -> serde_json::Value {
    let source = &SOURCE[..size * CHUNKS];
    let digest = format!("{:x}", Sha256::digest(source));
    let mut input = SequenceAudit::new(source.len());
    input.observe(source);
    let mut received = SequenceAudit::new(source.len());
    let mut mismatch = None;
    let mut position = RawPosition::default();
    let target = open_bound_serial(f).await;
    let control = capture_control(f).await;
    let mut capture = recording::start(f, &target, &control).await;
    capture.sequence_bytes = Some(source.len());
    let raw = f.client.connect_raw().await.unwrap();
    let producer_trace = trace.clone();
    let start = Instant::now();
    let producer = tokio::task::spawn_blocking(move || {
        let mut full = 0;
        let mut latest = Duration::ZERO;
        let mut latest_wake = Duration::ZERO;
        let mut previous = start;
        let mut first_full = None;
        for (index, bytes) in source.chunks_exact(size).enumerate() {
            let deadline = start + PERIOD * (index as u32 + 1);
            let wake = wait_for_batch(deadline);
            let wake_late = wake.saturating_duration_since(deadline);
            latest_wake = latest_wake.max(wake_late);
            let mut waited = false;
            let attempt = loop {
                let attempt = Instant::now();
                assert!(
                    input_attempt_allowed(deadline, attempt, waited),
                    "Input retry window expired after a full slot: batch {index} (zero-based), {size} bytes per batch, {} bytes sent, woke {} us late, {} us from previous enqueue to wake, retry check {} us past scheduled send, reads={}, previous={:?}",
                    index * size,
                    wake_late.as_micros(),
                    wake.duration_since(previous).as_micros(),
                    attempt.saturating_duration_since(deadline).as_micros(),
                    producer_trace.count.load(Ordering::Relaxed),
                    producer_trace.previous(index)
                );
                match peer.try_send(Some(bytes)) {
                    Ok(()) => break attempt,
                    Err(TrySendError::Full(_)) => {
                        waited = true;
                        let remaining =
                            (deadline + PERIOD).saturating_duration_since(Instant::now());
                        if !remaining.is_zero() {
                            std::thread::sleep(remaining.min(Duration::from_millis(1)));
                        }
                    }
                    Err(TrySendError::Disconnected(_)) => panic!("Peer disconnected"),
                }
            };
            let sent = Instant::now();
            producer_trace.batches[index]
                .sent
                .set(Sent {
                    deadline,
                    wake,
                    attempt,
                    returned: sent,
                })
                .unwrap();
            if waited {
                full += 1;
                // 诊断详情等读完后再组装。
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
        (
            previous.duration_since(start),
            latest,
            full,
            latest_wake,
            first_full,
        )
    });
    let (sent, counters, raw_digest) = tokio::join!(
        async { producer.await.unwrap() },
        receive::observe(f, &target, start, source.len()),
        position.read_checked(
            &f.client,
            &target,
            &raw,
            source.len(),
            |offset, bytes| {
                received.observe(bytes);
                if mismatch.is_none() {
                    mismatch = first_difference(source, offset, bytes);
                }
            },
            async |_, _, _| {}
        ),
    );
    let (elapsed, late, full, wake, first_full) = sent;
    // 内容差异等独立封存读回后再判定，避免丢掉故障发生在哪一段的证据。
    let first_full = first_full.map(|(index, late, gap, wait)| {
        json!({
            "batch": index, "wakeLateUs": late.as_micros(),
            "previousEnqueueToWakeUs": gap.as_micros(), "retryUs": wait.as_micros(),
            "previous": trace.previous(index),
        })
    });
    let mut receipt = json!({
        "targetBytesPerSecond": size * 100, "sourceBytes": source.len(),
        "sourceDurationUs": elapsed.as_micros(), "fullSlots": full,
        "actualBytesPerSecond": (source.len() as f64 / elapsed.as_secs_f64()).round() as u64,
        "cadenceMet": full == 0 && late < PERIOD,
        "maxLateUs": late.as_micros(), "maxWakeLateUs": wake.as_micros(),
        "peerRead": trace.summary(),
        "sourceSequence": input.report(), "rawSequence": received.report(),
        "firstMismatchByte": mismatch, "sourceSha256": digest,
        "firstFullSlot": first_full, "rawSha256": raw_digest,
        "receivedBytes": counters["rxBytes"],
        "controlSamples": counters["control"].as_array().unwrap().len(),
        "controlP95Us": counters["controlP95Us"], "controlMaxUs": counters["controlMaxUs"]
    });
    // 录制意外终止时，仍保留已完成的供数与 Raw 核对，不把它算作封存成功。
    println!("controlled_source_rate {receipt}");
    let (sealed, _) = capture.stop_and_verify(f, &target, &control, CHUNKS).await;
    println!("controlled_recording_sequence {}", sealed["sequence"]);
    assert_eq!(mismatch, None);
    assert_eq!(digest, raw_digest);
    assert_eq!(sealed["rawSha256"], digest);
    assert_eq!(receipt["sourceSequence"]["intact"], true);
    assert_eq!(receipt["rawSequence"], receipt["sourceSequence"]);
    assert_eq!(sealed["sequence"], receipt["sourceSequence"]);
    assert_eq!(sealed["rxBytes"], source.len());
    drop(raw);
    receipt["afterRelease"] = capture.after_exit(f, &control).await;
    receipt["recording"] = sealed;
    receipt
}

async fn readers(f: &Fixture) -> (RawConnection, HostClient, RawConnection) {
    // 每条 Control 只有一条 Raw。第二个连接沿用当前会话的读权限。
    let relay = HostClient::connect(ConnectOptions::new(
        f._dir.path().to_path_buf(),
        f.client.attachment().client_id.clone(),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let fast = f.client.connect_raw().await.unwrap();
    let slow = relay.connect_raw().await.unwrap();
    (fast, relay, slow)
}

fn raw_page(client: &HostClient, target: &Target, event_seq: u64) -> RpcRequest {
    let query = Fixture::query_as(
        client,
        target,
        "stream.read",
        json!({
            "sessionId": target.id, "sessionEpoch": target.session_epoch,
            "startEventSeq": event_seq.to_string(), "maxEvents":"100", "maxBytes":"262144"
        }),
    );
    RpcRequest::Query(query)
}

// 按流位置逐字节比对，既不依赖 Raw 分页大小，也不依赖每次读取的字节数。
async fn read_raw(
    client: &HostClient,
    target: &Target,
    raw: &RawConnection,
    expected: &[u8],
    mut observe: impl AsyncFnMut(usize, &str),
) -> String {
    RawPosition::default()
        .read(client, target, raw, expected, async |_, end, encoded| {
            observe(end, encoded).await
        })
        .await
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct RawPosition {
    seq: u64,
    offset: usize,
}
impl Default for RawPosition {
    fn default() -> Self {
        Self { seq: 1, offset: 0 }
    }
}
impl RawPosition {
    async fn read(
        &mut self,
        client: &HostClient,
        target: &Target,
        raw: &RawConnection,
        expected: &[u8],
        observe: impl AsyncFnMut(u64, usize, &str),
    ) -> String {
        self.read_checked(
            client,
            target,
            raw,
            expected.len(),
            |offset, bytes| {
                assert!(
                    expected.get(offset..offset + bytes.len()) == Some(bytes),
                    "Unexpected RX data at {offset}"
                );
            },
            observe,
        )
        .await
    }

    async fn read_checked(
        &mut self,
        client: &HostClient,
        target: &Target,
        raw: &RawConnection,
        expected_len: usize,
        mut check: impl FnMut(usize, &[u8]),
        mut observe: impl AsyncFnMut(u64, usize, &str),
    ) -> String {
        let base = self.offset;
        let mut offset = 0;
        let mut event_seq = self.seq;
        let mut digest = Sha256::new();
        while offset < expected_len {
            let RpcResult::Query(QueryResult::StreamRead(page)) = success(
                raw.request(raw_page(client, target, event_seq))
                    .await
                    .unwrap(),
            ) else {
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
                        assert_eq!(rx.byte_start.get(), (base + offset) as u64);
                        let end = offset + bytes.len();
                        assert_eq!(rx.byte_end.get(), (base + end) as u64);
                        check(offset, &bytes);
                        digest.update(bytes);
                        offset = end;
                        observe(event.event_seq.get(), base + end, rx.bytes_base64.as_str()).await;
                    }
                    RawPayload::Gap(gap) => panic!("Unexpected source gap: {gap:?}"),
                    _ => {}
                }
            }
            if !page.has_more && offset < expected_len {
                tokio::time::sleep(PERIOD).await;
            }
        }
        self.offset += offset;
        self.seq = event_seq;
        format!("{:x}", digest.finalize())
    }
}
