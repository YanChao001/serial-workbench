use super::*;
use futures_util::FutureExt;
use serde::Deserialize;
use serial_workbench_client::RawConnection;
use serial_workbench_host::capture::{
    format::{Manifest, fingerprint, read_json, record_time},
    replay::ReplayReader,
    verify::verify_directory,
};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct LoopbackReceipt {
    transport: String,
    port: String,
    configuration: SerialConfiguration,
    pub(super) source: Target,
    bytes_per_direction: usize,
    terminal_tx_receipts: usize,
    payload_sha256: String,
    pub(super) verification: VerificationReport,
    pub(super) archive_sha256: BTreeMap<String, String>,
}

#[tokio::test]
#[ignore = "Requires a sealed physical serial loopback archive and its LOG-01 receipt"]
async fn physical_serial_archive_replay_preserves_timing_and_read_only_controls() {
    let input = evidence_path("SWB_TEST_LOG08_INPUT");
    let output = evidence_path("SWB_TEST_LOG08_OUTPUT");
    let (source, archive) = load_loopback_archive(&input);
    let manifest: Manifest = read_json(&archive.join("manifest.json")).unwrap();
    let [recorded_source] = manifest.streams.as_slice() else {
        panic!("Expected the physical recording's single source");
    };
    assert_eq!(source.source.host_id, recorded_source.host_id);
    assert_eq!(
        source.source.session_id.as_ref(),
        Some(&recorded_source.session_id)
    );
    assert_eq!(
        source.source.session_epoch,
        Some(recorded_source.session_epoch)
    );
    assert_eq!(recorded_source.configuration, source.configuration);
    assert_eq!(source.configuration.baud_rate.get(), 115_200);

    let verified = verify_directory(&archive).unwrap().report;
    assert_eq!(
        verified.verified_prefix,
        source.verification.verified_prefix
    );
    assert!(verified.container_complete && verified.source_continuous);
    assert!(verified.unsettled_operations.is_empty());
    let mut archive_reader = ReplayReader::open(&archive, ReplayMode::Fastest).unwrap();
    let mut archive_records = Vec::new();
    loop {
        let page = archive_reader.read(100, 0).unwrap();
        assert!(page.at_end || !page.records.is_empty());
        archive_records.extend(page.records);
        if page.at_end {
            break;
        }
    }
    assert_eq!(archive_records.len() as u64, verified.verified_prefix.get());
    verify_payload(&archive_records, &source);

    let clock = Arc::new(support::ManualClock(AtomicU64::new(1_000_000_000)));
    let probe = Arc::new(support::Probe::default());
    let opener = support::scripted_opener(probe.clone(), clock.clone());
    let host = Fixture::with_device(false, None, Some((opener, clock.clone()))).await;
    let result = std::panic::AssertUnwindSafe(exercise(&host, &clock, &archive, &archive_records))
        .catch_unwind()
        .await;
    host.finish().await;
    let playback = result.unwrap_or_else(|failure| std::panic::resume_unwind(failure));
    assert!(probe.writes.lock().unwrap().is_empty());
    let after = archive_digests(&archive);
    assert_eq!(after, source.archive_sha256);
    assert_eq!(fingerprint(&archive).unwrap(), verified.source_fingerprint);
    let receipt = json!({
        "sourcePort": source.port,
        "source": recorded_source,
        "originalFingerprint": source.verification.source_fingerprint,
        "replayedCopyFingerprint": verified.source_fingerprint,
        "archiveSha256": after,
        "payloadSha256": source.payload_sha256,
        "matchingFastestRecords": archive_records.len(),
        "playback": playback,
        "backendWrites": 0,
    });
    fs::create_dir(&output).expect("Evidence directory must be new and its parent must exist");
    fs::write(
        output.join("receipt.json"),
        serde_json::to_vec_pretty(&receipt).unwrap(),
    )
    .unwrap();
    eprintln!("{receipt}");
}

