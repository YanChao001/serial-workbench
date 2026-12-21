use super::*;
use crate::replay_search_host::recording;
use serial_workbench_host::ipc::{ConnectionContext, HandlerFuture};
use std::{
    io::Write,
    path::{Path, PathBuf},
    pin::Pin,
    process::Stdio,
    sync::{
        Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, ChildStdout},
    time::{sleep, timeout},
};

const FULL_ARCHIVE: u64 = 1_000_000;
const LINE_BYTES: u64 = 11;
const BURST: u64 = 256;
const PHASE_TIMEOUT: Duration = Duration::from_secs(30 * 60);
const QUERY_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Default)]
struct Input {
    produced: AtomicU64,
    released: AtomicU64,
    last_emitted: Mutex<Option<(u64, Instant)>>,
}
impl Input {
    fn read(&self, limit: usize, wait: Duration) -> BackendResult<ReadBlock> {
        assert!(limit >= LINE_BYTES as usize);
        let next = self.produced.load(Ordering::Relaxed) + 1;
        if next > self.released.load(Ordering::Acquire) {
            std::thread::sleep(wait.min(Duration::from_millis(2)));
            return Ok(ReadBlock {
                bytes: Arc::from([]),
                message: None,
            });
        }
        let text = format!("SWB{next:07}\n");
        assert_eq!(text.len(), LINE_BYTES as usize);
        if next == self.released.load(Ordering::Acquire) {
            *self.last_emitted.lock().unwrap() = Some((next, Instant::now()));
        }
        self.produced.store(next, Ordering::Release);
        Ok(ReadBlock {
            bytes: Arc::from(text.into_bytes()),
            message: Some(MessageFragment {
                message_id: id(&format!("line-{next}")),
                fragment_offset: 0.into(),
                message_length: LINE_BYTES.into(),
                message_type: "line".into(),
            }),
        })
    }
}

fn scripted_device(
    input: &Arc<Input>,
) -> (
    serial_workbench_host::device::TransportOpener,
    Arc<dyn Clock>,
) {
    let reader = input.clone();
    let probe = Arc::new(support::Probe {
        read_source: Some(Box::new(move |limit, wait| reader.read(limit, wait))),
        ..support::Probe::default()
    });
    let clock = Arc::new(support::ManualClock(AtomicU64::new(0)));
    let opener = support::scripted_opener(probe, clock);
    let host_clock = Arc::new(serial_workbench_host::clock::SystemClock::new().unwrap());
    (opener, host_clock)
}

pub(super) struct Browser {
    pub(super) child: Child,
    input: ChildStdin,
    output: tokio::io::Lines<BufReader<ChildStdout>>,
}
impl Browser {
    pub(super) fn start(repository: &Path, script: &str, output: &Path) -> Self {
        let mut child = tokio::process::Command::new("node")
            .arg(repository.join("e2e").join(script))
            .arg(output)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .kill_on_drop(true)
            .spawn()
            .unwrap();
        let input = child.stdin.take().unwrap();
        let output = BufReader::new(child.stdout.take().unwrap()).lines();
        Self {
            child,
            input,
            output,
        }
    }

    pub(super) async fn send(&mut self, value: Value) {
        self.input
            .write_all(format!("{value}\n").as_bytes())
            .await
            .unwrap();
    }

    pub(super) async fn receive(&mut self, expected: &str, limit: Duration) -> Value {
        let line = timeout(limit, self.output.next_line())
            .await
            .unwrap_or_else(|_| panic!("Timed out waiting for browser {expected}"))
            .unwrap()
            .unwrap_or_else(|| panic!("Browser exited before {expected}"));
        let reply: Value = serde_json::from_str(&line).expect("Browser evidence message");
        assert_eq!(reply["stage"], expected, "{reply}");
        reply
    }
}

struct Capture {
    owner: Operation,
    reference: ObjectRef,
    destination: ObjectRef,
    path: PathBuf,
    first_line: u64,
}

struct BenchmarkArchive {
    path: PathBuf,
    file_ref: ObjectRef,
    sealed: CaptureStatusResult,
    preparation_ms: Option<u64>,
}

#[derive(Default)]
struct BenchmarkReadbacks {
    sealed: Vec<CaptureReadback>,
    live_archive: Option<Capture>,
}

struct CaptureReadback {
    name: &'static str,
    path: PathBuf,
    first_line: u64,
    last_line: u64,
    first_byte: u64,
}

