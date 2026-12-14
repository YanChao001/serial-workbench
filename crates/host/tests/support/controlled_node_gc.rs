use super::*;
use tokio::time::{MissedTickBehavior, interval};

const BLOCK: usize = 2048;
const COUNT: usize = 400;

// 前后校时只给出偏差范围，收紧窗口两端。仅算回收开始后新投入、结束前已读回的整批。
fn contained(window: [f64; 2], bounds: (f64, f64), attempt: f64, received: f64) -> bool {
    window[0] + bounds.1 <= attempt && attempt <= received && received <= window[1] + bounds.0
}

#[test]
fn partial_overlap_or_clock_uncertainty_is_not_progress() {
    let inside = |a, b| contained([10.0, 20.0], (-3.0, 2.0), a, b);
    assert!(inside(12.0, 17.0));
    assert!(!inside(11.9, 16.0));
    assert!(!inside(13.0, 17.1));
    assert!(!inside(16.0, 14.0));
}

#[tokio::test]
#[ignore = "Requires Node with --expose-gc and independent Host IPC readers"]
async fn raw_progress_during_node_gc() {
    let (f, peer, probe, gate) = reconnect_fixture().await;
    let result =
        std::panic::AssertUnwindSafe(timeout(Duration::from_secs(60), exercise_gc(&f, &peer)))
            .catch_unwind()
            .await;
    gate.release();
    timeout(Duration::from_secs(15), f.finish())
        .await
        .expect("Host shutdown timed out after GC exercise");
    assert!(probe.writes.lock().unwrap().is_empty());
    result
        .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        .expect("GC exercise timed out");
}

async fn produce(peer: &PeerInput, origin: Instant) -> Vec<f64> {
    let mut ticks = interval(Duration::from_millis(5));
    ticks.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut attempts = Vec::with_capacity(COUNT);
    for chunk in SOURCE[..COUNT * BLOCK].as_chunks::<BLOCK>().0 {
        loop {
            ticks.tick().await;
            let attempt = origin.elapsed().as_secs_f64() * 1000.0;
            match peer.try_send(Some(chunk)) {
                Ok(()) => {
                    attempts.push(attempt);
                    break;
                }
                Err(TrySendError::Full(_)) => continue,
                Err(TrySendError::Disconnected(_)) => panic!("Controlled peer disconnected"),
            }
        }
    }
    attempts
}

async fn exercise_gc(f: &Fixture, peer: &PeerInput) {
    let target = open_bound_serial(f).await;
    let control = capture_control(f).await;
    let capture = recording::start(f, &target, &control).await;
    // 每条 Control 只有一条 Raw。第二个连接沿用当前会话的读权限，子进程只收到正文。
    let relay = HostClient::connect(ConnectOptions::new(
        f._dir.path().to_path_buf(),
        f.client.attachment().client_id.clone(),
        ClientKind::Cli,
    ))
    .await
    .unwrap();
    let fast = f.client.connect_raw().await.unwrap();
    let slow = relay.connect_raw().await.unwrap();
    let mut child = tokio::process::Command::new("node")
        .arg("--expose-gc")
        .arg(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../e2e/controlled-node-gc.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
    let origin = Instant::now();
    let before = receive::sample_clock(origin, &mut input, &mut output).await;
    let source = &SOURCE[..COUNT * BLOCK];
    let mut received = Vec::with_capacity(COUNT);
    let (attempts, digest, forwarded, metrics) = tokio::join!(
        produce(peer, origin),
        read_raw(&f.client, &target, &fast, source, async |end, _| {
            received.resize(end / BLOCK, origin.elapsed().as_secs_f64() * 1000.0);
        }),
        read_raw(&relay, &target, &slow, source, async |_, encoded| {
            input.write_all(encoded.as_bytes()).await.unwrap();
            input.write_all(b"\n").await.unwrap();
        }),
        receive::observe(f, &target, Instant::now(), source.len()),
    );
    assert_eq!(received.len(), COUNT);
    assert_eq!(digest, forwarded);
    assert_eq!(digest, format!("{:x}", Sha256::digest(source)));
    input.write_all(b"end\n").await.unwrap();
    let after = receive::sample_clock(origin, &mut input, &mut output).await;
    drop(input);
    let report: serde_json::Value =
        serde_json::from_str(&output.next_line().await.unwrap().unwrap()).unwrap();
    assert!(child.wait().await.unwrap().success());
    assert_eq!(report["chunks"], COUNT);
    assert_eq!(report["bytes"], source.len());
    assert_eq!(report["sha256"], digest);
    let (sealed, _) = capture.stop_and_verify(f, &target, &control, COUNT).await;
    assert_eq!(sealed["rawSha256"], digest);
    assert_eq!(sealed["rxBytes"], source.len());
    drop((fast, slow, relay));
    let released = capture.after_exit(f, &control).await;

    let bounds = receive::clock_bounds(&json!([before, after]));
    let windows: Vec<[f64; 2]> = serde_json::from_value(report["windows"].clone()).unwrap();
    let mut batches = Vec::new();
    for (index, (&start, end)) in attempts.iter().zip(received).enumerate() {
        if let Some(window) = windows
            .iter()
            .position(|&w| contained(w, bounds, start, end))
        {
            batches.push(json!({
                "window": window, "batch": index + 1, "attemptMs": start, "receivedMs": end
            }));
        }
    }
    println!(
        "controlled_node_gc {}",
        json!({
            "node":report,"hostMinusNodeMs":bounds,"completeBatches":batches,
            "controlP95Us":metrics["controlP95Us"],"watermarks":sealed["watermarks"],"afterRelease":released
        })
    );
    assert!(
        !batches.is_empty(),
        "No whole batch within a measured GC window"
    );
}
