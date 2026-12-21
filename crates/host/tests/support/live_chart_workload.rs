use super::*;
use crate::{
    mapped_capture_browser::{bundled_tcp_device, host_with_bundled_runtime},
    million_row_workload::{Browser, metrics},
};
use std::{
    net::Ipv4Addr,
    path::{Path, PathBuf},
    time::Instant,
};
use tokio::{
    io::AsyncWriteExt,
    net::{TcpListener, TcpStream},
    time::{Instant as TokioInstant, MissedTickBehavior, interval_at, sleep, timeout},
};

#[path = "fixed_frame.rs"]
mod fixed_frame;
#[path = "rx_recording.rs"]
mod rx_recording;
use fixed_frame::{WIDTH, frame};
const BYTES_PER_TICK: usize = 16 * 1024;
const TICK: Duration = Duration::from_millis(16);
const CAPACITY: usize = 1_000_000;
const TAIL: usize = 32_768;
const WAIT: Duration = Duration::from_secs(45);

#[tokio::test]
#[ignore = "Requires built web assets, Chromium and SWB_NODE_RUNTIME_TEST_ROOT"]
async fn paired_live_field_chart_records_four_million_points_with_raw_provenance() {
    let output = PathBuf::from(
        std::env::var_os("SWB_LIVE_CHART_OUTPUT").expect("New live chart evidence directory"),
    );
    assert!(output.is_absolute());
    std::fs::create_dir_all(&output).unwrap();
    let frames = std::env::var("SWB_LIVE_CHART_PILOT")
        .map(|value| {
            let parsed = value.parse::<usize>().unwrap();
            assert!((32_768..CAPACITY).contains(&parsed));
            parsed
        })
        .unwrap_or(CAPACITY);
    let host = host_with_bundled_runtime().await;
    use futures_util::FutureExt;
    let result = std::panic::AssertUnwindSafe(run(&host, &output, frames))
        .catch_unwind()
        .await;
    host.finish().await;
    if let Err(failure) = result {
        std::panic::resume_unwind(failure);
    }
}

// Bound the page clock against the same monotonic origin used for HostRead.
async fn probe_clock(browser: &mut Browser, rounds: usize) -> Vec<Value> {
    let mut samples = Vec::with_capacity(rounds);
    if rounds == 0 {
        return samples;
    }
    let clock = serial_workbench_host::clock::SystemClock::new().unwrap();
    for index in 0..rounds {
        let start_ns = clock.mono_ns();
        browser
            .send(json!({"kind":"clock-probe","index":index}))
            .await;
        let sample = browser.receive("clock-probe", WAIT).await;
        let end_ns = clock.mono_ns();
        assert_eq!(sample["index"], index);
        samples.push(json!({
            "startNs":start_ns,"endNs":end_ns,
            "pageMs":sample["pageMs"],"timeOrigin":sample["timeOrigin"],
        }));
    }
    samples
}