impl CaptureReadback {
    async fn verify(self, output: &Path) {
        let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
        let status = timeout(
            PHASE_TIMEOUT,
            tokio::process::Command::new("node")
                .arg(repository.join("scripts/test-million-row-readback.mjs"))
                .arg(self.path)
                .arg(self.first_line.to_string())
                .arg(self.last_line.to_string())
                .arg(output.join(format!("{}-readback.json", self.name)))
                .arg(self.first_byte.to_string())
                .kill_on_drop(true)
                .status(),
        )
        .await
        .unwrap_or_else(|_| panic!("Independent readback {} timed out", self.name))
        .unwrap_or_else(|error| panic!("Independent readback {}: {error}", self.name));
        assert!(
            status.success(),
            "Independent readback {}: {status}",
            self.name
        );
    }
}

async fn prepare_archive(host: &Fixture, records: u64) -> BenchmarkArchive {
    let shared = std::env::var_os("SWB_MILLION_ROWS_ARCHIVE_DIR").map(|path| {
        std::fs::create_dir_all(&path).expect("Create shared benchmark archive directory");
        std::fs::canonicalize(path).expect("Resolve shared benchmark archive directory")
    });
    let path = shared
        .as_deref()
        .unwrap_or_else(|| host.dir.path())
        .join("million-archive.swbc");
    let summary_path = shared.map(|path| path.join("capture-summary.json"));
    let (summary, preparation_ms): (CaptureSummary, Option<u64>) =
        match summary_path.as_deref().filter(|path| path.is_file()) {
            Some(summary_path) => {
                eprintln!("reusing prepared archive at {}", path.display());
                let file =
                    std::fs::File::open(summary_path).expect("Open prepared archive summary");
                (
                    serde_json::from_reader(file).expect("Read prepared archive summary"),
                    None,
                )
            }
            None => {
                let started = Instant::now();
                eprintln!("preparing {records} archive records with the native capture writer");
                let summary = tokio::task::spawn_blocking({
                    let path = path.clone();
                    move || {
                        let chunks = (1..=records).map(|line| {
                            let encoded = STANDARD.encode(format!("SWB{line:07}\n"));
                            (Bytes::try_from(encoded.as_str()).unwrap(), LINE_BYTES)
                        });
                        recording(&path, 0, chunks, Some(id("virtual:echo")))
                    }
                })
                .await
                .unwrap();
                let preparation_ms = started.elapsed().as_millis() as u64;
                if let Some(summary_path) = summary_path {
                    let file = std::fs::File::create_new(summary_path)
                        .expect("Create prepared archive summary");
                    serde_json::to_writer(file, &summary).expect("Save prepared archive summary");
                }
                (summary, Some(preparation_ms))
            }
        };
    assert_eq!(summary.state, CaptureState::Complete);
    assert!(summary.container_complete && summary.source_continuous);
    assert_eq!(summary.watermarks.verified.get(), records);

    let imported = host
        .action(
            &host.control,
            "file.register",
            host.host(),
            json!({"path":path.to_str().unwrap(),"purpose":"capture_source"}),
        )
        .await;
    let Some(ActionResult::FileMetadata(imported_file)) = imported.result else {
        panic!(
            "Expected a registered prepared archive: {:?}",
            imported.error
        );
    };
    let file_ref = imported_file.file_ref;
    BenchmarkArchive {
        path,
        sealed: CaptureStatusResult {
            capture_ref: file_ref.clone(),
            owner_operation_id: None,
            summary,
        },
        file_ref,
        preparation_ms,
    }
}
impl Capture {
    async fn start(host: &Fixture, session: &Target, name: &str, first_line: u64) -> Self {
        let target = host.register(name).await;
        let (owner, reference) = host.start(&host.user, session, &target).await;
        Self {
            owner,
            reference,
            destination: target,
            path: host.dir.path().join(name),
            first_line,
        }
    }

    async fn status(&self, host: &Fixture) -> CaptureStatusResult {
        let query = host.query(
            &host.user,
            "capture.status",
            host.reference_target(&self.reference),
            json!({"captureRef":self.reference}),
        );
        let RpcResult::Query(QueryResult::CaptureStatus(status)) =
            success(host.user.request(RpcRequest::Query(query)).await.unwrap())
        else {
            panic!("Expected current capture watermarks");
        };
        if status.summary.state != CaptureState::Recording {
            let owner = host
                .store
                .get(&host.operator, &self.owner.operation_id)
                .unwrap();
            panic!(
                "Expected a recording capture: {status:?}, terminal error: {:?}",
                owner.error
            );
        }
        status
    }