async fn exercise(
    host: &Fixture,
    clock: &support::ManualClock,
    archive: &Path,
    records: &[ReplayRecord],
) -> Value {
    let raw = host.user.connect_raw().await.unwrap();
    let live = host.open().await;
    let before = live_raw(host, &raw, &live).await;
    assert!(!before.has_more);
    let imported = host
        .action(
            &host.control,
            "file.register",
            host.host(),
            json!({"path":archive.to_str().unwrap(), "purpose":"capture_source"}),
        )
        .await;
    let Some(ActionResult::FileMetadata(file)) = imported.result else {
        panic!(
            "Physical recording was not registered: {:?}",
            imported.error
        );
    };
    assert!(file.file_ref.revision.is_some());
    let timed = open_replay(host, &file.file_ref, ReplayMode::OriginalTiming).await;
    let fastest = open_replay(host, &file.file_ref, ReplayMode::Fastest).await;
    assert_ne!(timed.id, fastest.id);
    let initial = read(host, &raw, &timed, Read::Inspect).await;
    assert_eq!(initial.next_record.get(), 1);
    assert_eq!(
        initial.playback.unwrap().rate,
        ReplayRate::Timed { speed_percent: 100 }
    );

    let (a_index, interval) = records
        .windows(2)
        .enumerate()
        .find_map(|(index, pair)| {
            let gap = record_time(inline(&pair[1]))?.checked_sub(record_time(inline(&pair[0]))?)?;
            (gap >= 1_000_000).then_some((index, gap))
        })
        .expect("Expected a physical interval of at least one millisecond");
    let b_index = a_index + 1;
    let a = inline(&records[a_index]).record_ordinal;
    let b = inline(&records[b_index]).record_ordinal;
    control(
        host,
        &timed,
        json!({"paused":false, "playback":{"kind":"set_breakpoint", "record":b}}),
    )
    .await;
    let sought = control(host, &timed, json!({"paused":false, "seekRecord":a})).await;
    let first_generation = sought.reader_generation;
    assert_eq!(sought.next_record, a);
    assert_eq!(
        read(host, &raw, &timed, Read::One).await.records,
        records[a_index..=a_index]
    );
    tick(clock, interval - 1);
    let before_due = read(host, &raw, &timed, Read::One).await;
    assert!(before_due.records.is_empty());
    assert!(!before_due.playback.unwrap().paused);
    tick(clock, 1);
    let stopped = read(host, &raw, &timed, Read::One).await;
    assert_eq!(stopped.next_record, b);
    assert!(stopped.records.is_empty());
    let breakpoint = stopped.playback.unwrap();
    assert!(breakpoint.paused && breakpoint.breakpoint_hit);
    assert_eq!(breakpoint.breakpoint_record, Some(b));

    control(host, &fastest, json!({"paused":false, "seekRecord":b})).await;
    assert_eq!(
        read(host, &raw, &fastest, Read::One).await.records,
        records[b_index..=b_index]
    );
    let stepped = read(host, &raw, &timed, Read::Step).await;
    assert_eq!(stepped.records, records[b_index..=b_index]);
    assert_eq!(stepped.reader_generation, first_generation);
    assert!(stepped.playback.unwrap().paused);
    tick(clock, interval * 10);
    let waiting = read(host, &raw, &timed, Read::One).await;
    assert_eq!(waiting.next_record, stepped.next_record);
    assert!(waiting.records.is_empty());

    let changed = control(host, &timed, json!({
        "paused":true, "playback":{"kind":"set_rate", "rate":{"kind":"timed", "speedPercent":200}},
    })).await;
    assert_eq!(changed.next_record, stepped.next_record);
    let playback = read(host, &raw, &timed, Read::Inspect).await;
    assert_eq!(playback.next_record, changed.next_record);
    let playback = playback.playback.unwrap();
    assert_eq!(playback.rate, ReplayRate::Timed { speed_percent: 200 });
    assert!(playback.paused);
    control(
        host,
        &timed,
        json!({"paused":true, "playback":{"kind":"set_breakpoint"}}),
    )
    .await;
    let restart = control(host, &timed, json!({"paused":false, "seekRecord":a})).await;
    assert_eq!(restart.reader_generation.get(), first_generation.get() + 1);
    assert_eq!(
        read(host, &raw, &timed, Read::One).await.records,
        records[a_index..=a_index]
    );
    let accelerated_interval = interval.div_ceil(2);
    tick(clock, accelerated_interval - 1);
    assert!(read(host, &raw, &timed, Read::One).await.records.is_empty());
    tick(clock, 1);
    let accelerated = read(host, &raw, &timed, Read::One).await;
    assert_eq!(accelerated.records, records[b_index..=b_index]);
    assert_eq!(accelerated.reader_generation, restart.reader_generation);

    let last = inline(records.last().unwrap()).record_ordinal;
    let tail = control(host, &timed, json!({"paused":true, "seekRecord":last})).await;
    assert_eq!(tail.next_record, last);
    assert_eq!(
        tail.reader_generation.get(),
        restart.reader_generation.get() + 1
    );
    assert!(read(host, &raw, &timed, Read::One).await.records.is_empty());
    let end = read(host, &raw, &timed, Read::Step).await;
    assert_eq!(end.records, records[records.len() - 1..]);
    assert!(end.at_end && end.playback.unwrap().paused);

    control(host, &fastest, json!({"paused":false, "seekRecord":"1"})).await;
    let mut offset = 0;
    loop {
        let page = read(host, &raw, &fastest, Read::Batch).await;
        assert!(page.at_end || !page.records.is_empty());
        let next = offset + page.records.len();
        assert_eq!(
            page.records,
            records[offset..next],
            "Archive offset {offset}"
        );
        offset = next;
        if page.at_end {
            break;
        }
    }
    assert_eq!(offset, records.len());
    for session in [timed, fastest] {
        let closed = host
            .action(&host.user, "replay.close", session, json!({}))
            .await;
        assert_eq!(
            closed.state,
            OperationState::Succeeded,
            "{:?}",
            closed.error
        );
    }
    let after = live_raw(host, &raw, &live).await;
    assert_eq!(before, after);
    json!({
        "timedFrom": a,
        "breakpointAndStep": b,
        "originalIntervalNs": interval,
        "intervalAt200PercentNs": accelerated_interval,
        "pausedReaderStayedOn": waiting.next_record,
        "seekGenerations": [first_generation, restart.reader_generation, tail.reader_generation],
        "tailRecord": last,
        "separateLiveRawEventsAdded": 0,
    })
}

