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
    let printable = std::env::var("SWB_TEST_RECEIVE_PRINTABLE").as_deref() == Ok("1");
    (0..TOTAL / fixed_frame::WIDTH)
        .flat_map(fixed_frame::frame)
        .map(|byte| match byte {
            b'\t' | b'\r' | b'\n' | b' '..=b'~' => byte,
            _ if printable => b'.',
            _ => byte,
        })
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

// 往返的两端都用测试进程单调时钟，中间的页面采样属于同一轮请求。
pub(super) async fn sample_clock(
    origin: Instant,
    input: &mut tokio::process::ChildStdin,
    stages: &mut Lines<BufReader<ChildStdout>>,
) -> Vec<serde_json::Value> {
    stage(stages, "clock-ready").await;
    let mut samples = Vec::new();
    for _ in 0..5 {
        let begin = origin.elapsed().as_secs_f64() * 1000.0;
        input.write_all(b"clock\n").await.unwrap();
        let line = stages.next_line().await.unwrap().unwrap();
        let end = origin.elapsed().as_secs_f64() * 1000.0;
        let page_ms: f64 = line.parse().unwrap();
        assert!(page_ms.is_finite() && page_ms >= 0.0);
        samples.push(json!({"beginMs": begin, "pageMs": page_ms, "endMs": end}));
    }
    input.write_all(b"clock-done\n").await.unwrap();
    samples
}

// 每组取最短往返，前后两组取外包区间。保留采样误差，不假设去回程对称。
fn offset(samples: &serde_json::Value) -> (f64, f64) {
    let trip =
        |s: &serde_json::Value| s["endMs"].as_f64().unwrap() - s["beginMs"].as_f64().unwrap();
    let best = samples
        .as_array()
        .unwrap()
        .iter()
        .min_by(|a, b| trip(a).total_cmp(&trip(b)))
        .unwrap();
    let page = best["pageMs"].as_f64().unwrap();
    (
        best["beginMs"].as_f64().unwrap() - page,
        best["endMs"].as_f64().unwrap() - page,
    )
}

pub(super) fn clock_bounds(samples: &serde_json::Value) -> (f64, f64) {
    let [before, after] = [0, 1].map(|i| offset(&samples[i]));
    (before.0.min(after.0), before.1.max(after.1))
}

pub(super) fn latency(host: &serde_json::Value, browser: &serde_json::Value) -> serde_json::Value {
    let (lo, hi) = clock_bounds(&host["clockSamples"]);
    let range = |ms: f64| [ms + lo, ms + hi];
    let start = browser["pageStartMs"].as_f64().unwrap() - host["sourceStartMs"].as_f64().unwrap();
    let sent = host["sourceSentUs"].as_array().unwrap();
    let deliveries = browser["deliveries"].as_array().unwrap();
    let mut delays = Vec::with_capacity(sent.len());
    // 以每批末字节为准。Raw 消息可拆分或合并，不能假定与供数批次一一对应。
    for delivery in deliveries {
        let through = delivery["throughBytes"].as_u64().unwrap() as usize;
        let at = delivery["elapsedMs"].as_f64().unwrap();
        while (delays.len() + 1) * CHUNK_BYTES <= through {
            let time = sent[delays.len()].as_f64().unwrap();
            delays.push(start + at - time / 1000.0);
        }
    }
    assert_eq!(delays.len(), sent.len());
    let last = *delays.last().unwrap();
    delays.sort_by(f64::total_cmp);
    json!({
        "hostMinusPageMs": [lo,hi],
        "deliveryP95Ms": range(delays[(delays.len()*95).div_ceil(100)-1]),
        "lastDeliveryMs": range(last),
        "lastToTextMs": range(last + browser["lastBatchToTextMs"].as_f64().unwrap()),
        "lastToNextFrameMs": range(last + browser["lastBatchToNextFrameMs"].as_f64().unwrap())
    })
}

#[test]
fn delivery_uses_last_byte_and_both_clock_windows() {
    let host = json!({
        "clockSamples": [[
            {"beginMs": 19, "pageMs": 1, "endMs": 150},
            {"beginMs": 110, "pageMs": 10, "endMs": 112}
        ], [{"beginMs": 311, "pageMs": 210, "endMs": 314}]],
        "sourceStartMs": 200,
        "sourceSentUs": [0,1000,2000]
    });
    let browser = json!({
        "pageStartMs": 100,
        "deliveries": [
            {"throughBytes": CHUNK_BYTES/2, "elapsedMs": 1},
            {"throughBytes": CHUNK_BYTES*2, "elapsedMs": 8},
            {"throughBytes": CHUNK_BYTES*3, "elapsedMs": 9}
        ],
        "lastBatchToTextMs": 10, "lastBatchToNextFrameMs": 24
    });
    assert_eq!(
        latency(&host, &browser),
        json!({
            "hostMinusPageMs": [100.0,104.0],
            "deliveryP95Ms": [8.0,12.0],
            "lastDeliveryMs": [7.0,11.0],
            "lastToTextMs": [17.0,21.0],
            "lastToNextFrameMs": [31.0,35.0]
        })
    );
}

pub(super) async fn exercise(
    f: &Fixture,
    target: &Target,
    peer: &PeerInput,
    start: Instant,
) -> serde_json::Value {
    let (sent, mut report) = tokio::join!(produce(peer, start), observe(f, target, start, TOTAL));
    report["sourceSentUs"] = json!(sent);
    report["chunkBytes"] = json!(CHUNK_BYTES);
    report["intervalMs"] = json!(PERIOD.as_millis());
    report["rawSha256"] = json!(prefix_digest(CHUNKS).1);
    report
}

pub(super) fn prefix_digest(chunks: usize) -> (usize, String) {
    let bytes = &SOURCE[..chunks * CHUNK_BYTES];
    (bytes.len(), format!("{:x}", Sha256::digest(bytes)))
}