async fn run(host: &Fixture, output: &Path, frames: usize) {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let assets = std::env::var_os("SWB_LIVE_CHART_ASSETS")
        .map(PathBuf::from)
        .unwrap_or_else(|| repository.join("dist-web"))
        .canonicalize()
        .expect("Build the chart benchmark web assets");
    let settings = serial_workbench_host::settings::SettingsService::new(host.store.clone());
    let current = settings.read().unwrap();
    settings
        .save(
            current.revision,
            SharedSettings {
                language: Language::En,
                ..current.value
            },
        )
        .unwrap();

    let device = bundled_tcp_device(host).await;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let opened = host
        .action(
            &host.user,
            "device.open",
            host.target("device", device.device_id.as_str()),
            json!({"configuration":SerialConfiguration::default(),
                "transportParams":{"host":"127.0.0.1","port":port,"role":"client"}}),
        )
        .await;
    let Some(ActionResult::Opened(session)) = &opened.result else {
        panic!("Signed TCP receiver did not open: {:?}", opened.error)
    };
    let target = Target {
        session_id: Some(session.session_id.clone()),
        session_epoch: Some(session.session_epoch),
        ..host.target("session", session.session_id.as_str())
    };
    let (mut peer, _) = timeout(WAIT, listener.accept()).await.unwrap().unwrap();
    drop(listener);
    peer.set_nodelay(true).unwrap();

    let RpcResult::BrowserAccess(BrowserAccessResult {
        browser_access: BrowserAccessState::Pairing { entry, .. },
    }) = success(
        host.control
            .request(RpcRequest::BrowserAccess(BrowserAccessParams::Pair {
                expected_revision: None,
                assets_dir: assets.to_str().unwrap().into(),
                mode: BrowserAccessMode::Operate,
            }))
            .await
            .unwrap(),
    )
    else {
        panic!("Expected local browser pairing");
    };
    host.auth
        .authorize(
            &host.operator,
            AuthorizeParams {
                client_id: entry.client_id.clone(),
                permissions: vec![
                    "metadata.read".into(),
                    "content.read".into(),
                    "workspace.modify".into(),
                ],
                targets: vec![host.host()],
                expires_at: None,
            },
        )
        .unwrap();
    let filename = "live-chart.swbc";
    let destination = host.register(filename).await;
    let (recording, capture) = host.start(&host.user, &target, &destination).await;
    let rounds = if std::env::var("SWB_LIVE_CHART_LATENCY").is_ok_and(|v| v == "1") {
        7
    } else {
        0
    };
    let mut browser = Browser::start(&repository, "paired-browser-live-chart.mjs", output);
    browser
        .send(json!({
            "kind":"pair", "url":entry.url, "pairingCode":entry.pairing_code,
            "operationId":opened.operation_id, "points":frames, "tail":TAIL,
            "width":WIDTH, "capacity":CAPACITY, "clockProbes":rounds,
        }))
        .await;
    browser.receive("live-ready", WAIT).await;
    let before_probes = probe_clock(&mut browser, rounds).await;
    peer.write_all(&frame(0)).await.unwrap();
    browser.receive("sampling", WAIT).await;

    let absolute_pacing =
        std::env::var("SWB_LIVE_CHART_ABSOLUTE_PACING").is_ok_and(|value| value == "1");
    let clock = Instant::now();
    let before = metrics(host).await;
    let evidence = ObservationEvidence {
        output,
        before: &before,
        recording_operation_id: &recording.operation_id,
        fill: None,
    };
    let initial_write = send_frames(&mut peer, 1, frames, clock, absolute_pacing);
    let initial_chart = browser.receive("paused", WAIT);
    let (initial_send, paused, filling) = observe(host, &capture, clock, &evidence, async {
        tokio::join!(initial_write, initial_chart)
    })
    .await;
    let evidence = ObservationEvidence {
        fill: Some((&initial_send, &filling)),
        ..evidence
    };
    let tail_write = send_frames(&mut peer, frames, frames + TAIL, clock, absolute_pacing);
    let tail_chart = browser.receive("resumed", WAIT);
    let (tail_send, resumed, rolling) = observe(host, &capture, clock, &evidence, async {
        tokio::join!(tail_write, tail_chart)
    })
    .await;
    let after_probes = probe_clock(&mut browser, rounds).await;
    let after = metrics(host).await;
    if frames == CAPACITY {
        let start = filling
            .first()
            .expect("Expected the first recording sample");
        let end = filling.last().expect("Expected the last recording sample");
        assert!(
            written(end) > written(start),
            "No recorded progress during chart sampling"
        );
    }

    let VerifiedRaw {
        events,
        sha256,
        origins,
        timeline,
    } = verify_raw(host, &target, frames).await;
    assert_eq!(paused["origin"], origins[0]);
    assert_eq!(resumed["origin"], origins[1]);
    host.wait_written(&capture, events).await;
    let sealed = host.stop_capture(&recording, &capture).await;
    assert_eq!(sealed.summary.state, CaptureState::Complete);
    assert!(sealed.summary.source_continuous && sealed.summary.container_complete);
    let (records, recorded_bytes, recorded_sha256) = rx_recording::verify(
        host.dir.path().join(filename),
        &target,
        &sealed.summary.watermarks,
    )
    .await;
    assert_eq!(records, events);
    assert_eq!(recorded_bytes, ((frames + TAIL) * WIDTH) as u64);
    assert_eq!(recorded_sha256, sha256);
    let mut finish = json!({"kind":"finish"});
    if rounds > 0 {
        finish["calibration"] = json!({
            "before":before_probes,"after":after_probes,"timeline":timeline,
        });
    }
    browser.send(finish).await;
    browser.receive("closed", WAIT).await;
    assert!(
        timeout(WAIT, browser.child.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );

    let receipt = json!({
        "platform":std::env::consts::OS, "architecture":std::env::consts::ARCH,
        "transport":"signed TCP client with independent loopback peer",
        "channels":4, "sampleBytes":WIDTH, "bytesPerTick":BYTES_PER_TICK, "tickMs":TICK.as_millis() as u64,
        "initialFrames":frames, "additionalFrames":TAIL,
        "initialProducerMs":initial_send.elapsed_ms, "tailProducerMs":tail_send.elapsed_ms,
        "producerPacing":if absolute_pacing { "absolute-interval-skip" } else { "relative-per-batch" },
        "producerBatches":{ "fill":initial_send.batches, "pausedTail":tail_send.batches },
        "rawEvents":events, "rawBytes":(frames + TAIL) * WIDTH, "rawSha256":sha256, "origins":origins,
        "rawTimeline":timeline,
        "clockProbes": {"before":before_probes,"after":after_probes},
        "readBack":{"records":records,"rxBytes":recorded_bytes,"rawSha256":recorded_sha256},
        "recording":sealed, "metricsBefore":before, "metricsAfter":after,
        "metricsWhileFilling":filling, "metricsWhileRolling":rolling,
    });
    write_receipt(output, "host-receipt.json", &receipt).unwrap();
    eprintln!(
        "live chart: {} real Host frames across four channels recorded and verified",
        frames + TAIL
    );
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct SentBatch {
    first_frame: usize,
    after_frame: usize,
    bytes: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    scheduled_ms: Option<f64>,
    write_started_ms: f64,
    write_completed_ms: f64,
}

struct SendTiming {
    elapsed_ms: u64,
    batches: Vec<SentBatch>,
}

async fn send_frames(
    peer: &mut TcpStream,
    first: usize,
    after: usize,
    clock: Instant,
    absolute_pacing: bool,
) -> SendTiming {
    let started = Instant::now();
    let elapsed_ms = |at: Instant| at.duration_since(clock).as_secs_f64() * 1000.0;
    let mut interval = absolute_pacing.then(|| {
        let mut timer = interval_at(TokioInstant::from_std(started), TICK);
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        timer
    });
    let frames_per_tick = BYTES_PER_TICK / WIDTH;
    let mut batches = Vec::with_capacity((after - first).div_ceil(frames_per_tick));
    timeout(WAIT, async {
        let mut payload = Vec::with_capacity(BYTES_PER_TICK);
        for first_frame in (first..after).step_by(frames_per_tick) {
            let scheduled_ms = match &mut interval {
                Some(timer) => Some(elapsed_ms(timer.tick().await.into_std())),
                None => None,
            };
            let ready = Instant::now();
            let after_frame = (first_frame + frames_per_tick).min(after);
            payload.clear();
            for ordinal in first_frame..after_frame {
                payload.extend_from_slice(&frame(ordinal));
            }
            let write_started_ms = elapsed_ms(Instant::now());
            peer.write_all(&payload).await.unwrap();
            batches.push(SentBatch {
                first_frame,
                after_frame,
                bytes: payload.len(),
                scheduled_ms,
                write_started_ms,
                write_completed_ms: elapsed_ms(Instant::now()),
            });
            if interval.is_none() {
                sleep(TICK.saturating_sub(ready.elapsed())).await;
            }
        }
        // Count the last period in both modes, but record only writes.
        if let Some(timer) = &mut interval {
            timer.tick().await;
        }
    })
    .await
    .expect("Loopback producer did not finish");
    SendTiming {
        elapsed_ms: started.elapsed().as_millis() as u64,
        batches,
    }
}

fn written(sample: &Value) -> u64 {
    sample["recording"]["written"]
        .as_str()
        .unwrap()
        .parse()
        .unwrap()
}

struct ObservationEvidence<'a> {
    output: &'a Path,
    before: &'a HostMetrics,
    recording_operation_id: &'a Id,
    fill: Option<(&'a SendTiming, &'a [Value])>,
}

fn write_receipt(output: &Path, filename: &str, receipt: &Value) -> std::io::Result<()> {
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output.join(filename))?;
    serde_json::to_writer_pretty(file, receipt).map_err(std::io::Error::other)
}