async fn open_replay(host: &Fixture, source: &ObjectRef, mode: ReplayMode) -> Target {
    let opened = host
        .action(
            &host.user,
            "replay.open",
            host.reference_target(source),
            json!({"captureRef":source, "mode":mode}),
        )
        .await;
    let Some(ActionResult::Opened(session)) = opened.result else {
        panic!("Expected replay session: {:?}", opened.error);
    };
    Target {
        session_id: Some(session.session_id.clone()),
        session_epoch: Some(session.session_epoch),
        ..host.target("session", session.session_id.as_str())
    }
}

async fn control(host: &Fixture, replay: &Target, mut params: Value) -> ReplayReadResult {
    params["sessionId"] = json!(replay.id);
    params["sessionEpoch"] = json!(replay.session_epoch);
    let command = host
        .action(&host.user, "replay.control", replay.clone(), params)
        .await;
    let Some(ActionResult::ReplayPosition(position)) = command.result else {
        panic!("Replay control failed: {:?}", command.error);
    };
    position
}

enum Read {
    Inspect,
    One,
    Step,
    Batch,
}

async fn read(
    host: &Fixture,
    raw: &RawConnection,
    replay: &Target,
    mode: Read,
) -> ReplayReadResult {
    let max = if matches!(mode, Read::Batch) {
        "100"
    } else {
        "1"
    };
    let request = host.query(&host.user, "replay.read", replay.clone(), json!({
        "sessionId":replay.id, "sessionEpoch":replay.session_epoch,
        "maxRecords":max, "maxBytes":"262144", "reportPlayback":true,
        "inspectPlayback":matches!(mode, Read::Inspect), "singleStep":matches!(mode, Read::Step),
    }));
    let RpcResult::Query(QueryResult::ReplayRead(page)) =
        success(raw.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("Expected Raw replay page");
    };
    page
}

