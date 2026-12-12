use super::*;
use sha2::{Digest, Sha256};
use std::sync::{LazyLock, mpsc::TrySendError};
use tokio::time::{MissedTickBehavior, interval};

#[path = "fixed_frame.rs"]
mod fixed_frame;

pub(super) const CHUNKS: usize = 192;
const CHUNK_BYTES: usize = 256;
const TOTAL: usize = CHUNKS * CHUNK_BYTES;
const PERIOD: Duration = Duration::from_millis(20);
static SOURCE: LazyLock<Vec<u8>> = LazyLock::new(|| {
    (0..TOTAL / fixed_frame::WIDTH)
        .flat_map(fixed_frame::frame)
        .collect()
});

// 不跟随浏览器渲染或控制请求的进度。槽位满时顺延当前批次，记录实际交付时间。
async fn produce(peer: &PeerInput, start: Instant) -> Vec<u128> {
    let mut ticks = interval(PERIOD);
    ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut sent = Vec::with_capacity(CHUNKS);
    let (chunks, tail) = SOURCE.as_chunks::<CHUNK_BYTES>();
    assert!(tail.is_empty());
    for chunk in chunks {
        loop {
            ticks.tick().await;
            match peer.try_send(Some(chunk)) {
                Ok(()) => break,
                Err(TrySendError::Full(_)) => continue,
                Err(TrySendError::Disconnected(_)) => panic!("Controlled source disconnected"),
            }
        }
        sent.push(start.elapsed().as_micros());
    }
    sent
}

pub(super) async fn observe(
    f: &Fixture,
    target: &Target,
    start: Instant,
    expected: usize,
) -> serde_json::Value {
    let mut ticks = interval(Duration::from_millis(50));
    ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
    let mut samples = Vec::new();
    let mut times = Vec::new();
    let mut last = 0;
    while last < expected as u64 {
        ticks.tick().await;
        let issued = Instant::now();
        let reply = timeout(Duration::from_secs(2), f.read(target, "session.metrics"))
            .await
            .expect("Control query stalled during continuous receive");
        let elapsed = issued.elapsed().as_micros();
        let QueryResult::SessionMetrics(metrics) = reply else {
            panic!("Expected live session metrics");
        };
        assert_eq!(metrics.session_id, target.id);
        assert_eq!(Some(metrics.session_epoch), target.session_epoch);
        assert_eq!(metrics.rx_read_errors.get(), 0);
        assert_eq!(metrics.tx_accepted_bytes.get(), 0);
        let received = metrics.rx_bytes.get();
        assert!((last..=expected as u64).contains(&received));
        last = received;
        times.push(elapsed);
        samples.push(json!({
            "issuedUs": issued.duration_since(start).as_micros(),
            "responseUs": elapsed, "rxBytes": received,
        }));
    }
    assert!(samples.iter().any(|entry| {
        let count = entry["rxBytes"].as_u64().unwrap();
        count > 0 && count < expected as u64
    }));
    times.sort_unstable();
    let percentile = |p: usize| times[(times.len() * p).div_ceil(100) - 1];
    json!({
        "control": samples, "controlP50Us": percentile(50), "controlP95Us": percentile(95),
        "controlMaxUs": times.last(), "rxBytes": last
    })
}

pub(super) async fn exercise(f: &Fixture, target: &Target, peer: &PeerInput) -> serde_json::Value {
    let start = Instant::now();
    let (sent, mut report) = tokio::join!(produce(peer, start), observe(f, target, start, TOTAL));
    report["sourceSentUs"] = json!(sent);
    report["chunkBytes"] = json!(CHUNK_BYTES);
    report["intervalMs"] = json!(PERIOD.as_millis());
    report["rawSha256"] = json!(format!("{:x}", Sha256::digest(SOURCE.as_slice())));
    report
}