    async fn stop(&self, host: &Fixture, last_line: u64) -> CaptureStatusResult {
        let stop = host
            .invoke(
                &host.user,
                "capture.stop",
                host.reference_target(&self.reference),
                json!({"captureRef":self.reference}),
            )
            .await;
        let stop = host.wait_with_timeout(&stop, false, PHASE_TIMEOUT).await;
        assert_eq!(stop.state, OperationState::Succeeded, "{:?}", stop.error);
        let owner = host
            .wait_with_timeout(&self.owner, false, PHASE_TIMEOUT)
            .await;
        assert_eq!(owner.state, OperationState::Succeeded, "{:?}", owner.error);
        let Some(ActionResult::CaptureStatus(status)) = owner.result else {
            panic!("Expected sealed capture receipt");
        };
        let expected = last_line - self.first_line + 1;
        assert_eq!(status.summary.state, CaptureState::Complete);
        assert!(status.summary.container_complete && status.summary.source_continuous);
        assert_eq!(status.summary.watermarks.verified.get(), expected);
        status
    }

    fn shutdown_readback(
        self,
        store: &Store,
        actor: &AuthenticatedActor,
    ) -> Option<CaptureReadback> {
        let operation = match store.get(actor, &self.owner.operation_id) {
            Ok(operation) => operation,
            Err(error) => {
                eprintln!("Live capture shutdown receipt unavailable: {}", error.code);
                return None;
            }
        };
        let Some(ActionResult::CaptureStatus(status)) = operation.result else {
            eprintln!(
                "Live capture has no sealed shutdown receipt: {:?}",
                operation.state
            );
            return None;
        };
        let count = status.summary.watermarks.verified.get();
        if operation.state != OperationState::Succeeded
            || status.summary.state != CaptureState::Complete
            || !status.summary.container_complete
            || !status.summary.source_continuous
            || count == 0
        {
            eprintln!(
                "Live capture shutdown did not seal a continuous nonempty archive: {:?}, {count} records",
                status.summary.state
            );
            return None;
        }
        Some(CaptureReadback {
            name: "aborted-live-archive",
            path: self.path,
            first_line: self.first_line,
            last_line: self.first_line + count - 1,
            first_byte: 0,
        })
    }
}

struct BurstTiming {
    emitted: Instant,
    written_us: u64,
    synced_us: Option<u64>,
}

async fn write_burst(
    host: &Fixture,
    capture: &Capture,
    input: &Input,
    last_line: u64,
    observe_sync: bool,
) -> BurstTiming {
    wait_for_burst(
        input,
        capture.first_line,
        last_line,
        observe_sync,
        QUERY_TIMEOUT,
        async || capture.status(host).await.summary.watermarks,
    )
    .await
    .unwrap_or_else(|diagnostic| panic!("Timed out waiting for capture burst: {diagnostic}"))
}

async fn wait_for_burst(
    input: &Input,
    first_line: u64,
    last_line: u64,
    observe_sync: bool,
    limit: Duration,
    mut status: impl AsyncFnMut() -> CaptureWatermarks,
) -> Result<BurstTiming, Value> {
    let expected = last_line - first_line + 1;
    let mut outstanding = None;
    let mut latest = None;
    let mut responses = 0;
    input.released.store(last_line, Ordering::Release);
    timeout(limit, async {
        let mut written = None;
        loop {
            outstanding = Some(Instant::now());
            let watermarks = status().await;
            outstanding = None;
            responses += 1;
            let (watermarks, _) = latest.insert((watermarks, Instant::now()));
            if watermarks.written.get() >= expected {
                assert_eq!(watermarks.written.get(), expected);
                let (ordinal, emitted) = input.last_emitted.lock().unwrap().unwrap();
                assert_eq!(ordinal, last_line);
                let elapsed = emitted.elapsed().as_micros() as u64;
                let written_us = *written.get_or_insert(elapsed);
                if !observe_sync || watermarks.synced.get() >= expected {
                    return BurstTiming {
                        emitted,
                        written_us,
                        synced_us: observe_sync.then_some(elapsed),
                    };
                }
            }
            sleep(Duration::from_millis(8)).await;
        }
    })
    .await
    .map_err(|_| {
        let now = Instant::now();
        json!({
            "firstLine": first_line,
            "requestedThrough": last_line,
            "producedThrough": input.produced.load(Ordering::Acquire),
            "expectedRecords": expected,
            "waitForSync": observe_sync,
            "timeoutMs": limit.as_millis(),
            "completedStatusResponses": responses,
            "outstandingStatusMs": outstanding.map(|started| now.duration_since(started).as_millis()),
            "latestStatusAgeMs": latest.as_ref().map(|(_, received)| now.duration_since(*received).as_millis()),
            "lastWatermarks": latest.map(|(watermarks, _)| watermarks),
        })
    })
}