async fn observe(
    host: &Fixture,
    capture: &ObjectRef,
    clock: Instant,
    evidence: &ObservationEvidence<'_>,
    job: impl std::future::Future<Output = (SendTiming, Value)>,
) -> (SendTiming, Value, Vec<Value>) {
    tokio::pin!(job);
    let mut samples = Vec::new();
    let mut timer = tokio::time::interval(Duration::from_secs(1));
    timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            (time, result) = &mut job => return (time, result, samples),
            _ = timer.tick() => {
                let snapshot = metrics(host).await;
                let request = host.query(
                    &host.user, "capture.status", host.reference_target(capture),
                    json!({"captureRef":capture}),
                );
                let RpcResult::Query(QueryResult::CaptureStatus(current)) =
                    success(host.user.request(RpcRequest::Query(request)).await.unwrap())
                else {
                    panic!("Expected live recording watermarks");
                };
                if current.summary.state != CaptureState::Recording {
                    let observed_ms = clock.elapsed().as_millis() as u64;
                    // The capture summary becomes terminal before its owner operation settles.
                    let owner_deadline = TokioInstant::now() + Duration::from_secs(1);
                    let owner = loop {
                        let owner = host.store.get(&host.operator, evidence.recording_operation_id).ok();
                        if owner.as_ref().is_none_or(|op| op.state.is_terminal())
                            || TokioInstant::now() >= owner_deadline
                        {
                            break owner;
                        }
                        sleep(Duration::from_millis(10)).await;
                    };
                    let error_code = owner.as_ref()
                        .and_then(|op| op.error.as_ref())
                        .map(|error| error.code.as_str());
                    let (phase, filling, rolling) = match evidence.fill {
                        Some((_, filling)) => ("rolling", filling, samples.as_slice()),
                        None => ("filling", samples.as_slice(), &[][..]),
                    };
                    let completed_send = evidence.fill.map(|(send, _)| send);
                    let receipt = json!({
                        "phase":phase,
                        "terminalObservationMs":observed_ms,
                        "recording": {
                            "state":current.summary.state,
                            "watermarks":current.summary.watermarks,
                            "sourceContinuous":current.summary.source_continuous,
                            "containerComplete":current.summary.container_complete,
                        },
                        "ownerOperationState":owner.as_ref().map(|op| op.state),
                        "ownerErrorCode":error_code,
                        "metricsBefore":evidence.before,
                        "metricsAfter":snapshot,
                        "metricsWhileFilling":filling,
                        "metricsWhileRolling":rolling,
                        "initialProducerMs":completed_send.map(|send| send.elapsed_ms),
                        "producerBatches":{ "fill":completed_send.map(|send| &send.batches) },
                    });
                    if let Err(error) = write_receipt(evidence.output, "host-failure-receipt.json", &receipt) {
                        eprintln!("Could not write the live chart failure receipt: {error}");
                    }
                    panic!(
                        "Expected an active recording, got {:?} at {:?}; owner error code: {:?}",
                        current.summary.state,
                        current.summary.watermarks,
                        error_code,
                    );
                }
                samples.push(json!({
                    "elapsedMs":clock.elapsed().as_millis() as u64,
                    "snapshot":snapshot,
                    "recording":current.summary.watermarks
                }));
            }
        }
    }
}