async fn live_raw(host: &Fixture, raw: &RawConnection, live: &Target) -> StreamReadResult {
    let request = host.query(
        &host.user,
        "stream.read",
        live.clone(),
        json!({
            "sessionId":live.id, "sessionEpoch":live.session_epoch,
            "startEventSeq":"1", "maxEvents":"100", "maxBytes":"262144",
        }),
    );
    let RpcResult::Query(QueryResult::StreamRead(page)) =
        success(raw.request(RpcRequest::Query(request)).await.unwrap())
    else {
        panic!("Expected separate live Raw session");
    };
    page
}

fn tick(clock: &support::ManualClock, nanoseconds: u64) {
    clock.0.fetch_add(nanoseconds, Ordering::SeqCst);
}

pub(super) fn load_loopback_archive(input: &Path) -> (LoopbackReceipt, PathBuf) {
    let source: LoopbackReceipt =
        serde_json::from_slice(&fs::read(input.join("receipt.json")).unwrap()).unwrap();
    assert_eq!(
        source.transport,
        "Windows native serial, physical TX/RX loopback"
    );
    let archive = input.join("serial-loopback.swbr").canonicalize().unwrap();
    assert_eq!(archive_digests(&archive), source.archive_sha256);
    (source, archive)
}

pub(super) fn evidence_path(name: &str) -> PathBuf {
    let path = PathBuf::from(std::env::var_os(name).unwrap_or_else(|| panic!("Set {name}")));
    assert!(path.is_absolute(), "{name} must be absolute");
    path
}

fn inline(record: &ReplayRecord) -> &CaptureRecord {
    let ReplayRecord::Inline { record, .. } = record else {
        panic!("Expected an inline physical loopback record");
    };
    record
}

pub(super) fn archive_digests(path: &Path) -> BTreeMap<String, String> {
    fs::read_dir(path)
        .unwrap()
        .map(|item| {
            let item = item.unwrap();
            assert!(item.file_type().unwrap().is_file());
            let digest = sha2::Sha256::digest(fs::read(item.path()).unwrap());
            (
                item.file_name().into_string().unwrap(),
                format!("{digest:x}"),
            )
        })
        .collect()
}

fn verify_payload(records: &[ReplayRecord], expected: &LoopbackReceipt) {
    let mut rx = Vec::new();
    let mut tx = Vec::new();
    let mut receipts = 0;
    for record in records {
        let CaptureEntry::Event(event) = &inline(record).entry else {
            panic!("Unexpected entry in continuous archive");
        };
        match &event.payload {
            RawPayload::Rx(payload) => STANDARD
                .decode_vec(payload.bytes_base64.as_str(), &mut rx)
                .unwrap(),
            RawPayload::Tx(receipt) => {
                assert_eq!(receipt.outcome, TxOutcome::Accepted);
                assert!(receipt.unknown_ranges.is_empty());
                STANDARD
                    .decode_vec(receipt.bytes_base64.as_str(), &mut tx)
                    .unwrap();
                receipts += 1;
            }
            RawPayload::Gap(gap) => panic!("Unexpected source gap: {gap:?}"),
            _ => {}
        }
    }
    assert_eq!(receipts, expected.terminal_tx_receipts);
    assert_eq!(rx.len(), expected.bytes_per_direction);
    assert_eq!(rx, tx);
    assert_eq!(
        format!("{:x}", sha2::Sha256::digest(&rx)),
        expected.payload_sha256
    );
}