#[tokio::test]
async fn burst_timeout_reports_the_pending_reply_and_last_watermarks() {
    let input = Input::default();
    let mut status_requests = 0;
    let result = wait_for_burst(&input, 1, 4, true, Duration::from_millis(150), async || {
        status_requests += 1;
        if status_requests > 1 {
            return std::future::pending().await;
        }
        for _ in 0..4 {
            input.read(4096, Duration::ZERO).unwrap();
        }
        CaptureWatermarks {
            written: 4.into(),
            flushed: 3.into(),
            synced: 2.into(),
            verified: 1.into(),
        }
    })
    .await;
    let Err(report) = result else {
        panic!("The unfinished status reply must time out");
    };
    assert_eq!(report["requestedThrough"], 4);
    assert_eq!(report["producedThrough"], 4);
    assert_eq!(report["expectedRecords"], 4);
    assert_eq!(report["waitForSync"], true);
    assert_eq!(report["completedStatusResponses"], 1);
    assert!(report["outstandingStatusMs"].is_number());
    assert!(report["latestStatusAgeMs"].is_number());
    assert_eq!(
        report["lastWatermarks"],
        json!({"written":"4","flushed":"3","synced":"2","verified":"1"})
    );
}

#[tokio::test]
async fn burst_timeout_distinguishes_slow_production_from_a_pending_reply() {
    let input = Input::default();
    let result = wait_for_burst(&input, 1, 4, false, Duration::from_millis(75), async || {
        CaptureWatermarks::default()
    })
    .await;
    let Err(report) = result else {
        panic!("The unmet write watermark must time out");
    };
    assert!(report["completedStatusResponses"].as_u64().unwrap() > 0);
    assert_eq!(report["producedThrough"], 0);
    assert_eq!(report["requestedThrough"], 4);
    assert_eq!(report["waitForSync"], false);
    assert_eq!(report["outstandingStatusMs"], Value::Null);
    assert_eq!(report["lastWatermarks"]["written"], "0");
}

#[tokio::test]
async fn live_archive_shutdown_retains_the_sealed_prefix_for_independent_readback() {
    let input = Arc::new(Input::default());
    let host = Fixture::with_device(false, None, Some(scripted_device(&input))).await;
    let session = host.open().await;
    let capture = Capture::start(&host, &session, "aborted-live-archive.swbc", 1).await;
    write_burst(&host, &capture, &input, 16, false).await;

    let store = host.store.clone();
    let actor = host.operator.clone();
    let profile = host.finish_retaining_profile().await;
    let prefix = capture.shutdown_readback(&store, &actor).unwrap();
    drop(store);
    assert_eq!(prefix.first_line, 1);
    assert_eq!(prefix.last_line, 16);
    assert_eq!(prefix.first_byte, 0);
    assert!(prefix.path.starts_with(profile.path()));
    assert!(prefix.path.join("manifest.json").is_file());
    assert!(prefix.path.join("volume-000001.swbr").is_file());
}

struct RawSearchMeasurement {
    started: Instant,
    matched: Instant,
    hit: ReplaySearchHit,
    pages: u64,
}

async fn search_during_scroll(
    host: &Fixture,
    raw: &serial_workbench_client::RawConnection,
    target: &Target,
    line: u64,
) -> RawSearchMeasurement {
    let text = format!("SWB{line:07}");
    let search_id = RequestId::try_from(uuid::Uuid::new_v4().to_string().as_str()).unwrap();
    let encoded = STANDARD.encode(&text);
    let mut command = ReplaySearchCommand::Start {
        search_id: search_id.clone(),
        bytes_base64: Bytes::try_from(encoded.as_str()).unwrap(),
        direction: Some(Direction::Rx),
    };
    let started = Instant::now();
    let mut pages: u64 = 0;
    let mut scanned = 0;
    let hit = loop {
        let request = host.query(
            &host.user,
            "replay.search",
            target.clone(),
            json!({
                "sessionId":target.session_id,
                "sessionEpoch":target.session_epoch,
                "command":command,
            }),
        );
        let RpcResult::Query(QueryResult::ReplaySearch(ReplaySearchResult::Page {
            result, ..
        })) = success(raw.request(RpcRequest::Query(request)).await.unwrap())
        else {
            panic!("Expected Raw search page");
        };
        pages += 1;
        if let [hit] = result.hits.as_slice() {
            assert_eq!(hit.first_record.get(), line);
            assert_eq!(hit.last_record.get(), line);
            assert_eq!(hit.byte_start.get(), (line - 1) * LINE_BYTES);
            assert_eq!(
                hit.byte_end.get(),
                (line - 1) * LINE_BYTES + text.len() as u64
            );
            break hit.clone();
        }
        assert!(result.hits.is_empty() && !result.complete);
        assert!(result.scanned_records.get() > scanned);
        scanned = result.scanned_records.get();
        command = ReplaySearchCommand::Next {
            search_id: search_id.clone(),
            page: PositiveU64::try_from(U64::from(pages + 1)).unwrap(),
        };
    };
    let matched = Instant::now();
    let stop = host.query(
        &host.user,
        "replay.search",
        target.clone(),
        json!({
            "sessionId":target.session_id,
            "sessionEpoch":target.session_epoch,
            "command": ReplaySearchCommand::Stop { search_id }
        }),
    );
    let RpcResult::Query(QueryResult::ReplaySearch(ReplaySearchResult::Stopped {
        stopped: true,
        ..
    })) = success(raw.request(RpcRequest::Query(stop)).await.unwrap())
    else {
        panic!("Expected Raw search cursor release");
    };
    RawSearchMeasurement {
        started,
        matched,
        hit,
        pages,
    }
}