struct VerifiedRaw {
    events: u64,
    sha256: String,
    origins: [Value; 2],
    timeline: Vec<Value>,
}

async fn verify_raw(host: &Fixture, target: &Target, frames: usize) -> VerifiedRaw {
    let raw = host.user.connect_raw().await.unwrap();
    let mut seq = 1;
    let mut timeline = Vec::new();
    let mut total = 0;
    let mut digest = sha2::Sha256::new();
    let mut positions = [
        ((frames - 1) * WIDTH, None, None),
        ((frames + TAIL - 1) * WIDTH, None, None),
    ];
    let expected = (frames + TAIL) * WIDTH;
    while total < expected {
        let request = host.query(
            &host.user,
            "stream.read",
            target.clone(),
            json!({"sessionId":target.session_id,"sessionEpoch":target.session_epoch,
                "startEventSeq":seq.to_string(),"maxEvents":"100","maxBytes":"262144"}),
        );
        let RpcResult::Query(QueryResult::StreamRead(page)) =
            success(raw.request(RpcRequest::Query(request)).await.unwrap())
        else {
            panic!("Expected a fresh Raw page");
        };
        assert!(!page.events.is_empty());
        for event in page.events {
            assert_eq!(event.event_seq.get(), seq);
            seq += 1;
            match event.payload {
                RawPayload::Rx(rx) => {
                    let bytes = STANDARD.decode(rx.bytes_base64.as_str()).unwrap();
                    let start = total;
                    assert_eq!(rx.byte_start.get(), start as u64);
                    total += bytes.len();
                    assert_eq!(rx.byte_end.get(), total as u64);
                    for (offset, first, after) in &mut positions {
                        if start <= *offset && *offset < total {
                            *first = Some(seq - 1);
                        }
                        if start < *offset + WIDTH && *offset + WIDTH <= total {
                            *after = Some(seq);
                        }
                    }
                    digest.update(bytes);
                    timeline.push(json!({
                        "eventSeq":event.event_seq, "byteStart":rx.byte_start, "byteEnd":rx.byte_end,
                        "sourceMonoNs":event.time.source_mono_ns, "clockId":event.time.clock_id,
                    }));
                }
                RawPayload::Gap(gap) => panic!("Unexpected source gap: {gap:?}"),
                _ => {}
            }
        }
        assert_eq!(page.next_event_seq.get(), seq);
    }
    raw.close().await.unwrap();
    assert_eq!(total, expected);
    let digest = format!("{:x}", digest.finalize());
    let mut expected_digest = sha2::Sha256::new();
    for ordinal in 0..frames + TAIL {
        expected_digest.update(frame(ordinal));
    }
    assert_eq!(digest, format!("{:x}", expected_digest.finalize()));
    let origins = positions.map(|(offset, first, after)| {
        json!({
            "first":first.unwrap().to_string(), "after":after.unwrap().to_string(),
            "start":offset.to_string(), "end":(offset + WIDTH).to_string(),
        })
    });
    VerifiedRaw {
        events: timeline.len() as u64,
        sha256: digest,
        origins,
        timeline,
    }
}
