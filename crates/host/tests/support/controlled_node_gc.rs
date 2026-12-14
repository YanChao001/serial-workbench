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
    check_node(exercise_gc).await;
}

#[tokio::test]
#[ignore = "Requires Node and independent Host IPC readers"]
async fn raw_progress_during_node_pipe_backpressure() {
    check_node(exercise_pipe).await;
}

async fn check_node(run: impl AsyncFnOnce(&Fixture, &PeerInput)) {
    let (f, peer, probe, gate) = reconnect_fixture().await;
    let result = std::panic::AssertUnwindSafe(timeout(Duration::from_secs(60), run(&f, &peer)))
        .catch_unwind()
        .await;
    gate.release();
    timeout(Duration::from_secs(15), f.finish())
        .await
        .expect("Host shutdown timed out after Node exercise");
    assert!(probe.writes.lock().unwrap().is_empty());
    result
        .unwrap_or_else(|panic| std::panic::resume_unwind(panic))
        .expect("Node exercise timed out");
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

async fn readers(f: &Fixture) -> (RawConnection, HostClient, RawConnection) {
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
    (fast, relay, slow)
}

fn consumer() -> tokio::process::Command {
    let mut command = tokio::process::Command::new("node");
    command
        .arg("--expose-gc")
        .arg(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../e2e/controlled-node-gc.mjs"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    command
}

async fn verify_consumer(
    mut child: tokio::process::Child,
    mut output: Lines<BufReader<ChildStdout>>,
    digest: &str,
    forwarded: &str,
) -> serde_json::Value {
    let source = &SOURCE[..COUNT * BLOCK];
    assert_eq!(digest, forwarded);
    assert_eq!(digest, format!("{:x}", Sha256::digest(source)));
    let report: serde_json::Value =
        serde_json::from_str(&output.next_line().await.unwrap().unwrap()).unwrap();
    assert!(child.wait().await.unwrap().success());
    assert_eq!(report["chunks"], COUNT);
    assert_eq!(report["bytes"], source.len());
    assert_eq!(report["sha256"], digest);
    report
}

async fn exercise_gc(f: &Fixture, peer: &PeerInput) {
    let target = open_bound_serial(f).await;
    let control = capture_control(f).await;
    let capture = recording::start(f, &target, &control).await;
    let (fast, relay, slow) = readers(f).await;
    let mut child = consumer().spawn().unwrap();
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
    input.write_all(b"end\n").await.unwrap();
    let after = receive::sample_clock(origin, &mut input, &mut output).await;
    drop(input);
    let report = verify_consumer(child, output, &digest, &forwarded).await;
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

// 子进程在放行前不读 stdin。保持同一个写入 future，超时只用于观测，不取消或重发。
async fn exercise_pipe(f: &Fixture, peer: &PeerInput) {
    let target = open_bound_serial(f).await;
    let control = capture_control(f).await;
    let capture = recording::start(f, &target, &control).await;
    let (fast, relay, slow) = readers(f).await;
    let release_dir = tempfile::tempdir().unwrap();
    let release = release_dir.path().join("resume");
    let mut child = consumer().arg(&release).spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let mut output = BufReader::new(child.stdout.take().unwrap()).lines();
    assert_eq!(output.next_line().await.unwrap().as_deref(), Some("held"));

    let source = &SOURCE[..COUNT * BLOCK];
    let origin = Instant::now();
    let blocked = std::cell::Cell::new(None);
    let progress = async {
        let (attempts, digest, metrics) = tokio::join!(
            produce(peer, origin),
            read_raw(&f.client, &target, &fast, source, async |_, _| {}),
            receive::observe(f, &target, origin, source.len()),
        );
        let (sealed, _) = capture.stop_and_verify(f, &target, &control, COUNT).await;
        (attempts, digest, metrics, sealed)
    };
    let forward = read_raw(&relay, &target, &slow, source, async |end, encoded| {
        let line = format!("{encoded}\n");
        let write = input.write_all(line.as_bytes());
        tokio::pin!(write);
        match timeout(Duration::from_millis(100), &mut write).await {
            Ok(result) => result.unwrap(),
            Err(_) => {
                blocked.set(Some((end, origin.elapsed().as_micros() as u64)));
                write.await.unwrap();
                blocked.set(None);
            }
        }
    });
    let (digest, forwarded, sealed, receipt) = {
        tokio::pin!(forward);
        let (attempts, digest, metrics, sealed) = tokio::select! {
            biased;
            _ = &mut forward => panic!("Node pipe accepted the entire input before release"),
            result = progress => result,
        };
        // 封存时同一笔写入仍未完成。至少一整批在确认阻塞后才投入，快路已读完全部正文。
        assert!(forward.as_mut().now_or_never().is_none());
        let (end, at_us) = blocked.get().expect("No pending Node pipe write at seal");
        let before = attempts.partition_point(|&ms| ms * 1000.0 <= at_us as f64 + 1.0);
        assert!(before < COUNT && end < source.len());
        let sample = metrics["control"]
            .as_array()
            .unwrap()
            .iter()
            .find(|sample| {
                sample["issuedUs"].as_u64().unwrap() > at_us
                    && sample["rxBytes"].as_u64().unwrap() > (before * BLOCK) as u64
            })
            .expect("No control response covering fresh RX while the pipe was blocked");
        let receipt = json!({
            "blockedChunkEnd":end, "blockedAtUs":at_us,
            "newBatches":COUNT-before, "control":sample, "controlP95Us":metrics["controlP95Us"],
            "sealedByUs":origin.elapsed().as_micros()
        });
        std::fs::write(&release, []).unwrap();
        (digest, forward.await, sealed, receipt)
    };
    input.write_all(b"end\n").await.unwrap();
    drop(input);
    let report = verify_consumer(child, output, &digest, &forwarded).await;
    assert_eq!(sealed["rawSha256"], digest);
    assert_eq!(sealed["rxBytes"], source.len());
    drop((fast, slow, relay));
    let released = capture.after_exit(f, &control).await;
    println!(
        "controlled_node_pipe {}",
        json!({
            "progress":receipt,"node":report,"watermarks":sealed["watermarks"],"afterRelease":released
        })
    );
}