async fn confirm_joint_scroll(
    host: &Fixture,
    capture: &Capture,
    replay: &Target,
    browser: &mut Browser,
    line: u64,
) -> Value {
    let first_scroll = browser.receive("scroll-probe-ready", PHASE_TIMEOUT).await;
    let window = Instant::now();
    let raw = host.user.connect_raw().await.unwrap();
    let (started, raw_started) = oneshot::channel();
    let (durable, durability) = tokio::sync::watch::channel(None::<Instant>);
    let search = async {
        started.send(()).unwrap();
        let mut first_search = None;
        let mut pages = 0;
        let mut matches = 0;
        loop {
            let measured = search_during_scroll(host, &raw, replay, line).await;
            let first = *first_search.get_or_insert(measured.started);
            pages += measured.pages;
            matches += 1;
            if durability
                .borrow()
                .is_some_and(|observed| measured.matched >= observed)
            {
                return (first, measured, pages, matches);
            }
        }
    };
    let observe = async {
        raw_started.await.unwrap();
        let before = capture.status(host).await.summary.watermarks.synced;
        let before_at = Instant::now();
        let after = loop {
            let synced = capture.status(host).await.summary.watermarks.synced;
            if synced > before {
                break synced;
            }
            sleep(Duration::from_millis(10)).await;
        };
        let after_at = Instant::now();
        durable.send_replace(Some(after_at));
        (before, before_at, after, after_at)
    };
    let ((search_started, last, pages, matches), (before, before_at, after, after_at)) =
        timeout(PHASE_TIMEOUT, async { tokio::join!(search, observe) })
            .await
            .expect("Expected durable recording progress during the scroll and Raw search window");
    assert!(search_started <= before_at && before_at <= after_at && after_at <= last.matched);
    raw.close().await.unwrap();
    browser.send(json!({"kind":"scroll-proof-complete"})).await;
    let micros = |instant: Instant| instant.duration_since(window).as_micros() as u64;
    json!({
        "firstVisible":first_scroll["firstVisible"],
        "syncedBefore":before, "syncedAfter":after,
        "syncedBeforeUs":micros(before_at), "syncedAfterUs":micros(after_at),
        "rawStartedUs":micros(search_started), "rawMatchedUs":micros(last.matched),
        "rawPages":pages, "rawMatches":matches, "lastRawHit":last.hit,
    })
}

async fn source_retention(host: &Fixture, session: &Target) -> Value {
    let raw = host.user.connect_raw().await.unwrap();
    let request = |start: u64| {
        RpcRequest::Query(host.query(
            &host.user,
            "stream.read",
            session.clone(),
            json!({
                "sessionId":session.session_id, "sessionEpoch":session.session_epoch,
                "startEventSeq":start.to_string(), "maxEvents":"1", "maxBytes":"65536",
            }),
        ))
    };
    let first = raw.request(request(1)).await.unwrap();
    let (expired, reply) = match first {
        RpcReply::Failure { error, .. } if error.code == "CURSOR_EXPIRED" => {
            let details = serde_json::to_value(&error.details).unwrap();
            let cursor = details["oldestCursor"]["position"]
                .as_str()
                .unwrap()
                .parse::<u64>()
                .unwrap();
            (
                Some(cursor),
                raw.request(request(cursor + 1)).await.unwrap(),
            )
        }
        reply => (None, reply),
    };
    let RpcResult::Query(QueryResult::StreamRead(page)) = success(reply) else {
        panic!("Expected Raw source retention");
    };
    let [event] = page.events.as_slice() else {
        panic!("Expected one retained source record");
    };
    let first_byte = match &event.payload {
        RawPayload::Rx(rx) => Some(rx.byte_start),
        _ => None,
    };
    raw.close().await.unwrap();
    json!({"firstEvent":event.event_seq,"firstRxByte":first_byte,"expiredThroughEvent":expired})
}

pub(super) async fn metrics(host: &Fixture) -> HostMetrics {
    let query = host.query(&host.control, "host.metrics", host.host(), json!({}));
    let RpcResult::Query(QueryResult::HostMetrics(metrics)) = success(
        host.control
            .request(RpcRequest::Query(query))
            .await
            .unwrap(),
    ) else {
        panic!("Expected live Host metrics");
    };
    metrics
}

struct ReplayCheckTiming(Host);

impl RequestHandler for ReplayCheckTiming {
    fn handle(&self, context: ConnectionContext, request: RpcRequest) -> HandlerFuture {
        let request_id = match &request {
            RpcRequest::Query(query)
                if query.action_id.as_str() == "action.check"
                    && matches!(query.params.get("actionId"), Some(JsonValue::String(action)) if action == "replay.read") =>
            {
                query.request_id.clone()
            }
            _ => return RequestHandler::handle(&self.0, context, request),
        };
        let wall_ms = || {
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .expect("Expected a system clock after the Unix epoch")
                .as_millis() as u64
        };
        let started_at = wall_ms();
        let started = Instant::now();
        let reply = RequestHandler::handle(&self.0, context, request);
        Box::pin(async move {
            let result = reply.await;
            let handler_us = started.elapsed().as_micros() as u64;
            eprintln!(
                "Replay Host: {}",
                json!({
                    "requestId": request_id,
                    "handlerUs": handler_us,
                    "startedAtUnixMs": started_at,
                    "finishedAtUnixMs": wall_ms(),
                }),
            );
            result
        })
    }

    fn disconnected(&self, context: &ConnectionContext) {
        RequestHandler::disconnected(&self.0, context);
    }

    fn stop_requested(&self) -> Pin<Box<dyn Future<Output = ()> + Send>> {
        RequestHandler::stop_requested(&self.0)
    }

    fn shutdown(&self) -> Pin<Box<dyn Future<Output = HostResult<()>> + Send>> {
        RequestHandler::shutdown(&self.0)
    }
}

#[tokio::test]
#[ignore = "Requires built web assets, headless Chromium and SWB_MILLION_ROWS_OUTPUT"]
async fn paired_browser_million_rows_search_scroll_and_record_together() {
    let output = PathBuf::from(
        std::env::var_os("SWB_MILLION_ROWS_OUTPUT").expect("Benchmark evidence directory"),
    );
    std::fs::create_dir_all(&output).unwrap();
    let records = std::env::var("SWB_MILLION_ROWS_PILOT")
        .map(|value| {
            let records = value.parse::<u64>().unwrap();
            assert!((512..FULL_ARCHIVE).contains(&records));
            records
        })
        .unwrap_or(FULL_ARCHIVE);
    let prepared = std::env::var("SWB_MILLION_ROWS_PREPARE_ARCHIVE").as_deref() == Ok("1");
    let starting_line = if prepared { records } else { 0 };
    let input = Arc::new(Input {
        produced: AtomicU64::new(starting_line),
        released: AtomicU64::new(starting_line),
        ..Input::default()
    });
    let host = Fixture::with_device_handler(false, None, Some(scripted_device(&input)), |host| {
        if std::env::var("SWB_MILLION_ROWS_TRACE_REPLAY").as_deref() == Ok("1") {
            Arc::new(ReplayCheckTiming(host))
        } else {
            Arc::new(host)
        }
    })
    .await;
    use futures_util::FutureExt;
    let mut readbacks = BenchmarkReadbacks::default();
    let mut check = std::panic::AssertUnwindSafe(run(
        &host,
        &input,
        &output,
        records,
        prepared,
        &mut readbacks,
    ))
    .catch_unwind()
    .await;
    for readback in readbacks.sealed {
        let verification = std::panic::AssertUnwindSafe(readback.verify(&output))
            .catch_unwind()
            .await;
        check = check.and(verification);
    }
    if let Some(live) = readbacks.live_archive {
        let store = host.store.clone();
        let actor = host.operator.clone();
        let profile = host.finish_retaining_profile().await;
        let readback = live.shutdown_readback(&store, &actor);
        drop(store);
        if let Some(readback) = readback {
            let verification = std::panic::AssertUnwindSafe(readback.verify(&output))
                .catch_unwind()
                .await;
            check = check.and(verification);
        }
        drop(profile);
    } else {
        host.finish().await;
    }
    if let Err(failure) = check {
        std::panic::resume_unwind(failure);
    }
}

async fn run(
    host: &Fixture,
    input: &Input,
    output: &Path,
    records: u64,
    prepared: bool,
    readbacks: &mut BenchmarkReadbacks,
) {
    let repository = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let assets = std::env::var_os("SWB_MILLION_ROWS_ASSETS")
        .map(PathBuf::from)
        .unwrap_or_else(|| repository.join("dist-web"))
        .canonicalize()
        .expect("Build the benchmark web assets");
    let prepared_archive = if prepared {
        Some(prepare_archive(host, records).await)
    } else {
        None
    };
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

    let device = host.target("device", "virtual:echo");
    let opened = host
        .action(
            &host.user,
            "device.open",
            device,
            json!({
                "configuration":SerialConfiguration::default()
            }),
        )
        .await;
    let Some(ActionResult::Opened(session)) = &opened.result else {
        panic!(
            "Expected scripted transport on the visible device: {:?}",
            opened.error
        );
    };
    let mut session_target = host.target("session", session.session_id.as_str());
    session_target.session_id = Some(session.session_id.clone());
    session_target.session_epoch = Some(session.session_epoch);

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
        panic!("Expected browser pairing");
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

    let mut browser = Browser::start(&repository, "paired-browser-million-rows.mjs", output);
    browser
        .send(json!({
            "kind":"pair",
            "url":entry.url,
            "pairingCode":entry.pairing_code,
            "liveOperationId":opened.operation_id,
            "records":records,
            "archiveMode":if prepared { "prepared" } else { "live" },
            "lineBytes": LINE_BYTES
        }))
        .await;
    browser.receive("live-ready", QUERY_TIMEOUT).await;

    let mut written = Vec::new();
    let mut durable = Vec::new();
    let mut live_display = Vec::new();
    let mut resource_samples = vec![metrics(host).await];
    let mut live_ms = None;
    let mut live_retention = None;
    let mut raw_retention = None;
    let archive = if let Some(archive) = prepared_archive {
        archive
    } else {
        let archive = readbacks
            .live_archive
            .insert(Capture::start(host, &session_target, "million-archive.swbc", 1).await);
        let path = archive.path.clone();
        eprintln!("live capture started; archive target has {records} lines");
        let live_started = Instant::now();
        let mut next_sample = 1;
        let mut last = 0;
        while last < records {
            last = (last + BURST).min(records);
            if last.is_multiple_of(8192) {
                eprintln!("recording progress: requesting line {last}/{records}");
            }
            if last >= next_sample || last == records {
                browser
                    .send(json!({"kind":"live-sample","line":last}))
                    .await;
                let view = async {
                    let answer = browser.receive("live-visible", QUERY_TIMEOUT).await;
                    assert_eq!(answer["line"], last);
                    Instant::now()
                };
                let (timing, visible) =
                    tokio::join!(write_burst(host, archive, input, last, true), view);
                written.push(timing.written_us);
                durable.push(timing.synced_us.unwrap());
                live_display.push(visible.duration_since(timing.emitted).as_micros() as u64);
                resource_samples.push(metrics(host).await);
                eprintln!("observed line {last}/{records}");
                next_sample = last + (records / 20).max(1);
            } else {
                written.push(
                    write_burst(host, archive, input, last, false)
                        .await
                        .written_us,
                );
            }
        }
        live_ms = Some(live_started.elapsed().as_millis() as u64);
        browser.send(json!({"kind":"live-retention"})).await;
        live_retention = Some(browser.receive("retention", QUERY_TIMEOUT).await);
        raw_retention = Some(source_retention(host, &session_target).await);
        let file_ref = archive.destination.clone();
        let archive = BenchmarkArchive {
            path,
            file_ref,
            sealed: archive.stop(host, records).await,
            preparation_ms: None,
        };
        readbacks.live_archive = None;
        archive
    };
    let sealed = archive.sealed;
    readbacks.sealed.push(CaptureReadback {
        name: "archive",
        path: archive.path,
        first_line: 1,
        last_line: records,
        first_byte: 0,
    });
    host.auth
        .authorize(
            &host.operator,
            AuthorizeParams {
                client_id: entry.client_id.clone(),
                permissions: vec!["metadata.read".into(), "content.read".into()],
                targets: vec![host.reference_target(&archive.file_ref)],
                expires_at: None,
            },
        )
        .unwrap();
    eprintln!("archive sealed; opening replay");
    let replay_open_started = Instant::now();
    let accepted = host
        .invoke(
            &host.user,
            "replay.open",
            host.reference_target(&sealed.capture_ref),
            json!({
                "captureRef":sealed.capture_ref,"mode":"fastest"
            }),
        )
        .await;
    let replay = host
        .wait_with_timeout(&accepted, false, PHASE_TIMEOUT)
        .await;
    let Some(ActionResult::Opened(replayed)) = &replay.result else {
        panic!("Expected sealed replay: {:?}", replay.error);
    };
    let replay_open_ms = replay_open_started.elapsed().as_millis() as u64;
    let mut replay_target = host.target("session", replayed.session_id.as_str());
    replay_target.session_id = Some(replayed.session_id.clone());
    replay_target.session_epoch = Some(replayed.session_epoch);

    let concurrent = Capture::start(
        host,
        &session_target,
        "concurrent-recording.swbc",
        records + 1,
    )
    .await;
    let concurrent_path = concurrent.path.clone();
    let done = AtomicBool::new(false);
    let browser_task = async {
        browser
            .send(json!({"kind":"archive","operationId":replay.operation_id}))
            .await;
        let mut ranges = Vec::new();
        for stage in ["scroll", "search"] {
            let started = format!("{stage}-start");
            browser.receive(&started, PHASE_TIMEOUT).await;
            eprintln!("browser {stage} started during capture");
            let before = concurrent.status(host).await.summary.watermarks.written;
            let started_at = Instant::now();
            browser.send(json!({"kind":"continue","stage":stage})).await;
            let joint = if stage == "scroll" {
                Some(
                    confirm_joint_scroll(
                        host,
                        &concurrent,
                        &replay_target,
                        &mut browser,
                        (records / 4).max(17),
                    )
                    .await,
                )
            } else {
                None
            };
            let reply = browser
                .receive(&format!("{stage}-done"), PHASE_TIMEOUT)
                .await;
            let finished_at = Instant::now();
            let after = concurrent.status(host).await.summary.watermarks.written;
            assert!(
                after > before,
                "Recorder did not advance during browser {stage}"
            );
            ranges.push(json!({
                "stage":stage,
                "writtenBefore":before,
                "writtenAfter":after,
                "browserStageUs":finished_at.duration_since(started_at).as_micros() as u64,
                "jointDurableWindow":joint,
                "browser":reply,
            }));
        }
        done.store(true, Ordering::Release);
        ranges
    };
    let recorder_task = async {
        let mut last = records;
        let mut samples = Vec::new();
        while !done.load(Ordering::Acquire) {
            last += 64;
            assert!(
                last - records <= 300_000,
                "Concurrent fixture exceeded its capture quota"
            );
            let sampled = (last - records).is_multiple_of(1024);
            let timing = write_burst(host, &concurrent, input, last, sampled).await;
            written.push(timing.written_us);
            if let Some(elapsed) = timing.synced_us {
                durable.push(elapsed);
            }
            if (last - records).is_multiple_of(1024) {
                samples.push(metrics(host).await);
            }
            sleep(Duration::from_millis(160)).await;
        }
        (last, samples)
    };
    let (overlap, (last, samples)) = tokio::join!(browser_task, recorder_task);
    resource_samples.extend(samples);
    resource_samples.push(metrics(host).await);
    let concurrent_sealed = concurrent.stop(host, last).await;
    readbacks.sealed.push(CaptureReadback {
        name: "concurrent",
        path: concurrent_path,
        first_line: records + 1,
        last_line: last,
        first_byte: if prepared { 0 } else { records * LINE_BYTES },
    });
    browser.send(json!({"kind":"finish"})).await;
    browser.receive("closed", QUERY_TIMEOUT).await;
    assert!(
        timeout(QUERY_TIMEOUT, browser.child.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );

    let evidence = json!({
        "archiveRecords": records,
        "archiveMode": if prepared { "prepared" } else { "live" },
        "archivePreparationMs": archive.preparation_ms,
        "replayOpenMs": replay_open_ms,
        "concurrentRecords": last - records,
        "source": session_target,
        "sealed": sealed,
        "concurrentSealed": concurrent_sealed,
        "hostRssScope": "Host and Rust integration harness in one process",
        "platform": std::env::consts::OS,
        "architecture": std::env::consts::ARCH,
        "liveRetention": live_retention,
        "rawSourceRetention": raw_retention,
        "liveCaptureMs": live_ms,
        "liveDisplayUs": live_display,
        "writtenBurstTailUs": written,
        "syncedBurstTailUs": durable,
        "hostMetrics": resource_samples,
        "overlap": overlap,
    });
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(output.join("host-receipt.json"))
        .unwrap();
    writeln!(file, "{}", serde_json::to_string_pretty(&evidence).unwrap()).unwrap();
}
